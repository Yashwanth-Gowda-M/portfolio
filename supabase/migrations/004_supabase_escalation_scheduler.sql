-- 004_supabase_escalation_scheduler.sql
-- Database-native Supabase pg_cron escalation scheduler, atomic locking, retry handling,
-- duplicate-prevention constraints, and takeover race-condition protection.

-- 1. Upgrade escalation_jobs with retry tracking and FAILED state
ALTER TABLE public.escalation_jobs
  ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_attempts INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS last_error TEXT NOT NULL DEFAULT '';

DO $$
DECLARE
  v_conname TEXT;
BEGIN
  SELECT c.conname INTO v_conname
  FROM pg_constraint c
  WHERE c.conrelid = 'public.escalation_jobs'::regclass
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) LIKE '%status%';

  IF v_conname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.escalation_jobs DROP CONSTRAINT %I', v_conname);
  END IF;

  ALTER TABLE public.escalation_jobs
    ADD CONSTRAINT escalation_jobs_status_check
    CHECK (status IN ('PENDING', 'COMPLETED', 'CANCELLED', 'FAILED'));
END;
$$;

-- Cancel any pre-existing duplicate PENDING jobs per session (keeping only the newest)
WITH ranked AS (
  SELECT id,
         ROW_NUMBER() OVER (PARTITION BY session_id ORDER BY created_at DESC, id DESC) AS rn
  FROM public.escalation_jobs
  WHERE status = 'PENDING'
)
UPDATE public.escalation_jobs j
SET status = 'CANCELLED',
    outcome = 'SUPERSEDED',
    processed_at = NOW()
FROM ranked r
WHERE j.id = r.id
  AND r.rn > 1;

-- Guarantee at most ONE active PENDING escalation job per session
CREATE UNIQUE INDEX IF NOT EXISTS uq_escalation_one_pending_per_session
  ON public.escalation_jobs (session_id)
  WHERE status = 'PENDING';

