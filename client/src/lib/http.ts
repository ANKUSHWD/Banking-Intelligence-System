export const SESSION_EXPIRED_EVENT = 'bankiq:session-expired';

export function dispatchSessionExpired(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
  }
}

export async function safeReadJson<T = any>(res: Response): Promise<T | null> {
  try {
    const raw = await res.text();
    const trimmed = raw.trim();
    if (!trimmed) return null;
    return JSON.parse(trimmed) as T;
  } catch {
    return null;
  }
}

export function isNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  const msg = String((err as any)?.message || err || '');
  return /failed to fetch|networkerror|load failed|network request failed|err_internet_disconnected/i.test(msg);
}

export function formatApiError(res: Response | null, data: any, fallback: string): string {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'You appear to be offline. Check your internet connection and try again.';
  }
  if (res?.status === 401) {
    dispatchSessionExpired();
    return data?.error || 'Your session has expired. Please sign in again.';
  }
  if (res?.status === 429) {
    const retry = typeof data?.retryAfterSeconds === 'number' ? ` Retry in ${data.retryAfterSeconds}s.` : '';
    return data?.error || `Too many requests right now.${retry}`;
  }
  if (res && res.status >= 500) {
    return data?.error || `Server encountered a temporary error (HTTP ${res.status}). Please try again.`;
  }
  return data?.error || fallback;
}
