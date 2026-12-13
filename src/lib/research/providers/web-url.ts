import { createHash } from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";
import type {
  ResearchFetchedPage,
  ResearchProviderAdapter,
  ResearchProviderFailure,
  ResearchQuery,
  ResearchSearchResult,
  ResearchSnapshot,
  ResearchSource,
} from "./types.ts";

const MAX_TEXT_LENGTH = 20_000;
const MAX_HTML_BYTES = 2 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 12_000;
const MAX_REDIRECTS = 3;

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast / reserved
  return false;
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (net.isIPv4(normalized)) return isPrivateIpv4(normalized);
  if (!net.isIPv6(normalized)) return true;
  if (normalized === "::" || normalized === "::1") return true;
  if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true; // ULA fc00::/7
  if (/^fe[89ab]/.test(normalized)) return true; // link-local fe80::/10
  if (normalized.startsWith("::ffff:")) {
    const v4 = normalized.slice("::ffff:".length);
    return isPrivateIpv4(v4);
  }
  return false;
}

export async function assertSafePublicHttpsUrl(
  rawUrl: string,
  lookup: (hostname: string) => Promise<Array<{ address: string }>> = (hostname) =>
    dns.lookup(hostname, { all: true }),
): Promise<URL> {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== "https:") {
    throw new Error("Only HTTPS URLs are allowed for remote fetching.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("URLs with embedded credentials are not allowed.");
  }
  if (parsed.port && parsed.port !== "443") {
    throw new Error("Non-standard HTTPS ports are not allowed.");
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    throw new Error("Private or local hostnames are not allowed.");
  }
  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error("Private or reserved IP addresses are not allowed.");
    }
    return parsed;
  }

  const records = await lookup(host);
  if (!records.length || records.some((r) => isPrivateOrReservedIp(r.address))) {
    throw new Error("Target host resolves to a private or unavailable address.");
  }
  return parsed;
}

export async function safeFetchPublicHttps(
  rawUrl: string,
  options: {
    fetcher?: typeof fetch;
    lookup?: (hostname: string) => Promise<Array<{ address: string }>>;
    headers?: HeadersInit;
    maxBytes?: number;
    timeoutMs?: number;
  } = {},
): Promise<{ response: Response; finalUrl: string; bytes: Uint8Array }> {
  const fetcher = options.fetcher ?? fetch;
  const maxBytes = options.maxBytes ?? MAX_HTML_BYTES;
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  let currentUrl = (await assertSafePublicHttpsUrl(rawUrl, options.lookup)).toString();

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const response = await fetcher(currentUrl, {
      headers: {
        "User-Agent": "TimeForGrowthStudio/1.0 (+https://timeforgrowth.local)",
        ...Object.fromEntries(new Headers(options.headers)),
      },
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location || hop === MAX_REDIRECTS) {
        throw new Error("Too many or invalid redirects while fetching source URL.");
      }
      const nextUrl = new URL(location, currentUrl).toString();
      currentUrl = (await assertSafePublicHttpsUrl(nextUrl, options.lookup)).toString();
      continue;
    }

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} while fetching ${currentUrl}`);
    }

    const contentLength = response.headers.get("content-length");
    if (contentLength && Number(contentLength) > maxBytes) {
      throw new Error(`Remote file exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB size limit.`);
    }

    const reader = response.body?.getReader();
    if (!reader) {
      return { response, finalUrl: currentUrl, bytes: new Uint8Array(0) };
    }
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new Error(`Remote file exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB size limit.`);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }

    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { response, finalUrl: currentUrl, bytes };
  }

  throw new Error("Could not resolve public HTTPS URL.");
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) && n > 0 && n < 0x10ffff ? String.fromCodePoint(n) : " ";
    });
}

export function extractReadableTextFromHtml(html: string): { title: string | null; text: string } {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = titleMatch?.[1] ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, " ").trim()) : null;

  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|blockquote)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");

  const text = decodeHtmlEntities(stripped)
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_TEXT_LENGTH);

  return { title, text };
}

export class SafeWebUrlResearchProvider implements ResearchProviderAdapter {
  readonly id = "web_url";
  private readonly fetcher: typeof fetch;
  private readonly lookup: ((hostname: string) => Promise<Array<{ address: string }>>) | undefined;

  constructor(
    fetcher: typeof fetch = fetch,
    lookup?: (hostname: string) => Promise<Array<{ address: string }>>,
  ) {
    this.fetcher = fetcher;
    this.lookup = lookup;
  }

  async search(_input: ResearchQuery): Promise<ResearchSource[]> {
    // Explicit URLs are fetched via fetchUrls()
    return [];
  }

  async fetchUrls(urls: string[]): Promise<ResearchSource[]> {
    const uniqueUrls = [...new Set(urls.map((u) => u.trim()).filter(Boolean))].slice(0, 5);
    const results: ResearchSource[] = [];
    for (const rawUrl of uniqueUrls) {
      const { response, finalUrl, bytes } = await safeFetchPublicHttps(rawUrl, {
        fetcher: this.fetcher,
        ...(this.lookup ? { lookup: this.lookup } : {}),
        maxBytes: MAX_HTML_BYTES,
      });
      const contentType = (response.headers.get("content-type") ?? "text/html").toLowerCase();
      if (!contentType.includes("text/") && !contentType.includes("json") && !contentType.includes("xml")) {
        continue;
      }
      const rawText = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
      const parsed = contentType.includes("html")
        ? extractReadableTextFromHtml(rawText)
        : {
            title: null,
            text: rawText.replace(/\s+/g, " ").trim().slice(0, MAX_TEXT_LENGTH),
          };
      if (parsed.text.length < 40) continue;

      const parsedUrl = new URL(finalUrl);
      const title = parsed.title || parsedUrl.hostname + parsedUrl.pathname;
      const retrievedAt = new Date().toISOString();
      results.push({
        provider: this.id,
        providerId: createHash("sha256").update(finalUrl, "utf8").digest("hex").slice(0, 24),
        sourceUrl: finalUrl,
        canonicalUrl: finalUrl,
        title,
        publisher: parsedUrl.hostname,
        author: null,
        publishedAt: null,
        retrievedAt,
        licenseName: null,
        licenseUrl: null,
        attributionRequired: true,
        sourceCategory: "reputable_reference",
        text: parsed.text,
        parserVersion: "web-url-v1",
      });
    }
    return results;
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
      publisher: new URL(page.sourceUrl).hostname,
      author: null,
      publishedAt: null,
      retrievedAt: new Date().toISOString(),
      licenseName: null,
      licenseUrl: null,
      attributionRequired: true,
      sourceCategory: "reputable_reference",
      text: page.extract,
      parserVersion: "web-url-v1",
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
      publisher: new URL(page.sourceUrl).hostname,
      author: null,
      publishedAt: null,
      licenseName: null,
      licenseUrl: null,
      attributionRequired: true,
    };
  }

  classifyFailure(error: unknown): ResearchProviderFailure {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("429")) return "rate_limited";
    if (message.includes("404")) return "not_found";
    return "unavailable";
  }
}
