import { createFileRoute } from "@tanstack/react-router";
import {
  exchangeOAuthCodeForTokens,
  refreshOAuthAccessToken,
} from "@/lib/mcp/oauth.server";

async function parseTokenParams(request: Request): Promise<URLSearchParams> {
  const ct = (request.headers.get("content-type") ?? "").toLowerCase();
  const raw = await request.text();
  if (ct.includes("application/json")) {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === "string") params.set(k, v);
    }
    return params;
  }
  return new URLSearchParams(raw);
}

export const Route = createFileRoute("/api/oauth/token")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const params = await parseTokenParams(request);
          const grantType = params.get("grant_type");

          if (grantType === "authorization_code") {
            const code = params.get("code") ?? "";
            const clientId = params.get("client_id") ?? "";
            const clientSecret = params.get("client_secret");
            const redirectUri = params.get("redirect_uri") ?? "";
            const codeVerifier = params.get("code_verifier") ?? "";
            if (!code || !clientId || !redirectUri || !codeVerifier) {
              return Response.json(
                { error: "invalid_request", error_description: "Missing required OAuth fields." },
                { status: 400, headers: { "Cache-Control": "no-store" } },
              );
            }
            const tokens = await exchangeOAuthCodeForTokens({
              code,
              clientId,
              clientSecret,
              redirectUri,
              codeVerifier,
            });
            return Response.json(tokens, { headers: { "Cache-Control": "no-store" } });
          }

          if (grantType === "refresh_token") {
            const refreshToken = params.get("refresh_token") ?? "";
            const clientId = params.get("client_id");
            if (!refreshToken) {
              return Response.json(
                { error: "invalid_request", error_description: "refresh_token is required." },
                { status: 400, headers: { "Cache-Control": "no-store" } },
              );
            }
            const tokens = await refreshOAuthAccessToken({ refreshToken, clientId });
            return Response.json(tokens, { headers: { "Cache-Control": "no-store" } });
          }

          return Response.json(
            { error: "unsupported_grant_type" },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        } catch (error) {
          const code = error instanceof Error ? error.message : "invalid_grant";
          const status = code === "server_error" ? 500 : 400;
          return Response.json(
            { error: code },
            { status, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
