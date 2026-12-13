import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import {
  type Timeline,
  type TimelineScene,
  type RenderSettings,
  createDefaultSettings,
  validateTimeline,
} from "./timeline";
import { probeAudio, alignScenesToVoiceover } from "./audio";
import { inferRenderFinish } from "../visual-styles";
import { createDefaultMotionGraphicText } from "./motion-graphics";
import {
  buildSceneCaptionChunks,
  parseSubtitleCues,
  splitNarrationIntoCaptionChunks,
} from "../subtitles";
import { inferAnimationPreset } from "./animation-spec";

export { splitNarrationIntoCaptionChunks, parseSubtitleCues as parseSrt };

export type ProjectBundleInput = {
  project: {
    id: string;
    title: string;
    duration_minutes?: number | undefined;
    visual_style?: string | null | undefined;
    pipeline?: Record<string, unknown> | undefined;
  };
  script?: { body?: string } | undefined;
  scenes: {
    id?: string | undefined;
    scene_number: number;
    narration?: string | null | undefined;
    duration_seconds?: number | null | undefined;
    image_url?: string | null | undefined;
    image_prompt?: string | null | undefined;
    camera?: string | null | undefined;
    visual_goal?: string | null | undefined;
    character_action?: string | null | undefined;
    start_seconds?: number | null | undefined;
    end_seconds?: number | null | undefined;
  }[];
  captions?: { srt?: string | null } | undefined;
};

/**
 * Computes SHA-256 hash of a file for incremental render caching.
 */
export async function getFileHash(filePath: string): Promise<string> {
  try {
    const buffer = await fs.readFile(filePath);
    return crypto.createHash("sha256").update(buffer).digest("hex");
  } catch {
    return "";
  }
}

/**
 * Builds a canonical Timeline object from a Time For Growth project bundle
 * and local assets folder.
 */
