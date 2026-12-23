import 'dotenv/config';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import {
  APP_MODEL,
  MAX_IMAGE_SIZE_BYTES,
  MAX_TEXT_LENGTH,
  STAGE_TIMEOUTS_MS,
  formatGeminiError,
  getSearchProvider,
  isAbortError,
  isGeminiConfigured,
  isVertexConfigured,
} from './server/config.ts';
import {
  ImageValidationError,
  validateUploadedImage,
} from './server/modules/imageValidation.ts';
import { runVerificationPipeline } from './server/modules/verificationPipeline.ts';
import type { InputMode, StreamEvent } from './src/types/verification.ts';

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(express.json({ limit: '12mb' }));

const allowedCorsOrigins = new Set(
  (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean)
);

// Security headers, env-gated CORS allowlist & lightweight request logging for API responses
app.use('/api', (req, res, next) => {
  const start = Date.now();
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');

  if (allowedCorsOrigins.size > 0) {
    const rawOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
    const normalizedOrigin = rawOrigin.trim().replace(/\/+$/, '');
    const isAllowed = Boolean(normalizedOrigin) && allowedCorsOrigins.has(normalizedOrigin);

    if (isAllowed) {
      res.setHeader('Access-Control-Allow-Origin', normalizedOrigin);
      res.append('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    }

    if (req.method === 'OPTIONS') {
      res.status(isAllowed ? 204 : 403).end();
      return;
    }
  }

  res.on('finish', () => {
    console.log(`[API] ${req.method} ${req.originalUrl} -> ${res.statusCode} (${Date.now() - start}ms)`);
  });
  next();
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_IMAGE_SIZE_BYTES,
    files: 1,
    fields: 5,
    fieldSize: 32 * 1024,
  },
});

function handleMulterError(err: unknown, _req: Request, res: Response, next: NextFunction) {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({
        error: `Image file exceeds the ${Math.round(MAX_IMAGE_SIZE_BYTES / (1024 * 1024))} MB upload limit.`,
        code: 'FILE_TOO_LARGE',
      });
      return;
    }
    res.status(400).json({
      error: `Upload validation failed: ${err.message}`,
      code: 'UPLOAD_ERROR',
    });
    return;
  }
  next(err);
}

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    geminiConfigured: isGeminiConfigured(),
    vertexConfigured: isVertexConfigured(),
    model: APP_MODEL,
    searchMode: 'google_search_grounding',
    searchProvider: getSearchProvider(),
    ocrEngine: 'tesseract.js',
    maxImageSizeMb: Math.round(MAX_IMAGE_SIZE_BYTES / (1024 * 1024)),
    maxTextLength: MAX_TEXT_LENGTH,
  });
});

