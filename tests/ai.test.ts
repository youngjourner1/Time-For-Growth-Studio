import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_GEMINI_MODEL, normalizeGeminiModel } from "../src/lib/gemini-model.ts";
import { callJson, createProviderFromConfig, providers } from "../src/lib/ai.server.ts";
import { DEFAULT_GROQ_MODEL, normalizeGroqModel } from "../src/lib/groq-model.ts";
import { DEFAULT_OPENROUTER_MODEL, normalizeOpenRouterModel } from "../src/lib/openrouter-model.ts";
import { fetchWithProviderRetry, withProviderRetry } from "../src/lib/provider-http.ts";

test("Gemini uses the current Flash model by default", () => {
  assert.equal(normalizeGeminiModel(""), DEFAULT_GEMINI_MODEL);
});

test("legacy Gemini 2.5 Flash model IDs are upgraded", () => {
  assert.equal(normalizeGeminiModel("models/gemini-2.5-flash"), DEFAULT_GEMINI_MODEL);
  assert.equal(normalizeGeminiModel("gemini-2.5-flash"), DEFAULT_GEMINI_MODEL);
});

test("Groq defaults and upgrades the restricted legacy model", () => {
  assert.equal(normalizeGroqModel(""), DEFAULT_GROQ_MODEL);
  assert.equal(normalizeGroqModel("llama-3.3-70b-versatile"), DEFAULT_GROQ_MODEL);
  assert.equal(normalizeGroqModel("llama-3.1-8b-instant"), DEFAULT_GROQ_MODEL);
  assert.equal(normalizeGroqModel("custom-model"), "custom-model");
  assert.equal(
    createProviderFromConfig({
      id: "groq",
      provider: "groq",
      model: "llama-3.3-70b-versatile",
      apiKey: "test-groq-key",
    }).model,
    DEFAULT_GROQ_MODEL,
  );
});

test("OpenRouter defaults and upgrades the previous default model", () => {
  assert.equal(normalizeOpenRouterModel(""), DEFAULT_OPENROUTER_MODEL);
  assert.equal(normalizeOpenRouterModel("google/gemma-3-27b-it"), DEFAULT_OPENROUTER_MODEL);
  assert.equal(normalizeOpenRouterModel("custom/model:free"), "custom/model:free");
  assert.equal(
    createProviderFromConfig({
      id: "openrouter",
      provider: "openrouter",
      model: "google/gemma-3-27b-it",
      apiKey: "test-openrouter-key",
    }).model,
    DEFAULT_OPENROUTER_MODEL,
  );
});

test("provider retry retries rate limits but not exhausted account quota", async () => {
  let attempts = 0;
  const result = await withProviderRetry(
    async () => {
      attempts++;
      if (attempts < 3) throw Object.assign(new Error("Rate limit exceeded"), { status: 429 });
      return "ok";
    },
    { baseDelayMs: 0, jitterMs: 0 },
  );
  assert.equal(result, "ok");
  assert.equal(attempts, 3);

  attempts = 0;
  await assert.rejects(
    withProviderRetry(
      async () => {
        attempts++;
        throw Object.assign(new Error("You exceeded your current quota; check billing details."), {
          status: 429,
        });
      },
      { baseDelayMs: 0, jitterMs: 0 },
    ),
    /current quota/,
  );
  assert.equal(attempts, 1);
});

