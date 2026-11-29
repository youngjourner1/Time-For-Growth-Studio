import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

export const Route = createFileRoute("/api/youtube/thumbnail")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const authorization = request.headers.get("authorization") ?? "";
        const token = /^Bearer ([^\s,]+)$/.exec(authorization)?.[1];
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

        const reqUrl = new URL(request.url);
        const videoId = reqUrl.searchParams.get("videoId");
        const youtubeChannelId = reqUrl.searchParams.get("youtubeChannelId") || undefined;
        if (!videoId || videoId.length > 64) return jsonError("A valid video ID is required.", 400);
        try {
          const { streamYoutubeThumbnailUpload } = await import("@/lib/youtube.server");
          const result = await streamYoutubeThumbnailUpload(
            userId,
            videoId,
            request,
            youtubeChannelId,
          );
          return Response.json({ ok: true, result }, { headers: { "Cache-Control": "no-store" } });
        } catch (error) {
          const message =
            error instanceof Error ? error.message : "YouTube thumbnail upload failed.";
          return jsonError(message, 502);
        }
      },
    },
  },
});
