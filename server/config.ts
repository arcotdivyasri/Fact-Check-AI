import 'dotenv/config';
import { GoogleGenAI } from '@google/genai';

export const APP_MODEL = 'gemini-helium';
export const FALLBACK_MODEL = 'gemini-3.5-flash-lite';
export const SECONDARY_FALLBACK_MODEL = 'gemini-4-hydrogen';
export const MODEL_CHAIN = [
  APP_MODEL,
  FALLBACK_MODEL,
  SECONDARY_FALLBACK_MODEL,
] as const;
export const MAX_IMAGE_SIZE_BYTES = 8 * 1024 * 1024; // 8 MB
export const MAX_TEXT_LENGTH = 4000;

export function getSearchProvider(): 'auto' | 'google_search' | 'reference_api' | 'google_and_reference' {
  const raw = (process.env.SEARCH_PROVIDER || 'auto').trim().toLowerCase();
  if (
    raw === 'google_search' ||
    raw === 'reference_api' ||
    raw === 'google_and_reference' ||
    raw === 'auto'
  ) {
    return raw;
  }
  return 'auto';
}

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

export function getGeminiApiKey(): string | undefined {
  const raw = process.env.GEMINI_API_KEY?.trim();
  if (!raw || raw === 'MY_GEMINI_API_KEY') return undefined;
  return raw;
}

export function isGeminiConfigured(): boolean {
  return Boolean(getGeminiApiKey());
}

export function isVertexConfigured(): boolean {
  return (
    process.env.USE_VERTEX_AI === 'true' &&
    Boolean(process.env.GOOGLE_CLOUD_PROJECT?.trim())
  );
}

let cachedClient: GoogleGenAI | null = null;
let cachedKey: string | undefined;

export function getGeminiClient(): GoogleGenAI {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new GeminiConfigError(
      'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to run verification.'
    );
  }
  if (!cachedClient || cachedKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
        retryOptions: { attempts: 1 },
      },
    });
    cachedKey = apiKey;
  }
  return cachedClient;
}

/**
 * Request options passed to ai.interactions.create to prevent hidden SDK
 * exponential backoff / Retry-After sleeps on HTTP 429 responses.
 */
export const NO_SDK_RETRY_OPTIONS = { maxRetries: 0 } as Record<string, unknown>;

export class GeminiConfigError extends Error {
  code: string;
  constructor(message: string, code = 'MISSING_API_KEY') {
    super(message);
    this.name = 'GeminiConfigError';
    this.code = code;
  }
}

export function formatGeminiError(error: unknown): { message: string; code: string; status: number } {
  if (error instanceof GeminiConfigError) {
    return { message: error.message, code: error.code, status: 503 };
  }
  const errObj = error as { status?: unknown; code?: unknown; message?: unknown } | null;
  const numericStatus =
    typeof errObj?.status === 'number'
      ? errObj.status
      : typeof errObj?.code === 'number'
      ? errObj.code
      : undefined;
  const msg = error instanceof Error ? error.message : String(error);
  const lower = msg.toLowerCase();

  if (
    numericStatus === 403 ||
    numericStatus === 401 ||
    lower.includes('api_key_invalid') ||
    lower.includes('permission_denied') ||
    lower.includes('403') ||
    lower.includes('unauthenticated')
  ) {
    return {
      message: 'The Gemini API key was rejected or lacks permission (HTTP 403). Check GEMINI_API_KEY in Settings > Secrets.',
      code: 'API_KEY_INVALID',
      status: 403,
    };
  }
  if (
    numericStatus === 429 ||
    lower.includes('resource_exhausted') ||
    lower.includes('too_many_requests') ||
    lower.includes('429') ||
    lower.includes('quota') ||
    lower.includes('rate limit')
  ) {
    if (lower.includes('all compatible gemini ai models')) {
      return { message: msg, code: 'RATE_LIMITED', status: 429 };
    }
    return {
      message: 'Gemini API quota or rate limit was reached (HTTP 429). Please wait or check your API plan and billing limits before retrying.',
      code: 'RATE_LIMITED',
      status: 429,
    };
  }
  if (
    numericStatus === 503 ||
    numericStatus === 502 ||
    numericStatus === 504 ||
    numericStatus === 500 ||
    lower.includes('503') ||
    lower.includes('high demand') ||
    lower.includes('unavailable') ||
    lower.includes('overloaded') ||
    lower.includes('all compatible gemini ai models')
  ) {
    if (lower.includes('all compatible gemini ai models')) {
      return { message: msg, code: 'MODEL_OVERLOADED', status: 503 };
    }
    return {
      message: 'The Gemini AI model is temporarily experiencing high demand (HTTP 503). Please try again in a moment.',
      code: 'MODEL_OVERLOADED',
      status: 503,
    };
  }
  if (lower.includes('timeout') || lower.includes('timed out') || lower.includes('etimedout')) {
    return {
      message: 'The verification request timed out while waiting for an upstream AI response. Please try again.',
      code: 'TIMEOUT',
      status: 504,
    };
  }
  return {
    message: msg || 'An unexpected error occurred during AI verification.',
    code: 'UPSTREAM_ERROR',
    status: 500,
  };
}

