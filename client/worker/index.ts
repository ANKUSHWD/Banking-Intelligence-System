import { Buffer } from 'node:buffer';
import { Hono, Context } from 'hono';
import { cors } from 'hono/cors';
import { setRuntimeEnv, getEnv } from '../../server/src/config/runtime-env.js';
import {
  UserRole,
  hasRequiredRole,
  isAdminUser,
  resolveUserRole,
  validateJwtClaims,
} from '../../server/src/middleware/auth.middleware.js';
import { createUserSupabaseClient, getPublicAuthConfig, supabase } from '../../server/src/config/supabase.js';
import { CacheService } from '../../server/src/services/cache.service.js';
import { getAllCircuitBreakers, isCircuitOpenError } from '../../server/src/utils/circuit-breaker.js';
import {
  exportOtlpSpan,
  httpLatencyTracker,
  logStructured,
  parseOrCreateTraceContext,
} from '../../server/src/utils/telemetry.js';
import {
  checkMultiFactorRateLimit,
  evaluateSuspiciousTrafficAndWaf,
  extractRateLimitFactors,
} from '../../server/src/middleware/security-waf.js';
import {
  consumeRecoverySessionJwt,
  enforceHttpsResetUrl,
  issueResetTokenRecord,
  PASSWORD_RESET_EXPIRY_SECONDS,
} from '../../server/src/services/password-reset.service.js';
import { validateUploadSecurity } from '../../server/src/utils/upload-security.js';
import { buildSitemapXml } from '../../server/src/utils/sitemap.js';
import { GeminiRagService } from '../../server/src/services/gemini-rag.service.js';
import { SAFE_PROMPT_GUARD_REFUSAL } from '../../server/src/services/prompt-guard.service.js';
import { CardIntelligenceService } from '../../server/src/services/card-intelligence.service.js';
import { ChatAttachmentService } from '../../server/src/services/chat-attachment.service.js';
import { IngestionService } from '../../server/src/services/ingestion.service.js';
import { RetrievalService } from '../../server/src/services/retrieval.service.js';
import { ChatHistoryService, ChatRecord } from '../../server/src/services/chat-history.service.js';
import { AccountError, AccountService, MAX_AVATAR_BYTES } from '../../server/src/services/account.service.js';
import { FinancialCalculator, RepaymentFrequency } from '../../server/src/utils/financial-math.js';
import type { BankingDocType } from '../../server/src/types/index.js';

type WorkerUserSupabase = ReturnType<typeof createUserSupabaseClient>;
type WorkerAuthUser = NonNullable<Awaited<ReturnType<typeof supabase.auth.getUser>>['data']['user']>;

interface WorkerEnv extends Cloudflare.Env {
  NODE_ENV?: string;
  CORS_ORIGINS?: string;
  SITE_URL?: string;
  VITE_SITE_URL?: string;
  ADMIN_EMAILS?: string;
  ANALYST_EMAILS?: string;
  LOG_LEVEL?: string;
  RATE_LIMIT_AI_MAX?: string;
  RATE_LIMIT_WRITE_MAX?: string;
  OTEL_EXPORTER_OTLP_ENDPOINT?: string;
  OTEL_EXPORTER_OTLP_HEADERS?: string;
  [key: string]: unknown;
}

type AppVariables = {
  authUser?: WorkerAuthUser;
  authRole?: UserRole;
  accessToken?: string;
  userSupabase?: WorkerUserSupabase;
};

const app = new Hono<{ Bindings: WorkerEnv; Variables: AppVariables }>();

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_DOC_TYPES = new Set<BankingDocType>(['mitc', 'fee_schedule', 'policy', 'brochure', 'terms_conditions']);
const VALID_FREQUENCIES = new Set<RepaymentFrequency>(['monthly', 'bi_weekly', 'weekly', 'accelerated_bi_weekly']);
const VALID_LOAN_STRUCTURES = new Set(['standard', 'step_up', 'balloon']);
const VALID_REWARD_CARD_TYPES = new Set(['standard_rewards', 'premium_travel', 'lifestyle_cashback']);
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

const DEV_ALLOWED_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

function isValidUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}

function isSafeHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function escapeLikePattern(value: string): string {
  return value.replace(/[%_\\]/g, '\\$&');
}

function parsePaginationParams(
  rawPage: string | undefined,
  rawLimit: string | undefined,
  defaultLimit = 20,
  maxLimit = 100
): { enabled: boolean; page: number; limit: number; error?: string } {
  if (rawPage === undefined && rawLimit === undefined) {
    return { enabled: false, page: 1, limit: defaultLimit };
  }
  const page = rawPage === undefined ? 1 : Number(rawPage);
  const limit = rawLimit === undefined ? defaultLimit : Number(rawLimit);
  if (!Number.isInteger(page) || page < 1) {
    return { enabled: true, page: 1, limit: defaultLimit, error: 'Query parameter `page` must be a positive integer.' };
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > maxLimit) {
    return {
      enabled: true,
      page: 1,
      limit: defaultLimit,
      error: `Query parameter \`limit\` must be an integer between 1 and ${maxLimit}.`,
    };
  }
  return { enabled: true, page, limit };
}

function paginateItems<T>(items: T[], page: number, limit: number) {
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * limit;
  return {
    items: items.slice(start, start + limit),
    pagination: {
      page: safePage,
      limit,
      total,
      totalPages,
      hasNextPage: safePage < totalPages,
      hasPreviousPage: safePage > 1,
    },
  };
}

async function applyRateLimit(
  c: Context<{ Bindings: WorkerEnv; Variables: AppVariables }>,
  name: string,
  defaultMax: number,
  options?: { windowMs?: number; extraKey?: string }
): Promise<Response | null> {
  const envKey = name === 'ai' ? 'RATE_LIMIT_AI_MAX' : name === 'pw-reset' ? 'RATE_LIMIT_RESET_MAX' : 'RATE_LIMIT_WRITE_MAX';
  const max = Number(getEnv(envKey)) || defaultMax;
  const windowMs = options?.windowMs || 60_000;
  const factors = extractRateLimitFactors({
    getHeader: (h) => c.req.header(h),
    clientIp: c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for'),
    userId: c.get('authUser')?.id,
    accessToken: c.get('accessToken'),
  });

  const result = await checkMultiFactorRateLimit({
    name,
    windowMs,
    max,
    factors,
    extraKey: options?.extraKey,
  });

  c.header('X-RateLimit-Limit', String(result.limit));
  c.header('X-RateLimit-Remaining', String(result.remaining));
  c.header('X-RateLimit-Reset', String(Math.ceil(result.resetAt / 1000)));
  c.header('X-RateLimit-Factors', result.factorsUsed.join(','));

  if (!result.allowed) {
    c.header('Retry-After', String(result.resetSeconds));
    return c.json(
      {
        error: 'Too many requests. Please wait a moment and try again.',
        retryAfterSeconds: result.resetSeconds,
      },
      429
    );
  }
  return null;
}

function extractBearerToken(c: Context): string | null {
  const header = c.req.header('authorization');
  if (!header) return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

const authFailBuckets = new Map<string, { count: number; resetAt: number }>();

function checkWorkerAuthFailureLimit(ip: string): number | null {
  const now = Date.now();
  if (authFailBuckets.size > 500) {
    for (const [k, v] of authFailBuckets.entries()) {
      if (now >= v.resetAt) authFailBuckets.delete(k);
    }
  }
  const bucket = authFailBuckets.get(ip);
  if (!bucket || now >= bucket.resetAt) return null;
  return bucket.count >= 30 ? Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) : null;
}

function recordWorkerAuthFailure(ip: string): void {
  const now = Date.now();
  let bucket = authFailBuckets.get(ip);
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + 60_000 };
    authFailBuckets.set(ip, bucket);
  }
  bucket.count += 1;
}

async function resolveAuth(
  c: Context<{ Bindings: WorkerEnv; Variables: AppVariables }>,
  required: boolean,
  adminRequired = false,
  allowedRoles?: readonly UserRole[]
): Promise<Response | null> {
  const ip = c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for') || 'unknown';
  const retryAfter = checkWorkerAuthFailureLimit(ip);
  if (retryAfter !== null) {
    c.header('Retry-After', String(retryAfter));
    return c.json(
      { error: 'Too many authentication attempts. Please wait before trying again.', retryAfterSeconds: retryAfter },
      429
    );
  }

  const rawAuth = c.req.header('authorization');
  if (!rawAuth) {
    return required ? c.json({ error: 'Authentication required. Please sign in.' }, 401) : null;
  }

  const token = extractBearerToken(c);
  if (!token) {
    recordWorkerAuthFailure(ip);
    return c.json({ error: required ? 'Authentication required. Please sign in.' : 'Malformed Authorization header.' }, 401);
  }

  const claimCheck = validateJwtClaims(token);
  if (!claimCheck.ok) {
    recordWorkerAuthFailure(ip);
    return c.json({ error: claimCheck.error }, 401);
  }

  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user) {
    recordWorkerAuthFailure(ip);
    return c.json({ error: 'Invalid or expired session. Please sign in again.' }, 401);
  }

  if (adminRequired && !isAdminUser(data.user)) {
    return c.json({ error: 'Administrator privileges are required to modify global banking documents.' }, 403);
  }

  if (allowedRoles && !hasRequiredRole(data.user, allowedRoles)) {
    return c.json({ error: `Insufficient permissions. Required role: ${allowedRoles.join(' or ')}.` }, 403);
  }

  c.set('authUser', data.user);
  c.set('authRole', resolveUserRole(data.user));
  c.set('accessToken', token);
  c.set('userSupabase', createUserSupabaseClient(token));
  return null;
}

