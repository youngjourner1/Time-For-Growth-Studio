import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { isYoutubeVisibilityPromotion } from "@/lib/publishing/gates";
import { buildYoutubeUploadStatus } from "@/lib/publishing/youtube-status";
import {
  buildAnalyticsSnapshotRows,
  buildVideoAnalyticsSnapshotRows,
  parseVideoAnalyticsRows,
  type VideoPerformanceSummary,
} from "@/lib/growth/analytics-snapshots";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const YOUTUBE_API_URL = "https://www.googleapis.com/youtube/v3";
const ANALYTICS_API_URL = "https://youtubeanalytics.googleapis.com/v2/reports";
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

export type StoredYoutubeConnection = {
  channel_id: string;
  channel_title: string;
  channel_thumbnail_url: string | null;
  custom_url?: string | null;
  linked_studio_channel_id?: string | null;
  refresh_token_ciphertext: string;
  scopes: string[];
  created_at: string;
  updated_at: string;
  is_active?: boolean;
};

type LegacyYoutubeConnection = {
  user_id: string;
  channel_id: string;
  channel_title: string;
  channel_thumbnail_url: string | null;
  refresh_token_ciphertext: string;
  scopes: string[];
  created_at: string;
  updated_at: string;
};

export type PublicYoutubeConnectionSummary = {
  channelId: string;
  channelTitle: string;
  thumbnailUrl: string | null;
  customUrl: string | null;
  linkedStudioChannelId: string | null;
  connectedAt: string;
  updatedAt: string;
  isActive: boolean;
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

function createOAuthState(
  userId: string,
  nonce: string,
  secret: string,
  options?: { studioChannelId?: string; returnTo?: string },
): string {
  const payload = Buffer.from(
    JSON.stringify({
      userId,
      issuedAt: Date.now(),
      nonce,
      studioChannelId: options?.studioChannelId || null,
      returnTo: options?.returnTo || "/youtube",
    }),
  ).toString("base64url");
  return `${payload}.${signState(payload, secret)}`;
}

function verifyOAuthState(
  state: string,
  cookieNonce: string,
  secret: string,
): { userId: string; studioChannelId: string | null; returnTo: string } {
  const [payload, signature, extra] = state.split(".");
  if (!payload || !signature || extra) throw new Error("Invalid YouTube authorization state.");
  const expected = Buffer.from(signState(payload, secret));
  const actual = Buffer.from(signature);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new Error("Invalid YouTube authorization state.");
  }

  let decoded: {
    userId?: unknown;
    issuedAt?: unknown;
    nonce?: unknown;
    studioChannelId?: unknown;
    returnTo?: unknown;
  };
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

  const returnTo =
    typeof decoded.returnTo === "string" &&
    (decoded.returnTo === "/youtube" || decoded.returnTo === "/channels" || decoded.returnTo === "/settings")
      ? decoded.returnTo
      : "/youtube";

  const studioChannelId =
    typeof decoded.studioChannelId === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      decoded.studioChannelId,
    )
      ? decoded.studioChannelId
      : null;

  return { userId: decoded.userId, studioChannelId, returnTo };
}

async function readGoogleError(response: Response, fallback: string): Promise<Error> {
  let message = fallback;
  try {
    const body = (await response.json()) as { error?: { message?: string } | string };
    if (typeof body.error === "string") message = body.error;
    else if (body.error?.message) message = body.error.message;
  } catch {
    // Keep safe fallback.
  }
  return new Error(message);
}

async function readUserPrefs(userId: string): Promise<Record<string, unknown>> {
  const { data, error } = await supabaseAdmin
    .from("user_settings")
    .select("prefs")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(`Could not load user settings: ${error.message}`);
  if (data?.prefs && typeof data.prefs === "object" && !Array.isArray(data.prefs)) {
    return { ...(data.prefs as Record<string, unknown>) };
  }
  return {};
}