function parseRequestInput(req: Request): {
  mode: InputMode;
  text: string;
  image: ReturnType<typeof validateUploadedImage> | null;
} {
  const rawMode = typeof req.body?.mode === 'string' ? req.body.mode : '';
  const rawText = typeof req.body?.text === 'string' ? req.body.text : '';
  const text = rawText.trim().slice(0, MAX_TEXT_LENGTH);

  if (rawText.length > MAX_TEXT_LENGTH) {
    throw new ImageValidationError(
      `Submitted text exceeds the maximum length of ${MAX_TEXT_LENGTH} characters.`,
      400
    );
  }

  let image: ReturnType<typeof validateUploadedImage> | null = null;
  if (req.file) {
    image = validateUploadedImage(req.file);
  } else if (typeof req.body?.imageBase64 === 'string' && req.body.imageBase64.trim()) {
    const rawB64 = req.body.imageBase64.trim();
    const dataUrlMatch = rawB64.match(/^data:([^;]*);base64,(.+)$/s);
    const mimeFromUrl = dataUrlMatch ? dataUrlMatch[1].trim().toLowerCase() : '';
    const base64Payload = dataUrlMatch ? dataUrlMatch[2] : rawB64;
    const buffer = Buffer.from(base64Payload, 'base64');
    const declaredMime =
      (typeof req.body?.imageMimeType === 'string' && req.body.imageMimeType.trim().toLowerCase()) ||
      mimeFromUrl ||
      'image/png';
    const fileName =
      typeof req.body?.imageFileName === 'string' && req.body.imageFileName.trim()
        ? req.body.imageFileName.trim()
        : 'uploaded-image';
    image = validateUploadedImage({
      buffer,
      size: buffer.length,
      mimetype: declaredMime,
      originalname: fileName,
    } as Express.Multer.File);
  }

  const mode: InputMode = image
    ? 'image_text'
    : rawMode === 'image_text'
    ? 'image_text'
    : 'text_only';

  if (mode === 'text_only' && text.length === 0) {
    throw new ImageValidationError('Please enter a factual claim to verify.', 400);
  }

  if (mode === 'image_text' && !image && text.length === 0) {
    throw new ImageValidationError(
      'Please upload an image or switch to Text Only mode to submit a claim.',
      400
    );
  }

  if (!image && mode === 'image_text' && text.length > 0) {
    // Allow graceful fallback if user stayed on Image + Text tab without uploading an image
    return { mode: 'text_only', text, image: null };
  }

  return { mode, text, image };
}

// Streaming NDJSON endpoint providing genuine live backend stage events
app.post(
  '/api/verify/stream',
  upload.single('image'),
  handleMulterError,
  async (req: Request, res: Response) => {
    let parsedInput;
    try {
      parsedInput = parseRequestInput(req);
    } catch (err) {
      const status = err instanceof ImageValidationError ? err.status : 400;
      const message = err instanceof Error ? err.message : 'Invalid verification input.';
      res.status(status).json({ error: message, code: 'VALIDATION_ERROR' });
      return;
    }

    if (!isGeminiConfigured()) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to enable verification.',
        code: 'MISSING_API_KEY',
      });
      return;
    }

    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const abortController = new AbortController();
    let timedOut = false;
    let streamBroken = false;

    const handleStreamError = (err: unknown) => {
      streamBroken = true;
      clearInterval(heartbeat);
      const code = (err as { code?: string } | null)?.code ?? 'STREAM_ERROR';
      if (code !== 'EPIPE' && code !== 'ECONNRESET') {
        console.warn(`[/api/verify/stream] Socket error (${code})`);
      }
      if (!abortController.signal.aborted) {
        abortController.abort();
      }
    };

    req.on('error', handleStreamError);
    res.on('error', handleStreamError);

    const writeEvent = (event: StreamEvent) => {
      if (streamBroken || res.writableEnded || res.destroyed) return;
      try {
        res.write(JSON.stringify(event) + '\n');
      } catch (err) {
        handleStreamError(err);
      }
    };

    if (parsedInput.image) {
      console.log(
        `[/api/verify/stream] Image upload accepted: ${parsedInput.image.originalName} (${parsedInput.image.mimeType}, ${(
          parsedInput.image.sizeBytes / 1024
        ).toFixed(1)} KB)`
      );
    }

    // Keep HTTP/2 reverse-proxy streams alive during slow vision/OCR/search calls
    writeEvent({ type: 'ping', ts: Date.now() });
    const heartbeat = setInterval(() => {
      writeEvent({ type: 'ping', ts: Date.now() });
    }, 5000);

    const deadlineTimer = setTimeout(() => {
      timedOut = true;
      abortController.abort();
    }, STAGE_TIMEOUTS_MS.pipelineTotal);

    const handleClientClose = () => {
      clearInterval(heartbeat);
      if (!res.writableEnded) {
        abortController.abort();
      }
    };
    res.on('close', handleClientClose);

    try {
      await runVerificationPipeline(parsedInput, writeEvent, abortController.signal);
    } catch (err) {
      if (timedOut) {
        const message = `Verification timed out after ${Math.round(STAGE_TIMEOUTS_MS.pipelineTotal / 1000)} seconds. Please try again.`;
        console.error(`[/api/verify/stream] TIMEOUT: ${message}`);
        writeEvent({
          type: 'error',
          message,
          code: 'TIMEOUT',
        });
      } else if (isAbortError(err) || streamBroken) {
        // Client disconnected/cancelled; nothing left to stream
        console.log('[/api/verify/stream] Request cancelled or disconnected by client.');
      } else {
        const formatted = formatGeminiError(err);
        console.error(
          `[/api/verify/stream] ${formatted.code} (HTTP ${formatted.status}): ${formatted.message}`
        );
        writeEvent({
          type: 'error',
          message: formatted.message,
          code: formatted.code,
        });
      }
    } finally {
      clearTimeout(deadlineTimer);
      clearInterval(heartbeat);
      req.off('error', handleStreamError);
      res.off('error', handleStreamError);
      res.off('close', handleClientClose);
      if (!res.writableEnded && !res.destroyed) {
        try {
          res.end();
        } catch {
          // Socket already closed
        }
      }
    }
  }
);

