import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  createDefaultMotionGraphicText,
  createMotionGraphicMap,
} from "../src/lib/rendering/motion-graphics.ts";
import { getSceneCacheKey, mapConcurrentOrdered } from "../src/lib/rendering/render-helpers.ts";
import { alignScenesToVoiceover, buildAudioFilterComplex } from "../src/lib/rendering/audio.ts";
import { resolveOwnedAssetStoragePath } from "../src/lib/rendering/asset-path.ts";
import {
  inferAnimationPreset,
  resolveSceneAnimation,
} from "../src/lib/rendering/animation-spec.ts";
import { createDefaultSettings, type Timeline } from "../src/lib/rendering/timeline.ts";
import {
  loadPersistedRenderTimeline,
  persistRenderInputs,
} from "../src/lib/rendering/job-inputs.ts";
import { parseAudioVolumeStats } from "../src/lib/rendering/quality.ts";
import { resolveWhisperCppConfig } from "../src/lib/rendering/whisper-cpp.server.ts";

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

test("render asset resolver accepts only project-owned Supabase storage paths", () => {
  const origin = "https://storage.example.test";
  assert.equal(
    resolveOwnedAssetStoragePath(
      "storage://generated-assets/user-1/project-1/scenes/frame.png",
      origin,
      "user-1",
      "project-1",
    ),
    "user-1/project-1/scenes/frame.png",
  );
  assert.equal(
    resolveOwnedAssetStoragePath(
      `${origin}/storage/v1/object/sign/generated-assets/user-1/project-1/scenes/frame.png?token=redacted`,
      origin,
      "user-1",
      "project-1",
    ),
    "user-1/project-1/scenes/frame.png",
  );
  assert.equal(
    resolveOwnedAssetStoragePath(
      "https://attacker.example.test/image.png",
      origin,
      "user-1",
      "project-1",
    ),
    null,
  );
  assert.equal(
    resolveOwnedAssetStoragePath(
      "storage://generated-assets/user-1/project-2/scenes/frame.png",
      origin,
      "user-1",
      "project-1",
    ),
    null,
  );
  assert.equal(
    resolveOwnedAssetStoragePath(
      "storage://generated-assets/user-1/project-1/../private.png",
      origin,
      "user-1",
      "project-1",
    ),
    null,
  );
});

test("scene animation routing uses the FFmpeg fallback for unsupported 3D scenes", () => {
  assert.equal(inferAnimationPreset("A document reveal for an archival letter"), "document_reveal");
  const plan = resolveSceneAnimation({
    engine: "three_d",
    preset: "three_d_camera_orbit",
    duration_seconds: 6,
    aspect_ratio: "16:9",
    assets: [],
    text_layers: [],
    camera: { zoom_factor: 1.15 },
    narration_timing: { start_seconds: 0, end_seconds: 6 },
    transition: { type: "cut", duration_seconds: 0 },
    fallback_preset: "map_route",
    qc_rules: ["fixed_frame_rate"],
  });
  assert.equal(plan.engine, "image_motion");
  assert.equal(plan.preset, "map_route");
  assert.equal(plan.cameraMotion, "pan_left");
  assert.equal(plan.fallbackApplied, true);
  assert.match(plan.warning ?? "", /not available in the FFmpeg renderer/);
});

