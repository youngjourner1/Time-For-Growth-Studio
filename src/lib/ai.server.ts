import { normalizeGeminiModel } from "./gemini-model.ts";
import { normalizeGroqModel } from "./groq-model.ts";
import { DEFAULT_OPENROUTER_MODEL, normalizeOpenRouterModel } from "./openrouter-model.ts";
import { openRouterHeaders, withProviderRetry } from "./provider-http.ts";

/**
 * Writing AI with provider rotation and optional local fallback.
 * Order: configured Groq → Gemini → OpenRouter → other configured providers → local Ollama.
 * Paid OpenAI fallback is opt-in via AI_ALLOW_PAID_FALLBACK=true.
 * Multiple keys per provider are supported via numbered suffixes or comma-separated values.
 * Transient errors retry with backoff, then move to the next configured provider.
 */
export type CustomAiKeyConfig = {
  id: string;
  provider: "groq" | "gemini" | "openrouter" | "openai" | "deepseek" | "mistral" | "custom";
  label?: string;
  model: string;
  apiKey: string;
  baseUrl?: string;
  enabled?: boolean;
};

export type Provider = {
  name: string;
  url: string;
  model: string;
  kind?: CustomAiKeyConfig["provider"] | "ollama";
  key?: string | undefined;
  jsonMode: boolean;
  extraBody?: Record<string, unknown> | undefined;
};

export function createProviderFromConfig(config: CustomAiKeyConfig): Provider {
  const p = config.provider;
  const model = config.model?.trim() || "";
  const key = config.apiKey?.trim();

  switch (p) {
    case "groq": {
      const groqModel = normalizeGroqModel(model);
      return {
        name: `Groq (${groqModel})`,
        url: "https://api.groq.com/openai/v1/chat/completions",
        model: groqModel,
        kind: "groq",
        key,
        jsonMode: true,
      };
    }
    case "gemini": {
      const geminiModel = normalizeGeminiModel(model);
      return {
        name: `Google Gemini (${geminiModel})`,
        url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
        model: geminiModel,
        kind: "gemini",
        key,
        jsonMode: true,
      };
    }
    case "openrouter": {
      const openRouterModel = normalizeOpenRouterModel(model);
      return {
        name: `OpenRouter (${openRouterModel})`,
        url: "https://openrouter.ai/api/v1/chat/completions",
        model: openRouterModel,
        kind: "openrouter",
        key,
        jsonMode: true,
      };
    }
    case "openai":
      return {
        name: `OpenAI (${model || "gpt-4o-mini"})`,
        url: "https://api.openai.com/v1/chat/completions",
        model: model || "gpt-4o-mini",
        kind: "openai",
        key,
        jsonMode: true,
      };
    case "deepseek":
      return {
        name: `DeepSeek (${model || "deepseek-chat"})`,
        url: "https://api.deepseek.com/v1/chat/completions",
        model: model || "deepseek-chat",
        kind: "deepseek",
        key,
        jsonMode: true,
      };
    case "mistral":
      return {
        name: `Mistral AI (${model || "mistral-small-latest"})`,
        url: "https://api.mistral.ai/v1/chat/completions",
        model: model || "mistral-small-latest",
        kind: "mistral",
        key,
        jsonMode: true,
      };
    case "custom":
    default:
      return {
        name: `Custom (${model})`,
        url: (config.baseUrl?.trim() || "http://localhost:11434/v1/chat/completions").replace(
          /\/$/,
          "",
        ),
        model: model || "default",
        kind: "custom",
        key: key || undefined,
        jsonMode: true,
      };
  }
}

export async function loadUserCustomProviders(supabase: any, userId: string): Promise<Provider[]> {
  const { data, error } = await supabase
    .from("user_settings")
    .select("prefs")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(`Could not load your saved AI provider keys: ${error.message}`);

  const keys: CustomAiKeyConfig[] = (data?.prefs as any)?.custom_ai_keys ?? [];
  return keys
    .filter((k) => k.enabled !== false && typeof k.apiKey === "string" && k.apiKey.trim())
    .map(createProviderFromConfig);
}

const DEFAULT_OPENROUTER_MODELS = [DEFAULT_OPENROUTER_MODEL];

/** Collect every configured key for a provider: base names, numbered suffixes, comma-separated values. */
function collectKeys(...baseNames: string[]): string[] {
  const keys: string[] = [];
  const push = (v?: string) => {
    for (const part of (v ?? "").split(",")) {
      const k = part.trim();
      if (k && !keys.includes(k)) keys.push(k);
    }
  };
  for (const name of baseNames) {
    push(process.env[name]);
    for (let i = 2; i <= 10; i++) push(process.env[`${name}_${i}`]);
  }
  return keys;
}

