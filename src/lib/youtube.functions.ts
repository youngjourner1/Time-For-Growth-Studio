import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";

const privacyStatus = z.enum(["private", "unlisted", "public"]);
const shortText = z.string().trim().min(1).max(100);
const tags = z.array(z.string().trim().min(1).max(100)).max(30);
const optionalChannelId = z.string().min(1).max(64).optional();

export const getYoutubeConnectionStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { getYoutubeConnectionStatus: getStatus } = await import("@/lib/youtube.server");
    return getStatus(context.userId);
  });

export const setActiveYoutubeConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ youtubeChannelId: z.string().min(1).max(64) }).parse(input),
  )
  .handler(async ({ context, data }) => {
    const { setActiveYoutubeChannel } = await import("@/lib/youtube.server");
    await setActiveYoutubeChannel(context.userId, data.youtubeChannelId);
    return { ok: true };
  });

export const linkYoutubeConnectionToStudioChannel = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        youtubeChannelId: z.string().min(1).max(64),
        studioChannelId: z.string().uuid().nullable(),
      })
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    const { linkYoutubeToStudioChannel } = await import("@/lib/youtube.server");
    await linkYoutubeToStudioChannel(context.userId, data.youtubeChannelId, data.studioChannelId);
    return { ok: true };
  });

export const disconnectYoutubeChannel = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ youtubeChannelId: optionalChannelId }).optional().parse(input),
  )
  .handler(async ({ context, data }) => {
    const { disconnectYoutube } = await import("@/lib/youtube.server");
    await disconnectYoutube(context.userId, data?.youtubeChannelId);
    return { ok: true };
  });

export const getYoutubeDashboard = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ youtubeChannelId: optionalChannelId }).optional().parse(input),
  )
  .handler(async ({ context, data }) => {
    const { getYoutubeDashboard: getDashboard } = await import("@/lib/youtube.server");
    return getDashboard(context.userId, data?.youtubeChannelId);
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
        youtubeChannelId: optionalChannelId,
      })
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    const { updateYoutubeVideo: updateVideo } = await import("@/lib/youtube.server");
    const { youtubeChannelId, ...rest } = data;
    return updateVideo(context.userId, {
      ...rest,
      ...(youtubeChannelId !== undefined ? { youtubeChannelId } : {}),
    });
  });

export const createYoutubePlaylist = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        title: shortText,
        description: z.string().max(5000),
        privacyStatus,
        youtubeChannelId: optionalChannelId,
      })
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    const { createYoutubePlaylist: createPlaylist } = await import("@/lib/youtube.server");
    const { youtubeChannelId, ...rest } = data;
    return createPlaylist(context.userId, {
      ...rest,
      ...(youtubeChannelId !== undefined ? { youtubeChannelId } : {}),
    });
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
        youtubeChannelId: optionalChannelId,
      })
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    const { updateYoutubePlaylist: updatePlaylist } = await import("@/lib/youtube.server");
    const { youtubeChannelId, ...rest } = data;
    return updatePlaylist(context.userId, {
      ...rest,
      ...(youtubeChannelId !== undefined ? { youtubeChannelId } : {}),
    });
  });

export const addYoutubeVideoToPlaylist = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        playlistId: z.string().min(1).max(64),
        videoId: z.string().min(1).max(64),
        youtubeChannelId: optionalChannelId,
      })
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    const { addYoutubeVideoToPlaylist: addVideo } = await import("@/lib/youtube.server");
    return addVideo(context.userId, data.playlistId, data.videoId, data.youtubeChannelId);
  });

export const getYoutubeComments = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        videoId: z.string().min(1).max(64),
        youtubeChannelId: optionalChannelId,
      })
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    const { listYoutubeComments } = await import("@/lib/youtube.server");
    return listYoutubeComments(context.userId, data.videoId, data.youtubeChannelId);
  });

export const replyToYoutubeComment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        parentId: z.string().min(1).max(64),
        text: z.string().trim().min(1).max(10000),
        youtubeChannelId: optionalChannelId,
      })
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    const { replyYoutubeComment } = await import("@/lib/youtube.server");
    return replyYoutubeComment(context.userId, data.parentId, data.text, data.youtubeChannelId);
  });

export const moderateYoutubeComment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        commentId: z.string().min(1).max(64),
        moderationStatus: z.enum(["heldForReview", "published", "rejected"]),
        youtubeChannelId: optionalChannelId,
      })
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    const { moderateYoutubeComment: moderateComment } = await import("@/lib/youtube.server");
    return moderateComment(
      context.userId,
      data.commentId,
      data.moderationStatus,
      data.youtubeChannelId,
    );
  });
