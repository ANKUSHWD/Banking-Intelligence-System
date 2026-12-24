-- ==============================================================================
-- Migration 003: Composite FK integrity, missing indexes, dedup constraints & least-privilege GRANTs
-- Idempotent: skips/preserves existing constraints and indexes without overlaying them
-- ==============================================================================

-- 1. Enforce relational owner integrity: messages.user_id must match parent chats.user_id
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'uq_chats_id_user'
  ) THEN
    ALTER TABLE public.chats
      ADD CONSTRAINT uq_chats_id_user UNIQUE (id, user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_messages_chat_owner'
  ) THEN
    ALTER TABLE public.messages
      ADD CONSTRAINT fk_messages_chat_owner
      FOREIGN KEY (chat_id, user_id)
      REFERENCES public.chats(id, user_id)
      ON DELETE CASCADE;
  END IF;
END $$;

-- 2. Missing performance & deduplication indexes (non-overlapping with existing indexes)
CREATE INDEX IF NOT EXISTS idx_banking_products_source_doc
  ON public.banking_products(source_document_id)
  WHERE source_document_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_document_chunks_doc_chunk_idx
  ON public.document_chunks(document_id, chunk_index);

CREATE INDEX IF NOT EXISTS idx_document_chunks_doc_type
  ON public.document_chunks(doc_type);

CREATE UNIQUE INDEX IF NOT EXISTS uq_banking_products_bank_product_ci
  ON public.banking_products(lower(trim(bank_name)), lower(trim(product_name)));

-- 3. Remove excess default privileges from anon/authenticated roles (least privilege)
REVOKE ALL ON TABLE
  public.documents,
  public.document_chunks,
  public.banking_products,
  public.schema_migrations
FROM PUBLIC, anon, authenticated;

REVOKE ALL ON TABLE public.chats, public.messages FROM PUBLIC, anon;
REVOKE TRUNCATE, TRIGGER, REFERENCES ON TABLE public.chats, public.messages FROM authenticated;
