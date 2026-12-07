import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  classifyProductionError,
  createOccurrenceKey,
  addLocalCalendarDays,
  getLocalDateTime,
  getRetryDelayMs,
  isScheduledWeekday,
  isProductionJobClaimable,
  resolveLocalOccurrence,
} from "../src/lib/production/calendar.ts";

const migration = fs.readFileSync(
  path.resolve(process.cwd(), "drizzle/migrations/0010_durable_missions_jobs_calendar.sql"),
  "utf8",
);
const queueMigration = fs.readFileSync(
  path.resolve(process.cwd(), "drizzle/migrations/0013_calendar_production_queue.sql"),
  "utf8",
);
const recoveryMigration = fs.readFileSync(
  path.resolve(process.cwd(), "drizzle/migrations/0014_exhausted_worker_recovery.sql"),
  "utf8",
);
const renderMigration = fs.readFileSync(
  path.resolve(process.cwd(), "drizzle/migrations/0015_durable_remote_render_jobs.sql"),
  "utf8",
);
const pipelineTick = fs.readFileSync(
  path.resolve(process.cwd(), "src/lib/pipeline-tick.server.ts"),
  "utf8",
);
const backgroundWorker = fs.readFileSync(
  path.resolve(process.cwd(), "src/lib/background.server.ts"),
  "utf8",
);
const renderWorker = fs.readFileSync(
  path.resolve(process.cwd(), "src/lib/rendering/production-worker.server.ts"),
  "utf8",
);
const renderRoute = fs.readFileSync(
  path.resolve(process.cwd(), "src/routes/api/render-video.ts"),
  "utf8",
);

test("calendar local times resolve normal, ambiguous, and skipped DST occurrences", () => {
  assert.deepEqual(
    resolveLocalOccurrence({
      localDate: "2025-01-15",
      localTime: "12:00",
      timezone: "America/New_York",
    }),
    { scheduledAt: "2025-01-15T17:00:00.000Z", dstResolution: "normal" },
  );
  assert.deepEqual(
    resolveLocalOccurrence({
      localDate: "2025-11-02",
      localTime: "01:30",
      timezone: "America/New_York",
    }),
    { scheduledAt: "2025-11-02T05:30:00.000Z", dstResolution: "ambiguous_earlier" },
  );
  assert.deepEqual(
    resolveLocalOccurrence({
      localDate: "2025-03-09",
      localTime: "02:30",
      timezone: "America/New_York",
    }),
    { scheduledAt: null, dstResolution: "skipped_gap" },
  );
});

test("occurrence keys normalize timezone aliases and identifiers", () => {
  const input = {
    localDate: "2025-11-02",
    localTime: "01:30",
    timezone: "US/Eastern",
  };
  assert.equal(
    createOccurrenceKey("SLOT-1", input, " Morning "),
    createOccurrenceKey("slot-1", { ...input, timezone: "America/New_York" }, "morning"),
  );
  assert.throws(() => createOccurrenceKey(" ", input), /identifiers are required/);
});

test("calendar recurrence follows ISO weekdays and local dates across timezone boundaries", () => {
  assert.deepEqual(getLocalDateTime(Date.parse("2025-01-01T04:30:00.000Z"), "America/New_York"), {
    localDate: "2024-12-31",
    localTime: "23:30",
  });
  assert.equal(isScheduledWeekday("2025-01-05", { frequency: "weekly", weekdays: [7] }), true);
  assert.equal(isScheduledWeekday("2025-01-06", { frequency: "weekly", weekdays: [7] }), false);
  assert.equal(isScheduledWeekday("2025-01-06", { frequency: "daily" }), true);
  assert.equal(addLocalCalendarDays("2024-02-28", 1), "2024-02-29");
  assert.throws(
    () => isScheduledWeekday("2025-01-06", { frequency: "weekly", weekdays: [] }),
    /requires ISO weekdays/,
  );
});

test("durable jobs recover after lease expiry, defer active leases, and honor retry time", () => {
  const now = Date.parse("2025-01-01T00:00:00.000Z");
  assert.equal(
    isProductionJobClaimable(
      "running",
      "2024-12-31T23:00:00.000Z",
      "2024-12-31T23:59:00.000Z",
      now,
    ),
    true,
  );
  assert.equal(
    isProductionJobClaimable(
      "running",
      "2024-12-31T23:00:00.000Z",
      "2025-01-01T00:01:00.000Z",
      now,
    ),
    false,
  );
  assert.equal(
    isProductionJobClaimable("retry_wait", "2025-01-01T00:05:00.000Z", null, now),
    false,
  );
  assert.equal(isProductionJobClaimable("queued", "2024-12-31T23:00:00.000Z", null, now), true);
});

test("retry delay is capped and error classification separates blocked and transient states", () => {
  const policy = { baseDelaySeconds: 60, maxDelaySeconds: 3600 };
  assert.equal(getRetryDelayMs(1, policy), 60_000);
  assert.equal(getRetryDelayMs(3, policy), 240_000);
  assert.equal(getRetryDelayMs(10, policy), 3_600_000);
  assert.equal(classifyProductionError(new Error("rights approval is required")).retryable, false);
  assert.deepEqual(classifyProductionError(new Error("Provider returned 429 rate limit")), {
    errorClass: "quota",
    retryable: true,
    message: "Provider returned 429 rate limit",
  });
});

