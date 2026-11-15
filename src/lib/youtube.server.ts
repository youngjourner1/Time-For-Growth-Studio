import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const YOUTUBE_API_URL = "https://www.googleapis.com/youtube/v3";
const ANALYTICS_API_URL = "https://youtubeanalytics.googleapis.com/v2/reports";
const OFFICIAL_YOUTUBE_CHANNEL_ID = "UC4PFniUnkpdyuEYi0JRBiqA";
const YOUTUBE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.readonly",
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.force-ssl",
  "https://www.googleapis.com/auth/yt-analytics.readonly",
];

type YoutubeConfig = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  encryptionKey: Buffer;
  stateSecret: string;
};

type YoutubeConnection = {
  user_id: string;
  channel_id: string;
  channel_title: string;
  channel_thumbnail_url: string | null;
  refresh_token_ciphertext: string;
  scopes: string[];
  created_at: string;
  updated_at: string;
};

type DatabaseError = { message: string } | null;
type QueryResult<T> = PromiseLike<{ data: T; error: DatabaseError }>;
type WriteResult = PromiseLike<{ error: DatabaseError }>;
type YoutubeAdminClient = {
  from: (table: "youtube_connections") => {
    select: (columns: string) => {
      eq: (
        column: "user_id",
        value: string,
      ) => {
        maybeSingle: () => QueryResult<YoutubeConnection | null>;
      };
    };
    upsert: (values: Record<string, unknown>, options: { onConflict: "user_id" }) => WriteResult;
    delete: () => {
      eq: (column: "user_id", value: string) => WriteResult;
    };
    update: (values: { refresh_token_ciphertext: string; updated_at: string }) => {
      eq: (column: "user_id", value: string) => WriteResult;
    };
  };
};

function getConfig(): YoutubeConfig {
  const clientId = process.env["YOUTUBE_CLIENT_ID"]?.trim();
  const clientSecret = process.env["YOUTUBE_CLIENT_SECRET"]?.trim();
  const redirectUri = process.env["YOUTUBE_REDIRECT_URI"]?.trim();
  const encryptionKeyRaw = process.env["YOUTUBE_TOKEN_ENCRYPTION_KEY"]?.trim();
  const stateSecret = process.env["YOUTUBE_OAUTH_STATE_SECRET"]?.trim();
  const missing = [
    ...(!clientId ? ["YOUTUBE_CLIENT_ID"] : []),
    ...(!clientSecret ? ["YOUTUBE_CLIENT_SECRET"] : []),
    ...(!redirectUri ? ["YOUTUBE_REDIRECT_URI"] : []),
    ...(!encryptionKeyRaw ? ["YOUTUBE_TOKEN_ENCRYPTION_KEY"] : []),
    ...(!stateSecret ? ["YOUTUBE_OAUTH_STATE_SECRET"] : []),
  ];
  if (missing.length) {
    throw new Error(`YouTube integration is not configured. Missing: ${missing.join(", ")}.`);
  }

  const encryptionKey = Buffer.from(encryptionKeyRaw!, "base64");
  if (encryptionKey.length !== 32) {
    throw new Error("YOUTUBE_TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key.");
  }
  if (stateSecret!.length < 32) {
    throw new Error("YOUTUBE_OAUTH_STATE_SECRET must contain at least 32 characters.");
  }

  return {
    clientId: clientId!,
    clientSecret: clientSecret!,
    redirectUri: redirectUri!,
    encryptionKey,
    stateSecret: stateSecret!,
  };
}

function adminClient(): YoutubeAdminClient {
  return supabaseAdmin as unknown as YoutubeAdminClient;
}

function encryptSecret(value: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return `v1.${iv.toString("base64url")}.${cipher.getAuthTag().toString("base64url")}.${encrypted.toString("base64url")}`;
}

