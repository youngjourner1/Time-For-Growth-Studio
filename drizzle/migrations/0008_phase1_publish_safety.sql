-- Phase 1: stable claim identity, actual render-input provenance, and publish safety.
-- This migration preserves existing fact-check rows and evidence relationships.

ALTER TABLE public.media_assets
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;
CREATE UNIQUE INDEX IF NOT EXISTS media_assets_project_checksum_type_uidx
  ON public.media_assets(project_id, checksum_sha256, asset_type)
  WHERE checksum_sha256 IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  claim_text text NOT NULL,
  normalized_claim text NOT NULL,
  claim_hash text NOT NULL,
  claim_type text NOT NULL DEFAULT 'factual',
  importance text NOT NULL DEFAULT 'medium',
  status text NOT NULL DEFAULT 'needs_review',
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_checked_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, claim_hash),
  UNIQUE (id, project_id),
  CHECK (claim_hash ~ '^[a-f0-9]{32}$'),
  CHECK (importance IN ('low', 'medium', 'high')),
  CHECK (status IN ('needs_review', 'source_needed', 'unsupported', 'verified', 'opinion', 'conflict'))
);

INSERT INTO public.claims (
  project_id,
  claim_text,
  normalized_claim,
  claim_hash,
  claim_type,
  status,
  first_seen_at,
  last_checked_at
)
SELECT DISTINCT ON (fc.project_id, md5(lower(regexp_replace(btrim(fc.claim), '\s+', ' ', 'g'))))
  fc.project_id,
  fc.claim,
  lower(regexp_replace(btrim(fc.claim), '\s+', ' ', 'g')),
  md5(lower(regexp_replace(btrim(fc.claim), '\s+', ' ', 'g'))),
  CASE WHEN fc.status = 'OPINION' THEN 'opinion' ELSE 'factual' END,
  CASE
    WHEN fc.status = 'OPINION' THEN 'opinion'
    WHEN fc.status = 'UNSUPPORTED' THEN 'unsupported'
    WHEN fc.status = 'SOURCE_NEEDED' THEN 'source_needed'
    WHEN fc.status = 'CONFLICT' THEN 'conflict'
    ELSE 'needs_review'
  END,
  min(fc.created_at) OVER (
    PARTITION BY fc.project_id, md5(lower(regexp_replace(btrim(fc.claim), '\s+', ' ', 'g')))
  ),
  max(fc.created_at) OVER (
    PARTITION BY fc.project_id, md5(lower(regexp_replace(btrim(fc.claim), '\s+', ' ', 'g')))
  )
FROM public.fact_checks fc
WHERE btrim(fc.claim) <> ''
ORDER BY fc.project_id, md5(lower(regexp_replace(btrim(fc.claim), '\s+', ' ', 'g'))), fc.created_at DESC
ON CONFLICT (project_id, claim_hash) DO NOTHING;

ALTER TABLE public.claim_evidence
  DROP CONSTRAINT IF EXISTS claim_evidence_claim_id_fkey;

UPDATE public.claim_evidence ce
SET claim_id = c.id
FROM public.fact_checks fc
JOIN public.claims c
  ON c.project_id = fc.project_id
 AND c.claim_hash = md5(lower(regexp_replace(btrim(fc.claim), '\s+', ' ', 'g')))
WHERE ce.claim_id = fc.id
  AND ce.project_id = fc.project_id;

ALTER TABLE public.claim_evidence
  ADD CONSTRAINT claim_evidence_claim_id_fkey
  FOREIGN KEY (claim_id) REFERENCES public.claims(id) ON DELETE CASCADE;

ALTER TABLE public.claim_evidence
  DROP CONSTRAINT IF EXISTS claim_evidence_claim_project_fkey;
ALTER TABLE public.claim_evidence
  ADD CONSTRAINT claim_evidence_claim_project_fkey
  FOREIGN KEY (claim_id, project_id) REFERENCES public.claims(id, project_id) ON DELETE CASCADE;

ALTER TABLE public.claim_evidence
  DROP CONSTRAINT IF EXISTS claim_evidence_project_id_fkey;
ALTER TABLE public.claim_evidence
  ADD CONSTRAINT claim_evidence_project_id_fkey
  FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE;

ALTER TABLE public.claims ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.claims TO authenticated;
GRANT ALL ON public.claims TO service_role;
DROP POLICY IF EXISTS "own claims" ON public.claims;
CREATE POLICY "own claims" ON public.claims
  FOR ALL TO authenticated
  USING (public.owns_project(project_id))
  WITH CHECK (public.owns_project(project_id));

