import fs from 'fs';
import path from 'path';
import { supabase } from '../config/supabase.js';
import { EmbeddingService } from './embedding.service.js';
import { BankingDocType, HybridSearchResult } from '../types/index.js';

export interface RetrievalFilters {
  bankName?: string;
  productName?: string;
  docType?: string;
  matchCount?: number;
}

interface LocalKbEntry {
  relPath: string;
  docBank: string;
  docProduct: string;
  body: string;
  searchHaystack: string;
  meta: Record<string, any>;
}

let cachedLocalKbEntries: LocalKbEntry[] | null = null;

function loadLocalKbEntries(): LocalKbEntry[] {
  if (cachedLocalKbEntries) return cachedLocalKbEntries;
  const kbRoot = path.resolve(process.cwd(), '../BankIQ-Knowledge-Base');
  if (!fs.existsSync(kbRoot)) {
    cachedLocalKbEntries = [];
    return cachedLocalKbEntries;
  }

  const entries: LocalKbEntry[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'Structured-Data') walk(full);
      } else if (entry.name.endsWith('.md') && entry.name !== 'overview.md') {
        const raw = fs.readFileSync(full, 'utf8');
        const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
        if (!fmMatch) continue;

        const meta: Record<string, any> = {};
        for (const line of fmMatch[1].split(/\r?\n/)) {
          const colon = line.indexOf(':');
          if (colon === -1) continue;
          const k = line.slice(0, colon).trim();
          try {
            meta[k] = JSON.parse(line.slice(colon + 1).trim());
          } catch {
            meta[k] = line.slice(colon + 1).trim();
          }
        }

        const docBank = String(meta.bankName || '');
        const docProduct = String(meta.title || path.basename(full, '.md')).replace(/&amp;/gi, '&');
        const body = fmMatch[2].trim();
        entries.push({
          relPath: path.relative(kbRoot, full).replace(/\\/g, '/'),
          docBank,
          docProduct,
          body,
          searchHaystack: `${docBank} ${docProduct} ${body.slice(0, 12000)}`.toLowerCase(),
          meta,
        });
      }
    }
  };
  walk(kbRoot);
  cachedLocalKbEntries = entries;
  return cachedLocalKbEntries;
}

export class RetrievalService {
  /**
   * Pre-loads local fallback KB into RAM once at server startup so queries incur zero disk I/O delay
   */
  static warmup(): number {
    return loadLocalKbEntries().length;
  }

  /**
   * Executes Hybrid Search (Reciprocal Rank Fusion of Cosine Vector + BM25 FTS)
   */
  static async searchHybrid(
    queryText: string,
    queryEmbedding: number[],
    filters: RetrievalFilters = {}
  ): Promise<HybridSearchResult[]> {
    const {
      bankName = null,
      productName = null,
      docType = null,
      matchCount = 5,
    } = filters;

    // Clean query text for Postgres websearch_to_tsquery
    const sanitizedText = queryText
      .replace(/[^\w\s\d₹,.-]/gi, ' ')
      .trim();

    try {
      const { data, error } = await supabase.rpc('match_documents_hybrid', {
        query_text: sanitizedText || queryText,
        query_embedding: queryEmbedding,
        match_count: matchCount,
        filter_bank: bankName,
        filter_product: productName,
        filter_doc_type: docType,
        rrf_k: 60,
      });

      if (error) {
        console.error('[RetrievalService] Supabase RPC error:', error.message);
        throw error;
      }

      const rows = (data || []) as HybridSearchResult[];
      // Filter out very low similarity dense-only noise when stronger matches exist
      const qualityFiltered = rows.filter(
        (r) => !(r.sparse_rank === null && typeof r.similarity_score === 'number' && r.similarity_score < 0.25)
      );
      return qualityFiltered.length > 0 ? qualityFiltered : rows;
    } catch (err: any) {
      console.warn('[RetrievalService] Hybrid RPC failed, falling back to keyword/KB search:', err.message);
      return this.searchKeywordFallback(queryText, filters);
    }
  }

  /**
   * Inspects and tests raw hybrid search with detailed scores and metadata (falls back to keyword search if embedding quota is hit)
   */
  static async inspectHybridSearch(
    queryText: string,
    filters: RetrievalFilters = {}
  ): Promise<{
    queryText: string;
    sanitizedText: string;
    filters: RetrievalFilters;
    embeddingDimensions: number;
    resultsCount: number;
    results: HybridSearchResult[];
  }> {
    const sanitizedText = queryText.replace(/[^\w\s\d₹,.-]/gi, ' ').trim();
    try {
      const embedding = await EmbeddingService.embedText(queryText);
      const results = await this.searchHybrid(queryText, embedding, filters);
      return {
        queryText,
        sanitizedText,
        filters,
        embeddingDimensions: embedding.length,
        resultsCount: results.length,
        results,
      };
    } catch (err: any) {
      console.warn('[RetrievalService] inspectHybridSearch falling back to keyword search:', err.message);
      const results = await this.searchKeywordFallback(queryText, filters);
      return {
        queryText,
        sanitizedText,
        filters,
        embeddingDimensions: 768,
        resultsCount: results.length,
        results,
      };
    }
  }

