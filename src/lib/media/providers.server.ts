import { validateUserAgent } from "@/lib/research/providers/mediawiki";
import {
  parseOpenverseMediaResults,
  parsePexelsMediaResults,
  parseWikimediaCommonsMediaResults,
  rankMediaCandidates,
  type MediaCandidate,
  type MediaProvider,
} from "./providers";

const REQUEST_TIMEOUT_MS = 12_000;

async function responseJson(url: URL, provider: string, headers?: HeadersInit): Promise<unknown> {
  const response = await fetch(url, {
    headers: { Accept: "application/json", ...Object.fromEntries(new Headers(headers)) },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`${provider} media search failed with HTTP ${response.status}.`);
  }
  try {
    return await response.json();
  } catch {
    throw new Error(`${provider} returned invalid JSON.`);
  }
}

export async function searchMediaCandidates(
  provider: MediaProvider,
  query: string,
  limit = 20,
): Promise<MediaCandidate[]> {
  const normalizedQuery = query.trim();
  if (!normalizedQuery || normalizedQuery.length > 200) {
    throw new Error("Enter a media search query between 1 and 200 characters.");
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 30) {
    throw new Error("Media search limit must be between 1 and 30.");
  }

  if (provider === "openverse") {
    const url = new URL("https://api.openverse.org/v1/images/");
    url.searchParams.set("q", normalizedQuery);
    url.searchParams.set("page_size", String(limit));
    url.searchParams.set("format", "json");
    const payload = await responseJson(url, "Openverse");
    return rankMediaCandidates(parseOpenverseMediaResults(payload));
  }

  if (provider === "wikimedia_commons") {
    const userAgent = validateUserAgent(process.env["WIKIMEDIA_USER_AGENT"]);
    const url = new URL("https://commons.wikimedia.org/w/api.php");
    url.searchParams.set("action", "query");
    url.searchParams.set("generator", "search");
    url.searchParams.set("gsrsearch", normalizedQuery);
    url.searchParams.set("gsrnamespace", "6");
    url.searchParams.set("gsrlimit", String(limit));
    url.searchParams.set("prop", "imageinfo");
    url.searchParams.set("iiprop", "url|extmetadata");
    url.searchParams.set("iiurlwidth", "1280");
    url.searchParams.set("format", "json");
    url.searchParams.set("formatversion", "2");
    const payload = await responseJson(url, "Wikimedia Commons", { "User-Agent": userAgent });
    return rankMediaCandidates(parseWikimediaCommonsMediaResults(payload));
  }

  if (provider === "pexels" || provider === "pexels_video") {
    const pexelsKey = process.env["PEXELS_API_KEY"]?.trim();
    if (!pexelsKey) {
      throw new Error(
        "Configure PEXELS_API_KEY in your server environment to search Pexels photos and B-roll videos.",
      );
    }
    const isVideo = provider === "pexels_video";
    const url = new URL(
      isVideo ? "https://api.pexels.com/videos/search" : "https://api.pexels.com/v1/search",
    );
    url.searchParams.set("query", normalizedQuery);
    url.searchParams.set("per_page", String(limit));
    const payload = await responseJson(url, "Pexels", { Authorization: pexelsKey });
    return rankMediaCandidates(parsePexelsMediaResults(payload, isVideo ? "video" : "image"));
  }

  throw new Error(`Unsupported media provider: ${String(provider)}`);
}
