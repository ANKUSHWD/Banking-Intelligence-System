import { supabase } from '../config/supabase.js';
import { CacheService } from '../services/cache.service.js';

const SITEMAP_CACHE_TTL_MS = 3_600_000;

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function toW3cDate(raw?: string | null): string | null {
  if (!raw) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : null;
}

/**
 * Generates an XML sitemap containing core static routes plus active credit/debit card profile pages.
 */
export async function buildSitemapXml(origin: string): Promise<string> {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const cacheKey = `sitemap:v2:${cleanOrigin}`;
  const cached = await CacheService.getJson<string>(cacheKey);
  if (cached.hit && typeof cached.value === 'string') {
    return cached.value;
  }

  const urls: Array<{ loc: string; changefreq: string; priority: string; lastmod?: string | null }> = [
    { loc: `${cleanOrigin}/`, changefreq: 'weekly', priority: '1.0' },
    { loc: `${cleanOrigin}/cards`, changefreq: 'weekly', priority: '0.9' },
    { loc: `${cleanOrigin}/loans`, changefreq: 'monthly', priority: '0.8' },
    { loc: `${cleanOrigin}/privacy`, changefreq: 'monthly', priority: '0.4' },
    { loc: `${cleanOrigin}/terms`, changefreq: 'monthly', priority: '0.4' },
  ];

  try {
    const { data, error } = await supabase
      .from('banking_products')
      .select('id, updated_at')
      .eq('is_active', true)
      .in('category', ['credit_card', 'debit_card'])
      .order('updated_at', { ascending: false })
      .limit(1000);

    if (!error && Array.isArray(data)) {
      for (const row of data) {
        if (!row?.id) continue;
        urls.push({
          loc: `${cleanOrigin}/cards/${encodeURIComponent(String(row.id))}`,
          changefreq: 'weekly',
          priority: '0.7',
          lastmod: toW3cDate(row.updated_at),
        });
      }
    }
  } catch {
    // Serve core sitemap routes cleanly if DB lookup fails transiently
  }

  const entries = urls
    .map((u) => {
      const lastmodTag = u.lastmod ? `\n    <lastmod>${escapeXml(u.lastmod)}</lastmod>` : '';
      return `  <url>\n    <loc>${escapeXml(u.loc)}</loc>${lastmodTag}\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`;
  await CacheService.setJson(cacheKey, xml, SITEMAP_CACHE_TTL_MS);
  return xml;
}
