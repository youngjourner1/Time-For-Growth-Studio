import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import type { Timeline, TimelineScene } from "./timeline";
import { mixAudioTracks } from "./audio";

const execFileAsync = promisify(execFile);

export type RenderProgressCallback = (progress: {
  stage: "preparing" | "rendering_scenes" | "mixing_audio" | "concatenating" | "validating" | "completed";
  currentScene?: number;
  totalScenes?: number;
  percent: number;
  message: string;
}) => void;

/**
 * Computes a unique cache hash for a scene based on its parameters.
 */
export function getSceneCacheKey(scene: TimelineScene, width: number, height: number, fps: number): string {
  const payload = {
    image_hash: scene.asset_hash || scene.image_path,
    duration: scene.duration_seconds,
    camera_motion: scene.camera_motion,
    caption: scene.caption_text,
    width,
    height,
    fps,
  };
  return crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 16);
}

/**
 * Escape text for FFmpeg drawtext filter
 */
function escapeDrawText(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'")
    .replace(/:/g, "\\:")
    .replace(/%/g, "\\%")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]");
}

/**
 * Render an individual scene into an intermediate video chunk.
 * If cached, reuses the existing chunk!
 */
export async function renderSceneChunk({
  scene,
  width,
  height,
  fps,
  cacheDir,
  burnCaptions,
}: {
  scene: TimelineScene;
  width: number;
  height: number;
  fps: number;
  cacheDir: string;
  burnCaptions: boolean;
}): Promise<string> {
  await fs.mkdir(cacheDir, { recursive: true });
  const cacheKey = getSceneCacheKey(scene, width, height, fps);
  const chunkPath = path.join(cacheDir, `chunk_${cacheKey}.mp4`);

  // Check cache
  try {
    const stat = await fs.stat(chunkPath);
    if (stat.size > 1000) {
      return chunkPath; // Cached successfully!
    }
  } catch {
    // Needs rendering
  }

  const duration = scene.duration_seconds;
  const totalFrames = Math.max(1, Math.round(duration * fps));

  // Determine video filter for camera motion
  let motionFilter = "";
  if (scene.camera_motion === "zoom_in") {
    motionFilter = `zoompan=z='min(zoom+0.0012,1.20)':d=${totalFrames}:s=${width}x${height}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':fps=${fps}`;
  } else if (scene.camera_motion === "zoom_out") {
    motionFilter = `zoompan=z='if(lte(zoom,1.0),1.20,max(1.001,zoom-0.0012))':d=${totalFrames}:s=${width}x${height}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':fps=${fps}`;
  } else if (scene.camera_motion === "pan_left") {
    motionFilter = `zoompan=z=1.15:d=${totalFrames}:s=${width}x${height}:x='if(lte(on,1),(iw-iw/zoom),max(0,x-2))':y='ih/2-(ih/zoom/2)':fps=${fps}`;
  } else if (scene.camera_motion === "pan_right") {
    motionFilter = `zoompan=z=1.15:d=${totalFrames}:s=${width}x${height}:x='if(lte(on,1),0,min(iw-iw/zoom,x+2))':y='ih/2-(ih/zoom/2)':fps=${fps}`;
  } else {
    // Static framing
    motionFilter = `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1`;
  }

  // Base scale filter prior to zoompan to ensure sufficient resolution
  const preScale = `scale=${width * 1.3}:${height * 1.3}:force_original_aspect_ratio=increase,crop=${width * 1.3}:${height * 1.3}`;
  let filterChain = `${preScale},${motionFilter},format=yuv420p`;

  // Add drawtext captions if enabled and caption text exists
  if (burnCaptions && scene.caption_text?.trim()) {
    const escapedText = escapeDrawText(scene.caption_text.trim());
    const isPortrait = height > width;
    const fontSize = isPortrait ? Math.round(width * 0.045) : Math.round(height * 0.042);
    const bottomMargin = isPortrait ? Math.round(height * 0.16) : Math.round(height * 0.08);
    const fontPrefix = process.platform === "win32" ? "fontfile='C\\:/Windows/Fonts/arial.ttf':" : "";

    const drawTextFilter = `drawtext=${fontPrefix}text='${escapedText}':fontcolor=white:bordercolor=black:borderw=3:fontsize=${fontSize}:x=(w-text_w)/2:y=h-text_h-${bottomMargin}:box=1:boxcolor=black@0.45:boxborderw=8`;
    filterChain += `,${drawTextFilter}`;
  }

  const args = [
    "-y",
    "-loop", "1",
    "-t", String(duration),
    "-i", scene.image_path,
    "-vf", filterChain,
    "-c:v", "libx264",
    "-preset", "veryfast",
    "-crf", "22",
    "-r", String(fps),
    "-pix_fmt", "yuv420p",
    chunkPath,
  ];

  await execFileAsync("ffmpeg", args);
  return chunkPath;
}

