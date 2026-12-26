import { createFileRoute } from "@tanstack/react-router";
import {
  authenticateStudioCredentialsForOAuth,
  authenticateSupabaseAccessTokenForOAuth,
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

function getPublicSupabaseUrl(): string {
  return (process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"] || "").replace(/\/+$/, "");
}

function renderGoogleCallbackPage(error?: string): Response {
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Completing Authorization — Time-For-Growth-Studio</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background:#09090b; color:#fafafa; margin:0; padding:24px; display:grid; place-items:center; min-height:100vh; }
    .card { width:100%; max-width:440px; background:#18181b; border:1px solid #27272a; border-radius:14px; padding:28px; text-align:center; }
    p { color:#a1a1aa; font-size:.9rem; line-height:1.5; }
    .err { background:#450a0a; border:1px solid #991b1b; color:#fecaca; padding:10px 12px; border-radius:8px; font-size:.85rem; margin-top:14px; text-align:left; }
  </style>
</head>
<body>
  <div class="card">
    <h2>Completing Google Sign-In…</h2>
    <p id="status">Verifying your Studio account and returning you to your AI assistant.</p>
    ${error ? `<div class="err">${escapeHtml(error)}</div>` : `<div id="err" class="err" style="display:none"></div>`}
  </div>
  <script>
    (function () {
      var errEl = document.getElementById("err");
      var showError = function (msg) {
        if (errEl) { errEl.textContent = msg; errEl.style.display = "block"; }
        var st = document.getElementById("status");
        if (st) st.textContent = "Could not finish Google authorization.";
      };
      try {
        var raw = sessionStorage.getItem("tfg_mcp_oauth_pending");
        if (!raw) {
          showError("Authorization session expired. Please close this window and click Connect again in Claude or ChatGPT.");
          return;
        }
        var pending = JSON.parse(raw);
        var hashParams = new URLSearchParams((window.location.hash || "").replace(/^#/, ""));
        var queryParams = new URLSearchParams(window.location.search || "");
        var token = hashParams.get("access_token") || queryParams.get("access_token") || "";
        if (!token) {
          var providerErr = hashParams.get("error_description") || queryParams.get("error_description") || hashParams.get("error") || queryParams.get("error");
          showError(providerErr || "No Google sign-in token received. Ensure this URL is allowed in Supabase → Authentication → URL Configuration → Redirect URLs.");
          return;
        }
        sessionStorage.removeItem("tfg_mcp_oauth_pending");
        var form = document.createElement("form");
        form.method = "POST";
        form.action = "/oauth/authorize";
        var fields = Object.assign({}, pending, { supabase_access_token: token });
        Object.keys(fields).forEach(function (k) {
          var inp = document.createElement("input");
          inp.type = "hidden";
          inp.name = k;
          inp.value = fields[k] == null ? "" : String(fields[k]);
          form.appendChild(inp);
        });
        document.body.appendChild(form);
        form.submit();
      } catch (e) {
        showError(e && e.message ? e.message : "Unexpected error completing Google sign-in.");
      }
    })();
  </script>
</body>
</html>`;
  return new Response(html, {
    status: error ? 400 : 200,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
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
  const supabaseUrl = getPublicSupabaseUrl();
  const pendingJson = JSON.stringify({
    client_id: params.clientId,
    redirect_uri: params.redirectUri,
    state: params.state,
    scope: params.scope,
    code_challenge: params.codeChallenge,
    code_challenge_method: params.codeChallengeMethod,
    resource: params.resource,
  }).replace(/</g, "\\u003c");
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
    .btn-google { width:100%; padding:11px 16px; border:1px solid #3f3f46; border-radius:8px; background:#fafafa; color:#09090b; font-weight:700; font-size:.95rem; cursor:pointer; display:flex; align-items:center; justify-content:center; gap:10px; }
    .btn-google:hover { background:#e4e4e7; }
    .divider { display:flex; align-items:center; gap:10px; margin:16px 0; color:#71717a; font-size:.8rem; }
    .divider::before, .divider::after { content:""; flex:1; height:1px; background:#27272a; }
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
    ${
      supabaseUrl
        ? `<button class="btn-google" id="googleBtn" type="button">
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"/><path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"/><path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"/><path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"/></svg>
      <span>Continue with Google</span>
    </button>
    <div class="divider">or email</div>`
        : ""
    }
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
  ${
    supabaseUrl
      ? `<script>
    (function () {
      var btn = document.getElementById("googleBtn");
      if (!btn) return;
      btn.addEventListener("click", function () {
        sessionStorage.setItem("tfg_mcp_oauth_pending", JSON.stringify(${pendingJson}));
        var redirectTo = window.location.origin + "/oauth/authorize?from=google";
        var authUrl = ${JSON.stringify(supabaseUrl)} +
          "/auth/v1/authorize?provider=google&prompt=select_account&redirect_to=" +
          encodeURIComponent(redirectTo);
        window.location.assign(authUrl);
      });
    })();
  </script>`
      : ""
  }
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
        if (url.searchParams.get("from") === "google") {
          return renderGoogleCallbackPage();
        }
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
        const supabaseAccessToken = form.get("supabase_access_token") ?? "";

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
          const userId = supabaseAccessToken
            ? await authenticateSupabaseAccessTokenForOAuth(supabaseAccessToken)
            : await authenticateStudioCredentialsForOAuth(email, password);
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
