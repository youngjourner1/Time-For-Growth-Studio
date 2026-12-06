CREATE TABLE IF NOT EXISTS public.content_missions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  channel_id uuid REFERENCES public.channels(id) ON DELETE SET NULL,
  project_id uuid NOT NULL UNIQUE REFERENCES public.projects(id) ON DELETE CASCADE,
  title text NOT NULL,
  intent text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned', 'queued', 'in_progress', 'blocked', 'completed', 'cancelled')),
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.calendar_slots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  channel_id uuid REFERENCES public.channels(id) ON DELETE CASCADE,
  local_time time NOT NULL,
  timezone text NOT NULL,
  recurrence jsonb NOT NULL DEFAULT '{"frequency":"weekly","weekdays":[1,2,3,4,5,6,7]}'::jsonb,
  mission_template jsonb NOT NULL,
  late_policy text NOT NULL DEFAULT 'run_next_tick'
    CHECK (late_policy IN ('run_next_tick', 'skip_after_grace', 'require_review')),
  grace_minutes integer NOT NULL DEFAULT 120 CHECK (grace_minutes BETWEEN 0 AND 10080),
  last_processed_local_date date,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (timezone <> '')
);

CREATE OR REPLACE FUNCTION public.validate_calendar_slot_values()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_weekdays jsonb;
  v_weekday jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = NEW.timezone) THEN
    RAISE EXCEPTION 'Calendar timezone must be a recognized IANA timezone';
  END IF;
  IF jsonb_typeof(NEW.recurrence) IS DISTINCT FROM 'object'
     OR NEW.recurrence->>'frequency' NOT IN ('daily', 'weekly') THEN
    RAISE EXCEPTION 'Calendar recurrence must be daily or weekly';
  END IF;
  IF NEW.recurrence->>'frequency' = 'weekly' THEN
    v_weekdays := NEW.recurrence->'weekdays';
    IF jsonb_typeof(v_weekdays) IS DISTINCT FROM 'array'
       OR jsonb_array_length(v_weekdays) = 0 THEN
      RAISE EXCEPTION 'Weekly calendar slots require at least one weekday';
    END IF;
    FOR v_weekday IN SELECT jsonb_array_elements(v_weekdays)
    LOOP
      IF jsonb_typeof(v_weekday) IS DISTINCT FROM 'number'
         OR (v_weekday::text)::integer NOT BETWEEN 1 AND 7 THEN
        RAISE EXCEPTION 'Calendar weekdays must use ISO weekday numbers from 1 to 7';
      END IF;
    END LOOP;
  END IF;
  IF jsonb_typeof(NEW.mission_template) IS DISTINCT FROM 'object'
     OR nullif(btrim(NEW.mission_template->>'title'), '') IS NULL
     OR nullif(btrim(NEW.mission_template->>'topic'), '') IS NULL
     OR coalesce((NEW.mission_template->>'durationMinutes')::integer, 8) NOT BETWEEN 1 AND 180 THEN
    RAISE EXCEPTION 'Calendar mission template requires a title, topic, and valid duration';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS calendar_slot_values_guard ON public.calendar_slots;
CREATE TRIGGER calendar_slot_values_guard
  BEFORE INSERT OR UPDATE OF local_time, timezone, recurrence, mission_template, late_policy, grace_minutes
  ON public.calendar_slots
  FOR EACH ROW EXECUTE FUNCTION public.validate_calendar_slot_values();
REVOKE ALL ON FUNCTION public.validate_calendar_slot_values() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.reset_calendar_slot_cursor()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT NEW.enabled THEN
      NEW.last_processed_local_date := (clock_timestamp() AT TIME ZONE NEW.timezone)::date;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.enabled IS DISTINCT FROM OLD.enabled THEN
    IF NOT NEW.enabled THEN
      NEW.last_processed_local_date := (clock_timestamp() AT TIME ZONE NEW.timezone)::date;
    ELSE
      NEW.last_processed_local_date := (clock_timestamp() AT TIME ZONE NEW.timezone)::date - 1;
    END IF;
  ELSIF NEW.timezone IS DISTINCT FROM OLD.timezone
     OR NEW.local_time IS DISTINCT FROM OLD.local_time
     OR NEW.recurrence IS DISTINCT FROM OLD.recurrence THEN
    IF NEW.enabled THEN
      NEW.last_processed_local_date := NULL;
    ELSE
      NEW.last_processed_local_date := (clock_timestamp() AT TIME ZONE NEW.timezone)::date;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS calendar_slot_cursor_guard ON public.calendar_slots;
