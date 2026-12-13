import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/integrations/supabase/types";
import type { Timeline } from "@/lib/rendering/timeline";

const MAX_REGISTERED_ASSET_BYTES = 50 * 1024 * 1024;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type ProjectSupabaseClient = SupabaseClient<Database>;

function sha256(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function detectAssetMime(
  bytes: Uint8Array,
  hint?: { expectedKind?: "image" | "audio" | "video" },
): { mimeType: string; extension: string } {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return { mimeType: "image/png", extension: "png" };
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mimeType: "image/jpeg", extension: "jpg" };
  }
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
  ) {
    return { mimeType: "image/webp", extension: "webp" };
  }
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WAVE"
  ) {
    return { mimeType: "audio/wav", extension: "wav" };
  }
  if (bytes.length >= 4 && String.fromCharCode(...bytes.slice(0, 4)) === "OggS") {
    return { mimeType: "audio/ogg", extension: "ogg" };
  }
  if (
    bytes.length >= 3 &&
    (String.fromCharCode(...bytes.slice(0, 3)) === "ID3" ||
      (bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0))
  ) {
    return { mimeType: "audio/mpeg", extension: "mp3" };
  }
  if (bytes.length >= 8 && String.fromCharCode(...bytes.slice(4, 8)) === "ftyp") {
    const brand = bytes.length >= 12 ? String.fromCharCode(...bytes.slice(8, 12)) : "";
    const isAudioBrand = /^M4[ABP ]/.test(brand) || hint?.expectedKind === "audio";
    const isVideoBrand =
      hint?.expectedKind === "video" ||
      (!isAudioBrand &&
        ["isom", "iso2", "iso5", "iso6", "mp41", "mp42", "avc1", "hvc1", "hev1", "qt  "].includes(
          brand,
        ));
    if (isVideoBrand) {
      return { mimeType: "video/mp4", extension: "mp4" };
    }
    return { mimeType: "audio/mp4", extension: "m4a" };
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1]! & 0xf6) === 0xf0) {
    return { mimeType: "audio/aac", extension: "aac" };
  }
  throw new Error("Render input is not a supported image, video, or audio format.");
}

function manifestInputHash(
  timeline: Timeline,
  entries: Array<{ role: string; sceneId: string | null; checksum: string }>,
): string {
  return sha256(
    JSON.stringify({
      projectId: timeline.project_id,
      scenes: timeline.scenes.map((scene) => ({
        id: scene.id,
        sceneNumber: scene.scene_number,
        duration: scene.duration_seconds,
        narration: scene.narration,
        cameraMotion: scene.camera_motion,
        transition: scene.transition,
        animation: scene.animation_spec ?? null,
      })),
      audio: timeline.audio_tracks.map((track) => ({
        id: track.id,
        type: track.type,
        volume: track.volume,
        start: track.start_time_seconds,
        duration: track.duration_seconds,
      })),
      settings: timeline.settings,
      assets: entries,
    }),
  );
}

