export type GeneratedMusic = {
  audio: Uint8Array;
  contentType: "audio/mpeg" | "audio/wav";
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function findAudioCandidate(payload: unknown): { data: string; mimeType: string } | null {
  if (!isRecord(payload)) return null;

  const outputAudio = payload["output_audio"];
  if (isRecord(outputAudio) && typeof outputAudio["data"] === "string") {
    return {
      data: outputAudio["data"],
      mimeType: typeof outputAudio["mime_type"] === "string" ? outputAudio["mime_type"] : "",
    };
  }

  const steps = Array.isArray(payload["steps"]) ? payload["steps"] : [];
  for (const step of steps) {
    if (!isRecord(step) || !Array.isArray(step["content"])) continue;
    for (const item of step["content"]) {
      if (isRecord(item) && item["type"] === "audio" && typeof item["data"] === "string") {
        return {
          data: item["data"],
          mimeType: typeof item["mime_type"] === "string" ? item["mime_type"] : "",
        };
      }
    }
  }

  return null;
}

export function extractGeminiAudio(
  payload: unknown,
  maxBytes = 20 * 1024 * 1024,
  kind: "music" | "voiceover" = "music",
): GeneratedMusic {
  const label = kind === "music" ? "music" : "voiceover";
  const candidate = findAudioCandidate(payload);
  if (!candidate) throw new Error(`Gemini did not return generated ${label} audio.`);

  const contentType =
    candidate.mimeType === "audio/mpeg" || candidate.mimeType === "audio/mp3"
      ? "audio/mpeg"
      : candidate.mimeType === "audio/wav" || candidate.mimeType === "audio/x-wav"
        ? "audio/wav"
        : null;
  if (!contentType) throw new Error(`Gemini returned an unsupported ${label} format.`);

  const base64 = candidate.data.replace(/\s/g, "");
  if (
    !base64 ||
    base64.length > Math.ceil((maxBytes * 4) / 3) + 8 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)
  ) {
    throw new Error(`Generated ${label} is empty, invalid, or too large.`);
  }

  let binary: string;
  try {
    binary = atob(base64);
  } catch {
    throw new Error(`Gemini returned invalid ${label} data.`);
  }
  if (!binary.length || binary.length > maxBytes) {
    throw new Error(`Generated ${label} exceeded the allowed file size.`);
  }

  const audio = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) audio[index] = binary.charCodeAt(index);

  const isWav =
    audio.length >= 12 &&
    String.fromCharCode(...audio.subarray(0, 4)) === "RIFF" &&
    String.fromCharCode(...audio.subarray(8, 12)) === "WAVE";
  const isMp3 =
    audio.length >= 3 &&
    ((audio[0] === 0x49 && audio[1] === 0x44 && audio[2] === 0x33) ||
      (audio[0] === 0xff && (audio[1]! & 0xe0) === 0xe0));
  if (!(contentType === "audio/wav" && isWav) && !(contentType === "audio/mpeg" && isMp3)) {
    throw new Error(`Gemini returned audio that does not match its declared ${label} format.`);
  }

  return { audio, contentType };
}

export function extractLyriaAudio(payload: unknown, maxBytes = 20 * 1024 * 1024): GeneratedMusic {
  return extractGeminiAudio(payload, maxBytes, "music");
}