CREATE TRIGGER calendar_slot_cursor_guard
  BEFORE INSERT OR UPDATE OF enabled, timezone, local_time, recurrence
  ON public.calendar_slots
  FOR EACH ROW EXECUTE FUNCTION public.reset_calendar_slot_cursor();
REVOKE ALL ON FUNCTION public.reset_calendar_slot_cursor() FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.calendar_occurrences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slot_id uuid NOT NULL REFERENCES public.calendar_slots(id) ON DELETE CASCADE,
  occurrence_key text NOT NULL UNIQUE,
  scheduled_local_date date NOT NULL,
  scheduled_local_time time NOT NULL,
  timezone text NOT NULL,
  scheduled_at timestamptz,
  dst_resolution text NOT NULL CHECK (dst_resolution IN ('normal', 'ambiguous_earlier', 'skipped_gap')),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'mission_created', 'skipped', 'missed', 'needs_review')),
  mission_id uuid REFERENCES public.content_missions(id) ON DELETE SET NULL,
  processed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (length(occurrence_key) <= 300),
  CHECK ((dst_resolution = 'skipped_gap' AND scheduled_at IS NULL)
      OR (dst_resolution <> 'skipped_gap' AND scheduled_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS calendar_occurrences_due_idx
  ON public.calendar_occurrences(status, scheduled_at)
  WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS public.production_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mission_id uuid NOT NULL REFERENCES public.content_missions(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  run_number integer NOT NULL CHECK (run_number > 0),
  run_kind text NOT NULL DEFAULT 'initial'
    CHECK (run_kind IN ('initial', 'retry', 'repair', 'manual_rerun', 'new_version')),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'retry_wait', 'succeeded', 'failed', 'blocked', 'cancelled')),
  input_manifest jsonb NOT NULL,
  input_hash text NOT NULL CHECK (input_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  completed_at timestamptz,
  UNIQUE (mission_id, run_number)
);
CREATE INDEX IF NOT EXISTS production_runs_project_created_idx
  ON public.production_runs(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.production_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.production_runs(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  job_type text NOT NULL,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'retry_wait', 'succeeded', 'failed', 'blocked', 'cancelled')),
  idempotency_key text NOT NULL UNIQUE,
  input_manifest jsonb NOT NULL,
  input_hash text NOT NULL CHECK (input_hash ~ '^[a-f0-9]{64}$'),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  max_attempts integer NOT NULL DEFAULT 6 CHECK (max_attempts BETWEEN 1 AND 20),
  retry_policy jsonb NOT NULL DEFAULT '{"baseDelaySeconds":60,"maxDelaySeconds":3600}'::jsonb,
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  heartbeat_at timestamptz,
  worker_id text,
  output_manifest jsonb,
  error_class text,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS production_jobs_runnable_idx
  ON public.production_jobs(status, available_at, lease_until, created_at);
CREATE INDEX IF NOT EXISTS production_jobs_project_status_idx
  ON public.production_jobs(project_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.job_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES public.production_jobs(id) ON DELETE CASCADE,
  attempt_number integer NOT NULL CHECK (attempt_number > 0),
  worker_id text NOT NULL,
  status text NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'succeeded', 'retry_wait', 'failed', 'abandoned')),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  error_class text,
  error_message text,
  UNIQUE (job_id, attempt_number)
);

CREATE TABLE IF NOT EXISTS public.stage_outputs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.production_runs(id) ON DELETE CASCADE,
  stage text NOT NULL,
  idempotency_key text NOT NULL,
  input_hash text NOT NULL CHECK (input_hash ~ '^[a-f0-9]{64}$'),
  output_manifest jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, stage, idempotency_key)
);

CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  project_id uuid REFERENCES public.projects(id) ON DELETE CASCADE,
  mission_id uuid REFERENCES public.content_missions(id) ON DELETE CASCADE,
  job_id uuid REFERENCES public.production_jobs(id) ON DELETE CASCADE,
  kind text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notifications_user_unread_idx
  ON public.notifications(user_id, created_at DESC)
  WHERE read_at IS NULL;

CREATE OR REPLACE FUNCTION public.prevent_production_run_manifest_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.input_manifest IS DISTINCT FROM OLD.input_manifest
     OR NEW.input_hash IS DISTINCT FROM OLD.input_hash THEN
    RAISE EXCEPTION 'Production run input manifests are immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER production_run_manifest_immutable
  BEFORE UPDATE ON public.production_runs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_production_run_manifest_change();
REVOKE ALL ON FUNCTION public.prevent_production_run_manifest_change() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.enforce_mission_calendar_ownership()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_owner uuid;
BEGIN
  IF TG_TABLE_NAME = 'content_missions' THEN
    SELECT user_id INTO v_owner FROM public.projects WHERE id = NEW.project_id;
    IF v_owner IS DISTINCT FROM NEW.user_id THEN
      RAISE EXCEPTION 'Mission project must belong to the mission owner';
    END IF;
    IF NEW.channel_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.channels c WHERE c.id = NEW.channel_id AND c.user_id = NEW.user_id
    ) THEN
      RAISE EXCEPTION 'Mission channel must belong to the mission owner';
    END IF;
  ELSIF NEW.channel_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.channels c WHERE c.id = NEW.channel_id AND c.user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'Calendar channel must belong to the slot owner';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS content_missions_owner_guard ON public.content_missions;
CREATE TRIGGER content_missions_owner_guard
  BEFORE INSERT OR UPDATE OF user_id, channel_id, project_id
  ON public.content_missions
  FOR EACH ROW EXECUTE FUNCTION public.enforce_mission_calendar_ownership();
DROP TRIGGER IF EXISTS calendar_slots_owner_guard ON public.calendar_slots;
CREATE TRIGGER calendar_slots_owner_guard
  BEFORE INSERT OR UPDATE OF user_id, channel_id
  ON public.calendar_slots
  FOR EACH ROW EXECUTE FUNCTION public.enforce_mission_calendar_ownership();
REVOKE ALL ON FUNCTION public.enforce_mission_calendar_ownership() FROM PUBLIC, anon, authenticated;

ALTER TABLE public.content_missions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_occurrences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stage_outputs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.content_missions, public.calendar_slots TO authenticated;
GRANT SELECT ON public.calendar_occurrences, public.production_runs, public.production_jobs,
  public.job_attempts, public.stage_outputs TO authenticated;
GRANT SELECT, UPDATE ON public.notifications TO authenticated;
GRANT ALL ON public.content_missions, public.calendar_slots, public.calendar_occurrences,
  public.production_runs, public.production_jobs, public.job_attempts, public.stage_outputs,
  public.notifications TO service_role;

CREATE POLICY "own content missions" ON public.content_missions
  FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "own calendar slots" ON public.calendar_slots
  FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "read own calendar occurrences" ON public.calendar_occurrences
  FOR SELECT TO authenticated USING (
    EXISTS (SELECT 1 FROM public.calendar_slots s WHERE s.id = slot_id AND s.user_id = auth.uid())
  );
CREATE POLICY "read own production runs" ON public.production_runs
  FOR SELECT TO authenticated USING (public.owns_project(project_id));
CREATE POLICY "read own production jobs" ON public.production_jobs
  FOR SELECT TO authenticated USING (public.owns_project(project_id));
CREATE POLICY "read own job attempts" ON public.job_attempts
  FOR SELECT TO authenticated USING (
    EXISTS (SELECT 1 FROM public.production_jobs j WHERE j.id = job_id AND public.owns_project(j.project_id))
  );
CREATE POLICY "read own stage outputs" ON public.stage_outputs
  FOR SELECT TO authenticated USING (
    EXISTS (SELECT 1 FROM public.production_runs r WHERE r.id = run_id AND public.owns_project(r.project_id))
  );
