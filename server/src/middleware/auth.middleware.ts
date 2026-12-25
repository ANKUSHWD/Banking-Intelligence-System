import { NextFunction, Request, Response } from 'express';
import { SupabaseClient, User } from '@supabase/supabase-js';
import { getEnv } from '../config/runtime-env.js';
import { createUserSupabaseClient, supabase } from '../config/supabase.js';

export type UserRole = 'user' | 'analyst' | 'admin';

export const VALID_USER_ROLES = new Set<UserRole>(['user', 'analyst', 'admin']);

export interface AuthenticatedRequest extends Request {
  authUser?: User;
  authRole?: UserRole;
  accessToken?: string;
  userSupabase?: SupabaseClient;
}

export function resolveUserRole(user?: User | null): UserRole {
  if (!user) return 'user';
  const appRole = typeof user.app_metadata?.role === 'string'
    ? user.app_metadata.role.trim().toLowerCase()
    : '';
  if (appRole === 'admin') return 'admin';

  const adminEmails = (getEnv('ADMIN_EMAILS') || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (user.email && adminEmails.includes(user.email.toLowerCase())) {
    return 'admin';
  }

  if (appRole === 'analyst') return 'analyst';
  const analystEmails = (getEnv('ANALYST_EMAILS') || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (user.email && analystEmails.includes(user.email.toLowerCase())) {
    return 'analyst';
  }

  return 'user';
}

export function isAdminUser(user?: User | null): boolean {
  return resolveUserRole(user) === 'admin';
}

export function hasRequiredRole(user: User | null | undefined, allowedRoles: readonly UserRole[]): boolean {
  if (!user || allowedRoles.length === 0) return false;
  const role = resolveUserRole(user);
  if (role === 'admin') return true;
  return allowedRoles.includes(role);
}

export function validateJwtClaims(token: string): { ok: true } | { ok: false; expired: boolean; error: string } {
  if (!token || token.length > 8192) {
    return { ok: false, expired: false, error: 'Invalid or expired session. Please sign in again.' };
  }
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((p) => !p)) {
    return { ok: false, expired: false, error: 'Invalid or expired session. Please sign in again.' };
  }
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const payload = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
    if (!payload || typeof payload !== 'object' || typeof payload.sub !== 'string' || !payload.sub) {
      return { ok: false, expired: false, error: 'Invalid or expired session. Please sign in again.' };
    }
    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
      return { ok: false, expired: false, error: 'Invalid or expired session. Please sign in again.' };
    }
    if (payload.exp <= Math.floor(Date.now() / 1000)) {
      return { ok: false, expired: true, error: 'Session expired. Please sign in again.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, expired: false, error: 'Invalid or expired session. Please sign in again.' };
  }
}

const authFailBuckets = new Map<string, { count: number; resetAt: number }>();

function checkAuthFailureRateLimit(ip: string): number | null {
  const now = Date.now();
  if (authFailBuckets.size > 1000) {
    for (const [k, v] of authFailBuckets.entries()) {
      if (now >= v.resetAt) authFailBuckets.delete(k);
    }
  }
  const bucket = authFailBuckets.get(ip);
  if (!bucket || now >= bucket.resetAt) return null;
  if (bucket.count >= 30) {
    return Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
  }
  return null;
}

function recordAuthFailure(ip: string): void {
  const now = Date.now();
  const windowMs = 60_000;
  let bucket = authFailBuckets.get(ip);
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + windowMs };
    authFailBuckets.set(ip, bucket);
  }
  bucket.count += 1;
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

async function resolveAuthFromToken(token: string): Promise<{
  user: User;
  userSupabase: SupabaseClient;
} | null> {
  const claimCheck = validateJwtClaims(token);
  if (!claimCheck.ok) return null;

  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user) {
    return null;
  }
  return {
    user: data.user,
    userSupabase: createUserSupabaseClient(token),
  };
}

/**
 * Strictly requires a valid Supabase Auth Bearer token and derives req.authUser server-side.
 * Never trusts user_id from request body, query, or params.
 */
export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  try {
    const retryAfter = checkAuthFailureRateLimit(ip);
    if (retryAfter !== null) {
      res.setHeader('Retry-After', String(retryAfter));
      res.status(429).json({
        error: 'Too many authentication attempts. Please wait before trying again.',
        retryAfterSeconds: retryAfter,
      });
      return;
    }

    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }

    const claimCheck = validateJwtClaims(token);
    if (!claimCheck.ok) {
      recordAuthFailure(ip);
      res.status(401).json({ error: claimCheck.error });
      return;
    }

    const resolved = await resolveAuthFromToken(token);
    if (!resolved) {
      recordAuthFailure(ip);
      res.status(401).json({ error: 'Invalid or expired session. Please sign in again.' });
      return;
    }

    req.authUser = resolved.user;
    req.authRole = resolveUserRole(resolved.user);
    req.accessToken = token;
    req.userSupabase = resolved.userSupabase;
    next();
  } catch {
    recordAuthFailure(ip);
    res.status(401).json({ error: 'Authentication verification failed.' });
  }
}

/**
 * Requires an authenticated user holding one of the allowed RBAC roles ('admin' implicitly satisfies all roles).
 */
export function requireRole(...allowedRoles: UserRole[]) {
  return async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    await requireAuth(req, res, () => {
      if (!hasRequiredRole(req.authUser, allowedRoles)) {
        res.status(403).json({
          error: `Insufficient permissions. Required role: ${allowedRoles.join(' or ')}.`,
        });
        return;
      }
      next();
    });
  };
}

/**
 * Requires an authenticated admin user (`app_metadata.role === 'admin'` or email in `ADMIN_EMAILS`).
 */
export async function requireAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  await requireAuth(req, res, () => {
    if (!isAdminUser(req.authUser)) {
      res.status(403).json({
        error: 'Administrator privileges are required to modify global banking documents.',
      });
      return;
    }
    next();
  });
}

/**
 * Validates Authorization Bearer token if supplied (rejecting invalid tokens with 401),
 * while allowing unauthenticated calls when no Authorization header is sent.
 */
export async function optionalAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const rawAuth = req.headers.authorization;
    if (!rawAuth) {
      next();
      return;
    }

    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Malformed Authorization header.' });
      return;
    }

    const resolved = await resolveAuthFromToken(token);
    if (!resolved) {
      res.status(401).json({ error: 'Invalid or expired session. Please sign in again.' });
      return;
    }

    req.authUser = resolved.user;
    req.authRole = resolveUserRole(resolved.user);
    req.accessToken = token;
    req.userSupabase = resolved.userSupabase;
    next();
  } catch {
    res.status(401).json({ error: 'Authentication verification failed.' });
  }
}