CREATE TABLE IF NOT EXISTS public.render_manifests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  job_id text NOT NULL,
  status text NOT NULL DEFAULT 'preparing',
  input_hash text NOT NULL,
  output_hash text,
  output_path text,
  rights_check_result jsonb NOT NULL DEFAULT '{}'::jsonb,
  technical_qc_status text,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (project_id, job_id),
  UNIQUE (id, project_id),
  CHECK (status IN ('preparing', 'rendering', 'completed', 'failed', 'blocked')),
  CHECK (input_hash ~ '^[a-f0-9]{64}$'),
  CHECK (output_hash IS NULL OR output_hash ~ '^[a-f0-9]{64}$'),
  CHECK (technical_qc_status IS NULL OR technical_qc_status IN ('PASS', 'WARN', 'FAIL')),
  CHECK (
    status <> 'completed'
    OR (output_hash IS NOT NULL AND output_path IS NOT NULL AND technical_qc_status IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS render_manifests_project_created_idx
  ON public.render_manifests(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.render_manifest_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  render_manifest_id uuid NOT NULL,
  asset_id uuid NOT NULL REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  scene_id uuid REFERENCES public.scenes(id) ON DELETE SET NULL,
  role text NOT NULL,
  required boolean NOT NULL DEFAULT true,
  checksum_sha256 text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (render_manifest_id, project_id)
    REFERENCES public.render_manifests(id, project_id) ON DELETE CASCADE,
  UNIQUE NULLS NOT DISTINCT (render_manifest_id, asset_id, scene_id, role),
  CHECK (checksum_sha256 ~ '^[a-f0-9]{64}$')
);
CREATE INDEX IF NOT EXISTS render_manifest_items_manifest_idx
  ON public.render_manifest_items(render_manifest_id);

CREATE TABLE IF NOT EXISTS public.asset_usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  scene_id uuid REFERENCES public.scenes(id) ON DELETE SET NULL,
  role text NOT NULL,
  required boolean NOT NULL DEFAULT true,
  render_manifest_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (render_manifest_id, project_id)
    REFERENCES public.render_manifests(id, project_id) ON DELETE CASCADE,
  UNIQUE NULLS NOT DISTINCT (render_manifest_id, asset_id, scene_id, role)
);
CREATE INDEX IF NOT EXISTS asset_usage_project_idx
  ON public.asset_usage(project_id);

CREATE TABLE IF NOT EXISTS public.publish_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  render_manifest_id uuid NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  platform text NOT NULL DEFAULT 'youtube',
  channel_id text NOT NULL,
  metadata_hash text NOT NULL,
  metadata_manifest jsonb NOT NULL DEFAULT '{}'::jsonb,
  rights_manifest_hash text NOT NULL,
  metadata_asset_ids uuid[] NOT NULL DEFAULT '{}',
  platform_operation_id text,
  status text NOT NULL DEFAULT 'approved',
  attempt_number integer NOT NULL DEFAULT 1,
  approved_by uuid NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT now(),
  error_code text,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  FOREIGN KEY (render_manifest_id, project_id)
    REFERENCES public.render_manifests(id, project_id) ON DELETE CASCADE,
  UNIQUE (id, project_id),
  CHECK (platform = 'youtube'),
  CHECK (idempotency_key ~ '^[a-f0-9]{64}$'),
  CHECK (metadata_hash ~ '^[a-f0-9]{64}$'),
  CHECK (rights_manifest_hash ~ '^[a-f0-9]{64}$'),
  CHECK (attempt_number > 0),
  CHECK (status IN ('approved', 'uploading', 'succeeded', 'failed', 'blocked', 'unknown'))
);
CREATE INDEX IF NOT EXISTS publish_attempts_project_created_idx
  ON public.publish_attempts(project_id, created_at DESC);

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
     OR NEW.input_hash IS DISTINCT FROM OLD.input_hash THEN
    RAISE EXCEPTION 'Render manifest identity and inputs are immutable';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS render_manifests_immutable_guard ON public.render_manifests;
CREATE TRIGGER render_manifests_immutable_guard
  BEFORE UPDATE ON public.render_manifests
  FOR EACH ROW EXECUTE FUNCTION public.prevent_render_manifest_mutation();
