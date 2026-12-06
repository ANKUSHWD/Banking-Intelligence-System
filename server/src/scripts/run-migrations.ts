import fs from 'fs';
import path from 'path';
import { closePgPool, getPgPool } from '../config/postgres.js';

function resolveMigrationsDir(): string {
  const candidates = [
    path.resolve(process.cwd(), '../database/migrations'),
    path.resolve(process.cwd(), 'database/migrations'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return candidates[0];
}

async function runMigrations() {
  const migrationsDir = resolveMigrationsDir();
  if (!fs.existsSync(migrationsDir)) {
    throw new Error(`Migrations directory not found: ${migrationsDir}`);
  }

  const targetArg = process.argv[2]?.trim();
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

  const selected = targetArg ? files.filter((f) => f === path.basename(targetArg)) : files;
  if (selected.length === 0) {
    throw new Error(targetArg ? `Migration file not found: ${targetArg}` : 'No .sql migrations found.');
  }

  const pool = getPgPool();
  const client = await pool.connect();

  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS public.schema_migrations (
        filename TEXT PRIMARY KEY,
        executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    for (const file of selected) {
      const { rows } = await client.query<{ filename: string }>(
        'SELECT filename FROM public.schema_migrations WHERE filename = $1',
        [file]
      );
      if (rows.length > 0 && !targetArg) {
        console.log(`⏭️  Skipping already applied migration: ${file}`);
        continue;
      }

      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      console.log(`🚀 Executing migration: ${file}...`);
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(
          `INSERT INTO public.schema_migrations (filename)
           VALUES ($1)
           ON CONFLICT (filename) DO UPDATE SET executed_at = NOW()`,
          [file]
        );
        await client.query('COMMIT');
        console.log(`✅ Applied migration: ${file}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }
  } finally {
    client.release();
    await closePgPool();
  }
}

runMigrations()
  .then(() => {
    console.log('\n🎉 Database migrations complete!');
    process.exit(0);
  })
  .catch((err) => {
    const msg = err?.message || String(err);
    console.error('❌ Migration failed:', msg);
    if (/ENOTFOUND|ENETUNREACH|EAI_AGAIN/i.test(msg) && /db\..+\.supabase\.co/i.test(process.env.DATABASE_URL || '')) {
      console.error(
        '👉 Hint: Supabase direct DB hosts (`db.<ref>.supabase.co`) are IPv6-only, and this machine has no IPv6 route.\n' +
          '   In Supabase Dashboard → Connect → Session pooler, copy the IPv4 Session Pooler URI (`aws-*.pooler.supabase.com:5432`) into `.env` as `DATABASE_URL`, then re-run `npm run db:migrate`.'
      );
    }
    process.exit(1);
  });
