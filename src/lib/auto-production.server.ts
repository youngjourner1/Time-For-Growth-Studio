import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { CoreCtx } from "@/lib/pipeline.functions";
import { generateVoiceover } from "@/lib/voiceover.server";
import {
  nextAutoHandoffPhase,
  readAutoRenderChannelConfig,
  type AutoHandoffPhase,
} from "@/lib/auto-production-config";
import { buildTimelineFromBundle, type ProjectBundleInput } from "@/lib/rendering/importer";
import { createRenderManifest } from "@/lib/publishing/phase1.server";
import { resolveOwnedAssetStoragePath } from "@/lib/rendering/asset-path";
import { inferRenderFinish } from "@/lib/visual-styles";
import { generateProjectImageAsset } from "@/lib/image-generation.server";

export { readAutoRenderChannelConfig };

const BUCKET = "generated-assets";

/**
 * When a channel enables `auto_voiceover_render`, synthesizes a free Edge-TTS
 * voiceover after editorial QC passes and queues a durable FFmpeg render job.
 */
export async function isAutoRenderEnabled(ctx: CoreCtx, projectId: string): Promise<boolean> {
  const { data: project } = await ctx.supabase
    .from("projects")
    .select("channel_id,status")
    .eq("id", projectId)
    .maybeSingle();
  if (!project?.channel_id || project.status === "needs_attention") return false;
  const { data: channel } = await ctx.supabase
    .from("channels")
    .select("dna")
    .eq("id", project.channel_id)
    .maybeSingle();
  return readAutoRenderChannelConfig(channel?.dna).enabled;
}

/**
 * Advances one slice of the post-QC handoff so a single 45-second tick
 * does not also synthesize voice, generate every scene image, and queue the render.
 */
export async function stepAutoHandoff(
  ctx: CoreCtx,
  projectId: string,
  phase: AutoHandoffPhase,
): Promise<{ nextPhase: "images" | "queue" | "done"; note: string }> {
  const maxImages = phase === "images" ? 2 : 0;
  const queueRender = phase === "queue";
  const result = await queueAutoVoiceoverAndRenderIfEnabled(ctx, projectId, {
    maxImages,
    queueRender,
  });
  const nextPhase = nextAutoHandoffPhase(phase, result.imagesRemaining, result.skipped);
  if (phase === "queue" && !result.skipped && !result.queuedRenderJobId) {
    throw new Error(result.note ?? "Auto render could not queue a durable FFmpeg job.");
  }
  return {
    nextPhase,
    note:
      result.note ??
      (nextPhase === "images"
        ? "Voiceover ready. Scene images continue on the next tick."
        : nextPhase === "queue"
          ? "Scene images ready. The render queues on the next tick."
          : "Durable FFmpeg render queued."),
  };
}