async function writeUserPrefs(userId: string, prefs: Record<string, unknown>): Promise<void> {
  const { error } = await supabaseAdmin
    .from("user_settings")
    .upsert(
      {
        user_id: userId,
        prefs: prefs as any,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );
  if (error) throw new Error(`Could not save YouTube connections: ${error.message}`);
}

async function getLegacyConnection(userId: string): Promise<LegacyYoutubeConnection | null> {
  const { data, error } = await (supabaseAdmin as any)
    .from("youtube_connections")
    .select(
      "user_id,channel_id,channel_title,channel_thumbnail_url,refresh_token_ciphertext,scopes,created_at,updated_at",
    )
    .eq("user_id", userId)
    .maybeSingle();
  if (error) return null;
  return (data as LegacyYoutubeConnection | null) ?? null;
}

async function listStoredConnections(userId: string): Promise<StoredYoutubeConnection[]> {
  const prefs = await readUserPrefs(userId);
  const rawList = Array.isArray(prefs["youtube_connections_v2"])
    ? (prefs["youtube_connections_v2"] as StoredYoutubeConnection[])
    : [];

  const validList = rawList.filter(
    (c) =>
      c &&
      typeof c === "object" &&
      typeof c.channel_id === "string" &&
      typeof c.refresh_token_ciphertext === "string",
  );

  // Seamless migration: include legacy single-row connection if not already present
  const legacy = await getLegacyConnection(userId);
  if (legacy && !validList.some((c) => c.channel_id === legacy.channel_id)) {
    validList.push({
      channel_id: legacy.channel_id,
      channel_title: legacy.channel_title,
      channel_thumbnail_url: legacy.channel_thumbnail_url,
      custom_url: null,
      linked_studio_channel_id: null,
      refresh_token_ciphertext: legacy.refresh_token_ciphertext,
      scopes: legacy.scopes ?? [],
      created_at: legacy.created_at,
      updated_at: legacy.updated_at,
      is_active: validList.length === 0,
    });
  }

  return validList;
}

async function saveStoredConnections(
  userId: string,
  connections: StoredYoutubeConnection[],
): Promise<void> {
  const prefs = await readUserPrefs(userId);
  prefs["youtube_connections_v2"] = connections;
  await writeUserPrefs(userId, prefs);

  // Sync active/first connection to legacy table if available
  const active = connections.find((c) => c.is_active) ?? connections[0];
  try {
    if (active) {
      await (supabaseAdmin as any)
        .from("youtube_connections")
        .upsert(
          {
            user_id: userId,
            channel_id: active.channel_id,
            channel_title: active.channel_title,
            channel_thumbnail_url: active.channel_thumbnail_url,
            refresh_token_ciphertext: active.refresh_token_ciphertext,
            scopes: active.scopes,
            updated_at: active.updated_at,
          },
          { onConflict: "user_id" },
        );
    } else {
      await (supabaseAdmin as any).from("youtube_connections").delete().eq("user_id", userId);
    }
  } catch {
    // Non-fatal if legacy table has schema variations
  }
}

async function getTargetConnection(
  userId: string,
  youtubeChannelId?: string,
): Promise<StoredYoutubeConnection> {
  const list = await listStoredConnections(userId);
  if (list.length === 0) {
    throw new Error("Connect at least one YouTube channel first.");
  }
  if (youtubeChannelId) {
    const match = list.find((c) => c.channel_id === youtubeChannelId);
    if (!match) throw new Error("Selected YouTube channel is not connected.");
    return match;
  }
  return list.find((c) => c.is_active) ?? list[0]!;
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

export function createYoutubeAuthorizationUrl(
  userId: string,
  nonce: string,
  options?: { studioChannelId?: string; returnTo?: string },
): string {
  const config = getConfig();
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(nonce)) throw new Error("Invalid YouTube OAuth nonce.");
  const url = new URL(GOOGLE_AUTH_URL);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    scope: YOUTUBE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "select_account consent",
    include_granted_scopes: "true",
    state: createOAuthState(userId, nonce, config.stateSecret, options),
  }).toString();
  return url.toString();
}