function parseChatBody(body: any) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return {
      question: '',
      history: [] as any[],
      attachments: [] as any[],
      pageContext: undefined,
      persist: true,
      validationError: 'Request body must be a JSON object.',
    };
  }
  const question = typeof body.question === 'string' ? body.question.trim() : '';
  if (question.length > 4000) {
    return {
      question,
      history: [],
      attachments: [],
      pageContext: undefined,
      persist: true,
      validationError: 'Field `question` exceeds 4000 characters.',
    };
  }
  const history = Array.isArray(body.history)
    ? body.history
    : Array.isArray(body.chatHistory)
    ? body.chatHistory
    : [];
  const attachments = Array.isArray(body.attachments) ? body.attachments : [];
  if (attachments.length > 10) {
    return {
      question,
      history,
      attachments,
      pageContext: undefined,
      persist: true,
      validationError: 'Maximum 10 attachments allowed per request.',
    };
  }
  const pageContext = body.pageContext && typeof body.pageContext === 'object' ? body.pageContext : undefined;
  const rawChatId = typeof body.chatId === 'string' ? body.chatId.trim() : '';
  if (rawChatId && !isValidUuid(rawChatId)) {
    return {
      question,
      history,
      attachments,
      pageContext,
      persist: true,
      validationError: 'Invalid `chatId` format. Expected UUID.',
    };
  }
  return {
    question,
    history,
    attachments,
    pageContext,
    chatId: rawChatId || undefined,
    persist: body.persist !== false,
  };
}

async function resolveAuthenticatedChat(
  c: Context<{ Bindings: WorkerEnv; Variables: AppVariables }>,
  chatId: string | undefined,
  persist: boolean,
  fallbackHistory: any[]
): Promise<{ chat: ChatRecord | null; effectiveHistory: any[]; errorResponse?: Response }> {
  const authUser = c.get('authUser');
  const userSupabase = c.get('userSupabase');

  if (chatId && !authUser) {
    return {
      chat: null,
      effectiveHistory: fallbackHistory,
      errorResponse: c.json({ error: 'Authentication required to access saved conversations.' }, 401),
    };
  }

  if (!authUser || !userSupabase) {
    return { chat: null, effectiveHistory: fallbackHistory };
  }

  if (chatId) {
    const ownedChat = await ChatHistoryService.getOwnedChat(userSupabase, authUser.id, chatId);
    if (!ownedChat) {
      return {
        chat: null,
        effectiveHistory: fallbackHistory,
        errorResponse: c.json({ error: 'Conversation not found or access denied.' }, 404),
      };
    }
    const dbWindow = await ChatHistoryService.getRecentHistoryWindow(userSupabase, authUser.id, ownedChat.id);
    return { chat: ownedChat, effectiveHistory: dbWindow };
  }

  if (!persist) {
    return { chat: null, effectiveHistory: fallbackHistory };
  }

  const created = await ChatHistoryService.createChat(userSupabase, authUser.id);
  return { chat: created, effectiveHistory: [] };
}

async function parseJsonBody(c: Context): Promise<{ body: any; errorResponse?: Response }> {
  const rawLen = Number(c.req.header('content-length') || 0);
  if (rawLen > 10 * 1024 * 1024) {
    return { body: null, errorResponse: c.json({ error: 'Request payload exceeds maximum allowed size.' }, 413) };
  }
  try {
    const text = await c.req.text();
    if (!text) return { body: {} };
    if (text.length > 10 * 1024 * 1024) {
      return { body: null, errorResponse: c.json({ error: 'Request payload exceeds maximum allowed size.' }, 413) };
    }
    return { body: JSON.parse(text) };
  } catch {
    return { body: null, errorResponse: c.json({ error: 'Invalid JSON request body.' }, 400) };
  }
}

