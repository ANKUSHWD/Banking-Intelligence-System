import { supabase } from '../config/supabase.js';
import { PdfParserService } from './pdf-parser.service.js';
import { RecursiveTextChunker } from './chunker.service.js';
import { EmbeddingService } from './embedding.service.js';
import { BankingDocType, ParsedPage } from '../types/index.js';

export interface IngestDocumentPayload {
  fileBuffer: Buffer;
  fileName: string;
  bankName: string;
  productName: string;
  docType: BankingDocType;
  publicationDate?: string;
  effectiveDate?: string;
  version?: string;
  sourceUrl?: string;
  chunkSize?: number;
  chunkOverlap?: number;
  extraMetadata?: Record<string, any>;
}

export interface IngestTextDocumentPayload {
  textContent: string;
  fileName: string;
  bankName: string;
  productName: string;
  docType: BankingDocType;
  publicationDate?: string;
  effectiveDate?: string;
  version?: string;
  sourceUrl?: string;
  chunkSize?: number;
  chunkOverlap?: number;
  extraMetadata?: Record<string, any>;
  pages?: ParsedPage[];
}

export interface IngestionResponse {
  success: boolean;
  message: string;
  documentId: string;
  bankName: string;
  productName: string;
  totalPages: number;
  totalChunks: number;
  fileHash: string;
  isDuplicate?: boolean;
}

function sanitizeForPostgres(text: string): string {
  // Remove NUL bytes and unpaired UTF-16 surrogates that cause Postgres "unsupported Unicode escape sequence"
  return text.replace(/\u0000/g, '').replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:[^\uD800-\uDBFF]|^)[\uDC00-\uDFFF]/g, (m) =>
    m.length === 2 ? m[0] : ''
  );
}

