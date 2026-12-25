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
import {
  nextAutoHandoffPhase,
  readAutoRenderChannelConfig,
} from "../src/lib/auto-production-config.ts";
import { describeOperatorStatus } from "../src/lib/production/operator-status.ts";
import {
  buildVideoAnalyticsSnapshotRows,
  parseVideoAnalyticsRows,
} from "../src/lib/growth/analytics-snapshots.ts";
import { parsePexelsMediaResults } from "../src/lib/media/providers.ts";
import { detectAssetMime } from "../src/lib/publishing/phase1.server.ts";
import {
  OpenAlexResearchProvider,
  reconstructOpenAlexAbstract,
} from "../src/lib/research/providers/openalex.ts";
import { parseArxivFeedXml } from "../src/lib/research/providers/arxiv.ts";
import {
  assertSafePublicHttpsUrl,
  extractReadableTextFromHtml,
} from "../src/lib/research/providers/web-url.ts";
import {
  buildAuthorizationServerMetadata,
  buildProtectedResourceMetadata,
  buildWwwAuthenticateHeader,
  computePkceS256Challenge,
  isValidOAuthRedirectUri,
  verifyPkceS256,
} from "../src/lib/mcp/oauth-core.ts";
import { isKokoroVoice, resolveKokoroVoice } from "../src/lib/kokoro-voices.ts";
import {
  buildOverlayIntervals,
  renderSceneSkiaOverlays,
} from "../src/lib/rendering/skia-compositor.ts";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

test("auto render handoff slices voice, then images, then the render queue", () => {
  assert.equal(nextAutoHandoffPhase("voiceover", 0, false), "images");
  assert.equal(nextAutoHandoffPhase("images", 4, false), "images");
  assert.equal(nextAutoHandoffPhase("images", 0, false), "queue");
  assert.equal(nextAutoHandoffPhase("queue", 0, false), "done");
  assert.equal(nextAutoHandoffPhase("images", 3, true), "done");
});

test("operator status names the human action for a blocked production", () => {
  const research = describeOperatorStatus(
    "Approve a source-backed research package before generating script sections.",
  );
  assert.equal(research?.tone, "waiting");
  assert.equal(research?.title, "Waiting for research approval");

  const qc = describeOperatorStatus(
    "Production is blocked by editorial quality failures. Resolve the blocking findings and rerun quality control.",
  );
  assert.equal(qc?.title, "Waiting on editorial QC");

  const off = describeOperatorStatus(
    "Final quality check finished. Render was not queued because auto voiceover and render is off for this channel.",
  );
  assert.equal(off?.title, "QC finished, render not queued");
  assert.equal(describeOperatorStatus("Script section 2 of 8 written"), null);
});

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

test("auto-render channel config defaults disabled and validates Edge-TTS voice selection", () => {
  assert.deepEqual(readAutoRenderChannelConfig(null), {
    enabled: false,
    voice: "edge-en-US-ChristopherNeural",
  });
  assert.deepEqual(
    readAutoRenderChannelConfig({
      auto_voiceover_render: true,
      default_edge_voice: "edge-en-GB-RyanNeural",
    }),
    {
      enabled: true,
      voice: "edge-en-GB-RyanNeural",
    },
  );
  assert.deepEqual(
    readAutoRenderChannelConfig({
      auto_voiceover_render: true,
      default_edge_voice: "invalid-voice",
    }),
    {
      enabled: true,
      voice: "edge-en-US-ChristopherNeural",
    },
  );
});

test("video analytics snapshot builder parses per-video telemetry and preserves uniqueness", () => {
  const report = {
    columnHeaders: [
      { name: "video" },
      { name: "views" },
      { name: "estimatedMinutesWatched" },
      { name: "averageViewDuration" },
      { name: "likes" },
      { name: "comments" },
      { name: "subscribersGained" },
    ],
    rows: [
      ["vid_abc123", 12500, 41000, 196, 620, 48, 95],
      ["", 0, 0, 0, 0, 0, 0],
    ],
  };

  const parsed = parseVideoAnalyticsRows(report);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0]?.videoId, "vid_abc123");
  assert.equal(parsed[0]?.views, 12500);

  const snapshots = buildVideoAnalyticsSnapshotRows({
    userId: "user-1",
    youtubeChannelId: "UCtest123",
    periodStart: "2026-11-15",
    periodEnd: "2026-12-12",
    sampledAt: "2026-12-12T18:00:00.000Z",
    refreshBucket: 999,
    report,
  });
  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0]?.video_id, "vid_abc123");
  assert.equal(snapshots[0]?.views, 12500);
  assert.equal(snapshots[0]?.subscriber_change, 95);
});

