import { createHash, timingSafeEqual } from "node:crypto";

export const MCP_SCOPES = ["studio:read", "studio:write", "studio:publish"] as const;
export type McpScope = (typeof MCP_SCOPES)[number];

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function computePkceS256Challenge(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

export function verifyPkceS256(verifier: string, expectedChallenge: string): boolean {
  if (verifier.length < 43 || verifier.length > 128 || !/^[A-Za-z0-9._~-]+$/.test(verifier)) {
    return false;
  }
  const actual = computePkceS256Challenge(verifier);
  const a = Buffer.from(actual, "utf8");
  const b = Buffer.from(expectedChallenge.trim(), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function isValidOAuthRedirectUri(rawUri: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUri);
  } catch {
    return false;
  }
  if (parsed.hash) return false;
  if (parsed.protocol === "https:") return true;
  if (
    parsed.protocol === "http:" &&
    (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname === "[::1]")
  ) {
    return true;
  }
  // Native/mobile desktop custom schemes (e.g., cursor://, claude://)
  if (/^[a-z][a-z0-9+.-]*:$/.test(parsed.protocol) && parsed.protocol !== "javascript:" && parsed.protocol !== "data:") {
    return parsed.protocol !== "http:";
  }
  return false;
}

export function normalizeScopes(rawScope: string | null | undefined): string {
  const requested = (rawScope ?? "")
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const allowed = requested.filter((s): s is McpScope =>
    (MCP_SCOPES as readonly string[]).includes(s),
  );
  return allowed.length > 0 ? [...new Set(allowed)].join(" ") : "studio:read studio:write studio:publish";
}

export function resolveRequestOrigin(request: Request): string {
  const url = new URL(request.url);
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || request.headers.get("host")?.trim() || url.host;
  const proto =
    forwardedProto === "https" || forwardedProto === "http"
      ? forwardedProto
      : url.protocol.replace(":", "");
  return `${proto}://${host}`;
}

export function buildProtectedResourceMetadata(origin: string) {
  return {
    resource: `${origin}/api/mcp`,
    authorization_servers: [origin],
    scopes_supported: [...MCP_SCOPES],
    bearer_methods_supported: ["header"],
    resource_name: "Time-For-Growth-Studio Remote MCP",
  };
}

export function buildAuthorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    scopes_supported: [...MCP_SCOPES],
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post"],
    code_challenge_methods_supported: ["S256"],
  };
}

export function buildWwwAuthenticateHeader(origin: string, scope = "studio:read studio:write"): string {
  return `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource", scope="${scope}"`;
}
