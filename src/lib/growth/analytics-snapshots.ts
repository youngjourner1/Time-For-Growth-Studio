import { createHash } from "node:crypto";
import type { Database } from "@/integrations/supabase/types";

type AnalyticsReport = {
  columnHeaders?: Array<{ name?: string; type?: string; dataType?: string }>;
  rows?: Array<Array<string | number | null>>;
};

type SnapshotInsert = Database["public"]["Tables"]["youtube_analytics_snapshots"]["Insert"];

export function buildAnalyticsSnapshotRows({
  userId,
  youtubeChannelId,
  periodStart,
  periodEnd,
  sampledAt,
  refreshBucket,
  report,
}: {
  userId: string;
  youtubeChannelId: string;
  periodStart: string;
  periodEnd: string;
  sampledAt: string;
  refreshBucket: number;
  report: AnalyticsReport;
}): SnapshotInsert[] {
  const headers = (report.columnHeaders ?? []).map((header) => header.name ?? "");
  return (report.rows ?? []).flatMap((row) => {
    const values = Object.fromEntries(headers.map((header, index) => [header, row[index]]));
    const reportDate = values["day"];
    if (typeof reportDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(reportDate)) return [];
    const numeric = (name: string): number | null => {
      const value = values[name];
      if (typeof value !== "number" && typeof value !== "string") return null;
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : null;
    };
    const snapshotKey = createHash("sha256")
      .update(`${userId}:${youtubeChannelId}:${reportDate}:${refreshBucket}`)
      .digest("hex");
    return [
      {
        snapshot_key: snapshotKey,
        user_id: userId,
        youtube_channel_id: youtubeChannelId,
        video_id: null,
        report_date: reportDate,
        period_start: periodStart,
        period_end: periodEnd,
        sampled_at: sampledAt,
        views: numeric("views"),
        estimated_minutes_watched: numeric("estimatedMinutesWatched"),
        subscriber_change: numeric("subscribersGained"),
        impressions: numeric("impressions"),
        impressions_ctr: numeric("impressionsClickThroughRate"),
        average_view_duration_seconds: numeric("averageViewDuration"),
        likes: numeric("likes"),
        comments: numeric("comments"),
        retention_points: [],
        traffic_sources: [],
        title_version_hash: null,
        thumbnail_version_hash: null,
        published_at: null,
        raw_report: { headers, row },
      },
    ];
  });
}

export type VideoPerformanceSummary = {
  videoId: string;
  views: number;
  estimatedMinutesWatched: number;
  averageViewDurationSeconds: number;
  likes: number;
  comments: number;
  subscribersGained: number;
};

export function parseVideoAnalyticsRows(report: AnalyticsReport): VideoPerformanceSummary[] {
  const headers = (report.columnHeaders ?? []).map((header) => header.name ?? "");
  return (report.rows ?? []).flatMap((row) => {
    const values = Object.fromEntries(headers.map((header, index) => [header, row[index]]));
    const videoId = values["video"];
    if (typeof videoId !== "string" || !videoId.trim()) return [];
    const num = (name: string): number => {
      const value = values[name];
      if (typeof value !== "number" && typeof value !== "string") return 0;
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : 0;
    };
    return [
      {
        videoId: videoId.trim(),
        views: num("views"),
        estimatedMinutesWatched: num("estimatedMinutesWatched"),
        averageViewDurationSeconds: num("averageViewDuration"),
        likes: num("likes"),
        comments: num("comments"),
        subscribersGained: num("subscribersGained"),
      },
    ];
  });
}

export function buildVideoAnalyticsSnapshotRows({
  userId,
  youtubeChannelId,
  periodStart,
  periodEnd,
  sampledAt,
  refreshBucket,
  report,
}: {
  userId: string;
  youtubeChannelId: string;
  periodStart: string;
  periodEnd: string;
  sampledAt: string;
  refreshBucket: number;
  report: AnalyticsReport;
}): SnapshotInsert[] {
  const headers = (report.columnHeaders ?? []).map((header) => header.name ?? "");
  const summaries = parseVideoAnalyticsRows(report);
  return summaries.map((summary, idx) => ({
    snapshot_key: createHash("sha256")
      .update(`${userId}:${youtubeChannelId}:video:${summary.videoId}:${refreshBucket}`)
      .digest("hex"),
    user_id: userId,
    youtube_channel_id: youtubeChannelId,
    video_id: summary.videoId,
    report_date: periodEnd,
    period_start: periodStart,
    period_end: periodEnd,
    sampled_at: sampledAt,
    views: summary.views,
    estimated_minutes_watched: summary.estimatedMinutesWatched,
    subscriber_change: summary.subscribersGained,
    impressions: null,
    impressions_ctr: null,
    average_view_duration_seconds: summary.averageViewDurationSeconds,
    likes: summary.likes,
    comments: summary.comments,
    retention_points: [],
    traffic_sources: [],
    title_version_hash: null,
    thumbnail_version_hash: null,
    published_at: null,
    raw_report: { headers, row: report.rows?.[idx] ?? [] },
  }));
}
