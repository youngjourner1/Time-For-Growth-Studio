import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  getConfiguredShortCount,
  hasBlockingEditorialFinding,
} from "../src/lib/growth/quality-policy.ts";
import { buildAnalyticsSnapshotRows } from "../src/lib/growth/analytics-snapshots.ts";
import { buildYoutubeUploadStatus } from "../src/lib/publishing/youtube-status.ts";
import {
  decryptUserSecret,
  encryptUserSecret,
  protectStoredUserSecret,
} from "../src/lib/user-secrets.server.ts";
import { redactSensitiveText } from "../src/lib/security/redaction.ts";
import { classifyProductionError } from "../src/lib/production/calendar.ts";

test("advisory editorial warnings do not block a production gate", () => {
  assert.equal(
    hasBlockingEditorialFinding([
      { verdict: "PASS" },
      { verdict: "WARN", area: "Originality", note: "Consider a more distinct opening." },
    ]),
    false,
  );
});

test("editorial failures remain publishing blockers", () => {
  assert.equal(
    hasBlockingEditorialFinding([
      { verdict: "WARN" },
      { verdict: "FAIL", area: "Fact check", note: "A material claim has no supporting source." },
    ]),
    true,
  );
});

test("short-form derivative count defaults to three and accepts valid channel configuration", () => {
  assert.equal(getConfiguredShortCount(undefined), 3);
  assert.equal(getConfiguredShortCount(1), 1);
  assert.equal(getConfiguredShortCount(8), 8);
  assert.throws(() => getConfiguredShortCount(11), /integer from 1 to 10/);
});

test("analytics snapshots retain measured fields and use a stable six-hour idempotency key", () => {
  const input = {
    userId: "user-1",
    youtubeChannelId: "channel-1",
    periodStart: "2025-01-01",
    periodEnd: "2025-01-28",
    sampledAt: "2025-01-28T12:00:00.000Z",
    refreshBucket: 8,
    report: {
      columnHeaders: [
        { name: "day" },
        { name: "views" },
        { name: "estimatedMinutesWatched" },
        { name: "subscribersGained" },
        { name: "impressions" },
        { name: "impressionsClickThroughRate" },
        { name: "averageViewDuration" },
        { name: "likes" },
        { name: "comments" },
      ],
      rows: [["2025-01-27", 42, 105, 3, 900, 0.04, 150, 8, 2]],
    },
  };
  const first = buildAnalyticsSnapshotRows(input);
  const duplicate = buildAnalyticsSnapshotRows(input);
  const nextBucket = buildAnalyticsSnapshotRows({ ...input, refreshBucket: 9 });

  assert.equal(first.length, 1);
  assert.equal(first[0]?.views, 42);
  assert.equal(first[0]?.impressions, 900);
  assert.equal(first[0]?.impressions_ctr, 0.04);
  assert.equal(first[0]?.average_view_duration_seconds, 150);
  assert.equal(first[0]?.snapshot_key, duplicate[0]?.snapshot_key);
  assert.notEqual(first[0]?.snapshot_key, nextBucket[0]?.snapshot_key);

  const withoutReachMetrics = buildAnalyticsSnapshotRows({
    ...input,
    report: {
      columnHeaders: [{ name: "day" }, { name: "views" }],
      rows: [["2025-01-27", 42]],
    },
  });
  assert.equal(withoutReachMetrics[0]?.impressions, null);
  assert.equal(withoutReachMetrics[0]?.impressions_ctr, null);
});

test("YouTube upload status carries the explicit synthetic-media disclosure", () => {
  assert.deepEqual(buildYoutubeUploadStatus("unlisted", undefined, true), {
    privacyStatus: "unlisted",
    selfDeclaredMadeForKids: false,
    containsSyntheticMedia: true,
  });
  const scheduled = buildYoutubeUploadStatus(
    "public",
    new Date(Date.now() + 60_000).toISOString(),
    false,
  );
  assert.equal(scheduled.privacyStatus, "private");
  assert.equal(scheduled.containsSyntheticMedia, false);
  assert.throws(
    () => buildYoutubeUploadStatus("public", new Date(Date.now() - 60_000).toISOString()),
    /future date and time/,
  );
});

test("user-provided API keys are encrypted at rest and decrypt only server-side", () => {
  const previousKey = process.env["USER_SECRETS_ENCRYPTION_KEY"];
  process.env["USER_SECRETS_ENCRYPTION_KEY"] = Buffer.alloc(32, 7).toString("base64");
  try {
    const plaintext = "test-provider-key-never-store-this";
    const encrypted = encryptUserSecret(plaintext);
    assert.notEqual(encrypted, plaintext);
    assert.equal(encrypted.includes(plaintext), false);
    assert.equal(decryptUserSecret(encrypted), plaintext);
    assert.equal(protectStoredUserSecret(encrypted), encrypted);
    assert.equal(decryptUserSecret("legacy-plaintext-key"), "legacy-plaintext-key");
  } finally {
    if (previousKey === undefined) delete process.env["USER_SECRETS_ENCRYPTION_KEY"];
    else process.env["USER_SECRETS_ENCRYPTION_KEY"] = previousKey;
  }
});

test("persisted operational errors redact bearer tokens and common provider key formats", () => {
  const redacted = redactSensitiveText(
    "Bearer abc.def.ghi returned api_key=sk-or-v1-abcdefghijklmnop and key=AIzaSyABCDEFGHIJKLMN",
  );
  assert.equal(redacted.includes("abc.def.ghi"), false);
  assert.equal(redacted.includes("sk-or-v1-abcdefghijklmnop"), false);
  assert.equal(redacted.includes("AIzaSyABCDEFGHIJKLMN"), false);
  assert.match(redacted, /\[REDACTED\]/);
  const classified = classifyProductionError(
    new Error("Temporary request failed with Bearer abc.def.ghi"),
  );
  assert.equal(classified.message.includes("abc.def.ghi"), false);
});

test("growth migration provides immutable strategy, analytics, policy, and audit records", async () => {
  const migration = await readFile(
    new URL("../drizzle/migrations/0012_growth_policy_observability.sql", import.meta.url),
    "utf8",
  );
  assert.match(migration, /channel_strategy_profiles/);
  assert.match(migration, /prevent_channel_strategy_mutation/);
  assert.match(migration, /youtube_analytics_snapshots/);
  assert.match(migration, /content_policy_reviews/);
  assert.match(migration, /production_job_events/);
  assert.match(migration, /audit_rights_and_publish_changes/);
});
