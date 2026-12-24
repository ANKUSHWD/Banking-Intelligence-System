import fs from 'fs';
import pg from 'pg';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

const { Pool } = pg;

let pool: pg.Pool | null = null;

function isLocalDbUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

function readCaPem(caInput: string): string | undefined {
  if (caInput.includes('BEGIN CERTIFICATE')) {
    return caInput.replace(/\\n/g, '\n');
  }
  const candidates = [
    caInput,
    path.resolve(process.cwd(), caInput),
    path.resolve(process.cwd(), '..', caInput),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      return fs.readFileSync(p, 'utf8');
    }
  }
  return undefined;
}

function isSupabaseDbUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host.endsWith('.supabase.co') || host.endsWith('.supabase.com');
  } catch {
    return false;
  }
}

function resolveSslConfig(databaseUrl: string): false | { rejectUnauthorized: boolean; ca?: string } {
  if (isLocalDbUrl(databaseUrl)) return false;

  const rawCa = process.env.DATABASE_SSL_CA?.trim();
  if (rawCa) {
    const ca = readCaPem(rawCa);
    if (!ca) {
      throw new Error(`DATABASE_SSL_CA could not be loaded from "${rawCa}".`);
    }
    return {
      rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false',
      ca,
    };
  }

  // Automatically pin Supabase Root 2021 CA when bundled cert exists and strict TLS isn't disabled
  if (isSupabaseDbUrl(databaseUrl) && process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false') {
    const bundledCa = readCaPem('database/certs/prod-ca-2021.crt');
    if (bundledCa) {
      return { rejectUnauthorized: true, ca: bundledCa };
    }
  }

  return {
    rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED === 'true',
  };
}

/**
 * Returns a shared pg.Pool instance configured from DATABASE_URL with SSL for managed Postgres.
 */
export function getPgPool(): pg.Pool {
  if (pool) return pool;

  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is not configured in .env');
  }

  pool = new Pool({
    connectionString: databaseUrl,
    ssl: resolveSslConfig(databaseUrl),
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
    statement_timeout: 30_000,
    query_timeout: 30_000,
  });

  pool.on('error', (err) => {
    console.error('[Postgres Pool] Unexpected idle client error:', err.message);
  });

  return pool;
}

export async function closePgPool(): Promise<void> {
  if (pool) {
    const closing = pool;
    pool = null;
    await closing.end();
  }
}
