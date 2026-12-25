import { createFileRoute } from "@tanstack/react-router";
import {
  authenticateStudioCredentialsForOAuth,
  createOAuthAuthorizationCode,
  validateOAuthClientRequest,
} from "@/lib/mcp/oauth.server";
import { normalizeScopes } from "@/lib/mcp/oauth-core";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderAuthorizePage(params: {
  clientId: string;
  clientName: string;
  redirectUri: string;
  state: string;
  scope: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  resource: string;
  error?: string;
}): Response {
  const scopesList = normalizeScopes(params.scope).split(" ");
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Authorize Remote AI Agent — Time-For-Growth-Studio</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background:#09090b; color:#fafafa; margin:0; padding:24px; display:grid; place-items:center; min-height:100vh; }
    .card { width:100%; max-width:440px; background:#18181b; border:1px solid #27272a; border-radius:14px; padding:28px; box-shadow:0 20px 50px rgba(0,0,0,.5); }
    h1 { font-size:1.25rem; margin:0 0 8px; }
    p { color:#a1a1aa; font-size:.9rem; line-height:1.5; margin:0 0 18px; }
    .box { background:#09090b; border:1px solid #27272a; border-radius:10px; padding:12px 14px; margin-bottom:18px; font-size:.85rem; }
    .badge { display:inline-block; background:#27272a; padding:3px 8px; border-radius:999px; font-size:.75rem; margin:3px 4px 0 0; }
    label { display:block; font-size:.82rem; font-weight:600; margin-bottom:6px; color:#e4e4e7; }
    input[type=email], input[type=password] { width:100%; box-sizing:border-box; padding:10px 12px; border-radius:8px; border:1px solid #3f3f46; background:#09090b; color:#fff; margin-bottom:14px; font-size:.95rem; }
    .btn { width:100%; padding:11px 16px; border:0; border-radius:8px; background:#f59e0b; color:#09090b; font-weight:700; font-size:.95rem; cursor:pointer; }
    .btn:hover { background:#fbbf24; }
    .err { background:#450a0a; border:1px solid #991b1b; color:#fecaca; padding:10px 12px; border-radius:8px; font-size:.85rem; margin-bottom:14px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Connect ${escapeHtml(params.clientName)}</h1>
    <p>Sign in with your <strong>Time-For-Growth-Studio</strong> account to allow this AI assistant to run research, generate scripts/voiceovers, render MP4 videos, and manage YouTube publishing.</p>
    <div class="box">
      <div><strong>Client:</strong> ${escapeHtml(params.clientName)}</div>
      <div style="margin-top:6px;"><strong>Requested permissions:</strong><br/>${scopesList
        .map((s) => `<span class="badge">${escapeHtml(s)}</span>`)
        .join("")}</div>
    </div>
    ${params.error ? `<div class="err">${escapeHtml(params.error)}</div>` : ""}
    <form method="POST" action="/oauth/authorize">
      <input type="hidden" name="client_id" value="${escapeHtml(params.clientId)}" />
      <input type="hidden" name="redirect_uri" value="${escapeHtml(params.redirectUri)}" />
      <input type="hidden" name="state" value="${escapeHtml(params.state)}" />
      <input type="hidden" name="scope" value="${escapeHtml(params.scope)}" />
      <input type="hidden" name="code_challenge" value="${escapeHtml(params.codeChallenge)}" />
      <input type="hidden" name="code_challenge_method" value="${escapeHtml(params.codeChallengeMethod)}" />
      <input type="hidden" name="resource" value="${escapeHtml(params.resource)}" />
      <label for="email">Studio email</label>
      <input id="email" name="email" type="email" required autocomplete="email" />
      <label for="password">Studio password</label>
      <input id="password" name="password" type="password" required autocomplete="current-password" />
      <button class="btn" type="submit">Sign in &amp; Authorize Agent</button>
    </form>
  </div>
</body>
</html>`;
  return new Response(html, {
    status: params.error ? 400 : 200,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export const Route = createFileRoute("/oauth/authorize")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const clientId = url.searchParams.get("client_id") ?? "";
        const redirectUri = url.searchParams.get("redirect_uri") ?? "";
        const state = url.searchParams.get("state") ?? "";
        const scope = url.searchParams.get("scope") ?? "";
        const codeChallenge = url.searchParams.get("code_challenge") ?? "";
        const codeChallengeMethod = url.searchParams.get("code_challenge_method") ?? "S256";
        const resource = url.searchParams.get("resource") ?? "";

        if (!clientId || !redirectUri || !codeChallenge || codeChallengeMethod !== "S256") {
          return new Response("Invalid OAuth authorization request (PKCE S256 required).", {
            status: 400,
          });
        }

        try {
          const client = await validateOAuthClientRequest(clientId, redirectUri);
          return renderAuthorizePage({
            clientId,
            clientName: client.client_name,
            redirectUri,
            state,
            scope,
            codeChallenge,
            codeChallengeMethod,
            resource,
          });
        } catch (error) {
          return new Response(
            error instanceof Error ? error.message : "Invalid OAuth client.",
            { status: 400 },
          );
        }
      },
      POST: async ({ request }) => {
        const form = new URLSearchParams(await request.text());
        const clientId = form.get("client_id") ?? "";
        const redirectUri = form.get("redirect_uri") ?? "";
        const state = form.get("state") ?? "";
        const scope = form.get("scope") ?? "";
        const codeChallenge = form.get("code_challenge") ?? "";
        const codeChallengeMethod = form.get("code_challenge_method") ?? "S256";
        const resource = form.get("resource") ?? "";
        const email = form.get("email") ?? "";
        const password = form.get("password") ?? "";

        let clientName = "Remote AI Agent";
        try {
          const client = await validateOAuthClientRequest(clientId, redirectUri);
          clientName = client.client_name;
        } catch (error) {
          return new Response(
            error instanceof Error ? error.message : "Invalid OAuth client.",
            { status: 400 },
          );
        }

        try {
          const userId = await authenticateStudioCredentialsForOAuth(email, password);
          const code = await createOAuthAuthorizationCode({
            clientId,
            userId,
            redirectUri,
            scope,
            codeChallenge,
            resource,
          });
          const redirect = new URL(redirectUri);
          redirect.searchParams.set("code", code);
          if (state) redirect.searchParams.set("state", state);
          return new Response(null, {
            status: 302,
            headers: {
              Location: redirect.toString(),
              "Cache-Control": "no-store",
            },
          });
        } catch (error) {
          return renderAuthorizePage({
            clientId,
            clientName,
            redirectUri,
            state,
            scope,
            codeChallenge,
            codeChallengeMethod,
            resource,
            error: error instanceof Error ? error.message : "Authorization failed.",
          });
        }
      },
    },
  },
});
