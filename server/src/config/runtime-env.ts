let runtimeEnv: Record<string, string | undefined> | null = null;

/**
 * Allows serverless runtimes (such as Cloudflare Workers) to bind env vars without global process.env writes.
 */
export function setRuntimeEnv(env: Record<string, unknown> | undefined | null): void {
  if (!env) return;
  const next: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === 'string') next[key] = value;
  }
  runtimeEnv = next;
}

export function getEnv(key: string): string | undefined {
  if (runtimeEnv && runtimeEnv[key] !== undefined) {
    return runtimeEnv[key];
  }
  if (typeof process !== 'undefined' && process.env && process.env[key] !== undefined) {
    return process.env[key];
  }
  return undefined;
}

export interface StartupEnvAudit {
  environment: string;
  missingRequired: string[];
  warnings: string[];
}

/**
 * Validates required infrastructure environment variables on boot without dumping secrets.
 */
export function validateStartupEnv(): StartupEnvAudit {
  const environment = (getEnv('NODE_ENV') || 'development').trim();
  const isProd = environment === 'production';

  const requiredKeys = [
    'SUPABASE_URL',
    'SUPABASE_ANON_KEY',
    'SUPABASE_SERVICE_ROLE_KEY',
    'GEMINI_API_KEY',
  ];
  const missingRequired = requiredKeys.filter((k) => {
    const val = getEnv(k)?.trim();
    return !val || val.startsWith('MISSING_');
  });

  const warnings: string[] = [];
  if (isProd && !getEnv('CORS_ORIGINS')?.trim()) {
    warnings.push('CORS_ORIGINS is empty in production; browser cross-origin requests will be rejected.');
  }
  if (isProd && getEnv('DATABASE_SSL_REJECT_UNAUTHORIZED') === 'false') {
    warnings.push('DATABASE_SSL_REJECT_UNAUTHORIZED is false in production; set true with DATABASE_SSL_CA.');
  }
  if (!getEnv('UPSTASH_REDIS_REST_URL')?.trim() || !getEnv('UPSTASH_REDIS_REST_TOKEN')?.trim()) {
    warnings.push('Upstash Redis credentials unset; using shared Supabase PostgreSQL L2 cache/rate-limit fallback.');
  }

  return { environment, missingRequired, warnings };
}
