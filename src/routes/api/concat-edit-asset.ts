import { createClient } from "@supabase/supabase-js";
import { createFileRoute } from "@tanstack/react-router";
import type { Database } from "@/integrations/supabase/types";
import { resolveOwnedAssetStoragePath } from "@/lib/rendering/asset-path";
import { z } from "zod";

const RequestSchema = z.object({
  projectId: z.string().uuid(),
  editId: z.string().uuid(),
  assetId: z.string().uuid(),
  kind: z.enum(["scene", "voiceover", "media_asset"]),
});

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

export const Route = createFileRoute("/api/concat-edit-asset")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const token = /^Bearer ([^\s,]+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
        if (!token) return jsonError("Authentication token is required.", 401);

        const supabaseUrl = process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"];
        const publishableKey =
          process.env["SUPABASE_PUBLISHABLE_KEY"] || process.env["VITE_SUPABASE_PUBLISHABLE_KEY"];
        if (!supabaseUrl || !publishableKey) {
          return jsonError("Supabase is not configured on the server.", 503);
        }

        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return jsonError("Request body must be valid JSON.", 400);
        }
        const parsed = RequestSchema.safeParse(body);
        if (!parsed.success) return jsonError("Concat asset request is invalid.", 400);

        const authClient = createClient<Database>(supabaseUrl, publishableKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        const { data: authData, error: authError } = await authClient.auth.getUser(token);
        const userId = authData.user?.id;
        if (authError || !userId) return jsonError("Session is invalid or expired.", 401);

        const userClient = createClient<Database>(supabaseUrl, publishableKey, {
          global: { headers: { Authorization: `Bearer ${token}` } },
          auth: { persistSession: false, autoRefreshToken: false },
        });
        const { data: edit, error: editError } = await userClient
          .from("concat_edit_projects")
          .select("id")
          .eq("id", parsed.data.editId)
          .eq("production_project_id", parsed.data.projectId)
          .eq("user_id", userId)
          .maybeSingle();
        if (editError) {
          return jsonError(`Could not verify the Concat edit: ${editError.message}`, 500);
        }
        if (!edit) return jsonError("Concat edit was not found.", 404);

        let reference: string | null = null;
        let mimeType: string | null = null;
        if (parsed.data.kind === "scene") {
          const { data: scene, error } = await userClient
            .from("scenes")
            .select("image_url")
            .eq("id", parsed.data.assetId)
            .eq("project_id", parsed.data.projectId)
            .maybeSingle();
          if (error) return jsonError(`Could not load scene media: ${error.message}`, 500);
          reference = scene?.image_url ?? null;
          mimeType = "application/octet-stream";
        } else if (parsed.data.kind === "voiceover") {
          const { data: voiceover, error } = await userClient
            .from("voiceovers")
            .select("audio_url")
            .eq("id", parsed.data.assetId)
            .eq("project_id", parsed.data.projectId)
            .maybeSingle();
          if (error) return jsonError(`Could not load voiceover media: ${error.message}`, 500);
          reference = voiceover?.audio_url ?? null;
          mimeType = "application/octet-stream";
        } else {
          const { data: asset, error } = await userClient
            .from("media_assets")
            .select("storage_path,mime_type")
            .eq("id", parsed.data.assetId)
            .eq("project_id", parsed.data.projectId)
            .eq("user_id", userId)
            .maybeSingle();
          if (error) return jsonError(`Could not load production media: ${error.message}`, 500);
          reference = asset?.storage_path
            ? asset.storage_path.startsWith("storage://")
              ? asset.storage_path
              : `storage://generated-assets/${asset.storage_path}`
            : null;
          mimeType = asset?.mime_type ?? "application/octet-stream";
        }

        const storagePath = reference
          ? resolveOwnedAssetStoragePath(
              reference,
              new URL(supabaseUrl).origin,
              userId,
              parsed.data.projectId,
            )
          : null;
        if (!storagePath)
          return jsonError("Production media is unavailable or outside this project.", 404);

        const { data: file, error: storageError } = await userClient.storage
          .from("generated-assets")
          .download(storagePath);
        if (storageError || !file) {
          console.error("[concat-edit-asset] Could not download authorized media.", {
            assetId: parsed.data.assetId,
            projectId: parsed.data.projectId,
            error: storageError?.message ?? "No file returned.",
          });
          return jsonError("Production media could not be downloaded.", 404);
        }

        return new Response(file, {
          headers: {
            "Cache-Control": "no-store",
            "Content-Type": mimeType || "application/octet-stream",
            "X-Content-Type-Options": "nosniff",
          },
        });
      },
    },
  },
});
