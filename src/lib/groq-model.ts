export const DEFAULT_GROQ_MODEL = "openai/gpt-oss-20b";

const RESTRICTED_GROQ_MODEL = "llama-3.3-70b-versatile";

export function normalizeGroqModel(model: string | null | undefined): string {
  const trimmed = model?.trim() ?? "";
  return !trimmed || trimmed === RESTRICTED_GROQ_MODEL ? DEFAULT_GROQ_MODEL : trimmed;
}
