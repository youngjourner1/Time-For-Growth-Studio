-- Project deletion is an explicit owner action. Cascade deletion must be able to
-- remove append-only growth/audit rows without making those rows mutable.
CREATE OR REPLACE FUNCTION public.prevent_channel_strategy_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_setting('app.allow_project_deletion', true) IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Channel strategy versions are immutable';
  END IF;
  RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_growth_history_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_setting('app.allow_project_deletion', true) IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Growth and audit history rows are append-only';
  END IF;
  RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_project_for_owner(_project_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  deleted_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication is required';
  END IF;
  IF NOT public.owns_project(_project_id) THEN
    RAISE EXCEPTION 'Project not found';
  END IF;

  PERFORM set_config('app.allow_project_deletion', 'true', true);
  DELETE FROM public.projects
  WHERE id = _project_id
    AND user_id = auth.uid()
  RETURNING id INTO deleted_id;

  IF deleted_id IS NULL THEN
    RAISE EXCEPTION 'Project could not be deleted';
  END IF;
  RETURN deleted_id;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_project_for_owner(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_project_for_owner(uuid) TO authenticated, service_role;
