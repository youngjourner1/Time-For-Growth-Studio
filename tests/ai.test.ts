import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_GEMINI_MODEL, normalizeGeminiModel } from "../src/lib/gemini-model.ts";

test("Gemini uses the current Flash model by default", () => {
  assert.equal(normalizeGeminiModel(""), DEFAULT_GEMINI_MODEL);
});

test("legacy Gemini 2.5 Flash model IDs are upgraded", () => {
  assert.equal(normalizeGeminiModel("models/gemini-2.5-flash"), DEFAULT_GEMINI_MODEL);
  assert.equal(normalizeGeminiModel("gemini-2.5-flash"), DEFAULT_GEMINI_MODEL);
});
