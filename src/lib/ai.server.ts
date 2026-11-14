/**
 * Writing AI with provider rotation and optional local fallback.
 * Order: configured Gemini → configured OpenRouter models → configured local Ollama.
 * Paid OpenAI/Lovable providers are opt-in via AI_ALLOW_PAID_FALLBACK=true.
 * Multiple keys per provider are supported via numbered suffixes or comma-separated values.
 * Transient errors retry with backoff, then move to the next configured provider.
 */
type Provider = {
  name: string;
  url: string;
  model: string;
  key?: string;
  jsonMode: boolean;
  extraBody?: Record<string, unknown>;
};

export const CHAT_MODEL = "openai/gpt-6-astra";

const DEFAULT_OPENROUTER_MODELS = ["google/gemma-3-27b-it"];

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

function providers(): Provider[] {
  const list: Provider[] = [];
  const geminiKeys = rotated(collectKeys("Gemini", "GEMINI_API_KEY"));
  const openrouterKeys = rotated(collectKeys("Openrouter", "OPENROUTER_API_KEY"));
  const openaiKeys = rotated(collectKeys("Openai", "OPENAI_API_KEY"));

  // Hosted providers are tried before the optional local Ollama endpoint.
  for (const key of geminiKeys) {
    list.push({
      name: "Google Gemini (free tier if available)",
      url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
      model: process.env["GEMINI_MODEL"] || "gemini-3.8-flash",
      key,
      jsonMode: true,
    });
  }
  const openRouterModels = (process.env["OPENROUTER_MODELS"] || DEFAULT_OPENROUTER_MODELS.join(","))
    .split(",")
    .map((model) => model.trim())
    .filter(Boolean);
  for (const key of openrouterKeys) {
    for (const model of openRouterModels) {
      list.push({
        name: "OpenRouter model",
        url: "https://openrouter.ai/api/v1/chat/completions",
        model,
        key,
        jsonMode: true,
      });
    }
  }

  const ollamaBase = process.env["OLLAMA_BASE_URL"]?.trim().replace(/\/$/, "");
  if (ollamaBase) {
    list.push({
      name: "Local Ollama",
      url: `${ollamaBase}/v1/chat/completions`,
      model: process.env["OLLAMA_MODEL"]?.trim() || "qwen2.5:7b",
      jsonMode: true,
    });
  }

  // Paid providers are deliberately opt-in. This prevents a quota exhaustion on a
  // free provider from silently starting paid generations. Set AI_ALLOW_PAID_FALLBACK=true
  // only if the account owner explicitly accepts that behaviour.
  if (process.env["AI_ALLOW_PAID_FALLBACK"] === "true") {
    for (const key of openaiKeys) {
      list.push({
        name: "OpenAI (paid fallback enabled)",
        url: "https://api.openai.com/v1/chat/completions",
        model: process.env["OPENAI_MODEL"] || "gpt-4o-mini",
        key,
        jsonMode: true,
      });
    }
    const lovable = process.env["LOVABLE_API_KEY"];
    if (lovable) {
      list.push({
        name: "Lovable AI (paid fallback enabled)",
        url: "https://ai.gateway.lovable.dev/v1/chat/completions",
        model: CHAT_MODEL,
        key: lovable,
        jsonMode: true,
        extraBody: { reasoning_effort: "low" },
      });
    }
  }

  if (!list.length) {
    throw new Error(
      "No AI provider is configured. Add GEMINI_API_KEY or OPENROUTER_API_KEY, or configure OLLAMA_BASE_URL. OpenAI and Lovable AI require AI_ALLOW_PAID_FALLBACK=true.",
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
  constructor(public status: number, message: string) {
    super(message);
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
  const b = (Array.isArray(body) ? body[0] : body) as
    | { message?: string; error?: { message?: string } | string; detail?: string }
    | null;
  if (!b) return undefined;
  return typeof b.error === "string" ? b.error : (b.error?.message ?? b.message ?? b.detail);
}

/** A small runtime validator for the subset of JSON Schema used by our pipeline prompts. */
function schemaIssue(value: unknown, schema: Record<string, any>, path = "$", depth = 0): string | null {
  if (depth > 20) return `${path} is nested too deeply`;
  if (Array.isArray(schema.enum) && !schema.enum.some((allowed: unknown) => allowed === value)) {
    return `${path} is not an allowed value`;
  }

  switch (schema.type) {
    case "object": {
      if (!value || typeof value !== "object" || Array.isArray(value)) return `${path} must be an object`;
      const object = value as Record<string, unknown>;
      for (const key of (schema.required ?? []) as string[]) {
        if (!(key in object)) return `${path}.${key} is required`;
      }
      const properties = (schema.properties ?? {}) as Record<string, Record<string, any>>;
      if (schema.additionalProperties === false) {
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
      if (typeof schema.minItems === "number" && value.length < schema.minItems) return `${path} has too few items`;
      if (typeof schema.maxItems === "number" && value.length > schema.maxItems) return `${path} has too many items`;
      if (schema.items) {
        for (let i = 0; i < value.length; i++) {
          const issue = schemaIssue(value[i], schema.items, `${path}[${i}]`, depth + 1);
          if (issue) return issue;
        }
      }
      return null;
    }
    case "string":
      if (typeof value !== "string") return `${path} must be a string`;
      if (typeof schema.minLength === "number" && value.length < schema.minLength) return `${path} is too short`;
      if (typeof schema.maxLength === "number" && value.length > schema.maxLength) return `${path} is too long`;
      return null;
    case "integer":
      return typeof value === "number" && Number.isInteger(value) ? null : `${path} must be an integer`;
    case "number":
      return typeof value === "number" && Number.isFinite(value) ? null : `${path} must be a finite number`;
    case "boolean":
      return typeof value === "boolean" ? null : `${path} must be a boolean`;
    default:
      return null;
  }
}

async function callOnce(p: Provider, system: string, input: string): Promise<string> {
  const res = await fetch(p.url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(p.key ? { Authorization: `Bearer ${p.key}` } : {}),
    },
    body: JSON.stringify({
      model: p.model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: input },
      ],
      ...(p.jsonMode ? { response_format: { type: "json_object" } } : {}),
      ...(p.extraBody ?? {}),
      stream: true,
    }),
    // A wedged provider must not keep one server request open indefinitely. Background
    // workers renew their DB lease while this request is in flight.
    signal: AbortSignal.timeout(65_000),
  });
  if (!res.ok || !res.body) {
    const body = await res.json().catch(() => null);
    throw new HttpError(res.status, friendlyError(res.status, errMsg(body)));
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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const transient = (e: unknown) =>
  !(e instanceof HttpError) || e.status === 429 || e.status >= 500;

export async function callJson<T>(args: {
  instructions: string;
  input: string;
  schemaName: string;
  schema: Record<string, unknown>;
  effort?: "low" | "medium" | "high";
  onProvider?: (provider: { name: string; model: string }) => void;
}): Promise<T> {
  const system = `${args.instructions}\n\nRespond with ONLY a single valid JSON object matching this shape (no markdown, no code fences, no commentary):\n${JSON.stringify(args.schema)}`;
  let lastError: unknown = null;
  const providerFailures: string[] = [];

  for (const p of providers()) {
    const attempts = p.name.startsWith("OpenRouter") ? 1 : 3;
    let providerError: unknown = null;
    for (let i = 0; i < attempts; i++) {
      try {
        const text = await callOnce(p, system, args.input);
        let parsed: unknown;
        try {
          parsed = extractJson(text);
        } catch (error) {
          const reason = error instanceof Error ? error.message : "invalid JSON";
          throw new HttpError(502, `The response was not valid JSON (${reason.slice(0, 160)}).`);
        }
        const issue = schemaIssue(parsed, args.schema);
        if (issue) throw new HttpError(502, `The response did not match the required schema (${issue}).`);
        args.onProvider?.({ name: p.name, model: p.model });
        return parsed as T;
      } catch (e) {
        providerError = e;
        lastError = e;
        if (!transient(e)) break; // bad key etc. → next provider
        if (i < attempts - 1) await sleep(1500 * 2 ** i + Math.random() * 500);
      }
    }
    if (providerError) {
      const reason = providerError instanceof Error ? providerError.message : "Unknown provider error";
      providerFailures.push(`${p.name} (${p.model}): ${reason.slice(0, 240)}`);
    }
  }
  if (providerFailures.length > 1) {
    throw new Error(`All configured AI providers failed. ${providerFailures.join(" | ")}`);
  }
  throw lastError instanceof Error ? lastError : new Error("The AI step failed. Try again.");
}

export const strArray = { type: "array", items: { type: "string" } } as const;
