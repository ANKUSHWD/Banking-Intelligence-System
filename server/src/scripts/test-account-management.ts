import assert from 'assert';
import express from 'express';
import http from 'http';
import dotenv from 'dotenv';
import path from 'path';
import { createClient } from '@supabase/supabase-js';
import apiRoutes from '../routes/api.routes.js';
import { supabase } from '../config/supabase.js';
import { closePgPool } from '../config/postgres.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

const SUPABASE_URL = process.env.SUPABASE_URL!;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY!;

// Minimal valid 1x1 PNG binary
const VALID_PNG_BYTES = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);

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
  const emailA = `bankiq.acct.a.${ts}@example.com`;
  const passA = `BankIQ#AcctA1_${ts}`;
  const emailB = `bankiq.acct.b.${ts}@example.com`;
  const passB = `BankIQ#AcctB1_${ts}`;

  let userAId: string | null = null;
  let userBId: string | null = null;

  const clientA = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const clientB = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    console.log('\n=== BankIQ User Account Management E2E Verification ===');

    // 1. Unauthenticated access must be rejected with 401
    for (const [method, endpoint] of [
      ['GET', '/account'],
      ['PATCH', '/account/profile'],
      ['POST', '/account/avatar'],
      ['DELETE', '/account/avatar'],
      ['PATCH', '/account/settings'],
      ['POST', '/account/reauthenticate'],
      ['GET', '/account/export'],
      ['DELETE', '/chats'],
      ['DELETE', '/account'],
    ] as const) {
      const r = await fetch(`${baseUrl}${endpoint}`, { method });
      assert.strictEqual(r.status, 401, `Expected 401 for unauthenticated ${method} ${endpoint}, got ${r.status}`);
    }
    console.log('✅ 1. Unauthenticated account & chat-bulk routes rejected with 401.');

    // 2. Create User A and User B via Supabase Auth (triggers auto-provisioning)
    const { data: createdA, error: errA } = await supabase.auth.admin.createUser({
      email: emailA,
      password: passA,
      email_confirm: true,
      user_metadata: { full_name: 'Aarav Sharma' },
    });
    assert.ok(!errA && createdA.user, `Failed creating User A: ${errA?.message}`);
    userAId = createdA.user.id;

    const { data: createdB, error: errB } = await supabase.auth.admin.createUser({
      email: emailB,
      password: passB,
      email_confirm: true,
      user_metadata: { full_name: 'Priya Verma' },
    });
    assert.ok(!errB && createdB.user, `Failed creating User B: ${errB?.message}`);
    userBId = createdB.user.id;

    const { data: loginA, error: loginErrA } = await clientA.auth.signInWithPassword({
      email: emailA,
      password: passA,
    });
    assert.ok(!loginErrA && loginA.session, 'User A login failed');
    let tokenA = loginA.session.access_token;

    const { data: loginB, error: loginErrB } = await clientB.auth.signInWithPassword({
      email: emailB,
      password: passB,
    });
    assert.ok(!loginErrB && loginB.session, 'User B login failed');
    const tokenB = loginB.session.access_token;

    // 3. GET /api/account returns auto-provisioned profile, default settings, and authMeta
    const getAcctRes = await fetch(`${baseUrl}/account`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.strictEqual(getAcctRes.status, 200);
    const acctJson: any = await getAcctRes.json();
    assert.strictEqual(acctJson.profile.id, userAId);
    assert.strictEqual(acctJson.profile.full_name, 'Aarav Sharma');
    assert.strictEqual(acctJson.settings.default_response_language, 'auto');
    assert.strictEqual(acctJson.settings.save_chat_history, true);
    assert.strictEqual(acctJson.settings.auto_generate_titles, true);
    assert.strictEqual(acctJson.settings.color_mode, 'dark');
    assert.strictEqual(acctJson.settings.high_contrast_mode, 'off');
    assert.strictEqual(acctJson.settings.accent_preset, 'default');
    assert.strictEqual(acctJson.settings.custom_accent_hex, '#e11d48');
    assert.strictEqual(acctJson.authMeta.email, emailA);
    assert.strictEqual(acctJson.authMeta.emailVerified, true);
    assert.strictEqual(acctJson.authMeta.hasPasswordIdentity, true);
    console.log('✅ 2-3. Auto-provisioned profile, settings, and auth metadata verified.');

    // 4. Update profile (full_name + phone_number) + input validation
    const badProf = await fetch(`${baseUrl}/account/profile`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ full_name: 'A', phone_number: 'invalid!!' }),
    });
    assert.strictEqual(badProf.status, 400);

    const updProfRes = await fetch(`${baseUrl}/account/profile`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ full_name: 'Aarav R. Sharma', phone_number: '+91 98765 43210' }),
    });
    assert.strictEqual(updProfRes.status, 200);
    const updProfJson: any = await updProfRes.json();
    assert.strictEqual(updProfJson.profile.full_name, 'Aarav R. Sharma');
    assert.strictEqual(updProfJson.profile.phone_number, '+91 98765 43210');
    console.log('✅ 4. Profile update & input validation verified.');

    // 5. Avatar upload, spoof rejection, change, and remove via Supabase Storage
    const badForm = new FormData();
    badForm.append('avatar', new Blob([Buffer.from('<svg onload="alert(1)"></svg>')], { type: 'image/svg+xml' }), 'xss.svg');
    const badAvatarRes = await fetch(`${baseUrl}/account/avatar`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: badForm,
    });
    assert.strictEqual(badAvatarRes.status, 400, 'SVG avatar must be rejected');

    const spoofForm = new FormData();
    spoofForm.append('avatar', new Blob([Buffer.from('<?php echo 1; ?>')], { type: 'image/png' }), 'shell.php.png');
    const spoofAvatarRes = await fetch(`${baseUrl}/account/avatar`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: spoofForm,
    });
    assert.strictEqual(spoofAvatarRes.status, 400, 'Polyglot/spoofed PNG must be rejected');

    const oversizedBuffer = Buffer.concat([VALID_PNG_BYTES, Buffer.alloc(1024 * 1024 + 64)]);
    const bigForm = new FormData();
    bigForm.append('avatar', new Blob([oversizedBuffer], { type: 'image/png' }), 'too-big.png');
    const bigAvatarRes = await fetch(`${baseUrl}/account/avatar`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: bigForm,
    });
    assert.strictEqual(bigAvatarRes.status, 400, 'Avatars larger than 1 MB must be rejected');

    const uploadPng = async () => {
      const form = new FormData();
      form.append('avatar', new Blob([VALID_PNG_BYTES], { type: 'image/png' }), 'avatar.png');
      const r = await fetch(`${baseUrl}/account/avatar`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenA}` },
        body: form,
      });
      assert.strictEqual(r.status, 200, `Expected 200 on valid PNG upload, got ${r.status}`);
      return (await r.json()) as any;
    };

    const avatar1 = await uploadPng();
    assert.ok(avatar1.profile.avatar_url && avatar1.profile.avatar_url.includes('/avatars/'));
    const avatarFetch = await fetch(avatar1.profile.avatar_url);
    assert.strictEqual(avatarFetch.status, 200, 'Uploaded avatar public URL must be readable');

    const avatar2 = await uploadPng();
    assert.notStrictEqual(avatar2.profile.avatar_url, avatar1.profile.avatar_url);

    const { data: listedObjects } = await supabase.storage.from('avatars').list(userAId);
    const nonPlaceholder = (listedObjects || []).filter((o) => o.name !== '.emptyFolderPlaceholder');
    assert.strictEqual(nonPlaceholder.length, 1, 'Replacing avatar must clean up prior avatar object');

    const rmAvatarRes = await fetch(`${baseUrl}/account/avatar`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.strictEqual(rmAvatarRes.status, 200);
    const rmAvatarJson: any = await rmAvatarRes.json();
    assert.strictEqual(rmAvatarJson.profile.avatar_url, null);
    console.log('✅ 5. Supabase Storage avatar upload, magic-byte validation, replacement cleanup, and removal verified.');

    // 6. RLS isolation across User A and User B (tables + storage)
    const rlsClientB = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${tokenB}` } },
    });
    const { data: bReadsAProfile } = await rlsClientB.from('profiles').select('*').eq('id', userAId);
    const { data: bReadsASettings } = await rlsClientB.from('user_settings').select('*').eq('user_id', userAId);
    assert.strictEqual((bReadsAProfile || []).length, 0, 'RLS must block User B from reading User A profile');
    assert.strictEqual((bReadsASettings || []).length, 0, 'RLS must block User B from reading User A settings');

    const { error: bStorageWriteErr } = await rlsClientB.storage
      .from('avatars')
      .upload(`${userAId}/hijack.png`, VALID_PNG_BYTES, { contentType: 'image/png' });
    assert.ok(bStorageWriteErr, 'Storage RLS must block User B from uploading into User A folder');
    console.log('✅ 6. PostgreSQL & Storage RLS cross-user isolation verified.');

    // 7. Settings persistence across logout/login + validation
    const badLang = await fetch(`${baseUrl}/account/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ default_response_language: 'Klingon' }),
    });
    assert.strictEqual(badLang.status, 400);

    const badAppearance = await fetch(`${baseUrl}/account/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ color_mode: 'neon', custom_accent_hex: 'not-a-color' }),
    });
    assert.strictEqual(badAppearance.status, 400);

    const updSetRes = await fetch(`${baseUrl}/account/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        default_response_language: 'Hinglish',
        save_chat_history: false,
        auto_generate_titles: false,
        color_mode: 'system',
        high_contrast_mode: 'system',
        accent_preset: 'custom',
        custom_accent_hex: '#9333EA',
      }),
    });
    assert.strictEqual(updSetRes.status, 200);

    // Log out and back in
    await clientA.auth.signOut();
    const { data: reloginA } = await clientA.auth.signInWithPassword({ email: emailA, password: passA });
    assert.ok(reloginA.session?.access_token);
    tokenA = reloginA.session.access_token;

    const afterReloginAcct = await (await fetch(`${baseUrl}/account`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    })).json() as any;
    assert.strictEqual(afterReloginAcct.profile.full_name, 'Aarav R. Sharma');
    assert.strictEqual(afterReloginAcct.settings.default_response_language, 'Hinglish');
    assert.strictEqual(afterReloginAcct.settings.save_chat_history, false);
    assert.strictEqual(afterReloginAcct.settings.auto_generate_titles, false);
    assert.strictEqual(afterReloginAcct.settings.color_mode, 'system');
    assert.strictEqual(afterReloginAcct.settings.high_contrast_mode, 'system');
    assert.strictEqual(afterReloginAcct.settings.accent_preset, 'custom');
    assert.strictEqual(afterReloginAcct.settings.custom_accent_hex, '#9333ea');
    console.log('✅ 7. Settings & profile persistence across logout/re-login verified.');

    // 8. Reauthentication endpoint
    const badReauth = await fetch(`${baseUrl}/account/reauthenticate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ currentPassword: 'WrongPassword99!' }),
    });
    assert.strictEqual(badReauth.status, 401);

    const okReauth = await fetch(`${baseUrl}/account/reauthenticate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ currentPassword: passA }),
    });
    assert.strictEqual(okReauth.status, 200);
    console.log('✅ 8. Reauthentication verification passed.');

    // 9. Chat creation, profile update doesn't break ownership, export, single & bulk chat delete
    const chat1 = await (await fetch(`${baseUrl}/chats`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ title: 'Loan Query 1' }),
    })).json() as any;
    const chat2 = await (await fetch(`${baseUrl}/chats`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ title: 'Card Query 2' }),
    })).json() as any;
    assert.ok(chat1.chat?.id && chat2.chat?.id);

    const exportAcct = await (await fetch(`${baseUrl}/account/export?scope=account`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    })).json() as any;
    assert.strictEqual(exportAcct.profile.full_name, 'Aarav R. Sharma');
    assert.strictEqual(exportAcct.conversations, undefined);

    const exportChats = await (await fetch(`${baseUrl}/account/export?scope=chats`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    })).json() as any;
    assert.strictEqual(exportChats.conversations.length, 2);

    const delOneRes = await fetch(`${baseUrl}/chats/${chat1.chat.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.strictEqual(delOneRes.status, 200);

    const delAllRes = await fetch(`${baseUrl}/chats`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.strictEqual(delAllRes.status, 200);
    const delAllJson: any = await delAllRes.json();
    assert.strictEqual(delAllJson.deletedChats, 1);
    console.log('✅ 9. Export (account & chats) + single & bulk conversation deletion verified.');

    // 10. Permanent account deletion removes avatar storage, DB rows, and auth user
    await uploadPng();
    const delAcctOtherEmail = await fetch(`${baseUrl}/account`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        confirmation: 'DELETE',
        confirmationEmail: emailB,
        currentPassword: passA,
      }),
    });
    assert.strictEqual(delAcctOtherEmail.status, 400, 'Deleting with another user email must be rejected');

    const delAcctBadPw = await fetch(`${baseUrl}/account`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        confirmation: 'DELETE',
        confirmationEmail: emailA,
        currentPassword: 'WrongPassword1!',
      }),
    });
    assert.strictEqual(delAcctBadPw.status, 401);

    const delAcctOk = await fetch(`${baseUrl}/account`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        confirmation: 'DELETE',
        confirmationEmail: emailA,
        currentPassword: passA,
      }),
    });
    assert.strictEqual(delAcctOk.status, 200);

    const { data: lookupUserA } = await supabase.auth.admin.getUserById(userAId);
    assert.strictEqual(lookupUserA?.user ?? null, null, 'User A must be removed from auth.users');
    const { data: profA } = await supabase.from('profiles').select('id').eq('id', userAId);
    assert.strictEqual((profA || []).length, 0, 'User A profile must be deleted');
    const { data: setA } = await supabase.from('user_settings').select('user_id').eq('user_id', userAId);
    assert.strictEqual((setA || []).length, 0, 'User A settings must be deleted');
    const { data: leftAvatars } = await supabase.storage.from('avatars').list(userAId);
    const leftFiles = (leftAvatars || []).filter((o) => o.name !== '.emptyFolderPlaceholder');
    assert.strictEqual(leftFiles.length, 0, 'User A storage avatars must be deleted');
    userAId = null;
    console.log('✅ 10. Permanent account deletion (storage + DB + auth.users) verified.');

    console.log('\n🎉 ALL ACCOUNT MANAGEMENT E2E TESTS PASSED!');
  } finally {
    if (userAId) {
      await supabase.storage.from('avatars').list(userAId).then(async ({ data }) => {
        const paths = (data || []).map((o) => `${userAId}/${o.name}`);
        if (paths.length) await supabase.storage.from('avatars').remove(paths);
      }).catch(() => {});
      await supabase.auth.admin.deleteUser(userAId).catch(() => {});
    }
    if (userBId) {
      await supabase.auth.admin.deleteUser(userBId).catch(() => {});
    }
    server.close();
    await closePgPool().catch(() => {});
  }
}

runTests().catch((err) => {
  console.error('❌ Account management test failed:', err);
  process.exit(1);
});
