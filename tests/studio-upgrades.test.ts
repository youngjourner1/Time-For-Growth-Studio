import assert from "node:assert/strict";
import test from "node:test";
import { buildAudioFilterComplex } from "../src/lib/rendering/audio.ts";
import { buildVisualFinishFilter, getSceneCacheKey } from "../src/lib/rendering/render-helpers.ts";
import type { TimelineScene } from "../src/lib/rendering/timeline.ts";
import {
  buildSceneCaptionChunks,
  parseSubtitleCues,
  serializeCuesToSrt,
  splitNarrationIntoCaptionChunks,
} from "../src/lib/subtitles.ts";
import { findVisualStylePreset, inferRenderFinish } from "../src/lib/visual-styles.ts";
import { buildYoutubeUploadStatus } from "../src/lib/publishing/youtube-status.ts";

test("visual style presets resolve by id, badge, and render finish heuristics", () => {
  assert.equal(findVisualStylePreset("retro-tv")?.renderFinish, "retro_tv");
  assert.equal(findVisualStylePreset("B4")?.renderFinish, "survival_noir");
  assert.equal(inferRenderFinish("Minimalist hand-drawn ink line art"), "minimal_crisp");
  assert.equal(inferRenderFinish("Warm pastel storybook illustration"), "warm_paper");
  assert.equal(inferRenderFinish("Unrecognized custom aesthetic"), "standard");
});

test("subtitle parser supports both SRT and WebVTT cues and serializes back to SRT", () => {
  const vtt = `WEBVTT

00:00:00.500 --> 00:00:02.250
First kinetic line

00:00:02.300 --> 00:00:04.100
Second <b>bold</b> line`;

  const parsed = parseSubtitleCues(vtt);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0]?.text, "First kinetic line");
  assert.equal(parsed[1]?.text, "Second bold line");

  const srt = serializeCuesToSrt(parsed);
  assert.match(srt, /00:00:00,500 --> 00:00:02,250/);
  assert.match(srt, /00:00:02,300 --> 00:00:04,100/);
});

test("scene caption chunk builder uses overlapping timed cues when available and falls back cleanly", () => {
  const cues = [
    { index: 1, start: 5.2, end: 6.8, text: "Step one starts fast" },
    { index: 2, start: 6.9, end: 9.4, text: "Step two locks focus" },
  ];
  const aligned = buildSceneCaptionChunks(cues, 5, 10, "Fallback narration text", 5, 4);
  assert.equal(aligned.length, 2);
  assert.equal(aligned[0]?.word, "Step one starts fast");
  assert.equal(aligned[0]?.start, 0.2);
  assert.equal(aligned[1]?.end, 4.4);

  const fallback = splitNarrationIntoCaptionChunks("One two three four five six", 6, 3);
  assert.equal(fallback.length, 2);
  assert.equal(fallback[0]?.start, 0);
  assert.equal(fallback[1]?.end, 6);
});

test("audio filter complex applies YouTube -14 LUFS loudness and delayed SFX tracks", () => {
  const graph = buildAudioFilterComplex({
    hasVoiceover: true,
    hasMusic: true,
    musicVolume: 0.14,
    targetDuration: 20,
    audioPolish: true,
    sfxDelaysMs: [50, 4200],
    sfxVolume: 0.3,
  });
  assert.match(graph, /loudnorm=I=-14:TP=-1\.5:LRA=11/);
  assert.match(graph, /adelay=50\|50\[sfx0\]/);
  assert.match(graph, /adelay=4200\|4200\[sfx1\]/);
  assert.match(graph, /amix=inputs=3/);
});

test("scene render cache keys differentiate caption styling options and visual finishes", () => {
  const baseScene: TimelineScene = {
    id: "scene-1",
    scene_number: 1,
    duration_seconds: 5,
    start_seconds: 0,
    end_seconds: 5,
    narration: "Hello world",
    image_path: "scene-001.png",
    camera_motion: "zoom_in",
    transition: "crossfade",
    transition_duration_seconds: 0.5,
    asset_hash: "abc123",
  };

  const bottomBox = getSceneCacheKey(
    baseScene,
    1080,
    1920,
    30,
    true,
    "retro_tv",
    true,
    "fast",
    "bottom",
    "box",
    "md",
  );
  const centerGold = getSceneCacheKey(
    baseScene,
    1080,
    1920,
    30,
    true,
    "retro_tv",
    true,
    "fast",
    "center",
    "gold",
    "lg",
  );
  assert.notEqual(bottomBox, centerGold);
  assert.match(buildVisualFinishFilter("retro_tv", true), /drawgrid/);
  assert.match(buildVisualFinishFilter("survival_noir", false), /vignette=PI\/4/);
});

test("YouTube upload status enforces private scheduling for valid future timestamps", () => {
  assert.deepEqual(buildYoutubeUploadStatus("public", undefined, true), {
    privacyStatus: "public",
    selfDeclaredMadeForKids: false,
    containsSyntheticMedia: true,
  });

  const future = new Date(Date.now() + 3_600_000).toISOString();
  const scheduled = buildYoutubeUploadStatus("public", future, false);
  assert.equal(scheduled.privacyStatus, "private");
  assert.equal(scheduled.publishAt, future);
  assert.equal(scheduled.containsSyntheticMedia, false);

  assert.throws(
    () => buildYoutubeUploadStatus("private", new Date(Date.now() - 60_000).toISOString()),
    /future date and time/,
  );
});
