// Server-only: advances a project's production pipeline without the browser.
import {
  buildCaptionsCore,
  getResumeStateCore,
  runFactCheckCore,
  runFoundationCore,
  runMetadataCore,
  runShortsCore,
  runQualityControlCore,
  runScriptSectionCore,
  runStoryboardChunkCore,
  type CoreCtx,
} from "./pipeline.functions";

import { advanceStandaloneShortOnce } from "./standalone-shorts.server";
import { generateVoiceover } from "./voiceover.server";
import { OPENROUTER_VOICES } from "./openrouter-voices";
import { GEMINI_TTS_VOICES } from "./gemini-models";
import { isEdgeTtsVoice } from "./edge-tts.server";
import type { Json } from "@/integrations/supabase/types";
import {
  classifyProductionError,
  getRetryDelayMs,
  isProductionJobClaimable,
} from "./production/calendar";
import { redactSensitiveText } from "./security/redaction";

const LOCK_SECONDS = 150;
const HEARTBEAT_MS = 25_000;
const MAX_ATTEMPTS = 6;

type PipelineValue = Record<string, Json>;

async function setPipelineKey(
  ctx: CoreCtx,
  projectId: string,
  key: string,
  value: Json | undefined,
  lockToken: string,
) {
  const { data, error: readError } = await ctx.supabase
    .from("projects")
    .select("pipeline")
    .eq("id", projectId)
    .eq("bg_lock_token", lockToken)
    .maybeSingle();
  if (readError) throw new Error(`Could not read pipeline checkpoint: ${readError.message}`);
  if (!data)
    throw new Error("The background job lock was lost. The job will resume on the next tick.");

  const pipeline = { ...((data.pipeline ?? {}) as PipelineValue) };
  if (value === undefined) delete pipeline[key];
  else pipeline[key] = value;

  const { data: updated, error } = await ctx.supabase
    .from("projects")
    .update({ pipeline: pipeline as Json, updated_at: new Date().toISOString() })
    .eq("id", projectId)
    .eq("bg_lock_token", lockToken)
    .select("id")
    .maybeSingle();
  if (error) throw new Error(`Could not save pipeline checkpoint: ${error.message}`);
  if (!updated)
    throw new Error("The background job lock was lost. The job will resume on the next tick.");
}

/** Runs exactly one unfinished step. Returns a note and whether everything is finished. */
async function advanceOnce(
  ctx: CoreCtx,
  projectId: string,
  lockToken: string,
): Promise<{ done: boolean; note: string }> {
  const data = { projectId };
  const { data: taskProject, error: taskProjectError } = await ctx.supabase
    .from("projects")
    .select("pipeline")
    .eq("id", projectId)
    .eq("bg_lock_token", lockToken)
    .maybeSingle();
  if (taskProjectError) throw new Error("Could not read the background task.");
  if (!taskProject) throw new Error("The project or its background lock is no longer available.");
  const taskPipeline = (taskProject.pipeline ?? {}) as PipelineValue;
  const backgroundTask = taskPipeline["background_task"];
  if (
    backgroundTask &&
    typeof backgroundTask === "object" &&
    !Array.isArray(backgroundTask) &&
    (backgroundTask as Record<string, unknown>)["kind"] === "voiceover"
  ) {
    const task = backgroundTask as Record<string, unknown>;
    const voice = task["voice"];
    const requestId = task["requestId"];
    const isEdge = typeof voice === "string" && isEdgeTtsVoice(voice);
    if (
      typeof voice !== "string" ||
      (!OPENROUTER_VOICES.includes(voice as (typeof OPENROUTER_VOICES)[number]) &&
        !GEMINI_TTS_VOICES.includes(voice as (typeof GEMINI_TTS_VOICES)[number]) &&
        !isEdge) ||
      typeof requestId !== "string" ||
      !requestId
    ) {
      throw new Error("The queued voiceover task is invalid. Queue it again from the Render tab.");
    }
    await generateVoiceover(ctx, projectId, voice, requestId);
    await setPipelineKey(ctx, projectId, "background_task", undefined, lockToken);
    return { done: true, note: "Voiceover ready" };
  }

  const state = await getResumeStateCore({ context: ctx, data });
  const p = state.pipeline;

  if (p["type"] === "standalone_short") {
    return advanceStandaloneShortOnce(ctx, projectId, lockToken);
  }

  if (!p["foundation"]) {
    await runFoundationCore({ context: ctx, data });
    return { done: false, note: "Research and outline ready" };
  }
  if (!p["script"]) {
    const index = state.sectionsDone;
    await runScriptSectionCore({ context: ctx, data: { projectId, index } });
    return {
      done: false,
      note: `Script section ${Math.min(index + 1, state.sectionsTotal)} of ${state.sectionsTotal} written`,
    };
  }
  if (!p["fact_check"]) {
    await runFactCheckCore({ context: ctx, data });
    return { done: false, note: "Fact check finished" };
  }
  if (!p["storyboard"]) {
    const chunk = Number(p["storyboard_next"] ?? 0) || 0;
    const res = await runStoryboardChunkCore({ context: ctx, data: { projectId, chunk } });
    await setPipelineKey(
      ctx,
      projectId,
      "storyboard_next",
      res.done ? undefined : chunk + 1,
      lockToken,
    );
    return { done: false, note: `Storyboard batch ${chunk + 1} of ${res.chunks} done` };
  }
  if (!p["metadata"]) {
    await runMetadataCore({ context: ctx, data });
    return { done: false, note: "YouTube pack ready" };
  }
  if (!p["shorts"]) {
    await runShortsCore({ context: ctx, data });
    return { done: false, note: "Short-form packages ready" };
  }
  if (!p["captions"]) {
    await buildCaptionsCore({ context: ctx, data });
    return { done: false, note: "Captions ready" };
  }
  if (!p["qc"]) {
    await runQualityControlCore({ context: ctx, data });
    return { done: true, note: "Final quality check finished" };
  }
  return { done: true, note: "All steps finished" };
}

