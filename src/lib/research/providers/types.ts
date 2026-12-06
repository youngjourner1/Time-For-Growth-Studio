export type ResearchQuery = {
  query: string;
  language: string;
  limit: number;
};

export type ResearchSource = {
  provider: string;
  providerId: string;
  sourceUrl: string;
  canonicalUrl: string;
  title: string;
  publisher: string;
  author: string | null;
  publishedAt: string | null;
  providerUpdatedAt?: string | null;
  retrievedAt: string;
  licenseName: string | null;
  licenseUrl: string | null;
  attributionRequired: boolean;
  sourceCategory: string;
  text: string;
  parserVersion: string;
};

export type ResearchSearchResult = {
  providerId: string;
  title: string;
  snippet?: string;
  publishedAt?: string | null;
};

export type ResearchFetchedPage = {
  providerId: string;
  title: string;
  sourceUrl: string;
  extract: string;
  touched?: string | null;
};

export type ResearchSnapshot = {
  checksumSha256: string;
  mimeType: string;
  normalizedText: string;
  parserVersion: string;
  sourceUrl: string;
  finalUrl: string;
  rawMetadata: Record<string, string>;
};

export type ResearchSourceMetadata = Pick<
  ResearchSource,
  | "title"
  | "publisher"
  | "author"
  | "publishedAt"
  | "licenseName"
  | "licenseUrl"
  | "attributionRequired"
>;

export type ResearchProviderFailure =
  "rate_limited" | "unavailable" | "invalid_response" | "not_found" | "unsupported_language";

export interface ResearchProviderAdapter {
  readonly id: string;
  search(input: ResearchQuery): Promise<ResearchSource[]>;
  fetch(input: { providerIds: string[]; language: string }): Promise<ResearchFetchedPage[]>;
  normalize(
    result: ResearchSearchResult,
    page: ResearchFetchedPage,
    language: string,
  ): ResearchSource;
  captureSnapshot(source: ResearchSource): ResearchSnapshot;
  extractMetadata(page: ResearchFetchedPage): ResearchSourceMetadata;
  classifyFailure(error: unknown): ResearchProviderFailure;
}
