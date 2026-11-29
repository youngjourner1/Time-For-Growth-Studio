import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import type { Database } from "@/integrations/supabase/types";

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

export const Route = createFileRoute("/api/youtube/oauth/start")({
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

        try {
          let studioChannelId: string | undefined;
          let returnTo: string | undefined;
          try {
            const rawText = await request.text();
            if (rawText.trim()) {
              const parsed = JSON.parse(rawText) as {
                studioChannelId?: unknown;
                returnTo?: unknown;
              };
              if (typeof parsed.studioChannelId === "string" && parsed.studioChannelId.trim()) {
                studioChannelId = parsed.studioChannelId.trim();
              }
              if (typeof parsed.returnTo === "string" && parsed.returnTo.trim()) {
                returnTo = parsed.returnTo.trim();
              }
            }
          } catch {
            // Optional JSON body
          }

          const nonce = randomBytes(32).toString("base64url");
          const { createYoutubeAuthorizationUrl } = await import("@/lib/youtube.server");
          const authorizationUrl = createYoutubeAuthorizationUrl(userId, nonce, {
            ...(studioChannelId !== undefined ? { studioChannelId } : {}),
            ...(returnTo !== undefined ? { returnTo } : {}),
          });
          const secure = process.env["YOUTUBE_REDIRECT_URI"]?.startsWith("https://") === true;
          const cookie = [
            `youtube_oauth_nonce=${nonce}`,
            "Path=/api/youtube/oauth/callback",
            "HttpOnly",
            "SameSite=Lax",
            "Max-Age=600",
            ...(secure ? ["Secure"] : []),
          ].join("; ");
          return Response.json(
            { authorizationUrl },
            { headers: { "Cache-Control": "no-store", "Set-Cookie": cookie } },
          );
        } catch (error) {
          const message =
            error instanceof Error ? error.message : "Could not start YouTube authorization.";
          return jsonError(message, 503);
        }
      },
    },
  },
});
