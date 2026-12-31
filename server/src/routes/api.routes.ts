import { Router, Request, Response } from 'express';
import multer from 'multer';
import { GeminiRagService } from '../services/gemini-rag.service.js';
import { SAFE_PROMPT_GUARD_REFUSAL } from '../services/prompt-guard.service.js';
import { CardIntelligenceService } from '../services/card-intelligence.service.js';
import { ChatAttachmentService } from '../services/chat-attachment.service.js';
import { IngestionService } from '../services/ingestion.service.js';
import { RetrievalService } from '../services/retrieval.service.js';
import { ConceptNetService } from '../services/conceptnet.service.js';
import { ChatHistoryService, ChatRecord } from '../services/chat-history.service.js';
import { AccountError, AccountService, MAX_AVATAR_BYTES } from '../services/account.service.js';
import { CacheService } from '../services/cache.service.js';
import { AuthenticatedRequest, requireAdmin, requireAuth, requireRole, resolveUserRole } from '../middleware/auth.middleware.js';
import { sensitiveAiLimiter, sensitiveResetLimiter, sensitiveWriteLimiter } from '../middleware/rate-limit.middleware.js';
import {
  consumeRecoverySessionJwt,
  enforceHttpsResetUrl,
  issueResetTokenRecord,
  PASSWORD_RESET_EXPIRY_SECONDS,
  verifyAndConsumeResetToken,
} from '../services/password-reset.service.js';
import { validateUploadSecurity } from '../utils/upload-security.js';
import { FinancialCalculator, RepaymentFrequency } from '../utils/financial-math.js';
import { getPublicAuthConfig, supabase } from '../config/supabase.js';
import { getAllCircuitBreakers, isCircuitOpenError } from '../utils/circuit-breaker.js';
import { httpLatencyTracker } from '../utils/telemetry.js';
import { BankingDocType } from '../types/index.js';

function parsePaginationParams(
  rawPage: unknown,
  rawLimit: unknown,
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

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_DOC_TYPES = new Set<BankingDocType>(['mitc', 'fee_schedule', 'policy', 'brochure', 'terms_conditions']);
const VALID_FREQUENCIES = new Set<RepaymentFrequency>(['monthly', 'bi_weekly', 'weekly', 'accelerated_bi_weekly']);
const VALID_LOAN_STRUCTURES = new Set(['standard', 'step_up', 'balloon']);
const VALID_REWARD_CARD_TYPES = new Set(['standard_rewards', 'premium_travel', 'lifestyle_cashback']);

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

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 }, // 25MB limit
});
const avatarUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_AVATAR_BYTES }, // 1MB limit for profile pictures
});

// Prevent browser/proxy/CDN caching on authenticated user & document endpoints
router.use(['/chat', '/chats', '/account', '/documents', '/ingest', '/search'], (_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  next();
});

/**
 * Health check endpoint
 */
router.get('/health', async (req: Request, res: Response) => {
  const isProd = process.env.NODE_ENV === 'production';
  const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MISSING_API_KEY');
  const hasSupabaseUrl = Boolean(process.env.SUPABASE_URL);
  const conceptnetStatus = ConceptNetService.getStatus();

  const circuitBreakers = getAllCircuitBreakers();
  const hasOpenCircuit = circuitBreakers.some((cb) => cb.state === 'OPEN');

  res.status(hasOpenCircuit ? 503 : 200).json({
    status: hasOpenCircuit ? 'degraded' : 'healthy',
    platform: 'BankIQ Indian Banking Intelligence Platform',
    environment: process.env.NODE_ENV || 'development',
    timestamp: new Date().toISOString(),
    cacheBackend: CacheService.getBackendMode(),
    latency: httpLatencyTracker.getSummary(),
    circuitBreakers,
    config: {
      geminiKeyConfigured: hasGeminiKey,
      supabaseConfigured: hasSupabaseUrl,
      embeddingModel: 'gemini-embedding-001 (768d)',
      reasoningModel: 'gemini-3.5-flash',
      conceptnet5: isProd
        ? { ...conceptnetStatus, dbPath: conceptnetStatus.installed ? 'configured' : '' }
        : conceptnetStatus,
    },
  });
});

/**
 * RBAC Identity Inspection Endpoint for authenticated users
 */
router.get('/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response): void => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.json({
    user: {
      id: req.authUser!.id,
      email: req.authUser!.email || null,
      role: req.authRole || resolveUserRole(req.authUser),
    },
  });
});

/**
 * Role-Protected Observability Metrics Endpoint (admin / analyst)
 */
router.get('/metrics', requireRole('admin', 'analyst'), (req: AuthenticatedRequest, res: Response): void => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.json({
    timestamp: new Date().toISOString(),
    requestedByRole: req.authRole || resolveUserRole(req.authUser),
    cacheBackend: CacheService.getBackendMode(),
    latency: httpLatencyTracker.getSummary(),
    circuitBreakers: getAllCircuitBreakers(),
  });
});

/**
 * Public Supabase Auth Config (exposes ONLY public URL & anon key, never service_role)
 */
router.get('/auth/config', sensitiveWriteLimiter, (req: Request, res: Response): void => {
  const cfg = getPublicAuthConfig();
  res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
  res.json({
    supabaseUrl: cfg.supabaseUrl,
    supabaseAnonKey: cfg.supabaseAnonKey,
    configured: cfg.configured,
    googleOAuthEnabled: cfg.googleOAuthEnabled,
    githubOAuthEnabled: cfg.githubOAuthEnabled,
  });
});

/**
 * Password Reset Request Policy Gate:
 * Issues cryptographically strong random single-use 15-min token + enforces HTTPS redirect URLs.
 */