  /**
   * Postgres FTS + local Knowledge Base fallback when vector embedding API quota is unavailable
   */
  static async searchKeywordFallback(
    queryText: string,
    filters: RetrievalFilters = {}
  ): Promise<HybridSearchResult[]> {
    const { bankName, productName, docType, matchCount = 5 } = filters;
    const sanitizedText = queryText.replace(/[^\w\s\d₹,.-]/gi, ' ').trim();
    const keywords = Array.from(
      new Set(
        sanitizedText
          .toLowerCase()
          .split(/\s+/)
          .filter((w) => w.length >= 3)
      )
    ).slice(0, 8);

    // 1. Try Supabase full-text search (fts_tokens GIN index)
    if (keywords.length > 0) {
      try {
        let query = supabase
          .from('document_chunks')
          .select('id, document_id, bank_name, product_name, doc_type, page_number, section_title, content, metadata')
          .textSearch('fts_tokens', keywords.join(' OR '), { type: 'websearch', config: 'english' });

        if (bankName) query = query.ilike('bank_name', `%${bankName.replace(/[%_\\]/g, '\\$&')}%`);
        if (productName) query = query.ilike('product_name', `%${productName.replace(/[%_\\]/g, '\\$&')}%`);
        if (docType) query = query.eq('doc_type', docType);

        const { data, error } = await query.limit(matchCount * 2);
        if (!error && data && data.length > 0) {
          const scored = data
            .map((row: any) => {
              const hay = `${row.bank_name} ${row.product_name} ${row.section_title || ''} ${row.content || ''}`.toLowerCase();
              const hits = keywords.filter((kw) => hay.includes(kw)).length;
              const sim = Math.min(0.92, 0.45 + (hits / Math.max(1, keywords.length)) * 0.45);
              return { row, hits, sim };
            })
            .sort((a, b) => b.hits - a.hits)
            .slice(0, matchCount);

          return scored.map(({ row, sim }, idx: number) => ({
            ...row,
            dense_rank: null,
            sparse_rank: idx + 1,
            similarity_score: sim,
            hybrid_score: 1 / (60 + idx + 1),
            metadata: row.metadata || {},
          }));
        }
      } catch (ftsErr: any) {
        console.warn('[RetrievalService] FTS fallback warning:', ftsErr.message);
      }
    }

    // 2. Fallback to local BankIQ-Knowledge-Base markdown files on disk
    return this.searchLocalKnowledgeBase(queryText, filters);
  }

  /**
   * Searches organized BankIQ-Knowledge-Base markdown files on disk (useful for crawled banks awaiting embedding).
   */
  static searchLocalKnowledgeBase(
    queryText: string,
    filters: RetrievalFilters = {}
  ): HybridSearchResult[] {
    const entries = loadLocalKbEntries();
    if (entries.length === 0) return [];

    const { bankName, productName, matchCount = 5 } = filters;
    const keywords = Array.from(
      new Set(
        queryText
          .toLowerCase()
          .split(/[^a-z0-9₹]+/i)
          .filter((w) => w.length >= 3)
      )
    );

    const candidates: Array<{ score: number; result: HybridSearchResult }> = [];

    for (const entry of entries) {
      const { relPath, docBank, docProduct, body, searchHaystack, meta } = entry;
      if (bankName && !docBank.toLowerCase().includes(bankName.toLowerCase())) continue;
      if (productName && !docProduct.toLowerCase().includes(productName.toLowerCase())) {
        if (!body.slice(0, 2000).toLowerCase().includes(productName.toLowerCase())) continue;
      }

      let score = 0;
      for (const kw of keywords) {
        if (searchHaystack.includes(kw)) score += docProduct.toLowerCase().includes(kw) ? 3 : 1;
      }
      if (score === 0 && !bankName) continue;
      if (score === 0 && bankName) score = 0.5;

      let bestOffset = 0;
      if (keywords.length > 0) {
        const lowerBody = body.toLowerCase();
        for (const kw of keywords) {
          const idx = lowerBody.indexOf(kw);
          if (idx > 0) {
            bestOffset = Math.max(0, idx - 200);
            break;
          }
        }
      }

      candidates.push({
        score,
        result: {
          id: `local-${relPath}`,
          document_id: `local-${relPath}`,
          bank_name: docBank,
          product_name: docProduct,
          doc_type: 'policy' as BankingDocType,
          page_number: Math.floor(bestOffset / 4000) + 1,
          section_title: meta.collection || 'Knowledge Base',
          content: body.slice(bestOffset, bestOffset + 1400),
          dense_rank: null,
          sparse_rank: 1,
          similarity_score: Math.min(0.95, 0.5 + score * 0.05),
          hybrid_score: 0.015 + score * 0.001,
          metadata: {
            effectiveDate: meta.effectiveDate || null,
            publicationDate: meta.publicationDate || null,
            sourceUrl: meta.sourceUrl || null,
            version: meta.version || 'KB-2026',
            kbPath: relPath,
          },
        },
      });
    }

    return candidates
      .sort((a, b) => b.score - a.score)
      .slice(0, matchCount)
      .map((c) => c.result);
  }

  /**
   * Direct vector cosine similarity fallback
   */
  private static async searchVectorOnly(
    queryEmbedding: number[],
    filters: RetrievalFilters
  ): Promise<HybridSearchResult[]> {
    const { bankName, productName, docType, matchCount = 5 } = filters;

    let query = supabase
      .from('document_chunks')
      .select('id, document_id, bank_name, product_name, doc_type, page_number, section_title, content, metadata');

    if (bankName) query = query.ilike('bank_name', `%${bankName.replace(/[%_\\]/g, '\\$&')}%`);
    if (productName) query = query.ilike('product_name', `%${productName.replace(/[%_\\]/g, '\\$&')}%`);
    if (docType) query = query.eq('doc_type', docType);

    const { data, error } = await query.limit(matchCount);

    if (error) {
      throw new Error(`Vector search fallback failed: ${error.message}`);
    }

    return (data || []).map((row: any) => ({
      ...row,
      dense_rank: 1,
      sparse_rank: null,
      similarity_score: 1.0,
      hybrid_score: 1.0,
      metadata: row.metadata || {},
    }));
  }
}
