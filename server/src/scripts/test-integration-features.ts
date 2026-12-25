import assert from 'assert';
import http from 'http';
import zlib from 'zlib';
import dotenv from 'dotenv';
import path from 'path';
import { createClient } from '@supabase/supabase-js';
import { supabase } from '../config/supabase.js';
import { CacheService } from '../services/cache.service.js';
import { CircuitBreaker, CircuitOpenError } from '../utils/circuit-breaker.js';
import { LatencyTracker, exportOtlpSpan, parseOrCreateTraceContext } from '../utils/telemetry.js';
import { hasRequiredRole, resolveUserRole } from '../middleware/auth.middleware.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

const BASE_API = 'http://localhost:5000/api';

function rawHttpGet(url: string, headers: Record<string, string> = {}): Promise<{
  status: number;
  headers: http.IncomingHttpHeaders;
  rawBody: Buffer;
}> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
      res.on('end', () => {
        resolve({
          status: res.statusCode || 0,
          headers: res.headers,
          rawBody: Buffer.concat(chunks),
        });
      });
    });
    req.on('error', reject);
  });
}

async function testUpstashRestWireProtocol(): Promise<void> {
  const store = new Map<string, string>();
  const counters = new Map<string, number>();
  const commandsSeen: string[] = [];

  const mockServer = http.createServer((req, res) => {
    if (req.headers.authorization !== 'Bearer mock-upstash-token') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on('end', () => {
      const args = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Array<string | number>;
      const op = String(args[0]).toUpperCase();
      commandsSeen.push(op);

      let result: unknown = null;
      if (op === 'SET') {
        store.set(String(args[1]), String(args[2]));
        result = 'OK';
      } else if (op === 'GET') {
        result = store.get(String(args[1])) ?? null;
      } else if (op === 'DEL') {
        result = store.delete(String(args[1])) ? 1 : 0;
      } else if (op === 'INCR') {
        const key = String(args[1]);
        const next = (counters.get(key) || 0) + 1;
        counters.set(key, next);
        result = next;
      } else if (op === 'EXPIRE') {
        result = 1;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ result }));
    });
  });

  await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
  const addr = mockServer.address() as { port: number };
  const prevUrl = process.env.UPSTASH_REDIS_REST_URL;
  const prevTok = process.env.UPSTASH_REDIS_REST_TOKEN;

  try {
    process.env.UPSTASH_REDIS_REST_URL = `http://127.0.0.1:${addr.port}`;
    process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-upstash-token';
    assert.strictEqual(CacheService.getBackendMode(), 'redis');

    const key = `redis:test:${Date.now()}`;
    await CacheService.setJson(key, { hello: 'redis' }, 30_000);
    CacheService.clearMemory();
    const hit = await CacheService.getJson<{ hello: string }>(key);
    assert.strictEqual(hit.hit, true);
    if (hit.hit) {
      assert.strictEqual(hit.source, 'redis');
      assert.strictEqual(hit.value.hello, 'redis');
    }
    const rl = await CacheService.incrementWindow(`rl:redis:${Date.now()}`, 60_000);
    assert.strictEqual(rl.backend, 'redis');
    assert.strictEqual(rl.count, 1);
    await CacheService.del(key);
    assert.ok(['SET', 'GET', 'INCR', 'EXPIRE', 'DEL'].every((c) => commandsSeen.includes(c)));
  } finally {
    if (prevUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = prevUrl;
    if (prevTok === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    else process.env.UPSTASH_REDIS_REST_TOKEN = prevTok;
    CacheService.clearMemory();
    await new Promise<void>((resolve) => mockServer.close(() => resolve()));
  }
}

async function testOtlpCollectorIngestion(): Promise<void> {
  const receivedPayloads: any[] = [];
  const collector = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on('end', () => {
      if (req.url === '/v1/traces' && req.method === 'POST') {
        receivedPayloads.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ partialSuccess: {} }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });

  await new Promise<void>((resolve) => collector.listen(0, '127.0.0.1', resolve));
  const addr = collector.address() as { port: number };
  const prevOtlp = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;

  try {
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT = `http://127.0.0.1:${addr.port}`;
    const trace = parseOrCreateTraceContext('00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01');
    const now = Date.now();
    await exportOtlpSpan({
      trace,
      name: 'GET /api/cards',
      startTimeMs: now - 15,
      endTimeMs: now,
      statusCode: 200,
      attributes: { 'http.method': 'GET', 'http.status_code': 200 },
    });

    assert.strictEqual(receivedPayloads.length, 1);
    const span = receivedPayloads[0]?.resourceSpans?.[0]?.scopeSpans?.[0]?.spans?.[0];
    assert.ok(span, 'Expected OTLP span payload');
    assert.strictEqual(span.traceId, '4bf92f3577b34da6a3ce929d0e0e4736');
    assert.strictEqual(span.parentSpanId, '00f067aa0ba902b7');
    assert.strictEqual(span.name, 'GET /api/cards');
    assert.strictEqual(span.status.code, 1);
  } finally {
    if (prevOtlp === undefined) delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    else process.env.OTEL_EXPORTER_OTLP_ENDPOINT = prevOtlp;
    await new Promise<void>((resolve) => collector.close(() => resolve()));
  }
}

async function run() {
  console.log('=== BankIQ Integration & Resilience Feature Verification ===\n');

  // 1. Shared Supabase Postgres Cache & Atomic Rate Limit (when Upstash env vars are unset)
  CacheService.clearMemory();
  if (!CacheService.isRedisConfigured()) {
    assert.strictEqual(CacheService.getBackendMode(), 'postgres');
  }
  const sharedKey = `integration:shared:${Date.now()}`;
  const miss = await CacheService.getJson(sharedKey);
  assert.strictEqual(miss.hit, false);
  await CacheService.setJson(sharedKey, { ok: true, count: 42 }, 30_000);
  // Clear L1 memory to simulate a separate horizontal container/Worker reading shared L2 state
  CacheService.clearMemory();
  const sharedHit = await CacheService.getJson<{ ok: boolean; count: number }>(sharedKey);
  assert.strictEqual(sharedHit.hit, true);
  if (sharedHit.hit) {
    assert.strictEqual(sharedHit.value.count, 42);
    assert.strictEqual(sharedHit.source, CacheService.isRedisConfigured() ? 'redis' : 'postgres');
  }
  await CacheService.del(sharedKey);
  const afterDel = await CacheService.getJson(sharedKey);
  assert.strictEqual(afterDel.hit, false);

  const rlKey = `rl:integration:${Date.now()}`;
  const win1 = await CacheService.incrementWindow(rlKey, 60_000);
  const win2 = await CacheService.incrementWindow(rlKey, 60_000);
  assert.strictEqual(win1.count, 1);
  assert.strictEqual(win2.count, 2);
  const expectedRlBackend = CacheService.isRedisConfigured() ? 'redis' : 'postgres';
  assert.strictEqual(win1.backend, expectedRlBackend);
  assert.strictEqual(win2.backend, expectedRlBackend);

  // Verify anon key cannot access shared cache or rate-limit internals
  const anonOnly = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, {
    auth: { persistSession: false },
  });
  const anonTableCheck = await anonOnly.from('shared_cache_entries').select('cache_key').limit(1);
  assert.ok(anonTableCheck.error, 'Anon role must NOT read shared_cache_entries');
  const anonRpcCheck = await anonOnly.rpc('increment_shared_rate_limit', { p_key: 'evil', p_window_ms: 1000 });
  assert.ok(anonRpcCheck.error, 'Anon role must NOT execute increment_shared_rate_limit');
  console.log('✅ Shared Supabase Postgres L2 cache & atomic rate-limit RPC verified (plus least privilege)');

  // 2. Upstash Redis REST wire compatibility & OTLP collector ingestion
  await testUpstashRestWireProtocol();
  console.log('✅ Upstash Redis REST wire protocol verified against local HTTP harness');

  await testOtlpCollectorIngestion();
  console.log('✅ Live OTLP /v1/traces collector ingestion verified');

  // 3. CircuitBreaker state machine: CLOSED -> OPEN -> HALF_OPEN -> CLOSED
  const breaker = new CircuitBreaker({ name: 'test_upstream', failureThreshold: 2, cooldownMs: 40 });
  await assert.rejects(() => breaker.execute(async () => { throw new Error('err-1'); }));
  assert.strictEqual(breaker.getSnapshot().state, 'CLOSED');
  await assert.rejects(() => breaker.execute(async () => { throw new Error('err-2'); }));
  assert.strictEqual(breaker.getSnapshot().state, 'OPEN');
  await assert.rejects(
    () => breaker.execute(async () => 'should-short-circuit'),
    (err: any) => err instanceof CircuitOpenError
  );
  await new Promise((r) => setTimeout(r, 60));
  const recovered = await breaker.execute(async () => 'recovered');
  assert.strictEqual(recovered, 'recovered');
  assert.strictEqual(breaker.getSnapshot().state, 'CLOSED');
  console.log('✅ CircuitBreaker CLOSED -> OPEN -> HALF_OPEN -> CLOSED verified');

  // 4. LatencyTracker P50/P95/P99 & Traceparent propagation
  const tracker = new LatencyTracker(100);
  for (let i = 1; i <= 100; i++) {
    tracker.record(i);
  }
  const summary = tracker.getSummary();
  assert.strictEqual(summary.sampleCount, 100);
  assert.strictEqual(summary.p50Ms, 50);
  assert.strictEqual(summary.p95Ms, 95);
  assert.strictEqual(summary.p99Ms, 99);

  const incomingTraceId = '4bf92f3577b34da6a3ce929d0e0e4736';
  const traceCtx = parseOrCreateTraceContext(`00-${incomingTraceId}-00f067aa0ba902b7-01`);
  assert.strictEqual(traceCtx.traceId, incomingTraceId);
  assert.strictEqual(traceCtx.parentSpanId, '00f067aa0ba902b7');
  assert.notStrictEqual(traceCtx.spanId, '00f067aa0ba902b7');
  console.log('✅ LatencyTracker P95/P99 + W3C traceparent parser verified');

  // 5. RBAC Role Helpers
  assert.strictEqual(resolveUserRole({ app_metadata: { role: 'analyst' }, email: 'analyst@example.com' } as any), 'analyst');
  assert.strictEqual(resolveUserRole({ app_metadata: { role: 'admin' }, email: 'admin@example.com' } as any), 'admin');
  assert.strictEqual(resolveUserRole({ app_metadata: {}, email: 'customer@example.com' } as any), 'user');
  assert.strictEqual(hasRequiredRole({ app_metadata: { role: 'user' }, email: 'u@example.com' } as any, ['admin', 'analyst']), false);
  assert.strictEqual(hasRequiredRole({ app_metadata: { role: 'admin' }, email: 'a@example.com' } as any, ['analyst']), true);
  console.log('✅ RBAC role resolution verified');

  // 6. Live HTTP API verification (Brotli, OpenTelemetry headers, Server-Timing, Pagination, RBAC, Metrics)
  const incomingTrace = '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01';
  const cardsRaw = await rawHttpGet(`${BASE_API}/cards?page=1&limit=5`, {
    'Accept-Encoding': 'br',
    traceparent: incomingTrace,
  });
  assert.strictEqual(cardsRaw.status, 200);
  assert.strictEqual(cardsRaw.headers['x-trace-id'], '0af7651916cd43dd8448eb211c80319c');
  assert.ok(cardsRaw.headers['x-request-id'], 'Expected X-Request-Id header');
  assert.ok(cardsRaw.headers['server-timing']?.toString().includes('app;dur='), 'Expected Server-Timing header');
  assert.strictEqual(cardsRaw.headers['content-encoding'], 'br', 'Expected Brotli compression on large /api/cards JSON');
  const cardsJson = JSON.parse(zlib.brotliDecompressSync(cardsRaw.rawBody).toString('utf8'));
  assert.ok(Array.isArray(cardsJson.cards) && cardsJson.cards.length <= 5);
  assert.strictEqual(cardsJson.pagination.page, 1);
  assert.strictEqual(cardsJson.pagination.limit, 5);
  assert.ok(cardsJson.pagination.total >= cardsJson.cards.length);

  // Invalid pagination check
  const badPage = await fetch(`${BASE_API}/cards?page=0`);
  assert.strictEqual(badPage.status, 400);

  // Health payload exposes latency P95 + circuitBreakers + shared cacheBackend
  const healthRes = await fetch(`${BASE_API}/health`);
  assert.strictEqual(healthRes.status, 200);
  const health: any = await healthRes.json();
  assert.ok(health.latency && typeof health.latency.p95Ms === 'number');
  assert.ok(Array.isArray(health.circuitBreakers) && health.circuitBreakers.length >= 2);
  assert.strictEqual(health.cacheBackend, CacheService.isRedisConfigured() ? 'redis' : 'postgres');

  // RBAC live endpoints (/api/auth/me and /api/metrics)
  const unauthMe = await fetch(`${BASE_API}/auth/me`);
  assert.strictEqual(unauthMe.status, 401);
  const unauthMetrics = await fetch(`${BASE_API}/metrics`);
  assert.strictEqual(unauthMetrics.status, 401);

  const testEmail = `bankiq-int-${Date.now()}@example.com`;
  const testPassword = `TestPass!${Date.now()}`;
  const { data: created, error: createErr } = await supabase.auth.admin.createUser({
    email: testEmail,
    password: testPassword,
    email_confirm: true,
    app_metadata: { role: 'user' },
  });
  assert.ok(!createErr && created.user, `Failed creating temp test user: ${createErr?.message}`);

  try {
    const { data: loginData, error: loginErr } = await anonOnly.auth.signInWithPassword({
      email: testEmail,
      password: testPassword,
    });
    assert.ok(!loginErr && loginData.session?.access_token, 'Temp user login failed');
    const userToken = loginData.session.access_token;

    const meRes = await fetch(`${BASE_API}/auth/me`, {
      headers: { Authorization: `Bearer ${userToken}` },
    });
    assert.strictEqual(meRes.status, 200);
    const meJson: any = await meRes.json();
    assert.strictEqual(meJson.user.role, 'user');

    // Standard user denied /api/metrics (403)
    const userMetrics = await fetch(`${BASE_API}/metrics`, {
      headers: { Authorization: `Bearer ${userToken}` },
    });
    assert.strictEqual(userMetrics.status, 403);

    // Promote user to analyst and confirm /api/metrics access (200)
    await supabase.auth.admin.updateUserById(created.user.id, { app_metadata: { role: 'analyst' } });
    const analystMetrics = await fetch(`${BASE_API}/metrics`, {
      headers: { Authorization: `Bearer ${userToken}` },
    });
    assert.strictEqual(analystMetrics.status, 200);
    const metricsJson: any = await analystMetrics.json();
    assert.strictEqual(metricsJson.requestedByRole, 'analyst');
    assert.ok(typeof metricsJson.latency?.p95Ms === 'number');

    // Authenticated documents pagination
    const docsPage = await fetch(`${BASE_API}/documents?page=1&limit=5`, {
      headers: { Authorization: `Bearer ${userToken}` },
    });
    assert.strictEqual(docsPage.status, 200);
    const docsJson: any = await docsPage.json();
    assert.ok(Array.isArray(docsJson.documents) && docsJson.documents.length <= 5);
    assert.strictEqual(docsJson.pagination.page, 1);

    // Self-service account deletion (DELETE /api/account)
    const unauthDelete = await fetch(`${BASE_API}/account`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmation: 'DELETE' }),
    });
    assert.strictEqual(unauthDelete.status, 401);

    const badConfirmDelete = await fetch(`${BASE_API}/account`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userToken}` },
      body: JSON.stringify({ confirmation: 'WRONG' }),
    });
    assert.strictEqual(badConfirmDelete.status, 400);

    const chatCreateRes = await fetch(`${BASE_API}/chats`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userToken}` },
      body: JSON.stringify({ title: 'Temp Data Deletion Chat' }),
    });
    assert.strictEqual(chatCreateRes.status, 201);

    const accountDelRes = await fetch(`${BASE_API}/account`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userToken}` },
      body: JSON.stringify({ confirmation: 'DELETE' }),
    });
    assert.strictEqual(accountDelRes.status, 200);
    const delJson: any = await accountDelRes.json();
    assert.strictEqual(delJson.deleted, true);

    const { data: lookupAfterDel } = await supabase.auth.admin.getUserById(created.user.id);
    assert.strictEqual(lookupAfterDel?.user ?? null, null, 'Deleted user must no longer exist in Supabase Auth');
  } finally {
    await supabase.auth.admin.deleteUser(created.user.id).catch(() => {});
  }

  console.log('✅ Live HTTP Brotli, W3C tracing, P95 health/metrics, pagination, RBAC & /api/account deletion verified');
  console.log('\n🎉 All integration & resilience checks passed!');
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Integration verification failed:', err);
    process.exit(1);
  });
