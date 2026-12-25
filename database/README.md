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