export class IngestionService {
  /**
   * Checks SHA-256 deduplication and persists pre-parsed pages into `documents` and `document_chunks`.
   */
  private static async persistDocumentPages(params: {
    fileHash: string;
    fileSizeBytes: number;
    fileName: string;
    bankName: string;
    productName: string;
    docType: BankingDocType;
    pages: ParsedPage[];
    totalPages: number;
    publicationDate?: string;
    effectiveDate?: string;
    version?: string;
    sourceUrl?: string;
    chunkSize?: number;
    chunkOverlap?: number;
    extraMetadata?: Record<string, any>;
  }): Promise<IngestionResponse> {
    const {
      fileHash,
      fileSizeBytes,
      fileName,
      bankName,
      productName,
      docType,
      pages,
      totalPages,
      publicationDate,
      effectiveDate,
      version = '1.0',
      sourceUrl,
      chunkSize = 1000,
      chunkOverlap = 200,
      extraMetadata = {},
    } = params;

    const { data: existingDoc, error: checkError } = await supabase
      .from('documents')
      .select('id, bank_name, product_name, total_pages, status')
      .eq('file_hash', fileHash)
      .maybeSingle();

    if (checkError) {
      console.error('[IngestionService] Error checking duplicate:', checkError.message);
    }

    if (existingDoc) {
      if (existingDoc.status === 'indexed') {
        const { count } = await supabase
          .from('document_chunks')
          .select('*', { count: 'exact', head: true })
          .eq('document_id', existingDoc.id);

        if (count && count > 0) {
          return {
            success: true,
            message: 'Document already indexed with identical SHA-256 hash.',
            documentId: existingDoc.id,
            bankName: existingDoc.bank_name,
            productName: existingDoc.product_name,
            totalPages: existingDoc.total_pages,
            totalChunks: count || 0,
            fileHash,
            isDuplicate: true,
          };
        }
      }

      const { error: cleanupChunksErr } = await supabase
        .from('document_chunks')
        .delete()
        .eq('document_id', existingDoc.id);
      if (cleanupChunksErr) {
        throw new Error(`Failed to clean up stale chunks for duplicate document: ${cleanupChunksErr.message}`);
      }
      const { error: cleanupDocErr } = await supabase
        .from('documents')
        .delete()
        .eq('id', existingDoc.id);
      if (cleanupDocErr) {
        throw new Error(`Failed to clean up stale duplicate document: ${cleanupDocErr.message}`);
      }
    }

    const { data: docRecord, error: insertDocError } = await supabase
      .from('documents')
      .insert({
        bank_name: bankName,
        product_name: productName,
        doc_type: docType,
        source_url: sourceUrl || null,
        publication_date: publicationDate || null,
        effective_date: effectiveDate || null,
        version,
        file_name: fileName,
        file_size_bytes: fileSizeBytes,
        file_hash: fileHash,
        total_pages: totalPages,
        status: 'processing',
        metadata: {
          chunkSize,
          chunkOverlap,
          ...extraMetadata,
        },
      })
      .select()
      .single();

    if (insertDocError || !docRecord) {
      // Handle concurrent duplicate file_hash race cleanly instead of throwing 500
      if (insertDocError?.code === '23505' || /duplicate key/i.test(insertDocError?.message || '')) {
        const { data: winner } = await supabase
          .from('documents')
          .select('id, bank_name, product_name, total_pages')
          .eq('file_hash', fileHash)
          .maybeSingle();
        if (winner) {
          const { count } = await supabase
            .from('document_chunks')
            .select('*', { count: 'exact', head: true })
            .eq('document_id', winner.id);
          return {
            success: true,
            message: 'Document already indexed with identical SHA-256 hash.',
            documentId: winner.id,
            bankName: winner.bank_name,
            productName: winner.product_name,
            totalPages: winner.total_pages,
            totalChunks: count || 0,
            fileHash,
            isDuplicate: true,
          };
        }
      }
      throw new Error(`Failed to insert document record: ${insertDocError?.message}`);
    }

    const documentId = docRecord.id;

    try {
      const generatedChunks = RecursiveTextChunker.chunkDocumentPages(pages, {
        chunkSize,
        chunkOverlap,
      });

      if (generatedChunks.length === 0) {
        throw new Error('Chunking produced zero chunks.');
      }

      console.log(
        `[IngestionService] Extracted ${generatedChunks.length} chunks from ${totalPages} page(s) for [${bankName}] ${productName}. Generating Gemini embeddings...`
      );

      const chunkTexts = generatedChunks.map((c) => sanitizeForPostgres(c.content));
      const embeddings = await EmbeddingService.batchEmbedChunks(chunkTexts, 20);

      const recordsToInsert = generatedChunks.map((chunk, idx) => ({
        document_id: documentId,
        bank_name: bankName,
        product_name: productName,
        doc_type: docType,
        chunk_index: chunk.chunkIndex,
        page_number: chunk.pageNumber,
        section_title: chunk.sectionTitle ? sanitizeForPostgres(chunk.sectionTitle) : null,
        content: chunkTexts[idx],
        char_length: chunkTexts[idx].length,
        embedding: embeddings[idx],
        metadata: {
          effectiveDate: effectiveDate || null,
          publicationDate: publicationDate || null,
          sourceUrl: sourceUrl || null,
          version,
          ...extraMetadata,
        },
      }));

      const BATCH_SIZE = 25;
      for (let i = 0; i < recordsToInsert.length; i += BATCH_SIZE) {
        const batch = recordsToInsert.slice(i, i + BATCH_SIZE);
        const { error: chunkInsertError } = await supabase
          .from('document_chunks')
          .insert(batch);

        if (chunkInsertError) {
          throw new Error(`Failed to insert chunks: ${chunkInsertError.message}`);
        }
      }

      const { error: indexedUpdateErr } = await supabase
        .from('documents')
        .update({ status: 'indexed', updated_at: new Date().toISOString() })
        .eq('id', documentId);
      if (indexedUpdateErr) {
        throw new Error(`Failed to finalize document index status: ${indexedUpdateErr.message}`);
      }

      return {
        success: true,
        message: 'Document successfully processed, embedded, and indexed into pgvector.',
        documentId,
        bankName,
        productName,
        totalPages,
        totalChunks: recordsToInsert.length,
        fileHash,
        isDuplicate: false,
      };
    } catch (processError: any) {
      await supabase
        .from('documents')
        .update({
          status: 'failed',
          metadata: { error: String(processError?.message || 'Processing failed').slice(0, 200) },
        })
        .eq('id', documentId);

      throw processError;
    }
  }

