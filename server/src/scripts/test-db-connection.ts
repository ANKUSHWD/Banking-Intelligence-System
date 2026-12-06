import { supabase } from '../config/supabase.js';
import { closePgPool, getPgPool } from '../config/postgres.js';

async function verifyDatabaseSetup() {
  console.log('🔍 Checking Supabase connection and schema...');

  const supabaseUrl = process.env.SUPABASE_URL;
  if (!supabaseUrl) {
    console.error('❌ Error: SUPABASE_URL is not defined in .env');
    process.exit(1);
  }

  let hasFailure = false;

  try {
    // 1. Check all 5 production tables
    const tables = ['documents', 'document_chunks', 'banking_products', 'chats', 'messages'];
    for (const table of tables) {
      const { error } = await supabase.from(table).select('id').limit(1);
      if (error) {
        console.error(`❌ Table \`${table}\` check failed:`, error.message);
        hasFailure = true;
      } else {
        console.log(`✅ Table \`${table}\` verified.`);
      }
    }

    if (hasFailure) {
      console.log('👉 Make sure you executed database/schema.sql in Supabase SQL Editor.');
      process.exit(1);
    }

    // 2. Test RPC match_documents_hybrid with dummy 768d vector
    const dummyVector = new Array(768).fill(0.01);
    const { data: rpcData, error: rpcError } = await supabase.rpc('match_documents_hybrid', {
      query_text: 'HDFC credit card reward points',
      query_embedding: dummyVector,
      match_count: 3,
    });

    if (rpcError) {
      console.error('❌ Hybrid Search RPC `match_documents_hybrid` failed:', rpcError.message);
      process.exit(1);
    }
    console.log('✅ Hybrid Search RPC `match_documents_hybrid` verified (Returned', rpcData?.length || 0, 'rows).');

    // 3. Verify direct pg.Pool connection when DATABASE_URL is configured
    if (process.env.DATABASE_URL?.trim()) {
      const pool = getPgPool();
      const { rows: extRows } = await pool.query<{ extname: string }>(
        `SELECT extname FROM pg_extension WHERE extname IN ('vector', 'pg_trgm') ORDER BY extname`
      );
      const { rows: idxRows } = await pool.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM pg_indexes WHERE schemaname = 'public'`
      );
      console.log(
        `✅ Direct Postgres Pool verified (extensions: ${extRows.map((r) => r.extname).join(', ')}; public indexes: ${idxRows[0]?.count || 0}).`
      );
    }

    console.log('\n🎉 ALL DATABASE CHECKS PASSED SUCCESSFULLY!');
  } catch (err: any) {
    console.error('❌ Unexpected connection error:', err.message);
    process.exit(1);
  } finally {
    await closePgPool();
  }
}

verifyDatabaseSetup();
