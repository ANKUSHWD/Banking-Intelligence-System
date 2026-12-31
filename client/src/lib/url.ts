/**
 * Allows only http:// and https:// URLs to prevent javascript:/data: XSS in anchor hrefs.
 */
export function safeHttpUrl(url?: string | null): string | undefined {
  if (!url || typeof url !== 'string') return undefined;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Validates same-origin internal redirect paths to prevent open redirects.
 * Rejects external URLs, protocol-relative URLs (//), backslashes, and auth routes.
 */
export function sanitizeRedirectPath(raw?: string | null, fallback = '/chat'): string {
  if (!raw || typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return fallback;
  }
  if (/[\u0000-\u001f\u007f\\]/.test(trimmed)) {
    return fallback;
  }
  try {
    const parsed = new URL(trimmed, 'https://bankiq.local');
    if (parsed.origin !== 'https://bankiq.local') {
      return fallback;
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, '') || '/';
    if (cleanPath === '/' || cleanPath === '/login' || cleanPath === '/signup') {
      return fallback;
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}
