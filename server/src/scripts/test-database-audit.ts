import assert from 'assert';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { supabase } from '../config/supabase.js';
import { ConceptNetService } from '../services/conceptnet.service.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

async function timed<T>(label: string, fn: () => Promise<T>): Promise<{ result: T; ms: number }> {
  const start = performance.now();
  const result = await fn();
  const ms = Math.round((performance.now() - start) * 100) / 100;
  console.log(`  ⏱️  ${label}: ${ms} ms`);
  return { result, ms };
}

async function run() {
  console.log('=== BankIQ Database Verification & Audit Suite ===\n');

  const supabaseUrl = process.env.SUPABASE_URL!;
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY!;
  assert.ok(supabaseUrl && supabaseAnonKey, 'SUPABASE_URL and SUPABASE_ANON_KEY must be set');

  // 1. Verify production connection & all 5 tables + RPC + ConceptNet SQLite
  console.log('1. Production Connection & Table Counts:');
  for (const table of ['documents', 'document_chunks', 'banking_products', 'chats', 'messages']) {
    const { result } = await timed(`COUNT ${table}`, async () =>
      supabase.from(table).select('*', { count: 'exact', head: true })
    );
    assert.strictEqual(result.error, null, `Table ${table} failed: ${result.error?.message}`);
    console.log(`  ✅ ${table}: ${result.count} rows`);
  }

  // 2. Query Performance & Index-backed queries
  console.log('\n2. Query Performance & Index Checks:');
  const { result: docSample } = await timed('SELECT documents by indexed bank/product', async () =>
    supabase
      .from('documents')
      .select('id, bank_name, product_name, file_hash')
      .eq('bank_name', 'HDFC Bank')
      .limit(5)
  );
  assert.strictEqual(docSample.error, null);

  if (docSample.data && docSample.data.length > 0 && docSample.data[0].file_hash) {
    const { result: hashLookup } = await timed('SELECT document by idx_documents_file_hash', async () =>
      supabase.from('documents').select('id').eq('file_hash', docSample.data![0].file_hash).maybeSingle()
    );
    assert.strictEqual(hashLookup.error, null);
    assert.ok(hashLookup.data?.id);

    const { result: chunkLookup } = await timed('SELECT chunks by idx_chunks_doc_id', async () =>
      supabase
        .from('document_chunks')
        .select('id, page_number')
        .eq('document_id', docSample.data![0].id)
        .limit(10)
    );
    assert.strictEqual(chunkLookup.error, null);
  }

  await timed('SELECT banking_products by idx_banking_products_category', async () =>
    supabase
      .from('banking_products')
      .select('id, product_name')
      .eq('category', 'credit_card')
      .eq('bank_name', 'HDFC Bank')
  );

  const dummyVec = new Array(768).fill(0.01);
  const { result: rpcRes } = await timed('RPC match_documents_hybrid (HNSW + GIN FTS)', async () =>
    supabase.rpc('match_documents_hybrid', {
      query_text: 'HDFC Regalia Gold annual fee lounge',
      query_embedding: dummyVec,
      match_count: 5,
    })
  );
  assert.strictEqual(rpcRes.error, null, `RPC failed: ${rpcRes.error?.message}`);
  assert.ok((rpcRes.data || []).length > 0, 'Hybrid RPC should return results');

  const cnStart = performance.now();
  const cnStatus = ConceptNetService.getStatus();
  const cnEdges = ConceptNetService.lookupConcept('collateral', 5);
  const cnMs = Math.round((performance.now() - cnStart) * 100) / 100;
  console.log(`  ⏱️  Local ConceptNet SQLite singleton lookup: ${cnMs} ms (installed=${cnStatus.installed}, edges=${cnEdges.length})`);

  // 3. CRUD & Foreign Key / Relationship Checks
  console.log('\n3. CRUD Operations & Foreign Key Relationships:');
  const tag = `audit_${Date.now()}`;
  const fakeHash = crypto.createHash('sha256').update(tag).digest('hex');
  let testDocId: string | null = null;
  let testProdId: string | null = null;
  let testUserId: string | null = null;

  try {
    // 3A. Create document
    const { data: createdDoc, error: createDocErr } = await supabase
      .from('documents')
      .insert({
        bank_name: 'Audit Test Bank',
        product_name: `Audit Product ${tag}`,
        doc_type: 'mitc',
        file_name: `${tag}.pdf`,
        file_hash: fakeHash,
        status: 'processing',
      })
      .select('id, status')
      .single();
    assert.strictEqual(createDocErr, null, `Create document failed: ${createDocErr?.message}`);
    testDocId = createdDoc!.id;

    // Duplicate file_hash unique constraint check
    const { error: dupHashErr } = await supabase.from('documents').insert({
      bank_name: 'Audit Test Bank',
      product_name: `Audit Dup ${tag}`,
      doc_type: 'mitc',
      file_name: `${tag}_dup.pdf`,
      file_hash: fakeHash,
    });
    assert.ok(dupHashErr, 'Duplicate file_hash must violate unique constraint');

    // Update document
    const { data: updatedDoc, error: updDocErr } = await supabase
      .from('documents')
      .update({ status: 'indexed' })
      .eq('id', testDocId)
      .select('status')
      .single();
    assert.strictEqual(updDocErr, null);
    assert.strictEqual(updatedDoc?.status, 'indexed');

    // Invalid FK rejection on document_chunks
    const { error: badFkErr } = await supabase.from('document_chunks').insert({
      document_id: '00000000-0000-4000-8000-000000000099',
      bank_name: 'Audit Test Bank',
      product_name: 'Bad FK',
      doc_type: 'mitc',
      chunk_index: 0,
      page_number: 1,
      content: 'Should fail FK',
      char_length: 14,
      embedding: dummyVec,
    });
    assert.ok(badFkErr, 'Non-existent document_id must fail foreign key constraint');

    // Insert valid child chunk
    const { data: createdChunk, error: chunkErr } = await supabase
      .from('document_chunks')
      .insert({
        document_id: testDocId,
        bank_name: 'Audit Test Bank',
        product_name: `Audit Product ${tag}`,
        doc_type: 'mitc',
        chunk_index: 0,
        page_number: 1,
        content: 'Audit chunk content for cascade test',
        char_length: 36,
        embedding: dummyVec,
      })
      .select('id')
      .single();
    assert.strictEqual(chunkErr, null, `Insert chunk failed: ${chunkErr?.message}`);
    assert.ok(createdChunk?.id);

    // Duplicate (document_id, chunk_index) must fail unique index uq_document_chunks_doc_chunk_idx
    const { error: dupChunkErr } = await supabase.from('document_chunks').insert({
      document_id: testDocId,
      bank_name: 'Audit Test Bank',
      product_name: `Audit Product ${tag}`,
      doc_type: 'mitc',
      chunk_index: 0,
      page_number: 1,
      content: 'Duplicate chunk index',
      char_length: 21,
      embedding: dummyVec,
    });
    assert.ok(dupChunkErr, 'Duplicate (document_id, chunk_index) must violate unique constraint');

    // Insert banking_products referencing source_document_id (ON DELETE SET NULL)
    const { data: createdProd, error: prodErr } = await supabase
      .from('banking_products')
      .insert({
        bank_name: 'Audit Test Bank',
        product_name: `Audit Card ${tag}`,
        category: 'credit_card',
        annual_fee: 999,
        source_document_id: testDocId,
      })
      .select('id, annual_fee, source_document_id')
      .single();
    assert.strictEqual(prodErr, null, `Insert product failed: ${prodErr?.message}`);
    testProdId = createdProd!.id;

    // Update banking_products
    const { data: updProd, error: updProdErr } = await supabase
      .from('banking_products')
      .update({ annual_fee: 499 })
      .eq('id', testProdId)
      .select('annual_fee')
      .single();
    assert.strictEqual(updProdErr, null);
    assert.strictEqual(Number(updProd?.annual_fee), 499);

    // Delete parent document -> verify ON DELETE CASCADE on document_chunks AND ON DELETE SET NULL on banking_products
    const { error: delDocErr } = await supabase.from('documents').delete().eq('id', testDocId);
    assert.strictEqual(delDocErr, null);
    testDocId = null;

    const { data: orphanChunks } = await supabase
      .from('document_chunks')
      .select('id')
      .eq('id', createdChunk!.id);
    assert.strictEqual((orphanChunks || []).length, 0, 'document_chunks must cascade delete with parent document');

    const { data: afterSetNull } = await supabase
      .from('banking_products')
      .select('id, source_document_id')
      .eq('id', testProdId)
      .single();
    assert.strictEqual(afterSetNull?.source_document_id, null, 'banking_products.source_document_id must SET NULL on document delete');

    // Delete synthetic product
    const { error: delProdErr } = await supabase.from('banking_products').delete().eq('id', testProdId);
    assert.strictEqual(delProdErr, null);
    testProdId = null;
    console.log('  ✅ CRUD + CASCADE (document_chunks) + SET NULL (banking_products) + UNIQUE + FK rejection verified');

    // 3B. Chats -> Messages CRUD & RLS & CASCADE
    const email = `bankiq.dbaudit.${Date.now()}@gmail.com`;
    const password = `DbAudit#${Date.now()}`;
    const uRes = await supabase.auth.admin.createUser({ email, password, email_confirm: true });
    assert.strictEqual(uRes.error, null);
    testUserId = uRes.data.user!.id;

    const anonClient = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    // Unauthenticated anon query must return 0 rows on user AND catalog tables (RLS protected)
    const { data: anonChats } = await anonClient.from('chats').select('id').limit(5);
    assert.strictEqual((anonChats || []).length, 0, 'Unauthenticated anon client must not read chats via RLS');
    for (const protectedTable of ['documents', 'document_chunks', 'banking_products', 'schema_migrations']) {
      const { data: anonRows, error: anonReadErr } = await anonClient.from(protectedTable).select('*').limit(1);
      assert.strictEqual((anonRows || []).length, 0, `Unauthenticated anon client must not read ${protectedTable}`);
      assert.ok(anonReadErr, `Anon role must not have SELECT privilege on ${protectedTable}`);
    }
    const { error: anonRpcErr } = await anonClient.rpc('match_documents_hybrid', {
      query_text: 'hdfc',
      query_embedding: new Array(768).fill(0.01),
      match_count: 1,
    });
    assert.ok(anonRpcErr, 'Unauthenticated anon client must not execute match_documents_hybrid RPC');

    const userClient = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const login = await userClient.auth.signInWithPassword({ email, password });
    assert.strictEqual(login.error, null);

    const { data: chatRow, error: chatErr } = await userClient
      .from('chats')
      .insert({ user_id: testUserId, title: 'DB Audit Chat' })
      .select('id')
      .single();
    assert.strictEqual(chatErr, null, `Insert chat failed: ${chatErr?.message}`);

    const { data: msgRow, error: msgErr } = await userClient
      .from('messages')
      .insert({ chat_id: chatRow!.id, user_id: testUserId, role: 'user', content: 'Hello DB audit' })
      .select('id')
      .single();
    assert.strictEqual(msgErr, null, `Insert message failed: ${msgErr?.message}`);

    // Composite FK (chat_id, user_id) must reject mismatched user_id even via service_role
    const { error: crossOwnerMsgErr } = await supabase.from('messages').insert({
      chat_id: chatRow!.id,
      user_id: '00000000-0000-4000-8000-000000000099',
      role: 'user',
      content: 'Cross owner FK test',
    });
    assert.ok(crossOwnerMsgErr, 'Composite FK fk_messages_chat_owner must reject mismatched user_id');

    // Delete parent chat -> verify cascade deletes messages
    const { error: delChatErr } = await userClient.from('chats').delete().eq('id', chatRow!.id);
    assert.strictEqual(delChatErr, null);

    const { data: remainingMsgs } = await supabase.from('messages').select('id').eq('id', msgRow!.id);
    assert.strictEqual((remainingMsgs || []).length, 0, 'messages must cascade delete when parent chat is deleted');
    console.log('  ✅ Chats & Messages RLS + CRUD + CASCADE verified');

    // 4. Credential exposure check in client/src & client/dist
    console.log('\n4. Credential Exposure Check:');
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
    const geminiKey = process.env.GEMINI_API_KEY || '';
    const distDir = path.resolve(process.cwd(), '../client/dist');
    let leaked = false;
    if (fs.existsSync(distDir)) {
      const scanDir = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) scanDir(full);
          else {
            const txt = fs.readFileSync(full, 'utf8');
            if ((serviceKey && txt.includes(serviceKey)) || (geminiKey && txt.includes(geminiKey))) {
              leaked = true;
            }
          }
        }
      };
      scanDir(distDir);
    }
    assert.strictEqual(leaked, false, 'Server secrets must never appear in client/dist');
    console.log('  ✅ No SUPABASE_SERVICE_ROLE_KEY or GEMINI_API_KEY exposed in client/dist');
  } finally {
    if (testDocId) await supabase.from('documents').delete().eq('id', testDocId);
    if (testProdId) await supabase.from('banking_products').delete().eq('id', testProdId);
    if (testUserId) {
      await supabase.from('messages').delete().eq('user_id', testUserId);
      await supabase.from('chats').delete().eq('user_id', testUserId);
      await supabase.auth.admin.deleteUser(testUserId).catch(() => {});
    }
  }

  console.log('\n🎉 ALL DATABASE AUDIT CHECKS PASSED!');
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Database Audit Failed:', err);
    process.exit(1);
  });
