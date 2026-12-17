-- 008_work_experience_projects.sql
-- Work Experience Project Pods (`kubectl get pods -l app=projects -n work-experience`)

CREATE TABLE IF NOT EXISTS public.work_experience_projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  experience_id UUID REFERENCES public.work_experiences(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  version TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Running',
  description_points JSONB NOT NULL DEFAULT '[]'::jsonb,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_work_exp_projects_sort
  ON public.work_experience_projects(sort_order, created_at DESC);

DROP TRIGGER IF EXISTS trg_work_experience_projects_updated_at ON public.work_experience_projects;
CREATE TRIGGER trg_work_experience_projects_updated_at
  BEFORE UPDATE ON public.work_experience_projects
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.work_experience_projects ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "public_read_work_experience_projects" ON public.work_experience_projects;
CREATE POLICY "public_read_work_experience_projects" ON public.work_experience_projects
  FOR SELECT TO anon, authenticated USING (is_published = TRUE);
