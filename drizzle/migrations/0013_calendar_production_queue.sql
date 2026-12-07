UPDATE public.calendar_slots
SET enabled = false,
    updated_at = clock_timestamp()
WHERE enabled AND channel_id IS NULL;

INSERT INTO public.notifications(user_id, kind, payload)
SELECT user_id, 'calendar_slot_requires_channel',
       jsonb_build_object('slotId', id, 'message', 'Choose a channel before enabling this calendar slot.')
FROM public.calendar_slots
WHERE channel_id IS NULL;

UPDATE public.calendar_slots
SET mission_template = mission_template || jsonb_build_object(
      'contentFormat', coalesce(nullif(mission_template->>'contentFormat', ''), 'explainer'),
      'targetPlatform', coalesce(nullif(mission_template->>'targetPlatform', ''), 'youtube'),
      'autoProduction', coalesce(mission_template->'autoProduction', 'true'::jsonb),
      'autoPublishEnabled', coalesce(mission_template->'autoPublishEnabled', 'false'::jsonb),
      'reviewPolicy', coalesce(nullif(mission_template->>'reviewPolicy', ''), 'human_review_required')
    ),
    updated_at = clock_timestamp()
WHERE channel_id IS NOT NULL;

ALTER TABLE public.calendar_slots
  ADD CONSTRAINT calendar_slots_channel_required CHECK (channel_id IS NOT NULL) NOT VALID;

ALTER TABLE public.calendar_occurrences
  ADD COLUMN job_id uuid REFERENCES public.production_jobs(id) ON DELETE SET NULL,
  ADD COLUMN error_message text,
  ADD COLUMN failure_notified_at timestamptz;

ALTER TABLE public.calendar_occurrences
  DROP CONSTRAINT calendar_occurrences_status_check;
ALTER TABLE public.calendar_occurrences
  ADD CONSTRAINT calendar_occurrences_status_check
  CHECK (status IN ('pending', 'mission_created', 'production_queued', 'skipped', 'missed', 'needs_review', 'failed'));

ALTER TABLE public.production_runs
  DROP CONSTRAINT production_runs_status_check;
ALTER TABLE public.production_runs
  ADD CONSTRAINT production_runs_status_check
  CHECK (status IN ('queued', 'running', 'retry_wait', 'awaiting_render', 'succeeded', 'failed', 'blocked', 'cancelled'));

CREATE OR REPLACE FUNCTION public.validate_calendar_slot_values()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_weekdays jsonb;
  v_weekday jsonb;
BEGIN
  IF NEW.channel_id IS NULL THEN
    RAISE EXCEPTION 'Calendar slots require a channel';
  END IF;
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
     OR coalesce((NEW.mission_template->>'durationMinutes')::integer, 8) NOT BETWEEN 1 AND 180
     OR nullif(btrim(NEW.mission_template->>'contentFormat'), '') IS NULL
     OR NEW.mission_template->>'targetPlatform' IS DISTINCT FROM 'youtube'
     OR jsonb_typeof(NEW.mission_template->'autoProduction') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(NEW.mission_template->'autoPublishEnabled') IS DISTINCT FROM 'boolean'
     OR NEW.mission_template->>'reviewPolicy' IS DISTINCT FROM 'human_review_required' THEN
    RAISE EXCEPTION 'Calendar mission template is missing valid production settings';
  END IF;
  RETURN NEW;
END;
$$;

DROP FUNCTION public.materialize_calendar_occurrence(
  uuid, text, date, time, text, timestamptz, text, timestamptz
);

