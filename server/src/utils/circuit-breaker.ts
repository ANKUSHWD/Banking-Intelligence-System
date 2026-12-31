export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface CircuitBreakerOptions {
  name: string;
  failureThreshold?: number;
  cooldownMs?: number;
  isFailure?: (err: unknown) => boolean;
}

export interface CircuitBreakerSnapshot {
  name: string;
  state: CircuitState;
  consecutiveFailures: number;
  failureThreshold: number;
  cooldownMs: number;
  openedAt: string | null;
  nextAttemptAt: string | null;
  totalCalls: number;
  totalFailures: number;
  totalShortCircuited: number;
}

export class CircuitOpenError extends Error {
  readonly retryAfterSeconds: number;

  constructor(name: string, retryAfterMs: number) {
    const retrySec = Math.max(1, Math.ceil(retryAfterMs / 1000));
    super(`Upstream service '${name}' circuit is OPEN. Retry in ${retrySec}s.`);
    this.name = 'CircuitOpenError';
    this.retryAfterSeconds = retrySec;
  }
}

export function isCircuitOpenError(err: unknown): err is CircuitOpenError {
  return err instanceof CircuitOpenError || (err instanceof Error && err.name === 'CircuitOpenError');
}

/**
 * Lightweight state-machine circuit breaker for external AI/HTTP dependencies.
 */
export class CircuitBreaker {
  readonly name: string;
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  private readonly isFailure: (err: unknown) => boolean;

  private state: CircuitState = 'CLOSED';
  private consecutiveFailures = 0;
  private openedAtMs = 0;
  private halfOpenProbeInFlight = false;
  private totalCalls = 0;
  private totalFailures = 0;
  private totalShortCircuited = 0;

  constructor(options: CircuitBreakerOptions) {
    this.name = options.name;
    this.failureThreshold = options.failureThreshold ?? 4;
    this.cooldownMs = options.cooldownMs ?? 30_000;
    this.isFailure = options.isFailure ?? (() => true);
  }

  canAttempt(now = Date.now()): boolean {
    if (this.state === 'CLOSED') return true;
    if (this.state === 'OPEN') {
      if (now - this.openedAtMs >= this.cooldownMs) {
        this.state = 'HALF_OPEN';
        this.halfOpenProbeInFlight = true;
        return true;
      }
      return false;
    }
    if (!this.halfOpenProbeInFlight) {
      this.halfOpenProbeInFlight = true;
      return true;
    }
    return false;
  }

  recordSuccess(): void {
    this.state = 'CLOSED';
    this.consecutiveFailures = 0;
    this.openedAtMs = 0;
    this.halfOpenProbeInFlight = false;
  }

  recordFailure(err?: unknown, now = Date.now()): void {
    if (err !== undefined && !this.isFailure(err)) {
      this.halfOpenProbeInFlight = false;
      return;
    }
    this.totalFailures += 1;
    this.consecutiveFailures += 1;
    this.halfOpenProbeInFlight = false;

    if (this.state === 'HALF_OPEN' || this.consecutiveFailures >= this.failureThreshold) {
      this.state = 'OPEN';
      this.openedAtMs = now;
    }
  }

  async execute<T>(fn: () => Promise<T>): Promise<T> {
    const now = Date.now();
    this.totalCalls += 1;
    if (!this.canAttempt(now)) {
      this.totalShortCircuited += 1;
      throw new CircuitOpenError(this.name, this.cooldownMs - (now - this.openedAtMs));
    }

    try {
      const result = await fn();
      this.recordSuccess();
      return result;
    } catch (err) {
      this.recordFailure(err);
      throw err;
    }
  }

  getSnapshot(): CircuitBreakerSnapshot {
    return {
      name: this.name,
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
      failureThreshold: this.failureThreshold,
      cooldownMs: this.cooldownMs,
      openedAt: this.openedAtMs ? new Date(this.openedAtMs).toISOString() : null,
      nextAttemptAt: this.state === 'OPEN' && this.openedAtMs
        ? new Date(this.openedAtMs + this.cooldownMs).toISOString()
        : null,
      totalCalls: this.totalCalls,
      totalFailures: this.totalFailures,
      totalShortCircuited: this.totalShortCircuited,
    };
  }

  reset(): void {
    this.state = 'CLOSED';
    this.consecutiveFailures = 0;
    this.openedAtMs = 0;
    this.halfOpenProbeInFlight = false;
    this.totalCalls = 0;
    this.totalFailures = 0;
    this.totalShortCircuited = 0;
  }
}

function isUpstreamTransientOrQuotaError(err: unknown): boolean {
  const msg = String((err as any)?.message || err || '');
  // Client/validation errors should not trip the upstream breaker
  if (/GEMINI_API_KEY|Cannot embed empty text/i.test(msg)) return false;
  return true;
}

export const geminiChatBreaker = new CircuitBreaker({
  name: 'gemini_rag',
  failureThreshold: 4,
  cooldownMs: 30_000,
  isFailure: isUpstreamTransientOrQuotaError,
});

export const geminiEmbeddingBreaker = new CircuitBreaker({
  name: 'gemini_embedding',
  failureThreshold: 4,
  cooldownMs: 30_000,
  isFailure: isUpstreamTransientOrQuotaError,
});

export function getAllCircuitBreakers(): CircuitBreakerSnapshot[] {
  return [geminiChatBreaker.getSnapshot(), geminiEmbeddingBreaker.getSnapshot()];
}
