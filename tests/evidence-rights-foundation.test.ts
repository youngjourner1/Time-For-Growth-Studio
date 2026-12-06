import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  getBlockingPublishIssues,
  isYoutubeVisibilityPromotion,
} from "../src/lib/publishing/gates.ts";
import { getStableClaimHash, normalizeClaimText } from "../src/lib/claims/stable-claims.ts";

const migrationPath = path.resolve(
  process.cwd(),
  "drizzle/migrations/0007_v2_evidence_rights_foundation.sql",
);

test("evidence and rights migration defines the foundation tables", () => {
  const sql = fs.readFileSync(migrationPath, "utf8");
  for (const table of [
    "research_sources",
    "source_snapshots",
    "claim_evidence",
    "media_assets",
    "asset_rights",
  ]) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${table}`));
  }
});

test("rights foundation separates evidence and restricted publishing fields", () => {
  const sql = fs.readFileSync(migrationPath, "utf8");
  for (const field of [
    "checksum_sha256",
    "quotation",
    "support_position",
    "likeness_consent_status",
    "trademark_status",
    "privacy_status",
    "defamation_status",
    "music_sync_rights_status",
    "ai_provider_terms_url",
  ]) {
    assert.ok(sql.includes(field), `missing rights/evidence field: ${field}`);
  }
});

test("publishing blocker function is owner-gated and checks rights, claims, and QC", () => {
  const sql = fs.readFileSync(migrationPath, "utf8");
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.get_project_publish_blockers/);
  assert.match(sql, /IF NOT public\.owns_project\(_project_id\)/);
  assert.match(sql, /FROM public\.media_assets ma/);
  assert.match(sql, /FROM public\.fact_checks fc/);
  assert.match(sql, /FROM public\.quality_checks qc/);
});

test("project documentation includes migration 0007 application guidance", () => {
  const readme = fs.readFileSync(path.resolve(process.cwd(), "README.md"), "utf8");
  assert.match(readme, /0007_v2_evidence_rights_foundation\.sql/);
});

test("auto repair does not query a research outline column", () => {
  const pipelineSource = fs.readFileSync(
    path.resolve(process.cwd(), "src/lib/pipeline.functions.ts"),
    "utf8",
  );
  assert.doesNotMatch(pipelineSource, /\.select\(["']id,outline,findings["']\)/);
  assert.match(pipelineSource, /\.select\(["']id,findings["']\)/);
});

test("stable claim identity ignores case and repeated whitespace", () => {
  assert.equal(normalizeClaimText("  A FACT  about\tHistory "), "a fact about history");
  assert.equal(
    getStableClaimHash(" A FACT about History "),
    getStableClaimHash("a fact   about history"),
  );
});

test("visibility promotions are rejected while privatizing remains allowed", () => {
  assert.equal(isYoutubeVisibilityPromotion("private", "public"), true);
  assert.equal(isYoutubeVisibilityPromotion("unlisted", "public"), true);
  assert.equal(isYoutubeVisibilityPromotion("public", "public"), false);
  assert.equal(isYoutubeVisibilityPromotion("public", "private"), false);
  assert.equal(isYoutubeVisibilityPromotion(undefined, "unlisted"), true);
});

test("publishing blocker helper ignores informational zero-count rows", () => {
  assert.deepEqual(
    getBlockingPublishIssues([
      { category: "rights", blocker_count: 2, details: "Pending review." },
      { category: "claims", blocker_count: 0, details: "Clear." },
    ]),
    [{ category: "rights", blocker_count: 2, details: "Pending review." }],
  );
});

test("phase one migration includes durable render and publish idempotency data", () => {
  const sql = fs.readFileSync(
    path.resolve(process.cwd(), "drizzle/migrations/0008_phase1_publish_safety.sql"),
    "utf8",
  );
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.render_manifests/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.render_manifest_items/);
  assert.match(sql, /Terminal render manifests are immutable/);
  assert.match(sql, /Render inputs can only be changed while a manifest is preparing/);
  assert.match(sql, /Publish metadata manifests are immutable/);
  assert.match(sql, /FROM public\.fact_checks fc/);
  assert.match(sql, /idempotency_key text NOT NULL UNIQUE/);
  assert.match(sql, /metadata_asset_ids uuid\[\] NOT NULL DEFAULT '\{\}'/);
  assert.match(sql, /metadata_manifest jsonb NOT NULL DEFAULT '\{\}'::jsonb/);
  assert.match(
    sql,
    /get_project_publish_blockers\(\s*_project_id uuid,\s*_render_manifest_id uuid DEFAULT NULL,\s*_additional_asset_ids uuid\[\] DEFAULT '\{\}'/,
  );
});
