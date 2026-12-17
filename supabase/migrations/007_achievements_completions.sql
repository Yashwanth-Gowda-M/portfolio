-- Add user-defined completions column to achievements (e.g. '1/1', '5/5')
ALTER TABLE public.achievements
  ADD COLUMN IF NOT EXISTS completions TEXT NOT NULL DEFAULT '1/1';
