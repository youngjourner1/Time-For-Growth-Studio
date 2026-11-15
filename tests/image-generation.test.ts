import assert from "node:assert/strict";
import test from "node:test";
import { readImagePayload } from "../src/lib/image-generation.ts";

const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);

test("reads Gemini embedded output_image data and validates its MIME signature", () => {
  const image = readImagePayload({
    output_image: {
      data: Buffer.from(png).toString("base64"),
      mime_type: "image/png",
    },
  });

  assert.deepEqual(image, { bytes: png, contentType: "image/png" });
});

test("reads OpenAI-compatible base64 images and rejects arbitrary URLs", () => {
  const image = readImagePayload({
    data: [{ b64_json: Buffer.from(png).toString("base64"), media_type: "image/png" }],
  });
  assert.deepEqual(image, { bytes: png, contentType: "image/png" });
  assert.equal(
    readImagePayload({ output_image: { data: "https://provider.example/image.png" } }),
    null,
  );
});

test("rejects image payloads whose bytes do not match the declared format", () => {
  assert.equal(
    readImagePayload({
      output_image: {
        data: Buffer.from(png).toString("base64"),
        mime_type: "image/jpeg",
      },
    }),
    null,
  );
});
