import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  parseOpenverseMediaResults,
  parseWikimediaCommonsMediaResults,
  rankMediaCandidates,
} from "../src/lib/media/providers.ts";
import { evaluateAssetRights, type AssetRightsRecord } from "../src/lib/media/rights-policy.ts";
import { detectAssetMime } from "../src/lib/publishing/phase1.server.ts";

const approvedRights: AssetRightsRecord = {
  rights_class: "licensed",
  copyright_status: "licensed",
  copyright_holder: "Creator",
  license_name: "CC BY 4.0",
  license_url: "https://creativecommons.org/licenses/by/4.0/",
  attribution_text: "Creator, CC BY 4.0",
  permitted_platforms: ["youtube"],
  permitted_territories: ["worldwide"],
  excluded_territories: [],
  commercial_use_allowed: true,
  modification_allowed: true,
  expires_at: null,
  evidence_storage_path: null,
  evidence_url: "https://example.test/license-evidence",
  likeness_consent_status: "not_required",
  trademark_status: "not_applicable",
  privacy_status: "not_applicable",
  defamation_status: "not_applicable",
  music_master_rights_status: "not_applicable",
  music_sync_rights_status: "not_applicable",
  ai_provider: null,
  ai_provider_terms_url: null,
  ai_commercial_use_allowed: null,
  review_status: "approved",
};

test("Openverse parser skips unsafe URLs and deduplicates results", () => {
  const candidates = parseOpenverseMediaResults({
    results: [
      {
        id: "image-1",
        title: "Test image",
        foreign_landing_url: "https://example.test/image",
        thumbnail: "http://example.test/preview.jpg",
        license: "by-nc",
        attribution: "Creator, CC BY-NC",
      },
      {
        id: "image-1",
        title: "Duplicate",
        foreign_landing_url: "https://example.test/image",
      },
      {
        id: "unsafe",
        title: "Unsafe",
        foreign_landing_url: "javascript:alert(1)",
      },
    ],
  });

  assert.equal(candidates.length, 1);
  assert.equal(candidates[0]?.title, "Test image");
  assert.equal(candidates[0]?.previewUrl, null);
  assert.equal(candidates[0]?.commercialUseAllowed, false);
});

test("Wikimedia parser retains source and license attribution metadata", () => {
  const candidates = parseWikimediaCommonsMediaResults({
    query: {
      pages: {
        "42": {
          title: "File:Example image.jpg",
          imageinfo: [
            {
              thumburl: "https://upload.wikimedia.org/example.jpg",
              extmetadata: {
                LicenseShortName: { value: "CC BY-SA 4.0" },
                LicenseUrl: { value: "https://creativecommons.org/licenses/by-sa/4.0/" },
                Artist: { value: "<a>Creator name</a>" },
                AttributionRequired: { value: "true" },
              },
            },
          ],
        },
      },
    },
  });

  assert.equal(candidates.length, 1);
  assert.equal(candidates[0]?.creator, "Creator name");
  assert.equal(candidates[0]?.licenseName, "CC BY-SA 4.0");
  assert.equal(candidates[0]?.attributionRequired, true);
  assert.match(candidates[0]?.sourceUrl ?? "", /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
});

test("media ranking prefers explicit commercial license evidence over unknown or restricted results", () => {
  const candidates = parseOpenverseMediaResults({
    results: [
      {
        id: "unknown",
        title: "Unknown license",
        foreign_landing_url: "https://example.test/unknown",
      },
      {
        id: "nc",
        title: "Noncommercial",
        foreign_landing_url: "https://example.test/nc",
        license: "by-nc",
      },
      {
        id: "cc",
        title: "Commercial license",
        foreign_landing_url: "https://example.test/cc",
        creator: "Creator",
        license: "by",
        license_url: "https://creativecommons.org/licenses/by/4.0/",
        attribution: "Creator, CC BY",
      },
    ],
  });
  assert.deepEqual(
    rankMediaCandidates(candidates).map((candidate) => candidate.providerAssetId),
    ["cc", "unknown", "nc"],
  );
});

test("asset MIME detection accepts supported image signatures and rejects unrecognized bytes", () => {
  assert.deepEqual(
    detectAssetMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    { mimeType: "image/png", extension: "png" },
  );
  assert.throws(() => detectAssetMime(new Uint8Array([0x00, 0x01, 0x02])), /supported/);
});

test("rights policy blocks missing modification permission and expired rights", () => {
  const incomplete = {
    ...approvedRights,
    modification_allowed: null,
    expires_at: "2020-01-01T00:00:00.000Z",
  };
  const findings = evaluateAssetRights(incomplete, {
    assetType: "image",
    now: Date.parse("2025-01-01T00:00:00.000Z"),
  });

  assert.ok(
    findings.some((finding) => finding.check === "modification" && finding.decision === "blocker"),
  );
  assert.ok(
    findings.some((finding) => finding.check === "expiry" && finding.decision === "blocker"),
  );
});

test("rights policy permits complete approved rights for their stated use", () => {
  const findings = evaluateAssetRights(approvedRights, {
    assetType: "image",
    territory: "US",
  });
  assert.deepEqual(findings, [
    {
      check: "rights_summary",
      decision: "pass",
      message: "Rights are approved for the selected use.",
    },
  ]);
});

test("asset approval migration requires evidence and rejects incomplete commercial rights", () => {
  const migration = fs.readFileSync(
    path.resolve(process.cwd(), "drizzle/migrations/0011_asset_ingestion_and_rights_review.sql"),
    "utf8",
  );
  assert.match(migration, /NEW\.commercial_use_allowed IS DISTINCT FROM true/);
  assert.match(migration, /NEW\.modification_allowed IS DISTINCT FROM true/);
  assert.match(migration, /NEW\.reviewer_id IS DISTINCT FROM auth\.uid\(\)/);
  assert.match(migration, /music_master_rights_status <> 'approved'/);
});
