import assert from "node:assert/strict";
import test from "node:test";
import { createZip } from "../src/lib/zip.ts";

test("creates a standard ZIP archive with one entry", () => {
  const archive = createZip([{ path: "script.txt", content: "hello world" }]);
  assert.ok(archive instanceof Uint8Array);
  assert.deepEqual(Array.from(archive.slice(0, 4)), [0x50, 0x4b, 0x03, 0x04]);
  assert.deepEqual(Array.from(archive.slice(-22, -18)), [0x50, 0x4b, 0x05, 0x06]);
  const end = new DataView(archive.buffer, archive.byteOffset + archive.byteLength - 22, 22);
  assert.equal(end.getUint16(10, true), 1);
  assert.equal(end.getUint16(8, true), 1);
});

test("supports UTF-8 paths and binary entries", () => {
  const archive = createZip([
    { path: "captions/字幕.txt", content: "text" },
    { path: "media/image.bin", content: new Uint8Array([0, 1, 2, 255]) },
  ]);
  const zipText = new TextDecoder().decode(archive);
  assert.ok(zipText.includes("captions/字幕.txt"));
  assert.deepEqual(Array.from(archive.slice(-22, -18)), [0x50, 0x4b, 0x05, 0x06]);
  const end = new DataView(archive.buffer, archive.byteOffset + archive.byteLength - 22, 22);
  assert.equal(end.getUint16(10, true), 2);
});

test("rejects empty archives and parent-directory paths", () => {
  assert.throws(() => createZip([]), /no files to export/i);
  assert.throws(() => createZip([{ path: "../secret.txt", content: "x" }]), /invalid file path/i);
  assert.throws(() => createZip([{ path: "media/..\\secret.txt", content: "x" }]), /invalid file path/i);
});
