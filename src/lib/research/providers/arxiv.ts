import { createHash } from "node:crypto";
import type {
  ResearchFetchedPage,
  ResearchProviderAdapter,
  ResearchProviderFailure,
  ResearchQuery,
  ResearchSearchResult,
  ResearchSnapshot,
  ResearchSource,
} from "./types.ts";

const REQUEST_TIMEOUT_MS = 12_000;
const MAX_LIMIT = 5;

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function readTag(block: string, tag: string): string | null {
  const match = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i").exec(block);
  return match?.[1] ? decodeXmlEntities(match[1]) : null;
}

export function parseArxivFeedXml(xml: string, retrievedAt = new Date().toISOString()): ResearchSource[] {
  const entries = xml.match(/<entry>[\s\S]*?<\/entry>/gi) ?? [];
  const sources: ResearchSource[] = [];

  for (const entry of entries) {
    const rawId = readTag(entry, "id");
    const title = readTag(entry, "title");
    const summary = readTag(entry, "summary");
    if (!rawId || !title || !summary || summary.length < 40) continue;

    const canonicalUrl = rawId.replace(/^http:\/\//i, "https://").replace(/v\d+$/, "");
    if (!canonicalUrl.startsWith("https://arxiv.org/")) continue;

    const authors = [...entry.matchAll(/<author>\s*<name>([\s\S]*?)<\/name>/gi)]
      .map((m) => decodeXmlEntities(m[1] ?? ""))
      .filter(Boolean)
      .slice(0, 5);
    const published = readTag(entry, "published");
    const publishedAt = published && Number.isFinite(Date.parse(published))
      ? new Date(published).toISOString()
      : null;

    const text = `${title}${publishedAt ? ` (${publishedAt.slice(0, 10)})` : ""}. Authors: ${authors.join(", ") || "arXiv contributors"}.\n\n${summary}`.slice(
      0,
      20_000,
    );

    sources.push({
      provider: "arxiv",
      providerId: canonicalUrl.split("/").pop() || canonicalUrl,
      sourceUrl: canonicalUrl,
      canonicalUrl,
      title,
      publisher: "arXiv",
      author: authors.length ? authors.join(", ") : null,
      publishedAt,
      retrievedAt,
      licenseName: "arXiv.org non-exclusive license",
      licenseUrl: "https://arxiv.org/licenses/nonexclusive-distrib/1.0/license.html",
      attributionRequired: true,
      sourceCategory: "academic",
      text,
      parserVersion: "arxiv-atom-v1",
    });
  }
  return sources;
}

export class ArxivResearchProvider implements ResearchProviderAdapter {
  readonly id = "arxiv";
  private readonly fetcher: typeof fetch;

  constructor(fetcher: typeof fetch = fetch) {
    this.fetcher = fetcher;
  }

  async search(input: ResearchQuery): Promise<ResearchSource[]> {
    const query = input.query.trim();
    if (!query || query.length > 200) {
      throw new Error("arXiv query must be 1-200 characters.");
    }
    const limit = Math.max(1, Math.min(MAX_LIMIT, Math.floor(input.limit)));
    const url = new URL("https://export.arxiv.org/api/query");
    url.searchParams.set("search_query", `all:${query}`);
    url.searchParams.set("start", "0");
    url.searchParams.set("max_results", String(limit));

    const response = await this.fetcher(url, {
      headers: {
        Accept: "application/atom+xml, application/xml, text/xml",
        "User-Agent": "TimeForGrowthStudio/1.0 (+https://timeforgrowth.local)",
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (response.status === 429) throw new Error("research_provider_rate_limited");
    if (!response.ok) throw new Error(`research_provider_http_${response.status}`);

    const xml = await response.text();
    return parseArxivFeedXml(xml);
  }

  async fetch(input: { providerIds: string[]; language: string }): Promise<ResearchFetchedPage[]> {
    return input.providerIds.map((id) => ({
      providerId: id,
      title: id,
      sourceUrl: `https://arxiv.org/abs/${id}`,
      extract: "",
    }));
  }

  normalize(
    result: ResearchSearchResult,
    page: ResearchFetchedPage,
    _language: string,
  ): ResearchSource {
    return {
      provider: this.id,
      providerId: result.providerId,
      sourceUrl: page.sourceUrl,
      canonicalUrl: page.sourceUrl,
      title: page.title,
      publisher: "arXiv",
      author: null,
      publishedAt: result.publishedAt ?? null,
      retrievedAt: new Date().toISOString(),
      licenseName: "arXiv.org non-exclusive license",
      licenseUrl: "https://arxiv.org/licenses/nonexclusive-distrib/1.0/license.html",
      attributionRequired: true,
      sourceCategory: "academic",
      text: page.extract,
      parserVersion: "arxiv-atom-v1",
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
      },
    };
  }

  extractMetadata(page: ResearchFetchedPage) {
    return {
      title: page.title,
      publisher: "arXiv",
      author: null,
      publishedAt: null,
      licenseName: "arXiv.org non-exclusive license",
      licenseUrl: "https://arxiv.org/licenses/nonexclusive-distrib/1.0/license.html",
      attributionRequired: true,
    };
  }

  classifyFailure(error: unknown): ResearchProviderFailure {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("rate_limited") || message.includes("429")) return "rate_limited";
    return "unavailable";
  }
}