router.post('/auth/password-reset/request', sensitiveResetLimiter, async (req: Request, res: Response): Promise<void> => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      res.status(400).json({ error: 'Please enter a valid account email address.' });
      return;
    }

    const isProd = process.env.NODE_ENV === 'production' || process.env.ENFORCE_HTTPS === 'true';
    const rawOrigin = typeof req.body?.redirectTo === 'string' ? req.body.redirectTo.trim() : req.header('origin');
    const urlCheck = enforceHttpsResetUrl(rawOrigin, process.env.SITE_URL, isProd);
    if (!urlCheck.ok) {
      res.status(400).json({ error: urlCheck.error });
      return;
    }

    const issued = await issueResetTokenRecord(email);
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({
      allowed: true,
      redirectTo: urlCheck.redirectTo,
      resetToken: issued.token,
      expiresInSeconds: PASSWORD_RESET_EXPIRY_SECONDS,
    });
  } catch (error: any) {
    console.error('Password reset request error:', error);
    res.status(500).json({ error: 'Could not initialize password reset.' });
  }
});

/**
 * Password Reset Completion Endpoint:
 * Enforces HTTPS, validates single-use 15-20m recovery window/token consumption, and rotates password.
 */
router.post('/auth/password-reset/confirm', requireAuth, sensitiveWriteLimiter, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const isProd = process.env.NODE_ENV === 'production' || process.env.ENFORCE_HTTPS === 'true';
    const isHttps = req.protocol === 'https' || req.get('x-forwarded-proto') === 'https';
    const isLocalHost = req.hostname === 'localhost' || req.hostname === '127.0.0.1';
    if (isProd && !isHttps && !isLocalHost) {
      res.status(400).json({ error: 'Password reset confirmation requires HTTPS.' });
      return;
    }

    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    if (
      newPassword.length < 8 ||
      newPassword.length > 128 ||
      !/[A-Za-z]/.test(newPassword) ||
      !/\d/.test(newPassword)
    ) {
      res.status(400).json({
        error: 'New password must be 8–128 characters and include at least one letter and one number.',
      });
      return;
    }

    const optionalChallenge = typeof req.body?.resetToken === 'string' ? req.body.resetToken.trim() : '';
    if (optionalChallenge) {
      const tokRes = await verifyAndConsumeResetToken(optionalChallenge);
      if (!tokRes.ok) {
        res.status(400).json({ error: tokRes.error });
        return;
      }
    }

    const recoveryCheck = await consumeRecoverySessionJwt(req.accessToken!, req.authUser?.email);
    if (!recoveryCheck.ok) {
      res.status(400).json({ error: recoveryCheck.error });
      return;
    }

    const { error: updateErr } = await supabase.auth.admin.updateUserById(req.authUser!.id, {
      password: newPassword,
    });
    if (updateErr) {
      res.status(400).json({ error: updateErr.message || 'Could not update password.' });
      return;
    }

    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ updated: true });
  } catch (error: any) {
    console.error('Password reset confirm error:', error);
    res.status(500).json({ error: 'Failed to update password.' });
  }
});

