import assert from 'assert';
import express from 'express';
import http from 'http';
import dotenv from 'dotenv';
import path from 'path';
import { createClient } from '@supabase/supabase-js';
import { supabase } from '../config/supabase.js';
import { createRateLimiter } from '../middleware/rate-limit.middleware.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

const BASE_ROOT = 'http://localhost:5000';
const BASE_API = `${BASE_ROOT}/api`;
const RANDOM_UUID = '00000000-0000-4000-8000-000000000099';

async function run() {
  console.log('=== BankIQ Backend & API Verification Suite ===\n');

  // 1. Root & Health & Auth Config
  const rootRes = await fetch(BASE_ROOT);
  assert.strictEqual(rootRes.status, 200);
  const rootJson: any = await rootRes.json();
  assert.strictEqual(rootJson.name, 'BankIQ Backend API');

  const healthRes = await fetch(`${BASE_API}/health`);
  assert.strictEqual(healthRes.status, 200);
  assert.strictEqual(healthRes.headers.get('x-powered-by'), null, 'X-Powered-By header must be disabled');
  assert.strictEqual(healthRes.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(healthRes.headers.get('x-frame-options'), 'DENY');
  assert.strictEqual(healthRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  const healthJson: any = await healthRes.json();
  assert.strictEqual(healthJson.status, 'healthy');

  const authCfgRes = await fetch(`${BASE_API}/auth/config`);
  assert.strictEqual(authCfgRes.status, 200);
  assert.ok(authCfgRes.headers.get('x-ratelimit-limit'), 'Rate limit header expected on /api/auth/config');
  const authCfgJson: any = await authCfgRes.json();
  assert.ok(authCfgJson.supabaseUrl && authCfgJson.supabaseAnonKey);
  assert.strictEqual(typeof authCfgJson.googleOAuthEnabled, 'boolean');
  assert.strictEqual(typeof authCfgJson.githubOAuthEnabled, 'boolean');
  console.log('✅ GET /, /api/health, /api/auth/config');

  // 2. CORS verification
  const corsAllowed = await fetch(`${BASE_API}/health`, {
    headers: { Origin: 'http://localhost:3000' },
  });
  assert.strictEqual(corsAllowed.headers.get('access-control-allow-origin'), 'http://localhost:3000');

  const corsPreflight = await fetch(`${BASE_API}/chats/${RANDOM_UUID}`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'http://localhost:3000',
      'Access-Control-Request-Method': 'PATCH',
      'Access-Control-Request-Headers': 'Content-Type, Authorization',
    },
  });
  assert.ok(corsPreflight.status === 200 || corsPreflight.status === 204);
  assert.ok((corsPreflight.headers.get('access-control-allow-methods') || '').includes('PATCH'));

  const corsBlocked = await fetch(`${BASE_API}/health`, {
    headers: { Origin: 'https://evil.example' },
  });
  assert.strictEqual(corsBlocked.headers.get('access-control-allow-origin'), null);
  console.log('✅ CORS allowlist, PATCH preflight, and untrusted origin blocking');

  // 3. Removed legacy/debug routes & unknown routes return 404 JSON
  const removedChecks: Array<[string, string]> = [
    ['GET', '/chat/sessions'],
    ['PUT', '/chat/sessions/test-id'],
    ['DELETE', '/chat/sessions/test-id'],
    ['GET', '/conceptnet/lookup?q=loan'],
    ['GET', '/conceptnet/c/en/bank'],
    ['GET', '/knowledge-base/overview'],
    ['GET', '/products'],
    ['GET', '/does-not-exist'],
  ];
  for (const [method, route] of removedChecks) {
    const r = await fetch(`${BASE_API}${route}`, { method });
    assert.strictEqual(r.status, 404, `Expected 404 for ${method} ${route}, got ${r.status}`);
    const body: any = await r.json();
    assert.ok(body.error, `Expected JSON error on 404 for ${method} ${route}`);
  }
  console.log('✅ Removed unnecessary/debug routes and 404 JSON catch-all');

  // 4. Malformed JSON body returns 400 JSON (not HTML stack trace)
  const badJsonRes = await fetch(`${BASE_API}/loans/calculate-emi`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{bad json',
  });
  assert.strictEqual(badJsonRes.status, 400);
  const badJsonBody: any = await badJsonRes.json();
  assert.ok(/invalid json/i.test(badJsonBody.error));
  console.log('✅ Malformed JSON error handling returns 400 JSON');

  // 5. Cards & Documents GET + UUID/Validation checks
  const cardsRes = await fetch(`${BASE_API}/cards`);
  assert.strictEqual(cardsRes.status, 200);
  const cardsJson: any = await cardsRes.json();
  assert.ok(cardsJson.cards.length >= 2);
  const card0 = cardsJson.cards[0].id;
  const card1 = cardsJson.cards[1].id;

  assert.strictEqual((await fetch(`${BASE_API}/cards/${card0}`)).status, 200);
  assert.strictEqual((await fetch(`${BASE_API}/cards/axis-atlas`)).status, 400);
  assert.strictEqual((await fetch(`${BASE_API}/cards/${RANDOM_UUID}`)).status, 404);
  assert.strictEqual((await fetch(`${BASE_API}/cards/axis-atlas/profile`)).status, 400);
  assert.strictEqual((await fetch(`${BASE_API}/cards/${RANDOM_UUID}/profile`)).status, 404);
  const profileRes = await fetch(`${BASE_API}/cards/${card0}/profile`);
  assert.strictEqual(profileRes.status, 200);
  assert.ok(profileRes.headers.get('x-ratelimit-limit'), 'Rate limit header expected on /cards/:id/profile');

  const badCondUnauth = await fetch(`${BASE_API}/cards/${card0}/benefit-conditions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ benefitTitle: '' }),
  });
  assert.strictEqual(badCondUnauth.status, 401);

  const compareOk = await fetch(`${BASE_API}/cards/compare`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cardIds: [card0, card1], annualSpend: 300000 }),
  });
  assert.strictEqual(compareOk.status, 200);
  assert.ok(compareOk.headers.get('x-ratelimit-limit'), 'Rate limit header expected on /cards/compare');
  const compareBad = await fetch(`${BASE_API}/cards/compare`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cardIds: ['axis-atlas', card1], annualSpend: -10 }),
  });
  assert.strictEqual(compareBad.status, 400);

  // Unauthenticated document, search, chat, upload & transcribe routes must return 401
  assert.strictEqual((await fetch(`${BASE_API}/documents`)).status, 401);
  assert.strictEqual((await fetch(`${BASE_API}/documents/${RANDOM_UUID}`)).status, 401);
  assert.strictEqual((await fetch(`${BASE_API}/documents/${RANDOM_UUID}/chunks`)).status, 401);
  assert.strictEqual((await fetch(`${BASE_API}/documents/bad-id`, { method: 'DELETE' })).status, 401);
  assert.strictEqual((await fetch(`${BASE_API}/documents/${RANDOM_UUID}`, { method: 'DELETE' })).status, 401);
  console.log('✅ Cards GET/POST + UUID/query validation + unauth document/benefit 401');

  // 6. Calculators, Search Inspect, Upload & Ingest Validation
  const emiOk = await fetch(`${BASE_API}/loans/calculate-emi`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ principal: 500000, annualInterestRate: 9, tenureMonths: 60 }),
  });
  assert.strictEqual(emiOk.status, 200);
  for (const badBody of [
    { principal: -100, annualInterestRate: 9, tenureMonths: 60 },
    { principal: 500000, annualInterestRate: -5, tenureMonths: 60 },
    { principal: 500000, annualInterestRate: 9, tenureMonths: 12.5 },
    { principal: 500000, annualInterestRate: 9, tenureMonths: 60, structureType: 'invalid' },
  ]) {
    const r = await fetch(`${BASE_API}/loans/calculate-emi`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(badBody),
    });
    assert.strictEqual(r.status, 400);
  }

  const rewOk = await fetch(`${BASE_API}/rewards/calculate-value`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ points: 1000, spendAmountInr: 50000, cardType: 'premium_travel' }),
  });
  assert.strictEqual(rewOk.status, 200);
  const rewBad = await fetch(`${BASE_API}/rewards/calculate-value`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ points: 1000, cardType: 'invalid_type' }),
  });
  assert.strictEqual(rewBad.status, 400);

  const unauthSearch = await fetch(`${BASE_API}/search/inspect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: 'foreclosure charges', matchCount: 2 }),
  });
  assert.strictEqual(unauthSearch.status, 401);

  // Unauthenticated /ingest, /chat/transcribe, /chat, /chat/stream must return 401
  const nonPdfForm = new FormData();
  nonPdfForm.append('document', new Blob(['hello'], { type: 'text/plain' }), 'notes.txt');
  nonPdfForm.append('bankName', 'HDFC Bank');
  nonPdfForm.append('productName', 'Test');
  const unauthIngest = await fetch(`${BASE_API}/ingest`, { method: 'POST', body: nonPdfForm });
  assert.strictEqual(unauthIngest.status, 401);

  const nonAudioForm = new FormData();
  nonAudioForm.append('audio', new Blob(['hello'], { type: 'text/plain' }), 'notes.txt');
  assert.strictEqual((await fetch(`${BASE_API}/chat/transcribe`, { method: 'POST', body: nonAudioForm })).status, 401);

  assert.strictEqual(
    (await fetch(`${BASE_API}/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) })).status,
    401
  );
  assert.strictEqual(
    (await fetch(`${BASE_API}/chat/stream`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId: 'bad' }) })).status,
    401
  );
  console.log('✅ Calculators & Unauth 401 enforcement on Search, Transcribe, Ingest & Chat');

  // 7. Authentication & Authorization + Full Chats CRUD (GET, POST, PATCH, DELETE)
  assert.strictEqual((await fetch(`${BASE_API}/chats`)).status, 401);
  assert.strictEqual((await fetch(`${BASE_API}/chats`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) })).status, 401);
  assert.strictEqual((await fetch(`${BASE_API}/chats/${RANDOM_UUID}`)).status, 401);
  assert.strictEqual((await fetch(`${BASE_API}/chats/${RANDOM_UUID}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'x' }) })).status, 401);
  assert.strictEqual((await fetch(`${BASE_API}/chats/${RANDOM_UUID}`, { method: 'DELETE' })).status, 401);
  assert.strictEqual(
    (await fetch(`${BASE_API}/chat`, { method: 'POST', headers: { Authorization: 'Bearer invalid.jwt.token', 'Content-Type': 'application/json' }, body: JSON.stringify({ question: 'hi' }) })).status,
    401
  );
  // Expired JWT (exp in past) must be rejected immediately with 401
  const expiredPayload = Buffer.from(JSON.stringify({ sub: RANDOM_UUID, exp: Math.floor(Date.now() / 1000) - 60 })).toString('base64url');
  const expiredJwt = `eyJhbGciOiJIUzI1NiJ9.${expiredPayload}.sig`;
  const expiredRes = await fetch(`${BASE_API}/chats`, {
    headers: { Authorization: `Bearer ${expiredJwt}` },
  });
  assert.strictEqual(expiredRes.status, 401);
  const expiredJson: any = await expiredRes.json();
  assert.ok(/expired/i.test(expiredJson.error), 'Expired JWT must return expiry error');
  assert.strictEqual(
    (await fetch(`${BASE_API}/documents/${RANDOM_UUID}`, { method: 'DELETE', headers: { Authorization: 'Bearer invalid.jwt.token' } })).status,
    401
  );

  // Create synthetic user A (non-admin), user B, and admin user for authenticated CRUD + authz checks
  const ts = Date.now();
  const supabaseUrl = process.env.SUPABASE_URL!;
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY!;
  const emailA = `bankiq.audit.a.${ts}@gmail.com`;
  const emailB = `bankiq.audit.b.${ts}@gmail.com`;
  const emailAdmin = `bankiq.audit.admin.${ts}@gmail.com`;
  const pass = `AuditPass#${ts}`;
  let uidA: string | null = null;
  let uidB: string | null = null;
  let uidAdmin: string | null = null;

  try {
    const uA = await supabase.auth.admin.createUser({ email: emailA, password: pass, email_confirm: true });
    const uB = await supabase.auth.admin.createUser({ email: emailB, password: pass, email_confirm: true });
    const uAdmin = await supabase.auth.admin.createUser({
      email: emailAdmin,
      password: pass,
      email_confirm: true,
      app_metadata: { role: 'admin' },
    });
    if (uA.error || !uA.data.user || uB.error || !uB.data.user || uAdmin.error || !uAdmin.data.user) {
      throw new Error('Failed to create audit test users');
    }
    uidA = uA.data.user.id;
    uidB = uB.data.user.id;
    uidAdmin = uAdmin.data.user.id;

    const cA = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const cB = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const cAdmin = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const sA = await cA.auth.signInWithPassword({ email: emailA, password: pass });
    const sB = await cB.auth.signInWithPassword({ email: emailB, password: pass });
    const sAdmin = await cAdmin.auth.signInWithPassword({ email: emailAdmin, password: pass });
    const tokA = sA.data.session!.access_token;
    const tokB = sB.data.session!.access_token;
    const tokAdmin = sAdmin.data.session!.access_token;

    // Authenticated documents, benefit-conditions, search, chat & transcribe validation
    const docsRes = await fetch(`${BASE_API}/documents`, { headers: { Authorization: `Bearer ${tokA}` } });
    assert.strictEqual(docsRes.status, 200);
    const docsJson: any = await docsRes.json();
    assert.ok(docsJson.documents.length > 0);
    const doc0 = docsJson.documents[0].id;
    assert.strictEqual((await fetch(`${BASE_API}/documents/${doc0}`, { headers: { Authorization: `Bearer ${tokA}` } })).status, 200);
    assert.strictEqual((await fetch(`${BASE_API}/documents/not-a-uuid`, { headers: { Authorization: `Bearer ${tokA}` } })).status, 400);
    assert.strictEqual((await fetch(`${BASE_API}/documents/${RANDOM_UUID}`, { headers: { Authorization: `Bearer ${tokA}` } })).status, 404);
    assert.strictEqual((await fetch(`${BASE_API}/documents/${doc0}/chunks?limit=2`, { headers: { Authorization: `Bearer ${tokA}` } })).status, 200);
    assert.strictEqual((await fetch(`${BASE_API}/documents/${doc0}/chunks?limit=0`, { headers: { Authorization: `Bearer ${tokA}` } })).status, 400);

    const badCond = await fetch(`${BASE_API}/cards/${card0}/benefit-conditions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokA}` },
      body: JSON.stringify({ benefitTitle: '' }),
    });
    assert.strictEqual(badCond.status, 400);

    const searchOk = await fetch(`${BASE_API}/search/inspect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokA}` },
      body: JSON.stringify({ query: 'foreclosure charges', matchCount: 2 }),
    });
    assert.strictEqual(searchOk.status, 200);
    assert.ok(searchOk.headers.get('x-ratelimit-limit'), 'Rate limit header expected on /search/inspect');
    assert.strictEqual(
      (await fetch(`${BASE_API}/search/inspect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokA}` },
        body: JSON.stringify({ query: '   ' }),
      })).status,
      400
    );
    assert.strictEqual(
      (await fetch(`${BASE_API}/chat/transcribe`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokA}` },
        body: nonAudioForm,
      })).status,
      400
    );
    assert.strictEqual(
      (await fetch(`${BASE_API}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokA}` },
        body: JSON.stringify({}),
      })).status,
      400
    );
    assert.strictEqual(
      (await fetch(`${BASE_API}/chat/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokA}` },
        body: JSON.stringify({ chatId: 'bad' }),
      })).status,
      400
    );

    const createRes = await fetch(`${BASE_API}/chats`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokA}` },
      body: JSON.stringify({ title: 'Audit Chat' }),
    });
    assert.strictEqual(createRes.status, 201);
    const created: any = await createRes.json();
    const chatId = created.chat.id;

    assert.strictEqual((await fetch(`${BASE_API}/chats`, { headers: { Authorization: `Bearer ${tokA}` } })).status, 200);
    assert.strictEqual((await fetch(`${BASE_API}/chats/${chatId}`, { headers: { Authorization: `Bearer ${tokA}` } })).status, 200);
    // Cross-user isolation
    assert.strictEqual((await fetch(`${BASE_API}/chats/${chatId}`, { headers: { Authorization: `Bearer ${tokB}` } })).status, 404);
    assert.strictEqual((await fetch(`${BASE_API}/chats/bad-uuid`, { headers: { Authorization: `Bearer ${tokA}` } })).status, 400);

    const patchRes = await fetch(`${BASE_API}/chats/${chatId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokA}` },
      body: JSON.stringify({ title: 'Renamed Audit Chat' }),
    });
    assert.strictEqual(patchRes.status, 200);
    assert.strictEqual(((await patchRes.json()) as any).chat.title, 'Renamed Audit Chat');
    assert.strictEqual(
      (await fetch(`${BASE_API}/chats/${chatId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokA}` },
        body: JSON.stringify({ title: '   ' }),
      })).status,
      400
    );

    const delRes = await fetch(`${BASE_API}/chats/${chatId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokA}` },
    });
    assert.strictEqual(delRes.status, 200);
    assert.strictEqual((await fetch(`${BASE_API}/chats/${chatId}`, { headers: { Authorization: `Bearer ${tokA}` } })).status, 404);

    // Non-admin user must receive 403 on global document mutations
    assert.strictEqual(
      (await fetch(`${BASE_API}/documents/${RANDOM_UUID}`, { method: 'DELETE', headers: { Authorization: `Bearer ${tokA}` } })).status,
      403
    );
    const nonAdminIngest = new FormData();
    nonAdminIngest.append('document', new Blob(['%PDF-1.4'], { type: 'application/pdf' }), 'test.pdf');
    nonAdminIngest.append('bankName', 'HDFC Bank');
    nonAdminIngest.append('productName', 'Test');
    assert.strictEqual(
      (await fetch(`${BASE_API}/ingest`, { method: 'POST', headers: { Authorization: `Bearer ${tokA}` }, body: nonAdminIngest })).status,
      403
    );

    // Admin validation on DELETE /documents/:id and POST /ingest
    assert.strictEqual(
      (await fetch(`${BASE_API}/documents/bad-id`, { method: 'DELETE', headers: { Authorization: `Bearer ${tokAdmin}` } })).status,
      400
    );
    assert.strictEqual(
      (await fetch(`${BASE_API}/documents/${RANDOM_UUID}`, { method: 'DELETE', headers: { Authorization: `Bearer ${tokAdmin}` } })).status,
      404
    );
    const authBadPdf = new FormData();
    authBadPdf.append('document', new Blob(['hello'], { type: 'text/plain' }), 'notes.txt');
    authBadPdf.append('bankName', 'HDFC Bank');
    authBadPdf.append('productName', 'Test');
    assert.strictEqual(
      (await fetch(`${BASE_API}/ingest`, { method: 'POST', headers: { Authorization: `Bearer ${tokAdmin}` }, body: authBadPdf })).status,
      400
    );
    const authBadUrl = new FormData();
    authBadUrl.append('document', new Blob(['%PDF-1.4'], { type: 'application/pdf' }), 'test.pdf');
    authBadUrl.append('bankName', 'HDFC Bank');
    authBadUrl.append('productName', 'Test');
    authBadUrl.append('sourceUrl', 'javascript:alert(1)');
    assert.strictEqual(
      (await fetch(`${BASE_API}/ingest`, { method: 'POST', headers: { Authorization: `Bearer ${tokAdmin}` }, body: authBadUrl })).status,
      400
    );
    console.log('✅ Authentication (401), Non-Admin (403) & Authorization (cross-user 404) + GET/POST/PATCH/DELETE /api/chats + Admin /ingest & DELETE validation');
  } finally {
    for (const uid of [uidA, uidB, uidAdmin]) {
      if (!uid) continue;
      await supabase.from('messages').delete().eq('user_id', uid);
      await supabase.from('chats').delete().eq('user_id', uid);
      await supabase.auth.admin.deleteUser(uid).catch(() => {});
    }
  }

  // 8. Rate Limiting 429 behavior test (ephemeral server so live :5000 stays unthrottled)
  const rlApp = express();
  rlApp.post('/limited', createRateLimiter({ name: 'rl-test', windowMs: 60_000, max: 3 }), (_req, res) => {
    res.json({ ok: true });
  });
  const rlServer = http.createServer(rlApp);
  await new Promise<void>((resolve) => rlServer.listen(0, resolve));
  try {
    const addr = rlServer.address();
    if (!addr || typeof addr === 'string') throw new Error('Bad ephemeral port');
    const url = `http://127.0.0.1:${addr.port}/limited`;
    for (let i = 1; i <= 3; i++) {
      const r = await fetch(url, { method: 'POST' });
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.headers.get('x-ratelimit-remaining'), String(3 - i));
    }
    const blocked = await fetch(url, { method: 'POST' });
    assert.strictEqual(blocked.status, 429);
    assert.ok(blocked.headers.get('retry-after'));
    console.log('✅ Rate limiter returns 429 + Retry-After when limit exceeded');
  } finally {
    await new Promise<void>((resolve) => rlServer.close(() => resolve()));
  }

  console.log('\n🎉 ALL BACKEND & API AUDIT CHECKS PASSED!');
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Backend & API Audit Failed:', err);
    process.exit(1);
  });
