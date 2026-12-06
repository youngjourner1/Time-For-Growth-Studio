import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { z } from "zod";

const uploadMetadata = z.object({
  title: z.string().trim().min(1).max(100),
  description: z.string().max(5000),
  tags: z.array(z.string().trim().min(1).max(100)).max(30),
  privacyStatus: z.enum(["private", "unlisted", "public"]),
  publishAt: z.string().datetime().optional(),
  youtubeChannelId: z.string().min(1).max(64).optional(),
});

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

export const Route = createFileRoute("/api/youtube/upload")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const authorization = request.headers.get("authorization") ?? "";
        const match = /^Bearer ([^\s,]+)$/.exec(authorization);
        const token = match?.[1];
        if (!token) return jsonError("Authentication token is required.", 401);

        const supabaseUrl = process.env["SUPABASE_URL"];
        const publishableKey = process.env["SUPABASE_PUBLISHABLE_KEY"];
        if (!supabaseUrl || !publishableKey)
          return jsonError("Supabase is not configured on the server.", 503);

        const authClient = createClient<Database>(supabaseUrl, publishableKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        const { data: userData, error: userError } = await authClient.auth.getUser(token);
        const userId = userData?.user?.id;
        if (userError || typeof userId !== "string") {
          return jsonError("Session is invalid or expired. Please sign in again.", 401);
        }

        const encodedMetadata = request.headers.get("x-youtube-metadata");
        if (!encodedMetadata || encodedMetadata.length > 16_384) {
          return jsonError("Video metadata is missing or too large.", 400);
        }
        let metadata: z.infer<typeof uploadMetadata>;
        try {
          metadata = uploadMetadata.parse(
            JSON.parse(Buffer.from(encodedMetadata, "base64url").toString("utf8")),
          );
        } catch {
          return jsonError("Video metadata is invalid.", 400);
        }
        if (metadata.privacyStatus !== "private" || metadata.publishAt !== undefined) {
          return jsonError(
            "Direct uploads are limited to unscheduled private drafts. Use the approved project render workflow for unlisted or public publishing.",
            403,
          );
        }

        try {
          const { streamYoutubeVideoUpload } = await import("@/lib/youtube.server");
          const { youtubeChannelId, publishAt, ...uploadDetails } = metadata;
          const video = await streamYoutubeVideoUpload(userId, request, {
            ...uploadDetails,
            ...(publishAt === undefined ? {} : { publishAt }),
            ...(youtubeChannelId === undefined ? {} : { youtubeChannelId }),
          });
          return Response.json({ ok: true, video }, { headers: { "Cache-Control": "no-store" } });
        } catch (error) {
          const message = error instanceof Error ? error.message : "YouTube upload failed.";
          return jsonError(message, 502);
        }
      },
    },
  },
});
