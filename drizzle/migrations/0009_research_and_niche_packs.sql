-- Phase 2: provider-captured research packages and reusable niche intelligence.

ALTER TABLE public.channels
  ADD COLUMN IF NOT EXISTS niche_pack_id text NOT NULL DEFAULT 'universal',
  ADD COLUMN IF NOT EXISTS research_settings jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS niche_pack_id text NOT NULL DEFAULT 'universal';

ALTER TABLE public.claims
  ADD COLUMN IF NOT EXISTS reviewed_by uuid,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS reviewer_note text;

ALTER TABLE public.research
  ADD COLUMN IF NOT EXISTS niche_pack_id text NOT NULL DEFAULT 'universal',
  ADD COLUMN IF NOT EXISTS provider text,
  ADD COLUMN IF NOT EXISTS request_hash text,
  ADD COLUMN IF NOT EXISTS research_settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS review_status text NOT NULL DEFAULT 'unreviewed',
  ADD COLUMN IF NOT EXISTS completeness_score integer,
  ADD COLUMN IF NOT EXISTS primary_source_ratio numeric(5, 4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS research_questions jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS unresolved_questions jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS source_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS claim_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS reviewed_by uuid,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;

ALTER TABLE public.research
  DROP CONSTRAINT IF EXISTS research_review_status_check,
  ADD CONSTRAINT research_review_status_check
    CHECK (review_status IN ('unreviewed', 'review_required', 'approved', 'blocked')),
  DROP CONSTRAINT IF EXISTS research_completeness_score_check,
  ADD CONSTRAINT research_completeness_score_check
    CHECK (completeness_score IS NULL OR completeness_score BETWEEN 0 AND 100),
  DROP CONSTRAINT IF EXISTS research_primary_source_ratio_check,
  ADD CONSTRAINT research_primary_source_ratio_check
    CHECK (primary_source_ratio BETWEEN 0 AND 1),
  DROP CONSTRAINT IF EXISTS research_request_hash_check,
  ADD CONSTRAINT research_request_hash_check
    CHECK (request_hash IS NULL OR request_hash ~ '^[a-f0-9]{64}$');

CREATE UNIQUE INDEX IF NOT EXISTS research_project_request_hash_uidx
  ON public.research(project_id, request_hash)
  WHERE request_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS research_project_review_status_idx
  ON public.research(project_id, review_status, created_at DESC);

REVOKE INSERT, UPDATE, DELETE ON public.research FROM anon;
REVOKE ALL ON public.research FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.research TO authenticated;
GRANT ALL ON public.research TO service_role;

DROP POLICY IF EXISTS "own via project" ON public.research;
DROP POLICY IF EXISTS "own research package via project" ON public.research;
CREATE POLICY "own research package via project" ON public.research
  FOR ALL TO authenticated
  USING (public.owns_project(project_id))
  WITH CHECK (public.owns_project(project_id));

CREATE OR REPLACE FUNCTION public.enforce_research_source_project_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.source_ids IS NOT NULL AND EXISTS (
    SELECT 1
    FROM unnest(NEW.source_ids) AS selected(source_id)
    LEFT JOIN public.research_sources rs
      ON rs.id = selected.source_id AND rs.project_id = NEW.project_id
    WHERE rs.id IS NULL
  ) THEN
    RAISE EXCEPTION 'Research package sources must belong to the same project';
  END IF;
  IF NEW.claim_ids IS NOT NULL AND EXISTS (
    SELECT 1
    FROM unnest(NEW.claim_ids) AS selected(claim_id)
    LEFT JOIN public.claims c
      ON c.id = selected.claim_id AND c.project_id = NEW.project_id
    WHERE c.id IS NULL
  ) THEN
    RAISE EXCEPTION 'Research package claims must belong to the same project';
  END IF;
  IF NEW.review_status = 'approved'
     AND (NEW.reviewed_by IS NULL OR NEW.reviewed_at IS NULL) THEN
    RAISE EXCEPTION 'Approved research packages require a reviewer and timestamp';
  END IF;
  IF NEW.review_status = 'approved' THEN
    IF NEW.reviewed_by IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'Research approval must be recorded by the authenticated reviewer';
    END IF;
    IF NEW.completeness_score IS NULL OR NEW.completeness_score < 70
       OR cardinality(NEW.source_ids) = 0 OR cardinality(NEW.claim_ids) = 0 THEN
      RAISE EXCEPTION 'Research package does not meet minimum completeness requirements';
    END IF;
    IF jsonb_typeof(NEW.unresolved_questions) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Research package unresolved questions must be an array';
    ELSIF jsonb_array_length(NEW.unresolved_questions) > 0 THEN
      RAISE EXCEPTION 'Resolve outstanding research questions before approval';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM unnest(NEW.claim_ids) AS selected(claim_id)
      JOIN public.claims c
        ON c.id = selected.claim_id AND c.project_id = NEW.project_id
      WHERE c.status <> 'verified'
    ) THEN
      RAISE EXCEPTION 'All claims must be verified before research approval';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM unnest(NEW.claim_ids) AS selected(claim_id)
      WHERE NOT EXISTS (
        SELECT 1
        FROM public.claim_evidence ce
        JOIN public.source_snapshots ss
          ON ss.id = ce.source_snapshot_id
         AND ss.project_id = ce.project_id
         AND ss.source_id = ce.source_id
        WHERE ce.claim_id = selected.claim_id
          AND ce.project_id = NEW.project_id
          AND ce.reviewer_decision = 'accepted'
          AND ce.reviewer_id IS NOT NULL
          AND ce.support_position = 'supports'
          AND ce.source_id = ANY(NEW.source_ids)
          AND ss.capture_status = 'captured'
          AND ss.checksum_sha256 ~ '^[a-f0-9]{64}$'
          AND ce.quotation IS NOT NULL
          AND position(
            regexp_replace(lower(ce.quotation), '\s+', ' ', 'g')
            in regexp_replace(lower(ss.normalized_text), '\s+', ' ', 'g')
          ) > 0
      )
    ) THEN
      RAISE EXCEPTION 'Every approved claim requires accepted supporting evidence from this package';
    END IF;
  END IF;
  IF jsonb_typeof(NEW.research_questions) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Research questions must be stored as an array';
  END IF;
  IF jsonb_typeof(NEW.research_settings) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Research settings must be stored as an object';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS research_source_project_integrity_guard ON public.research;
CREATE TRIGGER research_source_project_integrity_guard
  BEFORE INSERT OR UPDATE OF source_ids, claim_ids, project_id, review_status, reviewed_by, reviewed_at
  ON public.research
  FOR EACH ROW EXECUTE FUNCTION public.enforce_research_source_project_integrity();
REVOKE ALL ON FUNCTION public.enforce_research_source_project_integrity() FROM PUBLIC, anon, authenticated;

COMMENT ON COLUMN public.research.review_status IS
  'Provider-derived research requires human approval; AI extraction never implies verification.';