CREATE POLICY "own notifications" ON public.notifications
  FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "mark own notifications read" ON public.notifications
  FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

CREATE OR REPLACE FUNCTION public.queue_project_production(
  _project_id uuid,
  _job_type text,
  _input_manifest jsonb,
  _input_hash text,
  _idempotency_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_project public.projects%ROWTYPE;
  v_mission public.content_missions%ROWTYPE;
  v_run_id uuid;
  v_job_id uuid;
  v_run_number integer;
BEGIN
  IF auth.uid() IS NULL OR _job_type IS NULL OR _job_type NOT IN ('pipeline', 'voiceover')
     OR _input_hash !~ '^[a-f0-9]{64}$'
     OR _idempotency_key IS NULL OR length(_idempotency_key) > 160
     OR jsonb_typeof(_input_manifest) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid production queue request';
  END IF;
  IF _job_type = 'voiceover' AND jsonb_typeof(_input_manifest->'task') IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Voiceover task manifest is missing';
  END IF;

  SELECT * INTO v_project FROM public.projects
  WHERE id = _project_id AND user_id = auth.uid()
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Project not found'; END IF;

  SELECT id, run_id INTO v_job_id, v_run_id
  FROM public.production_jobs
  WHERE idempotency_key = _idempotency_key AND project_id = v_project.id;
  IF FOUND THEN
    RETURN jsonb_build_object('mission_id', (
      SELECT mission_id FROM public.production_runs WHERE id = v_run_id
    ), 'run_id', v_run_id, 'job_id', v_job_id, 'reused', true);
  END IF;
  IF v_project.bg_status = 'running' THEN
    RAISE EXCEPTION 'Project production is already running';
  END IF;

  INSERT INTO public.content_missions(user_id, channel_id, project_id, title, intent, status)
  VALUES (v_project.user_id, v_project.channel_id, v_project.id, v_project.title, v_project.topic, 'queued')
  ON CONFLICT (project_id) DO UPDATE
    SET status = 'queued', updated_at = now()
  RETURNING * INTO v_mission;

  SELECT COALESCE(MAX(run_number), 0) + 1 INTO v_run_number
  FROM public.production_runs WHERE mission_id = v_mission.id;
  INSERT INTO public.production_runs(
    mission_id, project_id, run_number, run_kind, input_manifest, input_hash
  ) VALUES (
    v_mission.id, v_project.id, v_run_number,
    CASE WHEN v_run_number = 1 THEN 'initial' ELSE 'retry' END,
    _input_manifest, _input_hash
  ) RETURNING id INTO v_run_id;
  INSERT INTO public.production_jobs(
    run_id, project_id, job_type, idempotency_key, input_manifest, input_hash
  ) VALUES (
    v_run_id, v_project.id, _job_type, _idempotency_key, _input_manifest, _input_hash
  ) RETURNING id INTO v_job_id;

  UPDATE public.projects
  SET bg_status = 'running',
      bg_error = NULL,
      bg_attempts = 0,
      pipeline = CASE WHEN _job_type = 'voiceover'
        THEN coalesce(pipeline, '{}'::jsonb) || jsonb_build_object('background_task', _input_manifest->'task')
        ELSE pipeline END
  WHERE id = v_project.id;
  UPDATE public.content_missions SET status = 'in_progress', updated_at = now()
  WHERE id = v_mission.id;

  RETURN jsonb_build_object('mission_id', v_mission.id, 'run_id', v_run_id, 'job_id', v_job_id, 'reused', false);
END;
$$;
REVOKE ALL ON FUNCTION public.queue_project_production(uuid, text, jsonb, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.queue_project_production(uuid, text, jsonb, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.record_production_stage_output(
  _run_id uuid,
  _stage text,
  _idempotency_key text,
  _input_hash text,
  _output_manifest jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_existing public.stage_outputs%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR _stage IS NULL OR length(_stage) > 80
     OR _idempotency_key IS NULL OR length(_idempotency_key) > 160
     OR _input_hash !~ '^[a-f0-9]{64}$'
     OR jsonb_typeof(_output_manifest) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid stage output request';
  END IF;

  INSERT INTO public.stage_outputs(run_id, stage, idempotency_key, input_hash, output_manifest)
  VALUES (_run_id, _stage, _idempotency_key, _input_hash, _output_manifest)
  ON CONFLICT (run_id, stage, idempotency_key) DO NOTHING;

  SELECT * INTO v_existing FROM public.stage_outputs
  WHERE run_id = _run_id AND stage = _stage AND idempotency_key = _idempotency_key;
  IF v_existing.input_hash IS DISTINCT FROM _input_hash
     OR v_existing.output_manifest IS DISTINCT FROM _output_manifest THEN
    RAISE EXCEPTION 'Stage output idempotency key was reused with different content';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.record_production_stage_output(uuid, text, text, text, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_production_stage_output(uuid, text, text, text, jsonb)
  TO service_role;

CREATE OR REPLACE FUNCTION public.complete_production_job(
  _job_id uuid,
  _worker_id text,
  _attempt_id uuid,
  _run_id uuid,
  _output_manifest jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_job public.production_jobs%ROWTYPE;
  v_run public.production_runs%ROWTYPE;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR jsonb_typeof(_output_manifest) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid job completion request';
  END IF;
  SELECT * INTO v_job FROM public.production_jobs
  WHERE id = _job_id AND run_id = _run_id AND worker_id = _worker_id AND status = 'running'
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Production job lease is no longer owned by this worker'; END IF;
  SELECT * INTO v_run FROM public.production_runs WHERE id = v_job.run_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Production run is missing'; END IF;

  UPDATE public.job_attempts
  SET status = 'succeeded', ended_at = v_now
  WHERE id = _attempt_id AND job_id = v_job.id AND attempt_number = v_job.attempt_count;
  IF NOT FOUND THEN RAISE EXCEPTION 'Production job attempt is missing'; END IF;
  UPDATE public.production_runs
  SET status = 'succeeded', completed_at = v_now
  WHERE id = v_run.id;
  UPDATE public.content_missions
  SET status = 'completed', updated_at = v_now
  WHERE id = v_run.mission_id;
  UPDATE public.production_jobs
  SET status = 'succeeded', completed_at = v_now, lease_until = NULL,
      output_manifest = _output_manifest, updated_at = v_now
  WHERE id = v_job.id;
  UPDATE public.projects SET bg_status = 'done' WHERE id = v_job.project_id;
  INSERT INTO public.notifications(user_id, project_id, mission_id, job_id, kind, payload)
  SELECT p.user_id, p.id, v_run.mission_id, v_job.id, 'mission_completed',
         jsonb_build_object('runId', v_run.id)
  FROM public.projects p WHERE p.id = v_job.project_id;
END;
$$;
REVOKE ALL ON FUNCTION public.complete_production_job(uuid, text, uuid, uuid, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_production_job(uuid, text, uuid, uuid, jsonb)
  TO service_role;

CREATE OR REPLACE FUNCTION public.record_production_job_failure(
  _job_id uuid,
  _worker_id text,
  _attempt_id uuid,
  _run_id uuid,
  _status text,
  _error_class text,
  _error_message text,
  _available_at timestamptz
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_job public.production_jobs%ROWTYPE;
  v_run public.production_runs%ROWTYPE;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR _status IS NULL
     OR _status NOT IN ('retry_wait', 'failed', 'blocked')
     OR _error_class IS NULL OR length(_error_class) > 80
     OR _error_message IS NULL OR length(_error_message) > 2000
     OR _available_at IS NULL THEN
    RAISE EXCEPTION 'Invalid job failure request';
  END IF;
  SELECT * INTO v_job FROM public.production_jobs
  WHERE id = _job_id AND run_id = _run_id AND worker_id = _worker_id AND status = 'running'
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Production job lease is no longer owned by this worker'; END IF;
  SELECT * INTO v_run FROM public.production_runs WHERE id = v_job.run_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Production run is missing'; END IF;

  UPDATE public.job_attempts
  SET status = CASE WHEN _status = 'retry_wait' THEN 'retry_wait' ELSE 'failed' END,
      ended_at = v_now, error_class = _error_class, error_message = _error_message
  WHERE id = _attempt_id AND job_id = v_job.id AND attempt_number = v_job.attempt_count;
  IF NOT FOUND THEN RAISE EXCEPTION 'Production job attempt is missing'; END IF;
  UPDATE public.production_runs
  SET status = _status, completed_at = CASE WHEN _status = 'retry_wait' THEN NULL ELSE v_now END
  WHERE id = v_run.id;
  UPDATE public.production_jobs
  SET status = _status, error_class = _error_class, error_message = _error_message,
      available_at = _available_at, lease_until = NULL, worker_id = NULL, updated_at = v_now
  WHERE id = v_job.id;

  IF _status <> 'retry_wait' THEN
    UPDATE public.content_missions SET status = 'blocked', updated_at = v_now
    WHERE id = v_run.mission_id;
    UPDATE public.projects SET bg_status = 'failed', bg_error = _error_message
    WHERE id = v_job.project_id;
    INSERT INTO public.notifications(user_id, project_id, mission_id, job_id, kind, payload)
    SELECT p.user_id, p.id, v_run.mission_id, v_job.id, 'mission_blocked',
           jsonb_build_object('errorClass', _error_class, 'message', _error_message)
    FROM public.projects p WHERE p.id = v_job.project_id;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.record_production_job_failure(
  uuid, text, uuid, uuid, text, text, text, timestamptz
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_production_job_failure(
  uuid, text, uuid, uuid, text, text, text, timestamptz
) TO service_role;

COMMENT ON TABLE public.content_missions IS
  'A durable user intention; a mission may have multiple immutable production runs.';
COMMENT ON TABLE public.production_jobs IS
  'Durable, leased work records consumed by the existing database-backed scheduled worker.';
COMMENT ON TABLE public.calendar_occurrences IS
  'Materialized local-time occurrences use unique normalized keys for DST-safe idempotency.';

CREATE OR REPLACE FUNCTION public.materialize_calendar_occurrence(
  _slot_id uuid,
  _occurrence_key text,
  _local_date date,
  _local_time time,
  _timezone text,
  _scheduled_at timestamptz,
  _dst_resolution text,
  _now timestamptz DEFAULT clock_timestamp()
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_slot public.calendar_slots%ROWTYPE;
  v_occurrence public.calendar_occurrences%ROWTYPE;
  v_project_id uuid;
  v_mission_id uuid;
  v_title text;
  v_topic text;
  v_duration integer;
  v_niche_pack_id text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR _occurrence_key IS NULL OR length(_occurrence_key) > 300
     OR _dst_resolution IS NULL
     OR _dst_resolution NOT IN ('normal', 'ambiguous_earlier', 'skipped_gap')
     OR ((_dst_resolution = 'skipped_gap') <> (_scheduled_at IS NULL)) THEN
    RAISE EXCEPTION 'Invalid calendar occurrence request';
  END IF;
  SELECT * INTO v_slot FROM public.calendar_slots
  WHERE id = _slot_id AND enabled
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Calendar slot is disabled or unavailable'; END IF;
  IF v_slot.timezone <> _timezone OR v_slot.local_time <> _local_time THEN
    RAISE EXCEPTION 'Occurrence local time or timezone does not match the calendar slot';
  END IF;

  INSERT INTO public.calendar_occurrences(
    slot_id, occurrence_key, scheduled_local_date, scheduled_local_time,
    timezone, scheduled_at, dst_resolution, status
  ) VALUES (
    _slot_id, _occurrence_key, _local_date, _local_time,
    _timezone, _scheduled_at, _dst_resolution, 'pending'
  )
  ON CONFLICT (occurrence_key) DO NOTHING;
  SELECT * INTO v_occurrence FROM public.calendar_occurrences
  WHERE occurrence_key = _occurrence_key
  FOR UPDATE;
  IF v_occurrence.slot_id <> _slot_id THEN
    RAISE EXCEPTION 'Calendar occurrence key belongs to a different slot';
  END IF;
  IF v_occurrence.status <> 'pending' THEN
    RETURN jsonb_build_object('occurrence_id', v_occurrence.id, 'status', v_occurrence.status);
  END IF;

  IF _dst_resolution = 'skipped_gap' THEN
    UPDATE public.calendar_occurrences
    SET status = 'skipped', processed_at = _now
    WHERE id = v_occurrence.id;
    INSERT INTO public.notifications(user_id, kind, payload)
    VALUES (
      v_slot.user_id, 'calendar_occurrence_skipped',
      jsonb_build_object('slotId', v_slot.id, 'occurrenceKey', _occurrence_key, 'reason', 'dst_gap')
    );
    RETURN jsonb_build_object('occurrence_id', v_occurrence.id, 'status', 'skipped');
  END IF;
  IF _scheduled_at > _now THEN
    RAISE EXCEPTION 'Future occurrences must not be materialized before their local time';
  END IF;
  IF v_slot.late_policy = 'skip_after_grace'
     AND _now > _scheduled_at + make_interval(mins => v_slot.grace_minutes) THEN
    UPDATE public.calendar_occurrences
    SET status = 'missed', processed_at = _now
    WHERE id = v_occurrence.id;
    INSERT INTO public.notifications(user_id, kind, payload)
    VALUES (
      v_slot.user_id, 'calendar_occurrence_missed',
      jsonb_build_object('slotId', v_slot.id, 'occurrenceKey', _occurrence_key)
    );
    RETURN jsonb_build_object('occurrence_id', v_occurrence.id, 'status', 'missed');
  END IF;
  IF v_slot.late_policy = 'require_review'
     AND _now > _scheduled_at + make_interval(mins => v_slot.grace_minutes) THEN
    UPDATE public.calendar_occurrences
    SET status = 'needs_review', processed_at = _now
    WHERE id = v_occurrence.id;
    INSERT INTO public.notifications(user_id, kind, payload)
    VALUES (
      v_slot.user_id, 'calendar_occurrence_needs_review',
      jsonb_build_object('slotId', v_slot.id, 'occurrenceKey', _occurrence_key)
    );
    RETURN jsonb_build_object('occurrence_id', v_occurrence.id, 'status', 'needs_review');
  END IF;

  v_title := nullif(btrim(v_slot.mission_template->>'title'), '');
  v_topic := nullif(btrim(v_slot.mission_template->>'topic'), '');
  v_duration := coalesce((v_slot.mission_template->>'durationMinutes')::integer, 8);
  v_niche_pack_id := coalesce(nullif(v_slot.mission_template->>'nichePackId', ''), 'universal');
  IF v_title IS NULL OR v_topic IS NULL OR v_duration NOT BETWEEN 1 AND 180 THEN
    RAISE EXCEPTION 'Calendar slot mission template requires a title, topic, and valid duration';
  END IF;

  INSERT INTO public.projects(
    user_id, channel_id, title, topic, duration_minutes, niche_pack_id, status
  ) VALUES (
    v_slot.user_id, v_slot.channel_id, v_title, v_topic, v_duration, v_niche_pack_id, 'draft'
  ) RETURNING id INTO v_project_id;
  INSERT INTO public.content_missions(user_id, channel_id, project_id, title, intent, status)
  VALUES (v_slot.user_id, v_slot.channel_id, v_project_id, v_title, v_topic, 'planned')
  RETURNING id INTO v_mission_id;

  UPDATE public.calendar_occurrences
  SET status = 'mission_created', mission_id = v_mission_id, processed_at = _now
  WHERE id = v_occurrence.id;
  RETURN jsonb_build_object(
    'occurrence_id', v_occurrence.id,
    'mission_id', v_mission_id,
    'project_id', v_project_id,
    'status', 'mission_created'
  );
END;
$$;
REVOKE ALL ON FUNCTION public.materialize_calendar_occurrence(
  uuid, text, date, time, text, timestamptz, text, timestamptz
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.materialize_calendar_occurrence(
  uuid, text, date, time, text, timestamptz, text, timestamptz
) TO service_role;
