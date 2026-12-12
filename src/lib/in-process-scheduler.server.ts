export type InProcessSchedulerHandle = {
  intervalMs: number;
  stop: () => void;
};

type SchedulerDependencies = {
  runCalendarTick: () => Promise<unknown>;
  runPipelineTick: () => Promise<unknown>;
  setInterval: (callback: () => void, intervalMs: number) => ReturnType<typeof setInterval>;
  clearInterval: (timer: ReturnType<typeof setInterval>) => void;
};

type GlobalSchedulerState = {
  handle: InProcessSchedulerHandle;
};

const SCHEDULER_STATE_KEY = Symbol.for("time-for-growth.in-process-scheduler");

function getGlobalSchedulerState(): GlobalSchedulerState | undefined {
  return (
    globalThis as typeof globalThis & {
      [SCHEDULER_STATE_KEY]?: GlobalSchedulerState;
    }
  )[SCHEDULER_STATE_KEY];
}

function setGlobalSchedulerState(state: GlobalSchedulerState | undefined) {
  const globalObject = globalThis as typeof globalThis & {
    [SCHEDULER_STATE_KEY]?: GlobalSchedulerState;
  };
  if (state) globalObject[SCHEDULER_STATE_KEY] = state;
  else delete globalObject[SCHEDULER_STATE_KEY];
}

export function resolveInProcessSchedulerIntervalMs(value: string | undefined) {
  const parsed = Number(value);
  return Math.max(15_000, Number.isFinite(parsed) && parsed > 0 ? parsed : 60_000);
}

export function startInProcessScheduler(
  dependencies?: Partial<SchedulerDependencies>,
): InProcessSchedulerHandle | undefined {
  if (process.env["ENABLE_IN_PROCESS_SCHEDULER"] !== "true") return undefined;

  const existing = getGlobalSchedulerState();
  if (existing) return existing.handle;

  const intervalMs = resolveInProcessSchedulerIntervalMs(
    process.env["IN_PROCESS_SCHEDULER_INTERVAL_MS"],
  );
  const deps: SchedulerDependencies = {
    runCalendarTick:
      dependencies?.runCalendarTick ??
      (async () => {
        const { runCalendarTick } = await import("./calendar-tick.server");
        return runCalendarTick();
      }),
    runPipelineTick:
      dependencies?.runPipelineTick ??
      (async () => {
        const { runPipelineTick } = await import("./pipeline-tick.server");
        return runPipelineTick();
      }),
    setInterval: dependencies?.setInterval ?? setInterval,
    clearInterval: dependencies?.clearInterval ?? clearInterval,
  };
  let tickInFlight = false;

  const runTick = async () => {
    if (tickInFlight) return;
    tickInFlight = true;
    try {
      try {
        await deps.runCalendarTick();
      } catch (error) {
        console.error("[in-process-scheduler] Calendar tick failed:", error);
      }
      try {
        await deps.runPipelineTick();
      } catch (error) {
        console.error("[in-process-scheduler] Pipeline tick failed:", error);
      }
    } finally {
      tickInFlight = false;
    }
  };

  console.info(`[in-process-scheduler] Enabled (${intervalMs}ms interval).`);
  const timer = deps.setInterval(() => void runTick(), intervalMs);
  if (typeof timer !== "number" && typeof (timer as NodeJS.Timeout).unref === "function") {
    (timer as NodeJS.Timeout).unref();
  }

  const handle: InProcessSchedulerHandle = {
    intervalMs,
    stop: () => {
      deps.clearInterval(timer);
      if (getGlobalSchedulerState()?.handle === handle) setGlobalSchedulerState(undefined);
    },
  };
  setGlobalSchedulerState({ handle });
  void runTick();
  return handle;
}
