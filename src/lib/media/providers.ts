export type MediaProvider = "openverse" | "wikimedia_commons" | "pexels" | "pexels_video";

export type MediaCandidate = {
  provider: MediaProvider;
  providerAssetId: string;
  assetKind: "image" | "video";
  title: string;
  creator: string | null;
  creatorUrl: string | null;
  sourceUrl: string;
  previewUrl: string | null;
  downloadUrl: string | null;
  licenseName: string | null;
  licenseUrl: string | null;
  attributionText: string | null;
  attributionRequired: boolean;
  commercialUseAllowed: boolean | null;
};

export function rankMediaCandidates(candidates: MediaCandidate[]): MediaCandidate[] {
  const score = (candidate: MediaCandidate) =>
    (candidate.commercialUseAllowed === true
      ? 3
      : candidate.commercialUseAllowed === false
        ? -3
        : 0) +
    (candidate.licenseUrl ? 1 : 0) +
    (candidate.attributionText ? 1 : 0) +
    (candidate.creator ? 1 : 0);

  return candidates
    .map((candidate, index) => ({ candidate, index, score: score(candidate) }))
    .sort(
      (left, right) =>
        right.score - left.score ||
        left.candidate.title.localeCompare(right.candidate.title) ||
        left.index - right.index,
    )
    .map(({ candidate }) => candidate);
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function safeHttpsUrl(value: unknown) {
  const raw = text(value);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function isCommercialLicense(license: string | null) {
  if (!license) return null;
  if (/non.?commercial|\bby-nc\b|\bnc-/.test(license.toLowerCase())) return false;
  return true;
}

export function parseOpenverseMediaResults(payload: unknown): MediaCandidate[] {
  const root = object(payload);
  const results = root?.["results"];
  if (!Array.isArray(results))
    throw new Error("Openverse returned an invalid image search response.");

  const candidates = new Map<string, MediaCandidate>();
  for (const rawResult of results) {
    const result = object(rawResult);
    if (!result) continue;
    const sourceUrl = safeHttpsUrl(result["foreign_landing_url"]);
    const providerAssetId = text(result["id"]);
    const title = text(result["title"]);
    if (!sourceUrl || !providerAssetId || !title) continue;

    const licenseName = text(result["license"]);
    const creator = text(result["creator"]);
    const creatorUrl = safeHttpsUrl(result["creator_url"]);
    const candidate: MediaCandidate = {
      provider: "openverse",
      providerAssetId,
      assetKind: "image",
      title,
      creator,
      creatorUrl,
      sourceUrl,
      previewUrl: safeHttpsUrl(result["thumbnail"]),
      downloadUrl: safeHttpsUrl(result["url"]) ?? safeHttpsUrl(result["thumbnail"]),
      licenseName,
      licenseUrl: safeHttpsUrl(result["license_url"]),
      attributionText: text(result["attribution"]),
      attributionRequired: Boolean(licenseName),
      commercialUseAllowed: isCommercialLicense(licenseName),
    };
    if (!candidates.has(candidate.providerAssetId)) {
      candidates.set(candidate.providerAssetId, candidate);
    }
  }
  return [...candidates.values()];
}

function plainMetadata(value: unknown) {
  const raw = object(value)?.["value"];
  if (typeof raw !== "string") return null;
  const plain = raw
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return plain || null;
}

function booleanMetadata(value: unknown) {
  const raw = plainMetadata(value)?.toLowerCase();
  if (raw === "true" || raw === "yes") return true;
  if (raw === "false" || raw === "no") return false;
  return null;
}

export function parseWikimediaCommonsMediaResults(payload: unknown): MediaCandidate[] {
  const root = object(payload);
  const pages = object(object(root?.["query"])?.["pages"]);
  if (!pages) throw new Error("Wikimedia Commons returned an invalid image search response.");

  const candidates: MediaCandidate[] = [];
  for (const [pageId, rawPage] of Object.entries(pages)) {
    const page = object(rawPage);
    const title = text(page?.["title"]);
    const imageInfo = Array.isArray(page?.["imageinfo"]) ? object(page["imageinfo"][0]) : null;
    if (!title || !imageInfo) continue;
    const metadata = object(imageInfo["extmetadata"]);
    const fileName = title.replace(/^File:/i, "").replace(/ /g, "_");
    const sourceUrl = `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(fileName)}`;
    const licenseName = plainMetadata(metadata?.["LicenseShortName"]);
    const creator = plainMetadata(metadata?.["Artist"]);
    const rawFullUrl = safeHttpsUrl(imageInfo["url"]);
    const thumbUrl = safeHttpsUrl(imageInfo["thumburl"]);
    const isRasterFull =
      rawFullUrl !== null && /\.(png|jpe?g|webp)(?:$|\?)/i.test(rawFullUrl);
    const candidate: MediaCandidate = {
      provider: "wikimedia_commons",
      providerAssetId: pageId,
      assetKind: "image",
      title,
      creator,
      creatorUrl: null,
      sourceUrl,
      previewUrl: thumbUrl,
      downloadUrl: isRasterFull ? rawFullUrl : thumbUrl,
      licenseName,
      licenseUrl: safeHttpsUrl(plainMetadata(metadata?.["LicenseUrl"])),
      attributionText: plainMetadata(metadata?.["Credit"]) ?? creator,
      attributionRequired:
        booleanMetadata(metadata?.["AttributionRequired"]) ?? Boolean(licenseName),
      commercialUseAllowed: isCommercialLicense(licenseName),
    };
    candidates.push(candidate);
  }
  return candidates;
}

export function parsePexelsMediaResults(
  payload: unknown,
  kind: "image" | "video",
): MediaCandidate[] {
  const root = object(payload);
  const items = root?.[kind === "video" ? "videos" : "photos"];
  if (!Array.isArray(items)) {
    throw new Error("Pexels returned an invalid media search response.");
  }

  const licenseUrl = "https://www.pexels.com/license/";
  const results: MediaCandidate[] = [];

  for (const rawItem of items) {
    const item = object(rawItem);
    if (!item) continue;
    const idVal = item["id"];
    const providerAssetId =
      typeof idVal === "number" || typeof idVal === "string" ? String(idVal) : null;
    const sourceUrl = safeHttpsUrl(item["url"]);
    if (!providerAssetId || !sourceUrl) continue;

    if (kind === "image") {
      const src = object(item["src"]);
      const downloadUrl =
        safeHttpsUrl(src?.["large2x"]) ??
        safeHttpsUrl(src?.["large"]) ??
        safeHttpsUrl(src?.["original"]);
      const previewUrl = safeHttpsUrl(src?.["medium"]) ?? safeHttpsUrl(src?.["small"]);
      if (!downloadUrl) continue;
      const creator = text(item["photographer"]);
      const title = text(item["alt"]) ?? (creator ? `Pexels photo by ${creator}` : `Pexels #${providerAssetId}`);
      results.push({
        provider: "pexels",
        providerAssetId,
        assetKind: "image",
        title,
        creator,
        creatorUrl: safeHttpsUrl(item["photographer_url"]),
        sourceUrl,
        previewUrl,
        downloadUrl,
        licenseName: "Pexels License",
        licenseUrl,
        attributionText: creator ? `Photo by ${creator} via Pexels` : "Via Pexels",
        attributionRequired: false,
        commercialUseAllowed: true,
      });
    } else {
      const user = object(item["user"]);
      const creator = text(user?.["name"]);
      const files = Array.isArray(item["video_files"]) ? item["video_files"] : [];
      const mp4Files = files
        .map((f) => object(f))
        .filter(
          (f): f is Record<string, unknown> =>
            f !== null && f["file_type"] === "video/mp4" && safeHttpsUrl(f["link"]) !== null,
        )
        .sort((a, b) => {
          const wa = typeof a["width"] === "number" ? a["width"] : 0;
          const wb = typeof b["width"] === "number" ? b["width"] : 0;
          const scoreA = wa >= 1080 && wa <= 1920 ? 10_000 + wa : wa;
          const scoreB = wb >= 1080 && wb <= 1920 ? 10_000 + wb : wb;
          return scoreB - scoreA;
        });
      const downloadUrl = mp4Files[0] ? safeHttpsUrl(mp4Files[0]["link"]) : null;
      if (!downloadUrl) continue;
      results.push({
        provider: "pexels_video",
        providerAssetId,
        assetKind: "video",
        title: creator ? `Pexels B-roll clip by ${creator}` : `Pexels video #${providerAssetId}`,
        creator,
        creatorUrl: safeHttpsUrl(user?.["url"]),
        sourceUrl,
        previewUrl: safeHttpsUrl(item["image"]),
        downloadUrl,
        licenseName: "Pexels License",
        licenseUrl,
        attributionText: creator ? `Video by ${creator} via Pexels` : "Via Pexels",
        attributionRequired: false,
        commercialUseAllowed: true,
      });
    }
  }
  return results;
}
