import { createClient } from "@supabase/supabase-js";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";
import { getOpenRouterMediaConfig } from "@/lib/openrouter-media-settings.server";

const RequestBody = z.object({
  projectId: z.string().uuid(),
  sceneId: z.string().uuid().optional(),
  target: z.enum(["scene", "thumbnail"]).default("scene"),
  aspectRatio: z.enum(["16:9", "9:16"]).default("16:9"),
  prompt: z.string().max(8_000).optional(),
});

const BUCKET = "generated-assets";

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

async function readImagePayload(payload: unknown): Promise<{
  bytes: Uint8Array;
  contentType: "image/png" | "image/jpeg" | "image/webp";
} | null> {
  const body = asRecord(payload);
  if (!body) return null;
  const firstData = asRecord(Array.isArray(body["data"]) ? body["data"][0] : undefined);
  const choices = Array.isArray(body["choices"]) ? body["choices"] : [];
  const firstChoice = asRecord(choices[0]);
  const message = asRecord(firstChoice?.["message"]);
  const parts = Array.isArray(message?.["content"]) ? message["content"] : [];
  const firstImage = asRecord(
    Array.isArray(message?.["images"]) ? message["images"][0] : undefined,
  );
  const imagePart = parts.find((part) => asRecord(part)?.["type"] === "image_url");
  const candidate =
    firstData?.["b64_json"] ??
    firstData?.["url"] ??
    asRecord(firstImage?.["image_url"])?.["url"] ??
    asRecord(asRecord(imagePart)?.["image_url"])?.["url"];

  if (typeof candidate !== "string") return null;
  let contentType: "image/png" | "image/jpeg" | "image/webp" = "image/png";
  let base64: string;
  const dataUri = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\r\n]+)$/.exec(candidate);
  if (dataUri) {
    const mediaType = dataUri[1];
    const encodedImage = dataUri[2];
    if (mediaType !== "image/png" && mediaType !== "image/jpeg" && mediaType !== "image/webp") {
      return null;
    }
    if (!encodedImage) return null;
    contentType = mediaType;
    base64 = encodedImage.replace(/\s/g, "");
  } else if (firstData?.["b64_json"] === candidate) {
    // OpenAI-compatible image APIs often return raw base64 in `b64_json`.
    const mime = firstData?.["media_type"] ?? firstData?.["mime_type"];
    if (mime === "image/jpeg" || mime === "image/webp" || mime === "image/png") contentType = mime;
    base64 = candidate.replace(/\s/g, "");
  } else {
    // Do not fetch arbitrary provider-returned URLs: that could create an SSRF proxy.
    return null;
  }

  // Reject oversized payloads before base64 decoding allocates another copy.
  if (!base64 || base64.length > 14 * 1024 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64))
    return null;
  let binary: string;
  try {
    binary = atob(base64);
  } catch {
    return null;
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  if (!bytes.length || bytes.length > 10 * 1024 * 1024) return null;

  // Validate the payload signature rather than trusting the MIME type supplied by a provider.
  const png =
    bytes.length >= 8 &&
    [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value);
  const jpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const webp =
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
  if (
    !(contentType === "image/png" && png) &&
    !(contentType === "image/jpeg" && jpeg) &&
    !(contentType === "image/webp" && webp)
  ) {
    return null;
  }
  return { bytes, contentType };
}

async function readJsonBodyLimited(request: Request, maxBytes: number): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("empty");
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new RangeError("too_large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const all = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(all));
}

