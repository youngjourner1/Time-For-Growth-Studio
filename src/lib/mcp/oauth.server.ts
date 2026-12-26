import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  isValidOAuthRedirectUri,
  normalizeScopes,
  sha256Hex,
  verifyPkceS256,
} from "./oauth-core.ts";

// Persistent until explicitly disconnected via Settings -> AI Agents -> Disconnect.
// 10 years fits comfortably inside 32-bit signed expires_in and ISO timestamps.
const ACCESS_TTL_SECONDS = 10 * 365 * 86_400; // 10 years
const REFRESH_TTL_SECONDS = 10 * 365 * 86_400; // 10 years
const CODE_TTL_SECONDS = 300; // 5 minutes

export type RegisteredOAuthClient = {
  client_id: string;
  client_name: string;
  redirect_uris: string[];
  grant_types: string[];
  token_endpoint_auth_method: string;
};

export async function registerDynamicOAuthClient(input: {
  clientName?: string;
  redirectUris: string[];
  grantTypes?: string[];
  tokenEndpointAuthMethod?: string;
}): Promise<RegisteredOAuthClient & { client_secret?: string }> {
  const cleanUris = [...new Set(input.redirectUris.map((u) => u.trim()).filter(Boolean))];
  if (!cleanUris.length || cleanUris.some((uri) => !isValidOAuthRedirectUri(uri))) {
    throw new Error("One or more redirect_uris are invalid or use an insecure scheme.");
  }

  const authMethod =
    input.tokenEndpointAuthMethod === "client_secret_post" ? "client_secret_post" : "none";
  const clientId = `tfg_mcp_${randomBytes(16).toString("hex")}`;
  const clientSecret =
    authMethod === "client_secret_post" ? `tfg_sec_${randomBytes(24).toString("base64url")}` : undefined;

  const { error } = await supabaseAdmin.from("mcp_oauth_clients").insert({
    client_id: clientId,
    client_name: (input.clientName?.trim() || "Remote AI Agent").slice(0, 120),
    client_secret_hash: clientSecret ? sha256Hex(clientSecret) : null,
    redirect_uris: cleanUris,
    grant_types: input.grantTypes?.length ? input.grantTypes : ["authorization_code", "refresh_token"],
    token_endpoint_auth_method: authMethod,
  });

  if (error) {
    throw new Error(`Could not register OAuth client: ${error.message}`);
  }

  return {
    client_id: clientId,
    client_name: (input.clientName?.trim() || "Remote AI Agent").slice(0, 120),
    redirect_uris: cleanUris,
    grant_types: ["authorization_code", "refresh_token"],
    token_endpoint_auth_method: authMethod,
    ...(clientSecret ? { client_secret: clientSecret } : {}),
  };
}

export async function validateOAuthClientRequest(
  clientId: string,
  redirectUri: string,
): Promise<RegisteredOAuthClient> {
  const { data: client, error } = await supabaseAdmin
    .from("mcp_oauth_clients")
    .select("client_id,client_name,redirect_uris,grant_types,token_endpoint_auth_method")
    .eq("client_id", clientId)
    .maybeSingle();

  if (error) throw new Error(`Could not validate OAuth client: ${error.message}`);
  if (!client) throw new Error("Unknown OAuth client_id.");
  if (!client.redirect_uris.includes(redirectUri)) {
    throw new Error("redirect_uri is not registered for this client.");
  }
  return client;
}

export async function authenticateStudioCredentialsForOAuth(
  email: string,
  password: string,
): Promise<string> {
  const supabaseUrl = process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"];
  const publishableKey =
    process.env["SUPABASE_PUBLISHABLE_KEY"] || process.env["VITE_SUPABASE_PUBLISHABLE_KEY"];
  if (!supabaseUrl || !publishableKey) {
    throw new Error("Supabase authentication is not configured on the server.");
  }
  const authClient = createClient<Database>(supabaseUrl, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await authClient.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error || !data.user?.id) {
    throw new Error("Invalid email or password.");
  }
  return data.user.id;
}