export async function buildTimelineFromBundle({
  bundle,
  assetsDir,
  outputDir,
  voiceoverFile,
  musicFile,
  motionGraphics,
  settingsOverride,
}: {
  bundle: ProjectBundleInput;
  assetsDir: string;
  outputDir: string;
  voiceoverFile?: string | undefined;
  musicFile?: string | undefined;
  motionGraphics?: Record<number, string> | undefined;
  settingsOverride?: Partial<RenderSettings> | undefined;
}): Promise<Timeline> {
  const project = bundle.project;
  const isShort = (project.pipeline as any)?.type === "standalone_short";
  const defaultSettings = createDefaultSettings(isShort ? "9:16" : "16:9");
  const inferredFinish = inferRenderFinish(project.visual_style);
  const settings: RenderSettings = {
    ...defaultSettings,
    visual_finish: inferredFinish,
    ...(settingsOverride ?? {}),
  };

  let totalDuration = 0;
  let voiceoverDuration: number | null = null;

  if (voiceoverFile) {
    try {
      const probe = await probeAudio(voiceoverFile);
      if (probe.duration > 0) {
        voiceoverDuration = probe.duration;
      }
    } catch (e) {
      console.warn("Could not probe voiceover audio duration:", e);
    }
  }

  // Raw scenes from bundle
  const rawScenes = [...bundle.scenes].sort((a, b) => a.scene_number - b.scene_number);

  let timedScenes: {
    scene_number: number;
    narration: string;
    start_seconds: number;
    end_seconds: number;
    duration_seconds: number;
  }[];

  if (voiceoverDuration && voiceoverDuration > 0) {
    // Ground truth is voiceover duration!
    timedScenes = alignScenesToVoiceover(
      rawScenes.map((s) => ({
        scene_number: s.scene_number,
        narration: s.narration ?? "",
        duration_seconds: Number(s.duration_seconds) || 5,
      })),
      voiceoverDuration,
    );
    totalDuration = voiceoverDuration;
  } else {
    // Fall back to estimated scene timing
    let cursor = 0;
    timedScenes = rawScenes.map((s) => {
      const dur = Math.max(2, Number(s.duration_seconds) || 5);
      const start = cursor;
      const end = cursor + dur;
      cursor = end;
      return {
        scene_number: s.scene_number,
        narration: s.narration ?? "",
        start_seconds: start,
        end_seconds: end,
        duration_seconds: dur,
      };
    });
    totalDuration = cursor;
  }

  // Parse captions if available (supports both SRT and WebVTT cues)
  const parsedCaptions = bundle.captions?.srt ? parseSubtitleCues(bundle.captions.srt) : [];

  // Match scenes with local image files
  const scenes: TimelineScene[] = [];
  for (let i = 0; i < timedScenes.length; i++) {
    const ts = timedScenes[i]!;
    const rawScene = rawScenes[i]!;
    const sceneNum = ts.scene_number;

    // Look for scene video clip or image in assetsDir
    const possibleFilenames = [
      `scene-${String(sceneNum).padStart(3, "0")}.mp4`,
      `scene-${String(sceneNum).padStart(3, "0")}.mov`,
      `scene-${String(sceneNum).padStart(3, "0")}.png`,
      `scene-${String(sceneNum).padStart(3, "0")}.jpg`,
      `scene-${String(sceneNum).padStart(3, "0")}.webp`,
      `scene-${sceneNum}.mp4`,
      `scene-${sceneNum}.mov`,
      `scene-${sceneNum}.png`,
      `scene-${sceneNum}.jpg`,
      `scene-${sceneNum}.webp`,
    ];

    let matchedImage = "";
    for (const fn of possibleFilenames) {
      const p = path.join(assetsDir, fn);
      try {
        await fs.access(p);
        matchedImage = p;
        break;
      } catch {
        // Continue search
      }
    }

    if (!matchedImage) {
      // Generate a solid fallback image so FFmpeg always has a valid input
      const placeholderPath = path.join(
        assetsDir,
        `scene-${String(sceneNum).padStart(3, "0")}.png`,
      );
      try {
        const { execFile } = await import("node:child_process");
        const { promisify } = await import("node:util");
        const execFileAsync = promisify(execFile);
        const w = settings.width || 1920;
        const h = settings.height || 1080;
        await execFileAsync("ffmpeg", [
          "-y",
          "-f",
          "lavfi",
          "-i",
          `color=c=0x181a24:s=${w}x${h}:d=1`,
          "-vframes",
          "1",
          placeholderPath,
        ]);
        matchedImage = placeholderPath;
      } catch (err) {
        console.warn(`Could not generate fallback image for scene ${sceneNum}:`, err);
      }
    }

    // Determine camera motion from raw scene or alternate
    const cameraRaw = (rawScene.camera ?? "").toLowerCase();
    let cameraMotion: TimelineScene["camera_motion"] = "zoom_in";
    if (cameraRaw.includes("out")) cameraMotion = "zoom_out";
    else if (cameraRaw.includes("left")) cameraMotion = "pan_left";
    else if (cameraRaw.includes("right")) cameraMotion = "pan_right";
    else if (cameraRaw.includes("up")) cameraMotion = "pan_up";
    else if (cameraRaw.includes("down")) cameraMotion = "pan_down";
    else if (cameraRaw.includes("static")) cameraMotion = "static";
    else if (i % 2 === 1) cameraMotion = "zoom_out";

    // Caption for this scene: use overlapping time-coded voiceover cues when present
    const matchingCaptions = parsedCaptions.filter(
      (c) =>
        (c.end > ts.start_seconds + 0.05 && c.start < ts.end_seconds - 0.05) ||
        c.index === sceneNum,
    );
    const captionText =
      matchingCaptions
        .map((c) => c.text)
        .join(" ")
        .trim() || ts.narration;
    const captionWords = captionText
      ? buildSceneCaptionChunks(
          parsedCaptions,
          ts.start_seconds,
          ts.end_seconds,
          captionText,
          ts.duration_seconds,
          isShort ? 3 : 5,
        )
      : undefined;

    const assetHash = matchedImage ? await getFileHash(matchedImage) : "";

    const motionGraphicText =
      motionGraphics?.[sceneNum] ??
      createDefaultMotionGraphicText(
        rawScene.visual_goal ?? rawScene.character_action ?? rawScene.narration,
      );
    scenes.push({
      id: rawScene.id || `scene-${sceneNum}`,
      scene_number: sceneNum,
      duration_seconds: ts.duration_seconds,
      start_seconds: ts.start_seconds,
      end_seconds: ts.end_seconds,
      narration: ts.narration,
      image_path: matchedImage,
      image_prompt: rawScene.image_prompt ?? undefined,
      camera_motion: cameraMotion,
      transition: i === 0 ? "cut" : "crossfade",
      transition_duration_seconds: 0.5,
      caption_text: captionText,
      caption_words: captionWords,
      motion_graphic_text: motionGraphicText,
      asset_hash: assetHash,
      animation_spec: {
        engine: motionGraphicText ? "motion_graphics" : "image_motion",
        preset: inferAnimationPreset(
          `${rawScene.visual_goal ?? ""} ${rawScene.character_action ?? ""} ${rawScene.camera ?? ""}`,
        ),
        duration_seconds: ts.duration_seconds,
        aspect_ratio: settings.aspect_ratio,
        assets: [{ role: "scene_image", required: true, rights_status: "unknown" }],
        text_layers: motionGraphicText
          ? [
              {
                text: motionGraphicText,
                start_seconds: 0,
                end_seconds: Math.min(4.5, ts.duration_seconds),
              },
            ]
          : [],
        camera: { motion: cameraMotion, zoom_factor: 1.15 },
        narration_timing: { start_seconds: 0, end_seconds: ts.duration_seconds },
        transition: { type: i === 0 ? "cut" : "crossfade", duration_seconds: 0.5 },
        fallback_preset: "photo_reveal",
        qc_rules: ["asset_present", "text_within_safe_area", "fixed_frame_rate", "rights_approved"],
      },
    });
  }

  const audioTracks: Timeline["audio_tracks"] = [];
  if (voiceoverFile) {
    audioTracks.push({
      id: "voiceover",
      type: "voiceover",
      file_path: voiceoverFile,
      volume: 1.0,
      start_time_seconds: 0,
      duration_seconds: voiceoverDuration ?? totalDuration,
      fade_in_seconds: 0,
      fade_out_seconds: 0.5,
    });
  }

  if (musicFile) {
    audioTracks.push({
      id: "background-music",
      type: "music",
      file_path: musicFile,
      volume: settings.music_volume ?? 0.12,
      ducking_factor: 0.08,
      start_time_seconds: 0,
      duration_seconds: totalDuration,
      fade_in_seconds: 1.0,
      fade_out_seconds: 2.0,
    });
  }

  const timelineRaw = {
    schema_version: "1.0.0" as const,
    project_id: project.id,
    project_title: project.title,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    target_duration_seconds: totalDuration,
    settings,
    scenes,
    audio_tracks: audioTracks,
    output_directory: outputDir,
    output_filename: "final_video.mp4",
  };

  const validation = validateTimeline(timelineRaw);
  if (!validation.success) {
    throw new Error(`Failed to build valid timeline: ${validation.errors.join("; ")}`);
  }

  return validation.data;
}