app.use('/api/*', async (c, next) => {
  setRuntimeEnv(c.env);
  const startMs = Date.now();
  const startPerf = performance.now();
  const trace = parseOrCreateTraceContext(c.req.header('traceparent'));
  const requestId = c.req.header('x-request-id') || trace.spanId;

  await next();

  const endMs = Date.now();
  const durationMs = Math.round((performance.now() - startPerf) * 100) / 100;
  httpLatencyTracker.record(durationMs);

  c.header('X-Request-Id', requestId);
  c.header('X-Trace-Id', trace.traceId);
  c.header('traceparent', trace.traceparent);
  c.header('Server-Timing', `app;dur=${durationMs}`);
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
  c.header('Cross-Origin-Resource-Policy', 'same-site');
  c.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  if (new URL(c.req.url).protocol === 'https:') {
    c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  logStructured(c.res.status >= 500 ? 'error' : 'info', 'http_request', {
    requestId,
    traceId: trace.traceId,
    method: c.req.method,
    path: new URL(c.req.url).pathname,
    status: c.res.status,
    durationMs,
  });
  const spanPromise = exportOtlpSpan({
    trace,
    name: `${c.req.method} ${new URL(c.req.url).pathname}`,
    startTimeMs: startMs,
    endTimeMs: endMs,
    statusCode: c.res.status,
    attributes: {
      'http.method': c.req.method,
      'http.route': new URL(c.req.url).pathname,
      'http.status_code': c.res.status,
    },
  });
  if (c.executionCtx && typeof c.executionCtx.waitUntil === 'function') {
    c.executionCtx.waitUntil(spanPromise);
  }
});

app.use(
  '/api/*',
  cors({
    origin: (origin, c) => {
      if (!origin) return origin;
      const reqUrl = new URL(c.req.url);
      const isLocalHost = reqUrl.hostname === 'localhost' || reqUrl.hostname === '127.0.0.1';
      const envOrigins = (getEnv('CORS_ORIGINS') || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const allowed = new Set([...(isLocalHost ? DEV_ALLOWED_ORIGINS : []), reqUrl.origin, ...envOrigins]);
      return allowed.has(origin) ? origin : undefined;
    },
    allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'traceparent', 'X-Request-Id', 'X-Device-Id'],
    exposeHeaders: ['X-Request-Id', 'X-Trace-Id', 'Server-Timing', 'X-Cache', 'X-Firewall-Rule', 'X-Firewall-Action', 'X-RateLimit-Factors'],
  })
);

app.use('/api/*', async (c, next) => {
  const ct = (c.req.header('content-type') || '').toLowerCase();
  let bodyText: string | undefined;
  if (ct.includes('application/json') && c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    bodyText = await c.req.raw.clone().text().catch(() => undefined);
  }
  const reqUrl = new URL(c.req.url);
  const decision = await evaluateSuspiciousTrafficAndWaf({
    method: c.req.method,
    rawUrl: `${reqUrl.pathname}${reqUrl.search}`,
    getHeader: (h) => c.req.header(h),
    clientIp: c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for'),
    bodyText,
  });
  if (decision.blocked) {
    if (decision.rule) c.header('X-Firewall-Rule', decision.rule);
    if (decision.distract) c.header('X-Firewall-Action', 'distract-block');
    if (decision.delayMs && decision.delayMs > 0) {
      await new Promise((r) => setTimeout(r, Math.min(decision.delayMs!, 400)));
    }
    if (decision.decoyPayload) {
      return c.json(decision.decoyPayload, decision.status as any);
    }
    return c.json({ error: decision.message || 'Blocked by Web Application Firewall.' }, decision.status as any);
  }
  await next();
});

const api = new Hono<{ Bindings: WorkerEnv; Variables: AppVariables }>();

api.use('/chat/*', async (c, next) => {
  await next();
  c.header('Cache-Control', 'private, no-store');
});
api.use('/chat', async (c, next) => {
  await next();
  c.header('Cache-Control', 'private, no-store');
});
api.use('/chats/*', async (c, next) => {
  await next();
  c.header('Cache-Control', 'private, no-store');
});
api.use('/chats', async (c, next) => {
  await next();
  c.header('Cache-Control', 'private, no-store');
});
api.use('/account/*', async (c, next) => {
  await next();
  c.header('Cache-Control', 'private, no-store');
});
api.use('/account', async (c, next) => {
  await next();
  c.header('Cache-Control', 'private, no-store');
});
api.use('/documents/*', async (c, next) => {
  await next();
  c.header('Cache-Control', 'private, no-store');
});
api.use('/documents', async (c, next) => {
  await next();
  c.header('Cache-Control', 'private, no-store');
});
api.use('/ingest', async (c, next) => {
  await next();
  c.header('Cache-Control', 'private, no-store');
});
api.use('/search/*', async (c, next) => {
  await next();
  c.header('Cache-Control', 'private, no-store');
});

api.get('/health', (c) => {
  const geminiKey = getEnv('GEMINI_API_KEY');
  const hasGeminiKey = Boolean(geminiKey && geminiKey !== 'MISSING_API_KEY');
  const hasSupabaseUrl = Boolean(getEnv('SUPABASE_URL'));

  const circuitBreakers = getAllCircuitBreakers();
  const hasOpenCircuit = circuitBreakers.some((cb) => cb.state === 'OPEN');

  return c.json(
    {
      status: hasOpenCircuit ? 'degraded' : 'healthy',
      platform: 'BankIQ Indian Banking Intelligence Platform',
      runtime: 'cloudflare-workers',
      environment: getEnv('NODE_ENV') || 'production',
      timestamp: new Date().toISOString(),
      cacheBackend: CacheService.getBackendMode(),
      latency: httpLatencyTracker.getSummary(),
      circuitBreakers,
      config: {
        geminiKeyConfigured: hasGeminiKey,
        supabaseConfigured: hasSupabaseUrl,
        embeddingModel: 'gemini-embedding-001 (768d)',
        reasoningModel: 'gemini-3.5-flash',
        conceptnet5: {
          installed: false,
          source: 'unavailable',
          dbPath: '',
          version: null,
          edgesCount: 0,
        },
      },
    },
    hasOpenCircuit ? 503 : 200
  );
});

api.get('/auth/me', async (c) => {
  const authErr = await resolveAuth(c, true);
  if (authErr) return authErr;
  c.header('Cache-Control', 'private, no-store');
  return c.json({
    user: {
      id: c.get('authUser')!.id,
      email: c.get('authUser')!.email || null,
      role: c.get('authRole') || resolveUserRole(c.get('authUser')),
    },
  });
});

api.get('/metrics', async (c) => {
  const authErr = await resolveAuth(c, true, false, ['admin', 'analyst']);
  if (authErr) return authErr;
  c.header('Cache-Control', 'private, no-store');
  return c.json({
    timestamp: new Date().toISOString(),
    requestedByRole: c.get('authRole') || resolveUserRole(c.get('authUser')),
    cacheBackend: CacheService.getBackendMode(),
    latency: httpLatencyTracker.getSummary(),
    circuitBreakers: getAllCircuitBreakers(),
  });
});

api.get('/auth/config', async (c) => {
  const limited = await applyRateLimit(c, 'write', 60);
  if (limited) return limited;
  const cfg = getPublicAuthConfig();
  c.header('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
  return c.json({
    supabaseUrl: cfg.supabaseUrl,
    supabaseAnonKey: cfg.supabaseAnonKey,
    configured: cfg.configured,
    googleOAuthEnabled: cfg.googleOAuthEnabled,
    githubOAuthEnabled: cfg.githubOAuthEnabled,
  });
});

api.post('/auth/password-reset/request', async (c) => {
  const { body, errorResponse } = await parseJsonBody(c);
  if (errorResponse) return errorResponse;
  const email = typeof body?.email === 'string' ? body.email.trim() : '';
  const limited = await applyRateLimit(c, 'pw-reset', 5, {
    windowMs: 15 * 60_000,
    extraKey: email.toLowerCase() || undefined,
  });
  if (limited) return limited;
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return c.json({ error: 'Please enter a valid account email address.' }, 400);
  }

  const isProd = (getEnv('NODE_ENV') || 'production') === 'production' || getEnv('ENFORCE_HTTPS') === 'true';
  const rawOrigin = typeof body?.redirectTo === 'string' ? body.redirectTo.trim() : c.req.header('origin');
  const urlCheck = enforceHttpsResetUrl(rawOrigin, getEnv('SITE_URL'), isProd);
  if (!urlCheck.ok) {
    return c.json({ error: urlCheck.error }, 400);
  }

  const issued = await issueResetTokenRecord(email);
  c.header('Cache-Control', 'private, no-store');
  return c.json({
    allowed: true,
    redirectTo: urlCheck.redirectTo,
    resetToken: issued.token,
    expiresInSeconds: PASSWORD_RESET_EXPIRY_SECONDS,
  });
});

api.post('/auth/password-reset/confirm', async (c) => {
  const authErr = await resolveAuth(c, true);
  if (authErr) return authErr;
  const limited = await applyRateLimit(c, 'write', 60);
  if (limited) return limited;

  const { body, errorResponse } = await parseJsonBody(c);
  if (errorResponse) return errorResponse;

  const reqUrl = new URL(c.req.url);
  const isProd = (getEnv('NODE_ENV') || 'production') === 'production' || getEnv('ENFORCE_HTTPS') === 'true';
  const isHttps = reqUrl.protocol === 'https:' || c.req.header('x-forwarded-proto') === 'https';
  const isLocalHost = reqUrl.hostname === 'localhost' || reqUrl.hostname === '127.0.0.1';
  if (isProd && !isHttps && !isLocalHost) {
    return c.json({ error: 'Password reset confirmation requires HTTPS.' }, 400);
  }

  const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : '';
  if (newPassword.length < 8 || newPassword.length > 128 || !/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
    return c.json({
      error: 'New password must be 8–128 characters and include at least one letter and one number.',
    }, 400);
  }

  const recoveryCheck = await consumeRecoverySessionJwt(c.get('accessToken')!, c.get('authUser')?.email);
  if (!recoveryCheck.ok) {
    return c.json({ error: recoveryCheck.error }, 400);
  }

  const { error: updateErr } = await supabase.auth.admin.updateUserById(c.get('authUser')!.id, {
    password: newPassword,
  });
  if (updateErr) {
    return c.json({ error: updateErr.message || 'Could not update password.' }, 400);
  }

  c.header('Cache-Control', 'private, no-store');
  return c.json({ updated: true });
});

api.post('/chat/upload', async (c) => {
  const authErr = await resolveAuth(c, true);
  if (authErr) return authErr;
  const limited = await applyRateLimit(c, 'ai', 30);
  if (limited) return limited;

  try {
    const body = await c.req.parseBody();
    const uploaded = body.file;
    if (!(uploaded instanceof File)) {
      return c.json({ error: 'Please provide a file.' }, 400);
    }
    if (uploaded.size > MAX_UPLOAD_BYTES) {
      return c.json({ error: 'File too large' }, 400);
    }
    const buffer = Buffer.from(await uploaded.arrayBuffer());
    const attachment = await ChatAttachmentService.extractAttachment({
      buffer,
      originalname: uploaded.name || 'uploaded-file',
      mimetype: uploaded.type || 'application/octet-stream',
    });
    return c.json({ success: true, attachment });
  } catch (error: any) {
    return c.json({ error: error?.message || 'Could not process uploaded file.' }, 400);
  }
});

api.post('/chat/transcribe', async (c) => {
  const authErr = await resolveAuth(c, true);
  if (authErr) return authErr;
  const limited = await applyRateLimit(c, 'ai', 30);
  if (limited) return limited;

  try {
    const body = await c.req.parseBody();
    const uploaded = body.audio;
    if (!(uploaded instanceof File)) {
      return c.json({ error: 'Please provide a file.' }, 400);
    }
    if (uploaded.size > MAX_UPLOAD_BYTES) {
      return c.json({ error: 'File too large' }, 400);
    }
    const buffer = Buffer.from(await uploaded.arrayBuffer());
    validateUploadSecurity(
      { buffer, originalname: uploaded.name || 'audio.webm', mimetype: uploaded.type || 'audio/webm' },
      { mode: 'audio' }
    );
    const transcript = await ChatAttachmentService.transcribeSpeechAudio(buffer, uploaded.type);
    return c.json({ success: true, transcript });
  } catch (error: any) {
    return c.json({ error: error?.message || 'Could not process uploaded file.' }, 400);
  }
});

api.post('/chat', async (c) => {
  const authErr = await resolveAuth(c, true);
  if (authErr) return authErr;
  const limited = await applyRateLimit(c, 'ai', 30);
  if (limited) return limited;

  const { body, errorResponse } = await parseJsonBody(c);
  if (errorResponse) return errorResponse;

  try {
    const { question, history, attachments, pageContext, chatId, persist, validationError } = parseChatBody(body);
    if (validationError) return c.json({ error: validationError }, 400);
    if (!question && attachments.length === 0) {
      return c.json({ error: 'Field `question` or at least one attachment is required.' }, 400);
    }

    const authUser = c.get('authUser')!;
    const userSupabase = c.get('userSupabase')!;
    const userSettings = await AccountService.getUserSettings(userSupabase, authUser.id);
    const effectivePersist = persist && (Boolean(chatId) || userSettings.save_chat_history);

    const { chat, effectiveHistory, errorResponse: chatErr } = await resolveAuthenticatedChat(c, chatId, effectivePersist, history);
    if (chatErr) return chatErr;

    const effectiveQuestion = question || 'Please analyze the uploaded file(s) and summarize the key details.';
    const ragResult = await GeminiRagService.answerBankingQuery(
      effectiveQuestion,
      effectiveHistory,
      attachments,
      pageContext,
      userSettings.default_response_language
    );

    let chatTitle = chat?.title;
    if (chat && authUser && userSupabase && ragResult.answer) {
      const isBlockedTurn = ragResult.answer.trim() === SAFE_PROMPT_GUARD_REFUSAL;
      const attachmentNames = attachments
        .map((a: any) => (typeof a?.fileName === 'string' ? a.fileName : ''))
        .filter(Boolean);
      const saved = await ChatHistoryService.saveTurn(userSupabase, authUser.id, chat, {
        userContent: effectiveQuestion,
        userMetadata: {
          ...(attachmentNames.length > 0 ? { attachments: attachmentNames } : {}),
          ...(isBlockedTurn ? { blocked: true } : {}),
        },
        assistantContent: ragResult.answer,
        assistantMetadata: {
          citations: ragResult.citations,
          confidenceScore: ragResult.confidenceScore,
          queryAnalysis: ragResult.queryAnalysis,
          retrievedChunksCount: ragResult.retrievedChunksCount,
          ...(isBlockedTurn ? { blocked: true } : {}),
        },
        autoGenerateTitle: userSettings.auto_generate_titles,
      });
      chatTitle = saved.chatTitle;
    }

    return c.json({
      ...ragResult,
      ...(chat ? { chatId: chat.id, chatTitle } : {}),
    });
  } catch (error: any) {
    console.error('Chat endpoint error:', error);
    if (isCircuitOpenError(error)) {
      c.header('Retry-After', String(error.retryAfterSeconds));
      return c.json({ error: error.message }, 503);
    }
    return c.json(
      { error: 'An error occurred while generating the banking intelligence response.' },
      500
    );
  }
});

api.post('/chat/stream', async (c) => {
  const authErr = await resolveAuth(c, true);
  if (authErr) return authErr;
  const limited = await applyRateLimit(c, 'ai', 30);
  if (limited) return limited;

  const { body, errorResponse } = await parseJsonBody(c);
  if (errorResponse) return errorResponse;

  try {
    const { question, history, attachments, pageContext, chatId, persist, validationError } = parseChatBody(body);
    if (validationError) return c.json({ error: validationError }, 400);
    if (!question && attachments.length === 0) {
      return c.json({ error: 'Field `question` or at least one attachment is required.' }, 400);
    }

    const authUser = c.get('authUser')!;
    const userSupabase = c.get('userSupabase')!;
    const userSettings = await AccountService.getUserSettings(userSupabase, authUser.id);
    const effectivePersist = persist && (Boolean(chatId) || userSettings.save_chat_history);

    const { chat, effectiveHistory, errorResponse: chatErr } = await resolveAuthenticatedChat(c, chatId, effectivePersist, history);
    if (chatErr) return chatErr;

    const effectiveQuestion = question || 'Please analyze the uploaded file(s) and summarize the key details.';
    const encoder = new TextEncoder();

    const readable = new ReadableStream({
      async start(controller) {
        controller.enqueue(encoder.encode(': keepalive\n\n'));
        try {
          const stream = GeminiRagService.answerBankingQueryStream(
            effectiveQuestion,
            effectiveHistory,
            attachments,
            pageContext,
            userSettings.default_response_language
          );
          let streamedAnswer = '';
          let streamMeta: any = {};

          for await (const chunk of stream) {
            if (chunk.type === 'keepalive') {
              controller.enqueue(encoder.encode(': keepalive\n\n'));
              continue;
            }
            if (chunk.type === 'metadata') {
              streamMeta = chunk;
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({
                    ...chunk,
                    ...(chat ? { chatId: chat.id, chatTitle: chat.title } : {}),
                  })}\n\n`
                )
              );
              continue;
            }
            if (chunk.type === 'token' && typeof chunk.text === 'string') {
              streamedAnswer += chunk.text;
              controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
              continue;
            }
            if (chunk.type === 'done') {
              let finalTitle = chat?.title;
              if (chat && authUser && userSupabase && streamedAnswer.trim()) {
                const isBlockedTurn = streamedAnswer.trim() === SAFE_PROMPT_GUARD_REFUSAL;
                const isRefusal =
                  isBlockedTurn ||
                  /not have verified|verified official banking documents|database yet/i.test(streamedAnswer);
                const attachmentNames = attachments
                  .map((a: any) => (typeof a?.fileName === 'string' ? a.fileName : ''))
                  .filter(Boolean);
                const saved = await ChatHistoryService.saveTurn(userSupabase, authUser.id, chat, {
                  userContent: effectiveQuestion,
                  userMetadata: {
                    ...(attachmentNames.length > 0 ? { attachments: attachmentNames } : {}),
                    ...(isBlockedTurn ? { blocked: true } : {}),
                  },
                  assistantContent: streamedAnswer,
                  assistantMetadata: {
                    citations: isRefusal ? [] : streamMeta.citations || [],
                    confidenceScore: streamMeta.confidenceScore,
                    queryAnalysis: streamMeta.queryAnalysis,
                    retrievedChunksCount: streamMeta.retrievedChunksCount,
                    ...(isBlockedTurn ? { blocked: true } : {}),
                  },
                  autoGenerateTitle: userSettings.auto_generate_titles,
                });
                finalTitle = saved.chatTitle;
              }
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({
                    ...chunk,
                    ...(chat ? { chatId: chat.id, chatTitle: finalTitle } : {}),
                  })}\n\n`
                )
              );
              continue;
            }
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
          }
          controller.close();
        } catch (err: any) {
          console.error('Stream chunk error:', err);
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: 'error', error: 'Stream generation failed.' })}\n\n`));
          controller.close();
        }
      },
    });

    return new Response(readable, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      },
    });
  } catch (error: any) {
    console.error('Stream endpoint error:', error);
    return c.json({ error: 'Stream generation failed.' }, 500);
  }
});

api.post('/ingest', async (c) => {
  const authErr = await resolveAuth(c, true, true);
  if (authErr) return authErr;
  const limited = await applyRateLimit(c, 'ai', 30);
  if (limited) return limited;

  try {
    const body = await c.req.parseBody();
    const uploaded = body.document;
    if (!(uploaded instanceof File)) {
      return c.json({ error: 'Please upload a valid PDF document.' }, 400);
    }
    if (uploaded.size > MAX_UPLOAD_BYTES) {
      return c.json({ error: 'File too large' }, 400);
    }

    const isPdf = uploaded.type === 'application/pdf' || uploaded.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      return c.json({ error: 'Only PDF documents are supported for ingestion.' }, 400);
    }
    const pdfBuffer = Buffer.from(await uploaded.arrayBuffer());
    try {
      validateUploadSecurity(
        { buffer: pdfBuffer, originalname: uploaded.name || 'document.pdf', mimetype: uploaded.type || 'application/pdf' },
        { mode: 'pdf' }
      );
    } catch (secErr: any) {
      return c.json({ error: secErr?.message || 'Invalid PDF document.' }, 400);
    }

    const cleanBank = typeof body.bankName === 'string' ? body.bankName.trim() : '';
    const cleanProduct = typeof body.productName === 'string' ? body.productName.trim() : '';
    if (!cleanBank || !cleanProduct) {
      return c.json({ error: 'Fields `bankName` and `productName` are required.' }, 400);
    }
    if (cleanBank.length > 200 || cleanProduct.length > 200) {
      return c.json({ error: '`bankName` and `productName` must be 200 characters or fewer.' }, 400);
    }

    const rawDocType = typeof body.docType === 'string' && body.docType.trim() ? body.docType.trim() : 'mitc';
    if (!VALID_DOC_TYPES.has(rawDocType as BankingDocType)) {
      return c.json({ error: `Invalid \`docType\`. Allowed values: ${Array.from(VALID_DOC_TYPES).join(', ')}.` }, 400);
    }

    const effectiveDate = typeof body.effectiveDate === 'string' ? body.effectiveDate.trim() : undefined;
    if (effectiveDate && !/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) {
      return c.json({ error: 'Invalid `effectiveDate`. Expected YYYY-MM-DD format.' }, 400);
    }

    const cleanSourceUrl = typeof body.sourceUrl === 'string' ? body.sourceUrl.trim() : '';
    if (cleanSourceUrl && !isSafeHttpUrl(cleanSourceUrl)) {
      return c.json({ error: 'Invalid `sourceUrl`. Only http:// and https:// URLs are allowed.' }, 400);
    }

    const result = await IngestionService.ingestDocument({
      fileBuffer: pdfBuffer,
      fileName: uploaded.name || 'document.pdf',
      bankName: cleanBank,
      productName: cleanProduct,
      docType: rawDocType as BankingDocType,
      publicationDate: typeof body.publicationDate === 'string' ? body.publicationDate : undefined,
      effectiveDate,
      version: typeof body.version === 'string' && body.version.trim() ? body.version.trim() : '1.0',
      sourceUrl: cleanSourceUrl || undefined,
    });

    return c.json(result);
  } catch (error: any) {
    console.error('Ingestion endpoint error:', error);
    return c.json({ error: 'Failed to ingest and process document.' }, 500);
  }
});

