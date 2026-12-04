import assert from "node:assert/strict";
import test from "node:test";
import {
  createDefaultMotionGraphicText,
  createMotionGraphicMap,
} from "../src/lib/rendering/motion-graphics.ts";
import { buildAudioFilterComplex } from "../src/lib/rendering/audio.ts";

test("motion graphic cues are limited to known scenes and safe short text", () => {
  assert.deepEqual(
    createMotionGraphicMap(
      [
        { scene_number: 2, text: "Build  Better Habits! 🎯" },
        { scene_number: 4, text: "Small steps, real change" },
      ],
      [1, 2, 3, 4],
    ),
    { 2: "Build Better Habits!", 4: "Small steps, real change" },
  );
  assert.throws(
    () => createMotionGraphicMap([{ scene_number: 8, text: "Unknown scene" }], [1, 2]),
    /unknown scene/,
  );
});

test("default motion graphic labels are safe, concise, and omitted when empty", () => {
  assert.equal(
    createDefaultMotionGraphicText("A clear visual: build better habits ✨"),
    "A clear visual build better habits",
  );
  assert.equal(createDefaultMotionGraphicText("  "), undefined);
  assert.equal(createDefaultMotionGraphicText("OK"), undefined);
});

test("audio polish cleans dialogue and ducks a fading music bed", () => {
  const graph = buildAudioFilterComplex({
    hasVoiceover: true,
    hasMusic: true,
    musicVolume: 0.12,
    targetDuration: 30,
    audioPolish: true,
  });
  assert.match(graph, /afftdn/);
  assert.match(graph, /loudnorm/);
  assert.match(graph, /sidechaincompress/);
  assert.match(graph, /afade=t=out:st=27\.00:d=3\.00/);
});

test("music-only renders receive a faded output mix without voice processing", () => {
  const graph = buildAudioFilterComplex({
    hasVoiceover: false,
    hasMusic: true,
    musicVolume: 0.12,
    targetDuration: 10,
    audioPolish: true,
  });
  assert.match(graph, /^\[0:a\]volume=0\.120/);
  assert.match(graph, /\[music\]alimiter/);
  assert.doesNotMatch(graph, /sidechaincompress|afftdn/);
});
