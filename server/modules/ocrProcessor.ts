import { createWorker } from 'tesseract.js';
import { STAGE_TIMEOUTS_MS, isAbortError } from '../config.ts';
import type { OcrResult } from '../../src/types/verification.ts';

export async function extractEmbeddedText(
  buffer: Buffer,
  signal?: AbortSignal
): Promise<OcrResult> {
  if (signal?.aborted) {
    const abortErr = new Error('OCR extraction was cancelled.');
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  const holder: { worker: Awaited<ReturnType<typeof createWorker>> | null } = {
    worker: null,
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;

  try {
    let workerError: Error | null = null;
    const workPromise = (async (): Promise<OcrResult> => {
      const worker = await createWorker('eng', 1, {
        logger: () => {
          // Suppress verbose Tesseract stdout logging in server console
        },
        errorHandler: (err) => {
          workerError = err instanceof Error ? err : new Error(String(err));
        },
      });
      if (signal?.aborted) {
        await worker.terminate();
        const abortErr = new Error('OCR extraction was cancelled.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      holder.worker = worker;
      const result = await worker.recognize(buffer);
      if (workerError) {
        throw workerError;
      }
      const cleaned = (result.data.text || '')
        .replace(/\r\n/g, '\n')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();

      const words = cleaned ? cleaned.split(/\s+/).filter(Boolean) : [];
      const rawConf = typeof result.data.confidence === 'number' ? result.data.confidence : 0;
      const alphaNumChars = (cleaned.match(/[a-zA-Z0-9]/g) || []).length;
      const hasMeaningfulText = alphaNumChars >= 3 && rawConf >= 20;

      if (!hasMeaningfulText) {
        return {
          found: false,
          text: '',
          confidence: Math.round(rawConf),
          wordCount: 0,
          note: 'No reliable embedded text was detected in this image. Continuing with visual content analysis.',
        };
      }

      return {
        found: true,
        text: cleaned.slice(0, 3000),
        confidence: Math.round(Math.min(100, Math.max(0, rawConf))),
        wordCount: words.length,
        note: `Extracted ${words.length} word${words.length === 1 ? '' : 's'} with ${Math.round(rawConf)}% OCR character confidence.`,
      };
    })();

    const guardPromise = new Promise<OcrResult>((resolve, reject) => {
      timer = setTimeout(() => {
        resolve({
          found: false,
          text: '',
          confidence: 0,
          wordCount: 0,
          note: 'OCR processing timed out; proceeding with visual content analysis only.',
        });
      }, STAGE_TIMEOUTS_MS.ocr);

      if (signal) {
        onAbort = () => {
          const abortErr = new Error('OCR extraction was cancelled.');
          abortErr.name = 'AbortError';
          reject(abortErr);
        };
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });

    workPromise.catch(() => undefined);
    return await Promise.race([workPromise, guardPromise]);
  } catch (err) {
    if (isAbortError(err)) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    return {
      found: false,
      text: '',
      confidence: 0,
      wordCount: 0,
      note: `OCR engine could not read embedded text (${msg.slice(0, 120)}). Continuing with visual content analysis.`,
    };
  } finally {
    if (timer) clearTimeout(timer);
    if (signal && onAbort) {
      signal.removeEventListener('abort', onAbort);
    }
    if (holder.worker) {
      const workerToStop = holder.worker;
      holder.worker = null;
      let killTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          workerToStop.terminate().catch(() => undefined),
          new Promise<void>((resolve) => {
            killTimer = setTimeout(resolve, 2_000);
          }),
        ]);
      } finally {
        if (killTimer) clearTimeout(killTimer);
      }
    }
  }
}
