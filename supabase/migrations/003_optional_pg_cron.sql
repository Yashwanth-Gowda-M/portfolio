-- 003_optional_pg_cron.sql
-- Optional Supabase pg_cron schedule to invoke the Edge Function every minute
-- Safe to run even if pg_cron / pg_net are not enabled yet.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron')
     AND EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net') THEN
    PERFORM cron.unschedule('process-escalations-every-minute')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'process-escalations-every-minute');

    -- Replace <PROJECT_REF> in Supabase Dashboard if using pg_cron directly:
    -- SELECT cron.schedule(
    --   'process-escalations-every-minute',
    --   '* * * * *',
    --   $$
    --   SELECT net.http_post(
    --     url := 'https://<PROJECT_REF>.supabase.co/functions/v1/process-escalations',
    --     headers := '{"Content-Type":"application/json"}'::jsonb,
    --     body := '{}'::jsonb
    --   );
    --   $$
    -- );
  END IF;
END;
$$;
