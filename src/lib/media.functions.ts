import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { searchMediaCandidates } from "@/lib/media/providers.server";
import { safeFetchPublicHttps } from "@/lib/research/providers/web-url";
import { detectAssetMime, registerAssetBuffer } from "@/lib/publishing/phase1.server";
import type { Json } from "@/integrations/supabase/types";
import { z } from "zod";

const SearchInput = z.object({
  projectId: z.string().uuid(),
  provider: z.enum(["openverse", "wikimedia_commons", "pexels", "pexels_video"]),
  query: z.string().trim().min(1).max(200),
});

const ImportStockInput = z.object({
  projectId: z.string().uuid(),
  sceneId: z.string().uuid().nullable().optional(),
  candidate: z.object({
    provider: z.enum(["openverse", "wikimedia_commons", "pexels", "pexels_video"]),
    providerAssetId: z.string().min(1).max(200),
    assetKind: z.enum(["image", "video"]).default("image"),
    title: z.string().min(1).max(500),
    creator: z.string().max(500).nullable(),
    sourceUrl: z.string().url(),
    downloadUrl: z.string().url(),
    licenseName: z.string().max(300).nullable(),
    licenseUrl: z.string().url().nullable(),
    attributionText: z.string().max(2000).nullable(),
    attributionRequired: z.boolean(),
    commercialUseAllowed: z.boolean().nullable(),
  }),
});

const ReviewInput = z.object({
  projectId: z.string().uuid(),
  assetId: z.string().uuid(),
  reviewStatus: z.enum(["approved", "blocked", "needs_review"]),
  rightsClass: z.enum([
    "owned",
    "licensed",
    "public_domain",
    "creative_commons",
    "platform_allowed",
    "generated",
    "unknown",
    "restricted",
  ]),
  copyrightStatus: z.enum(["owned", "licensed", "public_domain", "unknown", "restricted"]),
  copyrightHolder: z.string().max(300).nullable(),
  licenseName: z.string().max(300).nullable(),
  licenseVersion: z.string().max(100).nullable(),
  licenseUrl: z.string().url().nullable(),
  attributionText: z.string().max(2000).nullable(),
  permittedUse: z.string().max(1000).nullable(),
  permittedPlatforms: z.array(z.string().min(1).max(80)).max(30),
  permittedTerritories: z.array(z.string().min(1).max(80)).max(250),
  excludedTerritories: z.array(z.string().min(1).max(80)).max(250),
  commercialUseAllowed: z.boolean().nullable(),
  modificationAllowed: z.boolean().nullable(),
  expiresAt: z.string().datetime().nullable(),
  evidenceStoragePath: z.string().max(500).nullable(),
  evidenceUrl: z.string().url().nullable(),
  likenessConsentStatus: z.enum(["not_required", "approved", "pending", "unknown", "blocked"]),
  trademarkStatus: z.enum(["not_applicable", "approved", "pending", "unknown", "blocked"]),
  privacyStatus: z.enum(["not_applicable", "approved", "pending", "unknown", "blocked"]),
  defamationStatus: z.enum(["not_applicable", "approved", "pending", "unknown", "blocked"]),
  musicMasterRightsStatus: z.enum(["not_applicable", "approved", "pending", "unknown", "blocked"]),
  musicSyncRightsStatus: z.enum(["not_applicable", "approved", "pending", "unknown", "blocked"]),
  aiProvider: z.string().max(200).nullable(),
  aiModel: z.string().max(200).nullable(),
  aiPromptHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable(),
  aiProviderTermsUrl: z.string().url().nullable(),
  aiCommercialUseAllowed: z.boolean().nullable(),
  reviewerNote: z.string().max(2000).nullable(),
});