export async function completeYoutubeAuthorization(
  code: string,
  state: string,
  cookieNonce: string,
): Promise<{ returnTo: string; channelId: string; channelTitle: string }> {
  const config = getConfig();
  const { userId, studioChannelId, returnTo } = verifyOAuthState(
    state,
    cookieNonce,
    config.stateSecret,
  );
  const tokenData = await exchangeCode(code, config);
  if (!tokenData.access_token) throw new Error("Google did not return an access token.");

  const channelResponse = await googleJson<{
    items?: Array<{
      id: string;
      snippet?: {
        title?: string;
        customUrl?: string;
        thumbnails?: { default?: { url?: string } };
      };
    }>;
  }>(`${YOUTUBE_API_URL}/channels?part=snippet&mine=true`, tokenData.access_token);
  const channel = channelResponse.items?.[0];
  if (!channel?.id) throw new Error("The authorized Google account has no YouTube channel.");

  const connections = await listStoredConnections(userId);
  const existing = connections.find((c) => c.channel_id === channel.id);

  const refreshToken = tokenData.refresh_token
    ? encryptSecret(tokenData.refresh_token, config.encryptionKey)
    : existing?.refresh_token_ciphertext;
  if (!refreshToken) {
    throw new Error(
      "Google did not provide a refresh token. Revoke this app's access in Google Account settings and try again.",
    );
  }

  const now = new Date().toISOString();
  const scopes = (tokenData.scope ?? YOUTUBE_SCOPES.join(" ")).split(/\s+/).filter(Boolean);
  const nextEntry: StoredYoutubeConnection = {
    channel_id: channel.id,
    channel_title: channel.snippet?.title ?? "YouTube channel",
    channel_thumbnail_url: channel.snippet?.thumbnails?.default?.url ?? null,
    custom_url: channel.snippet?.customUrl ?? existing?.custom_url ?? null,
    linked_studio_channel_id: studioChannelId ?? existing?.linked_studio_channel_id ?? null,
    refresh_token_ciphertext: refreshToken,
    scopes,
    created_at: existing?.created_at ?? now,
    updated_at: now,
    is_active: true,
  };

  const updatedList: StoredYoutubeConnection[] = connections
    .filter((c) => c.channel_id !== channel.id)
    .map((c) => ({ ...c, is_active: false as const }));
  updatedList.unshift(nextEntry);

  await saveStoredConnections(userId, updatedList);
  return {
    returnTo,
    channelId: nextEntry.channel_id,
    channelTitle: nextEntry.channel_title,
  };
}

export async function getYoutubeConnectionStatus(userId: string) {
  const list = await listStoredConnections(userId);
  if (list.length === 0) {
    return {
      connected: false as const,
      connections: [] as PublicYoutubeConnectionSummary[],
    };
  }
  const active = list.find((c) => c.is_active) ?? list[0]!;
  const connections: PublicYoutubeConnectionSummary[] = list.map((c) => ({
    channelId: c.channel_id,
    channelTitle: c.channel_title,
    thumbnailUrl: c.channel_thumbnail_url,
    customUrl: c.custom_url ?? null,
    linkedStudioChannelId: c.linked_studio_channel_id ?? null,
    connectedAt: c.created_at,
    updatedAt: c.updated_at,
    isActive: c.channel_id === active.channel_id,
  }));

  return {
    connected: true as const,
    channelId: active.channel_id,
    channelTitle: active.channel_title,
    thumbnailUrl: active.channel_thumbnail_url,
    connectedAt: active.created_at,
    connections,
  };
}

export async function setActiveYoutubeChannel(
  userId: string,
  youtubeChannelId: string,
): Promise<void> {
  const list = await listStoredConnections(userId);
  if (!list.some((c) => c.channel_id === youtubeChannelId)) {
    throw new Error("That YouTube channel is not connected.");
  }
  const updated = list.map((c) => ({
    ...c,
    is_active: c.channel_id === youtubeChannelId,
  }));
  await saveStoredConnections(userId, updated);
}