export async function registerAssetBuffer({
  supabase,
  userId,
  projectId,
  bytes,
  assetType,
  role,
  sceneId,
  manifestId,
  origin,
  fileName,
}: {
  supabase: ProjectSupabaseClient;
  userId: string;
  projectId: string;
  bytes: Uint8Array;
  assetType: "image" | "video" | "voiceover" | "music" | "thumbnail" | "sfx";
  role: string;
  sceneId?: string | null;
  manifestId?: string;
  origin: string;
  fileName: string;
}) {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_REGISTERED_ASSET_BYTES) {
    throw new Error("Render input is empty or exceeds the 50 MB asset-registration limit.");
  }
  const checksum = sha256(bytes);
  const { mimeType, extension } = detectAssetMime(bytes);
  const storagePath = `${userId}/${projectId}/registered-assets/${checksum}.${extension}`;
  const storageResult = await supabase.storage
    .from("generated-assets")
    .upload(storagePath, bytes, { contentType: mimeType, upsert: true });
  if (storageResult.error) {
    throw new Error(`Could not store registered render input: ${storageResult.error.message}`);
  }

  const existing = await supabase
    .from("media_assets")
    .select("id")
    .eq("project_id", projectId)
    .eq("checksum_sha256", checksum)
    .eq("asset_type", assetType)
    .maybeSingle();
  if (existing.error)
    throw new Error(`Could not check the media registry: ${existing.error.message}`);

  let assetId = existing.data?.id as string | undefined;
  const metadata = { origin, file_name: path.basename(fileName), byte_length: bytes.byteLength };
  if (assetId) {
    const updated = await supabase
      .from("media_assets")
      .update({
        storage_path: storagePath,
        mime_type: mimeType,
        metadata,
        updated_at: new Date().toISOString(),
      })
      .eq("id", assetId);
    if (updated.error)
      throw new Error(`Could not update the media registry: ${updated.error.message}`);
  } else {
    const inserted = await supabase
      .from("media_assets")
      .insert({
        project_id: projectId,
        user_id: userId,
        asset_type: assetType,
        storage_path: storagePath,
        checksum_sha256: checksum,
        mime_type: mimeType,
        metadata,
        rights_status: "unknown",
        approval_status: "draft",
      })
      .select("id")
      .single();
    if (inserted.error || !inserted.data) {
      throw new Error(
        `Could not register the media asset: ${inserted.error?.message ?? "No asset ID returned."}`,
      );
    }
    assetId = inserted.data.id as string;
  }

  const rights = await supabase
    .from("asset_rights")
    .select("id")
    .eq("asset_id", assetId)
    .maybeSingle();
  if (rights.error)
    throw new Error(`Could not check the asset rights record: ${rights.error.message}`);
  if (!rights.data) {
    const createdRights = await supabase.from("asset_rights").insert({
      asset_id: assetId,
      rights_class: "unknown",
      copyright_status: "unknown",
      review_status: "pending",
      reviewer_note: "Rights evidence and approval are required before public publishing.",
    });
    if (createdRights.error) {
      throw new Error(`Could not create the asset rights record: ${createdRights.error.message}`);
    }
  }

  if (manifestId) {
    const safeSceneId = sceneId && UUID_PATTERN.test(sceneId) ? sceneId : null;
    const item = await supabase.from("render_manifest_items").upsert(
      {
        project_id: projectId,
        render_manifest_id: manifestId,
        asset_id: assetId,
        scene_id: safeSceneId,
        role,
        required: true,
        checksum_sha256: checksum,
      },
      { onConflict: "render_manifest_id,asset_id,scene_id,role" },
    );
    if (item.error)
      throw new Error(`Could not add input to the render manifest: ${item.error.message}`);

    const usage = await supabase.from("asset_usage").upsert(
      {
        project_id: projectId,
        asset_id: assetId,
        scene_id: safeSceneId,
        role,
        required: true,
        render_manifest_id: manifestId,
      },
      { onConflict: "render_manifest_id,asset_id,scene_id,role" },
    );
    if (usage.error) throw new Error(`Could not register asset usage: ${usage.error.message}`);
  }

  return { assetId, checksum, storagePath, mimeType };
}