REVOKE ALL ON FUNCTION public.prevent_render_manifest_mutation() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.require_preparing_render_manifest()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  manifest_id uuid;
  manifest_status text;
BEGIN
  manifest_id := NEW.render_manifest_id;
  IF manifest_id IS NULL AND TG_OP = 'UPDATE' THEN
    manifest_id := OLD.render_manifest_id;
  END IF;
  IF manifest_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT status INTO manifest_status
  FROM public.render_manifests
  WHERE id = manifest_id
  FOR UPDATE;
  IF manifest_status IS DISTINCT FROM 'preparing' THEN
    RAISE EXCEPTION 'Render inputs can only be changed while a manifest is preparing';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS render_manifest_items_preparing_guard ON public.render_manifest_items;
CREATE TRIGGER render_manifest_items_preparing_guard
  BEFORE INSERT OR UPDATE ON public.render_manifest_items
  FOR EACH ROW EXECUTE FUNCTION public.require_preparing_render_manifest();
DROP TRIGGER IF EXISTS asset_usage_preparing_guard ON public.asset_usage;
CREATE TRIGGER asset_usage_preparing_guard
  BEFORE INSERT OR UPDATE ON public.asset_usage
  FOR EACH ROW EXECUTE FUNCTION public.require_preparing_render_manifest();
REVOKE ALL ON FUNCTION public.require_preparing_render_manifest() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.prevent_publish_manifest_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.project_id IS DISTINCT FROM OLD.project_id
     OR NEW.render_manifest_id IS DISTINCT FROM OLD.render_manifest_id
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.platform IS DISTINCT FROM OLD.platform
     OR NEW.channel_id IS DISTINCT FROM OLD.channel_id
     OR NEW.metadata_hash IS DISTINCT FROM OLD.metadata_hash
     OR NEW.metadata_manifest IS DISTINCT FROM OLD.metadata_manifest
     OR NEW.metadata_asset_ids IS DISTINCT FROM OLD.metadata_asset_ids
     OR NEW.rights_manifest_hash IS DISTINCT FROM OLD.rights_manifest_hash
     OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
     OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
     OR NEW.attempt_number IS DISTINCT FROM OLD.attempt_number THEN
    RAISE EXCEPTION 'Publish metadata manifests are immutable';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS publish_attempts_immutable_guard ON public.publish_attempts;
CREATE TRIGGER publish_attempts_immutable_guard
  BEFORE UPDATE ON public.publish_attempts
  FOR EACH ROW EXECUTE FUNCTION public.prevent_publish_manifest_mutation();
REVOKE ALL ON FUNCTION public.prevent_publish_manifest_mutation() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'render_manifests',
    'render_manifest_items',
    'asset_usage',
    'publish_attempts'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', table_name);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', table_name);
  END LOOP;
END;
$$;

REVOKE INSERT, UPDATE, DELETE ON public.render_manifests FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.render_manifest_items FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.asset_usage FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.publish_attempts FROM authenticated;

DROP POLICY IF EXISTS "own render manifests" ON public.render_manifests;
DROP POLICY IF EXISTS "read own render manifests" ON public.render_manifests;
CREATE POLICY "read own render manifests" ON public.render_manifests
  FOR SELECT TO authenticated
  USING (public.owns_project(project_id));
DROP POLICY IF EXISTS "own render manifest items" ON public.render_manifest_items;
DROP POLICY IF EXISTS "read own render manifest items" ON public.render_manifest_items;
CREATE POLICY "read own render manifest items" ON public.render_manifest_items
  FOR SELECT TO authenticated
  USING (public.owns_project(project_id));
DROP POLICY IF EXISTS "own asset usage" ON public.asset_usage;
DROP POLICY IF EXISTS "read own asset usage" ON public.asset_usage;
CREATE POLICY "read own asset usage" ON public.asset_usage
  FOR SELECT TO authenticated
  USING (public.owns_project(project_id));
DROP POLICY IF EXISTS "own publish attempts" ON public.publish_attempts;
DROP POLICY IF EXISTS "read own publish attempts" ON public.publish_attempts;
CREATE POLICY "read own publish attempts" ON public.publish_attempts
  FOR SELECT TO authenticated
  USING (public.owns_project(project_id));

