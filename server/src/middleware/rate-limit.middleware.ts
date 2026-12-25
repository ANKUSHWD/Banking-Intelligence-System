import { NextFunction, Request, Response } from 'express';
import { AuthenticatedRequest } from './auth.middleware.js';
import { checkMultiFactorRateLimit, extractRateLimitFactors } from './security-waf.js';

export interface RateLimiterOptions {
  name: string;
  windowMs: number;
  max: number;
  extraKeyResolver?: (req: Request) => string | undefined;
}

/**
 * Multi-factor fixed-window rate limiter across IP + User + Device + Session.
 * Uses Upstash Redis / Supabase Postgres via CacheService for horizontal scaling,
 * falling back to bounded local memory.
 */
export function createRateLimiter({ name, windowMs, max, extraKeyResolver }: RateLimiterOptions) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const authReq = req as AuthenticatedRequest;
    const factors = extractRateLimitFactors({
      getHeader: (h) => req.header(h),
      clientIp: req.ip || req.socket.remoteAddress,
      userId: authReq.authUser?.id,
      accessToken: authReq.accessToken,
    });
    const extraKey = extraKeyResolver?.(req);
    const result = await checkMultiFactorRateLimit({
      name,
      windowMs,
      max,
      factors,
      extraKey,
    });

    res.setHeader('X-RateLimit-Limit', String(result.limit));
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(result.resetAt / 1000)));
    res.setHeader('X-RateLimit-Factors', result.factorsUsed.join(','));

    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.resetSeconds));
      res.status(429).json({
        error: 'Too many requests. Please wait a moment and try again.',
        retryAfterSeconds: result.resetSeconds,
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

export const sensitiveResetLimiter = createRateLimiter({
  name: 'pw-reset',
  windowMs: 15 * 60_000,
  max: Number(process.env.RATE_LIMIT_RESET_MAX) || 5,
  extraKeyResolver: (req) =>
    typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : undefined,
});
