import assert from "node:assert/strict";
import test from "node:test";
import {
  resolveInProcessSchedulerIntervalMs,
  startInProcessScheduler,
} from "../src/lib/in-process-scheduler.server.ts";

test("in-process scheduler interval is bounded and defaults safely", () => {
  assert.equal(resolveInProcessSchedulerIntervalMs(undefined), 60_000);
  assert.equal(resolveInProcessSchedulerIntervalMs("500"), 15_000);
  assert.equal(resolveInProcessSchedulerIntervalMs("not-a-number"), 60_000);
  assert.equal(resolveInProcessSchedulerIntervalMs("30000"), 30_000);
});

test("in-process scheduler starts once and serializes overlapping ticks", async () => {
  const previousEnabled = process.env["ENABLE_IN_PROCESS_SCHEDULER"];
  const previousInterval = process.env["IN_PROCESS_SCHEDULER_INTERVAL_MS"];
  process.env["ENABLE_IN_PROCESS_SCHEDULER"] = "true";
  process.env["IN_PROCESS_SCHEDULER_INTERVAL_MS"] = "15000";

  let calendarCalls = 0;
  let pipelineCalls = 0;
  let pipelineCompleted = 0;
  let intervalCallback: (() => void) | undefined;
  let timersCleared = 0;
  const timer = setTimeout(() => {}, 60_000);
  timer.unref();
  const dependencies = {
    runCalendarTick: async () => {
      calendarCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
    },
    runPipelineTick: async () => {
      pipelineCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      pipelineCompleted += 1;
    },
    setInterval: (callback: () => void) => {
      intervalCallback = callback;
      return timer;
    },
    clearInterval: () => {
      timersCleared += 1;
    },
  };

  let first: ReturnType<typeof startInProcessScheduler>;
  try {
    first = startInProcessScheduler(dependencies);
    const second = startInProcessScheduler(dependencies);
    assert.ok(first);
    assert.equal(second, first);
    assert.equal(first?.intervalMs, 15_000);

    await waitFor(() => calendarCalls === 1 && pipelineCompleted === 1);
    intervalCallback?.();
    intervalCallback?.();
    await waitFor(() => calendarCalls === 2 && pipelineCompleted === 2);
    assert.equal(calendarCalls, 2);
    assert.equal(pipelineCalls, 2);
  } finally {
    first?.stop();
    if (first) assert.equal(timersCleared, 1);
    firstStopCleanup(previousEnabled, previousInterval);
  }
});

async function waitFor(predicate: () => boolean) {
  const deadline = Date.now() + 1_000;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error("Timed out waiting for scheduler tick.");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function firstStopCleanup(
  previousEnabled: string | undefined,
  previousInterval: string | undefined,
) {
  if (previousEnabled === undefined) delete process.env["ENABLE_IN_PROCESS_SCHEDULER"];
  else process.env["ENABLE_IN_PROCESS_SCHEDULER"] = previousEnabled;
  if (previousInterval === undefined) delete process.env["IN_PROCESS_SCHEDULER_INTERVAL_MS"];
  else process.env["IN_PROCESS_SCHEDULER_INTERVAL_MS"] = previousInterval;
}
