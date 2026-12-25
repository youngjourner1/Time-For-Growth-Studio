import { createFileRoute } from "@tanstack/react-router";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

async function probeBinary(cmd: string, args: string[]): Promise<boolean> {
  try {
    await execFileAsync(cmd, args, { timeout: 2_500 });
    return true;
  } catch {
    return false;
  }
}

async function probeSkia(): Promise<boolean> {
  try {
    const spec = "@napi-rs/canvas";
    const mod = await import(/* @vite-ignore */ spec);
    return typeof mod.createCanvas === "function";
  } catch {
    return false;
  }
}

export const Route = createFileRoute("/api/health")({
  server: {
    handlers: {
      GET: async () => {
        const [ffmpeg, edgeTts, skia] = await Promise.all([
          probeBinary("ffmpeg", ["-version"]),
          probeBinary("python", ["-m", "edge_tts", "--version"]).then((ok) =>
            ok ? true : probeBinary("python3", ["-m", "edge_tts", "--version"]),
          ),
          probeSkia(),
        ]);

        return Response.json(
          {
            ok: true,
            status: "healthy",
            service: "time-for-growth-studio",
            timestamp: new Date().toISOString(),
            capabilities: {
              ffmpeg,
              edgeTts,
              kokoroTts:
                Boolean(process.env["KOKORO_BASE_URL"]?.trim()) ||
                process.env["ENABLE_IN_PROCESS_KOKORO"] === "true",
              skia,
              remoteMcp: true,
              inProcessScheduler: process.env["ENABLE_IN_PROCESS_SCHEDULER"] === "true",
              supabaseConfigured: Boolean(
                process.env["SUPABASE_URL"] && process.env["SUPABASE_SERVICE_ROLE_KEY"],
              ),
            },
          },
          { headers: { "Cache-Control": "no-store" } },
        );
      },
    },
  },
});
