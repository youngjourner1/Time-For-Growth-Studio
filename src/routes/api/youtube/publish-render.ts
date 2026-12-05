import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import path from "node:path";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";
import { getDefaultExportBaseDir, getJobState } from "@/lib/rendering/worker";

const PublishRenderBody = z.object({
  projectId: z.string().uuid(),
  jobId: z.string().min(1).max(120),
  title: z.string().trim().min(1).max(100),
  description: z.string().max(5000).default(""),
  tags: z.array(z.string().trim().min(1).max(100)).max(30).default([]),
  privacyStatus: z.enum(["private", "unlisted", "public"]).default("private"),
  publishAt: z.string().datetime().optional(),
  youtubeChannelId: z.string().min(1).max(64).optional(),
  attachThumbnail: z.boolean().default(true),
});

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

export const Route = createFileRoute("/api/youtube/publish-render")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const authorization = request.headers.get("authorization") ?? "";
        const match = /^Bearer ([^\s,]+)$/.exec(authorization);
        const token = match?.[1];
        if (!token) return jsonError("Authentication token is required.", 401);

        const supabaseUrl = process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"];
        const publishableKey =
          process.env["SUPABASE_PUBLISHABLE_KEY"] || process.env["VITE_SUPABASE_PUBLISHABLE_KEY"];
        if (!supabaseUrl || !publishableKey) {
          return jsonError("Supabase is not configured on the server.", 503);
        }

        const authClient = createClient<Database>(supabaseUrl, publishableKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        const { data: userData, error: userError } = await authClient.auth.getUser(token);
        const userId = userData?.user?.id;
        if (userError || typeof userId !== "string") {
          return jsonError("Session is invalid or expired. Please sign in again.", 401);
        }

        let body: z.infer<typeof PublishRenderBody>;
        try {
          body = PublishRenderBody.parse(await request.json());
        } catch (err) {
          return jsonError(
            err instanceof Error ? err.message : "Invalid publish request body.",
            400,
          );
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const admin = supabaseAdmin as any;

        const { data: project, error: projectError } = await admin
          .from("projects")
          .select("id,user_id,channel_id,title")
          .eq("id", body.projectId)
          .maybeSingle();
        if (projectError || !project || project.user_id !== userId) {
          return jsonError("Project not found in your account.", 404);
        }

        const job = await getJobState(body.jobId);
        if (!job || job.projectId !== body.projectId) {
          return jsonError("Render job not found for this project.", 404);
        }
        if (job.status !== "completed" || !job.outputVideoPath) {
          return jsonError("Render job must finish before publishing to YouTube.", 400);
        }

        const baseDir = path.resolve(getDefaultExportBaseDir());
        const resolvedVideoPath = path.resolve(job.outputVideoPath);
        if (!resolvedVideoPath.startsWith(baseDir + path.sep)) {
          return jsonError("Rendered video path is outside the export workspace.", 400);
        }

        let thumbnailBytes:
          | { bytes: Uint8Array; contentType: "image/png" | "image/jpeg" }
          | undefined;
        if (body.attachThumbnail) {
          const { data: latestThumb } = await admin
            .from("thumbnails")
            .select("image_url")
            .eq("project_id", body.projectId)
            .eq("status", "COMPLETED")
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          const ref = typeof latestThumb?.image_url === "string" ? latestThumb.image_url : "";
          const prefix = "storage://generated-assets/";
          if (ref.startsWith(prefix)) {
            const objectPath = ref.slice(prefix.length);
            const { data: fileBlob } = await admin.storage
              .from("generated-assets")
              .download(objectPath);
            if (fileBlob) {
              const bytes = new Uint8Array(await fileBlob.arrayBuffer());
              if (bytes.byteLength > 0 && bytes.byteLength <= 2 * 1024 * 1024) {
                const isPng =
                  bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
                const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
                if (isPng || isJpeg) {
                  thumbnailBytes = {
                    bytes,
                    contentType: isJpeg ? "image/jpeg" : "image/png",
                  };
                }
              }
            }
          }
        }

        try {
          const { getYoutubeConnectionStatus, publishLocalVideoToYoutube } = await import(
            "@/lib/youtube.server"
          );
          let targetYoutubeChannelId = body.youtubeChannelId;
          if (!targetYoutubeChannelId && project.channel_id) {
            const ytStatus = await getYoutubeConnectionStatus(userId);
            const linked = ytStatus.connections.find(
              (c) => c.linkedStudioChannelId === project.channel_id,
            );
            if (linked) targetYoutubeChannelId = linked.channelId;
          }

          const result = await publishLocalVideoToYoutube(userId, resolvedVideoPath, {
            title: body.title,
            description: body.description,
            tags: body.tags,
            privacyStatus: body.privacyStatus,
            ...(body.publishAt !== undefined ? { publishAt: body.publishAt } : {}),
            ...(targetYoutubeChannelId !== undefined
              ? { youtubeChannelId: targetYoutubeChannelId }
              : {}),
            ...(thumbnailBytes !== undefined ? { thumbnailBytes } : {}),
          });

          return Response.json(
            { ok: true, ...result, youtubeChannelId: targetYoutubeChannelId ?? null },
            { headers: { "Cache-Control": "no-store" } },
          );
        } catch (error) {
          const message = error instanceof Error ? error.message : "YouTube publish failed.";
          return jsonError(message, 502);
        }
      },
    },
  },
});
