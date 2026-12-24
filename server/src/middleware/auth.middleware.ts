import { NextFunction, Request, Response } from 'express';
import { SupabaseClient, User } from '@supabase/supabase-js';
import { getEnv } from '../config/runtime-env.js';
import { createUserSupabaseClient, supabase } from '../config/supabase.js';

export interface AuthenticatedRequest extends Request {
  authUser?: User;
  accessToken?: string;
  userSupabase?: SupabaseClient;
}

export function isAdminUser(user?: User | null): boolean {
  if (!user) return false;
  if (user.app_metadata?.role === 'admin') return true;
  const adminEmails = (getEnv('ADMIN_EMAILS') || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return Boolean(user.email && adminEmails.includes(user.email.toLowerCase()));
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
  if (!token) return null;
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
  try {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }

    const resolved = await resolveAuthFromToken(token);
    if (!resolved) {
      res.status(401).json({ error: 'Invalid or expired session. Please sign in again.' });
      return;
    }

    req.authUser = resolved.user;
    req.accessToken = token;
    req.userSupabase = resolved.userSupabase;
    next();
  } catch {
    res.status(401).json({ error: 'Authentication verification failed.' });
  }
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
    req.accessToken = token;
    req.userSupabase = resolved.userSupabase;
    next();
  } catch {
    res.status(401).json({ error: 'Authentication verification failed.' });
  }
}
