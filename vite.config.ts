// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import type { Plugin } from "vite";

const LOCAL_PIPELINE_TICK_INTERVAL_MS = 5_000;

type PipelineTickResult = {
  selected: number;
  completedWithoutThrowing: number;
  workerErrors: number;
};

function localPipelineScheduler(): Plugin {
  return {
    name: "local-pipeline-scheduler",
    apply: "serve",
    configureServer(server) {
      let tickInFlight = false;
      let stopped = false;

      const runTick = async () => {
        if (stopped || tickInFlight) return;
        tickInFlight = true;
        try {
          const { runPipelineTick } = (await server.ssrLoadModule(
            "/src/lib/pipeline-tick.server.ts",
          )) as {
            runPipelineTick: () => Promise<PipelineTickResult>;
          };
          const result = await runPipelineTick();
          if (result.selected > 0 || result.workerErrors > 0) {
            console.info(
              `[local-pipeline-scheduler] Tick selected ${result.selected} project(s); ${result.workerErrors} worker error(s).`,
            );
          }
        } catch (error) {
          console.error("[local-pipeline-scheduler] Tick failed.", error);
        } finally {
          tickInFlight = false;
        }
      };

      console.info("[local-pipeline-scheduler] Enabled for local development (5s interval).");
      const timer = setInterval(() => void runTick(), LOCAL_PIPELINE_TICK_INTERVAL_MS);
      server.httpServer?.once("close", () => {
        stopped = true;
        clearInterval(timer);
      });
      void runTick();
    },
  };
}

export default defineConfig({
  envDefine: false,
  vite: {
    plugins: [localPipelineScheduler()],
    server: {
      allowedHosts: [".trycloudflare.com", "localhost", "127.0.0.1"],
    },
  },
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
});