export async function linkYoutubeToStudioChannel(
  userId: string,
  youtubeChannelId: string,
  studioChannelId: string | null,
): Promise<void> {
  const list = await listStoredConnections(userId);
  if (!list.some((c) => c.channel_id === youtubeChannelId)) {
    throw new Error("That YouTube channel is not connected.");
  }
  const updated = list.map((c) => {
    if (c.channel_id === youtubeChannelId) {
      return {
        ...c,
        linked_studio_channel_id: studioChannelId,
        updated_at: new Date().toISOString(),
      };
    }
    // Ensure a studio channel is linked to at most one YouTube connection at a time
    if (studioChannelId && c.linked_studio_channel_id === studioChannelId) {
      return { ...c, linked_studio_channel_id: null };
    }
    return c;
  });
  await saveStoredConnections(userId, updated);
}

export async function disconnectYoutube(
  userId: string,
  youtubeChannelId?: string,
): Promise<void> {
  if (!youtubeChannelId) {
    await saveStoredConnections(userId, []);
    return;
  }
  const list = await listStoredConnections(userId);
  const remaining = list.filter((c) => c.channel_id !== youtubeChannelId);
  if (remaining.length > 0 && !remaining.some((c) => c.is_active)) {
    remaining[0]!.is_active = true;
  }
  await saveStoredConnections(userId, remaining);
}

async function getAccessToken(userId: string, youtubeChannelId?: string): Promise<{
  accessToken: string;
  connection: StoredYoutubeConnection;
}> {
  const config = getConfig();
  const connection = await getTargetConnection(userId, youtubeChannelId);
  let refreshToken: string;
  try {
    refreshToken = decryptSecret(connection.refresh_token_ciphertext, config.encryptionKey);
  } catch {
    throw new Error(
      `Saved YouTube credentials for "${connection.channel_title}" cannot be decrypted. Disconnect and reconnect it.`,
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
      `YouTube authorization for "${connection.channel_title}" expired or was revoked. Reconnect it. (${error.message})`,
    );
  }
  const data = (await response.json()) as { access_token?: string; refresh_token?: string };
  if (!data.access_token) throw new Error("Google did not return a refreshed access token.");
  if (data.refresh_token) {
    const all = await listStoredConnections(userId);
    const updated = all.map((c) =>
      c.channel_id === connection.channel_id
        ? {
            ...c,
            refresh_token_ciphertext: encryptSecret(data.refresh_token!, config.encryptionKey),
            updated_at: new Date().toISOString(),
          }
        : c,
    );
    await saveStoredConnections(userId, updated);
  }
  return { accessToken: data.access_token, connection };
}

async function youtubeRequest<T>(
  userId: string,
  path: string,
  params: Record<string, string>,
  init?: RequestInit,
  youtubeChannelId?: string,
): Promise<T> {
  const { accessToken } = await getAccessToken(userId, youtubeChannelId);
  const url = new URL(`${YOUTUBE_API_URL}/${path}`);
  url.search = new URLSearchParams(params).toString();
  return googleJson<T>(url.toString(), accessToken, init);
}

