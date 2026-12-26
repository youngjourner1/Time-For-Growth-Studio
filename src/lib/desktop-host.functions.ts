import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export type ReadinessCheckItem = {
  id: string;
  label: string;
  category: "core" | "media" | "agents" | "cloud";
  ok: boolean;
  required: boolean;
  detail: string;
  fixCommand?: string;
  fixUrl?: string;
};

export type SystemReadinessReport = {
  checkedAt: string;
  platform: string;
  nodeVersion: string;
  readyCount: number;
  totalCount: number;
  requiredReady: boolean;
  checks: ReadinessCheckItem[];
};

export type ConnectedMcpAgent = {
  clientId: string;
  clientName: string;
  scope: string;
  expiresAt: string;
  createdAt: string;
};

export type AgentConnectionSnapshot = {
  userId: string;
  localMcpUrl: string;
  stdioSnippet: string;
  tunnelCommand: string;
  oauthTablesReady: boolean;
  connectedAgents: ConnectedMcpAgent[];
  registeredClientsCount: number;
  error?: string;
};

export const runSystemReadinessCheck = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async (): Promise<SystemReadinessReport> => {
    const [{ execFile }, { existsSync }, { resolve }, { promisify }] = await Promise.all([
      import("node:child_process"),
      import("node:fs"),
      import("node:path"),
      import("node:util"),
    ]);

    const execFileAsync = promisify(execFile);

    const probeCommand = async (
      cmd: string,
      args: string[],
    ): Promise<{ ok: boolean; output: string }> => {
      try {
        const { stdout, stderr } = await execFileAsync(cmd, args, {
          timeout: 8_000,
          windowsHide: true,
        });
        const text = (stdout || stderr || "").trim().split(/\r?\n/)[0] ?? "";
        return { ok: true, output: text.slice(0, 120) };
      } catch {
        return { ok: false, output: "" };
      }
    };

    const probeSkiaCanvas = async (): Promise<{ ok: boolean; output: string }> => {
      try {
        const spec = "@napi-rs/canvas";
        const mod = (await import(/* @vite-ignore */ spec)) as { createCanvas?: unknown };
        return typeof mod.createCanvas === "function"
          ? { ok: true, output: "@napi-rs/canvas ready" }
          : { ok: false, output: "createCanvas unavailable" };
      } catch {
        return { ok: false, output: "Module not installed" };
      }
    };

    const probeKokoro = async (): Promise<{ ok: boolean; output: string }> => {
      const baseUrl = process.env["KOKORO_BASE_URL"]?.trim().replace(/\/+$/, "");
      if (baseUrl) {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 3_000);
          const res = await fetch(`${baseUrl}/v1/models`, { signal: controller.signal });
          clearTimeout(timer);
          return res.ok
            ? { ok: true, output: `Online at ${baseUrl}` }
            : { ok: false, output: `Reachable (${res.status}) at ${baseUrl}` };
        } catch {
          return { ok: false, output: `Not reachable at ${baseUrl}` };
        }
      }
      if (process.env["ENABLE_IN_PROCESS_KOKORO"] === "true") {
        return { ok: true, output: "In-process kokoro-js enabled" };
      }
      return { ok: false, output: "Not configured (Edge-TTS fallback active)" };
    };

    const [ffmpeg, edgePy, edgePy3, skia, skiaPy, kokoro, cloudflared, docker, dotnet] =
      await Promise.all([
        probeCommand("ffmpeg", ["-version"]),
        probeCommand("python", ["-m", "edge_tts", "--version"]),
        probeCommand("python3", ["-m", "edge_tts", "--version"]),
        probeSkiaCanvas(),
        probeCommand("python", ["-c", "import skia; print('skia-python ready')"]),
        probeKokoro(),
        probeCommand("cloudflared", ["--version"]),
        probeCommand("docker", ["--version"]),
        probeCommand("dotnet", ["--version"]),
      ]);

    const edge = edgePy.ok ? edgePy : edgePy3;
    const envExists = existsSync(resolve(process.cwd(), ".env"));
    const builtExists = existsSync(resolve(process.cwd(), ".output/server/index.mjs"));
    const hasSupabaseUrl = Boolean(process.env["SUPABASE_URL"]);
    const hasSupabasePub = Boolean(process.env["SUPABASE_PUBLISHABLE_KEY"]);
    const hasSupabaseSrv = Boolean(process.env["SUPABASE_SERVICE_ROLE_KEY"]);

    let supabaseOk = false;
    let supabaseDetail = "Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY";
    let oauthTablesOk = false;
    let oauthDetail = "Not checked";

    if (hasSupabaseUrl && hasSupabaseSrv) {
      try {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const [uRes, mRes] = await Promise.all([
          supabaseAdmin.from("user_settings").select("user_id").limit(1),
          supabaseAdmin.from("mcp_oauth_clients").select("client_id").limit(1),
        ]);
        supabaseOk = !uRes.error;
        supabaseDetail = uRes.error ? uRes.error.message : "Connected (admin key verified)";
        oauthTablesOk = !mRes.error;
        oauthDetail = mRes.error
          ? `Run 0019_remote_mcp_oauth.sql (${mRes.error.message})`
          : "Migration 0019 active (persistent sessions)";
      } catch (err) {
        supabaseDetail = err instanceof Error ? err.message : "Connection failed";
      }
    }

    const ytConfigured = Boolean(
      process.env["YOUTUBE_CLIENT_ID"] &&
        process.env["YOUTUBE_CLIENT_SECRET"] &&
        process.env["YOUTUBE_REDIRECT_URI"] &&
        process.env["YOUTUBE_TOKEN_ENCRYPTION_KEY"] &&
        process.env["YOUTUBE_OAUTH_STATE_SECRET"],
    );

    const checks: ReadinessCheckItem[] = [
      {
        id: "node",
        label: "Node.js Runtime",
        category: "core",
        ok: true,
        required: true,
        detail: `${process.version} on ${process.platform}`,
      },
      {
        id: "env",
        label: ".env Configuration",
        category: "core",
        ok: envExists && hasSupabaseUrl && hasSupabasePub,
        required: true,
        detail: envExists ? ".env found" : ".env missing",
        fixCommand: "Copy-Item .env.example .env",
      },
      {
        id: "build",
        label: "Production Server Bundle",
        category: "core",
        ok: builtExists,
        required: false,
        detail: builtExists ? ".output/server/index.mjs ready" : "Not built yet (dev mode works)",
        fixCommand: "$env:NITRO_PRESET='node-server'; npm run build",
      },
      {
        id: "dotnet",
        label: ".NET Desktop Host SDK",
        category: "core",
        ok: dotnet.ok,
        required: false,
        detail: dotnet.ok ? dotnet.output : "Not installed (browser mode still works)",
        fixCommand: "winget install --id Microsoft.DotNet.SDK.10",
      },
      {
        id: "ffmpeg",
        label: "FFmpeg Video Engine",
        category: "media",
        ok: ffmpeg.ok,
        required: true,
        detail: ffmpeg.ok ? ffmpeg.output : "Not found in PATH — required to render MP4s",
        fixCommand: "winget install --id Gyan.FFmpeg",
      },
      {
        id: "skia",
        label: "Skia Motion Graphics & Captions",
        category: "media",
        ok: skia.ok,
        required: false,
        detail: skia.ok ? skia.output : "Using FFmpeg drawtext fallback",
        fixCommand: "npm install @napi-rs/canvas",
      },
      {
        id: "cinematic_skill",
        label: "Cinematic Film Engine (skia-python)",
        category: "media",
        ok: skiaPy.ok,
        required: false,
        detail: skiaPy.ok
          ? "Ready for Moh4696/cinematic-skill code-drawn films"
          : "Optional — install for Python Skia documentary films",
        fixCommand: "pip install skia-python numpy pillow",
      },
      {
        id: "edge_tts",
        label: "Edge-TTS Free Voices",
        category: "media",
        ok: edge.ok,
        required: false,
        detail: edge.ok ? edge.output : "Not installed — install for free neural narration",
        fixCommand: "pip install edge-tts",
      },
      {
        id: "kokoro_tts",
        label: "Kokoro-82M Neural TTS",
        category: "media",
        ok: kokoro.ok,
        required: false,
        detail: kokoro.output,
        fixCommand: "docker compose --profile kokoro up -d",
      },
      {
        id: "cloudflared",
        label: "Cloudflare Tunnel (Remote Agents)",
        category: "agents",
        ok: cloudflared.ok,
        required: false,
        detail: cloudflared.ok
          ? cloudflared.output
          : "Needed to connect Claude/ChatGPT over HTTPS",
        fixCommand: "winget install --id Cloudflare.cloudflared",
      },
      {
        id: "docker",
        label: "Docker (Optional Cloud/Kokoro)",
        category: "agents",
        ok: docker.ok,
        required: false,
        detail: docker.ok ? docker.output : "Optional — for containerized hosting or Kokoro CPU",
        fixCommand: "winget install --id Docker.DockerDesktop",
      },
      {
        id: "supabase",
        label: "Supabase Cloud Database",
        category: "cloud",
        ok: supabaseOk,
        required: true,
        detail: supabaseDetail,
        fixUrl: "https://supabase.com/dashboard",
      },
      {
        id: "mcp_oauth",
        label: "MCP OAuth 2.1 Tables",
        category: "cloud",
        ok: oauthTablesOk,
        required: false,
        detail: oauthDetail,
      },
      {
        id: "youtube",
        label: "YouTube OAuth Integration",
        category: "cloud",
        ok: ytConfigured,
        required: false,
        detail: ytConfigured
          ? `Configured (${process.env["YOUTUBE_REDIRECT_URI"]})`
          : "Missing YOUTUBE_* env vars for channel upload",
      },
    ];

    const readyCount = checks.filter((c) => c.ok).length;
    const requiredReady = checks.filter((c) => c.required).every((c) => c.ok);

    return {
      checkedAt: new Date().toISOString(),
      platform: process.platform,
      nodeVersion: process.version,
      readyCount,
      totalCount: checks.length,
      requiredReady,
      checks,
    };
  });