test("Phase 3 migration defines durable runs, jobs, idempotent occurrences, and secured queueing", () => {
  for (const table of [
    "content_missions",
    "calendar_slots",
    "calendar_occurrences",
    "production_runs",
    "production_jobs",
    "job_attempts",
    "stage_outputs",
    "notifications",
  ]) {
    assert.match(migration, new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${table}`));
  }
  assert.match(migration, /occurrence_key text NOT NULL UNIQUE/);
  assert.match(migration, /last_processed_local_date date/);
  assert.match(migration, /late_policy = 'skip_after_grace'/);
  assert.match(migration, /late_policy = 'require_review'/);
  assert.match(migration, /Calendar slot is disabled or unavailable/);
  assert.match(
    migration,
    /INSERT INTO public\.projects\([\s\S]+INSERT INTO public\.content_missions/,
  );
  assert.match(migration, /Production run input manifests are immutable/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.complete_production_job/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.record_production_job_failure/);
  assert.match(migration, /INSERT INTO public\.notifications/);
  assert.match(
    migration,
    /FROM public\.production_jobs[\s\S]+idempotency_key = _idempotency_key AND project_id = v_project\.id/,
  );
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.queue_project_production/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.materialize_calendar_occurrence/);
  assert.match(migration, /public\.owns_project\(project_id\)/);
});

test("calendar production queues one durable job atomically and reports failed occurrences", () => {
  assert.match(
    queueMigration,
    /calendar_slots_channel_required CHECK \(channel_id IS NOT NULL\) NOT VALID/,
  );
  assert.match(migration, /occurrence_key text NOT NULL UNIQUE/);
  assert.match(queueMigration, /ON CONFLICT \(occurrence_key\) DO NOTHING/);
  assert.match(queueMigration, /INSERT INTO public\.production_runs/);
  assert.match(queueMigration, /INSERT INTO public\.production_jobs/);
  assert.match(queueMigration, /idempotency_key, input_manifest, input_hash/);
  assert.match(
    queueMigration,
    /status = CASE WHEN v_auto_production THEN 'production_queued' ELSE 'mission_created' END/,
  );
  assert.match(
    queueMigration,
    /CREATE OR REPLACE FUNCTION public\.record_calendar_occurrence_failure/,
  );
  assert.match(queueMigration, /'calendar_occurrence_failed'/);
  assert.match(queueMigration, /CREATE OR REPLACE FUNCTION public\.claim_production_job/);
  assert.match(queueMigration, /FOR UPDATE SKIP LOCKED/);
  assert.match(queueMigration, /INSERT INTO public\.job_attempts/);
  assert.match(queueMigration, /GRANT EXECUTE ON FUNCTION public\.claim_production_job/);
  assert.match(queueMigration, /status = 'awaiting_render'/);
  assert.match(
    queueMigration,
    /A production run cannot complete before a technically verified render/,
  );
  assert.match(queueMigration, /'render_required'/);
});

test("expired worker leases stop retrying after the configured attempt limit", () => {
  assert.match(recoveryMigration, /attempt_count >= max_attempts/);
  assert.match(recoveryMigration, /error_class = 'worker_lost'/);
  assert.match(recoveryMigration, /SET status = 'failed'/);
  assert.match(recoveryMigration, /SET status = 'blocked'/);
  assert.match(recoveryMigration, /'mission_blocked'/);
  assert.match(backgroundWorker, /\.rpc\(\s*"fail_exhausted_production_job"/);
  assert.match(backgroundWorker, /activeJob === "terminal"/);
});

test("render requests queue immutable storage-backed jobs completed only after technical QC", () => {
  assert.match(renderMigration, /ADD COLUMN input_manifest jsonb NOT NULL/);
  assert.match(renderMigration, /ADD COLUMN progress jsonb NOT NULL/);
  assert.match(renderMigration, /CREATE OR REPLACE FUNCTION public\.queue_render_production_job/);
  assert.match(renderMigration, /CREATE OR REPLACE FUNCTION public\.claim_render_production_job/);
  assert.match(renderMigration, /FOR UPDATE SKIP LOCKED/);
  assert.match(renderMigration, /CREATE OR REPLACE FUNCTION public\.cancel_render_production_job/);
  assert.match(renderMigration, /outputHash/);
  assert.match(renderMigration, /technicalQcStatus/);
  assert.match(
    renderMigration,
    /A render job requires a verified output hash and passing technical QC/,
  );
  assert.match(
    renderMigration,
    /SET status = 'failed',\s+rights_check_result = jsonb_build_object\('error', v_error\)/,
  );
  assert.match(renderMigration, /status = 'completed'/);
  assert.match(renderWorker, /checksum !== input\.assetChecksums\[objectPath\]/);
  assert.match(
    renderWorker,
    /\.upload\(outputObjectPath, createReadStream\(renderResult\.outputVideoPath\)/,
  );
  assert.match(renderWorker, /\.rpc\("complete_production_job"/);
  assert.match(renderWorker, /quality\.status === "FAIL"/);
  assert.match(renderRoute, /\.rpc\(\s*"queue_render_production_job"/);
  assert.doesNotMatch(renderRoute, /createAndRunRenderJob/);
});

test("pipeline scheduler discovers durable jobs independently of project bg_status", () => {
  assert.match(pipelineTick, /\.from\("production_jobs"\)/);
  assert.match(pipelineTick, /isProductionJobClaimable/);
  assert.match(backgroundWorker, /\.rpc\("claim_production_job"/);
  assert.match(queueMigration, /UPDATE public\.projects\s+SET bg_status = 'running'/);
});