function parseChatBody(body: any): {
  question: string;
  history: any[];
  attachments: any[];
  pageContext: any;
  chatId?: string;
  persist: boolean;
  preferredLanguage?: string;
  validationError?: string;
} {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return {
      question: '',
      history: [],
      attachments: [],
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
  const chatId = rawChatId || undefined;
  const persist = body.persist !== false;
  const preferredLanguage =
    typeof body.preferredLanguage === 'string' &&
    ['auto', 'English', 'Hindi', 'Hinglish'].includes(body.preferredLanguage)
      ? body.preferredLanguage
      : undefined;
  return { question, history, attachments, pageContext, chatId, persist, preferredLanguage };
}

async function resolveAuthenticatedChat(
  req: AuthenticatedRequest,
  res: Response,
  chatId: string | undefined,
  persist: boolean,
  fallbackHistory: any[]
): Promise<{ chat: ChatRecord | null; effectiveHistory: any[]; handledError: boolean }> {
  if (chatId && !req.authUser) {
    res.status(401).json({ error: 'Authentication required to access saved conversations.' });
    return { chat: null, effectiveHistory: fallbackHistory, handledError: true };
  }

  if (!req.authUser || !req.userSupabase) {
    return { chat: null, effectiveHistory: fallbackHistory, handledError: false };
  }

  if (chatId) {
    const ownedChat = await ChatHistoryService.getOwnedChat(req.userSupabase, req.authUser.id, chatId);
    if (!ownedChat) {
      res.status(404).json({ error: 'Conversation not found or access denied.' });
      return { chat: null, effectiveHistory: fallbackHistory, handledError: true };
    }
    const dbWindow = await ChatHistoryService.getRecentHistoryWindow(
      req.userSupabase,
      req.authUser.id,
      ownedChat.id
    );
    return { chat: ownedChat, effectiveHistory: dbWindow, handledError: false };
  }

  if (!persist) {
    return { chat: null, effectiveHistory: fallbackHistory, handledError: false };
  }

  const created = await ChatHistoryService.createChat(req.userSupabase, req.authUser.id);
  return { chat: created, effectiveHistory: [], handledError: false };
}

function handleSingleFileUpload(
  fieldName: string,
  handler: (file: Express.Multer.File, res: Response) => Promise<void>
) {
  return (req: Request, res: Response): void => {
    upload.single(fieldName)(req, res, async (uploadErr: any) => {
      if (uploadErr) {
        res.status(400).json({ error: uploadErr.message || 'File upload failed.' });
        return;
      }

      try {
        if (!req.file) {
          res.status(400).json({ error: 'Please provide a file.' });
          return;
        }
        await handler(req.file, res);
      } catch (error: any) {
        console.error(`Upload (${fieldName}) error:`, error);
        res.status(400).json({
          error: error.message || 'Could not process uploaded file.',
        });
      }
    });
  };
}

/**
 * Chat File Upload Endpoint (extracts text/context from any file for in-chat Q&A and follow-ups)
 */
router.post(
  '/chat/upload',
  requireAuth,
  sensitiveAiLimiter,
  handleSingleFileUpload('file', async (file, res) => {
    const attachment = await ChatAttachmentService.extractAttachment(file);
    res.json({ success: true, attachment });
  })
);

/**
 * Spoken-Word Speech Audio Transcription Endpoint (microphone voice -> text in chat box)
 */
router.post(
  '/chat/transcribe',
  requireAuth,
  sensitiveAiLimiter,
  handleSingleFileUpload('audio', async (file, res) => {
    validateUploadSecurity(file, { mode: 'audio' });
    const transcript = await ChatAttachmentService.transcribeSpeechAudio(file.buffer, file.mimetype);
    res.json({ success: true, transcript });
  })
);

/**
 * AI Banking Assistant Chat Endpoint (RAG Pipeline + Authenticated Persistent History)
 */
router.post('/chat', requireAuth, sensitiveAiLimiter, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { question, history, attachments, pageContext, chatId, persist, preferredLanguage, validationError } = parseChatBody(req.body);
    if (validationError) {
      res.status(400).json({ error: validationError });
      return;
    }

    if (!question && attachments.length === 0) {
      res.status(400).json({ error: 'Field `question` or at least one attachment is required.' });
      return;
    }

    const userSettings = await AccountService.getUserSettings(req.userSupabase!, req.authUser!.id);
    const effectivePersist = persist && (Boolean(chatId) || userSettings.save_chat_history);

    const { chat, effectiveHistory, handledError } = await resolveAuthenticatedChat(
      req,
      res,
      chatId,
      effectivePersist,
      history
    );
    if (handledError) return;

    const effectiveQuestion =
      question || 'Please analyze the uploaded file(s) and summarize the key details.';
    const ragResult = await GeminiRagService.answerBankingQuery(
      effectiveQuestion,
      effectiveHistory,
      attachments,
      pageContext,
      preferredLanguage || userSettings.default_response_language
    );

    let chatTitle = chat?.title;
    if (chat && req.authUser && req.userSupabase && ragResult.answer) {
      const isBlockedTurn = ragResult.answer.trim() === SAFE_PROMPT_GUARD_REFUSAL;
      const attachmentNames = attachments
        .map((a: any) => (typeof a?.fileName === 'string' ? a.fileName : ''))
        .filter(Boolean);
      const saved = await ChatHistoryService.saveTurn(req.userSupabase, req.authUser.id, chat, {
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

    res.json({
      ...ragResult,
      ...(chat ? { chatId: chat.id, chatTitle } : {}),
    });
  } catch (error: any) {
    console.error('Chat endpoint error:', error);
    if (isCircuitOpenError(error)) {
      res.setHeader('Retry-After', String(error.retryAfterSeconds));
      res.status(503).json({ error: error.message });
      return;
    }
    res.status(500).json({
      error: 'An error occurred while generating the banking intelligence response.',
    });
  }
});

/**
 * AI Banking Assistant Real-time Streaming Endpoint (Server-Sent Events - SSE + Persistent History)
 */
router.post('/chat/stream', requireAuth, sensitiveAiLimiter, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { question, history, attachments, pageContext, chatId, persist, preferredLanguage, validationError } = parseChatBody(req.body);
    if (validationError) {
      res.status(400).json({ error: validationError });
      return;
    }

    if (!question && attachments.length === 0) {
      res.status(400).json({ error: 'Field `question` or at least one attachment is required.' });
      return;
    }

    const userSettings = await AccountService.getUserSettings(req.userSupabase!, req.authUser!.id);
    const effectivePersist = persist && (Boolean(chatId) || userSettings.save_chat_history);

    const { chat, effectiveHistory, handledError } = await resolveAuthenticatedChat(
      req,
      res,
      chatId,
      effectivePersist,
      history
    );
    if (handledError) return;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(': keepalive\n\n');

    const effectiveQuestion =
      question || 'Please analyze the uploaded file(s) and summarize the key details.';
    const stream = GeminiRagService.answerBankingQueryStream(
      effectiveQuestion,
      effectiveHistory,
      attachments,
      pageContext,
      preferredLanguage || userSettings.default_response_language
    );

    let streamedAnswer = '';
    let streamMeta: any = {};

    const heartbeat = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        // ignore if socket closed
      }
    }, 10_000);

    try {
      for await (const chunk of stream) {
        if (chunk.type === 'keepalive') {
          res.write(': keepalive\n\n');
          continue;
        }
        if (chunk.type === 'metadata') {
          streamMeta = chunk;
          res.write(
            `data: ${JSON.stringify({
              ...chunk,
              ...(chat ? { chatId: chat.id, chatTitle: chat.title } : {}),
            })}\n\n`
          );
          continue;
        }

        if (chunk.type === 'token' && typeof chunk.text === 'string') {
          streamedAnswer += chunk.text;
          res.write(`data: ${JSON.stringify(chunk)}\n\n`);
          continue;
        }

        if (chunk.type === 'done') {
          let finalTitle = chat?.title;
          if (chat && req.authUser && req.userSupabase && streamedAnswer.trim()) {
            const isBlockedTurn = streamedAnswer.trim() === SAFE_PROMPT_GUARD_REFUSAL;
            const isRefusal =
              isBlockedTurn ||
              /not have verified|verified official banking documents|database yet/i.test(streamedAnswer);
            const attachmentNames = attachments
              .map((a: any) => (typeof a?.fileName === 'string' ? a.fileName : ''))
              .filter(Boolean);
            const saved = await ChatHistoryService.saveTurn(req.userSupabase, req.authUser.id, chat, {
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
          res.write(
            `data: ${JSON.stringify({
              ...chunk,
              ...(chat ? { chatId: chat.id, chatTitle: finalTitle } : {}),
            })}\n\n`
          );
          continue;
        }

        res.write(`data: ${JSON.stringify(chunk)}\n\n`);
      }
    } finally {
      clearInterval(heartbeat);
    }

    res.end();
  } catch (error: any) {
    console.error('Stream endpoint error:', error);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Stream generation failed.' });
    } else {
      res.write(`data: ${JSON.stringify({ type: 'error', error: 'Stream generation failed.' })}\n\n`);
      res.end();
    }
  }
});

