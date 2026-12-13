import { createClient } from "@supabase/supabase-js";
import { createFileRoute } from "@tanstack/react-router";
import type { Database } from "@/integrations/supabase/types";
import { z } from "zod";

const RequestSchema = z.object({
  projectId: z.string().uuid(),
  editId: z.string().uuid(),
  exportId: z.string().uuid(),
  fileName: z.string().min(1).max(200),
  fileSize: z
    .number()
    .int()
    .positive()
    .max(5 * 1024 * 1024 * 1024),
  checksumSha256: z.string().regex(/^[a-f0-9]{64}$/),
});

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

export const Route = createFileRoute("/api/concat-edit-export-register")({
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
        if (!parsed.success) return jsonError("Concat export registration is invalid.", 400);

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

        const filename = `${parsed.data.exportId}.mp4`;
        const folder = `${userId}/${parsed.data.projectId}/concat-exports/${parsed.data.editId}`;
        const storagePath = `${folder}/${filename}`;
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data: files, error: listError } = await supabaseAdmin.storage
          .from("generated-assets")
          .list(folder, { search: filename });
        if (listError) {
          console.error("[concat-edit-export-register] Could not verify uploaded export.", {
            editId: parsed.data.editId,
            error: listError.message,
          });
          return jsonError("Could not verify the uploaded Concat export.", 500);
        }
        if (!files?.some((file) => file.name === filename)) {
          return jsonError("Uploaded Concat export was not found in private storage.", 404);
        }

        const { data: existing, error: existingError } = await supabaseAdmin
          .from("media_assets")
          .select("id")
          .eq("project_id", parsed.data.projectId)
          .eq("user_id", userId)
          .eq("storage_path", storagePath)
          .maybeSingle();
        if (existingError) {
          return jsonError(`Could not check the media registry: ${existingError.message}`, 500);
        }
        if (existing) return Response.json({ assetId: existing.id, storagePath });

        const { data: asset, error: insertError } = await supabaseAdmin
          .from("media_assets")
          .insert({
            project_id: parsed.data.projectId,
            user_id: userId,
            asset_type: "video",
            storage_path: storagePath,
            checksum_sha256: parsed.data.checksumSha256,
            mime_type: "video/mp4",
            metadata: {
              origin: "concat_export",
              edit_id: parsed.data.editId,
              export_id: parsed.data.exportId,
              file_name: parsed.data.fileName,
              byte_length: parsed.data.fileSize,
            },
            rights_status: "unknown",
            approval_status: "draft",
          })
          .select("id")
          .single();
        if (insertError || !asset) {
          console.error("[concat-edit-export-register] Could not register export.", {
            editId: parsed.data.editId,
            error: insertError?.message ?? "No media asset ID returned.",
          });
          return jsonError(
            "Export was uploaded but could not be registered in the production.",
            500,
          );
        }
        return Response.json({ assetId: asset.id, storagePath });
      },
    },
  },
});
