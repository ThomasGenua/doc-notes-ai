/**
 * Retry an async operation with exponential backoff and jitter.
 * Intended for transient network/database errors (5xx, fetch failures).
 */
export interface RetryOptions {
  retries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** Return true to retry, false to fail immediately. */
  shouldRetry?: (err: unknown, attempt: number) => boolean;
  onRetry?: (err: unknown, attempt: number, delayMs: number) => void;
}

const DEFAULT_SHOULD_RETRY = (err: unknown) => {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  if (msg.includes("failed to fetch") || msg.includes("network")) return true;
  if (msg.includes("timeout")) return true;
  // Postgres / PostgREST 5xx and transient errors
  if (/\b(5\d\d)\b/.test(msg)) return true;
  if (msg.includes("rate limit") || msg.includes("429")) return true;
  return false;
};

export async function retry<T>(
  fn: () => Promise<T>,
  opts: RetryOptions = {}
): Promise<T> {
  const retries = opts.retries ?? 3;
  const baseDelay = opts.baseDelayMs ?? 250;
  const maxDelay = opts.maxDelayMs ?? 4000;
  const shouldRetry = opts.shouldRetry ?? DEFAULT_SHOULD_RETRY;

  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt === retries || !shouldRetry(err, attempt)) throw err;
      const exp = Math.min(maxDelay, baseDelay * 2 ** attempt);
      const jitter = Math.random() * exp * 0.3;
      const delay = Math.round(exp + jitter);
      opts.onRetry?.(err, attempt + 1, delay);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}