/**
 * Main Video Rendering Pipeline
 */
export async function renderTimeline({
  timeline,
  outputDir,
  onProgress,
}: {
  timeline: Timeline;
  outputDir: string;
  onProgress?: RenderProgressCallback;
}): Promise<{
  outputVideoPath: string;
  outputTimelinePath: string;
  durationSeconds: number;
  renderedChunksCount: number;
}> {
  await fs.mkdir(outputDir, { recursive: true });
  const cacheDir = path.join(outputDir, ".render_cache");
  await fs.mkdir(cacheDir, { recursive: true });

  const { width, height, fps, burn_captions } = timeline.settings;
  const scenes = timeline.scenes;
  const totalScenes = scenes.length;

  onProgress?.({
    stage: "preparing",
    percent: 5,
    message: `Preparing timeline with ${totalScenes} scenes (${width}x${height} @ ${fps}fps)...`,
  });

  // Verify all scene images exist
  for (const scene of scenes) {
    try {
      await fs.access(scene.image_path);
    } catch {
      throw new Error(`Scene ${scene.scene_number} image is missing: ${scene.image_path}`);
    }
  }

  // Render each scene chunk incrementally
  const chunkPaths: string[] = [];
  for (let i = 0; i < totalScenes; i++) {
    const scene = scenes[i]!;
    onProgress?.({
      stage: "rendering_scenes",
      currentScene: i + 1,
      totalScenes,
      percent: Math.round(10 + (i / totalScenes) * 65),
      message: `Rendering scene ${i + 1} of ${totalScenes} (${scene.camera_motion})...`,
    });

    const chunk = await renderSceneChunk({
      scene,
      width,
      height,
      fps,
      cacheDir,
      burnCaptions: burn_captions,
    });
    chunkPaths.push(chunk);
  }

  // Create concat file list
  const concatListPath = path.join(cacheDir, "concat_list.txt");
  const concatContent = chunkPaths.map((p) => `file '${p.replace(/\\/g, "/")}'`).join("\n");
  await fs.writeFile(concatListPath, concatContent, "utf8");

  // Mix audio if voiceover or music tracks exist
  onProgress?.({
    stage: "mixing_audio",
    percent: 80,
    message: "Processing audio tracks and volume levels...",
  });

  const voiceoverTrack = timeline.audio_tracks.find((t) => t.type === "voiceover");
  const musicTrack = timeline.audio_tracks.find((t) => t.type === "music");

  let finalAudioPath: string | null = null;
  if (voiceoverTrack?.file_path) {
    const mixedAudioOut = path.join(cacheDir, "mixed_audio.aac");
    finalAudioPath = await mixAudioTracks({
      voiceoverPath: voiceoverTrack.file_path,
      musicPath: musicTrack?.file_path,
      musicVolume: musicTrack?.volume ?? 0.12,
      outputPath: mixedAudioOut,
      targetDuration: timeline.target_duration_seconds,
    });
  }

  // Concatenate video chunks and merge final audio
  onProgress?.({
    stage: "concatenating",
    percent: 88,
    message: "Assembling final MP4 stream...",
  });

  const finalVideoPath = path.join(outputDir, timeline.output_filename || "final_video.mp4");

  const concatArgs = [
    "-y",
    "-f", "concat",
    "-safe", "0",
    "-i", concatListPath,
    ...(finalAudioPath ? ["-i", finalAudioPath] : []),
    "-c:v", "copy",
    ...(finalAudioPath ? ["-c:a", "copy", "-shortest"] : ["-an"]),
    finalVideoPath,
  ];

  await execFileAsync("ffmpeg", concatArgs);

  // Write the canonical timeline.json into the output directory
  const finalTimelinePath = path.join(outputDir, "timeline.json");
  await fs.writeFile(finalTimelinePath, JSON.stringify(timeline, null, 2), "utf8");

  onProgress?.({
    stage: "validating",
    percent: 95,
    message: "Verifying completed video streams...",
  });

  return {
    outputVideoPath: finalVideoPath,
    outputTimelinePath: finalTimelinePath,
    durationSeconds: timeline.target_duration_seconds,
    renderedChunksCount: chunkPaths.length,
  };
}