export async function getYoutubeDashboard(userId: string, youtubeChannelId?: string) {
  const connection = await getTargetConnection(userId, youtubeChannelId);

  const [channelData, playlistData, analytics, videoAnalytics] = await Promise.all([
    youtubeRequest<{
      items?: Array<{
        statistics?: Record<string, string>;
        contentDetails?: { relatedPlaylists?: { uploads?: string } };
      }>;
    }>(
      userId,
      "channels",
      { part: "statistics,contentDetails", id: connection.channel_id },
      undefined,
      connection.channel_id,
    ),
    youtubeRequest<{
      items?: Array<{
        id: string;
        snippet?: { title?: string; description?: string };
        status?: { privacyStatus?: string };
      }>;
    }>(
      userId,
      "playlists",
      {
        part: "snippet,status",
        channelId: connection.channel_id,
        maxResults: "25",
      },
      undefined,
      connection.channel_id,
    ),
    getYoutubeAnalytics(userId, connection.channel_id),
    getYoutubeVideoAnalytics(userId, connection.channel_id).catch(() => [] as VideoPerformanceSummary[]),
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
      }>(
        userId,
        "playlistItems",
        {
          part: "snippet,contentDetails",
          playlistId: uploadsPlaylistId,
          maxResults: "25",
        },
        undefined,
        connection.channel_id,
      )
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
      }>(
        userId,
        "videos",
        { part: "snippet,status,statistics", id: videoIds.join(",") },
        undefined,
        connection.channel_id,
      )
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
    videoAnalytics,
  };
}

export async function getYoutubeVideoAnalytics(
  userId: string,
  youtubeChannelId?: string,
): Promise<VideoPerformanceSummary[]> {
  const end = new Date();
  const start = new Date(end.getTime() - 28 * 24 * 60 * 60 * 1000);
  const formatDate = (date: Date) => date.toISOString().slice(0, 10);
  const { accessToken, connection } = await getAccessToken(userId, youtubeChannelId);
  const url = new URL(ANALYTICS_API_URL);
  url.search = new URLSearchParams({
    ids: `channel==${connection.channel_id}`,
    startDate: formatDate(start),
    endDate: formatDate(end),
    metrics: "views,estimatedMinutesWatched,averageViewDuration,likes,comments,subscribersGained",
    dimensions: "video",
    sort: "-views",
    maxResults: "20",
  }).toString();

  type AnalyticsReport = {
    columnHeaders?: Array<{ name?: string; type?: string; dataType?: string }>;
    rows?: Array<Array<string | number | null>>;
  };
  let report: AnalyticsReport;
  try {
    report = await googleJson<AnalyticsReport>(url.toString(), accessToken);
  } catch {
    url.searchParams.set("ids", "channel==MINE");
    report = await googleJson<AnalyticsReport>(url.toString(), accessToken);
  }

  const sampledAt = new Date();
  const refreshBucket = Math.floor(sampledAt.getTime() / (6 * 60 * 60 * 1000));
  const snapshots = buildVideoAnalyticsSnapshotRows({
    userId,
    youtubeChannelId: connection.channel_id,
    periodStart: formatDate(start),
    periodEnd: formatDate(end),
    sampledAt: sampledAt.toISOString(),
    refreshBucket,
    report,
  });
  if (snapshots.length) {
    const { error: saveError } = await supabaseAdmin
      .from("youtube_analytics_snapshots")
      .upsert(snapshots, { onConflict: "snapshot_key", ignoreDuplicates: true });
    if (saveError) {
      throw new Error(`Could not persist YouTube video analytics snapshots: ${saveError.message}`);
    }
  }
  return parseVideoAnalyticsRows(report);
}

