import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import {
  importProjectStockMedia,
  listProjectMediaAssets,
  reviewMediaAssetRights,
  searchProjectMedia,
} from "@/lib/media.functions";
import type { MediaCandidate, MediaProvider } from "@/lib/media/providers";
import { evaluateAssetRights, type AssetRightsRecord } from "@/lib/media/rights-policy";

type RightsDraft = Record<string, string>;

const TEXT_FIELDS: [string, string][] = [
  ["rightsClass", "Rights class"],
  ["copyrightStatus", "Copyright status"],
  ["copyrightHolder", "Copyright holder"],
  ["licenseName", "License name"],
  ["licenseVersion", "License version"],
  ["licenseUrl", "License URL"],
  ["attributionText", "Attribution text"],
  ["permittedUse", "Permitted use"],
  ["permittedPlatforms", "Permitted platforms (comma separated)"],
  ["permittedTerritories", "Permitted territories (comma separated)"],
  ["excludedTerritories", "Excluded territories (comma separated)"],
  ["expiresAt", "Expiry (ISO date/time; optional)"],
  ["evidenceStoragePath", "Evidence storage path"],
  ["evidenceUrl", "Rights evidence URL"],
  ["likenessConsentStatus", "Likeness consent"],
  ["trademarkStatus", "Trademark review"],
  ["privacyStatus", "Privacy review"],
  ["defamationStatus", "Defamation review"],
  ["musicMasterRightsStatus", "Music master rights"],
  ["musicSyncRightsStatus", "Music synchronization rights"],
  ["aiProvider", "AI provider (optional)"],
  ["aiModel", "AI model (optional)"],
  ["aiPromptHash", "AI prompt SHA-256 (optional)"],
  ["aiProviderTermsUrl", "AI provider terms URL"],
];

const CHOICES: Record<string, string[]> = {
  rightsClass: [
    "owned",
    "licensed",
    "public_domain",
    "creative_commons",
    "platform_allowed",
    "generated",
    "unknown",
    "restricted",
  ],
  copyrightStatus: ["owned", "licensed", "public_domain", "unknown", "restricted"],
  likenessConsentStatus: ["not_required", "approved", "pending", "unknown", "blocked"],
  trademarkStatus: ["not_applicable", "approved", "pending", "unknown", "blocked"],
  privacyStatus: ["not_applicable", "approved", "pending", "unknown", "blocked"],
  defamationStatus: ["not_applicable", "approved", "pending", "unknown", "blocked"],
  musicMasterRightsStatus: ["not_applicable", "approved", "pending", "unknown", "blocked"],
  musicSyncRightsStatus: ["not_applicable", "approved", "pending", "unknown", "blocked"],
};

const BOOLEAN_FIELDS: [string, string][] = [
  ["commercialUseAllowed", "Commercial use allowed"],
  ["modificationAllowed", "Modification allowed"],
  ["aiCommercialUseAllowed", "AI provider allows commercial use"],
];

function nullable(value: string) {
  return value.trim() || null;
}

