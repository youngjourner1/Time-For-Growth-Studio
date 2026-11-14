import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import type { Database } from "@/integrations/supabase/types";
import { buildTimelineFromBundle, type ProjectBundleInput } from "@/lib/rendering/importer";
import { createAndRunRenderJob, getJobState, listRecentJobs } from "@/lib/rendering/worker";
import type { AspectRatio } from "@/lib/rendering/timeline";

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
          const filtered = projectId
            ? allJobs.filter((j) => j.projectId === projectId)
            : allJobs;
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
        const authorization = request.headers.get("authorization") ?? "";
        const match = /^Bearer ([^\s,]+)$/.exec(authorization);
        const token = match?.[1];
        if (!token) {
          return jsonError("Authentication token is required.", 401);
        }

        const supabaseUrl = process.env["SUPABASE_URL"];
        const publishableKey = process.env["SUPABASE_PUBLISHABLE_KEY"];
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

        const aspectRatio = (formData.get("aspectRatio") as AspectRatio) || "16:9";
        const burnCaptions = formData.get("burnCaptions") !== "false";
        const qualityPreset = (formData.get("qualityPreset") as string) || "fast";

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const admin = supabaseAdmin as any;

        // Verify project ownership
        const { data: project, error: projectError } = await admin
          .from("projects")
          .select("id,user_id,title,topic,duration_minutes,pipeline")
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

        const rawScenes = scenesRes.data ?? [];
        if (rawScenes.length === 0) {
          return jsonError("Project does not have any storyboard scenes to render.", 400);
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
        for (const s of rawScenes) {
          const sceneNum = s.scene_number;
          const customImageFile = formData.get(`scene_image_${sceneNum}`) as File | null;
          const targetImagePath = path.join(assetsDir, `scene-${String(sceneNum).padStart(3, "0")}.png`);

          if (customImageFile && typeof customImageFile === "object" && customImageFile.size > 0) {
            const buf = Buffer.from(await customImageFile.arrayBuffer());
            await fs.writeFile(targetImagePath, buf);
          } else if (s.image_url) {
            // Attempt to fetch from Supabase Storage
            try {
              let storageRef = s.image_url;
              if (storageRef.startsWith("storage://generated-assets/")) {
                const objectPath = storageRef.slice("storage://generated-assets/".length);
                const { data: fileBlob } = await admin.storage
                  .from("generated-assets")
                  .download(objectPath);
                if (fileBlob) {
                  const buf = Buffer.from(await fileBlob.arrayBuffer());
                  await fs.writeFile(targetImagePath, buf);
                }
              } else if (storageRef.startsWith("http://") || storageRef.startsWith("https://")) {
                const resp = await fetch(storageRef);
                if (resp.ok) {
                  const buf = Buffer.from(await resp.arrayBuffer());
                  await fs.writeFile(targetImagePath, buf);
                }
              }
            } catch (err) {
              console.warn(`[render-video] Could not download scene ${sceneNum} image:`, err);
            }
          }
        }

        // Build canonical bundle
        const bundle: ProjectBundleInput = {
          project: {
            id: project.id,
            title: project.title ?? "Untitled",
            duration_minutes: project.duration_minutes,
            pipeline: project.pipeline as any,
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
          captions: captionsRes.data ? { srt: captionsRes.data.srt } : undefined,
        };

        const timeline = await buildTimelineFromBundle({
          bundle,
          assetsDir,
          outputDir: tempJobDir,
          voiceoverFile: voiceoverPath,
          musicFile: musicPath,
          settingsOverride: {
            aspect_ratio: aspectRatio,
            burn_captions: burnCaptions,
            quality_preset: qualityPreset as any,
          },
        });

        // Launch render job in background
        const job = await createAndRunRenderJob({ timeline });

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
