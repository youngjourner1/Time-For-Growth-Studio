import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import {
  type Timeline,
  type TimelineScene,
  type RenderSettings,
  type CaptionWord,
  createDefaultSettings,
  validateTimeline,
} from "./timeline";
import { probeAudio, alignScenesToVoiceover } from "./audio";
import { inferRenderFinish } from "../visual-styles";
import { createDefaultMotionGraphicText } from "./motion-graphics";

/**
 * Splits a scene's narration into crisp 3-5 word kinetic caption chunks
 * spaced proportionally over the scene's local duration (0 .. durationSeconds).
 */
export function splitNarrationIntoCaptionChunks(
  text: string,
  durationSeconds: number,
  maxWordsPerChunk = 4,
): CaptionWord[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (!words.length || durationSeconds <= 0) return [];

  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += maxWordsPerChunk) {
    chunks.push(words.slice(i, i + maxWordsPerChunk).join(" "));
  }

  const totalChars = chunks.reduce((sum, c) => sum + Math.max(4, c.length), 0);
  let cursor = 0;
  return chunks.map((chunk, idx) => {
    const share = Math.max(4, chunk.length) / totalChars;
    const isLast = idx === chunks.length - 1;
    const len = isLast ? Math.max(0.2, durationSeconds - cursor) : Math.max(0.35, durationSeconds * share);
    const start = Math.round(cursor * 100) / 100;
    const end = isLast ? Math.round(durationSeconds * 100) / 100 : Math.round((cursor + len) * 100) / 100;
    cursor = end;
    return { word: chunk, start, end };
  });
}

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
 * Parse an SRT string into an array of caption blocks
 */
export function parseSrt(srtContent: string): { index: number; start: number; end: number; text: string }[] {
  const blocks = srtContent.trim().split(/\r?\n\r?\n/);
  const results: { index: number; start: number; end: number; text: string }[] = [];

  for (const block of blocks) {
    const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) continue;

    const index = parseInt(lines[0]!, 10) || results.length + 1;
    const timeLine = lines[1]!;
    const timeMatch = timeLine.match(/(\d{2}):(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2})[,.](\d{3})/);

    if (timeMatch) {
      const start =
        parseInt(timeMatch[1]!, 10) * 3600 +
        parseInt(timeMatch[2]!, 10) * 60 +
        parseInt(timeMatch[3]!, 10) +
        parseInt(timeMatch[4]!, 10) / 1000;

      const end =
        parseInt(timeMatch[5]!, 10) * 3600 +
        parseInt(timeMatch[6]!, 10) * 60 +
        parseInt(timeMatch[7]!, 10) +
        parseInt(timeMatch[8]!, 10) / 1000;

      const text = lines.slice(2).join(" ");
      results.push({ index, start, end, text });
    }
  }

  return results;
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

  let timedScenes: { scene_number: number; narration: string; start_seconds: number; end_seconds: number; duration_seconds: number }[];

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

  // Parse captions if available
  const parsedCaptions = bundle.captions?.srt ? parseSrt(bundle.captions.srt) : [];

  // Match scenes with local image files
  const scenes: TimelineScene[] = [];
  for (let i = 0; i < timedScenes.length; i++) {
    const ts = timedScenes[i]!;
    const rawScene = rawScenes[i]!;
    const sceneNum = ts.scene_number;

    // Look for scene image in assetsDir
    const possibleFilenames = [
      `scene-${String(sceneNum).padStart(3, "0")}.png`,
      `scene-${String(sceneNum).padStart(3, "0")}.jpg`,
      `scene-${String(sceneNum).padStart(3, "0")}.webp`,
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
      const placeholderPath = path.join(assetsDir, `scene-${String(sceneNum).padStart(3, "0")}.png`);
      try {
        const { execFile } = await import("node:child_process");
        const { promisify } = await import("node:util");
        const execFileAsync = promisify(execFile);
        const w = settings.width || 1920;
        const h = settings.height || 1080;
        await execFileAsync("ffmpeg", [
          "-y",
          "-f", "lavfi",
          "-i", `color=c=0x181a24:s=${w}x${h}:d=1`,
          "-vframes", "1",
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

    // Caption for this scene
    const matchingCaption = parsedCaptions.find(
      (c) => (c.start >= ts.start_seconds && c.start < ts.end_seconds) || c.index === sceneNum,
    );
    const captionText = matchingCaption?.text || ts.narration;
    const captionWords = captionText
      ? splitNarrationIntoCaptionChunks(captionText, ts.duration_seconds, isShort ? 3 : 5)
      : undefined;

    const assetHash = matchedImage ? await getFileHash(matchedImage) : "";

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
      motion_graphic_text:
        motionGraphics?.[sceneNum] ??
        createDefaultMotionGraphicText(
          rawScene.visual_goal ?? rawScene.character_action ?? rawScene.narration,
        ),
      asset_hash: assetHash,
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
      volume: 0.12,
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