function list(value: string) {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function bool(value: string): boolean | null {
  return value === "true" ? true : value === "false" ? false : null;
}

function safeHttpsHref(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export function ProjectMediaRightsPanel({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const loadAssets = useServerFn(listProjectMediaAssets);
  const review = useServerFn(reviewMediaAssetRights);
  const search = useServerFn(searchProjectMedia);
  const importStock = useServerFn(importProjectStockMedia);
  const [selectedId, setSelectedId] = useState("");
  const [draft, setDraft] = useState<RightsDraft>({});
  const [reviewStatus, setReviewStatus] = useState("needs_review");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [provider, setProvider] = useState<MediaProvider>("openverse");
  const [searchText, setSearchText] = useState("");
  const [candidates, setCandidates] = useState<MediaCandidate[]>([]);
  const [selectedCandidate, setSelectedCandidate] = useState<MediaCandidate | null>(null);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadSceneId, setUploadSceneId] = useState("");

  const { data, isLoading, error } = useQuery({
    queryKey: ["project-media-assets", projectId],
    queryFn: () => loadAssets({ data: { projectId } }),
  });
  const selected = data?.assets.find((asset) => asset.id === selectedId);

  function editAsset(assetId: string) {
    const asset = data?.assets.find((item) => item.id === assetId);
    if (!asset) return;
    const rights = asset.rights;
    setSelectedId(assetId);
    setReviewStatus(rights?.review_status === "approved" ? "approved" : "needs_review");
    setDraft({
      rightsClass: rights?.rights_class ?? "unknown",
      copyrightStatus: rights?.copyright_status ?? "unknown",
      copyrightHolder: rights?.copyright_holder ?? "",
      licenseName: rights?.license_name ?? "",
      licenseVersion: rights?.license_version ?? "",
      licenseUrl: rights?.license_url ?? "",
      attributionText: rights?.attribution_text ?? "",
      permittedUse: rights?.permitted_use ?? "",
      permittedPlatforms: rights?.permitted_platforms.join(", ") ?? "",
      permittedTerritories: rights?.permitted_territories.join(", ") ?? "",
      excludedTerritories: rights?.excluded_territories.join(", ") ?? "",
      commercialUseAllowed:
        rights?.commercial_use_allowed == null ? "" : String(rights.commercial_use_allowed),
      modificationAllowed:
        rights?.modification_allowed == null ? "" : String(rights.modification_allowed),
      expiresAt: rights?.expires_at ?? "",
      evidenceStoragePath: rights?.evidence_storage_path ?? "",
      evidenceUrl: rights?.evidence_url ?? "",
      likenessConsentStatus: rights?.likeness_consent_status ?? "unknown",
      trademarkStatus: rights?.trademark_status ?? "unknown",
      privacyStatus: rights?.privacy_status ?? "unknown",
      defamationStatus: rights?.defamation_status ?? "unknown",
      musicMasterRightsStatus: rights?.music_master_rights_status ?? "not_applicable",
      musicSyncRightsStatus: rights?.music_sync_rights_status ?? "not_applicable",
      aiProvider: rights?.ai_provider ?? "",
      aiModel: rights?.ai_model ?? "",
      aiPromptHash: rights?.ai_prompt_hash ?? "",
      aiProviderTermsUrl: rights?.ai_provider_terms_url ?? "",
      aiCommercialUseAllowed:
        rights?.ai_commercial_use_allowed == null ? "" : String(rights.ai_commercial_use_allowed),
      reviewerNote: rights?.reviewer_note ?? "",
    });
    setErrorMessage("");
    setNotice("");
  }

  async function submitReview(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedId) return;
    const field = (key: string) => draft[key] ?? "";
    setBusy(true);
    setErrorMessage("");
    setNotice("");
    try {
      await review({
        data: {
          projectId,
          assetId: selectedId,
          reviewStatus: reviewStatus as "approved" | "blocked" | "needs_review",
          rightsClass: field("rightsClass") as
            | "owned"
            | "licensed"
            | "public_domain"
            | "creative_commons"
            | "platform_allowed"
            | "generated"
            | "unknown"
            | "restricted",
          copyrightStatus: field("copyrightStatus") as
            "owned" | "licensed" | "public_domain" | "unknown" | "restricted",
          copyrightHolder: nullable(field("copyrightHolder")),
          licenseName: nullable(field("licenseName")),
          licenseVersion: nullable(field("licenseVersion")),
          licenseUrl: nullable(field("licenseUrl")),
          attributionText: nullable(field("attributionText")),
          permittedUse: nullable(field("permittedUse")),
          permittedPlatforms: list(field("permittedPlatforms")),
          permittedTerritories: list(field("permittedTerritories")),
          excludedTerritories: list(field("excludedTerritories")),
          commercialUseAllowed: bool(field("commercialUseAllowed")),
          modificationAllowed: bool(field("modificationAllowed")),
          expiresAt: nullable(field("expiresAt")),
          evidenceStoragePath: nullable(field("evidenceStoragePath")),
          evidenceUrl: nullable(field("evidenceUrl")),
          likenessConsentStatus: field("likenessConsentStatus") as
            "not_required" | "approved" | "pending" | "unknown" | "blocked",
          trademarkStatus: field("trademarkStatus") as
            "not_applicable" | "approved" | "pending" | "unknown" | "blocked",
          privacyStatus: field("privacyStatus") as
            "not_applicable" | "approved" | "pending" | "unknown" | "blocked",
          defamationStatus: field("defamationStatus") as
            "not_applicable" | "approved" | "pending" | "unknown" | "blocked",
          musicMasterRightsStatus: field("musicMasterRightsStatus") as
            "not_applicable" | "approved" | "pending" | "unknown" | "blocked",
          musicSyncRightsStatus: field("musicSyncRightsStatus") as
            "not_applicable" | "approved" | "pending" | "unknown" | "blocked",
          aiProvider: nullable(field("aiProvider")),
          aiModel: nullable(field("aiModel")),
          aiPromptHash: nullable(field("aiPromptHash")),
          aiProviderTermsUrl: nullable(field("aiProviderTermsUrl")),
          aiCommercialUseAllowed: bool(field("aiCommercialUseAllowed")),
          reviewerNote: nullable(field("reviewerNote")),
        },
      });
      await queryClient.invalidateQueries({ queryKey: ["project-media-assets", projectId] });
      setNotice("Rights review saved.");
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Could not save rights review.");
    } finally {
      setBusy(false);
    }
  }

  async function importCandidate(candidate: MediaCandidate) {
    if (!candidate.downloadUrl) {
      setErrorMessage("This listing did not expose a direct HTTPS download URL.");
      return;
    }
    setBusy(true);
    setErrorMessage("");
    setNotice("");
    try {
      await importStock({
        data: {
          projectId,
          sceneId: uploadSceneId || null,
          candidate: {
            provider: candidate.provider,
            providerAssetId: candidate.providerAssetId,
            assetKind: candidate.assetKind,
            title: candidate.title,
            creator: candidate.creator,
            sourceUrl: candidate.sourceUrl,
            downloadUrl: candidate.downloadUrl,
            licenseName: candidate.licenseName,
            licenseUrl: candidate.licenseUrl,
            attributionText: candidate.attributionText,
            attributionRequired: candidate.attributionRequired,
            commercialUseAllowed: candidate.commercialUseAllowed,
          },
        },
      });
      await queryClient.invalidateQueries({ queryKey: ["project-media-assets", projectId] });
      await queryClient.invalidateQueries({ queryKey: ["project", projectId] });
      setNotice(
        uploadSceneId
          ? `Imported "${candidate.title}" directly to Storage and linked it to the selected scene (rights metadata prefilled).`
          : `Imported "${candidate.title}" into project media library (rights metadata prefilled).`,
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Could not import stock media.");
    } finally {
      setBusy(false);
    }
  }

  async function runSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setErrorMessage("");
    try {
      const result = await search({ data: { projectId, provider, query: searchText } });
      setCandidates(result.candidates);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Media search failed.");
    } finally {
      setBusy(false);
    }
  }

  async function uploadAsset(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!uploadFile) {
      setErrorMessage("Choose an image file to upload.");
      return;
    }
    setBusy(true);
    setErrorMessage("");
    setNotice("");
    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError)
        throw new Error(`Could not read the signed-in session: ${sessionError.message}`);
      const accessToken = sessionData.session?.access_token;
      if (!accessToken) throw new Error("Sign in again before uploading an asset.");

      const form = new FormData();
      form.set("projectId", projectId);
      form.set("file", uploadFile);
      if (uploadSceneId) form.set("sceneId", uploadSceneId);
      if (selectedCandidate) {
        form.set(
          "source",
          JSON.stringify({
            provider: selectedCandidate.provider,
            providerAssetId: selectedCandidate.providerAssetId,
            sourceUrl: selectedCandidate.sourceUrl,
            title: selectedCandidate.title,
            creator: selectedCandidate.creator,
            licenseName: selectedCandidate.licenseName,
            licenseUrl: selectedCandidate.licenseUrl,
            attributionText: selectedCandidate.attributionText,
            attributionRequired: selectedCandidate.attributionRequired,
            commercialUseAllowed: selectedCandidate.commercialUseAllowed,
          }),
        );
      }

      const response = await fetch("/api/media-upload", {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
        body: form,
      });
      const result = (await response.json()) as { error?: string; assetId?: string };
      if (!response.ok) {
        throw new Error(
          result.assetId
            ? `${result.error ?? "Upload failed"} (asset ${result.assetId})`
            : (result.error ?? "Asset upload failed."),
        );
      }
      await queryClient.invalidateQueries({ queryKey: ["project-media-assets", projectId] });
      setNotice(
        "Asset stored privately and linked to the selected scene. Rights remain unapproved until reviewed.",
      );
      setUploadFile(null);
      setSelectedCandidate(null);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Asset upload failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="grid gap-4">
      <div className="rounded-lg border border-border p-4">
        <h3 className="font-semibold">Rights-aware media & B-roll discovery</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Search Openverse, Wikimedia Commons, or Pexels (photos & MP4 B-roll), import straight into
          a scene with prefilled license metadata, or upload your own file. Review rights before
          public publishing.
        </p>
        <form onSubmit={runSearch} className="mt-3 flex flex-wrap gap-2">
          <select
            value={provider}
            onChange={(event) => setProvider(event.target.value as MediaProvider)}
            className="rounded-md border border-border bg-background px-3 py-2 text-sm"
          >
            <option value="openverse">Openverse (Images)</option>
            <option value="wikimedia_commons">Wikimedia Commons</option>
            <option value="pexels">Pexels Photos</option>
            <option value="pexels_video">Pexels Videos (MP4 B-roll)</option>
          </select>
          <input
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
            maxLength={200}
            required
            placeholder="Search images"
            className="min-w-52 flex-1 rounded-md border border-border bg-background px-3 py-2 text-sm"
          />
          <button
            type="submit"
            disabled={busy}
            className="rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground disabled:opacity-50"
          >
            Search
          </button>
        </form>
        {candidates.length > 0 && (
          <ul className="mt-3 grid gap-2">
            {candidates.map((candidate) => (
              <li
                key={`${candidate.provider}:${candidate.providerAssetId}`}
                className="rounded border border-border p-3 text-sm"
              >
                <a
                  href={candidate.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium underline"
                >
                  {candidate.title}
                </a>
                <p className="text-muted-foreground">
                  {candidate.creator || "Creator not listed"} ·{" "}
                  {candidate.licenseName || "License not identified"}
                </p>
                {candidate.attributionText && <p>{candidate.attributionText}</p>}
                <div className="mt-2 flex flex-wrap gap-2">
                  {candidate.downloadUrl && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void importCandidate(candidate)}
                      className="rounded bg-primary px-2.5 py-1 text-xs text-primary-foreground disabled:opacity-50"
                    >
                      {uploadSceneId
                        ? `Import ${candidate.assetKind === "video" ? "MP4 B-roll" : "image"} to selected scene`
                        : `Import ${candidate.assetKind === "video" ? "MP4 B-roll" : "image"} to library`}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedCandidate(candidate)}
                    className="rounded border border-border px-2 py-1 text-xs"
                  >
                    Use as manual upload metadata
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <form onSubmit={uploadAsset} className="mt-4 grid gap-2 border-t border-border pt-3">
          {selectedCandidate ? (
            <p className="text-sm">
              Upload a copy of <span className="font-medium">{selectedCandidate.title}</span> that
              you obtained from its source page. The server will not download provider URLs.
            </p>
          ) : (
            <p className="text-sm">
              Upload an image you own or have permission to use. The asset will remain blocked from
              public publishing until its rights are reviewed.
            </p>
          )}
          <label className="grid gap-1 text-xs">
            Link to storyboard scene (optional)
            <select
              value={uploadSceneId}
              onChange={(event) => setUploadSceneId(event.target.value)}
              className="rounded-md border border-border bg-background px-3 py-2 text-sm"
            >
              <option value="">No scene selected</option>
              {data?.scenes.map((scene) => (
                <option key={scene.id} value={scene.id}>
                  Scene {scene.scene_number}
                </option>
              ))}
            </select>
          </label>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,video/mp4,video/quicktime"
            onChange={(event) => setUploadFile(event.target.files?.[0] ?? null)}
            required
            className="text-sm"
          />
          <button
            type="submit"
            disabled={busy || !uploadFile}
            className="w-fit rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground disabled:opacity-50"
          >
            {busy ? "Uploading…" : "Upload privately and register"}
          </button>
        </form>
        {notice && (
          <p role="status" className="mt-2 text-sm text-muted-foreground">
            {notice}
          </p>
        )}
        {errorMessage && (
          <p role="alert" className="mt-2 text-sm text-destructive">
            {errorMessage}
          </p>
        )}
      </div>

      <div className="rounded-lg border border-border p-4">
        <h3 className="font-semibold">Project media rights</h3>
        {isLoading && (
          <p className="mt-2 text-sm text-muted-foreground">Loading registered assets…</p>
        )}
        {error && <p className="mt-2 text-sm text-destructive">{error.message}</p>}
        {!isLoading && data?.assets.length === 0 && (
          <p className="mt-2 text-sm text-muted-foreground">
            No render assets have been registered for this project yet. Assets are registered when
            they are included as render inputs.
          </p>
        )}
        {data?.assets.map((asset) => (
          <div
            key={asset.id}
            className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3"
          >
            <div className="text-sm">
              <span className="font-medium">{asset.asset_type}</span>
              <span className="ml-2 text-muted-foreground">
                {asset.rights?.review_status ?? "no rights record"} ·{" "}
                {asset.mime_type ?? "unknown format"}
              </span>
              <span className="ml-2 text-xs text-muted-foreground">
                SHA-256 {asset.checksum_sha256?.slice(0, 12) ?? "not recorded"}
              </span>
              {asset.source?.source_url && safeHttpsHref(asset.source.source_url) && (
                <a
                  href={safeHttpsHref(asset.source.source_url) ?? undefined}
                  target="_blank"
                  rel="noreferrer"
                  className="ml-2 underline"
                >
                  {asset.source.title ?? "Source"}
                </a>
              )}
              {asset.usages.length > 0 && (
                <p className="mt-1 text-xs text-muted-foreground">
                  Used in{" "}
                  {asset.usages
                    .map(
                      (usage) =>
                        data.scenes.find((scene) => scene.id === usage.scene_id)?.scene_number,
                    )
                    .filter((sceneNumber): sceneNumber is number => sceneNumber !== undefined)
                    .map((sceneNumber) => `scene ${sceneNumber}`)
                    .join(", ") || "project"}
                </p>
              )}
              {asset.rights?.attribution_text && (
                <p className="mt-1 text-xs text-muted-foreground">
                  Attribution preview: {asset.rights.attribution_text}
                </p>
              )}
              {evaluateAssetRights(asset.rights as AssetRightsRecord | null, {
                assetType: asset.asset_type,
                attributionRequired: asset.source?.attribution_required ?? false,
              })
                .filter((finding) => finding.decision === "blocker")
                .map((finding) => (
                  <p key={finding.check} className="mt-1 text-xs text-destructive">
                    {finding.message}
                  </p>
                ))}
            </div>
            <button
              type="button"
              onClick={() => editAsset(asset.id)}
              className="rounded border border-border px-3 py-1.5 text-sm"
            >
              Review rights
            </button>
          </div>
        ))}
      </div>

      {selected && (
        <form onSubmit={submitReview} className="grid gap-3 rounded-lg border border-border p-4">
          <div>
            <h3 className="font-semibold">Review asset rights</h3>
            <p className="mt-1 text-xs text-muted-foreground">
              Approval is blocked unless all publishing requirements are explicit, including
              commercial use, modification, platform, territory, consent and evidence.
            </p>
          </div>
          <label className="grid gap-1 text-sm">
            Reviewer decision
            <select
              value={reviewStatus}
              onChange={(event) => setReviewStatus(event.target.value)}
              className="rounded-md border border-border bg-background px-3 py-2"
            >
              <option value="needs_review">Needs review</option>
              <option value="approved">Approve for publishing</option>
              <option value="blocked">Block use</option>
            </select>
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            {TEXT_FIELDS.map(([key, label]) => (
              <label key={key} className="grid gap-1 text-xs">
                {label}
                {CHOICES[key] ? (
                  <select
                    value={draft[key] ?? ""}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, [key]: event.target.value }))
                    }
                    className="rounded-md border border-border bg-background px-3 py-2 text-sm"
                  >
                    {CHOICES[key].map((choice) => (
                      <option key={choice} value={choice}>
                        {choice}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    value={draft[key] ?? ""}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, [key]: event.target.value }))
                    }
                    className="rounded-md border border-border bg-background px-3 py-2 text-sm"
                  />
                )}
              </label>
            ))}
            {BOOLEAN_FIELDS.map(([key, label]) => (
              <label key={key} className="grid gap-1 text-xs">
                {label}
                <select
                  value={draft[key] ?? ""}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, [key]: event.target.value }))
                  }
                  className="rounded-md border border-border bg-background px-3 py-2 text-sm"
                >
                  <option value="">Unknown</option>
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </select>
              </label>
            ))}
            <label className="grid gap-1 text-xs sm:col-span-2">
              Reviewer note
              <textarea
                value={draft["reviewerNote"] ?? ""}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, reviewerNote: event.target.value }))
                }
                rows={2}
                className="rounded-md border border-border bg-background px-3 py-2 text-sm"
              />
            </label>
          </div>
          {errorMessage && (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage}
            </p>
          )}
          {notice && (
            <p role="status" className="text-sm text-muted-foreground">
              {notice}
            </p>
          )}
          <button
            type="submit"
            disabled={busy}
            className="w-fit rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50"
          >
            {busy ? "Saving…" : "Save rights decision"}
          </button>
        </form>
      )}
    </section>
  );
}