api.get('/documents', async (c) => {
  const authErr = await resolveAuth(c, true);
  if (authErr) return authErr;
  try {
    const paging = parsePaginationParams(c.req.query('page'), c.req.query('limit'), 20, 100);
    if (paging.error) {
      return c.json({ error: paging.error }, 400);
    }
    const documents = await IngestionService.listDocuments();
    if (!paging.enabled) {
      return c.json({ documents });
    }
    const paged = paginateItems(documents, paging.page, paging.limit);
    return c.json({ documents: paged.items, pagination: paged.pagination });
  } catch (error: any) {
    console.error('List documents error:', error);
    return c.json({ error: 'Failed to load documents.' }, 500);
  }
});

api.get('/documents/:id', async (c) => {
  const authErr = await resolveAuth(c, true);
  if (authErr) return authErr;
  try {
    const docId = c.req.param('id').trim();
    if (!isValidUuid(docId)) {
      return c.json({ error: 'Invalid document ID format. Expected UUID.' }, 400);
    }
    const document = await IngestionService.getDocument(docId);
    if (!document) return c.json({ error: 'Document not found.' }, 404);
    return c.json({ document });
  } catch (error: any) {
    console.error('Get document error:', error);
    return c.json({ error: 'Failed to load document.' }, 500);
  }
});