export const listProjectMediaAssets = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => z.object({ projectId: z.string().uuid() }).parse(input))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const { data: project, error: projectError } = await context.supabase
      .from("projects")
      .select("id")
      .eq("id", data.projectId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (projectError) throw new Error(`Could not verify project access: ${projectError.message}`);
    if (!project) throw new Error("Project not found.");

    const { data: assets, error: assetsError } = await context.supabase
      .from("media_assets")
      .select(
        "id,asset_type,storage_path,original_url,provider,provider_asset_id,checksum_sha256,mime_type,metadata,rights_status,approval_status,source_id,created_at",
      )
      .eq("project_id", data.projectId)
      .order("created_at", { ascending: false });
    if (assetsError) throw new Error(`Could not load project media assets: ${assetsError.message}`);
    const { data: scenes, error: scenesError } = await context.supabase
      .from("scenes")
      .select("id,scene_number")
      .eq("project_id", data.projectId)
      .order("scene_number", { ascending: true });
    if (scenesError) throw new Error(`Could not load project scenes: ${scenesError.message}`);
    if (!assets.length) return { assets: [], scenes };

    const assetIds = assets.map((asset) => asset.id);
    const sourceIds = assets.flatMap((asset) => (asset.source_id ? [asset.source_id] : []));
    const [rightsResult, usageResult, sourcesResult] = await Promise.all([
      context.supabase.from("asset_rights").select("*").in("asset_id", assetIds),
      context.supabase
        .from("asset_usage")
        .select("asset_id,scene_id,role,required")
        .in("asset_id", assetIds),
      sourceIds.length
        ? context.supabase
            .from("research_sources")
            .select(
              "id,title,source_url,license_name,license_url,citation_text,author,attribution_required",
            )
            .in("id", sourceIds)
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (rightsResult.error)
      throw new Error(`Could not load media rights records: ${rightsResult.error.message}`);
    if (usageResult.error)
      throw new Error(`Could not load scene asset usage: ${usageResult.error.message}`);
    if (sourcesResult.error)
      throw new Error(`Could not load media source details: ${sourcesResult.error.message}`);
    const rightsByAsset = new Map(
      (rightsResult.data ?? []).map((record) => [record.asset_id, record]),
    );
    const sourceById = new Map((sourcesResult.data ?? []).map((record) => [record.id, record]));
    const usagesByAsset = new Map<string, typeof usageResult.data>();
    for (const usage of usageResult.data ?? []) {
      usagesByAsset.set(usage.asset_id, [...(usagesByAsset.get(usage.asset_id) ?? []), usage]);
    }
    return {
      assets: assets.map((asset) => ({
        ...asset,
        rights: rightsByAsset.get(asset.id) ?? null,
        source: asset.source_id ? (sourceById.get(asset.source_id) ?? null) : null,
        usages: usagesByAsset.get(asset.id) ?? [],
      })),
      scenes,
    };
  });

export const searchProjectMedia = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => SearchInput.parse(input))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const { data: project, error } = await context.supabase
      .from("projects")
      .select("id")
      .eq("id", data.projectId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw new Error(`Could not verify project access: ${error.message}`);
    if (!project) throw new Error("Project not found.");
    return {
      candidates: await searchMediaCandidates(data.provider, data.query, 20),
    };
  });

export const reviewMediaAssetRights = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => ReviewInput.parse(input))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const { projectId, assetId, reviewStatus, ...rights } = data;
    const { data: project, error: projectError } = await context.supabase
      .from("projects")
      .select("id")
      .eq("id", projectId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (projectError) throw new Error(`Could not verify project access: ${projectError.message}`);
    if (!project) throw new Error("Project not found.");
    const { data: asset, error: assetError } = await context.supabase
      .from("media_assets")
      .select("id")
      .eq("id", assetId)
      .eq("project_id", projectId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (assetError) throw new Error(`Could not verify asset ownership: ${assetError.message}`);
    if (!asset) throw new Error("Asset not found in this project.");

    const { data: updated, error } = await context.supabase
      .from("asset_rights")
      .update({
        rights_class: rights.rightsClass,
        copyright_status: rights.copyrightStatus,
        copyright_holder: rights.copyrightHolder,
        license_name: rights.licenseName,
        license_version: rights.licenseVersion,
        license_url: rights.licenseUrl,
        attribution_text: rights.attributionText,
        permitted_use: rights.permittedUse,
        permitted_platforms: rights.permittedPlatforms,
        permitted_territories: rights.permittedTerritories,
        excluded_territories: rights.excludedTerritories,
        commercial_use_allowed: rights.commercialUseAllowed,
        modification_allowed: rights.modificationAllowed,
        expires_at: rights.expiresAt,
        evidence_storage_path: rights.evidenceStoragePath,
        evidence_url: rights.evidenceUrl,
        likeness_consent_status: rights.likenessConsentStatus,
        trademark_status: rights.trademarkStatus,
        privacy_status: rights.privacyStatus,
        defamation_status: rights.defamationStatus,
        music_master_rights_status: rights.musicMasterRightsStatus,
        music_sync_rights_status: rights.musicSyncRightsStatus,
        ai_provider: rights.aiProvider,
        ai_model: rights.aiModel,
        ai_prompt_hash: rights.aiPromptHash,
        ai_provider_terms_url: rights.aiProviderTermsUrl,
        ai_commercial_use_allowed: rights.aiCommercialUseAllowed,
        review_status: reviewStatus,
        reviewer_id: context.userId,
        reviewed_at: new Date().toISOString(),
        reviewer_note: rights.reviewerNote,
        updated_at: new Date().toISOString(),
      })
      .eq("asset_id", assetId)
      .select("asset_id")
      .maybeSingle();
    if (error) throw new Error(`Could not save rights review: ${error.message}`);
    if (!updated) throw new Error(`Asset ${assetId} was not found in project ${projectId}.`);
    return { assetId, reviewStatus };
  });

