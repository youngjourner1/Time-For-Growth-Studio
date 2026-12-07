import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";
import { getDefaultExportBaseDir, getJobState } from "@/lib/rendering/worker";
import { resolveOwnedAssetStoragePath } from "@/lib/rendering/asset-path";
import { getBlockingPublishIssues, getProjectPublishBlockers } from "@/lib/publishing/gates";
import {
  getRenderRightsManifestHash,
  registerAssetBuffer,
  sha256Canonical,
} from "@/lib/publishing/phase1.server";
import { redactSensitiveText } from "@/lib/security/redaction";

const PublishRenderBody = z.object({
  projectId: z.string().uuid(),
  jobId: z.string().min(1).max(120),
  title: z.string().trim().min(1).max(100),
  description: z.string().max(5000).default(""),
  tags: z.array(z.string().trim().min(1).max(100)).max(30).default([]),
  privacyStatus: z.enum(["private", "unlisted", "public"]).default("private"),
  publishAt: z.string().datetime().optional(),
  youtubeChannelId: z.string().min(1).max(64).optional(),
  attachThumbnail: z.boolean().default(true),
  containsSyntheticMedia: z.boolean(),
});

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

async function hashFile(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}

export const Route = createFileRoute("/api/youtube/publish-render")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const authorization = request.headers.get("authorization") ?? "";
        const match = /^Bearer ([^\s,]+)$/.exec(authorization);
        const token = match?.[1];
        if (!token) return jsonError("Authentication token is required.", 401);

        const supabaseUrl = process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"];
        const publishableKey =
          process.env["SUPABASE_PUBLISHABLE_KEY"] || process.env["VITE_SUPABASE_PUBLISHABLE_KEY"];
        if (!supabaseUrl || !publishableKey) {
          return jsonError("Supabase is not configured on the server.", 503);
        }

        const authClient = createClient<Database>(supabaseUrl, publishableKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        const { data: userData, error: userError } = await authClient.auth.getUser(token);
        const userId = userData?.user?.id;
        if (userError || typeof userId !== "string") {
          return jsonError("Session is invalid or expired. Please sign in again.", 401);
        }
        const userClient = createClient<Database>(supabaseUrl, publishableKey, {
          global: { headers: { Authorization: `Bearer ${token}` } },
          auth: { persistSession: false, autoRefreshToken: false },
        });

        let body: z.infer<typeof PublishRenderBody>;
        try {
          body = PublishRenderBody.parse(await request.json());
        } catch (err) {
          return jsonError(
            err instanceof Error ? err.message : "Invalid publish request body.",
            400,
          );
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const admin = supabaseAdmin;

        const { data: project, error: projectError } = await admin
          .from("projects")
          .select("id,user_id,channel_id,title")
          .eq("id", body.projectId)
          .maybeSingle();
        if (projectError || !project || project.user_id !== userId) {
          return jsonError("Project not found in your account.", 404);
        }

        const job = await getJobState(body.jobId);
        let renderManifestId = job?.renderManifestId;
        let resolvedVideoPath: string | null = null;
        let remoteOutputPath: string | null = null;
        let expectedOutputHash: string | null = null;
        if (job) {
          if (job.projectId !== body.projectId) {
            return jsonError("Render job not found for this project.", 404);
          }
          if (job.status !== "completed" || !job.outputVideoPath) {
            return jsonError("Render job must finish before publishing to YouTube.", 400);
          }
          const baseDir = path.resolve(getDefaultExportBaseDir());
          resolvedVideoPath = path.resolve(job.outputVideoPath);
          if (!resolvedVideoPath.startsWith(baseDir + path.sep)) {
            return jsonError("Rendered video path is outside the export workspace.", 400);
          }
        } else {
          const { data: durableJob, error: durableJobError } = await admin
            .from("production_jobs")
            .select("id,project_id,status,input_manifest,output_manifest")
            .eq("id", body.jobId)
            .eq("job_type", "render")
            .maybeSingle();
          if (durableJobError) {
            return jsonError(`Could not load durable render job: ${durableJobError.message}`, 503);
          }
          if (!durableJob || durableJob.project_id !== body.projectId) {
            return jsonError("Render job not found for this project.", 404);
          }
          if (durableJob.status !== "succeeded" || !durableJob.output_manifest) {
            return jsonError("Render job must finish before publishing to YouTube.", 400);
          }
          const outputManifest = durableJob.output_manifest;
          if (
            typeof outputManifest !== "object" ||
            outputManifest === null ||
            Array.isArray(outputManifest)
          ) {
            return jsonError("Durable render output manifest is invalid.", 503);
          }
          const remoteManifest = outputManifest as Record<string, unknown>;
          renderManifestId =
            typeof remoteManifest["renderManifestId"] === "string"
              ? remoteManifest["renderManifestId"]
              : undefined;
          remoteOutputPath =
            typeof remoteManifest["outputPath"] === "string" ? remoteManifest["outputPath"] : null;
          expectedOutputHash =
            typeof remoteManifest["outputHash"] === "string" ? remoteManifest["outputHash"] : null;
        }
        if (!renderManifestId) {
          return jsonError("Render manifest is missing from this job.", 503);
        }
        const { data: manifest, error: manifestError } = await admin
          .from("render_manifests")
          .select("id,status,output_hash,output_path,technical_qc_status")
          .eq("project_id", body.projectId)
          .eq("id", renderManifestId)
          .maybeSingle();
        if (
          manifestError ||
          !manifest ||
          manifest.id !== renderManifestId ||
          manifest.status !== "completed"
        ) {
          return jsonError(
            `Render manifest is missing or unavailable. Apply migrations 0007 and 0008 before publishing${manifestError?.message ? `: ${manifestError.message}` : "."}`,
            503,
          );
        }

        if (resolvedVideoPath) {
          const outputHash = await hashFile(resolvedVideoPath);
          if (manifest.output_hash !== outputHash) {
            return jsonError("Rendered output does not match its completed manifest.", 409);
          }
        } else {
          if (
            !remoteOutputPath ||
            !expectedOutputHash ||
            manifest.output_path !== remoteOutputPath ||
            manifest.output_hash !== expectedOutputHash
          ) {
            return jsonError("Stored render does not match its completed manifest.", 409);
          }
        }

        let thumbnailBytes:
          { bytes: Uint8Array; contentType: "image/png" | "image/jpeg" } | undefined;
        let thumbnailAssetId: string | null = null;
        if (body.attachThumbnail) {
          const { data: latestThumb, error: thumbnailError } = await admin
            .from("thumbnails")
            .select("image_url")
            .eq("project_id", body.projectId)
            .eq("status", "COMPLETED")
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          if (thumbnailError) {
            return jsonError(
              `Could not load the selected thumbnail: ${thumbnailError.message}`,
              500,
            );
          }
          const ref = typeof latestThumb?.image_url === "string" ? latestThumb.image_url : "";
          const prefix = "storage://generated-assets/";
          if (ref.startsWith(prefix)) {
            const objectPath = ref.slice(prefix.length);
            if (
              !objectPath.startsWith(`${userId}/${body.projectId}/`) ||
              objectPath.includes("..")
            ) {
              return jsonError(
                "Selected thumbnail is outside this project’s private storage.",
                403,
              );
            }
            const { data: fileBlob, error: thumbnailDownloadError } = await admin.storage
              .from("generated-assets")
              .download(objectPath);
            if (thumbnailDownloadError || !fileBlob) {
              return jsonError(
                `Could not load the selected thumbnail: ${thumbnailDownloadError?.message ?? "Storage returned no file."}`,
                500,
              );
            }
            if (fileBlob) {
              const bytes = new Uint8Array(await fileBlob.arrayBuffer());
              if (bytes.byteLength > 0 && bytes.byteLength <= 2 * 1024 * 1024) {
                const isPng =
                  bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
                const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
                if (isPng || isJpeg) {
                  thumbnailBytes = {
                    bytes,
                    contentType: isJpeg ? "image/jpeg" : "image/png",
                  };
                  try {
                    const registeredThumbnail = await registerAssetBuffer({
                      supabase: admin,
                      userId,
                      projectId: body.projectId,
                      bytes,
                      assetType: "thumbnail",
                      role: "publish_thumbnail",
                      origin: "generated_project_thumbnail",
                      fileName: `thumbnail.${isJpeg ? "jpg" : "png"}`,
                    });
                    thumbnailAssetId = registeredThumbnail.assetId;
                  } catch (error) {
                    return jsonError(
                      error instanceof Error ? error.message : "Could not register the thumbnail.",
                      503,
                    );
                  }
                }
              }
            }
          }
        }

        let targetYoutubeChannelId = body.youtubeChannelId;
        try {
          const { getYoutubeConnectionStatus } = await import("@/lib/youtube.server");
          const ytStatus = await getYoutubeConnectionStatus(userId);
          if (!targetYoutubeChannelId && project.channel_id) {
            targetYoutubeChannelId = ytStatus.connections.find(
              (connection) => connection.linkedStudioChannelId === project.channel_id,
            )?.channelId;
          }
          targetYoutubeChannelId ??=
            ytStatus.connections.find((connection) => connection.isActive)?.channelId ??
            ytStatus.connections[0]?.channelId;
        } catch (error) {
          return jsonError(
            error instanceof Error
              ? error.message
              : "Could not verify the connected YouTube channel.",
            401,
          );
        }
        if (!targetYoutubeChannelId) {
          return jsonError("Connect a YouTube channel before publishing.", 400);
        }

        let blockers;
        let rightsManifestHash: string;
        const metadataAssetIds = thumbnailAssetId ? [thumbnailAssetId] : [];
        try {
          blockers = await getProjectPublishBlockers(
            userClient,
            body.projectId,
            manifest.id,
            metadataAssetIds,
          );
          rightsManifestHash = await getRenderRightsManifestHash(
            admin,
            manifest.id,
            metadataAssetIds,
          );
        } catch (error) {
          return jsonError(
            error instanceof Error ? error.message : "Publish safety gate is unavailable.",
            503,
          );
        }
        const blockingIssues = getBlockingPublishIssues(blockers);
        if (blockingIssues.length > 0) {
          return Response.json(
            {
              error:
                "Publishing is blocked until every evidence, rights, render, and quality issue is resolved.",
              blockers: blockingIssues,
            },
            { status: 409, headers: { "Cache-Control": "no-store" } },
          );
        }

        const metadataManifest = {
          title: body.title,
          description: body.description,
          tags: body.tags,
          privacyStatus: body.privacyStatus,
          publishAt: body.publishAt ?? null,
          containsSyntheticMedia: body.containsSyntheticMedia,
          channelId: targetYoutubeChannelId,
          metadataAssetIds,
        };
        const metadataHash = sha256Canonical(metadataManifest);
        const idempotencyKey = sha256Canonical({
          projectId: body.projectId,
          renderManifestId: manifest.id,
          platform: "youtube",
          channelId: targetYoutubeChannelId,
          metadataHash,
          rightsManifestHash,
        });
        const { data: existingAttempt, error: existingAttemptError } = await admin
          .from("publish_attempts")
          .select("id,status,platform_operation_id,error_message")
          .eq("idempotency_key", idempotencyKey)
          .maybeSingle();
        if (existingAttemptError) {
          return jsonError(
            `Publish idempotency storage is unavailable. Apply migration 0008: ${existingAttemptError.message}`,
            503,
          );
        }
        if (existingAttempt) {
          if (existingAttempt.status === "succeeded" && existingAttempt.platform_operation_id) {
            return Response.json(
              {
                ok: true,
                video: { id: existingAttempt.platform_operation_id },
                youtubeChannelId: targetYoutubeChannelId,
                idempotent: true,
              },
              { headers: { "Cache-Control": "no-store" } },
            );
          }
          return jsonError(
            `This publish request already has status "${existingAttempt.status}". Check YouTube before retrying${existingAttempt.error_message ? `: ${existingAttempt.error_message}` : "."}`,
            409,
          );
        }

        const { data: attempt, error: attemptError } = await admin
          .from("publish_attempts")
          .insert({
            project_id: body.projectId,
            render_manifest_id: manifest.id,
            idempotency_key: idempotencyKey,
            platform: "youtube",
            channel_id: targetYoutubeChannelId,
            metadata_hash: metadataHash,
            metadata_manifest: metadataManifest,
            rights_manifest_hash: rightsManifestHash,
            metadata_asset_ids: metadataAssetIds,
            status: "uploading",
            approved_by: userId,
            approved_at: new Date().toISOString(),
          })
          .select("id")
          .single();
        if (attemptError || !attempt) {
          if (attemptError?.code === "23505") {
            const racedAttempt = await admin
              .from("publish_attempts")
              .select("id,status,platform_operation_id,error_message")
              .eq("idempotency_key", idempotencyKey)
              .maybeSingle();
            if (racedAttempt.error) {
              return jsonError(
                `A duplicate publish was detected but its result could not be loaded: ${racedAttempt.error.message}`,
                503,
              );
            }
            if (
              racedAttempt.data?.status === "succeeded" &&
              racedAttempt.data.platform_operation_id
            ) {
              return Response.json(
                {
                  ok: true,
                  video: { id: racedAttempt.data.platform_operation_id },
                  youtubeChannelId: targetYoutubeChannelId,
                  idempotent: true,
                },
                { headers: { "Cache-Control": "no-store" } },
              );
            }
            return jsonError(
              `This publish request is already being processed or has an unresolved result${racedAttempt.data?.error_message ? `: ${racedAttempt.data.error_message}` : "."}`,
              409,
            );
          }
          return jsonError(
            `Could not create an idempotent publish attempt: ${attemptError?.message ?? "No attempt ID returned."}`,
            503,
          );
        }

        let remoteTempDir: string | undefined;
        try {
          if (remoteOutputPath) {
            const supabaseOrigin = new URL(supabaseUrl).origin;
            const objectPath = resolveOwnedAssetStoragePath(
              remoteOutputPath,
              supabaseOrigin,
              userId,
              body.projectId,
            );
            if (!objectPath || !objectPath.includes("/render-outputs/")) {
              throw new Error("Stored render is outside the project's private output storage.");
            }
            const { data: videoBlob, error: videoDownloadError } = await admin.storage
              .from("generated-assets")
              .download(objectPath);
            if (videoDownloadError || !videoBlob) {
              throw new Error(
                `Could not download the completed render: ${videoDownloadError?.message ?? "Storage returned no file."}`,
              );
            }
            remoteTempDir = await fs.mkdtemp(path.join(os.tmpdir(), "tfg-publish-render-"));
            resolvedVideoPath = path.join(remoteTempDir, "render.mp4");
            await pipeline(
              Readable.fromWeb(videoBlob.stream() as unknown as NodeReadableStream<Uint8Array>),
              createWriteStream(resolvedVideoPath, { flags: "wx" }),
            );
            if ((await hashFile(resolvedVideoPath)) !== expectedOutputHash) {
              throw new Error("Downloaded render does not match the immutable output checksum.");
            }
          }
          if (!resolvedVideoPath) {
            throw new Error("Completed render file is unavailable.");
          }
          const { publishLocalVideoToYoutube } = await import("@/lib/youtube.server");
          const result = await publishLocalVideoToYoutube(userId, resolvedVideoPath, {
            title: body.title,
            description: body.description,
            tags: body.tags,
            privacyStatus: body.privacyStatus,
            containsSyntheticMedia: body.containsSyntheticMedia,
            ...(body.publishAt !== undefined ? { publishAt: body.publishAt } : {}),
            youtubeChannelId: targetYoutubeChannelId,
            ...(thumbnailBytes !== undefined ? { thumbnailBytes } : {}),
          });
          const completedAttempt = await admin
            .from("publish_attempts")
            .update({
              status: "succeeded",
              platform_operation_id: result.video.id,
              completed_at: new Date().toISOString(),
            })
            .eq("id", attempt.id);
          if (completedAttempt.error) {
            console.error(
              "[youtube-publish] Upload succeeded but attempt state could not be saved.",
              completedAttempt.error,
            );
            return jsonError(
              "YouTube accepted the upload, but its operation ID could not be recorded. Do not retry until you verify the channel.",
              502,
            );
          }
          return Response.json(
            { ok: true, ...result, youtubeChannelId: targetYoutubeChannelId ?? null },
            { headers: { "Cache-Control": "no-store" } },
          );
        } catch (error) {
          const message = redactSensitiveText(
            error instanceof Error ? error.message : "YouTube publish failed.",
          );
          const normalizedError = message.toLowerCase();
          const errorCode = /quotaexceeded|quota exceeded|dailylimit/.test(normalizedError)
            ? "youtube_quota_exceeded"
            : /authorization|invalid_grant|reconnect/.test(normalizedError)
              ? "youtube_oauth_failure"
              : "youtube_upload_failed";
          const failedAttempt = await admin
            .from("publish_attempts")
            .update({
              status: "failed",
              error_code: errorCode,
              error_message: message.slice(0, 2000),
              completed_at: new Date().toISOString(),
            })
            .eq("id", attempt.id);
          if (failedAttempt.error) {
            console.error(
              "[youtube-publish] Could not record failed publish attempt.",
              failedAttempt.error,
            );
          }
          return jsonError(message, 502);
        } finally {
          if (remoteTempDir) {
            try {
              await fs.rm(remoteTempDir, { recursive: true, force: true });
            } catch (cleanupError) {
              console.error(
                "[youtube-publish] Could not remove temporary render download:",
                cleanupError instanceof Error ? cleanupError.message : "Unexpected error.",
              );
            }
          }
        }
      },
    },
  },
});
