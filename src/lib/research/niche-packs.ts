export type NichePack = {
  id: string;
  displayName: string;
  trustedSourceCategories: string[];
  sourcePriorityRules: string[];
  searchVocabulary: string[];
  entityTypes: string[];
  claimCategories: string[];
  freshnessWindowDays: number;
  sensitiveTopicRules: string[];
  advertiserRiskRules: string[];
  preferredFormats: string[];
  visualPresets: string[];
  animationPresets: string[];
  titleThumbnailGuidance: string[];
  requiredApprovalLevel: "human_review" | "editor_review";
};

const universalPack: NichePack = {
  id: "universal",
  displayName: "Universal",
  trustedSourceCategories: ["primary", "academic", "government", "reputable_reference"],
  sourcePriorityRules: [
    "Prefer primary sources and accountable institutions.",
    "Use reference material for discovery, not as sole support for high-impact claims.",
  ],
  searchVocabulary: ["official", "study", "report", "history", "data"],
  entityTypes: ["person", "organization", "place", "event", "date", "concept"],
  claimCategories: ["historical", "scientific", "statistical", "attributed", "opinion"],
  freshnessWindowDays: 365,
  sensitiveTopicRules: ["Flag health, legal, financial, political, and safety claims for review."],
  advertiserRiskRules: ["Avoid sensational framing and unsupported claims."],
  preferredFormats: ["explainer", "documentary", "narrative"],
  visualPresets: ["editorial", "archive", "diagram"],
  animationPresets: ["photo_reveal", "timeline", "diagram_build"],
  titleThumbnailGuidance: ["Accurately represent the evidence and viewer payoff."],
  requiredApprovalLevel: "human_review",
};

const packs: Record<string, NichePack> = {
  universal: universalPack,
  football: {
    ...universalPack,
    id: "football",
    displayName: "Football validation pack",
    trustedSourceCategories: [
      "club_official",
      "league_official",
      "federation_official",
      "reputable_sports_journalism",
      "academic",
    ],
    sourcePriorityRules: [
      "Prefer official club, league, federation, and competition records for results and dates.",
      "Treat commentary and fan sources as context, not proof of match facts.",
      "Do not use broadcast footage or unlicensed player likenesses as default media.",
    ],
    searchVocabulary: ["club", "league", "competition", "fixture", "season", "official"],
    entityTypes: ["player", "club", "manager", "league", "match", "competition", "season"],
    claimCategories: ["result", "transfer", "record", "quote", "tactical", "opinion"],
    freshnessWindowDays: 30,
    sensitiveTopicRules: [
      "Treat allegations about identifiable people as high-risk and require primary sourcing.",
    ],
    advertiserRiskRules: [
      "Avoid graphic injury imagery and inflammatory rivalry framing.",
      "Check reused-content risk when using match clips or highlight-style narration.",
    ],
    preferredFormats: ["match_analysis", "player_profile", "club_history", "explainer"],
    visualPresets: ["tactics_board", "statistics", "editorial_portrait"],
    animationPresets: ["tactical_movement", "statistics", "timeline"],
    titleThumbnailGuidance: [
      "Do not imply a transfer, result, or quote that sources do not support.",
    ],
    requiredApprovalLevel: "editor_review",
  },
  history: {
    ...universalPack,
    id: "history",
    displayName: "History validation pack",
    trustedSourceCategories: [
      "primary_document",
      "archive",
      "museum",
      "university",
      "peer_reviewed",
      "reputable_reference",
    ],
    sourcePriorityRules: [
      "Prefer archival records, museums, universities, and peer-reviewed historical work.",
      "Distinguish contemporaneous evidence from later interpretation.",
      "Represent uncertainty and historiographical disagreement explicitly.",
    ],
    searchVocabulary: ["archive", "primary source", "museum", "historian", "record", "date"],
    entityTypes: ["person", "place", "event", "document", "period", "institution"],
    claimCategories: ["date", "quotation", "causation", "interpretation", "contested", "opinion"],
    freshnessWindowDays: 1825,
    sensitiveTopicRules: [
      "Use careful context for conflict, atrocities, colonialism, and living communities.",
    ],
    advertiserRiskRules: [
      "Avoid glorifying violence or presenting contested history as settled fact.",
    ],
    preferredFormats: ["documentary", "timeline", "biography", "source_analysis"],
    visualPresets: ["archive", "map", "document"],
    animationPresets: ["historical_timeline", "map_route", "document_reveal"],
    titleThumbnailGuidance: [
      "Avoid false mysteries and present contested interpretations as contested.",
    ],
    requiredApprovalLevel: "human_review",
  },
};

export function listNichePacks(): NichePack[] {
  return Object.values(packs).map((pack) => structuredClone(pack));
}

export function getNichePack(id: string | null | undefined): NichePack {
  const pack = id ? packs[id] : undefined;
  if (!pack) throw new Error(`Unknown niche pack: ${id ?? "(empty)"}.`);
  return structuredClone(pack);
}

export function validateNichePack(pack: NichePack): NichePack {
  if (
    !pack.id.trim() ||
    !pack.displayName.trim() ||
    !Number.isInteger(pack.freshnessWindowDays) ||
    pack.freshnessWindowDays < 1 ||
    !pack.trustedSourceCategories.length ||
    !pack.claimCategories.length
  ) {
    throw new Error("Niche pack is missing required identity, freshness, source, or claim rules.");
  }
  return structuredClone(pack);
}

export function isKnownNichePack(id: string): boolean {
  return Object.hasOwn(packs, id);
}
