import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { getProjectPublishBlockers } from "@/lib/publishing/gates";
import type { Json } from "@/integrations/supabase/types";
import {
  parseOpenAiCompatibleModelCatalog,
  parseOpenRouterAudioModelCatalog,
  parseOpenRouterImageModelCatalog,
  parseOpenRouterModelCatalog,
} from "@/lib/openrouter-models";
import {
  parseGeminiImageModelCatalog,
  parseGeminiModelCatalog,
  parseGeminiTtsModelCatalog,
} from "@/lib/gemini-models";
import { fetchWithProviderRetry, openRouterHeaders } from "@/lib/provider-http";
import { z } from "zod";

const Id = z.object({ id: z.string().uuid() });
const KeyProvider = z.enum([
  "groq",
  "gemini",
  "openrouter",
  "openai",
  "deepseek",
  "mistral",
  "custom",
]);
const CatalogProvider = z.enum(["groq", "gemini", "openrouter", "openai", "deepseek", "mistral"]);
const MODEL_CATALOG_URLS = {
  groq: "https://api.groq.com/openai/v1/models",
  openai: "https://api.openai.com/v1/models",
  deepseek: "https://api.deepseek.com/models",
  mistral: "https://api.mistral.ai/v1/models",
} as const;
const PROVIDER_LABELS: Record<z.infer<typeof KeyProvider>, string> = {
  groq: "Groq",
  gemini: "Gemini",
  openrouter: "OpenRouter",
  openai: "OpenAI",
  deepseek: "DeepSeek",
  mistral: "Mistral",
  custom: "custom",
};

function fail(message: string, error: { message: string } | null) {
  if (error) throw new Error(`${message}: ${error.message}`);
}

function isMissingOptionalV2Table(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const dbError = error as { code?: string; message?: string };
  return (
    dbError.code === "42P01" ||
    dbError.code === "42703" ||
    dbError.code === "PGRST205" ||
    dbError.code === "PGRST204" ||
    dbError.code === "PGRST202" ||
    /Could not find the table|Could not find the column|Could not find the function|column .* does not exist|schema cache/i.test(
      dbError.message ?? "",
    )
  );
}

function failUnlessOptionalV2SchemaMissing(
  message: string,
  error: { message: string; code?: string } | null,
) {
  if (error && !isMissingOptionalV2Table(error)) {
    throw new Error(`${message}: ${error.message}`);
  }
}

function publicSettings(value: unknown): Record<string, Json> {
  if (value == null) return { custom_ai_keys: [] };
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Saved settings have an invalid format.");
  }

  const prefs = { ...(value as Record<string, Json>) };
  delete prefs["youtube_api_key"];
  const keys = prefs["custom_ai_keys"];
  if (keys === undefined) {
    prefs["custom_ai_keys"] = [];
    return prefs;
  }
  if (!Array.isArray(keys)) throw new Error("Saved AI provider keys have an invalid format.");

  prefs["custom_ai_keys"] = keys.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error("A saved AI provider key is invalid.");
    }
    const { apiKey, ...metadata } = item as Record<string, Json>;
    return {
      ...metadata,
      keyConfigured: typeof apiKey === "string" && Boolean(apiKey.trim()),
    } as Json;
  });
  return prefs;
}

function hasServerKey(...names: string[]): boolean {
  return names.some((name) => {
    if (process.env[name]?.trim()) return true;
    return Array.from({ length: 9 }, (_, index) =>
      process.env[`${name}_${index + 2}`]?.trim(),
    ).some(Boolean);
  });
}

async function getSavedProviderKey(
  supabase: any,
  userId: string,
  keyId: string,
  provider: z.infer<typeof KeyProvider>,
) {
  const { data: settings, error } = await supabase
    .from("user_settings")
    .select("prefs")
    .eq("user_id", userId)
    .maybeSingle();
  fail("Could not load saved AI provider keys", error);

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
  const { decryptUserSecret } = await import("@/lib/user-secrets.server");
  return decryptUserSecret(apiKey);
}

export const getAiProviderStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    let customKeys: any[] = [];
    let savedPrefs: Record<string, unknown> = {};
    try {
      const { data: userSettings } = await context.supabase
        .from("user_settings")
        .select("prefs")
        .eq("user_id", context.userId)
        .maybeSingle();
      if (
        userSettings?.prefs &&
        typeof userSettings.prefs === "object" &&
        !Array.isArray(userSettings.prefs)
      ) {
        savedPrefs = userSettings.prefs as Record<string, unknown>;
      }
      customKeys = (savedPrefs["custom_ai_keys"] ?? []) as any[];
    } catch {
      // Fallback if settings table query fails
    }

    const enabledCustom = customKeys.filter((k) => k.enabled !== false && k.apiKey?.trim());
    const imageProvider = savedPrefs["image_provider"] === "gemini" ? "gemini" : "openrouter";
    const audioProvider = savedPrefs["audio_provider"] === "gemini" ? "gemini" : "openrouter";
    const imageKeyId = savedPrefs["image_key_id"] ?? savedPrefs["openrouter_image_key_id"];
    const imageModel = savedPrefs["image_model"] ?? savedPrefs["openrouter_image_model"];
    const audioKeyId = savedPrefs["audio_key_id"] ?? savedPrefs["openrouter_audio_key_id"];
    const audioModel = savedPrefs["audio_model"] ?? savedPrefs["openrouter_audio_model"];
    const imagesConfigured =
      typeof imageKeyId === "string" &&
      Boolean(imageKeyId.trim()) &&
      typeof imageModel === "string" &&
      Boolean(imageModel.trim()) &&
      enabledCustom.some((key) => key.id === imageKeyId && key.provider === imageProvider);
    const voiceConfigured =
      typeof audioKeyId === "string" &&
      Boolean(audioKeyId.trim()) &&
      typeof audioModel === "string" &&
      Boolean(audioModel.trim()) &&
      enabledCustom.some((key) => key.id === audioKeyId && key.provider === audioProvider);
    const paidFallback =
      process.env["AI_ALLOW_PAID_FALLBACK"] === "true" &&
      process.env["AI_DISABLE_PAID_FALLBACK"] !== "true";

    return {
      gemini:
        hasServerKey("GEMINI_API_KEY", "Gemini") ||
        enabledCustom.some((k) => k.provider === "gemini"),
      openrouter:
        hasServerKey("OPENROUTER_API_KEY", "Openrouter") ||
        enabledCustom.some((k) => k.provider === "openrouter"),
      openai:
        (paidFallback && hasServerKey("OPENAI_API_KEY", "Openai")) ||
        enabledCustom.some((k) => k.provider === "openai"),
      groq:
        hasServerKey("GROQ_API_KEY", "Groq") || enabledCustom.some((k) => k.provider === "groq"),
      deepseek: enabledCustom.some((k) => k.provider === "deepseek"),
      mistral: enabledCustom.some((k) => k.provider === "mistral"),
      ollama:
        Boolean(process.env["OLLAMA_BASE_URL"]?.trim()) ||
        enabledCustom.some((k) => k.provider === "custom"),
      paidFallback,
      imageProvider,
      audioProvider,
      imagesConfigured,
      voiceConfigured,
      openrouterImagesConfigured:
        typeof savedPrefs["openrouter_image_key_id"] === "string" &&
        Boolean((savedPrefs["openrouter_image_key_id"] as string).trim()) &&
        typeof savedPrefs["openrouter_image_model"] === "string" &&
        Boolean((savedPrefs["openrouter_image_model"] as string).trim()) &&
        enabledCustom.some(
          (key) =>
            key.id === savedPrefs["openrouter_image_key_id"] && key.provider === "openrouter",
        ),
      openrouterVoiceConfigured:
        typeof savedPrefs["openrouter_audio_key_id"] === "string" &&
        Boolean((savedPrefs["openrouter_audio_key_id"] as string).trim()) &&
        typeof savedPrefs["openrouter_audio_model"] === "string" &&
        Boolean((savedPrefs["openrouter_audio_model"] as string).trim()) &&
        enabledCustom.some(
          (key) =>
            key.id === savedPrefs["openrouter_audio_key_id"] && key.provider === "openrouter",
        ),
      customKeysCount: enabledCustom.length,
      customProviders: enabledCustom.map((k) => k.label || `${k.provider} (${k.model})`),
    };
  });