export const Route = createFileRoute("/api/generate-image")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const contentLength = request.headers.get("content-length");
        if (contentLength && (!/^\d+$/.test(contentLength) || Number(contentLength) > 20_000)) {
          return jsonError("Request body is too large.", 413);
        }

        const authorization = request.headers.get("authorization") ?? "";
        const match = /^Bearer ([^\s,]+)$/.exec(authorization);
        const token = match?.[1];
        if (!token) return jsonError("Sign in before generating images.", 401);

        const supabaseUrl = process.env["SUPABASE_URL"];
        const publishableKey = process.env["SUPABASE_PUBLISHABLE_KEY"];
        if (!supabaseUrl || !publishableKey) {
          return jsonError("Authentication is not configured on the server.", 503);
        }

        const authClient = createClient<Database>(supabaseUrl, publishableKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        // Ask Supabase Auth to validate the access token. getUser(jwt) is compatible
        // with both legacy anon JWT keys and new sb_publishable_* API keys.
        const { data: userData, error: userError } = await authClient.auth.getUser(token);
        const userId = userData?.user?.id;
        if (userError || typeof userId !== "string") {
          return jsonError("Your session is invalid or expired. Sign in again.", 401);
        }

        let rawBody: unknown;
        try {
          rawBody = await readJsonBodyLimited(request, 20_000);
        } catch (error) {
          if (error instanceof RangeError) return jsonError("Request body is too large.", 413);
          return jsonError("Request body must be valid JSON.", 400);
        }
        const parsed = RequestBody.safeParse(rawBody);
        if (!parsed.success)
          return jsonError("A valid project and asset request are required.", 400);
        const { projectId, sceneId, target, aspectRatio, prompt: customPrompt } = parsed.data;
        if (target === "scene" && !sceneId)
          return jsonError("A scene is required for scene image generation.", 400);

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const admin = supabaseAdmin;
        const { data: userSettings, error: settingsError } = await admin
          .from("user_settings")
          .select("prefs")
          .eq("user_id", userId)
          .maybeSingle();
        if (settingsError) return jsonError("Could not load your OpenRouter image settings.", 500);

        let mediaConfig: ReturnType<typeof getOpenRouterMediaConfig>;
        try {
          mediaConfig = getOpenRouterMediaConfig(userSettings?.prefs, "image");
        } catch (error) {
          return jsonError(
            error instanceof Error ? error.message : "OpenRouter image settings are incomplete.",
            503,
          );
        }

        // Persistent, database-backed limits still work across server restarts/instances.
        const minuteLimit = await admin.rpc("consume_api_rate_limit", {
          _user_id: userId,
          _action: "image_generation_minute",
          _limit: 20,
          _window_seconds: 60,
        });
        if (minuteLimit.error) {
          console.error("[generate-image] Persistent rate limiter is unavailable.");
          return jsonError(
            "Image generation is temporarily unavailable. Please try again later.",
            503,
          );
        }
        if (minuteLimit.data !== true) {
          return jsonError(
            "Image generation rate limit reached. Wait a minute and try again.",
            429,
          );
        }

        const dayLimit = await admin.rpc("consume_api_rate_limit", {
          _user_id: userId,
          _action: "image_generation_day",
          _limit: 200,
          _window_seconds: 86_400,
        });
        if (dayLimit.error) {
          console.error("[generate-image] Daily rate limiter is unavailable.");
          return jsonError(
            "Image generation is temporarily unavailable. Please try again later.",
            503,
          );
        }
        if (dayLimit.data !== true) {
          return jsonError("Your daily image generation limit has been reached.", 429);
        }

        const { data: project, error: projectError } = await admin
          .from("projects")
          .select("id,user_id,channel_id,character_id,title,topic,visual_style")
          .eq("id", projectId)
          .maybeSingle();
        if (projectError) return jsonError("Could not load the requested project.", 500);
        if (!project || project.user_id !== userId) {
          return jsonError("That project was not found in your account.", 404);
        }

        let prompt = "";
        let negative = "";
        let thumbnailTitle = String(project.title ?? project.topic ?? "New video");
        let previousStoredAssetRef = "";
        if (target === "scene") {
          const { data: scene, error: sceneError } = await admin
            .from("scenes")
            .select("id,project_id,image_prompt,negative_prompt,image_url")
            .eq("id", sceneId!)
            .eq("project_id", projectId)
            .maybeSingle();
          if (sceneError) return jsonError("Could not load the requested scene.", 500);
          if (!scene) return jsonError("That scene was not found in your account.", 404);
          prompt = String(scene.image_prompt ?? "").trim();
          negative = String(scene.negative_prompt ?? "").trim();
          previousStoredAssetRef = String(scene.image_url ?? "");
        } else {
          const [
            { data: metadata, error: metadataError },
            { data: character, error: characterError },
          ] = await Promise.all([
            admin
              .from("metadata")
              .select("selected_title,title_options")
              .eq("project_id", projectId)
              .maybeSingle(),
            project.character_id
              ? admin
                  .from("characters")
                  .select("name,canonical_prompt,negative_prompt,channel_id")
                  .eq("id", project.character_id)
                  .eq("user_id", userId)
                  .maybeSingle()
              : Promise.resolve({ data: null, error: null }),
          ]);
          if (metadataError || characterError)
            return jsonError("Could not load thumbnail details.", 500);
          thumbnailTitle = String(
            metadata?.selected_title ?? project.title ?? project.topic ?? "New video",
          );
          const titleOptions: unknown[] = Array.isArray(metadata?.title_options)
            ? metadata.title_options
            : [];
          const selectedTitle = titleOptions.find(
            (item) => asRecord(item)?.["title"] === thumbnailTitle,
          );
          const selectedAngle = asRecord(selectedTitle)?.["angle"];
          const savedIdea =
            typeof selectedAngle === "string" ? selectedAngle : "curiosity and transformation";
          const usableCharacter =
            character && (!character.channel_id || character.channel_id === project.channel_id)
              ? character
              : null;
          const characterPrompt = usableCharacter?.canonical_prompt
            ? `Recurring character: ${usableCharacter.name}. Canonical character design: ${usableCharacter.canonical_prompt}.`
            : "Use a clear, expressive visual subject that suits the topic.";
          prompt =
            customPrompt?.trim() ||
            [
              `Create a highly clickable but honest YouTube thumbnail background for the video topic: ${project.topic ?? project.title}.`,
              `Selected video title: ${thumbnailTitle}. Emotional/curiosity angle: ${savedIdea}.`,
              `Visual style: ${project.visual_style ?? "clean cinematic illustration with strong readable shapes and high contrast"}.`,
              characterPrompt,
              "Composition: 16:9 landscape, one unmistakable focal point, expressive emotion, simple uncluttered background, clear silhouette, strong contrast at small mobile size, intentional negative space for the creator to add editable title text later.",
              "Do not render text, letters, numbers, captions, logos, or watermarks inside the image. Original composition; no misleading visual claims.",
            ].join("\n\n");
          negative = String(
            usableCharacter?.negative_prompt ??
              "text, letters, numbers, watermark, logo, blurry subject, clutter, low contrast, photorealistic skin, extra limbs, distorted face",
          ).trim();
        }

        prompt = prompt.trim();
        if (prompt.length < 5)
          return jsonError("This asset does not have a usable image prompt yet.", 400);
        if (prompt.length > 8_000) return jsonError("The image prompt is too long.", 400);

        const framing =
          target === "thumbnail"
            ? "YouTube thumbnail, landscape 16:9 canvas."
            : aspectRatio === "9:16"
              ? "Vertical 9:16 full-frame composition."
              : "Widescreen 16:9 full-frame composition.";
        const imagePrompt = `${prompt}\n\n${framing} No visible text, letters, numbers, watermarks, or logos.${
          negative ? ` Avoid: ${negative}` : ""
        }`;

        let upstream: Response;
        try {
          upstream = await fetch("https://openrouter.ai/api/v1/images", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${mediaConfig.apiKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              model: mediaConfig.model,
              prompt: imagePrompt,
              aspect_ratio: target === "thumbnail" ? "16:9" : aspectRatio,
              output_format: "png",
            }),
            signal: AbortSignal.timeout(120_000),
          });
        } catch {
          return jsonError("The image provider could not be reached. Try again shortly.", 502);
        }

        if (!upstream.ok) {
          if (upstream.status === 429) {
            return jsonError(
              "The image provider is rate-limiting requests. Try again shortly.",
              429,
            );
          }
          console.error(`[generate-image] OpenRouter returned HTTP ${upstream.status}.`);
          return jsonError("The image provider could not complete the request.", 502);
        }

        const upstreamPayload = await upstream.json().catch(() => null);
        const image = await readImagePayload(upstreamPayload);
        if (!image) {
          console.error("[generate-image] Provider returned no supported embedded image payload.");
          return jsonError(
            "OpenRouter returned an unsupported image response. Choose a model that returns PNG, JPEG, or WebP.",
            502,
          );
        }

        const extension =
          image.contentType === "image/jpeg"
            ? "jpg"
            : image.contentType === "image/webp"
              ? "webp"
              : "png";
        const assetId = target === "thumbnail" ? crypto.randomUUID() : sceneId!;
        const assetFolder = target === "thumbnail" ? "thumbnails" : "scenes";
        // Use a unique path for each scene regeneration. Never overwrite an existing
        // asset until the new object and scene record have both been saved successfully.
        const objectPath = `${userId}/${projectId}/${assetFolder}/${assetId}-${crypto.randomUUID()}.${extension}`;
        const imageBody = image.bytes.buffer.slice(
          image.bytes.byteOffset,
          image.bytes.byteOffset + image.bytes.byteLength,
        ) as ArrayBuffer;
        const { error: uploadError } = await admin.storage
          .from(BUCKET)
          .upload(objectPath, imageBody, {
            contentType: image.contentType,
            upsert: true,
            cacheControl: "31536000",
          });
        if (uploadError) {
          console.error("[generate-image] Generated image could not be saved to object storage.");
          return jsonError(
            "The image was generated but could not be saved. Check storage setup and retry.",
            503,
          );
        }

        const storedAssetRef = `storage://${BUCKET}/${objectPath}`;
        if (target === "scene") {
          const { data: updatedScene, error: sceneUpdateError } = await admin
            .from("scenes")
            .update({ image_url: storedAssetRef, status: "COMPLETED", retry_count: 0 })
            .eq("id", sceneId!)
            .eq("project_id", projectId)
            .select("id")
            .maybeSingle();
          if (sceneUpdateError || !updatedScene) {
            await admin.storage
              .from(BUCKET)
              .remove([objectPath])
              .catch(() => {});
            console.error(
              "[generate-image] Generated image was saved, but scene status could not be updated.",
            );
            return jsonError(
              "The scene changed while its image was generating. Refresh the workspace and retry.",
              503,
            );
          }
          // Remove the prior object only after the scene now points at the new image.
          const oldPrefix = `storage://${BUCKET}/`;
          if (previousStoredAssetRef.startsWith(oldPrefix)) {
            const oldPath = previousStoredAssetRef.slice(oldPrefix.length);
            if (
              oldPath.startsWith(`${userId}/${projectId}/scenes/`) &&
              !oldPath.includes("..") &&
              oldPath !== objectPath
            ) {
              await admin.storage
                .from(BUCKET)
                .remove([oldPath])
                .catch(() => {});
            }
          }
        } else {
          const { error: thumbnailError } = await admin.from("thumbnails").insert({
            id: assetId,
            project_id: projectId,
            concept: `YouTube thumbnail for ${thumbnailTitle}`,
            emotional_angle: "Curiosity-driven, honest visual contrast",
            curiosity_angle: thumbnailTitle,
            suggested_text: [thumbnailTitle],
            prompt: imagePrompt,
            negative_prompt: negative,
            image_url: storedAssetRef,
            status: "COMPLETED",
          });
          if (thumbnailError) {
            await admin.storage
              .from(BUCKET)
              .remove([objectPath])
              .catch(() => {});
            console.error(
              "[generate-image] Generated thumbnail could not be saved to the project.",
            );
            return jsonError(
              "The thumbnail was generated but could not be saved. Please try again.",
              503,
            );
          }
        }

        await admin.from("api_usage").insert({
          user_id: userId,
          project_id: projectId,
          kind: target === "thumbnail" ? "thumbnail_generation" : "image_generation",
          provider: "OpenRouter",
          model: mediaConfig.model,
          success: true,
        });

        return Response.json({
          target,
          sceneId: target === "scene" ? sceneId : undefined,
          thumbnailId: target === "thumbnail" ? assetId : undefined,
          status: "COMPLETED",
        });
      },
    },
  },
});