  /**
   * Ingests, processes, chunks, embeds, and indexes a banking PDF document
   */
  static async ingestDocument(payload: IngestDocumentPayload): Promise<IngestionResponse> {
    const fileHash = PdfParserService.computeHash(payload.fileBuffer);

    // Quick duplicate check before expensive PDF/OCR parsing
    const { data: existingDoc } = await supabase
      .from('documents')
      .select('id, bank_name, product_name, total_pages, status')
      .eq('file_hash', fileHash)
      .maybeSingle();

    if (existingDoc?.status === 'indexed') {
      const { count } = await supabase
        .from('document_chunks')
        .select('*', { count: 'exact', head: true })
        .eq('document_id', existingDoc.id);
      if (count && count > 0) {
        return {
          success: true,
          message: 'Document already indexed with identical SHA-256 hash.',
          documentId: existingDoc.id,
          bankName: existingDoc.bank_name,
          productName: existingDoc.product_name,
          totalPages: existingDoc.total_pages,
          totalChunks: count,
          fileHash,
          isDuplicate: true,
        };
      }
    }

    const parsedPdf = await PdfParserService.parsePdf(payload.fileBuffer, payload.fileName);
    if (parsedPdf.pages.length === 0) {
      throw new Error('PDF document contained no extractable text. Please ensure it is a digital PDF.');
    }

    return this.persistDocumentPages({
      ...payload,
      fileHash,
      fileSizeBytes: payload.fileBuffer.length,
      pages: parsedPdf.pages,
      totalPages: parsedPdf.totalPages,
    });
  }

  /**
   * Ingests cleaned Markdown or plain-text official banking documents into pgvector with rich chunk metadata.
   */
  static async ingestTextDocument(payload: IngestTextDocumentPayload): Promise<IngestionResponse> {
    const cleanText = payload.textContent.trim();
    if (cleanText.length < 60) {
      throw new Error(`Text document "${payload.fileName}" has too little content (${cleanText.length} chars).`);
    }

    const buffer = Buffer.from(cleanText, 'utf8');
    const fileHash = PdfParserService.computeHash(buffer);

    // Split long text into ~4000-char logical sections/pages unless explicit PDF page boundaries were supplied
    const pages: ParsedPage[] =
      payload.pages && payload.pages.length > 0
        ? payload.pages
        : (() => {
            const PAGE_SIZE = 4000;
            const splitPages: ParsedPage[] = [];
            for (let i = 0; i < cleanText.length; i += PAGE_SIZE) {
              splitPages.push({
                pageNumber: Math.floor(i / PAGE_SIZE) + 1,
                text: cleanText.slice(i, i + PAGE_SIZE),
              });
            }
            return splitPages;
          })();

    return this.persistDocumentPages({
      ...payload,
      fileHash,
      fileSizeBytes: buffer.length,
      pages,
      totalPages: pages.length,
    });
  }

  /**
   * Lists indexed documents with their chunk statistics
   */
  static async listDocuments(): Promise<any[]> {
    const { data: docs, error } = await supabase
      .from('documents')
      .select('id, bank_name, product_name, doc_type, total_pages, version, effective_date, status, created_at')
      .order('created_at', { ascending: false });

    if (error) {
      throw new Error(`Failed to list documents: ${error.message}`);
    }

    return docs || [];
  }

  /**
   * Retrieves single document metadata by ID
   */
  static async getDocument(id: string): Promise<any> {
    const { data: doc, error } = await supabase
      .from('documents')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to retrieve document: ${error.message}`);
    }
    if (!doc) {
      return null;
    }

    const { count } = await supabase
      .from('document_chunks')
      .select('*', { count: 'exact', head: true })
      .eq('document_id', id);

    return {
      ...doc,
      total_chunks: count || 0,
    };
  }

  /**
   * Retrieves chunk passages for a document (excluding raw vector for fast payload)
   */
  static async getDocumentChunks(documentId: string, limit = 50): Promise<any[]> {
    const { data: chunks, error } = await supabase
      .from('document_chunks')
      .select('id, document_id, bank_name, product_name, doc_type, chunk_index, page_number, section_title, content, char_length, created_at')
      .eq('document_id', documentId)
      .order('chunk_index', { ascending: true })
      .limit(limit);

    if (error) {
      throw new Error(`Failed to fetch document chunks: ${error.message}`);
    }

    return chunks || [];
  }

  /**
   * Deletes a document and cascades deletion of its vector chunks
   */
  static async deleteDocument(id: string): Promise<boolean> {
    // Delete chunks first in case cascade is not enabled on DB foreign key
    const { error: chunkErr } = await supabase
      .from('document_chunks')
      .delete()
      .eq('document_id', id);

    if (chunkErr) {
      throw new Error(`Failed to delete document chunks: ${chunkErr.message}`);
    }

    const { error } = await supabase
      .from('documents')
      .delete()
      .eq('id', id);

    if (error) {
      throw new Error(`Failed to delete document: ${error.message}`);
    }

    return true;
  }
}
