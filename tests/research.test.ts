import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  calculateResearchCompleteness,
  deduplicateResearchSources,
  getReviewedClaimStatus,
  hasContradictoryEvidence,
  isResearchStale,
  isVerbatimEvidenceQuote,
  rankResearchSources,
} from "../src/lib/research/research-core.ts";
import {
  getNichePack,
  listNichePacks,
  validateNichePack,
} from "../src/lib/research/niche-packs.ts";
import {
  canonicalizeWikipediaUrl,
  MediaWikiResearchProvider,
} from "../src/lib/research/providers/mediawiki.ts";
import type { ResearchSource } from "../src/lib/research/providers/types.ts";
import { getStableClaimHash, syncStableClaims } from "../src/lib/claims/stable-claims.ts";

const researchMigration = fs.readFileSync(
  path.resolve(process.cwd(), "drizzle/migrations/0009_research_and_niche_packs.sql"),
  "utf8",
);
const testUserAgent = "TimeForGrowthHubTest/1.0 (contact: https://example.test/contact)";

function source(overrides: Partial<ResearchSource> = {}): ResearchSource {
  return {
    provider: "mediawiki",
    providerId: "123",
    sourceUrl: "https://en.wikipedia.org/wiki/Example",
    canonicalUrl: "https://en.wikipedia.org/wiki/Example",
    title: "Example",
    publisher: "Wikipedia contributors",
    author: null,
    publishedAt: null,
    retrievedAt: "2025-01-01T00:00:00.000Z",
    licenseName: "Creative Commons Attribution-ShareAlike 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
    attributionRequired: true,
    sourceCategory: "reputable_reference",
    text: "A captured source passage long enough for an evidence quotation.",
    parserVersion: "mediawiki-api-v1",
    ...overrides,
  };
}

test("niche packs preserve a universal engine and contrasting validation niches", () => {
  const packs = listNichePacks();
  assert.deepEqual(packs.map((pack) => pack.id).sort(), ["football", "history", "universal"]);
  assert.notDeepEqual(
    getNichePack("football").trustedSourceCategories,
    getNichePack("history").trustedSourceCategories,
  );
  assert.equal(validateNichePack(getNichePack("universal")).requiredApprovalLevel, "human_review");
  assert.throws(() => getNichePack("unconfigured-niche"), /Unknown niche pack/);
});

