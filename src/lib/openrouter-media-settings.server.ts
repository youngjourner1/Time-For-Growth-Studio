export type MediaProvider = "openrouter" | "gemini";
export type MediaKind = "image" | "audio";

export type MediaConfig = {
  apiKey: string;
  model: string;
  provider: MediaProvider;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function savedKeyFor(
  prefs: Record<string, unknown>,
  provider: MediaProvider,
  keyId: string,
): string {
  const keys = prefs["custom_ai_keys"];
  if (!Array.isArray(keys)) throw new Error(`No saved ${provider} key is available in Settings.`);
  const savedKey = keys.find(
    (item): item is Record<string, unknown> =>
      isRecord(item) && item["id"] === keyId && item["provider"] === provider,
  );
  if (!savedKey || savedKey["enabled"] === false) {
    throw new Error(`The selected ${provider} key was removed or disabled. Choose another key.`);
  }
  const apiKey = savedKey["apiKey"];
  if (typeof apiKey !== "string" || !apiKey.trim()) {
    throw new Error(`The selected ${provider} key has no API key configured.`);
  }
  return apiKey;
}

export function getMediaConfig(prefsValue: unknown, kind: MediaKind): MediaConfig {
  if (!isRecord(prefsValue)) {
    throw new Error(`Configure an image or voice model in Settings first.`);
  }

  const oldKeyIdField = `openrouter_${kind}_key_id`;
  const oldModelField = `openrouter_${kind}_model`;
  const providerValue = prefsValue[`${kind}_provider`];
  const provider: MediaProvider =
    providerValue === "gemini" || providerValue === "openrouter" ? providerValue : "openrouter";
  const keyIdValue = prefsValue[`${kind}_key_id`] ?? prefsValue[oldKeyIdField];
  const modelValue = prefsValue[`${kind}_model`] ?? prefsValue[oldModelField];
  if (
    typeof keyIdValue !== "string" ||
    !keyIdValue.trim() ||
    typeof modelValue !== "string" ||
    !modelValue.trim()
  ) {
    throw new Error(`Choose a ${provider} key and ${kind} model in Settings first.`);
  }

  return {
    provider,
    model: modelValue.trim(),
    apiKey: savedKeyFor(prefsValue, provider, keyIdValue),
  };
}

export function getOpenRouterMediaConfig(prefs: unknown, kind: MediaKind): Omit<MediaConfig, "provider"> {
  const config = getMediaConfig(prefs, kind);
  if (config.provider !== "openrouter") {
    throw new Error(`Choose an OpenRouter ${kind} model in Settings first.`);
  }
  return { apiKey: config.apiKey, model: config.model };
}

export function getGeminiMusicConfig(prefsValue: unknown): Omit<MediaConfig, "provider"> {
  if (!isRecord(prefsValue)) throw new Error("Choose a Gemini music key in Settings first.");
  const keys = prefsValue["custom_ai_keys"];
  if (!Array.isArray(keys)) throw new Error("No saved Gemini key is available in Settings.");

  const selectedKeyId = prefsValue["gemini_music_key_id"];
  const savedKey =
    typeof selectedKeyId === "string" && selectedKeyId.trim()
      ? keys.find(
          (item): item is Record<string, unknown> =>
            isRecord(item) && item["id"] === selectedKeyId && item["provider"] === "gemini",
        )
      : keys.find(
          (item): item is Record<string, unknown> =>
            isRecord(item) &&
            item["provider"] === "gemini" &&
            item["enabled"] !== false &&
            typeof item["apiKey"] === "string" &&
            Boolean(item["apiKey"].trim()),
        );
  if (!savedKey || savedKey["enabled"] === false) {
    throw new Error("The selected Gemini music key was removed or disabled. Choose another key.");
  }
  const apiKey = savedKey["apiKey"];
  if (typeof apiKey !== "string" || !apiKey.trim()) {
    throw new Error("The selected Gemini music key has no API key configured.");
  }
  const modelValue = prefsValue["gemini_music_model"];
  const model =
    typeof modelValue === "string" && modelValue.trim()
      ? modelValue.trim()
      : "lyria-3-clip-preview";
  return { apiKey, model };
}
