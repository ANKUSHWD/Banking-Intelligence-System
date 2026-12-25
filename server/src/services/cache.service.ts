import { getEnv } from '../config/runtime-env.js';
import { supabase } from '../config/supabase.js';

interface MemoryEntry {
  value: unknown;
  expiresAt: number;
}

const MAX_MEMORY_ENTRIES = 250;
const MAX_COUNTER_ENTRIES = 5000;
const REDIS_FETCH_TIMEOUT_MS = 1500;
const SHARED_L1_TTL_MS = 5_000;

/**
 * Distributed cache & rate-limit counter service.
 * Priority:
 *  1) Upstash Redis REST (`UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`)
 *  2) Shared Supabase PostgreSQL (`shared_cache_entries` & `increment_shared_rate_limit` RPC)
 *     so horizontal instances (Express / Cloudflare Workers) share state out-of-the-box
 *  3) Bounded local memory only when neither Redis nor Supabase is configured.
 */
export class CacheService {
  private static memory = new Map<string, MemoryEntry>();
  private static counters = new Map<string, { count: number; resetAt: number }>();

  static isRedisConfigured(): boolean {
    const url = getEnv('UPSTASH_REDIS_REST_URL')?.trim();
    const token = getEnv('UPSTASH_REDIS_REST_TOKEN')?.trim();
    return Boolean(url && token);
  }

  static isPostgresSharedConfigured(): boolean {
    const url = getEnv('SUPABASE_URL')?.trim();
    const key = getEnv('SUPABASE_SERVICE_ROLE_KEY')?.trim();
    return Boolean(url && key && url !== 'MISSING_URL');
  }

  static isSharedBackendAvailable(): boolean {
    return this.isRedisConfigured() || this.isPostgresSharedConfigured();
  }

  static getBackendMode(): 'redis' | 'postgres' | 'memory' {
    if (this.isRedisConfigured()) return 'redis';
    if (this.isPostgresSharedConfigured()) return 'postgres';
    return 'memory';
  }

  private static pruneMemoryIfNeeded(): void {
    if (this.memory.size < MAX_MEMORY_ENTRIES) return;
    const now = Date.now();
    for (const [k, entry] of this.memory.entries()) {
      if (now >= entry.expiresAt) this.memory.delete(k);
    }
    if (this.memory.size >= MAX_MEMORY_ENTRIES) {
      const oldestKey = this.memory.keys().next().value;
      if (oldestKey) this.memory.delete(oldestKey);
    }
  }

  private static pruneCountersIfNeeded(): void {
    if (this.counters.size < MAX_COUNTER_ENTRIES) return;
    const now = Date.now();
    for (const [k, bucket] of this.counters.entries()) {
      if (now >= bucket.resetAt) this.counters.delete(k);
    }
    if (this.counters.size >= MAX_COUNTER_ENTRIES) {
      const oldestKey = this.counters.keys().next().value;
      if (oldestKey) this.counters.delete(oldestKey);
    }
  }