export const testAiKey = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        provider: z.enum([
          "groq",
          "gemini",
          "openrouter",
          "openai",
          "deepseek",
          "mistral",
          "custom",
        ]),
        model: z.string().min(1),
        apiKey: z.string(),
        baseUrl: z.string().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { testAiProvider } = await import("@/lib/ai.server");
    return await testAiProvider(data as any);
  });

export const getOpenRouterModels = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    const response = await fetchWithProviderRetry(
      "https://openrouter.ai/api/v1/models",
      { headers: openRouterHeaders(undefined, { Accept: "application/json" }) },
      { timeoutMs: 15_000 },
    );
    if (!response.ok) {
      throw new Error(`Could not load the OpenRouter model catalog (${response.status}).`);
    }
    return parseOpenRouterModelCatalog(await response.json());
  });

export const getGeminiModels = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ keyId: z.string().min(1).max(100) }).parse(d))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const apiKey = await getSavedProviderKey(
      context.supabase,
      context.userId,
      data.keyId,
      "gemini",
    );
    const response = await fetchWithProviderRetry(
      "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000",
      {
        headers: { Accept: "application/json", "x-goog-api-key": apiKey },
      },
      { timeoutMs: 15_000 },
    );
    if (!response.ok) {
      throw new Error(`Could not load the Gemini model catalog (${response.status}).`);
    }
    return parseGeminiModelCatalog(await response.json());
  });

export const getGeminiImageModels = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ keyId: z.string().min(1).max(100) }).parse(d))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const apiKey = await getSavedProviderKey(
      context.supabase,
      context.userId,
      data.keyId,
      "gemini",
    );
    const response = await fetchWithProviderRetry(
      "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000",
      {
        headers: { Accept: "application/json", "x-goog-api-key": apiKey },
      },
      { timeoutMs: 15_000 },
    );
    if (!response.ok) {
      throw new Error(`Could not load the Gemini image model catalog (${response.status}).`);
    }
    return parseGeminiImageModelCatalog(await response.json());
  });

export const getGeminiTtsModels = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ keyId: z.string().min(1).max(100) }).parse(d))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const apiKey = await getSavedProviderKey(
      context.supabase,
      context.userId,
      data.keyId,
      "gemini",
    );
    const response = await fetchWithProviderRetry(
      "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000",
      {
        headers: { Accept: "application/json", "x-goog-api-key": apiKey },
      },
      { timeoutMs: 15_000 },
    );
    if (!response.ok) {
      throw new Error(`Could not load the Gemini speech model catalog (${response.status}).`);
    }
    return parseGeminiTtsModelCatalog(await response.json());
  });

export const getSavedProviderModels = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        keyId: z.string().min(1).max(100),
        provider: KeyProvider,
      })
      .parse(d),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    if (data.provider === "custom") return [];
    const apiKey = await getSavedProviderKey(
      context.supabase,
      context.userId,
      data.keyId,
      data.provider,
    );
    if (data.provider === "gemini") {
      const response = await fetchWithProviderRetry(
        "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000",
        {
          headers: { Accept: "application/json", "x-goog-api-key": apiKey },
        },
        { timeoutMs: 15_000 },
      );
      if (!response.ok) {
        throw new Error(`Could not load the Gemini model catalog (${response.status}).`);
      }
      return parseGeminiModelCatalog(await response.json());
    }

    const response =
      data.provider === "openrouter"
        ? await fetchWithProviderRetry(
            "https://openrouter.ai/api/v1/models",
            { headers: openRouterHeaders(apiKey, { Accept: "application/json" }) },
            { timeoutMs: 15_000 },
          )
        : await fetchWithProviderRetry(
            MODEL_CATALOG_URLS[data.provider],
            {
              headers: { Accept: "application/json", Authorization: `Bearer ${apiKey}` },
            },
            { timeoutMs: 15_000 },
          );
    if (!response.ok) {
      throw new Error(
        `Could not load the ${PROVIDER_LABELS[data.provider]} model catalog (${response.status}).`,
      );
    }
    const payload = await response.json();
    return data.provider === "openrouter"
      ? parseOpenRouterModelCatalog(payload)
      : parseOpenAiCompatibleModelCatalog(payload);
  });

