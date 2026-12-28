import express, { NextFunction, Request, Response } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import zlib from 'zlib';
import apiRoutes from './routes/api.routes.js';
import { closePgPool } from './config/postgres.js';
import { validateStartupEnv } from './config/runtime-env.js';
import { ConceptNetService } from './services/conceptnet.service.js';
import { RetrievalService } from './services/retrieval.service.js';
import {
  exportOtlpSpan,
  httpLatencyTracker,
  logStructured,
  parseOrCreateTraceContext,
} from './utils/telemetry.js';
import { evaluateSuspiciousTrafficAndWaf } from './middleware/security-waf.js';
import { buildSitemapXml } from './utils/sitemap.js';

// Load environment variables
dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

const app = express();
const PORT = process.env.PORT || 5000;

app.disable('x-powered-by');
app.set('trust proxy', 1);

const DEV_ALLOWED_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];
const envOrigins = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const allowedOrigins = new Set([
  ...(process.env.NODE_ENV === 'production' ? [] : DEV_ALLOWED_ORIGINS),
  ...envOrigins,
]);

// Optional HTTPS enforcement behind reverse proxy when ENFORCE_HTTPS=true
app.use((req: Request, res: Response, next: NextFunction) => {
  if (
    process.env.ENFORCE_HTTPS === 'true' &&
    req.protocol !== 'https' &&
    req.get('x-forwarded-proto') !== 'https'
  ) {
    res.redirect(301, `https://${req.get('host')}${req.originalUrl}`);
    return;
  }
  next();
});

// Distributed OpenTelemetry trace context, structured JSON logging, Server-Timing & P95 metrics
app.use((req: Request, res: Response, next: NextFunction) => {
  const startMs = Date.now();
  const startPerf = performance.now();
  const trace = parseOrCreateTraceContext(req.header('traceparent'));
  const requestId = req.header('x-request-id') || trace.spanId;

  res.setHeader('X-Request-Id', requestId);
  res.setHeader('X-Trace-Id', trace.traceId);
  res.setHeader('traceparent', trace.traceparent);

  const origEnd = res.end.bind(res) as (...args: any[]) => Response;
  res.end = ((...args: any[]) => {
    const durationMs = Math.round((performance.now() - startPerf) * 100) / 100;
    if (!res.headersSent) {
      res.setHeader('Server-Timing', `app;dur=${durationMs}`);
      // Enforce HttpOnly/SameSite/Secure flags if any response ever sets cookies
      const rawCookies = res.getHeader('Set-Cookie');
      if (rawCookies) {
        const list = Array.isArray(rawCookies) ? rawCookies : [String(rawCookies)];
        const isProd = process.env.NODE_ENV === 'production';
        res.setHeader(
          'Set-Cookie',
          list.map((cookie) => {
            let hardened = cookie;
            if (!/;\s*HttpOnly\b/i.test(hardened)) hardened += '; HttpOnly';
            if (!/;\s*SameSite=/i.test(hardened)) hardened += '; SameSite=Lax';
            if (!/;\s*Path=/i.test(hardened)) hardened += '; Path=/';
            if (isProd && !/;\s*Secure\b/i.test(hardened)) hardened += '; Secure';
            return hardened;
          })
        );
      }
    }
    return origEnd(...args);
  }) as any;

  res.on('finish', () => {
    const endMs = Date.now();
    const durationMs = Math.round((performance.now() - startPerf) * 100) / 100;
    httpLatencyTracker.record(durationMs);
    logStructured(res.statusCode >= 500 ? 'error' : 'info', 'http_request', {
      requestId,
      traceId: trace.traceId,
      method: req.method,
      path: req.originalUrl.split('?')[0],
      status: res.statusCode,
      durationMs,
    });
    void exportOtlpSpan({
      trace,
      name: `${req.method} ${req.originalUrl.split('?')[0]}`,
      startTimeMs: startMs,
      endTimeMs: endMs,
      statusCode: res.statusCode,
      attributes: {
        'http.method': req.method,
        'http.route': req.originalUrl.split('?')[0],
        'http.status_code': res.statusCode,
      },
    });
  });

  next();
});