async function claim(ctx: CoreCtx, projectId: string): Promise<string | null> {
  const lockToken = crypto.randomUUID();
  const now = new Date().toISOString();
  const { data, error } = await ctx.supabase
    .from("projects")
    .update({
      bg_locked_until: new Date(Date.now() + LOCK_SECONDS * 1000).toISOString(),
      bg_lock_token: lockToken,
    })
    .eq("id", projectId)
    .eq("bg_status", "running")
    .or(`bg_locked_until.is.null,bg_locked_until.lt.${now}`)
    .select("id")
    .maybeSingle();
  if (error) throw new Error(`Could not claim the background job: ${error.message}`);
  return data ? lockToken : null;
}

async function renewLease(ctx: CoreCtx, projectId: string, lockToken: string) {
  const { data, error } = await ctx.supabase
    .from("projects")
    .update({ bg_locked_until: new Date(Date.now() + LOCK_SECONDS * 1000).toISOString() })
    .eq("id", projectId)
    .eq("bg_lock_token", lockToken)
    .eq("bg_status", "running")
    .select("id")
    .maybeSingle();
  if (error) throw new Error(`Could not renew the background job lock: ${error.message}`);
  return Boolean(data);
}

type ActiveProductionJob = {
  id: string;
  projectId: string;
  runId: string;
  inputHash: string;
  attemptId: string;
  attemptCount: number;
  maxAttempts: number;
  workerId: string;
  startedAt: string;
};