api.get('/documents/:id/chunks', async (c) => {
  const authErr = await resolveAuth(c, true);
  if (authErr) return authErr;
  try {
    const docId = c.req.param('id').trim();
    if (!isValidUuid(docId)) {
      return c.json({ error: 'Invalid document ID format. Expected UUID.' }, 400);
    }
    let limit = 50;
    const rawLimit = c.req.query('limit');
    if (rawLimit !== undefined) {
      const parsedLimit = Number(rawLimit);
      if (!Number.isInteger(parsedLimit) || parsedLimit < 1) {
        return c.json({ error: 'Query parameter `limit` must be a positive integer.' }, 400);
      }
      limit = Math.min(200, parsedLimit);
    }
    const chunks = await IngestionService.getDocumentChunks(docId, limit);
    return c.json({ documentId: docId, totalReturned: chunks.length, chunks });
  } catch (error: any) {
    console.error('Get document chunks error:', error);
    return c.json({ error: 'Failed to load document chunks.' }, 500);
  }
});

api.delete('/documents/:id', async (c) => {
  const authErr = await resolveAuth(c, true, true);
  if (authErr) return authErr;
  const limited = await applyRateLimit(c, 'write', 60);
  if (limited) return limited;

  try {
    const docId = c.req.param('id').trim();
    if (!isValidUuid(docId)) {
      return c.json({ error: 'Invalid document ID format. Expected UUID.' }, 400);
    }
    const existing = await IngestionService.getDocument(docId);
    if (!existing) return c.json({ error: 'Document not found.' }, 404);
    await IngestionService.deleteDocument(docId);
    return c.body(null, 204);
  } catch (error: any) {
    console.error('Delete document error:', error);
    return c.json({ error: 'Failed to delete document.' }, 500);
  }
});

api.post('/loans/calculate-emi', async (c) => {
  const limited = await applyRateLimit(c, 'write', 60);
  if (limited) return limited;
  const { body, errorResponse } = await parseJsonBody(c);
  if (errorResponse) return errorResponse;

  try {
    const {
      principal,
      annualInterestRate,
      tenureMonths,
      frequency = 'monthly',
      structureType = 'standard',
      stepUpPercentage = 5,
      balloonPercentage = 20,
    } = body || {};

    if (
      typeof principal !== 'number' ||
      !Number.isFinite(principal) ||
      principal <= 0 ||
      principal > 1_000_000_000 ||
      typeof annualInterestRate !== 'number' ||
      !Number.isFinite(annualInterestRate) ||
      annualInterestRate < 0 ||
      annualInterestRate > 100 ||
      typeof tenureMonths !== 'number' ||
      !Number.isInteger(tenureMonths) ||
      tenureMonths < 1 ||
      tenureMonths > 600
    ) {
      return c.json(
        { error: 'Provide valid positive `principal` (<= 1e9), `annualInterestRate` (0-100), and integer `tenureMonths` (1-600).' },
        400
      );
    }
    if (!VALID_LOAN_STRUCTURES.has(structureType)) {
      return c.json({ error: 'Invalid `structureType`. Expected standard, step_up, or balloon.' }, 400);
    }
    if (structureType === 'standard' && !VALID_FREQUENCIES.has(frequency)) {
      return c.json({ error: 'Invalid `frequency`. Expected monthly, bi_weekly, weekly, or accelerated_bi_weekly.' }, 400);
    }
    if (structureType === 'step_up') {
      if (typeof stepUpPercentage !== 'number' || !Number.isFinite(stepUpPercentage) || stepUpPercentage < 0 || stepUpPercentage > 50) {
        return c.json({ error: '`stepUpPercentage` must be a finite number between 0 and 50.' }, 400);
      }
      return c.json(FinancialCalculator.calculateStepUpEmi(principal, annualInterestRate, tenureMonths, stepUpPercentage));
    }
    if (structureType === 'balloon') {
      if (typeof balloonPercentage !== 'number' || !Number.isFinite(balloonPercentage) || balloonPercentage < 1 || balloonPercentage > 80) {
        return c.json({ error: '`balloonPercentage` must be a finite number between 1 and 80.' }, 400);
      }
      return c.json(FinancialCalculator.calculateBalloonEmi(principal, annualInterestRate, tenureMonths, balloonPercentage));
    }
    return c.json(FinancialCalculator.calculateEmi(principal, annualInterestRate, tenureMonths, frequency));
  } catch (error: any) {
    return c.json({ error: error?.message }, 400);
  }
});

const CARDS_CACHE_TTL_MS = 60_000;

function getCfEdgeCache(): Cache | null {
  try {
    if (typeof caches !== 'undefined' && 'default' in caches) {
      return (caches as unknown as { default: Cache }).default;
    }
  } catch {}
  return null;
}

async function tryEdgeCacheHit(c: Context): Promise<Response | null> {
  const edgeCache = getCfEdgeCache();
  if (!edgeCache || c.req.method !== 'GET') return null;
  try {
    const hit = await edgeCache.match(new Request(c.req.url, { method: 'GET' }));
    if (!hit) return null;
    const res = new Response(hit.body, hit);
    res.headers.set('X-Edge-Cache', 'HIT');
    return res;
  } catch {
    return null;
  }
}

function storeEdgeCache(c: Context, response: Response): Response {
  const edgeCache = getCfEdgeCache();
  if (!edgeCache || c.req.method !== 'GET' || !response.ok) return response;
  const clone = response.clone();
  const putPromise = edgeCache
    .put(new Request(c.req.url, { method: 'GET' }), clone)
    .catch(() => {});
  try {
    c.executionCtx?.waitUntil(putPromise);
  } catch {}
  response.headers.set('X-Edge-Cache', 'MISS');
  return response;
}

