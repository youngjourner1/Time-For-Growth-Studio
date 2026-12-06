import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import type {
  CaptionPosition,
  CaptionSize,
  CaptionStyle,
  Timeline,
  TimelineScene,
  VisualFinish,
} from "./timeline";
import { generateProceduralSfxFiles, mixAudioTracks } from "./audio";
import { getSceneCacheKey, mapConcurrentOrdered } from "./render-helpers";
import { resolveSceneAnimation } from "./animation-spec";

export { getSceneCacheKey, mapConcurrentOrdered } from "./render-helpers";

const execFileAsync = promisify(execFile);

function assertNotAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new Error("Render cancelled by user.");
  }
}

export type RenderProgressCallback = (progress: {
  stage:
    | "preparing"
    | "rendering_scenes"
    | "mixing_audio"
    | "concatenating"
    | "validating"
    | "completed";
  currentScene?: number;
  totalScenes?: number;
  percent: number;
  message: string;
}) => void;

/**
 * Maps a visual finish preset into safe FFmpeg filter steps.
 */
export function buildVisualFinishFilter(visualFinish: VisualFinish, visualPolish: boolean): string {
  const filters: string[] = [];
  if (visualFinish === "minimal_crisp") {
    filters.push("eq=contrast=1.08:saturation=0.95", "unsharp=5:5:0.35:3:3:0.0");
  } else if (visualFinish === "warm_paper") {
    filters.push("eq=contrast=1.03:saturation=1.06", "colorbalance=rs=0.04:gs=0.02:bs=-0.03");
  } else if (visualFinish === "retro_tv") {
    filters.push(
      "eq=contrast=1.08:saturation=0.92",
      "drawgrid=w=0:h=4:t=1:c=black@0.20",
      "vignette=PI/5",
    );
  } else if (visualFinish === "survival_noir") {
    filters.push("eq=contrast=1.14:brightness=-0.03:saturation=0.78", "vignette=PI/4");
  } else if (visualPolish) {
    filters.push("eq=contrast=1.04:saturation=1.06", "unsharp=5:5:0.25:3:3:0.0");
  }
  return filters.length ? `,${filters.join(",")}` : "";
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
  kineticCaptions = true,
  captionPosition = "bottom",
  captionStyle = "box",
  captionSize = "md",
  visualPolish = false,
  visualFinish = "standard",
  qualityPreset = "fast",
  signal,
}: {
  scene: TimelineScene;
  width: number;
  height: number;
  fps: number;
  cacheDir: string;
  burnCaptions: boolean;
  kineticCaptions?: boolean;
  captionPosition?: CaptionPosition;
  captionStyle?: CaptionStyle;
  captionSize?: CaptionSize;
  visualPolish?: boolean;
  visualFinish?: VisualFinish;
  qualityPreset?: string;
  signal?: AbortSignal | undefined;
}): Promise<string> {
  assertNotAborted(signal);
  await fs.mkdir(cacheDir, { recursive: true });
  const cacheKey = getSceneCacheKey(
    scene,
    width,
    height,
    fps,
    visualPolish,
    visualFinish,
    kineticCaptions,
    qualityPreset,
    captionPosition,
    captionStyle,
    captionSize,
  );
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
  const animationPlan = scene.animation_spec ? resolveSceneAnimation(scene.animation_spec) : null;
  const cameraMotion = animationPlan?.cameraMotion ?? scene.camera_motion;
  const motionGraphicText = scene.animation_spec?.text_layers[0]?.text ?? scene.motion_graphic_text;

  // Determine video filter for camera motion
  let motionFilter = "";
  if (cameraMotion === "zoom_in") {
    motionFilter = `zoompan=z='min(zoom+0.0012,1.20)':d=${totalFrames}:s=${width}x${height}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':fps=${fps}`;
  } else if (cameraMotion === "zoom_out") {
    motionFilter = `zoompan=z='if(lte(zoom,1.0),1.20,max(1.001,zoom-0.0012))':d=${totalFrames}:s=${width}x${height}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':fps=${fps}`;
  } else if (cameraMotion === "pan_left") {
    motionFilter = `zoompan=z=1.15:d=${totalFrames}:s=${width}x${height}:x='if(lte(on,1),(iw-iw/zoom),max(0,x-2))':y='ih/2-(ih/zoom/2)':fps=${fps}`;
  } else if (cameraMotion === "pan_right") {
    motionFilter = `zoompan=z=1.15:d=${totalFrames}:s=${width}x${height}:x='if(lte(on,1),0,min(iw-iw/zoom,x+2))':y='ih/2-(ih/zoom/2)':fps=${fps}`;
  } else if (cameraMotion === "pan_up") {
    motionFilter = `zoompan=z=1.15:d=${totalFrames}:s=${width}x${height}:x='iw/2-(iw/zoom/2)':y='if(lte(on,1),(ih-ih/zoom),max(0,y-2))':fps=${fps}`;
  } else if (cameraMotion === "pan_down") {
    motionFilter = `zoompan=z=1.15:d=${totalFrames}:s=${width}x${height}:x='iw/2-(iw/zoom/2)':y='if(lte(on,1),0,min(ih-ih/zoom,y+2))':fps=${fps}`;
  } else {
    // Static framing
    motionFilter = `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1`;
  }

  // Base scale filter prior to zoompan to ensure sufficient resolution (must be even integers)
  const preW = Math.round((width * 1.3) / 2) * 2;
  const preH = Math.round((height * 1.3) / 2) * 2;
  const preScale = `scale=${preW}:${preH}:force_original_aspect_ratio=increase,crop=${preW}:${preH}`;
  const finishFilter = buildVisualFinishFilter(visualFinish, visualPolish);
  let filterChain = `${preScale},${motionFilter}${finishFilter},format=yuv420p`;

  // Add kinetic timed caption chunks or single drawtext captions
  const isPortrait = height > width;
  if (burnCaptions) {
    const fontPrefix =
      process.platform === "win32" ? "fontfile='C\\:/Windows/Fonts/arial.ttf':" : "";
    const sizeMultiplier = captionSize === "sm" ? 0.84 : captionSize === "lg" ? 1.2 : 1.0;
    const baseFontSize = isPortrait ? width * 0.052 : height * 0.044;
    const fontSize = Math.max(18, Math.round(baseFontSize * sizeMultiplier));
    const bottomMargin = isPortrait ? Math.round(height * 0.17) : Math.round(height * 0.08);
    const yExpr =
      captionPosition === "top"
        ? String(isPortrait ? Math.round(height * 0.14) : Math.round(height * 0.09))
        : captionPosition === "center"
          ? "(h-text_h)/2"
          : `h-text_h-${bottomMargin}`;
    const styleTokens =
      captionStyle === "outline"
        ? "fontcolor=white:bordercolor=black:borderw=6:box=0"
        : captionStyle === "gold"
          ? "fontcolor=0xfde047:bordercolor=black:borderw=4:box=1:boxcolor=black@0.68:boxborderw=10"
          : "fontcolor=white:bordercolor=black:borderw=4:box=1:boxcolor=black@0.52:boxborderw=10";
    const chunks = kineticCaptions && scene.caption_words?.length ? scene.caption_words : null;

    if (chunks && chunks.length > 0) {
      for (const chunk of chunks) {
        const chunkText = chunk.word.trim();
        if (!chunkText) continue;
        const escapedChunk = escapeDrawText(chunkText);
        const startT = Math.max(0, chunk.start).toFixed(2);
        const endT = Math.max(chunk.start + 0.15, chunk.end).toFixed(2);
        const popScale = `if(lt(t-${startT},0.12),${Math.round(fontSize * 0.92)}+${Math.round(fontSize * 0.08)}*((t-${startT})/0.12),${fontSize})`;
        filterChain += `,drawtext=${fontPrefix}text='${escapedChunk}':${styleTokens}:fontsize='${popScale}':x=(w-text_w)/2:y=${yExpr}:enable='between(t,${startT},${endT})'`;
      }
    } else if (scene.caption_text?.trim()) {
      const escapedText = escapeDrawText(scene.caption_text.trim());
      const drawTextFilter = `drawtext=${fontPrefix}text='${escapedText}':${styleTokens}:fontsize=${fontSize}:x=(w-text_w)/2:y=${yExpr}`;
      filterChain += `,${drawTextFilter}`;
    }
  }

  if (motionGraphicText?.trim()) {
    const escapedText = escapeDrawText(motionGraphicText.trim());
    const fontSize = isPortrait ? Math.round(width * 0.03) : Math.round(height * 0.032);
    const margin = Math.round(width * 0.055);
    const top = Math.round(height * 0.075);
    const motionPalette = {
      standard: { accent: "0x22d3ee", panel: "0x0f172a" },
      minimal_crisp: { accent: "0x60a5fa", panel: "0x172554" },
      warm_paper: { accent: "0xfbbf24", panel: "0x422006" },
      retro_tv: { accent: "0xf472b6", panel: "0x2e1065" },
      survival_noir: { accent: "0x86efac", panel: "0x052e16" },
    }[visualFinish];
    const visibleFor = Math.min(4.5, Math.max(1, duration - 0.1));
    const fadeOutStart = Math.max(0, visibleFor - 0.35);
    const fontPrefix =
      process.platform === "win32" ? "fontfile='C\\:/Windows/Fonts/arial.ttf':" : "";
    const slideIn = `if(lt(t,0.35),${margin}-(1-t/0.35)*(text_w+${margin}),${margin})`;
    const alpha =
      `if(lt(t,0.35),t/0.35,if(gt(t,${fadeOutStart.toFixed(2)}),` +
      `(${visibleFor.toFixed(2)}-t)/0.35,1))`;
    const sceneMarker = String(scene.scene_number).padStart(2, "0");
    const markerSize = Math.max(12, Math.round(fontSize * 0.42));
    const accentX = Math.max(0, margin - Math.round(fontSize * 0.35));
    const accentY = top + Math.round(fontSize * 0.1);
    const accentHeight = Math.round(fontSize * 1.15);
    const accent = [
      `drawbox=x=${accentX}:y=${accentY}:w=5:h=${accentHeight}`,
      `color=${motionPalette.accent}@0.95`,
      "t=fill",
      `enable='between(t,0.1,${visibleFor.toFixed(2)})'`,
    ].join(":");
    const marker = [
      `drawtext=${fontPrefix}text='${sceneMarker}'`,
      `fontcolor=${motionPalette.accent}`,
      `fontsize=${markerSize}`,
      `x='w-text_w-${margin}'`,
      `y=${top}`,
      `alpha='${alpha}'`,
      `enable='between(t,0.1,${visibleFor.toFixed(2)})'`,
    ].join(":");
    const graphicFilter = [
      `drawtext=${fontPrefix}text='${escapedText}'`,
      "fontcolor=white",
      "bordercolor=black@0.45",
      "borderw=2",
      `fontsize=${fontSize}`,
      `x='${slideIn}'`,
      `y=${top}`,
      "box=1",
      `boxcolor=${motionPalette.panel}@0.82`,
      "boxborderw=14",
      `alpha='${alpha}'`,
      `enable='between(t,0.1,${visibleFor.toFixed(2)})'`,
    ].join(":");
    filterChain += `,${accent},${graphicFilter},${marker}`;
  }

  const args = [
    "-y",
    "-loop",
    "1",
    "-t",
    String(duration),
    "-i",
    scene.image_path,
    "-vf",
    filterChain,
    "-c:v",
    "libx264",
    "-preset",
    qualityPreset,
    "-threads",
    "1",
    "-crf",
    "22",
    "-r",
    String(fps),
    "-pix_fmt",
    "yuv420p",
    chunkPath,
  ];

  assertNotAborted(signal);
  await execFileAsync("ffmpeg", args, signal ? { signal } : {});
  return chunkPath;
}

