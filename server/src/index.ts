import express, { NextFunction, Request, Response } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import apiRoutes from './routes/api.routes.js';
import { closePgPool } from './config/postgres.js';
import { ConceptNetService } from './services/conceptnet.service.js';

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
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// API Routes
app.use('/api', apiRoutes);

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
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err?.type === 'entity.parse.failed' || (err instanceof SyntaxError && 'body' in err)) {
    res.status(400).json({ error: 'Invalid JSON request body.' });
    return;
  }
  if (err?.type === 'entity.too.large') {
    res.status(413).json({ error: 'Request payload exceeds maximum allowed size.' });
    return;
  }
  console.error('Unhandled server error:', err);
  res.status(err?.status || 500).json({ error: 'Internal server error.' });
});

const server = app.listen(PORT, () => {
  console.log(`\n==================================================`);
  console.log(`🚀 BankIQ Server running on port ${PORT}`);
  console.log(`📡 URL: http://localhost:${PORT}`);
  console.log(`🔗 API Base: http://localhost:${PORT}/api`);
  console.log(`==================================================\n`);
});

let shuttingDown = false;
async function gracefulShutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[Server] Received ${signal}. Closing HTTP server and DB connections...`);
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
  console.error('[Server] Unhandled promise rejection:', reason);
});
process.on('uncaughtException', (err) => {
  console.error('[Server] Uncaught exception:', err);
});