export const importProjectStockMedia = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => ImportStockInput.parse(input))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const { projectId, sceneId, candidate } = data;
    const { data: project, error: projectError } = await context.supabase
      .from("projects")
      .select("id")
      .eq("id", projectId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (projectError) throw new Error(`Could not verify project access: ${projectError.message}`);
    if (!project) throw new Error("Project not found.");

    if (sceneId) {
      const { data: scene, error: sceneError } = await context.supabase
        .from("scenes")
        .select("id")
        .eq("id", sceneId)
        .eq("project_id", projectId)
        .maybeSingle();
      if (sceneError) throw new Error(`Could not verify scene access: ${sceneError.message}`);
      if (!scene) throw new Error("Scene not found in this project.");
    }

    const { finalUrl, bytes } = await safeFetchPublicHttps(candidate.downloadUrl, {
      maxBytes: 45 * 1024 * 1024,
      timeoutMs: 30_000,
    });
    const detected = detectAssetMime(bytes, {
      expectedKind: candidate.assetKind === "video" ? "video" : "image",
    });
    const isVideo = detected.mimeType.startsWith("video/");
    const isImage = detected.mimeType.startsWith("image/");
    if (!isVideo && !isImage) {
      throw new Error("Remote stock asset was not a supported PNG, JPEG, WebP, or MP4 file.");
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const registered = await registerAssetBuffer({
      supabase: supabaseAdmin,
      userId: context.userId,
      projectId,
      bytes,
      assetType: isVideo ? "video" : "image",
      role: isVideo ? "scene-broll" : "scene-image",
      sceneId: sceneId ?? null,
      origin: `${candidate.provider}:${candidate.providerAssetId}`,
      fileName: `${candidate.providerAssetId}.${detected.extension}`,
    });

    const now = new Date().toISOString();
    const { data: savedSource } = await supabaseAdmin
      .from("research_sources")
      .insert({
        project_id: projectId,
        source_type: "media",
        provider: candidate.provider,
        source_url: candidate.sourceUrl,
        canonical_url: candidate.sourceUrl,
        title: candidate.title,
        author: candidate.creator,
        license_name: candidate.licenseName,
        license_url: candidate.licenseUrl,
        citation_text: candidate.attributionText,
        attribution_required: candidate.attributionRequired,
        retrieved_at: now,
        verification_status: "needs_review",
        raw_metadata: {
          ...candidate,
          finalDownloadUrl: finalUrl,
          registered_asset_id: registered.assetId,
        } as Json,
      })
      .select("id")
      .maybeSingle();

    await supabaseAdmin
      .from("media_assets")
      .update({
        provider: candidate.provider,
        provider_asset_id: candidate.providerAssetId,
        original_url: candidate.sourceUrl,
        source_id: savedSource?.id ?? null,
        metadata: {
          origin: "stock_auto_import",
          asset_kind: candidate.assetKind,
          title: candidate.title,
          creator: candidate.creator,
          license_name: candidate.licenseName,
          license_url: candidate.licenseUrl,
          commercial_use_candidate: candidate.commercialUseAllowed,
        },
      })
      .eq("id", registered.assetId);

    const licenseLower = (candidate.licenseName ?? "").toLowerCase();
    const isCcZero =
      licenseLower.includes("cc0") ||
      licenseLower.includes("public domain") ||
      licenseLower === "pdm";
    const inferredRightsClass = isCcZero
      ? "public_domain"
      : candidate.provider === "pexels" || candidate.provider === "pexels_video"
        ? "platform_allowed"
        : candidate.licenseName
          ? "creative_commons"
          : "unknown";
    const inferredCopyright = isCcZero
      ? "public_domain"
      : candidate.licenseName
        ? "licensed"
        : "unknown";

    await supabaseAdmin
      .from("asset_rights")
      .update({
        rights_class: inferredRightsClass,
        copyright_status: inferredCopyright,
        copyright_holder: candidate.creator,
        license_name: candidate.licenseName,
        license_url: candidate.licenseUrl,
        attribution_text: candidate.attributionText,
        permitted_platforms: ["youtube"],
        permitted_territories: ["worldwide"],
        commercial_use_allowed: candidate.commercialUseAllowed,
        modification_allowed:
          candidate.commercialUseAllowed === true && !licenseLower.includes("nd"),
        evidence_url: candidate.sourceUrl,
        reviewer_note:
          "Prefilled from stock provider metadata; review consent/license and approve before public YouTube release.",
      })
      .eq("asset_id", registered.assetId);

    if (sceneId) {
      await supabaseAdmin.from("asset_usage").upsert(
        {
          project_id: projectId,
          asset_id: registered.assetId,
          scene_id: sceneId,
          role: isVideo ? "scene-broll" : "scene-image",
          required: true,
          render_manifest_id: null,
        },
        { onConflict: "render_manifest_id,asset_id,scene_id,role" },
      );

      await supabaseAdmin
        .from("scenes")
        .update({
          image_url: `storage://generated-assets/${registered.storagePath}`,
          status: "COMPLETED",
        })
        .eq("id", sceneId)
        .eq("project_id", projectId);
    }

    return {
      ok: true,
      assetId: registered.assetId,
      mimeType: detected.mimeType,
      linkedSceneId: sceneId ?? null,
    };
  });
