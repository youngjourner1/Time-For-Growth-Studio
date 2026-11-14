
-- Database-level tenant integrity: even direct PostgREST writes cannot attach another
-- user's channel or character to a project (server-function validation alone is insufficient).
CREATE OR REPLACE FUNCTION public.enforce_project_relationship_ownership()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_channel_user_id uuid;
  v_character_user_id uuid;
  v_character_channel_id uuid;
BEGIN
  IF NEW.channel_id IS NOT NULL THEN
    SELECT user_id INTO v_channel_user_id
    FROM public.channels
    WHERE id = NEW.channel_id;
    IF NOT FOUND OR v_channel_user_id IS DISTINCT FROM NEW.user_id THEN
      RAISE EXCEPTION 'The selected channel does not belong to this user';
    END IF;
  END IF;

  IF NEW.character_id IS NOT NULL THEN
    SELECT user_id, channel_id
    INTO v_character_user_id, v_character_channel_id
    FROM public.characters
    WHERE id = NEW.character_id;
    IF NOT FOUND OR v_character_user_id IS DISTINCT FROM NEW.user_id THEN
      RAISE EXCEPTION 'The selected character does not belong to this user';
    END IF;
    IF NEW.channel_id IS NOT NULL AND v_character_channel_id IS NOT NULL
       AND v_character_channel_id IS DISTINCT FROM NEW.channel_id THEN
      RAISE EXCEPTION 'The selected character belongs to another channel';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.enforce_project_relationship_ownership() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS projects_relationship_ownership_guard ON public.projects;
CREATE TRIGGER projects_relationship_ownership_guard
  BEFORE INSERT OR UPDATE OF user_id, channel_id, character_id
  ON public.projects
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_project_relationship_ownership();

-- Fencing token for background jobs: an expired worker must not release a newer worker's lock.
ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS bg_lock_token uuid;

CREATE INDEX IF NOT EXISTS projects_runnable_background_idx
  ON public.projects (bg_status, bg_locked_until)
  WHERE bg_status = 'running';

-- Older releases could create more than one caption row for a project. Keep the newest one
-- before adding the constraint required for idempotent upserts.
DELETE FROM public.captions older
USING public.captions newer
WHERE older.project_id = newer.project_id
  AND (
    older.created_at < newer.created_at
    OR (older.created_at = newer.created_at AND older.ctid < newer.ctid)
  );

CREATE UNIQUE INDEX IF NOT EXISTS captions_one_row_per_project_uidx
  ON public.captions (project_id);

-- Cross-instance rate limiting for expensive image-generation requests.
CREATE TABLE IF NOT EXISTS public.api_rate_limits (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  action text NOT NULL,
  window_start timestamptz NOT NULL,
  request_count integer NOT NULL DEFAULT 0 CHECK (request_count > 0),
  PRIMARY KEY (user_id, action, window_start)
);
ALTER TABLE public.api_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.api_rate_limits FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.api_rate_limits TO service_role;

