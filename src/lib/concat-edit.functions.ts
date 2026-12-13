import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database } from "@/integrations/supabase/types";
import { resolveOwnedAssetStoragePath } from "@/lib/rendering/asset-path";
import { z } from "zod";

const ProjectId = z.object({ projectId: z.string().uuid() });
const EditId = z.object({ id: z.string().uuid(), projectId: z.string().uuid() });
const AssetKind = z.enum(["scene", "voiceover", "media_asset"]);
const AssetPathExtension: Record<string, string> = {
  "image/avif": "avif",
  "image/bmp": "bmp",
  "image/gif": "gif",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/svg+xml": "svg",
  "image/tiff": "tif",
  "image/webp": "webp",
  "audio/aac": "aac",
  "audio/flac": "flac",
  "audio/mp4": "m4a",
  "audio/mpeg": "mp3",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "video/x-matroska": "mkv",
};

type AssetSource = {
  id: string;
  kind: z.infer<typeof AssetKind>;
  reference: string | null;
  mimeType: string | null;
  checksumSha256: string | null;
  rightsStatus: string | null;
  assetType: string;
  relativePath: string;
};

function getStorageOrigin(): string {
  const url = process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"];
  if (!url) throw new Error("Supabase is not configured on the server.");
  return new URL(url).origin;
}

function extensionFor(source: AssetSource): string | null {
  const mimeExtension = source.mimeType ? AssetPathExtension[source.mimeType.toLowerCase()] : null;
  if (mimeExtension) return mimeExtension;

  const path = source.reference?.split("?")[0] ?? "";
  const match = /\.([a-z0-9]{2,5})$/i.exec(path);
  const extension = match?.[1]?.toLowerCase();
  return extension && /^[a-z0-9]{2,5}$/.test(extension) ? extension : null;
}

async function loadConcatAssetManifest(
  context: { supabase: SupabaseClient<Database>; userId: string },
  projectId: string,
) {
  const [project, scenes, voiceovers, mediaAssets] = await Promise.all([
    context.supabase.from("projects").select("id").eq("id", projectId).maybeSingle(),
    context.supabase
      .from("scenes")
      .select("id,scene_number,image_url")
      .eq("project_id", projectId)
      .order("scene_number"),
    context.supabase
      .from("voiceovers")
      .select("id,audio_url")
      .eq("project_id", projectId)
      .not("audio_url", "is", null)
      .order("created_at", { ascending: false })
      .limit(1),
    context.supabase
      .from("media_assets")
      .select("id,asset_type,storage_path,original_url,mime_type,checksum_sha256,rights_status")
      .eq("project_id", projectId)
      .eq("user_id", context.userId)
      .order("created_at"),
  ]);
  if (project.error)
    throw new Error(`Could not verify the production project: ${project.error.message}`);
  if (!project.data) throw new Error("That production project was not found in your account.");
  if (scenes.error) throw new Error(`Could not load production scenes: ${scenes.error.message}`);
  if (voiceovers.error)
    throw new Error(`Could not load production voiceovers: ${voiceovers.error.message}`);
  if (mediaAssets.error)
    throw new Error(`Could not load production media assets: ${mediaAssets.error.message}`);

  const sources: AssetSource[] = [];
  for (const scene of scenes.data ?? []) {
    if (!scene.image_url) continue;
    const extension = extensionFor({
      id: scene.id,
      kind: "scene",
      reference: scene.image_url,
      mimeType: null,
      checksumSha256: null,
      rightsStatus: null,
      assetType: "image",
      relativePath: "",
    });
    sources.push({
      id: scene.id,
      kind: "scene",
      reference: scene.image_url,
      mimeType: null,
      checksumSha256: null,
      rightsStatus: null,
      assetType: "image",
      relativePath: `Media/Scenes/scene-${String(scene.scene_number).padStart(3, "0")}.${extension ?? "missing"}`,
    });
  }

  const latestVoiceover = voiceovers.data?.[0];
  if (latestVoiceover?.audio_url) {
    sources.push({
      id: latestVoiceover.id,
      kind: "voiceover",
      reference: latestVoiceover.audio_url,
      mimeType: null,
      checksumSha256: null,
      rightsStatus: null,
      assetType: "audio",
      relativePath: "Media/Audio/voiceover",
    });
  }

  for (const asset of mediaAssets.data ?? []) {
    const reference = asset.storage_path
      ? asset.storage_path.startsWith("storage://")
        ? asset.storage_path
        : `storage://generated-assets/${asset.storage_path}`
      : asset.original_url;
    if (!reference) continue;
    sources.push({
      id: asset.id,
      kind: "media_asset",
      reference,
      mimeType: asset.mime_type,
      checksumSha256: asset.checksum_sha256,
      rightsStatus: asset.rights_status,
      assetType: asset.asset_type,
      relativePath: `Media/Additional/${asset.id}`,
    });
  }

  const assets: Array<{
    id: string;
    kind: z.infer<typeof AssetKind>;
    relativePath: string;
    mimeType: string | null;
    checksumSha256: string | null;
    rightsStatus: string | null;
    assetType: string;
    storageRef: string;
  }> = [];
  const issues: Array<{ id: string; kind: z.infer<typeof AssetKind>; reason: string }> = [];
  const seenPaths = new Set<string>();
  const storageOrigin = getStorageOrigin();

  for (const source of sources) {
    const objectPath = source.reference
      ? resolveOwnedAssetStoragePath(source.reference, storageOrigin, context.userId, projectId)
      : null;
    if (!objectPath) {
      issues.push({
        id: source.id,
        kind: source.kind,
        reason: "The asset is not in this project's private generated-assets storage.",
      });
      continue;
    }
    if (seenPaths.has(objectPath)) continue;
    seenPaths.add(objectPath);

    const extension = extensionFor(source);
    if (!extension) {
      issues.push({
        id: source.id,
        kind: source.kind,
        reason: "The asset file type could not be determined.",
      });
      continue;
    }
    const relativePath = source.relativePath.endsWith("missing")
      ? source.relativePath.replace(/missing$/, extension)
      : source.relativePath.includes(".")
        ? source.relativePath
        : `${source.relativePath}.${extension}`;
    assets.push({
      id: source.id,
      kind: source.kind,
      relativePath,
      mimeType: source.mimeType,
      checksumSha256: source.checksumSha256,
      rightsStatus: source.rightsStatus,
      assetType: source.assetType,
      storageRef: `storage://generated-assets/${objectPath}`,
    });
  }

  return { assets, issues };
}