// Standard non-streaming JSON endpoint
app.post(
  '/api/verify',
  upload.single('image'),
  handleMulterError,
  async (req: Request, res: Response) => {
    let parsedInput;
    try {
      parsedInput = parseRequestInput(req);
    } catch (err) {
      const status = err instanceof ImageValidationError ? err.status : 400;
      const message = err instanceof Error ? err.message : 'Invalid verification input.';
      res.status(status).json({ error: message, code: 'VALIDATION_ERROR' });
      return;
    }

    if (!isGeminiConfigured()) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to enable verification.',
        code: 'MISSING_API_KEY',
      });
      return;
    }

    const abortController = new AbortController();
    let timedOut = false;
    const deadlineTimer = setTimeout(() => {
      timedOut = true;
      abortController.abort();
    }, STAGE_TIMEOUTS_MS.pipelineTotal);
    const onClose = () => {
      if (!res.writableEnded) abortController.abort();
    };
    const onSocketError = () => {
      if (!abortController.signal.aborted) abortController.abort();
    };
    req.on('error', onSocketError);
    res.on('error', onSocketError);
    res.on('close', onClose);

    try {
      const report = await runVerificationPipeline(
        parsedInput,
        () => {
          // Silent listener for non-streaming mode
        },
        abortController.signal
      );
      res.json(report);
    } catch (err) {
      if (res.writableEnded || res.destroyed) return;
      if (timedOut) {
        res.status(504).json({
          error: `Verification timed out after ${Math.round(STAGE_TIMEOUTS_MS.pipelineTotal / 1000)} seconds. Please try again.`,
          code: 'TIMEOUT',
        });
        return;
      }
      if (isAbortError(err)) return;
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({
        error: formatted.message,
        code: formatted.code,
      });
    } finally {
      clearTimeout(deadlineTimer);
      req.off('error', onSocketError);
      res.off('error', onSocketError);
      res.off('close', onClose);
    }
  }
);

// Catch-all JSON error handler for /api routes
app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error('[API ERROR]', err instanceof Error ? err.message : String(err));
  if (res.headersSent || res.writableEnded) return;
  res.status(500).json({
    error: 'Unexpected server error while processing your request.',
    code: 'INTERNAL_SERVER_ERROR',
  });
});

// Prevent 404 responses for browsers or probes requesting /favicon.ico directly
app.get('/favicon.ico', (_req: Request, res: Response) => {
  res.status(204).end();
});

async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`FACTCHECK AI server listening on http://localhost:${PORT}`);
  });

  // Match reverse-proxy idle keep-alive timeouts (Cloud Run / nginx reuse connections > 5s).
  // Prevents POST requests from hitting Node's 5s default socket close race.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 120_000;
}

process.on('unhandledRejection', (reason) => {
  console.error('[UNHANDLED REJECTION]', reason instanceof Error ? reason.message : String(reason));
});

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