export const getAgentConnectionStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AgentConnectionSnapshot> => {
    const cwd = process.cwd();
    const stdioSnippet = JSON.stringify(
      {
        mcpServers: {
          "time-for-growth-studio": {
            command: "node",
            args: ["--experimental-strip-types", "--env-file=.env", "scripts/mcp-server.ts"],
            cwd,
            env: {
              MCP_USER_ID: context.userId,
            },
          },
        },
      },
      null,
      2,
    );

    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const nowIso = new Date().toISOString();
      const [clientsRes, tokensRes] = await Promise.all([
        supabaseAdmin.from("mcp_oauth_clients").select("client_id,client_name"),
        supabaseAdmin
          .from("mcp_oauth_tokens")
          .select("client_id,scope,expires_at,created_at,revoked_at")
          .eq("user_id", context.userId)
          .is("revoked_at", null)
          .gt("expires_at", nowIso)
          .order("created_at", { ascending: false }),
      ]);

      if (clientsRes.error || tokensRes.error) {
        const msg = clientsRes.error?.message || tokensRes.error?.message;
        return {
          userId: context.userId,
          localMcpUrl: "http://127.0.0.1:8080/api/mcp",
          stdioSnippet,
          tunnelCommand: "cloudflared tunnel --url http://localhost:8080",
          oauthTablesReady: false,
          connectedAgents: [],
          registeredClientsCount: 0,
          ...(msg ? { error: msg } : {}),
        };
      }

      const nameMap = new Map(
        (clientsRes.data ?? []).map((c) => [c.client_id, c.client_name]),
      );
      const seenClients = new Set<string>();
      const connectedAgents: ConnectedMcpAgent[] = [];
      for (const tok of tokensRes.data ?? []) {
        if (seenClients.has(tok.client_id)) continue;
        seenClients.add(tok.client_id);
        connectedAgents.push({
          clientId: tok.client_id,
          clientName: nameMap.get(tok.client_id) || "Remote AI Agent",
          scope: tok.scope ?? "studio:read studio:write",
          expiresAt: tok.expires_at,
          createdAt: tok.created_at,
        });
      }

      return {
        userId: context.userId,
        localMcpUrl: "http://127.0.0.1:8080/api/mcp",
        stdioSnippet,
        tunnelCommand: "cloudflared tunnel --url http://localhost:8080",
        oauthTablesReady: true,
        connectedAgents,
        registeredClientsCount: (clientsRes.data ?? []).length,
      };
    } catch (err) {
      return {
        userId: context.userId,
        localMcpUrl: "http://127.0.0.1:8080/api/mcp",
        stdioSnippet,
        tunnelCommand: "cloudflared tunnel --url http://localhost:8080",
        oauthTablesReady: false,
        connectedAgents: [],
        registeredClientsCount: 0,
        error: err instanceof Error ? err.message : "Could not load agent status.",
      };
    }
  });

export const disconnectMcpAgent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ clientId: z.string().min(1) }).parse(d))
  .handler(async ({ context, data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("mcp_oauth_tokens")
      .update({ revoked_at: new Date().toISOString() })
      .eq("user_id", context.userId)
      .eq("client_id", data.clientId)
      .is("revoked_at", null);
    if (error) throw new Error(`Could not disconnect agent: ${error.message}`);
    return { ok: true };
  });
