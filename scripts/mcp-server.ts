/**
 * Headless Stdio MCP entrypoint for Claude Desktop / Cursor / local AI agents.
 * Connects directly to Supabase + Kokoro/Edge-TTS + Skia + FFmpeg without launching Vite or UI.
 *
 * Required env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, MCP_USER_ID (UUID of studio owner)
 */
import fs from "node:fs";
import path from "node:path";
import { createServer as createViteServer } from "vite";

function loadEnvFile(filePath: string) {
  if (!fs.existsSync(filePath)) return;
  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (!process.env[key]) process.env[key] = val;
  }
}

async function main() {
  const root = process.cwd();
  loadEnvFile(path.join(root, ".env"));

  const userId = process.env["MCP_USER_ID"]?.trim();
  if (!userId) {
    console.error("[mcp-stdio] MCP_USER_ID is required in environment or .env to run stdio MCP.");
    process.exit(1);
  }

  const vite = await createViteServer({
    configFile: false,
    root,
    resolve: { alias: { "@": path.join(root, "src") } },
    server: { middlewareMode: true, hmr: false, watch: null },
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
    logLevel: "silent",
  });

  const [{ createStudioMcpServer }, { StdioServerTransport }] = await Promise.all([
    vite.ssrLoadModule("/src/lib/mcp/studio-mcp.server.ts") as Promise<
      typeof import("../src/lib/mcp/studio-mcp.server")
    >,
    import("@modelcontextprotocol/sdk/server/stdio.js"),
  ]);

  const mcpServer = createStudioMcpServer({
    userId,
    scope: "studio:read studio:write studio:publish",
    appOrigin: process.env["PUBLIC_STUDIO_ORIGIN"]?.trim() || "http://localhost:8080",
  });
  const transport = new StdioServerTransport();
  await mcpServer.connect(transport);
}

main().catch((err) => {
  console.error("[mcp-stdio] Fatal error:", err);
  process.exit(1);
});
