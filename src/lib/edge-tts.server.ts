/**
 * Edge-TTS Free Neural Voice Synthesis
 * Uses Microsoft Edge's Neural Text-to-Speech via the python edge-tts CLI.
 * 100% free, studio-grade quality, no API keys or cloud tokens required.
 */

import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

export const EDGE_TTS_VOICES = [
  { id: "edge-en-US-ChristopherNeural", name: "Christopher (Documentary Narrator - US)", voice: "en-US-ChristopherNeural" },
  { id: "edge-en-US-GuyNeural", name: "Guy (Conversational Male - US)", voice: "en-US-GuyNeural" },
  { id: "edge-en-US-EricNeural", name: "Eric (Energetic & Clear - US)", voice: "en-US-EricNeural" },
  { id: "edge-en-GB-RyanNeural", name: "Ryan (Refined British Storyteller)", voice: "en-GB-RyanNeural" },
  { id: "edge-en-US-JennyNeural", name: "Jenny (Warm & Natural Female - US)", voice: "en-US-JennyNeural" },
  { id: "edge-en-US-AriaNeural", name: "Aria (Expressive Female - US)", voice: "en-US-AriaNeural" },
  { id: "edge-en-GB-SoniaNeural", name: "Sonia (Professional British Female)", voice: "en-GB-SoniaNeural" },
  { id: "edge-en-AU-WilliamNeural", name: "William (Australian Male)", voice: "en-AU-WilliamNeural" },
] as const;

export type EdgeTtsVoiceId = (typeof EDGE_TTS_VOICES)[number]["id"];

export function isEdgeTtsVoice(voice: string): boolean {
  return voice.startsWith("edge-") || EDGE_TTS_VOICES.some((v) => v.voice === voice);
}

export function resolveEdgeVoiceName(voiceId: string): string {
  const match = EDGE_TTS_VOICES.find((v) => v.id === voiceId || v.voice === voiceId);
  return match ? match.voice : "en-US-ChristopherNeural";
}

/**
 * Synthesizes text into MP3 audio bytes using Edge-TTS.
 */
export async function synthesizeEdgeTts(
  text: string,
  voiceId: string = "edge-en-US-ChristopherNeural",
  options?: { rate?: string; pitch?: string; volume?: string },
): Promise<{ bytes: Uint8Array; contentType: string }> {
  const cleanText = text.trim();
  if (!cleanText) {
    throw new Error("Text is required for Edge-TTS synthesis.");
  }

  const voiceName = resolveEdgeVoiceName(voiceId);
  const tempDir = os.tmpdir();
  const filePrefix = `edge_tts_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const textFilePath = path.join(tempDir, `${filePrefix}.txt`);
  const outputFilePath = path.join(tempDir, `${filePrefix}.mp3`);

  await fs.writeFile(textFilePath, cleanText, "utf-8");

  try {
    const args = ["-m", "edge_tts", "--voice", voiceName, "-f", textFilePath, "--write-media", outputFilePath];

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
    return {
      bytes: new Uint8Array(buffer),
      contentType: "audio/mpeg",
    };
  } finally {
    // Cleanup temporary files
    await fs.unlink(textFilePath).catch(() => {});
    await fs.unlink(outputFilePath).catch(() => {});
  }
}
