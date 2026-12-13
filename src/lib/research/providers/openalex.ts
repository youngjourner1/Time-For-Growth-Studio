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

type OpenAlexWork = {
  id?: string;
  doi?: string | null;
  title?: string | null;
  publication_year?: number | null;
  publication_date?: string | null;
  cited_by_count?: number | null;
  abstract_inverted_index?: Record<string, number[]> | null;
  open_access?: {
    oa_url?: string | null;
    is_oa?: boolean | null;
  } | null;
  primary_location?: {
    landing_page_url?: string | null;
    license?: string | null;
    source?: { display_name?: string | null } | null;
  } | null;
  authorships?: Array<{ author?: { display_name?: string | null } | null }> | null;
};

type OpenAlexResponse = {
  results?: OpenAlexWork[];
};

export function reconstructOpenAlexAbstract(
  invertedIndex: Record<string, number[]> | null | undefined,
): string {
  if (!invertedIndex || typeof invertedIndex !== "object") return "";
  const tokens: Array<{ pos: number; word: string }> = [];
  for (const [word, positions] of Object.entries(invertedIndex)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (Number.isInteger(pos) && pos >= 0) {
        tokens.push({ pos, word });
      }
    }
  }
  tokens.sort((a, b) => a.pos - b.pos);
  return tokens
    .map((t) => t.word)
    .join(" ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .trim();
}

export class OpenAlexResearchProvider implements ResearchProviderAdapter {
  readonly id = "openalex";
  private readonly fetcher: typeof fetch;

  constructor(fetcher: typeof fetch = fetch) {
    this.fetcher = fetcher;
  }

  async search(input: ResearchQuery): Promise<ResearchSource[]> {
    const query = input.query.trim();
    if (!query || query.length > 200) {
      throw new Error("OpenAlex query must be 1-200 characters.");
    }
    const limit = Math.max(1, Math.min(MAX_LIMIT, Math.floor(input.limit)));
    const url = new URL("https://api.openalex.org/works");
    url.searchParams.set("search", query);
    url.searchParams.set("filter", "has_abstract:true");
    url.searchParams.set("sort", "relevance_score:desc");
    url.searchParams.set("per-page", String(limit));

    const response = await this.fetcher(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "TimeForGrowthStudio/1.0 (+https://timeforgrowth.local)",
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (response.status === 429) throw new Error("research_provider_rate_limited");
    if (!response.ok) throw new Error(`research_provider_http_${response.status}`);

    const payload = (await response.json()) as OpenAlexResponse;
    const works = Array.isArray(payload.results) ? payload.results : [];
    const retrievedAt = new Date().toISOString();
    const sources: ResearchSource[] = [];

    for (const work of works) {
      const title = work.title?.trim();
      const abstract = reconstructOpenAlexAbstract(work.abstract_inverted_index);
      if (!title || abstract.length < 40) continue;

      const canonicalUrl =
        work.doi?.trim() ||
        work.primary_location?.landing_page_url?.trim() ||
        work.open_access?.oa_url?.trim() ||
        work.id?.trim();
      if (!canonicalUrl || !canonicalUrl.startsWith("https://")) continue;

      const authors = (work.authorships ?? [])
        .map((a) => a.author?.display_name?.trim())
        .filter((name): name is string => Boolean(name))
        .slice(0, 4);
      const publisher =
        work.primary_location?.source?.display_name?.trim() || "OpenAlex Scholarly Index";
      const publishedAt = work.publication_date
        ? new Date(work.publication_date).toISOString()
        : work.publication_year
          ? `${work.publication_year}-01-01T00:00:00.000Z`
          : null;
      const citedNote =
        typeof work.cited_by_count === "number" ? `Citations: ${work.cited_by_count}. ` : "";
      const header = `${title}${work.publication_year ? ` (${work.publication_year})` : ""}. Published in ${publisher}. ${citedNote}`;
      const text = `${header}\n\n${abstract}`.trim().slice(0, 20_000);

      sources.push({
        provider: this.id,
        providerId: work.id || canonicalUrl,
        sourceUrl: canonicalUrl,
        canonicalUrl,
        title,
        publisher,
        author: authors.length ? authors.join(", ") : null,
        publishedAt,
        retrievedAt,
        licenseName: work.primary_location?.license ?? (work.open_access?.is_oa ? "Open Access" : null),
        licenseUrl: null,
        attributionRequired: true,
        sourceCategory: "academic",
        text,
        parserVersion: "openalex-v1",
      });
    }
    return sources;
  }

  async fetch(input: { providerIds: string[]; language: string }): Promise<ResearchFetchedPage[]> {
    return input.providerIds.map((id) => ({
      providerId: id,
      title: id,
      sourceUrl: id,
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
      publisher: "OpenAlex Scholarly Index",
      author: null,
      publishedAt: result.publishedAt ?? null,
      retrievedAt: new Date().toISOString(),
      licenseName: null,
      licenseUrl: null,
      attributionRequired: true,
      sourceCategory: "academic",
      text: page.extract,
      parserVersion: "openalex-v1",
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
      publisher: "OpenAlex Scholarly Index",
      author: null,
      publishedAt: null,
      licenseName: null,
      licenseUrl: null,
      attributionRequired: true,
    };
  }

  classifyFailure(error: unknown): ResearchProviderFailure {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("rate_limited") || message.includes("429")) return "rate_limited";
    if (message.includes("invalid")) return "invalid_response";
    return "unavailable";
  }
}
