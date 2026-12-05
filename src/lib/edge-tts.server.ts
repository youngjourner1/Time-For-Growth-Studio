/**
 * Edge-TTS Free Neural Voice Synthesis
 * Uses Microsoft Edge's Neural Text-to-Speech via the python edge-tts CLI.
 * 100% free, studio-grade quality, no API keys or cloud tokens required.
 */

import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {
  EDGE_TTS_VOICES,
  type EdgeTtsVoiceId,
  isEdgeTtsVoice,
  resolveEdgeVoiceName,
} from "@/lib/edge-tts-voices";
import { parseSubtitleCues, serializeCuesToSrt, type SubtitleCue } from "@/lib/subtitles";

export { EDGE_TTS_VOICES, type EdgeTtsVoiceId, isEdgeTtsVoice, resolveEdgeVoiceName };

/**
 * Synthesizes text into MP3 audio bytes and synchronized subtitles using Edge-TTS.
 */
export async function synthesizeEdgeTts(
  text: string,
  voiceId: string = "edge-en-US-ChristopherNeural",
  options?: { rate?: string; pitch?: string; volume?: string },
): Promise<{
  bytes: Uint8Array;
  contentType: string;
  subtitleSrt?: string;
  subtitleCues: SubtitleCue[];
}> {
  const cleanText = text.trim();
  if (!cleanText) {
    throw new Error("Text is required for Edge-TTS synthesis.");
  }

  const voiceName = resolveEdgeVoiceName(voiceId);
  const tempDir = os.tmpdir();
  const filePrefix = `edge_tts_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const textFilePath = path.join(tempDir, `${filePrefix}.txt`);
  const outputFilePath = path.join(tempDir, `${filePrefix}.mp3`);
  const subtitleFilePath = path.join(tempDir, `${filePrefix}.srt`);

  await fs.writeFile(textFilePath, cleanText, "utf-8");

  try {
    const args = [
      "-m",
      "edge_tts",
      "--no-progress",
      "--voice",
      voiceName,
      "-f",
      textFilePath,
      "--write-media",
      outputFilePath,
      "--write-subtitles",
      subtitleFilePath,
    ];

    if (options?.rate) args.push("--rate", options.rate);
    if (options?.pitch) args.push("--pitch", options.pitch);
    if (options?.volume) args.push("--volume", options.volume);

    await new Promise<void>((resolve, reject) => {
      const proc = spawn("python", args, { stdio: ["ignore", "pipe", "pipe"] });
      let stderr = "";

      proc.stderr.on("data", (chunk) => {
        stderr += chunk.toString();
      });

      proc.on("error", (err) => {
        reject(new Error(`Failed to spawn Python edge_tts: ${err.message}`));
      });

      proc.on("close", (code) => {
        if (code === 0) {
          resolve();
        } else {
          reject(new Error(`edge-tts failed with exit code ${code}: ${stderr}`));
        }
      });
    });

    const buffer = await fs.readFile(outputFilePath);
    let subtitleCues: SubtitleCue[] = [];
    let subtitleSrt: string | undefined;
    try {
      const rawSubtitles = await fs.readFile(subtitleFilePath, "utf-8");
      subtitleCues = parseSubtitleCues(rawSubtitles);
      const serialized = serializeCuesToSrt(subtitleCues);
      if (serialized) subtitleSrt = serialized;
    } catch {
      // Subtitles are optional if the CLI version omits them
    }

    return {
      bytes: new Uint8Array(buffer),
      contentType: "audio/mpeg",
      ...(subtitleSrt !== undefined ? { subtitleSrt } : {}),
      subtitleCues,
    };
  } finally {
    // Cleanup temporary files
    await fs.unlink(textFilePath).catch(() => {});
    await fs.unlink(outputFilePath).catch(() => {});
    await fs.unlink(subtitleFilePath).catch(() => {});
  }
}
