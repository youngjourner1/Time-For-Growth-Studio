import assert from "node:assert/strict";
import test from "node:test";
import {
  parseOpenRouterAudioModelCatalog,
  parseOpenRouterImageModelCatalog,
  parseOpenRouterModelCatalog,
} from "../src/lib/openrouter-models.ts";
import { parseGeminiModelCatalog } from "../src/lib/gemini-models.ts";
import { collectOpenRouterAudio } from "../src/lib/openrouter-audio.ts";
import { getOpenRouterMediaConfig } from "../src/lib/openrouter-media-settings.server.ts";

test("OpenRouter catalog keeps unique text models and sorts them by display name", () => {
  const models = parseOpenRouterModelCatalog({
    data: [
      {
        id: "vendor/zeta",
        name: "Zeta",
        architecture: { input_modalities: ["text"], output_modalities: ["text"] },
      },
      {
        id: "vendor/image",
        name: "Image only",
        architecture: { input_modalities: ["image"], output_modalities: ["image"] },
      },
      {
        id: "vendor/alpha",
        name: "Alpha",
        architecture: { input_modalities: ["text"], output_modalities: ["text"] },
      },
      { id: "vendor/alpha", name: "Duplicate" },
      null,
    ],
  });

  assert.deepEqual(models, [
    { id: "vendor/alpha", name: "Alpha" },
    { id: "vendor/zeta", name: "Zeta" },
  ]);
});

test("OpenRouter catalog rejects invalid response shapes", () => {
  assert.throws(() => parseOpenRouterModelCatalog({ models: [] }), /invalid model catalog/);
});

test("OpenRouter image and audio catalogs include only compatible output modalities", () => {
  const catalog = {
    data: [
      { id: "image/model", architecture: { output_modalities: ["image"] } },
      { id: "audio/model", architecture: { output_modalities: ["text", "audio"] } },
      { id: "text/model", architecture: { output_modalities: ["text"] } },
    ],
  };

  assert.deepEqual(parseOpenRouterImageModelCatalog(catalog), [
    { id: "image/model", name: "image/model" },
  ]);
  assert.deepEqual(parseOpenRouterAudioModelCatalog(catalog), [
    { id: "audio/model", name: "audio/model" },
  ]);
});

test("Gemini catalog keeps only models that support content generation", () => {
  assert.deepEqual(
    parseGeminiModelCatalog({
      models: [
        {
          name: "models/gemini-fast",
          displayName: "Gemini Fast",
          supportedGenerationMethods: ["generateContent"],
        },
        { name: "models/embed", supportedGenerationMethods: ["embedContent"] },
      ],
    }),
    [{ id: "gemini-fast", name: "Gemini Fast" }],
  );
});

test("OpenRouter audio parser joins streamed base64 chunks into a WAV", async () => {
  const base64 = Buffer.from([82, 73, 70, 70, 0, 0, 0, 0, 87, 65, 86, 69]).toString("base64");
  const split = Math.floor(base64.length / 2);
  const response = new Response(
    [
      `data: ${JSON.stringify({ choices: [{ delta: { audio: { data: base64.slice(0, split), transcript: "Hi " } } }] })}`,
      `data: ${JSON.stringify({ choices: [{ delta: { audio: { data: base64.slice(split), transcript: "there" } } }] })}`,
      "data: [DONE]",
    ].join("\n\n"),
  );

  const result = await collectOpenRouterAudio(response);
  assert.deepEqual([...result.audio], [82, 73, 70, 70, 0, 0, 0, 0, 87, 65, 86, 69]);
  assert.equal(result.transcript, "Hi there");
});

test("OpenRouter media settings use only the selected enabled key", () => {
  const prefs = {
    openrouter_image_key_id: "image-key",
    openrouter_image_model: "image/model",
    custom_ai_keys: [
      { id: "disabled-key", provider: "openrouter", apiKey: "disabled-secret", enabled: false },
      { id: "image-key", provider: "openrouter", apiKey: "selected-secret", enabled: true },
    ],
  };

  assert.deepEqual(getOpenRouterMediaConfig(prefs, "image"), {
    apiKey: "selected-secret",
    model: "image/model",
  });
  assert.throws(
    () =>
      getOpenRouterMediaConfig(
        {
          ...prefs,
          openrouter_image_key_id: "disabled-key",
        },
        "image",
      ),
    /removed or disabled/,
  );
});
