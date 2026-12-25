import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { registerDynamicOAuthClient } from "@/lib/mcp/oauth.server";

const RegisterBody = z.object({
  client_name: z.string().trim().min(1).max(120).optional(),
  redirect_uris: z.array(z.string().min(1).max(1000)).min(1).max(20),
  grant_types: z.array(z.string()).optional(),
  token_endpoint_auth_method: z.string().optional(),
});

export const Route = createFileRoute("/api/oauth/register")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const body = RegisterBody.parse(await request.json());
          const client = await registerDynamicOAuthClient({
            redirectUris: body.redirect_uris,
            ...(body.client_name !== undefined ? { clientName: body.client_name } : {}),
            ...(body.grant_types !== undefined ? { grantTypes: body.grant_types } : {}),
            ...(body.token_endpoint_auth_method !== undefined
              ? { tokenEndpointAuthMethod: body.token_endpoint_auth_method }
              : {}),
          });
          return Response.json(client, {
            status: 201,
            headers: { "Cache-Control": "no-store" },
          });
        } catch (error) {
          return Response.json(
            {
              error: "invalid_client_metadata",
              error_description:
                error instanceof Error ? error.message : "Invalid OAuth client metadata.",
            },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
