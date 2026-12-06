import assert from 'assert';
import express from 'express';
import http from 'http';
import dotenv from 'dotenv';
import path from 'path';
import { createClient } from '@supabase/supabase-js';
import apiRoutes from '../routes/api.routes.js';
import { supabase } from '../config/supabase.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

const SUPABASE_URL = process.env.SUPABASE_URL!;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY!;

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use('/api', apiRoutes);

async function runTests() {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Failed to bind ephemeral server.');
  const baseUrl = `http://127.0.0.1:${address.port}/api`;

  const ts = Date.now();
  const emailA = `bankiq.usera.${ts}@gmail.com`;
  const passA = `BankIQ#PassA1_${ts}`;
  const newPassA = `BankIQ#PassA2_${ts}`;
  const emailB = `bankiq.userb.${ts}@gmail.com`;
  const passB = `BankIQ#PassB1_${ts}`;

  let userAId: string | null = null;
  let userBId: string | null = null;
  let userAUnconfirmedId: string | null = null;

  const clientA = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const clientB = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    // =========================================================================
    // TEST 1: Create User A and register (verify email-verification + login)
    // =========================================================================
    console.log('\n--- Test 1: Create User A and register ---');
    // 1A: Verify signUp flow respects email verification
    const signupAnon = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: signUpRes, error: signUpErr } = await signupAnon.auth.signUp({
      email: `verify.${emailA}`,
      password: passA,
      options: { data: { full_name: 'Test User A' } },
    });
    if (signUpErr) {
      // Built-in Supabase SMTP limits confirmation emails on free tier (~2/hr); report honestly if hit
      if (/rate limit|sending confirmation/i.test(signUpErr.message)) {
        console.warn(`⚠️ signUp email rate limit notice: ${signUpErr.message}`);
      } else {
        throw new Error(`signUp failed: ${signUpErr.message}`);
      }
    } else {
      userAUnconfirmedId = signUpRes.user?.id || null;
      assert.ok(userAUnconfirmedId, 'signUp must return a created user ID');
      console.log(`✅ signUp created user (${userAUnconfirmedId}), needsEmailVerification=${!signUpRes.session}`);
    }

    // 1B: Create confirmed User A for end-to-end authenticated workflow
    const { data: createdA, error: errA } = await supabase.auth.admin.createUser({
      email: emailA,
      password: passA,
      email_confirm: true,
      user_metadata: { full_name: 'Test User A' },
    });
    if (errA || !createdA.user) throw new Error(`Failed creating User A: ${errA?.message}`);
    userAId = createdA.user.id;

    const { data: loginA1, error: loginErrA1 } = await clientA.auth.signInWithPassword({
      email: emailA,
      password: passA,
    });
    if (loginErrA1 || !loginA1.session) throw new Error(`User A login failed: ${loginErrA1?.message}`);
    let tokenA = loginA1.session.access_token;
    console.log(`✅ Test 1 PASSED: User A registered & signed in (${userAId})`);

    // =========================================================================
    // TEST 2: User A starts three conversations
    // =========================================================================
    console.log('\n--- Test 2: User A starts three conversations ---');
    const prompts = [
      'What is the annual fee and lounge benefit of HDFC Regalia Gold Credit Card?',
      'What are RBI rules on foreclosure charges for floating rate home loans?',
      'Explain what collateral means in banking.',
    ];
    const chatIdsA: string[] = [];

    for (const q of prompts) {
      const res = await fetch(`${baseUrl}/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({ question: q }),
      });
      const json: any = await res.json();
      assert.strictEqual(res.status, 200, `Expected 200 for /chat, got ${res.status}: ${JSON.stringify(json)}`);
      assert.ok(json.chatId, 'Response must include persisted chatId');
      assert.ok(json.answer && json.answer.length > 20, 'Response must include non-empty Gemini answer');
      chatIdsA.push(json.chatId);
      console.log(`  • Created chat ${json.chatId} ("${json.chatTitle}")`);
    }
    assert.strictEqual(new Set(chatIdsA).size, 3, 'All 3 conversations must have distinct UUIDs');
    console.log('✅ Test 2 PASSED: User A started 3 persistent conversations.');

    // =========================================================================
    // TEST 3: Log out and log in again
    // =========================================================================
    console.log('\n--- Test 3: Log out and log in again ---');
    await clientA.auth.signOut();
    const { data: afterLogout } = await clientA.auth.getSession();
    assert.strictEqual(afterLogout.session, null, 'Session must be null after signOut');

    const { data: loginA2, error: loginErrA2 } = await clientA.auth.signInWithPassword({
      email: emailA,
      password: passA,
    });
    if (loginErrA2 || !loginA2.session) throw new Error(`Re-login failed: ${loginErrA2?.message}`);
    tokenA = loginA2.session.access_token;
    console.log('✅ Test 3 PASSED: Logged out and signed back in with fresh JWT.');

    // =========================================================================
    // TEST 4: Verify all three conversations are restored
    // =========================================================================
    console.log('\n--- Test 4: Verify all three conversations are restored ---');
    const listRes = await fetch(`${baseUrl}/chats`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    const listJson: any = await listRes.json();
    assert.strictEqual(listRes.status, 200);
    const restoredIds = (listJson.chats || []).map((c: any) => c.id);
    for (const id of chatIdsA) {
      assert.ok(restoredIds.includes(id), `Expected restored list to include ${id}`);
    }
    console.log(`✅ Test 4 PASSED: Restored ${listJson.chats.length} conversations for User A.`);

    // =========================================================================
    // TEST 5: Open existing conversation, send follow-up, test rename & search
    // =========================================================================
    console.log('\n--- Test 5: Open existing conversation & send follow-up question ---');
    const targetChatId = chatIdsA[0];
    const openRes = await fetch(`${baseUrl}/chats/${targetChatId}`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    const openJson: any = await openRes.json();
    assert.strictEqual(openRes.status, 200);
    assert.strictEqual(openJson.messages.length, 2, 'Expected initial user + assistant turn (2 messages)');

    // Follow-up relying on persisted DB history ("What is its fee waiver spend?")
    const followRes = await fetch(`${baseUrl}/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({
        chatId: targetChatId,
        question: 'What is its annual fee waiver spend requirement?',
      }),
    });
    const followJson: any = await followRes.json();
    assert.strictEqual(followRes.status, 200);
    assert.strictEqual(followJson.chatId, targetChatId);
    assert.ok(followJson.answer.includes('4,00,000') || followJson.answer.toLowerCase().includes('lakh'), 'Follow-up should resolve Regalia Gold context from DB history');

    const verifyMsgsRes = await fetch(`${baseUrl}/chats/${targetChatId}`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    const verifyMsgsJson: any = await verifyMsgsRes.json();
    assert.strictEqual(verifyMsgsJson.messages.length, 4, 'Expected 4 persisted messages after follow-up');

    // Rename & search test
    const renameRes = await fetch(`${baseUrl}/chats/${targetChatId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({ title: 'HDFC Regalia Gold Notes' }),
    });
    assert.strictEqual(renameRes.status, 200);
    const searchRes = await fetch(`${baseUrl}/chats?q=Regalia`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    const searchJson: any = await searchRes.json();
    assert.ok(searchJson.chats.some((c: any) => c.id === targetChatId), 'Search must find renamed chat');
    console.log('✅ Test 5 PASSED: Opened chat, continued with DB context, renamed, and searched.');

    // =========================================================================
    // TEST 6: Create User B
    // =========================================================================
    console.log('\n--- Test 6: Create User B ---');
    const { data: createdB, error: errB } = await supabase.auth.admin.createUser({
      email: emailB,
      password: passB,
      email_confirm: true,
      user_metadata: { full_name: 'Test User B' },
    });
    if (errB || !createdB.user) throw new Error(`Failed creating User B: ${errB?.message}`);
    userBId = createdB.user.id;

    const { data: loginB, error: loginErrB } = await clientB.auth.signInWithPassword({
      email: emailB,
      password: passB,
    });
    if (loginErrB || !loginB.session) throw new Error(`User B login failed: ${loginErrB?.message}`);
    const tokenB = loginB.session.access_token;
    console.log(`✅ Test 6 PASSED: User B created & signed in (${userBId}).`);

    // =========================================================================
    // TEST 7: Verify User B cannot access User A's conversations
    // =========================================================================
    console.log('\n--- Test 7: Verify User B cannot access User A conversations ---');
    const listBRes = await fetch(`${baseUrl}/chats`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    const listBJson: any = await listBRes.json();
    assert.strictEqual(listBRes.status, 200);
    assert.strictEqual(listBJson.chats.length, 0, 'User B must see 0 of User A chats');

    // Also verify direct Supabase RLS client with User B JWT sees 0 rows of User A
    const rlsClientB = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${tokenB}` } },
    });
    const { data: directRlsChats } = await rlsClientB.from('chats').select('*').eq('user_id', userAId);
    const { data: directRlsMsgs } = await rlsClientB.from('messages').select('*').eq('chat_id', targetChatId);
    assert.strictEqual((directRlsChats || []).length, 0, 'PostgreSQL RLS must hide User A chats from User B');
    assert.strictEqual((directRlsMsgs || []).length, 0, 'PostgreSQL RLS must hide User A messages from User B');
    console.log('✅ Test 7 PASSED: Strict API + PostgreSQL RLS isolation verified.');

    // =========================================================================
    // TEST 8: Cross-user access & forged user_id attempts
    // =========================================================================
    console.log('\n--- Test 8: Cross-user chat ID access & unauthenticated checks ---');
    const stealGet = await fetch(`${baseUrl}/chats/${targetChatId}`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.strictEqual(stealGet.status, 404, 'GET other user chat must be rejected (404)');

    const stealRename = await fetch(`${baseUrl}/chats/${targetChatId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenB}` },
      body: JSON.stringify({ title: 'Hacked Title' }),
    });
    assert.strictEqual(stealRename.status, 404, 'PATCH other user chat must be rejected (404)');

    const stealDelete = await fetch(`${baseUrl}/chats/${targetChatId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.strictEqual(stealDelete.status, 404, 'DELETE other user chat must be rejected (404)');

    const stealPost = await fetch(`${baseUrl}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenB}` },
      body: JSON.stringify({ chatId: targetChatId, user_id: userAId, question: 'Inject into User A chat' }),
    });
    assert.strictEqual(stealPost.status, 404, 'POST into other user chatId must be rejected (404)');

    const unauthChats = await fetch(`${baseUrl}/chats`);
    assert.strictEqual(unauthChats.status, 401, 'Unauthenticated GET /chats must return 401');
    const unauthChatId = await fetch(`${baseUrl}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chatId: targetChatId, question: 'No auth' }),
    });
    assert.strictEqual(unauthChatId.status, 401, 'Unauthenticated POST /chat with chatId must return 401');
    console.log('✅ Test 8 PASSED: All cross-user and unauthenticated access vectors blocked.');

    // =========================================================================
    // TEST 9: Verify password recovery and session persistence / token refresh
    // =========================================================================
    console.log('\n--- Test 9: Password recovery & session persistence/refresh ---');
    const { data: recLink, error: recErr } = await supabase.auth.admin.generateLink({
      type: 'recovery',
      email: emailA,
    });
    if (recErr || !recLink.properties?.hashed_token) {
      throw new Error(`Failed generating recovery link: ${recErr?.message}`);
    }

    const recoveryClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: otpData, error: otpErr } = await recoveryClient.auth.verifyOtp({
      token_hash: recLink.properties.hashed_token,
      type: 'recovery',
    });
    if (otpErr || !otpData.session) {
      throw new Error(`Recovery token verification failed: ${otpErr?.message}`);
    }

    const { error: updErr } = await recoveryClient.auth.updateUser({ password: newPassA });
    if (updErr) throw new Error(`Password update failed: ${updErr.message}`);

    const { data: reLoginNewPass, error: newPassErr } = await clientA.auth.signInWithPassword({
      email: emailA,
      password: newPassA,
    });
    if (newPassErr || !reLoginNewPass.session) {
      throw new Error(`Login with updated password failed: ${newPassErr?.message}`);
    }
    const { data: refreshed, error: refreshErr } = await clientA.auth.refreshSession({
      refresh_token: reLoginNewPass.session.refresh_token,
    });
    if (refreshErr || !refreshed.session?.access_token) {
      throw new Error(`Token refresh failed: ${refreshErr?.message}`);
    }
    tokenA = refreshed.session.access_token;
    console.log('✅ Test 9 PASSED: Password recovery link, update, re-login, and token refresh verified.');

    // =========================================================================
    // TEST 10: Concurrent-user and API load tests
    // =========================================================================
    console.log('\n--- Test 10: Concurrent-user & API load test ---');
    const loadStart = Date.now();
    // 25 concurrent authenticated history/read requests across User A & User B
    const readTasks = Array.from({ length: 25 }, (_, i) => {
      const useA = i % 2 === 0;
      const tok = useA ? tokenA : tokenB;
      const url = useA && i % 4 === 0 ? `${baseUrl}/chats/${targetChatId}` : `${baseUrl}/chats`;
      return fetch(url, { headers: { Authorization: `Bearer ${tok}` } }).then(async (r) => ({
        status: r.status,
        ok: r.ok,
      }));
    });
    const readResults = await Promise.all(readTasks);
    const readElapsed = Date.now() - loadStart;
    const readFailures = readResults.filter((r) => !r.ok).length;
    console.log(`  • 25 concurrent auth DB reads completed in ${readElapsed}ms (failures: ${readFailures})`);
    assert.strictEqual(readFailures, 0, 'All 25 concurrent authenticated read requests must succeed');

    // 4 concurrent live Gemini RAG + DB persistence requests across User A & User B
    const aiStart = Date.now();
    const aiTasks = [
      fetch(`${baseUrl}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({ chatId: chatIdsA[1], question: 'Does this apply to individual borrowers?' }),
      }),
      fetch(`${baseUrl}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({ chatId: chatIdsA[2], question: 'Give one short example of collateral.' }),
      }),
      fetch(`${baseUrl}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenB}` },
        body: JSON.stringify({ question: 'What is SBI SimplyCLICK annual fee?' }),
      }),
      fetch(`${baseUrl}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenB}` },
        body: JSON.stringify({ question: 'What is a credit score?' }),
      }),
    ];
    const aiResponses = await Promise.all(aiTasks);
    const aiJsons = await Promise.all(aiResponses.map((r) => r.json() as Promise<any>));
    const aiElapsed = Date.now() - aiStart;
    aiResponses.forEach((r, idx) => {
      assert.strictEqual(r.status, 200, `Concurrent AI call #${idx + 1} failed: ${JSON.stringify(aiJsons[idx])}`);
      assert.ok(aiJsons[idx].answer?.length > 10, `Concurrent AI call #${idx + 1} returned empty answer`);
    });
    console.log(`  • 4 concurrent Gemini RAG + PostgreSQL persistence calls completed in ${aiElapsed}ms (0 failures)`);
    console.log('✅ Test 10 PASSED: Concurrent multi-user read & AI RAG persistence verified.');

    console.log('\n============================================================');
    console.log('🎉 ALL 10 MULTI-USER AUTH & PERSISTENT CHAT TESTS PASSED!');
    console.log('============================================================\n');
  } finally {
    // Cleanup synthetic test users & their chats/messages
    for (const uid of [userAId, userBId, userAUnconfirmedId]) {
      if (!uid) continue;
      await supabase.from('messages').delete().eq('user_id', uid);
      await supabase.from('chats').delete().eq('user_id', uid);
      await supabase.auth.admin.deleteUser(uid).catch(() => {});
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('\n❌ Multi-User Auth & Chat Suite Failed:', err);
    process.exit(1);
  });