export async function createRenderManifest({
  supabase,
  userId,
  jobId,
  timeline,
  sceneOrigins,
}: {
  supabase: ProjectSupabaseClient;
  userId: string;
  jobId: string;
  timeline: Timeline;
  sceneOrigins: Map<string, string>;
}): Promise<{ id: string; inputHash: string }> {
  const inputs: Array<{
    filePath: string;
    assetType: "image" | "video" | "voiceover" | "music" | "sfx";
    role: string;
    sceneId: string | null;
    origin: string;
  }> = [];
  for (const scene of timeline.scenes) {
    const isVideoScene = /\.(mp4|mov|webm)$/i.test(scene.image_path);
    inputs.push({
      filePath: scene.image_path,
      assetType: isVideoScene ? "video" : "image",
      role: isVideoScene ? "scene_broll" : "scene_image",
      sceneId: scene.id,
      origin: sceneOrigins.get(scene.id) ?? "render_local_input",
    });
  }
  for (const track of timeline.audio_tracks) {
    inputs.push({
      filePath: track.file_path,
      assetType: track.type === "voiceover" ? "voiceover" : track.type,
      role: track.type,
      sceneId: null,
      origin: "render_local_input",
    });
  }

  const prepared = await Promise.all(
    inputs.map(async (input) => {
      const buffer = await fs.readFile(input.filePath);
      if (buffer.byteLength === 0 || buffer.byteLength > MAX_REGISTERED_ASSET_BYTES) {
        throw new Error(`Render input ${path.basename(input.filePath)} is empty or exceeds 50 MB.`);
      }
      return { ...input, bytes: buffer, checksum: sha256(buffer) };
    }),
  );
  const inputHash = manifestInputHash(
    timeline,
    prepared.map(({ role, sceneId, checksum }) => ({ role, sceneId, checksum })),
  );
  const remoteReferences = new Map<string, string>();
  const assetChecksums: Record<string, string> = {};
  for (const input of prepared) {
    const { extension } = detectAssetMime(input.bytes);
    const storagePath = `${userId}/${timeline.project_id}/registered-assets/${input.checksum}.${extension}`;
    remoteReferences.set(input.filePath, `storage://generated-assets/${storagePath}`);
    assetChecksums[storagePath] = input.checksum;
  }
  const persistedTimeline = JSON.parse(JSON.stringify(timeline)) as Timeline;
  for (const scene of persistedTimeline.scenes) {
    const reference = remoteReferences.get(scene.image_path);
    if (!reference) throw new Error("Render manifest is missing a scene image reference.");
    scene.image_path = reference;
  }
  for (const track of persistedTimeline.audio_tracks) {
    const reference = remoteReferences.get(track.file_path);
    if (!reference) throw new Error("Render manifest is missing an audio track reference.");
    track.file_path = reference;
  }
  const inputManifest = JSON.parse(
    JSON.stringify({
      version: 1,
      timeline: persistedTimeline,
      assetChecksums,
    }),
  ) as Json;
  const created = await supabase
    .from("render_manifests")
    .insert({
      project_id: timeline.project_id,
      job_id: jobId,
      status: "preparing",
      input_hash: inputHash,
      input_manifest: inputManifest,
    })
    .select("id")
    .single();
  if (created.error || !created.data) {
    throw new Error(
      `Could not create render manifest. Apply migrations 0007 and 0008 before rendering: ${created.error?.message ?? "No manifest ID returned."}`,
    );
  }
  const manifestId = created.data.id as string;

  try {
    for (const input of prepared) {
      await registerAssetBuffer({
        supabase,
        userId,
        projectId: timeline.project_id,
        bytes: input.bytes,
        assetType: input.assetType,
        role: input.role,
        sceneId: input.sceneId,
        manifestId,
        origin: input.origin,
        fileName: input.filePath,
      });
    }
    const updated = await supabase
      .from("render_manifests")
      .update({ status: "rendering" })
      .eq("id", manifestId)
      .eq("project_id", timeline.project_id);
    if (updated.error) throw new Error(`Could not start render manifest: ${updated.error.message}`);
    timeline.metadata = { ...(timeline.metadata ?? {}), render_manifest_id: manifestId };
    return { id: manifestId, inputHash };
  } catch (error) {
    await supabase
      .from("render_manifests")
      .update({
        status: "failed",
        rights_check_result: {
          error: error instanceof Error ? error.message : "Asset registration failed.",
        },
      })
      .eq("id", manifestId);
    throw error;
  }
}

export async function completeRenderManifest({
  supabase,
  manifestId,
  projectId,
  outputPath,
  qualityStatus,
}: {
  supabase: ProjectSupabaseClient;
  manifestId: string;
  projectId: string;
  outputPath: string;
  qualityStatus: "PASS" | "WARN" | "FAIL";
}): Promise<void> {
  const output = await fs.readFile(outputPath);
  const result = await supabase
    .from("render_manifests")
    .update({
      status: "completed",
      output_hash: sha256(output),
      output_path: path.basename(outputPath),
      technical_qc_status: qualityStatus,
      rights_check_result: { status: "pending_review", checked_at: new Date().toISOString() },
      completed_at: new Date().toISOString(),
    })
    .eq("id", manifestId)
    .eq("project_id", projectId);
  if (result.error) {
    throw new Error(`Could not finalize render manifest: ${result.error.message}`);
  }
}

