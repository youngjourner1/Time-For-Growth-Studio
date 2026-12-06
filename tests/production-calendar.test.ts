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
