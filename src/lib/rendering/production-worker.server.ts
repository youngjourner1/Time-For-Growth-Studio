import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { supabaseAdmin } from "../../integrations/supabase/client.server.ts";
import { classifyProductionError, getRetryDelayMs } from "../production/calendar.ts";
import { redactSensitiveText } from "../security/redaction.ts";
import { inspectAndValidateVideo } from "./quality.ts";
import { renderTimeline } from "./renderer.ts";
import { resolveOwnedAssetStoragePath } from "./asset-path.ts";
import { validateTimeline, type Timeline } from "./timeline.ts";
import type { Json } from "../../integrations/supabase/types.ts";

const execFileAsync = promisify(execFile);
const STORAGE_BUCKET = "generated-assets";
const LEASE_SECONDS = 150;
const HEARTBEAT_MS = 25_000;
const ALLOWED_INPUT_EXTENSIONS = new Set([
  ".aac",
  ".jpg",
  ".jpeg",
  ".m4a",
  ".mov",
  ".mp3",
  ".mp4",
  ".ogg",
  ".png",
  ".wav",
  ".webm",
  ".webp",
]);

type ClaimedRenderJob = {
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

type RenderInputManifest = {
  renderManifestId: string;
  timeline: Timeline;
  assetChecksums: Record<string, string>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requiredString(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== "string" || !value) {
    throw new Error(`Render job claim omitted ${key}.`);
  }
  return value;
}

function parseClaim(value: unknown): ClaimedRenderJob | "recovered" | null {
  if (value === null) return null;
  if (!isRecord(value)) throw new Error("Render job claim returned an invalid response.");
  if (value["recovered"] === true) return "recovered";
  const number = (key: string) => {
    const result = value[key];
    if (typeof result !== "number" || !Number.isInteger(result)) {
      throw new Error(`Render job claim omitted ${key}.`);
    }
    return result;
  };
  return {
    id: requiredString(value, "id"),
    projectId: requiredString(value, "projectId"),
    runId: requiredString(value, "runId"),
    inputHash: requiredString(value, "inputHash"),
    attemptId: requiredString(value, "attemptId"),
    attemptCount: number("attemptCount"),
    maxAttempts: number("maxAttempts"),
    workerId: requiredString(value, "workerId"),
    startedAt: requiredString(value, "startedAt"),
  };
}

function parseInputManifest(value: unknown, job: ClaimedRenderJob): RenderInputManifest {
  if (!isRecord(value)) throw new Error("Durable render input manifest is missing.");
  const renderManifestId = value["renderManifestId"];
  if (
    typeof renderManifestId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      renderManifestId,
    )
  ) {
    throw new Error("Durable render input manifest has an invalid render manifest ID.");
  }
  const parsedTimeline = validateTimeline(value["timeline"]);
  if (!parsedTimeline.success) {
    throw new Error(`Durable render timeline is invalid: ${parsedTimeline.errors.join("; ")}`);
  }
  if (parsedTimeline.data.project_id !== job.projectId) {
    throw new Error("Durable render timeline belongs to a different project.");
  }
  const checksums = value["assetChecksums"];
  if (!isRecord(checksums)) throw new Error("Durable render asset checksums are missing.");
  const assetChecksums: Record<string, string> = {};
  for (const [objectPath, checksum] of Object.entries(checksums)) {
    if (!objectPath || typeof checksum !== "string" || !/^[a-f0-9]{64}$/.test(checksum)) {
      throw new Error("Durable render input contains an invalid asset checksum.");
    }
    assetChecksums[objectPath] = checksum;
  }
  return { renderManifestId, timeline: parsedTimeline.data, assetChecksums };
}

async function hashFile(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest("hex");
}

