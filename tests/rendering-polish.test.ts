import assert from "node:assert/strict";
import test from "node:test";
import {
  createDefaultMotionGraphicText,
  createMotionGraphicMap,
} from "../src/lib/rendering/motion-graphics.ts";
import {
  getSceneCacheKey,
  mapConcurrentOrdered,
} from "../src/lib/rendering/render-helpers.ts";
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

test("scene render cache keys include encoding quality", () => {
  const scene = {
    id: "scene-1",
    scene_number: 1,
    duration_seconds: 4,
    start_seconds: 0,
    end_seconds: 4,
    narration: "A quick example.",
    image_path: "scene.png",
    camera_motion: "static" as const,
    transition: "cut" as const,
    transition_duration_seconds: 0,
  };
  assert.notEqual(
    getSceneCacheKey(scene, 1080, 1920, 30, false, "standard", true, "ultrafast"),
    getSceneCacheKey(scene, 1080, 1920, 30, false, "standard", true, "fast"),
  );
});

test("scene chunks render concurrently while preserving scene order", async () => {
  let active = 0;
  let maxActive = 0;
  const result = await mapConcurrentOrdered([1, 2, 3, 4], 2, async (value) => {
    active++;
    maxActive = Math.max(maxActive, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active--;
    return value * 2;
  });
  assert.deepEqual(result, [2, 4, 6, 8]);
  assert.equal(maxActive, 2);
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