test("research migration stores package review gates and project-scoped source/claim IDs", () => {
  for (const field of [
    "niche_pack_id",
    "research_settings",
    "request_hash",
    "research_settings",
    "review_status",
    "completeness_score",
    "research_questions",
    "source_ids",
    "claim_ids",
    "reviewed_by",
    "reviewed_at",
    "reviewer_note",
  ]) {
    assert.ok(researchMigration.includes(field), `missing research package field: ${field}`);
  }
  assert.match(researchMigration, /public\.owns_project\(project_id\)/);
  assert.match(researchMigration, /Research package sources must belong to the same project/);
  assert.match(researchMigration, /Research package claims must belong to the same project/);
  assert.match(researchMigration, /Approved research packages require a reviewer and timestamp/);
  assert.match(
    researchMigration,
    /Research approval must be recorded by the authenticated reviewer/,
  );
  assert.match(researchMigration, /All claims must be verified before research approval/);
  assert.match(researchMigration, /Every approved claim requires accepted supporting evidence/);
  assert.match(researchMigration, /ss\.source_id = ce\.source_id/);
  assert.match(researchMigration, /regexp_replace\(lower\(ce\.quotation\)/);
});

test("source deduplication retains the longest snapshot for each canonical URL", () => {
  const duplicate = source({
    text: "A captured source passage long enough for an evidence quotation, with more supporting details.",
  });
  assert.deepEqual(deduplicateResearchSources([source(), duplicate]), [duplicate]);
});

test("source ranking puts niche-trusted categories ahead of other references", () => {
  const reference = source({ sourceCategory: "reputable_reference" });
  const official = source({
    providerId: "456",
    canonicalUrl: "https://example.org/official",
    sourceUrl: "https://example.org/official",
    sourceCategory: "official",
  });
  assert.deepEqual(rankResearchSources([reference, official], ["official"]), [official, reference]);
});

test("evidence quotations must appear verbatim after whitespace and case normalization", () => {
  const snapshot = "The event happened in 1842, according to the original archive record.";
  assert.equal(isVerbatimEvidenceQuote(snapshot, "THE EVENT happened in 1842, according to"), true);
  assert.equal(
    isVerbatimEvidenceQuote(snapshot, "The event happened in 1843, according to"),
    false,
  );
  assert.equal(isVerbatimEvidenceQuote(snapshot, "too short"), false);
});

test("completeness identifies missing sources, snapshots, claims, evidence, and primary sources", () => {
  const incomplete = calculateResearchCompleteness({
    sourceCount: 1,
    snapshotCount: 0,
    claimCount: 0,
    evidenceCount: 0,
    primarySourceCount: 0,
    minimumSourceCount: 3,
    minimumPrimarySourceRatio: 0.5,
  });
  assert.ok(incomplete.score < 70);
  assert.equal(incomplete.primarySourceRatio, 0);
  assert.equal(incomplete.unresolvedQuestions.length, 4);

  const complete = calculateResearchCompleteness({
    sourceCount: 3,
    snapshotCount: 3,
    claimCount: 2,
    evidenceCount: 2,
    primarySourceCount: 2,
    minimumSourceCount: 3,
    minimumPrimarySourceRatio: 0.5,
  });
  assert.equal(complete.score, 100);
  assert.deepEqual(complete.unresolvedQuestions, []);
});

test("research staleness uses a bounded niche freshness window", () => {
  const now = Date.parse("2025-02-01T00:00:00.000Z");
  assert.equal(
    isResearchStale("2025-01-31T00:00:00.000Z", { freshnessWindowDays: 30 }, now),
    false,
  );
  assert.equal(isResearchStale("2024-12-01T00:00:00.000Z", { freshnessWindowDays: 30 }, now), true);
  assert.equal(isResearchStale("invalid", { freshnessWindowDays: 30 }, now), true);
});

test("claim verification requires accepted supporting evidence and contradictions remain visible", () => {
  assert.equal(getReviewedClaimStatus([]), "needs_review");
  assert.equal(
    getReviewedClaimStatus([{ support_position: "supports", reviewer_decision: "pending" }]),
    "needs_review",
  );
  assert.equal(
    getReviewedClaimStatus([{ support_position: "contradicts", reviewer_decision: "accepted" }]),
    "conflict",
  );
  assert.equal(
    getReviewedClaimStatus([{ support_position: "supports", reviewer_decision: "accepted" }]),
    "verified",
  );
  assert.equal(hasContradictoryEvidence(["supports", "context"]), false);
  assert.equal(hasContradictoryEvidence(["supports", "contradicts"]), true);
});

test("research claim regeneration keeps stable claim identity and does not delete evidence", async () => {
  const projectId = "project-id";
  const claim = "The event took place in the nineteenth century.";
  const claimHash = getStableClaimHash(claim);
  const existingClaims = [{ id: "claim-id", claim_hash: claimHash, status: "needs_review" }];
  const existingEvidence = [{ id: "evidence-id", claim_id: "claim-id" }];
  const accessedTables: string[] = [];
  const fakeSupabase = {
    from(table: string) {
      accessedTables.push(table);
      return {
        upsert: async () => ({ error: null }),
        select: () => ({
          eq: () => ({
            in: async () => ({ data: existingClaims, error: null }),
          }),
        }),
        update: () => ({
          eq: async () => ({ error: null }),
        }),
      };
    },
  };
  await syncStableClaims(
    fakeSupabase as unknown as Parameters<typeof syncStableClaims>[0],
    projectId,
    [{ claim, status: "needs_review" }],
  );
  assert.deepEqual(existingEvidence, [{ id: "evidence-id", claim_id: "claim-id" }]);
  assert.deepEqual(accessedTables, ["claims", "claims", "claims"]);
});

test("Wikipedia URLs are restricted and canonicalized", () => {
  assert.equal(
    canonicalizeWikipediaUrl("https://EN.wikipedia.org/wiki/World_History?oldformat=true"),
    "https://en.wikipedia.org/wiki/World_History",
  );
  assert.throws(
    () => canonicalizeWikipediaUrl("https://example.com/wiki/Not_Wikipedia"),
    /outside Wikimedia Wikipedia/,
  );
});

test("MediaWiki adapter normalizes captured text and records attribution metadata", async () => {
  let requestCount = 0;
  const fetcher: typeof fetch = async (input) => {
    requestCount++;
    const url = new URL(String(input));
    if (url.searchParams.get("list") === "search") {
      return new Response(
        JSON.stringify({
          query: { search: [{ pageid: 42, title: "Example", timestamp: "2025-01-01" }] },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response(
      JSON.stringify({
        query: {
          pages: [
            {
              pageid: 42,
              title: "Example",
              fullurl: "https://en.wikipedia.org/wiki/Example",
              extract: " First line. \r\n\r\n\r\nSecond line. ",
            },
          ],
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  const results = await new MediaWikiResearchProvider(fetcher, testUserAgent).search({
    query: "example topic",
    language: "en",
    limit: 3,
  });
  assert.equal(requestCount, 2);
  assert.equal(results.length, 1);
  assert.equal(results[0]?.text, "First line.\n\nSecond line.");
  assert.equal(results[0]?.attributionRequired, true);
  assert.equal(results[0]?.licenseName, "Creative Commons Attribution-ShareAlike 4.0");
});

test("snapshot capture uses a SHA-256 checksum over normalized source text", () => {
  const captured = source({ text: "Normalized captured text." });
  const snapshot = new MediaWikiResearchProvider(fetch, testUserAgent).captureSnapshot(captured);
  assert.equal(snapshot.normalizedText, captured.text);
  assert.match(snapshot.checksumSha256, /^[a-f0-9]{64}$/);
});

test("MediaWiki adapter requires a contactable application User-Agent", () => {
  assert.throws(
    () => new MediaWikiResearchProvider(fetch, "TimeForGrowthHub/1.0"),
    /WIKIMEDIA_USER_AGENT/,
  );
});
