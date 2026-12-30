import { lazy, ComponentType } from 'react';

const CHUNK_RELOAD_KEY = 'bankiq_chunk_reload_at';
const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

export function isChunkLoadError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk [\w-]+ failed/i.test(
    msg
  );
}

/**
 * Wraps React.lazy with a single retry and a cooldown-guarded page reload
 * when a stale deployment or transient network error breaks a dynamic chunk import.
 */
export function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>
) {
  return lazy(async () => {
    try {
      return await factory();
    } catch (firstErr) {
      if (!isChunkLoadError(firstErr)) {
        throw firstErr;
      }

      // Brief retry in case of transient network hiccup
      await new Promise((r) => setTimeout(r, 250));
      try {
        return await factory();
      } catch (secondErr) {
        if (typeof window !== 'undefined' && isChunkLoadError(secondErr)) {
          try {
            const lastReload = Number(window.sessionStorage.getItem(CHUNK_RELOAD_KEY) || '0');
            const now = Date.now();
            if (!lastReload || now - lastReload > CHUNK_RELOAD_COOLDOWN_MS) {
              window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
              window.location.reload();
              // Keep promise pending while browser reloads so ErrorBoundary doesn't flash
              return await new Promise<{ default: T }>(() => {});
            }
          } catch {
            // sessionStorage unavailable (private mode); fall through to ErrorBoundary
          }
        }
        throw secondErr;
      }
    }
  });
}
