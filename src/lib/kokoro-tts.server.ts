import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { probeAudio } from "@/lib/rendering/audio";
import { serializeCuesToSrt, splitNarrationIntoCaptionChunks, type SubtitleCue } from "@/lib/subtitles";
import { synthesizeEdgeTts } from "@/lib/edge-tts.server";
import {
  isKokoroVoice,
  KOKORO_VOICES,
  resolveKokoroVoice,
  type KokoroVoiceId,
} from "@/lib/kokoro-voices";

export { isKokoroVoice, KOKORO_VOICES, resolveKokoroVoice, type KokoroVoiceId };

type KokoroTimestampChunk = {
  text?: string;
  start_time?: number;
  end_time?: number;
};

type KokoroCaptionedPayload = {
  audio?: string; // base64
  timestamps?: KokoroTimestampChunk[];
};

function buildEstimatedSrt(text: string, durationSeconds: number): {
  subtitleSrt?: string;
  subtitleCues: SubtitleCue[];
} {
  const sentences = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const chunks =
    sentences.length >= 2
      ? splitNarrationIntoCaptionChunks(text, Math.max(2, durationSeconds), 7)
      : splitNarrationIntoCaptionChunks(text, Math.max(2, durationSeconds), 5);
  const subtitleCues: SubtitleCue[] = chunks.map((chunk, idx) => ({
    index: idx + 1,
    start: chunk.start,
    end: chunk.end,
    text: chunk.word,
  }));
  const srt = serializeCuesToSrt(subtitleCues);
  return {
    ...(srt ? { subtitleSrt: srt } : {}),
    subtitleCues,
  };
}

function buildSrtFromWordTimestamps(timestamps: KokoroTimestampChunk[]): {
  subtitleSrt?: string;
  subtitleCues: SubtitleCue[];
} {
  const cues: SubtitleCue[] = [];
  let words: string[] = [];
  let chunkStart: number | null = null;
  let chunkEnd = 0;

  for (const item of timestamps) {
    const word = item.text?.trim();
    if (!word) continue;
    const start = typeof item.start_time === "number" ? item.start_time : chunkEnd;
    const end = typeof item.end_time === "number" ? Math.max(start + 0.08, item.end_time) : start + 0.25;
    if (chunkStart === null) chunkStart = start;
    words.push(word);
    chunkEnd = end;

    if (words.length >= 5 || /[.!?]$/.test(word)) {
      cues.push({
        index: cues.length + 1,
        start: chunkStart,
        end: chunkEnd,
        text: words.join(" "),
      });
      words = [];
      chunkStart = null;
    }
  }
  if (words.length > 0 && chunkStart !== null) {
    cues.push({
      index: cues.length + 1,
      start: chunkStart,
      end: Math.max(chunkStart + 0.2, chunkEnd),
      text: words.join(" "),
    });
  }

  const srt = serializeCuesToSrt(cues);
  return {
    ...(srt ? { subtitleSrt: srt } : {}),
    subtitleCues: cues,
  };
}

async function synthesizeViaKokoroServer(
  baseUrl: string,
  text: string,
  voiceName: string,
  speed: number,
): Promise<{
  bytes: Uint8Array;
  contentType: "audio/mpeg" | "audio/wav";
  subtitleSrt?: string;
  subtitleCues: SubtitleCue[];
}> {
  const normalizedBase = baseUrl.replace(/\/+$/, "");

  // 1. Try Kokoro-FastAPI captioned_speech endpoint first for word-level SRT alignment
  try {
    const captionedRes = await fetch(`${normalizedBase}/dev/captioned_speech`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "kokoro",
        input: text,
        voice: voiceName,
        speed,
        response_format: "mp3",
      }),
      signal: AbortSignal.timeout(180_000),
    });
    if (captionedRes.ok) {
      const payload = (await captionedRes.json()) as KokoroCaptionedPayload;
      if (typeof payload.audio === "string" && payload.audio.length > 32) {
        const bytes = new Uint8Array(Buffer.from(payload.audio, "base64"));
        const synced = Array.isArray(payload.timestamps)
          ? buildSrtFromWordTimestamps(payload.timestamps)
          : { subtitleCues: [] };
        return {
          bytes,
          contentType: "audio/mpeg",
          ...synced,
        };
      }
    }
  } catch {
    // Fall through to standard /v1/audio/speech endpoint
  }

  // 2. Standard OpenAI-compatible /v1/audio/speech endpoint
  const speechRes = await fetch(`${normalizedBase}/v1/audio/speech`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "kokoro",
      input: text,
      voice: voiceName,
      speed,
      response_format: "mp3",
    }),
    signal: AbortSignal.timeout(180_000),
  });
  if (!speechRes.ok) {
    throw new Error(`Kokoro server returned HTTP ${speechRes.status}`);
  }
  const bytes = new Uint8Array(await speechRes.arrayBuffer());
  if (bytes.byteLength < 256) {
    throw new Error("Kokoro server returned an empty audio stream.");
  }

  const tempFile = path.join(
    os.tmpdir(),
    `kokoro_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.mp3`,
  );
  let duration = Math.max(2, text.split(/\s+/).length / 2.5);
  try {
    await fs.writeFile(tempFile, bytes);
    const probe = await probeAudio(tempFile);
    if (probe.duration > 0) duration = probe.duration;
  } catch {
    // Keep word-rate estimate if ffprobe is unavailable
  } finally {
    await fs.unlink(tempFile).catch(() => {});
  }

  const estimated = buildEstimatedSrt(text, duration);
  return {
    bytes,
    contentType: "audio/mpeg",
    ...estimated,
  };
}

