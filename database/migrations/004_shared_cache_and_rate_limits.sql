-- ==============================================================================
-- Migration 004: Shared PostgreSQL L2 Cache & Distributed Rate-Limit Store
-- Provides true multi-instance state sharing across Express & Cloudflare Workers
-- automatically when external UPSTASH_REDIS_REST_* env vars are not configured.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.shared_cache_entries (
  cache_key TEXT PRIMARY KEY,
  value_json JSONB NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shared_cache_expires
  ON public.shared_cache_entries (expires_at);

CREATE TABLE IF NOT EXISTS public.shared_rate_limit_windows (
  rate_key TEXT PRIMARY KEY,
  request_count INTEGER NOT NULL DEFAULT 1,
  reset_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_shared_rate_limit_reset
  ON public.shared_rate_limit_windows (reset_at);

CREATE OR REPLACE FUNCTION public.increment_shared_rate_limit(
  p_key TEXT,
  p_window_ms INTEGER DEFAULT 60000
)
RETURNS TABLE(request_count INTEGER, reset_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now TIMESTAMPTZ := clock_timestamp();
  v_safe_window_ms INTEGER := GREATEST(1000, COALESCE(p_window_ms, 60000));
  v_next_reset TIMESTAMPTZ := v_now + make_interval(secs => v_safe_window_ms::double precision / 1000.0);
BEGIN
  -- Opportunistic cleanup of expired buckets (~1% of calls)
  IF random() < 0.01 THEN
    DELETE FROM public.shared_rate_limit_windows
    WHERE shared_rate_limit_windows.reset_at < v_now;
  END IF;

  INSERT INTO public.shared_rate_limit_windows AS w (rate_key, request_count, reset_at)
  VALUES (p_key, 1, v_next_reset)
  ON CONFLICT (rate_key) DO UPDATE
  SET
    request_count = CASE
      WHEN w.reset_at <= v_now THEN 1
      ELSE w.request_count + 1
    END,
    reset_at = CASE
      WHEN w.reset_at <= v_now THEN v_next_reset
      ELSE w.reset_at
    END
  RETURNING w.request_count, w.reset_at
  INTO request_count, reset_at;

  RETURN NEXT;
END;
$$;

-- Strict least-privilege: lock cache & rate-limit tables/RPC strictly to service_role
REVOKE ALL ON TABLE
  public.shared_cache_entries,
  public.shared_rate_limit_windows
FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.increment_shared_rate_limit(TEXT, INTEGER)
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.shared_cache_entries,
  public.shared_rate_limit_windows
TO service_role;

GRANT EXECUTE ON FUNCTION public.increment_shared_rate_limit(TEXT, INTEGER)
TO service_role;
