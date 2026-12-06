export type RightsDecision = "pass" | "warning" | "blocker" | "not_applicable";

export type RightsFinding = {
  check: string;
  decision: RightsDecision;
  message: string;
};

export type AssetRightsRecord = {
  rights_class: string;
  copyright_status: string;
  copyright_holder: string | null;
  license_name: string | null;
  license_url: string | null;
  attribution_text: string | null;
  permitted_platforms: string[];
  permitted_territories: string[];
  excluded_territories: string[];
  commercial_use_allowed: boolean | null;
  modification_allowed: boolean | null;
  expires_at: string | null;
  evidence_storage_path: string | null;
  evidence_url: string | null;
  likeness_consent_status: string;
  trademark_status: string;
  privacy_status: string;
  defamation_status: string;
  music_master_rights_status: string;
  music_sync_rights_status: string;
  ai_provider: string | null;
  ai_provider_terms_url: string | null;
  ai_commercial_use_allowed: boolean | null;
  review_status: string;
};

export function evaluateAssetRights(
  rights: AssetRightsRecord | null,
  options: {
    assetType: string;
    platform?: string;
    territory?: string;
    attributionRequired?: boolean;
    now?: number;
  },
): RightsFinding[] {
  if (!rights) {
    return [{ check: "rights_record", decision: "blocker", message: "No rights record exists." }];
  }
  const findings: RightsFinding[] = [];
  const add = (check: string, decision: RightsDecision, message: string) =>
    findings.push({ check, decision, message });
  const platform = options.platform ?? "youtube";
  const now = options.now ?? Date.now();

  if (rights.review_status !== "approved") {
    add("review", "blocker", "A human reviewer has not approved this asset's rights.");
  }
  if (["unknown", "restricted"].includes(rights.rights_class)) {
    add("rights_class", "blocker", "Unknown or restricted media cannot be published.");
  }
  if (["unknown", "restricted"].includes(rights.copyright_status)) {
    add("copyright", "blocker", "Copyright status is unknown or restricted.");
  }
  if (rights.rights_class === "owned" && !rights.copyright_holder?.trim()) {
    add("copyright_holder", "blocker", "Identify the copyright holder for owned media.");
  }
  if (
    ["licensed", "public_domain", "creative_commons", "platform_allowed"].includes(
      rights.rights_class,
    ) &&
    (!rights.license_name?.trim() ||
      !rights.license_url?.trim() ||
      (!rights.evidence_storage_path?.trim() && !rights.evidence_url?.trim()))
  ) {
    add("license_evidence", "blocker", "License terms and evidence are required.");
  }
  if (options.attributionRequired && !rights.attribution_text?.trim()) {
    add("attribution", "blocker", "Required creator and license attribution is missing.");
  }
  if (rights.expires_at && Date.parse(rights.expires_at) <= now) {
    add("expiry", "blocker", "The asset's rights have expired.");
  }
  if (rights.commercial_use_allowed !== true) {
    add("commercial_use", "blocker", "Commercial use must be explicitly permitted.");
  }
  if (!rights.permitted_platforms.includes(platform)) {
    add("platform", "blocker", `${platform} is not included in the permitted platforms.`);
  }
  if (
    rights.permitted_territories.length === 0 ||
    (options.territory &&
      !rights.permitted_territories.includes(options.territory) &&
      !rights.permitted_territories.includes("worldwide")) ||
    (options.territory && rights.excluded_territories.includes(options.territory))
  ) {
    add("territory", "blocker", "The target territory is not permitted.");
  }
  if (
    rights.likeness_consent_status === "pending" ||
    rights.likeness_consent_status === "unknown"
  ) {
    add("likeness_consent", "blocker", "Likeness consent is missing or unresolved.");
  } else if (rights.likeness_consent_status === "blocked") {
    add("likeness_consent", "blocker", "Likeness use is prohibited.");
  }
  for (const [check, status] of [
    ["trademark", rights.trademark_status],
    ["privacy", rights.privacy_status],
    ["defamation", rights.defamation_status],
  ] as const) {
    if (status === "pending" || status === "unknown") {
      add(check, "blocker", `${check} review is unresolved.`);
    } else if (status === "blocked") {
      add(check, "blocker", `${check} use is prohibited.`);
    }
  }
  if (options.assetType === "music") {
    if (rights.music_master_rights_status !== "approved") {
      add("music_master_rights", "blocker", "Music master-use rights are not approved.");
    }
    if (rights.music_sync_rights_status !== "approved") {
      add("music_sync_rights", "blocker", "Music synchronization rights are not approved.");
    }
  }
  if (
    rights.ai_provider &&
    (rights.ai_commercial_use_allowed !== true || !rights.ai_provider_terms_url?.trim())
  ) {
    add("ai_provider_terms", "blocker", "AI-provider commercial-use terms are incomplete.");
  }
  if (rights.modification_allowed !== true) {
    add("modification", "blocker", "The asset license does not allow the required modifications.");
  }
  if (rights.review_status === "approved" && findings.length === 0) {
    add("rights_summary", "pass", "Rights are approved for the selected use.");
  }
  return findings;
}

export function isCommerciallyCompatibleLicense(licenseName: string | null) {
  if (!licenseName) return null;
  return !/\b(nc|non.?commercial)\b/i.test(licenseName);
}