function decryptSecret(value: string, key: Buffer): string {
  const [version, ivText, tagText, encryptedText] = value.split(".");
  if (version !== "v1" || !ivText || !tagText || !encryptedText) {
    throw new Error("Saved YouTube credentials have an unsupported format.");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivText, "base64url"));
  decipher.setAuthTag(Buffer.from(tagText, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(encryptedText, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

function signState(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

function createOAuthState(userId: string, nonce: string, secret: string): string {
  const payload = Buffer.from(JSON.stringify({ userId, issuedAt: Date.now(), nonce })).toString(
    "base64url",
  );
  return `${payload}.${signState(payload, secret)}`;
}

function verifyOAuthState(state: string, cookieNonce: string, secret: string): string {
  const [payload, signature, extra] = state.split(".");
  if (!payload || !signature || extra) throw new Error("Invalid YouTube authorization state.");
  const expected = Buffer.from(signState(payload, secret));
  const actual = Buffer.from(signature);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new Error("Invalid YouTube authorization state.");
  }

  let decoded: { userId?: unknown; issuedAt?: unknown; nonce?: unknown };
  try {
    decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    throw new Error("Invalid YouTube authorization state.");
  }
  const age = Date.now() - Number(decoded.issuedAt);
  if (
    typeof decoded.userId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      decoded.userId,
    ) ||
    typeof decoded.nonce !== "string" ||
    !/^[A-Za-z0-9_-]{32,64}$/.test(decoded.nonce) ||
    decoded.nonce !== cookieNonce ||
    !Number.isFinite(age) ||
    age < -60_000 ||
    age > 10 * 60_000
  ) {
    throw new Error("YouTube authorization state expired. Please try connecting again.");
  }
  return decoded.userId;
}

async function readGoogleError(response: Response, fallback: string): Promise<Error> {
  let message = fallback;
  try {
    const body = (await response.json()) as { error?: { message?: string } | string };
    if (typeof body.error === "string") message = body.error;
    else if (body.error?.message) message = body.error.message;
  } catch {
    // Keep the safe fallback if the provider did not return JSON.
  }
  return new Error(message);
}

async function getConnection(userId: string): Promise<YoutubeConnection | null> {
  const { data, error } = await adminClient()
    .from("youtube_connections")
    .select(
      "user_id,channel_id,channel_title,channel_thumbnail_url,refresh_token_ciphertext,scopes,created_at,updated_at",
    )
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(`Could not load YouTube connection: ${error.message}`);
  return data as YoutubeConnection | null;
}

async function exchangeCode(
  code: string,
  config: YoutubeConfig,
): Promise<{
  access_token: string;
  refresh_token?: string;
  scope?: string;
}> {
  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: config.redirectUri,
      grant_type: "authorization_code",
    }),
  });
  if (!response.ok)
    throw await readGoogleError(response, "Google could not complete YouTube authorization.");
  return (await response.json()) as {
    access_token: string;
    refresh_token?: string;
    scope?: string;
  };
}

async function googleJson<T>(url: string, accessToken: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init?.headers ?? {}),
    },
  });
  if (!response.ok) throw await readGoogleError(response, "YouTube request failed.");
  return (await response.json()) as T;
}

export function createYoutubeAuthorizationUrl(userId: string, nonce: string): string {
  const config = getConfig();
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(nonce)) throw new Error("Invalid YouTube OAuth nonce.");
  const url = new URL(GOOGLE_AUTH_URL);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    scope: YOUTUBE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state: createOAuthState(userId, nonce, config.stateSecret),
  }).toString();
  return url.toString();
}

