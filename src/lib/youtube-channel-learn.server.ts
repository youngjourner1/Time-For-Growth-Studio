/**
 * YouTube Channel DNA Learning
 *
 * Fetches a YouTube channel's public metadata + top videos via the
 * YouTube Data API v3, then uses the AI pipeline to extract DNA fields
 * (niche, target_audience, content_pillars, tone, storytelling_style,
 * content_rules, banned_topics) and saves them to the channels table.
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Json } from "@/integrations/supabase/types";

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

interface YouTubeChannelSnippet {
  title: string;
  description: string;
  customUrl?: string;
  thumbnails?: { default?: { url: string } };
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

export interface LearnedDna {
  niche: string;
  target_audience: string;
  content_pillars: string[];
  tone: string[];
  storytelling_style: string;
  content_rules: string[];
  banned_topics: string[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

/** Resolve a YouTube channel handle/URL/ID → canonical channel ID */
async function resolveChannelId(input: string, apiKey: string): Promise<string> {
  const trimmed = input.trim();

  // Already a channel ID (UCxxxxxxxxxx or similar)
  const idMatch = trimmed.match(/(?:^|channel\/)([UC][a-zA-Z0-9_-]{20,})/);
  if (idMatch && idMatch[1]) return idMatch[1];

  // @handle format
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
    "Could not parse the YouTube channel URL. Try the full URL like https://youtube.com/@channelname or https://youtube.com/channel/UCxxxxxxx",
  );
}

