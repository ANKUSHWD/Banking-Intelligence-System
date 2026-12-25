import crypto from 'crypto';
import { CacheService } from '../services/cache.service.js';
import { logStructured } from '../utils/telemetry.js';

export type HeaderGetter = (name: string) => string | undefined;

export interface RateLimitFactors {
  ip: string;
  userId: string | null;
  deviceId: string | null;
  sessionId: string | null;
}

export interface MultiFactorRateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  resetSeconds: number;
  factorsUsed: string[];
  triggeredBy?: string;
}

export interface WafDecision {
  blocked: boolean;
  status: number;
  rule?: string;
  message?: string;
  distract?: boolean;
  delayMs?: number;
  decoyPayload?: Record<string, unknown>;
}

const memRateBuckets = new Map<string, { count: number; resetAt: number }>();
const memSuspectIpBuckets = new Map<string, { count: number; resetAt: number }>();

const DISALLOWED_HTTP_METHODS = new Set(['TRACE', 'TRACK', 'CONNECT']);

const SCANNER_UA_REGEX =
  /\b(sqlmap|nikto|nmap|masscan|zgrab|dirbuster|gobuster|wpscan|nuclei|hydra|havij|acunetix|nessus|openvas)\b/i;

const HONEYPOT_PATHS = [
  '/wp-login.php',
  '/wp-admin',
  '/xmlrpc.php',
  '/phpmyadmin',
  '/admin.php',
  '/config.php',
  '/shell.php',
  '/.env',
  '/.git',
  '/.aws',
];