export async function getYoutubeAnalytics(userId: string, youtubeChannelId?: string) {
  const end = new Date();
  const start = new Date(end.getTime() - 28 * 24 * 60 * 60 * 1000);
  const formatDate = (date: Date) => date.toISOString().slice(0, 10);
  const { accessToken, connection } = await getAccessToken(userId, youtubeChannelId);
  const url = new URL(ANALYTICS_API_URL);
  url.search = new URLSearchParams({
    ids: `channel==${connection.channel_id}`,
    startDate: formatDate(start),
    endDate: formatDate(end),
    metrics: "views,estimatedMinutesWatched,subscribersGained,averageViewDuration,likes,comments",
    dimensions: "day",
    sort: "day",
  }).toString();
  type AnalyticsReport = {
    columnHeaders?: Array<{ name?: string; type?: string; dataType?: string }>;
    rows?: Array<Array<string | number | null>>;
  };
  let report: AnalyticsReport;
  try {
    report = await googleJson<AnalyticsReport>(url.toString(), accessToken);
  } catch {
    // Fallback to channel==MINE if brand-account id syntax returns forbidden.
    url.searchParams.set("ids", "channel==MINE");
    report = await googleJson<AnalyticsReport>(url.toString(), accessToken);
  }

  const sampledAt = new Date();
  const refreshBucket = Math.floor(sampledAt.getTime() / (6 * 60 * 60 * 1000));
  const snapshots = buildAnalyticsSnapshotRows({
    userId,
    youtubeChannelId: connection.channel_id,
    periodStart: formatDate(start),
    periodEnd: formatDate(end),
    sampledAt: sampledAt.toISOString(),
    refreshBucket,
    report,
  });
  if (snapshots.length) {
    const { error: saveError } = await supabaseAdmin
      .from("youtube_analytics_snapshots")
      .upsert(snapshots, { onConflict: "snapshot_key", ignoreDuplicates: true });
    if (saveError) {
      throw new Error(`Could not persist YouTube analytics snapshots: ${saveError.message}`);
    }
  }
  return report;
}

export async function updateYoutubeVideo(
  userId: string,
  input: {
    videoId: string;
    title: string;
    description: string;
    tags: string[];
    privacyStatus: "private" | "unlisted" | "public";
    youtubeChannelId?: string;
  },
) {
  const existing = await youtubeRequest<{
    items?: Array<{ snippet?: Record<string, unknown>; status?: Record<string, unknown> }>;
  }>(
    userId,
    "videos",
    { part: "snippet,status", id: input.videoId },
    undefined,
    input.youtubeChannelId,
  );
  const video = existing.items?.[0];
  if (!video?.snippet || !video.status)
    throw new Error("YouTube video was not found or cannot be edited.");
  const currentPrivacyStatus =
    typeof video.status["privacyStatus"] === "string"
      ? video.status["privacyStatus"]
      : undefined;
  if (isYoutubeVisibilityPromotion(currentPrivacyStatus, input.privacyStatus)) {
    throw new Error(
      "Video visibility can only be promoted through the approved project-render publishing workflow.",
    );
  }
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
    input.youtubeChannelId,
  );
}

export async function createYoutubePlaylist(
  userId: string,
  input: {
    title: string;
    description: string;
    privacyStatus: "private" | "unlisted" | "public";
    youtubeChannelId?: string;
  },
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
    input.youtubeChannelId,
  );
}

export async function updateYoutubePlaylist(
  userId: string,
  input: {
    playlistId: string;
    title: string;
    description: string;
    privacyStatus: "private" | "unlisted" | "public";
    youtubeChannelId?: string;
  },
) {
  const existing = await youtubeRequest<{
    items?: Array<{ snippet?: Record<string, unknown>; status?: Record<string, unknown> }>;
  }>(
    userId,
    "playlists",
    { part: "snippet,status", id: input.playlistId },
    undefined,
    input.youtubeChannelId,
  );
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
    input.youtubeChannelId,
  );
}

export async function addYoutubeVideoToPlaylist(
  userId: string,
  playlistId: string,
  videoId: string,
  youtubeChannelId?: string,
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
    youtubeChannelId,
  );
}

export async function listYoutubeComments(
  userId: string,
  videoId: string,
  youtubeChannelId?: string,
) {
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
  }>(
    userId,
    "commentThreads",
    { part: "snippet", videoId, maxResults: "50", order: "time" },
    undefined,
    youtubeChannelId,
  );
}

export async function replyYoutubeComment(
  userId: string,
  parentId: string,
  text: string,
  youtubeChannelId?: string,
) {
  return youtubeRequest<{ id: string }>(
    userId,
    "comments",
    { part: "snippet" },
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ snippet: { parentId, textOriginal: text } }),
    },
    youtubeChannelId,
  );
}

