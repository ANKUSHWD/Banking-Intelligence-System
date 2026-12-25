import crypto from 'crypto';
import { CacheService } from './cache.service.js';

export const PASSWORD_RESET_EXPIRY_MS = 15 * 60 * 1000; // 15 minutes (within 15-20 min policy)
export const PASSWORD_RESET_EXPIRY_SECONDS = 900;
export const PASSWORD_RESET_MAX_JWT_AGE_SECONDS = 20 * 60; // 20 minute ceiling for recovery JWTs

interface StoredResetRecord {
  tokenHash: string;
  emailHash: string;
  issuedAt: number;
  expiresAt: number;
  used: boolean;
}

const memResetRecords = new Map<string, StoredResetRecord>();
const memUsedMarkers = new Map<string, number>();

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function generateStrongResetToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

/**
 * Enforces HTTPS on password-reset links for all non-localhost origins.
 */
export function enforceHttpsResetUrl(
  rawOrigin: string | undefined,
  fallbackSiteUrl: string | undefined,
  isProduction: boolean
): { ok: true; redirectTo: string } | { ok: false; error: string } {
  const candidate = (rawOrigin || fallbackSiteUrl || '').trim().replace(/\/+$/, '');
  if (!candidate) {
    return isProduction
      ? { ok: false, error: 'HTTPS SITE_URL is required for password reset in production.' }
      : { ok: true, redirectTo: 'http://localhost:3000' };
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, error: 'Invalid password reset redirect URL.' };
  }

  const isLocal =
    parsed.hostname === 'localhost' ||
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === '[::1]';

  if (parsed.protocol === 'https:') {
    return { ok: true, redirectTo: parsed.origin };
  }

  if (parsed.protocol === 'http:' && !isLocal) {
    if (isProduction) {
      return { ok: false, error: 'Password reset requires an HTTPS connection.' };
    }
    parsed.protocol = 'https:';
    return { ok: true, redirectTo: parsed.origin };
  }

  if (parsed.protocol !== 'http:') {
    return { ok: false, error: 'Password reset redirect URL must use HTTPS.' };
  }

  // http://localhost is permitted only outside production unless ENFORCE_HTTPS=true
  if (isProduction) {
    return { ok: false, error: 'Password reset requires HTTPS in production.' };
  }
  return { ok: true, redirectTo: parsed.origin };
}

export async function issueResetTokenRecord(email: string, now = Date.now()): Promise<{
  token: string;
  tokenHash: string;
  expiresAt: number;
  expiresInSeconds: number;
}> {
  const token = generateStrongResetToken();
  const tokenHash = sha256Hex(token);
  const emailHash = sha256Hex(email.trim().toLowerCase());
  const record: StoredResetRecord = {
    tokenHash,
    emailHash,
    issuedAt: now,
    expiresAt: now + PASSWORD_RESET_EXPIRY_MS,
    used: false,
  };

  if (CacheService.isSharedBackendAvailable()) {
    await CacheService.setJson(`reset:tok:${tokenHash}`, record, PASSWORD_RESET_EXPIRY_SECONDS);
    await CacheService.setJson(`reset:latest:${emailHash}`, record, PASSWORD_RESET_EXPIRY_SECONDS);
  } else {
    memResetRecords.set(`tok:${tokenHash}`, record);
    memResetRecords.set(`latest:${emailHash}`, record);
  }

  return {
    token,
    tokenHash,
    expiresAt: record.expiresAt,
    expiresInSeconds: PASSWORD_RESET_EXPIRY_SECONDS,
  };
}

async function acquireSingleUseLock(markerKey: string, ttlMs: number): Promise<boolean> {
  if (CacheService.isSharedBackendAvailable()) {
    const res = await CacheService.incrementWindow(markerKey, ttlMs);
    return res.count === 1;
  }
  const now = Date.now();
  const existingExp = memUsedMarkers.get(markerKey);
  if (existingExp && now < existingExp) {
    return false;
  }
  memUsedMarkers.set(markerKey, now + ttlMs);
  return true;
}

async function readStoredResetRecord(cacheKey: string, memKey: string): Promise<StoredResetRecord | null> {
  if (CacheService.isSharedBackendAvailable()) {
    const cached = await CacheService.getJson<StoredResetRecord>(cacheKey);
    return cached.hit ? cached.value : null;
  }
  return memResetRecords.get(memKey) ?? null;
}