/**
 * Banking Document Ingestion Endpoint (PDF upload, chunking, Gemini embedding, pgvector store)
 */
router.post('/ingest', requireAdmin, sensitiveAiLimiter, (req: Request, res: Response): void => {
  upload.single('document')(req, res, async (uploadErr: any) => {
    if (uploadErr) {
      res.status(400).json({ error: uploadErr.message || 'File upload failed.' });
      return;
    }

    try {
      if (!req.file) {
        res.status(400).json({ error: 'Please upload a valid PDF document.' });
        return;
      }

      const isPdf =
        req.file.mimetype === 'application/pdf' ||
        req.file.originalname.toLowerCase().endsWith('.pdf');
      if (!isPdf) {
        res.status(400).json({ error: 'Only PDF documents are supported for ingestion.' });
        return;
      }
      try {
        validateUploadSecurity(req.file, { mode: 'pdf' });
      } catch (secErr: any) {
        res.status(400).json({ error: secErr?.message || 'Invalid PDF document.' });
        return;
      }

      const { bankName, productName, docType, publicationDate, effectiveDate, version, sourceUrl } = req.body || {};
      const cleanBank = typeof bankName === 'string' ? bankName.trim() : '';
      const cleanProduct = typeof productName === 'string' ? productName.trim() : '';

      if (!cleanBank || !cleanProduct) {
        res.status(400).json({ error: 'Fields `bankName` and `productName` are required.' });
        return;
      }
      if (cleanBank.length > 200 || cleanProduct.length > 200) {
        res.status(400).json({ error: '`bankName` and `productName` must be 200 characters or fewer.' });
        return;
      }

      const normalizedDocType = (typeof docType === 'string' && docType.trim() ? docType.trim() : 'mitc') as BankingDocType;
      if (!VALID_DOC_TYPES.has(normalizedDocType)) {
        res.status(400).json({
          error: `Invalid \`docType\`. Allowed values: ${Array.from(VALID_DOC_TYPES).join(', ')}.`,
        });
        return;
      }

      if (effectiveDate && (typeof effectiveDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate.trim()))) {
        res.status(400).json({ error: 'Invalid `effectiveDate`. Expected YYYY-MM-DD format.' });
        return;
      }

      const cleanSourceUrl = typeof sourceUrl === 'string' ? sourceUrl.trim() : '';
      if (cleanSourceUrl && !isSafeHttpUrl(cleanSourceUrl)) {
        res.status(400).json({ error: 'Invalid `sourceUrl`. Only http:// and https:// URLs are allowed.' });
        return;
      }

      const result = await IngestionService.ingestDocument({
        fileBuffer: req.file.buffer,
        fileName: req.file.originalname,
        bankName: cleanBank,
        productName: cleanProduct,
        docType: normalizedDocType,
        publicationDate: typeof publicationDate === 'string' ? publicationDate : undefined,
        effectiveDate: typeof effectiveDate === 'string' ? effectiveDate.trim() : undefined,
        version: typeof version === 'string' && version.trim() ? version.trim() : '1.0',
        sourceUrl: cleanSourceUrl || undefined,
      });

      res.json(result);
    } catch (error: any) {
      console.error('Ingestion endpoint error:', error);
      res.status(500).json({
        error: 'Failed to ingest and process document.',
      });
    }
  });
});

/**
 * List Indexed Banking Documents
 */
router.get('/documents', requireAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const paging = parsePaginationParams(req.query.page, req.query.limit, 20, 100);
    if (paging.error) {
      res.status(400).json({ error: paging.error });
      return;
    }
    const documents = await IngestionService.listDocuments();
    if (!paging.enabled) {
      res.json({ documents });
      return;
    }
    const paged = paginateItems(documents, paging.page, paging.limit);
    res.json({ documents: paged.items, pagination: paged.pagination });
  } catch (error: any) {
    console.error('List documents error:', error);
    res.status(500).json({ error: 'Failed to load documents.' });
  }
});

/**
 * Get Specific Document Details with chunk statistics
 */
router.get('/documents/:id', requireAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const docId = String(req.params.id || '').trim();
    if (!isValidUuid(docId)) {
      res.status(400).json({ error: 'Invalid document ID format. Expected UUID.' });
      return;
    }
    const document = await IngestionService.getDocument(docId);
    if (!document) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    res.json({ document });
  } catch (error: any) {
    console.error('Get document error:', error);
    res.status(500).json({ error: 'Failed to load document.' });
  }
});

/**
 * Get Chunk Passages for a Document (inspection & verification)
 */
router.get('/documents/:id/chunks', requireAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const docId = String(req.params.id || '').trim();
    if (!isValidUuid(docId)) {
      res.status(400).json({ error: 'Invalid document ID format. Expected UUID.' });
      return;
    }
    let limit = 50;
    if (req.query.limit !== undefined) {
      const parsedLimit = Number(req.query.limit);
      if (!Number.isInteger(parsedLimit) || parsedLimit < 1) {
        res.status(400).json({ error: 'Query parameter `limit` must be a positive integer.' });
        return;
      }
      limit = Math.min(200, parsedLimit);
    }
    const chunks = await IngestionService.getDocumentChunks(docId, limit);
    res.json({ documentId: docId, totalReturned: chunks.length, chunks });
  } catch (error: any) {
    console.error('Get document chunks error:', error);
    res.status(500).json({ error: 'Failed to load document chunks.' });
  }
});

/**
 * Delete Ingested Document and all associated vector chunks
 */
