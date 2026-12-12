import { isEdgeTtsVoice } from "./edge-tts-voices.ts";

export function readAutoRenderChannelConfig(dna: unknown): {
  enabled: boolean;
  voice: string;
} {
  if (!dna || typeof dna !== "object" || Array.isArray(dna)) {
    return { enabled: false, voice: "edge-en-US-ChristopherNeural" };
  }
  const obj = dna as Record<string, unknown>;
  const enabled = obj["auto_voiceover_render"] === true;
  const candidateVoice = obj["default_edge_voice"];
  const voice =
    typeof candidateVoice === "string" && isEdgeTtsVoice(candidateVoice)
      ? candidateVoice
      : "edge-en-US-ChristopherNeural";
  return { enabled, voice };
}