/** Fetch channel metadata */
async function fetchChannelData(channelId: string, apiKey: string): Promise<YouTubeChannelData> {
  const url = `https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics,brandingSettings&id=${channelId}&key=${apiKey}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`YouTube API error fetching channel: ${res.status}`);
  const data = (await res.json()) as { items?: YouTubeChannelData[] };
  if (!data.items?.[0]) throw new Error("No channel found with that ID.");
  return data.items[0];
}

/** Fetch the channel's upload playlist ID */
async function fetchUploadsPlaylistId(channelId: string, apiKey: string): Promise<string> {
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

/** Fetch up to `max` video IDs from the uploads playlist */
async function fetchRecentVideoIds(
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

/** Fetch video details for a list of video IDs */
async function fetchVideoDetails(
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

/** Use AI to extract DNA from the aggregated channel data */
async function extractDnaWithAi(
  channelInfo: YouTubeChannelData,
  topVideos: YouTubeVideoData[],
  userId: string,
  supabase: any,
): Promise<LearnedDna> {
  const { callJson } = await import("@/lib/ai.server");

  const videoSummaries = topVideos.slice(0, 15).map((v, i) => {
    const views = parseInt(v.statistics.viewCount ?? "0", 10).toLocaleString();
    const likes = parseInt(v.statistics.likeCount ?? "0", 10).toLocaleString();
    return `${i + 1}. "${v.snippet.title}" (${views} views, ${likes} likes)\n   Description excerpt: ${v.snippet.description.slice(0, 300)}\n   Tags: ${(v.snippet.tags ?? []).slice(0, 10).join(", ")}`;
  });

  const channelKeywords =
    channelInfo.brandingSettings?.channel?.keywords ?? "";
  const subscribers = parseInt(
    channelInfo.statistics.subscriberCount ?? "0",
    10,
  ).toLocaleString();
  const totalViews = parseInt(
    channelInfo.statistics.viewCount ?? "0",
    10,
  ).toLocaleString();

  const instructions = `You are a world-class YouTube content strategist and audience analyst. Analyze the provided YouTube channel data and top videos, then extract its complete channel DNA and content niche so our AI generation system can produce new videos matching their voice, tone, audience, and style.`;

  const input = `CHANNEL: "${channelInfo.snippet.title}"
Description: ${channelInfo.snippet.description.slice(0, 1000)}
Keywords: ${channelKeywords}
Subscribers: ${subscribers}
Total Views: ${totalViews}
Country: ${channelInfo.snippet.country ?? "unknown"}

TOP VIDEOS (most viewed & recent):
${videoSummaries.join("\n\n")}`;

  const result = await callJson<LearnedDna>({
    instructions,
    input,
    userId,
    supabase,
    effort: "high",
    schema: {
      type: "object",
      properties: {
        niche: { type: "string" },
        target_audience: { type: "string" },
        content_pillars: { type: "array", items: { type: "string" } },
        tone: { type: "array", items: { type: "string" } },
        storytelling_style: { type: "string" },
        content_rules: { type: "array", items: { type: "string" } },
        banned_topics: { type: "array", items: { type: "string" } },
      },
      required: [
        "niche",
        "target_audience",
        "content_pillars",
        "tone",
        "storytelling_style",
        "content_rules",
        "banned_topics",
      ],
    },
  });

  return result;
}

// ─────────────────────────────────────────────────────────────────────────────
// Server Function: Learn Channel DNA from YouTube
// ─────────────────────────────────────────────────────────────────────────────

export const learnFromYouTubeChannel = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        channelDbId: z.string().uuid(),
        youtubeUrl: z.string().min(1),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    // ── 1. Get YouTube API key ────────────────────────────────────────────────
    let resolvedApiKey =
      process.env["YOUTUBE_API_KEY"] ??
      process.env["VITE_YOUTUBE_API_KEY"] ??
      "";

    // Also try user's custom settings stored in settings
    if (!resolvedApiKey.trim()) {
      const { data: settings } = await context.supabase
        .from("user_settings")
        .select("prefs")
        .eq("user_id", context.userId)
        .maybeSingle();
      const prefs =
        settings?.prefs && typeof settings.prefs === "object" && !Array.isArray(settings.prefs)
          ? (settings.prefs as Record<string, unknown>)
          : {};
      resolvedApiKey = (prefs["youtube_api_key"] as string | undefined) ?? "";
    }

    if (!resolvedApiKey.trim()) {
      throw new Error(
        "No YouTube API key configured. Please enter a YouTube API key in the DNA panel or set YOUTUBE_API_KEY.",
      );
    }

    // ── 2. Verify channel belongs to user ────────────────────────────────────
    const { data: channel, error: chErr } = await context.supabase
      .from("channels")
      .select("id, name, niche, dna, user_id")
      .eq("id", data.channelDbId)
      .eq("user_id", context.userId)
      .maybeSingle();

    if (chErr) throw new Error(`Could not load channel: ${chErr.message}`);
    if (!channel) throw new Error("Channel not found or you do not own it.");

    // ── 3. Resolve YouTube channel ID ─────────────────────────────────────────
    const ytChannelId = await resolveChannelId(data.youtubeUrl, resolvedApiKey);

    // ── 4. Fetch channel data & videos ────────────────────────────────────────
    const [channelInfo, uploadsPlaylistId] = await Promise.all([
      fetchChannelData(ytChannelId, resolvedApiKey),
      fetchUploadsPlaylistId(ytChannelId, resolvedApiKey),
    ]);

    const videoIds = await fetchRecentVideoIds(uploadsPlaylistId, resolvedApiKey, 25);
    const videos = await fetchVideoDetails(videoIds, resolvedApiKey);

    // Sort videos by views (highest first) so AI sees the best-performing content
    videos.sort(
      (a, b) =>
        parseInt(b.statistics.viewCount ?? "0", 10) -
        parseInt(a.statistics.viewCount ?? "0", 10),
    );

    // ── 5. Extract DNA with AI ────────────────────────────────────────────────
    const learnedDna = await extractDnaWithAi(
      channelInfo,
      videos,
      context.userId,
      context.supabase,
    );

    // ── 6. Save to DB inside channel dna JSON ─────────────────────────────────
    const existingDna =
      channel.dna && typeof channel.dna === "object" && !Array.isArray(channel.dna)
        ? (channel.dna as Record<string, unknown>)
        : {};

    const mergedDna = {
      ...existingDna,
      ...learnedDna,
      youtube_channel_title: channelInfo.snippet.title,
      youtube_channel_id: ytChannelId,
      youtube_channel_url: data.youtubeUrl,
      youtube_subscriber_count: channelInfo.statistics.subscriberCount ?? "0",
      youtube_learned_at: new Date().toISOString(),
    };

    const { error: updateErr } = await context.supabase
      .from("channels")
      .update({
        dna: mergedDna as unknown as Json,
        niche: learnedDna.niche || channel.niche,
      })
      .eq("id", data.channelDbId)
      .eq("user_id", context.userId);

    if (updateErr) throw new Error(`Could not save learned DNA: ${updateErr.message}`);

    // ── 7. Return summary ─────────────────────────────────────────────────────
    return {
      ok: true,
      channelName: channelInfo.snippet.title,
      youtubeChannelId: ytChannelId,
      subscriberCount: channelInfo.statistics.subscriberCount ?? "0",
      videoCount: videos.length,
      learnedDna,
    };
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
    // Load existing prefs
    const { data: existing } = await context.supabase
      .from("user_settings")
      .select("prefs")
      .eq("user_id", context.userId)
      .maybeSingle();

    const prefs =
      existing?.prefs && typeof existing.prefs === "object" && !Array.isArray(existing.prefs)
        ? (existing.prefs as Record<string, unknown>)
        : {};

    const merged = { ...prefs, youtube_api_key: data.apiKey.trim() };

    const { error } = await context.supabase
      .from("user_settings")
      .upsert({ user_id: context.userId, prefs: merged }, { onConflict: "user_id" });

    if (error) throw new Error(`Could not save YouTube API key: ${error.message}`);
    return { ok: true };
  });
