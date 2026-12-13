import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import type { Json } from "@/integrations/supabase/types";
import { detectAssetMime, registerAssetBuffer } from "@/lib/publishing/phase1.server";

const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MAX_REQUEST_BYTES = MAX_FILE_BYTES + 1024 * 1024;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const SourceSchema = z.object({
  provider: z.enum(["openverse", "wikimedia_commons", "pexels", "pexels_video"]),
  providerAssetId: z.string().min(1).max(200),
  sourceUrl: z
    .string()
    .url()
    .refine((value) => new URL(value).protocol === "https:"),
  title: z.string().min(1).max(500),
  creator: z.string().max(500).nullable(),
  licenseName: z.string().max(300).nullable(),
  licenseUrl: z
    .string()
    .url()
    .refine((value) => new URL(value).protocol === "https:")
    .nullable(),
  attributionText: z.string().max(2000).nullable(),
  attributionRequired: z.boolean(),
  commercialUseAllowed: z.boolean().nullable(),
});

function jsonError(message: string, status: number, assetId?: string) {
  return Response.json({ error: message, ...(assetId ? { assetId } : {}) }, { status });
}

async function readBoundedBody(request: Request): Promise<ArrayBuffer> {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("Upload request has no body.");
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_REQUEST_BYTES) {
      await reader.cancel();
      throw new Error("Upload request exceeds the 50 MB limit.");
    }
    chunks.push(value);
  }
  const buffer = new ArrayBuffer(total);
  const body = new Uint8Array(buffer);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return buffer;
}

