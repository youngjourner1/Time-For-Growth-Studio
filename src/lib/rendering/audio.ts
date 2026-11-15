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
    "-v", "error",
    "-show_entries", "stream=codec_name,sample_rate,channels:format=duration",
    "-of", "json",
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
): { scene_number: number; narration: string; start_seconds: number; end_seconds: number; duration_seconds: number }[] {
  if (scenes.length === 0) return [];

  // Count words per scene
  const wordCounts = scenes.map((s) => {
    const words = (s.narration ?? "").trim().split(/\s+/).filter(Boolean).length;
    return Math.max(1, words);
  });

  const totalWords = wordCounts.reduce((sum, w) => sum + w, 0);
  let elapsed = 0;

  return scenes.map((scene, idx) => {
    const isLast = idx === scenes.length - 1;
    const fraction = wordCounts[idx]! / totalWords;
    let duration = Math.round(fraction * totalAudioDuration * 100) / 100;

    // Ensure minimum duration of 1.5 seconds per scene
    duration = Math.max(1.5, duration);

    const start = Math.round(elapsed * 100) / 100;
    let end = Math.round((start + duration) * 100) / 100;

    if (isLast) {
      end = Math.max(end, totalAudioDuration);
      duration = Math.round((end - start) * 100) / 100;
    }

    elapsed = end;
    return {
      scene_number: scene.scene_number,
      narration: scene.narration,
      start_seconds: start,
      end_seconds: end,
      duration_seconds: duration,
    };
  });
}

export function buildAudioFilterComplex({
  hasVoiceover,
  hasMusic,
  musicVolume,
  targetDuration,
  audioPolish,
}: {
  hasVoiceover: boolean;
  hasMusic: boolean;
  musicVolume: number;
  targetDuration: number;
  audioPolish: boolean;
}): string {
  if (!hasVoiceover && !hasMusic) throw new Error("At least one audio track is required.");

  const filters: string[] = [];
  let inputIndex = 0;
  let voiceLabel: string | null = null;
  let musicLabel: string | null = null;

  if (hasVoiceover) {
    const voiceProcessing = audioPolish
      ? "highpass=f=70,afftdn=nf=-25:tn=1,acompressor=threshold=-20dB:ratio=2.5:attack=20:release=250,loudnorm=I=-16:TP=-1.5:LRA=11"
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
  }

  if (voiceLabel && musicLabel) {
    filters.push(
      `[${musicLabel}][${voiceLabel}]sidechaincompress=threshold=0.035:ratio=8:attack=25:release=650:makeup=1[ducked]`,
    );
    filters.push(
      `[${voiceLabel}][ducked]amix=inputs=2:duration=first:dropout_transition=2,alimiter=limit=0.95[out]`,
    );
  } else if (voiceLabel) {
    filters.push(`[${voiceLabel}]alimiter=limit=0.95[out]`);
  } else if (musicLabel) {
    filters.push(`[${musicLabel}]alimiter=limit=0.95[out]`);
  }

  return filters.join(";");
}

/**
 * Clean dialogue, duck and fade optional music, then encode a normalized AAC mix.
 */
export async function mixAudioTracks({
  voiceoverPath,
  musicPath,
  musicVolume = 0.12,
  outputPath,
  targetDuration,
  audioPolish = false,
}: {
  voiceoverPath?: string | undefined;
  musicPath?: string | undefined;
  musicVolume?: number | undefined;
  outputPath: string;
  targetDuration?: number | undefined;
  audioPolish?: boolean | undefined;
}): Promise<string> {
  if (!voiceoverPath && !musicPath) throw new Error("No audio files were provided for mixing.");
  await fs.mkdir(path.dirname(outputPath), { recursive: true });

  const inputs = [
    ...(voiceoverPath ? ["-i", voiceoverPath] : []),
    ...(musicPath ? ["-stream_loop", "-1", "-i", musicPath] : []),
  ];
  const filterComplex = buildAudioFilterComplex({
    hasVoiceover: Boolean(voiceoverPath),
    hasMusic: Boolean(musicPath),
    musicVolume: musicVolume ?? 0.12,
    targetDuration: targetDuration ?? 0,
    audioPolish,
  });
  const args = [
    "-y",
    ...inputs,
    "-filter_complex",
    filterComplex,
    "-map",
    "[out]",
    "-c:a", "aac",
    "-b:a", "192k",
    "-ar", "44100",
    "-ac", "2",
    ...(targetDuration ? ["-t", String(targetDuration)] : []),
    outputPath,
  ];

  await execFileAsync("ffmpeg", args);
  return outputPath;
}