export async function getRenderRightsManifestHash(
  supabase: ProjectSupabaseClient,
  manifestId: string,
  additionalAssetIds: string[] = [],
): Promise<string> {
  const itemsResult = await supabase
    .from("render_manifest_items")
    .select("asset_id,scene_id,role,required,checksum_sha256")
    .eq("render_manifest_id", manifestId)
    .order("asset_id");
  if (itemsResult.error) {
    throw new Error(`Could not load render manifest inputs: ${itemsResult.error.message}`);
  }
  const items = (itemsResult.data ?? []) as Array<{
    asset_id: string;
    scene_id: string | null;
    role: string;
    required: boolean;
    checksum_sha256: string;
  }>;
  if (!items.length) throw new Error("Render manifest has no registered inputs.");
  const ids = [...new Set([...items.map((item) => item.asset_id), ...additionalAssetIds])].sort();
  const assetsResult = await supabase
    .from("media_assets")
    .select("id,asset_type,checksum_sha256,metadata,source_id")
    .in("id", ids)
    .order("id");
  if (assetsResult.error) {
    throw new Error(`Could not load registered render assets: ${assetsResult.error.message}`);
  }
  const rightsResult = await supabase
    .from("asset_rights")
    .select(
      "asset_id,rights_class,copyright_status,copyright_holder,license_name,license_version,license_url,attribution_text,permitted_use,permitted_platforms,permitted_territories,excluded_territories,commercial_use_allowed,modification_allowed,expires_at,evidence_storage_path,evidence_url,likeness_consent_status,trademark_status,privacy_status,defamation_status,music_master_rights_status,music_sync_rights_status,ai_provider,ai_model,ai_prompt_hash,ai_provider_terms_url,ai_commercial_use_allowed,review_status,reviewer_id,reviewed_at,reviewer_note",
    )
    .in("asset_id", ids)
    .order("asset_id");
  if (rightsResult.error) {
    throw new Error(`Could not load render input rights: ${rightsResult.error.message}`);
  }
  const projectResult = await supabase
    .from("render_manifests")
    .select("project_id")
    .eq("id", manifestId)
    .single();
  if (projectResult.error || !projectResult.data) {
    throw new Error(
      `Could not load render manifest project: ${projectResult.error?.message ?? "No project ID returned."}`,
    );
  }
  const claimsResult = await supabase
    .from("claims")
    .select(
      "id,claim_text,normalized_claim,claim_hash,claim_type,importance,status,first_seen_at,last_checked_at,updated_at",
    )
    .eq("project_id", projectResult.data.project_id)
    .order("claim_hash");
  if (claimsResult.error) {
    throw new Error(`Could not load stable claims for provenance: ${claimsResult.error.message}`);
  }
  const evidenceResult = await supabase
    .from("claim_evidence")
    .select(
      "id,claim_id,source_id,source_snapshot_id,quotation,location,support_position,confidence,reviewer_decision,reviewer_id,reviewer_note,checked_at",
    )
    .eq("project_id", projectResult.data.project_id)
    .order("claim_id")
    .order("id");
  if (evidenceResult.error) {
    throw new Error(
      `Could not load claim evidence for provenance: ${evidenceResult.error.message}`,
    );
  }
  const snapshotsResult = await supabase
    .from("source_snapshots")
    .select(
      "id,source_id,checksum_sha256,capture_status,captured_at,source_url,final_url,mime_type,parser_version,normalized_text,storage_path",
    )
    .eq("project_id", projectResult.data.project_id)
    .order("id");
  if (snapshotsResult.error) {
    throw new Error(
      `Could not load source snapshots for provenance: ${snapshotsResult.error.message}`,
    );
  }
  const sourcesResult = await supabase
    .from("research_sources")
    .select(
      "id,source_type,source_url,canonical_url,title,publisher,author,published_at,retrieved_at,citation_text,license_name,license_url,attribution_required,territory,expires_at,verification_status",
    )
    .eq("project_id", projectResult.data.project_id)
    .order("id");
  if (sourcesResult.error) {
    throw new Error(`Could not load source provenance: ${sourcesResult.error.message}`);
  }
  return sha256Canonical({
    items,
    assets: assetsResult.data ?? [],
    rights: rightsResult.data ?? [],
    claims: claimsResult.data ?? [],
    evidence: evidenceResult.data ?? [],
    snapshots: snapshotsResult.data ?? [],
    sources: sourcesResult.data ?? [],
  });
}

export function sha256Canonical(value: unknown): string {
  return sha256(JSON.stringify(value));
}
