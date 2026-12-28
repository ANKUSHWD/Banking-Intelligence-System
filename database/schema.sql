-- ==============================================================================
-- BankIQ: Indian Banking Intelligence Platform
-- PostgreSQL + pgvector Database Schema & Hybrid Search Function
-- Target Database: Supabase / PostgreSQL 15+
-- Embedding Model: Google Gemini text-embedding-004 (768 Dimensions)
-- ==============================================================================

-- 1. Enable required extensions
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- 2. Clean up existing tables if rebuilding (comment out if in production)
-- DROP TABLE IF EXISTS document_chunks CASCADE;
-- DROP TABLE IF EXISTS documents CASCADE;
-- DROP TABLE IF EXISTS banking_products CASCADE;

-- ==============================================================================
-- TABLE: documents
-- Tracks original uploaded official banking PDFs, versions, and source metadata
-- ==============================================================================
CREATE TABLE IF NOT EXISTS documents (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    bank_name VARCHAR(100) NOT NULL, -- e.g., 'HDFC Bank', 'State Bank of India', 'ICICI Bank'
    product_name VARCHAR(150) NOT NULL, -- e.g., 'Regalia Gold Credit Card', 'SBI SimplyCLICK', 'Home Loan'
    doc_type VARCHAR(50) NOT NULL, -- 'mitc', 'terms_conditions', 'fee_schedule', 'policy', 'brochure'
    source_url TEXT,
    publication_date DATE,
    effective_date DATE,
    version VARCHAR(20) DEFAULT '1.0',
    file_name TEXT NOT NULL,
    file_size_bytes BIGINT,
    file_hash VARCHAR(64) UNIQUE, -- SHA-256 hash to prevent duplicate document ingestion
    total_pages INT DEFAULT 1,
    status VARCHAR(30) DEFAULT 'pending', -- 'pending', 'processing', 'indexed', 'failed'
    metadata JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Index on bank and product for fast filtering
CREATE INDEX IF NOT EXISTS idx_documents_bank_product ON documents(bank_name, product_name);
CREATE INDEX IF NOT EXISTS idx_documents_file_hash ON documents(file_hash);
CREATE INDEX IF NOT EXISTS idx_documents_created_at ON documents(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_documents_bank_updated ON documents(bank_name, updated_at DESC);

-- ==============================================================================
-- TABLE: document_chunks
-- Stores split passages, Gemini embeddings (768d), full-text search tokens, and page refs
-- ==============================================================================
CREATE TABLE IF NOT EXISTS document_chunks (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    bank_name VARCHAR(100) NOT NULL,
    product_name VARCHAR(150) NOT NULL,
    doc_type VARCHAR(50) NOT NULL,
    chunk_index INT NOT NULL,
    page_number INT NOT NULL,
    section_title TEXT,
    content TEXT NOT NULL,
    char_length INT NOT NULL,
    -- Google Gemini text-embedding-004 generates 768-dimensional vectors
    embedding vector(768) NOT NULL,
    -- Full-text search vector for lexical/keyword retrieval
    fts_tokens tsvector GENERATED ALWAYS AS (
        to_tsvector('english', coalesce(bank_name, '') || ' ' || coalesce(product_name, '') || ' ' || coalesce(section_title, '') || ' ' || content)
    ) STORED,
    metadata JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- HNSW Vector Index for sub-millisecond approximate nearest neighbor cosine search
CREATE INDEX IF NOT EXISTS idx_document_chunks_embedding_hnsw 
ON document_chunks 
USING hnsw (embedding vector_cosine_ops)
WITH (m = 16, ef_construction = 64);

-- GIN Index for rapid full-text keyword search
CREATE INDEX IF NOT EXISTS idx_document_chunks_fts 
ON document_chunks 
USING gin(fts_tokens);

-- B-Tree & Trigram GIN indexes for fast metadata and ILIKE '%...%' filtering
CREATE INDEX IF NOT EXISTS idx_chunks_doc_id ON document_chunks(document_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_document_chunks_doc_chunk_idx ON document_chunks(document_id, chunk_index);
CREATE INDEX IF NOT EXISTS idx_document_chunks_doc_type ON document_chunks(doc_type);
CREATE INDEX IF NOT EXISTS idx_chunks_bank ON document_chunks(bank_name);
CREATE INDEX IF NOT EXISTS idx_chunks_product ON document_chunks(product_name);
CREATE INDEX IF NOT EXISTS idx_chunks_page ON document_chunks(page_number);
CREATE INDEX IF NOT EXISTS idx_chunks_bank_trgm ON document_chunks USING gin (bank_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_chunks_product_trgm ON document_chunks USING gin (product_name gin_trgm_ops);

-- ==============================================================================
-- TABLE: banking_products
-- Structured catalog for Indian banking products (cards, loans, deposits)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS banking_products (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    bank_name VARCHAR(100) NOT NULL,
    product_name VARCHAR(150) NOT NULL,
    category VARCHAR(50) NOT NULL, -- 'credit_card', 'loan', 'savings_account', 'fixed_deposit'
    sub_category VARCHAR(50), -- e.g., 'travel_credit_card', 'home_loan', 'personal_loan'
    annual_fee NUMERIC(10, 2) DEFAULT 0,
    fee_waiver_spend_annual NUMERIC(12, 2), -- e.g., Spend 3,00,000 for waiver
    interest_rate_min NUMERIC(5, 2), -- e.g., 8.50%
    interest_rate_max NUMERIC(5, 2), -- e.g., 14.50%
    forex_markup_percent NUMERIC(4, 2) DEFAULT 3.50,
    lounge_access_domestic_per_quarter INT DEFAULT 0,
    lounge_access_international_per_year INT DEFAULT 0,
    reward_rate_percentage NUMERIC(5, 2),
    min_income_annual NUMERIC(12, 2),
    key_features JSONB DEFAULT '[]'::jsonb,
    reward_structure JSONB DEFAULT '{}'::jsonb,
    fee_details JSONB DEFAULT '{}'::jsonb,
    eligibility_criteria JSONB DEFAULT '{}'::jsonb,
    exclusions JSONB DEFAULT '[]'::jsonb, -- e.g. ["Rent payments excluded from rewards", "Fuel surcharge 1% capped at 250"]
    source_document_id UUID REFERENCES documents(id) ON DELETE SET NULL,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(bank_name, product_name)
);

CREATE INDEX IF NOT EXISTS idx_banking_products_category ON banking_products(category, bank_name);
CREATE INDEX IF NOT EXISTS idx_banking_products_active ON banking_products(is_active, bank_name, product_name);
CREATE INDEX IF NOT EXISTS idx_banking_products_bank_trgm ON banking_products USING gin (bank_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_banking_products_source_doc ON banking_products(source_document_id) WHERE source_document_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_banking_products_bank_product_ci ON banking_products(lower(trim(bank_name)), lower(trim(product_name)));

-- ==============================================================================
-- FUNCTION: match_documents_hybrid
-- Implements Reciprocal Rank Fusion (RRF) combining:
-- 1) Semantic Dense Vector Cosine Similarity
-- 2) Full-Text Sparse BM25-style Keyword Match
-- ==============================================================================
CREATE OR REPLACE FUNCTION match_documents_hybrid(
    query_text TEXT,
    query_embedding vector(768),
    match_count INT DEFAULT 5,
    filter_bank TEXT DEFAULT NULL,
    filter_product TEXT DEFAULT NULL,
    filter_doc_type TEXT DEFAULT NULL,
    rrf_k INT DEFAULT 60
)
RETURNS TABLE (
    id UUID,
    document_id UUID,
    bank_name VARCHAR,
    product_name VARCHAR,
    doc_type VARCHAR,
    page_number INT,
    section_title TEXT,
    content TEXT,
    dense_rank BIGINT,
    sparse_rank BIGINT,
    similarity_score FLOAT,
    hybrid_score FLOAT,
    metadata JSONB
)
LANGUAGE plpgsql
AS $$
BEGIN
    RETURN QUERY
    WITH dense_search AS (
        SELECT 
            dc.id,
            ROW_NUMBER() OVER (ORDER BY dc.embedding <=> query_embedding) AS rank,
            1 - (dc.embedding <=> query_embedding) AS similarity
        FROM document_chunks dc
        WHERE 
            (filter_bank IS NULL OR dc.bank_name ILIKE ('%' || filter_bank || '%')) AND
            (filter_product IS NULL OR dc.product_name ILIKE ('%' || filter_product || '%')) AND
            (filter_doc_type IS NULL OR dc.doc_type = filter_doc_type)
        ORDER BY dc.embedding <=> query_embedding
        LIMIT match_count * 3
    ),
    sparse_search AS (
        SELECT 
            dc.id,
            ROW_NUMBER() OVER (ORDER BY ts_rank_cd(dc.fts_tokens, websearch_to_tsquery('english', query_text)) DESC) AS rank
        FROM document_chunks dc
        WHERE 
            dc.fts_tokens @@ websearch_to_tsquery('english', query_text) AND
            (filter_bank IS NULL OR dc.bank_name ILIKE ('%' || filter_bank || '%')) AND
            (filter_product IS NULL OR dc.product_name ILIKE ('%' || filter_product || '%')) AND
            (filter_doc_type IS NULL OR dc.doc_type = filter_doc_type)
        ORDER BY ts_rank_cd(dc.fts_tokens, websearch_to_tsquery('english', query_text)) DESC
        LIMIT match_count * 3
    ),
    combined_scores AS (
        SELECT
            coalesce(d.id, s.id) AS chunk_id,
            d.rank AS dense_rank,
            s.rank AS sparse_rank,
            coalesce(d.similarity, 0.0) AS similarity_score,
            (coalesce(1.0 / (rrf_k + d.rank), 0.0) + coalesce(1.0 / (rrf_k + s.rank), 0.0))::FLOAT AS rrf_score
        FROM dense_search d
        FULL OUTER JOIN sparse_search s ON d.id = s.id
    )
    SELECT
        dc.id,
        dc.document_id,
        dc.bank_name,
        dc.product_name,
        dc.doc_type,
        dc.page_number,
        dc.section_title,
        dc.content,
        cs.dense_rank,
        cs.sparse_rank,
        cs.similarity_score,
        cs.rrf_score AS hybrid_score,
        dc.metadata
    FROM combined_scores cs
    JOIN document_chunks dc ON dc.id = cs.chunk_id
    ORDER BY cs.rrf_score DESC
    LIMIT match_count;
END;
$$;

-- ==============================================================================
-- TABLES: chats & messages (Multi-user persistent conversations with RLS)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS chats (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT 'New Chat',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT uq_chats_id_user UNIQUE (id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_chats_user_updated ON chats(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS messages (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    chat_id UUID NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    metadata JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT fk_messages_chat_owner FOREIGN KEY (chat_id, user_id) REFERENCES chats(id, user_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_messages_chat_created ON messages(chat_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_messages_content_trgm ON messages USING gin (content gin_trgm_ops);

ALTER TABLE chats ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own chats" ON chats;
CREATE POLICY "Users can manage own chats"
    ON chats FOR ALL
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can manage own messages" ON messages;
CREATE POLICY "Users can manage own messages"
    ON messages FOR ALL
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

-- Protect global catalog & document tables from direct PostgREST access via anon/authenticated keys
ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE banking_products ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON FUNCTION match_documents_hybrid(TEXT, vector, INT, TEXT, TEXT, TEXT, INT)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION match_documents_hybrid(TEXT, vector, INT, TEXT, TEXT, TEXT, INT)
    TO service_role;

REVOKE ALL ON TABLE documents, document_chunks, banking_products FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE chats, messages FROM PUBLIC, anon;
REVOKE TRUNCATE, TRIGGER, REFERENCES ON TABLE chats, messages FROM authenticated;

-- ==============================================================================
-- TABLES: profiles & user_settings (User Account & Preferences with RLS)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name TEXT,
    avatar_url TEXT,
    phone_number TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_settings (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    default_response_language TEXT NOT NULL DEFAULT 'auto'
        CHECK (default_response_language IN ('auto', 'English', 'Hindi', 'Hinglish')),
    save_chat_history BOOLEAN NOT NULL DEFAULT TRUE,
    auto_generate_titles BOOLEAN NOT NULL DEFAULT TRUE,
    color_mode TEXT NOT NULL DEFAULT 'dark'
        CHECK (color_mode IN ('system', 'light', 'dark')),
    high_contrast_mode TEXT NOT NULL DEFAULT 'off'
        CHECK (high_contrast_mode IN ('system', 'on', 'off')),
    accent_preset TEXT NOT NULL DEFAULT 'default'
        CHECK (accent_preset IN ('default', 'sky', 'indigo', 'emerald', 'violet', 'rose', 'amber', 'teal', 'custom')),
    custom_accent_hex TEXT NOT NULL DEFAULT '#e11d48'
        CHECK (custom_accent_hex ~ '^#[0-9a-f]{6}$'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_settings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE profiles, user_settings FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE profiles, user_settings TO authenticated, service_role;
