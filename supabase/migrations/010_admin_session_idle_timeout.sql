-- 010_admin_session_idle_timeout.sql
-- Store configurable admin session idle logout timeout (in minutes) on website_configs

ALTER TABLE public.website_configs
  ADD COLUMN IF NOT EXISTS admin_idle_timeout_minutes INTEGER NOT NULL DEFAULT 10
    CHECK (admin_idle_timeout_minutes >= 1 AND admin_idle_timeout_minutes <= 1440);
