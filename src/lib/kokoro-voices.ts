/**
 * Kokoro-82M Neural Voice Catalog
 * Shared constants between client, Render tab, background workers, and MCP tools.
 */

import type { EdgeTtsVoiceId } from "./edge-tts-voices.ts";

export const KOKORO_VOICES = [
  {
    id: "kokoro-am_michael",
    voice: "am_michael",
    name: "Kokoro Michael (US Male - Documentary & Storytelling)",
    fallbackEdgeVoice: "edge-en-US-ChristopherNeural" as EdgeTtsVoiceId,
  },
  {
    id: "kokoro-am_adam",
    voice: "am_adam",
    name: "Kokoro Adam (US Male - Deep & Authoritative)",
    fallbackEdgeVoice: "edge-en-US-GuyNeural" as EdgeTtsVoiceId,
  },
  {
    id: "kokoro-am_fenrir",
    voice: "am_fenrir",
    name: "Kokoro Fenrir (US Male - Dramatic & Intense)",
    fallbackEdgeVoice: "edge-en-US-EricNeural" as EdgeTtsVoiceId,
  },
  {
    id: "kokoro-af_heart",
    voice: "af_heart",
    name: "Kokoro Heart (US Female - Warm & Engaging)",
    fallbackEdgeVoice: "edge-en-US-AriaNeural" as EdgeTtsVoiceId,
  },
  {
    id: "kokoro-af_bella",
    voice: "af_bella",
    name: "Kokoro Bella (US Female - Smooth & Narrative)",
    fallbackEdgeVoice: "edge-en-US-JennyNeural" as EdgeTtsVoiceId,
  },
  {
    id: "kokoro-bm_george",
    voice: "bm_george",
    name: "Kokoro George (UK Male - Refined Essayist)",
    fallbackEdgeVoice: "edge-en-GB-RyanNeural" as EdgeTtsVoiceId,
  },
  {
    id: "kokoro-bf_emma",
    voice: "bf_emma",
    name: "Kokoro Emma (UK Female - Clear & Professional)",
    fallbackEdgeVoice: "edge-en-GB-SoniaNeural" as EdgeTtsVoiceId,
  },
] as const;

export type KokoroVoiceId = (typeof KOKORO_VOICES)[number]["id"];

export function isKokoroVoice(voice: string): boolean {
  return (
    voice.startsWith("kokoro-") ||
    KOKORO_VOICES.some((item) => item.id === voice || item.voice === voice)
  );
}

export function resolveKokoroVoice(voiceId: string): {
  id: KokoroVoiceId;
  voice: string;
  fallbackEdgeVoice: EdgeTtsVoiceId;
} {
  const match = KOKORO_VOICES.find((item) => item.id === voiceId || item.voice === voiceId);
  if (match) {
    return {
      id: match.id,
      voice: match.voice,
      fallbackEdgeVoice: match.fallbackEdgeVoice,
    };
  }
  const stripped = voiceId.startsWith("kokoro-") ? voiceId.slice("kokoro-".length) : voiceId;
  return {
    id: "kokoro-am_michael",
    voice: /^[a-z0-9_]{2,40}$/i.test(stripped) ? stripped : "am_michael",
    fallbackEdgeVoice: "edge-en-US-ChristopherNeural",
  };
}
