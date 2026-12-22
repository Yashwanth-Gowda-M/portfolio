-- 011_security_hardening.sql
-- Idempotent, additive, backward-compatible security hardening migration.
-- Contents:
--   1. Persistent atomic rate-limit storage table (service_role only, RLS enabled).
--   2. Atomic consume_rate_limit() & cleanup_expired_rate_limits() SECURITY DEFINER RPCs.
--   3. Least-privilege column-level SELECT grants on public.website_configs and public.resume_configs
--      to prevent anonymous/direct PostgREST reads of administrative settings (e.g. admin_idle_timeout_minutes).
--
-- Rollback instructions (manual, only if needed):
--   DROP FUNCTION IF EXISTS public.consume_rate_limit(TEXT, INTEGER, INTEGER);
--   DROP FUNCTION IF EXISTS public.cleanup_expired_rate_limits();
--   DROP TABLE IF EXISTS public.api_rate_limits;
--   GRANT SELECT ON public.website_configs TO anon, authenticated;
--   GRANT SELECT ON public.resume_configs TO anon, authenticated;

-- 1. Persistent rate-limit buckets (accessible exclusively via server-side service_role)
CREATE TABLE IF NOT EXISTS public.api_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  request_count INTEGER NOT NULL DEFAULT 1 CHECK (request_count >= 1),
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_api_rate_limits_expires_at
  ON public.api_rate_limits(expires_at);

ALTER TABLE public.api_rate_limits ENABLE ROW LEVEL SECURITY;

-- Explicitly revoke direct client access; no public RLS policies are created.
REVOKE ALL ON TABLE public.api_rate_limits FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.api_rate_limits TO service_role;

-- 2. Atomic sliding/fixed window rate-limit RPC
CREATE OR REPLACE FUNCTION public.consume_rate_limit(
  p_bucket_key TEXT,
  p_max_requests INTEGER,
  p_window_seconds INTEGER
)
RETURNS TABLE (
  allowed BOOLEAN,
  current_count INTEGER,
  retry_after_seconds INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now TIMESTAMPTZ := NOW();
  v_window INTERVAL := make_interval(secs => GREATEST(1, p_window_seconds));
  v_max INTEGER := GREATEST(1, p_max_requests);
  v_row public.api_rate_limits%ROWTYPE;
BEGIN
  IF p_bucket_key IS NULL OR char_length(trim(p_bucket_key)) = 0 THEN
    RETURN QUERY SELECT TRUE, 0, 0;
    RETURN;
  END IF;

  INSERT INTO public.api_rate_limits AS rl (
    bucket_key,
    request_count,
    window_started_at,
    expires_at,
    updated_at
  )
  VALUES (
    left(p_bucket_key, 256),
    1,
    v_now,
    v_now + v_window,
    v_now
  )
  ON CONFLICT (bucket_key) DO UPDATE SET
    request_count = CASE
      WHEN rl.expires_at <= v_now THEN 1
      ELSE rl.request_count + 1
    END,
    window_started_at = CASE
      WHEN rl.expires_at <= v_now THEN v_now
      ELSE rl.window_started_at
    END,
    expires_at = CASE
      WHEN rl.expires_at <= v_now THEN v_now + v_window
      ELSE rl.expires_at
    END,
    updated_at = v_now
  RETURNING * INTO v_row;

  -- Lightweight opportunistic cleanup (~2% of calls) to prevent table growth without cron dependency
  IF random() < 0.02 THEN
    DELETE FROM public.api_rate_limits WHERE expires_at < v_now - INTERVAL '5 minutes';
  END IF;

  IF v_row.request_count > v_max THEN
    RETURN QUERY SELECT
      FALSE,
      v_row.request_count,
      GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_row.expires_at - v_now)))::INTEGER);
  ELSE
    RETURN QUERY SELECT TRUE, v_row.request_count, 0;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.cleanup_expired_rate_limits()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted INTEGER := 0;
BEGIN
  DELETE FROM public.api_rate_limits WHERE expires_at < NOW();
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_rate_limit(TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_rate_limit(TEXT, INTEGER, INTEGER) TO service_role;

REVOKE ALL ON FUNCTION public.cleanup_expired_rate_limits() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_expired_rate_limits() TO service_role;

-- 3. Column-level least privilege for direct anonymous/authenticated PostgREST access
-- Excludes admin_idle_timeout_minutes, legacy_import_completed, and internal metadata columns.
REVOKE SELECT ON TABLE public.website_configs FROM anon, authenticated;
GRANT SELECT (
  site_title,
  site_description,
  brand_prompt_text,
  hero_status_label,
  contact_subtitle,
  footer_text,
  default_theme
) ON TABLE public.website_configs TO anon, authenticated;

REVOKE SELECT ON TABLE public.resume_configs FROM anon, authenticated;
GRANT SELECT (
  filename_prefix,
  include_sections,
  header_note,
  ats_footer
) ON TABLE public.resume_configs TO anon, authenticated;

-- Defense-in-depth: ensure sensitive operational tables remain unreachable by anon/authenticated
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'admin_configs',
    'admin_sessions',
    'otp_verifications',
    'security_events',
    'notification_logs',
    'contact_messages'
  ]
  LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', t);
    END IF;
  END LOOP;
END;
$$;
