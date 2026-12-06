-- Versioned channel strategy, editorial policy history, analytics snapshots, and audit events.

CREATE TABLE IF NOT EXISTS public.channel_strategy_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id uuid NOT NULL REFERENCES public.channels(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  version integer NOT NULL,
  profile jsonb NOT NULL,
  created_by uuid NOT NULL REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (channel_id, version),
  CHECK (version > 0),
  CHECK (jsonb_typeof(profile) = 'object')
);
ALTER TABLE public.channel_strategy_profiles ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON public.channel_strategy_profiles TO authenticated;
GRANT ALL ON public.channel_strategy_profiles TO service_role;
CREATE POLICY "read own channel strategy versions" ON public.channel_strategy_profiles
  FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "create own channel strategy versions" ON public.channel_strategy_profiles
  FOR INSERT TO authenticated WITH CHECK (
    user_id = auth.uid()
    AND created_by = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.channels c
      WHERE c.id = channel_id AND c.user_id = auth.uid()
    )
  );

CREATE OR REPLACE FUNCTION public.prevent_channel_strategy_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Channel strategy versions are immutable';
END;
$$;
CREATE TRIGGER channel_strategy_immutable_guard
  BEFORE UPDATE OR DELETE ON public.channel_strategy_profiles
  FOR EACH ROW EXECUTE FUNCTION public.prevent_channel_strategy_mutation();
REVOKE ALL ON FUNCTION public.prevent_channel_strategy_mutation() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.prevent_growth_history_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Growth and audit history rows are append-only';
END;
$$;
REVOKE ALL ON FUNCTION public.prevent_growth_history_mutation() FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.content_policy_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  run_id uuid,
  review_kind text NOT NULL DEFAULT 'pre_publish',
  outcome text NOT NULL,
  findings jsonb NOT NULL DEFAULT '[]'::jsonb,
  input_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (review_kind IN ('editorial', 'pre_publish', 'post_publish')),
  CHECK (outcome IN ('ready', 'needs_attention')),
  CHECK (input_hash IS NULL OR input_hash ~ '^[a-f0-9]{64}$'),
  CHECK (jsonb_typeof(findings) = 'array')
);
CREATE INDEX IF NOT EXISTS content_policy_reviews_project_created_idx
  ON public.content_policy_reviews(project_id, created_at DESC);
ALTER TABLE public.content_policy_reviews ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON public.content_policy_reviews TO authenticated;
GRANT ALL ON public.content_policy_reviews TO service_role;
CREATE POLICY "read own content policy reviews" ON public.content_policy_reviews
  FOR SELECT TO authenticated USING (
    user_id = auth.uid() AND public.owns_project(project_id)
  );
CREATE POLICY "create own content policy reviews" ON public.content_policy_reviews
  FOR INSERT TO authenticated WITH CHECK (
    user_id = auth.uid() AND public.owns_project(project_id)
  );

CREATE TABLE IF NOT EXISTS public.production_job_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_key text NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  run_id uuid NOT NULL REFERENCES public.production_runs(id) ON DELETE CASCADE,
  job_id uuid NOT NULL REFERENCES public.production_jobs(id) ON DELETE CASCADE,
  attempt_id uuid REFERENCES public.job_attempts(id) ON DELETE SET NULL,
  stage text,
  event_name text NOT NULL,
  provider text,
  model text,
  request_id text,
  duration_ms integer,
  retry_count integer NOT NULL DEFAULT 0,
  cost_usd numeric,
  input_hash text,
  output_hash text,
  error_class text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (event_name IN ('stage_completed', 'job_succeeded', 'job_failed')),
  CHECK (duration_ms IS NULL OR duration_ms >= 0),
  CHECK (retry_count >= 0),
  CHECK (cost_usd IS NULL OR cost_usd >= 0),
  CHECK (input_hash IS NULL OR input_hash ~ '^[a-f0-9]{64}$'),
  CHECK (output_hash IS NULL OR output_hash ~ '^[a-f0-9]{64}$'),
  CHECK (jsonb_typeof(details) = 'object')
);
CREATE INDEX IF NOT EXISTS production_job_events_project_created_idx
  ON public.production_job_events(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS production_job_events_run_stage_idx
  ON public.production_job_events(run_id, stage, created_at);
ALTER TABLE public.production_job_events ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON public.production_job_events TO authenticated;
GRANT ALL ON public.production_job_events TO service_role;
CREATE POLICY "read own production job events" ON public.production_job_events
  FOR SELECT TO authenticated USING (
    user_id = auth.uid() AND public.owns_project(project_id)
  );
CREATE POLICY "insert own production job events" ON public.production_job_events
  FOR INSERT TO authenticated WITH CHECK (
    user_id = auth.uid() AND public.owns_project(project_id)
  );

CREATE TABLE IF NOT EXISTS public.youtube_analytics_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  snapshot_key text NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  youtube_channel_id text NOT NULL,
  video_id text,
  report_date date NOT NULL,
  period_start date NOT NULL,
  period_end date NOT NULL,
  sampled_at timestamptz NOT NULL DEFAULT now(),
  impressions bigint,
  impressions_ctr numeric,
  views bigint,
  average_view_duration_seconds numeric,
  estimated_minutes_watched numeric,
  likes bigint,
  comments bigint,
  subscriber_change bigint,
  retention_points jsonb NOT NULL DEFAULT '[]'::jsonb,
  traffic_sources jsonb NOT NULL DEFAULT '[]'::jsonb,
  title_version_hash text,
  thumbnail_version_hash text,
  published_at timestamptz,
  raw_report jsonb NOT NULL DEFAULT '{}'::jsonb,
  CHECK (period_start <= period_end),
  CHECK (impressions IS NULL OR impressions >= 0),
  CHECK (views IS NULL OR views >= 0),
  CHECK (jsonb_typeof(retention_points) = 'array'),
  CHECK (jsonb_typeof(traffic_sources) IN ('array', 'object')),
  CHECK (jsonb_typeof(raw_report) = 'object')
);
CREATE INDEX IF NOT EXISTS youtube_analytics_snapshots_channel_date_idx
  ON public.youtube_analytics_snapshots(youtube_channel_id, report_date DESC, sampled_at DESC);
