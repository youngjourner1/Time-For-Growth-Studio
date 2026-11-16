export const DEFAULT_GROQ_MODEL = "openai/gpt-oss-20b";

const RESTRICTED_GROQ_MODELS = new Set(["llama-3.3-70b-versatile", "llama-3.1-8b-instant"]);

export function normalizeGroqModel(model: string | null | undefined): string {
  const trimmed = model?.trim() ?? "";
  return !trimmed || RESTRICTED_GROQ_MODELS.has(trimmed) ? DEFAULT_GROQ_MODEL : trimmed;
}