CREATE OR REPLACE FUNCTION public.materialize_calendar_occurrence(
  _slot_id uuid,
  _occurrence_key text,
  _local_date date,
  _local_time time,
  _timezone text,
  _scheduled_at timestamptz,
  _dst_resolution text,
  _input_manifest jsonb,
  _input_hash text,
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
  v_run_id uuid;
  v_job_id uuid;
  v_title text;
  v_topic text;
  v_duration integer;
  v_niche_pack_id text;
  v_auto_production boolean;
  v_idempotency_key text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR _occurrence_key IS NULL OR length(_occurrence_key) > 300
     OR _dst_resolution IS NULL
     OR _dst_resolution NOT IN ('normal', 'ambiguous_earlier', 'skipped_gap')
     OR ((_dst_resolution = 'skipped_gap') <> (_scheduled_at IS NULL))
     OR jsonb_typeof(_input_manifest) IS DISTINCT FROM 'object'
     OR _input_hash IS NULL OR _input_hash !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'Invalid calendar occurrence request';
  END IF;

  SELECT * INTO v_slot FROM public.calendar_slots
  WHERE id = _slot_id AND enabled
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Calendar slot is disabled or unavailable'; END IF;
  IF v_slot.channel_id IS NULL OR v_slot.timezone <> _timezone OR v_slot.local_time <> _local_time THEN
    RAISE EXCEPTION 'Calendar slot requires a valid channel and matching occurrence time';
  END IF;

  IF _input_manifest->>'slotId' IS DISTINCT FROM v_slot.id::text
     OR _input_manifest->>'occurrenceKey' IS DISTINCT FROM _occurrence_key
     OR _input_manifest->>'channelId' IS DISTINCT FROM v_slot.channel_id::text
     OR _input_manifest->>'userId' IS DISTINCT FROM v_slot.user_id::text
     OR _input_manifest->'missionTemplate' IS DISTINCT FROM v_slot.mission_template THEN
    RAISE EXCEPTION 'Calendar production input manifest does not match the saved slot';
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
    RETURN jsonb_build_object(
      'occurrence_id', v_occurrence.id,
      'mission_id', v_occurrence.mission_id,
      'job_id', v_occurrence.job_id,
      'status', v_occurrence.status
    );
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
  v_auto_production := coalesce((v_slot.mission_template->>'autoProduction')::boolean, true);
  IF v_title IS NULL OR v_topic IS NULL OR v_duration NOT BETWEEN 1 AND 180 THEN
    RAISE EXCEPTION 'Calendar slot mission template requires a title, topic, and valid duration';
  END IF;
  v_idempotency_key := 'calendar:' || _occurrence_key;

  INSERT INTO public.projects(
    user_id, channel_id, title, topic, duration_minutes, niche_pack_id, status, bg_status
  ) VALUES (
    v_slot.user_id, v_slot.channel_id, v_title, v_topic, v_duration, v_niche_pack_id,
    'draft', CASE WHEN v_auto_production THEN 'running' ELSE 'idle' END
  ) RETURNING id INTO v_project_id;
  INSERT INTO public.content_missions(user_id, channel_id, project_id, title, intent, status, config)
  VALUES (
    v_slot.user_id, v_slot.channel_id, v_project_id, v_title, v_topic,
    CASE WHEN v_auto_production THEN 'queued' ELSE 'planned' END,
    v_slot.mission_template
  )
  RETURNING id INTO v_mission_id;

  IF v_auto_production THEN
    INSERT INTO public.production_runs(
      mission_id, project_id, run_number, run_kind, input_manifest, input_hash
    ) VALUES (
      v_mission_id, v_project_id, 1, 'initial', _input_manifest, _input_hash
    ) RETURNING id INTO v_run_id;
    INSERT INTO public.production_jobs(
      run_id, project_id, job_type, idempotency_key, input_manifest, input_hash
    ) VALUES (
      v_run_id, v_project_id, 'pipeline', v_idempotency_key, _input_manifest, _input_hash
    ) RETURNING id INTO v_job_id;
  END IF;

  UPDATE public.calendar_occurrences
  SET status = CASE WHEN v_auto_production THEN 'production_queued' ELSE 'mission_created' END,
      mission_id = v_mission_id,
      job_id = v_job_id,
      processed_at = _now
  WHERE id = v_occurrence.id;

  IF v_auto_production THEN
    INSERT INTO public.notifications(user_id, project_id, mission_id, job_id, kind, payload)
    VALUES (
      v_slot.user_id, v_project_id, v_mission_id, v_job_id, 'calendar_production_queued',
      jsonb_build_object('occurrenceKey', _occurrence_key, 'runId', v_run_id)
    );
  END IF;

  RETURN jsonb_build_object(
    'occurrence_id', v_occurrence.id,
    'mission_id', v_mission_id,
    'project_id', v_project_id,
    'job_id', v_job_id,
    'status', CASE WHEN v_auto_production THEN 'production_queued' ELSE 'mission_created' END
  );
END;
$$;
REVOKE ALL ON FUNCTION public.materialize_calendar_occurrence(
  uuid, text, date, time, text, timestamptz, text, jsonb, text, timestamptz
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.materialize_calendar_occurrence(
  uuid, text, date, time, text, timestamptz, text, jsonb, text, timestamptz
) TO service_role;

CREATE OR REPLACE FUNCTION public.record_calendar_occurrence_failure(
  _slot_id uuid,
  _occurrence_key text,
  _local_date date,
  _local_time time,
  _timezone text,
  _scheduled_at timestamptz,
  _dst_resolution text,
  _error_message text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_slot public.calendar_slots%ROWTYPE;
  v_occurrence public.calendar_occurrences%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR _occurrence_key IS NULL OR length(_occurrence_key) > 300
     OR _dst_resolution IS NULL
     OR _dst_resolution NOT IN ('normal', 'ambiguous_earlier', 'skipped_gap')
     OR ((_dst_resolution = 'skipped_gap') <> (_scheduled_at IS NULL))
     OR _error_message IS NULL OR length(_error_message) > 2000 THEN
    RAISE EXCEPTION 'Invalid calendar occurrence failure request';
  END IF;
  SELECT * INTO v_slot FROM public.calendar_slots WHERE id = _slot_id FOR UPDATE;
  IF NOT FOUND OR v_slot.timezone <> _timezone OR v_slot.local_time <> _local_time THEN
    RAISE EXCEPTION 'Calendar slot is unavailable for failure recording';
  END IF;

  INSERT INTO public.calendar_occurrences(
    slot_id, occurrence_key, scheduled_local_date, scheduled_local_time,
    timezone, scheduled_at, dst_resolution, status, error_message, processed_at
  ) VALUES (
    _slot_id, _occurrence_key, _local_date, _local_time,
    _timezone, _scheduled_at, _dst_resolution, 'failed', _error_message, clock_timestamp()
  )
  ON CONFLICT (occurrence_key) DO NOTHING;
  SELECT * INTO v_occurrence FROM public.calendar_occurrences
  WHERE occurrence_key = _occurrence_key
  FOR UPDATE;
  IF v_occurrence.slot_id <> _slot_id THEN
    RAISE EXCEPTION 'Calendar occurrence key belongs to a different slot';
  END IF;
  IF v_occurrence.status = 'pending' THEN
    UPDATE public.calendar_occurrences
    SET status = 'failed', error_message = _error_message, processed_at = clock_timestamp()
    WHERE id = v_occurrence.id
    RETURNING * INTO v_occurrence;
  END IF;
  IF v_occurrence.status = 'failed' AND v_occurrence.failure_notified_at IS NULL THEN
    INSERT INTO public.notifications(user_id, kind, payload)
    VALUES (
      v_slot.user_id, 'calendar_occurrence_failed',
      jsonb_build_object(
        'slotId', v_slot.id,
        'occurrenceKey', _occurrence_key,
        'message', v_occurrence.error_message
      )
    );
    UPDATE public.calendar_occurrences
    SET failure_notified_at = clock_timestamp()
    WHERE id = v_occurrence.id;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.record_calendar_occurrence_failure(
  uuid, text, date, time, text, timestamptz, text, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_calendar_occurrence_failure(
  uuid, text, date, time, text, timestamptz, text, text
) TO service_role;

CREATE OR REPLACE FUNCTION public.claim_production_job(
  _project_id uuid,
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
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR _project_id IS NULL OR _worker_id IS NULL OR length(_worker_id) > 200
     OR _lease_seconds NOT BETWEEN 30 AND 900 THEN
    RAISE EXCEPTION 'Invalid production job claim request';
  END IF;

  SELECT * INTO v_job
  FROM public.production_jobs
  WHERE project_id = _project_id
    AND job_type IN ('pipeline', 'voiceover')
    AND status IN ('queued', 'retry_wait', 'running')
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF v_job.available_at > v_now
     OR (v_job.status = 'running' AND v_job.lease_until IS NOT NULL AND v_job.lease_until > v_now) THEN
    RETURN jsonb_build_object('deferred', true);
  END IF;

  UPDATE public.job_attempts
  SET status = 'abandoned', ended_at = v_now
  WHERE job_id = v_job.id AND status = 'running'
    AND attempt_number < v_job.attempt_count + 1;
  UPDATE public.production_jobs
  SET status = 'running',
      attempt_count = attempt_count + 1,
      worker_id = _worker_id,
      lease_until = v_now + make_interval(secs => _lease_seconds),
      heartbeat_at = v_now,
      started_at = coalesce(started_at, v_now),
      updated_at = v_now
  WHERE id = v_job.id
  RETURNING * INTO v_job;
  UPDATE public.production_runs
  SET status = 'running', started_at = coalesce(started_at, v_now)
  WHERE id = v_job.run_id;
  UPDATE public.content_missions
  SET status = 'in_progress', updated_at = v_now
  WHERE id = (SELECT mission_id FROM public.production_runs WHERE id = v_job.run_id);
  UPDATE public.projects
  SET bg_status = 'running', bg_error = NULL
  WHERE id = v_job.project_id;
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
    'workerId', _worker_id,
    'startedAt', v_now
  );
END;
$$;
REVOKE ALL ON FUNCTION public.claim_production_job(uuid, text, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_production_job(uuid, text, integer) TO service_role;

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

  IF v_job.job_type IN ('pipeline', 'voiceover') THEN
    UPDATE public.production_runs
    SET status = 'awaiting_render', completed_at = NULL
    WHERE id = v_run.id;
    UPDATE public.content_missions
    SET status = 'in_progress', updated_at = v_now
    WHERE id = v_run.mission_id;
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
  END IF;

  IF v_job.job_type <> 'render'
     OR nullif(_output_manifest->>'renderManifestId', '') IS NULL
     OR _output_manifest->>'technicalQcStatus' IS DISTINCT FROM 'passed' THEN
    RAISE EXCEPTION 'A production run cannot complete before a technically verified render';
  END IF;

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
  SELECT p.user_id, p.id, v_run.mission_id, v_job.id, 'production_completed',
         jsonb_build_object('runId', v_run.id, 'renderManifestId', _output_manifest->>'renderManifestId')
  FROM public.projects p WHERE p.id = v_job.project_id;
END;
$$;
REVOKE ALL ON FUNCTION public.complete_production_job(uuid, text, uuid, uuid, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_production_job(uuid, text, uuid, uuid, jsonb)
  TO service_role;
