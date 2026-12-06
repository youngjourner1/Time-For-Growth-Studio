import { createHash } from "node:crypto";
import type {
  ResearchProviderAdapter,
  ResearchProviderFailure,
  ResearchFetchedPage,
  ResearchQuery,
  ResearchSearchResult,
  ResearchSnapshot,
  ResearchSource,
} from "./types";

const MAX_QUERY_LENGTH = 200;
const MAX_LIMIT = 5;
const MAX_ARTICLE_TEXT_LENGTH = 20_000;
const REQUEST_TIMEOUT_MS = 12_000;
const CC_BY_SA_URL = "https://creativecommons.org/licenses/by-sa/4.0/";

type MediaWikiSearchResponse = {
  query?: {
    search?: Array<{
      pageid?: number;
      title?: string;
      timestamp?: string;
      snippet?: string;
    }>;
  };
  error?: { code?: string; info?: string };
};

type MediaWikiPageResponse = {
  query?: {
    pages?: Array<{
      pageid?: number;
      title?: string;
      fullurl?: string;
      extract?: string;
      touched?: string;
    }>;
  };
  error?: { code?: string; info?: string };
};

function validateLanguage(language: string): string {
  if (!/^[a-z]{2,3}(?:-[a-z]{2})?$/i.test(language)) {
    throw new Error("Research language must be a valid Wikimedia language code.");
  }
  return language.toLowerCase();
}

export function canonicalizeWikipediaUrl(value: string): string {
  const parsed = new URL(value);
  if (
    parsed.protocol !== "https:" ||
    !/^[a-z0-9-]+\.wikipedia\.org$/i.test(parsed.hostname) ||
    !parsed.pathname.startsWith("/wiki/")
  ) {
    throw new Error("Research provider returned a URL outside Wikimedia Wikipedia.");
  }
  const title = decodeURIComponent(parsed.pathname.slice("/wiki/".length))
    .replace(/_/g, " ")
    .trim()
    .replace(/\s+/g, "_");
  if (!title || title.includes("..")) {
    throw new Error("Research provider returned an invalid Wikipedia article URL.");
  }
  return `https://${parsed.hostname.toLowerCase()}/wiki/${encodeURIComponent(title).replace(/%20/g, "_")}`;
}

function normalizeText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_ARTICLE_TEXT_LENGTH);
}

function validPageId(value: string): boolean {
  return /^\d+$/.test(value) && Number.isSafeInteger(Number(value));
}

export function validateUserAgent(value: string | undefined): string {
  const userAgent = value?.trim() ?? "";
  const hasContact = /https?:\/\/\S+|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/i.test(userAgent);
  if (!userAgent || userAgent.length > 512 || /[\r\n]/.test(userAgent) || !hasContact) {
    throw new Error(
      "Configure WIKIMEDIA_USER_AGENT with an application name/version and an operator contact URL or email.",
    );
  }
  return userAgent;
}