async function downloadTimelineAssets({
  input,
  userId,
  projectId,
  workingDir,
}: {
  input: RenderInputManifest;
  userId: string;
  projectId: string;
  workingDir: string;
}): Promise<Timeline> {
  const supabaseUrl = process.env["SUPABASE_URL"];
  if (!supabaseUrl) throw new Error("SUPABASE_URL is required by the render worker.");
  const origin = new URL(supabaseUrl).origin;
  const timeline = JSON.parse(JSON.stringify(input.timeline)) as Timeline;
  const references = [
    ...timeline.scenes.map((scene) => scene.image_path),
    ...timeline.audio_tracks.map((track) => track.file_path),
  ];
  const objectPaths = new Set<string>();

  for (const reference of references) {
    const objectPath = resolveOwnedAssetStoragePath(reference, origin, userId, projectId);
    if (!objectPath || !objectPath.startsWith(`${userId}/${projectId}/registered-assets/`)) {
      throw new Error("Render input points outside the project's registered asset storage.");
    }
    const checksum = input.assetChecksums[objectPath];
    if (!checksum)
      throw new Error("Render input is not covered by its immutable checksum manifest.");
    objectPaths.add(objectPath);
  }

  const localPaths = new Map<string, string>();
  let index = 0;
  for (const objectPath of objectPaths) {
    const extension = path.extname(objectPath).toLowerCase();
    if (!ALLOWED_INPUT_EXTENSIONS.has(extension)) {
      throw new Error("Render input uses an unsupported stored file extension.");
    }
    const { data, error } = await supabaseAdmin.storage.from(STORAGE_BUCKET).download(objectPath);
    if (error || !data) {
      throw new Error(
        `Could not download a registered render input: ${error?.message ?? "No file returned."}`,
      );
    }
    const bytes = Buffer.from(await data.arrayBuffer());
    const checksum = createHash("sha256").update(bytes).digest("hex");
    if (checksum !== input.assetChecksums[objectPath]) {
      throw new Error("A registered render input no longer matches its immutable checksum.");
    }
    const localPath = path.join(workingDir, `asset-${++index}${extension}`);
    await fs.writeFile(localPath, bytes, { flag: "wx" });
    localPaths.set(objectPath, localPath);
  }

  const toLocalPath = (reference: string) => {
    const objectPath = resolveOwnedAssetStoragePath(reference, origin, userId, projectId);
    const localPath = objectPath ? localPaths.get(objectPath) : undefined;
    if (!localPath) throw new Error("A render input could not be resolved from shared storage.");
    return localPath;
  };
  for (const scene of timeline.scenes) scene.image_path = toLocalPath(scene.image_path);
  for (const track of timeline.audio_tracks) track.file_path = toLocalPath(track.file_path);
  timeline.metadata = {
    ...(timeline.metadata ?? {}),
    render_manifest_id: input.renderManifestId,
  };
  return timeline;
}

async function saveProgress(job: ClaimedRenderJob, progress: Json) {
  const { data, error } = await supabaseAdmin
    .from("production_jobs")
    .update({ progress, updated_at: new Date().toISOString() })
    .eq("id", job.id)
    .eq("worker_id", job.workerId)
    .eq("status", "running")
    .select("id")
    .maybeSingle();
  if (error) throw new Error(`Could not persist render progress: ${error.message}`);
  return Boolean(data);
}

async function failJob(job: ClaimedRenderJob, error: unknown) {
  const classification = classifyProductionError(error);
  const terminal = !classification.retryable || job.attemptCount >= job.maxAttempts;
  const status = terminal
    ? classification.errorClass === "blocked"
      ? "blocked"
      : "failed"
    : "retry_wait";
  const delayMs = getRetryDelayMs(job.attemptCount, {
    baseDelaySeconds: 60,
    maxDelaySeconds: 3600,
  });
  const now = new Date();
  const message = classification.message.slice(0, 2000);
  const { error: failureError } = await supabaseAdmin.rpc("record_production_job_failure", {
    _job_id: job.id,
    _worker_id: job.workerId,
    _attempt_id: job.attemptId,
    _run_id: job.runId,
    _status: status,
    _error_class: classification.errorClass,
    _error_message: message,
    _available_at: new Date(now.getTime() + delayMs).toISOString(),
  });
  if (failureError) {
    throw new Error(`Could not persist render job failure: ${failureError.message}`);
  }
  return status;
}