export const listConcatEditProjects = createServerFn({ method: "GET" })
  .inputValidator((data: unknown) => ProjectId.parse(data))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const { data: rows, error } = await context.supabase
      .from("concat_edit_projects")
      .select(
        "id,production_project_id,name,status,asset_manifest,last_opened_at,last_saved_at,created_at,updated_at",
      )
      .eq("production_project_id", data.projectId)
      .eq("user_id", context.userId)
      .order("created_at", { ascending: true });
    if (error) throw new Error(`Could not load Concat edits: ${error.message}`);
    return rows ?? [];
  });

export const createConcatEditProject = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) =>
    z
      .object({
        projectId: z.string().uuid(),
        name: z.string().trim().min(1).max(120),
      })
      .parse(data),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const { data: project, error: projectError } = await context.supabase
      .from("projects")
      .select("id")
      .eq("id", data.projectId)
      .maybeSingle();
    if (projectError)
      throw new Error(`Could not verify the production project: ${projectError.message}`);
    if (!project) throw new Error("That production project was not found in your account.");

    const { data: row, error } = await context.supabase
      .from("concat_edit_projects")
      .insert({
        production_project_id: data.projectId,
        user_id: context.userId,
        name: data.name,
      })
      .select(
        "id,production_project_id,name,status,asset_manifest,last_opened_at,last_saved_at,created_at,updated_at",
      )
      .single();
    if (error) throw new Error(`Could not create the Concat edit: ${error.message}`);
    return row;
  });

export const getConcatEditAssetManifest = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) => EditId.parse(data))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const { data: edit, error } = await context.supabase
      .from("concat_edit_projects")
      .select("id,production_project_id")
      .eq("id", data.id)
      .eq("production_project_id", data.projectId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw new Error(`Could not verify the Concat edit: ${error.message}`);
    if (!edit) throw new Error("That Concat edit was not found in your account.");
    return loadConcatAssetManifest(context, data.projectId);
  });

export const setConcatEditProjectStatus = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        projectId: z.string().uuid(),
        status: z.enum(["preparing", "ready", "recovery_required"]),
      })
      .parse(data),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const assetManifest =
      data.status === "ready" ? await loadConcatAssetManifest(context, data.projectId) : null;
    const status =
      data.status === "ready" && assetManifest && assetManifest.issues.length > 0
        ? "recovery_required"
        : data.status;
    const update = {
      status,
      updated_at: new Date().toISOString(),
      ...(assetManifest ? { asset_manifest: assetManifest.assets } : {}),
      ...(status === "ready" ? { last_opened_at: new Date().toISOString() } : {}),
    };
    const { data: row, error } = await context.supabase
      .from("concat_edit_projects")
      .update(update)
      .eq("id", data.id)
      .eq("production_project_id", data.projectId)
      .eq("user_id", context.userId)
      .select("id,status,asset_manifest,last_opened_at,updated_at")
      .maybeSingle();
    if (error) throw new Error(`Could not update the Concat edit status: ${error.message}`);
    if (!row) throw new Error("That Concat edit was not found in your account.");
    return { ...row, issues: assetManifest?.issues ?? [] };
  });

export const recordConcatEditSave = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) => EditId.parse(data))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const savedAt = new Date().toISOString();
    const { data: row, error } = await context.supabase
      .from("concat_edit_projects")
      .update({ last_saved_at: savedAt, updated_at: savedAt })
      .eq("id", data.id)
      .eq("production_project_id", data.projectId)
      .eq("user_id", context.userId)
      .select("id,last_saved_at")
      .maybeSingle();
    if (error) throw new Error(`Could not record the Concat save: ${error.message}`);
    if (!row) throw new Error("That Concat edit was not found in your account.");
    return row;
  });
