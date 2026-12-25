import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, useRef, useEffect } from "react";
import {
  Check,
  Copy,
  Download,
  Image as ImageIcon,
  Loader2,
  Package,
  RefreshCw,
  Wrench,
  AlertCircle,
  CheckCircle2,
  Sparkles,
  Video,
} from "lucide-react";
import { getProjectBundle, updateMetadata, updateScript } from "@/lib/studio.functions";
import {
  autoRepairProject,
  buildCaptions,
  runMetadata,
  runQualityControl,
  runShorts,
} from "@/lib/pipeline.functions";
import { isIncomplete } from "@/lib/pipeline-runner";
import { describeOperatorStatus } from "@/lib/production/operator-status";
import { ContinueButton } from "@/components/ContinueButton";
import { supabase } from "@/integrations/supabase/client";
import { createZip, type ZipEntry } from "@/lib/zip";
import { RenderVideoTab } from "@/components/RenderVideoTab";
import {
  approveResearchPackage,
  autoApproveProjectResearch,
  excludeResearchClaim,
  reviewResearchEvidence,
  runProjectResearch,
} from "@/lib/research.functions";
import { listNichePacks } from "@/lib/research/niche-packs";
import { ProjectMediaRightsPanel } from "@/components/ProjectMediaRightsPanel";
import { ProductionEventsPanel } from "@/components/ProductionEventsPanel";
import { ThumbnailOverlayEditor } from "@/components/ThumbnailOverlayEditor";

