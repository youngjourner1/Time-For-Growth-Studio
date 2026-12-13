import { createClient } from "@supabase/supabase-js";
import { createFileRoute } from "@tanstack/react-router";
import type { Database } from "@/integrations/supabase/types";
import { z } from "zod";

const RequestSchema = z.object({
  projectId: z.string().uuid(),
  editId: z.string().uuid(),
  exportId: z.string().uuid(),
});

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

export const Route = createFileRoute("/api/concat-edit-export-upload")({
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
        if (!parsed.success) return jsonError("Concat export request is invalid.", 400);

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

        const storagePath = `${userId}/${parsed.data.projectId}/concat-exports/${parsed.data.editId}/${parsed.data.exportId}.mp4`;
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data: upload, error: uploadError } = await supabaseAdmin.storage
          .from("generated-assets")
          .createSignedUploadUrl(storagePath);
        if (uploadError || !upload) {
          console.error("[concat-edit-export-upload] Could not create signed upload.", {
            editId: parsed.data.editId,
            error: uploadError?.message ?? "No upload token returned.",
          });
          return jsonError("Could not prepare secure export upload.", 500);
        }
        return Response.json(
          { signedUrl: upload.signedUrl, storagePath, exportId: parsed.data.exportId },
          { headers: { "Cache-Control": "no-store" } },
        );
      },
    },
  },
});