const URL_EXPLOIT_PATTERNS: Array<{ rule: string; regex: RegExp }> = [
  { rule: 'path_traversal', regex: /(?:^|[\\/])\.\.(?:[\\/]|$)|%2e%2e|%252e%252e|\x00|%00/i },
  { rule: 'php_probe', regex: /\.(?:php[3-8]?|phtml|phar|pht|asp|aspx|jsp|cgi)(?:$|[?;#/])|php:\/\/|phar:\/\/|<\?php/i },
  { rule: 'xss_probe', regex: /<script\b|javascript:|vbscript:|on(?:error|load|mouseover)\s*=/i },
  {
    rule: 'sqli_probe',
    regex: /\bunion\s+(?:all\s+)?select\b|'\s*or\s+['"]?\d+['"]?\s*=\s*['"]?\d+|;\s*(?:drop|truncate|alter)\s+table\b|\b(?:sleep|benchmark)\s*\(|\bwaitfor\s+delay\b/i,
  },
  { rule: 'cmd_injection', regex: /(?:;|&&|\|\|)\s*(?:cat|ls|id|whoami|uname|wget|curl)\b|\$\([^)]+\)/i },
];

const BODY_EXPLOIT_PATTERNS: Array<{ rule: string; regex: RegExp }> = [
  { rule: 'body_php_injection', regex: /<\?php\b|<\?=|\b(?:system|shell_exec|passthru)\s*\(\s*\$_/i },
  { rule: 'body_xss_script', regex: /<script\b[^>]*>[\s\S]*?<\/script>/i },
  { rule: 'body_prototype_pollution', regex: /"(?:__proto__|constructor|prototype)"\s*:\s*\{/i },
  { rule: 'body_sqli_payload', regex: /'\s*;\s*(?:drop|truncate)\s+table\b|\bunion\s+all\s+select\s+null\b/i },
  { rule: 'body_null_byte', regex: /\u0000|\\u0000/ },
];

function shortHash(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex').slice(0, 16);
}

export function normalizeClientIp(rawIp: string | undefined | null): string {
  if (!rawIp || typeof rawIp !== 'string') return 'unknown';
  const first = rawIp.split(',')[0].trim();
  if (!first) return 'unknown';
  if (first.startsWith('::ffff:')) return first.slice(7);
  return first.slice(0, 64);
}

export function isLoopbackIp(ip: string): boolean {
  return ip === '127.0.0.1' || ip === '::1' || ip === 'localhost';
}

function decodeSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function extractSessionFactor(accessToken?: string | null): string | null {
  if (!accessToken || typeof accessToken !== 'string') return null;
  const parts = accessToken.split('.');
  if (parts.length === 3 && parts[1]) {
    try {
      const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
      const payload = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
      if (typeof payload?.session_id === 'string' && payload.session_id.trim()) {
        return payload.session_id.trim().slice(0, 64);
      }
      if (typeof payload?.jti === 'string' && payload.jti.trim()) {
        return payload.jti.trim().slice(0, 64);
      }
    } catch {
      // fall through to token hash
    }
  }
  return `tok:${shortHash(accessToken)}`;
}

export function extractDeviceFactor(getHeader: HeaderGetter): string | null {
  const explicitDevice = getHeader('x-device-id')?.trim();
  if (explicitDevice && /^[A-Za-z0-9_-]{8,64}$/.test(explicitDevice)) {
    return explicitDevice;
  }
  const ua = getHeader('user-agent')?.trim() || '';
  const lang = getHeader('accept-language')?.trim() || '';
  const secChUa = getHeader('sec-ch-ua')?.trim() || '';
  const fingerprintSource = `${ua}|${lang}|${secChUa}`;
  if (!ua && !lang && !secChUa) return null;
  return `fp:${shortHash(fingerprintSource)}`;
}

export function extractRateLimitFactors(params: {
  getHeader: HeaderGetter;
  clientIp?: string | null;
  userId?: string | null;
  accessToken?: string | null;
}): RateLimitFactors {
  const headerIp = params.getHeader('cf-connecting-ip') || params.getHeader('x-forwarded-for');
  const ip = normalizeClientIp(headerIp || params.clientIp);
  const userId = params.userId?.trim() || null;
  const deviceId = extractDeviceFactor(params.getHeader);
  const sessionId = extractSessionFactor(params.accessToken);
  return { ip, userId, deviceId, sessionId };
}

async function incrementBucket(key: string, windowMs: number, isRedis: boolean): Promise<{ count: number; resetAt: number }> {
  const now = Date.now();
  const windowBucket = Math.floor(now / windowMs);
  if (CacheService.isSharedBackendAvailable()) {
    const distributed = await CacheService.incrementWindow(`${key}:${windowBucket}`, windowMs);
    const resetAt = isRedis ? (windowBucket + 1) * windowMs : distributed.resetAt;
    return { count: distributed.count, resetAt };
  }

  if (memRateBuckets.size > 5000) {
    for (const [k, b] of memRateBuckets.entries()) {
      if (now >= b.resetAt) memRateBuckets.delete(k);
    }
    if (memRateBuckets.size > 5000) {
      const oldest = memRateBuckets.keys().next().value;
      if (oldest) memRateBuckets.delete(oldest);
    }
  }
  let bucket = memRateBuckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + windowMs };
    memRateBuckets.set(key, bucket);
  }
  bucket.count += 1;
  return { count: bucket.count, resetAt: bucket.resetAt };
}

/**
 * Evaluates independent and composite rate-limit windows across IP + user + device + session.
 */
export async function checkMultiFactorRateLimit(params: {
  name: string;
  windowMs: number;
  max: number;
  factors: RateLimitFactors;
  extraKey?: string;
}): Promise<MultiFactorRateLimitResult> {
  const { name, windowMs, max, factors, extraKey } = params;
  const now = Date.now();
  const isRedis = CacheService.isRedisConfigured();

  const factorEntries: Array<{ factor: string; key: string; limit: number }> = [];
  const factorsUsed: string[] = ['ip'];

  // Shared office/mobile carrier NAT gets 2x IP ceiling when requests carry a verified user identity,
  // while anonymous bursts enforce the exact `max` ceiling on the IP factor.
  const ipLimit = factors.userId ? max * 2 : max;
  factorEntries.push({ factor: 'ip', key: `rl:${name}:ip:${factors.ip}`, limit: ipLimit });

  if (factors.userId) {
    factorsUsed.push('user');
    factorEntries.push({ factor: 'user', key: `rl:${name}:user:${factors.userId}`, limit: max });
  }
  if (factors.deviceId) {
    factorsUsed.push('device');
    factorEntries.push({ factor: 'device', key: `rl:${name}:dev:${factors.deviceId}`, limit: max });
  }
  if (factors.sessionId) {
    factorsUsed.push('session');
    factorEntries.push({ factor: 'session', key: `rl:${name}:sess:${factors.sessionId}`, limit: max });
  }
  if (extraKey) {
    factorsUsed.push('target');
    factorEntries.push({ factor: 'target', key: `rl:${name}:target:${shortHash(extraKey)}`, limit: max });
  }

  const compositeId = shortHash(
    `${factors.ip}|${factors.userId || '-'}|${factors.deviceId || '-'}|${factors.sessionId || '-'}|${extraKey || '-'}`
  );
  factorEntries.push({ factor: 'composite', key: `rl:${name}:mf:${compositeId}`, limit: max });

  const results = await Promise.all(
    factorEntries.map(async (entry) => ({
      ...entry,
      ...(await incrementBucket(entry.key, windowMs, isRedis)),
    }))
  );

  let triggeredBy: string | undefined;
  let maxResetAt = now + windowMs;
  let effectiveRemaining = max;

  for (const res of results) {
    maxResetAt = Math.max(maxResetAt, res.resetAt);
    const rem = Math.max(0, res.limit - res.count);
    if (res.limit === max) {
      effectiveRemaining = Math.min(effectiveRemaining, rem);
    } else {
      const scaledRem = Math.max(0, Math.ceil((res.limit - res.count) / (res.limit / max)));
      effectiveRemaining = Math.min(effectiveRemaining, scaledRem);
    }
    if (res.count > res.limit && !triggeredBy) {
      triggeredBy = res.factor;
    }
  }

  return {
    allowed: !triggeredBy,
    limit: max,
    remaining: triggeredBy ? 0 : effectiveRemaining,
    resetAt: maxResetAt,
    resetSeconds: Math.max(1, Math.ceil((maxResetAt - now) / 1000)),
    factorsUsed,
    triggeredBy,
  };
}

function getBlockedIpSet(): Set<string> {
  const raw = process.env.SUSPICIOUS_IP_BLOCKLIST || '';
  return new Set(
    raw
      .split(',')
      .map((s) => normalizeClientIp(s))
      .filter((s) => s && s !== 'unknown')
  );
}

/**
 * Detects suspicious VPN/proxy/Tor/scanner signals and chooses between tarpit-distract or hard block.
 */
export async function evaluateSuspiciousTrafficAndWaf(params: {
  method: string;
  rawUrl: string;
  getHeader: HeaderGetter;
  clientIp?: string | null;
  bodyText?: string;
}): Promise<WafDecision> {
  const method = params.method.toUpperCase();
  if (DISALLOWED_HTTP_METHODS.has(method)) {
    return {
      blocked: true,
      status: 405,
      rule: 'disallowed_method',
      message: 'HTTP method not allowed.',
    };
  }

  const parsedPath = params.rawUrl.split('?')[0] || '/';
  const decodedUrl = `${decodeSafe(parsedPath)}?${decodeSafe(params.rawUrl.split('?').slice(1).join('?'))}`;
  const ip = normalizeClientIp(
    params.getHeader('cf-connecting-ip') || params.getHeader('x-forwarded-for') || params.clientIp
  );

  // 1. Suspicious IP / VPN / Tor / Proxy / Automated Scanner detection -> Distract & Block
  const blockedList = getBlockedIpSet();
  if (blockedList.has(ip)) {
    return {
      blocked: true,
      status: 403,
      rule: 'ip_blocklist',
      message: 'Access denied from this network address.',
    };
  }

  const ua = params.getHeader('user-agent') || '';
  const cfCountry = (params.getHeader('cf-ipcountry') || '').toUpperCase();
  const cfThreatScore = Number(params.getHeader('cf-threat-score') || '0');
  const via = params.getHeader('via') || '';
  const forwarded = params.getHeader('forwarded') || '';
  const proxyUserIp = params.getHeader('x-proxyuser-ip') || '';
  const proxyConnection = params.getHeader('proxy-connection') || '';
  const xffRaw = params.getHeader('x-forwarded-for') || '';
  const distinctXffHops = xffRaw
    .split(',')
    .map((s) => normalizeClientIp(s))
    .filter((s) => s && s !== 'unknown' && !isLoopbackIp(s));

  const isHoneypotPath = HONEYPOT_PATHS.some((hp) => parsedPath.toLowerCase().startsWith(hp));
  const isScannerUa = SCANNER_UA_REGEX.test(ua);
  const isTorOrHighThreat = cfCountry === 'T1' || (Number.isFinite(cfThreatScore) && cfThreatScore >= 25);
  const isMultiHopProxy =
    Boolean(proxyUserIp || proxyConnection) ||
    /\banon|anonymous|squid|privoxy|tor\b/i.test(`${via} ${forwarded}`) ||
    distinctXffHops.length >= 3;

  if (isHoneypotPath || isScannerUa || isTorOrHighThreat || isMultiHopProxy) {
    const windowMs = 10 * 60_000;
    let strikeCount = 1;
    if (CacheService.isSharedBackendAvailable()) {
      const bucket = Math.floor(Date.now() / windowMs);
      const res = await CacheService.incrementWindow(`sec:suspect:${ip}:${bucket}`, windowMs);
      strikeCount = res.count;
    } else {
      const now = Date.now();
      let b = memSuspectIpBuckets.get(ip);
      if (!b || now >= b.resetAt) {
        b = { count: 0, resetAt: now + windowMs };
        memSuspectIpBuckets.set(ip, b);
      }
      b.count += 1;
      strikeCount = b.count;
    }

    logStructured('warn', 'suspicious_ip_detected', {
      ip,
      path: parsedPath,
      strikeCount,
      isHoneypotPath,
      isScannerUa,
      isTorOrHighThreat,
      isMultiHopProxy,
    });

    // Honeypot distraction on first 1-2 probes: slow down scanner + return harmless decoy payload
    if (isHoneypotPath && strikeCount <= 2) {
      return {
        blocked: true,
        status: 403,
        rule: 'honeypot_distract',
        distract: true,
        delayMs: 250,
        decoyPayload: {
          status: 'initializing',
          node: 'sandbox-decoy-01',
          notice: 'Telemetry verification pending. Retry after cooldown.',
        },
      };
    }

    // Repeat proxy/VPN/scanner strikes or high-threat/Tor -> distract delay + hard block
    if (isScannerUa || isTorOrHighThreat || strikeCount >= 3 || (isMultiHopProxy && !isLoopbackIp(ip))) {
      return {
        blocked: true,
        status: 403,
        rule: isTorOrHighThreat ? 'suspicious_vpn_tor_block' : isMultiHopProxy ? 'suspicious_proxy_block' : 'scanner_block',
        distract: true,
        delayMs: 200,
        message: 'Suspicious proxy, VPN, or automated traffic blocked.',
      };
    }
  }

  // 2. Explicit WAF inspection on URL, query string, and critical headers
  for (const check of URL_EXPLOIT_PATTERNS) {
    if (check.regex.test(params.rawUrl) || check.regex.test(decodedUrl)) {
      logStructured('warn', 'waf_blocked', { rule: check.rule, ip, method, path: parsedPath });
      return {
        blocked: true,
        status: 403,
        rule: check.rule,
        message: 'Request blocked by Web Application Firewall.',
      };
    }
  }

  const xForwardedHost = params.getHeader('x-forwarded-host');
  const hostHeader = params.getHeader('host');
  if (xForwardedHost && hostHeader && xForwardedHost.split(',')[0].trim().toLowerCase() !== hostHeader.toLowerCase()) {
    // Allow reverse-proxy same-domain rewrites cleanly, block obvious host poisoning probes
    if (/[^a-z0-9.:_-]/i.test(xForwardedHost)) {
      return {
        blocked: true,
        status: 403,
        rule: 'host_header_injection',
        message: 'Request blocked by Web Application Firewall.',
      };
    }
  }

  // 3. Inspect JSON body for unambiguous exploit payloads (avoids breaking English/Hinglish banking questions)
  if (params.bodyText) {
    for (const check of BODY_EXPLOIT_PATTERNS) {
      if (check.regex.test(params.bodyText)) {
        logStructured('warn', 'waf_blocked', { rule: check.rule, ip, method, path: parsedPath });
        return {
          blocked: true,
          status: 403,
          rule: check.rule,
          message: 'Payload blocked by Web Application Firewall.',
        };
      }
    }
  }

  return { blocked: false, status: 200 };
}