export async function authenticateSupabaseAccessTokenForOAuth(
  accessToken: string,
): Promise<string> {
  const token = accessToken.trim();
  if (!token) throw new Error("Missing Supabase access token.");
  const supabaseUrl = process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"];
  const publishableKey =
    process.env["SUPABASE_PUBLISHABLE_KEY"] || process.env["VITE_SUPABASE_PUBLISHABLE_KEY"];
  if (!supabaseUrl || !publishableKey) {
    throw new Error("Supabase authentication is not configured on the server.");
  }
  const authClient = createClient<Database>(supabaseUrl, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await authClient.auth.getUser(token);
  if (error || !data.user?.id) {
    throw new Error("Google sign-in session could not be verified. Please try again.");
  }
  return data.user.id;
}

export async function createOAuthAuthorizationCode(input: {
  clientId: string;
  userId: string;
  redirectUri: string;
  scope?: string | null;
  codeChallenge: string;
  resource?: string | null;
}): Promise<string> {
  await validateOAuthClientRequest(input.clientId, input.redirectUri);
  const code = `tfg_code_${randomBytes(24).toString("base64url")}`;
  const expiresAt = new Date(Date.now() + CODE_TTL_SECONDS * 1000).toISOString();
  const { error } = await supabaseAdmin.from("mcp_oauth_codes").insert({
    code_hash: sha256Hex(code),
    client_id: input.clientId,
    user_id: input.userId,
    redirect_uri: input.redirectUri,
    scope: normalizeScopes(input.scope),
    code_challenge: input.codeChallenge,
    code_challenge_method: "S256",
    resource: input.resource?.trim() || null,
    expires_at: expiresAt,
  });
  if (error) throw new Error(`Could not issue authorization code: ${error.message}`);
  return code;
}

export async function exchangeOAuthCodeForTokens(input: {
  code: string;
  clientId: string;
  clientSecret?: string | null;
  redirectUri: string;
  codeVerifier: string;
}): Promise<{
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
}> {
  const { data: client, error: clientError } = await supabaseAdmin
    .from("mcp_oauth_clients")
    .select("client_id,client_secret_hash,token_endpoint_auth_method")
    .eq("client_id", input.clientId)
    .maybeSingle();
  if (clientError || !client) throw new Error("invalid_client");
  if (client.token_endpoint_auth_method === "client_secret_post") {
    if (!input.clientSecret || sha256Hex(input.clientSecret) !== client.client_secret_hash) {
      throw new Error("invalid_client");
    }
  }

  const codeHash = sha256Hex(input.code);
  const { data: codeRow, error: codeError } = await supabaseAdmin
    .from("mcp_oauth_codes")
    .select("*")
    .eq("code_hash", codeHash)
    .maybeSingle();
  if (codeError || !codeRow) throw new Error("invalid_grant");
  if (codeRow.client_id !== input.clientId || codeRow.redirect_uri !== input.redirectUri) {
    throw new Error("invalid_grant");
  }
  if (codeRow.consumed_at || Date.parse(codeRow.expires_at) <= Date.now()) {
    throw new Error("invalid_grant");
  }
  if (!verifyPkceS256(input.codeVerifier, codeRow.code_challenge)) {
    throw new Error("invalid_grant");
  }

  const { data: marked, error: markErr } = await supabaseAdmin
    .from("mcp_oauth_codes")
    .update({ consumed_at: new Date().toISOString() })
    .eq("code_hash", codeHash)
    .is("consumed_at", null)
    .select("code_hash")
    .maybeSingle();
  if (markErr || !marked) throw new Error("invalid_grant");

  const accessToken = `tfg_at_${randomBytes(32).toString("base64url")}`;
  const refreshToken = `tfg_rt_${randomBytes(32).toString("base64url")}`;
  const now = Date.now();
  const { error: insertErr } = await supabaseAdmin.from("mcp_oauth_tokens").insert({
    token_hash: sha256Hex(accessToken),
    refresh_token_hash: sha256Hex(refreshToken),
    client_id: codeRow.client_id,
    user_id: codeRow.user_id,
    scope: codeRow.scope,
    resource: codeRow.resource,
    expires_at: new Date(now + ACCESS_TTL_SECONDS * 1000).toISOString(),
    refresh_expires_at: new Date(now + REFRESH_TTL_SECONDS * 1000).toISOString(),
  });
  if (insertErr) throw new Error("server_error");

  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: ACCESS_TTL_SECONDS,
    refresh_token: refreshToken,
    scope: codeRow.scope,
  };
}

