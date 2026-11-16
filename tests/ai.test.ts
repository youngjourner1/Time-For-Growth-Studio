import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_GEMINI_MODEL, normalizeGeminiModel } from "../src/lib/gemini-model.ts";
import { createProviderFromConfig, providers } from "../src/lib/ai.server.ts";
import { DEFAULT_GROQ_MODEL, normalizeGroqModel } from "../src/lib/groq-model.ts";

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
