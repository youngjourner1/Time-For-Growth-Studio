import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, ExternalLink, Loader2, RefreshCw, Upload, Youtube } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  addYoutubeVideoToPlaylist,
  createYoutubePlaylist,
  disconnectYoutubeChannel,
  getYoutubeComments,
  getYoutubeConnectionStatus,
  getYoutubeDashboard,
  moderateYoutubeComment,
  replyToYoutubeComment,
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
  onSaved,
  onPlaylistAdded,
  onThumbnailSaved,
  onError,
}: {
  video: Video;
  playlists: Playlist[];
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
    if (privacy === "public" && video.status?.privacyStatus !== "public") {
      if (!window.confirm("This will make the video public immediately. Continue?")) return;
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
      await addToPlaylist({ data: { playlistId, videoId: video.id } });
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
      const response = await fetch(
        `/api/youtube/thumbnail?videoId=${encodeURIComponent(video.id)}`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": file.type,
            "X-Upload-Length": String(file.size),
          },
          body: file,
        },
      );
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
  onSaved,
  onError,
}: {
  playlist: Playlist;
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
  const [uploadPrivacy, setUploadPrivacy] = useState<"private" | "unlisted" | "public">("private");
  const [playlistTitle, setPlaylistTitle] = useState("");
  const [playlistDescription, setPlaylistDescription] = useState("");
  const [selectedVideoId, setSelectedVideoId] = useState("");
  const [replyText, setReplyText] = useState("");

  useEffect(() => {
    const url = new URL(window.location.href);
    const result = url.searchParams.get("youtube");
    if (result === "connected") setNotice("YouTube channel connected successfully.");
    if (result === "error")
      setNotice("YouTube connection was not completed. Check Google authorization and try again.");
    if (result) {
      url.searchParams.delete("youtube");
      url.searchParams.delete("reason");
      window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
    }
  }, []);

  const statusQuery = useQuery({
    queryKey: ["youtube-connection"],
    queryFn: () => statusRequest(),
  });
  const connectedStatus = statusQuery.data?.connected ? statusQuery.data : null;
  const connected = connectedStatus !== null;
  const youtubeConfigMissing =
    statusQuery.error instanceof Error &&
    statusQuery.error.message.includes("YouTube integration is not configured");
  const dashboardQuery = useQuery({
    queryKey: ["youtube-dashboard"],
    queryFn: () => dashboardRequest() as Promise<Dashboard>,
    enabled: connected,
  });
  const commentsQuery = useQuery({
    queryKey: ["youtube-comments", selectedVideoId],
    queryFn: () => commentsRequest({ data: { videoId: selectedVideoId } }),
    enabled: connected && Boolean(selectedVideoId),
  });
  const dashboard = dashboardQuery.data as Dashboard | undefined;
  const analyticsSummary = useMemo(() => {
    const rows = dashboard?.analytics?.rows ?? [];
    return rows.reduce<number[]>(
      (total, row) => {
        const values = row.slice(1).map(Number);
        return total.map(
          (value, index) => value + (Number.isFinite(values[index]) ? values[index]! : 0),
        );
      },
      [0, 0, 0],
    );
  }, [dashboard?.analytics]);

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["youtube-connection"] }),
      queryClient.invalidateQueries({ queryKey: ["youtube-dashboard"] }),
    ]);
  };

  const connect = async () => {
    setBusy(true);
    try {
      const { data: sessionData, error } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;
      if (error || !accessToken) throw new Error("Your session expired. Please sign in again.");
      const response = await fetch("/api/youtube/oauth/start", {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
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

  const disconnect = async () => {
    if (!window.confirm("Disconnect YouTube? The app will stop reading and changing your channel."))
      return;
    setBusy(true);
    try {
      await disconnectRequest();
      await refresh();
      setNotice("YouTube channel disconnected.");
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
    if (
      uploadPrivacy === "public" &&
      !window.confirm("This will upload and publish the video immediately. Continue?")
    ) {
      return;
    }
    setBusy(true);
    setNotice("Uploading video to YouTube. Keep this page open until it finishes.");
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
        `Uploaded "${result.video?.snippet?.title ?? metadata.title}" as ${uploadPrivacy}.`,
      );
      setUploadFile(null);
      setUploadTitle("");
      setUploadDescription("");
      setUploadTags("");
      await queryClient.invalidateQueries({ queryKey: ["youtube-dashboard"] });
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
        },
      });
      setPlaylistTitle("");
      setPlaylistDescription("");
      setNotice("Private playlist created.");
      await queryClient.invalidateQueries({ queryKey: ["youtube-dashboard"] });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not create playlist.");
    } finally {
      setBusy(false);
    }
  };

  const replyToComment = async (parentId: string) => {
    setBusy(true);
    try {
      await replyRequest({ data: { parentId, text: replyText.trim() } });
      setReplyText("");
      setNotice("Reply posted.");
      await queryClient.invalidateQueries({ queryKey: ["youtube-comments", selectedVideoId] });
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
      await moderateRequest({ data: { commentId, moderationStatus } });
      setNotice("Comment moderation updated.");
      await queryClient.invalidateQueries({ queryKey: ["youtube-comments", selectedVideoId] });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not update comment moderation.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="grid gap-4 rounded-xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
            <Youtube className="h-4 w-4 text-red-500" /> YouTube channel
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Connect your channel to read videos and analytics, upload videos, manage playlists, and
            handle comments.
          </p>
        </div>
        {connected && (
          <button
            type="button"
            disabled={busy || dashboardQuery.isFetching}
            onClick={() => void dashboardQuery.refetch()}
            className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-xs font-semibold hover:bg-accent disabled:opacity-50"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh channel data
          </button>
        )}
      </div>

      {statusQuery.isLoading ? (
        <p className="text-sm text-muted-foreground">Checking YouTube connection…</p>
      ) : !connected ? (
        <div className="grid gap-2">
          {statusQuery.isError && (
            <p className="text-sm text-destructive">{statusQuery.error.message}</p>
          )}
          {youtubeConfigMissing && (
            <p className="max-w-2xl text-xs text-muted-foreground">
              Add the missing settings to the server-side .env file and restart the dev server.
              Obtain the OAuth client ID and secret from Google Cloud; never expose secrets to the
              browser. For deployment, add them to the server&apos;s secret settings.
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            Google will request permission to read channel videos, playlists, comments, and
            analytics, and to upload or manage channel content.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void connect()}
            className="w-fit rounded-md bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50"
          >
            {busy ? "Starting…" : "Connect official YouTube channel"}
          </button>
        </div>
      ) : (
        <div className="grid gap-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
            <div className="flex items-center gap-3">
              {connectedStatus.thumbnailUrl && (
                <img src={connectedStatus.thumbnailUrl} alt="" className="h-10 w-10 rounded-full" />
              )}
              <div>
                <p className="font-semibold">{connectedStatus.channelTitle}</p>
                <a
                  className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:underline"
                  href={`https://www.youtube.com/channel/${connectedStatus.channelId}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open connected channel <ExternalLink className="h-3 w-3" />
                </a>
              </div>
              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void disconnect()}
              className="rounded-md border border-border px-3 py-2 text-xs font-semibold hover:bg-accent disabled:opacity-50"
            >
              Disconnect
            </button>
          </div>

          {dashboardQuery.isLoading && (
            <p className="text-sm text-muted-foreground">Loading channel data…</p>
          )}
          {dashboardQuery.isError && (
            <p className="text-sm text-destructive">{dashboardQuery.error.message}</p>
          )}
          {dashboard && (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                {[
                  ["Subscribers", dashboard.channel.statistics["subscriberCount"]],
                  ["Channel views", dashboard.channel.statistics["viewCount"]],
                  ["Videos", dashboard.channel.statistics["videoCount"]],
                  ["28-day views", String(Math.round(analyticsSummary[0] ?? 0))],
                  ["Subscribers gained", String(Math.round(analyticsSummary[2] ?? 0))],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-lg border border-border p-3">
                    <p className="text-xs text-muted-foreground">{label}</p>
                    <p className="mt-1 text-lg font-bold">{prettyCount(value)}</p>
                  </div>
                ))}
              </div>

              <div className="grid gap-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider">Upload a video</h3>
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
                    <select
                      value={uploadPrivacy}
                      onChange={(event) =>
                        setUploadPrivacy(event.target.value as typeof uploadPrivacy)
                      }
                      className="rounded-md border border-border bg-background p-2 text-xs"
                    >
                      <option value="private">Private (recommended)</option>
                      <option value="unlisted">Unlisted</option>
                      <option value="public">Public</option>
                    </select>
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
                      Upload to YouTube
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
