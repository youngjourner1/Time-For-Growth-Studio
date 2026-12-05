-- Evidence and rights foundation. This slice is review-only: it does not download,
-- transform, publish, or automatically acquire media.

CREATE TABLE IF NOT EXISTS public.research_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  source_type text NOT NULL DEFAULT 'other',
  provider text,
  source_url text,
  canonical_url text,
  title text,
  publisher text,
  author text,
  published_at timestamptz,
  retrieved_at timestamptz NOT NULL DEFAULT now(),
  citation_text text,
  license_name text,
  license_url text,
  attribution_required boolean NOT NULL DEFAULT false,
  territory text[] NOT NULL DEFAULT '{}',
  expires_at timestamptz,
  verification_status text NOT NULL DEFAULT 'needs_review',
  raw_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (verification_status IN (
    'verified',
    'needs_review',
    'source_needed',
    'unsupported',
    'conflict'
  ))
);
CREATE INDEX IF NOT EXISTS research_sources_project_idx
  ON public.research_sources(project_id);

ALTER TABLE public.research_sources ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.research_sources TO authenticated;
GRANT ALL ON public.research_sources TO service_role;
DROP POLICY IF EXISTS "own research sources" ON public.research_sources;
CREATE POLICY "own research sources" ON public.research_sources
  FOR ALL TO authenticated
  USING (public.owns_project(project_id))
  WITH CHECK (public.owns_project(project_id));

CREATE TABLE IF NOT EXISTS public.source_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  source_id uuid NOT NULL REFERENCES public.research_sources(id) ON DELETE CASCADE,
  storage_path text,
  checksum_sha256 text,
  mime_type text,
  parser_version text,
  capture_status text NOT NULL DEFAULT 'captured',
  captured_at timestamptz NOT NULL DEFAULT now(),
  source_url text,
  final_url text,
  normalized_text text,
  raw_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (capture_status IN ('captured', 'partial', 'failed')),
  CHECK (checksum_sha256 IS NULL OR checksum_sha256 ~ '^[a-f0-9]{64}$')
);
CREATE INDEX IF NOT EXISTS source_snapshots_project_idx
  ON public.source_snapshots(project_id);
CREATE INDEX IF NOT EXISTS source_snapshots_source_idx
  ON public.source_snapshots(source_id);

ALTER TABLE public.source_snapshots ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.source_snapshots TO authenticated;
GRANT ALL ON public.source_snapshots TO service_role;
DROP POLICY IF EXISTS "own source snapshots" ON public.source_snapshots;
CREATE POLICY "own source snapshots" ON public.source_snapshots
  FOR ALL TO authenticated
  USING (public.owns_project(project_id))
  WITH CHECK (public.owns_project(project_id));

CREATE TABLE IF NOT EXISTS public.claim_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  claim_id uuid NOT NULL REFERENCES public.fact_checks(id) ON DELETE CASCADE,
  source_snapshot_id uuid REFERENCES public.source_snapshots(id) ON DELETE SET NULL,
  source_id uuid REFERENCES public.research_sources(id) ON DELETE SET NULL,
  quotation text,
  location text,
  support_position text NOT NULL DEFAULT 'insufficient',
  confidence text NOT NULL DEFAULT 'unknown',
  reviewer_decision text NOT NULL DEFAULT 'pending',
  reviewer_note text,
  reviewer_id uuid,
  checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (support_position IN (
    'supports',
    'contradicts',
    'context',
    'insufficient',
    'unrelated'
  )),
  CHECK (confidence IN ('low', 'medium', 'high', 'unknown')),
  CHECK (reviewer_decision IN (
    'pending',
    'accepted',
    'rejected',
    'needs_followup'
  ))
);
CREATE INDEX IF NOT EXISTS claim_evidence_project_idx
  ON public.claim_evidence(project_id);
CREATE INDEX IF NOT EXISTS claim_evidence_claim_idx
  ON public.claim_evidence(claim_id);

ALTER TABLE public.claim_evidence ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.claim_evidence TO authenticated;
GRANT ALL ON public.claim_evidence TO service_role;
DROP POLICY IF EXISTS "own claim evidence" ON public.claim_evidence;
CREATE POLICY "own claim evidence" ON public.claim_evidence
  FOR ALL TO authenticated
  USING (public.owns_project(project_id))
  WITH CHECK (public.owns_project(project_id));

CREATE TABLE IF NOT EXISTS public.media_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  asset_type text NOT NULL,
  storage_path text,
  original_url text,
  provider text,
  provider_asset_id text,
  checksum_sha256 text,
  mime_type text,
  width integer,
  height integer,
  duration_seconds numeric,
  creation_prompt text,
  source_id uuid REFERENCES public.research_sources(id) ON DELETE SET NULL,
  rights_status text NOT NULL DEFAULT 'unknown',
  approval_status text NOT NULL DEFAULT 'draft',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (rights_status IN (
    'approved',
    'needs_review',
    'blocked',
    'expired',
    'unknown'
  )),
  CHECK (approval_status IN ('draft', 'approved', 'blocked', 'replaced')),
  CHECK (checksum_sha256 IS NULL OR checksum_sha256 ~ '^[a-f0-9]{64}$')
);
CREATE INDEX IF NOT EXISTS media_assets_project_idx
  ON public.media_assets(project_id);
CREATE INDEX IF NOT EXISTS media_assets_user_idx
  ON public.media_assets(user_id);

ALTER TABLE public.media_assets ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.media_assets TO authenticated;
GRANT ALL ON public.media_assets TO service_role;
DROP POLICY IF EXISTS "own media assets" ON public.media_assets;
CREATE POLICY "own media assets" ON public.media_assets
  FOR ALL TO authenticated
  USING (public.owns_project(project_id))
  WITH CHECK (public.owns_project(project_id));

