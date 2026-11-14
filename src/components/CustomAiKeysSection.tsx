import { useState } from "react";
import {
  Sparkles,
  Key,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Trash2,
  Eye,
  EyeOff,
  Zap,
  Globe,
  Plus,
  Server,
  RefreshCw,
} from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { testAiKey } from "@/lib/studio.functions";

export type CustomKeyItem = {
  id: string;
  provider: "groq" | "gemini" | "openrouter" | "openai" | "deepseek" | "mistral" | "custom";
  label?: string | undefined;
  model: string;
  apiKey: string;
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
    models: { id: string; label: string }[];
  }
> = {
  groq: {
    name: "Groq (Ultra-Fast)",
    icon: "⚡",
    badgeColor: "bg-orange-500/15 text-orange-400 border-orange-500/30",
    placeholder: "gsk_...",
    defaultModel: "llama-3.3-70b-versatile",
    models: [
      { id: "llama-3.3-70b-versatile", label: "Llama 3.3 70B Versatile (Recommended)" },
      { id: "llama-3.1-8b-instant", label: "Llama 3.1 8B Instant (Ultra-fast)" },
      { id: "deepseek-r1-distill-llama-70b", label: "DeepSeek R1 Distill Llama 70B (Reasoning)" },
      { id: "mixtral-8x7b-32768", label: "Mixtral 8x7B (32k Context)" },
      { id: "gemma2-9b-it", label: "Gemma 2 9B IT" },
      { id: "custom", label: "Custom model..." },
    ],
  },
  gemini: {
    name: "Google Gemini",
    icon: "🔷",
    badgeColor: "bg-blue-500/15 text-blue-400 border-blue-500/30",
    placeholder: "AIzaSy...",
    defaultModel: "gemini-2.5-flash",
    models: [
      { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash (Recommended)" },
      { id: "gemini-2.0-flash", label: "Gemini 2.0 Flash" },
      { id: "gemini-1.5-flash", label: "Gemini 1.5 Flash" },
      { id: "gemini-1.5-pro", label: "Gemini 1.5 Pro" },
      { id: "custom", label: "Custom model..." },
    ],
  },
  openrouter: {
    name: "OpenRouter",
    icon: "🌐",
    badgeColor: "bg-purple-500/15 text-purple-400 border-purple-500/30",
    placeholder: "sk-or-v1-...",
    defaultModel: "google/gemma-3-27b-it",
    models: [
      { id: "google/gemma-3-27b-it", label: "Google Gemma 3 27B (Default)" },
      { id: "meta-llama/llama-3.3-70b-instruct", label: "Meta Llama 3.3 70B Instruct" },
      { id: "anthropic/claude-3.5-sonnet", label: "Claude 3.5 Sonnet" },
      { id: "deepseek/deepseek-chat", label: "DeepSeek V3" },
      { id: "openai/gpt-4o-mini", label: "OpenAI GPT-4o Mini" },
      { id: "custom", label: "Custom model..." },
    ],
  },
  openai: {
    name: "OpenAI",
    icon: "🟢",
    badgeColor: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
    placeholder: "sk-proj-...",
    defaultModel: "gpt-4o-mini",
    models: [
      { id: "gpt-4o-mini", label: "GPT-4o Mini (Fast & Affordable)" },
      { id: "gpt-4o", label: "GPT-4o (High Intelligence)" },
      { id: "o3-mini", label: "o3-mini (Reasoning)" },
      { id: "gpt-3.5-turbo", label: "GPT-3.5 Turbo" },
      { id: "custom", label: "Custom model..." },
    ],
  },
  deepseek: {
    name: "DeepSeek",
    icon: "🐋",
    badgeColor: "bg-cyan-500/15 text-cyan-400 border-cyan-500/30",
    placeholder: "sk-...",
    defaultModel: "deepseek-chat",
    models: [
      { id: "deepseek-chat", label: "DeepSeek-V3 (Chat)" },
      { id: "deepseek-reasoner", label: "DeepSeek-R1 (Reasoner)" },
      { id: "custom", label: "Custom model..." },
    ],
  },
  mistral: {
    name: "Mistral AI",
    icon: "🌀",
    badgeColor: "bg-amber-500/15 text-amber-400 border-amber-500/30",
    placeholder: "...",
    defaultModel: "mistral-small-latest",
    models: [
      { id: "mistral-small-latest", label: "Mistral Small (Fast)" },
      { id: "mistral-large-latest", label: "Mistral Large" },
      { id: "codestral-latest", label: "Codestral" },
      { id: "custom", label: "Custom model..." },
    ],
  },
  custom: {
    name: "Custom / Local Endpoint",
    icon: "🛠️",
    badgeColor: "bg-zinc-500/15 text-zinc-400 border-zinc-500/30",
    placeholder: "Optional API Key",
    defaultModel: "qwen2.5:7b",
    models: [{ id: "custom", label: "Custom model..." }],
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

  // Form input state
  const [provider, setProvider] = useState<
    "groq" | "gemini" | "openrouter" | "openai" | "deepseek" | "mistral" | "custom"
  >("groq");
  const [selectedModel, setSelectedModel] = useState<string>("llama-3.3-70b-versatile");
  const [customModelName, setCustomModelName] = useState<string>("");
  const [apiKey, setApiKey] = useState<string>("");
  const [baseUrl, setBaseUrl] = useState<string>("http://localhost:11434/v1/chat/completions");
  const [label, setLabel] = useState<string>("");
  const [showKey, setShowKey] = useState(false);

  // Testing & feedback state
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
    const preset = PROVIDER_PRESETS[newP];
    if (preset) {
      setSelectedModel(preset.defaultModel);
      setCustomModelName("");
    }
    setTestResult(null);
  };

  const getEffectiveModel = () => {
    if (selectedModel === "custom") return customModelName.trim();
    return selectedModel;
  };

  // Test the key before saving
  const handleTestConnection = async () => {
    const effModel = getEffectiveModel();
    if (!effModel) {
      setTestResult({ success: false, error: "Please enter a model name." });
      return;
    }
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
          model: effModel,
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

  // Add the key to settings
  const handleAddKey = async () => {
    const effModel = getEffectiveModel();
    if (!effModel) {
      alert("Please select or enter a model name.");
      return;
    }
    if (!apiKey.trim() && provider !== "custom") {
      alert("Please enter the API key.");
      return;
    }

    setIsSaving(true);
    try {
      const newItem: CustomKeyItem = {
        id: `key_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        provider,
        label: label.trim() || `${PROVIDER_PRESETS[provider]?.name} - ${effModel}`,
        model: effModel,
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
      setCustomModelName("");
      setTestResult(null);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Could not save key.");
    } finally {
      setIsSaving(false);
    }
  };

  // Toggle key enabled/disabled
  const handleToggleKey = async (id: string) => {
    const updatedKeys = customKeys.map((k) =>
      k.id === id ? { ...k, enabled: k.enabled === false ? true : false } : k
    );
    await onSavePrefs({
      ...prefs,
      custom_ai_keys: updatedKeys,
    });
  };

  // Delete a key
  const handleDeleteKey = async (id: string, name: string) => {
    if (!confirm(`Remove API key "${name}"?`)) return;
    const updatedKeys = customKeys.filter((k) => k.id !== id);
    await onSavePrefs({
      ...prefs,
      custom_ai_keys: updatedKeys,
    });
  };

  const preset = PROVIDER_PRESETS[provider];

  return (
    <section className="rounded-xl border border-border bg-card p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground flex items-center gap-2">
            <Key className="h-4 w-4 text-primary" />
            Custom AI Models & API Keys
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Connect Groq, Gemini, DeepSeek, OpenRouter, Mistral, or custom OpenAI endpoints. When
            configured, the studio prioritizes your connected models for script writing, research,
            and storyboards.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-primary/10 text-primary border border-primary/20 px-2.5 py-0.5 text-xs font-bold">
            {customKeys.filter((k) => k.enabled !== false).length} Active Keys
          </span>
        </div>
      </div>

      {/* Add New Key Form */}
      <div className="rounded-lg border border-border bg-background p-4 space-y-4">
        <h3 className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-1.5">
          <Plus className="h-3.5 w-3.5 text-primary" /> Add AI Model & Key
        </h3>

        <div className="grid gap-3 sm:grid-cols-2">
          {/* Provider Selection */}
          <label className="grid gap-1">
            <span className="text-xs font-medium text-muted-foreground">AI Provider</span>
            <select
              value={provider}
              onChange={(e) => handleProviderChange(e.target.value as any)}
              className="rounded-md border border-border bg-card p-2 text-xs font-semibold text-foreground"
            >
              <option value="groq">⚡ Groq (Ultra-Fast Llama & Mixtral)</option>
              <option value="gemini">🔷 Google Gemini (Flash & Pro)</option>
              <option value="openrouter">🌐 OpenRouter (Gemma, Claude, Llama)</option>
              <option value="openai">🟢 OpenAI (GPT-4o, o3-mini)</option>
              <option value="deepseek">🐋 DeepSeek (V3, R1)</option>
              <option value="mistral">🌀 Mistral AI (Small, Large, Codestral)</option>
              <option value="custom">🛠️ Custom / Local Endpoint (Ollama, vLLM)</option>
            </select>
          </label>

          {/* Model Selection */}
          <label className="grid gap-1">
            <span className="text-xs font-medium text-muted-foreground">Model</span>
            <select
              value={selectedModel}
              onChange={(e) => setSelectedModel(e.target.value)}
              className="rounded-md border border-border bg-card p-2 text-xs font-semibold text-foreground"
            >
              {preset?.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Custom model name text input if custom selected */}
        {(selectedModel === "custom" || provider === "custom") && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1">
              <span className="text-xs font-medium text-muted-foreground">Custom Model Identifier</span>
              <input
                type="text"
                placeholder="e.g. llama-3.3-70b-versatile or qwen2.5:7b"
                value={customModelName}
                onChange={(e) => setCustomModelName(e.target.value)}
                className="rounded-md border border-border bg-card p-2 text-xs font-mono"
              />
            </label>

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
          </div>
        )}

        {/* API Key Input */}
        <div className="space-y-1">
          <label className="text-xs font-medium text-muted-foreground block">
            API Key {provider === "custom" && "(Optional for local models)"}
          </label>
          <div className="relative flex items-center">
            <input
              type={showKey ? "text" : "password"}
              placeholder={`Paste your ${preset?.name} API key (${preset?.placeholder})`}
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

        {/* Optional Label */}
        <label className="grid gap-1">
          <span className="text-xs font-medium text-muted-foreground">Label (Optional note for you)</span>
          <input
            type="text"
            placeholder="e.g. Production Groq Key"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            className="rounded-md border border-border bg-card p-2 text-xs"
          />
        </label>

        {/* Test Result Message */}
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
                  Connection successful! Valid response received in{" "}
                  <strong>{testResult.latencyMs}ms</strong>.
                </span>
              </>
            ) : (
              <>
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>Connection failed: {testResult.error}</span>
              </>
            )}
          </div>
        )}

        {/* Buttons */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            disabled={testing || (!apiKey.trim() && provider !== "custom")}
            onClick={handleTestConnection}
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-2 text-xs font-semibold hover:bg-accent disabled:opacity-50 transition-colors"
          >
            {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Zap className="h-3.5 w-3.5 text-primary" />}
            <span>Test Connection</span>
          </button>

          <button
            type="button"
            disabled={isSaving || (!apiKey.trim() && provider !== "custom")}
            onClick={handleAddKey}
            className="inline-flex items-center gap-1.5 rounded-md bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors shadow-sm"
          >
            {isSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            <span>Save Model Key</span>
          </button>
        </div>
      </div>

      {/* Configured Keys List */}
      <div className="space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
          Configured Keys ({customKeys.length})
        </h3>

        {customKeys.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border p-5 text-center text-xs text-muted-foreground">
            No custom AI keys added yet. Choose a model above and paste your API key to get started!
          </p>
        ) : (
          <div className="grid gap-2">
            {customKeys.map((item) => {
              const meta = (PROVIDER_PRESETS[item.provider] ?? PROVIDER_PRESETS["custom"])!;
              const maskedKey = item.apiKey
                ? `${item.apiKey.slice(0, 6)}••••••••${item.apiKey.slice(-4)}`
                : "No key (local)";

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
                      <span>{maskedKey}</span>
                      <span>·</span>
                      <span>Added {new Date(item.createdAt).toLocaleDateString()}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {/* Toggle button */}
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

                    {/* Delete button */}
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
