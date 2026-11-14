-- Short-form packages live in projects.pipeline JSON so they are saved with the project
-- without requiring a second content table. Remove them whenever the long-form script
-- changes, and invalidate the cached AI result so the three shorts are rebuilt from the
-- current script instead of being silently reused.
CREATE OR REPLACE FUNCTION public.invalidate_short_packages_on_script_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.body IS DISTINCT FROM NEW.body THEN
    UPDATE public.projects
    SET pipeline = COALESCE(pipeline, '{}'::jsonb) - 'shorts',
        updated_at = now()
    WHERE id = NEW.project_id;

    DELETE FROM public.production_checkpoints
    WHERE project_id = NEW.project_id AND stage = 'shorts';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS invalidate_short_packages_on_script_change ON public.scripts;
CREATE TRIGGER invalidate_short_packages_on_script_change
AFTER UPDATE OF body ON public.scripts
FOR EACH ROW
WHEN (OLD.body IS DISTINCT FROM NEW.body)
EXECUTE FUNCTION public.invalidate_short_packages_on_script_change();

REVOKE ALL ON FUNCTION public.invalidate_short_packages_on_script_change() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.invalidate_short_packages_on_script_change() TO service_role;