test("render jobs persist input assets and timeline for restart recovery", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "tfg-render-input-"));
  try {
    const sourceImage = path.join(root, "scene.png");
    const sourceAudio = path.join(root, "voice.wav");
    const outputDir = path.join(root, "exports");
    await fs.mkdir(outputDir);
    await fs.writeFile(sourceImage, Buffer.from("image-input"));
    await fs.writeFile(sourceAudio, Buffer.from("audio-input"));
    const timeline: Timeline = {
      schema_version: "1.0.0",
      project_id: "project-1",
      project_title: "Resume test",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      target_duration_seconds: 4,
      settings: createDefaultSettings(),
      scenes: [
        {
          id: "scene-1",
          scene_number: 1,
          duration_seconds: 4,
          start_seconds: 0,
          end_seconds: 4,
          narration: "Test narration",
          image_path: sourceImage,
          camera_motion: "static",
          transition: "cut",
          transition_duration_seconds: 0,
        },
      ],
      audio_tracks: [
        {
          id: "voiceover",
          type: "voiceover",
          file_path: sourceAudio,
          volume: 1,
        },
      ],
    };

    const persisted = await persistRenderInputs({
      timeline,
      outputDir,
      jobId: "job-test",
    });
    assert.notEqual(persisted.timeline.scenes[0]?.image_path, sourceImage);
    assert.notEqual(persisted.timeline.audio_tracks[0]?.file_path, sourceAudio);
    assert.deepEqual(
      await fs.readFile(persisted.timeline.scenes[0]!.image_path),
      Buffer.from("image-input"),
    );
    assert.deepEqual(
      await fs.readFile(persisted.timeline.audio_tracks[0]!.file_path),
      Buffer.from("audio-input"),
    );
    const savedTimeline = JSON.parse(
      await fs.readFile(persisted.inputFilePath, "utf8"),
    ) as Timeline;
    assert.equal(savedTimeline.scenes[0]?.image_path, persisted.timeline.scenes[0]?.image_path);
    const recovered = await loadPersistedRenderTimeline(persisted.inputFilePath);
    assert.equal(
      recovered.audio_tracks[0]?.file_path,
      persisted.timeline.audio_tracks[0]?.file_path,
    );
    assert.equal(recovered.scenes[0]?.image_path, persisted.timeline.scenes[0]?.image_path);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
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

test("scene narration timing exactly fits voiceover duration, including short videos", () => {
  const scenes = [
    { scene_number: 1, narration: "A brief opening." },
    { scene_number: 2, narration: "A much longer explanation with several distinct points." },
    { scene_number: 3, narration: "A concise ending." },
  ];
  const aligned = alignScenesToVoiceover(scenes, 12.34);
  assert.equal(aligned[0]?.start_seconds, 0);
  assert.equal(aligned.at(-1)?.end_seconds, 12.34);
  assert.equal(
    Number(aligned.reduce((duration, scene) => duration + scene.duration_seconds, 0).toFixed(2)),
    12.34,
  );

  const short = alignScenesToVoiceover(scenes, 2);
  assert.equal(short.at(-1)?.end_seconds, 2);
  assert.ok(short.every((scene) => scene.duration_seconds > 0));
  assert.throws(() => alignScenesToVoiceover(scenes, 0.01), /too short/);
});

test("audio QC parses clipping peaks and silent tracks from FFmpeg output", () => {
  assert.deepEqual(parseAudioVolumeStats("mean_volume: -20.0 dB\nmax_volume: -0.1 dB"), {
    meanVolumeDb: -20,
    maxVolumeDb: -0.1,
  });
  assert.equal(parseAudioVolumeStats("max_volume: -inf dB").maxVolumeDb, Number.NEGATIVE_INFINITY);
  assert.deepEqual(parseAudioVolumeStats("no volume statistics"), {
    meanVolumeDb: null,
    maxVolumeDb: null,
  });
});

test("whisper.cpp configuration is optional but must be complete when enabled", () => {
  assert.equal(resolveWhisperCppConfig({}), null);
  assert.throws(
    () => resolveWhisperCppConfig({ WHISPER_CPP_BINARY: "whisper-cli" }),
    /Configure both/,
  );
  const model = path.resolve("models", "ggml-test.bin");
  assert.deepEqual(
    resolveWhisperCppConfig({
      WHISPER_CPP_BINARY: "whisper-cli",
      WHISPER_CPP_MODEL: model,
      WHISPER_CPP_LANGUAGE: "en",
    }),
    { binary: "whisper-cli", model, language: "en" },
  );
});
