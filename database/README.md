# BankIQ Database Setup (Supabase pgvector)

This directory contains the production database schema for **BankIQ - Indian Banking Intelligence Platform**.

## 1. Quick Setup in Supabase

1. Open your [Supabase Dashboard](https://supabase.com/dashboard).
2. Go to **SQL Editor** in the left sidebar.
3. Click **New Query**.
4. Copy the entire contents of [`database/schema.sql`](file:///c:/Users/Abhishek%20Gangwar/Desktop/BankIQ/database/schema.sql).
5. Paste and click **Run**.

## 2. What this sets up

* **Extensions:**
  * `vector`: pgvector extension for similarity search.
  * `uuid-ossp`: For generating unique UUIDs.
* **Tables:**
  * `documents`: Stores original document records, versions, SHA-256 hashes (to prevent accidental duplicate ingestion), and bank/product metadata.
  * `document_chunks`: Stores chunked text passages, Gemini 768-dimensional embeddings (`vector(768)`), page numbers, and generated `tsvector` columns for full-text search.
  * `banking_products`: Structured catalog for Indian credit cards, loans, and banking policies (fees, reward rates, forex markups, lounge allowances).
* **Indexes:**
  * **HNSW Index** (`idx_document_chunks_embedding_hnsw`): Sub-millisecond vector similarity search using cosine distance (`vector_cosine_ops`).
  * **GIN Index** (`idx_document_chunks_fts`): Keyword search using Postgres full-text search.
* **Hybrid Search RPC:**
  * `match_documents_hybrid`: Stored procedure implementing **Reciprocal Rank Fusion (RRF)** to combine dense semantic embeddings with sparse keyword search into a single unified relevance score.

## 3. Verify Setup

Once you add your `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `SUPABASE_ANON_KEY` to `.env`:

```bash
cd server
npm run test:db
```

## 4. Connection Pooling & Security

* **Connection Pooling:** Backend queries use `@supabase/supabase-js` over HTTPS to Supabase PostgREST, which routes through Supabase's managed **Supavisor** Postgres connection pooler (transaction/session pooling) over Node's HTTP keep-alive pool. If a direct `DATABASE_URL` client (`pg`) is added later, use the Supabase Transaction Pooler (`port 6543`) with `?pgbouncer=true`.
* **Local SQLite:** `ConceptNetService` opens `server/data/conceptnet/conceptnet.db` once as a shared singleton connection.
* **Credentials & RLS:** `SUPABASE_SERVICE_ROLE_KEY` is server-only (never prefixed with `VITE_`). User conversation tables (`chats`, `messages`) enforce PostgreSQL Row Level Security (`auth.uid() = user_id`).

## 5. Backup & Recovery Strategy

* **Executable Snapshot Backup:** Run `npm run db:backup` (exports `documents`, `document_chunks` with 768d embeddings, and `banking_products` into `database/backups/` as JSON; `database/backups/` is gitignored).
* **Managed Backups (Supabase):** Enable automated daily backups (and Point-in-Time Recovery / PITR on Pro plans) in the Supabase Dashboard under **Database → Backups**.
* **Logical Exports (`pg_dump`):** Before schema changes or bulk re-ingestion, export `public` tables using the direct Postgres connection string from Supabase Dashboard:
  ```bash
  pg_dump "$SUPABASE_DIRECT_DB_URL" --schema=public --format=custom --file="bankiq_backup_$(date +%F).dump"
  ```
* **Migrations & Re-seeding Recovery:** Apply incremental SQL in [`database/migrations/`](file:///c:/Users/Abhishek%20Gangwar/Desktop/BankIQ/database/migrations/001_chats_rls_and_performance_indexes.sql) via Supabase SQL Editor. Knowledge can also be rebuilt deterministically from source PDFs via `database/schema.sql`, `npm run seed`, and `npm run ingest:kb`.