router.delete('/documents/:id', requireAdmin, sensitiveWriteLimiter, async (req: Request, res: Response): Promise<void> => {
  try {
    const docId = String(req.params.id || '').trim();
    if (!isValidUuid(docId)) {
      res.status(400).json({ error: 'Invalid document ID format. Expected UUID.' });
      return;
    }
    const existing = await IngestionService.getDocument(docId);
    if (!existing) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    await IngestionService.deleteDocument(docId);
    res.status(204).send();
  } catch (error: any) {
    console.error('Delete document error:', error);
    res.status(500).json({ error: 'Failed to delete document.' });
  }
});

/**
 * Deterministic Loan EMI & Amortization Calculator (Standard, Step-Up, and Balloon)
 */
router.post('/loans/calculate-emi', sensitiveWriteLimiter, (req: Request, res: Response) => {
  try {
    const {
      principal,
      annualInterestRate,
      tenureMonths,
      frequency = 'monthly',
      structureType = 'standard',
      stepUpPercentage = 5,
      balloonPercentage = 20,
    } = req.body || {};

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
      res.status(400).json({
        error: 'Provide valid positive `principal` (<= 1e9), `annualInterestRate` (0-100), and integer `tenureMonths` (1-600).',
      });
      return;
    }

    if (!VALID_LOAN_STRUCTURES.has(structureType)) {
      res.status(400).json({ error: 'Invalid `structureType`. Expected standard, step_up, or balloon.' });
      return;
    }

    if (structureType === 'standard' && !VALID_FREQUENCIES.has(frequency)) {
      res.status(400).json({ error: 'Invalid `frequency`. Expected monthly, bi_weekly, weekly, or accelerated_bi_weekly.' });
      return;
    }

    if (structureType === 'step_up') {
      if (typeof stepUpPercentage !== 'number' || !Number.isFinite(stepUpPercentage) || stepUpPercentage < 0 || stepUpPercentage > 50) {
        res.status(400).json({ error: '`stepUpPercentage` must be a finite number between 0 and 50.' });
        return;
      }
      const result = FinancialCalculator.calculateStepUpEmi(
        principal,
        annualInterestRate,
        tenureMonths,
        stepUpPercentage
      );
      res.json(result);
    } else if (structureType === 'balloon') {
      if (typeof balloonPercentage !== 'number' || !Number.isFinite(balloonPercentage) || balloonPercentage < 1 || balloonPercentage > 80) {
        res.status(400).json({ error: '`balloonPercentage` must be a finite number between 1 and 80.' });
        return;
      }
      const result = FinancialCalculator.calculateBalloonEmi(
        principal,
        annualInterestRate,
        tenureMonths,
        balloonPercentage
      );
      res.json(result);
    } else {
      const result = FinancialCalculator.calculateEmi(principal, annualInterestRate, tenureMonths, frequency);
      res.json(result);
    }
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

const CARDS_CACHE_TTL_MS = 60_000;

/**
 * Credit & Debit Card Catalog & Comparison Data (with optional category, bank, sector, cardType filtering & pagination)
 */
router.get('/cards', async (req: Request, res: Response): Promise<void> => {
  try {
    const { category, bank, sector, cardType, page, limit } = req.query;
    const paging = parsePaginationParams(page, limit, 20, 100);
    if (paging.error) {
      res.status(400).json({ error: paging.error });
      return;
    }

    const cacheKey = `cards:v1:${JSON.stringify({
      category: typeof category === 'string' ? category : '',
      bank: typeof bank === 'string' ? bank : '',
      sector: typeof sector === 'string' ? sector : '',
      cardType: typeof cardType === 'string' ? cardType : '',
    })}`;

    const cached = await CacheService.getJson<{ cards: any[] }>(cacheKey);
    if (cached.hit) {
      res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
      res.setHeader('X-Cache', cached.source === 'redis' ? 'HIT-REDIS' : cached.source === 'postgres' ? 'HIT-PG' : 'HIT');
      if (!paging.enabled) {
        res.json(cached.value);
      } else {
        const paged = paginateItems(cached.value.cards, paging.page, paging.limit);
        res.json({ cards: paged.items, pagination: paged.pagination });
      }
      return;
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

    if (category && typeof category === 'string' && category !== 'All') {
      query = query.ilike('sub_category', `%${escapeLikePattern(category)}%`);
    }
    if (bank && typeof bank === 'string' && bank !== 'All') {
      query = query.ilike('bank_name', `%${escapeLikePattern(bank)}%`);
    }

    const { data: dbCards, error } = await query
      .order('bank_name', { ascending: true })
      .order('product_name', { ascending: true });

    if (error) {
      console.warn('Could not fetch cards from DB:', error.message);
    }

    let cards = dbCards || [];
    if (sector && typeof sector === 'string' && sector !== 'All') {
      const target = sector.toLowerCase();
      cards = cards.filter((c: any) =>
        (c.fee_details?.bankSector || '').toLowerCase().includes(target)
      );
    }

    const payload = { cards };
    if (!error) {
      await CacheService.setJson(cacheKey, payload, CARDS_CACHE_TTL_MS);
    }

    res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    res.setHeader('X-Cache', 'MISS');
    if (!paging.enabled) {
      res.json(payload);
    } else {
      const paged = paginateItems(cards, paging.page, paging.limit);
      res.json({ cards: paged.items, pagination: paged.pagination });
    }
  } catch (error: any) {
    console.error('Cards list error:', error);
    res.status(500).json({ error: 'Failed to load cards.' });
  }
});

/**
 * Card Comparison Engine:
 * Compares 2-4 credit/debit cards side-by-side with net reward yield calculation, fee waiver analysis,
 * airport lounge limits, and exclusions matrix.
 */
router.post('/cards/compare', sensitiveWriteLimiter, async (req: Request, res: Response): Promise<void> => {
  try {
    const { cardIds, annualSpend = 300000 } = req.body || {};

    if (!cardIds || !Array.isArray(cardIds) || cardIds.length < 2 || cardIds.length > 4) {
      res.status(400).json({
        error: 'Please provide between 2 and 4 card IDs to compare in `cardIds` array.',
      });
      return;
    }

    if (!cardIds.every((id) => typeof id === 'string' && isValidUuid(id))) {
      res.status(400).json({
        error: 'All entries in `cardIds` must be valid UUID strings.',
      });
      return;
    }

    const spendNum = Number(annualSpend);
    if (!Number.isFinite(spendNum) || spendNum < 0 || spendNum > 10_000_000_000) {
      res.status(400).json({
        error: '`annualSpend` must be a valid non-negative number.',
      });
      return;
    }

    const { data: dbCards, error } = await supabase
      .from('banking_products')
      .select('*')
      .in('category', ['credit_card', 'debit_card'])
      .in('id', cardIds);

    if (error) {
      console.error('Cards compare error:', error.message);
      res.status(500).json({ error: 'Failed to compare cards.' });
      return;
    }

    const cards = dbCards || [];
    if (cards.length === 0) {
      res.status(404).json({ error: 'None of the requested cards were found in the database.' });
      return;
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

    // Determine recommendations
    const highestNetValueCard = [...comparedCards].sort((a, b) => b.netAnnualValueInr - a.netAnnualValueInr)[0];
    const bestTravelCard = [...comparedCards].sort((a, b) => b.totalAnnualLoungeVisits - a.totalAnnualLoungeVisits)[0];
    const lowestForexCard = [...comparedCards].sort((a, b) => a.forexMarkupPercent - b.forexMarkupPercent)[0];

    res.json({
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
    console.error('Cards compare error:', error);
    res.status(500).json({ error: 'Failed to compare cards.' });
  }
});

/**
 * Get Single Credit/Debit Card by ID
 */
router.get('/cards/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    const cardId = String(req.params.id || '').trim();
    if (!isValidUuid(cardId)) {
      res.status(400).json({ error: 'Invalid card ID format. Expected UUID.' });
      return;
    }

    const cacheKey = `card:v1:${cardId}`;
    const cached = await CacheService.getJson<{ card: any }>(cacheKey);
    if (cached.hit) {
      res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
      res.setHeader('X-Cache', cached.source === 'redis' ? 'HIT-REDIS' : cached.source === 'postgres' ? 'HIT-PG' : 'HIT');
      res.json(cached.value);
      return;
    }

    const { data: card, error } = await supabase
      .from('banking_products')
      .select('*')
      .in('category', ['credit_card', 'debit_card'])
      .eq('id', cardId)
      .maybeSingle();

    if (error) {
      console.error('Get card error:', error.message);
      res.status(500).json({ error: 'Failed to load card.' });
      return;
    }

    if (!card) {
      res.status(404).json({ error: 'Card not found.' });
      return;
    }

    const payload = { card };
    await CacheService.setJson(cacheKey, payload, CARDS_CACHE_TTL_MS);
    res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    res.setHeader('X-Cache', 'MISS');
    res.json(payload);
  } catch (error: any) {
    console.error('Get card error:', error);
    res.status(500).json({ error: 'Failed to load card.' });
  }
});

/**
 * 360-Degree Card Profile Intelligence Endpoint (Layer 1 DB + Layer 2 pgvector + Layer 3 Gemini extraction)
 */
router.get('/cards/:id/profile', sensitiveAiLimiter, async (req: Request, res: Response): Promise<void> => {
  try {
    const cardId = String(req.params.id || '').trim();
    if (!isValidUuid(cardId)) {
      res.status(400).json({ error: 'Invalid card ID format. Expected UUID.' });
      return;
    }
    const enrich = req.query.enrich === '1' || req.query.enrich === 'true';
    const data = await CardIntelligenceService.getCardProfile360(cardId, { enrich });
    if (!data) {
      res.status(404).json({ error: 'Card not found.' });
      return;
    }
    res.setHeader(
      'Cache-Control',
      data.enriched ? 'public, max-age=120, stale-while-revalidate=300' : 'no-store'
    );
    res.json(data);
  } catch (error: any) {
    console.error('Card profile error:', error);
    res.status(500).json({ error: 'Failed to build 360° card profile.' });
  }
});

/**
 * Benefit-Specific Grounded Conditions Lookup ("View Conditions" inside Card Detail Page)
 */
router.post('/cards/:id/benefit-conditions', requireAuth, sensitiveAiLimiter, async (req: Request, res: Response): Promise<void> => {
  try {
    const cardId = String(req.params.id || '').trim();
    if (!isValidUuid(cardId)) {
      res.status(400).json({ error: 'Invalid card ID format. Expected UUID.' });
      return;
    }
    const benefitTitle = typeof req.body?.benefitTitle === 'string' ? req.body.benefitTitle.trim() : '';
    const lang = typeof req.body?.lang === 'string' ? req.body.lang.trim() : undefined;
    if (!benefitTitle || benefitTitle.length > 200) {
      res.status(400).json({ error: 'Field `benefitTitle` is required (max 200 chars).' });
      return;
    }

    const result = await CardIntelligenceService.getBenefitConditions(cardId, benefitTitle, lang);
    if (!result) {
      res.status(404).json({ error: 'Card not found.' });
      return;
    }
    res.json(result);
  } catch (error: any) {
    console.error('Benefit conditions error:', error);
    if (isCircuitOpenError(error)) {
      res.setHeader('Retry-After', String(error.retryAfterSeconds));
      res.status(503).json({ error: error.message });
      return;
    }
    res.status(500).json({ error: 'Failed to fetch benefit conditions.' });
  }
});

/**
 * Reward Point Cash Valuation Calculator:
 * Converts credit card reward points to real INR value based on Indian bank redemption catalogs.
 */
router.post('/rewards/calculate-value', sensitiveWriteLimiter, (req: Request, res: Response) => {
  try {
    const { points, spendAmountInr = 0, cardType = 'standard_rewards' } = req.body || {};

    if (typeof points !== 'number' || !Number.isFinite(points) || points < 0 || points > 100_000_000) {
      res.status(400).json({ error: 'Please provide a valid non-negative number for `points`.' });
      return;
    }

    if (typeof spendAmountInr !== 'number' || !Number.isFinite(spendAmountInr) || spendAmountInr < 0) {
      res.status(400).json({ error: '`spendAmountInr` must be a valid non-negative number.' });
      return;
    }

    if (!VALID_REWARD_CARD_TYPES.has(cardType)) {
      res.status(400).json({ error: 'Invalid `cardType`. Expected standard_rewards, premium_travel, or lifestyle_cashback.' });
      return;
    }

    const valuation = FinancialCalculator.calculateRewardValue(
      points,
      spendAmountInr,
      cardType
    );

    res.json(valuation);
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

/**
 * Hybrid Search & Vector RRF Inspection Endpoint:
 * Allows inspecting dense vector + BM25 keyword search ranks, hybrid RRF scores, and chunk citations.
 */
router.post('/search/inspect', requireAuth, sensitiveAiLimiter, async (req: Request, res: Response): Promise<void> => {
  try {
    const { query, bankName, productName, docType, matchCount = 5 } = req.body || {};

    if (!query || typeof query !== 'string' || query.trim().length === 0) {
      res.status(400).json({ error: 'Field `query` is required.' });
      return;
    }
    if (query.trim().length > 1000) {
      res.status(400).json({ error: 'Field `query` exceeds 1000 characters.' });
      return;
    }

    const parsedMatchCount = Number(matchCount);
    if (!Number.isInteger(parsedMatchCount) || parsedMatchCount < 1) {
      res.status(400).json({ error: 'Field `matchCount` must be a positive integer.' });
      return;
    }

    const inspection = await RetrievalService.inspectHybridSearch(query.trim(), {
      bankName: typeof bankName === 'string' && bankName.trim() ? bankName.trim() : undefined,
      productName: typeof productName === 'string' && productName.trim() ? productName.trim() : undefined,
      docType: typeof docType === 'string' && docType.trim() ? docType.trim() : undefined,
      matchCount: Math.min(20, parsedMatchCount),
    });

    res.json(inspection);
  } catch (error: any) {
    console.error('Search inspect error:', error);
    if (isCircuitOpenError(error)) {
      res.setHeader('Retry-After', String(error.retryAfterSeconds));
      res.status(503).json({ error: error.message });
      return;
    }
    res.status(500).json({ error: 'Failed to inspect hybrid search.' });
  }
});

/**
 * Multi-User Persistent Conversations API (Supabase Auth + PostgreSQL `chats` & `messages` with RLS)
 * Never trusts user_id from client; user identity is strictly derived from req.authUser.id.
 */
router.get('/chats', requireAuth, sensitiveWriteLimiter, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const paging = parsePaginationParams(req.query.page, req.query.limit, 25, 100);
    if (paging.error) {
      res.status(400).json({ error: paging.error });
      return;
    }
    const search = typeof req.query.q === 'string' ? req.query.q : undefined;
    const chats = await ChatHistoryService.listChats(req.userSupabase!, req.authUser!.id, search);
    res.setHeader('Cache-Control', 'private, no-store');
    if (!paging.enabled) {
      res.json({ chats });
      return;
    }
    const paged = paginateItems(chats, paging.page, paging.limit);
    res.json({ chats: paged.items, pagination: paged.pagination });
  } catch (error: any) {
    console.error('List chats error:', error);
    res.status(500).json({ error: 'Failed to load conversations.' });
  }
});

router.post('/chats', requireAuth, sensitiveWriteLimiter, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const rawTitle = req.body?.title;
    if (rawTitle !== undefined && typeof rawTitle !== 'string') {
      res.status(400).json({ error: 'Field `title` must be a string.' });
      return;
    }
    const title = typeof rawTitle === 'string' ? rawTitle.trim() : undefined;
    if (title && title.length > 200) {
      res.status(400).json({ error: 'Field `title` must be 200 characters or fewer.' });
      return;
    }
    const chat = await ChatHistoryService.createChat(req.userSupabase!, req.authUser!.id, title);
    res.status(201).json({ chat });
  } catch (error: any) {
    console.error('Create chat error:', error);
    res.status(500).json({ error: 'Failed to create conversation.' });
  }
});

router.get('/chats/:id', requireAuth, sensitiveWriteLimiter, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const chatId = String(req.params.id || '').trim();
    if (!isValidUuid(chatId)) {
      res.status(400).json({ error: 'Invalid conversation ID format. Expected UUID.' });
      return;
    }
    const result = await ChatHistoryService.getChatWithMessages(
      req.userSupabase!,
      req.authUser!.id,
      chatId
    );
    if (!result) {
      res.status(404).json({ error: 'Conversation not found or access denied.' });
      return;
    }
    res.json(result);
  } catch (error: any) {
    console.error('Get chat error:', error);
    res.status(500).json({ error: 'Failed to load conversation.' });
  }
});

router.patch('/chats/:id', requireAuth, sensitiveWriteLimiter, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const chatId = String(req.params.id || '').trim();
    if (!isValidUuid(chatId)) {
      res.status(400).json({ error: 'Invalid conversation ID format. Expected UUID.' });
      return;
    }
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    if (!title) {
      res.status(400).json({ error: 'Field `title` is required.' });
      return;
    }
    if (title.length > 200) {
      res.status(400).json({ error: 'Field `title` must be 200 characters or fewer.' });
      return;
    }
    const updated = await ChatHistoryService.renameChat(
      req.userSupabase!,
      req.authUser!.id,
      chatId,
      title
    );
    if (!updated) {
      res.status(404).json({ error: 'Conversation not found or access denied.' });
      return;
    }
    res.json({ chat: updated });
  } catch (error: any) {
    console.error('Rename chat error:', error);
    res.status(500).json({ error: 'Failed to rename conversation.' });
  }
});

