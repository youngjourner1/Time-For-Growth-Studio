import { useState } from "react";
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
import { testAiKey } from "@/lib/studio.functions";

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
    defaultModel: "llama-3.3-70b-versatile",
    hint: "Llama 3.3 70B Versatile · ultra-fast inference",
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
    defaultModel: "google/gemma-3-27b-it",
    hint: "Gemma 3 27B · access 100s of models",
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
  prefs: any;
  onSavePrefs: (updatedPrefs: any) => Promise<void>;
}) {
  const runTest = useServerFn(testAiKey);

  const [provider, setProvider] = useState<
    "groq" | "gemini" | "openrouter" | "openai" | "deepseek" | "mistral" | "custom"
  >("groq");
  const [model, setModel] = useState(PROVIDER_PRESETS.groq.defaultModel);
  const [apiKey, setApiKey] = useState<string>("");
  const [baseUrl, setBaseUrl] = useState<string>("http://localhost:11434/v1/chat/completions");
  const [label, setLabel] = useState<string>("");
  const [showKey, setShowKey] = useState(false);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    latencyMs?: number;
    error?: string;
  } | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const customKeys: CustomKeyItem[] = prefs?.custom_ai_keys ?? [];

  const handleProviderChange = (
    newP: "groq" | "gemini" | "openrouter" | "openai" | "deepseek" | "mistral" | "custom"
  ) => {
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
      k.id === id ? { ...k, enabled: k.enabled === false ? true : false } : k
    );
    await onSavePrefs({ ...prefs, custom_ai_keys: updatedKeys });
  };

  const handleDeleteKey = async (id: string, name: string) => {
    if (!confirm(`Remove API key "${name}"?`)) return;
    const updatedKeys = customKeys.filter((k) => k.id !== id);
    await onSavePrefs({ ...prefs, custom_ai_keys: updatedKeys });
  };

  return (
    <section className="rounded-xl border border-border bg-card p-5 space-y-5">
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
            onChange={(e) => handleProviderChange(e.target.value as any)}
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
            placeholder={preset.defaultModel}
            className="rounded-md border border-border bg-card p-2 text-xs font-mono"
          />
          {provider === "openrouter" && (
            <span className="text-[11px] text-muted-foreground">
              Choose a model marked free in OpenRouter’s catalog to avoid model charges; availability and rate limits vary.
            </span>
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

              return (
                <div
                  key={item.id}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3.5 transition-all ${
                    item.enabled !== false
                      ? "border-border bg-card"
                      : "border-border/50 bg-muted/20 opacity-60"
                  }`}
                >
                  <div className="space-y-1">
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
    </section>
  );
}
