export type BankingDocType =
  | 'mitc'
  | 'terms_conditions'
  | 'fee_schedule'
  | 'policy'
  | 'brochure';

export type ProductCategory =
  | 'credit_card'
  | 'loan'
  | 'savings_account'
  | 'fixed_deposit'
  | 'general_policy';

export interface DocumentRecord {
  id: string;
  bank_name: string;
  product_name: string;
  doc_type: BankingDocType;
  source_url?: string;
  publication_date?: string;
  effective_date?: string;
  version?: string;
  file_name: string;
  file_size_bytes?: number;
  file_hash: string;
  total_pages: number;
  status: 'pending' | 'processing' | 'indexed' | 'failed';
  metadata?: Record<string, any>;
  created_at?: string;
  updated_at?: string;
}

export interface DocumentChunkRecord {
  id?: string;
  document_id: string;
  bank_name: string;
  product_name: string;
  doc_type: BankingDocType;
  chunk_index: number;
  page_number: number;
  section_title?: string;
  content: string;
  char_length: number;
  embedding?: number[];
  metadata?: Record<string, any>;
  created_at?: string;
}

export interface HybridSearchResult {
  id: string;
  document_id: string;
  bank_name: string;
  product_name: string;
  doc_type: BankingDocType;
  page_number: number;
  section_title: string | null;
  content: string;
  dense_rank: number | null;
  sparse_rank: number | null;
  similarity_score: number;
  hybrid_score: number;
  metadata: Record<string, any>;
}

export interface ParsedPage {
  pageNumber: number;
  text: string;
}

export interface ParsedPdfDocument {
  fileHash: string;
  fileName: string;
  fileSizeBytes: number;
  totalPages: number;
  pages: ParsedPage[];
  fullText: string;
}
