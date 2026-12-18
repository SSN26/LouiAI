export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export class CircuitBreakerOpenError extends Error {
  constructor(providerCode: string) {
    super(`Circuit breaker is OPEN for banking provider ${providerCode}`);
    this.name = 'CircuitBreakerOpenError';
  }
}

export class ProviderTimeoutError extends Error {
  constructor(providerCode: string, timeoutMs: number) {
    super(`Provider ${providerCode} timed out after ${timeoutMs}ms`);
    this.name = 'ProviderTimeoutError';
  }
}

export class CircuitBreaker {
  private state: CircuitState = 'CLOSED';
  private failureCount = 0;
  private openedAt = 0;

  constructor(
    private readonly providerCode: string,
    private readonly failureThreshold = 5,
    private readonly resetTimeoutMs = 30000,
  ) {}

  getState(): CircuitState {
    if (this.state === 'OPEN' && Date.now() - this.openedAt >= this.resetTimeoutMs) {
      this.state = 'HALF_OPEN';
    }
    return this.state;
  }

  async execute<T>(fn: () => Promise<T>): Promise<T> {
    const current = this.getState();
    if (current === 'OPEN') {
      throw new CircuitBreakerOpenError(this.providerCode);
    }

    try {
      const result = await fn();
      this.failureCount = 0;
      this.state = 'CLOSED';
      return result;
    } catch (err) {
      this.failureCount += 1;
      if (this.failureCount >= this.failureThreshold || current === 'HALF_OPEN') {
        this.state = 'OPEN';
        this.openedAt = Date.now();
      }
      throw err;
    }
  }
}

export async function withTimeout<T>(
  providerCode: string,
  timeoutMs: number,
  fn: () => Promise<T>,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      fn(),
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new ProviderTimeoutError(providerCode, timeoutMs)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function retryWithBackoff<T>(
  retries: number,
  baseDelayMs: number,
  fn: () => Promise<T>,
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof CircuitBreakerOpenError || attempt >= retries) {
        throw err;
      }
      const jitter = Math.floor(Math.random() * 50);
      await new Promise((r) => setTimeout(r, baseDelayMs * 2 ** attempt + jitter));
      attempt += 1;
    }
  }
}