async function claimProductionJob(
  ctx: CoreCtx,
  projectId: string,
): Promise<ActiveProductionJob | "deferred" | null> {
  const { data: job, error: readError } = await ctx.supabase
    .from("production_jobs")
    .select("id,run_id,input_hash,status,attempt_count,max_attempts,available_at,lease_until")
    .eq("project_id", projectId)
    .in("job_type", ["pipeline", "voiceover"])
    .in("status", ["queued", "retry_wait", "running"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (readError) throw new Error(`Could not load the durable production job: ${readError.message}`);
  if (!job) return null;

  const nowMs = Date.now();
  if (!isProductionJobClaimable(job.status, job.available_at, job.lease_until, nowMs)) {
    return "deferred";
  }

  const workerId = `pipeline:${crypto.randomUUID()}`;
  const attemptCount = job.attempt_count + 1;
  const now = new Date(nowMs).toISOString();
  const leaseUntil = new Date(nowMs + LOCK_SECONDS * 1000).toISOString();
  const { data: claimed, error: claimError } = await ctx.supabase
    .from("production_jobs")
    .update({
      status: "running",
      attempt_count: attemptCount,
      worker_id: workerId,
      lease_until: leaseUntil,
      heartbeat_at: now,
      ...(job.status === "queued" ? { started_at: now } : {}),
      updated_at: now,
    })
    .eq("id", job.id)
    .in("status", ["queued", "retry_wait", "running"])
    .select("id")
    .maybeSingle();
  if (claimError)
    throw new Error(`Could not claim the durable production job: ${claimError.message}`);
  if (!claimed) return null;

  const { error: runError } = await ctx.supabase
    .from("production_runs")
    .update({ status: "running", started_at: now })
    .eq("id", job.run_id);
  if (runError) throw new Error(`Could not start the production run: ${runError.message}`);

  const { error: abandonedError } = await ctx.supabase
    .from("job_attempts")
    .update({ status: "abandoned", ended_at: now })
    .eq("job_id", job.id)
    .eq("status", "running")
    .lt("attempt_number", attemptCount);
  if (abandonedError)
    throw new Error(`Could not recover a stale job attempt: ${abandonedError.message}`);

  const { data: attempt, error: attemptError } = await ctx.supabase
    .from("job_attempts")
    .insert({
      job_id: job.id,
      attempt_number: attemptCount,
      worker_id: workerId,
      status: "running",
    })
    .select("id")
    .single();
  if (attemptError) throw new Error(`Could not record the job attempt: ${attemptError.message}`);
  return {
    id: job.id,
    projectId,
    runId: job.run_id,
    inputHash: job.input_hash,
    attemptId: attempt.id,
    attemptCount,
    maxAttempts: job.max_attempts,
    workerId,
    startedAt: now,
  };
}

async function recordJobHeartbeat(ctx: CoreCtx, job: ActiveProductionJob) {
  const now = new Date();
  const { data, error } = await ctx.supabase
    .from("production_jobs")
    .update({
      heartbeat_at: now.toISOString(),
      lease_until: new Date(now.getTime() + LOCK_SECONDS * 1000).toISOString(),
      updated_at: now.toISOString(),
    })
    .eq("id", job.id)
    .eq("worker_id", job.workerId)
    .eq("status", "running")
    .select("id")
    .maybeSingle();
  if (error) throw new Error(`Could not renew the durable job lease: ${error.message}`);
  return Boolean(data);
}

function stageOutputForNote(note: string) {
  const scriptSection = /^Script section (\d+) of \d+ written$/.exec(note);
  if (scriptSection) return { stage: "script", key: `section:${scriptSection[1]}` };
  const storyboardChunk = /^Storyboard batch (\d+) of \d+ done$/.exec(note);
  if (storyboardChunk) return { stage: "storyboard", key: `batch:${storyboardChunk[1]}` };
  const fixedStages: Record<string, string> = {
    "Research and outline ready": "research",
    "Fact check finished": "fact_check",
    "YouTube pack ready": "metadata",
    "Short-form packages ready": "shorts",
    "Captions ready": "captions",
    "Final quality check finished": "quality_control",
    "Voiceover ready": "voiceover",
    "Final short quality check finished": "quality_control",
  };
  const stage = fixedStages[note];
  return stage ? { stage, key: "complete" } : null;
}

async function saveStageOutput(
  ctx: CoreCtx,
  job: ActiveProductionJob,
  projectId: string,
  note: string,
  durationMs: number,
) {
  const output = stageOutputForNote(note);
  if (!output) return;
  const { error } = await ctx.supabase.rpc("record_production_stage_output", {
    _run_id: job.runId,
    _stage: output.stage,
    _idempotency_key: output.key,
    _input_hash: job.inputHash,
    _output_manifest: { projectId, note },
  });
  if (error) throw new Error(`Could not save stage output: ${error.message}`);
  const { error: eventError } = await ctx.supabase.from("production_job_events").upsert(
    {
      event_key: `${job.attemptId}:${output.stage}:${output.key}`,
      user_id: ctx.userId,
      project_id: projectId,
      run_id: job.runId,
      job_id: job.id,
      attempt_id: job.attemptId,
      stage: output.stage,
      event_name: "stage_completed",
      duration_ms: durationMs,
      retry_count: Math.max(0, job.attemptCount - 1),
      input_hash: job.inputHash,
    },
    { onConflict: "event_key", ignoreDuplicates: true },
  );
  if (eventError) {
    console.error(
      `[observability] Could not persist stage event: ${redactSensitiveText(eventError.message)}`,
    );
  }
}

async function finishProductionJob(ctx: CoreCtx, job: ActiveProductionJob) {
  const now = new Date().toISOString();
  const { error } = await ctx.supabase.rpc("complete_production_job", {
    _job_id: job.id,
    _worker_id: job.workerId,
    _attempt_id: job.attemptId,
    _run_id: job.runId,
    _output_manifest: { runId: job.runId, completedAt: now },
  });
  if (error) throw new Error(`Could not finish the production job: ${error.message}`);
  const { error: eventError } = await ctx.supabase.from("production_job_events").upsert(
    {
      event_key: `${job.attemptId}:job_succeeded`,
      user_id: ctx.userId,
      project_id: job.projectId,
      run_id: job.runId,
      job_id: job.id,
      attempt_id: job.attemptId,
      event_name: "job_succeeded",
      duration_ms: Math.max(0, Date.now() - Date.parse(job.startedAt)),
      retry_count: Math.max(0, job.attemptCount - 1),
      input_hash: job.inputHash,
    },
    { onConflict: "event_key", ignoreDuplicates: true },
  );
  if (eventError) {
    console.error(
      `[observability] Could not persist completion event: ${redactSensitiveText(eventError.message)}`,
    );
  }
}

async function failProductionJob(ctx: CoreCtx, job: ActiveProductionJob, error: unknown) {
  const classification = classifyProductionError(error);
  const exhausted = job.attemptCount >= job.maxAttempts;
  const status =
    classification.retryable && !exhausted
      ? "retry_wait"
      : classification.errorClass === "blocked"
        ? "blocked"
        : "failed";
  const now = new Date();
  const availableAt = new Date(
    now.getTime() +
      getRetryDelayMs(job.attemptCount, { baseDelaySeconds: 60, maxDelaySeconds: 3600 }),
  ).toISOString();
  const message = classification.message.slice(0, 2000);
  const { error: jobError } = await ctx.supabase.rpc("record_production_job_failure", {
    _job_id: job.id,
    _worker_id: job.workerId,
    _attempt_id: job.attemptId,
    _run_id: job.runId,
    _status: status,
    _error_class: classification.errorClass,
    _error_message: message,
    _available_at: status === "retry_wait" ? availableAt : now.toISOString(),
  });
  if (jobError)
    throw new Error(`Could not persist the production job failure: ${jobError.message}`);
  const { error: eventError } = await ctx.supabase.from("production_job_events").upsert(
    {
      event_key: `${job.attemptId}:job_failed`,
      user_id: ctx.userId,
      project_id: job.projectId,
      run_id: job.runId,
      job_id: job.id,
      attempt_id: job.attemptId,
      event_name: "job_failed",
      retry_count: Math.max(0, job.attemptCount - 1),
      input_hash: job.inputHash,
      error_class: classification.errorClass,
      details: { nextStatus: status },
    },
    { onConflict: "event_key", ignoreDuplicates: true },
  );
  if (eventError) {
    console.error(
      `[observability] Could not persist failure event: ${redactSensitiveText(eventError.message)}`,
    );
  }
  return status;
}

/** Works on one project until it finishes or the time budget runs out. */
export async function workProject(ctx: CoreCtx, projectId: string, budgetMs: number) {
  const lockToken = await claim(ctx, projectId);
  if (!lockToken) return;
  const activeJob = await claimProductionJob(ctx, projectId);
  if (activeJob === "deferred") {
    const { error } = await ctx.supabase
      .from("projects")
      .update({
        bg_locked_until: null,
        bg_lock_token: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", projectId)
      .eq("bg_lock_token", lockToken);
    if (error) throw new Error(`Could not release a deferred project lock: ${error.message}`);
    return;
  }

  const workerContext: CoreCtx = { ...ctx, lockToken };
  const start = Date.now();
  let lockLost = false;
  let renewalInProgress = false;
  const heartbeat = setInterval(() => {
    if (renewalInProgress || lockLost) return;
    renewalInProgress = true;
    const heartbeat = activeJob
      ? Promise.all([
          renewLease(workerContext, projectId, lockToken),
          recordJobHeartbeat(workerContext, activeJob),
        ])
      : renewLease(workerContext, projectId, lockToken).then((owned) => [owned, true] as const);
    void heartbeat
      .then(([owned, jobOwned]) => {
        if (!owned || !jobOwned) lockLost = true;
      })
      .catch((error) => {
        // A temporary database error is logged and the next heartbeat retries.
        console.error("[background] Could not renew a project lock.");
        if (Date.now() - start >= LOCK_SECONDS * 1000) lockLost = true;
      })
      .finally(() => {
        renewalInProgress = false;
      });
  }, HEARTBEAT_MS);

  try {
    while (Date.now() - start < budgetMs) {
      if (lockLost)
        throw new Error("The background job lock was lost. The job will resume on the next tick.");
      try {
        const stepStartedAt = Date.now();
        const res = await advanceOnce(workerContext, projectId, lockToken);
        if (lockLost)
          throw new Error(
            "The background job lock was lost. The job will resume on the next tick.",
          );
        if (activeJob) {
          await saveStageOutput(
            workerContext,
            activeJob,
            projectId,
            res.note,
            Date.now() - stepStartedAt,
          );
        }

        const { data: updated, error } = await workerContext.supabase
          .from("projects")
          .update({
            bg_note: res.note,
            bg_error: null,
            bg_attempts: 0,
            bg_locked_until: new Date(Date.now() + LOCK_SECONDS * 1000).toISOString(),
            ...(res.done ? { bg_status: "done" } : {}),
          })
          .eq("id", projectId)
          .eq("bg_lock_token", lockToken)
          .select("id")
          .maybeSingle();
        if (error) throw new Error(`Could not save background progress: ${error.message}`);
        if (!updated)
          throw new Error(
            "The background job lock was lost. The job will resume on the next tick.",
          );
        if (res.done) {
          if (activeJob) await finishProductionJob(workerContext, activeJob);
          return;
        }
      } catch (err) {
        if (lockLost) return;
        const message = redactSensitiveText(
          err instanceof Error ? err.message : "A production step failed.",
        );
        const jobStatus = activeJob ? await failProductionJob(workerContext, activeJob, err) : null;
        const { data: project, error: readError } = await workerContext.supabase
          .from("projects")
          .select("bg_attempts,pipeline")
          .eq("id", projectId)
          .eq("bg_lock_token", lockToken)
          .maybeSingle();
        if (readError || !project) return;

        const attempts = (project.bg_attempts ?? 0) + 1;
        const pipeline = (project.pipeline ?? {}) as PipelineValue;
        const backgroundTask = pipeline["background_task"];
        const isVoiceoverTask =
          backgroundTask !== null &&
          typeof backgroundTask === "object" &&
          !Array.isArray(backgroundTask) &&
          (backgroundTask as Record<string, unknown>)["kind"] === "voiceover";
        const { error: updateError } = await workerContext.supabase
          .from("projects")
          .update({
            bg_attempts: attempts,
            bg_error: message.slice(0, 2000),
            ...(isVoiceoverTask ||
            attempts >= MAX_ATTEMPTS ||
            (jobStatus !== null && jobStatus !== "retry_wait")
              ? { bg_status: "failed" }
              : {}),
          })
          .eq("id", projectId)
          .eq("bg_lock_token", lockToken);
        if (updateError) console.error("[background] Failed to persist a pipeline error state.");
        return; // the next scheduled tick retries, unless retry limit was reached
      }
    }
  } finally {
    clearInterval(heartbeat);
    // The fencing token prevents an old worker from clearing a newer worker's lock.
    const { error } = await workerContext.supabase
      .from("projects")
      .update({ bg_locked_until: null, bg_lock_token: null })
      .eq("id", projectId)
      .eq("bg_lock_token", lockToken);
    if (error) console.error("[background] Failed to release a project lock.");
  }
}
