import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";

const execFileAsync = promisify(execFile);

export type AudioProbeResult = {
  duration: number;
  sampleRate: number;
  channels: number;
  codec: string;
};

/**
 * Inspect an audio file using ffprobe
 */
export async function probeAudio(filePath: string): Promise<AudioProbeResult> {
  const args = [
    "-v",
    "error",
    "-show_entries",
    "stream=codec_name,sample_rate,channels:format=duration",
    "-of",
    "json",
    filePath,
  ];

  const { stdout } = await execFileAsync("ffprobe", args);
  const data = JSON.parse(stdout);
  const stream = data.streams?.[0] ?? {};
  const duration = parseFloat(data.format?.duration ?? "0");

  return {
    duration: Number.isFinite(duration) ? duration : 0,
    sampleRate: parseInt(stream.sample_rate ?? "44100", 10),
    channels: parseInt(stream.channels ?? "2", 10),
    codec: stream.codec_name ?? "unknown",
  };
}

/**
 * Calculate scene timing aligned to total voiceover audio duration,
 * proportioned by word count of each scene's narration.
 */
export function alignScenesToVoiceover(
  scenes: { scene_number: number; narration: string; duration_seconds?: number }[],
  totalAudioDuration: number,
): {
  scene_number: number;
  narration: string;
  start_seconds: number;
  end_seconds: number;
  duration_seconds: number;
}[] {
  if (scenes.length === 0) return [];
  if (!Number.isFinite(totalAudioDuration) || totalAudioDuration <= 0) {
    throw new Error("Voiceover duration must be a positive finite number.");
  }
  const totalTicks = Math.round(totalAudioDuration * 100);
  if (totalTicks < scenes.length) {
    throw new Error("Voiceover is too short to allocate a positive duration to every scene.");
  }

  // Count words per scene
  const wordCounts = scenes.map((s) => {
    const words = (s.narration ?? "").trim().split(/\s+/).filter(Boolean).length;
    return Math.max(1, words);
  });

  const totalWords = wordCounts.reduce((sum, w) => sum + w, 0);
  const minimumTicks = Math.max(
    1,
    Math.floor(Math.min(1.5, totalTicks / 100 / scenes.length) * 100),
  );
  const extraTicks = Math.max(0, totalTicks - minimumTicks * scenes.length);
  let allocatedExtraTicks = 0;
  let elapsedTicks = 0;

  return scenes.map((scene, idx) => {
    const isLast = idx === scenes.length - 1;
    const extraForScene = isLast
      ? extraTicks - allocatedExtraTicks
      : Math.floor((extraTicks * wordCounts[idx]!) / totalWords);
    allocatedExtraTicks += extraForScene;
    const durationTicks = minimumTicks + extraForScene;
    const startTicks = elapsedTicks;
    const endTicks = isLast ? totalTicks : startTicks + durationTicks;
    elapsedTicks = endTicks;
    return {
      scene_number: scene.scene_number,
      narration: scene.narration,
      start_seconds: startTicks / 100,
      end_seconds: endTicks / 100,
      duration_seconds: (endTicks - startTicks) / 100,
    };
  });
}

export function buildAudioFilterComplex({
  hasVoiceover,
  hasMusic,
  musicVolume,
  targetDuration,
  audioPolish,
  sfxDelaysMs = [],
  sfxVolume = 0.28,
}: {
  hasVoiceover: boolean;
  hasMusic: boolean;
  musicVolume: number;
  targetDuration: number;
  audioPolish: boolean;
  sfxDelaysMs?: number[];
  sfxVolume?: number;
}): string {
  if (!hasVoiceover && !hasMusic && sfxDelaysMs.length === 0) {
    throw new Error("At least one audio track is required.");
  }

  const filters: string[] = [];
  let inputIndex = 0;
  let voiceLabel: string | null = null;
  let musicLabel: string | null = null;
  const sfxLabels: string[] = [];

  if (hasVoiceover) {
    const voiceProcessing = audioPolish
      ? "highpass=f=70,afftdn=nf=-25:tn=1,acompressor=threshold=-20dB:ratio=2.5:attack=20:release=250,loudnorm=I=-14:TP=-1.5:LRA=11"
      : "anull";
    filters.push(`[${inputIndex}:a]${voiceProcessing}[voice]`);
    voiceLabel = "voice";
    inputIndex++;
  }

  if (hasMusic) {
    const volume = Math.min(0.5, Math.max(0, musicVolume));
    const fadeOut = Math.min(3, targetDuration / 2);
    const fadeOutStart = Math.max(0, targetDuration - fadeOut);
    const fadeFilters =
      targetDuration > 0
        ? `,afade=t=in:st=0:d=1,afade=t=out:st=${fadeOutStart.toFixed(2)}:d=${fadeOut.toFixed(2)}`
        : "";
    filters.push(`[${inputIndex}:a]volume=${volume.toFixed(3)}${fadeFilters}[music]`);
    musicLabel = "music";
    inputIndex++;
  }

  for (let i = 0; i < sfxDelaysMs.length; i++) {
    const delayMs = Math.max(0, Math.round(sfxDelaysMs[i]!));
    const clampedVol = Math.min(0.75, Math.max(0.02, sfxVolume));
    const label = `sfx${i}`;
    filters.push(
      `[${inputIndex}:a]volume=${clampedVol.toFixed(3)},adelay=${delayMs}|${delayMs}[${label}]`,
    );
    sfxLabels.push(label);
    inputIndex++;
  }

  let baseMixLabel: string | null = null;
  if (voiceLabel && musicLabel) {
    filters.push(
      `[${musicLabel}][${voiceLabel}]sidechaincompress=threshold=0.035:ratio=8:attack=25:release=650:makeup=1[ducked]`,
    );
    filters.push(
      `[${voiceLabel}][ducked]amix=inputs=2:duration=first:dropout_transition=2,alimiter=limit=0.95[base_or_out]`,
    );
    baseMixLabel = "base_or_out";
  } else if (voiceLabel) {
    filters.push(`[${voiceLabel}]alimiter=limit=0.95[base_or_out]`);
    baseMixLabel = "base_or_out";
  } else if (musicLabel) {
    filters.push(`[${musicLabel}]alimiter=limit=0.95[base_or_out]`);
    baseMixLabel = "base_or_out";
  }

  if (sfxLabels.length === 0 && baseMixLabel) {
    // Preserve exact [out] tag expected by single/dual-track mixes
    const lastIdx = filters.length - 1;
    filters[lastIdx] = filters[lastIdx]!.replace("[base_or_out]", "[out]");
    return filters.join(";");
  }

  const mixInputs = [
    ...(baseMixLabel ? [`[${baseMixLabel}]`] : []),
    ...sfxLabels.map((l) => `[${l}]`),
  ];
  filters.push(
    `${mixInputs.join("")}amix=inputs=${mixInputs.length}:duration=first:normalize=0:dropout_transition=1,alimiter=limit=0.95[out]`,
  );

  return filters.join(";");
}

