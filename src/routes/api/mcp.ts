import { createFileRoute } from "@tanstack/react-router";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { authenticateMcpBearerToken } from "@/lib/mcp/oauth.server";
import { buildWwwAuthenticateHeader, resolveRequestOrigin } from "@/lib/mcp/oauth-core";
import { createStudioMcpServer } from "@/lib/mcp/studio-mcp.server";

function corsHeaders(origin: string | null) {
  return {
    "Access-Control-Allow-Origin": origin || "*",
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, Mcp-Session-Id",
    "Cache-Control": "no-store",
  };
}

async function handleMcpHttpRequest(request: Request): Promise<Response> {
  const origin = resolveRequestOrigin(request);
  const reqOriginHeader = request.headers.get("origin");
  const authHeader = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+([^\s,]+)$/i.exec(authHeader);
  const token = match?.[1];

  if (!token) {
    return Response.json(
      { error: "unauthorized", error_description: "Bearer access token is required." },
      {
        status: 401,
        headers: {
          ...corsHeaders(reqOriginHeader),
          "WWW-Authenticate": buildWwwAuthenticateHeader(origin),
        },
      },
    );
  }

  const identity = await authenticateMcpBearerToken(token, origin);
  if (!identity) {
    return Response.json(
      { error: "invalid_token", error_description: "Bearer access token is invalid or expired." },
      {
        status: 401,
        headers: {
          ...corsHeaders(reqOriginHeader),
          "WWW-Authenticate": buildWwwAuthenticateHeader(origin),
        },
      },
    );
  }

  const transport = new WebStandardStreamableHTTPServerTransport({
    enableJsonResponse: true,
  });
  const mcpServer = createStudioMcpServer({
    userId: identity.userId,
    scope: identity.scope,
    appOrigin: origin,
  });
  await mcpServer.connect(transport);

  try {
    const response = await transport.handleRequest(request, {
      authInfo: {
        token,
        clientId: "remote-mcp-client",
        scopes: identity.scope.split(" ").filter(Boolean),
        extra: { userId: identity.userId },
      },
    });
    const mergedHeaders = new Headers(response.headers);
    for (const [k, v] of Object.entries(corsHeaders(reqOriginHeader))) {
      if (!mergedHeaders.has(k)) mergedHeaders.set(k, v);
    }
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: mergedHeaders,
    });
  } finally {
    await mcpServer.close().catch(() => {});
  }
}

export const Route = createFileRoute("/api/mcp")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) =>
        new Response(null, {
          status: 204,
          headers: corsHeaders(request.headers.get("origin")),
        }),
      GET: async ({ request }) => handleMcpHttpRequest(request),
      POST: async ({ request }) => handleMcpHttpRequest(request),
      DELETE: async ({ request }) => handleMcpHttpRequest(request),
    },
  },
});