api.get('/cards', async (c) => {
  try {
    const edgeHit = await tryEdgeCacheHit(c);
    if (edgeHit) return edgeHit;

    const category = c.req.query('category');
    const bank = c.req.query('bank');
    const sector = c.req.query('sector');
    const cardType = c.req.query('cardType');
    const paging = parsePaginationParams(c.req.query('page'), c.req.query('limit'), 20, 100);
    if (paging.error) {
      return c.json({ error: paging.error }, 400);
    }

    const cacheKey = `cards:v1:${JSON.stringify({
      category: category || '',
      bank: bank || '',
      sector: sector || '',
      cardType: cardType || '',
    })}`;

    const cached = await CacheService.getJson<{ cards: any[] }>(cacheKey);
    if (cached.hit) {
      c.header('Cache-Control', 'public, max-age=60, s-maxage=60, stale-while-revalidate=300');
      c.header('X-Cache', cached.source === 'redis' ? 'HIT-REDIS' : cached.source === 'postgres' ? 'HIT-PG' : 'HIT');
      const body = !paging.enabled
        ? cached.value
        : (() => {
            const paged = paginateItems(cached.value.cards, paging.page, paging.limit);
            return { cards: paged.items, pagination: paged.pagination };
          })();
      return storeEdgeCache(c, c.json(body));
    }

    let query = supabase
      .from('banking_products')
      .select(
        'id, bank_name, product_name, category, sub_category, annual_fee, fee_waiver_spend_annual, forex_markup_percent, lounge_access_domestic_per_quarter, lounge_access_international_per_year, reward_rate_percentage, key_features, exclusions, fee_details'
      )
      .eq('is_active', true);

    if (cardType === 'credit_card' || cardType === 'debit_card') {
      query = query.eq('category', cardType);
    } else {
      query = query.in('category', ['credit_card', 'debit_card']);
    }

    if (category && category !== 'All') {
      query = query.ilike('sub_category', `%${escapeLikePattern(category)}%`);
    }
    if (bank && bank !== 'All') {
      query = query.ilike('bank_name', `%${escapeLikePattern(bank)}%`);
    }

    const { data: dbCards, error } = await query
      .order('bank_name', { ascending: true })
      .order('product_name', { ascending: true });

    if (error) {
      console.warn('Could not fetch cards from DB:', error.message);
    }

    let cards = dbCards || [];
    if (sector && sector !== 'All') {
      const target = sector.toLowerCase();
      cards = cards.filter((card: any) => (card.fee_details?.bankSector || '').toLowerCase().includes(target));
    }

    const payload = { cards };
    if (!error) {
      await CacheService.setJson(cacheKey, payload, CARDS_CACHE_TTL_MS);
    }

    c.header('Cache-Control', 'public, max-age=60, s-maxage=60, stale-while-revalidate=300');
    c.header('X-Cache', 'MISS');
    const body = !paging.enabled
      ? payload
      : (() => {
          const paged = paginateItems(cards, paging.page, paging.limit);
          return { cards: paged.items, pagination: paged.pagination };
        })();
    return storeEdgeCache(c, c.json(body));
  } catch (error: any) {
    console.error('Cards list error:', error);
    return c.json({ error: 'Failed to load cards.' }, 500);
  }
});

api.post('/cards/compare', async (c) => {
  const limited = await applyRateLimit(c, 'write', 60);
  if (limited) return limited;
  const { body, errorResponse } = await parseJsonBody(c);
  if (errorResponse) return errorResponse;

  try {
    const { cardIds, annualSpend = 300000 } = body || {};
    if (!cardIds || !Array.isArray(cardIds) || cardIds.length < 2 || cardIds.length > 4) {
      return c.json({ error: 'Please provide between 2 and 4 card IDs to compare in `cardIds` array.' }, 400);
    }
    if (!cardIds.every((id) => typeof id === 'string' && isValidUuid(id))) {
      return c.json({ error: 'All entries in `cardIds` must be valid UUID strings.' }, 400);
    }

    const spendNum = Number(annualSpend);
    if (!Number.isFinite(spendNum) || spendNum < 0 || spendNum > 10_000_000_000) {
      return c.json({ error: '`annualSpend` must be a valid non-negative number.' }, 400);
    }

    const { data: dbCards, error } = await supabase
      .from('banking_products')
      .select('*')
      .in('category', ['credit_card', 'debit_card'])
      .in('id', cardIds);

    if (error) return c.json({ error: error.message }, 500);

    const cards = dbCards || [];
    if (cards.length === 0) {
      return c.json({ error: 'None of the requested cards were found in the database.' }, 404);
    }

    const comparedCards = cards.map((card) => {
      const annualFee = card.annual_fee !== null && card.annual_fee !== undefined ? Number(card.annual_fee) : 0;
      const feeWaiverSpend = card.fee_waiver_spend_annual !== null && card.fee_waiver_spend_annual !== undefined ? Number(card.fee_waiver_spend_annual) : null;
      const rewardRate = card.reward_rate_percentage !== null && card.reward_rate_percentage !== undefined ? Number(card.reward_rate_percentage) : 1.5;

      const isFeeWaived = feeWaiverSpend !== null && feeWaiverSpend > 0 && spendNum >= feeWaiverSpend;
      const effectiveAnnualFee = isFeeWaived ? 0 : annualFee;
      const annualGrossRewardsInr = Math.round((spendNum * rewardRate) / 100);
      const netAnnualValueInr = annualGrossRewardsInr - effectiveAnnualFee;

      const domesticLoungePerQuarter = Number(card.lounge_access_domestic_per_quarter ?? 0);
      const internationalLoungePerYear = Number(card.lounge_access_international_per_year ?? 0);
      const totalAnnualLoungeVisits = (domesticLoungePerQuarter >= 99 ? 24 : domesticLoungePerQuarter * 4) + internationalLoungePerYear;

      return {
        id: card.id,
        bankName: card.bank_name,
        productName: card.product_name,
        category: card.sub_category || 'general',
        annualFee,
        feeWaiverSpend,
        isFeeWaived,
        effectiveAnnualFee,
        rewardRatePercent: rewardRate,
        annualGrossRewardsInr,
        netAnnualValueInr,
        forexMarkupPercent: card.forex_markup_percent !== null && card.forex_markup_percent !== undefined ? Number(card.forex_markup_percent) : 3.5,
        domesticLoungePerQuarter,
        internationalLoungePerYear,
        totalAnnualLoungeVisits,
        keyFeatures: card.key_features || [],
        exclusions: card.exclusions || [],
      };
    });

    const highestNetValueCard = [...comparedCards].sort((a, b) => b.netAnnualValueInr - a.netAnnualValueInr)[0];
    const bestTravelCard = [...comparedCards].sort((a, b) => b.totalAnnualLoungeVisits - a.totalAnnualLoungeVisits)[0];
    const lowestForexCard = [...comparedCards].sort((a, b) => a.forexMarkupPercent - b.forexMarkupPercent)[0];

    return c.json({
      simulatedAnnualSpend: spendNum,
      cardsComparedCount: comparedCards.length,
      cards: comparedCards,
      recommendations: {
        highestNetValue: {
          productName: highestNetValueCard.productName,
          bankName: highestNetValueCard.bankName,
          netValueInr: highestNetValueCard.netAnnualValueInr,
          reason: `Generates highest net annual return of ₹${highestNetValueCard.netAnnualValueInr.toLocaleString('en-IN')} on annual spend of ₹${spendNum.toLocaleString('en-IN')}.`,
        },
        bestForTravel: {
          productName: bestTravelCard.productName,
          bankName: bestTravelCard.bankName,
          totalLoungeVisits: bestTravelCard.totalAnnualLoungeVisits,
          reason: `Provides ${bestTravelCard.totalAnnualLoungeVisits} total annual airport lounge visits.`,
        },
        lowestForex: {
          productName: lowestForexCard.productName,
          bankName: lowestForexCard.bankName,
          markup: `${lowestForexCard.forexMarkupPercent}%`,
          reason: `Lowest foreign exchange markup of ${lowestForexCard.forexMarkupPercent}% on international spends.`,
        },
      },
    });
  } catch (error: any) {
    return c.json({ error: error?.message }, 500);
  }
});

api.get('/cards/:id', async (c) => {
  try {
    const edgeHit = await tryEdgeCacheHit(c);
    if (edgeHit) return edgeHit;

    const cardId = c.req.param('id').trim();
    if (!isValidUuid(cardId)) {
      return c.json({ error: 'Invalid card ID format. Expected UUID.' }, 400);
    }

    const cacheKey = `card:v1:${cardId}`;
    const cached = await CacheService.getJson<{ card: any }>(cacheKey);
    if (cached.hit) {
      c.header('Cache-Control', 'public, max-age=60, s-maxage=60, stale-while-revalidate=300');
      c.header('X-Cache', cached.source === 'redis' ? 'HIT-REDIS' : cached.source === 'postgres' ? 'HIT-PG' : 'HIT');
      return storeEdgeCache(c, c.json(cached.value));
    }

    const { data: card, error } = await supabase
      .from('banking_products')
      .select('*')
      .in('category', ['credit_card', 'debit_card'])
      .eq('id', cardId)
      .maybeSingle();

    if (error) return c.json({ error: error.message }, 500);
    if (!card) return c.json({ error: 'Card not found.' }, 404);

    const payload = { card };
    await CacheService.setJson(cacheKey, payload, CARDS_CACHE_TTL_MS);
    c.header('Cache-Control', 'public, max-age=60, s-maxage=60, stale-while-revalidate=300');
    c.header('X-Cache', 'MISS');
    return storeEdgeCache(c, c.json(payload));
  } catch (error: any) {
    return c.json({ error: error?.message }, 500);
  }
});