export async function completeYoutubeAuthorization(
  code: string,
  state: string,
  cookieNonce: string,
): Promise<void> {
  const config = getConfig();
  const userId = verifyOAuthState(state, cookieNonce, config.stateSecret);
  const tokenData = await exchangeCode(code, config);
  if (!tokenData.access_token) throw new Error("Google did not return an access token.");

  const channelResponse = await googleJson<{
    items?: Array<{
      id: string;
      snippet?: { title?: string; thumbnails?: { default?: { url?: string } } };
    }>;
  }>(`${YOUTUBE_API_URL}/channels?part=snippet&mine=true`, tokenData.access_token);
  const channel = channelResponse.items?.[0];
  if (!channel?.id) throw new Error("The authorized Google account has no YouTube channel.");
  if (channel.id !== OFFICIAL_YOUTUBE_CHANNEL_ID) {
    throw new Error(
      "The Google account authorized a different YouTube channel. Connect the official channel and try again.",
    );
  }

  const existing = await getConnection(userId);
  const refreshToken = tokenData.refresh_token
    ? encryptSecret(tokenData.refresh_token, config.encryptionKey)
    : existing?.refresh_token_ciphertext;
  if (!refreshToken) {
    throw new Error(
      "Google did not provide a refresh token. Revoke this app's access in Google Account settings and try again.",
    );
  }

  const scopes = (tokenData.scope ?? YOUTUBE_SCOPES.join(" ")).split(/\s+/).filter(Boolean);
  const { error } = await adminClient()
    .from("youtube_connections")
    .upsert(
      {
        user_id: userId,
        channel_id: channel.id,
        channel_title: channel.snippet?.title ?? "YouTube channel",
        channel_thumbnail_url: channel.snippet?.thumbnails?.default?.url ?? null,
        refresh_token_ciphertext: refreshToken,
        scopes,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );
  if (error) throw new Error(`Could not save YouTube connection: ${error.message}`);
}

export async function getYoutubeConnectionStatus(userId: string) {
  const connection = await getConnection(userId);
  if (!connection) return { connected: false as const };
  return {
    connected: true as const,
    channelId: connection.channel_id,
    channelTitle: connection.channel_title,
    thumbnailUrl: connection.channel_thumbnail_url,
    connectedAt: connection.created_at,
  };
}

export async function disconnectYoutube(userId: string): Promise<void> {
  const { error } = await adminClient().from("youtube_connections").delete().eq("user_id", userId);
  if (error) throw new Error(`Could not disconnect YouTube: ${error.message}`);
}

async function getAccessToken(userId: string): Promise<string> {
  const config = getConfig();
  const connection = await getConnection(userId);
  if (!connection) throw new Error("Connect your YouTube channel first.");
  let refreshToken: string;
  try {
    refreshToken = decryptSecret(connection.refresh_token_ciphertext, config.encryptionKey);
  } catch {
    throw new Error(
      "Saved YouTube credentials cannot be decrypted. Disconnect and reconnect your channel.",
    );
  }

  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  if (!response.ok) {
    const error = await readGoogleError(response, "Could not refresh YouTube authorization.");
    throw new Error(
      `YouTube authorization expired or was revoked. Reconnect the channel. (${error.message})`,
    );
  }
  const data = (await response.json()) as { access_token?: string; refresh_token?: string };
  if (!data.access_token) throw new Error("Google did not return a refreshed access token.");
  if (data.refresh_token) {
    const { error } = await adminClient()
      .from("youtube_connections")
      .update({
        refresh_token_ciphertext: encryptSecret(data.refresh_token, config.encryptionKey),
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", userId);
    if (error) throw new Error(`Could not update YouTube credentials: ${error.message}`);
  }
  return data.access_token;
}

async function youtubeRequest<T>(
  userId: string,
  path: string,
  params: Record<string, string>,
  init?: RequestInit,
): Promise<T> {
  const accessToken = await getAccessToken(userId);
  const url = new URL(`${YOUTUBE_API_URL}/${path}`);
  url.search = new URLSearchParams(params).toString();
  return googleJson<T>(url.toString(), accessToken, init);
}

export async function getYoutubeDashboard(userId: string) {
  const connection = await getConnection(userId);
  if (!connection) throw new Error("Connect your YouTube channel first.");

  const [channelData, playlistData, analytics] = await Promise.all([
    youtubeRequest<{
      items?: Array<{
        statistics?: Record<string, string>;
        contentDetails?: { relatedPlaylists?: { uploads?: string } };
      }>;
    }>(userId, "channels", { part: "statistics,contentDetails", id: connection.channel_id }),
    youtubeRequest<{
      items?: Array<{
        id: string;
        snippet?: { title?: string; description?: string };
        status?: { privacyStatus?: string };
      }>;
    }>(userId, "playlists", {
      part: "snippet,status",
      channelId: connection.channel_id,
      maxResults: "25",
    }),
    getYoutubeAnalytics(userId),
  ]);
  const channel = channelData.items?.[0];
  const uploadsPlaylistId = channel?.contentDetails?.relatedPlaylists?.uploads;
  const playlistItems = uploadsPlaylistId
    ? await youtubeRequest<{
        items?: Array<{
          contentDetails?: { videoId?: string };
          snippet?: {
            title?: string;
            publishedAt?: string;
            thumbnails?: { medium?: { url?: string } };
          };
        }>;
      }>(userId, "playlistItems", {
        part: "snippet,contentDetails",
        playlistId: uploadsPlaylistId,
        maxResults: "25",
      })
    : { items: [] };
  const videoIds = (playlistItems.items ?? [])
    .map((item) => item.contentDetails?.videoId)
    .filter((id): id is string => Boolean(id));
  const videoData = videoIds.length
    ? await youtubeRequest<{
        items?: Array<{
          id: string;
          snippet?: { title?: string; description?: string; tags?: string[]; publishedAt?: string };
          status?: { privacyStatus?: string };
          statistics?: Record<string, string>;
        }>;
      }>(userId, "videos", { part: "snippet,status,statistics", id: videoIds.join(",") })
    : { items: [] };

  return {
    channel: {
      id: connection.channel_id,
      title: connection.channel_title,
      thumbnailUrl: connection.channel_thumbnail_url,
      statistics: channel?.statistics ?? {},
    },
    videos: videoData.items ?? [],
    playlists: playlistData.items ?? [],
    analytics,
  };
}

export async function getYoutubeAnalytics(userId: string) {
  const end = new Date();
  const start = new Date(end.getTime() - 28 * 24 * 60 * 60 * 1000);
  const formatDate = (date: Date) => date.toISOString().slice(0, 10);
  const accessToken = await getAccessToken(userId);
  const url = new URL(ANALYTICS_API_URL);
  url.search = new URLSearchParams({
    ids: "channel==MINE",
    startDate: formatDate(start),
    endDate: formatDate(end),
    metrics: "views,estimatedMinutesWatched,subscribersGained",
    dimensions: "day",
    sort: "day",
  }).toString();
  return googleJson<{
    columnHeaders?: Array<{ name?: string; type?: string; dataType?: string }>;
    rows?: Array<Array<string | number | null>>;
  }>(url.toString(), accessToken);
}

export async function updateYoutubeVideo(
  userId: string,
  input: {
    videoId: string;
    title: string;
    description: string;
    tags: string[];
    privacyStatus: "private" | "unlisted" | "public";
  },
) {
  const existing = await youtubeRequest<{
    items?: Array<{ snippet?: Record<string, unknown>; status?: Record<string, unknown> }>;
  }>(userId, "videos", { part: "snippet,status", id: input.videoId });
  const video = existing.items?.[0];
  if (!video?.snippet || !video.status)
    throw new Error("YouTube video was not found or cannot be edited.");
  const snippet = {
    ...video.snippet,
    title: input.title,
    description: input.description,
    tags: input.tags,
  };
  const status = { ...video.status, privacyStatus: input.privacyStatus };
  return youtubeRequest<{ id: string }>(
    userId,
    "videos",
    { part: "snippet,status" },
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: input.videoId, snippet, status }),
    },
  );
}