test("OpenAlex and arXiv providers parse abstracts and normalize canonical academic sources", async () => {
  const abstract = reconstructOpenAlexAbstract({
    Deep: [0],
    work: [1],
    "improves:": [2],
    cognitive: [3],
    "output.": [4],
  });
  assert.equal(abstract, "Deep work improves: cognitive output.");

  const mockFetcher: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        results: [
          {
            id: "https://openalex.org/W123",
            doi: "https://doi.org/10.1000/test-doi",
            title: "Attention Recovery Study",
            publication_year: 2025,
            cited_by_count: 18,
            primary_location: {
              license: "cc-by",
              source: { display_name: "Journal of Focus" },
            },
            authorships: [{ author: { display_name: "A. Researcher" } }],
            abstract_inverted_index: {
              Sustained: [0],
              attention: [1],
              "recovers": [2],
              after: [3],
              structured: [4],
              offline: [5],
              "intervals": [6],
              in: [7],
              healthy: [8],
              "adults.": [9],
            },
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );

  const openAlexResults = await new OpenAlexResearchProvider(mockFetcher).search({
    query: "attention recovery",
    language: "en",
    limit: 2,
  });
  assert.equal(openAlexResults.length, 1);
  assert.equal(openAlexResults[0]?.canonicalUrl, "https://doi.org/10.1000/test-doi");
  assert.equal(openAlexResults[0]?.sourceCategory, "academic");

  const arxivXml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>http://arxiv.org/abs/2501.01234v1</id>
    <published>2025-01-10T00:00:00Z</published>
    <title>Habit Loops and Cue Salience</title>
    <summary>We examine cue salience across repeated habit loops in forty participants over six weeks of field observation.</summary>
    <author><name>Jane Scientist</name></author>
  </entry>
</feed>`;
  const arxivResults = parseArxivFeedXml(arxivXml, "2025-02-01T00:00:00.000Z");
  assert.equal(arxivResults.length, 1);
  assert.equal(arxivResults[0]?.canonicalUrl, "https://arxiv.org/abs/2501.01234");
  assert.equal(arxivResults[0]?.author, "Jane Scientist");
});

test("safe web URL validator blocks private IPs and local hosts while parsing HTML text", async () => {
  const publicLookup = async () => [{ address: "93.184.216.34" }];
  const okUrl = await assertSafePublicHttpsUrl("https://example.org/research/study", publicLookup);
  assert.equal(okUrl.hostname, "example.org");

  await assert.rejects(
    () => assertSafePublicHttpsUrl("http://example.org/insecure", publicLookup),
    /Only HTTPS/,
  );
  await assert.rejects(
    () => assertSafePublicHttpsUrl("https://localhost/admin", publicLookup),
    /Private or local/,
  );
  await assert.rejects(
    () => assertSafePublicHttpsUrl("https://169.254.169.254/latest/meta-data/", publicLookup),
    /Private or reserved IP/,
  );
  await assert.rejects(
    () =>
      assertSafePublicHttpsUrl("https://rebind.example.test/", async () => [
        { address: "127.0.0.1" },
      ]),
    /private or unavailable/,
  );

  const extracted = extractReadableTextFromHtml(
    "<html><head><title>Primary Report</title><script>evil()</script></head><body><h1>Key Findings</h1><p>First paragraph &amp; insight.</p></body></html>",
  );
  assert.equal(extracted.title, "Primary Report");
  assert.match(extracted.text, /Key Findings/);
  assert.match(extracted.text, /First paragraph & insight\./);
  assert.doesNotMatch(extracted.text, /evil/);
});

test("Pexels media parser selects HD MP4 clips and detectAssetMime distinguishes MP4 vs M4A", () => {
  const videos = parsePexelsMediaResults(
    {
      videos: [
        {
          id: 987,
          url: "https://www.pexels.com/video/ocean-waves-987/",
          image: "https://images.pexels.com/videos/987/free-video-987.jpg",
          user: { name: "Alex Creator", url: "https://www.pexels.com/@alex" },
          video_files: [
            { width: 640, file_type: "video/mp4", link: "https://videos.pexels.com/640.mp4" },
            { width: 1920, file_type: "video/mp4", link: "https://videos.pexels.com/1920.mp4" },
          ],
        },
      ],
    },
    "video",
  );
  assert.equal(videos.length, 1);
  assert.equal(videos[0]?.assetKind, "video");
  assert.equal(videos[0]?.downloadUrl, "https://videos.pexels.com/1920.mp4");
  assert.equal(videos[0]?.commercialUseAllowed, true);

  const mp4Header = new Uint8Array([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d,
  ]);
  const m4aHeader = new Uint8Array([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20,
  ]);
  assert.deepEqual(detectAssetMime(mp4Header), { mimeType: "video/mp4", extension: "mp4" });
  assert.deepEqual(detectAssetMime(m4aHeader), { mimeType: "audio/mp4", extension: "m4a" });
});

test("MCP OAuth PKCE S256, redirect URIs, and RFC 9728 discovery metadata validate cleanly", () => {
  const verifier = "a_very_secure_pkce_code_verifier_with_more_than_43_chars_12345";
  const challenge = computePkceS256Challenge(verifier);
  assert.equal(verifyPkceS256(verifier, challenge), true);
  assert.equal(verifyPkceS256("wrong_verifier_with_enough_length_padding_1234567890", challenge), false);

  assert.equal(isValidOAuthRedirectUri("https://claude.ai/api/mcp/auth_callback"), true);
  assert.equal(isValidOAuthRedirectUri("https://chatgpt.com/connector_platform_oauth_redirect"), true);
  assert.equal(isValidOAuthRedirectUri("http://localhost:8080/callback"), true);
  assert.equal(isValidOAuthRedirectUri("http://evil.example.com/callback"), false);

  const prm = buildProtectedResourceMetadata("https://studio.example.com");
  assert.equal(prm.resource, "https://studio.example.com/api/mcp");
  assert.deepEqual(prm.authorization_servers, ["https://studio.example.com"]);

  const asMeta = buildAuthorizationServerMetadata("https://studio.example.com");
  assert.equal(asMeta.registration_endpoint, "https://studio.example.com/api/oauth/register");
  assert.deepEqual(asMeta.code_challenge_methods_supported, ["S256"]);
  assert.match(
    buildWwwAuthenticateHeader("https://studio.example.com"),
    /resource_metadata="https:\/\/studio\.example\.com\/\.well-known\/oauth-protected-resource"/,
  );
});

test("Kokoro voice catalog resolves neural IDs and works with auto-render channel config", () => {
  assert.equal(isKokoroVoice("kokoro-am_michael"), true);
  assert.equal(isKokoroVoice("af_heart"), true);
  assert.equal(isKokoroVoice("edge-en-US-GuyNeural"), false);

  const resolved = resolveKokoroVoice("kokoro-af_heart");
  assert.equal(resolved.voice, "af_heart");
  assert.equal(resolved.fallbackEdgeVoice, "edge-en-US-AriaNeural");

  assert.deepEqual(
    readAutoRenderChannelConfig({
      auto_voiceover_render: true,
      default_edge_voice: "kokoro-am_michael",
    }),
    {
      enabled: true,
      voice: "kokoro-am_michael",
    },
  );
});

test("Skia compositor builds overlay intervals and renders valid transparent PNG frames", async () => {
  const scene: TimelineScene = {
    id: "skia-scene-1",
    scene_number: 2,
    duration_seconds: 6,
    start_seconds: 0,
    end_seconds: 6,
    narration: "Small daily patterns compound quickly.",
    image_path: "scene-002.png",
    camera_motion: "zoom_in",
    transition: "crossfade",
    transition_duration_seconds: 0.5,
    caption_text: "Small daily patterns compound",
    caption_words: [
      { word: "Small daily patterns", start: 0.1, end: 2.4 },
      { word: "compound quickly.", start: 2.5, end: 5.5 },
    ],
    motion_graphic_text: "Habit Compounding",
  };

  const intervals = buildOverlayIntervals(scene, true, true, "Habit Compounding");
  assert.ok(intervals.length >= 2);
  assert.equal(intervals[0]?.showMotionCard, true);

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "tfg-skia-test-"));
  try {
    const overlays = await renderSceneSkiaOverlays({
      scene,
      width: 1280,
      height: 720,
      overlayDir: tmpDir,
      burnCaptions: true,
      kineticCaptions: true,
      captionPosition: "bottom",
      captionStyle: "gold",
      captionSize: "md",
      visualFinish: "minimal_crisp",
      motionGraphicText: "Habit Compounding",
    });
    assert.ok(Array.isArray(overlays) && overlays.length >= 2);
    const pngBytes = await fs.readFile(overlays[0]!.pngPath);
    assert.deepEqual(detectAssetMime(new Uint8Array(pngBytes)), {
      mimeType: "image/png",
      extension: "png",
    });
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
});