CREATE OR REPLACE FUNCTION public.enforce_media_asset_project_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  project_owner uuid;
BEGIN
  SELECT user_id INTO project_owner FROM public.projects WHERE id = NEW.project_id;
  IF project_owner IS NULL OR project_owner IS DISTINCT FROM NEW.user_id THEN
    RAISE EXCEPTION 'Media asset user must own the project';
  END IF;
  IF NEW.source_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.research_sources rs
    WHERE rs.id = NEW.source_id AND rs.project_id = NEW.project_id
  ) THEN
    RAISE EXCEPTION 'Media asset source must belong to the same project';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS media_assets_project_integrity_guard ON public.media_assets;
CREATE TRIGGER media_assets_project_integrity_guard
  BEFORE INSERT OR UPDATE OF project_id, user_id, source_id ON public.media_assets
  FOR EACH ROW EXECUTE FUNCTION public.enforce_media_asset_project_integrity();
REVOKE ALL ON FUNCTION public.enforce_media_asset_project_integrity() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.enforce_evidence_project_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_TABLE_NAME = 'source_snapshots' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.research_sources rs
      WHERE rs.id = NEW.source_id AND rs.project_id = NEW.project_id
    ) THEN
      RAISE EXCEPTION 'Source snapshot source must belong to the same project';
    END IF;
  ELSE
    IF NEW.source_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.research_sources rs
      WHERE rs.id = NEW.source_id AND rs.project_id = NEW.project_id
    ) THEN
      RAISE EXCEPTION 'Claim evidence source must belong to the same project';
    END IF;
    IF NEW.source_snapshot_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.source_snapshots ss
      WHERE ss.id = NEW.source_snapshot_id AND ss.project_id = NEW.project_id
    ) THEN
      RAISE EXCEPTION 'Claim evidence snapshot must belong to the same project';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS source_snapshots_project_integrity_guard ON public.source_snapshots;
CREATE TRIGGER source_snapshots_project_integrity_guard
  BEFORE INSERT OR UPDATE OF source_id, project_id ON public.source_snapshots
  FOR EACH ROW EXECUTE FUNCTION public.enforce_evidence_project_integrity();
DROP TRIGGER IF EXISTS claim_evidence_project_integrity_guard ON public.claim_evidence;
CREATE TRIGGER claim_evidence_project_integrity_guard
  BEFORE INSERT OR UPDATE OF source_id, source_snapshot_id, project_id ON public.claim_evidence
  FOR EACH ROW EXECUTE FUNCTION public.enforce_evidence_project_integrity();
REVOKE ALL ON FUNCTION public.enforce_evidence_project_integrity() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.enforce_project_asset_usage_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.media_assets ma
    WHERE ma.id = NEW.asset_id AND ma.project_id = NEW.project_id
  ) THEN
    RAISE EXCEPTION 'Asset usage must reference an asset in the same project';
  END IF;
  IF NEW.scene_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.scenes s
    WHERE s.id = NEW.scene_id AND s.project_id = NEW.project_id
  ) THEN
    RAISE EXCEPTION 'Asset usage scene must belong to the same project';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS asset_usage_project_integrity_guard ON public.asset_usage;
CREATE TRIGGER asset_usage_project_integrity_guard
  BEFORE INSERT OR UPDATE OF project_id, asset_id, scene_id ON public.asset_usage
  FOR EACH ROW EXECUTE FUNCTION public.enforce_project_asset_usage_integrity();
DROP TRIGGER IF EXISTS render_manifest_items_project_integrity_guard ON public.render_manifest_items;
CREATE TRIGGER render_manifest_items_project_integrity_guard
  BEFORE INSERT OR UPDATE OF project_id, asset_id, scene_id ON public.render_manifest_items
  FOR EACH ROW EXECUTE FUNCTION public.enforce_project_asset_usage_integrity();
REVOKE ALL ON FUNCTION public.enforce_project_asset_usage_integrity() FROM PUBLIC, anon, authenticated;

DROP FUNCTION IF EXISTS public.get_project_publish_blockers(uuid, uuid);
DROP FUNCTION IF EXISTS public.get_project_publish_blockers(uuid);
CREATE OR REPLACE FUNCTION public.get_project_publish_blockers(
  _project_id uuid,
  _render_manifest_id uuid DEFAULT NULL,
  _additional_asset_ids uuid[] DEFAULT '{}'
)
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
DECLARE
  selected_manifest_id uuid;
