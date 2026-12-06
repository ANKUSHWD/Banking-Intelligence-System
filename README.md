# 🏛️ BankIQ: Indian Banking Intelligence Platform

An enterprise-grade Banking Knowledge Assistant built with a **Retrieval-Augmented Generation (RAG)** architecture, **Google Gemini**, **Supabase pgvector (768d)**, **Node.js (TypeScript)**, and **React.js**.

BankIQ specializes in Indian credit cards, loan systems, reward structures, fees, interest rates, eligibility criteria, and financial regulations published by the Reserve Bank of India (RBI).

---

## 🌟 Key Engineering Highlights

* **Verified Grounding (Zero Hallucinations):** BankIQ answers strictly from verified banking documents (MITC, tariff sheets, circulars). If verified data is not present in the vector store, the platform explicitly declines to guess.
* **True Hybrid Search (RRF):** Implements **Reciprocal Rank Fusion** combining dense semantic vector search (`text-embedding-004`, 768 dimensions) with sparse full-text keyword search (`to_tsvector` + `websearch_to_tsquery`) inside PostgreSQL.
* **Hinglish & Multilingual Processing:** Translates natural Hindi/Hinglish queries (e.g. *"Mujhe aisa card samjhao jisme travel rewards milte hain"*) into formal banking concepts before hybrid retrieval, then responds in the user's natural language style.
* **Deterministic Financial Reasoning:** Critical calculations (Loan EMI $E = \frac{P \cdot r \cdot (1+r)^n}{(1+r)^n - 1}$, Reward Point Cash Conversion, and APR) are computed by deterministic formula engines, eliminating LLM math hallucinations.
* **Source Attribution & Citation Inspector:** Every claim includes an explicit citation pill `[Bank, Product, Page N]`. Clicking any citation in the UI opens an inspection drawer showing the exact retrieved passage and page number.
* **Automated Scanned/Image PDF OCR Pipeline:** Uses **Tesseract.js** (WebAssembly) combined with PyMuPDF rasterization to automatically detect and extract text from scanned/image-only PDFs, ensuring zero upload errors even for non-digital banking circulars.
* **Deduplication & Versioning:** PDF ingestion computes SHA-256 checksums to prevent duplicate chunks, and tracks document versions and effective dates.

---

## 🛠️ Technology Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend** | React 18, Vite, TypeScript, TailwindCSS, Lucide Icons |
| **Backend** | Node.js 22+, Express, TypeScript, Multer |
| **Vector Database** | Supabase (PostgreSQL 15+ with `pgvector` & HNSW indexing) |
| **AI / LLM** | Google Gemini (`gemini-3.5-flash-lite`, `gemini-3.5-flash` with dynamic failover) |
| **Embeddings** | Google Gemini `gemini-embedding-001` (768-dimensional dense vectors) |
| **Document Processing** | `pdf-parse`, `tesseract.js` (Wasm OCR), PyMuPDF 2.2, Recursive Character Text Splitter |

---

## 🏗️ Architecture Pipeline

```
[ User Query (English / Hinglish) ]
                │
                ▼
[ Intent Parser & Query Reformulator (Gemini) ]
                │
       ┌────────┴────────┐
       ▼                 ▼
[ Dense Vector (768d) ]  [ Sparse Text Query ]
       │                 │
       └────────┬────────┘
                ▼
[ Supabase PostgreSQL Hybrid Search RPC ]
  - Dense Cosine Distance (HNSW index)
  - Full-Text Search (GIN index)
  - Reciprocal Rank Fusion (RRF)
                │
                ▼
[ Grounded Reasoning Engine (Gemini 1.5) ]
  - Anti-hallucination system prompt
  - Strict page & clause citations
  - Deterministic Math Tools (EMI, APR, Cashback)
                │
                ▼
[ React UI: Chat, Cards Matrix, EMI Visualizer, Citations ]
```

---

## 🚀 Quick Start Guide

### 1. Database Setup (Supabase pgvector)
1. Log into your [Supabase Dashboard](https://supabase.com/dashboard) and create or open a project.
2. Go to **SQL Editor** in the left sidebar.
3. Open [`database/schema.sql`](file:///c:/Users/Abhishek%20Gangwar/Desktop/BankIQ/database/schema.sql).
4. Copy its contents, paste into the Supabase SQL Editor, and click **Run**.
   * *This creates the `documents`, `document_chunks`, `banking_products` tables, HNSW vector index, GIN full-text index, and the `match_documents_hybrid` stored procedure.*

### 2. Configure Environment Variables
Copy `.env.example` to `.env` in the root folder:

```bash
cp .env.example .env
```

Add your real credentials:
```env
PORT=5000
GEMINI_API_KEY=AIzaSy...your_gemini_api_key...
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your_supabase_service_role_key
```

Verify your database connection:
```bash
npm run test:db
```

### 3. Ingest Real Indian Banking Documents
BankIQ comes with 4 verified official Indian banking documents in `data/sample_documents/`:
* `hdfc_regalia_gold_mitc.pdf` (HDFC Regalia Gold Most Important Terms & Conditions)
* `sbi_simplyclick_mitc.pdf` (SBI SimplyCLICK Schedule of Charges & 10X Rewards)
* `icici_amazon_pay_mitc.pdf` (ICICI Amazon Pay Lifetime Free & 5% Cashback MITC)
* `rbi_foreclosure_charges_circular.pdf` (RBI Floating Rate Loan Foreclosure Prohibition)

Run the automated ingestion pipeline to chunk, embed, and index them into Supabase pgvector:
```bash
npm run seed
```

### 4. Start the Application
Open two terminal windows:

**Terminal 1 (Backend API):**
```bash
npm run dev:server
# Running on http://localhost:5000
```

**Terminal 2 (React Frontend):**
```bash
npm run dev:client
# Running on http://localhost:3000
```

Open your browser at `http://localhost:3000`.

---

## 🖥️ Platform Interfaces

### 1. 🤖 AI Banking Assistant
Ask questions in English, Hindi, or Hinglish:
* *"Mujhe aisa credit card samjhao jisme online shopping aur travel rewards milte hain."*
* *"Compare HDFC Regalia Gold vs SBI SimplyCLICK annual fees & lounge access."*
* *"What are the RBI rules on foreclosure charges for floating rate home loans?"*
* *"Credit card reward points wallet reload ya rent payment par milenge kya?"*

Click any citation pill to view the exact verified passage and page number.

### 2. 💳 Credit Card Intelligence Explorer
* Search and filter verified Indian credit cards.
* Select up to 3 cards for an instant side-by-side comparison matrix of joining fees, spend waivers, foreign currency markups, lounge limits, and non-accrual exclusions.
* One-click "Ask BankIQ RAG" prompt generation.

### 3. 📊 Loan Intelligence & EMI Calculator
* Interactive principal, interest rate, and tenure sliders.
* Real-time monthly EMI, total interest, and total payable calculation.
* 12-month amortization preview table.
* RBI regulatory guidance on floating rate loan prepayments and penal charges.

### 4. 📁 Document Analyzer & Ingestion Portal
* Upload official banking PDFs directly from the UI.
* Automated SHA-256 deduplication.
* Real-time ingestion stats: total pages, total chunks, Gemini 768d embedding generation, and pgvector storage.