router.delete('/chats', requireAuth, sensitiveWriteLimiter, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const result = await AccountService.deleteAllChats(req.userSupabase!, req.authUser!);
    res.json({ deleted: true, ...result });
  } catch (error: any) {
    console.error('Delete all chats error:', error);
    const status = error instanceof AccountError ? error.status : 500;
    res.status(status).json({ error: error?.message || 'Failed to delete conversations.' });
  }
});

router.delete('/chats/:id', requireAuth, sensitiveWriteLimiter, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const chatId = String(req.params.id || '').trim();
    if (!isValidUuid(chatId)) {
      res.status(400).json({ error: 'Invalid conversation ID format. Expected UUID.' });
      return;
    }
    const deleted = await ChatHistoryService.deleteChat(
      req.userSupabase!,
      req.authUser!.id,
      chatId
    );
    if (!deleted) {
      res.status(404).json({ error: 'Conversation not found or access denied.' });
      return;
    }
    res.status(204).send();
  } catch (error: any) {
    console.error('Delete chat error:', error);
    res.status(500).json({ error: 'Failed to delete conversation.' });
  }
});

/**
 * Authenticated User Account, Profile, Avatar, Settings, Security & Data Export/Deletion
 */
router.get('/account', requireAuth, sensitiveWriteLimiter, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const account = await AccountService.getAccount(req.userSupabase!, req.authUser!);
    res.json(account);
  } catch (error: any) {
    console.error('Get account error:', error);
    const status = error instanceof AccountError ? error.status : 500;
    res.status(status).json({ error: error?.message || 'Failed to load account.' });
  }
});

