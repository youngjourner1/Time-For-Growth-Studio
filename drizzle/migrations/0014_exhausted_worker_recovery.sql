CREATE OR REPLACE FUNCTION public.fail_exhausted_production_job(_project_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_job public.production_jobs%ROWTYPE;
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
