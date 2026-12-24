-- ==============================================================================
-- Migration 002: Enable RLS on catalog/document tables & restrict RPC execution
-- Run in Supabase SQL Editor or via `npm run db:migrate` (idempotent)
-- ==============================================================================

-- Protect global knowledge tables from direct anonymous/client PostgREST mutations or bypass
ALTER TABLE IF EXISTS public.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.document_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.banking_products ENABLE ROW LEVEL SECURITY;

-- Remove any permissive legacy policies if present; backend/Workers access via service_role
DROP POLICY IF EXISTS "Public read documents" ON public.documents;
DROP POLICY IF EXISTS "Public read document_chunks" ON public.document_chunks;
DROP POLICY IF EXISTS "Public read banking_products" ON public.banking_products;

-- Restrict hybrid search RPC so it can only be invoked by backend service_role
REVOKE ALL ON FUNCTION public.match_documents_hybrid(TEXT, vector, INT, TEXT, TEXT, TEXT, INT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.match_documents_hybrid(TEXT, vector, INT, TEXT, TEXT, TEXT, INT)
  TO service_role;