export const getOpenRouterImageModels = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    const response = await fetchWithProviderRetry(
      "https://openrouter.ai/api/v1/images/models",
      { headers: openRouterHeaders(undefined, { Accept: "application/json" }) },
      { timeoutMs: 15_000 },
    );
    if (!response.ok) {
      throw new Error(`Could not load the OpenRouter image model catalog (${response.status}).`);
    }
    return parseOpenRouterImageModelCatalog(await response.json());
  });

export const getOpenRouterAudioModels = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    const response = await fetchWithProviderRetry(
      "https://openrouter.ai/api/v1/models?output_modalities=audio",
      { headers: openRouterHeaders(undefined, { Accept: "application/json" }) },
      { timeoutMs: 15_000 },
    );
    if (!response.ok) {
      throw new Error(`Could not load the OpenRouter audio model catalog (${response.status}).`);
    }
    return parseOpenRouterAudioModelCatalog(await response.json());
  });

export const testSavedGeminiModel = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        keyId: z.string().min(1).max(100),
        model: z.string().trim().min(1).max(200),
      })
      .parse(d),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const apiKey = await getSavedProviderKey(
      context.supabase,
      context.userId,
      data.keyId,
      "gemini",
    );
    const { testAiProvider } = await import("@/lib/ai.server");
    return testAiProvider({
      id: data.keyId,
      provider: "gemini",
      model: data.model,
      apiKey,
    });
  });

export const testSavedProviderModel = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        keyId: z.string().min(1).max(100),
        model: z.string().trim().min(1).max(200),
        provider: CatalogProvider,
      })
      .parse(d),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const apiKey = await getSavedProviderKey(
      context.supabase,
      context.userId,
      data.keyId,
      data.provider,
    );
    const { data: settings, error } = await context.supabase
      .from("user_settings")
      .select("prefs")
      .eq("user_id", context.userId)
      .maybeSingle();
    fail("Could not load saved AI provider keys", error);
    const prefs =
      settings?.prefs && typeof settings.prefs === "object" && !Array.isArray(settings.prefs)
        ? (settings.prefs as Record<string, unknown>)
        : {};
    const keys = Array.isArray(prefs["custom_ai_keys"]) ? prefs["custom_ai_keys"] : [];
    const savedKey = keys.find(
      (item): item is Record<string, unknown> =>
        Boolean(item) &&
        typeof item === "object" &&
        !Array.isArray(item) &&
        (item as Record<string, unknown>)["id"] === data.keyId,
    );
    const baseUrl =
      savedKey && typeof savedKey["baseUrl"] === "string" && savedKey["baseUrl"].trim().length > 0
        ? savedKey["baseUrl"].trim()
        : undefined;
    const { testAiProvider } = await import("@/lib/ai.server");
    return testAiProvider({
      id: data.keyId,
      provider: data.provider,
      model: data.model,
      apiKey,
      ...(baseUrl ? { baseUrl } : {}),
    });
  });

export const testSavedOpenRouterModel = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        keyId: z.string().min(1).max(100),
        model: z.string().trim().min(1).max(200),
      })
      .parse(d),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const apiKey = await getSavedProviderKey(
      context.supabase,
      context.userId,
      data.keyId,
      "openrouter",
    );
    const { testAiProvider } = await import("@/lib/ai.server");
    return testAiProvider({
      id: data.keyId,
      provider: "openrouter",
      model: data.model,
      apiKey,
    });
  });

/* ------------------------------ workspace ------------------------------ */

export const getWorkspace = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const [channels, characters, projects, settings] = await Promise.all([
      context.supabase.from("channels").select("*").order("created_at"),
      context.supabase.from("characters").select("*").order("created_at"),
      context.supabase.from("projects").select("*").order("updated_at", { ascending: false }),
      context.supabase.from("user_settings").select("*").maybeSingle(),
    ]);
    fail("Could not load channels", channels.error);
    fail("Could not load characters", characters.error);
    fail("Could not load projects", projects.error);
    fail("Could not load settings", settings.error);

    const projectIds = (projects.data ?? []).map((p) => p.id);
    let sceneStats: { project_id: string; status: string; approval_status: string }[] = [];
    if (projectIds.length) {
      const scenes = await context.supabase
        .from("scenes")
        .select("project_id,status,approval_status")
        .in("project_id", projectIds);
      sceneStats = scenes.data ?? [];
    }

    return {
      channels: channels.data ?? [],
      characters: characters.data ?? [],
      projects: projects.data ?? [],
      settings: publicSettings(settings.data?.prefs),
      sceneStats,
    };
  });

export const updateChannel = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        name: z.string().min(1).max(120).optional(),
        description: z.string().max(2000).optional(),
        niche: z.string().max(200).optional(),
        dna: z.record(z.unknown()).optional(),
      })
      .parse(d),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const { id, ...rest } = data;
    const { error } = await context.supabase
      .from("channels")
      .update({ ...rest, updated_at: new Date().toISOString() } as any)
      .eq("id", id);
    fail("Could not save the channel", error);
    return { ok: true };
  });

export const createChannel = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z.object({ name: z.string().min(1).max(120), niche: z.string().min(1).max(200) }).parse(d),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const { data: row, error } = await context.supabase
      .from("channels")
      .insert({ user_id: context.userId, name: data.name, niche: data.niche })
      .select()
      .single();
    fail("Could not create the channel", error);
    return row!;
  });

export const deleteChannel = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const { count, error: countErr } = await context.supabase
      .from("projects")
      .select("id", { count: "exact", head: true })
      .eq("channel_id", data.id);
    fail("Could not check channel usage", countErr);
    if (count && count > 0) {
      throw new Error(`Cannot delete this channel because it is used by ${count} project(s).`);
    }
    const { error } = await context.supabase
      .from("channels")
      .delete()
      .eq("id", data.id)
      .eq("user_id", context.userId);
    fail("Could not delete the channel", error);
    return { ok: true };
  });

