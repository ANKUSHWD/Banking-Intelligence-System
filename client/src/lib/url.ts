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
