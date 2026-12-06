import { NextFunction, Request, Response } from 'express';
import { AuthenticatedRequest } from './auth.middleware.js';

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

export interface RateLimiterOptions {
  name: string;
  windowMs: number;
  max: number;
}

/**
 * Lightweight in-memory fixed-window rate limiter for sensitive API endpoints.
 */
export function createRateLimiter({ name, windowMs, max }: RateLimiterOptions) {
  const buckets = new Map<string, RateLimitBucket>();

  // Periodic cleanup with unref() so background timers never block process exit
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets.entries()) {
      if (now >= bucket.resetAt) buckets.delete(key);
    }
  }, Math.max(windowMs, 60_000));
  cleanup.unref?.();

  return (req: Request, res: Response, next: NextFunction): void => {
    const authReq = req as AuthenticatedRequest;
    const identity = authReq.authUser?.id || req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${name}:${identity}`;
    const now = Date.now();

    let bucket = buckets.get(key);
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, max - bucket.count);
    const resetSeconds = Math.ceil((bucket.resetAt - now) / 1000);

    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > max) {
      res.setHeader('Retry-After', String(Math.max(1, resetSeconds)));
      res.status(429).json({
        error: 'Too many requests. Please wait a moment and try again.',
        retryAfterSeconds: Math.max(1, resetSeconds),
      });
      return;
    }

    next();
  };
}

export const sensitiveAiLimiter = createRateLimiter({
  name: 'ai',
  windowMs: 60_000,
  max: Number(process.env.RATE_LIMIT_AI_MAX) || 30,
});

export const sensitiveWriteLimiter = createRateLimiter({
  name: 'write',
  windowMs: 60_000,
  max: Number(process.env.RATE_LIMIT_WRITE_MAX) || 60,
});
