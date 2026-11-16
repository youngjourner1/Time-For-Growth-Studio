import { useEffect, useState } from "react";
import {
  Key,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Trash2,
  Eye,
  EyeOff,
  Zap,
  Plus,
} from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { useQueries, useQuery } from "@tanstack/react-query";
import {
  getGeminiImageModels,
  getGeminiModels,
  getGeminiTtsModels,
  getOpenRouterAudioModels,
  getOpenRouterImageModels,
  getOpenRouterModels,
  getSavedProviderModels,
  testAiKey,
  testSavedProviderModel,
} from "@/lib/studio.functions";
import { GEMINI_IMAGE_MODELS, GEMINI_MUSIC_MODELS, GEMINI_TTS_MODELS } from "@/lib/gemini-models";
import { DEFAULT_GROQ_MODEL, normalizeGroqModel } from "@/lib/groq-model";
import { DEFAULT_OPENROUTER_MODEL, normalizeOpenRouterModel } from "@/lib/openrouter-model";
import type { Json } from "@/integrations/supabase/types";

export type CustomKeyItem = {
  id: string;
  provider: "groq" | "gemini" | "openrouter" | "openai" | "deepseek" | "mistral" | "custom";
  label?: string | undefined;
  model: string;
  apiKey?: string | undefined;
  keyConfigured?: boolean | undefined;
  baseUrl?: string | undefined;
  enabled?: boolean | undefined;
  createdAt: string;
};

type AiProvider = CustomKeyItem["provider"];
type MediaProvider = "openrouter" | "gemini";
type AiPreferences = Record<string, Json>;

const AI_PROVIDERS: readonly AiProvider[] = [
  "groq",
  "gemini",
  "openrouter",
  "openai",
  "deepseek",
  "mistral",
  "custom",
];

function isAiProvider(value: string): value is AiProvider {
  return AI_PROVIDERS.some((provider) => provider === value);
}

function isMediaProvider(value: string): value is MediaProvider {
  return value === "gemini" || value === "openrouter";
}

function isCustomKeyItem(value: Json): value is CustomKeyItem {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return (
    typeof value["id"] === "string" &&
    typeof value["provider"] === "string" &&
    isAiProvider(value["provider"]) &&
    typeof value["model"] === "string" &&
    typeof value["createdAt"] === "string"
  );
}

const PROVIDER_PRESETS: Record<
  string,
  {
    name: string;
    icon: string;
    badgeColor: string;
    placeholder: string;
    defaultModel: string;
    hint: string;
  }
> = {
  groq: {
    name: "Groq",
    icon: "⚡",
    badgeColor: "bg-orange-500/15 text-orange-400 border-orange-500/30",
    placeholder: "gsk_...",
    defaultModel: DEFAULT_GROQ_MODEL,
    hint: "GPT OSS 20B · fast open-weight model",
  },
  gemini: {
    name: "Google Gemini",
    icon: "🔷",
    badgeColor: "bg-blue-500/15 text-blue-400 border-blue-500/30",
    placeholder: "AIzaSy...",
    defaultModel: "gemini-3.8-flash",
    hint: "Gemini 3.8 Flash · fast multimodal",
  },
  openrouter: {
    name: "OpenRouter",
    icon: "🌐",
    badgeColor: "bg-purple-500/15 text-purple-400 border-purple-500/30",
    placeholder: "sk-or-v1-...",
    defaultModel: DEFAULT_OPENROUTER_MODEL,
    hint: "Free router · selects an available free model",
  },
  openai: {
    name: "OpenAI",
    icon: "🟢",
    badgeColor: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
    placeholder: "sk-proj-...",
    defaultModel: "gpt-4o-mini",
    hint: "GPT-4o Mini · fast & affordable",
  },
  deepseek: {
    name: "DeepSeek",
    icon: "🐋",
    badgeColor: "bg-cyan-500/15 text-cyan-400 border-cyan-500/30",
    placeholder: "sk-...",
    defaultModel: "deepseek-chat",
    hint: "DeepSeek V3 · powerful & cheap",
  },
  mistral: {
    name: "Mistral AI",
    icon: "🌀",
    badgeColor: "bg-amber-500/15 text-amber-400 border-amber-500/30",
    placeholder: "...",
    defaultModel: "mistral-small-latest",
    hint: "Mistral Small · efficient European AI",
  },
  custom: {
    name: "Custom / Local Endpoint",
    icon: "🛠️",
    badgeColor: "bg-zinc-500/15 text-zinc-400 border-zinc-500/30",
    placeholder: "Optional API Key",
    defaultModel: "qwen2.5:7b",
    hint: "Ollama, vLLM, or any OpenAI-compatible endpoint",
  },
};