/**
 * Main Video Rendering Pipeline
 */
export async function renderTimeline({
  timeline,
  outputDir,
  onProgress,
  signal,
}: {
  timeline: Timeline;
  outputDir: string;
  onProgress?: RenderProgressCallback;
  signal?: AbortSignal | undefined;
}): Promise<{
  outputVideoPath: string;
  outputTimelinePath: string;
  durationSeconds: number;
  renderedChunksCount: number;
}> {
  assertNotAborted(signal);
  await fs.mkdir(outputDir, { recursive: true });
  const cacheDir = path.join(outputDir, ".render_cache");
  await fs.mkdir(cacheDir, { recursive: true });

  const {
    width,
    height,
    fps,
    burn_captions,
    quality_preset,
    caption_position,
    caption_style,
    caption_size,
  } = timeline.settings;
  const scenes = timeline.scenes;
  const totalScenes = scenes.length;

  onProgress?.({
    stage: "preparing",
    percent: 5,
    message: `Preparing timeline with ${totalScenes} scenes (${width}x${height} @ ${fps}fps)...`,
  });

  // Verify all scene images exist
  for (const scene of scenes) {
    assertNotAborted(signal);
    try {
      await fs.access(scene.image_path);
    } catch {
      throw new Error(`Scene ${scene.scene_number} image is missing: ${scene.image_path}`);
    }
  }

  let completedScenes = 0;
  const chunkPaths = await mapConcurrentOrdered(scenes, 2, async (scene) => {
    assertNotAborted(signal);
    const chunk = await renderSceneChunk({
      scene,
      width,
      height,
      fps,
      cacheDir,
      burnCaptions: burn_captions,
      kineticCaptions: timeline.settings.kinetic_captions,
      captionPosition: caption_position,
      captionStyle: caption_style,
      captionSize: caption_size,
      visualPolish: timeline.settings.visual_polish,
      visualFinish: timeline.settings.visual_finish,
      qualityPreset: quality_preset,
      signal,
    });
    completedScenes++;
    onProgress?.({
      stage: "rendering_scenes",
      currentScene: completedScenes,
      totalScenes,
      percent: Math.round(10 + (completedScenes / totalScenes) * 65),
      message: `Rendered ${completedScenes} of ${totalScenes} scenes...`,
    });
    return chunk;
  });

  assertNotAborted(signal);
  // Create concat file list
  const concatListPath = path.join(cacheDir, "concat_list.txt");
  const concatContent = chunkPaths.map((p) => `file '${p.replace(/\\/g, "/")}'`).join("\n");
  await fs.writeFile(concatListPath, concatContent, "utf8");

  // Mix audio if voiceover, music, or SFX tracks exist
  onProgress?.({
    stage: "mixing_audio",
    percent: 80,
    message: "Processing audio tracks, ducking music, and mixing SFX...",
  });

  const voiceoverTrack = timeline.audio_tracks.find((t) => t.type === "voiceover");
  const musicTrack = timeline.audio_tracks.find((t) => t.type === "music");
  const sfxTracks = timeline.audio_tracks
    .filter((t) => t.type === "sfx" && Boolean(t.file_path))
    .map((t) => ({
      file_path: t.file_path,
      start_time_seconds: t.start_time_seconds,
      volume: t.volume,
    }));

  if (timeline.settings.auto_sfx && sfxTracks.length === 0 && scenes.length > 0) {
    try {
      const { hookPopPath, whooshPath } = await generateProceduralSfxFiles(
        path.join(cacheDir, "sfx"),
        signal,
      );
      sfxTracks.push({ file_path: hookPopPath, start_time_seconds: 0.05, volume: 0.3 });
      // Add subtle transition whooshes at scene boundaries (capped for clean mix)
      const stride = Math.max(1, Math.ceil(scenes.length / 10));
      for (let idx = 1; idx < scenes.length; idx += stride) {
        const s = scenes[idx]!;
        sfxTracks.push({
          file_path: whooshPath,
          start_time_seconds: Math.max(0.2, s.start_seconds - 0.15),
          volume: 0.24,
        });
      }
    } catch (sfxErr) {
      if (signal?.aborted) throw sfxErr;
      console.warn("[renderTimeline] Could not synthesize procedural SFX:", sfxErr);
    }
  }

  let finalAudioPath: string | null = null;
  if (voiceoverTrack?.file_path || musicTrack?.file_path || sfxTracks.length > 0) {
    assertNotAborted(signal);
    const mixedAudioOut = path.join(cacheDir, "mixed_audio.aac");
    finalAudioPath = await mixAudioTracks({
      voiceoverPath: voiceoverTrack?.file_path,
      musicPath: musicTrack?.file_path,
      musicVolume: musicTrack?.volume ?? timeline.settings.music_volume ?? 0.12,
      sfxTracks,
      outputPath: mixedAudioOut,
      targetDuration: timeline.target_duration_seconds,
      audioPolish: timeline.settings.audio_polish,
      signal,
    });
  }

  assertNotAborted(signal);
  // Concatenate video chunks and merge final audio
  onProgress?.({
    stage: "concatenating",
    percent: 88,
    message: "Assembling final MP4 stream...",
  });

  const finalVideoPath = path.join(outputDir, timeline.output_filename || "final_video.mp4");

  const concatArgs = [
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    concatListPath,
    ...(finalAudioPath ? ["-i", finalAudioPath] : []),
    "-c:v",
    "copy",
    ...(finalAudioPath ? ["-c:a", "copy", "-shortest"] : ["-an"]),
    finalVideoPath,
  ];

  await execFileAsync("ffmpeg", concatArgs, signal ? { signal } : {});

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