export async function queueAutoVoiceoverAndRenderIfEnabled(
  ctx: CoreCtx,
  projectId: string,
  options?: { maxImages?: number; queueRender?: boolean },
): Promise<{
  queuedRenderJobId: string | null;
  note: string | null;
  imagesRemaining: number;
  skipped: boolean;
}> {
  const { data: project, error: projectError } = await ctx.supabase
    .from("projects")
    .select("id,user_id,channel_id,title,duration_minutes,visual_style,pipeline,status")
    .eq("id", projectId)
    .maybeSingle();
  const maxImages = options?.maxImages ?? 12;
  const queueRender = options?.queueRender ?? true;
  const idle = { queuedRenderJobId: null, imagesRemaining: 0, skipped: true };
  if (projectError || !project || !project.channel_id) {
    return {
      ...idle,
      note: "Final quality check finished. Render was not queued because this project has no channel.",
    };
  }
  if (project.status === "needs_attention") {
    return { ...idle, note: null };
  }

  const { data: channel, error: channelError } = await ctx.supabase
    .from("channels")
    .select("dna")
    .eq("id", project.channel_id)
    .maybeSingle();
  if (channelError || !channel) return { ...idle, note: null };

  const config = readAutoRenderChannelConfig(channel.dna);
  if (!config.enabled) {
    return {
      ...idle,
      note: "Final quality check finished. Render was not queued because auto voiceover and render is off for this channel.",
    };
  }

  // Do not duplicate an existing active or completed render job for this project
  const { data: existingRender } = await ctx.supabase
    .from("production_jobs")
    .select("id,status")
    .eq("project_id", projectId)
    .eq("job_type", "render")
    .in("status", ["queued", "running", "retry_wait", "succeeded"])
    .limit(1)
    .maybeSingle();
  if (existingRender) {
    return {
      queuedRenderJobId: existingRender.id,
      note: "Durable FFmpeg render is already queued.",
      imagesRemaining: 0,
      skipped: true,
    };
  }

  // Step 1: Ensure a completed voiceover exists (Edge-TTS is 100% free & syncs captions)
  const { data: existingVoiceover } = await ctx.supabase
    .from("voiceovers")
    .select("id,audio_url,status")
    .eq("project_id", projectId)
    .eq("status", "COMPLETED")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!existingVoiceover?.audio_url) {
    await generateVoiceover(ctx, projectId, config.voice, `auto-qc-${projectId}`);
  }
  if (!queueRender && maxImages === 0) {
    return {
      queuedRenderJobId: null,
      note: "Voiceover ready. Scene images continue on the next tick.",
      imagesRemaining: 0,
      skipped: false,
    };
  }

  const isShort =
    project.pipeline &&
    typeof project.pipeline === "object" &&
    !Array.isArray(project.pipeline) &&
    (project.pipeline as Record<string, unknown>)["type"] === "standalone_short";

  // Step 2: Best-effort automatic scene image generation when an image provider key is configured
  const { data: initialScenes } = await ctx.supabase
    .from("scenes")
    .select("id,scene_number,image_url")
    .eq("project_id", projectId)
    .order("scene_number");

  let generatedImagesCount = 0;
  const scenesMissingImages = (initialScenes ?? []).filter((s) => !s.image_url);
  const missingImageScenes = scenesMissingImages.slice(0, maxImages);
  if (missingImageScenes.length > 0) {
    for (const s of missingImageScenes) {
      try {
        await generateProjectImageAsset({
          admin: ctx.supabase,
          userId: ctx.userId,
          projectId,
          sceneId: s.id,
          target: "scene",
          aspectRatio: isShort ? "9:16" : "16:9",
        });
        generatedImagesCount++;
      } catch (imgErr) {
        console.warn(
          `[auto-production] Skipping auto scene image for scene ${s.scene_number}:`,
          imgErr instanceof Error ? imgErr.message : "Image generation unavailable.",
        );
        break; // Stop batch cleanly if provider key is missing or quota is exhausted
      }
    }
  }
  const imageAttemptFailed = missingImageScenes.length > 0 && generatedImagesCount === 0;
  const imagesRemaining = imageAttemptFailed
    ? 0
    : Math.max(0, scenesMissingImages.length - generatedImagesCount);
  if (!queueRender) {
    return {
      queuedRenderJobId: null,
      note: imageAttemptFailed
        ? "Auto render: scene images were skipped because image generation failed. The render queues on the next tick."
        : imagesRemaining > 0
          ? `Auto render: added ${generatedImagesCount} scene image${generatedImagesCount === 1 ? "" : "s"}. ${imagesRemaining} remaining.`
          : "Scene images ready. The render queues on the next tick.",
      imagesRemaining,
      skipped: false,
    };
  }

  // Step 3: Gather project bundle & private assets to register an immutable render manifest
  const [scenesRes, scriptRes, captionsRes, voiceoverRes] = await Promise.all([
    ctx.supabase.from("scenes").select("*").eq("project_id", projectId).order("scene_number"),
    ctx.supabase
      .from("scripts")
      .select("body")
      .eq("project_id", projectId)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle(),
    ctx.supabase.from("captions").select("srt").eq("project_id", projectId).maybeSingle(),
    ctx.supabase
      .from("voiceovers")
      .select("audio_url")
      .eq("project_id", projectId)
      .eq("status", "COMPLETED")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  const scenes = scenesRes.data ?? [];
  if (scenes.length === 0) {
    return {
      queuedRenderJobId: null,
      note: "Auto render could not queue a video because the project has no scenes.",
      imagesRemaining: 0,
      skipped: false,
    };
  }

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "tfg-auto-render-"));
  const assetsDir = path.join(tempDir, "assets");
  await fs.mkdir(assetsDir, { recursive: true });

  const supabaseUrl = process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"] || "";
  const storageOrigin = supabaseUrl ? new URL(supabaseUrl).origin : "";

  try {
    let voiceoverPath: string | undefined;
    const voiceRef = voiceoverRes.data?.audio_url;
    if (typeof voiceRef === "string" && storageOrigin) {
      const voiceObjectPath = resolveOwnedAssetStoragePath(
        voiceRef,
        storageOrigin,
        ctx.userId,
        projectId,
      );
      if (voiceObjectPath) {
        const { data: blob } = await ctx.supabase.storage.from(BUCKET).download(voiceObjectPath);
        if (blob) {
          const ext = path.extname(voiceObjectPath) || ".mp3";
          voiceoverPath = path.join(assetsDir, `voiceover${ext}`);
          await fs.writeFile(voiceoverPath, Buffer.from(await blob.arrayBuffer()));
        }
      }
    }

    const sceneOrigins = new Map<string, string>();
    for (const s of scenes) {
      let loaded = false;
      if (typeof s.image_url === "string" && storageOrigin) {
        const imgObjectPath = resolveOwnedAssetStoragePath(
          s.image_url,
          storageOrigin,
          ctx.userId,
          projectId,
        );
        if (imgObjectPath) {
          const { data: blob } = await ctx.supabase.storage.from(BUCKET).download(imgObjectPath);
          if (blob) {
            const ext = path.extname(imgObjectPath).toLowerCase() || ".png";
            const targetScenePath = path.join(
              assetsDir,
              `scene-${String(s.scene_number).padStart(3, "0")}${ext}`,
            );
            await fs.writeFile(targetScenePath, Buffer.from(await blob.arrayBuffer()));
            loaded = true;
          }
        }
      }
      sceneOrigins.set(
        s.id || `scene-${s.scene_number}`,
        loaded ? "existing_private_storage_asset" : "render_fallback_or_generated",
      );
    }

    const bundle: ProjectBundleInput = {
      project: {
        id: project.id,
        title: project.title ?? "Untitled",
        duration_minutes: project.duration_minutes ?? undefined,
        visual_style: project.visual_style,
        pipeline:
          project.pipeline && typeof project.pipeline === "object" && !Array.isArray(project.pipeline)
            ? (project.pipeline as Record<string, unknown>)
            : undefined,
      },
      script: scriptRes.data ? { body: scriptRes.data.body } : undefined,
      scenes: scenes.map((s) => ({
        id: s.id,
        scene_number: s.scene_number,
        narration: s.narration,
        duration_seconds: Number(s.duration_seconds) || 5,
        camera: s.camera,
        image_prompt: s.image_prompt,
      })),
      captions: captionsRes.data ? { srt: captionsRes.data.srt } : undefined,
    };

    const jobId = randomUUID();
    const timeline = await buildTimelineFromBundle({
      bundle,
      assetsDir,
      outputDir: tempDir,
      voiceoverFile: voiceoverPath,
      settingsOverride: {
        aspect_ratio: isShort ? "9:16" : "16:9",
        burn_captions: true,
        kinetic_captions: true,
        audio_polish: true,
        visual_polish: true,
        visual_finish: inferRenderFinish(project.visual_style),
        quality_preset: "fast",
      },
    });
    timeline.output_filename = `auto_${jobId.slice(0, 8)}.mp4`;

    const manifest = await createRenderManifest({
      supabase: ctx.supabase,
      userId: ctx.userId,
      jobId,
      timeline,
      sceneOrigins,
    });

    const { data: queuedJob, error: queueError } = await ctx.supabase.rpc(
      "queue_render_production_job",
      {
        _manifest_id: manifest.id,
        _job_id: jobId,
      },
    );
    if (queueError) {
      throw new Error(`Could not queue auto-render job: ${queueError.message}`);
    }
    const queuedId =
      queuedJob &&
      typeof queuedJob === "object" &&
      !Array.isArray(queuedJob) &&
      typeof (queuedJob as Record<string, unknown>)["jobId"] === "string"
        ? ((queuedJob as Record<string, unknown>)["jobId"] as string)
        : jobId;

    return {
      queuedRenderJobId: queuedId,
      imagesRemaining: 0,
      skipped: false,
      note:
        generatedImagesCount > 0
          ? `QC passed · Generated ${generatedImagesCount} scene visuals, Edge-TTS voiceover & queued durable render`
          : "QC passed · Edge-TTS voiceover & durable FFmpeg render queued",
    };
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}
