## BankIQ: Indian Banking Intelligence Platform

An enterprise-grade Banking Knowledge Assistant built with a **Retrieval-Augmented Generation (RAG)** architecture, **Google Gemini**, **Supabase pgvector (768d)**, **Node.js (TypeScript)**, and **React.js**.

BankIQ specializes in Indian credit cards, loan systems, reward structures, fees, interest rates, eligibility criteria, and financial regulations published by the Reserve Bank of India (RBI).

---

## Key Highlights

* **Verified Grounding (Zero Hallucinations):** BankIQ answers strictly from verified banking documents (MITC, tariff sheets, circulars). If verified data is not present in the vector store, the platform explicitly declines to guess.
* **True Hybrid Search (RRF):** Implements **Reciprocal Rank Fusion** combining dense semantic vector search (`text-embedding-004`, 768 dimensions) with sparse full-text keyword search (`to_tsvector` + `websearch_to_tsquery`) inside PostgreSQL.
* **Multilingual Processing:** Translates natural Hindi/Hinglish queries (e.g. *"Mujhe aisa card samjhao jisme travel rewards milte hain"*) into formal banking concepts before hybrid retrieval, then responds in the user's natural language style.
* **Deterministic Financial Reasoning:** Critical calculations (Loan EMI $E = \frac{P \cdot r \cdot (1+r)^n}{(1+r)^n - 1}$, Reward Point Cash Conversion, and APR) are computed by deterministic formula engines, eliminating LLM math hallucinations.
* **Source Attribution:** Every claim includes an source `[Bank, Product]`. Clicking any source in the UI opens the origin of knowledge.
* **Automated Scanned/Image PDF OCR Pipeline:** Uses **Tesseract.js** (WebAssembly) combined with PyMuPDF rasterization to automatically detect and extract text from scanned/image-only PDFs, ensuring zero upload errors even for non-digital banking circulars.
* **Deduplication & Versioning:** PDF ingestion computes SHA-256 checksums to prevent duplicate chunks, and tracks document versions and effective dates.

---

🛠️ Technology Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend** | React 18, Vite, TypeScript, TailwindCSS, Lucide Icons |
| **Backend** | Node.js 22+, Express, TypeScript, Multer |
| **Vector Database** | Supabase (PostgreSQL 15+ with `pgvector` & HNSW indexing) |
| **AI / LLM** | Google Gemini (`gemini-3.5-flash-lite`, `gemini-3.5-flash` with dynamic failover) |
| **Embeddings** | Google Gemini `gemini-embedding-001` (768-dimensional dense vectors) |
| **Document Processing** | `pdf-parse`, `tesseract.js` (Wasm OCR), PyMuPDF 2.2, Recursive Character Text Splitter |

---

## Architecture Pipeline

```
[ User Query ]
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

## Website Features

### 1. AI Banking Assistant
* Ask questions in English, Hindi, or Hinglish:
* Click on source to view detail and origin of knowledge.  

### 2. Credit Card Intelligence Explorer
* Search and filter verified Indian credit cards.
* Select up to 3 cards for an instant side-by-side comparison matrix of joining fees, spend waivers, foreign currency markups, lounge limits, and non-accrual exclusions.
* One-click "Ask BankIQ" prompt generation.

### 3. Loan Intelligence & EMI Calculator
* Interactive principal, interest rate, and tenure sliders.
* Real-time monthly EMI, total interest, and total payable calculation.
* 12-month amortization preview table.
* RBI regulatory guidance on floating rate loan prepayments and penal charges.

### 4. Document Analyzer & Ingestion Portal
* Upload official banking PDFs directly from the UI.
* Automated SHA-256 deduplication.
* Real-time ingestion stats: total pages, total chunks, Gemini 768d embedding generation, and pgvector storage.