-- 2. Harden claim_session_takeover to also clear escalation_deadline_at atomically
CREATE OR REPLACE FUNCTION public.claim_session_takeover(p_session_id UUID)
RETURNS TABLE (
  session_id UUID,
  previous_status TEXT,
  new_status TEXT,
  cancelled_jobs INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prev TEXT;
  v_cancelled INTEGER := 0;
BEGIN
  SELECT vs.status INTO v_prev
  FROM public.visitor_sessions vs
  WHERE vs.id = p_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF v_prev = 'CLOSED' THEN
    RETURN QUERY SELECT p_session_id, v_prev, v_prev, 0;
    RETURN;
  END IF;

  UPDATE public.escalation_jobs
  SET
    status = 'CANCELLED',
    outcome = 'ADMIN_TAKEOVER',
    processed_at = NOW()
  WHERE public.escalation_jobs.session_id = p_session_id
    AND status = 'PENDING';

  GET DIAGNOSTICS v_cancelled = ROW_COUNT;

  UPDATE public.visitor_sessions
  SET
    status = 'ADMIN_TAKEOVER',
    escalation_status = CASE WHEN escalation_status = 'PENDING' THEN 'TAKEN_OVER' ELSE escalation_status END,
    escalation_deadline_at = NULL,
    unread_admin_count = 0
  WHERE id = p_session_id;

  UPDATE public.unanswered_questions
  SET status = 'ADMIN_REPLIED'
  WHERE public.unanswered_questions.session_id = p_session_id
    AND status = 'PENDING';

  RETURN QUERY SELECT p_session_id, v_prev, 'ADMIN_TAKEOVER'::TEXT, v_cancelled;
END;
$$;

-- 3. Harden claim_due_escalation_jobs with FOR UPDATE SKIP LOCKED
CREATE OR REPLACE FUNCTION public.claim_due_escalation_jobs()
RETURNS SETOF public.escalation_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  WITH eligible AS (
    SELECT j.id
    FROM public.escalation_jobs j
    JOIN public.visitor_sessions vs ON vs.id = j.session_id
    WHERE j.status = 'PENDING'
      AND j.run_at <= NOW()
      AND vs.status = 'WAITING_FOR_ADMIN'
    FOR UPDATE OF j, vs SKIP LOCKED
  )
  UPDATE public.escalation_jobs j
  SET
    status = 'COMPLETED',
    outcome = 'TIMED_OUT',
    attempts = j.attempts + 1,
    processed_at = NOW()
  FROM eligible e
  WHERE j.id = e.id
  RETURNING j.*;
END;
$$;

-- 4. Atomic job creation helper: refuses to overwrite ADMIN_TAKEOVER or CLOSED sessions
CREATE OR REPLACE FUNCTION public.create_escalation_job_if_eligible(
  p_session_id UUID,
  p_unanswered_question_id UUID,
  p_run_at TIMESTAMPTZ
)
RETURNS TABLE (
  aborted BOOLEAN,
  session_status TEXT,
  job_id UUID,
  run_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_status TEXT;
  v_job_id UUID;
  v_run_at TIMESTAMPTZ;
BEGIN
  SELECT vs.status INTO v_status
  FROM public.visitor_sessions vs
  WHERE vs.id = p_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT TRUE, 'NOT_FOUND'::TEXT, NULL::UUID, NULL::TIMESTAMPTZ;
    RETURN;
  END IF;

  IF v_status IN ('ADMIN_TAKEOVER', 'CLOSED') THEN
    RETURN QUERY SELECT TRUE, v_status, NULL::UUID, NULL::TIMESTAMPTZ;
    RETURN;
  END IF;

  UPDATE public.escalation_jobs
  SET
    status = 'CANCELLED',
    outcome = 'SUPERSEDED',
    processed_at = NOW()
  WHERE public.escalation_jobs.session_id = p_session_id
    AND status = 'PENDING';

  INSERT INTO public.escalation_jobs (
    session_id,
    unanswered_question_id,
    run_at,
    status
  )
  VALUES (
    p_session_id,
    p_unanswered_question_id,
    p_run_at,
    'PENDING'
  )
  RETURNING id, public.escalation_jobs.run_at INTO v_job_id, v_run_at;

  UPDATE public.visitor_sessions
  SET
    status = 'WAITING_FOR_ADMIN',
    escalation_status = 'PENDING',
    escalation_deadline_at = v_run_at,
    last_message_at = NOW()
  WHERE id = p_session_id;

  RETURN QUERY SELECT FALSE, 'WAITING_FOR_ADMIN'::TEXT, v_job_id, v_run_at;
END;
$$;

-- 5. Atomic database-native escalation processor (invoked by pg_cron every minute & server fallback)
CREATE OR REPLACE FUNCTION public.process_due_escalations()
RETURNS TABLE (
  job_id UUID,
  session_id UUID,
  message_id UUID,
  outcome TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_whatsapp TEXT := '';
  v_instagram TEXT := '';
  v_fallback CONSTANT TEXT := 'It seems Yashwanth is currently away or busy with work. Please reach out to him directly via Instagram or WhatsApp.';
  v_rec RECORD;
  v_msg_id UUID;
  v_err TEXT;
BEGIN
  SELECT
    COALESCE(ci.whatsapp_url, ''),
    COALESCE(ci.instagram_url, '')
  INTO v_whatsapp, v_instagram
  FROM public.contact_info ci
  WHERE ci.is_published = TRUE
  ORDER BY ci.updated_at DESC
  LIMIT 1;

  -- Clean up any PENDING job whose session is no longer waiting for admin (e.g. already taken over/closed)
  WITH orphaned AS (
    SELECT j.id
    FROM public.escalation_jobs j
    JOIN public.visitor_sessions vs ON vs.id = j.session_id
    WHERE j.status = 'PENDING'
      AND vs.status <> 'WAITING_FOR_ADMIN'
    FOR UPDATE OF j, vs SKIP LOCKED
  )
  UPDATE public.escalation_jobs j
  SET
    status = 'CANCELLED',
    outcome = 'SESSION_NOT_WAITING',
    processed_at = NOW()
  FROM orphaned o
  WHERE j.id = o.id;

  -- Process each eligible due job with row-level locks (FOR UPDATE OF vs, j SKIP LOCKED)
  FOR v_rec IN
    SELECT
      j.id AS j_id,
      j.session_id AS s_id,
      j.unanswered_question_id AS uq_id,
      j.attempts AS j_attempts,
      j.max_attempts AS j_max_attempts
    FROM public.escalation_jobs j
    JOIN public.visitor_sessions vs ON vs.id = j.session_id
    WHERE j.status = 'PENDING'
      AND j.run_at <= NOW()
      AND vs.status = 'WAITING_FOR_ADMIN'
    ORDER BY j.run_at ASC
    FOR UPDATE OF vs, j SKIP LOCKED
  LOOP
    BEGIN
      -- Guard against duplicate fallback messages for the same job
      SELECT cm.id INTO v_msg_id
      FROM public.chat_messages cm
      WHERE cm.session_id = v_rec.s_id
        AND cm.metadata->>'escalationJobId' = v_rec.j_id::text
      LIMIT 1;

      IF v_msg_id IS NULL THEN
        INSERT INTO public.chat_messages (
          session_id,
          sender_type,
          sender_name,
          content,
          metadata
        )
        VALUES (
          v_rec.s_id,
          'SYSTEM',
          'System',
          v_fallback,
          jsonb_build_object(
            'type', 'ESCALATION_TIMEOUT',
            'whatsappUrl', COALESCE(v_whatsapp, ''),
            'instagramUrl', COALESCE(v_instagram, ''),
            'escalationJobId', v_rec.j_id::text
          )
        )
        RETURNING id INTO v_msg_id;
      END IF;

      UPDATE public.visitor_sessions
      SET
        status = 'AI_ACTIVE',
        escalation_status = 'TIMED_OUT',
        escalation_deadline_at = NULL,
        last_message_at = NOW()
      WHERE id = v_rec.s_id
        AND status = 'WAITING_FOR_ADMIN';

      IF v_rec.uq_id IS NOT NULL THEN
        UPDATE public.unanswered_questions
        SET status = 'TIMED_OUT'
        WHERE id = v_rec.uq_id
          AND status = 'PENDING';
      END IF;

      UPDATE public.escalation_jobs
      SET
        status = 'COMPLETED',
        outcome = 'TIMED_OUT',
        attempts = v_rec.j_attempts + 1,
        last_error = '',
        processed_at = NOW()
      WHERE id = v_rec.j_id;

      job_id := v_rec.j_id;
      session_id := v_rec.s_id;
      message_id := v_msg_id;
      outcome := 'TIMED_OUT';
      RETURN NEXT;
    EXCEPTION WHEN OTHERS THEN
      v_err := LEFT(SQLERRM, 500);
      IF (v_rec.j_attempts + 1) >= v_rec.j_max_attempts THEN
        UPDATE public.escalation_jobs
        SET
          status = 'FAILED',
          outcome = 'ERROR',
          attempts = v_rec.j_attempts + 1,
          last_error = v_err,
          processed_at = NOW()
        WHERE id = v_rec.j_id;
      ELSE
        UPDATE public.escalation_jobs
        SET
          attempts = v_rec.j_attempts + 1,
          last_error = v_err,
          run_at = NOW() + INTERVAL '30 seconds'
        WHERE id = v_rec.j_id;
      END IF;
    END;
  END LOOP;
END;
$$;

-- Restrict RPC execution strictly to privileged server / scheduler roles
REVOKE ALL ON FUNCTION public.create_escalation_job_if_eligible(UUID, UUID, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_escalation_job_if_eligible(UUID, UUID, TIMESTAMPTZ) TO service_role;

REVOKE ALL ON FUNCTION public.process_due_escalations() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_due_escalations() TO service_role;

-- 6. Register idempotent Supabase pg_cron schedule (every minute)
DO $$
BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_cron;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron extension could not be enabled automatically: %. Enable pg_cron in Supabase Dashboard -> Database -> Extensions and re-run the cron.schedule block.', SQLERRM;
  END;

  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'process-escalations-every-minute') THEN
      PERFORM cron.unschedule('process-escalations-every-minute');
    END IF;
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'process-due-escalations-every-minute') THEN
      PERFORM cron.unschedule('process-due-escalations-every-minute');
    END IF;

    PERFORM cron.schedule(
      'process-due-escalations-every-minute',
      '* * * * *',
      'SELECT public.process_due_escalations();'
    );
  END IF;
END;
$$;