router.patch('/account/profile', requireAuth, sensitiveWriteLimiter, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const profile = await AccountService.updateProfile(req.userSupabase!, req.authUser!, req.body);
    res.json({ profile });
  } catch (error: any) {
    console.error('Update profile error:', error);
    const status = error instanceof AccountError ? error.status : 500;
    res.status(status).json({ error: error?.message || 'Failed to update profile.' });
  }
});

router.post('/account/avatar', requireAuth, sensitiveWriteLimiter, (req: AuthenticatedRequest, res: Response): void => {
  avatarUpload.single('avatar')(req, res, async (uploadErr: any) => {
    if (uploadErr) {
      const msg = uploadErr?.code === 'LIMIT_FILE_SIZE'
        ? 'Avatar image must be 1 MB or smaller.'
        : uploadErr?.message || 'Avatar upload failed.';
      res.status(400).json({ error: msg });
      return;
    }
    try {
      if (!req.file) {
        res.status(400).json({ error: 'Please choose an image file (PNG, JPEG, or WebP).' });
        return;
      }
      const profile = await AccountService.uploadAvatar(req.userSupabase!, req.authUser!, req.file);
      res.json({ profile });
    } catch (error: any) {
      console.error('Upload avatar error:', error);
      const status = error instanceof AccountError ? error.status : 500;
      res.status(status).json({ error: error?.message || 'Failed to upload profile picture.' });
    }
  });
});