async function runClaimedJob(job: ClaimedRenderJob, shutdownSignal?: AbortSignal) {
  const workingDir = await fs.mkdtemp(path.join(os.tmpdir(), `tfg-render-${job.id}-`));
  const controller = new AbortController();
  const onShutdown = () => controller.abort();
  shutdownSignal?.addEventListener("abort", onShutdown, { once: true });
  let heartbeatInProgress = false;
  let lastHeartbeatAt = Date.now();
  let progress: Json = { stage: "preparing", percent: 0 };
  let leaseLost = false;
  const heartbeat = setInterval(() => {
    if (heartbeatInProgress || leaseLost) return;
    heartbeatInProgress = true;
    const now = new Date();
    const heartbeatRequest = supabaseAdmin
      .from("production_jobs")
      .update({
        heartbeat_at: now.toISOString(),
        lease_until: new Date(now.getTime() + LEASE_SECONDS * 1000).toISOString(),
        progress,
        updated_at: now.toISOString(),
      })
      .eq("id", job.id)
      .eq("worker_id", job.workerId)
      .eq("status", "running")
      .select("id")
      .maybeSingle();
    void Promise.resolve(heartbeatRequest)
      .then(({ data, error }) => {
        if (error) {
          console.error("[render-worker] Could not renew the render job lease:", error.message);
          if (Date.now() - lastHeartbeatAt >= LEASE_SECONDS * 1000) {
            leaseLost = true;
            controller.abort();
          }
          return;
        }
        if (!data) {
          leaseLost = true;
          controller.abort();
          return;
        }
        lastHeartbeatAt = Date.now();
      })
      .catch((error: unknown) => {
        console.error(
          "[render-worker] Lease heartbeat failed:",
          error instanceof Error ? error.message : "Unexpected error.",
        );
        if (Date.now() - lastHeartbeatAt >= LEASE_SECONDS * 1000) {
          leaseLost = true;
          controller.abort();
        }
      })
      .finally(() => {
        heartbeatInProgress = false;
      });
  }, HEARTBEAT_MS);

  try {
    const { data: jobRow, error: jobReadError } = await supabaseAdmin
      .from("production_jobs")
      .select("input_manifest")
      .eq("id", job.id)
      .eq("worker_id", job.workerId)
      .eq("status", "running")
      .single();
    if (jobReadError || !jobRow) {
      throw new Error(
        `Could not load durable render inputs: ${jobReadError?.message ?? "Job is not leased."}`,
      );
    }
    const input = parseInputManifest(jobRow.input_manifest, job);
    const { data: project, error: projectError } = await supabaseAdmin
      .from("projects")
      .select("user_id")
      .eq("id", job.projectId)
      .single();
    if (projectError || !project) {
      throw new Error(
        `Could not load the render project owner: ${projectError?.message ?? "Project is missing."}`,
      );
    }
    const timeline = await downloadTimelineAssets({
      input,
      userId: project.user_id,
      projectId: job.projectId,
      workingDir,
    });
    if (controller.signal.aborted)
      throw new Error("Render worker lost its lease or is shutting down.");

    progress = { stage: "rendering", percent: 5 };
    if (!(await saveProgress(job, progress))) {
      leaseLost = true;
      throw new Error("Render worker no longer owns this job lease.");
    }
    const renderResult = await renderTimeline({
      timeline,
      outputDir: workingDir,
      signal: controller.signal,
      onProgress: (item) => {
        progress = {
          stage: item.stage,
          percent: item.percent,
          currentScene: item.currentScene ?? null,
          totalScenes: item.totalScenes ?? timeline.scenes.length,
          message: item.message.slice(0, 300),
        };
        void saveProgress(job, progress)
          .then((owned) => {
            if (!owned) {
              leaseLost = true;
              controller.abort();
            }
          })
          .catch((error: unknown) => {
            console.error(
              "[render-worker] Could not save progress:",
              error instanceof Error ? error.message : "Unexpected error.",
            );
          });
      },
    });
    if (controller.signal.aborted)
      throw new Error("Render worker lost its lease or is shutting down.");

    progress = { stage: "validating", percent: 95 };
    await saveProgress(job, progress);
    const quality = await inspectAndValidateVideo({
      videoPath: renderResult.outputVideoPath,
      outputDir: workingDir,
      expectedDuration: timeline.target_duration_seconds,
      expectedWidth: timeline.settings.width,
      expectedHeight: timeline.settings.height,
      expectedFrameRate: timeline.settings.fps,
      expectAudio: timeline.audio_tracks.length > 0,
    });
    if (quality.status === "FAIL") {
      const failures = quality.findings
        .filter((finding) => finding.verdict === "FAIL")
        .map((finding) => `${finding.name}: ${finding.details}`)
        .slice(0, 5)
        .join("; ");
      throw new Error(`Render blocked by technical quality control: ${failures || "QC failed."}`);
    }

    const outputHash = await hashFile(renderResult.outputVideoPath);
    const outputObjectPath = `${project.user_id}/${job.projectId}/render-outputs/${job.id}.mp4`;
    const { error: uploadError } = await supabaseAdmin.storage
      .from(STORAGE_BUCKET)
      .upload(outputObjectPath, createReadStream(renderResult.outputVideoPath), {
        contentType: "video/mp4",
        cacheControl: "3600",
        upsert: true,
      });
    if (uploadError)
      throw new Error(`Could not upload the completed render: ${uploadError.message}`);

    const outputManifest = {
      renderManifestId: input.renderManifestId,
      technicalQcStatus: "passed",
      qualityStatus: quality.status,
      outputHash,
      outputPath: `storage://generated-assets/${outputObjectPath}`,
      qualityReport: {
        fileSizeBytes: quality.file_size_bytes,
        durationSeconds: quality.actual_duration_seconds,
        resolution: quality.resolution,
        frameRate: quality.frame_rate,
        hasAudio: quality.has_audio_stream,
        findings: quality.findings,
      },
      completedAt: new Date().toISOString(),
    };
    const { error: completeError } = await supabaseAdmin.rpc("complete_production_job", {
      _job_id: job.id,
      _worker_id: job.workerId,
      _attempt_id: job.attemptId,
      _run_id: job.runId,
      _output_manifest: outputManifest,
    });
    if (completeError)
      throw new Error(`Could not complete the render production job: ${completeError.message}`);
    console.info(`[render-worker] Completed job ${job.id} with technical QC ${quality.status}.`);
    return "succeeded";
  } catch (error) {
    if (leaseLost) {
      console.warn(`[render-worker] Lease lost for render job ${job.id}; leaving it for recovery.`);
      return "lease_lost";
    }
    try {
      const status = await failJob(job, error);
      console.error(
        `[render-worker] Job ${job.id} entered ${status}:`,
        redactSensitiveText(error instanceof Error ? error.message : String(error)),
      );
      return status;
    } catch (failureError) {
      console.error(
        `[render-worker] Could not record failure for job ${job.id}:`,
        failureError instanceof Error ? failureError.message : "Unexpected error.",
      );
      return "failure_recording_error";
    }
  } finally {
    clearInterval(heartbeat);
    shutdownSignal?.removeEventListener("abort", onShutdown);
    await fs.rm(workingDir, { recursive: true, force: true });
  }
}

