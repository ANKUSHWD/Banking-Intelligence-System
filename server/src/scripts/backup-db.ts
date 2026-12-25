import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import dotenv from 'dotenv';
import { supabase } from '../config/supabase.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

const PAGE_SIZE = 500;

function parseArgs() {
  const args = process.argv.slice(2);
  const useGzip = args.includes('--gzip') || process.env.BACKUP_GZIP === 'true';
  const retainArg = args.find((a) => a.startsWith('--retain='));
  const retainCount = retainArg
    ? Math.max(1, Number(retainArg.split('=')[1]) || 7)
    : Math.max(1, Number(process.env.BACKUP_RETENTION_COUNT) || 7);
  return { useGzip, retainCount };
}

function pruneOldBackups(backupDir: string, retainCount: number) {
  const entries = fs
    .readdirSync(backupDir)
    .filter((name) => /^bankiq-backup-.*\.(json|json\.gz)$/.test(name))
    .sort()
    .reverse();

  for (const stale of entries.slice(retainCount)) {
    try {
      fs.unlinkSync(path.join(backupDir, stale));
      console.log(`   • Pruned old backup: ${stale}`);
    } catch {
      // Ignore prune failures on locked files
    }
  }
}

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
  const { useGzip, retainCount } = parseArgs();
  console.log(`💾 Starting BankIQ Supabase logical backup (${useGzip ? 'gzip' : 'json'}, retain ${retainCount})...`);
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
  const ext = useGzip ? 'json.gz' : 'json';
  const outPath = path.join(backupDir, `bankiq-backup-${stamp}.${ext}`);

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

  const jsonBuffer = Buffer.from(JSON.stringify(payload), 'utf8');
  if (useGzip) {
    fs.writeFileSync(outPath, zlib.gzipSync(jsonBuffer, { level: 6 }));
  } else {
    fs.writeFileSync(outPath, jsonBuffer);
  }
  const sizeMb = (fs.statSync(outPath).size / (1024 * 1024)).toFixed(2);
  console.log(`✅ Backup saved: ${outPath} (${sizeMb} MB)`);
  console.log(`   • documents: ${documents.length}`);
  console.log(`   • document_chunks: ${documentChunks.length}`);
  console.log(`   • banking_products: ${bankingProducts.length}`);
  pruneOldBackups(backupDir, retainCount);
}

runBackup()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Backup failed:', err);
    process.exit(1);
  });
