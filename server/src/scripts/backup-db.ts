import fs from 'fs';
import path from 'path';
import { supabase } from '../config/supabase.js';

const PAGE_SIZE = 500;

async function fetchAllRows(table: string, selectColumns = '*'): Promise<any[]> {
  const rows: any[] = [];
  let from = 0;

  while (true) {
    const { data, error } = await supabase
      .from(table)
      .select(selectColumns)
      .order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);

    if (error) {
      throw new Error(`Failed backing up \`${table}\` at offset ${from}: ${error.message}`);
    }
    const batch = data || [];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return rows;
}

async function runBackup() {
  console.log('💾 Starting BankIQ Supabase logical backup...');
  const startedAt = new Date().toISOString();

  const [documents, documentChunks, bankingProducts] = await Promise.all([
    fetchAllRows('documents'),
    fetchAllRows(
      'document_chunks',
      'id, document_id, bank_name, product_name, doc_type, chunk_index, page_number, section_title, content, char_length, embedding, metadata, created_at'
    ),
    fetchAllRows('banking_products'),
  ]);

  const backupDir = path.resolve(process.cwd(), '../database/backups');
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = startedAt.replace(/[:.]/g, '-');
  const outPath = path.join(backupDir, `bankiq-backup-${stamp}.json`);

  const payload = {
    createdAt: startedAt,
    tables: {
      documents,
      document_chunks: documentChunks,
      banking_products: bankingProducts,
    },
    counts: {
      documents: documents.length,
      document_chunks: documentChunks.length,
      banking_products: bankingProducts.length,
    },
  };

  fs.writeFileSync(outPath, JSON.stringify(payload), 'utf8');
  const sizeMb = (fs.statSync(outPath).size / (1024 * 1024)).toFixed(2);
  console.log(`✅ Backup saved: ${outPath} (${sizeMb} MB)`);
  console.log(`   • documents: ${documents.length}`);
  console.log(`   • document_chunks: ${documentChunks.length}`);
  console.log(`   • banking_products: ${bankingProducts.length}`);
}

runBackup()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Backup failed:', err);
    process.exit(1);
  });
