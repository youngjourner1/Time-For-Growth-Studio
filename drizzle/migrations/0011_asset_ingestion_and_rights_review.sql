CREATE OR REPLACE FUNCTION public.enforce_asset_rights_approval()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_asset public.media_assets%ROWTYPE;
  v_attribution_required boolean;
BEGIN
  IF NEW.review_status <> 'approved' THEN
    RETURN NEW;
  END IF;
  IF NEW.reviewer_id IS DISTINCT FROM auth.uid() OR NEW.reviewed_at IS NULL THEN
    RAISE EXCEPTION 'Asset approval must be recorded by the authenticated reviewer';
  END IF;

  SELECT * INTO v_asset FROM public.media_assets WHERE id = NEW.asset_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Media asset not found'; END IF;
  SELECT COALESCE(rs.attribution_required, false) INTO v_attribution_required
  FROM public.research_sources rs
  WHERE rs.id = v_asset.source_id AND rs.project_id = v_asset.project_id;

  IF NEW.rights_class IN ('unknown', 'restricted')
     OR NEW.copyright_status IN ('unknown', 'restricted')
     OR NEW.commercial_use_allowed IS DISTINCT FROM true
     OR NEW.modification_allowed IS DISTINCT FROM true
     OR NOT ('youtube' = ANY(NEW.permitted_platforms))
     OR cardinality(NEW.permitted_territories) = 0
     OR (NEW.expires_at IS NOT NULL AND NEW.expires_at <= clock_timestamp()) THEN
    RAISE EXCEPTION 'Asset rights are incomplete or incompatible with commercial YouTube use';
  END IF;

  IF NEW.rights_class = 'owned'
     AND NULLIF(btrim(NEW.copyright_holder), '') IS NULL THEN
    RAISE EXCEPTION 'Owned assets require a copyright holder';
  END IF;
  IF NEW.rights_class IN ('licensed', 'public_domain', 'creative_commons', 'platform_allowed')
     AND (
       NULLIF(btrim(NEW.license_name), '') IS NULL
       OR NULLIF(btrim(NEW.license_url), '') IS NULL
       OR (
         NULLIF(btrim(NEW.evidence_storage_path), '') IS NULL
         AND NULLIF(btrim(NEW.evidence_url), '') IS NULL
       )
     ) THEN
    RAISE EXCEPTION 'Licensed assets require license terms and evidence';
  END IF;
  IF v_attribution_required AND NULLIF(btrim(NEW.attribution_text), '') IS NULL THEN
    RAISE EXCEPTION 'Required attribution text is missing';
  END IF;
  IF NEW.likeness_consent_status NOT IN ('not_required', 'approved')
     OR NEW.trademark_status NOT IN ('not_applicable', 'approved')
     OR NEW.privacy_status NOT IN ('not_applicable', 'approved')
     OR NEW.defamation_status NOT IN ('not_applicable', 'approved') THEN
    RAISE EXCEPTION 'Likeness, trademark, privacy, and defamation reviews must be resolved';
  END IF;
  IF v_asset.asset_type = 'music'
     AND (
       NEW.music_master_rights_status <> 'approved'
       OR NEW.music_sync_rights_status <> 'approved'
     ) THEN
    RAISE EXCEPTION 'Music master and synchronization rights must be approved';
  END IF;
  IF NEW.ai_provider IS NOT NULL
     AND (
       NEW.ai_commercial_use_allowed IS DISTINCT FROM true
       OR NULLIF(btrim(NEW.ai_provider_terms_url), '') IS NULL
     ) THEN
    RAISE EXCEPTION 'AI-provider commercial-use terms are required';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS asset_rights_approval_guard ON public.asset_rights;
CREATE TRIGGER asset_rights_approval_guard
  BEFORE INSERT OR UPDATE OF review_status, reviewer_id, reviewed_at, rights_class,
    copyright_status, copyright_holder, license_name, license_version, license_url, attribution_text,
    permitted_platforms, permitted_territories, commercial_use_allowed, modification_allowed,
    expires_at, evidence_storage_path, evidence_url, likeness_consent_status,
    trademark_status, privacy_status, defamation_status, music_master_rights_status,
    music_sync_rights_status, ai_provider, ai_model, ai_prompt_hash, ai_provider_terms_url,
    ai_commercial_use_allowed, reviewer_note
  ON public.asset_rights
  FOR EACH ROW EXECUTE FUNCTION public.enforce_asset_rights_approval();
REVOKE ALL ON FUNCTION public.enforce_asset_rights_approval() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.sync_media_asset_rights_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.media_assets
  SET rights_status = CASE
        WHEN NEW.review_status = 'approved' THEN 'approved'
        WHEN NEW.review_status = 'blocked' THEN 'blocked'
        WHEN NEW.review_status = 'expired' THEN 'expired'
        ELSE 'needs_review'
      END,
      approval_status = CASE
        WHEN NEW.review_status = 'approved' THEN 'approved'
        WHEN NEW.review_status = 'blocked' THEN 'blocked'
        ELSE 'draft'
      END,
      updated_at = clock_timestamp()
  WHERE id = NEW.asset_id;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS asset_rights_sync_media_status ON public.asset_rights;
CREATE TRIGGER asset_rights_sync_media_status
  AFTER INSERT OR UPDATE OF review_status ON public.asset_rights
  FOR EACH ROW EXECUTE FUNCTION public.sync_media_asset_rights_status();
REVOKE ALL ON FUNCTION public.sync_media_asset_rights_status() FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public.enforce_asset_rights_approval() IS
  'Public-use approval requires explicit commercial, platform, territory, consent, attribution, and provider-term evidence.';