export const setDefaultChannel = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    await context.supabase
      .from("channels")
      .update({ is_default: false })
      .eq("user_id", context.userId);

    const { error } = await context.supabase
      .from("channels")
      .update({ is_default: true, updated_at: new Date().toISOString() })
      .eq("id", data.id)
      .eq("user_id", context.userId);
    fail("Could not set default channel", error);
    return { ok: true };
  });

export const importYouTubeChannel = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        youtubeUrl: z.string().min(1),
      })
      .parse(d),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const { learnFromYouTubeChannelCore } = await import("@/lib/youtube-channel-learn.server");
    const { data: newChannel, error } = await context.supabase
      .from("channels")
      .insert({
        user_id: context.userId,
        name: "Importing...",
        niche: "Analyzing niche...",
      })
      .select()
      .single();
    fail("Could not create channel container", error);

    try {
      const result = await learnFromYouTubeChannelCore({
        supabase: context.supabase,
        userId: context.userId,
        channelDbId: newChannel!.id,
        youtubeUrl: data.youtubeUrl,
        createCharacter: true,
      });

      await context.supabase
        .from("channels")
        .update({
          name: result.channelName,
          niche: result.learnedDna.niche,
        })
        .eq("id", newChannel!.id);

      return {
        ok: true,
        channelId: newChannel!.id,
        channelName: result.channelName,
        niche: result.learnedDna.niche,
        subscribers: result.subscriberCount,
        characterName: result.createdCharacter?.name ?? result.recommendedCharacter?.name ?? null,
      };
    } catch (err: any) {
      await context.supabase.from("channels").delete().eq("id", newChannel!.id);
      throw err;
    }
  });

export const createStarterWorkspace = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: channels, error: channelsError } = await context.supabase
      .from("channels")
      .select("id")
      .order("created_at", { ascending: true });
    fail("Could not check channels", channelsError);

    let channelId = channels?.[0]?.id;
    let channelCreated = false;
    if (!channelId) {
      const { data: channel, error } = await context.supabase
        .from("channels")
        .insert({
          user_id: context.userId,
          name: "Time For Growth",
          description: "Self-improvement storytelling for teenagers and young adults.",
          niche: "Self-improvement / personal development",
          is_default: true,
          dna: {
            target_audience: "Teenagers and young adults (13-25)",
            content_pillars: [
              "mindset",
              "discipline",
              "habits",
              "productivity",
              "studying",
              "confidence",
            ],
            tone: ["calm", "motivational", "relatable", "practical"],
            storytelling_style:
              "Story-led teaching: hook, problem, story, insight, practical steps, emotional payoff",
            visual_style:
              "Minimalist 2D hand-drawn storytelling illustration, clean black outlines, off-white backgrounds, cinematic composition",
            default_aspect_ratio: "16:9",
            default_resolution: "1920x1080",
          },
        })
        .select("id")
        .single();
      fail("Could not create the starter channel", error);
      channelId = channel!.id;
      channelCreated = true;
    }

    const { data: characters, error: charactersError } = await context.supabase
      .from("characters")
      .select("id")
      .limit(1);
    fail("Could not check characters", charactersError);

    let characterCreated = false;
    if (!characters?.length) {
      const { error } = await context.supabase.from("characters").insert({
        user_id: context.userId,
        channel_id: channelId,
        name: "JAY",
        description: "Recurring minimalist 2D hand-drawn protagonist representing the audience.",
        canonical_prompt:
          "JAY, a minimalist 2D hand-drawn cartoon character with a large simple round off-white head, exactly three short black hair strands, small black oval eyes, simple expressive mouth, thin limbs, plain black T-shirt, loose blue knee-length shorts, white low-top sneakers, clean smooth black outlines, flat 2D with minimal soft shading.",
        negative_prompt:
          "photorealistic, 3D render, anime, different hairstyle, different clothing, extra limbs, malformed hands, distorted face, duplicate character, text, captions, logo, watermark, cluttered background, inconsistent art style",
        is_default: true,
        spec: {
          art_style: "minimalist 2D hand-drawn storytelling illustration",
          default_aspect_ratio: "16:9",
          default_resolution: "1920x1080",
        },
      });
      fail("Could not create the starter character", error);
      characterCreated = true;
    }

    return { channelCreated, characterCreated };
  });

