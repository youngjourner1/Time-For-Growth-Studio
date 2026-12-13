import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createReadStream } from "node:fs";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import type { Database } from "@/integrations/supabase/types";
import { buildTimelineFromBundle, type ProjectBundleInput } from "@/lib/rendering/importer";
import { createMotionGraphicMap } from "@/lib/rendering/motion-graphics";
import {
  cancelRenderJob,
  getJobState,
  listRecentJobs,
  type RenderJob,
} from "@/lib/rendering/worker";
import type {
  AspectRatio,
  CaptionPosition,
  CaptionSize,
  CaptionStyle,
  VisualFinish,
} from "@/lib/rendering/timeline";
import { inferRenderFinish } from "@/lib/visual-styles";
import { callJson } from "@/lib/ai.server";
import { createRenderManifest, detectAssetMime } from "@/lib/publishing/phase1.server";
import { resolveOwnedAssetStoragePath } from "@/lib/rendering/asset-path";

const MotionGraphicsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["graphics"],
  properties: {
    graphics: {
      type: "array",
      minItems: 1,
      maxItems: 12,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["scene_number", "text"],
        properties: {
          scene_number: { type: "integer" },
          text: { type: "string", minLength: 2, maxLength: 42 },
        },
      },
    },
  },
} as const;

type RenderSceneRow = {
  id: string;
  scene_number: number;
  narration?: string | null;
  duration_seconds?: number | null;
  camera?: string | null;
  image_prompt?: string | null;
  image_url?: string | null;
};

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