let cachedKokoroInstance: {
  generate: (text: string, options: { voice: string; speed?: number }) => Promise<{
    toBlob?: () => Blob;
    audio: Float32Array;
    sampling_rate: number;
  }>;
} | null = null;

function encodePcm16Wav(samples: Float32Array, sampleRate: number): Uint8Array {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);
  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeString(0, "RIFF");
  view.setUint32(4, 36 + numSamples * 2, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, numSamples * 2, true);
  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return new Uint8Array(buffer);
}

async function synthesizeViaKokoroJs(
  text: string,
  voiceName: string,
  speed: number,
): Promise<{
  bytes: Uint8Array;
  contentType: "audio/wav";
  subtitleSrt?: string;
  subtitleCues: SubtitleCue[];
}> {
  if (!cachedKokoroInstance) {
    const specifier = ["kokoro", "js"].join("-");
    const mod = (await import(/* @vite-ignore */ specifier)) as {
      KokoroTTS: {
        from_pretrained: (
          modelId: string,
          opts?: { dtype?: string },
        ) => Promise<typeof cachedKokoroInstance>;
      };
    };
    const modelId = process.env["KOKORO_MODEL_ID"]?.trim() || "onnx-community/Kokoro-82M-v1.0-ONNX";
    const dtype = process.env["KOKORO_DTYPE"]?.trim() || "q8";
    cachedKokoroInstance = await mod.KokoroTTS.from_pretrained(modelId, { dtype });
  }
  const result = await cachedKokoroInstance!.generate(text, { voice: voiceName, speed });
  const bytes = encodePcm16Wav(result.audio, result.sampling_rate || 24_000);
  const duration = result.audio.length / (result.sampling_rate || 24_000);
  const estimated = buildEstimatedSrt(text, duration);
  return {
    bytes,
    contentType: "audio/wav",
    ...estimated,
  };
}

/**
 * Synthesizes narration using Kokoro-82M (via KOKORO_BASE_URL sidecar or optional kokoro-js),
 * falling back cleanly to free Microsoft Edge-TTS when no Kokoro runtime is available.
 */
export async function synthesizeKokoroTts(
  text: string,
  voiceId: string = "kokoro-am_michael",
  options?: { speed?: number },
): Promise<{
  bytes: Uint8Array;
  contentType: "audio/mpeg" | "audio/wav";
  subtitleSrt?: string;
  subtitleCues: SubtitleCue[];
  engineUsed: "kokoro_server" | "kokoro_js" | "edge_fallback";
  resolvedVoice: string;
}> {
  const cleanText = text.trim();
  if (!cleanText) {
    throw new Error("Text is required for Kokoro TTS synthesis.");
  }
  const resolved = resolveKokoroVoice(voiceId);
  const speed = options?.speed && options.speed >= 0.6 && options.speed <= 1.5 ? options.speed : 1.0;

  const baseUrl = process.env["KOKORO_BASE_URL"]?.trim();
  if (baseUrl) {
    try {
      const serverOut = await synthesizeViaKokoroServer(baseUrl, cleanText, resolved.voice, speed);
      return {
        ...serverOut,
        engineUsed: "kokoro_server",
        resolvedVoice: resolved.voice,
      };
    } catch (err) {
      console.warn(
        "[kokoro-tts] Sidecar unavailable, trying in-process or Edge-TTS fallback:",
        err instanceof Error ? err.message : err,
      );
    }
  }

  if (process.env["ENABLE_IN_PROCESS_KOKORO"] === "true") {
    try {
      const jsOut = await synthesizeViaKokoroJs(cleanText, resolved.voice, speed);
      return {
        ...jsOut,
        engineUsed: "kokoro_js",
        resolvedVoice: resolved.voice,
      };
    } catch (err) {
      console.warn(
        "[kokoro-tts] In-process kokoro-js unavailable, falling back to Edge-TTS:",
        err instanceof Error ? err.message : err,
      );
    }
  }

  const edgeOut = await synthesizeEdgeTts(cleanText, resolved.fallbackEdgeVoice, { rate: "+4%" });
  return {
    bytes: edgeOut.bytes,
    contentType: "audio/mpeg",
    ...(edgeOut.subtitleSrt ? { subtitleSrt: edgeOut.subtitleSrt } : {}),
    subtitleCues: edgeOut.subtitleCues,
    engineUsed: "edge_fallback",
    resolvedVoice: resolved.fallbackEdgeVoice,
  };
}
