ALTER TABLE public.render_manifests
  ADD COLUMN input_manifest jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.production_jobs
  ADD COLUMN progress jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE OR REPLACE FUNCTION public.fail_exhausted_production_job(_project_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_job public.production_jobs%ROWTYPE;
  v_render_manifest_id uuid;
  v_now timestamptz := clock_timestamp();
  v_error text := 'Worker lease expired after the maximum number of attempts.';
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR _project_id IS NULL THEN
    RAISE EXCEPTION 'Invalid exhausted production job recovery request';
  END IF;

  SELECT * INTO v_job
  FROM public.production_jobs
  WHERE project_id = _project_id
    AND job_type IN ('pipeline', 'voiceover', 'render')
    AND status = 'running'
    AND lease_until IS NOT NULL
    AND lease_until <= v_now
    AND attempt_count >= max_attempts
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  UPDATE public.job_attempts
  SET status = 'failed',
      error_class = 'worker_lost',
      error_message = v_error,
      ended_at = v_now
  WHERE job_id = v_job.id
    AND attempt_number = v_job.attempt_count
    AND status = 'running';

  UPDATE public.production_jobs
  SET status = 'failed',
      error_class = 'worker_lost',
      error_message = v_error,
      completed_at = v_now,
      lease_until = NULL,
      worker_id = NULL,
      updated_at = v_now
  WHERE id = v_job.id;

  UPDATE public.production_runs
  SET status = 'failed', completed_at = v_now
  WHERE id = v_job.run_id;

  UPDATE public.content_missions
  SET status = 'blocked', updated_at = v_now
  WHERE id = (SELECT mission_id FROM public.production_runs WHERE id = v_job.run_id);

  UPDATE public.projects
  SET bg_status = 'failed', bg_error = v_error, updated_at = v_now
  WHERE id = v_job.project_id;

  IF v_job.job_type = 'render' THEN
    v_render_manifest_id := nullif(v_job.input_manifest->>'renderManifestId', '')::uuid;
    UPDATE public.render_manifests
    SET status = 'failed',
        rights_check_result = jsonb_build_object('error', v_error),
        completed_at = v_now
    WHERE id = v_render_manifest_id
      AND project_id = v_job.project_id
      AND status = 'rendering';
  END IF;

  INSERT INTO public.notifications(user_id, project_id, mission_id, job_id, kind, payload)
  SELECT p.user_id, p.id, r.mission_id, v_job.id, 'mission_blocked',
         jsonb_build_object(
           'runId', r.id,
           'jobId', v_job.id,
           'reason', 'worker_lost',
           'message', v_error
         )
  FROM public.projects p
  JOIN public.production_runs r ON r.id = v_job.run_id
  WHERE p.id = v_job.project_id;

  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.fail_exhausted_production_job(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fail_exhausted_production_job(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.prevent_render_manifest_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.status IN ('completed', 'failed', 'blocked') THEN
    RAISE EXCEPTION 'Terminal render manifests are immutable';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.project_id IS DISTINCT FROM OLD.project_id
     OR NEW.job_id IS DISTINCT FROM OLD.job_id
     OR NEW.input_hash IS DISTINCT FROM OLD.input_hash
     OR NEW.input_manifest IS DISTINCT FROM OLD.input_manifest THEN
    RAISE EXCEPTION 'Render manifest identity and inputs are immutable';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.prevent_render_manifest_mutation() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.queue_render_production_job(
  _manifest_id uuid,
  _job_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_manifest public.render_manifests%ROWTYPE;
  v_project public.projects%ROWTYPE;
  v_mission public.content_missions%ROWTYPE;
  v_run public.production_runs%ROWTYPE;
  v_job public.production_jobs%ROWTYPE;
  v_run_number integer;
  v_job_manifest jsonb;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR _manifest_id IS NULL OR _job_id IS NULL THEN
    RAISE EXCEPTION 'Invalid render job queue request';
  END IF;

  SELECT * INTO v_manifest
  FROM public.render_manifests
  WHERE id = _manifest_id AND status = 'rendering'
  FOR UPDATE;
  IF NOT FOUND
     OR jsonb_typeof(v_manifest.input_manifest) IS DISTINCT FROM 'object'
     OR jsonb_typeof(v_manifest.input_manifest->'timeline') IS DISTINCT FROM 'object'
     OR jsonb_typeof(v_manifest.input_manifest->'assetChecksums') IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Render manifest is missing durable timeline inputs';
  END IF;

  SELECT * INTO v_project FROM public.projects
  WHERE id = v_manifest.project_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Render project is unavailable'; END IF;

  SELECT * INTO v_mission FROM public.content_missions
  WHERE project_id = v_project.id
  FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.content_missions(
      user_id, channel_id, project_id, title, intent, status
    ) VALUES (
      v_project.user_id, v_project.channel_id, v_project.id,
      coalesce(nullif(v_project.title, ''), 'Untitled'), coalesce(v_project.topic, ''), 'queued'
    )
    RETURNING * INTO v_mission;
  END IF;

  SELECT * INTO v_run
  FROM public.production_runs
  WHERE mission_id = v_mission.id AND status = 'awaiting_render'
  ORDER BY run_number DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    IF EXISTS (
      SELECT 1 FROM public.production_jobs
      WHERE project_id = v_project.id AND job_type = 'render'
        AND status IN ('queued', 'running', 'retry_wait')
    ) THEN
      RAISE EXCEPTION 'A render job is already active for this project';
    END IF;
    SELECT coalesce(max(run_number), 0) + 1 INTO v_run_number
    FROM public.production_runs WHERE mission_id = v_mission.id;
    INSERT INTO public.production_runs(
      mission_id, project_id, run_number, run_kind, status, input_manifest, input_hash
    ) VALUES (
      v_mission.id, v_project.id, v_run_number, 'manual_rerun', 'queued',
      v_manifest.input_manifest, v_manifest.input_hash
    )
    RETURNING * INTO v_run;
  ELSE
    IF EXISTS (
      SELECT 1 FROM public.production_jobs
      WHERE run_id = v_run.id AND job_type = 'render'
        AND status IN ('queued', 'running', 'retry_wait')
    ) THEN
      RAISE EXCEPTION 'A render job is already active for this production run';
    END IF;
    UPDATE public.production_runs
    SET status = 'queued'
    WHERE id = v_run.id;
  END IF;

  UPDATE public.content_missions
  SET status = 'in_progress', updated_at = v_now
  WHERE id = v_mission.id;

  v_job_manifest := jsonb_build_object(
    'renderManifestId', v_manifest.id,
    'timeline', v_manifest.input_manifest->'timeline',
    'assetChecksums', v_manifest.input_manifest->'assetChecksums'
  );
  INSERT INTO public.production_jobs(
    id, run_id, project_id, job_type, idempotency_key, input_manifest, input_hash
  ) VALUES (
    _job_id, v_run.id, v_project.id, 'render',
    'render:' || v_manifest.id::text, v_job_manifest, v_manifest.input_hash
  )
  ON CONFLICT (idempotency_key) DO NOTHING;

  SELECT * INTO v_job FROM public.production_jobs
  WHERE idempotency_key = 'render:' || v_manifest.id::text;
  IF NOT FOUND THEN RAISE EXCEPTION 'Could not queue the durable render job'; END IF;

  RETURN jsonb_build_object(
    'jobId', v_job.id,
    'runId', v_job.run_id,
    'projectId', v_job.project_id,
    'status', v_job.status
  );
END;
$$;
REVOKE ALL ON FUNCTION public.queue_render_production_job(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.queue_render_production_job(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.cancel_render_production_job(
  _job_id uuid,
  _user_id uuid
)
RETURNS boolean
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
     OR _job_id IS NULL OR _user_id IS NULL THEN
    RAISE EXCEPTION 'Invalid render job cancellation request';
  END IF;
  SELECT j.* INTO v_job
  FROM public.production_jobs j
  JOIN public.projects p ON p.id = j.project_id
  WHERE j.id = _job_id AND j.job_type = 'render' AND p.user_id = _user_id
  FOR UPDATE OF j;
  IF NOT FOUND THEN RETURN false; END IF;
  IF v_job.status NOT IN ('queued', 'running', 'retry_wait') THEN RETURN false; END IF;

  SELECT * INTO v_run FROM public.production_runs WHERE id = v_job.run_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Render production run is missing'; END IF;

  UPDATE public.job_attempts
  SET status = 'failed',
      error_class = 'cancelled',
      error_message = 'Render cancelled by the project owner.',
      ended_at = v_now
  WHERE job_id = v_job.id AND status = 'running';
  UPDATE public.production_jobs
  SET status = 'cancelled',
      error_class = 'cancelled',
      error_message = 'Render cancelled by the project owner.',
      completed_at = v_now,
      lease_until = NULL,
      worker_id = NULL,
      progress = jsonb_build_object('stage', 'cancelled', 'percent', 0),
      updated_at = v_now
  WHERE id = v_job.id;
  UPDATE public.production_runs
  SET status = 'cancelled', completed_at = v_now
  WHERE id = v_run.id;
  UPDATE public.content_missions
  SET status = 'cancelled', updated_at = v_now
  WHERE id = v_run.mission_id;
  UPDATE public.render_manifests
  SET status = 'failed',
      rights_check_result = jsonb_build_object('error', 'Render cancelled by the project owner.'),
      completed_at = v_now
  WHERE id = nullif(v_job.input_manifest->>'renderManifestId', '')::uuid
    AND project_id = v_job.project_id AND status = 'rendering';
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.cancel_render_production_job(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_render_production_job(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.claim_render_production_job(
  _worker_id text,
  _lease_seconds integer DEFAULT 150
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_job public.production_jobs%ROWTYPE;
  v_attempt_id uuid;
  v_now timestamptz := clock_timestamp();
  v_exhausted_project_id uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR _worker_id IS NULL OR length(_worker_id) > 200
     OR _lease_seconds NOT BETWEEN 30 AND 900 THEN
    RAISE EXCEPTION 'Invalid render worker claim request';
  END IF;

  SELECT project_id INTO v_exhausted_project_id
  FROM public.production_jobs
  WHERE job_type = 'render' AND status = 'running'
    AND lease_until IS NOT NULL AND lease_until <= v_now
    AND attempt_count >= max_attempts
  ORDER BY created_at
  LIMIT 1;
  IF FOUND AND public.fail_exhausted_production_job(v_exhausted_project_id) THEN
    RETURN jsonb_build_object('recovered', true);
  END IF;

  SELECT * INTO v_job
  FROM public.production_jobs
  WHERE job_type = 'render'
    AND status IN ('queued', 'retry_wait', 'running')
    AND available_at <= v_now
    AND attempt_count < max_attempts
    AND (status <> 'running' OR lease_until IS NULL OR lease_until <= v_now)
  ORDER BY created_at
  LIMIT 1
  FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;

  UPDATE public.job_attempts
  SET status = 'abandoned', ended_at = v_now
  WHERE job_id = v_job.id AND status = 'running';
  UPDATE public.production_jobs
  SET status = 'running',
      attempt_count = attempt_count + 1,
      worker_id = _worker_id,
      lease_until = v_now + make_interval(secs => _lease_seconds),
      heartbeat_at = v_now,
      started_at = coalesce(started_at, v_now),
      progress = jsonb_build_object('stage', 'preparing', 'percent', 0),
      updated_at = v_now
  WHERE id = v_job.id
  RETURNING * INTO v_job;
  UPDATE public.production_runs
  SET status = 'running', started_at = coalesce(started_at, v_now)
  WHERE id = v_job.run_id;
  UPDATE public.content_missions
  SET status = 'in_progress', updated_at = v_now
  WHERE id = (SELECT mission_id FROM public.production_runs WHERE id = v_job.run_id);
  INSERT INTO public.job_attempts(job_id, attempt_number, worker_id, status)
  VALUES (v_job.id, v_job.attempt_count, _worker_id, 'running')
  RETURNING id INTO v_attempt_id;

  RETURN jsonb_build_object(
    'id', v_job.id,
    'projectId', v_job.project_id,
    'runId', v_job.run_id,
    'inputHash', v_job.input_hash,
    'attemptId', v_attempt_id,
    'attemptCount', v_job.attempt_count,
    'maxAttempts', v_job.max_attempts,
    'workerId', v_job.worker_id,
    'startedAt', v_job.started_at
  );
END;
$$;
REVOKE ALL ON FUNCTION public.claim_render_production_job(text, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_render_production_job(text, integer) TO service_role;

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
  v_render public.render_manifests%ROWTYPE;
  v_project public.projects%ROWTYPE;
  v_manifest_id uuid;
  v_output_path text;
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

  IF v_job.job_type = 'render' THEN
    IF nullif(_output_manifest->>'renderManifestId', '') IS NULL
       OR _output_manifest->>'renderManifestId' IS DISTINCT FROM v_job.input_manifest->>'renderManifestId'
       OR _output_manifest->>'technicalQcStatus' IS DISTINCT FROM 'passed'
       OR _output_manifest->>'qualityStatus' NOT IN ('PASS', 'WARN')
       OR coalesce(_output_manifest->>'outputHash', '') !~ '^[a-f0-9]{64}$' THEN
      RAISE EXCEPTION 'A render job requires a verified output hash and passing technical QC';
    END IF;
    v_manifest_id := (_output_manifest->>'renderManifestId')::uuid;
    v_output_path := _output_manifest->>'outputPath';
    SELECT * INTO v_project FROM public.projects WHERE id = v_job.project_id;
    IF NOT FOUND
       OR v_output_path IS NULL
       OR v_output_path NOT LIKE
         ('storage://generated-assets/' || v_project.user_id::text || '/' ||
          v_project.id::text || '/render-outputs/%')
       OR position('..' in v_output_path) > 0
       OR position(E'\\' in v_output_path) > 0 THEN
      RAISE EXCEPTION 'Render output must use the project-owned storage namespace';
    END IF;
    SELECT * INTO v_render FROM public.render_manifests
    WHERE id = v_manifest_id
      AND project_id = v_job.project_id
      AND status = 'rendering'
      AND input_hash = v_job.input_hash
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Active render manifest is missing or has changed'; END IF;
    UPDATE public.render_manifests
    SET status = 'completed',
        output_hash = _output_manifest->>'outputHash',
        output_path = v_output_path,
        technical_qc_status = _output_manifest->>'qualityStatus',
        rights_check_result = jsonb_build_object(
          'status', 'pending_review',
          'checked_at', v_now
        ),
        completed_at = v_now
    WHERE id = v_manifest_id;
  ELSIF v_job.job_type IN ('pipeline', 'voiceover') THEN
    UPDATE public.production_runs
    SET status = 'awaiting_render', completed_at = NULL
    WHERE id = v_run.id;
    UPDATE public.content_missions
    SET status = 'in_progress', updated_at = v_now
    WHERE id = v_run.mission_id;
    UPDATE public.job_attempts
    SET status = 'succeeded', ended_at = v_now
    WHERE id = _attempt_id AND job_id = v_job.id AND attempt_number = v_job.attempt_count;
    IF NOT FOUND THEN RAISE EXCEPTION 'Production job attempt is missing'; END IF;
    UPDATE public.production_jobs
    SET status = 'succeeded', completed_at = v_now, lease_until = NULL,
        output_manifest = _output_manifest, updated_at = v_now
    WHERE id = v_job.id;
    UPDATE public.projects
    SET bg_status = 'idle', bg_note = 'Editorial preflight complete; rendering is still required.'
    WHERE id = v_job.project_id;
    INSERT INTO public.notifications(user_id, project_id, mission_id, job_id, kind, payload)
    SELECT p.user_id, p.id, v_run.mission_id, v_job.id, 'render_required',
           jsonb_build_object('runId', v_run.id, 'stage', v_job.job_type)
    FROM public.projects p WHERE p.id = v_job.project_id;
    RETURN;
  ELSE
    RAISE EXCEPTION 'Unsupported production job type';
  END IF;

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
      output_manifest = _output_manifest, progress = jsonb_build_object('stage', 'completed', 'percent', 100),
      updated_at = v_now
  WHERE id = v_job.id;
  UPDATE public.projects SET bg_status = 'done' WHERE id = v_job.project_id;
  INSERT INTO public.notifications(user_id, project_id, mission_id, job_id, kind, payload)
  SELECT p.user_id, p.id, v_run.mission_id, v_job.id, 'production_completed',
         jsonb_build_object('runId', v_run.id, 'renderManifestId', v_manifest_id)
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
  v_manifest_id uuid;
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
      available_at = _available_at,
      completed_at = CASE WHEN _status = 'retry_wait' THEN NULL ELSE v_now END,
      lease_until = NULL, worker_id = NULL, updated_at = v_now
  WHERE id = v_job.id;

  IF v_job.job_type = 'render' AND _status <> 'retry_wait' THEN
    v_manifest_id := nullif(v_job.input_manifest->>'renderManifestId', '')::uuid;
    UPDATE public.render_manifests
    SET status = CASE WHEN _status = 'blocked' THEN 'blocked' ELSE 'failed' END,
        rights_check_result = jsonb_build_object('error', _error_message),
        completed_at = v_now
    WHERE id = v_manifest_id AND project_id = v_job.project_id AND status = 'rendering';
  END IF;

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