/**
 * Generates clean procedural transition/hook SFX WAV files using FFmpeg synthesis.
 */
export async function generateProceduralSfxFiles(
  outputDir: string,
  signal?: AbortSignal,
): Promise<{
  hookPopPath: string;
  whooshPath: string;
}> {
  if (signal?.aborted) throw new Error("Render cancelled.");
  await fs.mkdir(outputDir, { recursive: true });
  const hookPopPath = path.join(outputDir, "sfx_hook_pop.wav");
  const whooshPath = path.join(outputDir, "sfx_whoosh.wav");

  // Clean soft sub-pop + warm chime (0.35s) for opening hook
  await execFileAsync(
    "ffmpeg",
    [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=110:duration=0.35",
      "-af",
      "afade=t=in:st=0:d=0.02,afade=t=out:st=0.08:d=0.27,volume=0.55",
      "-ar",
      "44100",
      "-ac",
      "2",
      hookPopPath,
    ],
    signal ? { signal } : {},
  );

  // Clean filtered air-whoosh (0.40s) for subtle scene shifts
  await execFileAsync(
    "ffmpeg",
    [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "anoisesrc=color=pink:duration=0.40:amplitude=0.35",
      "-af",
      "bandpass=f=700:width_type=h:w=500,afade=t=in:st=0:d=0.14,afade=t=out:st=0.18:d=0.22,volume=0.45",
      "-ar",
      "44100",
      "-ac",
      "2",
      whooshPath,
    ],
    signal ? { signal } : {},
  );

  return { hookPopPath, whooshPath };
}

/**
 * Clean dialogue, duck and fade optional music, mix optional SFX, then encode a normalized AAC mix.
 */
export async function mixAudioTracks({
  voiceoverPath,
  musicPath,
  musicVolume = 0.12,
  sfxTracks = [],
  outputPath,
  targetDuration,
  audioPolish = false,
  signal,
}: {
  voiceoverPath?: string | undefined;
  musicPath?: string | undefined;
  musicVolume?: number | undefined;
  sfxTracks?: { file_path: string; start_time_seconds: number; volume?: number }[] | undefined;
  outputPath: string;
  targetDuration?: number | undefined;
  audioPolish?: boolean | undefined;
  signal?: AbortSignal | undefined;
}): Promise<string> {
  if (signal?.aborted) throw new Error("Render cancelled.");
  if (!voiceoverPath && !musicPath && sfxTracks.length === 0) {
    throw new Error("No audio files were provided for mixing.");
  }
  await fs.mkdir(path.dirname(outputPath), { recursive: true });

  const cappedSfx = sfxTracks.slice(0, 16);
  const inputs = [
    ...(voiceoverPath ? ["-i", voiceoverPath] : []),
    ...(musicPath ? ["-stream_loop", "-1", "-i", musicPath] : []),
    ...cappedSfx.flatMap((t) => ["-i", t.file_path]),
  ];
  const filterComplex = buildAudioFilterComplex({
    hasVoiceover: Boolean(voiceoverPath),
    hasMusic: Boolean(musicPath),
    musicVolume: musicVolume ?? 0.12,
    targetDuration: targetDuration ?? 0,
    audioPolish,
    sfxDelaysMs: cappedSfx.map((t) => Math.max(0, Math.round(t.start_time_seconds * 1000))),
    sfxVolume: cappedSfx[0]?.volume ?? 0.28,
  });
  const args = [
    "-y",
    ...inputs,
    "-filter_complex",
    filterComplex,
    "-map",
    "[out]",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-ar",
    "44100",
    "-ac",
    "2",
    ...(targetDuration ? ["-t", String(targetDuration)] : []),
    outputPath,
  ];

  await execFileAsync("ffmpeg", args, signal ? { signal } : {});
  return outputPath;
}