CREATE TABLE IF NOT EXISTS public.asset_rights (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id uuid NOT NULL UNIQUE REFERENCES public.media_assets(id) ON DELETE CASCADE,
  rights_class text NOT NULL DEFAULT 'unknown',
  copyright_status text NOT NULL DEFAULT 'unknown',
  copyright_holder text,
  license_name text,
  license_version text,
  license_url text,
  attribution_text text,
  permitted_use text,
  permitted_platforms text[] NOT NULL DEFAULT '{}',
  permitted_territories text[] NOT NULL DEFAULT '{}',
  excluded_territories text[] NOT NULL DEFAULT '{}',
  commercial_use_allowed boolean,
  modification_allowed boolean,
  expires_at timestamptz,
  evidence_storage_path text,
  evidence_url text,
  likeness_consent_status text NOT NULL DEFAULT 'unknown',
  trademark_status text NOT NULL DEFAULT 'unknown',
  privacy_status text NOT NULL DEFAULT 'unknown',
  defamation_status text NOT NULL DEFAULT 'unknown',
  music_master_rights_status text NOT NULL DEFAULT 'not_applicable',
  music_sync_rights_status text NOT NULL DEFAULT 'not_applicable',
  ai_provider text,
  ai_model text,
  ai_prompt_hash text,
  ai_provider_terms_url text,
  ai_commercial_use_allowed boolean,
  reviewer_id uuid,
  reviewed_at timestamptz,
  review_status text NOT NULL DEFAULT 'pending',
  reviewer_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (rights_class IN (
    'owned',
    'licensed',
    'public_domain',
    'creative_commons',
    'platform_allowed',
    'generated',
    'unknown',
    'restricted'
  )),
  CHECK (copyright_status IN (
    'owned',
    'licensed',
    'public_domain',
    'unknown',
    'restricted'
  )),
  CHECK (likeness_consent_status IN (
    'not_required',
    'approved',
    'pending',
    'unknown',
    'blocked'
  )),
  CHECK (trademark_status IN (
    'not_applicable',
    'approved',
    'pending',
    'unknown',
    'blocked'
  )),
  CHECK (privacy_status IN (
    'not_applicable',
    'approved',
    'pending',
    'unknown',
    'blocked'
  )),
  CHECK (defamation_status IN (
    'not_applicable',
    'approved',
    'pending',
    'unknown',
    'blocked'
  )),
  CHECK (music_master_rights_status IN (
    'not_applicable',
    'approved',
    'pending',
    'unknown',
    'blocked'
  )),
  CHECK (music_sync_rights_status IN (
    'not_applicable',
    'approved',
    'pending',
    'unknown',
    'blocked'
  )),
  CHECK (review_status IN (
    'pending',
    'approved',
    'blocked',
    'expired',
    'needs_review'
  ))
);

ALTER TABLE public.asset_rights ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.asset_rights TO authenticated;
GRANT ALL ON public.asset_rights TO service_role;
DROP POLICY IF EXISTS "own asset rights" ON public.asset_rights;
CREATE POLICY "own asset rights" ON public.asset_rights
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.media_assets ma
      WHERE ma.id = asset_rights.asset_id
        AND public.owns_project(ma.project_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.media_assets ma
      WHERE ma.id = asset_rights.asset_id
        AND public.owns_project(ma.project_id)
    )
  );

CREATE OR REPLACE FUNCTION public.get_project_publish_blockers(_project_id uuid)
RETURNS TABLE (
  category text,
  blocker_count bigint,
  details text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.owns_project(_project_id) THEN
    RAISE EXCEPTION 'Project not found';
  END IF;

  RETURN QUERY
  SELECT 'rights'::text,
         count(*)::bigint,
         'Assets with missing, expired, blocked, or unapproved rights.'::text
  FROM public.media_assets ma
  LEFT JOIN public.asset_rights ar ON ar.asset_id = ma.id
  WHERE ma.project_id = _project_id
    AND (
      ar.id IS NULL
      OR ar.review_status IN ('pending', 'blocked', 'expired', 'needs_review')
      OR ar.rights_class IN ('unknown', 'restricted')
      OR (ar.expires_at IS NOT NULL AND ar.expires_at <= clock_timestamp())
      OR ar.likeness_consent_status IN ('pending', 'unknown', 'blocked')
      OR ar.trademark_status IN ('pending', 'unknown', 'blocked')
      OR ar.privacy_status IN ('pending', 'unknown', 'blocked')
      OR ar.defamation_status IN ('pending', 'unknown', 'blocked')
      OR ar.music_master_rights_status IN ('pending', 'unknown', 'blocked')
      OR ar.music_sync_rights_status IN ('pending', 'unknown', 'blocked')
    )

  UNION ALL

  SELECT 'claims'::text,
         count(*)::bigint,
         'High-impact claims are unsupported or awaiting review.'::text
  FROM public.fact_checks fc
  WHERE fc.project_id = _project_id
    AND fc.status IN ('NEEDS_REVIEW', 'UNSUPPORTED', 'CONFLICT')

  UNION ALL

  SELECT 'technical_quality'::text,
         count(*)::bigint,
         'Required quality-control checks failed.'::text
  FROM public.quality_checks qc
  WHERE qc.project_id = _project_id
    AND qc.status = 'FAIL';
END;
$$;

REVOKE ALL ON FUNCTION public.get_project_publish_blockers(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_project_publish_blockers(uuid) TO authenticated;