export function CustomAiKeysSection({
  prefs,
  onSavePrefs,
}: {
  prefs: AiPreferences;
  onSavePrefs: (updatedPrefs: AiPreferences) => Promise<void>;
}) {
  const runTest = useServerFn(testAiKey);
  const loadGeminiModels = useServerFn(getGeminiModels);
  const loadGeminiImageModels = useServerFn(getGeminiImageModels);
  const loadGeminiTtsModels = useServerFn(getGeminiTtsModels);
  const loadOpenRouterModels = useServerFn(getOpenRouterModels);
  const loadOpenRouterImageModels = useServerFn(getOpenRouterImageModels);
  const loadOpenRouterAudioModels = useServerFn(getOpenRouterAudioModels);
  const loadSavedProviderModels = useServerFn(getSavedProviderModels);
  const runSavedProviderTest = useServerFn(testSavedProviderModel);

  const [provider, setProvider] = useState<
    "groq" | "gemini" | "openrouter" | "openai" | "deepseek" | "mistral" | "custom"
  >("groq");
  const [model, setModel] = useState(PROVIDER_PRESETS["groq"]!.defaultModel);
  const [apiKey, setApiKey] = useState<string>("");
  const [baseUrl, setBaseUrl] = useState<string>("http://localhost:11434/v1/chat/completions");
  const [label, setLabel] = useState<string>("");
  const [showKey, setShowKey] = useState(false);
  const [modelDrafts, setModelDrafts] = useState<Record<string, string>>({});
  const [savedModelTests, setSavedModelTests] = useState<
    Record<string, { model: string; success: boolean; latencyMs?: number; error?: string }>
  >({});
  const [savingModelId, setSavingModelId] = useState<string | null>(null);
  const [testingModelId, setTestingModelId] = useState<string | null>(null);
  const [mediaSettings, setMediaSettings] = useState({
    imageProvider: "openrouter" as MediaProvider,
    imageKeyId: "",
    imageModel: "",
    audioProvider: "openrouter" as MediaProvider,
    audioKeyId: "",
    audioModel: "",
    musicKeyId: "",
    musicModel: GEMINI_MUSIC_MODELS[0]!.id,
  });
  const [savingMediaSettings, setSavingMediaSettings] = useState(false);
  const [mediaSettingsMessage, setMediaSettingsMessage] = useState("");

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    latencyMs?: number;
    error?: string;
  } | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const savedCustomKeys = prefs["custom_ai_keys"];
  const customKeys = Array.isArray(savedCustomKeys)
    ? savedCustomKeys
        .filter(isCustomKeyItem)
        .map((key) =>
          key.provider === "groq"
            ? { ...key, model: normalizeGroqModel(key.model) }
            : key.provider === "openrouter"
              ? { ...key, model: normalizeOpenRouterModel(key.model) }
              : key,
        )
    : [];
  const savedGeminiKey = customKeys.find(
    (key) =>
      key.provider === "gemini" &&
      key.enabled !== false &&
      (key.keyConfigured ?? Boolean(key.apiKey?.trim())),
  );
  const usableOpenRouterKeys = customKeys.filter(
    (key) =>
      key.provider === "openrouter" &&
      key.enabled !== false &&
      (key.keyConfigured ?? Boolean(key.apiKey?.trim())),
  );
  const usableGeminiKeys = customKeys.filter(
    (key) =>
      key.provider === "gemini" &&
      key.enabled !== false &&
      (key.keyConfigured ?? Boolean(key.apiKey?.trim())),
  );
  const defaultGeminiMusicKeyId = usableGeminiKeys[0]?.id ?? "";
  const openRouterKeyConfigured = usableOpenRouterKeys.length > 0;
  const savedModelKeys = customKeys.filter(
    (key) =>
      key.provider !== "custom" &&
      key.enabled !== false &&
      (key.keyConfigured ?? Boolean(key.apiKey?.trim())),
  );
  const savedModelCatalogQueries = useQueries({
    queries: savedModelKeys.map((key) => ({
      queryKey: ["provider-model-catalog", key.provider, key.id],
      queryFn: () =>
        loadSavedProviderModels({
          data: { keyId: key.id, provider: key.provider },
        }),
      staleTime: 15 * 60 * 1000,
    })),
  });
  const savedModelCatalogById = new Map(
    savedModelKeys.map((key, index) => [key.id, savedModelCatalogQueries[index]]),
  );
  const geminiCatalogQuery = useQuery({
    queryKey: ["gemini-model-catalog", savedGeminiKey?.id],
    queryFn: () => loadGeminiModels({ data: { keyId: savedGeminiKey!.id } }),
    enabled: Boolean(savedGeminiKey),
    staleTime: 15 * 60 * 1000,
  });
  const openRouterCatalogQuery = useQuery({
    queryKey: ["openrouter-model-catalog"],
    queryFn: () => loadOpenRouterModels(),
    enabled: provider === "openrouter" || customKeys.some((key) => key.provider === "openrouter"),
    staleTime: 15 * 60 * 1000,
  });
  const openRouterImageCatalogQuery = useQuery({
    queryKey: ["openrouter-image-model-catalog"],
    queryFn: () => loadOpenRouterImageModels(),
    enabled: openRouterKeyConfigured,
    staleTime: 15 * 60 * 1000,
  });
  const openRouterAudioCatalogQuery = useQuery({
    queryKey: ["openrouter-audio-model-catalog"],
    queryFn: () => loadOpenRouterAudioModels(),
    enabled: openRouterKeyConfigured,
    staleTime: 15 * 60 * 1000,
  });
  const geminiImageCatalogQuery = useQuery({
    queryKey: ["gemini-image-model-catalog", mediaSettings.imageKeyId],
    queryFn: () => loadGeminiImageModels({ data: { keyId: mediaSettings.imageKeyId } }),
    enabled: mediaSettings.imageProvider === "gemini" && Boolean(mediaSettings.imageKeyId),
    staleTime: 15 * 60 * 1000,
  });
  const geminiTtsCatalogQuery = useQuery({
    queryKey: ["gemini-tts-model-catalog", mediaSettings.audioKeyId],
    queryFn: () => loadGeminiTtsModels({ data: { keyId: mediaSettings.audioKeyId } }),
    enabled: mediaSettings.audioProvider === "gemini" && Boolean(mediaSettings.audioKeyId),
    staleTime: 15 * 60 * 1000,
  });

  useEffect(() => {
    const imageProvider: MediaProvider =
      prefs["image_provider"] === "gemini" || prefs["image_provider"] === "openrouter"
        ? prefs["image_provider"]
        : "openrouter";
    const audioProvider: MediaProvider =
      prefs["audio_provider"] === "gemini" || prefs["audio_provider"] === "openrouter"
        ? prefs["audio_provider"]
        : "openrouter";
    setMediaSettings({
      imageProvider,
      imageKeyId:
        typeof prefs["image_key_id"] === "string"
          ? prefs["image_key_id"]
          : typeof prefs["openrouter_image_key_id"] === "string"
            ? prefs["openrouter_image_key_id"]
            : "",
      imageModel:
        typeof prefs["image_model"] === "string"
          ? prefs["image_model"]
          : typeof prefs["openrouter_image_model"] === "string"
            ? prefs["openrouter_image_model"]
            : "",
      audioProvider,
      audioKeyId:
        typeof prefs["audio_key_id"] === "string"
          ? prefs["audio_key_id"]
          : typeof prefs["openrouter_audio_key_id"] === "string"
            ? prefs["openrouter_audio_key_id"]
            : "",
      audioModel:
        typeof prefs["audio_model"] === "string"
          ? prefs["audio_model"]
          : typeof prefs["openrouter_audio_model"] === "string"
            ? prefs["openrouter_audio_model"]
            : "",
      musicKeyId:
        typeof prefs["gemini_music_key_id"] === "string"
          ? prefs["gemini_music_key_id"]
          : defaultGeminiMusicKeyId,
      musicModel:
        typeof prefs["gemini_music_model"] === "string"
          ? prefs["gemini_music_model"]
          : GEMINI_MUSIC_MODELS[0]!.id,
    });
  }, [prefs, defaultGeminiMusicKeyId]);

  const handleProviderChange = (newP: AiProvider) => {
    setProvider(newP);
    setModel(PROVIDER_PRESETS[newP]!.defaultModel);
    setTestResult(null);
  };

  const preset = PROVIDER_PRESETS[provider]!;

  const handleTestConnection = async () => {
    if (!apiKey.trim() && provider !== "custom") {
      setTestResult({ success: false, error: "Please paste your API key." });
      return;
    }

    setTesting(true);
    setTestResult(null);

    try {
      const res = await runTest({
        data: {
          provider,
          model: model.trim(),
          apiKey: apiKey.trim(),
          baseUrl: provider === "custom" ? baseUrl.trim() : undefined,
        },
      });
      setTestResult(res);
    } catch (err) {
      setTestResult({
        success: false,
        error: err instanceof Error ? err.message : "Testing failed.",
      });
    } finally {
      setTesting(false);
    }
  };

  const handleAddKey = async () => {
    if (!apiKey.trim() && provider !== "custom") {
      alert("Please enter the API key.");
      return;
    }

    setIsSaving(true);
    try {
      const newItem: CustomKeyItem = {
        id: `key_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        provider,
        label: label.trim() || preset.name,
        model: model.trim(),
        apiKey: apiKey.trim(),
        baseUrl: provider === "custom" ? baseUrl.trim() : undefined,
        enabled: true,
        createdAt: new Date().toISOString(),
      };

      const updatedKeys = [...customKeys, newItem];
      await onSavePrefs({
        ...prefs,
        custom_ai_keys: updatedKeys,
      });

      // Reset form
      setApiKey("");
      setLabel("");
      setTestResult(null);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Could not save key.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleKey = async (id: string) => {
    const updatedKeys = customKeys.map((k) =>
      k.id === id ? { ...k, enabled: k.enabled === false ? true : false } : k,
    );
    await onSavePrefs({ ...prefs, custom_ai_keys: updatedKeys });
  };

  const handleDeleteKey = async (id: string, name: string) => {
    if (!confirm(`Remove API key "${name}"?`)) return;
    const updatedKeys = customKeys.filter((k) => k.id !== id);
    await onSavePrefs({ ...prefs, custom_ai_keys: updatedKeys });
  };

  const handleSaveSavedModel = async (item: CustomKeyItem) => {
    const nextModel = (modelDrafts[item.id] ?? item.model).trim();
    if (!nextModel || nextModel === item.model) return;

    setSavingModelId(item.id);
    try {
      await onSavePrefs({
        ...prefs,
        custom_ai_keys: customKeys.map((key) =>
          key.id === item.id ? { ...key, model: nextModel } : key,
        ),
      });
      setModelDrafts((current) => {
        const next = { ...current };
        delete next[item.id];
        return next;
      });
      setSavedModelTests((current) => {
        const next = { ...current };
        delete next[item.id];
        return next;
      });
    } catch (error) {
      alert(error instanceof Error ? error.message : "Could not update the saved model.");
    } finally {
      setSavingModelId(null);
    }
  };

  const handleTestSavedModel = async (item: CustomKeyItem) => {
    const selectedModel = (modelDrafts[item.id] ?? item.model).trim();
    if (!selectedModel || item.provider === "custom") return;

    setTestingModelId(item.id);
    try {
      const result = await runSavedProviderTest({
        data: { keyId: item.id, model: selectedModel, provider: item.provider },
      });
      setSavedModelTests((current) => ({
        ...current,
        [item.id]: { model: selectedModel, ...result },
      }));
    } catch (error) {
      setSavedModelTests((current) => ({
        ...current,
        [item.id]: {
          model: selectedModel,
          success: false,
          error: error instanceof Error ? error.message : "Model test failed.",
        },
      }));
    } finally {
      setTestingModelId(null);
    }
  };

  const handleSaveMediaSettings = async () => {
    setSavingMediaSettings(true);
    setMediaSettingsMessage("");
    try {
      await onSavePrefs({
        ...prefs,
        image_provider: mediaSettings.imageProvider,
        image_key_id: mediaSettings.imageKeyId,
        image_model: mediaSettings.imageModel.trim(),
        audio_provider: mediaSettings.audioProvider,
        audio_key_id: mediaSettings.audioKeyId,
        audio_model: mediaSettings.audioModel.trim(),
        gemini_music_key_id: mediaSettings.musicKeyId,
        gemini_music_model: mediaSettings.musicModel,
        openrouter_image_key_id:
          mediaSettings.imageProvider === "openrouter" ? mediaSettings.imageKeyId : "",
        openrouter_image_model:
          mediaSettings.imageProvider === "openrouter" ? mediaSettings.imageModel.trim() : "",
        openrouter_audio_key_id:
          mediaSettings.audioProvider === "openrouter" ? mediaSettings.audioKeyId : "",
        openrouter_audio_model:
          mediaSettings.audioProvider === "openrouter" ? mediaSettings.audioModel.trim() : "",
      });
      setMediaSettingsMessage("Media model settings saved.");
    } catch (error) {
      setMediaSettingsMessage(
        error instanceof Error ? error.message : "Could not save media settings.",
      );
    } finally {
      setSavingMediaSettings(false);
    }
  };

  return (
    <section className="rounded-xl border border-border bg-card p-5 space-y-5">
      <datalist id="openrouter-model-catalog">
        {(openRouterCatalogQuery.data ?? []).map((modelOption) => (
          <option key={modelOption.id} value={modelOption.id} label={modelOption.name} />
        ))}
      </datalist>
      <datalist id="gemini-model-catalog">
        {(geminiCatalogQuery.data ?? []).map((modelOption) => (
          <option key={modelOption.id} value={modelOption.id} label={modelOption.name} />
        ))}
      </datalist>
      <datalist id="openrouter-image-model-catalog">
        {(openRouterImageCatalogQuery.data ?? []).map((modelOption) => (
          <option key={modelOption.id} value={modelOption.id} label={modelOption.name} />
        ))}
      </datalist>
      <datalist id="openrouter-audio-model-catalog">
        {(openRouterAudioCatalogQuery.data ?? []).map((modelOption) => (
          <option key={modelOption.id} value={modelOption.id} label={modelOption.name} />
        ))}
      </datalist>
      <datalist id="gemini-image-model-catalog">
        {[...GEMINI_IMAGE_MODELS, ...(geminiImageCatalogQuery.data ?? [])]
          .filter(
            (modelOption, index, models) =>
              models.findIndex((entry) => entry.id === modelOption.id) === index,
          )
          .map((modelOption) => (
            <option key={modelOption.id} value={modelOption.id} label={modelOption.name} />
          ))}
      </datalist>
      <datalist id="gemini-tts-model-catalog">
        {[...GEMINI_TTS_MODELS, ...(geminiTtsCatalogQuery.data ?? [])]
          .filter(
            (modelOption, index, models) =>
              models.findIndex((entry) => entry.id === modelOption.id) === index,
          )
          .map((modelOption) => (
            <option key={modelOption.id} value={modelOption.id} label={modelOption.name} />
          ))}
      </datalist>

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground flex items-center gap-2">
            <Key className="h-4 w-4 text-primary" />
            Custom AI API Keys
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Connect Groq, Gemini, DeepSeek, OpenRouter, Mistral, or a local endpoint and select a
            model ID supported by that provider.
          </p>
        </div>
        <span className="rounded-full bg-primary/10 text-primary border border-primary/20 px-2.5 py-0.5 text-xs font-bold">
          {customKeys.filter((k) => k.enabled !== false).length} Active
        </span>
      </div>

      {/* Add Key Form */}
      <div className="rounded-lg border border-border bg-background p-4 space-y-4">
        <h3 className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-1.5">
          <Plus className="h-3.5 w-3.5 text-primary" /> Add Provider Key
        </h3>

        {/* Provider picker */}
        <label className="grid gap-1">
          <span className="text-xs font-medium text-muted-foreground">AI Provider</span>
          <select
            value={provider}
            onChange={(e) => {
              const nextProvider = e.target.value;
              if (isAiProvider(nextProvider)) handleProviderChange(nextProvider);
            }}
            className="rounded-md border border-border bg-card p-2 text-xs font-semibold text-foreground"
          >
            <option value="groq">⚡ Groq (Ultra-Fast)</option>
            <option value="gemini">🔷 Google Gemini</option>
            <option value="openrouter">🌐 OpenRouter</option>
            <option value="openai">🟢 OpenAI</option>
            <option value="deepseek">🐋 DeepSeek</option>
            <option value="mistral">🌀 Mistral AI</option>
            <option value="custom">🛠️ Custom / Local Endpoint</option>
          </select>
          <span className="text-[11px] text-muted-foreground">{preset.hint}</span>
        </label>

        <label className="grid gap-1">
          <span className="text-xs font-medium text-muted-foreground">Model ID</span>
          <input
            type="text"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            list={provider === "openrouter" ? "openrouter-model-catalog" : undefined}
            placeholder={preset.defaultModel}
            className="rounded-md border border-border bg-card p-2 text-xs font-mono"
          />
          {provider === "openrouter" && (
            <div className="grid gap-1 text-[11px] text-muted-foreground">
              <span>
                Choose from the live catalog or enter a model ID. Check OpenRouter pricing; model
                latency varies with provider load.
              </span>
              {openRouterCatalogQuery.isLoading && <span>Loading available models…</span>}
              {openRouterCatalogQuery.isError && (
                <span>Could not load the catalog: {openRouterCatalogQuery.error.message}</span>
              )}
            </div>
          )}
        </label>

        {/* Base URL — only for custom provider */}
        {provider === "custom" && (
          <label className="grid gap-1">
            <span className="text-xs font-medium text-muted-foreground">Base Endpoint URL</span>
            <input
              type="text"
              placeholder="http://localhost:11434/v1/chat/completions"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              className="rounded-md border border-border bg-card p-2 text-xs font-mono"
            />
          </label>
        )}

        {/* API Key */}
        <div className="space-y-1">
          <label className="text-xs font-medium text-muted-foreground block">
            API Key{provider === "custom" && " (optional for local models)"}
          </label>
          <div className="relative flex items-center">
            <input
              type={showKey ? "text" : "password"}
              placeholder={`Paste your ${preset.name} API key  (${preset.placeholder})`}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              className="w-full rounded-md border border-border bg-card p-2 pr-10 text-xs font-mono"
            />
            <button
              type="button"
              onClick={() => setShowKey(!showKey)}
              className="absolute right-2.5 text-muted-foreground hover:text-foreground p-1"
              title={showKey ? "Hide key" : "Show key"}
            >
              {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>

        {/* Optional label */}
        <label className="grid gap-1">
          <span className="text-xs font-medium text-muted-foreground">Label (optional)</span>
          <input
            type="text"
            placeholder="e.g. My Groq key"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            className="rounded-md border border-border bg-card p-2 text-xs"
          />
        </label>

        {/* Test result */}
        {testResult && (
          <div
            className={`flex items-center gap-2 rounded-md p-3 text-xs ${
              testResult.success
                ? "border border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                : "border border-destructive/30 bg-destructive/10 text-destructive"
            }`}
          >
            {testResult.success ? (
              <>
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>
                  Connection successful — response in <strong>{testResult.latencyMs}ms</strong>.
                </span>
              </>
            ) : (
              <>
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>Failed: {testResult.error}</span>
              </>
            )}
          </div>
        )}

        {/* Buttons */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            disabled={testing || !model.trim() || (!apiKey.trim() && provider !== "custom")}
            onClick={handleTestConnection}
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-2 text-xs font-semibold hover:bg-accent disabled:opacity-50 transition-colors"
          >
            {testing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Zap className="h-3.5 w-3.5 text-primary" />
            )}
            Test Connection
          </button>

          <button
            type="button"
            disabled={isSaving || !model.trim() || (!apiKey.trim() && provider !== "custom")}
            onClick={handleAddKey}
            className="inline-flex items-center gap-1.5 rounded-md bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors shadow-sm"
          >
            {isSaving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Plus className="h-3.5 w-3.5" />
            )}
            Save Key
          </button>
        </div>
      </div>

      {/* Saved Keys List */}
      <div className="space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
          Saved Keys ({customKeys.length})
        </h3>

        {customKeys.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border p-5 text-center text-xs text-muted-foreground">
            No keys added yet. Choose a provider above and paste your API key to get started.
          </p>
        ) : (
          <div className="grid gap-2">
            {customKeys.map((item) => {
              const meta = (PROVIDER_PRESETS[item.provider] ?? PROVIDER_PRESETS["custom"])!;
              const hasKey = item.keyConfigured ?? Boolean(item.apiKey?.trim());
              const keyStatus = hasKey ? "API key configured" : "No key (local)";
              const modelDraft = modelDrafts[item.id] ?? item.model;
              const modelCatalogQuery = savedModelCatalogById.get(item.id);
              const modelTest =
                savedModelTests[item.id]?.model === modelDraft.trim()
                  ? savedModelTests[item.id]
                  : undefined;

              return (
                <div
                  key={item.id}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3.5 transition-all ${
                    item.enabled !== false
                      ? "border-border bg-card"
                      : "border-border/50 bg-muted/20 opacity-60"
                  }`}
                >
                  <div className="min-w-[240px] flex-1 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-base">{meta.icon}</span>
                      <span className="font-semibold text-xs text-foreground">
                        {item.label || meta.name}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-mono font-bold ${meta.badgeColor}`}
                      >
                        {item.model}
                      </span>
                    </div>
                    <div className="text-[11px] text-muted-foreground font-mono flex items-center gap-2">
                      <span>{keyStatus}</span>
                      <span>·</span>
                      <span>Added {new Date(item.createdAt).toLocaleDateString()}</span>
                    </div>
                    {item.provider !== "custom" && (
                      <div className="mt-2 grid gap-2 sm:grid-cols-[minmax(12rem,1fr)_auto_auto]">
                        <datalist id={`saved-model-catalog-${item.id}`}>
                          {(modelCatalogQuery?.data ?? []).map((modelOption) => (
                            <option
                              key={modelOption.id}
                              value={modelOption.id}
                              label={modelOption.name}
                            />
                          ))}
                        </datalist>
                        <label className="grid gap-1">
                          <span className="text-[11px] font-medium text-muted-foreground">
                            {meta.name} model
                          </span>
                          <input
                            type="text"
                            value={modelDraft}
                            onChange={(event) =>
                              setModelDrafts((current) => ({
                                ...current,
                                [item.id]: event.target.value,
                              }))
                            }
                            list={`saved-model-catalog-${item.id}`}
                            className="rounded-md border border-border bg-background p-2 text-xs font-mono"
                          />
                        </label>
                        <button
                          type="button"
                          disabled={!hasKey || !modelDraft.trim() || testingModelId === item.id}
                          onClick={() => void handleTestSavedModel(item)}
                          className="self-end rounded-md border border-border px-2.5 py-2 text-[11px] font-semibold hover:bg-accent disabled:opacity-50"
                        >
                          {testingModelId === item.id ? "Testing…" : "Test model"}
                        </button>
                        <button
                          type="button"
                          disabled={
                            !modelDraft.trim() ||
                            modelDraft.trim() === item.model ||
                            savingModelId === item.id
                          }
                          onClick={() => void handleSaveSavedModel(item)}
                          className="self-end rounded-md border border-border px-2.5 py-2 text-[11px] font-semibold hover:bg-accent disabled:opacity-50"
                        >
                          {savingModelId === item.id ? "Saving…" : "Save model"}
                        </button>
                        <span className="text-[11px] text-muted-foreground sm:col-span-3">
                          {modelCatalogQuery?.isLoading
                            ? "Loading available models. "
                            : modelCatalogQuery?.isError
                              ? `Could not load the catalog: ${modelCatalogQuery.error.message} You can still enter a model ID manually. `
                              : ""}
                          Test sends a short request and may use provider credits. Save the model
                          you want this key to use for future generations.
                        </span>
                        {modelTest && (
                          <span
                            className={`text-[11px] sm:col-span-3 ${
                              modelTest.success ? "text-emerald-500" : "text-destructive"
                            }`}
                          >
                            {modelTest.success
                              ? `Response in ${modelTest.latencyMs}ms.`
                              : `Test failed: ${modelTest.error ?? "Unknown error."}`}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleToggleKey(item.id)}
                      className={`rounded px-2.5 py-1 text-[11px] font-semibold border ${
                        item.enabled !== false
                          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                          : "border-border text-muted-foreground"
                      }`}
                    >
                      {item.enabled !== false ? "Active" : "Disabled"}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDeleteKey(item.id, item.label || item.model)}
                      className="rounded p-1.5 text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
                      title="Delete key"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="space-y-4 rounded-lg border border-border bg-background p-4">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
            Image, voice, and music models
          </h3>
          <p className="mt-1 text-[11px] text-muted-foreground">
            Choose a saved Gemini or OpenRouter key and a model compatible with the selected media
            task. Provider model availability may vary by account and region.
          </p>
        </div>
        {usableOpenRouterKeys.length === 0 && usableGeminiKeys.length === 0 && (
          <p className="text-xs text-muted-foreground">
            Add and enable a Gemini or OpenRouter key above to configure media generation.
          </p>
        )}
        <div className="grid gap-4 md:grid-cols-2">
          <div className="grid content-start gap-2 rounded-md border border-border p-3">
            <h4 className="text-xs font-semibold">Image generation</h4>
            <p className="text-[11px] text-muted-foreground">
              This selection is used for generated scene images and thumbnails.
            </p>
            <label className="grid gap-1">
              <span className="text-[11px] text-muted-foreground">Provider</span>
              <select
                value={mediaSettings.imageProvider}
                onChange={(event) => {
                  if (!isMediaProvider(event.target.value)) return;
                  const imageProvider = event.target.value;
                  const keys = imageProvider === "gemini" ? usableGeminiKeys : usableOpenRouterKeys;
                  setMediaSettings((current) => ({
                    ...current,
                    imageProvider,
                    imageKeyId: keys.some((key) => key.id === current.imageKeyId)
                      ? current.imageKeyId
                      : (keys[0]?.id ?? ""),
                  }));
                }}
                className="rounded-md border border-border bg-card p-2 text-xs"
              >
                <option value="openrouter">OpenRouter</option>
                <option value="gemini">Google Gemini</option>
              </select>
            </label>
            <label className="grid gap-1">
              <span className="text-[11px] text-muted-foreground">Saved key</span>
              <select
                value={mediaSettings.imageKeyId}
                onChange={(event) =>
                  setMediaSettings((current) => ({ ...current, imageKeyId: event.target.value }))
                }
                className="rounded-md border border-border bg-card p-2 text-xs"
              >
                <option value="">Choose a key</option>
                {(mediaSettings.imageProvider === "gemini"
                  ? usableGeminiKeys
                  : usableOpenRouterKeys
                ).map((key) => (
                  <option key={key.id} value={key.id}>
                    {key.label || key.id}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1">
              <span className="text-[11px] text-muted-foreground">Image model ID</span>
              <input
                value={mediaSettings.imageModel}
                onChange={(event) =>
                  setMediaSettings((current) => ({ ...current, imageModel: event.target.value }))
                }
                list={
                  mediaSettings.imageProvider === "gemini"
                    ? "gemini-image-model-catalog"
                    : "openrouter-image-model-catalog"
                }
                placeholder="Select an image-output model"
                className="rounded-md border border-border bg-card p-2 text-xs font-mono"
              />
            </label>
            {mediaSettings.imageProvider === "gemini" ? (
              <>
                {geminiImageCatalogQuery.isLoading && (
                  <span className="text-[11px] text-muted-foreground">
                    Loading Gemini image models…
                  </span>
                )}
                {geminiImageCatalogQuery.isError && (
                  <span className="text-[11px] text-destructive">
                    Could not load Gemini image models: {geminiImageCatalogQuery.error.message}
                  </span>
                )}
              </>
            ) : (
              <>
                {openRouterImageCatalogQuery.isLoading && (
                  <span className="text-[11px] text-muted-foreground">Loading image models…</span>
                )}
                {openRouterImageCatalogQuery.isError && (
                  <span className="text-[11px] text-destructive">
                    Could not load image models: {openRouterImageCatalogQuery.error.message}
                  </span>
                )}
              </>
            )}
          </div>

          <div className="grid content-start gap-2 rounded-md border border-border p-3">
            <h4 className="text-xs font-semibold">Voice generation</h4>
            <label className="grid gap-1">
              <span className="text-[11px] text-muted-foreground">Provider</span>
              <select
                value={mediaSettings.audioProvider}
                onChange={(event) => {
                  if (!isMediaProvider(event.target.value)) return;
                  const audioProvider = event.target.value;
                  const keys = audioProvider === "gemini" ? usableGeminiKeys : usableOpenRouterKeys;
                  setMediaSettings((current) => ({
                    ...current,
                    audioProvider,
                    audioKeyId: keys.some((key) => key.id === current.audioKeyId)
                      ? current.audioKeyId
                      : (keys[0]?.id ?? ""),
                  }));
                }}
                className="rounded-md border border-border bg-card p-2 text-xs"
              >
                <option value="openrouter">OpenRouter</option>
                <option value="gemini">Google Gemini</option>
              </select>
            </label>
            <label className="grid gap-1">
              <span className="text-[11px] text-muted-foreground">Saved key</span>
              <select
                value={mediaSettings.audioKeyId}
                onChange={(event) =>
                  setMediaSettings((current) => ({ ...current, audioKeyId: event.target.value }))
                }
                className="rounded-md border border-border bg-card p-2 text-xs"
              >
                <option value="">Choose a key</option>
                {(mediaSettings.audioProvider === "gemini"
                  ? usableGeminiKeys
                  : usableOpenRouterKeys
                ).map((key) => (
                  <option key={key.id} value={key.id}>
                    {key.label || key.id}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1">
              <span className="text-[11px] text-muted-foreground">Audio-output model ID</span>
              <input
                value={mediaSettings.audioModel}
                onChange={(event) =>
                  setMediaSettings((current) => ({ ...current, audioModel: event.target.value }))
                }
                list={
                  mediaSettings.audioProvider === "gemini"
                    ? "gemini-tts-model-catalog"
                    : "openrouter-audio-model-catalog"
                }
                placeholder="Select an audio-output model"
                className="rounded-md border border-border bg-card p-2 text-xs font-mono"
              />
            </label>
            {mediaSettings.audioProvider === "gemini" ? (
              <>
                {geminiTtsCatalogQuery.isLoading && (
                  <span className="text-[11px] text-muted-foreground">
                    Loading Gemini speech models…
                  </span>
                )}
                {geminiTtsCatalogQuery.isError && (
                  <span className="text-[11px] text-destructive">
                    Could not load Gemini speech models: {geminiTtsCatalogQuery.error.message}
                  </span>
                )}
                <span className="text-[11px] text-muted-foreground">
                  Gemini voices use the documented preset names in the generation panel.
                </span>
              </>
            ) : (
              <>
                {openRouterAudioCatalogQuery.isLoading && (
                  <span className="text-[11px] text-muted-foreground">Loading audio models…</span>
                )}
                {openRouterAudioCatalogQuery.isError && (
                  <span className="text-[11px] text-destructive">
                    Could not load audio models: {openRouterAudioCatalogQuery.error.message}
                  </span>
                )}
                <span className="text-[11px] text-muted-foreground">
                  Available voices depend on the selected model.
                </span>
              </>
            )}
          </div>

          <div className="grid content-start gap-2 rounded-md border border-border p-3 md:col-span-2">
            <h4 className="text-xs font-semibold">Gemini background music</h4>
            <label className="grid gap-1">
              <span className="text-[11px] text-muted-foreground">Gemini key</span>
              <select
                value={mediaSettings.musicKeyId}
                onChange={(event) =>
                  setMediaSettings((current) => ({ ...current, musicKeyId: event.target.value }))
                }
                className="rounded-md border border-border bg-card p-2 text-xs"
              >
                <option value="">Choose a key</option>
                {usableGeminiKeys.map((key) => (
                  <option key={key.id} value={key.id}>
                    {key.label || key.id}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1">
              <span className="text-[11px] text-muted-foreground">Music model</span>
              <select
                value={mediaSettings.musicModel}
                onChange={(event) =>
                  setMediaSettings((current) => ({ ...current, musicModel: event.target.value }))
                }
                className="rounded-md border border-border bg-card p-2 text-xs font-mono"
              >
                {GEMINI_MUSIC_MODELS.map((modelOption) => (
                  <option key={modelOption.id} value={modelOption.id}>
                    {modelOption.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={savingMediaSettings}
            onClick={() => void handleSaveMediaSettings()}
            className="rounded-md border border-border px-3 py-2 text-xs font-semibold hover:bg-accent disabled:opacity-50"
          >
            {savingMediaSettings ? "Saving…" : "Save media models"}
          </button>
          {mediaSettingsMessage && (
            <span className="text-xs text-muted-foreground">{mediaSettingsMessage}</span>
          )}
        </div>
      </div>
    </section>
  );
}