/**
 * Verifies expiry (15m) and atomically consumes a single-use reset token so replay is impossible.
 */
export async function verifyAndConsumeResetToken(
  rawToken: string,
  now = Date.now()
): Promise<{ ok: true; emailHash: string } | { ok: false; error: string }> {
  if (!rawToken || typeof rawToken !== 'string' || rawToken.length < 32 || rawToken.length > 256) {
    return { ok: false, error: 'Invalid password reset token format.' };
  }

  const tokenHash = sha256Hex(rawToken.trim());
  const record = await readStoredResetRecord(`reset:tok:${tokenHash}`, `tok:${tokenHash}`);

  if (!record) {
    return { ok: false, error: 'Password reset token is invalid or has expired.' };
  }
  if (record.used || now > record.expiresAt) {
    return { ok: false, error: 'Password reset token has expired or already been used.' };
  }

  const firstUse = await acquireSingleUseLock(`reset:used:${tokenHash}`, PASSWORD_RESET_EXPIRY_MS);
  if (!firstUse) {
    return { ok: false, error: 'Password reset token is single-use and has already been consumed.' };
  }

  const consumed: StoredResetRecord = { ...record, used: true };
  if (CacheService.isSharedBackendAvailable()) {
    await CacheService.setJson(`reset:tok:${tokenHash}`, consumed, PASSWORD_RESET_EXPIRY_SECONDS);
    await CacheService.setJson(`reset:latest:${record.emailHash}`, consumed, PASSWORD_RESET_EXPIRY_SECONDS);
  } else {
    memResetRecords.set(`tok:${tokenHash}`, consumed);
    memResetRecords.set(`latest:${record.emailHash}`, consumed);
  }

  return { ok: true, emailHash: record.emailHash };
}

/**
 * Enforces 15-20 minute lifetime and single-use consumption on an authenticated recovery JWT.
 */
export async function consumeRecoverySessionJwt(
  accessToken: string,
  userEmail: string | undefined,
  nowSec = Math.floor(Date.now() / 1000)
): Promise<{ ok: true } | { ok: false; error: string }> {
  const parts = accessToken.split('.');
  if (parts.length === 3 && parts[1]) {
    try {
      const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
      const payload = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
      if (typeof payload?.iat === 'number' && nowSec - payload.iat > PASSWORD_RESET_MAX_JWT_AGE_SECONDS) {
        return {
          ok: false,
          error: 'Password reset link has expired (15–20 minute limit exceeded). Request a new reset email.',
        };
      }
    } catch {
      return { ok: false, error: 'Invalid recovery session token.' };
    }
  }

  // Enforce strict single-use consumption on the active recovery JWT
  const jwtDigest = sha256Hex(accessToken);
  const firstJwtUse = await acquireSingleUseLock(`reset:jwt:${jwtDigest}`, PASSWORD_RESET_MAX_JWT_AGE_SECONDS * 1000);
  if (!firstJwtUse) {
    return { ok: false, error: 'Password reset link is single-use and has already been used.' };
  }

  // If a server-side 15m reset record exists for this email, verify expiry + single-use as well
  if (userEmail) {
    const emailHash = sha256Hex(userEmail.trim().toLowerCase());
    const latest = await readStoredResetRecord(`reset:latest:${emailHash}`, `latest:${emailHash}`);
    if (latest) {
      if (Date.now() > latest.expiresAt) {
        return { ok: false, error: 'Password reset window (15 minutes) has expired. Please request a new link.' };
      }
      if (latest.used) {
        return { ok: false, error: 'This password reset link has already been used.' };
      }
      const consumed: StoredResetRecord = { ...latest, used: true };
      if (CacheService.isSharedBackendAvailable()) {
        await CacheService.setJson(`reset:latest:${emailHash}`, consumed, PASSWORD_RESET_EXPIRY_SECONDS);
        await CacheService.setJson(`reset:tok:${latest.tokenHash}`, consumed, PASSWORD_RESET_EXPIRY_SECONDS);
      } else {
        memResetRecords.set(`latest:${emailHash}`, consumed);
        memResetRecords.set(`tok:${latest.tokenHash}`, consumed);
      }
    }
  }

  return { ok: true };
}
