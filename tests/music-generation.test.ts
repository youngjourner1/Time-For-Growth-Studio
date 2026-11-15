import assert from "node:assert/strict";
import test from "node:test";
import { extractGeminiAudio, extractLyriaAudio } from "../src/lib/music-generation.ts";

test("extracts a valid MP3 returned in Gemini interaction steps", () => {
  const bytes = Uint8Array.from([0x49, 0x44, 0x33, 0x04, 0x00, 0x00]);
  const payload = {
    steps: [
      {
        type: "model_output",
        content: [
          { type: "audio", mime_type: "audio/mpeg", data: Buffer.from(bytes).toString("base64") },
        ],
      },
    ],
  };

  const result = extractLyriaAudio(payload);
  assert.equal(result.contentType, "audio/mpeg");
  assert.deepEqual(result.audio, bytes);
});

test("extracts WAV output and rejects mismatched or oversized audio", () => {
  const wav = Uint8Array.from([
    0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45,
  ]);
  const encoded = Buffer.from(wav).toString("base64");
  assert.equal(
    extractLyriaAudio({ output_audio: { mime_type: "audio/wav", data: encoded } }).contentType,
    "audio/wav",
  );
  assert.throws(
    () =>
      extractLyriaAudio({
        output_audio: { mime_type: "audio/wav", data: Buffer.from([1, 2, 3]).toString("base64") },
      }),
    /does not match/,
  );
  assert.throws(
    () => extractLyriaAudio({ output_audio: { mime_type: "audio/mpeg", data: "SUQz" } }, 2),
    /exceeded.*size/,
  );
});

test("extracts Gemini TTS audio from an interaction response", () => {
  const wav = Uint8Array.from([
    0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45,
  ]);
  const result = extractGeminiAudio(
    {
      output_audio: {
        mime_type: "audio/wav",
        data: Buffer.from(wav).toString("base64"),
      },
    },
    1024,
    "voiceover",
  );
  assert.equal(result.contentType, "audio/wav");
  assert.deepEqual(result.audio, wav);
});
