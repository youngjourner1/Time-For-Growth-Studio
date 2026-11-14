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

/**
 * Mix voiceover and optional background music into a single normalized AAC audio file.
 */
export async function mixAudioTracks({
  voiceoverPath,
  musicPath,
  musicVolume = 0.12,
  outputPath,
  targetDuration,
}: {
  voiceoverPath: string;
  musicPath?: string | undefined;
  musicVolume?: number | undefined;
  outputPath: string;
  targetDuration?: number | undefined;
}): Promise<string> {
  await fs.mkdir(path.dirname(outputPath), { recursive: true });

  if (!musicPath) {
    // If only voiceover, normalize and encode to AAC
    const args = [
      "-y",
      "-i", voiceoverPath,
      ...(targetDuration ? ["-t", String(targetDuration)] : []),
      "-c:a", "aac",
      "-b:a", "192k",
      "-ar", "44100",
      outputPath,
    ];
    await execFileAsync("ffmpeg", args);
    return outputPath;
  }

  // Mix voiceover with background music (ducking music, looping music if shorter)
  const args = [
    "-y",
    "-i", voiceoverPath,
    "-stream_loop", "-1",
    "-i", musicPath,
    "-filter_complex",
    `[1:a]volume=${musicVolume}[bg];[0:a][bg]amix=inputs=2:duration=first:dropout_transition=2`,
    "-c:a", "aac",
    "-b:a", "192k",
    "-ar", "44100",
    ...(targetDuration ? ["-t", String(targetDuration)] : []),
    outputPath,
  ];

  await execFileAsync("ffmpeg", args);
  return outputPath;
}
