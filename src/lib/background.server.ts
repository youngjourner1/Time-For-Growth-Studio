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

const LOCK_SECONDS = 150;
const HEARTBEAT_MS = 25_000;
const MAX_ATTEMPTS = 6;

type PipelineValue = Record<string, unknown>;

async function setPipelineKey(
  ctx: CoreCtx,
  projectId: string,
  key: string,
  value: unknown,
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
    .update({ pipeline: pipeline as any, updated_at: new Date().toISOString() })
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
    await generateVoiceover(
      ctx,
      projectId,
      voice,
      requestId,
    );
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
    return { done: false, note: "Three short-form video packages ready" };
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

/** Works on one project until it finishes or the time budget runs out. */
export async function workProject(ctx: CoreCtx, projectId: string, budgetMs: number) {
  const lockToken = await claim(ctx, projectId);
  if (!lockToken) return;

  const workerContext: CoreCtx = { ...ctx, lockToken };
  const start = Date.now();
  let lockLost = false;
  let renewalInProgress = false;
  const heartbeat = setInterval(() => {
    if (renewalInProgress || lockLost) return;
    renewalInProgress = true;
    void renewLease(workerContext, projectId, lockToken)
      .then((owned) => {
        if (!owned) lockLost = true;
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
        const res = await advanceOnce(workerContext, projectId, lockToken);
        if (lockLost)
          throw new Error(
            "The background job lock was lost. The job will resume on the next tick.",
          );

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
        if (res.done) return;
      } catch (err) {
        if (lockLost) return;
        const message = err instanceof Error ? err.message : "A production step failed.";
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
            ...(isVoiceoverTask || attempts >= MAX_ATTEMPTS ? { bg_status: "failed" } : {}),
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