// Round-robin cursor so consecutive calls start on a different key, spreading load.
let rrCursor = 0;
function rotated<T>(items: T[]): T[] {
  if (items.length < 2) return items;
  const start = rrCursor++ % items.length;
  return [...items.slice(start), ...items.slice(0, start)];
}

export function providers(customProviders: Provider[] = []): Provider[] {
  const list: Provider[] = [];
  const appendCustom = (kind: CustomAiKeyConfig["provider"]) => {
    list.push(...customProviders.filter((provider) => provider.kind === kind));
  };
  const groqKeys = rotated(collectKeys("Groq", "GROQ_API_KEY"));
  const geminiKeys = rotated(collectKeys("Gemini", "GEMINI_API_KEY"));
  const openrouterKeys = rotated(collectKeys("Openrouter", "OPENROUTER_API_KEY"));
  const openaiKeys = rotated(collectKeys("Openai", "OPENAI_API_KEY"));

  appendCustom("groq");
  for (const key of groqKeys) {
    list.push({
      name: "Groq",
      url: "https://api.groq.com/openai/v1/chat/completions",
      model: normalizeGroqModel(process.env["GROQ_MODEL"]),
      kind: "groq",
      key,
      jsonMode: true,
    });
  }
  appendCustom("gemini");
  for (const key of geminiKeys) {
    list.push({
      name: "Google Gemini (free tier if available)",
      url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
      model: normalizeGeminiModel(process.env["GEMINI_MODEL"]),
      kind: "gemini",
      key,
      jsonMode: true,
    });
  }
  appendCustom("openrouter");
  const openRouterModels = [
    ...new Set(
      (process.env["OPENROUTER_MODELS"] || DEFAULT_OPENROUTER_MODELS.join(","))
        .split(",")
        .map(normalizeOpenRouterModel)
        .filter(Boolean),
    ),
  ];
  for (const key of openrouterKeys) {
    for (const model of openRouterModels) {
      list.push({
        name: "OpenRouter model",
        url: "https://openrouter.ai/api/v1/chat/completions",
        model,
        kind: "openrouter",
        key,
        jsonMode: true,
      });
    }
  }

  list.push(
    ...customProviders.filter(
      (provider) =>
        provider.kind !== "groq" && provider.kind !== "gemini" && provider.kind !== "openrouter",
    ),
  );
  const ollamaBase = process.env["OLLAMA_BASE_URL"]?.trim().replace(/\/$/, "");
  if (ollamaBase) {
    list.push({
      name: "Local Ollama",
      url: `${ollamaBase}/v1/chat/completions`,
      model: process.env["OLLAMA_MODEL"]?.trim() || "qwen2.5:7b",
      kind: "ollama",
      jsonMode: true,
    });
  }

  // Paid providers are deliberately opt-in. This prevents a quota exhaustion on a
  // free provider from silently starting paid generations. The disable flag wins
  // when both flags are set.
  if (
    process.env["AI_ALLOW_PAID_FALLBACK"] === "true" &&
    process.env["AI_DISABLE_PAID_FALLBACK"] !== "true"
  ) {
    for (const key of openaiKeys) {
      list.push({
        name: "OpenAI (paid fallback enabled)",
        url: "https://api.openai.com/v1/chat/completions",
        model: process.env["OPENAI_MODEL"] || "gpt-4o-mini",
        kind: "openai",
        key,
        jsonMode: true,
      });
    }
  }

  if (!list.length) {
    throw new Error(
      "No AI provider is configured. Add GROQ_API_KEY, GEMINI_API_KEY, or OPENROUTER_API_KEY, or configure OLLAMA_BASE_URL. OpenAI requires AI_ALLOW_PAID_FALLBACK=true.",
    );
  }
  return list;
}

export function friendlyError(status: number, message?: string) {
  if (status === 402)
    return "The AI account is out of credits. Top up the provider balance to keep generating.";
  if (status === 429)
    return message
      ? `Provider rate limit reached: ${message}`
      : "Provider rate limit reached. Wait briefly or check your account's rate limits.";
  if (status === 401 || status === 403)
    return "The AI service rejected the request. Check the API key in Settings.";
  if (status >= 500) return "The AI services are busy right now. Try again in a minute.";
  return message ?? "The AI step failed. Try running it again.";
}