export async function createYoutubePlaylist(
  userId: string,
  input: { title: string; description: string; privacyStatus: "private" | "unlisted" | "public" },
) {
  return youtubeRequest<{ id: string }>(
    userId,
    "playlists",
    { part: "snippet,status" },
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        snippet: { title: input.title, description: input.description },
        status: { privacyStatus: input.privacyStatus },
      }),
    },
  );
}

export async function updateYoutubePlaylist(
  userId: string,
  input: {
    playlistId: string;
    title: string;
    description: string;
    privacyStatus: "private" | "unlisted" | "public";
  },
) {
  const existing = await youtubeRequest<{
    items?: Array<{ snippet?: Record<string, unknown>; status?: Record<string, unknown> }>;
  }>(userId, "playlists", { part: "snippet,status", id: input.playlistId });
  const playlist = existing.items?.[0];
  if (!playlist?.snippet || !playlist.status)
    throw new Error("YouTube playlist was not found or cannot be edited.");
  return youtubeRequest<{ id: string }>(
    userId,
    "playlists",
    { part: "snippet,status" },
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: input.playlistId,
        snippet: { ...playlist.snippet, title: input.title, description: input.description },
        status: { ...playlist.status, privacyStatus: input.privacyStatus },
      }),
    },
  );
}

export async function addYoutubeVideoToPlaylist(
  userId: string,
  playlistId: string,
  videoId: string,
) {
  return youtubeRequest<{ id: string }>(
    userId,
    "playlistItems",
    { part: "snippet" },
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        snippet: {
          playlistId,
          resourceId: { kind: "youtube#video", videoId },
        },
      }),
    },
  );
}