export const addLegacyTimeForGrowthChannel = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: existing, error: existingError } = await context.supabase
      .from("channels")
      .select("id")
      .eq("name", "Time For Growth")
      .maybeSingle();
    fail("Could not check for the legacy channel", existingError);

    let channelId = existing?.id;
    let created = false;
    if (!channelId) {
      const { data: channel, error: channelError } = await context.supabase
        .from("channels")
        .insert({
          user_id: context.userId,
          name: "Time For Growth",
          description: "Self-improvement storytelling for teenagers and young adults.",
          niche: "Self-improvement / personal development",
          is_default: false,
          dna: {
            target_audience: "Teenagers and young adults (13-25)",
            audience_problems: [
              "procrastination",
              "low motivation",
              "poor sleep",
              "phone distraction",
              "feeling behind",
              "no study system",
              "low confidence",
              "money stress",
            ],
            content_pillars: [
              "mindset",
              "discipline",
              "habits",
              "productivity",
              "studying",
              "confidence",
              "social skills",
              "health",
              "sleep",
              "financial literacy",
              "routines",
              "goal setting",
              "time management",
              "procrastination",
              "focus",
              "consistency",
            ],
            tone: [
              "calm",
              "motivational",
              "relatable",
              "intelligent",
              "practical",
              "emotional when appropriate",
              "occasionally humorous",
            ],
            storytelling_style:
              "Story-led teaching: hook, problem, story, insight, practical steps, emotional payoff",
            visual_style:
              "Minimalist 2D hand-drawn storytelling illustration, clean black outlines, off-white backgrounds, cinematic composition",
            title_style: "Clear, curiosity-driven, honest, no misleading clickbait",
            description_style:
              "Natural, accurate, keyword-aware without stuffing, ends with a genuine CTA",
            cta_style: "Calm invitation to subscribe and apply one idea today",
            banned_topics: ["fake statistics", "medical advice", "get-rich-quick claims"],
            content_rules: [
              "original scripts only",
              "no copying other creators",
              "no invented research",
              "vary structure per topic",
            ],
            default_aspect_ratio: "16:9",
            default_resolution: "1920x1080",
          },
        })
        .select("id")
        .single();
      fail("Could not create the legacy channel", channelError);
      channelId = channel!.id;
      created = true;
    }

    const { data: matchingCharacter, error: characterLookupError } = await context.supabase
      .from("characters")
      .select("id")
      .eq("channel_id", channelId)
      .eq("name", "JAY")
      .maybeSingle();
    fail("Could not check the legacy character", characterLookupError);

    if (!matchingCharacter) {
      const { error } = await context.supabase.from("characters").insert({
        user_id: context.userId,
        channel_id: channelId,
        name: "JAY",
        description: "Recurring minimalist 2D hand-drawn protagonist representing the audience.",
        canonical_prompt:
          "JAY, a minimalist 2D hand-drawn cartoon character: large simple round off-white head slightly oversized for his body, exactly three short black hair strands, two small black oval eyes, simple curved black eyebrows, small expressive mouth, thin neck, thin arms and thin legs, oversized plain black T-shirt, loose blue knee-length shorts, white low-top sneakers, clean smooth black hand-drawn outlines, flat 2D with minimal soft shading, subtle hand-drawn texture",
        negative_prompt:
          "photorealistic, 3D render, anime, realistic human, different character, different hairstyle, different clothing, realistic hair, extra limbs, extra fingers, malformed hands, distorted face, inconsistent proportions, duplicate character, random people, text, captions, subtitles, logo, watermark, signature, cluttered background, unrelated objects, inconsistent art style",
        is_default: true,
        spec: {
          art_style: "minimalist 2D hand-drawn storytelling illustration",
          line_style: "clean smooth black hand-drawn outlines",
          background_preference:
            "clean off-white or light neutral backgrounds unless the scene requires another environment",
          default_aspect_ratio: "16:9",
          default_resolution: "1920x1080",
          hard_rules: [
            "JAY must remain recognizable across the entire video",
            "Never realistic, 3D or anime",
            "No text or watermarks in images",
          ],
        },
      });
      fail("Could not create the legacy character", error);
      created = true;
    }
    return { created };
  });

export const createCharacter = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        channel_id: z.string().uuid().nullable().optional(),
        name: z.string().trim().min(1).max(80),
        description: z.string().max(2000).optional(),
        canonical_prompt: z.string().max(4000).optional(),
        negative_prompt: z.string().max(4000).optional(),
        spec: z.record(z.unknown()).optional(),
        is_default: z.boolean().optional(),
      })
      .parse(d),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    if (data.channel_id) {
      const { data: channel, error: chErr } = await context.supabase
        .from("channels")
        .select("id")
        .eq("id", data.channel_id)
        .eq("user_id", context.userId)
        .maybeSingle();
      fail("Could not verify character channel", chErr);
      if (!channel) throw new Error("Channel not found in your account.");
    }

    if (data.is_default && data.channel_id) {
      await context.supabase
        .from("characters")
        .update({ is_default: false })
        .eq("user_id", context.userId)
        .eq("channel_id", data.channel_id);
    }

    const { data: row, error } = await context.supabase
      .from("characters")
      .insert({
        user_id: context.userId,
        channel_id: data.channel_id ?? null,
        name: data.name,
        description: data.description ?? "",
        canonical_prompt: data.canonical_prompt ?? "",
        negative_prompt: data.negative_prompt ?? "",
        spec: (data.spec ?? {}) as any,
        is_default: Boolean(data.is_default),
      })
      .select()
      .single();
    fail("Could not create the character", error);
    return row!;
  });

export const deleteCharacter = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const { error } = await context.supabase
      .from("characters")
      .delete()
      .eq("id", data.id)
      .eq("user_id", context.userId);
    fail("Could not delete the character", error);
    return { ok: true };
  });

export const updateCharacter = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        channel_id: z.string().uuid().nullable().optional(),
        name: z.string().min(1).max(80).optional(),
        description: z.string().max(2000).optional(),
        canonical_prompt: z.string().max(4000).optional(),
        negative_prompt: z.string().max(4000).optional(),
        reference_image_url: z.string().url().nullable().optional(),
        spec: z.record(z.unknown()).optional(),
        is_default: z.boolean().optional(),
      })
      .parse(d),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const { id, ...rest } = data;
    const { error } = await context.supabase
      .from("characters")
      .update(rest as any)
      .eq("id", id)
      .eq("user_id", context.userId);
    fail("Could not save the character", error);
    return { ok: true };
  });

export const saveSettings = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ prefs: z.record(z.unknown()) }).parse(d))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const { data: current, error: readError } = await context.supabase
      .from("user_settings")
      .select("prefs")
      .eq("user_id", context.userId)
      .maybeSingle();
    fail("Could not load existing settings", readError);

    const currentPrefs = (current?.prefs ?? {}) as Record<string, unknown>;
    const incomingPrefs = data.prefs as Record<string, unknown>;
    const { protectStoredUserSecret } = await import("@/lib/user-secrets.server");
    const prefs: Record<string, unknown> = { ...currentPrefs, ...incomingPrefs };
    delete prefs["youtube_api_key"];
    if (typeof currentPrefs["youtube_api_key"] === "string") {
      prefs["youtube_api_key"] = protectStoredUserSecret(currentPrefs["youtube_api_key"]);
    }
    if (incomingPrefs["custom_ai_keys"] !== undefined) {
      const submittedKeys = incomingPrefs["custom_ai_keys"];
      if (!Array.isArray(submittedKeys)) {
        throw new Error("Saved AI provider keys must be a list.");
      }

      const storedKeys = Array.isArray(currentPrefs["custom_ai_keys"])
        ? (currentPrefs["custom_ai_keys"] as Record<string, unknown>[])
        : [];
      prefs["custom_ai_keys"] = submittedKeys.map((item) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) {
          throw new Error("A saved AI provider key is invalid.");
        }
        const submitted = item as Record<string, unknown>;
        if (typeof submitted["id"] !== "string") {
          throw new Error("A saved AI provider key is missing its ID.");
        }

        const stored = storedKeys.find((key) => key["id"] === submitted["id"]);
        const submittedApiKey =
          typeof submitted["apiKey"] === "string" ? submitted["apiKey"].trim() : "";
        const storedApiKey = typeof stored?.["apiKey"] === "string" ? stored["apiKey"] : "";
        return {
          ...stored,
          ...submitted,
          apiKey: submittedApiKey
            ? protectStoredUserSecret(submittedApiKey)
            : storedApiKey
              ? protectStoredUserSecret(storedApiKey)
              : "",
        };
      });
    }

    const { error } = await context.supabase
      .from("user_settings")
      .upsert(
        { user_id: context.userId, prefs: prefs as any, updated_at: new Date().toISOString() },
        { onConflict: "user_id" },
      );
    fail("Could not save settings", error);
    return { ok: true };
  });

