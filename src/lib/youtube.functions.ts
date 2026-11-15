import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";

const privacyStatus = z.enum(["private", "unlisted", "public"]);
const shortText = z.string().trim().min(1).max(100);
const tags = z.array(z.string().trim().min(1).max(100)).max(30);

export const getYoutubeConnectionStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { getYoutubeConnectionStatus: getStatus } = await import("@/lib/youtube.server");
    return getStatus(context.userId);
  });

export const disconnectYoutubeChannel = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { disconnectYoutube } = await import("@/lib/youtube.server");
    await disconnectYoutube(context.userId);
    return { ok: true };
  });

export const getYoutubeDashboard = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { getYoutubeDashboard: getDashboard } = await import("@/lib/youtube.server");
    return getDashboard(context.userId);
  });

export const updateYoutubeVideo = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        videoId: z.string().min(1).max(64),
        title: shortText,
        description: z.string().max(5000),
        tags,
        privacyStatus,
      })
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    const { updateYoutubeVideo: updateVideo } = await import("@/lib/youtube.server");
    return updateVideo(context.userId, data);
  });

export const createYoutubePlaylist = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        title: shortText,
        description: z.string().max(5000),
        privacyStatus,
      })
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    const { createYoutubePlaylist: createPlaylist } = await import("@/lib/youtube.server");
    return createPlaylist(context.userId, data);
  });

export const updateYoutubePlaylist = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        playlistId: z.string().min(1).max(64),
        title: shortText,
        description: z.string().max(5000),
        privacyStatus,
      })
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    const { updateYoutubePlaylist: updatePlaylist } = await import("@/lib/youtube.server");
    return updatePlaylist(context.userId, data);
  });

export const addYoutubeVideoToPlaylist = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        playlistId: z.string().min(1).max(64),
        videoId: z.string().min(1).max(64),
      })
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    const { addYoutubeVideoToPlaylist: addVideo } = await import("@/lib/youtube.server");
    return addVideo(context.userId, data.playlistId, data.videoId);
  });

export const getYoutubeComments = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ videoId: z.string().min(1).max(64) }).parse(input))
  .handler(async ({ context, data }) => {
    const { listYoutubeComments } = await import("@/lib/youtube.server");
    return listYoutubeComments(context.userId, data.videoId);
  });

export const replyToYoutubeComment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({ parentId: z.string().min(1).max(64), text: z.string().trim().min(1).max(10000) })
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    const { replyYoutubeComment } = await import("@/lib/youtube.server");
    return replyYoutubeComment(context.userId, data.parentId, data.text);
  });

export const moderateYoutubeComment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        commentId: z.string().min(1).max(64),
        moderationStatus: z.enum(["heldForReview", "published", "rejected"]),
      })
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    const { moderateYoutubeComment: moderateComment } = await import("@/lib/youtube.server");
    return moderateComment(context.userId, data.commentId, data.moderationStatus);
  });