test("fetch retry backs off on transient statuses and returns quota errors unchanged", async () => {
  const originalFetch = globalThis.fetch;
  let attempts = 0;
  globalThis.fetch = async () => {
    attempts++;
    return attempts < 3
      ? new Response("rate limited", { status: 429 })
      : new Response("ok", { status: 200 });
  };

  try {
    const response = await fetchWithProviderRetry(
      "https://provider.test",
      {},
      { baseDelayMs: 0, jitterMs: 0 },
    );
    assert.equal(response.status, 200);
    assert.equal(attempts, 3);

    attempts = 0;
    globalThis.fetch = async () => {
      attempts++;
      return new Response("You exceeded your current quota; check billing details.", {
        status: 429,
      });
    };
    const quotaResponse = await fetchWithProviderRetry(
      "https://provider.test",
      {},
      { baseDelayMs: 0, jitterMs: 0 },
    );
    assert.equal(quotaResponse.status, 429);
    assert.equal(attempts, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("OpenRouter structured requests set attribution, failover, token, and reasoning options", async () => {
  const originalFetch = globalThis.fetch;
  const providerKeyPrefixes = [
    "Groq",
    "GROQ_API_KEY",
    "Gemini",
    "GROQ_MODEL",
    "GEMINI_API_KEY",
    "Openrouter",
    "GEMINI_MODEL",
    "OPENROUTER_API_KEY",
    "Openai",
    "OPENAI_API_KEY",
    "OPENROUTER_MODELS",
    "AI_ALLOW_PAID_FALLBACK",
    "AI_DISABLE_PAID_FALLBACK",
    "OLLAMA_BASE_URL",
  ];
  const environmentKeys = [
    ...new Set(
      providerKeyPrefixes.flatMap((prefix) => [
        prefix,
        ...Array.from({ length: 9 }, (_, index) => `${prefix}_${index + 2}`),
      ]),
    ),
  ];
  const previousEnvironment = Object.fromEntries(
    environmentKeys.map((key) => [key, process.env[key]]),
  );
  for (const key of environmentKeys) delete process.env[key];

  const requestInits: RequestInit[] = [];
  globalThis.fetch = async (_input, init) => {
    requestInits.push(init ?? {});
    const event = { choices: [{ delta: { content: JSON.stringify({ ok: true }) } }] };
    return new Response(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`, {
      headers: { "Content-Type": "text/event-stream" },
    });
  };

  try {
    const orderedProviders = providers([
      createProviderFromConfig({
        id: "openrouter",
        provider: "openrouter",
        model: DEFAULT_OPENROUTER_MODEL,
        apiKey: "test-openrouter-key",
      }),
      createProviderFromConfig({
        id: "gemini",
        provider: "gemini",
        model: DEFAULT_GEMINI_MODEL,
        apiKey: "test-gemini-key",
      }),
      createProviderFromConfig({
        id: "groq",
        provider: "groq",
        model: DEFAULT_GROQ_MODEL,
        apiKey: "test-groq-key",
      }),
    ]);
    assert.deepEqual(
      orderedProviders.map((provider) => provider.kind),
      ["groq", "gemini", "openrouter"],
    );

    const result = await callJson<{ ok: boolean }>({
      instructions: "Return the requested JSON.",
      input: "Return ok=true.",
      schema: {
        type: "object",
        properties: { ok: { type: "boolean" } },
        required: ["ok"],
        additionalProperties: false,
      },
      effort: "high",
      customProviders: [
        createProviderFromConfig({
          id: "openrouter",
          provider: "openrouter",
          model: "openai/gpt-oss-120b",
          apiKey: "test-openrouter-key",
        }),
      ],
      userId: "test-user",
      supabase: {},
    });
    await callJson<{ ok: boolean }>({
      instructions: "Return the requested JSON.",
      input: "Return ok=true.",
      schema: {
        type: "object",
        properties: { ok: { type: "boolean" } },
        required: ["ok"],
        additionalProperties: false,
      },
      effort: "high",
      customProviders: [
        createProviderFromConfig({
          id: "groq",
          provider: "groq",
          model: "openai/gpt-oss-120b",
          apiKey: "test-groq-key",
        }),
      ],
      userId: "test-user",
      supabase: {},
    });

    assert.deepEqual(result, { ok: true });
    const body = JSON.parse(String(requestInits[0]?.body)) as Record<string, unknown>;
    assert.equal(body["temperature"], 0.2);
    assert.equal(body["max_tokens"], 8192);
    assert.deepEqual(body["provider"], { allow_fallbacks: true });
    assert.equal(body["reasoning_effort"], "medium");

    const groqBody = JSON.parse(String(requestInits[1]?.body)) as Record<string, unknown>;
    assert.equal(groqBody["reasoning_effort"], "medium");

    const headers = new Headers(requestInits[0]?.headers);
    assert.ok(headers.get("HTTP-Referer"));
    assert.ok(headers.get("X-Title"));
    assert.ok(headers.get("X-OpenRouter-Title"));
    assert.equal(headers.get("Authorization"), "Bearer test-openrouter-key");
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of environmentKeys) {
      const value = previousEnvironment[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("legacy Lovable credentials are never used as an AI provider", () => {
  const keys = [
    "AI_ALLOW_PAID_FALLBACK",
    "AI_DISABLE_PAID_FALLBACK",
    "LOVABLE_API_KEY",
    "OPENAI_API_KEY",
    "GEMINI_API_KEY",
  ] as const;
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));

  try {
    process.env["AI_ALLOW_PAID_FALLBACK"] = "true";
    process.env["AI_DISABLE_PAID_FALLBACK"] = "false";
    process.env["LOVABLE_API_KEY"] = "legacy-lovable-key";
    process.env["OPENAI_API_KEY"] = "test-openai-key";
    process.env["GEMINI_API_KEY"] = "test-gemini-key";

    const configuredProviders = providers();
    assert.ok(
      configuredProviders.some(
        (provider) => provider.url === "https://api.openai.com/v1/chat/completions",
      ),
    );
    assert.ok(configuredProviders.every((provider) => !provider.url.includes("lovable")));
  } finally {
    for (const key of keys) {
      const value = previous[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
