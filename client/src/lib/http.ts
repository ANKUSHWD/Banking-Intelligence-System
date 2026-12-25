export const SESSION_EXPIRED_EVENT = 'bankiq:session-expired';
const DEVICE_ID_STORAGE_KEY = 'bankiq-device-id';

export function getDeviceId(): string {
  if (typeof window === 'undefined') return 'server';
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && /^[A-Za-z0-9_-]{8,64}$/.test(existing)) {
      return existing;
    }
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, generated);
    return generated;
  } catch {
    return 'ephemeral-device';
  }
}

let deviceFetchInstalled = false;

export function installApiDeviceHeader(): void {
  if (typeof window === 'undefined' || deviceFetchInstalled) return;
  deviceFetchInstalled = true;
  const origFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const isSameOriginApi =
      urlStr.startsWith('/api/') ||
      (window.location?.origin ? urlStr.startsWith(`${window.location.origin}/api/`) : false);
    if (!isSameOriginApi) {
      return origFetch(input, init);
    }
    const headers = new Headers(
      init?.headers || (input instanceof Request ? input.headers : undefined)
    );
    if (!headers.has('X-Device-Id')) {
      headers.set('X-Device-Id', getDeviceId());
    }
    return origFetch(input, { ...init, headers });
  };
}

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
