import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { decryptUserSecret } from "./user-secrets.server.ts";

type Provider = "groq" | "gemini" | "openrouter" | "openai" | "deepseek" | "mistral" | "custom";

const PROVIDER_LABELS: Record<Provider, string> = {
  groq: "Groq",
  gemini: "Gemini",
  openrouter: "OpenRouter",
  openai: "OpenAI",
  deepseek: "DeepSeek",
  mistral: "Mistral",
  custom: "custom",
};

export async function getSavedProviderKey(
  supabase: SupabaseClient<Database>,
  userId: string,
  keyId: string,
  provider: Provider,
) {
  const { data: settings, error } = await supabase
    .from("user_settings")
    .select("prefs")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(`Could not load saved AI provider keys: ${error.message}`);

  const prefs = settings?.prefs;
  if (!prefs || typeof prefs !== "object" || Array.isArray(prefs)) {
    throw new Error("Saved AI provider settings have an invalid format.");
  }
  const keys = (prefs as Record<string, unknown>)["custom_ai_keys"];
  if (!Array.isArray(keys)) throw new Error("Saved AI provider keys have an invalid format.");
  const savedKey = keys.find(
    (item): item is Record<string, unknown> =>
      Boolean(item) &&
      typeof item === "object" &&
      !Array.isArray(item) &&
      (item as Record<string, unknown>)["id"] === keyId,
  );
  if (!savedKey || savedKey["provider"] !== provider || savedKey["enabled"] === false) {
    throw new Error(
      `The saved ${PROVIDER_LABELS[provider]} key could not be found or is disabled.`,
    );
  }
  const apiKey = savedKey["apiKey"];
  if (typeof apiKey !== "string" || !apiKey.trim()) {
    throw new Error(`The saved ${PROVIDER_LABELS[provider]} key has no API key configured.`);
  }
  return decryptUserSecret(apiKey);
}
