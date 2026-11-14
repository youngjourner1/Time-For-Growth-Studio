ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS bg_status text NOT NULL DEFAULT 'idle',
  ADD COLUMN IF NOT EXISTS bg_locked_until timestamptz,
  ADD COLUMN IF NOT EXISTS bg_error text,
  ADD COLUMN IF NOT EXISTS bg_note text,
  ADD COLUMN IF NOT EXISTS bg_attempts integer NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS projects_bg_status_idx ON public.projects (bg_status);