export const Route = createFileRoute("/_authenticated/projects/$id")({
  head: () => ({
    meta: [
      { title: "Project workspace — Time-For-Growth-Studio" },
      {
        name: "description",
        content: "Script, storyboard, YouTube pack, video render and export for this video.",
      },
      { property: "og:title", content: "Project workspace" },
      {
        property: "og:description",
        content: "Everything this episode needs from script to final rendered video.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Workspace,
});

const TABS = [
  "Overview",
  "Sources & Rights",
  "Script",
  "Storyboard",
  "Shorts",
  "Thumbnails",
  "YouTube",
  "Render Video",
  "Export",
] as const;
const NICHE_PACKS = listNichePacks();

function downloadBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function download(name: string, content: string) {
  downloadBlob(name, new Blob([content], { type: "text/plain;charset=utf-8" }));
}

function csvCell(value: unknown) {
  const text = value == null ? "" : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

async function mapConcurrent<T, R>(
  items: T[],
  concurrency: number,
  mapper: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(Math.max(1, concurrency), items.length) },
    async () => {
      while (cursor < items.length) {
        const index = cursor++;
        results[index] = await mapper(items[index]!, index);
      }
    },
  );
  await Promise.all(workers);
  return results;
}

async function buildProductionArchive(bundle: any): Promise<Uint8Array> {
  const project = bundle.project ?? {};
  const script = bundle.script ?? {};
  const scenes = (bundle.scenes ?? []) as any[];
  const metadata = bundle.metadata ?? {};
  const shortPackages = (((project.pipeline ?? {}) as any).shorts?.shorts ?? []) as any[];
  const shortEntries: ZipEntry[] = shortPackages.flatMap((short, index) => {
    const base = `shorts/short-${String(index + 1).padStart(2, "0")}`;
    const scenes = (short.scenes ?? []) as any[];
    const sceneText = scenes
      .map(
        (scene: any) =>
          `SCENE ${String(scene.scene_number).padStart(2, "0")} (${scene.duration_seconds}s)\nNARRATION: ${scene.narration ?? ""}\nIMAGE PROMPT: ${scene.image_prompt ?? ""}\nNEGATIVE PROMPT: ${scene.negative_prompt ?? ""}\nCAMERA MOTION: ${scene.camera_motion ?? ""}\n`,
      )
      .join("\n");
    let elapsed = 0;
    const shortSrt = scenes
      .map((scene: any, sceneIndex: number) => {
        const start = elapsed;
        elapsed += Math.max(2, Number(scene.duration_seconds) || 5);
        const stamp = (seconds: number) => {
          const ms = Math.round((seconds % 1) * 1000);
          const total = Math.floor(seconds);
          return `${String(Math.floor(total / 3600)).padStart(2, "0")}:${String(Math.floor((total % 3600) / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
        };
        return `${sceneIndex + 1}\n${stamp(start)} --> ${stamp(elapsed)}\n${scene.narration ?? ""}\n`;
      })
      .join("\n");
    return [
      { path: `${base}/script.txt`, content: String(short.script ?? "") },
      { path: `${base}/captions.srt`, content: shortSrt },
      { path: `${base}/image-prompts.txt`, content: sceneText },
      {
        path: `${base}/metadata.txt`,
        content: `TITLE: ${short.title ?? ""}\nANGLE: ${short.angle ?? ""}\nHOOK: ${short.hook ?? ""}\nDURATION: ${short.duration_seconds ?? ""} seconds\nDESCRIPTION: ${short.description ?? ""}\nHASHTAGS: ${((short.hashtags ?? []) as string[]).join(" ")}\nCTA: ${short.call_to_action ?? ""}\n`,
      },
      { path: `${base}/package.json`, content: JSON.stringify(short, null, 2) },
    ];
  });
  const sceneText = scenes
    .map(
      (
        scene,
      ) => `SCENE ${String(scene.scene_number).padStart(3, "0")} (${Number(scene.duration_seconds ?? 0)}s)
NARRATION: ${scene.narration ?? ""}
VISUAL GOAL: ${scene.visual_goal ?? ""}
EMOTION: ${scene.emotion ?? ""}
CAMERA: ${scene.camera ?? ""}
COMPOSITION: ${scene.composition ?? ""}
LIGHTING: ${scene.lighting ?? ""}
PROMPT: ${scene.image_prompt ?? ""}
NEGATIVE: ${scene.negative_prompt ?? ""}
`,
    )
    .join("\n");
  const titles = (metadata.title_options ?? [])
    .map(
      (option: any, index: number) =>
        `${index + 1}. ${option.title}\n   Angle: ${option.angle ?? ""}`,
    )
    .join("\n");
  const factChecks = (bundle.factChecks ?? []) as any[];
  const factCsv = [
    ["Claim", "Status", "Note", "Source"].map(csvCell).join(","),
    ...factChecks.map((fact) =>
      [fact.claim, fact.status, fact.note, fact.source].map(csvCell).join(","),
    ),
  ].join("\r\n");
  const quality = (bundle.qualityChecks ?? []).map((check: any) => ({
    scope: check.scope,
    status: check.status,
    findings: check.findings,
    created_at: check.created_at,
  }));

  const entries: ZipEntry[] = [
    {
      path: "README.txt",
      content: `TIME-FOR-GROWTH-STUDIO ASSET PACK

Project: ${project.title ?? "Untitled"}
Topic: ${project.topic ?? ""}
Target duration: ${project.duration_minutes ?? "unknown"} minutes
Scenes: ${scenes.length}

CONTENTS
- script/script.txt: final narration
- storyboard/storyboard.txt: scene list with narration and visual prompts
- storyboard/storyboard.json: structured scenes and timings
- captions/captions.srt: subtitle file (when Edge-TTS audio is generated, timings match voice cues; otherwise estimated from narration length)
- youtube/: title ideas, description, tags, hashtags, chapters and pinned comment
- shorts/: configured short-form scripts, scene prompts, metadata and JSON packages when generated
- research/research.json: AI research notes and any source strings saved in the project
- fact-check/report.csv: claim triage report. NEEDS_REVIEW means it is not independently verified.
- quality-control/report.json: latest QC findings
- media/images/: generated scene images where downloadable
- media/thumbnails/: generated thumbnails where downloadable
- media/*-manifest.json: references for assets that could not be included

Media downloads in the ZIP archive are capped at 100 MB total to protect browser memory. Render full MP4 videos directly in the Studio Render Video tab.
`,
    },
    { path: "script/script.txt", content: String(script.body ?? "") },
    { path: "storyboard/storyboard.txt", content: sceneText },
    {
      path: "storyboard/storyboard.json",
      content: JSON.stringify(
        scenes.map((scene) => ({
          scene_number: scene.scene_number,
          narration: scene.narration,
          start_seconds: scene.start_seconds,
          end_seconds: scene.end_seconds,
          duration_seconds: scene.duration_seconds,
          visual_goal: scene.visual_goal,
          character_action: scene.character_action,
          emotion: scene.emotion,
          environment: scene.environment,
          camera: scene.camera,
          composition: scene.composition,
          lighting: scene.lighting,
          metaphor: scene.metaphor,
          props: scene.props,
          image_prompt: scene.image_prompt,
          negative_prompt: scene.negative_prompt,
          image_storage_ref: scene.image_storage_ref ?? null,
          status: scene.status,
        })),
        null,
        2,
      ),
    },
    { path: "captions/captions.srt", content: String(bundle.captions?.srt ?? "") },
    {
      path: "captions/captions.txt",
      content: String(bundle.captions?.srt ?? "")
        .split(/\n+/)
        .filter((line) => line.trim() && !/^\d+$/.test(line.trim()) && !line.includes("-->"))
        .join("\n"),
    },
    {
      path: "youtube/selected-title.txt",
      content: String(metadata.selected_title ?? project.title ?? ""),
    },
    { path: "youtube/title-options.txt", content: titles },
    { path: "youtube/description.txt", content: String(metadata.description ?? "") },
    { path: "youtube/tags.txt", content: ((metadata.tags ?? []) as string[]).join(", ") },
    { path: "youtube/hashtags.txt", content: ((metadata.hashtags ?? []) as string[]).join(" ") },
    {
      path: "youtube/chapters.txt",
      content: ((metadata.chapters ?? []) as any[])
        .map((chapter) => `${chapter.time} ${chapter.label}`)
        .join("\n"),
    },
    { path: "youtube/pinned-comment.txt", content: String(metadata.pinned_comment ?? "") },
    { path: "youtube/metadata.json", content: JSON.stringify(metadata, null, 2) },
    { path: "research/research.json", content: JSON.stringify(bundle.research ?? null, null, 2) },
    {
      path: "provenance/research-sources.json",
      content: JSON.stringify(bundle.researchSources ?? [], null, 2),
    },
    {
      path: "provenance/source-snapshots.json",
      content: JSON.stringify(bundle.sourceSnapshots ?? [], null, 2),
    },
    {
      path: "provenance/claim-evidence.json",
      content: JSON.stringify(bundle.claimEvidence ?? [], null, 2),
    },
    {
      path: "provenance/media-assets.json",
      content: JSON.stringify(bundle.mediaAssets ?? [], null, 2),
    },
    {
      path: "provenance/asset-rights.json",
      content: JSON.stringify(bundle.assetRights ?? [], null, 2),
    },
    {
      path: "provenance/publishing-blockers.json",
      content: JSON.stringify(bundle.publishingBlockers ?? [], null, 2),
    },
    { path: "fact-check/report.csv", content: factCsv },
    { path: "quality-control/report.json", content: JSON.stringify(quality, null, 2) },
    ...shortEntries,
  ];

  const mediaManifest: {
    scene: number;
    file?: string;
    storage_ref?: string | null;
    status: string;
  }[] = [];
  const configuredSupabaseUrl = import.meta.env["VITE_SUPABASE_URL"];
  let storageOrigin = "";
  if (configuredSupabaseUrl) {
    try {
      storageOrigin = new URL(configuredSupabaseUrl).origin;
    } catch {
      storageOrigin = "";
    }
  }
  // ZIP creation is entirely in-browser, so bound concurrency and total media size to
  // avoid allocating hundreds of megabytes at once for a long storyboard.
  const MAX_EXPORT_MEDIA_BYTES = 100 * 1024 * 1024;
  let exportMediaBytes = 0;
  const downloadableScenes = scenes.filter(
    (scene) => typeof scene.image_url === "string" && scene.image_url.trim(),
  );
  const downloaded = await mapConcurrent(downloadableScenes, 3, async (scene) => {
    const urlText = String(scene.image_url);
    try {
      const url = new URL(urlText);
      const isOwnStorage =
        storageOrigin &&
        url.origin === storageOrigin &&
        (url.pathname.includes("/storage/v1/object/sign/generated-assets/") ||
          url.pathname.includes("/storage/v1/object/public/generated-assets/"));
      if (!isOwnStorage) return { scene, url: urlText, file: undefined as ZipEntry | undefined };
      const response = await fetch(urlText, { credentials: "omit" });
      const contentType = response.headers.get("content-type") ?? "";
      if (!response.ok || !contentType.startsWith("image/")) {
        return { scene, url: urlText, file: undefined as ZipEntry | undefined };
      }
      const blob = await response.blob();
      if (
        !blob.size ||
        blob.size > 10 * 1024 * 1024 ||
        exportMediaBytes + blob.size > MAX_EXPORT_MEDIA_BYTES
      ) {
        return { scene, url: urlText, file: undefined as ZipEntry | undefined };
      }
      exportMediaBytes += blob.size;
      const extension =
        contentType.includes("jpeg") || contentType.includes("jpg")
          ? "jpg"
          : contentType.includes("webp")
            ? "webp"
            : "png";
      const path = `media/images/scene-${String(scene.scene_number).padStart(3, "0")}.${extension}`;
      return {
        scene,
        url: urlText,
        file: { path, content: new Uint8Array(await blob.arrayBuffer()) },
      };
    } catch {
      return { scene, url: urlText, file: undefined as ZipEntry | undefined };
    }
  });
  for (const item of downloaded) {
    if (item.file) entries.push(item.file);
    mediaManifest.push({
      scene: Number(item.scene.scene_number),
      ...(item.file ? { file: item.file.path } : {}),
      storage_ref: item.scene.image_storage_ref ?? null,
      status: item.file ? "included" : "not-included; fetch from the authenticated workspace",
    });
  }
  entries.push({
    path: "media/images-manifest.json",
    content: JSON.stringify(mediaManifest, null, 2),
  });

  const thumbnailManifest: {
    thumbnail: number;
    file?: string;
    storage_ref?: string | null;
    status: string;
  }[] = [];
  const downloadableThumbnails = ((bundle.thumbnails ?? []) as any[]).filter(
    (thumbnail) => typeof thumbnail.image_url === "string" && thumbnail.image_url.trim(),
  );
  const downloadedThumbnails = await mapConcurrent(
    downloadableThumbnails,
    3,
    async (thumbnail, index) => {
      const urlText = String(thumbnail.image_url);
      try {
        const url = new URL(urlText);
        const isOwnStorage =
          storageOrigin &&
          url.origin === storageOrigin &&
          (url.pathname.includes("/storage/v1/object/sign/generated-assets/") ||
            url.pathname.includes("/storage/v1/object/public/generated-assets/"));
        if (!isOwnStorage) return { thumbnail, file: undefined as ZipEntry | undefined };
        const response = await fetch(urlText, { credentials: "omit" });
        const contentType = response.headers.get("content-type") ?? "";
        if (!response.ok || !contentType.startsWith("image/"))
          return { thumbnail, file: undefined as ZipEntry | undefined };
        const blob = await response.blob();
        if (
          !blob.size ||
          blob.size > 10 * 1024 * 1024 ||
          exportMediaBytes + blob.size > MAX_EXPORT_MEDIA_BYTES
        ) {
          return { thumbnail, file: undefined as ZipEntry | undefined };
        }
        exportMediaBytes += blob.size;
        const extension =
          contentType.includes("jpeg") || contentType.includes("jpg")
            ? "jpg"
            : contentType.includes("webp")
              ? "webp"
              : "png";
        return {
          thumbnail,
          file: {
            path: `media/thumbnails/thumbnail-${String(index + 1).padStart(2, "0")}.${extension}`,
            content: new Uint8Array(await blob.arrayBuffer()),
          },
        };
      } catch {
        return { thumbnail, file: undefined as ZipEntry | undefined };
      }
    },
  );
  for (const item of downloadedThumbnails) {
    if (item.file) entries.push(item.file);
    thumbnailManifest.push({
      thumbnail: thumbnailManifest.length + 1,
      ...(item.file ? { file: item.file.path } : {}),
      storage_ref: item.thumbnail.image_storage_ref ?? null,
      status: item.file ? "included" : "not-included; fetch from the authenticated workspace",
    });
  }
  entries.push({
    path: "media/thumbnails-manifest.json",
    content: JSON.stringify(thumbnailManifest, null, 2),
  });

  entries.push({
    path: "media/asset-prompts.json",
    content: JSON.stringify(
      scenes.map((scene) => ({
        scene: scene.scene_number,
        prompt: scene.image_prompt,
        negative_prompt: scene.negative_prompt,
        image_storage_ref: scene.image_storage_ref ?? null,
      })),
      null,
      2,
    ),
  });
  const voiceover = bundle.voiceover;
  entries.push({
    path: "media/voiceover-manifest.json",
    content: JSON.stringify(
      voiceover
        ? {
            provider: voiceover.provider,
            voice: voiceover.voice,
            status: voiceover.status,
            audio_storage_ref: voiceover.audio_storage_ref ?? null,
            note: "Temporary playback URLs are intentionally omitted from exports.",
          }
        : { status: "NOT_CONFIGURED", note: "No voiceover record is available." },
      null,
      2,
    ),
  });

  return createZip(entries);
}

function Workspace() {
  const { id } = Route.useParams();
  const qc = useQueryClient();
  const [tab, setTab] = useState<(typeof TABS)[number]>("Overview");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [editingThumbnailId, setEditingThumbnailId] = useState<string | null>(null);

  const saveScript = useServerFn(updateScript);
  const saveMeta = useServerFn(updateMetadata);
  const regenMeta = useServerFn(runMetadata);
  const regenCaps = useServerFn(buildCaptions);
  const regenShorts = useServerFn(runShorts);
  const finalQc = useServerFn(runQualityControl);
  const runAutoRepair = useServerFn(autoRepairProject);
  const collectResearch = useServerFn(runProjectResearch);
  const reviewEvidence = useServerFn(reviewResearchEvidence);
  const approveResearch = useServerFn(approveResearchPackage);
  const autoApproveResearch = useServerFn(autoApproveProjectResearch);
  const excludeClaim = useServerFn(excludeResearchClaim);
  const [selectedNichePackId, setSelectedNichePackId] = useState("universal");
  const [saveChannelResearchDefault, setSaveChannelResearchDefault] = useState(false);
  const [researchSettings, setResearchSettings] = useState({
    provider: "multi" as "multi" | "mediawiki" | "openalex" | "arxiv",
    referenceUrlsText: "",
    maxRequests: "6",
    freshnessWindowDays: "",
    minimumSourceCount: "3",
    minimumPrimarySourcePercent: "0",
    languageRegion: "en",
  });
  const [claimExclusionNotes, setClaimExclusionNotes] = useState<Record<string, string>>({});

  const [isRepairing, setIsRepairing] = useState(false);
  const [repairReport, setRepairReport] = useState<{
    success: boolean;
    fixedIssues: string[];
    unresolvedIssues: string[];
    qualityStatus: string;
    message: string;
  } | null>(null);

  const handleAutoRepair = async () => {
    setIsRepairing(true);
    setError("");
    try {
      const res = await runAutoRepair({ data: { projectId: id } });
      setRepairReport(res);
      await qc.invalidateQueries({ queryKey: ["project", id] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Auto-repair could not be completed.");
    } finally {
      setIsRepairing(false);
    }
  };

  const {
    data,
    isLoading,
    error: loadError,
  } = useQuery({
    queryKey: ["project", id],
    queryFn: () => getProjectBundle({ data: { id } }),
  });
  useEffect(() => {
    if (data?.project?.niche_pack_id) setSelectedNichePackId(data.project.niche_pack_id);
  }, [data?.project?.id, data?.project?.niche_pack_id]);
  useEffect(() => {
    const saved = data?.channel?.research_settings;
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return;
    const settings = saved as Record<string, unknown>;
    setResearchSettings((current) => ({
      ...current,
      provider:
        settings["provider"] === "multi" ||
        settings["provider"] === "mediawiki" ||
        settings["provider"] === "openalex" ||
        settings["provider"] === "arxiv"
          ? settings["provider"]
          : current.provider,
      maxRequests:
        typeof settings["maxRequests"] === "number"
          ? String(settings["maxRequests"])
          : current.maxRequests,
      freshnessWindowDays:
        typeof settings["freshnessWindowDays"] === "number"
          ? String(settings["freshnessWindowDays"])
          : current.freshnessWindowDays,
      minimumSourceCount:
        typeof settings["minimumSourceCount"] === "number"
          ? String(settings["minimumSourceCount"])
          : current.minimumSourceCount,
      minimumPrimarySourcePercent:
        typeof settings["minimumPrimarySourceRatio"] === "number"
          ? String(Math.round(settings["minimumPrimarySourceRatio"] * 100))
          : current.minimumPrimarySourcePercent,
      languageRegion:
        typeof settings["languageRegion"] === "string"
          ? settings["languageRegion"]
          : current.languageRegion,
    }));
  }, [data?.channel?.id, data?.channel?.research_settings]);

  const act = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setError("");
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ["project", id] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work.");
    } finally {
      setBusy("");
    }
  };

  const isShort = ((data?.project?.pipeline ?? {}) as any)?.type === "standalone_short";

  const generateImageAsset = async (target: "scene" | "thumbnail", sceneId?: string) => {
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !sessionData.session?.access_token) {
      throw new Error("Your session expired. Sign in again before generating images.");
    }
    const response = await fetch("/api/generate-image", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${sessionData.session.access_token}`,
      },
      body: JSON.stringify({
        projectId: id,
        target,
        sceneId,
        aspectRatio: target === "thumbnail" ? "16:9" : isShort ? "9:16" : "16:9",
      }),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(
        typeof payload?.error === "string" ? payload.error : "Image generation failed.",
      );
    }
    const validResult =
      target === "scene" ? payload?.sceneId === sceneId : typeof payload?.thumbnailId === "string";
    if (!validResult || payload?.target !== target || payload?.status !== "COMPLETED") {
      throw new Error("The image provider returned an unexpected result.");
    }
  };
  const generateSceneImage = (sceneId: string) => generateImageAsset("scene", sceneId);
  const generateThumbnail = () => generateImageAsset("thumbnail");

  const renderShortMp4 = async (shortIndex: number) => {
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !sessionData.session?.access_token) {
      throw new Error("Your session expired. Sign in again before rendering.");
    }
    const formData = new FormData();
    formData.append("projectId", id);
    formData.append("shortIndex", String(shortIndex));
    formData.append("aspectRatio", "9:16");
    formData.append("burnCaptions", "true");
    formData.append("kineticCaptions", "true");
    const response = await fetch("/api/render-video", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${sessionData.session.access_token}`,
      },
      body: formData,
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload?.ok) {
      throw new Error(
        typeof payload?.error === "string" ? payload.error : "Could not start Short render.",
      );
    }
    setTab("Render Video");
  };

  const [batchImageProgress, setBatchImageProgress] = useState<{
    current: number;
    total: number;
    active: boolean;
    errorCount: number;
  } | null>(null);
  const cancelBatchRef = useRef(false);

  const handleGenerateAllSceneImages = async (
    scenesToGenerate: { id: string; scene_number: number; image_url?: string | null }[],
    forceAll = false,
  ) => {
    const targets = forceAll ? scenesToGenerate : scenesToGenerate.filter((s) => !s.image_url);

    if (targets.length === 0) return;

    cancelBatchRef.current = false;
    setBatchImageProgress({ current: 0, total: targets.length, active: true, errorCount: 0 });
    setError("");

    let errors = 0;
    let lastError = "";
    for (let i = 0; i < targets.length; i++) {
      if (cancelBatchRef.current) break;
      const s = targets[i]!;
      setBatchImageProgress({
        current: i + 1,
        total: targets.length,
        active: true,
        errorCount: errors,
      });
      try {
        await generateSceneImage(s.id);
        await qc.invalidateQueries({ queryKey: ["project", id] });
      } catch (err) {
        console.error(`Failed to generate image for scene ${s.scene_number}:`, err);
        errors++;
        lastError = err instanceof Error ? err.message : "Image generation failed.";
        if (/402|payment|credits|429|quota|rate limit/i.test(lastError)) {
          cancelBatchRef.current = true;
          break;
        }
      }
    }

    setBatchImageProgress(null);
    await qc.invalidateQueries({ queryKey: ["project", id] });
    if (errors > 0) {
      setError(
        `${lastError} Batch stopped after ${errors} failed image(s). Add provider credits/quota or choose a working image model in Settings.`,
      );
    }
  };

  if (isLoading)
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading the project…
      </p>
    );
  if (loadError) return <p className="text-sm text-destructive">{(loadError as Error).message}</p>;
  if (!data) return null;

  const {
    project,
    script,
    scenes,
    thumbnails,
    metadata,
    factChecks,
    research,
    qualityChecks,
    captions,
  } = data;
  const pipeline = (project.pipeline ?? {}) as Record<string, any>;
  const operator = describeOperatorStatus(
    project.bg_error ||
      (project.bg_status === "blocked" ||
      project.bg_status === "failed" ||
      project.bg_status === "done"
        ? project.bg_note
        : null),
  );
  const shortPackages = (pipeline["shorts"]?.["shorts"] ?? []) as any[];
  const researchPackageClaimIds = new Set<string>(
    (data.researchPackage?.claim_ids ?? []) as string[],
  );
  const researchPackageClaims = (data.claims as any[]).filter((claim) =>
    researchPackageClaimIds.has(claim.id),
  );
  const allResearchClaimsVerified =
    researchPackageClaims.length > 0 &&
    researchPackageClaims.every((claim) => claim.status === "verified");
  const researchUnresolvedQuestions = Array.isArray(data.researchPackage?.unresolved_questions)
    ? data.researchPackage.unresolved_questions
        .filter(
          (question): question is string =>
            typeof question === "string" &&
            question !==
              "Research quotations and claims remain unverified until a human reviewer approves the evidence.",
        )
        .filter(
          (question) =>
            !(
              allResearchClaimsVerified &&
              /^\d+ claim\(s\) have contradictory source evidence\.$/.test(question)
            ),
        )
    : [];
  const researchApprovalReady =
    data.researchPackage?.review_status === "review_required" &&
    (data.researchPackage.completeness_score ?? 0) >= 70 &&
    researchPackageClaims.length > 0 &&
    allResearchClaimsVerified &&
    researchUnresolvedQuestions.length === 0;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-3xl leading-tight tracking-tight">{project.title}</h1>
            {isShort && (
              <span className="rounded bg-primary/15 text-primary text-xs font-mono px-2 py-0.5 uppercase tracking-wider font-semibold">
                ⚡ Standalone Short Pipeline
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {isShort ? "60s Vertical (9:16)" : `${project.duration_minutes} min`} ·{" "}
            {project.content_pillar ?? "no pillar"} · {scenes.length} scenes ·{" "}
            {script?.word_count ?? 0} words
          </p>
        </div>

        {/* Universal Fix Button */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleAutoRepair}
            disabled={isRepairing}
            className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-4 py-2 text-xs font-semibold text-foreground hover:bg-accent disabled:opacity-50 transition-colors shadow-sm"
            title="Repair project records, then rerun fact-checking and final quality verification. AI provider charges may apply."
          >
            {isRepairing ? (
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
            ) : (
              <Wrench className="h-4 w-4 text-primary" />
            )}
            <span>{isRepairing ? "Fixing Project..." : "Fix Project"}</span>
          </button>
        </div>
      </div>

      {/* Auto-Repair Report Banner */}
      {repairReport && (
        <div
          className={`mt-4 rounded-xl border p-4 space-y-2 ${
            repairReport.success
              ? "border-emerald-500/30 bg-emerald-500/10"
              : "border-amber-500/40 bg-amber-500/10"
          }`}
        >
          <div className="flex items-center justify-between">
            <div
              className={`flex items-center gap-2 text-xs font-bold ${
                repairReport.success ? "text-emerald-400" : "text-amber-400"
              }`}
            >
              {repairReport.success ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0" />
              )}
              <span>{repairReport.success ? "Repair verified" : "Repair needs attention"}</span>
            </div>
            <button
              type="button"
              onClick={() => setRepairReport(null)}
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              Dismiss
            </button>
          </div>
          <p className="text-xs text-muted-foreground">{repairReport.message}</p>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            Final quality status: {repairReport.qualityStatus}
          </p>
          <ul className="text-xs text-muted-foreground space-y-1 list-disc list-inside">
            {repairReport.fixedIssues.map((issue, idx) => (
              <li key={idx} className="text-foreground/90 font-medium">
                {issue}
              </li>
            ))}
          </ul>
          {repairReport.unresolvedIssues.length > 0 && (
            <ul className="text-xs text-amber-200 space-y-1 list-disc list-inside">
              {repairReport.unresolvedIssues.map((issue, idx) => (
                <li key={idx}>{issue}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Production Issue or State Mismatch Banner */}
      {(operator ||
        project.bg_status === "failed" ||
        project.bg_status === "blocked" ||
        project.bg_error ||
        error ||
        (pipeline["qc"] === "NEEDS_ATTENTION" && isIncomplete(pipeline))) && (
        <div
          className={`mt-4 rounded-xl border p-4 space-y-3 ${
            operator?.tone === "waiting" || operator?.tone === "progress"
              ? "border-amber-500/40 bg-amber-500/10"
              : "border-destructive/40 bg-destructive/10"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div
                className={`flex items-center gap-2 font-semibold text-xs ${
                  operator?.tone === "waiting" || operator?.tone === "progress"
                    ? "text-amber-200"
                    : "text-destructive"
                }`}
              >
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>
                  {operator?.title ?? "Production Issue or State Mismatch Detected"}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                {operator?.detail ||
                  project.bg_error ||
                  error ||
                  "A production step encountered an error or is out of sync."}
              </p>
            </div>
            {operator?.tone === "waiting" || operator?.tone === "progress" ? null : (
            <button
              type="button"
              onClick={handleAutoRepair}
              disabled={isRepairing}
              className="inline-flex items-center gap-1.5 rounded-md bg-destructive px-3.5 py-1.5 text-xs font-bold text-destructive-foreground hover:bg-destructive/90 shadow transition-all"
            >
              {isRepairing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Wrench className="h-3.5 w-3.5" />
              )}
              <span>{isRepairing ? "Fixing Everything..." : "Fix Everything"}</span>
            </button>
            )}
          </div>
        </div>
      )}

      <div className="mt-5 flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`rounded-full border px-4 py-1.5 text-xs font-semibold ${
              tab === t
                ? "border-foreground bg-foreground text-background"
                : "border-border text-muted-foreground hover:bg-accent"
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {error && <p className="mt-4 text-xs text-destructive">{error}</p>}

      {tab === "Overview" && (
        <div className="mt-6 grid gap-4">
          <Card title="Publish safety gate">
            {!data.publishingGate?.available ? (
              <p className="text-sm text-destructive">
                Publishing is unavailable until migrations 0007 and 0008 are applied.{" "}
                {data.publishingGate?.error}
              </p>
            ) : data.publishingGate.blockers.filter((blocker) => blocker.blocker_count > 0).length >
              0 ? (
              <ul className="grid gap-2 text-sm">
                {data.publishingGate.blockers
                  .filter((blocker) => blocker.blocker_count > 0)
                  .map((blocker) => (
                    <li
                      key={blocker.category}
                      className="rounded-md border border-destructive/30 bg-destructive/10 p-3"
                    >
                      <span className="font-semibold text-destructive">
                        {blocker.category.replaceAll("_", " ")}
                      </span>
                      <span className="ml-2 text-xs text-muted-foreground">
                        {blocker.blocker_count} blocker(s)
                      </span>
                      <p className="mt-1 text-xs text-muted-foreground">{blocker.details}</p>
                    </li>
                  ))}
              </ul>
            ) : (
              <p className="text-sm text-emerald-500">
                The latest render passes the current publish checks.
              </p>
            )}
          </Card>
          <Card title="Pipeline">
            <ul className="grid gap-2 text-sm">
              {(
                [
                  ["Research & angle", "foundation"],
                  ["Script", "script"],
                  ["Fact check", "fact_check"],
                  ["Storyboard", "storyboard"],
                  ["YouTube pack", "metadata"],
                  ["Short-form videos", "shorts"],
                  ["Captions", "captions"],
                  ["Final quality check", "qc"],
                ] as [string, string][]
              ).map(([label, key]) => (
                <li key={key} className="flex items-center gap-2">
                  {pipeline[key] ? (
                    <Check className="h-4 w-4" />
                  ) : (
                    <span className="block h-4 w-4 rounded-full border border-border" />
                  )}
                  <span className={pipeline[key] ? "" : "text-muted-foreground"}>{label}</span>
                </li>
              ))}
            </ul>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {(isIncomplete(pipeline) || pipeline["qc"] === "NEEDS_ATTENTION") && (
                <ContinueButton projectId={project.id} showSteps />
              )}
              <button
                type="button"
                onClick={handleAutoRepair}
                disabled={isRepairing}
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-2 text-xs font-semibold hover:bg-accent disabled:opacity-50 transition-colors"
                title="Repair project records, then rerun fact-checking and final quality verification. AI provider charges may apply."
              >
                {isRepairing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                ) : (
                  <Wrench className="h-3.5 w-3.5 text-primary" />
                )}
                <span>Fix & Reconcile</span>
              </button>
            </div>
          </Card>
          <ProductionEventsPanel projectId={id} />

          {research && (
            <Card title="Angle & audience">
              <p className="text-sm">{research.angle}</p>
              <p className="mt-2 text-sm text-muted-foreground">{research.angle_reason}</p>
              <p className="mt-3 text-xs text-muted-foreground">
                Audience: {research.audience} — {research.audience_problem}
              </p>
            </Card>
          )}

          {factChecks.length > 0 && (
            <Card title={`Fact check — ${factChecks.length} claims`}>
              <ul className="grid gap-2 text-sm">
                {factChecks.map((f) => (
                  <li key={f.id}>
                    <span className="mr-2 rounded-full border border-border px-2 py-0.5 text-[10px] font-semibold uppercase">
                      {f.status.replace("_", " ")}
                    </span>
                    {f.claim}
                    {f.note && (
                      <span className="block text-xs text-muted-foreground">{f.note}</span>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card title="Final quality check">
            {qualityChecks[0] ? (
              <>
                <p className="text-sm font-semibold">
                  {qualityChecks[0].status === "READY_TO_RENDER" ||
                  qualityChecks[0].status === "READY_FOR_CAPCUT"
                    ? "Ready to render; publishing gates still apply"
                    : "Needs attention — resolve blocking findings"}
                </p>
                <ul className="mt-2 grid gap-1 text-sm text-muted-foreground">
                  {(
                    (qualityChecks[0].findings ?? []) as {
                      area: string;
                      verdict: string;
                      note: string;
                    }[]
                  ).map((f, i) => (
                    <li key={i}>
                      <span className="font-semibold text-foreground">{f.verdict}</span> · {f.area}{" "}
                      — {f.note}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">Not run yet.</p>
            )}
            <Action
              busy={busy === "qc"}
              onClick={() => act("qc", () => finalQc({ data: { projectId: id, force: true } }))}
            >
              <RefreshCw className="h-3.5 w-3.5" /> Run quality check
            </Action>
          </Card>
        </div>
      )}

      {tab === "Sources & Rights" && (
        <div className="mt-6 grid gap-4">
          <Card title="Media discovery and rights review">
            <ProjectMediaRightsPanel projectId={id} />
          </Card>
          <Card title="Research workflow">
            <p className="text-sm text-muted-foreground">
              Choose a niche intelligence pack, capture source snapshots, review exact claim
              quotations, then approve the research package before script generation.
            </p>
            <div className="mt-3 flex flex-wrap items-end gap-3">
              <label className="grid gap-1 text-xs font-medium">
                Source provider
                <select
                  value={researchSettings.provider}
                  onChange={(event) =>
                    setResearchSettings((current) => ({
                      ...current,
                      provider: event.target.value as "multi" | "mediawiki" | "openalex" | "arxiv",
                    }))
                  }
                  className="rounded-md border border-border bg-background px-3 py-2 text-sm"
                >
                  <option value="multi">Multi-source (Wikipedia + OpenAlex + arXiv)</option>
                  <option value="mediawiki">Wikipedia (MediaWiki)</option>
                  <option value="openalex">OpenAlex (Academic papers)</option>
                  <option value="arxiv">arXiv (Preprints)</option>
                </select>
              </label>
              <label className="grid gap-1 text-xs font-medium">
                Niche pack
                <select
                  value={selectedNichePackId}
                  onChange={(event) => setSelectedNichePackId(event.target.value)}
                  className="min-w-60 rounded-md border border-border bg-background px-3 py-2 text-sm"
                >
                  {NICHE_PACKS.map((pack) => (
                    <option key={pack.id} value={pack.id}>
                      {pack.displayName}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1 text-xs font-medium">
                Max requests
                <select
                  value={researchSettings.maxRequests}
                  onChange={(event) =>
                    setResearchSettings((current) => ({
                      ...current,
                      maxRequests: event.target.value,
                    }))
                  }
                  className="rounded-md border border-border bg-background px-3 py-2 text-sm"
                >
                  <option value="2">2</option>
                  <option value="4">4</option>
                  <option value="6">6</option>
                </select>
              </label>
              <label className="grid gap-1 text-xs font-medium">
                Minimum sources
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={researchSettings.minimumSourceCount}
                  onChange={(event) =>
                    setResearchSettings((current) => ({
                      ...current,
                      minimumSourceCount: event.target.value,
                    }))
                  }
                  className="w-24 rounded-md border border-border bg-background px-3 py-2 text-sm"
                />
              </label>
              <label className="grid gap-1 text-xs font-medium">
                Minimum primary sources (%)
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={researchSettings.minimumPrimarySourcePercent}
                  onChange={(event) =>
                    setResearchSettings((current) => ({
                      ...current,
                      minimumPrimarySourcePercent: event.target.value,
                    }))
                  }
                  className="w-28 rounded-md border border-border bg-background px-3 py-2 text-sm"
                />
              </label>
              <label className="grid gap-1 text-xs font-medium">
                Freshness window (days; blank uses niche default)
                <input
                  type="number"
                  min={1}
                  max={3650}
                  value={researchSettings.freshnessWindowDays}
                  onChange={(event) =>
                    setResearchSettings((current) => ({
                      ...current,
                      freshnessWindowDays: event.target.value,
                    }))
                  }
                  className="w-32 rounded-md border border-border bg-background px-3 py-2 text-sm"
                />
              </label>
              <label className="grid gap-1 text-xs font-medium">
                Language / region
                <input
                  value={researchSettings.languageRegion}
                  onChange={(event) =>
                    setResearchSettings((current) => ({
                      ...current,
                      languageRegion: event.target.value,
                    }))
                  }
                  className="w-28 rounded-md border border-border bg-background px-3 py-2 text-sm"
                />
              </label>
              <span className="pb-2 text-xs text-muted-foreground">
                Open-access search (OpenAlex / arXiv / Wikimedia) + optional HTTPS reference URLs ·
                human review required
              </span>
              <label className="grid w-full gap-1 text-xs font-medium">
                Optional HTTPS reference URLs (one per line, up to 5)
                <textarea
                  rows={2}
                  value={researchSettings.referenceUrlsText}
                  onChange={(event) =>
                    setResearchSettings((current) => ({
                      ...current,
                      referenceUrlsText: event.target.value,
                    }))
                  }
                  placeholder="https://example.org/primary-source-article"
                  className="w-full rounded-md border border-border bg-background px-3 py-2 text-xs font-mono"
                />
              </label>
              {project.channel_id && (
                <label className="flex items-center gap-2 pb-2 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={saveChannelResearchDefault}
                    onChange={(event) => setSaveChannelResearchDefault(event.target.checked)}
                  />
                  Save as channel default
                </label>
              )}
              <Action
                busy={busy === "research"}
                onClick={() =>
                  act("research", () =>
                    collectResearch({
                      data: {
                        projectId: id,
                        nichePackId: selectedNichePackId,
                        researchSettings: {
                          provider: researchSettings.provider,
                          maxRequests: Number(researchSettings.maxRequests),
                          maxCostUsd: 0,
                          ...(researchSettings.freshnessWindowDays.trim()
                            ? { freshnessWindowDays: Number(researchSettings.freshnessWindowDays) }
                            : {}),
                          minimumSourceCount: Number(researchSettings.minimumSourceCount),
                          minimumPrimarySourceRatio:
                            Number(researchSettings.minimumPrimarySourcePercent) / 100,
                          languageRegion: researchSettings.languageRegion,
                          humanReviewMode: true,
                        },
                        referenceUrls: researchSettings.referenceUrlsText
                          .split(/\r?\n/)
                          .map((u) => u.trim())
                          .filter(Boolean)
                          .slice(0, 5),
                        saveAsChannelDefault: saveChannelResearchDefault,
                      },
                    }),
                  )
                }
              >
                <RefreshCw className="h-3.5 w-3.5" /> Collect / refresh research
              </Action>
            </div>
            {data.researchPackage ? (
              <div className="mt-4 grid gap-3 rounded-lg border border-border p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">
                    {data.researchPackage.niche_pack_id} ·{" "}
                    {data.researchPackage.review_status.replace("_", " ")}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    Completeness {data.researchPackage.completeness_score ?? 0}% · primary sources{" "}
                    {Math.round(Number(data.researchPackage.primary_source_ratio ?? 0) * 100)}%
                  </span>
                </div>
                {Array.isArray(data.researchPackage.research_questions) && (
                  <div>
                    <p className="text-xs font-semibold">Research questions</p>
                    <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
                      {data.researchPackage.research_questions
                        .filter((question): question is string => typeof question === "string")
                        .map((question, index) => (
                          <li key={`${index}-${question}`}>{question}</li>
                        ))}
                    </ul>
                  </div>
                )}
                {researchUnresolvedQuestions.length > 0 && (
                  <ul className="list-disc space-y-1 pl-5 text-xs text-amber-700 dark:text-amber-300">
                    {researchUnresolvedQuestions.map((question, index) => (
                      <li key={`${index}-${question}`}>{question}</li>
                    ))}
                  </ul>
                )}
                {data.researchPackage.review_status === "review_required" && (
                  <div className="flex flex-wrap gap-2">
                    <Action
                      busy={busy === "research-auto-approval"}
                      onClick={() =>
                        act("research-auto-approval", async () => {
                          const res = await autoApproveResearch({ data: { projectId: id } });
                          if (!res.approved) {
                            throw new Error(
                              res.reason ??
                                "Could not auto-approve research package; review remaining claims manually.",
                            );
                          }
                        })
                      }
                    >
                      <Sparkles className="h-3.5 w-3.5" /> Auto-approve verified research
                    </Action>
                    <Action
                      busy={busy === "research-approval"}
                      disabled={!researchApprovalReady}
                      onClick={() =>
                        act("research-approval", () => approveResearch({ data: { projectId: id } }))
                      }
                    >
                      <Check className="h-3.5 w-3.5" /> Approve reviewed research
                    </Action>
                  </div>
                )}
              </div>
            ) : (
              <p className="mt-3 text-xs text-muted-foreground">
                No source-backed research package yet. Apply migration 0009 if the research controls
                are unavailable.
              </p>
            )}
          </Card>

          <Card title={`Research claims — ${researchPackageClaims.length}`}>
            {researchPackageClaims.length > 0 ? (
              <ul className="grid gap-3">
                {researchPackageClaims.map((claim) => {
                  const evidenceRows = (data.claimEvidence as any[]).filter(
                    (evidence) => evidence.claim_id === claim.id,
                  );
                  return (
                    <li key={claim.id} className="rounded-md border border-border p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-medium">{claim.claim_text}</p>
                        <span className="rounded-full border border-border px-2 py-0.5 text-[10px] uppercase">
                          {claim.status.replace("_", " ")}
                        </span>
                      </div>
                      {evidenceRows.length ? (
                        <ul className="mt-2 grid gap-2">
                          {evidenceRows.map((evidence) => (
                            <li
                              key={evidence.id}
                              className="rounded border border-border/70 p-2 text-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span>
                                  {evidence.support_position} · {evidence.reviewer_decision}
                                </span>
                                {evidence.reviewer_decision === "pending" && (
                                  <span className="flex gap-2">
                                    <button
                                      type="button"
                                      disabled={busy === `evidence-${evidence.id}`}
                                      className="rounded border border-emerald-600/40 px-2 py-1 text-emerald-700 disabled:opacity-50 dark:text-emerald-300"
                                      onClick={() =>
                                        act(`evidence-${evidence.id}`, () =>
                                          reviewEvidence({
                                            data: {
                                              projectId: id,
                                              claimId: claim.id,
                                              evidenceId: evidence.id,
                                              decision: "accepted",
                                            },
                                          }),
                                        )
                                      }
                                    >
                                      Accept
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy === `evidence-${evidence.id}`}
                                      className="rounded border border-destructive/40 px-2 py-1 text-destructive disabled:opacity-50"
                                      onClick={() =>
                                        act(`evidence-${evidence.id}`, () =>
                                          reviewEvidence({
                                            data: {
                                              projectId: id,
                                              claimId: claim.id,
                                              evidenceId: evidence.id,
                                              decision: "rejected",
                                            },
                                          }),
                                        )
                                      }
                                    >
                                      Reject
                                    </button>
                                  </span>
                                )}
                              </div>
                              {evidence.quotation && <p className="mt-2">“{evidence.quotation}”</p>}
                              {evidence.location && (
                                <p className="mt-1 text-muted-foreground">
                                  Location: {evidence.location}
                                </p>
                              )}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="mt-2 text-xs text-muted-foreground">No captured evidence.</p>
                      )}
                      <div className="mt-3 grid gap-2">
                        <label className="grid gap-1 text-xs text-muted-foreground">
                          Reviewer reason if this claim should not be used in the script
                          <textarea
                            value={claimExclusionNotes[claim.id] ?? ""}
                            disabled={data.researchPackage?.review_status !== "review_required"}
                            onChange={(event) =>
                              setClaimExclusionNotes((current) => ({
                                ...current,
                                [claim.id]: event.target.value,
                              }))
                            }
                            maxLength={2000}
                            rows={2}
                            className="rounded-md border border-border bg-background px-3 py-2 text-foreground"
                          />
                        </label>
                        <Action
                          busy={busy === `exclude-${claim.id}`}
                          disabled={
                            data.researchPackage?.review_status !== "review_required" ||
                            (claimExclusionNotes[claim.id] ?? "").trim().length < 8
                          }
                          onClick={() =>
                            act(`exclude-${claim.id}`, () =>
                              excludeClaim({
                                data: {
                                  projectId: id,
                                  claimId: claim.id,
                                  reviewerNote: claimExclusionNotes[claim.id] ?? "",
                                },
                              }),
                            )
                          }
                        >
                          Exclude claim from this research package
                        </Action>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">No structured research claims yet.</p>
            )}
            {(data.claims as any[]).some(
              (claim) => claim.status === "unsupported" && claim.reviewed_by,
            ) && (
              <div className="mt-4 border-t border-border pt-3">
                <p className="text-xs font-semibold">Claims excluded by reviewer</p>
                <ul className="mt-2 grid gap-2 text-xs text-muted-foreground">
                  {(data.claims as any[])
                    .filter((claim) => claim.status === "unsupported" && claim.reviewed_by)
                    .map((claim) => (
                      <li key={claim.id}>
                        <span className="font-medium text-foreground">{claim.claim_text}</span>
                        <span className="ml-2">{claim.reviewer_note}</span>
                      </li>
                    ))}
                </ul>
              </div>
            )}
          </Card>

          <Card title="Publishing blockers">
            {!data?.publishingGate.available ? (
              <p className="text-sm text-destructive">
                {data?.publishingGate.error ?? "Publish safety gate is unavailable."}
              </p>
            ) : data.publishingGate.blockers.filter((blocker) => blocker.blocker_count > 0).length >
              0 ? (
              <ul className="grid gap-2 text-sm">
                {data.publishingGate.blockers
                  .filter((blocker) => blocker.blocker_count > 0)
                  .map((blocker) => (
                    <li
                      key={blocker.category}
                      className="rounded-md border border-destructive/30 bg-destructive/10 p-3"
                    >
                      <span className="font-semibold text-destructive">
                        {blocker.category.replace("_", " ")}
                      </span>
                      <span className="ml-2 text-xs text-muted-foreground">
                        {blocker.blocker_count} blocker(s)
                      </span>
                      <p className="mt-1 text-xs text-muted-foreground">{blocker.details}</p>
                    </li>
                  ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">
                No rights, claim, or technical-quality blockers found in the foundation tables.
              </p>
            )}
          </Card>

          <Card title={`Research sources — ${(data?.researchSources ?? []).length}`}>
            {(data?.researchSources ?? []).length > 0 ? (
              <ul className="grid gap-3 text-sm">
                {(data?.researchSources ?? []).map((source: any) => (
                  <li key={source.id} className="rounded-md border border-border p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold">
                        {source.title || source.source_url || "Untitled source"}
                      </span>
                      <span className="rounded-full border border-border px-2 py-0.5 text-[10px] uppercase">
                        {source.verification_status?.replace("_", " ")}
                      </span>
                    </div>
                    {source.publisher && (
                      <p className="mt-1 text-xs text-muted-foreground">{source.publisher}</p>
                    )}
                    {source.source_url && (
                      <p className="mt-1 break-all text-xs text-muted-foreground">
                        {source.source_url}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">No source records yet.</p>
            )}
          </Card>

          <Card title={`Claim evidence — ${(data?.claimEvidence ?? []).length}`}>
            {(data?.claimEvidence ?? []).length > 0 ? (
              <ul className="grid gap-2 text-sm">
                {(data?.claimEvidence ?? []).map((evidence: any) => (
                  <li key={evidence.id} className="rounded-md border border-border p-3">
                    <div className="flex flex-wrap gap-2 text-xs">
                      <span className="rounded-full border border-border px-2 py-0.5 uppercase">
                        {evidence.support_position}
                      </span>
                      <span className="text-muted-foreground">{evidence.reviewer_decision}</span>
                    </div>
                    {evidence.quotation && <p className="mt-2 text-sm">"{evidence.quotation}"</p>}
                    {evidence.location && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Location: {evidence.location}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">No claim-evidence relationships yet.</p>
            )}
          </Card>

          <Card title={`Media rights — ${(data?.mediaAssets ?? []).length} assets`}>
            {(data?.mediaAssets ?? []).length > 0 ? (
              <ul className="grid gap-2 text-sm">
                {(data?.mediaAssets ?? []).map((asset: any) => {
                  const rights = ((data?.assetRights ?? []) as any[]).find(
                    (record) => record.asset_id === asset.id,
                  );
                  return (
                    <li key={asset.id} className="rounded-md border border-border p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold">{asset.asset_type}</span>
                        <span className="text-xs text-muted-foreground">
                          {rights?.review_status ?? asset.rights_status}
                        </span>
                      </div>
                      {rights?.rights_class && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          Rights: {rights.rights_class.replace("_", " ")}
                        </p>
                      )}
                      {rights?.attribution_text && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          Attribution: {rights.attribution_text}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">No media assets registered yet.</p>
            )}
          </Card>

          <Card title={`Source snapshots — ${(data?.sourceSnapshots ?? []).length}`}>
            {(data?.sourceSnapshots ?? []).length > 0 ? (
              <ul className="grid gap-2 text-sm">
                {(data?.sourceSnapshots ?? []).map((snapshot: any) => (
                  <li key={snapshot.id} className="rounded-md border border-border p-3">
                    <div className="flex flex-wrap justify-between gap-2">
                      <span>{snapshot.capture_status}</span>
                      <span className="text-xs text-muted-foreground">
                        {snapshot.checksum_sha256
                          ? `${snapshot.checksum_sha256.slice(0, 12)}…`
                          : "No checksum"}
                      </span>
                    </div>
                    {snapshot.final_url && (
                      <p className="mt-1 break-all text-xs text-muted-foreground">
                        {snapshot.final_url}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">No source snapshots stored yet.</p>
            )}
          </Card>
        </div>
      )}

      {tab === "Script" && script && (
        <ScriptTab
          key={script.id}
          initial={script.body}
          busy={busy === "script"}
          onSave={(body) => act("script", () => saveScript({ data: { id: script.id, body } }))}
        />
      )}

      {tab === "Storyboard" && (
        <div className="mt-6 grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-display text-lg tracking-tight">STORYBOARD SCENES</h3>
                <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-foreground">
                  {scenes.filter((s) => Boolean(s.image_url)).length} / {scenes.length} Images Ready
                </span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Generate visual scene images for every beat. Uses your preferred compatible image
                model automatically.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {batchImageProgress?.active ? (
                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-2 rounded-md bg-primary/10 px-3 py-2 text-xs font-semibold text-primary">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>
                      Generating Scene {batchImageProgress.current} of {batchImageProgress.total}...
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      cancelBatchRef.current = true;
                    }}
                    className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs font-semibold text-destructive hover:bg-destructive/20"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <>
                  {scenes.some((s) => !s.image_url) ? (
                    <button
                      type="button"
                      disabled={scenes.length === 0}
                      onClick={() => handleGenerateAllSceneImages(scenes, false)}
                      className="flex items-center gap-2 rounded-md bg-foreground px-4 py-2 text-xs font-semibold text-background hover:opacity-90 disabled:opacity-50"
                    >
                      <Sparkles className="h-4 w-4" />
                      <span>
                        Generate All Scene Images ({scenes.filter((s) => !s.image_url).length}{" "}
                        missing)
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={scenes.length === 0}
                      onClick={() => handleGenerateAllSceneImages(scenes, true)}
                      className="flex items-center gap-2 rounded-md border border-border bg-card px-4 py-2 text-xs font-semibold hover:bg-accent disabled:opacity-50"
                    >
                      <RefreshCw className="h-4 w-4" />
                      <span>Regenerate All Scene Images</span>
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          <div className="grid gap-3">
            {scenes.length === 0 && <p className="text-sm text-muted-foreground">No scenes yet.</p>}
            {scenes.map((s) => (
              <article key={s.id} className="rounded-xl border border-border bg-card p-4">
                <p className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
                  Scene {String(s.scene_number).padStart(3, "0")} · {Number(s.duration_seconds)}s ·{" "}
                  {s.emotion} · {s.camera}
                </p>
                <p className="mt-2 text-sm">{s.narration}</p>
                {s.image_url && (
                  <a
                    href={s.image_url}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-3 block max-w-2xl"
                  >
                    <img
                      src={s.image_url}
                      alt={`Generated image for scene ${s.scene_number}`}
                      loading="lazy"
                      className="w-full rounded-lg border border-border object-cover"
                    />
                  </a>
                )}
                <p className="mt-2 text-xs text-muted-foreground">{s.image_prompt}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <CopyButton text={s.image_prompt ?? ""} label="Copy prompt" />
                  <Action
                    busy={busy === `image-${s.id}`}
                    onClick={() => act(`image-${s.id}`, () => generateSceneImage(s.id))}
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                    {s.image_url ? "Regenerate image" : "Generate image"}
                  </Action>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}

      {tab === "Shorts" && (
        <div className="mt-6 grid gap-4">
          <Card title="Short-form spin-offs">
            <p className="text-sm text-muted-foreground">
              Each long-form project includes three standalone vertical-video packages derived from
              its script. Every package includes a voiceover-ready script, a scene-by-scene Google
              Flow prompt, camera-motion notes, a title, description, hashtags, and CTA. Image and
              voice generation are available in the project workflow when OpenRouter models are
              configured.
            </p>
            <p className="mt-2 text-xs text-muted-foreground">
              Shorts are generated once and saved with the project. If you edit the long-form
              script, regenerate the production pipeline to refresh them.
            </p>
            <div className="mt-3">
              <Action
                busy={busy === "shorts"}
                onClick={() =>
                  act("shorts", () => regenShorts({ data: { projectId: id, force: true } }))
                }
              >
                <RefreshCw className="h-3.5 w-3.5" /> Regenerate configured shorts
              </Action>
            </div>
          </Card>
          {shortPackages.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No short-form packages yet. Continue production to generate the configured shorts
              automatically.
            </p>
          ) : (
            shortPackages.map((short, index) => (
              <article
                key={`${short.title}-${index}`}
                className="rounded-xl border border-border bg-card p-4"
              >
                <p className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
                  SHORT {String(index + 1).padStart(2, "0")} · {short.duration_seconds ?? "—"}{" "}
                  seconds · {short.angle}
                </p>
                <h3 className="mt-2 text-lg font-semibold">{short.title}</h3>
                <p className="mt-1 text-sm text-muted-foreground">Hook: {short.hook}</p>
                <div className="mt-3 whitespace-pre-wrap text-sm leading-6">{short.script}</div>
                <p className="mt-3 text-xs text-muted-foreground">{short.description}</p>
                <p className="mt-1 text-xs">{(short.hashtags ?? []).join(" ")}</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <Action
                    busy={busy === `render-short-${index}`}
                    onClick={() => act(`render-short-${index}`, () => renderShortMp4(index))}
                  >
                    <Video className="h-3.5 w-3.5" /> Render 9:16 Short MP4
                  </Action>
                  <Action
                    onClick={() => download(`short-${index + 1}-script.txt`, short.script ?? "")}
                  >
                    <Download className="h-3.5 w-3.5" /> Script
                  </Action>
                  <Action
                    onClick={() =>
                      download(
                        `short-${index + 1}-image-prompts.txt`,
                        (short.scenes ?? [])
                          .map(
                            (scene: any) =>
                              `SCENE ${scene.scene_number} (${scene.duration_seconds}s)\nNARRATION: ${scene.narration}\nIMAGE PROMPT: ${scene.image_prompt}\nNEGATIVE PROMPT: ${scene.negative_prompt}\nCAMERA MOTION: ${scene.camera_motion}\n`,
                          )
                          .join("\n"),
                      )
                    }
                  >
                    <Download className="h-3.5 w-3.5" /> Image prompts
                  </Action>
                  <Action
                    onClick={() =>
                      download(
                        `short-${index + 1}-metadata.txt`,
                        `TITLE: ${short.title}\nANGLE: ${short.angle}\nHOOK: ${short.hook}\nDESCRIPTION: ${short.description}\nHASHTAGS: ${(short.hashtags ?? []).join(" ")}\nCTA: ${short.call_to_action}\n`,
                      )
                    }
                  >
                    <Download className="h-3.5 w-3.5" /> Metadata
                  </Action>
                  <CopyButton
                    text={(short.scenes ?? [])
                      .map((scene: any) => `SCENE ${scene.scene_number}\n${scene.image_prompt}`)
                      .join("\n\n")}
                    label="Copy all image prompts"
                  />
                </div>
                <div className="mt-4 grid gap-3">
                  {(short.scenes ?? []).map((scene: any) => (
                    <div key={scene.scene_number} className="rounded-lg border border-border p-3">
                      <p className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
                        Scene {scene.scene_number} · {scene.duration_seconds}s
                      </p>
                      <p className="mt-1 text-sm">{scene.narration}</p>
                      <p className="mt-2 text-xs text-muted-foreground">{scene.image_prompt}</p>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        Motion: {scene.camera_motion}
                      </p>
                    </div>
                  ))}
                </div>
              </article>
            ))
          )}
        </div>
      )}

      {tab === "Thumbnails" && (
        <div className="mt-6 grid gap-4">
          <Card title="YouTube thumbnails">
            <p className="text-sm text-muted-foreground">
              Generate a 16:9 thumbnail using the saved title, visual style and JAY character
              description. The image is created without text so you can add editable words in your
              video editor. Each click uses an image-generation request.
            </p>
            <div className="mt-4">
              <Action
                busy={busy === "thumbnail"}
                onClick={() => act("thumbnail", () => generateThumbnail())}
              >
                <ImageIcon className="h-3.5 w-3.5" /> Generate thumbnail
              </Action>
            </div>
          </Card>
          {thumbnails.length === 0 ? (
            <p className="text-sm text-muted-foreground">No thumbnails generated yet.</p>
          ) : (
            [...thumbnails].reverse().map((thumbnail) => (
              <article key={thumbnail.id} className="rounded-xl border border-border bg-card p-4">
                <p className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
                  {thumbnail.status} · {thumbnail.emotional_angle ?? "Thumbnail concept"}
                </p>
                {thumbnail.image_url && (
                  <div className="mt-3 space-y-2">
                    <a
                      href={thumbnail.image_url}
                      target="_blank"
                      rel="noreferrer"
                      className="block max-w-3xl"
                    >
                      <img
                        src={thumbnail.image_url}
                        alt={thumbnail.concept ?? "Generated YouTube thumbnail"}
                        loading="lazy"
                        className="w-full rounded-lg border border-border object-cover"
                      />
                    </a>
                    {thumbnail.status === "COMPLETED" && (
                      <button
                        type="button"
                        onClick={() =>
                          setEditingThumbnailId(
                            editingThumbnailId === thumbnail.id ? null : thumbnail.id,
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-xs font-semibold hover:bg-accent"
                      >
                        {editingThumbnailId === thumbnail.id
                          ? "Close Text Overlay Editor"
                          : "Add Text Overlay"}
                      </button>
                    )}
                    {editingThumbnailId === thumbnail.id && (
                      <ThumbnailOverlayEditor
                        projectId={id}
                        thumbnailId={thumbnail.id}
                        suggestedTexts={[
                          ...(Array.isArray(thumbnail.suggested_text)
                            ? thumbnail.suggested_text.filter(
                                (item: unknown): item is string => typeof item === "string",
                              )
                            : []),
                          ...(metadata?.selected_title ? [metadata.selected_title] : []),
                        ]}
                        onClose={() => setEditingThumbnailId(null)}
                        onSaved={() => {
                          setEditingThumbnailId(null);
                          void qc.invalidateQueries({ queryKey: ["project", id] });
                        }}
                      />
                    )}
                  </div>
                )}
                <p className="mt-2 text-sm">{thumbnail.concept}</p>
                <p className="mt-2 whitespace-pre-wrap text-xs text-muted-foreground">
                  {thumbnail.prompt}
                </p>
                {Array.isArray(thumbnail.suggested_text) && thumbnail.suggested_text.length > 0 && (
                  <p className="mt-2 text-xs">
                    Suggested overlay: {(thumbnail.suggested_text as string[]).join(" · ")}
                  </p>
                )}
              </article>
            ))
          )}
        </div>
      )}

      {tab === "YouTube" && (
        <YouTubeTab
          key={metadata?.updated_at ?? "no-metadata"}
          metadata={metadata}
          busy={busy}
          onSave={(patch) => act("meta", () => saveMeta({ data: { project_id: id, ...patch } }))}
          onRegenerate={() => act("regenMeta", () => regenMeta({ data: { projectId: id } }))}
        />
      )}

      {tab === "Render Video" && (
        <RenderVideoTab
          projectId={id}
          projectTitle={project.title ?? "Untitled"}
          scenes={scenes}
          isShort={isShort}
          initialVoiceover={data.voiceover}
          channelId={project.channel_id}
          defaultMetadata={
            metadata
              ? {
                  selected_title: metadata.selected_title,
                  description: metadata.description,
                  tags: Array.isArray(metadata.tags)
                    ? metadata.tags.filter((t): t is string => typeof t === "string")
                    : null,
                }
              : null
          }
          hasProjectThumbnail={thumbnails.some(
            (t) => t.status === "COMPLETED" && Boolean(t.image_url),
          )}
          publishReadiness={data.publishingGate}
        />
      )}

      {tab === "Export" && (
        <div className="mt-6 grid gap-4">
          <Card title="Production asset pack">
            <p className="text-sm text-muted-foreground">
              The ZIP includes generated scene images, thumbnails, script, storyboard, captions, and
              YouTube metadata when available. Image downloads are bounded to 100 MB total to
              protect browser memory. Use the Render Video tab to compose the final MP4 and publish
              to YouTube.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Action
                busy={busy === "zip"}
                onClick={() =>
                  act("zip", async () => {
                    const archive = await buildProductionArchive(data);
                    const safeTitle =
                      String(project.title ?? "production")
                        .normalize("NFKD")
                        .replace(/[^a-zA-Z0-9_-]+/g, "-")
                        .replace(/^-+|-+$/g, "")
                        .slice(0, 70) || "production";
                    downloadBlob(
                      `${safeTitle}-production-assets.zip`,
                      new Blob(
                        [
                          archive.buffer.slice(
                            archive.byteOffset,
                            archive.byteOffset + archive.byteLength,
                          ) as ArrayBuffer,
                        ],
                        { type: "application/zip" },
                      ),
                    );
                  })
                }
              >
                <Package className="h-3.5 w-3.5" /> Download Asset ZIP
              </Action>
              <Action onClick={() => download("script.txt", script?.body ?? "")}>
                <Download className="h-3.5 w-3.5" /> script.txt
              </Action>
              <Action onClick={() => download("captions.srt", captions?.srt ?? "")}>
                <Download className="h-3.5 w-3.5" /> captions.srt
              </Action>
              <Action
                onClick={() =>
                  download(
                    "captions.txt",
                    (captions?.srt ?? "")
                      .split(/\n+/)
                      .filter((l) => l.trim() && !/^\d+$/.test(l.trim()) && !l.includes("-->"))
                      .join("\n"),
                  )
                }
              >
                <Download className="h-3.5 w-3.5" /> captions.txt
              </Action>
              <Action
                onClick={() =>
                  download(
                    "storyboard.txt",
                    scenes
                      .map(
                        (s) =>
                          `SCENE ${String(s.scene_number).padStart(3, "0")} (${s.duration_seconds}s)\nNARRATION: ${s.narration}\nEMOTION: ${s.emotion}\nCAMERA: ${s.camera}\nPROMPT: ${s.image_prompt}\nNEGATIVE: ${s.negative_prompt}\n`,
                      )
                      .join("\n"),
                  )
                }
              >
                <Download className="h-3.5 w-3.5" /> storyboard.txt
              </Action>
              <Action onClick={() => download("description.txt", metadata?.description ?? "")}>
                <Download className="h-3.5 w-3.5" /> description.txt
              </Action>
              <Action
                onClick={() =>
                  download("tags.txt", ((metadata?.tags ?? []) as string[]).join(", "))
                }
              >
                <Download className="h-3.5 w-3.5" /> tags.txt
              </Action>
              <Action
                onClick={() =>
                  download("hashtags.txt", ((metadata?.hashtags ?? []) as string[]).join(" "))
                }
              >
                <Download className="h-3.5 w-3.5" /> hashtags.txt
              </Action>
              <Action
                busy={busy === "caps"}
                onClick={() => act("caps", () => regenCaps({ data: { projectId: id } }))}
              >
                <RefreshCw className="h-3.5 w-3.5" /> Rebuild captions
              </Action>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

function ScriptTab({
  initial,
  onSave,
  busy,
}: {
  initial: string;
  onSave: (body: string) => void;
  busy: boolean;
}) {
  const [body, setBody] = useState(initial);
  return (
    <div className="mt-6 rounded-xl border border-border bg-card p-5">
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={26}
        className="w-full rounded-md border border-border bg-background p-4 text-sm leading-relaxed outline-none focus:border-foreground"
      />
      <p className="mt-2 text-xs text-muted-foreground">
        Saving your script keeps your edited wording and clears dependent assets. Continue
        production to rebuild the fact-check, storyboard, metadata, captions and quality report.
      </p>
      <Action busy={busy} onClick={() => onSave(body)}>
        Save script
      </Action>
    </div>
  );
}

function YouTubeTab({
  metadata,
  onSave,
  onRegenerate,
  busy,
}: {
  metadata: any;
  onSave: (patch: Record<string, unknown>) => void;
  onRegenerate: () => void;
  busy: string;
}) {
  const [title, setTitle] = useState(metadata?.selected_title ?? "");
  const [description, setDescription] = useState(metadata?.description ?? "");
  const [tags, setTags] = useState(((metadata?.tags ?? []) as string[]).join(", "));
  const [hashtags, setHashtags] = useState(((metadata?.hashtags ?? []) as string[]).join(" "));
  const [pinned, setPinned] = useState(metadata?.pinned_comment ?? "");

  if (!metadata) return <p className="mt-6 text-sm text-muted-foreground">No YouTube pack yet.</p>;

  const chapters = (metadata.chapters ?? []) as { time: string; label: string }[];
  const options = (metadata.title_options ?? []) as { title: string; angle: string }[];

  return (
    <div className="mt-6 grid gap-4">
      <Card title="Title options">
        <ul className="grid gap-2">
          {options.map((o) => (
            <li key={o.title} className="flex flex-wrap items-center gap-2 text-sm">
              <button
                type="button"
                onClick={() => setTitle(o.title)}
                className="text-left font-semibold underline underline-offset-4"
              >
                {o.title}
              </button>
              <span className="rounded-full border border-border px-2 py-0.5 text-[10px] uppercase text-muted-foreground">
                {o.angle}
              </span>
            </li>
          ))}
        </ul>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="mt-4 w-full rounded-md border border-border bg-background p-3 text-sm"
        />
      </Card>

      <Card title="Description">
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={10}
          className="w-full rounded-md border border-border bg-background p-3 text-sm"
        />
        <CopyButton text={description} label="Copy description" />
      </Card>

      <Card title="Tags">
        <textarea
          value={tags}
          onChange={(e) => setTags(e.target.value)}
          rows={3}
          className="w-full rounded-md border border-border bg-background p-3 text-sm"
        />
        <CopyButton text={tags} label="Copy tags" />
      </Card>

      <Card title="Hashtags">
        <input
          value={hashtags}
          onChange={(e) => setHashtags(e.target.value)}
          className="w-full rounded-md border border-border bg-background p-3 text-sm"
        />
        <CopyButton text={hashtags} label="Copy hashtags" />
      </Card>

      <Card title="Chapters">
        {chapters.length === 0 ? (
          <p className="text-sm text-muted-foreground">No chapters for this video.</p>
        ) : (
          <pre className="whitespace-pre-wrap text-sm">
            {chapters.map((c) => `${c.time} ${c.label}`).join("\n")}
          </pre>
        )}
      </Card>

      <Card title="Pinned comment">
        <textarea
          value={pinned}
          onChange={(e) => setPinned(e.target.value)}
          rows={3}
          className="w-full rounded-md border border-border bg-background p-3 text-sm"
        />
      </Card>

      <div className="flex flex-wrap gap-2">
        <Action
          busy={busy === "meta"}
          onClick={() =>
            onSave({
              selected_title: title,
              description,
              tags: tags
                .split(",")
                .map((t) => t.trim())
                .filter(Boolean),
              hashtags: hashtags.split(/\s+/).filter(Boolean),
              pinned_comment: pinned,
            })
          }
        >
          Save YouTube pack
        </Action>
        <Action busy={busy === "regenMeta"} onClick={onRegenerate}>
          <RefreshCw className="h-3.5 w-3.5" /> Regenerate
        </Action>
      </div>
    </div>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-card p-5">
      <h2 className="mb-3 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Action({
  children,
  onClick,
  busy,
  disabled,
}: {
  children: React.ReactNode;
  onClick: () => void;
  busy?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy || disabled}
      className="mt-3 inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-xs font-semibold hover:bg-accent disabled:opacity-50"
    >
      {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
      {children}
    </button>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="mt-3 inline-flex items-center gap-2 rounded-md border border-border px-3 py-1.5 text-xs font-semibold hover:bg-accent"
    >
      {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      {copied ? "Copied" : label}
    </button>
  );
}
