-- 009_work_exp_projects_overview.sql
-- Add user-defined key/value overview items for work experience project pods ("describe pod" theme)

ALTER TABLE public.work_experience_projects
  ADD COLUMN IF NOT EXISTS overview_items JSONB NOT NULL DEFAULT '[]'::jsonb;
