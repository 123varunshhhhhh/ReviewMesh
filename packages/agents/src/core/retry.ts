export interface RetryOptions {
  maxRetries: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterRatio?: number;
  shouldRetry?: (err: unknown, attempt: number) => boolean;
  onRetry?: (err: unknown, attempt: number, delayMs: number) => void;
}

export function computeBackoffDelayMs(
  attempt: number,
  baseDelayMs: number,
  maxDelayMs: number,
  jitterRatio: number,
): number {
  const exponential = Math.min(maxDelayMs, baseDelayMs * 2 ** Math.max(0, attempt - 1));
  const jitter = exponential * jitterRatio * Math.random();
  return Math.round(exponential + jitter);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function retryWithBackoff<T>(
  operation: (attempt: number) => Promise<T>,
  options: RetryOptions,
): Promise<T> {
  const baseDelayMs = options.baseDelayMs ?? 250;
  const maxDelayMs = options.maxDelayMs ?? 8000;
  const jitterRatio = options.jitterRatio ?? 0.2;

  let lastError: unknown;
  const totalAttempts = Math.max(1, options.maxRetries + 1);

  for (let attempt = 1; attempt <= totalAttempts; attempt += 1) {
    try {
      return await operation(attempt);
    } catch (err) {
      lastError = err;
      const hasMoreAttempts = attempt < totalAttempts;
      const allowedToRetry = options.shouldRetry ? options.shouldRetry(err, attempt) : true;

      if (!hasMoreAttempts || !allowedToRetry) {
        break;
      }

      const delayMs = computeBackoffDelayMs(attempt, baseDelayMs, maxDelayMs, jitterRatio);
      options.onRetry?.(err, attempt, delayMs);
      await sleep(delayMs);
    }
  }

  throw lastError;
}
