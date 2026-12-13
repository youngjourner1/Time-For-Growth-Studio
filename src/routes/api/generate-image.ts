import { createClient } from "@supabase/supabase-js";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";
import { generateProjectImageAsset, ImageGenerationError } from "@/lib/image-generation.server";

const RequestBody = z.object({
  projectId: z.string().uuid(),
  sceneId: z.string().uuid().optional(),
  target: z.enum(["scene", "thumbnail"]).default("scene"),
  aspectRatio: z.enum(["16:9", "9:16"]).default("16:9"),
  prompt: z.string().max(8_000).optional(),
});

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status });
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
        if (!parsed.success) {
          return jsonError("A valid project and asset request are required.", 400);
        }
        const { projectId, sceneId, target, aspectRatio, prompt: customPrompt } = parsed.data;
        if (target === "scene" && !sceneId) {
          return jsonError("A scene is required for scene image generation.", 400);
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        try {
          const result = await generateProjectImageAsset({
            admin: supabaseAdmin,
            userId,
            projectId,
            sceneId,
            target,
            aspectRatio,
            customPrompt,
          });
          return Response.json({
            target: result.target,
            sceneId: result.sceneId,
            thumbnailId: result.thumbnailId,
            status: result.status,
          });
        } catch (error) {
          if (error instanceof ImageGenerationError) {
            return jsonError(error.message, error.status);
          }
          return jsonError("Could not generate the requested image.", 500);
        }
      },
    },
  },
});