async function fetchJson<T>(url: URL, fetcher: typeof fetch, userAgent: string): Promise<T> {
  const response = await fetcher(url, {
    headers: { "User-Agent": userAgent, Accept: "application/json" },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (response.status === 429) throw new Error("research_provider_rate_limited");
  if (!response.ok) throw new Error(`research_provider_http_${response.status}`);
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    throw new Error("research_provider_invalid_response");
  }
  return (await response.json()) as T;
}

export class MediaWikiResearchProvider implements ResearchProviderAdapter {
  readonly id = "mediawiki";
  private readonly fetcher: typeof fetch;
  private readonly userAgent: string;

  constructor(
    fetcher: typeof fetch = fetch,
    userAgent: string | undefined = process.env["WIKIMEDIA_USER_AGENT"],
  ) {
    this.fetcher = fetcher;
    this.userAgent = validateUserAgent(userAgent);
  }

  async search(input: ResearchQuery): Promise<ResearchSource[]> {
    const query = input.query.trim();
    if (!query || query.length > MAX_QUERY_LENGTH) {
      throw new Error(`Research query must be 1-${MAX_QUERY_LENGTH} characters.`);
    }
    const language = validateLanguage(input.language);
    const limit = Math.max(1, Math.min(MAX_LIMIT, Math.floor(input.limit)));
    const api = new URL(`https://${language}.wikipedia.org/w/api.php`);
    api.search = new URLSearchParams({
      action: "query",
      list: "search",
      srsearch: query,
      srnamespace: "0",
      srlimit: String(limit),
      format: "json",
      formatversion: "2",
    }).toString();
    const search = await fetchJson<MediaWikiSearchResponse>(api, this.fetcher, this.userAgent);
    if (search.error) throw new Error(search.error.code ?? "research_provider_invalid_response");
    const results = search.query?.search ?? [];
    if (!results.length) return [];
    const searchResults = results
      .filter(
        (item): item is typeof item & { pageid: number; title: string } =>
          Number.isSafeInteger(item.pageid) && typeof item.title === "string",
      )
      .map((item) => ({
        providerId: String(item.pageid),
        title: item.title,
        ...(typeof item.snippet === "string" ? { snippet: item.snippet } : {}),
      }));
    const fetchedPages = await this.fetch({
      providerIds: searchResults.map((item) => item.providerId),
      language,
    });
    const pageById = new Map(fetchedPages.map((page) => [page.providerId, page]));
    const retrievedAt = new Date().toISOString();
    const sources: ResearchSource[] = [];
    for (const result of searchResults) {
      const page = pageById.get(result.providerId);
      if (!page) continue;
      const source = this.normalize(result, page, language);
      if (source.text) sources.push({ ...source, retrievedAt });
    }
    const unique = new Map(sources.map((source) => [source.canonicalUrl, source]));
    return [...unique.values()];
  }

  async fetch(input: { providerIds: string[]; language: string }): Promise<ResearchFetchedPage[]> {
    const language = validateLanguage(input.language);
    const providerIds = [...new Set(input.providerIds)];
    if (providerIds.some((id) => !validPageId(id))) {
      throw new Error("Research provider returned an invalid Wikimedia page ID.");
    }
    if (!providerIds.length) return [];
    const pages = new URL(`https://${language}.wikipedia.org/w/api.php`);
    pages.search = new URLSearchParams({
      action: "query",
      prop: "extracts|info",
      exintro: "0",
      explaintext: "1",
      exsectionformat: "plain",
      exchars: String(MAX_ARTICLE_TEXT_LENGTH),
      inprop: "url",
      pageids: providerIds.join("|"),
      format: "json",
      formatversion: "2",
    }).toString();
    const pageData = await fetchJson<MediaWikiPageResponse>(pages, this.fetcher, this.userAgent);
    if (pageData.error)
      throw new Error(pageData.error.code ?? "research_provider_invalid_response");
    return (pageData.query?.pages ?? [])
      .filter(
        (
          page,
        ): page is typeof page & {
          pageid: number;
          title: string;
          fullurl: string;
          extract: string;
        } =>
          Number.isSafeInteger(page.pageid) &&
          typeof page.title === "string" &&
          typeof page.fullurl === "string" &&
          typeof page.extract === "string",
      )
      .map((page) => ({
        providerId: String(page.pageid),
        title: page.title,
        sourceUrl: page.fullurl,
        extract: page.extract,
        touched: page.touched ?? null,
      }));
  }

  normalize(
    result: ResearchSearchResult,
    page: ResearchFetchedPage,
    language: string,
  ): ResearchSource {
    if (result.providerId !== page.providerId) {
      throw new Error("Research search result does not match the fetched Wikimedia page.");
    }
    const canonicalUrl = canonicalizeWikipediaUrl(page.sourceUrl);
    return {
      provider: this.id,
      providerId: page.providerId,
      sourceUrl: page.sourceUrl,
      canonicalUrl,
      ...this.extractMetadata(page),
      retrievedAt: new Date().toISOString(),
      providerUpdatedAt: page.touched ?? null,
      sourceCategory: "reputable_reference",
      text: normalizeText(page.extract),
      parserVersion: `mediawiki-api-v1-${language}`,
    };
  }

  captureSnapshot(source: ResearchSource): ResearchSnapshot {
    return {
      checksumSha256: createHash("sha256").update(source.text, "utf8").digest("hex"),
      mimeType: "text/plain",
      normalizedText: source.text,
      parserVersion: source.parserVersion,
      sourceUrl: source.sourceUrl,
      finalUrl: source.sourceUrl,
      rawMetadata: {
        provider: source.provider,
        providerId: source.providerId,
        title: source.title,
        providerUpdatedAt: source.providerUpdatedAt ?? "",
      },
    };
  }

  extractMetadata(page: ResearchFetchedPage) {
    return {
      title: page.title,
      publisher: "Wikipedia contributors",
      author: null,
      publishedAt: null,
      licenseName: "Creative Commons Attribution-ShareAlike 4.0",
      licenseUrl: CC_BY_SA_URL,
      attributionRequired: true,
    } as const;
  }

  classifyFailure(error: unknown): ResearchProviderFailure {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("rate_limited") || message.includes("http_429")) return "rate_limited";
    if (message.includes("unsupported_language")) return "unsupported_language";
    if (message.includes("not_found") || message.includes("missing")) return "not_found";
    if (message.includes("invalid_response")) return "invalid_response";
    return "unavailable";
  }
}