ALTER TABLE public.youtube_analytics_snapshots ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.youtube_analytics_snapshots TO authenticated;
GRANT ALL ON public.youtube_analytics_snapshots TO service_role;
CREATE POLICY "read own YouTube analytics snapshots" ON public.youtube_analytics_snapshots
  FOR SELECT TO authenticated USING (user_id = auth.uid());

CREATE TABLE IF NOT EXISTS public.audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  project_id uuid REFERENCES public.projects(id) ON DELETE SET NULL,
  actor_id uuid,
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  event_name text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (jsonb_typeof(details) = 'object')
);
CREATE INDEX IF NOT EXISTS audit_events_user_created_idx
  ON public.audit_events(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS audit_events_project_created_idx
  ON public.audit_events(project_id, created_at DESC)
  WHERE project_id IS NOT NULL;
ALTER TABLE public.audit_events ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.audit_events TO authenticated;
GRANT ALL ON public.audit_events TO service_role;
CREATE POLICY "read own audit events" ON public.audit_events
  FOR SELECT TO authenticated USING (user_id = auth.uid());

CREATE OR REPLACE FUNCTION public.audit_rights_and_publish_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid;
  v_project_id uuid;
  v_actor_id uuid;
  v_event_name text;
  v_entity_id text;
  v_details jsonb;
BEGIN
  IF TG_TABLE_NAME = 'asset_rights' THEN
    IF TG_OP = 'UPDATE'
       AND NEW.review_status IS NOT DISTINCT FROM OLD.review_status
       AND NEW.reviewer_id IS NOT DISTINCT FROM OLD.reviewer_id THEN
      RETURN NEW;
    END IF;
    SELECT ma.user_id, ma.project_id INTO v_user_id, v_project_id
    FROM public.media_assets ma WHERE ma.id = NEW.asset_id;
    v_actor_id := COALESCE(NEW.reviewer_id, auth.uid());
    v_event_name := 'media_rights_reviewed';
    v_entity_id := NEW.asset_id::text;
    v_details := jsonb_build_object(
      'review_status', NEW.review_status,
      'rights_class', NEW.rights_class,
      'commercial_use_allowed', NEW.commercial_use_allowed,
      'evidence_present', (NEW.evidence_url IS NOT NULL OR NEW.evidence_storage_path IS NOT NULL)
    );
  ELSE
    IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
      RETURN NEW;
    END IF;
    SELECT p.user_id INTO v_user_id
    FROM public.projects p WHERE p.id = NEW.project_id;
    v_project_id := NEW.project_id;
    v_actor_id := COALESCE(NEW.approved_by, auth.uid());
    v_event_name := 'publish_attempt_status_changed';
    v_entity_id := NEW.id::text;
    v_details := jsonb_build_object(
      'status', NEW.status,
      'platform', NEW.platform,
      'platform_operation_id', NEW.platform_operation_id,
      'error_code', NEW.error_code
    );
  END IF;

  IF v_user_id IS NOT NULL THEN
    INSERT INTO public.audit_events (
      user_id, project_id, actor_id, entity_type, entity_id, event_name, details
    ) VALUES (
      v_user_id, v_project_id, v_actor_id, TG_TABLE_NAME, v_entity_id, v_event_name, v_details
    );
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS audit_asset_rights_changes ON public.asset_rights;
CREATE TRIGGER audit_asset_rights_changes
  AFTER INSERT OR UPDATE ON public.asset_rights
  FOR EACH ROW EXECUTE FUNCTION public.audit_rights_and_publish_changes();
DROP TRIGGER IF EXISTS audit_publish_attempt_changes ON public.publish_attempts;
CREATE TRIGGER audit_publish_attempt_changes
  AFTER INSERT OR UPDATE ON public.publish_attempts
  FOR EACH ROW EXECUTE FUNCTION public.audit_rights_and_publish_changes();
REVOKE ALL ON FUNCTION public.audit_rights_and_publish_changes() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER content_policy_reviews_immutable_guard
  BEFORE UPDATE OR DELETE ON public.content_policy_reviews
  FOR EACH ROW EXECUTE FUNCTION public.prevent_growth_history_mutation();
CREATE TRIGGER youtube_analytics_immutable_guard
  BEFORE UPDATE OR DELETE ON public.youtube_analytics_snapshots
  FOR EACH ROW EXECUTE FUNCTION public.prevent_growth_history_mutation();
CREATE TRIGGER audit_events_immutable_guard
  BEFORE UPDATE OR DELETE ON public.audit_events
  FOR EACH ROW EXECUTE FUNCTION public.prevent_growth_history_mutation();
CREATE TRIGGER production_job_events_immutable_guard
  BEFORE UPDATE OR DELETE ON public.production_job_events
  FOR EACH ROW EXECUTE FUNCTION public.prevent_growth_history_mutation();
