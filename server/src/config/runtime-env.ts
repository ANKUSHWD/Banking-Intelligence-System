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
