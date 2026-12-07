import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;
let schedulerStarted = false;

function ensureInProcessScheduler() {
  if (schedulerStarted) return;
  if (process.env["ENABLE_IN_PROCESS_SCHEDULER"] !== "true") return;
  schedulerStarted = true;

  const intervalMs = Math.max(
    15_000,
    Number(process.env["IN_PROCESS_SCHEDULER_INTERVAL_MS"]) || 60_000,
  );
  let tickInFlight = false;

  const runTick = async () => {
    if (tickInFlight) return;
    tickInFlight = true;
    try {
      const { runPipelineTick } = await import("./lib/pipeline-tick.server");
      await runPipelineTick();
    } catch (error) {
      console.error("[in-process-scheduler] Tick failed:", error);
    } finally {
      tickInFlight = false;
    }
  };

  console.info(`[in-process-scheduler] Enabled (${intervalMs}ms interval).`);
  const timer = setInterval(() => void runTick(), intervalMs);
  if (typeof timer.unref === "function") timer.unref();
  void runTick();
}

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    ensureInProcessScheduler();
    try {
      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      return await normalizeCatastrophicSsrResponse(response);
    } catch (error) {
      console.error(error);
      return new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },
};
