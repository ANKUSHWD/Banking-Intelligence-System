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
    ssl: isLocalDbUrl(databaseUrl) ? false : { rejectUnauthorized: false },
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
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
