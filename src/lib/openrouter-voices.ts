export const OPENROUTER_VOICES = ["alloy", "echo", "fable", "onyx", "nova", "shimmer"] as const;
export type OpenRouterVoice = (typeof OPENROUTER_VOICES)[number];
