import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Json } from "@/integrations/supabase/types";
import { describeOperatorStatus } from "@/lib/production/operator-status";
import { collectProjectResearch, DEFAULT_RESEARCH_SETTINGS } from "@/lib/research/research.server";
import { getNichePack, isKnownNichePack } from "@/lib/research/niche-packs";
import { generateProjectImageAsset } from "@/lib/image-generation.server";
import { searchMediaCandidates } from "@/lib/media/providers.server";
import { safeFetchPublicHttps } from "@/lib/research/providers/web-url";
import { createRenderManifest, detectAssetMime, registerAssetBuffer } from "@/lib/publishing/phase1.server";
import { KOKORO_VOICES } from "@/lib/kokoro-voices";
import { EDGE_TTS_VOICES } from "@/lib/edge-tts-voices";
import { generateVoiceover } from "@/lib/voiceover.server";
import { buildTimelineFromBundle, type ProjectBundleInput } from "@/lib/rendering/importer";
import { resolveOwnedAssetStoragePath } from "@/lib/rendering/asset-path";
import { inferRenderFinish } from "@/lib/visual-styles";
import { getBlockingPublishIssues, getProjectPublishBlockers } from "@/lib/publishing/gates";
import type { CoreCtx } from "@/lib/pipeline.functions";

const BUCKET = "generated-assets";

function jsonResult(data: unknown, summary?: string) {
  const text = summary ? `${summary}\n\n${JSON.stringify(data, null, 2)}` : JSON.stringify(data, null, 2);
  return {
    content: [{ type: "text" as const, text }],
  };
}

function errorResult(message: string) {
  return {
    isError: true,
    content: [{ type: "text" as const, text: message }],
  };
}