// Brotli / Gzip response compression (Cloudflare CDN handles prod static assets; this covers Express API responses)
app.use((req: Request, res: Response, next: NextFunction) => {
  const origWrite = res.write.bind(res) as (...args: any[]) => boolean;
  const origEnd = res.end.bind(res) as (...args: any[]) => Response;
  let streamed = false;

  res.write = ((...args: any[]) => {
    streamed = true;
    return origWrite(...args);
  }) as any;

  res.end = ((chunk?: any, encoding?: any, cb?: any) => {
    if (typeof encoding === 'function') {
      cb = encoding;
      encoding = undefined;
    }
    const accept = String(req.headers['accept-encoding'] || '');
    const contentType = String(res.getHeader('Content-Type') || '');
    const canCompress =
      !streamed &&
      !res.headersSent &&
      req.method !== 'HEAD' &&
      !res.getHeader('Content-Encoding') &&
      !/text\/event-stream/i.test(contentType) &&
      /json|text\/|javascript|xml|svg/i.test(contentType) &&
      chunk != null;

    if (!canCompress) {
      return encoding ? origEnd(chunk, encoding, cb) : origEnd(chunk, cb);
    }

    const buf = Buffer.isBuffer(chunk)
      ? chunk
      : Buffer.from(String(chunk), (typeof encoding === 'string' ? encoding : 'utf8') as BufferEncoding);

    if (buf.length < 1024) {
      return encoding ? origEnd(chunk, encoding, cb) : origEnd(chunk, cb);
    }

    res.setHeader('Vary', 'Accept-Encoding');
    if (/\bbr\b/i.test(accept)) {
      zlib.brotliCompress(
        buf,
        { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } },
        (err, compressed) => {
          if (err || !compressed) {
            origEnd(buf, cb);
            return;
          }
          res.setHeader('Content-Encoding', 'br');
          res.setHeader('Content-Length', String(compressed.length));
          origEnd(compressed, cb);
        }
      );
      return res;
    }
    if (/\bgzip\b/i.test(accept)) {
      zlib.gzip(buf, (err, compressed) => {
        if (err || !compressed) {
          origEnd(buf, cb);
          return;
        }
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Content-Length', String(compressed.length));
        origEnd(compressed, cb);
      });
      return res;
    }
    return encoding ? origEnd(chunk, encoding, cb) : origEnd(chunk, cb);
  }) as any;

  next();
});

// Baseline HTTP security headers
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

// Middleware
app.use(
  cors({
    origin: (origin, callback) => {
      // Allow same-origin/non-browser callers (no Origin header) and allowlisted frontend origins
      if (!origin || allowedOrigins.has(origin)) {
        callback(null, true);
      } else {
        callback(null, false);
      }
    },
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'traceparent', 'X-Request-Id', 'X-Device-Id'],
    exposedHeaders: ['X-Request-Id', 'X-Trace-Id', 'Server-Timing', 'X-Cache', 'X-Firewall-Rule', 'X-Firewall-Action', 'X-RateLimit-Factors'],
  })
);
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Web Application Firewall & suspicious VPN/proxy/scanner distract-and-block layer
app.use(async (req: Request, res: Response, next: NextFunction) => {
  try {
    const bodyText =
      req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0
        ? JSON.stringify(req.body)
        : undefined;
    const decision = await evaluateSuspiciousTrafficAndWaf({
      method: req.method,
      rawUrl: req.originalUrl,
      getHeader: (h) => req.header(h),
      clientIp: req.ip || req.socket.remoteAddress,
      bodyText,
    });

    if (decision.blocked) {
      if (decision.rule) res.setHeader('X-Firewall-Rule', decision.rule);
      if (decision.distract) res.setHeader('X-Firewall-Action', 'distract-block');
      if (decision.delayMs && decision.delayMs > 0) {
        await new Promise((r) => setTimeout(r, Math.min(decision.delayMs!, 400)));
      }
      if (decision.decoyPayload) {
        res.status(decision.status).json(decision.decoyPayload);
        return;
      }
      res.status(decision.status).json({
        error: decision.message || 'Blocked by Web Application Firewall.',
      });
      return;
    }
    next();
  } catch (err) {
    next(err);
  }
});

