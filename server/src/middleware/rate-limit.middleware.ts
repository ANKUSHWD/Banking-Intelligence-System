import { NextFunction, Request, Response } from 'express';
import { AuthenticatedRequest } from './auth.middleware.js';
import { CacheService } from '../services/cache.service.js';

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
 * Fixed-window rate limiter for sensitive API endpoints.
 * Uses Redis INCR/EXPIRE via CacheService when Upstash Redis is configured
 * for multi-instance horizontal scaling, falling back to bounded local memory.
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

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const authReq = req as AuthenticatedRequest;
    const identity = authReq.authUser?.id || req.ip || req.socket.remoteAddress || 'unknown';
    const windowBucket = Math.floor(Date.now() / windowMs);
    const key = `rl:${name}:${identity}:${windowBucket}`;
    const now = Date.now();

    let count: number;
    let resetAt: number;

    if (CacheService.isSharedBackendAvailable()) {
      const distributed = await CacheService.incrementWindow(key, windowMs);
      count = distributed.count;
      resetAt = CacheService.isRedisConfigured() ? (windowBucket + 1) * windowMs : distributed.resetAt;
    } else {
      const memKey = `${name}:${identity}`;
      if (buckets.size > 5000) {
        for (const [k, b] of buckets.entries()) {
          if (now >= b.resetAt) buckets.delete(k);
        }
        if (buckets.size > 5000) {
          const oldest = buckets.keys().next().value;
          if (oldest) buckets.delete(oldest);
        }
      }

      let bucket = buckets.get(memKey);
      if (!bucket || now >= bucket.resetAt) {
        bucket = { count: 0, resetAt: now + windowMs };
        buckets.set(memKey, bucket);
      }

      bucket.count += 1;
      count = bucket.count;
      resetAt = bucket.resetAt;
    }

    const remaining = Math.max(0, max - count);
    const resetSeconds = Math.max(1, Math.ceil((resetAt - now) / 1000));

    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(resetAt / 1000)));

    if (count > max) {
      res.setHeader('Retry-After', String(resetSeconds));
      res.status(429).json({
        error: 'Too many requests. Please wait a moment and try again.',
        retryAfterSeconds: resetSeconds,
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
