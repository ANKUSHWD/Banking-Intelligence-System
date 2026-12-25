import React, { useState, useEffect } from 'react';
import { UploadCloud, FileText, CheckCircle2, AlertCircle, Database, RefreshCw, Layers, Eye, Trash2, Search, Sparkles, ChevronLeft, ChevronRight } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext.js';
import { formatApiError, isNetworkError, safeReadJson } from '../lib/http.js';

interface IndexedDoc {
  id: string;
  bank_name: string;
  product_name: string;
  doc_type: string;
  total_pages: number;
  version: string;
  effective_date: string | null;
  status: string;
  created_at: string;
}

export const DocumentAnalyzer: React.FC = () => {
  const { getAccessToken } = useAuth();
  const [file, setFile] = useState<File | null>(null);
  const [bankName, setBankName] = useState('HDFC Bank');
  const [productName, setProductName] = useState('Regalia Gold Credit Card');
  const [docType, setDocType] = useState('mitc');
  const [effectiveDate, setEffectiveDate] = useState('2024-04-01');
  const version = '1.0';

  const [uploading, setUploading] = useState(false);
  const [ingestStatus, setIngestStatus] = useState<any | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [documents, setDocuments] = useState<IndexedDoc[]>([]);
  const [loadingDocs, setLoadingDocs] = useState(true);
  const [docsError, setDocsError] = useState<string | null>(null);
  const [docPage, setDocPage] = useState(1);
  const DOCS_PER_PAGE = 12;

  // Chunk Inspection Modal State
  const [selectedDocForChunks, setSelectedDocForChunks] = useState<IndexedDoc | null>(null);
  const [chunks, setChunks] = useState<any[]>([]);
  const [loadingChunks, setLoadingChunks] = useState(false);
  const [chunksError, setChunksError] = useState<string | null>(null);

  // Hybrid Search Inspector State
  const [searchQuery, setSearchQuery] = useState('foreclosure charges floating rate loan');
  const [inspectingSearch, setInspectingSearch] = useState(false);
  const [searchInspectionResult, setSearchInspectionResult] = useState<any | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);

  const fetchDocuments = async () => {
    setLoadingDocs(true);
    setDocsError(null);
    try {
      const token = await getAccessToken();
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch('/api/documents', { headers });
      const data = await safeReadJson<{ documents?: IndexedDoc[]; error?: string }>(res);
      if (!res.ok) {
        throw new Error(formatApiError(res, data, 'Could not load indexed banking documents.'));
      }
      setDocuments(Array.isArray(data?.documents) ? data.documents : []);
    } catch (err: any) {
      setDocsError(
        isNetworkError(err)
          ? 'You appear to be offline. Unable to load indexed banking documents.'
          : err?.message || 'Could not load indexed banking documents.'
      );
    } finally {
      setLoadingDocs(false);
    }
  };

  useEffect(() => {
    fetchDocuments();
  }, []);

  useEffect(() => {
    if (!selectedDocForChunks) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedDocForChunks(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedDocForChunks]);

  const handleInspectChunks = async (doc: IndexedDoc) => {
    setSelectedDocForChunks(doc);
    setLoadingChunks(true);
    setChunksError(null);
    setChunks([]);
    try {
      const token = await getAccessToken();
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`/api/documents/${doc.id}/chunks?limit=50`, { headers });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.error || 'Failed to load chunk passages.');
      }
      const data = await res.json();
      setChunks(data.chunks || []);
    } catch (err: any) {
      setChunksError(err?.message || 'Failed to load chunk passages.');
    } finally {
      setLoadingChunks(false);
    }
  };

  const handleDeleteDocument = async (id: string, name: string) => {
    if (!confirm(`Are you sure you want to delete "${name}" and all its vector embeddings from pgvector?`)) {
      return;
    }
    setDocsError(null);
    try {
      const token = await getAccessToken();
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await fetch(`/api/documents/${id}`, {
        method: 'DELETE',
        headers,
      });
      if (res.ok) {
        fetchDocuments();
      } else {
        const data = await res.json().catch(() => ({}));
        setDocsError(data?.error || 'Failed to delete document.');
      }
    } catch {
      setDocsError('Failed to delete document. Please retry.');
    }
  };

  const handleRunSearchInspection = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchError('Please enter a banking query to inspect hybrid search.');
      return;
    }
    setSearchError(null);
    setInspectingSearch(true);
    try {
      const token = await getAccessToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch('/api/search/inspect', {
        method: 'POST',
        headers,
        body: JSON.stringify({ query: trimmed, matchCount: 4 }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Failed to inspect hybrid search.');
      }
      setSearchInspectionResult(data);
    } catch (err: any) {
      setSearchError(err?.message || 'Search inspection failed.');
    } finally {
      setInspectingSearch(false);
    }
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setIngestStatus(null);

    if (!file) {
      setErrorMsg('Please select a PDF file to upload.');
      return;
    }
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      setErrorMsg('Only PDF files (.pdf) are supported for document ingestion.');
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setErrorMsg('Selected PDF exceeds the 25MB maximum upload limit.');
      return;
    }
    if (!bankName.trim() || !productName.trim()) {
      setErrorMsg('Both Bank Name and Product / Circular Name are required.');
      return;
    }
    if (effectiveDate && !/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) {
      setErrorMsg('Effective Date must be a valid YYYY-MM-DD date.');
      return;
    }

    setUploading(true);

    const formData = new FormData();
    formData.append('document', file);
    formData.append('bankName', bankName);
    formData.append('productName', productName);
    formData.append('docType', docType);
    formData.append('effectiveDate', effectiveDate);
    formData.append('version', version);

    try {
      const token = await getAccessToken();
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;

      const response = await fetch('/api/ingest', {
        method: 'POST',
        headers,
        body: formData,
      });

      const data = await safeReadJson(response);
      if (!response.ok) {
        throw new Error(formatApiError(response, data, 'Document ingestion failed.'));
      }
      if (!data) {
        throw new Error('The server returned an empty ingestion response.');
      }

      setIngestStatus(data);
      setFile(null);
      fetchDocuments();
    } catch (err: any) {
      setErrorMsg(
        isNetworkError(err)
          ? 'You appear to be offline. Check your internet connection before uploading.'
          : err?.message || 'An error occurred during ingestion.'
      );
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 py-6 space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight flex items-center space-x-2">
          <Database className="w-6 h-6 text-sky-500 dark:text-sky-400" />
          <span>Banking Document Intelligence & Ingestion Portal</span>
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Upload official banking PDFs (MITC, fee schedules, policy circulars) for automated recursive text chunking, Gemini 768d vector embeddings, and pgvector storage.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Upload Form (6 Cols) */}
        <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white flex items-center space-x-2">
            <UploadCloud className="w-5 h-5 text-sky-500 dark:text-sky-400" />
            <span>Ingest Official Banking Document</span>
          </h2>

          <form onSubmit={handleUpload} className="space-y-4 text-xs">
            {/* File Dropzone */}
            <div className="border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-sky-500 rounded-2xl p-6 text-center transition-colors">
              <input
                type="file"
                accept=".pdf"
                id="pdf-upload"
                onChange={(e) => setFile(e.target.files?.[0] || null)}
                className="hidden"
              />
              <label htmlFor="pdf-upload" className="cursor-pointer space-y-2 block">
                <FileText className="w-10 h-10 text-slate-400 dark:text-slate-500 mx-auto" />
                <div className="text-slate-700 dark:text-slate-300 font-medium">
                  {file ? (
                    <span className="text-sky-600 dark:text-sky-400 font-semibold">{file.name} ({(file.size / 1024).toFixed(1)} KB)</span>
                  ) : (
                    <span>Click or drag and drop official banking PDF here</span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Supports PDF format up to 25MB (Digital searchable & Scanned Image PDFs via automated Tesseract OCR)</p>
              </label>
            </div>

            {/* Metadata Fields */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="doc-bank-name" className="text-slate-700 dark:text-slate-300 font-medium block mb-1">Bank Name</label>
                <select
                  id="doc-bank-name"
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-800 dark:text-slate-200 focus:border-sky-500"
                >
                  <option value="HDFC Bank">HDFC Bank</option>
                  <option value="State Bank of India">State Bank of India (SBI)</option>
                  <option value="ICICI Bank">ICICI Bank</option>
                  <option value="Axis Bank">Axis Bank</option>
                  <option value="Reserve Bank of India">Reserve Bank of India (RBI)</option>
                </select>
              </div>

              <div>
                <label htmlFor="doc-product-name" className="text-slate-700 dark:text-slate-300 font-medium block mb-1">Product / Circular Name</label>
                <input
                  id="doc-product-name"
                  type="text"
                  value={productName}
                  onChange={(e) => setProductName(e.target.value)}
                  placeholder="e.g. Regalia Gold Credit Card"
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-800 dark:text-slate-200 focus:border-sky-500"
                  required
                />
              </div>

              <div>
                <label htmlFor="doc-type" className="text-slate-700 dark:text-slate-300 font-medium block mb-1">Document Type</label>
                <select
                  id="doc-type"
                  value={docType}
                  onChange={(e) => setDocType(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-800 dark:text-slate-200 focus:border-sky-500"
                >
                  <option value="mitc">Most Important Terms & Conditions (MITC)</option>
                  <option value="fee_schedule">Schedule of Charges & Tariff</option>
                  <option value="policy">RBI Circular / Banking Policy</option>
                  <option value="brochure">Product Features & Brochure</option>
                  <option value="terms_conditions">General Terms & Conditions</option>
                </select>
              </div>

              <div>
                <label htmlFor="doc-effective-date" className="text-slate-700 dark:text-slate-300 font-medium block mb-1">Effective Date</label>
                <input
                  id="doc-effective-date"
                  type="date"
                  value={effectiveDate}
                  onChange={(e) => setEffectiveDate(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-slate-800 dark:text-slate-200 focus:border-sky-500"
                />
              </div>
            </div>

            {/* Ingestion Submit Button */}
            <button
              type="submit"
              disabled={uploading}
              className="w-full py-3 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:bg-slate-100 dark:disabled:bg-slate-800 disabled:text-slate-400 dark:disabled:text-slate-600 text-white font-medium transition-all shadow-lg shadow-sky-500/20 flex items-center justify-center space-x-2 text-sm cursor-pointer"
            >
              {uploading ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Processing & Generating Embeddings...</span>
                </>
              ) : (
                <>
                  <UploadCloud className="w-4 h-4" />
                  <span>Process & Index Document</span>
                </>
              )}
            </button>
          </form>

          {/* Success Banner */}
          {ingestStatus && (
            <div role="status" aria-live="polite" className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/20 text-emerald-700 dark:text-emerald-400 text-xs space-y-2">
              <div className="flex items-center space-x-1.5 font-semibold">
                <CheckCircle2 className="w-4 h-4" />
                <span>{ingestStatus.message}</span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-slate-600 dark:text-slate-300 font-mono text-[11px] pt-1">
                <div>Pages: {ingestStatus.totalPages}</div>
                <div>Chunks: {ingestStatus.totalChunks}</div>
                <div>Deduplicated: {ingestStatus.isDuplicate ? 'Yes' : 'No'}</div>
              </div>
            </div>
          )}

          {/* Error Banner */}
          {errorMsg && (
            <div role="alert" className="p-4 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/20 text-red-700 dark:text-red-400 text-xs flex items-center space-x-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        {/* Ingestion Pipeline Explainer (6 Cols) */}
        <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 flex flex-col justify-between space-y-4 shadow-sm">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">How BankIQ Ingestion Works</h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">Multi-stage document extraction, deduplication, and vectorization pipeline:</p>

            <div className="mt-4 space-y-3 text-xs">
              <div className="flex items-start space-x-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800/80">
                <div className="w-6 h-6 rounded-lg bg-sky-500/10 text-sky-500 dark:text-sky-400 flex items-center justify-center font-bold flex-shrink-0">1</div>
                <div>
                  <h4 className="font-semibold text-slate-800 dark:text-slate-200">SHA-256 Checksum Deduplication</h4>
                  <p className="text-slate-600 dark:text-slate-400 text-[11px] mt-0.5">Calculates unique file hash before storing to prevent re-indexing identical terms.</p>
                </div>
              </div>

              <div className="flex items-start space-x-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800/80">
                <div className="w-6 h-6 rounded-lg bg-sky-500/10 text-sky-500 dark:text-sky-400 flex items-center justify-center font-bold flex-shrink-0">2</div>
                <div>
                  <h4 className="font-semibold text-slate-800 dark:text-slate-200">Page-Preserving Recursive Chunking</h4>
                  <p className="text-slate-600 dark:text-slate-400 text-[11px] mt-0.5">Divides text at paragraph/sentence boundaries (1,000 chars, 200 overlap) and stamps page numbers.</p>
                </div>
              </div>

              <div className="flex items-start space-x-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800/80">
                <div className="w-6 h-6 rounded-lg bg-sky-500/10 text-sky-500 dark:text-sky-400 flex items-center justify-center font-bold flex-shrink-0">3</div>
                <div>
                  <h4 className="font-semibold text-slate-800 dark:text-slate-200">Gemini 768-Dimensional Embeddings</h4>
                  <p className="text-slate-600 dark:text-slate-400 text-[11px] mt-0.5">Calls `text-embedding-004` to create dense vectors capturing complex Indian banking semantics.</p>
                </div>
              </div>

              <div className="flex items-start space-x-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800/80">
                <div className="w-6 h-6 rounded-lg bg-sky-500/10 text-sky-500 dark:text-sky-400 flex items-center justify-center font-bold flex-shrink-0">4</div>
                <div>
                  <h4 className="font-semibold text-slate-800 dark:text-slate-200">Supabase pgvector & FTS Indexing</h4>
                  <p className="text-slate-600 dark:text-slate-400 text-[11px] mt-0.5">Indexed into PostgreSQL with HNSW cosine index and Postgres `tsvector` for hybrid retrieval.</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Indexed Documents Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4 shadow-sm">
        <div className="flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <Layers className="w-5 h-5 text-sky-500 dark:text-sky-400" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">Indexed Banking Documents</h2>
          </div>
          <button
            onClick={fetchDocuments}
            className="flex items-center space-x-1 text-xs text-sky-600 dark:text-sky-400 hover:text-sky-700 dark:hover:text-sky-300 font-medium"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingDocs ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {docsError && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/20 text-red-700 dark:text-red-400 text-xs flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              {docsError}
            </span>
            <button
              type="button"
              onClick={fetchDocuments}
              className="px-2.5 py-1 rounded-lg bg-red-100 dark:bg-red-500/20 font-semibold hover:bg-red-200 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {loadingDocs && documents.length === 0 ? (
          <div
            aria-busy="true"
            aria-label="Loading indexed banking documents"
            className="space-y-2 animate-pulse"
          >
            {Array.from({ length: 5 }).map((_, idx) => (
              <div
                key={idx}
                className="h-11 rounded-xl bg-slate-100 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-800"
              />
            ))}
          </div>
        ) : documents.length === 0 ? (
          <div className="text-center py-8 text-xs text-slate-500 bg-slate-50 dark:bg-slate-950 rounded-xl border border-slate-200 dark:border-slate-800">
            No official documents indexed yet. Upload an official banking PDF above or check Supabase connection.
          </div>
        ) : (
          <>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse min-w-[680px]">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="p-3">Bank Name</th>
                  <th className="p-3">Product Name</th>
                  <th className="p-3">Doc Type</th>
                  <th className="p-3">Pages</th>
                  <th className="p-3">Version</th>
                  <th className="p-3">Effective Date</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 font-mono">
                {documents
                  .slice((docPage - 1) * DOCS_PER_PAGE, docPage * DOCS_PER_PAGE)
                  .map((doc) => (
                  <tr key={doc.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                    <td className="p-3 font-sans font-semibold text-slate-800 dark:text-slate-200">{doc.bank_name}</td>
                    <td className="p-3 font-sans text-sky-600 dark:text-sky-400">{doc.product_name}</td>
                    <td className="p-3 uppercase text-[11px] text-slate-500 dark:text-slate-400">{doc.doc_type}</td>
                    <td className="p-3 text-slate-700 dark:text-slate-300 tabular-nums">{doc.total_pages}</td>
                    <td className="p-3 text-slate-500 dark:text-slate-400">{doc.version}</td>
                    <td className="p-3 text-slate-500 dark:text-slate-400">{doc.effective_date || 'N/A'}</td>
                    <td className="p-3 font-sans">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                        {doc.status}
                      </span>
                    </td>
                    <td className="p-3 text-right font-sans">
                      <div className="flex items-center justify-end space-x-1.5">
                        <button
                          onClick={() => handleInspectChunks(doc)}
                          title="Inspect Chunks in pgvector"
                          className="p-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-sky-100 dark:hover:bg-sky-500/20 text-slate-600 dark:text-slate-400 hover:text-sky-600 dark:hover:text-sky-300 rounded-lg transition-colors"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleDeleteDocument(doc.id, doc.product_name)}
                          title="Delete Document & Chunks"
                          className="p-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-rose-100 dark:hover:bg-rose-500/20 text-slate-600 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 rounded-lg transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {documents.length > DOCS_PER_PAGE && (
            <div className="flex flex-col sm:flex-row items-center justify-between gap-2 pt-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
              <span className="tabular-nums">
                Showing {(docPage - 1) * DOCS_PER_PAGE + 1}–{Math.min(docPage * DOCS_PER_PAGE, documents.length)} of{' '}
                {documents.length} documents
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setDocPage((p) => Math.max(1, p - 1))}
                  disabled={docPage <= 1}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 font-medium"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  Prev
                </button>
                <span className="tabular-nums font-semibold">
                  Page {docPage} of {Math.max(1, Math.ceil(documents.length / DOCS_PER_PAGE))}
                </span>
                <button
                  type="button"
                  onClick={() => setDocPage((p) => Math.min(Math.ceil(documents.length / DOCS_PER_PAGE), p + 1))}
                  disabled={docPage >= Math.ceil(documents.length / DOCS_PER_PAGE)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 font-medium"
                >
                  Next
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
          </>
        )}
      </div>

      {/* Hybrid Search & RAG Vector Inspector Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-6 space-y-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center space-x-2">
            <Search className="w-5 h-5 text-amber-500 dark:text-amber-400" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">Hybrid Search & Vector Inspector (RRF Testing)</h2>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">Dense (768d) + Sparse (BM25)</span>
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-400">
          Directly test Supabase `match_documents_hybrid` stored procedure and view Reciprocal Rank Fusion (RRF) scores, dense vs sparse ranks, and page citations.
        </p>

        <form onSubmit={handleRunSearchInspection} className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            maxLength={1000}
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              if (searchError) setSearchError(null);
            }}
            aria-label="Search query for hybrid retrieval inspection"
            placeholder="Type query to test hybrid retrieval (e.g., 'annual fee waiver for Regalia Gold')..."
            className="flex-1 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-2 text-xs text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400 focus:border-sky-500"
          />
          <button
            type="submit"
            disabled={inspectingSearch}
            className="bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 px-4 py-2 rounded-xl text-xs font-semibold flex items-center justify-center space-x-1.5 transition-all shadow-md shadow-amber-500/20"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{inspectingSearch ? 'Searching...' : 'Inspect RRF'}</span>
          </button>
        </form>

        {searchError && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/20 text-red-700 dark:text-red-400 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{searchError}</span>
          </div>
        )}

        {searchInspectionResult && (
          <div className="space-y-3 pt-2">
            <div className="flex flex-wrap gap-4 text-xs font-mono bg-slate-50 dark:bg-slate-950 p-3 rounded-xl border border-slate-200 dark:border-slate-800">
              <span className="text-slate-600 dark:text-slate-400">Query: <strong className="text-slate-900 dark:text-white font-sans">{searchInspectionResult.queryText}</strong></span>
              <span className="text-slate-600 dark:text-slate-400">Vector Dims: <strong className="text-sky-600 dark:text-sky-400">{searchInspectionResult.embeddingDimensions}d</strong></span>
              <span className="text-slate-600 dark:text-slate-400">Chunks Retrieved: <strong className="text-emerald-600 dark:text-emerald-400">{searchInspectionResult.resultsCount}</strong></span>
            </div>

            {searchInspectionResult.results.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950 rounded-xl border border-slate-200 dark:border-slate-800">
                No matching chunks found for this query. Try broader banking keywords or verify indexed documents above.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {searchInspectionResult.results.map((r: any, idx: number) => (
                <div key={r.id || idx} className="p-3.5 bg-slate-50 dark:bg-slate-950/80 rounded-xl border border-slate-200 dark:border-slate-800/80 space-y-2 text-xs">
                  <div className="flex justify-between items-center">
                    <span className="font-semibold text-sky-600 dark:text-sky-400 font-sans">{r.bank_name} - {r.product_name}</span>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-500/20">
                      RRF Score: {r.hybrid_score ? r.hybrid_score.toFixed(4) : 'N/A'}
                    </span>
                  </div>
                  <div className="flex gap-2 text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                    <span>Page: #{r.page_number}</span>
                    <span>•</span>
                    <span>Dense Rank: {r.dense_rank || 'N/A'}</span>
                    <span>•</span>
                    <span>Sparse Rank: {r.sparse_rank || 'N/A'}</span>
                  </div>
                  <p className="text-slate-700 dark:text-slate-300 text-[11px] leading-relaxed line-clamp-3 font-sans bg-white dark:bg-slate-900/60 p-2 rounded border border-slate-200 dark:border-slate-800/50">
                    {r.content}
                  </p>
                </div>
              ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Chunk Passages Inspection Modal */}
      {selectedDocForChunks && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="chunks-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-4xl w-full p-6 shadow-2xl space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 id="chunks-modal-title" className="text-base font-bold text-slate-900 dark:text-white flex items-center space-x-2">
                  <Database className="w-5 h-5 text-sky-500 dark:text-sky-400" />
                  <span>Document Chunks & Embeddings Inspection</span>
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                  {selectedDocForChunks.bank_name} - {selectedDocForChunks.product_name} (Doc ID: {selectedDocForChunks.id})
                </p>
              </div>
              <button
                onClick={() => setSelectedDocForChunks(null)}
                aria-label="Close modal"
                className="text-slate-400 hover:text-slate-600 dark:hover:text-white p-1 rounded-lg cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-3 pr-1 text-xs">
              {loadingChunks ? (
                <div className="text-center py-12 text-slate-500 dark:text-slate-400">Loading chunk passages from Supabase pgvector...</div>
              ) : chunksError ? (
                <div className="p-4 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/20 text-red-700 dark:text-red-400 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 flex-shrink-0" />
                  <span>{chunksError}</span>
                </div>
              ) : chunks.length === 0 ? (
                <div className="text-center py-12 text-slate-500 dark:text-slate-400">No chunks found for this document.</div>
              ) : (
                chunks.map((chk) => (
                  <div key={chk.id} className="p-3.5 bg-slate-50 dark:bg-slate-950 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="flex justify-between items-center text-[11px]">
                      <span className="font-semibold text-sky-600 dark:text-sky-400 font-sans">
                        Chunk #{chk.chunk_index + 1} • Page {chk.page_number}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400 font-mono">
                        {chk.char_length} chars • Gemini 768d vector
                      </span>
                    </div>
                    {chk.section_title && (
                      <span className="inline-block px-2 py-0.5 rounded text-[10px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                        Section: {chk.section_title}
                      </span>
                    )}
                    <p className="text-slate-700 dark:text-slate-300 text-[11px] leading-relaxed whitespace-pre-wrap font-sans bg-white dark:bg-slate-900/60 p-2.5 rounded border border-slate-200 dark:border-slate-800/60">
                      {chk.content}
                    </p>
                  </div>
                ))
              )}
            </div>

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex justify-between items-center text-xs text-slate-500 dark:text-slate-400">
              <span>Total Chunks: {chunks.length}</span>
              <button
                onClick={() => setSelectedDocForChunks(null)}
                className="px-4 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-white rounded-xl text-xs font-medium"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