export const getUsage = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("api_usage")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(500);
    fail("Could not load usage", error);
    return data ?? [];
  });

/* ------------------------------ projects ------------------------------ */

export const createProject = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        topic: z.string().min(5).max(300),
        channel_id: z.string().uuid(),
        character_id: z.string().uuid().nullable(),
        duration_minutes: z.number().int().min(1).max(30),
        content_pillar: z.string().max(80).nullable(),
        instructions: z.string().max(2000).nullable(),
        visual_style: z.string().max(300).nullable(),
        pipeline_type: z.enum(["long_form", "standalone_short"]).optional(),
      })
      .parse(d),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const { data: channel, error: channelError } = await context.supabase
      .from("channels")
      .select("id")
      .eq("id", data.channel_id)
      .eq("user_id", context.userId)
      .maybeSingle();
    fail("Could not validate the selected channel", channelError);
    if (!channel) throw new Error("Select a channel in your account before creating a project.");

    if (data.character_id) {
      const { data: character, error: characterError } = await context.supabase
        .from("characters")
        .select("id,channel_id")
        .eq("id", data.character_id)
        .eq("user_id", context.userId)
        .maybeSingle();
      fail("Could not validate the selected character", characterError);
      if (!character)
        throw new Error("Select a character in your account before creating a project.");
      if (character.channel_id && character.channel_id !== channel.id) {
        throw new Error("The selected character belongs to a different channel.");
      }
    }

    const { data: row, error } = await context.supabase
      .from("projects")
      .insert({
        user_id: context.userId,
        channel_id: channel.id,
        character_id: data.character_id,
        title: data.topic,
        topic: data.topic,
        duration_minutes: data.duration_minutes,
        content_pillar: data.content_pillar,
        instructions: data.instructions,
        visual_style: data.visual_style,
        status: "in_progress",
        pipeline: data.pipeline_type === "standalone_short" ? { type: "standalone_short" } : {},
      })
      .select()
      .single();
    fail("Could not create the project", error);
    return row!;
  });

export const deleteProject = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => Id.parse(d))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const { error } = await context.supabase.from("projects").delete().eq("id", data.id);
    fail("Could not delete the project", error);
    return { ok: true };
  });