api.get('/cards/:id/profile', async (c) => {
  const limited = await applyRateLimit(c, 'ai', 30);
  if (limited) return limited;
  try {
    const edgeHit = await tryEdgeCacheHit(c);
    if (edgeHit) return edgeHit;

    const cardId = c.req.param('id').trim();
    if (!isValidUuid(cardId)) {
      return c.json({ error: 'Invalid card ID format. Expected UUID.' }, 400);
    }
    const enrich = c.req.query('enrich') === '1' || c.req.query('enrich') === 'true';
    const data = await CardIntelligenceService.getCardProfile360(cardId, { enrich });
    if (!data) return c.json({ error: 'Card not found.' }, 404);
    if (data.enriched) {
      c.header('Cache-Control', 'public, max-age=120, s-maxage=120, stale-while-revalidate=300');
      return storeEdgeCache(c, c.json(data));
    }
    c.header('Cache-Control', 'no-store');
    return c.json(data);
  } catch (error: any) {
    return c.json({ error: error?.message || 'Failed to build 360° card profile.' }, 500);
  }
});

api.post('/cards/:id/benefit-conditions', async (c) => {
  const authErr = await resolveAuth(c, true);
  if (authErr) return authErr;
  const limited = await applyRateLimit(c, 'ai', 30);
  if (limited) return limited;

  const { body, errorResponse } = await parseJsonBody(c);
  if (errorResponse) return errorResponse;

  try {
    const cardId = c.req.param('id').trim();
    if (!isValidUuid(cardId)) {
      return c.json({ error: 'Invalid card ID format. Expected UUID.' }, 400);
    }
    const benefitTitle = typeof body?.benefitTitle === 'string' ? body.benefitTitle.trim() : '';
    if (!benefitTitle || benefitTitle.length > 200) {
      return c.json({ error: 'Field `benefitTitle` is required (max 200 chars).' }, 400);
    }
    const result = await CardIntelligenceService.getBenefitConditions(cardId, benefitTitle);
    if (!result) return c.json({ error: 'Card not found.' }, 404);
    return c.json(result);
  } catch (error: any) {
    console.error('Benefit conditions error:', error);
    if (isCircuitOpenError(error)) {
      c.header('Retry-After', String(error.retryAfterSeconds));
      return c.json({ error: error.message }, 503);
    }
    return c.json({ error: 'Failed to fetch benefit conditions.' }, 500);
  }
});

api.post('/rewards/calculate-value', async (c) => {
  const limited = await applyRateLimit(c, 'write', 60);
  if (limited) return limited;
  const { body, errorResponse } = await parseJsonBody(c);
  if (errorResponse) return errorResponse;

  try {
    const { points, spendAmountInr = 0, cardType = 'standard_rewards' } = body || {};
    if (typeof points !== 'number' || !Number.isFinite(points) || points < 0 || points > 100_000_000) {
      return c.json({ error: 'Please provide a valid non-negative number for `points`.' }, 400);
    }
    if (typeof spendAmountInr !== 'number' || !Number.isFinite(spendAmountInr) || spendAmountInr < 0) {
      return c.json({ error: '`spendAmountInr` must be a valid non-negative number.' }, 400);
    }
    if (!VALID_REWARD_CARD_TYPES.has(cardType)) {
      return c.json({ error: 'Invalid `cardType`. Expected standard_rewards, premium_travel, or lifestyle_cashback.' }, 400);
    }
    return c.json(FinancialCalculator.calculateRewardValue(points, spendAmountInr, cardType));
  } catch (error: any) {
    return c.json({ error: error?.message }, 400);
  }
});

api.post('/search/inspect', async (c) => {
  const authErr = await resolveAuth(c, true);
  if (authErr) return authErr;
  const limited = await applyRateLimit(c, 'ai', 30);
  if (limited) return limited;

  const { body, errorResponse } = await parseJsonBody(c);
  if (errorResponse) return errorResponse;

  try {
    const { query, bankName, productName, docType, matchCount = 5 } = body || {};
    if (!query || typeof query !== 'string' || query.trim().length === 0) {
      return c.json({ error: 'Field `query` is required.' }, 400);
    }
    if (query.trim().length > 1000) {
      return c.json({ error: 'Field `query` exceeds 1000 characters.' }, 400);
    }
    const parsedMatchCount = Number(matchCount);
    if (!Number.isInteger(parsedMatchCount) || parsedMatchCount < 1) {
      return c.json({ error: 'Field `matchCount` must be a positive integer.' }, 400);
    }
    const inspection = await RetrievalService.inspectHybridSearch(query.trim(), {
      bankName: typeof bankName === 'string' && bankName.trim() ? bankName.trim() : undefined,
      productName: typeof productName === 'string' && productName.trim() ? productName.trim() : undefined,
      docType: typeof docType === 'string' && docType.trim() ? docType.trim() : undefined,
      matchCount: Math.min(20, parsedMatchCount),
    });
    return c.json(inspection);
  } catch (error: any) {
    console.error('Search inspect error:', error);
    if (isCircuitOpenError(error)) {
      c.header('Retry-After', String(error.retryAfterSeconds));
      return c.json({ error: error.message }, 503);
    }
    return c.json({ error: 'Failed to inspect hybrid search.' }, 500);
  }
});

api.get('/chats', async (c) => {
  const authErr = await resolveAuth(c, true);
  if (authErr) return authErr;
  const limited = await applyRateLimit(c, 'write', 60);
  if (limited) return limited;

  try {
    const paging = parsePaginationParams(c.req.query('page'), c.req.query('limit'), 25, 100);
    if (paging.error) {
      return c.json({ error: paging.error }, 400);
    }
    const chats = await ChatHistoryService.listChats(c.get('userSupabase')!, c.get('authUser')!.id, c.req.query('q'));
    c.header('Cache-Control', 'private, no-store');
    if (!paging.enabled) {
      return c.json({ chats });
    }
    const paged = paginateItems(chats, paging.page, paging.limit);
    return c.json({ chats: paged.items, pagination: paged.pagination });
  } catch (error: any) {
    return c.json({ error: error?.message || 'Failed to load conversations.' }, 500);
  }
});

api.post('/chats', async (c) => {
  const authErr = await resolveAuth(c, true);
  if (authErr) return authErr;
  const limited = await applyRateLimit(c, 'write', 60);
  if (limited) return limited;

  const { body, errorResponse } = await parseJsonBody(c);
  if (errorResponse) return errorResponse;

  try {
    const rawTitle = body?.title;
    if (rawTitle !== undefined && typeof rawTitle !== 'string') {
      return c.json({ error: 'Field `title` must be a string.' }, 400);
    }
    const title = typeof rawTitle === 'string' ? rawTitle.trim() : undefined;
    if (title && title.length > 200) {
      return c.json({ error: 'Field `title` must be 200 characters or fewer.' }, 400);
    }
    const chat = await ChatHistoryService.createChat(c.get('userSupabase')!, c.get('authUser')!.id, title);
    return c.json({ chat }, 201);
  } catch (error: any) {
    return c.json({ error: error?.message || 'Failed to create conversation.' }, 500);
  }
});

api.get('/chats/:id', async (c) => {
  const authErr = await resolveAuth(c, true);
  if (authErr) return authErr;
  const limited = await applyRateLimit(c, 'write', 60);
  if (limited) return limited;

  try {
    const chatId = c.req.param('id').trim();
    if (!isValidUuid(chatId)) {
      return c.json({ error: 'Invalid conversation ID format. Expected UUID.' }, 400);
    }
    const result = await ChatHistoryService.getChatWithMessages(c.get('userSupabase')!, c.get('authUser')!.id, chatId);
    if (!result) return c.json({ error: 'Conversation not found or access denied.' }, 404);
    return c.json(result);
  } catch (error: any) {
    return c.json({ error: error?.message || 'Failed to load conversation.' }, 500);
  }
});