export const STAGE_TIMEOUTS_MS = {
  vision: 35_000,
  ocr: 20_000,
  claim: 20_000,
  search: 18_000,
  referenceSearch: 12_000,
  verdict: 22_000,
  pipelineTotal: 90_000,
} as const;

export function isAbortError(error: unknown): boolean {
  if (!error) return false;
  if (error instanceof Error && error.name === 'AbortError') return true;
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return msg.includes('aborted') || msg.includes('cancelled') || msg.includes('canceled');
}

export async function withTimeoutAndSignal<T>(
  label: string,
  timeoutMs: number,
  signal: AbortSignal | undefined,
  factory: () => Promise<T>
): Promise<T> {
  if (signal?.aborted) {
    const abortErr = new Error(`${label} was cancelled.`);
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;

  const guardPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)} seconds.`));
    }, timeoutMs);

    if (signal) {
      onAbort = () => {
        const abortErr = new Error(`${label} was cancelled.`);
        abortErr.name = 'AbortError';
        reject(abortErr);
      };
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });

  try {
    const work = factory();
    work.catch(() => undefined);
    return await Promise.race([work, guardPromise]);
  } finally {
    if (timer) clearTimeout(timer);
    if (signal && onAbort) {
      signal.removeEventListener('abort', onAbort);
    }
  }
}

export function extractHttpStatus(error: unknown): number | undefined {
  if (!error) return undefined;
  const errObj = error as { status?: unknown; code?: unknown } | null;
  if (typeof errObj?.status === 'number') return errObj.status;
  if (typeof errObj?.code === 'number') return errObj.code;
  const msg = error instanceof Error ? error.message : String(error);
  const match = msg.match(/\b(400|401|403|404|429|500|502|503|504)\b/);
  return match ? Number(match[1]) : undefined;
}

export function isRateLimitError(error: unknown): boolean {
  if (!error) return false;
  if (extractHttpStatus(error) === 429) return true;
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('too_many_requests') ||
    msg.includes('quota') ||
    msg.includes('rate limit')
  );
}

export function isHardQuotaError(error: unknown): boolean {
  if (!error) return false;
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return (
    msg.includes('exceeded your current quota') ||
    msg.includes('check your plan') ||
    msg.includes('billing') ||
    msg.includes('requests per day') ||
    msg.includes('free tier')
  );
}

export function isTimeoutError(error: unknown): boolean {
  if (!error) return false;
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return msg.includes('timed out') || msg.includes('timeout') || msg.includes('etimedout');
}

export function isTemporaryServerError(error: unknown): boolean {
  if (!error) return false;
  const status = extractHttpStatus(error);
  if (status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return (
    msg.includes('503') ||
    msg.includes('502') ||
    msg.includes('504') ||
    msg.includes('high demand') ||
    msg.includes('overloaded') ||
    msg.includes('unavailable') ||
    msg.includes('bad gateway') ||
    msg.includes('gateway timeout') ||
    msg.includes('internal server error')
  );
}

export function isFallbackEligibleError(error: unknown): boolean {
  return isRateLimitError(error) || isTemporaryServerError(error) || isTimeoutError(error);
}

export type ModelCooldownScope = 'general' | 'search_grounding';

interface ModelCooldownEntry {
  until: number;
  status: number;
  reason: string;
}

const modelCooldowns = new Map<string, ModelCooldownEntry>();
let searchGroundingCooldownUntil = 0;

function cooldownKey(model: string, scope: ModelCooldownScope): string {
  return `${scope}:${model}`;
}

export function isModelCoolingDown(
  model: string,
  scope: ModelCooldownScope = 'general'
): boolean {
  const entry = modelCooldowns.get(cooldownKey(model, scope));
  if (!entry) return false;
  if (Date.now() >= entry.until) {
    modelCooldowns.delete(cooldownKey(model, scope));
    return false;
  }
  return true;
}

export function getModelCooldownStatus(
  model: string,
  scope: ModelCooldownScope = 'general'
): ModelCooldownEntry | undefined {
  if (!isModelCoolingDown(model, scope)) return undefined;
  return modelCooldowns.get(cooldownKey(model, scope));
}

export function resetModelCooldowns(): void {
  modelCooldowns.clear();
  searchGroundingCooldownUntil = 0;
}

function extractRetryAfterMs(error: unknown, fallbackMs: number): number {
  const errObj = error as {
    headers?: { get?: (name: string) => string | null; [key: string]: unknown };
    response?: { headers?: { get?: (name: string) => string | null } };
  } | null;
  const raw =
    errObj?.headers?.get?.('retry-after') ??
    errObj?.response?.headers?.get?.('retry-after') ??
    (typeof errObj?.headers?.['retry-after'] === 'string'
      ? (errObj.headers['retry-after'] as string)
      : null);
  if (raw) {
    const secs = Number(raw);
    if (!Number.isNaN(secs) && secs > 0) {
      return Math.min(Math.max(secs * 1000, 15_000), 5 * 60_000);
    }
  }
  return fallbackMs;
}

function extractShortRetryAfterMs(error: unknown): number | null {
  const errObj = error as {
    headers?: { get?: (name: string) => string | null; [key: string]: unknown };
    response?: { headers?: { get?: (name: string) => string | null } };
  } | null;
  const raw =
    errObj?.headers?.get?.('retry-after') ??
    errObj?.response?.headers?.get?.('retry-after') ??
    (typeof errObj?.headers?.['retry-after'] === 'string'
      ? (errObj.headers['retry-after'] as string)
      : null);
  if (!raw) return null;
  const secs = Number(raw);
  if (Number.isNaN(secs) || secs <= 0) return null;
  return secs * 1000;
}

function markModelCoolingDown(
  model: string,
  error: unknown,
  scope: ModelCooldownScope = 'general'
): number {
  const rateLimited = isRateLimitError(error);
  const status = extractHttpStatus(error) ?? (rateLimited ? 429 : 503);
  const defaultMs = rateLimited ? 60_000 : 45_000;
  const durationMs = extractRetryAfterMs(error, defaultMs);
  modelCooldowns.set(cooldownKey(model, scope), {
    until: Date.now() + durationMs,
    status,
    reason: rateLimited ? 'HTTP 429 quota/rate limit' : `HTTP ${status} temporary unavailability`,
  });
  return durationMs;
}

export function isSearchGroundingCoolingDown(): boolean {
  return Date.now() < searchGroundingCooldownUntil;
}

export function markSearchGroundingRateLimited(error?: unknown): void {
  const defaultMs = error && isHardQuotaError(error) ? 5 * 60_000 : 60_000;
  const duration = error ? extractRetryAfterMs(error, defaultMs) : defaultMs;
  searchGroundingCooldownUntil = Date.now() + duration;
}

export function isPrimaryModelCoolingDown(): boolean {
  return isModelCoolingDown(APP_MODEL, 'general');
}

export interface RetryOptions {
  baseDelayMs?: number;
  maxDelayMs?: number;
  retryOnRateLimit?: boolean;
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const abortHandler = () => {
      clearTimeout(t);
      const abortErr = new Error('Operation cancelled.');
      abortErr.name = 'AbortError';
      reject(abortErr);
    };
    const t = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', abortHandler);
      resolve();
    }, ms);
    if (signal) {
      if (signal.aborted) {
        clearTimeout(t);
        abortHandler();
      } else {
        signal.addEventListener('abort', abortHandler, { once: true });
      }
    }
  });
}

export async function withGeminiRetry<T>(
  fn: () => Promise<T>,
  maxAttempts = 2,
  signal?: AbortSignal,
  options: RetryOptions = {}
): Promise<T> {
  const baseDelayMs = options.baseDelayMs ?? 600;
  const maxDelayMs = options.maxDelayMs ?? 2_500;
  const retryOnRateLimit = options.retryOnRateLimit ?? true;

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (signal?.aborted) {
      const abortErr = new Error('Operation cancelled.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (isAbortError(err)) throw err;

      const rateLimited = isRateLimitError(err);
      const tempServerErr = isTemporaryServerError(err);

      // Fail fast on non-retryable errors (400, 401, 403, 404, etc.)
      if (!rateLimited && !tempServerErr) {
        throw err;
      }

      // Skip repeating hard quota/billing 429s or long Retry-After windows
      if (rateLimited) {
        const shortRetryAfter = extractShortRetryAfterMs(err);
        if (
          !retryOnRateLimit ||
          isHardQuotaError(err) ||
          (shortRetryAfter !== null && shortRetryAfter > maxDelayMs)
        ) {
          throw err;
        }
      }

      if (attempt === maxAttempts) {
        throw err;
      }

      // Controlled exponential backoff with jitter
      const jitter = Math.floor(Math.random() * 200);
      const backoffMs = Math.min(
        Math.round(baseDelayMs * Math.pow(2, attempt - 1)) + jitter,
        maxDelayMs
      );
      await sleepWithAbort(backoffMs, signal);
    }
  }
  throw lastError;
}

export interface ModelFallbackOptions {
  models?: readonly string[];
  scope?: ModelCooldownScope;
  maxAttemptsPerModel?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  stopOnRateLimit?: boolean;
}

function buildAllModelsUnavailableError(
  label: string,
  allRateLimited: boolean,
  attemptedModels: string[]
): Error {
  const err = new Error(
    allRateLimited
      ? `All compatible Gemini AI models (${attemptedModels.join(', ')}) reached their quota or rate limit (HTTP 429). Please wait a moment and click Retry verification.`
      : `All compatible Gemini AI models (${attemptedModels.join(', ')}) are temporarily unavailable (HTTP 503). Please wait a moment and click Retry verification.`
  ) as Error & { status: number; code: string };
  err.status = allRateLimited ? 429 : 503;
  err.code = allRateLimited ? 'RATE_LIMITED' : 'MODEL_OVERLOADED';
  if (label) {
    err.name = allRateLimited ? 'RateLimitError' : 'ModelUnavailableError';
  }
  return err;
}

export async function runWithModelFallback<T>(
  label: string,
  timeoutMs: number,
  signal: AbortSignal | undefined,
  execute: (model: string) => Promise<T>,
  options: ModelFallbackOptions = {}
): Promise<{ result: T; modelUsed: string; fellBack: boolean }> {
  const chain = options.models ?? MODEL_CHAIN;
  const scope: ModelCooldownScope = options.scope ?? 'general';
  const maxAttemptsPerModel = options.maxAttemptsPerModel ?? 2;
  const stopOnRateLimit = options.stopOnRateLimit ?? false;
  const primaryModel = chain[0];

  const eligibleModels = chain.filter((m) => !isModelCoolingDown(m, scope));
  if (eligibleModels.length === 0) {
    const statuses = chain.map((m) => getModelCooldownStatus(m, scope)?.status ?? 503);
    const all429 = statuses.length > 0 && statuses.every((s) => s === 429);
    if (scope === 'general') {
      console.error(
        `[FACTCHECK AI] ${label}: all compatible models (${chain.join(', ')}) are cooling down.`
      );
    }
    throw buildAllModelsUnavailableError(label, all429, [...chain]);
  }

  const errors: Array<{ model: string; status: number; error: unknown }> = [];

  for (let i = 0; i < eligibleModels.length; i++) {
    const model = eligibleModels[i];
    const nextModel = eligibleModels[i + 1];
    const fellBack = model !== primaryModel;
    const callLabel = fellBack ? `${label} (fallback: ${model})` : label;
    const modelTimeoutMs = nextModel ? Math.min(timeoutMs, 10_000) : timeoutMs;

    try {
      const result = await withTimeoutAndSignal(callLabel, modelTimeoutMs, signal, () =>
        withGeminiRetry(() => execute(model), maxAttemptsPerModel, signal, {
          baseDelayMs: options.baseDelayMs,
          maxDelayMs: options.maxDelayMs,
          retryOnRateLimit: true,
        })
      );
      return { result, modelUsed: model, fellBack };
    } catch (err) {
      if (isAbortError(err) || !isFallbackEligibleError(err)) {
        throw err;
      }

      const rateLimited = isRateLimitError(err);
      const status =
        extractHttpStatus(err) ??
        (rateLimited ? 429 : isTimeoutError(err) ? 504 : 503);
      const cooldownMs = markModelCoolingDown(model, err, scope);
      errors.push({ model, status, error: err });

      if (stopOnRateLimit && rateLimited) {
        if (scope === 'general') {
          console.error(
            `[FACTCHECK AI] ${label}: ${model} hit HTTP 429 quota/rate limit; cooling down ${Math.round(
              cooldownMs / 1000
            )}s.`
          );
        }
        throw err;
      }

      if (nextModel) {
        console.log(
          `[FACTCHECK AI] ${label}: ${model} returned HTTP ${status}; cooling down ${Math.round(
            cooldownMs / 1000
          )}s and switching to ${nextModel}.`
        );
      } else if (scope === 'general') {
        console.error(
          `[FACTCHECK AI] ${label}: ${model} failed (HTTP ${status}); cooling down ${Math.round(
            cooldownMs / 1000
          )}s; no compatible fallback models remaining.`
        );
      }
    }
  }

  const all429 = errors.length > 0 && errors.every((e) => e.status === 429);
  throw buildAllModelsUnavailableError(
    label,
    all429,
    errors.map((e) => e.model)
  );
}

export function parseJsonSafely<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1)) as T;
      } catch {
        return fallback;
      }
    }
    return fallback;
  }
}

export function sanitizeHttpUrl(candidate: string | undefined): string | null {
  if (!candidate || typeof candidate !== 'string') return null;
  try {
    const parsed = new URL(candidate.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}
