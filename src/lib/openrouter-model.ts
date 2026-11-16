export const DEFAULT_OPENROUTER_MODEL = "openrouter/free";

const LEGACY_OPENROUTER_MODELS = new Set(["google/gemma-3-27b-it"]);

export function normalizeOpenRouterModel(model: string | null | undefined): string {
  const trimmed = model?.trim() ?? "";
  return !trimmed || LEGACY_OPENROUTER_MODELS.has(trimmed) ? DEFAULT_OPENROUTER_MODEL : trimmed;
}