  private static async redisCommand<T = unknown>(args: (string | number)[]): Promise<T | null> {
    const url = getEnv('UPSTASH_REDIS_REST_URL')?.trim().replace(/\/+$/, '');
    const token = getEnv('UPSTASH_REDIS_REST_TOKEN')?.trim();
    if (!url || !token) return null;

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
    const timer = controller ? setTimeout(() => controller.abort(), REDIS_FETCH_TIMEOUT_MS) : undefined;
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(args),
        signal: controller?.signal,
      });
      if (!resp.ok) return null;
      const data = (await resp.json()) as { result?: T; error?: string };
      if (data?.error) return null;
      return data?.result ?? null;
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  static async getJson<T>(
    key: string
  ): Promise<{ hit: true; value: T; source: 'redis' | 'postgres' | 'memory' } | { hit: false }> {
    const mem = this.memory.get(key);
    if (mem && Date.now() < mem.expiresAt) {
      return { hit: true, value: mem.value as T, source: 'memory' };
    }
    if (mem) {
      this.memory.delete(key);
    }

    if (this.isRedisConfigured()) {
      const raw = await this.redisCommand<string>(['GET', key]);
      if (typeof raw === 'string' && raw.length > 0) {
        try {
          const parsed = JSON.parse(raw) as T;
          this.pruneMemoryIfNeeded();
          this.memory.set(key, { value: parsed, expiresAt: Date.now() + SHARED_L1_TTL_MS });
          return { hit: true, value: parsed, source: 'redis' };
        } catch {
          // Ignore malformed cache payload and treat as miss
        }
      }
      return { hit: false };
    }

    if (this.isPostgresSharedConfigured()) {
      try {
        const nowIso = new Date().toISOString();
        const { data, error } = await supabase
          .from('shared_cache_entries')
          .select('value_json, expires_at')
          .eq('cache_key', key)
          .gt('expires_at', nowIso)
          .maybeSingle();

        if (!error && data && data.value_json !== undefined) {
          const remainingMs = Math.max(0, Date.parse(data.expires_at) - Date.now());
          if (remainingMs > 0) {
            this.pruneMemoryIfNeeded();
            this.memory.set(key, {
              value: data.value_json,
              expiresAt: Date.now() + Math.min(SHARED_L1_TTL_MS, remainingMs),
            });
            return { hit: true, value: data.value_json as T, source: 'postgres' };
          }
        }
      } catch {
        // Non-blocking fallback on transient DB failure
      }
    }

    return { hit: false };
  }

  static async setJson<T>(key: string, value: T, ttlMs: number): Promise<void> {
    const safeTtlMs = Math.max(1000, ttlMs);
    this.pruneMemoryIfNeeded();

    if (this.isRedisConfigured()) {
      this.memory.set(key, { value, expiresAt: Date.now() + Math.min(SHARED_L1_TTL_MS, safeTtlMs) });
      const ttlSeconds = Math.max(1, Math.ceil(safeTtlMs / 1000));
      await this.redisCommand(['SET', key, JSON.stringify(value), 'EX', ttlSeconds]);
      return;
    }

    if (this.isPostgresSharedConfigured()) {
      this.memory.set(key, { value, expiresAt: Date.now() + Math.min(SHARED_L1_TTL_MS, safeTtlMs) });
      try {
        const nowIso = new Date().toISOString();
        const expiresAtIso = new Date(Date.now() + safeTtlMs).toISOString();
        await supabase.from('shared_cache_entries').upsert(
          {
            cache_key: key,
            value_json: value as any,
            expires_at: expiresAtIso,
            updated_at: nowIso,
          },
          { onConflict: 'cache_key' }
        );
      } catch {
        // Keep L1 cache populated even if L2 write fails transiently
      }
      return;
    }

    this.memory.set(key, { value, expiresAt: Date.now() + safeTtlMs });
  }

  static async del(key: string): Promise<void> {
    this.memory.delete(key);
    if (this.isRedisConfigured()) {
      await this.redisCommand(['DEL', key]);
      return;
    }
    if (this.isPostgresSharedConfigured()) {
      try {
        await supabase.from('shared_cache_entries').delete().eq('cache_key', key);
      } catch {
        // Ignore transient cleanup failure
      }
    }
  }

  /**
   * Shared fixed-window counter for horizontal rate limiting.
   * Uses Redis INCR/EXPIRE when configured, otherwise Supabase Postgres atomic RPC,
   * falling back to local memory only if neither shared backend is available.
   */
  static async incrementWindow(
    key: string,
    windowMs: number
  ): Promise<{ count: number; resetAt: number; backend: 'redis' | 'postgres' | 'memory' }> {
    const now = Date.now();
    if (this.isRedisConfigured()) {
      const count = await this.redisCommand<number>(['INCR', key]);
      if (typeof count === 'number' && Number.isFinite(count)) {
        const ttlSec = Math.max(1, Math.ceil(windowMs / 1000));
        if (count === 1) {
          await this.redisCommand(['EXPIRE', key, ttlSec]);
        }
        return { count, resetAt: now + windowMs, backend: 'redis' };
      }
    }

    if (this.isPostgresSharedConfigured()) {
      try {
        const { data, error } = await supabase.rpc('increment_shared_rate_limit', {
          p_key: key,
          p_window_ms: windowMs,
        });
        const row = Array.isArray(data) ? data[0] : data;
        if (!error && row && typeof row.request_count === 'number') {
          const resetMs = row.reset_at ? Date.parse(row.reset_at) : now + windowMs;
          return {
            count: row.request_count,
            resetAt: Number.isFinite(resetMs) ? resetMs : now + windowMs,
            backend: 'postgres',
          };
        }
      } catch {
        // Fall through to local counter only if RPC is unreachable
      }
    }

    this.pruneCountersIfNeeded();
    let bucket = this.counters.get(key);
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + windowMs };
      this.counters.set(key, bucket);
    }
    bucket.count += 1;
    return { count: bucket.count, resetAt: bucket.resetAt, backend: 'memory' };
  }

  static clearMemory(): void {
    this.memory.clear();
    this.counters.clear();
  }
}