class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function extractJson(text: string): unknown {
  const cleaned = text
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```(?:json)?/gi, "")
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    /* fall through */
  }
  const start = cleaned.search(/[{[]/);
  if (start === -1) throw new Error("no json");
  const close = cleaned[start] === "{" ? "}" : "]";
  const end = cleaned.lastIndexOf(close);
  if (end <= start) throw new Error("no json");
  return JSON.parse(cleaned.slice(start, end + 1));
}

function errMsg(body: unknown): string | undefined {
  const b = (Array.isArray(body) ? body[0] : body) as {
    message?: string;
    error?: { message?: string } | string;
    detail?: string;
  } | null;
  if (!b) return undefined;
  return typeof b.error === "string" ? b.error : (b.error?.message ?? b.message ?? b.detail);
}

/** A small runtime validator for the subset of JSON Schema used by our pipeline prompts. */
function schemaIssue(
  value: unknown,
  schema: Record<string, any>,
  path = "$",
  depth = 0,
): string | null {
  if (depth > 20) return `${path} is nested too deeply`;
  const enumVals = schema["enum"];
  if (Array.isArray(enumVals) && !enumVals.some((allowed: unknown) => allowed === value)) {
    return `${path} is not an allowed value`;
  }

  const sType = schema["type"];
  switch (sType) {
    case "object": {
      if (!value || typeof value !== "object" || Array.isArray(value))
        return `${path} must be an object`;
      const object = value as Record<string, unknown>;
      const requiredList = (schema["required"] ?? []) as string[];
      for (const key of requiredList) {
        if (!(key in object)) return `${path}.${key} is required`;
      }
      const properties = (schema["properties"] ?? {}) as Record<string, Record<string, any>>;
      if (schema["additionalProperties"] === false) {
        const unknownKey = Object.keys(object).find((key) => !(key in properties));
        if (unknownKey) return `${path}.${unknownKey} is unexpected`;
      }
      for (const [key, childSchema] of Object.entries(properties)) {
        if (key in object) {
          const issue = schemaIssue(object[key], childSchema, `${path}.${key}`, depth + 1);
          if (issue) return issue;
        }
      }
      return null;
    }
    case "array": {
      if (!Array.isArray(value)) return `${path} must be an array`;
      const minItems = schema["minItems"];
      if (typeof minItems === "number" && value.length < minItems)
        return `${path} has too few items`;
      const maxItems = schema["maxItems"];
      if (typeof maxItems === "number" && value.length > maxItems)
        return `${path} has too many items`;
      const items = schema["items"];
      if (items) {
        for (let i = 0; i < value.length; i++) {
          const issue = schemaIssue(value[i], items, `${path}[${i}]`, depth + 1);
          if (issue) return issue;
        }
      }
      return null;
    }
    case "string": {
      if (typeof value !== "string") return `${path} must be a string`;
      const minLen = schema["minLength"];
      if (typeof minLen === "number" && value.length < minLen)
        return `${path} is too short`;
      const maxLen = schema["maxLength"];
      if (typeof maxLen === "number" && value.length > maxLen)
        return `${path} is too long`;
      return null;
    }
    case "integer":
      return typeof value === "number" && Number.isInteger(value)
        ? null
        : `${path} must be an integer`;
    case "number":
      return typeof value === "number" && Number.isFinite(value)
        ? null
        : `${path} must be a finite number`;
    case "boolean":
      return typeof value === "boolean" ? null : `${path} must be a boolean`;
    default:
      return null;
  }
}

async function callOnce(
  p: Provider,
  system: string,
  input: string,
  options: {
    jsonMode?: boolean;
    stream?: boolean;
    maxTokens?: number;
    reasoningEffort?: "low" | "medium";
  } = {},
): Promise<string> {
  const stream = options.stream ?? true;
  const res = await fetch(p.url, {
    method: "POST",
    headers:
      p.kind === "openrouter" || p.url.startsWith("https://openrouter.ai/")
        ? openRouterHeaders(p.key, { "Content-Type": "application/json" })
        : {
            "Content-Type": "application/json",
            ...(p.key ? { Authorization: `Bearer ${p.key}` } : {}),
          },
    body: JSON.stringify({
      model: p.model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: input },
      ],
      ...(p.extraBody ?? {}),
      ...((options.jsonMode ?? p.jsonMode) ? { response_format: { type: "json_object" } } : {}),
      temperature: 0.2,
      max_tokens: options.maxTokens ?? 8192,
      ...(p.kind === "openrouter" || p.url.startsWith("https://openrouter.ai/")
        ? { provider: { allow_fallbacks: true } }
        : {}),
      ...(options.reasoningEffort ? { reasoning_effort: options.reasoningEffort } : {}),
      stream,
    }),
    // A wedged provider must not keep one server request open indefinitely. Background
    // workers renew their DB lease while this request is in flight.
    signal: AbortSignal.timeout(65_000),
  });
  if (!res.ok || !res.body) {
    const body = await res.json().catch(() => null);
    throw new HttpError(res.status, friendlyError(res.status, errMsg(body)));
  }

  if (!stream) {
    const body = await res.json().catch(() => null);
    const content = (
      body as {
        choices?: { message?: { content?: string | Array<{ text?: string }> } }[];
      } | null
    )?.choices?.[0]?.message?.content;
    const text =
      typeof content === "string"
        ? content
        : Array.isArray(content)
          ? content.map((part) => part.text ?? "").join("")
          : "";
    if (!text.trim())
      throw new HttpError(502, "The AI returned an empty or unrecognized response.");
    return text;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let streamError = "";

  const consumeBlock = (block: string) => {
    for (const line of block.split(/\r?\n/)) {
      if (!line.startsWith("data:")) continue;
      const raw = line.slice(5).trim();
      if (!raw || raw === "[DONE]") continue;
      try {
        const evt = JSON.parse(raw) as {
          choices?: { delta?: { content?: string | Array<{ type?: string; text?: string }> } }[];
          error?: { message?: string; code?: number };
        };
        const delta = evt.choices?.[0]?.delta?.content;
        if (typeof delta === "string") text += delta;
        else if (Array.isArray(delta)) {
          text += delta.map((part) => (typeof part?.text === "string" ? part.text : "")).join("");
        }
        if (evt.error?.message) streamError = evt.error.message;
      } catch {
        // A provider may send a non-JSON keepalive event. Ignore that frame only.
      }
    }
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() ?? "";
      for (const block of blocks) consumeBlock(block);
    }
    buffer += decoder.decode();
    if (buffer.trim()) consumeBlock(buffer);
  } finally {
    reader.releaseLock();
  }

  if (streamError) throw new HttpError(503, streamError);
  if (!text.trim()) throw new HttpError(503, "The AI returned an empty result.");
  return text;
}

function reasoningEffortForModel(
  model: string,
  effort: "low" | "medium" | "high" = "low",
): "low" | "medium" | undefined {
  if (!/^openai\/gpt-oss-(?:120b|20b)$/i.test(model)) return undefined;
  return effort === "low" ? "low" : "medium";
}

export async function testAiProvider(config: CustomAiKeyConfig): Promise<{
  success: boolean;
  latencyMs?: number;
  error?: string;
}> {
  try {
    const provider = createProviderFromConfig(config);
    const start = Date.now();
    const system = "You are an API connection tester. Reply with a short plain-text confirmation.";
    const reasoningEffort = reasoningEffortForModel(provider.model);
    await withProviderRetry(() =>
      callOnce(provider, system, "Reply with exactly: OK.", {
        jsonMode: false,
        stream: false,
        maxTokens: 32,
        ...(reasoningEffort ? { reasoningEffort } : {}),
      }),
    );
    const latencyMs = Date.now() - start;
    return { success: true, latencyMs };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Connection failed.",
    };
  }
}

export async function callJson<T>(args: {
  instructions: string;
  input: string;
  schemaName?: string;
  schema: Record<string, unknown>;
  effort?: "low" | "medium" | "high";
  customProviders?: Provider[];
  userId: string;
  supabase: any;
  onProvider?: (provider: { name: string; model: string }) => void;
}): Promise<T> {
  const system = `${args.instructions}\n\nRespond with ONLY a single valid JSON object matching this shape (no markdown, no code fences, no commentary):\n${JSON.stringify(args.schema)}`;
  let lastError: unknown = null;
  const providerFailures: string[] = [];

  let customList = args.customProviders ?? [];
  if (customList.length === 0) {
    customList = await loadUserCustomProviders(args.supabase, args.userId);
  }
  const allProviders = providers(customList);

  for (const p of allProviders) {
    try {
      const parsed = await withProviderRetry(async () => {
        const reasoningEffort = reasoningEffortForModel(p.model, args.effort);
        const text = await callOnce(p, system, args.input, {
          ...(reasoningEffort ? { reasoningEffort } : {}),
        });
        let parsed: unknown;
        try {
          parsed = extractJson(text);
        } catch (error) {
          const reason = error instanceof Error ? error.message : "invalid JSON";
          throw new HttpError(502, `The response was not valid JSON (${reason.slice(0, 160)}).`);
        }
        const issue = schemaIssue(parsed, args.schema);
        if (issue)
          throw new HttpError(502, `The response did not match the required schema (${issue}).`);
        return parsed as T;
      });
      args.onProvider?.({ name: p.name, model: p.model });
      return parsed;
    } catch (providerError) {
      lastError = providerError;
      const reason =
        providerError instanceof Error ? providerError.message : "Unknown provider error";
      providerFailures.push(`${p.name} (${p.model}): ${reason.slice(0, 240)}`);
    }
  }
  if (providerFailures.length > 1) {
    throw new Error(`All configured AI providers failed. ${providerFailures.join(" | ")}`);
  }
  throw lastError instanceof Error ? lastError : new Error("The AI step failed. Try again.");
}

export const strArray = { type: "array", items: { type: "string" } } as const;
