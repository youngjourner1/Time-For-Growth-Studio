import { runRenderWorker } from "../src/lib/rendering/production-worker.server.ts";

const shutdown = new AbortController();
process.once("SIGINT", () => shutdown.abort());
process.once("SIGTERM", () => shutdown.abort());

runRenderWorker(shutdown.signal, Number(process.env["RENDER_WORKER_POLL_MS"] ?? 5000)).catch(
  (error: unknown) => {
    console.error(
      "[render-worker] Fatal worker error:",
      error instanceof Error ? error.message : "Unexpected error.",
    );
    process.exitCode = 1;
  },
);
