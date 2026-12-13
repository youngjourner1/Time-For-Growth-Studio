-- Concat exports are uploaded directly to the private bucket with a one-object signed URL.
UPDATE storage.buckets
SET file_size_limit = 5368709120
WHERE id = 'generated-assets';

CREATE TABLE IF NOT EXISTS public.concat_edit_projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  production_project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  status text NOT NULL DEFAULT 'created'
    CHECK (status IN ('created', 'preparing', 'ready', 'recovery_required')),
  asset_manifest jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(asset_manifest) = 'array'),
  last_opened_at timestamptz,
  last_saved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS concat_edit_projects_production_idx
  ON public.concat_edit_projects(production_project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS concat_edit_projects_user_idx
  ON public.concat_edit_projects(user_id);

ALTER TABLE public.concat_edit_projects ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.concat_edit_projects TO authenticated;
GRANT ALL ON public.concat_edit_projects TO service_role;

DROP POLICY IF EXISTS "own Concat edits via project" ON public.concat_edit_projects;
CREATE POLICY "own Concat edits via project" ON public.concat_edit_projects
  FOR ALL TO authenticated
  USING (
    user_id = auth.uid()
    AND public.owns_project(production_project_id)
  )
  WITH CHECK (
    user_id = auth.uid()
    AND public.owns_project(production_project_id)
  );
