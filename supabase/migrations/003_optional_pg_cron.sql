-- 003_optional_pg_cron.sql
-- Clean up any legacy HTTP pg_cron schedule.
-- Authoritative database-native pg_cron escalation scheduling lives in 004_supabase_escalation_scheduler.sql.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'process-escalations-every-minute') THEN
      PERFORM cron.unschedule('process-escalations-every-minute');
    END IF;
  END IF;
END;
$$;
