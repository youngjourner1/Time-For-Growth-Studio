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
  createAndRunRenderJob,
  getJobState,
  listRecentJobs,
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
  return Response.json({ error: message }, { status });
}

export const Route = createFileRoute("/api/render-video")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const action = url.searchParams.get("action") || "status";
        const jobId = url.searchParams.get("jobId");
        const projectId = url.searchParams.get("projectId");

        if (action === "list") {
          const allJobs = await listRecentJobs();
          const filtered = projectId ? allJobs.filter((j) => j.projectId === projectId) : allJobs;
          return Response.json({ ok: true, jobs: filtered });
        }

        if (!jobId) {
          return jsonError("jobId is required", 400);
        }

        const job = await getJobState(jobId);
        if (!job) {
          return jsonError("Job not found", 404);
        }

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
        const authorization = request.headers.get("authorization") ?? "";
        const match = /^Bearer ([^\s,]+)$/.exec(authorization);
        const token = match?.[1];
        if (!token) {
          return jsonError("Authentication token is required.", 401);
        }

        const supabaseUrl = process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"];
        const publishableKey =
          process.env["SUPABASE_PUBLISHABLE_KEY"] || process.env["VITE_SUPABASE_PUBLISHABLE_KEY"];
        if (!supabaseUrl || !publishableKey) {
          return jsonError("Supabase is not configured on the server.", 503);
        }

        const authClient = createClient<Database>(supabaseUrl, publishableKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });

        const { data: userData, error: userError } = await authClient.auth.getUser(token);
        const userId = userData?.user?.id;
        if (userError || typeof userId !== "string") {
          return jsonError("Session is invalid or expired. Please sign in again.", 401);
        }

        if (action === "cancel") {
          const jobId = url.searchParams.get("jobId");
          if (!jobId) return jsonError("jobId is required to cancel a render.", 400);
          const existingJob = await getJobState(jobId);
          if (!existingJob) return jsonError("Job not found.", 404);
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { data: ownedProject } = await (supabaseAdmin as any)
            .from("projects")
            .select("id")
            .eq("id", existingJob.projectId)
            .eq("user_id", userId)
            .maybeSingle();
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

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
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
              return jsonError(`Scene ${sceneNum} image exceeds the 50 MB limit.`, 413);
            }
            const buf = Buffer.from(await customImageFile.arrayBuffer());
            let detected: ReturnType<typeof detectAssetMime>;
            try {
              detected = detectAssetMime(buf);
            } catch {
              return jsonError(`Scene ${sceneNum} upload is not a supported image format.`, 415);
            }
            if (!detected.mimeType.startsWith("image/")) {
              return jsonError(`Scene ${sceneNum} upload must be an image.`, 415);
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
                const detected = detectAssetMime(buf);
                if (!detected.mimeType.startsWith("image/")) {
                  return jsonError(`Stored scene ${sceneNum} asset is not an image.`, 415);
                }
                const targetImagePath = path.join(
                  assetsDir,
                  `scene-${String(sceneNum).padStart(3, "0")}.${detected.extension}`,
                );
                await fs.writeFile(targetImagePath, buf);
              }
            } catch (err) {
              console.warn(
                `[render-video] Could not load project-owned scene ${sceneNum} image:`,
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

        const jobId = `job_${randomUUID()}`;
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

        try {
          await createRenderManifest({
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

        let job;
        try {
          job = await createAndRunRenderJob({ timeline, jobId });
        } catch (error) {
          await admin
            .from("render_manifests")
            .update({ status: "failed" })
            .eq("project_id", projectId)
            .eq("job_id", jobId);
          return jsonError(
            error instanceof Error ? error.message : "Could not start the render job.",
            500,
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
          jobId: job.id,
          status: job.status,
          stageMessage: job.stageMessage,
        });
      },
    },
  },
});