export const getProjectBundle = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => Id.parse(d))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const id = data.id;
    const [
      project,
      research,
      researchPackage,
      claims,
      script,
      facts,
      scenes,
      meta,
      thumbs,
      qc,
      captions,
      voice,
      sources,
      snapshots,
      claimEvidence,
      mediaAssets,
      assetRights,
    ] = await Promise.all([
      context.supabase.from("projects").select("*").eq("id", id).maybeSingle(),
      context.supabase
        .from("research")
        .select("*")
        .eq("project_id", id)
        .order("created_at", { ascending: false })
        .maybeSingle(),
      context.supabase
        .from("research")
        .select("*")
        .eq("project_id", id)
        .not("provider", "is", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      context.supabase.from("claims").select("*").eq("project_id", id).order("created_at"),
      context.supabase
        .from("scripts")
        .select("*")
        .eq("project_id", id)
        .order("version", { ascending: false })
        .limit(1)
        .maybeSingle(),
      context.supabase.from("fact_checks").select("*").eq("project_id", id),
      context.supabase.from("scenes").select("*").eq("project_id", id).order("scene_number"),
      context.supabase.from("metadata").select("*").eq("project_id", id).maybeSingle(),
      context.supabase.from("thumbnails").select("*").eq("project_id", id),
      context.supabase
        .from("quality_checks")
        .select("*")
        .eq("project_id", id)
        .order("created_at", { ascending: false }),
      context.supabase.from("captions").select("*").eq("project_id", id).maybeSingle(),
      context.supabase.from("voiceovers").select("*").eq("project_id", id).maybeSingle(),
      (context.supabase as any)
        .from("research_sources")
        .select("*")
        .eq("project_id", id)
        .order("created_at"),
      (context.supabase as any)
        .from("source_snapshots")
        .select("*")
        .eq("project_id", id)
        .order("captured_at"),
      (context.supabase as any)
        .from("claim_evidence")
        .select("*")
        .eq("project_id", id)
        .order("created_at"),
      (context.supabase as any)
        .from("media_assets")
        .select("*")
        .eq("project_id", id)
        .order("created_at"),
      (context.supabase as any)
        .from("asset_rights")
        .select("*, media_assets!inner(project_id)")
        .eq("media_assets.project_id", id),
    ]);

    fail("Could not load project", project.error);
    fail("Could not load research", research.error);
    failUnlessOptionalV2SchemaMissing(
      "Could not load source-backed research package",
      researchPackage.error,
    );
    failUnlessOptionalV2SchemaMissing("Could not load research claims", claims.error);
    fail("Could not load script", script.error);
    fail("Could not load fact checks", facts.error);
    fail("Could not load scenes", scenes.error);
    fail("Could not load metadata", meta.error);
    fail("Could not load thumbnails", thumbs.error);
    fail("Could not load quality reports", qc.error);
    fail("Could not load captions", captions.error);
    fail("Could not load voiceover", voice.error);
    failUnlessOptionalV2SchemaMissing("Could not load research sources", sources.error);
    failUnlessOptionalV2SchemaMissing("Could not load source snapshots", snapshots.error);
    failUnlessOptionalV2SchemaMissing("Could not load claim evidence", claimEvidence.error);
    failUnlessOptionalV2SchemaMissing("Could not load media asset registry", mediaAssets.error);
    failUnlessOptionalV2SchemaMissing("Could not load asset rights", assetRights.error);
    if (!project.data) throw new Error("That project was not found.");
    let publishGate: {
      available: boolean;
      blockers: Array<{ category: string; blocker_count: number; details: string }>;
      error: string | null;
    } = { available: false, blockers: [], error: null };
    try {
      publishGate = {
        available: true,
        blockers: await getProjectPublishBlockers(context.supabase, id),
        error: null,
      };
    } catch (error) {
      publishGate.error =
        error instanceof Error ? error.message : "Publish safety gate is unavailable.";
    }

    // Image objects are private in Storage. Convert internal references (and legacy
    // Supabase URLs) into short-lived URLs only after project ownership has been checked.
    const storageBase = import.meta.env["VITE_SUPABASE_URL"] || process.env["SUPABASE_URL"];
    let storageOrigin = "";
    if (storageBase) {
      try {
        storageOrigin = new URL(storageBase).origin;
      } catch {
        storageOrigin = "";
      }
    }
    const signPrivateAsset = async (asset: any) => {
      if (typeof asset.image_url !== "string" || !asset.image_url) {
        return { ...asset, image_storage_ref: null };
      }
      let objectPath = "";
      const internalPrefix = "storage://generated-assets/";
      if (asset.image_url.startsWith(internalPrefix)) {
        objectPath = asset.image_url.slice(internalPrefix.length);
      } else {
        try {
          const url = new URL(asset.image_url);
          if (storageOrigin && url.origin === storageOrigin) {
            for (const prefix of [
              "/storage/v1/object/public/generated-assets/",
              "/storage/v1/object/sign/generated-assets/",
            ]) {
              if (url.pathname.startsWith(prefix)) {
                objectPath = decodeURIComponent(url.pathname.slice(prefix.length));
                break;
              }
            }
          }
        } catch {
          objectPath = "";
        }
      }
      // Never sign a path that does not belong to this user's project.
      if (!objectPath.startsWith(`${context.userId}/${id}/`) || objectPath.includes("..")) {
        return { ...asset, image_url: null, image_storage_ref: null };
      }
      const { data: signed, error: signedError } = await context.supabase.storage
        .from("generated-assets")
        .createSignedUrl(objectPath, 60 * 60);
      if (signedError || !signed?.signedUrl) {
        return {
          ...asset,
          image_url: null,
          image_storage_ref: `storage://generated-assets/${objectPath}`,
        };
      }
      return {
        ...asset,
        image_url: signed.signedUrl,
        image_storage_ref: `storage://generated-assets/${objectPath}`,
      };
    };
    const [privateScenes, privateThumbnails] = await Promise.all([
      Promise.all((scenes.data ?? []).map(signPrivateAsset)),
      Promise.all((thumbs.data ?? []).map(signPrivateAsset)),
    ]);
    const voiceRow = voice.data;
    let privateVoiceover:
      | (NonNullable<typeof voiceRow> & {
          audio_storage_ref?: string | null;
        })
      | null = voiceRow ? { ...voiceRow } : null;
    const voicePath = voiceRow?.audio_url?.startsWith("storage://generated-assets/")
      ? voiceRow.audio_url.slice("storage://generated-assets/".length)
      : "";
    if (
      voiceRow &&
      voicePath.startsWith(`${context.userId}/${id}/voiceovers/`) &&
      !voicePath.includes("..")
    ) {
      const { data: signedVoiceover, error: signedVoiceoverError } = await context.supabase.storage
        .from("generated-assets")
        .createSignedUrl(voicePath, 60 * 60);
      privateVoiceover = {
        ...voiceRow,
        audio_url: signedVoiceoverError ? null : (signedVoiceover?.signedUrl ?? null),
        audio_storage_ref: `storage://generated-assets/${voicePath}`,
      };
    }

    const { data: channel, error: channelError } = project.data.channel_id
      ? await context.supabase
          .from("channels")
          .select("*")
          .eq("id", project.data.channel_id)
          .eq("user_id", context.userId)
          .maybeSingle()
      : { data: null, error: null };
    fail("Could not load the channel", channelError);
    const { data: character, error: characterError } = project.data.character_id
      ? await context.supabase
          .from("characters")
          .select("*")
          .eq("id", project.data.character_id)
          .eq("user_id", context.userId)
          .maybeSingle()
      : { data: null, error: null };
    fail("Could not load the character", characterError);

    return {
      project: project.data,
      channel,
      character,
      research: research.data,
      researchPackage: researchPackage.error ? null : researchPackage.data,
      claims: claims.data ?? [],
      script: script.data,
      factChecks: facts.data ?? [],
      scenes: privateScenes,
      metadata: meta.data,
      thumbnails: privateThumbnails,
      qualityChecks: qc.data ?? [],
      captions: captions.data,
      voiceover: privateVoiceover,
      researchSources: sources.data ?? [],
      sourceSnapshots: snapshots.data ?? [],
      claimEvidence: claimEvidence.data ?? [],
      mediaAssets: mediaAssets.data ?? [],
      assetRights: assetRights.data ?? [],
      publishingGate: publishGate,
    };
  });

export const updateScript = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        body: z
          .string()
          .max(200000)
          .refine((value) => value.trim().length > 0, "Script cannot be empty"),
      })
      .parse(d),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    // Capture generated object references before the RPC atomically removes dependent rows.
    const [scenes, thumbnails] = await Promise.all([
      context.supabase.from("scenes").select("image_url").eq("project_id", data.id),
      context.supabase.from("thumbnails").select("image_url").eq("project_id", data.id),
    ]);
    fail("Could not load scene assets before editing the script", scenes.error);
    fail("Could not load thumbnail assets before editing the script", thumbnails.error);

    const { data: result, error } = await context.supabase.rpc("update_script_and_invalidate", {
      _script_id: data.id,
      _body: data.body,
    });
    fail("Could not save the script and invalidate derived assets", error);
    if (!result || typeof result !== "object")
      throw new Error("The script update returned an invalid result.");

    const response = result as { ok: boolean; changed: boolean; invalidated?: string[] };
    if (response.changed) {
      const prefix = "storage://generated-assets/";
      const paths = [...(scenes.data ?? []), ...(thumbnails.data ?? [])]
        .map((asset) => asset.image_url)
        .filter((ref): ref is string => typeof ref === "string" && ref.startsWith(prefix))
        .map((ref) => ref.slice(prefix.length))
        .filter((path) => path.startsWith(`${context.userId}/${data.id}/`) && !path.includes(".."));
      if (paths.length) {
        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { error: cleanupError } = await supabaseAdmin.storage
            .from("generated-assets")
            .remove([...new Set(paths)]);
          if (cleanupError)
            console.error("[studio] Old generated assets could not be removed after script edit.");
        } catch {
          // Script and DB invalidation have already committed; orphan cleanup must not undo success.
          console.error("[studio] Old generated assets could not be removed after script edit.");
        }
      }
    }
    return response;
  });

