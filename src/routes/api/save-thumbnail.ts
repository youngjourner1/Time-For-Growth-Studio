import { createClient } from "@supabase/supabase-js";
import { createFileRoute } from "@tanstack/react-router";
import { randomUUID } from "node:crypto";
import type { Database } from "@/integrations/supabase/types";
import { detectAssetMime } from "@/lib/publishing/phase1.server";

const BUCKET = "generated-assets";
const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

async function authenticateBearerUser(request: Request): Promise<string | Response> {
  const authorization = request.headers.get("authorization") ?? "";
  const match = /^Bearer ([^\s,]+)$/.exec(authorization);
  const token = match?.[1];
  if (!token) return jsonError("Authentication token is required.", 401);

  const supabaseUrl = process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"];
  const publishableKey =
    process.env["SUPABASE_PUBLISHABLE_KEY"] || process.env["VITE_SUPABASE_PUBLISHABLE_KEY"];
  if (!supabaseUrl || !publishableKey) {
    return jsonError("Authentication is not configured on the server.", 503);
  }

  const authClient = createClient<Database>(supabaseUrl, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await authClient.auth.getUser(token);
  const userId = userData?.user?.id;
  if (userError || typeof userId !== "string") {
    return jsonError("Your session is invalid or expired. Sign in again.", 401);
  }
  return userId;
}

export const Route = createFileRoute("/api/save-thumbnail")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const userId = await authenticateBearerUser(request);
        if (userId instanceof Response) return userId;

        const url = new URL(request.url);
        const projectId = url.searchParams.get("projectId") ?? "";
        const thumbnailId = url.searchParams.get("thumbnailId") ?? "";
        if (!UUID_PATTERN.test(projectId) || !UUID_PATTERN.test(thumbnailId)) {
          return jsonError("A valid projectId and thumbnailId are required.", 400);
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data: project, error: projectError } = await supabaseAdmin
          .from("projects")
          .select("id,user_id")
          .eq("id", projectId)
          .maybeSingle();
        if (projectError) return jsonError("Could not load project.", 500);
        if (!project || project.user_id !== userId) {
          return jsonError("Project not found in your account.", 404);
        }

        const { data: thumb, error: thumbError } = await supabaseAdmin
          .from("thumbnails")
          .select("id,image_url")
          .eq("id", thumbnailId)
          .eq("project_id", projectId)
          .maybeSingle();
        if (thumbError) return jsonError("Could not load thumbnail.", 500);
        const ref = typeof thumb?.image_url === "string" ? thumb.image_url : "";
        const prefix = `storage://${BUCKET}/`;
        if (!ref.startsWith(prefix)) {
          return jsonError("Thumbnail does not have an editable private storage image.", 404);
        }

        const objectPath = ref.slice(prefix.length);
        if (!objectPath.startsWith(`${userId}/${projectId}/`) || objectPath.includes("..")) {
          return jsonError("Thumbnail path is outside your project workspace.", 403);
        }

        const { data: fileBlob, error: downloadError } = await supabaseAdmin.storage
          .from(BUCKET)
          .download(objectPath);
        if (downloadError || !fileBlob) {
          return jsonError("Could not download thumbnail from storage.", 502);
        }
        const bytes = new Uint8Array(await fileBlob.arrayBuffer());
        let mimeType = "image/png";
        try {
          mimeType = detectAssetMime(bytes).mimeType;
        } catch {
          return jsonError("Stored thumbnail format is unsupported.", 415);
        }

        return new Response(
          bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
          {
            headers: {
              "Content-Type": mimeType,
              "Cache-Control": "no-store",
            },
          },
        );
      },

      POST: async ({ request }) => {
        const userId = await authenticateBearerUser(request);
        if (userId instanceof Response) return userId;

        let formData: FormData;
        try {
          formData = await request.formData();
        } catch {
          return jsonError("Invalid form data payload.", 400);
        }

        const projectId = String(formData.get("projectId") ?? "");
        const sourceThumbnailId = String(formData.get("sourceThumbnailId") ?? "");
        const overlayText = String(formData.get("overlayText") ?? "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 80);
        const file = formData.get("file");

        if (!UUID_PATTERN.test(projectId) || !UUID_PATTERN.test(sourceThumbnailId)) {
          return jsonError("Valid project and thumbnail IDs are required.", 400);
        }
        if (!(file instanceof File) || file.size < 1 || file.size > MAX_THUMBNAIL_BYTES) {
          return jsonError("Thumbnail file must be between 1 byte and 2 MB.", 400);
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data: project, error: projectError } = await supabaseAdmin
          .from("projects")
          .select("id,user_id,title")
          .eq("id", projectId)
          .maybeSingle();
        if (projectError) return jsonError("Could not load project.", 500);
        if (!project || project.user_id !== userId) {
          return jsonError("Project not found in your account.", 404);
        }

        const { data: sourceThumb, error: sourceError } = await supabaseAdmin
          .from("thumbnails")
          .select("id,concept,emotional_angle,curiosity_angle,prompt,negative_prompt")
          .eq("id", sourceThumbnailId)
          .eq("project_id", projectId)
          .maybeSingle();
        if (sourceError) return jsonError("Could not load source thumbnail.", 500);
        if (!sourceThumb) return jsonError("Source thumbnail not found.", 404);

        const bytes = new Uint8Array(await file.arrayBuffer());
        let detected: { mimeType: string; extension: string };
        try {
          detected = detectAssetMime(bytes);
        } catch {
          return jsonError("Uploaded thumbnail must be PNG or JPEG.", 400);
        }
        if (detected.mimeType !== "image/png" && detected.mimeType !== "image/jpeg") {
          return jsonError("YouTube thumbnails must be PNG or JPEG.", 400);
        }

        const newThumbnailId = randomUUID();
        const objectPath = `${userId}/${projectId}/thumbnails/${newThumbnailId}.${detected.extension}`;
        const bodyBuffer = bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength,
        ) as ArrayBuffer;
        const { error: uploadError } = await supabaseAdmin.storage
          .from(BUCKET)
          .upload(objectPath, bodyBuffer, {
            contentType: detected.mimeType,
            upsert: false,
            cacheControl: "31536000",
          });
        if (uploadError) {
          return jsonError("Could not upload composited thumbnail to storage.", 503);
        }

        const storedAssetRef = `storage://${BUCKET}/${objectPath}`;
        const { error: insertError } = await supabaseAdmin.from("thumbnails").insert({
          id: newThumbnailId,
          project_id: projectId,
          concept: overlayText
            ? `${sourceThumb.concept ?? `YouTube thumbnail for ${project.title}`} · Overlay: "${overlayText}"`
            : `${sourceThumb.concept ?? "Edited YouTube thumbnail"}`,
          emotional_angle: sourceThumb.emotional_angle ?? "High-contrast composited thumbnail",
          curiosity_angle: overlayText || sourceThumb.curiosity_angle,
          suggested_text: overlayText ? [overlayText] : [],
          prompt: sourceThumb.prompt ?? "Canvas text overlay composite",
          negative_prompt: sourceThumb.negative_prompt,
          image_url: storedAssetRef,
          status: "COMPLETED",
        });
        if (insertError) {
          await supabaseAdmin.storage.from(BUCKET).remove([objectPath]).catch(() => {});
          return jsonError("Thumbnail uploaded but could not be saved to the database.", 503);
        }

        return Response.json(
          { ok: true, thumbnailId: newThumbnailId, imageRef: storedAssetRef },
          { headers: { "Cache-Control": "no-store" } },
        );
      },
    },
  },
});