router.delete('/account/avatar', requireAuth, sensitiveWriteLimiter, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const profile = await AccountService.removeAvatar(req.userSupabase!, req.authUser!);
    res.json({ profile });
  } catch (error: any) {
    console.error('Remove avatar error:', error);
    const status = error instanceof AccountError ? error.status : 500;
    res.status(status).json({ error: error?.message || 'Failed to remove profile picture.' });
  }
});

router.patch('/account/settings', requireAuth, sensitiveWriteLimiter, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const settings = await AccountService.updateSettings(req.userSupabase!, req.authUser!, req.body);
    res.json({ settings });
  } catch (error: any) {
    console.error('Update settings error:', error);
    const status = error instanceof AccountError ? error.status : 500;
    res.status(status).json({ error: error?.message || 'Failed to save settings.' });
  }
});

router.post('/account/reauthenticate', requireAuth, sensitiveWriteLimiter, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    await AccountService.verifyReauthentication(req.authUser!, {
      currentPassword: req.body?.currentPassword,
      confirmationEmail: req.body?.confirmationEmail,
    });
    res.json({ verified: true });
  } catch (error: any) {
    const status = error instanceof AccountError ? error.status : 401;
    res.status(status).json({ error: error?.message || 'Identity verification failed.' });
  }
});

router.get('/account/export', requireAuth, sensitiveWriteLimiter, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const rawScope = typeof req.query.scope === 'string' ? req.query.scope.trim().toLowerCase() : 'all';
    const scope = rawScope === 'account' || rawScope === 'chats' ? rawScope : 'all';
    const exported = await AccountService.exportAccountData(req.userSupabase!, req.authUser!, scope);
    res.json(exported);
  } catch (error: any) {
    console.error('Export account data error:', error);
    const status = error instanceof AccountError ? error.status : 500;
    res.status(status).json({ error: error?.message || 'Failed to export user data.' });
  }
});

/**
 * Self-service DPDP / GDPR Account & Personal Data Deletion
 */
router.delete('/account', requireAuth, sensitiveWriteLimiter, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    await AccountService.deleteAccountPermanently(req.userSupabase!, req.authUser!, {
      confirmation: req.body?.confirmation,
      currentPassword: req.body?.currentPassword,
      confirmationEmail: req.body?.confirmationEmail,
    });

    res.setHeader('Cache-Control', 'private, no-store');
    res.status(204).send();
  } catch (error: any) {
    console.error('Delete account error:', error);
    const status = error instanceof AccountError ? error.status : 500;
    res.status(status).json({ error: error?.message || 'Failed to delete account data.' });
  }
});

export default router;
