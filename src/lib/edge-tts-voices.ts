/**
 * Edge-TTS Neural Voice Catalog
 * Shared constants between client and server.
 */

export const EDGE_TTS_VOICES = [
  { id: "edge-en-US-ChristopherNeural", name: "Christopher (US - Storytelling & Documentary)", voice: "en-US-ChristopherNeural" },
  { id: "edge-en-US-GuyNeural", name: "Guy (US - Casual & Conversational)", voice: "en-US-GuyNeural" },
  { id: "edge-en-US-EricNeural", name: "Eric (US - Energetic & Clear)", voice: "en-US-EricNeural" },
  { id: "edge-en-GB-RyanNeural", name: "Ryan (UK - Refined Storyteller)", voice: "en-GB-RyanNeural" },
  { id: "edge-en-US-JennyNeural", name: "Jenny (US - Warm & Natural Female)", voice: "en-US-JennyNeural" },
  { id: "edge-en-US-AriaNeural", name: "Aria (US - Expressive Female)", voice: "en-US-AriaNeural" },
  { id: "edge-en-GB-SoniaNeural", name: "Sonia (UK - Professional Female)", voice: "en-GB-SoniaNeural" },
  { id: "edge-en-AU-WilliamNeural", name: "William (AU - Australian Male)", voice: "en-AU-WilliamNeural" },
] as const;

export type EdgeTtsVoiceId = (typeof EDGE_TTS_VOICES)[number]["id"];

export function isEdgeTtsVoice(voice: string): boolean {
  return voice.startsWith("edge-") || EDGE_TTS_VOICES.some((v) => v.voice === voice || v.id === voice);
}

export function resolveEdgeVoiceName(voiceId: string): string {
  const match = EDGE_TTS_VOICES.find((v) => v.id === voiceId || v.voice === voiceId);
  return match ? match.voice : "en-US-ChristopherNeural";
}