export async function processNextRenderJob(
  workerId = `render:${os.hostname()}:${process.pid}:${randomUUID()}`,
  shutdownSignal?: AbortSignal,
): Promise<
  | "idle"
  | "recovered"
  | "succeeded"
  | "retry_wait"
  | "failed"
  | "blocked"
  | "lease_lost"
  | "failure_recording_error"
> {
  const { data, error } = await supabaseAdmin.rpc("claim_render_production_job", {
    _worker_id: workerId,
    _lease_seconds: LEASE_SECONDS,
  });
  if (error) throw new Error(`Could not claim a render production job: ${error.message}`);
  const claim = parseClaim(data);
  if (claim === null) return "idle";
  if (claim === "recovered") return "recovered";
  return runClaimedJob(claim, shutdownSignal);
}

function waitForNextPoll(signal: AbortSignal, pollMs: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, pollMs);
    const onAbort = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export async function runRenderWorker(signal: AbortSignal, pollMs = 5_000): Promise<void> {
  if (!Number.isInteger(pollMs) || pollMs < 250 || pollMs > 60_000) {
    throw new Error("RENDER_WORKER_POLL_MS must be between 250 and 60000.");
  }
  await Promise.all([
    execFileAsync("ffmpeg", ["-version"]),
    execFileAsync("ffprobe", ["-version"]),
  ]);
  const workerId = `render:${os.hostname()}:${process.pid}:${randomUUID()}`;
  console.info(`[render-worker] Started ${workerId}.`);
  while (!signal.aborted) {
    const result = await processNextRenderJob(workerId, signal);
    if (result === "idle" || result === "recovered") {
      await waitForNextPoll(signal, pollMs);
    }
  }
  console.info(`[render-worker] Stopped ${workerId}.`);
}
