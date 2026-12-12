import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  CheckCircle2,
  ExternalLink,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  Youtube,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { getWorkspace } from "@/lib/studio.functions";
import {
  addYoutubeVideoToPlaylist,
  createYoutubePlaylist,
  disconnectYoutubeChannel,
  getYoutubeComments,
  getYoutubeConnectionStatus,
  getYoutubeDashboard,
  linkYoutubeConnectionToStudioChannel,
  moderateYoutubeComment,
  replyToYoutubeComment,
  setActiveYoutubeConnection,
  updateYoutubePlaylist,
  updateYoutubeVideo,
} from "@/lib/youtube.functions";

type Video = {
  id: string;
  snippet?: {
    title?: string;
    description?: string;
    tags?: string[];
    publishedAt?: string;
  };
  status?: { privacyStatus?: "private" | "unlisted" | "public" };
  statistics?: Record<string, string>;
};

type Playlist = {
  id: string;
  snippet?: { title?: string; description?: string };
  status?: { privacyStatus?: "private" | "unlisted" | "public" };
};

type VideoPerformanceSummary = {
  videoId: string;
  views: number;
  estimatedMinutesWatched: number;
  averageViewDurationSeconds: number;
  likes: number;
  comments: number;
  subscribersGained: number;
};

type Dashboard = {
  channel: {
    id: string;
    title: string;
    thumbnailUrl: string | null;
    statistics: Record<string, string>;
  };
  videos: Video[];
  playlists: Playlist[];
  analytics: { columnHeaders?: Array<{ name?: string }>; rows?: unknown[][] };
  videoAnalytics?: VideoPerformanceSummary[];
};