api.patch('/chats/:id', async (c) => {
  const authErr = await resolveAuth(c, true);
  if (authErr) return authErr;
  const limited = await applyRateLimit(c, 'write', 60);
  if (limited) return limited;

  const { body, errorResponse } = await parseJsonBody(c);
  if (errorResponse) return errorResponse;

  try {
    const chatId = c.req.param('id').trim();
    if (!isValidUuid(chatId)) {
      return c.json({ error: 'Invalid conversation ID format. Expected UUID.' }, 400);
    }
    const title = typeof body?.title === 'string' ? body.title.trim() : '';
    if (!title) return c.json({ error: 'Field `title` is required.' }, 400);
    if (title.length > 200) return c.json({ error: 'Field `title` must be 200 characters or fewer.' }, 400);

    const updated = await ChatHistoryService.renameChat(c.get('userSupabase')!, c.get('authUser')!.id, chatId, title);
    if (!updated) return c.json({ error: 'Conversation not found or access denied.' }, 404);
    return c.json({ chat: updated });
  } catch (error: any) {
    return c.json({ error: error?.message || 'Failed to rename conversation.' }, 500);
  }
});

api.delete('/chats', async (c) => {
  const authErr = await resolveAuth(c, true);
  if (authErr) return authErr;
  const limited = await applyRateLimit(c, 'write', 60);
  if (limited) return limited;

  try {
    const result = await AccountService.deleteAllChats(c.get('userSupabase')!, c.get('authUser')!);
    return c.json({ deleted: true, ...result });
  } catch (error: any) {
    const status = error instanceof AccountError ? (error.status as any) : 500;
    return c.json({ error: error?.message || 'Failed to delete conversations.' }, status);
  }
});

api.delete('/chats/:id', async (c) => {
  const authErr = await resolveAuth(c, true);
  if (authErr) return authErr;
  const limited = await applyRateLimit(c, 'write', 60);
  if (limited) return limited;

  try {
    const chatId = c.req.param('id').trim();
    if (!isValidUuid(chatId)) {
      return c.json({ error: 'Invalid conversation ID format. Expected UUID.' }, 400);
    }
    const deleted = await ChatHistoryService.deleteChat(c.get('userSupabase')!, c.get('authUser')!.id, chatId);
    if (!deleted) return c.json({ error: 'Conversation not found or access denied.' }, 404);
    return c.body(null, 204);
  } catch (error: any) {
    return c.json({ error: error?.message || 'Failed to delete conversation.' }, 500);
  }
});

api.get('/account', async (c) => {
  const authErr = await resolveAuth(c, true);
  if (authErr) return authErr;
  const limited = await applyRateLimit(c, 'write', 60);
  if (limited) return limited;

  try {
    const account = await AccountService.getAccount(c.get('userSupabase')!, c.get('authUser')!);
    return c.json(account);
  } catch (error: any) {
    const status = error instanceof AccountError ? (error.status as any) : 500;
    return c.json({ error: error?.message || 'Failed to load account.' }, status);
  }
});

api.patch('/account/profile', async (c) => {
  const authErr = await resolveAuth(c, true);
  if (authErr) return authErr;
  const limited = await applyRateLimit(c, 'write', 60);
  if (limited) return limited;

  const { body, errorResponse } = await parseJsonBody(c);
  if (errorResponse) return errorResponse;

  try {
    const profile = await AccountService.updateProfile(c.get('userSupabase')!, c.get('authUser')!, body);
    return c.json({ profile });
  } catch (error: any) {
    const status = error instanceof AccountError ? (error.status as any) : 500;
    return c.json({ error: error?.message || 'Failed to update profile.' }, status);
  }
});

api.post('/account/avatar', async (c) => {
  const authErr = await resolveAuth(c, true);
  if (authErr) return authErr;
  const limited = await applyRateLimit(c, 'write', 60);
  if (limited) return limited;

  try {
    const body = await c.req.parseBody();
    const uploaded = body.avatar;
    if (!(uploaded instanceof File)) {
      return c.json({ error: 'Please choose an image file (PNG, JPEG, or WebP).' }, 400);
    }
    if (uploaded.size > MAX_AVATAR_BYTES) {
      return c.json({ error: 'Avatar image must be 1 MB or smaller.' }, 400);
    }
    const buffer = Buffer.from(await uploaded.arrayBuffer());
    const profile = await AccountService.uploadAvatar(c.get('userSupabase')!, c.get('authUser')!, {
      buffer,
      originalname: uploaded.name || 'avatar.png',
      mimetype: uploaded.type || 'application/octet-stream',
    });
    return c.json({ profile });
  } catch (error: any) {
    const status = error instanceof AccountError ? (error.status as any) : 500;
    return c.json({ error: error?.message || 'Failed to upload profile picture.' }, status);
  }
});

api.delete('/account/avatar', async (c) => {
  const authErr = await resolveAuth(c, true);
  if (authErr) return authErr;
  const limited = await applyRateLimit(c, 'write', 60);
  if (limited) return limited;

  try {
    const profile = await AccountService.removeAvatar(c.get('userSupabase')!, c.get('authUser')!);
    return c.json({ profile });
  } catch (error: any) {
    const status = error instanceof AccountError ? (error.status as any) : 500;
    return c.json({ error: error?.message || 'Failed to remove profile picture.' }, status);
  }
});

api.patch('/account/settings', async (c) => {
  const authErr = await resolveAuth(c, true);
  if (authErr) return authErr;
  const limited = await applyRateLimit(c, 'write', 60);
  if (limited) return limited;

  const { body, errorResponse } = await parseJsonBody(c);
  if (errorResponse) return errorResponse;

  try {
    const settings = await AccountService.updateSettings(c.get('userSupabase')!, c.get('authUser')!, body);
    return c.json({ settings });
  } catch (error: any) {
    const status = error instanceof AccountError ? (error.status as any) : 500;
    return c.json({ error: error?.message || 'Failed to save settings.' }, status);
  }
});

api.post('/account/reauthenticate', async (c) => {
  const authErr = await resolveAuth(c, true);
  if (authErr) return authErr;
  const limited = await applyRateLimit(c, 'write', 60);
  if (limited) return limited;

  const { body, errorResponse } = await parseJsonBody(c);
  if (errorResponse) return errorResponse;

  try {
    await AccountService.verifyReauthentication(c.get('authUser')!, {
      currentPassword: body?.currentPassword,
      confirmationEmail: body?.confirmationEmail,
    });
    return c.json({ verified: true });
  } catch (error: any) {
    const status = error instanceof AccountError ? (error.status as any) : 401;
    return c.json({ error: error?.message || 'Identity verification failed.' }, status);
  }
});

api.get('/account/export', async (c) => {
  const authErr = await resolveAuth(c, true);
  if (authErr) return authErr;
  const limited = await applyRateLimit(c, 'write', 60);
  if (limited) return limited;

  try {
    const rawScope = (c.req.query('scope') || 'all').trim().toLowerCase();
    const scope = rawScope === 'account' || rawScope === 'chats' ? rawScope : 'all';
    const exported = await AccountService.exportAccountData(c.get('userSupabase')!, c.get('authUser')!, scope);
    return c.json(exported);
  } catch (error: any) {
    const status = error instanceof AccountError ? (error.status as any) : 500;
    return c.json({ error: error?.message || 'Failed to export user data.' }, status);
  }
});

api.delete('/account', async (c) => {
  const authErr = await resolveAuth(c, true);
  if (authErr) return authErr;
  const limited = await applyRateLimit(c, 'write', 60);
  if (limited) return limited;

  const { body, errorResponse } = await parseJsonBody(c);
  if (errorResponse) return errorResponse;

  try {
    await AccountService.deleteAccountPermanently(c.get('userSupabase')!, c.get('authUser')!, {
      confirmation: body?.confirmation,
      currentPassword: body?.currentPassword,
      confirmationEmail: body?.confirmationEmail,
    });

    c.header('Cache-Control', 'private, no-store');
    return c.body(null, 204);
  } catch (error: any) {
    console.error('Delete account error:', error);
    const status = error instanceof AccountError ? (error.status as any) : 500;
    return c.json({ error: error?.message || 'Failed to delete account data.' }, status);
  }
});

api.all('*', (c) => c.json({ error: 'API endpoint not found.' }, 404));

api.use('*', async (c, next) => {
  await next();
  c.header('X-Robots-Tag', 'noindex, nofollow');
});

app.onError((err, c) => {
  logStructured('error', 'unhandled_worker_error', {
    method: c.req.method,
    path: new URL(c.req.url).pathname,
    message: err?.message || 'Unexpected worker error',
  });
  return c.json({ error: 'Internal server error.' }, 500);
});

app.get('/sitemap.xml', async (c) => {
  setRuntimeEnv(c.env);
  const origin = (getEnv('SITE_URL') || getEnv('VITE_SITE_URL') || new URL(c.req.url).origin).replace(/\/+$/, '');
  const xml = await buildSitemapXml(origin);
  c.header('Cache-Control', 'public, max-age=3600');
  return c.body(xml, 200, { 'Content-Type': 'application/xml; charset=utf-8' });
});

app.route('/api', api);

export default app;
