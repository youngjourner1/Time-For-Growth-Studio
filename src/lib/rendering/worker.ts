import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import type { Timeline } from "./timeline";
import { renderTimeline, type RenderProgressCallback } from "./renderer";
import { inspectAndValidateVideo, type QualityReport } from "./quality";

export type JobStatus =
  | "queued"
  | "preparing"
  | "rendering"
  | "mixing_audio"
  | "concatenating"
  | "validating"
  | "completed"
  | "failed"
  | "cancelled";

export type RenderJob = {
  id: string;
  projectId: string;
  projectTitle: string;
  status: JobStatus;
  progressPercent: number;
  stageMessage: string;
  currentScene?: number | undefined;
  totalScenes?: number | undefined;
  outputDir: string;
  outputVideoPath?: string | undefined;
  qualityReport?: QualityReport | undefined;
  error?: string | undefined;
  createdAt: string;
  updatedAt: string;
  finishedAt?: string | undefined;
};

// Default export directory on Windows: Documents/TimeForGrowthHub/Exports
export function getDefaultExportBaseDir(): string {
  const home = os.homedir();
  return path.join(home, "Documents", "TimeForGrowthHub", "Exports");
}

export function getJobsStorageDir(): string {
  return path.join(getDefaultExportBaseDir(), ".jobs");
}

// In-memory active job tracker & queue lock
let activeJobId: string | null = null;
const activeAbortControllers = new Map<string, AbortController>();

export async function saveJobState(job: RenderJob): Promise<void> {
  const dir = getJobsStorageDir();
  await fs.mkdir(dir, { recursive: true });
  job.updatedAt = new Date().toISOString();
  const filePath = path.join(dir, `${job.id}.json`);
  await fs.writeFile(filePath, JSON.stringify(job, null, 2), "utf8");
}

export async function getJobState(jobId: string): Promise<RenderJob | null> {
  const filePath = path.join(getJobsStorageDir(), `${jobId}.json`);
  try {
    const content = await fs.readFile(filePath, "utf8");
    return JSON.parse(content) as RenderJob;
  } catch {
    return null;
  }
}

export async function listRecentJobs(): Promise<RenderJob[]> {
  const dir = getJobsStorageDir();
  try {
    await fs.mkdir(dir, { recursive: true });
    const files = await fs.readdir(dir);
    const jobs: RenderJob[] = [];

    for (const f of files) {
      if (f.endsWith(".json")) {
        try {
          const content = await fs.readFile(path.join(dir, f), "utf8");
          jobs.push(JSON.parse(content));
        } catch {
          // Ignore corrupted single files
        }
      }
    }

    return jobs.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  } catch {
    return [];
  }
}

/**
 * Start or queue a local render job.
 */
export async function createAndRunRenderJob({
  timeline,
  customOutputDir,
}: {
  timeline: Timeline;
  customOutputDir?: string | undefined;
}): Promise<RenderJob> {
  // Safe project folder name on Windows
  const safeName = (timeline.project_title || "Project")
    .replace(/[<>:"/\\|?*]/g, "_")
    .trim()
    .slice(0, 60);

  const outputDir = customOutputDir || path.join(getDefaultExportBaseDir(), `${safeName}_${timeline.project_id.slice(0, 8)}`);
  await fs.mkdir(outputDir, { recursive: true });

  const jobId = `job_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  const now = new Date().toISOString();

  const job: RenderJob = {
    id: jobId,
    projectId: timeline.project_id,
    projectTitle: timeline.project_title,
    status: "queued",
    progressPercent: 0,
    stageMessage: "Queued for local video rendering...",
    totalScenes: timeline.scenes.length,
    outputDir,
    createdAt: now,
    updatedAt: now,
  };

  await saveJobState(job);

  // Run in background if not already running a job
  void executeJob(job, timeline);

  return job;
}

async function executeJob(job: RenderJob, timeline: Timeline): Promise<void> {
  if (activeJobId && activeJobId !== job.id) {
    job.stageMessage = "Waiting in queue for previous render to complete...";
    await saveJobState(job);
    return;
  }

  activeJobId = job.id;
  const abortController = new AbortController();
  activeAbortControllers.set(job.id, abortController);

  try {
    job.status = "rendering";
    job.progressPercent = 5;
    job.stageMessage = "Initializing render pipeline...";
    await saveJobState(job);

    const onProgress: RenderProgressCallback = (p) => {
      job.status = p.stage === "validating" ? "validating" : "rendering";
      job.progressPercent = p.percent;
      job.stageMessage = p.message;
      if (p.currentScene) job.currentScene = p.currentScene;
      if (p.totalScenes) job.totalScenes = p.totalScenes;
      void saveJobState(job);
    };

    // Render timeline
    const renderResult = await renderTimeline({
      timeline,
      outputDir: job.outputDir,
      onProgress,
    });

    job.status = "validating";
    job.progressPercent = 95;
    job.stageMessage = "Inspecting output video and extracting QC frames...";
    await saveJobState(job);

    // Run quality validation
    const expectAudio = timeline.audio_tracks.some((t) => t.type === "voiceover");
    const qc = await inspectAndValidateVideo({
      videoPath: renderResult.outputVideoPath,
      outputDir: job.outputDir,
      expectedDuration: timeline.target_duration_seconds,
      expectedWidth: timeline.settings.width,
      expectedHeight: timeline.settings.height,
      expectAudio,
    });

    job.status = qc.status === "FAIL" ? "failed" : "completed";
    job.progressPercent = 100;
    job.stageMessage =
      qc.status === "PASS"
        ? `Render complete! Saved to ${renderResult.outputVideoPath}`
        : qc.status === "WARN"
        ? `Render complete with warnings. Output: ${renderResult.outputVideoPath}`
        : "Quality control check failed.";
    job.outputVideoPath = renderResult.outputVideoPath;
    job.qualityReport = qc;
    job.finishedAt = new Date().toISOString();
    await saveJobState(job);
  } catch (err) {
    job.status = "failed";
    job.error = (err as Error).message || "An unexpected rendering error occurred.";
    job.stageMessage = `Render error: ${job.error}`;
    job.finishedAt = new Date().toISOString();
    await saveJobState(job);
  } finally {
    activeJobId = null;
    activeAbortControllers.delete(job.id);

    // Check if any queued jobs are waiting
    const recent = await listRecentJobs();
    const nextQueued = recent.find((j) => j.status === "queued");
    if (nextQueued) {
      // Resume or start next
      const tlPath = path.join(nextQueued.outputDir, "timeline.json");
      try {
        const tlContent = await fs.readFile(tlPath, "utf8");
        const tl = JSON.parse(tlContent) as Timeline;
        void executeJob(nextQueued, tl);
      } catch {
        // Skip if timeline unreadable
      }
    }
  }
}