// Prevent search engines from indexing JSON API endpoints
app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  next();
});

// API Routes
app.use('/api', apiRoutes);

// Dynamic XML sitemap covering core routes + all active card profile URLs
app.get('/sitemap.xml', async (req: Request, res: Response) => {
  const origin = (process.env.SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
  const xml = await buildSitemapXml(origin);
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(xml);
});

// 404 JSON catch-all for unknown /api routes
app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// Root greeting (omit internal endpoint map in production)
app.get('/', (req, res) => {
  const baseInfo = {
    name: 'BankIQ Backend API',
    description: 'Indian Banking Intelligence Platform (RAG + pgvector + Gemini)',
    version: '1.0.0',
  };
  if (process.env.NODE_ENV === 'production') {
    res.json(baseInfo);
    return;
  }
  res.json({
    ...baseInfo,
    endpoints: {
      health: 'GET /api/health',
      authConfig: 'GET /api/auth/config',
      chat: 'POST /api/chat',
      chatStream: 'POST /api/chat/stream',
      chatUpload: 'POST /api/chat/upload',
      chatTranscribe: 'POST /api/chat/transcribe',
      chats: 'GET/POST /api/chats, GET/PATCH/DELETE /api/chats/:id',
      ingest: 'POST /api/ingest',
      documents: 'GET /api/documents',
      documentDetail: 'GET /api/documents/:id',
      documentChunks: 'GET /api/documents/:id/chunks',
      documentDelete: 'DELETE /api/documents/:id',
      cards: 'GET /api/cards',
      cardDetail: 'GET /api/cards/:id',
      cardProfile: 'GET /api/cards/:id/profile',
      cardBenefitConditions: 'POST /api/cards/:id/benefit-conditions',
      cardsCompare: 'POST /api/cards/compare',
      calculateRewards: 'POST /api/rewards/calculate-value',
      calculateEmi: 'POST /api/loans/calculate-emi',
      searchInspect: 'POST /api/search/inspect',
    },
  });
});

// Global JSON error handler (handles malformed JSON bodies, payload limits, and unexpected errors)
app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
  if (err?.type === 'entity.parse.failed' || (err instanceof SyntaxError && 'body' in err)) {
    res.status(400).json({ error: 'Invalid JSON request body.' });
    return;
  }
  if (err?.type === 'entity.too.large') {
    res.status(413).json({ error: 'Request payload exceeds maximum allowed size.' });
    return;
  }
  logStructured('error', 'unhandled_server_error', {
    method: req.method,
    path: req.originalUrl.split('?')[0],
    message: err?.message || 'Unexpected server error',
  });
  res.status(err?.status || 500).json({ error: 'Internal server error.' });
});

const envAudit = validateStartupEnv();
if (envAudit.missingRequired.length > 0) {
  logStructured('error', 'startup_env_missing', { missing: envAudit.missingRequired, environment: envAudit.environment });
}
for (const warning of envAudit.warnings) {
  logStructured('warn', 'startup_env_warning', { warning, environment: envAudit.environment });
}

const server = app.listen(PORT, () => {
  // Warm up local KB & ConceptNet connection once at startup so first user query stays fast
  try {
    ConceptNetService.getStatus();
    RetrievalService.warmup();
  } catch {
    // non-fatal warmup
  }
  console.log(`\n==================================================`);
  console.log(`🚀 BankIQ Server running on port ${PORT} (${envAudit.environment})`);
  console.log(`📡 URL: http://localhost:${PORT}`);
  console.log(`🔗 API Base: http://localhost:${PORT}/api`);
  console.log(`==================================================\n`);
});

let shuttingDown = false;
async function gracefulShutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logStructured('info', 'server_shutdown', { signal });
  server.close(async () => {
    ConceptNetService.close();
    await closePgPool().catch(() => {});
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGINT', () => void gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => void gracefulShutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => {
  logStructured('error', 'unhandled_rejection', {
    reason: reason instanceof Error ? reason.message : String(reason),
  });
});
process.on('uncaughtException', (err) => {
  logStructured('error', 'uncaught_exception', {
    message: err?.message || String(err),
  });
});