export const updateScene = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        narration: z.string().max(4000).optional(),
        image_prompt: z.string().max(8000).optional(),
        negative_prompt: z.string().max(4000).optional(),
        approval_status: z.enum(["PENDING", "APPROVED", "REJECTED"]).optional(),
        status: z
          .enum(["PENDING", "GENERATING", "COMPLETED", "FAILED", "NEEDS_REGENERATION"])
          .optional(),
        regeneration_reason: z.string().max(1000).nullable().optional(),
      })
      .parse(d),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const { id, ...rest } = data;
    const { data: priorScene, error: readError } = await context.supabase
      .from("scenes")
      .select("id,project_id,image_prompt,image_url")
      .eq("id", id)
      .maybeSingle();
    fail("Could not load the scene", readError);
    if (!priorScene) throw new Error("That scene was not found in your account.");

    const promptChanged =
      typeof rest.image_prompt === "string" && rest.image_prompt !== priorScene.image_prompt;
    const patch = {
      ...rest,
      ...(promptChanged ? { image_url: null, status: "PENDING" } : {}),
    } as any;
    const { error } = await context.supabase.from("scenes").update(patch).eq("id", id);
    fail("Could not save the scene", error);

    if (promptChanged) {
      const assetPrefix = "storage://generated-assets/";
      const previousImageUrl = priorScene.image_url;
      if (typeof previousImageUrl === "string" && previousImageUrl.startsWith(assetPrefix)) {
        const objectPath = previousImageUrl.slice(assetPrefix.length);
        if (
          objectPath.startsWith(`${context.userId}/${priorScene.project_id}/scenes/`) &&
          !objectPath.includes("..")
        ) {
          try {
            const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
            await supabaseAdmin.storage.from("generated-assets").remove([objectPath]);
          } catch {
            // An orphaned object is preferable to failing an otherwise successful prompt edit.
          }
        }
      }
      const [
        { data: project, error: projectError },
        { error: qcError },
        { error: checkpointError },
      ] = await Promise.all([
        context.supabase
          .from("projects")
          .select("pipeline")
          .eq("id", priorScene.project_id)
          .maybeSingle(),
        context.supabase.from("quality_checks").delete().eq("project_id", priorScene.project_id),
        context.supabase
          .from("production_checkpoints")
          .delete()
          .eq("project_id", priorScene.project_id)
          .eq("stage", "quality_control"),
      ]);
      fail("Could not load project status", projectError);
      fail("Could not invalidate old quality checks", qcError);
      fail("Could not invalidate the previous QC checkpoint", checkpointError);
      const pipeline = { ...((project?.pipeline ?? {}) as Record<string, unknown>) };
      delete pipeline["qc"];
      const { error: updateProjectError } = await context.supabase
        .from("projects")
        .update({
          pipeline: pipeline as any,
          status: "in_progress",
          updated_at: new Date().toISOString(),
        })
        .eq("id", priorScene.project_id);
      fail("Could not reset quality status", updateProjectError);
    }
    return { ok: true, imageInvalidated: promptChanged };
  });

export const updateMetadata = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        project_id: z.string().uuid(),
        selected_title: z.string().max(300).optional(),
        description: z.string().max(20000).optional(),
        tags: z.array(z.string()).max(60).optional(),
        hashtags: z.array(z.string()).max(30).optional(),
        chapters: z
          .array(z.object({ time: z.string(), label: z.string() }))
          .max(40)
          .optional(),
        pinned_comment: z.string().max(2000).optional(),
      })
      .parse(d),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const { project_id, ...rest } = data;
    const { data: existingMetadata, error: metadataReadError } = await context.supabase
      .from("metadata")
      .select("project_id")
      .eq("project_id", project_id)
      .maybeSingle();
    fail("Could not load YouTube details", metadataReadError);
    const saveResult = existingMetadata
      ? await context.supabase
          .from("metadata")
          .update({ ...rest, updated_at: new Date().toISOString() } as any)
          .eq("project_id", project_id)
      : await context.supabase
          .from("metadata")
          .insert({ project_id, ...rest, updated_at: new Date().toISOString() } as any);
    fail("Could not save the YouTube details", saveResult.error);

    const [{ data: project, error: projectError }, { error: qcError }, { error: checkpointError }] =
      await Promise.all([
        context.supabase.from("projects").select("pipeline").eq("id", project_id).maybeSingle(),
        context.supabase.from("quality_checks").delete().eq("project_id", project_id),
        context.supabase
          .from("production_checkpoints")
          .delete()
          .eq("project_id", project_id)
          .eq("stage", "quality_control"),
      ]);
    fail("Could not load project status", projectError);
    fail("Could not invalidate old quality checks", qcError);
    fail("Could not invalidate the previous QC checkpoint", checkpointError);
    if (!project) throw new Error("That project was not found in your account.");
    const pipeline = { ...((project.pipeline ?? {}) as Record<string, unknown>) };
    delete pipeline["qc"];
    const { error: updateProjectError } = await context.supabase
      .from("projects")
      .update({
        pipeline: pipeline as any,
        status: "in_progress",
        updated_at: new Date().toISOString(),
      })
      .eq("id", project_id);
    fail("Could not reset quality status", updateProjectError);
    return { ok: true, qualityCheckInvalidated: true };
  });
