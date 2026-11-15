export const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";

export function normalizeGeminiModel(model?: string): string {
  const configured = model?.trim();
  if (
    !configured ||
    configured === "gemini-2.5-flash" ||
    configured === "models/gemini-2.5-flash"
  ) {
    return DEFAULT_GEMINI_MODEL;
  }
  return configured;
}
