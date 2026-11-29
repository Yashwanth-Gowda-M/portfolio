-- 002_rls_and_functions.sql
-- Row Level Security Policies, Atomic Escalation RPCs, Storage Bucket, Realtime

-- Enable RLS on ALL tables
ALTER TABLE public.personal_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.professional_summaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_experiences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.experience_responsibilities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.experience_skills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.education_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.certifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.skill_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.skills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.achievements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_technologies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contact_info ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.resume_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.website_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_knowledge_base ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_knowledge_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_instructions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.otp_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.visitor_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.unanswered_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.escalation_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.security_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_logs ENABLE ROW LEVEL SECURITY;

-- Public READ-ONLY policies for published portfolio data ONLY
-- (Sensitive tables have NO public policies — accessible exclusively via server-side service role)

DROP POLICY IF EXISTS "public_read_personal_profiles" ON public.personal_profiles;
CREATE POLICY "public_read_personal_profiles" ON public.personal_profiles
  FOR SELECT TO anon, authenticated USING (is_published = TRUE);

DROP POLICY IF EXISTS "public_read_professional_summaries" ON public.professional_summaries;
CREATE POLICY "public_read_professional_summaries" ON public.professional_summaries
  FOR SELECT TO anon, authenticated USING (is_published = TRUE);

DROP POLICY IF EXISTS "public_read_work_experiences" ON public.work_experiences;
CREATE POLICY "public_read_work_experiences" ON public.work_experiences
  FOR SELECT TO anon, authenticated USING (is_published = TRUE);

DROP POLICY IF EXISTS "public_read_experience_responsibilities" ON public.experience_responsibilities;
CREATE POLICY "public_read_experience_responsibilities" ON public.experience_responsibilities
  FOR SELECT TO anon, authenticated USING (
    EXISTS (SELECT 1 FROM public.work_experiences we WHERE we.id = experience_id AND we.is_published = TRUE)
  );

DROP POLICY IF EXISTS "public_read_experience_skills" ON public.experience_skills;
CREATE POLICY "public_read_experience_skills" ON public.experience_skills
  FOR SELECT TO anon, authenticated USING (
    EXISTS (SELECT 1 FROM public.work_experiences we WHERE we.id = experience_id AND we.is_published = TRUE)
  );

DROP POLICY IF EXISTS "public_read_education_records" ON public.education_records;
CREATE POLICY "public_read_education_records" ON public.education_records
  FOR SELECT TO anon, authenticated USING (is_published = TRUE);

DROP POLICY IF EXISTS "public_read_certifications" ON public.certifications;
CREATE POLICY "public_read_certifications" ON public.certifications
  FOR SELECT TO anon, authenticated USING (is_published = TRUE);

DROP POLICY IF EXISTS "public_read_skill_categories" ON public.skill_categories;
CREATE POLICY "public_read_skill_categories" ON public.skill_categories
  FOR SELECT TO anon, authenticated USING (is_published = TRUE);

DROP POLICY IF EXISTS "public_read_skills" ON public.skills;
CREATE POLICY "public_read_skills" ON public.skills
  FOR SELECT TO anon, authenticated USING (is_published = TRUE);

DROP POLICY IF EXISTS "public_read_achievements" ON public.achievements;
CREATE POLICY "public_read_achievements" ON public.achievements
  FOR SELECT TO anon, authenticated USING (is_published = TRUE);

DROP POLICY IF EXISTS "public_read_projects" ON public.projects;
CREATE POLICY "public_read_projects" ON public.projects
  FOR SELECT TO anon, authenticated USING (is_published = TRUE);

DROP POLICY IF EXISTS "public_read_project_technologies" ON public.project_technologies;
CREATE POLICY "public_read_project_technologies" ON public.project_technologies
  FOR SELECT TO anon, authenticated USING (
    EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_id AND p.is_published = TRUE)
  );

DROP POLICY IF EXISTS "public_read_project_links" ON public.project_links;
CREATE POLICY "public_read_project_links" ON public.project_links
  FOR SELECT TO anon, authenticated USING (
    EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_id AND p.is_published = TRUE)
  );

DROP POLICY IF EXISTS "public_read_contact_info" ON public.contact_info;
CREATE POLICY "public_read_contact_info" ON public.contact_info
  FOR SELECT TO anon, authenticated USING (is_published = TRUE);

DROP POLICY IF EXISTS "public_read_social_links" ON public.social_links;
CREATE POLICY "public_read_social_links" ON public.social_links
  FOR SELECT TO anon, authenticated USING (is_published = TRUE);

DROP POLICY IF EXISTS "public_read_resume_configs" ON public.resume_configs;
CREATE POLICY "public_read_resume_configs" ON public.resume_configs
  FOR SELECT TO anon, authenticated USING (is_active = TRUE);

DROP POLICY IF EXISTS "public_read_website_configs" ON public.website_configs;
CREATE POLICY "public_read_website_configs" ON public.website_configs
  FOR SELECT TO anon, authenticated USING (TRUE);

-- Atomic RPC: claim due escalation jobs (prevents duplicate timeouts across multiple servers/crons)
CREATE OR REPLACE FUNCTION public.claim_due_escalation_jobs()
RETURNS SETOF public.escalation_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  UPDATE public.escalation_jobs j
  SET
    status = 'COMPLETED',
    outcome = 'TIMED_OUT',
    processed_at = NOW()
  FROM public.visitor_sessions vs
  WHERE j.session_id = vs.id
    AND j.status = 'PENDING'
    AND j.run_at <= NOW()
    AND vs.status = 'WAITING_FOR_ADMIN'
  RETURNING j.*;
END;
$$;

-- Atomic RPC: administrator takeover cancels pending escalation atomically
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
    unread_admin_count = 0
  WHERE id = p_session_id;

  UPDATE public.unanswered_questions
  SET status = 'ADMIN_REPLIED'
  WHERE public.unanswered_questions.session_id = p_session_id
    AND status = 'PENDING';

  RETURN QUERY SELECT p_session_id, v_prev, 'ADMIN_TAKEOVER'::TEXT, v_cancelled;
END;
$$;

-- Restrict RPC execution to service_role only
REVOKE ALL ON FUNCTION public.claim_due_escalation_jobs() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_escalation_jobs() TO service_role;

REVOKE ALL ON FUNCTION public.claim_session_takeover(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_session_takeover(UUID) TO service_role;

-- Supabase Storage bucket for portfolio images
INSERT INTO storage.buckets (id, name, public)
VALUES ('portfolio-assets', 'portfolio-assets', TRUE)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "public_read_portfolio_assets" ON storage.objects;
CREATE POLICY "public_read_portfolio_assets" ON storage.objects
  FOR SELECT TO anon, authenticated
  USING (bucket_id = 'portfolio-assets');

-- Enable Realtime on live chat & monitoring tables
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.chat_messages;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.visitor_sessions;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.unanswered_questions;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.security_events;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END;
$$;