export async function moderateYoutubeComment(
  userId: string,
  commentId: string,
  moderationStatus: "heldForReview" | "published" | "rejected",
  youtubeChannelId?: string,
) {
  return youtubeRequest<{ id: string }>(
    userId,
    "comments/setModerationStatus",
    { id: commentId, moderationStatus },
    { method: "POST" },
    youtubeChannelId,
  );
}

export async function streamYoutubeThumbnailUpload(
  userId: string,
  videoId: string,
  request: Request,
  youtubeChannelId?: string,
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
  const { accessToken } = await getAccessToken(userId, youtubeChannelId);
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
    containsSyntheticMedia?: boolean;
    publishAt?: string;
    youtubeChannelId?: string;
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

  const statusPayload = buildYoutubeUploadStatus(
    input.privacyStatus,
    input.publishAt,
    input.containsSyntheticMedia ?? false,
  );
  const { accessToken } = await getAccessToken(userId, input.youtubeChannelId);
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
        status: statusPayload,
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

export async function publishLocalVideoToYoutube(
  userId: string,
  localVideoPath: string,
  input: {
    title: string;
    description: string;
    tags: string[];
    privacyStatus: "private" | "unlisted" | "public";
    containsSyntheticMedia: boolean;
    publishAt?: string;
    youtubeChannelId?: string;
    thumbnailBytes?: { bytes: Uint8Array; contentType: "image/png" | "image/jpeg" };
  },
) {
  const fs = await import("node:fs/promises");
  const { createReadStream } = await import("node:fs");
  const { Readable } = await import("node:stream");

  const stat = await fs.stat(localVideoPath);
  if (!stat.isFile() || stat.size < 1 || stat.size > 2 * 1024 * 1024 * 1024) {
    throw new Error("Rendered video file is missing or exceeds YouTube's 2 GB limit.");
  }

  const statusPayload = buildYoutubeUploadStatus(
    input.privacyStatus,
    input.publishAt,
    input.containsSyntheticMedia,
  );
  const { accessToken } = await getAccessToken(userId, input.youtubeChannelId);

  const startResponse = await fetch(
    "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": "video/mp4",
        "X-Upload-Content-Length": String(stat.size),
      },
      body: JSON.stringify({
        snippet: { title: input.title, description: input.description, tags: input.tags },
        status: statusPayload,
      }),
    },
  );
  if (!startResponse.ok)
    throw await readGoogleError(startResponse, "Could not start the YouTube upload.");
  const uploadUrl = startResponse.headers.get("location");
  if (!uploadUrl || new URL(uploadUrl).host !== "www.googleapis.com") {
    throw new Error("Google did not return a valid YouTube upload URL.");
  }

  const webStream = Readable.toWeb(createReadStream(localVideoPath)) as ReadableStream<Uint8Array>;
  const uploadResponse = await fetch(uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": "video/mp4", "Content-Length": String(stat.size) },
    body: webStream,
    duplex: "half",
  } as RequestInit & { duplex: "half" });
  if (!uploadResponse.ok)
    throw await readGoogleError(uploadResponse, "YouTube video upload failed.");

  const uploaded = (await uploadResponse.json()) as { id: string; snippet?: { title?: string } };
  let thumbnailAttached = false;
  if (uploaded.id && input.thumbnailBytes && input.thumbnailBytes.bytes.byteLength <= 2 * 1024 * 1024) {
    const thumbResp = await fetch(
      `https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(uploaded.id)}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": input.thumbnailBytes.contentType,
          "Content-Length": String(input.thumbnailBytes.bytes.byteLength),
        },
        body: input.thumbnailBytes.bytes.buffer.slice(
          input.thumbnailBytes.bytes.byteOffset,
          input.thumbnailBytes.bytes.byteOffset + input.thumbnailBytes.bytes.byteLength,
        ) as ArrayBuffer,
      },
    );
    thumbnailAttached = thumbResp.ok;
  }

  return { video: uploaded, thumbnailAttached };
}