export const Route = createFileRoute("/api/media-upload")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const authorization = request.headers.get("authorization") ?? "";
        if (!authorization.startsWith("Bearer ")) {
          return jsonError("Authentication is required.", 401);
        }
        if (!request.headers.get("content-type")?.startsWith("multipart/form-data")) {
          return jsonError("Send the asset as multipart form data.", 415);
        }
        const contentLength = Number(request.headers.get("content-length"));
        if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
          return jsonError("Upload request exceeds the 50 MB limit.", 413);
        }

        const bodyBytes = await readBoundedBody(request).catch((error: unknown) => {
          if (error instanceof Error && error.message.includes("limit")) {
            return null;
          }
          throw error;
        });
        if (!bodyBytes) return jsonError("Upload request exceeds the 50 MB limit.", 413);

        let form: FormData;
        try {
          form = await new Request(request.url, {
            method: "POST",
            headers: request.headers,
            body: bodyBytes,
          }).formData();
        } catch {
          return jsonError("Could not parse the multipart upload.", 400);
        }

        const projectId = form.get("projectId");
        const sceneId = form.get("sceneId");
        const file = form.get("file");
        if (
          typeof projectId !== "string" ||
          !UUID_PATTERN.test(projectId) ||
          (sceneId !== null && (typeof sceneId !== "string" || !UUID_PATTERN.test(sceneId))) ||
          !(file instanceof File)
        ) {
          return jsonError("Project, scene, or file input is invalid.", 400);
        }
        if (file.size === 0 || file.size > MAX_FILE_BYTES) {
          return jsonError("Choose a non-empty image no larger than 50 MB.", 413);
        }

        let source: z.infer<typeof SourceSchema> | null = null;
        const sourceJson = form.get("source");
        if (typeof sourceJson === "string" && sourceJson) {
          try {
            source = SourceSchema.parse(JSON.parse(sourceJson));
          } catch {
            return jsonError("Source and license metadata is invalid.", 400);
          }
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const token = authorization.slice("Bearer ".length).trim();
        const { data: authData, error: authError } = await supabaseAdmin.auth.getUser(token);
        if (authError || !authData.user) return jsonError("Authentication is invalid.", 401);

        const { data: project, error: projectError } = await supabaseAdmin
          .from("projects")
          .select("id")
          .eq("id", projectId)
          .eq("user_id", authData.user.id)
          .maybeSingle();
        if (projectError) {
          console.error("[media-upload] Could not verify project ownership:", projectError.message);
          return jsonError("Could not verify project access.", 500);
        }
        if (!project) return jsonError("Project not found.", 404);

        if (typeof sceneId === "string") {
          const { data: scene, error: sceneError } = await supabaseAdmin
            .from("scenes")
            .select("id")
            .eq("id", sceneId)
            .eq("project_id", projectId)
            .maybeSingle();
          if (sceneError) {
            console.error("[media-upload] Could not verify scene ownership:", sceneError.message);
            return jsonError("Could not verify scene access.", 500);
          }
          if (!scene) return jsonError("Scene not found in this project.", 404);
        }

        const bytes = new Uint8Array(await file.arrayBuffer());
        const expectsVideo = file.type.startsWith("video/") || /\.(mp4|mov)$/i.test(file.name);
        let detected: ReturnType<typeof detectAssetMime>;
        try {
          detected = detectAssetMime(bytes, expectsVideo ? { expectedKind: "video" } : undefined);
        } catch {
          return jsonError("Only supported image or MP4 video formats can be uploaded here.", 415);
        }
        const isVideo = detected.mimeType.startsWith("video/");
        if (!detected.mimeType.startsWith("image/") && !isVideo) {
          return jsonError("Only image or MP4 video assets can be uploaded here.", 415);
        }

        const registered = await registerAssetBuffer({
          supabase: supabaseAdmin,
          userId: authData.user.id,
          projectId,
          bytes,
          assetType: isVideo ? "video" : "image",
          role: isVideo ? "scene-broll" : "scene-image",
          sceneId: typeof sceneId === "string" ? sceneId : null,
          origin: source ? `${source.provider}:${source.providerAssetId}` : "user_upload",
          fileName: file.name,
        });

        let sourceId: string | null = null;
        if (source) {
          const now = new Date().toISOString();
          const { data: savedSource, error: sourceError } = await supabaseAdmin
            .from("research_sources")
            .insert({
              project_id: projectId,
              source_type: "media",
              provider: source.provider,
              source_url: source.sourceUrl,
              canonical_url: source.sourceUrl,
              title: source.title,
              author: source.creator,
              license_name: source.licenseName,
              license_url: source.licenseUrl,
              citation_text: source.attributionText,
              attribution_required: source.attributionRequired,
              retrieved_at: now,
              verification_status: "needs_review",
              raw_metadata: { ...source, registered_asset_id: registered.assetId } as Json,
            })
            .select("id")
            .single();
          if (sourceError || !savedSource) {
            console.error(
              "[media-upload] Asset stored but source metadata was not saved:",
              sourceError?.message,
            );
            return jsonError(
              "Asset was stored, but its source record could not be saved. Retry with the source metadata.",
              500,
              registered.assetId,
            );
          }
          sourceId = savedSource.id;

          const { error: metadataError } = await supabaseAdmin
            .from("media_assets")
            .update({
              provider: source.provider,
              provider_asset_id: source.providerAssetId,
              original_url: source.sourceUrl,
              source_id: sourceId,
              metadata: {
                origin: "provider_search_upload",
                file_name: file.name,
                byte_length: file.size,
                title: source.title,
                creator: source.creator,
                license_name: source.licenseName,
                license_url: source.licenseUrl,
                commercial_use_candidate: source.commercialUseAllowed,
              },
            })
            .eq("id", registered.assetId);
          if (metadataError) {
            console.error(
              "[media-upload] Asset stored but source linkage failed:",
              metadataError.message,
            );
            return jsonError(
              "Asset and source are stored, but the provenance link could not be saved.",
              500,
              registered.assetId,
            );
          }

          const { error: rightsError } = await supabaseAdmin
            .from("asset_rights")
            .update({
              license_name: source.licenseName,
              license_url: source.licenseUrl,
              attribution_text: source.attributionText,
              reviewer_note:
                "Provider listing details are unverified suggestions; human review is required.",
            })
            .eq("asset_id", registered.assetId);
          if (rightsError) {
            console.error(
              "[media-upload] Asset stored but rights metadata could not be saved:",
              rightsError.message,
            );
            return jsonError(
              "Asset is stored, but its suggested rights details could not be saved.",
              500,
              registered.assetId,
            );
          }
        }

        if (typeof sceneId === "string") {
          const { error: usageError } = await supabaseAdmin.from("asset_usage").upsert(
            {
              project_id: projectId,
              asset_id: registered.assetId,
              scene_id: sceneId,
              role: "scene-image",
              required: true,
              render_manifest_id: null,
            },
            { onConflict: "render_manifest_id,asset_id,scene_id,role" },
          );
          if (usageError) {
            console.error(
              "[media-upload] Asset stored but scene usage was not saved:",
              usageError.message,
            );
            return jsonError(
              "Asset is stored, but its scene link could not be saved.",
              500,
              registered.assetId,
            );
          }
          const { error: sceneUpdateError } = await supabaseAdmin
            .from("scenes")
            .update({
              image_url: `storage://generated-assets/${registered.storagePath}`,
              status: "COMPLETED",
            })
            .eq("id", sceneId)
            .eq("project_id", projectId);
          if (sceneUpdateError) {
            console.error(
              "[media-upload] Asset stored but scene image reference was not updated:",
              sceneUpdateError.message,
            );
            return jsonError(
              "Asset is stored and linked, but the storyboard image reference could not be updated.",
              500,
              registered.assetId,
            );
          }
        }

        return Response.json({
          ok: true,
          assetId: registered.assetId,
          sourceId,
          mimeType: registered.mimeType,
          checksum: registered.checksum,
          rightsStatus: "unknown",
        });
      },
    },
  },
});
