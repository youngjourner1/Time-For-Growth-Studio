import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/youtube/oauth/callback")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const code = url.searchParams.get("code");
        const state = url.searchParams.get("state");
        const providerError = url.searchParams.get("error");
        const configuredRedirectUri = process.env["YOUTUBE_REDIRECT_URI"];
        if (!configuredRedirectUri) {
          return new Response("YouTube OAuth is not configured.", {
            status: 503,
            headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
          });
        }
        const redirectOrigin = new URL(configuredRedirectUri).origin;
        const targetUrl = new URL("/youtube", redirectOrigin);
        targetUrl.searchParams.set("youtube", "error");
        const nonce =
          (request.headers.get("cookie") ?? "")
            .split(";")
            .map((cookie) => cookie.trim())
            .find((cookie) => cookie.startsWith("youtube_oauth_nonce="))
            ?.slice("youtube_oauth_nonce=".length) ?? "";
        const clearCookie = [
          "youtube_oauth_nonce=",
          "Path=/api/youtube/oauth/callback",
          "HttpOnly",
          "SameSite=Lax",
          "Max-Age=0",
          ...(configuredRedirectUri.startsWith("https://") ? ["Secure"] : []),
        ].join("; ");

        if (providerError || !code || !state || !nonce) {
          targetUrl.searchParams.set("reason", "authorization");
          return new Response(null, {
            status: 303,
            headers: {
              Location: targetUrl.toString(),
              "Cache-Control": "no-store",
              "X-Robots-Tag": "noindex",
              "Set-Cookie": clearCookie,
            },
          });
        }

        try {
          const { completeYoutubeAuthorization } = await import("@/lib/youtube.server");
          const result = await completeYoutubeAuthorization(code, state, nonce);
          targetUrl.pathname = result.returnTo || "/youtube";
          targetUrl.searchParams.set("youtube", "connected");
          targetUrl.searchParams.set("channelTitle", result.channelTitle);
          targetUrl.searchParams.delete("reason");
        } catch (error) {
          console.error("[youtube-oauth] Authorization callback failed.", error);
          targetUrl.searchParams.set("reason", "connection");
        }

        return new Response(null, {
          status: 303,
          headers: {
            Location: targetUrl.toString(),
            "Cache-Control": "no-store",
            "X-Robots-Tag": "noindex",
            "Set-Cookie": clearCookie,
          },
        });
      },
    },
  },
});