CREATE OR REPLACE FUNCTION public.consume_api_rate_limit(
  _user_id uuid,
  _action text,
  _limit integer,
  _window_seconds integer
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_window_start timestamptz;
  v_count integer;
BEGIN
  -- Opportunistic cleanup prevents the table growing forever without requiring a new cron job.
  IF random() < 0.01 THEN
    DELETE FROM public.api_rate_limits
    WHERE window_start < clock_timestamp() - interval '8 days';
  END IF;

  IF _user_id IS NULL OR _action IS NULL OR length(_action) > 100
     OR _limit < 1 OR _window_seconds < 1 THEN
    RAISE EXCEPTION 'Invalid rate limit arguments';
  END IF;

  v_window_start := to_timestamp(
    floor(extract(epoch FROM clock_timestamp()) / _window_seconds) * _window_seconds
  );

  INSERT INTO public.api_rate_limits (user_id, action, window_start, request_count)
  VALUES (_user_id, _action, v_window_start, 1)
  ON CONFLICT (user_id, action, window_start)
  DO UPDATE SET request_count = public.api_rate_limits.request_count + 1
  RETURNING request_count INTO v_count;

  RETURN v_count <= _limit;
END;
$$;
REVOKE ALL ON FUNCTION public.consume_api_rate_limit(uuid, text, integer, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_api_rate_limit(uuid, text, integer, integer)
  TO service_role;

-- Images created by the authenticated production endpoint are private project assets.
-- Uploads are performed server-side with the service-role client; owners get signed read URLs.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'generated-assets',
  'generated-assets',
  false,
  10485760,
  ARRAY['image/png', 'image/jpeg', 'image/webp']::text[]
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Keep generated content private; authenticated owners receive short-lived signed URLs.
DROP POLICY IF EXISTS "read own generated assets" ON storage.objects;
CREATE POLICY "read own generated assets" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'generated-assets'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- Stage-level output checkpoints let retries reuse successful AI responses instead of
-- regenerating paid content when a later database write or server request fails.
CREATE TABLE IF NOT EXISTS public.production_checkpoints (
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  stage text NOT NULL,
  checkpoint_key text NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, stage, checkpoint_key)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.production_checkpoints TO authenticated;
GRANT ALL ON public.production_checkpoints TO service_role;
ALTER TABLE public.production_checkpoints ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "own checkpoints via project" ON public.production_checkpoints;
CREATE POLICY "own checkpoints via project" ON public.production_checkpoints
  FOR ALL TO authenticated
  USING (public.owns_project(project_id))
  WITH CHECK (public.owns_project(project_id));


-- Atomically update a user's script and invalidate all derived assets. This prevents a
-- partial failure from leaving a changed script paired with stale storyboard/metadata/QC.
CREATE OR REPLACE FUNCTION public.update_script_and_invalidate(
  _script_id uuid,
  _body text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_project_id uuid;
  v_bg_status text;
  v_current_body text;
  v_word_count integer;
BEGIN
  IF _body IS NULL OR btrim(_body) = '' OR length(_body) > 200000 THEN
    RAISE EXCEPTION 'Script text is invalid or too long';
  END IF;

  SELECT s.project_id, p.bg_status, s.body
  INTO v_project_id, v_bg_status, v_current_body
  FROM public.scripts s
  JOIN public.projects p ON p.id = s.project_id
  WHERE s.id = _script_id AND p.user_id = auth.uid()
  FOR UPDATE OF s, p;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Script not found';
  END IF;
  IF v_bg_status = 'running' THEN
    RAISE EXCEPTION 'Wait for background production to pause or finish before editing the script';
  END IF;
  IF v_current_body = _body THEN
    RETURN jsonb_build_object('ok', true, 'changed', false);
  END IF;

  v_word_count := CASE
    WHEN btrim(_body) = '' THEN 0
    ELSE cardinality(regexp_split_to_array(btrim(_body), '\s+'))
  END;

  UPDATE public.scripts
  SET body = _body, word_count = v_word_count, updated_at = now()
  WHERE id = _script_id;

  DELETE FROM public.fact_checks WHERE project_id = v_project_id;
  DELETE FROM public.scenes WHERE project_id = v_project_id;
  DELETE FROM public.metadata WHERE project_id = v_project_id;
  DELETE FROM public.captions WHERE project_id = v_project_id;
  DELETE FROM public.quality_checks WHERE project_id = v_project_id;
  DELETE FROM public.thumbnails WHERE project_id = v_project_id;
  DELETE FROM public.voiceovers WHERE project_id = v_project_id;
  DELETE FROM public.exports WHERE project_id = v_project_id;
  DELETE FROM public.production_checkpoints
  WHERE project_id = v_project_id
    AND stage IN ('fact_check', 'storyboard', 'metadata', 'quality_control');

  UPDATE public.projects
  SET pipeline = (pipeline - ARRAY[
    'script_section_parts', 'script_sections', 'fact_check', 'storyboard',
    'storyboard_started', 'storyboard_next', 'metadata', 'captions', 'qc'
  ]) || jsonb_build_object('script', 'done'),
      status = 'in_progress', updated_at = now()
  WHERE id = v_project_id;

  RETURN jsonb_build_object(
    'ok', true,
    'changed', true,
    'invalidated', jsonb_build_array('fact_check', 'storyboard', 'metadata', 'captions', 'qc', 'thumbnails', 'voiceover', 'exports')
  );
END;
$$;
REVOKE ALL ON FUNCTION public.update_script_and_invalidate(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_script_and_invalidate(uuid, text) TO authenticated;
