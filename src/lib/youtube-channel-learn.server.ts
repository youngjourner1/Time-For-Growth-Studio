/**
 * YouTube Search, Channel DNA & Character DNA Architect
 *
 * - Searches YouTube by niche/topic or URL/@handle (via YouTube Data API v3 when
 *   configured, with automatic public YouTube search & RSS fallback).
 * - Synthesizes deep Channel DNA (niche, audience, pillars, tone, storytelling style,
 *   visual style preset, hook formulas, title/CTA templates, rules).
 * - Designs tailored Character DNA (canonical_prompt, negative_prompt, spec) tuned
 *   to the channel's niche or a specific video topic.
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Json } from "@/integrations/supabase/types";
import { findVisualStylePreset, VISUAL_STYLE_PRESETS } from "@/lib/visual-styles";

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

interface YouTubeChannelSnippet {
  title: string;
  description: string;
  customUrl?: string;
  thumbnails?: { default?: { url: string }; medium?: { url: string } };
  country?: string;
  publishedAt?: string;
}

interface YouTubeChannelStatistics {
  viewCount?: string;
  subscriberCount?: string;
  videoCount?: string;
}

interface YouTubeChannelData {
  id: string;
  snippet: YouTubeChannelSnippet;
  statistics: YouTubeChannelStatistics;
  brandingSettings?: {
    channel?: {
      keywords?: string;
      description?: string;
    };
  };
}

interface YouTubeVideoSnippet {
  title: string;
  description: string;
  tags?: string[];
  categoryId?: string;
  publishedAt?: string;
  channelId?: string;
  channelTitle?: string;
  thumbnails?: { medium?: { url: string }; high?: { url: string } };
}

interface YouTubeVideoStatistics {
  viewCount?: string;
  likeCount?: string;
  commentCount?: string;
}

interface YouTubeVideoData {
  id: string;
  snippet: YouTubeVideoSnippet;
  statistics: YouTubeVideoStatistics;
}

export interface RecommendedCharacterDna {
  name: string;
  description: string;
  canonical_prompt: string;
  negative_prompt: string;
  spec: {
    art_style: string;
    line_style: string;
    palette: string;
    background_preference: string;
    hard_rules: string[];
  };
}

export interface LearnedDna {
  niche: string;
  target_audience: string;
  audience_problems: string[];
  content_pillars: string[];
  tone: string[];
  voice_delivery_style: string;
  storytelling_style: string;
  visual_style: string;
  recommended_style_preset: string;
  title_style: string;
  hook_formulas: string[];
  description_style: string;
  cta_style: string;
  content_rules: string[];
  banned_topics: string[];
  default_aspect_ratio: "16:9" | "9:16";
}

export interface SynthesizedChannelPack {
  channel_name: string;
  channel_description: string;
  dna: LearnedDna;
  recommended_character: RecommendedCharacterDna;
}

export interface YouTubeSearchChannelHit {
  channelId: string;
  title: string;
  description: string;
  handleUrl: string;
  thumbnailUrl: string | null;
  subscriberCount: string;
  videoCount: string;
}

export interface YouTubeSearchVideoHit {
  videoId: string;
  title: string;
  channelId: string;
  channelTitle: string;
  viewCountText: string;
  publishedTimeText: string;
  thumbnailUrl: string | null;
  descriptionExcerpt: string;
}

const PUBLIC_FETCH_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Accept-Language": "en-US,en;q=0.9",
};

// ─────────────────────────────────────────────────────────────────────────────
// Helpers: API Key Resolution & Public YouTube Parsing Fallback
// ─────────────────────────────────────────────────────────────────────────────

async function resolveYouTubeApiKey(supabase: any, userId: string): Promise<string> {
  const envKey = process.env["YOUTUBE_API_KEY"]?.trim() ?? "";
  if (envKey) return envKey;

  const { data: settings, error } = await supabase
    .from("user_settings")
    .select("prefs")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(`Could not load the saved YouTube API key: ${error.message}`);
  const prefs =
    settings?.prefs && typeof settings.prefs === "object" && !Array.isArray(settings.prefs)
      ? (settings.prefs as Record<string, unknown>)
      : {};
  const savedKey = prefs["youtube_api_key"];
  if (typeof savedKey !== "string") return "";
  const { decryptUserSecret } = await import("@/lib/user-secrets.server");
  return decryptUserSecret(savedKey.trim());
}

function extractYtInitialData(html: string): any | null {
  const markers = [
    "var ytInitialData = ",
    "window[\"ytInitialData\"] = ",
    "ytInitialData = ",
  ];
  for (const marker of markers) {
    const idx = html.indexOf(marker);
    if (idx === -1) continue;
    const start = html.indexOf("{", idx + marker.length);
    if (start === -1) continue;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < html.length; i++) {
      const ch = html[i]!;
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (!inString) {
        if (ch === "{") depth++;
        else if (ch === "}") {
          depth--;
          if (depth === 0) {
            try {
              return JSON.parse(html.slice(start, i + 1));
            } catch {
              return null;
            }
          }
        }
      }
    }
  }
  return null;
}

function collectNodesByKey(root: unknown, keyName: string, out: any[] = []): any[] {
  if (!root || typeof root !== "object") return out;
  if (Array.isArray(root)) {
    for (const item of root) collectNodesByKey(item, keyName, out);
    return out;
  }
  const obj = root as Record<string, unknown>;
  if (keyName in obj && obj[keyName] && typeof obj[keyName] === "object") {
    out.push(obj[keyName]);
  }
  for (const val of Object.values(obj)) {
    if (val && typeof val === "object") collectNodesByKey(val, keyName, out);
  }
  return out;
}

function textRuns(node: any): string {
  if (!node) return "";
  if (typeof node === "string") return node;
  if (typeof node.simpleText === "string") return node.simpleText;
  if (Array.isArray(node.runs)) return node.runs.map((r: any) => r?.text ?? "").join("");
  return "";
}

async function resolvePublicChannel(input: string): Promise<{
  channelId: string;
  title: string;
  description: string;
  subscriberCount: string;
}> {
  const trimmed = input.trim();
  const idMatch = trimmed.match(/(?:^|channel\/)(UC[a-zA-Z0-9_-]{20,})/);
  if (idMatch?.[1]) {
    const res = await fetch(`https://www.youtube.com/channel/${idMatch[1]}`, {
      headers: PUBLIC_FETCH_HEADERS,
    });
    const html = res.ok ? await res.text() : "";
    const titleMatch = html.match(/<meta property="og:title" content="([^"]+)"/);
    const descMatch = html.match(/<meta property="og:description" content="([^"]*)"/);
    return {
      channelId: idMatch[1],
      title: titleMatch?.[1] ?? idMatch[1],
      description: descMatch?.[1] ?? "",
      subscriberCount: "0",
    };
  }

  let targetUrl = trimmed;
  if (!/^https?:\/\//i.test(targetUrl)) {
    const clean = targetUrl.startsWith("@") ? targetUrl : `@${targetUrl}`;
    targetUrl = `https://www.youtube.com/${clean}`;
  }
  const res = await fetch(targetUrl, { headers: PUBLIC_FETCH_HEADERS });
  if (!res.ok) {
    throw new Error(`Could not load YouTube channel page (${res.status}).`);
  }
  const html = await res.text();
  const cidMatch =
    html.match(/"channelId":"(UC[a-zA-Z0-9_-]{20,})"/) ??
    html.match(/<meta itemprop="identifier" content="(UC[a-zA-Z0-9_-]{20,})"/);
  if (!cidMatch?.[1]) {
    throw new Error("Could not find a YouTube channel ID for that URL or @handle.");
  }
  const titleMatch = html.match(/<meta property="og:title" content="([^"]+)"/);
  const descMatch = html.match(/<meta property="og:description" content="([^"]*)"/);
  const subsMatch = html.match(/"subscriberCountText":\{"simpleText":"([^"]+)"/);
  return {
    channelId: cidMatch[1],
    title: titleMatch?.[1] ?? targetUrl,
    description: descMatch?.[1] ?? "",
    subscriberCount: subsMatch?.[1] ?? "0",
  };
}

async function fetchPublicRssVideos(channelId: string): Promise<YouTubeVideoData[]> {
  const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`, {
    headers: PUBLIC_FETCH_HEADERS,
  });
  if (!res.ok) return [];
  const xml = await res.text();
  const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)];
  const decode = (s: string) =>
    s
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");

  return entries.slice(0, 15).map((m) => {
    const block = m[1] ?? "";
    const vid = block.match(/<yt:videoId>([^<]+)<\/yt:videoId>/)?.[1] ?? "";
    const title = decode(block.match(/<title>([^<]+)<\/title>/)?.[1] ?? "");
    const desc = decode(
      block.match(/<media:description>([\s\S]*?)<\/media:description>/)?.[1] ?? "",
    );
    const views = block.match(/views="(\d+)"/)?.[1] ?? "0";
    const pub = block.match(/<published>([^<]+)<\/published>/)?.[1] ?? "";
    return {
      id: vid,
      snippet: {
        title,
        description: desc,
        publishedAt: pub,
        channelId,
      },
      statistics: {
        viewCount: views,
        likeCount: "0",
      },
    };
  });
}

function extractYouTubeChannelSubscriberText(ch: any): string {
  const candidates = [textRuns(ch.videoCountText), textRuns(ch.subscriberCountText)]
    .map((s) => s.trim())
    .filter(Boolean);
  const withSubLabel = candidates.find((s) => /subscriber|\bsubs?\b/i.test(s));
  if (withSubLabel) return withSubLabel;
  const numeric = candidates.find((s) => !s.startsWith("@") && /\d/.test(s));
  if (numeric) return numeric;
  return "";
}

function parseCompactSubscriberCount(text?: string): number {
  if (!text) return 0;
  const match = text.replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*([KMB])?/i);
  if (!match) return 0;
  const num = parseFloat(match[1]!);
  if (!Number.isFinite(num)) return 0;
  const unit = (match[2] ?? "").toUpperCase();
  if (unit === "B") return num * 1_000_000_000;
  if (unit === "M") return num * 1_000_000;
  if (unit === "K") return num * 1_000;
  return num;
}

async function publicSearchYouTube(query: string): Promise<{
  channels: YouTubeSearchChannelHit[];
  videos: YouTubeSearchVideoHit[];
}> {
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
  const res = await fetch(url, { headers: PUBLIC_FETCH_HEADERS });
  if (!res.ok) {
    throw new Error(`Public YouTube search failed (${res.status}).`);
  }
  const html = await res.text();
  const data = extractYtInitialData(html);
  if (!data) {
    return { channels: [], videos: [] };
  }

  const channelRenderers = collectNodesByKey(data, "channelRenderer");
  const videoRenderers = collectNodesByKey(data, "videoRenderer");

  const channelsMap = new Map<string, YouTubeSearchChannelHit>();
  for (const ch of channelRenderers) {
    const id = ch.channelId;
    if (typeof id !== "string" || !id || channelsMap.has(id)) continue;
    const canonical =
      ch.navigationEndpoint?.browseEndpoint?.canonicalBaseUrl ?? `/channel/${id}`;
    const thumbs = ch.thumbnail?.thumbnails as { url?: string }[] | undefined;
    let thumbUrl = thumbs?.[thumbs.length - 1]?.url ?? null;
    if (thumbUrl && thumbUrl.startsWith("//")) thumbUrl = `https:${thumbUrl}`;
    const rawSubscriberText = extractYouTubeChannelSubscriberText(ch);
    const rawVideoCount = textRuns(ch.subscriberCountText);
    channelsMap.set(id, {
      channelId: id,
      title: textRuns(ch.title) || "YouTube Channel",
      description: textRuns(ch.descriptionSnippet),
      handleUrl: canonical.startsWith("http") ? canonical : `https://www.youtube.com${canonical}`,
      thumbnailUrl: thumbUrl,
      subscriberCount: rawSubscriberText,
      videoCount: /\bvideo/i.test(rawVideoCount) ? rawVideoCount : "",
    });
  }

  const videos: YouTubeSearchVideoHit[] = [];
  const seenVideos = new Set<string>();
  for (const v of videoRenderers) {
    const id = v.videoId;
    if (typeof id !== "string" || !id || seenVideos.has(id)) continue;
    seenVideos.add(id);
    const chBrowse = v.ownerText?.runs?.[0]?.navigationEndpoint?.browseEndpoint;
    const chId = chBrowse?.browseId ?? "";
    const chName = textRuns(v.ownerText) || "Creator";
    const chUrl = chBrowse?.canonicalBaseUrl
      ? `https://www.youtube.com${chBrowse.canonicalBaseUrl}`
      : chId
      ? `https://www.youtube.com/channel/${chId}`
      : "";
    if (chId && !channelsMap.has(chId) && chUrl) {
      const avatarThumb =
        v.channelThumbnailSupportedRenderers?.channelThumbnailWithLinkRenderer?.thumbnail
          ?.thumbnails?.[0]?.url ?? null;
      channelsMap.set(chId, {
        channelId: chId,
        title: chName,
        description: "",
        handleUrl: chUrl,
        thumbnailUrl: avatarThumb,
        subscriberCount: "",
        videoCount: "",
      });
    }
    const thumbs = v.thumbnail?.thumbnails as { url?: string }[] | undefined;
    videos.push({
      videoId: id,
      title: textRuns(v.title),
      channelId: chId,
      channelTitle: chName,
      viewCountText: textRuns(v.viewCountText) || textRuns(v.shortViewCountText),
      publishedTimeText: textRuns(v.publishedTimeText),
      thumbnailUrl: thumbs?.[thumbs.length - 1]?.url ?? null,
      descriptionExcerpt: textRuns(v.detailedMetadataSnippets?.[0]?.snippetText),
    });
    if (videos.length >= 16) break;
  }

  return {
    channels: [...channelsMap.values()].slice(0, 20),
    videos,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// YouTube Data API v3 Helpers
// ─────────────────────────────────────────────────────────────────────────────

async function resolveChannelIdWithApi(input: string, apiKey: string): Promise<string> {
  const trimmed = input.trim();
  const idMatch = trimmed.match(/(?:^|channel\/)(UC[a-zA-Z0-9_-]{20,})/);
  if (idMatch?.[1]) return idMatch[1];

  const handleMatch = trimmed.match(/@([\w.-]+)/);
  const handle = handleMatch ? `@${handleMatch[1]}` : null;
  if (handle) {
    const url = `https://www.googleapis.com/youtube/v3/channels?part=id&forHandle=${encodeURIComponent(handle)}&key=${apiKey}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`YouTube API error resolving handle: ${res.status}`);
    const data = (await res.json()) as { items?: { id: string }[] };
    if (data.items?.[0]?.id) return data.items[0].id;
    throw new Error(`Could not find a YouTube channel for handle ${handle}`);
  }

  throw new Error(
    "Could not parse the YouTube channel URL. Try https://youtube.com/@channelname or https://youtube.com/channel/UCxxxxxxx",
  );
}

async function fetchChannelDataWithApi(
  channelId: string,
  apiKey: string,
): Promise<YouTubeChannelData> {
  const url = `https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics,brandingSettings&id=${channelId}&key=${apiKey}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`YouTube API error fetching channel: ${res.status}`);
  const data = (await res.json()) as { items?: YouTubeChannelData[] };
  if (!data.items?.[0]) throw new Error("No channel found with that ID.");
  return data.items[0];
}

async function fetchUploadsPlaylistIdWithApi(channelId: string, apiKey: string): Promise<string> {
  const url = `https://www.googleapis.com/youtube/v3/channels?part=contentDetails&id=${channelId}&key=${apiKey}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`YouTube API error fetching content details: ${res.status}`);
  const data = (await res.json()) as {
    items?: { contentDetails?: { relatedPlaylists?: { uploads?: string } } }[];
  };
  const uploadsId = data.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
  if (!uploadsId) throw new Error("Could not find uploads playlist for this channel.");
  return uploadsId;
}

async function fetchRecentVideoIdsWithApi(
  playlistId: string,
  apiKey: string,
  max = 25,
): Promise<string[]> {
  const url = `https://www.googleapis.com/youtube/v3/playlistItems?part=contentDetails&playlistId=${playlistId}&maxResults=${max}&key=${apiKey}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`YouTube API error fetching playlist items: ${res.status}`);
  const data = (await res.json()) as {
    items?: { contentDetails?: { videoId?: string } }[];
  };
  return (data.items ?? [])
    .map((item) => item.contentDetails?.videoId)
    .filter((id): id is string => Boolean(id));
}

async function fetchVideoDetailsWithApi(
  videoIds: string[],
  apiKey: string,
): Promise<YouTubeVideoData[]> {
  if (!videoIds.length) return [];
  const ids = videoIds.slice(0, 20).join(",");
  const url = `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics&id=${ids}&key=${apiKey}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`YouTube API error fetching video details: ${res.status}`);
  const data = (await res.json()) as { items?: YouTubeVideoData[] };
  return data.items ?? [];
}

async function fetchChannelBundle(
  youtubeUrlOrHandle: string,
  apiKey: string,
): Promise<{
  channelInfo: YouTubeChannelData;
  videos: YouTubeVideoData[];
}> {
  if (apiKey) {
    try {
      const ytChannelId = await resolveChannelIdWithApi(youtubeUrlOrHandle, apiKey);
      const [channelInfo, uploadsPlaylistId] = await Promise.all([
        fetchChannelDataWithApi(ytChannelId, apiKey),
        fetchUploadsPlaylistIdWithApi(ytChannelId, apiKey),
      ]);
      const videoIds = await fetchRecentVideoIdsWithApi(uploadsPlaylistId, apiKey, 25);
      const videos = await fetchVideoDetailsWithApi(videoIds, apiKey);
      videos.sort(
        (a, b) =>
          parseInt(b.statistics.viewCount ?? "0", 10) -
          parseInt(a.statistics.viewCount ?? "0", 10),
      );
      return { channelInfo, videos };
    } catch (apiErr) {
      console.warn("[youtube-learn] YouTube API lookup failed, trying public fallback:", apiErr);
    }
  }

  const pub = await resolvePublicChannel(youtubeUrlOrHandle);
  const videos = await fetchPublicRssVideos(pub.channelId);
  videos.sort(
    (a, b) =>
      parseInt(b.statistics.viewCount ?? "0", 10) -
      parseInt(a.statistics.viewCount ?? "0", 10),
  );
  return {
    channelInfo: {
      id: pub.channelId,
      snippet: {
        title: pub.title,
        description: pub.description,
      },
      statistics: {
        subscriberCount: pub.subscriberCount.replace(/[^\d]/g, "") || "0",
        viewCount: "0",
      },
    },
    videos,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// AI DNA + Character DNA Synthesizers
// ─────────────────────────────────────────────────────────────────────────────

const STYLE_CATALOG_SUMMARY = VISUAL_STYLE_PRESETS.map(
  (p) => `- "${p.id}" (${p.name}): ${p.shortDescription} Best for: ${p.goodFor}. Guide: ${p.promptGuide}`,
).join("\n");

const CHARACTER_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["name", "description", "canonical_prompt", "negative_prompt", "spec"],
  properties: {
    name: { type: "string", minLength: 2, maxLength: 60 },
    description: { type: "string", minLength: 10 },
    canonical_prompt: { type: "string", minLength: 40 },
    negative_prompt: { type: "string", minLength: 20 },
    spec: {
      type: "object",
      additionalProperties: false,
      required: ["art_style", "line_style", "palette", "background_preference", "hard_rules"],
      properties: {
        art_style: { type: "string" },
        line_style: { type: "string" },
        palette: { type: "string" },
        background_preference: { type: "string" },
        hard_rules: { type: "array", items: { type: "string" } },
      },
    },
  },
} as const;

const SYNTHESIZED_PACK_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["channel_name", "channel_description", "dna", "recommended_character"],
  properties: {
    channel_name: { type: "string", minLength: 2, maxLength: 100 },
    channel_description: { type: "string", minLength: 10 },
    dna: {
      type: "object",
      additionalProperties: false,
      required: [
        "niche",
        "target_audience",
        "audience_problems",
        "content_pillars",
        "tone",
        "voice_delivery_style",
        "storytelling_style",
        "visual_style",
        "recommended_style_preset",
        "title_style",
        "hook_formulas",
        "description_style",
        "cta_style",
        "content_rules",
        "banned_topics",
        "default_aspect_ratio",
      ],
      properties: {
        niche: { type: "string" },
        target_audience: { type: "string" },
        audience_problems: { type: "array", items: { type: "string" } },
        content_pillars: { type: "array", items: { type: "string" } },
        tone: { type: "array", items: { type: "string" } },
        voice_delivery_style: { type: "string" },
        storytelling_style: { type: "string" },
        visual_style: { type: "string" },
        recommended_style_preset: { type: "string" },
        title_style: { type: "string" },
        hook_formulas: { type: "array", items: { type: "string" } },
        description_style: { type: "string" },
        cta_style: { type: "string" },
        content_rules: { type: "array", items: { type: "string" } },
        banned_topics: { type: "array", items: { type: "string" } },
        default_aspect_ratio: { type: "string", enum: ["16:9", "9:16"] },
      },
    },
    recommended_character: CHARACTER_SCHEMA,
  },
} as const;

async function extractFullDnaAndCharacterWithAi(
  channelInfo: YouTubeChannelData,
  topVideos: YouTubeVideoData[],
  userId: string,
  supabase: any,
): Promise<SynthesizedChannelPack> {
  const { callJson } = await import("@/lib/ai.server");

  const videoSummaries = topVideos.slice(0, 15).map((v, i) => {
    const views = parseInt(v.statistics.viewCount ?? "0", 10).toLocaleString();
    const likes = parseInt(v.statistics.likeCount ?? "0", 10).toLocaleString();
    return `${i + 1}. "${v.snippet.title}" (${views} views, ${likes} likes)\n   Description excerpt: ${v.snippet.description.slice(0, 300)}\n   Tags: ${(v.snippet.tags ?? []).slice(0, 10).join(", ")}`;
  });

  const channelKeywords = channelInfo.brandingSettings?.channel?.keywords ?? "";
  const subscribers = parseInt(channelInfo.statistics.subscriberCount ?? "0", 10).toLocaleString();
  const totalViews = parseInt(channelInfo.statistics.viewCount ?? "0", 10).toLocaleString();

  const instructions = `You are a world-class YouTube channel strategist, visual art director, and character designer. Analyze the YouTube channel and its top-performing videos, then synthesize:
1. Complete Channel DNA tuned to replicate the niche strengths while keeping scripts 100% original.
2. The single best matching visual style preset ID from our catalog:
${STYLE_CATALOG_SUMMARY}
3. A memorable, visually consistent recurring Character DNA (name, canonical_prompt with exact repeatable outfit/silhouette/linework/colors, negative_prompt, and spec) tailored specifically for this channel's niche and visual style.
4. A concise synthetic voice delivery direction (energy, pacing, emphasis, warmth) based only on the channel's written content and metadata. Do not infer or imitate any real person's voice; use an original, energetic, clear delivery suitable for this audience.`;

  const input = `CHANNEL: "${channelInfo.snippet.title}"
Description: ${channelInfo.snippet.description.slice(0, 1000)}
Keywords: ${channelKeywords}
Subscribers: ${subscribers}
Total Views: ${totalViews}
Country: ${channelInfo.snippet.country ?? "unknown"}

TOP VIDEOS (sorted by views):
${videoSummaries.join("\n\n")}`;

  const out = await callJson<SynthesizedChannelPack>({
    instructions,
    input,
    userId,
    supabase,
    effort: "high",
    schemaName: "youtube_channel_and_character_dna",
    schema: SYNTHESIZED_PACK_SCHEMA,
  });

  const matchedPreset = findVisualStylePreset(out.dna.recommended_style_preset);
  if (matchedPreset && !out.dna.visual_style.trim()) {
    out.dna.visual_style = matchedPreset.promptGuide;
  }
  out.dna.content_pillars = [
    ...new Set(out.dna.content_pillars.map((pillar) => pillar.trim()).filter(Boolean)),
  ];
  if (!out.dna.content_pillars.length) {
    out.dna.content_pillars = [out.dna.niche.trim() || "General"];
  }
  if (!out.dna.voice_delivery_style.trim()) {
    out.dna.voice_delivery_style =
      "Energetic, confident, clear narration with natural pacing and expressive emphasis. Do not shout or imitate a specific person's voice.";
  }
  return out;
}

// ─────────────────────────────────────────────────────────────────────────────
// Core Helper: Learn Channel DNA + Character DNA into DB
// ─────────────────────────────────────────────────────────────────────────────

export async function learnFromYouTubeChannelCore({
  supabase,
  userId,
  channelDbId,
  youtubeUrl,
  createCharacter = true,
}: {
  supabase: any;
  userId: string;
  channelDbId: string;
  youtubeUrl: string;
  createCharacter?: boolean;
}) {
  const resolvedApiKey = await resolveYouTubeApiKey(supabase, userId);

  const { data: channel, error: chErr } = await supabase
    .from("channels")
    .select("id, name, niche, dna, user_id")
    .eq("id", channelDbId)
    .eq("user_id", userId)
    .maybeSingle();

  if (chErr) throw new Error(`Could not load channel: ${chErr.message}`);
  if (!channel) throw new Error("Channel not found or you do not own it.");

  const { channelInfo, videos } = await fetchChannelBundle(youtubeUrl, resolvedApiKey);
  const pack = await extractFullDnaAndCharacterWithAi(channelInfo, videos, userId, supabase);

  const existingDna =
    channel.dna && typeof channel.dna === "object" && !Array.isArray(channel.dna)
      ? (channel.dna as Record<string, unknown>)
      : {};

  const mergedDna = {
    ...existingDna,
    ...pack.dna,
    youtube_channel_title: channelInfo.snippet.title,
    youtube_channel_id: channelInfo.id,
    youtube_channel_url: youtubeUrl,
    youtube_subscriber_count: channelInfo.statistics.subscriberCount ?? "0",
    youtube_learned_at: new Date().toISOString(),
  };

  const { error: updateErr } = await supabase
    .from("channels")
    .update({
      dna: mergedDna as unknown as Json,
      niche: pack.dna.niche || channel.niche,
      description: pack.channel_description || undefined,
      updated_at: new Date().toISOString(),
    })
    .eq("id", channelDbId)
    .eq("user_id", userId);

  if (updateErr) throw new Error(`Could not save learned DNA: ${updateErr.message}`);

  let createdCharacter: any = null;
  if (createCharacter && pack.recommended_character) {
    const { data: existingChars } = await supabase
      .from("characters")
      .select("id, name")
      .eq("channel_id", channelDbId)
      .eq("user_id", userId);

    const charData = pack.recommended_character;
    const duplicate = (existingChars ?? []).find(
      (c: any) => c.name.toLowerCase() === charData.name.toLowerCase(),
    );
    if (!duplicate) {
      const { data: insertedChar } = await supabase
        .from("characters")
        .insert({
          user_id: userId,
          channel_id: channelDbId,
          name: charData.name,
          description: charData.description,
          canonical_prompt: charData.canonical_prompt,
          negative_prompt: charData.negative_prompt,
          spec: charData.spec as unknown as Json,
          is_default: (existingChars ?? []).length === 0,
        })
        .select()
        .single();
      createdCharacter = insertedChar;
    }
  }

  return {
    ok: true,
    channelName: channelInfo.snippet.title,
    youtubeChannelId: channelInfo.id,
    subscriberCount: channelInfo.statistics.subscriberCount ?? "0",
    videoCount: videos.length,
    learnedDna: pack.dna,
    recommendedCharacter: pack.recommended_character,
    createdCharacter,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Server Functions
// ─────────────────────────────────────────────────────────────────────────────

export const searchYouTubeNiche = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        query: z.string().trim().min(2).max(200),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const apiKey = await resolveYouTubeApiKey(context.supabase, context.userId);
    if (apiKey) {
      try {
        const [chRes, vidRes] = await Promise.all([
          fetch(
            `https://www.googleapis.com/youtube/v3/search?part=snippet&type=channel&maxResults=20&q=${encodeURIComponent(data.query)}&key=${apiKey}`,
          ),
          fetch(
            `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&order=viewCount&maxResults=12&q=${encodeURIComponent(data.query)}&key=${apiKey}`,
          ),
        ]);

        if (chRes.ok && vidRes.ok) {
          const chJson = (await chRes.json()) as { items?: any[] };
          const vidJson = (await vidRes.json()) as { items?: any[] };
          const chIds = (chJson.items ?? [])
            .map((i) => i.id?.channelId)
            .filter((id): id is string => Boolean(id));
          const vIds = (vidJson.items ?? [])
            .map((i) => i.id?.videoId)
            .filter((id): id is string => Boolean(id));

          const [chDetails, vidDetails] = await Promise.all([
            chIds.length
              ? fetch(
                  `https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&id=${chIds.join(",")}&key=${apiKey}`,
                ).then((r) => (r.ok ? r.json() : { items: [] }))
              : Promise.resolve({ items: [] }),
            fetchVideoDetailsWithApi(vIds, apiKey),
          ]);

          const channels: YouTubeSearchChannelHit[] = ((chDetails as any).items ?? []).map(
            (c: YouTubeChannelData) => ({
              channelId: c.id,
              title: c.snippet.title,
              description: c.snippet.description.slice(0, 220),
              handleUrl: c.snippet.customUrl
                ? `https://www.youtube.com/${c.snippet.customUrl}`
                : `https://www.youtube.com/channel/${c.id}`,
              thumbnailUrl:
                c.snippet.thumbnails?.medium?.url ?? c.snippet.thumbnails?.default?.url ?? null,
              subscriberCount: c.statistics.subscriberCount
                ? `${parseInt(c.statistics.subscriberCount, 10).toLocaleString()} subscribers`
                : "",
              videoCount: c.statistics.videoCount ?? "",
            }),
          );

          const videos: YouTubeSearchVideoHit[] = vidDetails.map((v) => ({
            videoId: v.id,
            title: v.snippet.title,
            channelId: v.snippet.channelId ?? "",
            channelTitle: v.snippet.channelTitle ?? "",
            viewCountText: v.statistics.viewCount
              ? `${parseInt(v.statistics.viewCount, 10).toLocaleString()} views`
              : "",
            publishedTimeText: v.snippet.publishedAt
              ? new Date(v.snippet.publishedAt).toLocaleDateString()
              : "",
            thumbnailUrl:
              v.snippet.thumbnails?.high?.url ?? v.snippet.thumbnails?.medium?.url ?? null,
            descriptionExcerpt: v.snippet.description.slice(0, 180),
          }));

          return { source: "youtube_api" as const, query: data.query, channels, videos };
        }
      } catch (err) {
        console.warn("[youtube-search] Data API failed, using public search:", err);
      }
    }

    const pub = await publicSearchYouTube(data.query);
    return {
      source: "public_search" as const,
      query: data.query,
      channels: pub.channels,
      videos: pub.videos,
    };
  });

export const learnFromYouTubeChannel = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        channelDbId: z.string().uuid(),
        youtubeUrl: z.string().min(1),
        createCharacter: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    return learnFromYouTubeChannelCore({
      supabase: context.supabase,
      userId: context.userId,
      channelDbId: data.channelDbId,
      youtubeUrl: data.youtubeUrl,
      createCharacter: data.createCharacter ?? true,
    });
  });

export const synthesizeChannelAndCharacterFromSearch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        nicheQuery: z.string().trim().min(2).max(200),
        customChannelName: z.string().trim().max(120).optional(),
        benchmarkChannelUrls: z.array(z.string().min(1)).max(12).optional(),
        topVideos: z
          .array(
            z.object({
              title: z.string(),
              channelTitle: z.string().optional(),
              viewCountText: z.string().optional(),
              descriptionExcerpt: z.string().optional(),
            }),
          )
          .max(20)
          .optional(),
        aspectRatio: z.enum(["16:9", "9:16"]).optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const { callJson } = await import("@/lib/ai.server");
    const apiKey = await resolveYouTubeApiKey(context.supabase, context.userId);

    const targetUrls = (data.benchmarkChannelUrls ?? []).slice(0, 12);
    const fetchedBenchmarks: {
      title: string;
      subscriberCount: string;
      description: string;
      videos: string[];
      url: string;
    }[] = [];

    for (let i = 0; i < targetUrls.length; i += 4) {
      const batch = targetUrls.slice(i, i + 4);
      const results = await Promise.all(
        batch.map(async (url) => {
          try {
            const bundle = await fetchChannelBundle(url, apiKey);
            return {
              url,
              title: bundle.channelInfo.snippet.title,
              subscriberCount: bundle.channelInfo.statistics.subscriberCount ?? "0",
              description: bundle.channelInfo.snippet.description.slice(0, 500),
              videos: bundle.videos
                .slice(0, 6)
                .map(
                  (v) =>
                    `"${v.snippet.title}" (${parseInt(v.statistics.viewCount ?? "0", 10).toLocaleString()} views)`,
                ),
            };
          } catch {
            return null;
          }
        }),
      );
      for (const item of results) {
        if (item) fetchedBenchmarks.push(item);
      }
    }

    const searchVideosText = (data.topVideos ?? [])
      .slice(0, 15)
      .map(
        (v, i) =>
          `${i + 1}. "${v.title}" by ${v.channelTitle ?? "Creator"} (${v.viewCountText ?? ""}) ${v.descriptionExcerpt ?? ""}`,
      )
      .join("\n");

    const benchmarkText = fetchedBenchmarks
      .map(
        (b) =>
          `BENCHMARK CHANNEL: ${b.title} (${parseInt(b.subscriberCount || "0", 10).toLocaleString()} subscribers)\nBio: ${b.description}\nTop videos:\n${b.videos.join("\n")}`,
      )
      .join("\n\n");

    const instructions = `You are a world-class YouTube strategist, growth analyst, and character art director.
Synthesize the BEST possible original YouTube Channel DNA and recurring Character DNA for a creator targeting the searched niche.
Choose the strongest visual style preset ID from our studio catalog:
${STYLE_CATALOG_SUMMARY}
Make the Channel DNA concrete, high-retention, and immediately usable across scripts, storyboards, hooks, titles, and Shorts. Make the Character DNA iconic, specific, and visually consistent across AI image generations.`;

    const input = `TARGET NICHE / TOPIC SEARCH: "${data.nicheQuery}"
${data.customChannelName ? `PREFERRED CHANNEL NAME: "${data.customChannelName}"` : ""}
PREFERRED FORMAT: ${data.aspectRatio ?? "16:9"}

${benchmarkText ? `BENCHMARK CHANNELS:\n${benchmarkText}\n` : ""}
${searchVideosText ? `TOP PERFORMING YOUTUBE VIDEOS IN THIS NICHE:\n${searchVideosText}` : ""}`;

    const pack = await callJson<SynthesizedChannelPack>({
      instructions,
      input,
      userId: context.userId,
      supabase: context.supabase,
      effort: "high",
      schemaName: "synthesized_niche_channel_and_character",
      schema: SYNTHESIZED_PACK_SCHEMA,
    });

    const finalName = data.customChannelName?.trim() || pack.channel_name;
    const matchedPreset = findVisualStylePreset(pack.dna.recommended_style_preset);
    const dnaPayload = {
      ...pack.dna,
      visual_style: pack.dna.visual_style || matchedPreset?.promptGuide || "",
      default_aspect_ratio: data.aspectRatio ?? pack.dna.default_aspect_ratio ?? "16:9",
      synthesized_from_query: data.nicheQuery,
      benchmark_channels: fetchedBenchmarks.map((b) => ({
        title: b.title,
        url: b.url,
        subscriber_count: b.subscriberCount,
      })),
      youtube_learned_at: new Date().toISOString(),
    };

    const { data: createdChannel, error: chErr } = await context.supabase
      .from("channels")
      .insert({
        user_id: context.userId,
        name: finalName,
        description: pack.channel_description,
        niche: pack.dna.niche,
        dna: dnaPayload as unknown as Json,
      })
      .select()
      .single();
    if (chErr) throw new Error(`Could not create channel: ${chErr.message}`);

    const charData = pack.recommended_character;
    const { data: createdCharacter, error: charErr } = await context.supabase
      .from("characters")
      .insert({
        user_id: context.userId,
        channel_id: createdChannel!.id,
        name: charData.name,
        description: charData.description,
        canonical_prompt: charData.canonical_prompt,
        negative_prompt: charData.negative_prompt,
        spec: charData.spec as unknown as Json,
        is_default: true,
      })
      .select()
      .single();
    if (charErr) throw new Error(`Channel created, but character save failed: ${charErr.message}`);

    return {
      ok: true,
      channel: createdChannel,
      character: createdCharacter,
      pack,
    };
  });

const AUTO_NICHE_DISCOVERY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["niche_name", "search_query", "rationale", "recommended_niche_pack_id"],
  properties: {
    niche_name: { type: "string", minLength: 3, maxLength: 80 },
    search_query: { type: "string", minLength: 3, maxLength: 100 },
    rationale: { type: "string", minLength: 15, maxLength: 300 },
    recommended_niche_pack_id: { type: "string", minLength: 2, maxLength: 60 },
  },
};

export const autoDiscoverNicheAndCreateChannel = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        broadInterest: z.string().trim().max(120).optional(),
        aspectRatio: z.enum(["16:9", "9:16"]).optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const { callJson } = await import("@/lib/ai.server");
    const { isKnownNichePack } = await import("@/lib/research/niche-packs");

    const { data: existingChannels } = await context.supabase
      .from("channels")
      .select("name,niche")
      .eq("user_id", context.userId);
    const existingList = (existingChannels ?? [])
      .map((c) => `${c.name} (${c.niche ?? "general"})`)
      .join(", ");

    const suggestion = await callJson<{
      niche_name: string;
      search_query: string;
      rationale: string;
      recommended_niche_pack_id: string;
    }>({
      instructions: `You are an elite YouTube growth strategist. Pick ONE high-demand, high-RPM, evergreen, faceless-friendly YouTube niche with strong storytelling potential and repeatable series formats.
Avoid duplicating any niches the creator already owns.
Choose a short, high-signal YouTube search query (3-5 words) that surfaces popular channels in this niche.
For recommended_niche_pack_id, prefer one of: "universal", "science_explainer", "history_documentary", "personal_finance", "psychology_self_improvement", "tech_ai_news".`,
      input: `${existingList ? `EXISTING CHANNELS (do not duplicate): ${existingList}\n` : ""}${data.broadInterest ? `OPTIONAL BROAD INTEREST: "${data.broadInterest}"\n` : ""}PREFERRED FORMAT: ${data.aspectRatio ?? "16:9"}`,
      userId: context.userId,
      supabase: context.supabase,
      effort: "medium",
      schemaName: "auto_discovered_niche",
      schema: AUTO_NICHE_DISCOVERY_SCHEMA,
    });

    const apiKey = await resolveYouTubeApiKey(context.supabase, context.userId);
    let discoveredChannels: YouTubeSearchChannelHit[] = [];
    let discoveredVideos: YouTubeSearchVideoHit[] = [];

    if (apiKey) {
      try {
        const [chRes, vidRes] = await Promise.all([
          fetch(
            `https://www.googleapis.com/youtube/v3/search?part=snippet&type=channel&maxResults=20&q=${encodeURIComponent(suggestion.search_query)}&key=${apiKey}`,
          ),
          fetch(
            `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&order=viewCount&maxResults=12&q=${encodeURIComponent(suggestion.search_query)}&key=${apiKey}`,
          ),
        ]);
        if (chRes.ok && vidRes.ok) {
          const chJson = (await chRes.json()) as { items?: any[] };
          const vidJson = (await vidRes.json()) as { items?: any[] };
          const chIds = (chJson.items ?? []).map((i) => i.id?.channelId).filter(Boolean);
          const vIds = (vidJson.items ?? []).map((i) => i.id?.videoId).filter(Boolean);
          const [chDetails, vidDetails] = await Promise.all([
            chIds.length
              ? fetch(
                  `https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&id=${chIds.join(",")}&key=${apiKey}`,
                ).then((r) => (r.ok ? r.json() : { items: [] }))
              : Promise.resolve({ items: [] }),
            fetchVideoDetailsWithApi(vIds, apiKey),
          ]);
          discoveredChannels = ((chDetails as any).items ?? []).map((c: YouTubeChannelData) => ({
            channelId: c.id,
            title: c.snippet.title,
            description: c.snippet.description.slice(0, 220),
            handleUrl: c.snippet.customUrl
              ? `https://www.youtube.com/${c.snippet.customUrl}`
              : `https://www.youtube.com/channel/${c.id}`,
            thumbnailUrl:
              c.snippet.thumbnails?.medium?.url ?? c.snippet.thumbnails?.default?.url ?? null,
            subscriberCount: c.statistics.subscriberCount
              ? `${parseInt(c.statistics.subscriberCount, 10).toLocaleString()} subscribers`
              : "",
            videoCount: c.statistics.videoCount ?? "",
          }));
          discoveredVideos = vidDetails.map((v) => ({
            videoId: v.id,
            title: v.snippet.title,
            channelId: v.snippet.channelId ?? "",
            channelTitle: v.snippet.channelTitle ?? "",
            viewCountText: v.statistics.viewCount
              ? `${parseInt(v.statistics.viewCount, 10).toLocaleString()} views`
              : "",
            publishedTimeText: v.snippet.publishedAt
              ? new Date(v.snippet.publishedAt).toLocaleDateString()
              : "",
            thumbnailUrl:
              v.snippet.thumbnails?.high?.url ?? v.snippet.thumbnails?.medium?.url ?? null,
            descriptionExcerpt: v.snippet.description.slice(0, 180),
          }));
        }
      } catch (err) {
        console.warn("[auto-niche] YouTube Data API search failed, using public search:", err);
      }
    }

    if (discoveredChannels.length === 0) {
      const pub = await publicSearchYouTube(suggestion.search_query);
      discoveredChannels = pub.channels;
      discoveredVideos = pub.videos;
    }

    // Sort by subscriber count descending and pick 8-12 top benchmarks
    const rankedBenchmarks = [...discoveredChannels]
      .sort(
        (a, b) =>
          parseCompactSubscriberCount(b.subscriberCount) -
          parseCompactSubscriberCount(a.subscriberCount),
      )
      .slice(0, 12);

    const fetchedBenchmarks: {
      title: string;
      subscriberCount: string;
      description: string;
      videos: string[];
      url: string;
    }[] = [];

    for (let i = 0; i < rankedBenchmarks.length; i += 4) {
      const batch = rankedBenchmarks.slice(i, i + 4);
      const results = await Promise.all(
        batch.map(async (ch) => {
          try {
            const bundle = await fetchChannelBundle(ch.handleUrl, apiKey);
            return {
              url: ch.handleUrl,
              title: bundle.channelInfo.snippet.title,
              subscriberCount:
                bundle.channelInfo.statistics.subscriberCount || ch.subscriberCount || "0",
              description: bundle.channelInfo.snippet.description.slice(0, 400),
              videos: bundle.videos
                .slice(0, 5)
                .map(
                  (v) =>
                    `"${v.snippet.title}" (${parseInt(v.statistics.viewCount ?? "0", 10).toLocaleString()} views)`,
                ),
            };
          } catch {
            return {
              url: ch.handleUrl,
              title: ch.title,
              subscriberCount: ch.subscriberCount || "0",
              description: ch.description,
              videos: [],
            };
          }
        }),
      );
      fetchedBenchmarks.push(...results);
    }

    const searchVideosText = discoveredVideos
      .slice(0, 12)
      .map(
        (v, i) =>
          `${i + 1}. "${v.title}" by ${v.channelTitle ?? "Creator"} (${v.viewCountText ?? ""})`,
      )
      .join("\n");

    const benchmarkText = fetchedBenchmarks
      .map(
        (b) =>
          `BENCHMARK: ${b.title} (${b.subscriberCount})\nBio: ${b.description}\nTop videos:\n${b.videos.join("\n")}`,
      )
      .join("\n\n");

    const pack = await callJson<SynthesizedChannelPack>({
      instructions: `You are a world-class YouTube strategist, growth analyst, and character art director.
Synthesize the BEST possible original YouTube Channel DNA and recurring Character DNA for this auto-discovered niche.
Choose the strongest visual style preset ID from our studio catalog:
${STYLE_CATALOG_SUMMARY}
Make the Channel DNA concrete, high-retention, and immediately usable across scripts, storyboards, hooks, titles, and Shorts. Make the Character DNA iconic, specific, and visually consistent across AI image generations.`,
      input: `AUTO-DISCOVERED NICHE: "${suggestion.niche_name}"
SEARCH QUERY: "${suggestion.search_query}"
WHY THIS NICHE: ${suggestion.rationale}
PREFERRED FORMAT: ${data.aspectRatio ?? "16:9"}

${benchmarkText ? `BENCHMARK CHANNELS (${fetchedBenchmarks.length}):\n${benchmarkText}\n` : ""}
${searchVideosText ? `TOP PERFORMING VIDEOS:\n${searchVideosText}` : ""}`,
      userId: context.userId,
      supabase: context.supabase,
      effort: "high",
      schemaName: "synthesized_auto_niche_channel_and_character",
      schema: SYNTHESIZED_PACK_SCHEMA,
    });

    const matchedPreset = findVisualStylePreset(pack.dna.recommended_style_preset);
    const nichePackId = isKnownNichePack(suggestion.recommended_niche_pack_id)
      ? suggestion.recommended_niche_pack_id
      : "universal";

    const dnaPayload = {
      ...pack.dna,
      visual_style: pack.dna.visual_style || matchedPreset?.promptGuide || "",
      default_aspect_ratio: data.aspectRatio ?? pack.dna.default_aspect_ratio ?? "16:9",
      synthesized_from_query: suggestion.search_query,
      auto_discovered: true,
      auto_discovery_rationale: suggestion.rationale,
      benchmark_channels: fetchedBenchmarks.map((b) => ({
        title: b.title,
        url: b.url,
        subscriber_count: b.subscriberCount,
      })),
      youtube_learned_at: new Date().toISOString(),
    };

    const { data: createdChannel, error: chErr } = await context.supabase
      .from("channels")
      .insert({
        user_id: context.userId,
        name: pack.channel_name,
        description: pack.channel_description,
        niche: pack.dna.niche || suggestion.niche_name,
        niche_pack_id: nichePackId,
        dna: dnaPayload as unknown as Json,
      })
      .select()
      .single();
    if (chErr) throw new Error(`Could not create auto-discovered channel: ${chErr.message}`);

    const charData = pack.recommended_character;
    const { data: createdCharacter, error: charErr } = await context.supabase
      .from("characters")
      .insert({
        user_id: context.userId,
        channel_id: createdChannel!.id,
        name: charData.name,
        description: charData.description,
        canonical_prompt: charData.canonical_prompt,
        negative_prompt: charData.negative_prompt,
        spec: charData.spec as unknown as Json,
        is_default: true,
      })
      .select()
      .single();
    if (charErr) {
      throw new Error(`Channel created, but character save failed: ${charErr.message}`);
    }

    return {
      ok: true,
      discoveredNiche: suggestion.niche_name,
      searchQuery: suggestion.search_query,
      rationale: suggestion.rationale,
      benchmarkCount: fetchedBenchmarks.length,
      benchmarks: rankedBenchmarks,
      channel: createdChannel,
      character: createdCharacter,
    };
  });

export const generateBestCharacterDna = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        channelId: z.string().uuid(),
        videoTopic: z.string().max(300).optional(),
        stylePresetId: z.string().max(80).optional(),
        saveToChannel: z.boolean().optional(),
        makeDefault: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const { callJson } = await import("@/lib/ai.server");

    const { data: channel, error: chErr } = await context.supabase
      .from("channels")
      .select("id, name, niche, description, dna")
      .eq("id", data.channelId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (chErr) throw new Error(`Could not load channel: ${chErr.message}`);
    if (!channel) throw new Error("Channel not found in your account.");

    const dna = (channel.dna ?? {}) as Record<string, unknown>;
    const preset = findVisualStylePreset(
      data.stylePresetId || (dna["recommended_style_preset"] as string | undefined),
    );

    const instructions = `You are a master character designer for faceless YouTube storytelling and Shorts.
Design the single best recurring Character DNA for this channel${data.videoTopic ? " and specific video topic" : ""}.
Requirements:
- canonical_prompt must specify exact head proportions, facial features, hair/hat, outfit pieces + exact colors, footwear, outline style, shading style, and background/lighting harmony so AI image generators keep the character 100% recognizable across 40+ scenes.
- negative_prompt must explicitly block style drift (e.g., photorealistic/3D if 2D, extra limbs, distorted hands, text/watermarks, costume changes).
- Match the channel's niche, target audience, and visual style.`;

    const input = `CHANNEL: "${channel.name}"
Niche: ${channel.niche ?? "General"}
Description: ${channel.description ?? ""}
Target Audience: ${String(dna["target_audience"] ?? "General YouTube audience")}
Tone: ${Array.isArray(dna["tone"]) ? dna["tone"].join(", ") : ""}
Channel Visual Style: ${String(dna["visual_style"] ?? "")}
${preset ? `Selected Style Preset (${preset.name}): ${preset.promptGuide}` : ""}
${data.videoTopic ? `SPECIFIC VIDEO TOPIC: "${data.videoTopic}"` : ""}`;

    const character = await callJson<RecommendedCharacterDna>({
      instructions,
      input,
      userId: context.userId,
      supabase: context.supabase,
      effort: "medium",
      schemaName: "best_character_dna",
      schema: CHARACTER_SCHEMA,
    });

    if (data.saveToChannel !== false) {
      if (data.makeDefault) {
        await context.supabase
          .from("characters")
          .update({ is_default: false })
          .eq("user_id", context.userId)
          .eq("channel_id", channel.id);
      }

      const { data: inserted, error: insErr } = await context.supabase
        .from("characters")
        .insert({
          user_id: context.userId,
          channel_id: channel.id,
          name: character.name,
          description: character.description,
          canonical_prompt: character.canonical_prompt,
          negative_prompt: character.negative_prompt,
          spec: character.spec as unknown as Json,
          is_default: Boolean(data.makeDefault),
        })
        .select()
        .single();
      if (insErr) throw new Error(`Could not save generated character: ${insErr.message}`);
      return { ok: true, character: inserted, generated: character };
    }

    return { ok: true, character: null, generated: character };
  });

// ─────────────────────────────────────────────────────────────────────────────
// Save YouTube API key to user_settings
// ─────────────────────────────────────────────────────────────────────────────

export const saveYouTubeApiKey = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        apiKey: z.string().min(1),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    const { data: existing, error: readError } = await context.supabase
      .from("user_settings")
      .select("prefs")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (readError) throw new Error(`Could not load existing settings: ${readError.message}`);

    const prefs =
      existing?.prefs && typeof existing.prefs === "object" && !Array.isArray(existing.prefs)
        ? (existing.prefs as Record<string, unknown>)
        : {};

    const { encryptUserSecret } = await import("@/lib/user-secrets.server");
    const merged = { ...prefs, youtube_api_key: encryptUserSecret(data.apiKey.trim()) };

    const { error } = await context.supabase
      .from("user_settings")
      .upsert(
        { user_id: context.userId, prefs: merged as unknown as Json, updated_at: new Date().toISOString() },
        { onConflict: "user_id" },
      );

    if (error) throw new Error(`Could not save YouTube API key: ${error.message}`);
    return { ok: true };
  });