export async function refreshOAuthAccessToken(input: {
  refreshToken: string;
  clientId?: string | null;
}): Promise<{
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
}> {
  const refreshHash = sha256Hex(input.refreshToken);
  const { data: existing, error } = await supabaseAdmin
    .from("mcp_oauth_tokens")
    .select("*")
    .eq("refresh_token_hash", refreshHash)
    .is("revoked_at", null)
    .maybeSingle();
  if (error || !existing) throw new Error("invalid_grant");
  if (input.clientId && existing.client_id !== input.clientId) throw new Error("invalid_grant");
  if (!existing.refresh_expires_at || Date.parse(existing.refresh_expires_at) <= Date.now()) {
    throw new Error("invalid_grant");
  }

  const nextAccess = `tfg_at_${randomBytes(32).toString("base64url")}`;
  const nextRefresh = `tfg_rt_${randomBytes(32).toString("base64url")}`;
  const now = Date.now();

  await supabaseAdmin
    .from("mcp_oauth_tokens")
    .update({ revoked_at: new Date(now).toISOString() })
    .eq("id", existing.id);

  const { error: insertErr } = await supabaseAdmin.from("mcp_oauth_tokens").insert({
    token_hash: sha256Hex(nextAccess),
    refresh_token_hash: sha256Hex(nextRefresh),
    client_id: existing.client_id,
    user_id: existing.user_id,
    scope: existing.scope,
    resource: existing.resource,
    expires_at: new Date(now + ACCESS_TTL_SECONDS * 1000).toISOString(),
    refresh_expires_at: new Date(now + REFRESH_TTL_SECONDS * 1000).toISOString(),
  });
  if (insertErr) throw new Error("server_error");

  return {
    access_token: nextAccess,
    token_type: "Bearer",
    expires_in: ACCESS_TTL_SECONDS,
    refresh_token: nextRefresh,
    scope: existing.scope,
  };
}

export async function authenticateMcpBearerToken(
  token: string,
  expectedOrigin?: string,
): Promise<{ userId: string; scope: string } | null> {
  const clean = token.trim();
  if (!clean) return null;

  if (clean.startsWith("tfg_at_")) {
    const { data, error } = await supabaseAdmin
      .from("mcp_oauth_tokens")
      .select("id,user_id,scope,resource,expires_at,revoked_at")
      .eq("token_hash", sha256Hex(clean))
      .is("revoked_at", null)
      .maybeSingle();
    if (error || !data) return null;
    if (Date.parse(data.expires_at) <= Date.now()) return null;
    if (
      expectedOrigin &&
      data.resource &&
      data.resource !== `${expectedOrigin}/api/mcp` &&
      data.resource !== expectedOrigin
    ) {
      return null;
    }
    await supabaseAdmin
      .from("mcp_oauth_tokens")
      .update({ last_used_at: new Date().toISOString() })
      .eq("id", data.id);
    return { userId: data.user_id, scope: data.scope };
  }

  // Fallback for direct Supabase JWT (e.g. CLI / ChatGPT custom Bearer action)
  if (clean.split(".").length === 3) {
    const supabaseUrl = process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"];
    const publishableKey =
      process.env["SUPABASE_PUBLISHABLE_KEY"] || process.env["VITE_SUPABASE_PUBLISHABLE_KEY"];
    if (!supabaseUrl || !publishableKey) return null;
    const authClient = createClient<Database>(supabaseUrl, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await authClient.auth.getUser(clean);
    if (error || !data.user?.id) return null;
    return { userId: data.user.id, scope: "studio:read studio:write studio:publish" };
  }

  return null;
}