BEGIN
  IF NOT public.owns_project(_project_id) THEN
    RAISE EXCEPTION 'Project not found';
  END IF;

  IF _render_manifest_id IS NOT NULL THEN
    SELECT rm.id INTO selected_manifest_id
    FROM public.render_manifests rm
    WHERE rm.id = _render_manifest_id AND rm.project_id = _project_id;
  ELSE
    SELECT rm.id INTO selected_manifest_id
    FROM public.render_manifests rm
    WHERE rm.project_id = _project_id
    ORDER BY rm.created_at DESC, rm.id DESC
    LIMIT 1;
  END IF;

  IF selected_manifest_id IS NULL THEN
    RETURN QUERY SELECT 'render_manifest', 1::bigint,
      'No registered render manifest exists for this project.'::text;
    RETURN;
  END IF;

  RETURN QUERY
  SELECT 'render_manifest'::text, count(*)::bigint,
         'Render is incomplete, lacks an output checksum, or failed technical QC.'::text
  FROM public.render_manifests rm
  WHERE rm.id = selected_manifest_id
    AND (
      rm.status <> 'completed'
      OR rm.output_hash IS NULL
      OR rm.technical_qc_status = 'FAIL'
    )

  UNION ALL

  SELECT 'render_inputs'::text, count(*)::bigint,
         'One or more render inputs are missing an asset record, checksum, or rights record.'::text
  FROM public.render_manifest_items rmi
  LEFT JOIN public.media_assets ma
    ON ma.id = rmi.asset_id AND ma.project_id = rmi.project_id
  LEFT JOIN public.asset_rights ar ON ar.asset_id = ma.id
  WHERE rmi.render_manifest_id = selected_manifest_id
    AND (
      ma.id IS NULL
      OR ma.checksum_sha256 IS DISTINCT FROM rmi.checksum_sha256
      OR ar.id IS NULL
    )

  UNION ALL

  SELECT 'render_inputs'::text, count(*)::bigint,
         'A publish metadata asset is missing, belongs to another project, or lacks a checksum or rights record.'::text
  FROM unnest(COALESCE(_additional_asset_ids, '{}'::uuid[])) AS extra(asset_id)
  LEFT JOIN public.media_assets ma
    ON ma.id = extra.asset_id AND ma.project_id = _project_id
  LEFT JOIN public.asset_rights ar ON ar.asset_id = ma.id
  WHERE ma.id IS NULL OR ma.checksum_sha256 IS NULL OR ar.id IS NULL

  UNION ALL

  SELECT 'rights'::text, count(*)::bigint,
         'A rendered input has unapproved, expired, unknown, restricted, or incompatible rights.'::text
  FROM public.media_assets ma
  LEFT JOIN public.render_manifest_items rmi
    ON rmi.asset_id = ma.id AND rmi.render_manifest_id = selected_manifest_id
  LEFT JOIN public.asset_rights ar ON ar.asset_id = ma.id
  LEFT JOIN public.research_sources rs ON rs.id = ma.source_id
  WHERE ma.project_id = _project_id
    AND (
      rmi.id IS NOT NULL
      OR ma.id = ANY(COALESCE(_additional_asset_ids, '{}'::uuid[]))
    )
    AND (
      ma.source_id IS NOT NULL
      AND rs.project_id IS DISTINCT FROM _project_id
    )

  UNION ALL

  SELECT 'rights'::text, count(*)::bigint,
         'A rendered input has unapproved, expired, unknown, restricted, or incompatible rights.'::text
  FROM public.media_assets ma
  LEFT JOIN public.render_manifest_items rmi
    ON rmi.asset_id = ma.id AND rmi.render_manifest_id = selected_manifest_id
  LEFT JOIN public.asset_rights ar ON ar.asset_id = ma.id
  LEFT JOIN public.research_sources rs ON rs.id = ma.source_id
  WHERE ma.project_id = _project_id
    AND (
      rmi.id IS NOT NULL
      OR ma.id = ANY(COALESCE(_additional_asset_ids, '{}'::uuid[]))
    )
    AND (
      ar.id IS NULL
      OR ar.review_status <> 'approved'
      OR ar.reviewer_id IS NULL
      OR ar.reviewed_at IS NULL
      OR ar.rights_class IN ('unknown', 'restricted')
      OR ar.copyright_status IN ('unknown', 'restricted')
      OR (
        ar.rights_class = 'owned'
        AND NULLIF(btrim(ar.copyright_holder), '') IS NULL
      )
      OR (
        ar.rights_class IN ('licensed', 'public_domain', 'creative_commons', 'platform_allowed')
        AND (
          NULLIF(btrim(ar.license_name), '') IS NULL
          OR NULLIF(btrim(ar.license_url), '') IS NULL
          OR (
            NULLIF(btrim(ar.evidence_storage_path), '') IS NULL
            AND NULLIF(btrim(ar.evidence_url), '') IS NULL
          )
        )
      )
      OR (ar.expires_at IS NOT NULL AND ar.expires_at <= clock_timestamp())
      OR ar.commercial_use_allowed IS DISTINCT FROM true
      OR ar.modification_allowed IS DISTINCT FROM true
      OR NOT ('youtube' = ANY(ar.permitted_platforms))
      OR cardinality(ar.permitted_territories) = 0
      OR (
        rs.attribution_required
        AND (ar.attribution_text IS NULL OR btrim(ar.attribution_text) = '')
      )
      OR ar.likeness_consent_status IN ('pending', 'unknown', 'blocked')
      OR ar.trademark_status IN ('pending', 'unknown', 'blocked')
      OR ar.privacy_status IN ('pending', 'unknown', 'blocked')
      OR ar.defamation_status IN ('pending', 'unknown', 'blocked')
      OR ar.music_master_rights_status IN ('pending', 'unknown', 'blocked')
      OR ar.music_sync_rights_status IN ('pending', 'unknown', 'blocked')
      OR (ar.ai_provider IS NOT NULL AND ar.ai_commercial_use_allowed IS DISTINCT FROM true)
      OR (ar.ai_provider IS NOT NULL AND NULLIF(btrim(ar.ai_provider_terms_url), '') IS NULL)
      OR (
        ma.asset_type IN ('music', 'sfx')
        AND (
          ar.music_master_rights_status <> 'approved'
          OR ar.music_sync_rights_status <> 'approved'
        )
      )
    )

  UNION ALL

  SELECT 'render_inputs'::text, 1::bigint,
         'The render manifest contains no registered media inputs.'::text
  WHERE NOT EXISTS (
    SELECT 1 FROM public.render_manifest_items rmi
    WHERE rmi.render_manifest_id = selected_manifest_id AND rmi.required
  )

  UNION ALL

  SELECT 'claims'::text, count(*)::bigint,
         'Claims are unsupported, conflicting, or not supported by accepted evidence.'::text
  FROM public.claims c
  WHERE c.project_id = _project_id
    AND c.status <> 'opinion'
    AND EXISTS (
      SELECT 1
      FROM public.fact_checks fc
      WHERE fc.project_id = c.project_id
        AND md5(lower(regexp_replace(btrim(fc.claim), '\s+', ' ', 'g'))) = c.claim_hash
    )
    AND NOT (
      c.status = 'verified'
      AND EXISTS (
        SELECT 1
        FROM public.claim_evidence ce
        JOIN public.source_snapshots ss
          ON ss.id = ce.source_snapshot_id
         AND ss.project_id = ce.project_id
        JOIN public.research_sources rs
          ON rs.id = ss.source_id
         AND rs.project_id = ce.project_id
        WHERE ce.claim_id = c.id
          AND ce.project_id = c.project_id
          AND (ce.source_id IS NULL OR ce.source_id = ss.source_id)
          AND ce.support_position = 'supports'
          AND ce.reviewer_decision = 'accepted'
          AND ce.quotation IS NOT NULL
          AND btrim(ce.quotation) <> ''
          AND ss.capture_status = 'captured'
          AND ss.checksum_sha256 IS NOT NULL
      )
    )

  UNION ALL

  SELECT 'technical_quality'::text, 1::bigint,
         'The latest final quality report is missing or not ready to render.'::text
  WHERE NOT EXISTS (
    SELECT 1
    FROM public.quality_checks qc
    WHERE qc.project_id = _project_id
      AND qc.scope = 'final'
      AND qc.status IN ('READY_TO_RENDER', 'READY_FOR_CAPCUT')
      AND qc.created_at <= (
        SELECT rm.created_at
        FROM public.render_manifests rm
        WHERE rm.id = selected_manifest_id
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.quality_checks newer
        WHERE newer.project_id = qc.project_id
          AND newer.scope = qc.scope
          AND (newer.created_at, newer.id) > (qc.created_at, qc.id)
      )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_project_publish_blockers(uuid, uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_project_publish_blockers(uuid, uuid, uuid[]) TO authenticated, service_role;