async function getAuthenticatedUserId(request: Request): Promise<string | Response> {
  const authorization = request.headers.get("authorization") ?? "";
  const token = /^Bearer ([^\s,]+)$/.exec(authorization)?.[1];
  if (!token) return jsonError("Authentication token is required.", 401);
  const supabaseUrl = process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"];
  const publishableKey =
    process.env["SUPABASE_PUBLISHABLE_KEY"] || process.env["VITE_SUPABASE_PUBLISHABLE_KEY"];
  if (!supabaseUrl || !publishableKey) {
    return jsonError("Supabase is not configured on the server.", 503);
  }
  const authClient = createClient<Database>(supabaseUrl, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await authClient.auth.getUser(token);
  if (error || typeof data?.user?.id !== "string") {
    return jsonError("Session is invalid or expired. Please sign in again.", 401);
  }
  return data.user.id;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

type DurableRenderJob = Omit<RenderJob, "qualityReport"> & {
  qualityReport?: {
    status: "PASS" | "WARN" | "FAIL";
    findings: string[];
    duration?: number;
    resolution?: string;
    hasAudio?: boolean;
  };
};

function mapDurableRenderJob(
  row: {
    id: string;
    project_id: string;
    status: string;
    progress: unknown;
    input_manifest: unknown;
    output_manifest: unknown;
    error_message: string | null;
    created_at: string;
    updated_at: string;
    completed_at: string | null;
  },
  projectTitle: string,
  outputVideoPath?: string,
): DurableRenderJob {
  const input = isRecord(row.input_manifest) ? row.input_manifest : {};
  const output = isRecord(row.output_manifest) ? row.output_manifest : {};
  const progress = isRecord(row.progress) ? row.progress : {};
  const quality = isRecord(output["qualityReport"]) ? output["qualityReport"] : {};
  const status: RenderJob["status"] =
    row.status === "succeeded"
      ? "completed"
      : row.status === "failed" || row.status === "blocked"
        ? "failed"
        : row.status === "cancelled"
          ? "cancelled"
          : row.status === "running"
            ? progress["stage"] === "validating"
              ? "validating"
              : progress["stage"] === "preparing"
                ? "preparing"
                : progress["stage"] === "mixing_audio"
                  ? "mixing_audio"
                  : progress["stage"] === "concatenating"
                    ? "concatenating"
                    : "rendering"
            : "queued";
  const scenes =
    isRecord(input["timeline"]) && Array.isArray(input["timeline"]["scenes"])
      ? input["timeline"]["scenes"]
      : [];
  const findings = Array.isArray(quality["findings"])
    ? quality["findings"].flatMap((finding) =>
        isRecord(finding) && typeof finding["details"] === "string"
          ? [`${String(finding["name"] ?? "QC")}: ${finding["details"]}`]
          : [],
      )
    : [];
  const qualityStatus = quality["status"];
  const qualityReport: DurableRenderJob["qualityReport"] =
    qualityStatus === "PASS" || qualityStatus === "WARN" || qualityStatus === "FAIL"
      ? {
          status: qualityStatus,
          findings,
          ...(typeof quality["durationSeconds"] === "number"
            ? { duration: quality["durationSeconds"] }
            : {}),
          ...(typeof quality["resolution"] === "string"
            ? { resolution: quality["resolution"] }
            : {}),
          ...(typeof quality["hasAudio"] === "boolean" ? { hasAudio: quality["hasAudio"] } : {}),
        }
      : undefined;
  return {
    id: row.id,
    projectId: row.project_id,
    projectTitle,
    status,
    progressPercent:
      typeof progress["percent"] === "number" && Number.isFinite(progress["percent"])
        ? Math.min(100, Math.max(0, progress["percent"]))
        : status === "completed"
          ? 100
          : 0,
    stageMessage:
      typeof progress["message"] === "string"
        ? progress["message"]
        : (row.error_message ??
          (status === "completed"
            ? "Render complete and saved to shared storage."
            : status === "failed"
              ? "Render failed."
              : status === "cancelled"
                ? "Render cancelled."
                : row.status === "retry_wait"
                  ? "Render will retry after a temporary failure."
                  : "Render queued on the production worker.")),
    ...(scenes.length ? { totalScenes: scenes.length } : {}),
    ...(outputVideoPath ? { outputVideoPath } : {}),
    ...(typeof input["renderManifestId"] === "string"
      ? { renderManifestId: input["renderManifestId"] }
      : {}),
    ...(row.error_message ? { error: row.error_message } : {}),
    createdAt: row.created_at,
    ...(row.completed_at ? { finishedAt: row.completed_at } : {}),
    ...(qualityReport ? { qualityReport } : {}),
    outputDir: "Supabase Storage",
    updatedAt: row.updated_at,
  };
}

export const Route = createFileRoute("/api/render-video")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const action = url.searchParams.get("action") || "status";
        const jobId = url.searchParams.get("jobId");
        const projectId = url.searchParams.get("projectId");
        const userId = await getAuthenticatedUserId(request);
        if (userId instanceof Response) return userId;
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

        if (action === "list") {
          if (!projectId) return jsonError("projectId is required to list render jobs.", 400);
          const { data: project, error: projectError } = await supabaseAdmin
            .from("projects")
            .select("id,title")
            .eq("id", projectId)
            .eq("user_id", userId)
            .maybeSingle();
          if (projectError)
            return jsonError(`Could not load render project: ${projectError.message}`, 500);
          if (!project) return jsonError("Project not found in your account.", 404);
          const { data: rows, error: jobsError } = await supabaseAdmin
            .from("production_jobs")
            .select(
              "id,project_id,status,progress,input_manifest,output_manifest,error_message,created_at,updated_at,completed_at",
            )
            .eq("project_id", projectId)
            .eq("job_type", "render")
            .order("created_at", { ascending: false })
            .limit(25);
          if (jobsError)
            return jsonError(`Could not load durable render jobs: ${jobsError.message}`, 503);
          const storageUrl = process.env["SUPABASE_URL"];
          if (!storageUrl) return jsonError("Supabase is not configured on the server.", 503);
          const storageOrigin = new URL(storageUrl).origin;
          const remoteJobs = await Promise.all(
            (rows ?? []).map(async (row) => {
              const output = isRecord(row.output_manifest) ? row.output_manifest : {};
              const reference = output["outputPath"];
              let signedUrl: string | undefined;
              if (typeof reference === "string" && row.status === "succeeded") {
                const objectPath = resolveOwnedAssetStoragePath(
                  reference,
                  storageOrigin,
                  userId,
                  projectId,
                );
                if (!objectPath || !objectPath.includes("/render-outputs/")) {
                  throw new Error("Render output is outside the project's private storage.");
                }
                const { data, error } = await supabaseAdmin.storage
                  .from("generated-assets")
                  .createSignedUrl(objectPath, 3600);
                if (error || !data) {
                  throw new Error(
                    `Could not create a render download link: ${error?.message ?? "No URL returned."}`,
                  );
                }
                signedUrl = data.signedUrl;
              }
              return mapDurableRenderJob(row, project.title ?? "Untitled", signedUrl);
            }),
          );
          const localJobs = (await listRecentJobs()).filter((job) => job.projectId === projectId);
          const knownIds = new Set(remoteJobs.map((job) => job.id));
          const jobs = [...remoteJobs, ...localJobs.filter((job) => !knownIds.has(job.id))].sort(
            (left, right) => right.createdAt.localeCompare(left.createdAt),
          );
          return Response.json({ ok: true, jobs }, { headers: { "Cache-Control": "no-store" } });
        }

        if (!jobId) {
          return jsonError("jobId is required", 400);
        }

        if (
          /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(jobId)
        ) {
          const { data: row, error: jobError } = await supabaseAdmin
            .from("production_jobs")
            .select(
              "id,project_id,status,progress,input_manifest,output_manifest,error_message,created_at,updated_at,completed_at",
            )
            .eq("id", jobId)
            .eq("job_type", "render")
            .maybeSingle();
          if (jobError)
            return jsonError(`Could not load durable render job: ${jobError.message}`, 503);
          if (row) {
            const { data: project, error: projectError } = await supabaseAdmin
              .from("projects")
              .select("id,title")
              .eq("id", row.project_id)
              .eq("user_id", userId)
              .maybeSingle();
            if (projectError)
              return jsonError(`Could not verify render ownership: ${projectError.message}`, 500);
            if (!project) return jsonError("Render job not found.", 404);
            const output = isRecord(row.output_manifest) ? row.output_manifest : {};
            let signedUrl: string | undefined;
            if (typeof output["outputPath"] === "string" && row.status === "succeeded") {
              const origin = process.env["SUPABASE_URL"];
              if (!origin) return jsonError("Supabase is not configured on the server.", 503);
              const objectPath = resolveOwnedAssetStoragePath(
                output["outputPath"],
                new URL(origin).origin,
                userId,
                row.project_id,
              );
              if (!objectPath || !objectPath.includes("/render-outputs/")) {
                return jsonError("Render output is outside the project's private storage.", 403);
              }
              const { data, error } = await supabaseAdmin.storage
                .from("generated-assets")
                .createSignedUrl(objectPath, 3600);
              if (error || !data) {
                return jsonError(
                  `Could not create a render download link: ${error?.message ?? "No URL returned."}`,
                  503,
                );
              }
              signedUrl = data.signedUrl;
            }
            const job = mapDurableRenderJob(row, project.title ?? "Untitled", signedUrl);
            if (action === "stream" || action === "download") {
              if (!signedUrl) {
                return jsonError(
                  "Render is still processing or has not produced a video yet.",
                  404,
                );
              }
              return Response.redirect(signedUrl, 302);
            }
            if (action === "status") {
              return Response.json({ ok: true, job }, { headers: { "Cache-Control": "no-store" } });
            }
            return jsonError(`Unknown action: ${action}`, 400);
          }
        }

        const job = await getJobState(jobId);
        if (!job) {
          return jsonError("Job not found", 404);
        }
        const { data: ownedProject, error: ownedProjectError } = await supabaseAdmin
          .from("projects")
          .select("id")
          .eq("id", job.projectId)
          .eq("user_id", userId)
          .maybeSingle();
        if (ownedProjectError)
          return jsonError(`Could not verify render ownership: ${ownedProjectError.message}`, 500);
        if (!ownedProject) return jsonError("Render job not found.", 404);

        if (action === "status") {
          return Response.json({ ok: true, job });
        }

        if (action === "stream" || action === "download") {
          if (!job.outputVideoPath) {
            return jsonError("Render is still processing or has not produced a video yet.", 404);
          }

          try {
            const stat = await fs.stat(job.outputVideoPath);
            const safeTitle = (job.projectTitle || "rendered_video")
              .replace(/[^a-zA-Z0-9_-]+/g, "_")
              .slice(0, 50);

            const nodeStream = createReadStream(job.outputVideoPath);
            const webStream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;

            const disposition =
              action === "download"
                ? `attachment; filename="${safeTitle}.mp4"`
                : `inline; filename="${safeTitle}.mp4"`;

            return new Response(webStream, {
              headers: {
                "Content-Type": "video/mp4",
                "Content-Length": stat.size.toString(),
                "Content-Disposition": disposition,
                "Accept-Ranges": "bytes",
                "Cache-Control": "public, max-age=3600",
              },
            });
          } catch (err) {
            console.error("[render-video] Error reading video file:", err);
            return jsonError("Video file could not be read.", 500);
          }
        }

        return jsonError(`Unknown action: ${action}`, 400);
      },

      POST: async ({ request }) => {
        const url = new URL(request.url);
        const action = url.searchParams.get("action");
        const userId = await getAuthenticatedUserId(request);
        if (userId instanceof Response) return userId;
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

        if (action === "cancel") {
          const jobId = url.searchParams.get("jobId");
          if (!jobId) return jsonError("jobId is required to cancel a render.", 400);
          if (
            /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(jobId)
          ) {
            const { data: row, error: readError } = await supabaseAdmin
              .from("production_jobs")
              .select(
                "id,project_id,status,progress,input_manifest,output_manifest,error_message,created_at,updated_at,completed_at",
              )
              .eq("id", jobId)
              .eq("job_type", "render")
              .maybeSingle();
            if (readError) return jsonError(`Could not load render job: ${readError.message}`, 503);
            if (!row) return jsonError("Render job not found.", 404);
            const { data: project, error: projectError } = await supabaseAdmin
              .from("projects")
              .select("id,title")
              .eq("id", row.project_id)
              .eq("user_id", userId)
              .maybeSingle();
            if (projectError)
              return jsonError(`Could not verify render ownership: ${projectError.message}`, 500);
            if (!project) return jsonError("Render job not found.", 404);
            const { data, error } = await supabaseAdmin.rpc("cancel_render_production_job", {
              _job_id: jobId,
              _user_id: userId,
            });
            if (error) return jsonError(`Could not cancel render job: ${error.message}`, 503);
            if (!data) return jsonError("Render job is not active or not found.", 404);
            const now = new Date().toISOString();
            return Response.json({
              ok: true,
              job: mapDurableRenderJob(
                { ...row, status: "cancelled", completed_at: now },
                project.title ?? "Untitled",
              ),
            });
          }
          const existingJob = await getJobState(jobId);
          if (!existingJob) return jsonError("Job not found.", 404);
          const { data: ownedProject, error: ownedProjectError } = await supabaseAdmin
            .from("projects")
            .select("id")
            .eq("id", existingJob.projectId)
            .eq("user_id", userId)
            .maybeSingle();
          if (ownedProjectError) {
            return jsonError(
              `Could not verify render ownership: ${ownedProjectError.message}`,
              500,
            );
          }
          if (!ownedProject) return jsonError("Not authorized to cancel this render job.", 403);
          const cancelled = await cancelRenderJob(jobId);
          return Response.json({ ok: true, job: cancelled });
        }

        let formData: FormData;
        try {
          formData = await request.formData();
        } catch (err) {
          return jsonError("Invalid form data payload.", 400);
        }

        const projectId = formData.get("projectId") as string | null;
        if (!projectId) {
          return jsonError("projectId is required.", 400);
        }

        const shortIndexRaw = formData.get("shortIndex") as string | null;
        const shortIndex =
          shortIndexRaw !== null && /^\d+$/.test(shortIndexRaw)
            ? parseInt(shortIndexRaw, 10)
            : null;
        const aspectRatio =
          shortIndex !== null ? "9:16" : (formData.get("aspectRatio") as AspectRatio) || "16:9";
        const burnCaptions = formData.get("burnCaptions") !== "false";
        const kineticCaptions = formData.get("kineticCaptions") !== "false";
        const captionPosRaw = formData.get("captionPosition") as string | null;
        const captionStyleRaw = formData.get("captionStyle") as string | null;
        const captionSizeRaw = formData.get("captionSize") as string | null;
        const captionPosition: CaptionPosition = (["bottom", "center", "top"] as const).includes(
          captionPosRaw as CaptionPosition,
        )
          ? (captionPosRaw as CaptionPosition)
          : "bottom";
        const captionStyle: CaptionStyle = (["box", "outline", "gold"] as const).includes(
          captionStyleRaw as CaptionStyle,
        )
          ? (captionStyleRaw as CaptionStyle)
          : "box";
        const captionSize: CaptionSize = (["sm", "md", "lg"] as const).includes(
          captionSizeRaw as CaptionSize,
        )
          ? (captionSizeRaw as CaptionSize)
          : "md";
        const musicVolumeRaw = Number(formData.get("musicVolume") ?? "0.12");
        const musicVolume = Number.isFinite(musicVolumeRaw)
          ? Math.min(0.5, Math.max(0, musicVolumeRaw))
          : 0.12;
        const qualityPreset = formData.get("qualityPreset") === "medium" ? "fast" : "ultrafast";
        const audioPolish = formData.get("audioPolish") === "true";
        const visualPolish = formData.get("visualPolish") === "true";
        const autoSfx = formData.get("autoSfx") === "true";
        const visualFinishRaw = formData.get("visualFinish") as string | null;
        const aiMotionGraphics = formData.get("aiMotionGraphics") === "true";

        const admin = supabaseAdmin as any;

        // Verify project ownership
        const { data: project, error: projectError } = await admin
          .from("projects")
          .select("id,user_id,title,topic,duration_minutes,pipeline,visual_style")
          .eq("id", projectId)
          .maybeSingle();

        if (projectError || !project || project.user_id !== userId) {
          return jsonError("Project not found in your account.", 404);
        }

        // Fetch scenes, script, and captions
        const [scenesRes, scriptRes, captionsRes] = await Promise.all([
          admin.from("scenes").select("*").eq("project_id", projectId).order("scene_number"),
          admin
            .from("scripts")
            .select("*")
            .eq("project_id", projectId)
            .order("version", { ascending: false })
            .limit(1)
            .maybeSingle(),
          admin.from("captions").select("*").eq("project_id", projectId).maybeSingle(),
        ]);

        let rawScenes = (scenesRes.data ?? []) as RenderSceneRow[];
        let renderTitle = project.title ?? "Untitled";

        if (shortIndex !== null) {
          const shortPackages = ((project.pipeline as any)?.shorts?.shorts ?? []) as Array<{
            title?: string;
            scenes?: Array<{
              scene_number?: number;
              narration?: string;
              duration_seconds?: number;
              camera_motion?: string;
              image_prompt?: string;
            }>;
          }>;
          const shortPkg = shortPackages[shortIndex];
          if (!shortPkg || !Array.isArray(shortPkg.scenes) || shortPkg.scenes.length === 0) {
            return jsonError(`Short ${shortIndex + 1} does not have generated scenes yet.`, 400);
          }
          renderTitle = shortPkg.title?.trim() || `${renderTitle} — Short ${shortIndex + 1}`;
          const existingImages = rawScenes.filter((r) => Boolean(r.image_url));
          rawScenes = shortPkg.scenes.map((sc, idx) => ({
            id: `short_${shortIndex}_scene_${idx + 1}`,
            scene_number: Number(sc.scene_number) || idx + 1,
            narration: sc.narration ?? "",
            duration_seconds: Math.max(2, Number(sc.duration_seconds) || 5),
            camera: sc.camera_motion ?? (idx % 2 === 0 ? "zoom_in" : "zoom_out"),
            image_prompt: sc.image_prompt ?? null,
            // Reuse matching project scene images as fallback visual frames when available
            image_url: existingImages[idx % Math.max(1, existingImages.length)]?.image_url ?? null,
          }));
        }

        // Extract any custom scene uploads or extra scene numbers from formData
        const customSceneNumbers: number[] = [];
        for (const key of formData.keys()) {
          const match = /^scene_image_(\d+)$/.exec(key);
          if (match && match[1]) {
            const file = formData.get(key) as File | null;
            if (file && typeof file === "object" && file.size > 0) {
              customSceneNumbers.push(parseInt(match[1], 10));
            }
          }
        }
        customSceneNumbers.sort((a, b) => a - b);

        if (rawScenes.length === 0 && customSceneNumbers.length === 0) {
          return jsonError(
            "No scenes found to render. Please upload scene images or generate a storyboard first.",
            400,
          );
        }

        // If no DB scenes exist, synthesize scenes from custom scene image uploads
        if (rawScenes.length === 0) {
          for (const num of customSceneNumbers) {
            const narration = (formData.get(`scene_narration_${num}`) as string) || "";
            const camera = (formData.get(`scene_camera_${num}`) as string) || "zoom_in";
            rawScenes.push({
              id: `custom_scene_${num}`,
              scene_number: num,
              narration,
              duration_seconds: 5,
              camera,
              image_prompt: null,
              image_url: null,
            });
          }
        } else {
          // Merge any extra custom scene slots user added beyond existing DB scenes
          const existingNums = new Set(rawScenes.map((s) => s.scene_number));
          for (const num of customSceneNumbers) {
            if (!existingNums.has(num)) {
              const narration = (formData.get(`scene_narration_${num}`) as string) || "";
              const camera = (formData.get(`scene_camera_${num}`) as string) || "zoom_in";
              rawScenes.push({
                id: `custom_scene_${num}`,
                scene_number: num,
                narration,
                duration_seconds: 5,
                camera,
                image_prompt: null,
                image_url: null,
              });
            }
          }
          rawScenes.sort((a, b) => a.scene_number - b.scene_number);
        }

        // Apply any user-edited narration, duration, or camera overrides from form data
        for (const s of rawScenes) {
          const customNarration = formData.get(`scene_narration_${s.scene_number}`) as
            string | null;
          if (
            customNarration !== null &&
            typeof customNarration === "string" &&
            customNarration.trim()
          ) {
            s.narration = customNarration.trim();
          }
          const customCamera = formData.get(`scene_camera_${s.scene_number}`) as string | null;
          if (customCamera !== null && typeof customCamera === "string" && customCamera.trim()) {
            s.camera = customCamera.trim();
          }
          const customDurationRaw = formData.get(`scene_duration_${s.scene_number}`) as
            string | null;
          if (customDurationRaw !== null && customDurationRaw.trim()) {
            const parsedDur = Number(customDurationRaw);
            if (Number.isFinite(parsedDur) && parsedDur >= 1.5 && parsedDur <= 120) {
              s.duration_seconds = Math.round(parsedDur * 10) / 10;
            }
          }
        }

        let motionGraphics: Record<number, string> | undefined;
        if (aiMotionGraphics && rawScenes.some((scene) => scene.narration?.trim())) {
          const minuteLimit = await admin.rpc("consume_api_rate_limit", {
            _user_id: userId,
            _action: "motion_graphics_generation_minute",
            _limit: 5,
            _window_seconds: 60,
          });
          if (minuteLimit.error) {
            console.error("[render-video] Motion graphics rate limiter is unavailable.");
            return jsonError("AI motion graphics are temporarily unavailable.", 503);
          }
          if (minuteLimit.data !== true) {
            return jsonError("AI motion graphics rate limit reached. Try again shortly.", 429);
          }
          const dayLimit = await admin.rpc("consume_api_rate_limit", {
            _user_id: userId,
            _action: "motion_graphics_generation_day",
            _limit: 50,
            _window_seconds: 86_400,
          });
          if (dayLimit.error) {
            console.error("[render-video] Daily motion graphics rate limiter is unavailable.");
            return jsonError("AI motion graphics are temporarily unavailable.", 503);
          }
          if (dayLimit.data !== true) {
            return jsonError("Your daily AI motion graphics limit has been reached.", 429);
          }

          let usedProvider: { name: string; model: string } | undefined;
          let graphics: { scene_number: number; text: string }[];
          try {
            const result = await callJson<{
              graphics: { scene_number: number; text: string }[];
            }>({
              userId,
              supabase: admin,
              instructions:
                "You are a restrained motion-graphics director for short-form and YouTube videos. Create brief, original on-screen takeaway callouts that reinforce the spoken narration without repeating subtitles word for word. Select only the strongest moments. Use plain words only, no emoji, quotation marks, hashtags, unsupported facts, or calls to action. Keep each cue to 2-6 words and suitable for a clean, premium video.",
              input: JSON.stringify({
                project_title: String(project.title ?? "").slice(0, 180),
                topic: String(project.topic ?? "").slice(0, 400),
                visual_style: String(project.visual_style ?? "").slice(0, 300),
                scenes: rawScenes.slice(0, 40).map((scene) => ({
                  scene_number: Number(scene.scene_number),
                  narration: String(scene.narration ?? "").slice(0, 320),
                  image_description: String(scene.image_prompt ?? "").slice(0, 220),
                })),
                instruction:
                  "Return 1-12 cues for the most meaningful scenes. Every scene_number must match an input scene. Use concise, specific language that expresses the key idea of that scene.",
              }),
              schemaName: "motion_graphics",
              schema: MotionGraphicsSchema,
              effort: "low",
              onProvider: (provider) => {
                usedProvider = provider;
              },
            });
            graphics = result.graphics;
            motionGraphics = createMotionGraphicMap(
              graphics,
              rawScenes.map((scene) => Number(scene.scene_number)),
            );
          } catch (error) {
            return jsonError(
              error instanceof Error ? error.message : "Could not create AI motion graphics.",
              502,
            );
          }
          if (usedProvider) {
            const { error: usageError } = await admin.from("api_usage").insert({
              user_id: userId,
              project_id: projectId,
              kind: "motion_graphics_generation",
              provider: usedProvider.name,
              model: usedProvider.model,
              success: true,
            });
            if (usageError) console.error("[render-video] Could not record graphics usage.");
          }
        }

        // Prepare temporary working directory for this render
        const renderId = `render_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const tempJobDir = path.join(os.tmpdir(), "TimeForGrowthHub", "Renders", renderId);
        const assetsDir = path.join(tempJobDir, "assets");
        await fs.mkdir(assetsDir, { recursive: true });

        // Save voiceover file if uploaded
        let voiceoverPath: string | undefined;
        const voiceoverFile = formData.get("voiceover") as File | null;
        if (voiceoverFile && typeof voiceoverFile === "object" && voiceoverFile.size > 0) {
          const ext = path.extname(voiceoverFile.name) || ".mp3";
          voiceoverPath = path.join(assetsDir, `voiceover${ext}`);
          const buf = Buffer.from(await voiceoverFile.arrayBuffer());
          await fs.writeFile(voiceoverPath, buf);
        }

        // Save background music if uploaded
        let musicPath: string | undefined;
        const musicFile = formData.get("music") as File | null;
        if (musicFile && typeof musicFile === "object" && musicFile.size > 0) {
          const ext = path.extname(musicFile.name) || ".mp3";
          musicPath = path.join(assetsDir, `music${ext}`);
          const buf = Buffer.from(await musicFile.arrayBuffer());
          await fs.writeFile(musicPath, buf);
        }

        // Process Scene Images:
        // Priority 1: User-uploaded custom image from form data
        // Priority 2: Stored Supabase scene image
        let supabaseOrigin = "";
        try {
          supabaseOrigin = new URL(process.env["SUPABASE_URL"] ?? "").origin;
        } catch {
          supabaseOrigin = "";
        }
        for (const s of rawScenes) {
          const sceneNum = s.scene_number;
          const customImageFile = formData.get(`scene_image_${sceneNum}`) as File | null;

          if (customImageFile && typeof customImageFile === "object" && customImageFile.size > 0) {
            if (customImageFile.size > 50 * 1024 * 1024) {
              return jsonError(`Scene ${sceneNum} asset exceeds the 50 MB limit.`, 413);
            }
            const buf = Buffer.from(await customImageFile.arrayBuffer());
            const expectsVideo =
              customImageFile.type.startsWith("video/") || /\.(mp4|mov)$/i.test(customImageFile.name);
            let detected: ReturnType<typeof detectAssetMime>;
            try {
              detected = detectAssetMime(buf, expectsVideo ? { expectedKind: "video" } : undefined);
            } catch {
              return jsonError(`Scene ${sceneNum} upload is not a supported image or MP4 format.`, 415);
            }
            if (!detected.mimeType.startsWith("image/") && !detected.mimeType.startsWith("video/")) {
              return jsonError(`Scene ${sceneNum} upload must be an image or MP4 video.`, 415);
            }
            const targetImagePath = path.join(
              assetsDir,
              `scene-${String(sceneNum).padStart(3, "0")}.${detected.extension}`,
            );
            await fs.writeFile(targetImagePath, buf);
          } else if (s.image_url) {
            const objectPath = resolveOwnedAssetStoragePath(
              s.image_url,
              supabaseOrigin,
              userId,
              projectId,
            );
            if (!objectPath) continue;
            try {
              const { data: fileBlob, error: storageError } = await admin.storage
                .from("generated-assets")
                .download(objectPath);
              if (storageError) throw new Error(storageError.message);
              if (fileBlob) {
                const buf = Buffer.from(await fileBlob.arrayBuffer());
                const expectsVideo = /\.(mp4|mov)$/i.test(objectPath);
                const detected = detectAssetMime(
                  buf,
                  expectsVideo ? { expectedKind: "video" } : undefined,
                );
                if (
                  !detected.mimeType.startsWith("image/") &&
                  !detected.mimeType.startsWith("video/")
                ) {
                  return jsonError(`Stored scene ${sceneNum} asset is not an image or MP4 video.`, 415);
                }
                const targetImagePath = path.join(
                  assetsDir,
                  `scene-${String(sceneNum).padStart(3, "0")}.${detected.extension}`,
                );
                await fs.writeFile(targetImagePath, buf);
              }
            } catch (err) {
              console.warn(
                `[render-video] Could not load project-owned scene ${sceneNum} media:`,
                err,
              );
            }
          }
        }

        let captionSrt = shortIndex === null ? captionsRes.data?.srt : undefined;
        if (voiceoverPath && !captionSrt?.trim()) {
          const { transcribeWithWhisperCpp } = await import("@/lib/rendering/whisper-cpp.server");
          try {
            captionSrt =
              (await transcribeWithWhisperCpp({ audioPath: voiceoverPath, outputDir: tempJobDir }))
                ?.srt ?? captionSrt;
          } catch (error) {
            return jsonError(
              error instanceof Error ? error.message : "Local transcription failed.",
              503,
            );
          }
        }

        // Build canonical bundle
        const bundle: ProjectBundleInput = {
          project: {
            id: project.id,
            title: renderTitle,
            duration_minutes: project.duration_minutes,
            visual_style: project.visual_style,
            pipeline:
              shortIndex !== null
                ? {
                    ...(project.pipeline as Record<string, unknown> | undefined),
                    type: "standalone_short",
                  }
                : (project.pipeline as any),
          },
          script: scriptRes.data ? { body: scriptRes.data.body } : undefined,
          scenes: rawScenes.map((s: any) => ({
            id: s.id,
            scene_number: s.scene_number,
            narration: s.narration,
            duration_seconds: Number(s.duration_seconds) || 5,
            camera: s.camera,
            image_prompt: s.image_prompt,
          })),
          captions: captionSrt ? { srt: captionSrt } : undefined,
        };

        const validFinishes: VisualFinish[] = [
          "standard",
          "minimal_crisp",
          "warm_paper",
          "retro_tv",
          "survival_noir",
        ];
        const visualFinish: VisualFinish = validFinishes.includes(visualFinishRaw as VisualFinish)
          ? (visualFinishRaw as VisualFinish)
          : inferRenderFinish(project.visual_style);

        const timeline = await buildTimelineFromBundle({
          bundle,
          assetsDir,
          outputDir: tempJobDir,
          voiceoverFile: voiceoverPath,
          musicFile: musicPath,
          motionGraphics,
          settingsOverride: {
            aspect_ratio: aspectRatio,
            burn_captions: burnCaptions,
            kinetic_captions: kineticCaptions,
            caption_position: captionPosition,
            caption_style: captionStyle,
            caption_size: captionSize,
            audio_polish: audioPolish,
            music_volume: musicVolume,
            visual_polish: visualPolish,
            visual_finish: visualFinish,
            auto_sfx: autoSfx,
            ai_motion_graphics: aiMotionGraphics,
            quality_preset: qualityPreset,
          },
        });
        timeline.output_filename = `${renderId}.mp4`;

        const jobId = randomUUID();
        const sceneOrigins = new Map<string, string>();
        for (const scene of rawScenes) {
          const timelineSceneId = scene.id || `scene-${scene.scene_number}`;
          const customImage = formData.get(`scene_image_${scene.scene_number}`);
          const origin =
            customImage instanceof File && customImage.size > 0
              ? "user_upload"
              : scene.image_url?.startsWith("storage://generated-assets/")
                ? "existing_private_storage_asset"
                : scene.image_url
                  ? "external_image"
                  : "render_fallback_or_generated";
          sceneOrigins.set(timelineSceneId, origin);
        }

        let manifest: Awaited<ReturnType<typeof createRenderManifest>>;
        try {
          manifest = await createRenderManifest({
            supabase: admin,
            userId,
            jobId,
            timeline,
            sceneOrigins,
          });
        } catch (error) {
          console.error("[render-video] Could not register render inputs.", error);
          return jsonError(
            error instanceof Error ? error.message : "Could not register render inputs.",
            503,
          );
        }

        const { data: queuedJob, error: queueError } = await admin.rpc(
          "queue_render_production_job",
          { _manifest_id: manifest.id, _job_id: jobId },
        );
        if (queueError || !isRecord(queuedJob) || typeof queuedJob["jobId"] !== "string") {
          await admin
            .from("render_manifests")
            .update({ status: "failed" })
            .eq("project_id", projectId)
            .eq("job_id", jobId);
          return jsonError(
            `Could not queue durable rendering: ${queueError?.message ?? "The queue returned an invalid response."}`,
            503,
          );
        }

        try {
          await fs.rm(tempJobDir, { recursive: true, force: true });
        } catch (error) {
          console.warn(
            "[render-video] Temporary staging files could not be removed:",
            error instanceof Error ? error.message : "Unexpected cleanup error.",
          );
        }

        return Response.json({
          ok: true,
          jobId: queuedJob["jobId"],
          status: queuedJob["status"] === "running" ? "rendering" : "queued",
          stageMessage: "Queued for the durable Node/FFmpeg render worker.",
        });
      },
    },
  },
});