function encodeMetadata(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function prettyCount(value?: string): string {
  const count = Number(value);
  return Number.isFinite(count) ? count.toLocaleString() : "—";
}

function YoutubeVideoEditor({
  video,
  playlists,
  youtubeChannelId,
  onSaved,
  onPlaylistAdded,
  onThumbnailSaved,
  onError,
}: {
  video: Video;
  playlists: Playlist[];
  youtubeChannelId?: string;
  onSaved: () => void;
  onPlaylistAdded: () => void;
  onThumbnailSaved: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [title, setTitle] = useState(video.snippet?.title ?? "");
  const [description, setDescription] = useState(video.snippet?.description ?? "");
  const [tagsText, setTagsText] = useState(video.snippet?.tags?.join(", ") ?? "");
  const [privacy, setPrivacy] = useState<"private" | "unlisted" | "public">(
    video.status?.privacyStatus ?? "private",
  );
  const [playlistId, setPlaylistId] = useState(playlists[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const runUpdate = useServerFn(updateYoutubeVideo);
  const addToPlaylist = useServerFn(addYoutubeVideoToPlaylist);

  const save = async () => {
    if (privacy !== "private" && privacy !== (video.status?.privacyStatus ?? "private")) {
      onError("Visibility promotions require the approved project-render publishing workflow.");
      return;
    }
    setBusy(true);
    try {
      await runUpdate({
        data: {
          videoId: video.id,
          title: title.trim(),
          description,
          tags: tagsText
            .split(",")
            .map((tag) => tag.trim())
            .filter(Boolean)
            .slice(0, 30),
          privacyStatus: privacy,
          youtubeChannelId,
        },
      });
      onSaved();
    } catch (error) {
      onError(error instanceof Error ? error.message : "Could not update the video.");
    } finally {
      setBusy(false);
    }
  };

  const addVideo = async () => {
    if (!playlistId) return;
    setBusy(true);
    try {
      await addToPlaylist({ data: { playlistId, videoId: video.id, youtubeChannelId } });
      onPlaylistAdded();
    } catch (error) {
      onError(error instanceof Error ? error.message : "Could not add video to playlist.");
    } finally {
      setBusy(false);
    }
  };

  const saveThumbnail = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    try {
      const { data: sessionData, error } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;
      if (error || !accessToken) throw new Error("Your session expired. Please sign in again.");
      const qs = new URLSearchParams({ videoId: video.id });
      if (youtubeChannelId) qs.set("youtubeChannelId", youtubeChannelId);
      const response = await fetch(`/api/youtube/thumbnail?${qs.toString()}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": file.type,
          "X-Upload-Length": String(file.size),
        },
        body: file,
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Could not update the thumbnail.");
      onThumbnailSaved("YouTube thumbnail updated.");
    } catch (error) {
      onError(error instanceof Error ? error.message : "Could not update the thumbnail.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <details className="rounded-lg border border-border p-3">
      <summary className="cursor-pointer text-sm font-medium">
        {title || "Untitled video"} · {video.status?.privacyStatus ?? "unknown"} ·{" "}
        {prettyCount(video.statistics?.["viewCount"])} views
      </summary>
      <div className="mt-3 grid gap-3">
        <label className="grid gap-1 text-xs text-muted-foreground">
          Title
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={100}
            className="rounded-md border border-border bg-background p-2 text-foreground"
          />
        </label>
        <label className="grid gap-1 text-xs text-muted-foreground">
          Description
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            rows={3}
            maxLength={5000}
            className="rounded-md border border-border bg-background p-2 text-foreground"
          />
        </label>
        <label className="grid gap-1 text-xs text-muted-foreground">
          Tags (comma separated)
          <input
            value={tagsText}
            onChange={(event) => setTagsText(event.target.value)}
            className="rounded-md border border-border bg-background p-2 text-foreground"
          />
        </label>
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-xs text-muted-foreground">
            Visibility
            <select
              value={privacy}
              onChange={(event) => setPrivacy(event.target.value as typeof privacy)}
              className="rounded-md border border-border bg-background p-2 text-foreground"
            >
              <option value="private">Private</option>
              <option value="unlisted">Unlisted</option>
              <option value="public">Public</option>
            </select>
          </label>
          <button
            type="button"
            disabled={busy}
            onClick={() => void save()}
            className="rounded-md border border-border px-3 py-2 text-xs font-semibold hover:bg-accent disabled:opacity-50"
          >
            Save video details
          </button>
          <label className="cursor-pointer rounded-md border border-border px-3 py-2 text-xs font-semibold hover:bg-accent">
            Change thumbnail
            <input
              type="file"
              accept="image/jpeg,image/png"
              className="sr-only"
              onChange={(event) => {
                void saveThumbnail(event.target.files?.[0]);
                event.currentTarget.value = "";
              }}
            />
          </label>
          {playlists.length > 0 && (
            <div className="flex gap-2">
              <select
                value={playlistId}
                onChange={(event) => setPlaylistId(event.target.value)}
                className="rounded-md border border-border bg-background p-2 text-xs"
              >
                {playlists.map((playlist) => (
                  <option key={playlist.id} value={playlist.id}>
                    {playlist.snippet?.title ?? "Playlist"}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={busy || !playlistId}
                onClick={() => void addVideo()}
                className="rounded-md border border-border px-3 py-2 text-xs font-semibold hover:bg-accent disabled:opacity-50"
              >
                Add to playlist
              </button>
            </div>
          )}
        </div>
      </div>
    </details>
  );
}

function YoutubePlaylistEditor({
  playlist,
  youtubeChannelId,
  onSaved,
  onError,
}: {
  playlist: Playlist;
  youtubeChannelId?: string;
  onSaved: () => void;
  onError: (message: string) => void;
}) {
  const [title, setTitle] = useState(playlist.snippet?.title ?? "");
  const [description, setDescription] = useState(playlist.snippet?.description ?? "");
  const [privacy, setPrivacy] = useState<"private" | "unlisted" | "public">(
    playlist.status?.privacyStatus ?? "private",
  );
  const [busy, setBusy] = useState(false);
  const updatePlaylist = useServerFn(updateYoutubePlaylist);

  return (
    <div className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-[1fr_auto]">
      <div className="grid gap-2">
        <input
          aria-label="Playlist title"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          maxLength={100}
          className="rounded-md border border-border bg-background p-2 text-sm"
        />
        <textarea
          aria-label="Playlist description"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          rows={2}
          maxLength={5000}
          className="rounded-md border border-border bg-background p-2 text-sm"
        />
      </div>
      <div className="flex items-start gap-2">
        <select
          aria-label="Playlist visibility"
          value={privacy}
          onChange={(event) => setPrivacy(event.target.value as typeof privacy)}
          className="rounded-md border border-border bg-background p-2 text-xs"
        >
          <option value="private">Private</option>
          <option value="unlisted">Unlisted</option>
          <option value="public">Public</option>
        </select>
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            if (privacy === "public" && playlist.status?.privacyStatus !== "public") {
              if (!window.confirm("This will make the playlist public. Continue?")) return;
            }
            setBusy(true);
            try {
              await updatePlaylist({
                data: {
                  playlistId: playlist.id,
                  title: title.trim(),
                  description,
                  privacyStatus: privacy,
                  youtubeChannelId,
                },
              });
              onSaved();
            } catch (error) {
              onError(error instanceof Error ? error.message : "Could not update the playlist.");
            } finally {
              setBusy(false);
            }
          }}
          className="rounded-md border border-border px-3 py-2 text-xs font-semibold hover:bg-accent disabled:opacity-50"
        >
          Save
        </button>
      </div>
    </div>
  );
}

export function YoutubeConnectionSection() {
  const queryClient = useQueryClient();
  const statusRequest = useServerFn(getYoutubeConnectionStatus);
  const dashboardRequest = useServerFn(getYoutubeDashboard);
  const setActiveRequest = useServerFn(setActiveYoutubeConnection);
  const linkStudioRequest = useServerFn(linkYoutubeConnectionToStudioChannel);
  const disconnectRequest = useServerFn(disconnectYoutubeChannel);
  const createPlaylistRequest = useServerFn(createYoutubePlaylist);
  const commentsRequest = useServerFn(getYoutubeComments);
  const replyRequest = useServerFn(replyToYoutubeComment);
  const moderateRequest = useServerFn(moderateYoutubeComment);

  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadTitle, setUploadTitle] = useState("");
  const [uploadDescription, setUploadDescription] = useState("");
  const [uploadTags, setUploadTags] = useState("");
  const uploadPrivacy = "private" as const;
  const [playlistTitle, setPlaylistTitle] = useState("");
  const [playlistDescription, setPlaylistDescription] = useState("");
  const [selectedVideoId, setSelectedVideoId] = useState("");
  const [replyText, setReplyText] = useState("");
  const [selectedChannelId, setSelectedChannelId] = useState<string | undefined>(undefined);

  useEffect(() => {
    const url = new URL(window.location.href);
    const result = url.searchParams.get("youtube");
    const connectedName = url.searchParams.get("channelTitle");
    if (result === "connected") {
      setNotice(
        connectedName
          ? `YouTube channel "${connectedName}" connected successfully.`
          : "YouTube channel connected successfully.",
      );
    }
    if (result === "error") {
      setNotice("YouTube connection was not completed. Check Google authorization and try again.");
    }
    if (result) {
      url.searchParams.delete("youtube");
      url.searchParams.delete("channelTitle");
      url.searchParams.delete("reason");
      window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
    }
  }, []);

  const workspaceQuery = useQuery({
    queryKey: ["workspace"],
    queryFn: () => getWorkspace(),
  });
  const studioChannels = workspaceQuery.data?.channels ?? [];

  const statusQuery = useQuery({
    queryKey: ["youtube-connection"],
    queryFn: () => statusRequest(),
  });

  const connections = statusQuery.data?.connections ?? [];
  const connected = Boolean(statusQuery.data?.connected && connections.length > 0);
  const activeChannelId = useMemo(() => {
    if (selectedChannelId && connections.some((c) => c.channelId === selectedChannelId)) {
      return selectedChannelId;
    }
    return statusQuery.data?.channelId ?? connections[0]?.channelId;
  }, [selectedChannelId, connections, statusQuery.data?.channelId]);

  const activeConnection = connections.find((c) => c.channelId === activeChannelId) ?? null;

  const youtubeConfigMissing =
    statusQuery.error instanceof Error &&
    statusQuery.error.message.includes("YouTube integration is not configured");

  const dashboardQuery = useQuery({
    queryKey: ["youtube-dashboard", activeChannelId],
    queryFn: () =>
      dashboardRequest({ data: { youtubeChannelId: activeChannelId } }) as Promise<Dashboard>,
    enabled: connected && Boolean(activeChannelId),
  });

  const commentsQuery = useQuery({
    queryKey: ["youtube-comments", activeChannelId, selectedVideoId],
    queryFn: () =>
      commentsRequest({ data: { videoId: selectedVideoId, youtubeChannelId: activeChannelId } }),
    enabled: connected && Boolean(selectedVideoId) && Boolean(activeChannelId),
  });

  const dashboard = dashboardQuery.data as Dashboard | undefined;
  const analyticsSummary = useMemo(() => {
    const headers = dashboard?.analytics?.columnHeaders ?? [];
    const rows = dashboard?.analytics?.rows ?? [];
    const metric = (row: unknown[], name: string) => {
      const index = headers.findIndex((header) => header.name === name);
      if (index < 0) return 0;
      const value = Number(row[index]);
      return Number.isFinite(value) ? value : 0;
    };
    const sum = (name: string) => rows.reduce((total, row) => total + metric(row, name), 0);
    const views = sum("views");
    const weightedAverageViewDuration =
      views > 0
        ? rows.reduce(
            (total, row) => total + metric(row, "views") * metric(row, "averageViewDuration"),
            0,
          ) / views
        : 0;
    return {
      views,
      subscribersGained: sum("subscribersGained"),
      averageViewDurationSeconds: weightedAverageViewDuration,
      likes: sum("likes"),
      comments: sum("comments"),
    };
  }, [dashboard?.analytics]);

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["youtube-connection"] }),
      queryClient.invalidateQueries({ queryKey: ["youtube-dashboard"] }),
    ]);
  };

  const connect = async (studioChannelId?: string) => {
    setBusy(true);
    try {
      const { data: sessionData, error } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;
      if (error || !accessToken) throw new Error("Your session expired. Please sign in again.");
      const response = await fetch("/api/youtube/oauth/start", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          studioChannelId: studioChannelId || undefined,
          returnTo: "/youtube",
        }),
      });
      const result = (await response.json()) as { authorizationUrl?: string; error?: string };
      if (!response.ok || !result.authorizationUrl) {
        throw new Error(result.error ?? "Could not start YouTube authorization.");
      }
      window.location.assign(result.authorizationUrl);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not start YouTube authorization.");
    } finally {
      setBusy(false);
    }
  };

  const switchChannel = async (channelId: string) => {
    setSelectedChannelId(channelId);
    setSelectedVideoId("");
    try {
      await setActiveRequest({ data: { youtubeChannelId: channelId } });
      await refresh();
    } catch {
      // non-fatal, UI already switched
    }
  };

  const linkToStudioChannel = async (youtubeChannelId: string, studioChannelId: string) => {
    setBusy(true);
    try {
      await linkStudioRequest({
        data: {
          youtubeChannelId,
          studioChannelId: studioChannelId || null,
        },
      });
      await refresh();
      setNotice("Linked YouTube channel to Studio niche.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not link channel.");
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async (youtubeChannelId: string, title: string) => {
    if (!window.confirm(`Disconnect "${title}"? You can reconnect it anytime.`)) return;
    setBusy(true);
    try {
      await disconnectRequest({ data: { youtubeChannelId } });
      if (selectedChannelId === youtubeChannelId) {
        setSelectedChannelId(undefined);
      }
      await refresh();
      setNotice(`Disconnected "${title}".`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not disconnect YouTube.");
    } finally {
      setBusy(false);
    }
  };

  const uploadVideo = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!uploadFile) {
      setNotice("Choose a video file to upload.");
      return;
    }
    setBusy(true);
    setNotice(
      `Uploading video to ${activeConnection?.channelTitle ?? "YouTube"}. Keep this page open until it finishes.`,
    );
    try {
      const { data: sessionData, error } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;
      if (error || !accessToken) throw new Error("Your session expired. Please sign in again.");
      const metadata = {
        title: uploadTitle.trim(),
        description: uploadDescription,
        tags: uploadTags
          .split(",")
          .map((tag) => tag.trim())
          .filter(Boolean)
          .slice(0, 30),
        privacyStatus: uploadPrivacy,
        youtubeChannelId: activeChannelId,
      };
      const response = await fetch("/api/youtube/upload", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": uploadFile.type || "video/mp4",
          "X-Upload-Length": String(uploadFile.size),
          "X-YouTube-Metadata": encodeMetadata(metadata),
        },
        body: uploadFile,
      });
      const result = (await response.json()) as {
        error?: string;
        video?: { snippet?: { title?: string } };
      };
      if (!response.ok) throw new Error(result.error ?? "YouTube upload failed.");
      setNotice(
        `Uploaded "${result.video?.snippet?.title ?? metadata.title}" to ${activeConnection?.channelTitle ?? "YouTube"} as ${uploadPrivacy}.`,
      );
      setUploadFile(null);
      setUploadTitle("");
      setUploadDescription("");
      setUploadTags("");
      await queryClient.invalidateQueries({ queryKey: ["youtube-dashboard", activeChannelId] });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "YouTube upload failed.");
    } finally {
      setBusy(false);
    }
  };

  const createPlaylist = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    try {
      await createPlaylistRequest({
        data: {
          title: playlistTitle.trim(),
          description: playlistDescription,
          privacyStatus: "private",
          youtubeChannelId: activeChannelId,
        },
      });
      setPlaylistTitle("");
      setPlaylistDescription("");
      setNotice("Private playlist created.");
      await queryClient.invalidateQueries({ queryKey: ["youtube-dashboard", activeChannelId] });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not create playlist.");
    } finally {
      setBusy(false);
    }
  };

  const replyToComment = async (parentId: string) => {
    setBusy(true);
    try {
      await replyRequest({
        data: { parentId, text: replyText.trim(), youtubeChannelId: activeChannelId },
      });
      setReplyText("");
      setNotice("Reply posted.");
      await queryClient.invalidateQueries({
        queryKey: ["youtube-comments", activeChannelId, selectedVideoId],
      });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not post reply.");
    } finally {
      setBusy(false);
    }
  };

  const moderateComment = async (
    commentId: string,
    moderationStatus: "heldForReview" | "published" | "rejected",
  ) => {
    if (
      moderationStatus === "rejected" &&
      !window.confirm("Reject this comment? It may be hidden from viewers.")
    ) {
      return;
    }
    setBusy(true);
    try {
      await moderateRequest({
        data: { commentId, moderationStatus, youtubeChannelId: activeChannelId },
      });
      setNotice("Comment moderation updated.");
      await queryClient.invalidateQueries({
        queryKey: ["youtube-comments", activeChannelId, selectedVideoId],
      });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not update comment moderation.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="grid gap-5 rounded-xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
            <Youtube className="h-4 w-4 text-red-500" /> Connected YouTube Accounts (
            {connections.length})
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Authorize multiple official Google/YouTube channels, pair each with a Studio niche, and
            switch channels anytime to publish or analyze.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void connect()}
            className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            {connected ? "Connect another channel" : "Connect YouTube channel"}
          </button>

          {connected && (
            <button
              type="button"
              disabled={busy || dashboardQuery.isFetching}
              onClick={() => void dashboardQuery.refetch()}
              className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-2 text-xs font-semibold hover:bg-accent disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Refresh data
            </button>
          )}
        </div>
      </div>

      {statusQuery.isLoading ? (
        <p className="text-sm text-muted-foreground">Checking connected YouTube channels…</p>
      ) : !connected ? (
        <div className="grid gap-2 rounded-lg border border-dashed border-border p-5">
          {statusQuery.isError && (
            <p className="text-sm text-destructive">{statusQuery.error.message}</p>
          )}
          {youtubeConfigMissing && (
            <p className="max-w-2xl text-xs text-muted-foreground">
              Add the missing OAuth settings (<code>YOUTUBE_CLIENT_ID</code>,{" "}
              <code>YOUTUBE_CLIENT_SECRET</code>, <code>YOUTUBE_REDIRECT_URI</code>,{" "}
              <code>YOUTUBE_TOKEN_ENCRYPTION_KEY</code>, <code>YOUTUBE_OAUTH_STATE_SECRET</code>) to
              the server-side <code>.env</code> file and restart the dev server.
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            Google will let you select which YouTube channel or Brand Account to authorize. Repeat
            to connect as many channels as you manage.
          </p>
        </div>
      ) : (
        <div className="grid gap-5">
          {/* Connected Channels Switcher Cards */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {connections.map((conn) => {
              const isSelected = conn.channelId === activeChannelId;
              return (
                <div
                  key={conn.channelId}
                  className={`flex flex-col justify-between gap-3 rounded-lg border p-3.5 transition-colors ${
                    isSelected
                      ? "border-foreground bg-accent/30 shadow-sm"
                      : "border-border bg-background/60 hover:border-foreground/50"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => void switchChannel(conn.channelId)}
                      className="flex items-center gap-2.5 text-left"
                    >
                      {conn.thumbnailUrl ? (
                        <img
                          src={conn.thumbnailUrl}
                          alt=""
                          className="h-9 w-9 rounded-full border border-border"
                        />
                      ) : (
                        <div className="flex h-9 w-9 items-center justify-center rounded-full bg-red-500/15 text-red-500">
                          <Youtube className="h-4 w-4" />
                        </div>
                      )}
                      <div>
                        <p className="text-sm font-semibold leading-tight flex items-center gap-1.5">
                          {conn.channelTitle}
                          {isSelected && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {conn.customUrl || conn.channelId}
                        </p>
                      </div>
                    </button>

                    <div className="flex items-center gap-1">
                      <a
                        href={`https://www.youtube.com/channel/${conn.channelId}`}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                        title="Open on YouTube"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void disconnect(conn.channelId, conn.channelTitle)}
                        className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        title="Disconnect channel"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 border-t border-border/60 pt-2">
                    <Link2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <select
                      aria-label={`Studio niche for ${conn.channelTitle}`}
                      value={conn.linkedStudioChannelId ?? ""}
                      disabled={busy}
                      onChange={(e) => void linkToStudioChannel(conn.channelId, e.target.value)}
                      className="w-full rounded border border-border bg-background px-2 py-1 text-[11px]"
                    >
                      <option value="">Link to Studio Channel / Niche…</option>
                      {studioChannels.map((sc) => (
                        <option key={sc.id} value={sc.id}>
                          {sc.name} ({sc.niche ?? "General"})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              );
            })}
          </div>

          {dashboardQuery.isLoading && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading data for{" "}
              {activeConnection?.channelTitle}…
            </p>
          )}
          {dashboardQuery.isError && (
            <p className="text-sm text-destructive">{dashboardQuery.error.message}</p>
          )}
          {dashboard && (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
                {[
                  ["Subscribers", dashboard.channel.statistics["subscriberCount"]],
                  ["Channel views", dashboard.channel.statistics["viewCount"]],
                  ["Videos", dashboard.channel.statistics["videoCount"]],
                  ["28-day views", String(Math.round(analyticsSummary.views))],
                  ["Subscribers gained", String(Math.round(analyticsSummary.subscribersGained))],
                  [
                    "Avg. view duration",
                    `${Math.floor(analyticsSummary.averageViewDurationSeconds / 60)}m ${Math.round(
                      analyticsSummary.averageViewDurationSeconds % 60,
                    )}s`,
                  ],
                  ["28-day likes", String(Math.round(analyticsSummary.likes))],
                  ["28-day comments", String(Math.round(analyticsSummary.comments))],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-lg border border-border p-3">
                    <p className="text-xs text-muted-foreground">{label}</p>
                    <p className="mt-1 text-lg font-bold">{prettyCount(value)}</p>
                  </div>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                Thumbnail impressions and click-through rate are not exposed by this YouTube
                Analytics endpoint. Daily channel and per-video telemetry are synced into your
                analytics snapshots automatically.
              </p>

              {(dashboard.videoAnalytics?.length ?? 0) > 0 && (
                <div className="grid gap-2 rounded-lg border border-border p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider">
                      Top Performing Videos &amp; Hook Telemetry (28 Days)
                    </h3>
                    <span className="text-[11px] text-muted-foreground">
                      Sorted by views · saved to analytics snapshots
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-border text-[11px] text-muted-foreground">
                          <th className="py-1.5 pr-3 font-medium">Title / Video</th>
                          <th className="py-1.5 px-2 font-medium text-right">Views</th>
                          <th className="py-1.5 px-2 font-medium text-right">Watch Min</th>
                          <th className="py-1.5 px-2 font-medium text-right">Avg Dur</th>
                          <th className="py-1.5 px-2 font-medium text-right">Likes</th>
                          <th className="py-1.5 pl-2 font-medium text-right">Subs</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60">
                        {dashboard.videoAnalytics!.slice(0, 10).map((item) => {
                          const matchedVideo = dashboard.videos.find((v) => v.id === item.videoId);
                          const mins = Math.floor(item.averageViewDurationSeconds / 60);
                          const secs = Math.round(item.averageViewDurationSeconds % 60);
                          return (
                            <tr key={item.videoId}>
                              <td className="py-1.5 pr-3 max-w-[300px] truncate font-medium">
                                <a
                                  href={`https://youtu.be/${item.videoId}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="hover:underline"
                                >
                                  {matchedVideo?.snippet?.title || item.videoId}
                                </a>
                              </td>
                              <td className="py-1.5 px-2 text-right font-mono">
                                {item.views.toLocaleString()}
                              </td>
                              <td className="py-1.5 px-2 text-right font-mono">
                                {Math.round(item.estimatedMinutesWatched).toLocaleString()}
                              </td>
                              <td className="py-1.5 px-2 text-right font-mono">
                                {mins}m {secs}s
                              </td>
                              <td className="py-1.5 px-2 text-right font-mono">
                                {item.likes.toLocaleString()}
                              </td>
                              <td className="py-1.5 pl-2 text-right font-mono">
                                +{item.subscribersGained.toLocaleString()}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div className="grid gap-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider">
                  Upload a video to {dashboard.channel.title}
                </h3>
                <form
                  onSubmit={(event) => void uploadVideo(event)}
                  className="grid gap-3 rounded-lg border border-border p-3"
                >
                  <input
                    value={uploadTitle}
                    onChange={(event) => setUploadTitle(event.target.value)}
                    required
                    maxLength={100}
                    placeholder="Video title"
                    className="rounded-md border border-border bg-background p-2 text-sm"
                  />
                  <textarea
                    value={uploadDescription}
                    onChange={(event) => setUploadDescription(event.target.value)}
                    rows={3}
                    maxLength={5000}
                    placeholder="Description"
                    className="rounded-md border border-border bg-background p-2 text-sm"
                  />
                  <input
                    value={uploadTags}
                    onChange={(event) => setUploadTags(event.target.value)}
                    placeholder="Tags, comma separated"
                    className="rounded-md border border-border bg-background p-2 text-sm"
                  />
                  <div className="flex flex-wrap items-center gap-3">
                    <input
                      type="file"
                      accept="video/*"
                      required
                      onChange={(event) => setUploadFile(event.target.files?.[0] ?? null)}
                      className="max-w-full text-xs"
                    />
                    <span className="rounded-md border border-border bg-background p-2 text-xs text-muted-foreground">
                      Private draft only. Use a project render to publish after safety checks.
                    </span>
                    <button
                      type="submit"
                      disabled={busy || !uploadFile}
                      className="inline-flex items-center gap-2 rounded-md bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50"
                    >
                      {busy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Upload className="h-3.5 w-3.5" />
                      )}
                      Upload to {dashboard.channel.title}
                    </button>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Videos are private by default. Maximum upload size: 2 GB.
                  </p>
                </form>
              </div>

              <div className="grid gap-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider">Recent videos</h3>
                {dashboard.videos.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No videos found.</p>
                ) : (
                  dashboard.videos.map((video) => (
                    <YoutubeVideoEditor
                      key={video.id}
                      video={video}
                      playlists={dashboard.playlists}
                      {...(activeChannelId !== undefined ? { youtubeChannelId: activeChannelId } : {})}
                      onSaved={() => {
                        setNotice("Video details updated.");
                        void dashboardQuery.refetch();
                      }}
                      onPlaylistAdded={() => {
                        setNotice("Video added to playlist.");
                        void dashboardQuery.refetch();
                      }}
                      onThumbnailSaved={setNotice}
                      onError={setNotice}
                    />
                  ))
                )}
              </div>

              <div className="grid gap-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider">Playlists</h3>
                <form
                  onSubmit={(event) => void createPlaylist(event)}
                  className="grid gap-2 rounded-lg border border-border p-3"
                >
                  <input
                    value={playlistTitle}
                    onChange={(event) => setPlaylistTitle(event.target.value)}
                    required
                    maxLength={100}
                    placeholder="New private playlist title"
                    className="rounded-md border border-border bg-background p-2 text-sm"
                  />
                  <textarea
                    value={playlistDescription}
                    onChange={(event) => setPlaylistDescription(event.target.value)}
                    rows={2}
                    maxLength={5000}
                    placeholder="Playlist description"
                    className="rounded-md border border-border bg-background p-2 text-sm"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-fit rounded-md border border-border px-3 py-2 text-xs font-semibold hover:bg-accent disabled:opacity-50"
                  >
                    Create private playlist
                  </button>
                </form>
                {dashboard.playlists.map((playlist) => (
                  <YoutubePlaylistEditor
                    key={playlist.id}
                    playlist={playlist}
                    {...(activeChannelId !== undefined ? { youtubeChannelId: activeChannelId } : {})}
                    onSaved={() => {
                      setNotice("Playlist updated.");
                      void dashboardQuery.refetch();
                    }}
                    onError={setNotice}
                  />
                ))}
              </div>

              <div className="grid gap-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider">Comments</h3>
                <select
                  value={selectedVideoId}
                  onChange={(event) => setSelectedVideoId(event.target.value)}
                  className="w-fit rounded-md border border-border bg-background p-2 text-xs"
                >
                  <option value="">Choose a video</option>
                  {dashboard.videos.map((video) => (
                    <option key={video.id} value={video.id}>
                      {video.snippet?.title ?? video.id}
                    </option>
                  ))}
                </select>
                {commentsQuery.isError && (
                  <p className="text-sm text-destructive">{commentsQuery.error.message}</p>
                )}
                {(commentsQuery.data?.items ?? []).map((thread) => {
                  const comment = thread.snippet?.topLevelComment;
                  const commentId = comment?.id;
                  return (
                    <div key={thread.id} className="grid gap-2 rounded-lg border border-border p-3">
                      <p className="text-xs font-semibold">
                        {comment?.snippet?.authorDisplayName ?? "YouTube user"}
                      </p>
                      <p className="whitespace-pre-wrap text-sm">
                        {comment?.snippet?.textDisplay ?? ""}
                      </p>
                      {commentId && (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            value={replyText}
                            onChange={(event) => setReplyText(event.target.value)}
                            maxLength={10000}
                            placeholder="Write a reply"
                            className="min-w-40 flex-1 rounded-md border border-border bg-background p-2 text-xs"
                          />
                          <button
                            type="button"
                            disabled={busy || !replyText.trim()}
                            onClick={() => void replyToComment(commentId)}
                            className="rounded-md border border-border px-3 py-2 text-xs font-semibold hover:bg-accent disabled:opacity-50"
                          >
                            Reply
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void moderateComment(commentId, "heldForReview")}
                            className="rounded-md border border-border px-2 py-2 text-xs hover:bg-accent disabled:opacity-50"
                          >
                            Hold
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void moderateComment(commentId, "published")}
                            className="rounded-md border border-border px-2 py-2 text-xs hover:bg-accent disabled:opacity-50"
                          >
                            Publish
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void moderateComment(commentId, "rejected")}
                            className="rounded-md border border-border px-2 py-2 text-xs hover:bg-accent disabled:opacity-50"
                          >
                            Reject
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}
      {notice && (
        <p role="status" className="text-sm text-muted-foreground">
          {notice}
        </p>
      )}
    </section>
  );
}
