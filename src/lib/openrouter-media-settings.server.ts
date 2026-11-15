export type OpenRouterMediaKind = "image" | "audio";

export type OpenRouterMediaConfig = {
  apiKey: string;
  model: string;
};

const SETTING_FIELDS: Record<
  OpenRouterMediaKind,
  { keyId: string; model: string; description: string }
> = {
  image: {
    keyId: "openrouter_image_key_id",
    model: "openrouter_image_model",
    description: "image",
  },
  audio: {
    keyId: "openrouter_audio_key_id",
    model: "openrouter_audio_model",
    description: "audio",
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function getOpenRouterMediaConfig(
  prefs: unknown,
  kind: OpenRouterMediaKind,
): OpenRouterMediaConfig {
  if (!isRecord(prefs)) {
    throw new Error(`Configure an OpenRouter ${kind} model in Settings first.`);
  }
  const fields = SETTING_FIELDS[kind];
  const keyId = prefs[fields.keyId];
  const model = prefs[fields.model];
  if (typeof keyId !== "string" || !keyId.trim() || typeof model !== "string" || !model.trim()) {
    throw new Error(`Choose an OpenRouter key and ${kind} model in Settings first.`);
  }

  const keys = prefs["custom_ai_keys"];
  if (!Array.isArray(keys)) {
    throw new Error("No saved OpenRouter key is available in Settings.");
  }
  const savedKey = keys.find(
    (item): item is Record<string, unknown> =>
      isRecord(item) && item["id"] === keyId && item["provider"] === "openrouter",
  );
  if (!savedKey || savedKey["enabled"] === false) {
    throw new Error(
      "The selected OpenRouter key was removed or disabled. Choose another key in Settings.",
    );
  }
  const apiKey = savedKey["apiKey"];
  if (typeof apiKey !== "string" || !apiKey.trim()) {
    throw new Error("The selected OpenRouter key has no API key configured.");
  }

  return { apiKey, model: model.trim() };
}
