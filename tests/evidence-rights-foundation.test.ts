import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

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
