import { isEdgeTtsVoice } from "./edge-tts-voices.ts";
import { isKokoroVoice } from "./kokoro-voices.ts";

export type AutoHandoffPhase = "voiceover" | "images" | "queue";

/** One tick should do one slice. Image generation stays on the images phase until none remain. */
export function nextAutoHandoffPhase(
  phase: AutoHandoffPhase,
  imagesRemaining: number,
  skipped: boolean,
): "images" | "queue" | "done" {
  if (skipped) return "done";
  if (phase === "voiceover") return "images";
  if (phase === "images") return imagesRemaining > 0 ? "images" : "queue";
  return "done";
}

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
    typeof candidateVoice === "string" &&
    (isEdgeTtsVoice(candidateVoice) || isKokoroVoice(candidateVoice))
      ? candidateVoice
      : "edge-en-US-ChristopherNeural";
  return { enabled, voice };
}