async function assertProjectOwned(projectId: string, userId: string) {
  const { data: project, error } = await supabaseAdmin
    .from("projects")
    .select("*")
    .eq("id", projectId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(`Could not load project: ${error.message}`);
  if (!project) throw new Error("Project not found in your account.");
  return project;
}

export function createStudioMcpServer(input: {
  userId: string;
  scope?: string;
  appOrigin?: string;
}): McpServer {
  const { userId, appOrigin = "http://localhost:8080" } = input;
  const ctx: CoreCtx = { supabase: supabaseAdmin, userId };

  const server = new McpServer({
    name: "Time-For-Growth-Studio",
    version: "1.0.0",
  });

  server.registerTool(
    "studio_overview",
    {
      title: "Studio Overview",
      description:
        "List channels, recurring characters, and recent video projects with current pipeline status and operator actions.",
      inputSchema: {
        limit: z.number().int().min(1).max(30).default(12),
      },
    },
    async ({ limit }) => {
      const [channelsRes, charsRes, projectsRes] = await Promise.all([
        supabaseAdmin
          .from("channels")
          .select("id,name,niche,niche_pack_id,dna,is_default")
          .eq("user_id", userId)
          .order("created_at", { ascending: false }),
        supabaseAdmin
          .from("characters")
          .select("id,name,channel_id,is_default")
          .eq("user_id", userId),
        supabaseAdmin
          .from("projects")
          .select("id,title,topic,duration_minutes,status,bg_status,bg_note,bg_error,pipeline,updated_at")
          .eq("user_id", userId)
          .order("updated_at", { ascending: false })
          .limit(limit),
      ]);

      const projects = (projectsRes.data ?? []).map((p) => ({
        id: p.id,
        title: p.title,
        topic: p.topic,
        durationMinutes: p.duration_minutes,
        status: p.status,
        bgStatus: p.bg_status,
        bgNote: p.bg_note,
        bgError: p.bg_error,
        operatorAction: describeOperatorStatus(p.bg_error ?? p.bg_note),
        pipelineType:
          p.pipeline && typeof p.pipeline === "object" && !Array.isArray(p.pipeline)
            ? ((p.pipeline as Record<string, unknown>)["type"] ?? "long_form")
            : "long_form",
        workspaceUrl: `${appOrigin}/projects/${p.id}`,
      }));

      return jsonResult(
        {
          channels: channelsRes.data ?? [],
          characters: charsRes.data ?? [],
          projects,
        },
        `Loaded ${(channelsRes.data ?? []).length} channel(s) and ${projects.length} recent project(s).`,
      );
    },
  );

  server.registerTool(
    "studio_list_voices",
    {
      title: "List Free & Neural Voices",
      description: "List Kokoro-82M neural voices and Microsoft Edge-TTS free voices supported by the studio.",
    },
    async () => {
      return jsonResult({
        kokoroConfigured:
          Boolean(process.env["KOKORO_BASE_URL"]?.trim()) ||
          process.env["ENABLE_IN_PROCESS_KOKORO"] === "true",
        kokoroVoices: KOKORO_VOICES,
        edgeTtsVoices: EDGE_TTS_VOICES,
      });
    },
  );

  server.registerTool(
    "studio_create_and_start_project",
    {
      title: "Create & Start Video Project",
      description:
        "Create a new long-form or standalone 9:16 Short project, attach channel DNA, and immediately queue it for background server-side AI production.",
      inputSchema: {
        topic: z.string().min(5).max(300),
        channelId: z.string().uuid().optional(),
        characterId: z.string().uuid().optional(),
        durationMinutes: z.number().int().min(1).max(30).default(8),
        pipelineType: z.enum(["long_form", "standalone_short"]).default("standalone_short"),
        contentPillar: z.string().max(80).optional(),
        instructions: z.string().max(2000).optional(),
        visualStyle: z.string().max(300).optional(),
      },
    },
    async (args) => {
      try {
        let channelId = args.channelId;
        if (!channelId) {
          const { data: defaultChannel } = await supabaseAdmin
            .from("channels")
            .select("id")
            .eq("user_id", userId)
            .order("is_default", { ascending: false })
            .order("created_at", { ascending: true })
            .limit(1)
            .maybeSingle();
          if (!defaultChannel) {
            return errorResult("Create a Channel first before starting a video project.");
          }
          channelId = defaultChannel.id;
        }

        const { data: project, error: createErr } = await supabaseAdmin
          .from("projects")
          .insert({
            user_id: userId,
            channel_id: channelId,
            character_id: args.characterId ?? null,
            title: args.topic,
            topic: args.topic,
            duration_minutes: args.pipelineType === "standalone_short" ? 1 : args.durationMinutes,
            content_pillar: args.contentPillar ?? null,
            instructions: args.instructions ?? null,
            visual_style: args.visualStyle ?? null,
            status: "in_progress",
            pipeline: args.pipelineType === "standalone_short" ? { type: "standalone_short" } : {},
          })
          .select()
          .single();
        if (createErr || !project) {
          return errorResult(`Could not create project: ${createErr?.message ?? "unknown error"}`);
        }

        const inputHash = path
          .basename(`${project.id}${Date.now()}`)
          .padEnd(64, "0")
          .slice(0, 64);
        const { createHash } = await import("node:crypto");
        const manifest: Json = {
          version: 1,
          project: {
            id: project.id,
            channelId,
            title: project.title,
            topic: project.topic,
            durationMinutes: project.duration_minutes,
            nichePackId: project.niche_pack_id,
          },
        };
        const hashHex = createHash("sha256").update(JSON.stringify(manifest)).digest("hex");
        const { error: queueErr } = await supabaseAdmin.rpc("queue_project_production", {
          _project_id: project.id,
          _job_type: "pipeline",
          _input_manifest: manifest,
          _input_hash: hashHex || inputHash,
          _idempotency_key: randomUUID(),
        });
        if (queueErr) {
          return errorResult(`Project created (${project.id}) but queue failed: ${queueErr.message}`);
        }

        return jsonResult(
          {
            projectId: project.id,
            title: project.title,
            pipelineType: args.pipelineType,
            status: "queued",
            workspaceUrl: `${appOrigin}/projects/${project.id}`,
          },
          `Created project "${project.title}" and queued background production. Poll studio_get_project_status for progress.`,
        );
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Failed to start project.");
      }
    },
  );

  server.registerTool(
    "studio_get_project_status",
    {
      title: "Get Project Status & Finished Video Link",
      description:
        "Inspect live production stage, operator guidance, scenes, research status, active render job progress, QC report, and a signed MP4 download URL once rendered.",
      inputSchema: {
        projectId: z.string().uuid(),
      },
    },
    async ({ projectId }) => {
      try {
        const project = await assertProjectOwned(projectId, userId);
        const [scenesRes, voiceRes, renderJobsRes, qcRes, researchRes] = await Promise.all([
          supabaseAdmin
            .from("scenes")
            .select("id,scene_number,duration_seconds,image_url,status")
            .eq("project_id", projectId)
            .order("scene_number"),
          supabaseAdmin
            .from("voiceovers")
            .select("id,provider,voice,status,audio_url")
            .eq("project_id", projectId)
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle(),
          supabaseAdmin
            .from("production_jobs")
            .select("id,status,progress,output_manifest,error_message,created_at,completed_at")
            .eq("project_id", projectId)
            .eq("job_type", "render")
            .order("created_at", { ascending: false })
            .limit(5),
          supabaseAdmin
            .from("quality_checks")
            .select("status,findings,created_at")
            .eq("project_id", projectId)
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle(),
          supabaseAdmin
            .from("research")
            .select("id,provider,review_status,completeness_score,source_ids,claim_ids")
            .eq("project_id", projectId)
            .not("provider", "is", null)
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle(),
        ]);

        const supabaseUrl = process.env["SUPABASE_URL"] || "";
        const storageOrigin = supabaseUrl ? new URL(supabaseUrl).origin : "";
        const renderJobs = await Promise.all(
          (renderJobsRes.data ?? []).map(async (job) => {
            const output =
              job.output_manifest && typeof job.output_manifest === "object" && !Array.isArray(job.output_manifest)
                ? (job.output_manifest as Record<string, unknown>)
                : {};
            let downloadUrl: string | null = null;
            const outRef = output["outputPath"];
            if (job.status === "succeeded" && typeof outRef === "string" && storageOrigin) {
              const objPath = resolveOwnedAssetStoragePath(outRef, storageOrigin, userId, projectId);
              if (objPath) {
                const { data: signed } = await supabaseAdmin.storage
                  .from(BUCKET)
                  .createSignedUrl(objPath, 3600);
                downloadUrl = signed?.signedUrl ?? null;
              }
            }
            return {
              jobId: job.id,
              status: job.status,
              progress: job.progress,
              error: job.error_message,
              completedAt: job.completed_at,
              downloadUrl,
              qualityReport: output["qualityReport"] ?? null,
            };
          }),
        );

        const scenes = scenesRes.data ?? [];
        return jsonResult({
          project: {
            id: project.id,
            title: project.title,
            status: project.status,
            bgStatus: project.bg_status,
            bgNote: project.bg_note,
            bgError: project.bg_error,
            operatorAction: describeOperatorStatus(project.bg_error ?? project.bg_note),
            pipeline: project.pipeline,
            workspaceUrl: `${appOrigin}/projects/${project.id}`,
          },
          research: researchRes.data ?? null,
          editorialQc: qcRes.data ?? null,
          scenesSummary: {
            total: scenes.length,
            withVisualAsset: scenes.filter((s) => Boolean(s.image_url)).length,
          },
          voiceover: voiceRes.data ?? null,
          renderJobs,
        });
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Could not load project status.");
      }
    },
  );

  server.registerTool(
    "studio_collect_research",
    {
      title: "Collect Multi-Source Research",
      description:
        "Gather source snapshots and verbatim factual claims using OpenAlex, arXiv, Wikipedia, and optional HTTPS reference URLs.",
      inputSchema: {
        projectId: z.string().uuid(),
        provider: z.enum(["multi", "mediawiki", "openalex", "arxiv"]).default("multi"),
        nichePackId: z.string().default("universal"),
        referenceUrls: z.array(z.string().url()).max(5).optional(),
        forceRefresh: z.boolean().default(false),
      },
    },
    async (args) => {
      try {
        const project = await assertProjectOwned(args.projectId, userId);
        if (!isKnownNichePack(args.nichePackId)) {
          return errorResult(`Unknown niche pack: ${args.nichePackId}`);
        }
        const pack = getNichePack(args.nichePackId);
        const result = await collectProjectResearch({
          supabase: supabaseAdmin,
          userId,
          projectId: project.id,
          topic: project.topic,
          nichePackId: args.nichePackId,
          settings: {
            ...DEFAULT_RESEARCH_SETTINGS,
            provider: args.provider,
            freshnessWindowDays: pack.freshnessWindowDays,
          },
          forceRefresh: args.forceRefresh,
          referenceUrls: args.referenceUrls ?? [],
        });

        return jsonResult(
          {
            ...result,
            reviewUrl: `${appOrigin}/projects/${project.id}`,
          },
          `Collected ${result.sourceCount} source(s) and ${result.claimCount} claim(s) (score ${result.completenessScore}%). Approve claims in Sources & Rights before long-form scripting.`,
        );
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Research collection failed.");
      }
    },
  );

  server.registerTool(
    "studio_generate_visuals",
    {
      title: "Generate Scene AI Visuals / Thumbnail or Import Stock B-Roll",
      description:
        "Generate missing AI scene images & thumbnail backgrounds, or search/import open-license images & Pexels MP4 B-roll clips onto scenes.",
      inputSchema: {
        projectId: z.string().uuid(),
        mode: z.enum(["ai_missing_scenes", "ai_thumbnail", "stock_search_and_import"]),
        aspectRatio: z.enum(["16:9", "9:16"]).default("16:9"),
        stockProvider: z.enum(["openverse", "wikimedia_commons", "pexels", "pexels_video"]).optional(),
        stockQuery: z.string().max(200).optional(),
        sceneId: z.string().uuid().optional(),
      },
    },
    async (args) => {
      try {
        await assertProjectOwned(args.projectId, userId);

        if (args.mode === "ai_thumbnail") {
          const out = await generateProjectImageAsset({
            admin: supabaseAdmin,
            userId,
            projectId: args.projectId,
            target: "thumbnail",
            aspectRatio: "16:9",
          });
          return jsonResult(out, `Generated thumbnail (${out.thumbnailId}).`);
        }

        if (args.mode === "ai_missing_scenes") {
          const { data: scenes } = await supabaseAdmin
            .from("scenes")
            .select("id,scene_number,image_url")
            .eq("project_id", args.projectId)
            .order("scene_number");
          const targets = (scenes ?? []).filter((s) => !s.image_url).slice(0, 12);
          const generated: string[] = [];
          for (const scene of targets) {
            await generateProjectImageAsset({
              admin: supabaseAdmin,
              userId,
              projectId: args.projectId,
              sceneId: scene.id,
              target: "scene",
              aspectRatio: args.aspectRatio,
            });
            generated.push(scene.id);
          }
          return jsonResult(
            { generatedCount: generated.length, sceneIds: generated },
            `Generated AI images for ${generated.length} scene(s).`,
          );
        }

        // Stock search and import to target scene (or first scene missing media)
        const provider = args.stockProvider ?? "openverse";
        const query = args.stockQuery?.trim();
        if (!query) return errorResult("stockQuery is required for stock_search_and_import.");

        const candidates = await searchMediaCandidates(provider, query, 10);
        const downloadable = candidates.find((c) => Boolean(c.downloadUrl) && c.commercialUseAllowed !== false);
        if (!downloadable || !downloadable.downloadUrl) {
          return errorResult(`No commercially usable downloadable candidate found on ${provider} for "${query}".`);
        }

        let targetSceneId = args.sceneId;
        if (!targetSceneId) {
          const { data: sceneRow } = await supabaseAdmin
            .from("scenes")
            .select("id")
            .eq("project_id", args.projectId)
            .is("image_url", null)
            .order("scene_number")
            .limit(1)
            .maybeSingle();
          targetSceneId = sceneRow?.id;
        }

        const { bytes } = await safeFetchPublicHttps(downloadable.downloadUrl, {
          maxBytes: 45 * 1024 * 1024,
          timeoutMs: 30_000,
        });
        const detected = detectAssetMime(bytes, {
          expectedKind: downloadable.assetKind === "video" ? "video" : "image",
        });
        const isVideo = detected.mimeType.startsWith("video/");
        const registered = await registerAssetBuffer({
          supabase: supabaseAdmin,
          userId,
          projectId: args.projectId,
          bytes,
          assetType: isVideo ? "video" : "image",
          role: isVideo ? "scene-broll" : "scene-image",
          sceneId: targetSceneId ?? null,
          origin: `${downloadable.provider}:${downloadable.providerAssetId}`,
          fileName: `${downloadable.providerAssetId}.${detected.extension}`,
        });

        if (targetSceneId) {
          await supabaseAdmin
            .from("scenes")
            .update({
              image_url: `storage://generated-assets/${registered.storagePath}`,
              status: "COMPLETED",
            })
            .eq("id", targetSceneId)
            .eq("project_id", args.projectId);
        }

        return jsonResult(
          {
            assetId: registered.assetId,
            title: downloadable.title,
            mimeType: detected.mimeType,
            linkedSceneId: targetSceneId ?? null,
          },
          `Imported "${downloadable.title}" (${detected.mimeType}) onto ${targetSceneId ?? "project library"}.`,
        );
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Asset generation/import failed.");
      }
    },
  );

  server.registerTool(
    "studio_synthesize_voiceover",
    {
      title: "Generate Voiceover (Kokoro / Edge-TTS)",
      description: "Synthesize narration with Kokoro-82M or Microsoft Edge-TTS and attach synced captions to the project.",
      inputSchema: {
        projectId: z.string().uuid(),
        voice: z.string().default("kokoro-am_michael"),
      },
    },
    async ({ projectId, voice }) => {
      try {
        await assertProjectOwned(projectId, userId);
        await generateVoiceover(ctx, projectId, voice, `mcp-${projectId}-${Date.now()}`);
        return jsonResult({ projectId, voice, ok: true }, `Voiceover generated using ${voice}.`);
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Voiceover synthesis failed.");
      }
    },
  );

  server.registerTool(
    "studio_render_mp4",
    {
      title: "Queue Durable Skia + FFmpeg MP4 Render",
      description:
        "Package project scenes, Skia kinetic captions/motion graphics, voiceover, and -14 LUFS audio polish into a durable FFmpeg render job.",
      inputSchema: {
        projectId: z.string().uuid(),
        aspectRatio: z.enum(["16:9", "9:16", "1:1"]).optional(),
        qualityPreset: z.enum(["ultrafast", "veryfast", "fast", "medium"]).default("fast"),
      },
    },
    async ({ projectId, aspectRatio, qualityPreset }) => {
      try {
        const project = await assertProjectOwned(projectId, userId);
        const [scenesRes, scriptRes, captionsRes, voiceoverRes] = await Promise.all([
          supabaseAdmin.from("scenes").select("*").eq("project_id", projectId).order("scene_number"),
          supabaseAdmin
            .from("scripts")
            .select("body")
            .eq("project_id", projectId)
            .order("version", { ascending: false })
            .limit(1)
            .maybeSingle(),
          supabaseAdmin.from("captions").select("srt").eq("project_id", projectId).maybeSingle(),
          supabaseAdmin
            .from("voiceovers")
            .select("audio_url")
            .eq("project_id", projectId)
            .eq("status", "COMPLETED")
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle(),
        ]);

        const scenes = scenesRes.data ?? [];
        if (scenes.length === 0) {
          return errorResult("Project has no storyboard scenes yet. Wait for pipeline generation first.");
        }

        const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "tfg-mcp-render-"));
        const assetsDir = path.join(tempDir, "assets");
        await fs.mkdir(assetsDir, { recursive: true });
        const supabaseUrl = process.env["SUPABASE_URL"] || "";
        const storageOrigin = supabaseUrl ? new URL(supabaseUrl).origin : "";

        try {
          let voiceoverPath: string | undefined;
          const voiceRef = voiceoverRes.data?.audio_url;
          if (typeof voiceRef === "string" && storageOrigin) {
            const voiceObjectPath = resolveOwnedAssetStoragePath(voiceRef, storageOrigin, userId, projectId);
            if (voiceObjectPath) {
              const { data: blob } = await supabaseAdmin.storage.from(BUCKET).download(voiceObjectPath);
              if (blob) {
                const ext = path.extname(voiceObjectPath) || ".mp3";
                voiceoverPath = path.join(assetsDir, `voiceover${ext}`);
                await fs.writeFile(voiceoverPath, Buffer.from(await blob.arrayBuffer()));
              }
            }
          }

          const sceneOrigins = new Map<string, string>();
          for (const s of scenes) {
            let loaded = false;
            if (typeof s.image_url === "string" && storageOrigin) {
              const imgObjPath = resolveOwnedAssetStoragePath(s.image_url, storageOrigin, userId, projectId);
              if (imgObjPath) {
                const { data: blob } = await supabaseAdmin.storage.from(BUCKET).download(imgObjPath);
                if (blob) {
                  const ext = path.extname(imgObjPath).toLowerCase() || ".png";
                  await fs.writeFile(
                    path.join(assetsDir, `scene-${String(s.scene_number).padStart(3, "0")}${ext}`),
                    Buffer.from(await blob.arrayBuffer()),
                  );
                  loaded = true;
                }
              }
            }
            sceneOrigins.set(
              s.id || `scene-${s.scene_number}`,
              loaded ? "existing_private_storage_asset" : "render_fallback_or_generated",
            );
          }

          const isShort =
            project.pipeline &&
            typeof project.pipeline === "object" &&
            !Array.isArray(project.pipeline) &&
            (project.pipeline as Record<string, unknown>)["type"] === "standalone_short";

          const bundle: ProjectBundleInput = {
            project: {
              id: project.id,
              title: project.title ?? "Untitled",
              duration_minutes: project.duration_minutes ?? undefined,
              visual_style: project.visual_style,
              pipeline:
                project.pipeline && typeof project.pipeline === "object" && !Array.isArray(project.pipeline)
                  ? (project.pipeline as Record<string, unknown>)
                  : undefined,
            },
            script: scriptRes.data ? { body: scriptRes.data.body } : undefined,
            scenes: scenes.map((s) => ({
              id: s.id,
              scene_number: s.scene_number,
              narration: s.narration,
              duration_seconds: Number(s.duration_seconds) || 5,
              camera: s.camera,
              image_prompt: s.image_prompt,
            })),
            captions: captionsRes.data ? { srt: captionsRes.data.srt } : undefined,
          };

          const jobId = randomUUID();
          const timeline = await buildTimelineFromBundle({
            bundle,
            assetsDir,
            outputDir: tempDir,
            voiceoverFile: voiceoverPath,
            settingsOverride: {
              aspect_ratio: aspectRatio ?? (isShort ? "9:16" : "16:9"),
              burn_captions: true,
              kinetic_captions: true,
              audio_polish: true,
              visual_polish: true,
              visual_finish: inferRenderFinish(project.visual_style),
              auto_sfx: true,
              quality_preset: qualityPreset,
            },
          });
          timeline.output_filename = `mcp_${jobId.slice(0, 8)}.mp4`;

          const manifest = await createRenderManifest({
            supabase: supabaseAdmin,
            userId,
            jobId,
            timeline,
            sceneOrigins,
          });
          const { data: queuedJob, error: queueErr } = await supabaseAdmin.rpc(
            "queue_render_production_job",
            {
              _manifest_id: manifest.id,
              _job_id: jobId,
            },
          );
          if (queueErr) throw new Error(queueErr.message);

          const finalJobId =
            queuedJob &&
            typeof queuedJob === "object" &&
            !Array.isArray(queuedJob) &&
            typeof (queuedJob as Record<string, unknown>)["jobId"] === "string"
              ? ((queuedJob as Record<string, unknown>)["jobId"] as string)
              : jobId;

          return jsonResult(
            {
              projectId,
              jobId: finalJobId,
              manifestId: manifest.id,
              status: "queued",
            },
            `Queued Skia + FFmpeg render job ${finalJobId}. Poll studio_get_project_status for downloadUrl once completed.`,
          );
        } finally {
          await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
        }
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Could not queue MP4 render.");
      }
    },
  );

  server.registerTool(
    "studio_youtube_publish_readiness",
    {
      title: "Check YouTube Publish Readiness & Analytics",
      description:
        "Inspect publishing blockers (research approval, asset rights, QC) and 28-day YouTube channel/video telemetry.",
      inputSchema: {
        projectId: z.string().uuid().optional(),
      },
    },
    async ({ projectId }) => {
      try {
        const analyticsRes = await supabaseAdmin
          .from("youtube_analytics_snapshots")
          .select("youtube_channel_id,video_id,views,estimated_minutes_watched,average_view_duration_seconds,likes,subscriber_change,report_date")
          .eq("user_id", userId)
          .order("sampled_at", { ascending: false })
          .limit(25);

        let blockers: Array<{ category: string; blocker_count: number; details: string }> = [];
        if (projectId) {
          await assertProjectOwned(projectId, userId);
          blockers = getBlockingPublishIssues(await getProjectPublishBlockers(supabaseAdmin, projectId));
        }

        return jsonResult({
          projectPublishUrl: projectId ? `${appOrigin}/projects/${projectId}` : null,
          publishBlockers: blockers,
          analyticsSnapshots: analyticsRes.data ?? [],
        });
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Could not read analytics/readiness.");
      }
    },
  );

  return server;
}