export async function listYoutubeComments(userId: string, videoId: string) {
  return youtubeRequest<{
    items?: Array<{
      id: string;
      snippet?: {
        topLevelComment?: {
          id?: string;
          snippet?: { textDisplay?: string; authorDisplayName?: string; publishedAt?: string };
        };
        canReply?: boolean;
      };
    }>;
  }>(userId, "commentThreads", { part: "snippet", videoId, maxResults: "50", order: "time" });
}

export async function replyYoutubeComment(userId: string, parentId: string, text: string) {
  return youtubeRequest<{ id: string }>(
    userId,
    "comments",
    { part: "snippet" },
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ snippet: { parentId, textOriginal: text } }),
    },
  );
}

export async function moderateYoutubeComment(
  userId: string,
  commentId: string,
  moderationStatus: "heldForReview" | "published" | "rejected",
) {
  return youtubeRequest<{ id: string }>(
    userId,
    "comments/setModerationStatus",
    { id: commentId, moderationStatus },
    { method: "POST" },
  );
}

export async function streamYoutubeThumbnailUpload(
  userId: string,
  videoId: string,
  request: Request,
) {
  const contentLength = Number(request.headers.get("x-upload-length"));
  const contentType = request.headers.get("content-type") ?? "";
  if (
    !Number.isSafeInteger(contentLength) ||
    contentLength < 1 ||
    contentLength > 2 * 1024 * 1024
  ) {
    throw new Error("Thumbnail size is missing or exceeds the 2 MB limit.");
  }
  if (!["image/jpeg", "image/png"].includes(contentType)) {
    throw new Error("YouTube thumbnails must be JPEG or PNG images.");
  }
  if (!request.body) throw new Error("The thumbnail upload body is empty.");
  const accessToken = await getAccessToken(userId);
  const response = await fetch(
    `https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(videoId)}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": contentType,
        "Content-Length": String(contentLength),
      },
      body: request.body,
      duplex: "half",
    } as RequestInit & { duplex: "half" },
  );
  if (!response.ok) throw await readGoogleError(response, "YouTube thumbnail upload failed.");
  return (await response.json()) as { items?: unknown[] };
}

export async function streamYoutubeVideoUpload(
  userId: string,
  request: Request,
  input: {
    title: string;
    description: string;
    tags: string[];
    privacyStatus: "private" | "unlisted" | "public";
  },
) {
  const contentLength = Number(request.headers.get("x-upload-length"));
  const contentType = request.headers.get("content-type") ?? "";
  if (
    !Number.isSafeInteger(contentLength) ||
    contentLength < 1 ||
    contentLength > 2 * 1024 * 1024 * 1024
  ) {
    throw new Error("Video size is missing or exceeds the 2 GB upload limit.");
  }
  if (!contentType.startsWith("video/")) throw new Error("Upload a supported video file.");
  if (!request.body) throw new Error("The video upload body is empty.");

  const accessToken = await getAccessToken(userId);
  const startResponse = await fetch(
    "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": contentType,
        "X-Upload-Content-Length": String(contentLength),
      },
      body: JSON.stringify({
        snippet: { title: input.title, description: input.description, tags: input.tags },
        status: { privacyStatus: input.privacyStatus },
      }),
    },
  );
  if (!startResponse.ok)
    throw await readGoogleError(startResponse, "Could not start the YouTube upload.");
  const uploadUrl = startResponse.headers.get("location");
  if (!uploadUrl || new URL(uploadUrl).host !== "www.googleapis.com") {
    throw new Error("Google did not return a valid YouTube upload URL.");
  }

  const uploadResponse = await fetch(uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": contentType, "Content-Length": String(contentLength) },
    body: request.body,
    duplex: "half",
  } as RequestInit & { duplex: "half" });
  if (!uploadResponse.ok)
    throw await readGoogleError(uploadResponse, "YouTube video upload failed.");
  return (await uploadResponse.json()) as { id: string; snippet?: { title?: string } };
}
