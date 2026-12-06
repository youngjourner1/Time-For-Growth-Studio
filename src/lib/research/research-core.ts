import type { NichePack } from "./niche-packs";
import type { ResearchSource } from "./providers/types";

export type ResearchCompletenessInput = {
  sourceCount: number;
  snapshotCount: number;
  claimCount: number;
  evidenceCount: number;
  primarySourceCount: number;
  minimumSourceCount: number;
  minimumPrimarySourceRatio: number;
};

export type ResearchCompleteness = {
  score: number;
  primarySourceRatio: number;
  unresolvedQuestions: string[];
};

export type ReviewedEvidence = {
  support_position: string;
  reviewer_decision: string;
};

export function hasContradictoryEvidence(positions: Iterable<string>): boolean {
  const supportPositions = new Set(positions);
  return supportPositions.has("supports") && supportPositions.has("contradicts");
}

export function getReviewedClaimStatus(
  evidence: ReviewedEvidence[],
): "conflict" | "verified" | "needs_review" {
  const allReviewed =
    evidence.length > 0 && evidence.every((item) => item.reviewer_decision !== "pending");
  const hasAcceptedSupport = evidence.some(
    (item) => item.reviewer_decision === "accepted" && item.support_position === "supports",
  );
  const hasAcceptedContradiction = evidence.some(
    (item) => item.reviewer_decision === "accepted" && item.support_position === "contradicts",
  );
  return hasAcceptedContradiction
    ? "conflict"
    : allReviewed && hasAcceptedSupport
      ? "verified"
      : "needs_review";
}

export function normalizeEvidenceText(text: string): string {
  return text.toLocaleLowerCase("en-US").replace(/\s+/g, " ").trim();
}

export function isVerbatimEvidenceQuote(snapshotText: string, quotation: string): boolean {
  const quote = normalizeEvidenceText(quotation);
  if (quote.length < 24 || quote.length > 1200) return false;
  return normalizeEvidenceText(snapshotText).includes(quote);
}

export function deduplicateResearchSources(sources: ResearchSource[]): ResearchSource[] {
  const byCanonicalUrl = new Map<string, ResearchSource>();
  for (const source of sources) {
    const current = byCanonicalUrl.get(source.canonicalUrl);
    if (!current || source.text.length > current.text.length) {
      byCanonicalUrl.set(source.canonicalUrl, source);
    }
  }
  return [...byCanonicalUrl.values()];
}

export function rankResearchSources(
  sources: ResearchSource[],
  trustedCategories: string[],
): ResearchSource[] {
  const priorityByCategory = new Map(trustedCategories.map((category, index) => [category, index]));
  return sources
    .map((source, originalIndex) => ({
      source,
      originalIndex,
      priority: priorityByCategory.get(source.sourceCategory) ?? trustedCategories.length,
    }))
    .sort(
      (left, right) => left.priority - right.priority || left.originalIndex - right.originalIndex,
    )
    .map(({ source }) => source);
}

export function calculateResearchCompleteness(
  input: ResearchCompletenessInput,
): ResearchCompleteness {
  const sourceRatio = Math.min(1, input.sourceCount / Math.max(1, input.minimumSourceCount));
  const snapshotRatio =
    input.sourceCount === 0 ? 0 : Math.min(1, input.snapshotCount / input.sourceCount);
  const evidenceRatio =
    input.claimCount === 0 ? 0 : Math.min(1, input.evidenceCount / input.claimCount);
  const primarySourceRatio =
    input.sourceCount === 0 ? 0 : Math.min(1, input.primarySourceCount / input.sourceCount);
  const primaryTarget = Math.min(1, Math.max(0, input.minimumPrimarySourceRatio));
  const primaryRatio = primaryTarget === 0 ? 1 : Math.min(1, primarySourceRatio / primaryTarget);
  const score = Math.round(
    (sourceRatio * 0.3 + snapshotRatio * 0.25 + evidenceRatio * 0.3 + primaryRatio * 0.15) * 100,
  );
  const unresolvedQuestions: string[] = [];
  if (input.sourceCount < input.minimumSourceCount) {
    unresolvedQuestions.push(
      `Add at least ${input.minimumSourceCount} distinct sources; currently have ${input.sourceCount}.`,
    );
  }
  if (input.snapshotCount < input.sourceCount) {
    unresolvedQuestions.push("Capture a readable snapshot for every selected source.");
  }
  if (input.claimCount === 0) unresolvedQuestions.push("Extract factual claims from the sources.");
  if (input.evidenceCount < input.claimCount) {
    unresolvedQuestions.push("Link every extracted claim to a validated quotation.");
  }
  if (primarySourceRatio < primaryTarget) {
    unresolvedQuestions.push(
      `Increase primary-source coverage to at least ${Math.round(primaryTarget * 100)}%.`,
    );
  }
  return { score, primarySourceRatio, unresolvedQuestions };
}

export function isResearchStale(
  retrievedAt: string,
  nichePack: Pick<NichePack, "freshnessWindowDays">,
  now = Date.now(),
): boolean {
  const retrievedTime = Date.parse(retrievedAt);
  return (
    !Number.isFinite(retrievedTime) ||
    retrievedTime > now ||
    now - retrievedTime > nichePack.freshnessWindowDays * 86_400_000
  );
}
