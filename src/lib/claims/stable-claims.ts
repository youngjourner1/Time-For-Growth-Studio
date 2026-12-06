import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

type ProjectSupabaseClient = SupabaseClient<Database>;

export type FactCheckClaimInput = {
  claim: string;
  status: string;
  note?: string;
  source?: string;
};

export function normalizeClaimText(claim: string): string {
  return claim.trim().replace(/\s+/gu, " ").toLocaleLowerCase("en-US");
}

export function getStableClaimHash(claim: string): string {
  const normalized = normalizeClaimText(claim);
  return createHash("md5").update(normalized, "utf8").digest("hex");
}

export function toStableClaimRow(projectId: string, input: FactCheckClaimInput) {
  const normalized = normalizeClaimText(input.claim);
  const status = input.status.toLocaleLowerCase("en-US");
  return {
    project_id: projectId,
    claim_text: input.claim.trim(),
    normalized_claim: normalized,
    claim_hash: getStableClaimHash(input.claim),
    claim_type: status === "opinion" ? "opinion" : "factual",
    status: [
      "needs_review",
      "source_needed",
      "unsupported",
      "verified",
      "opinion",
      "conflict",
    ].includes(status)
      ? status
      : "needs_review",
  };
}

export async function syncStableClaims(
  supabase: ProjectSupabaseClient,
  projectId: string,
  inputs: FactCheckClaimInput[],
): Promise<void> {
  const claimsByHash = new Map(
    inputs
      .filter((input) => normalizeClaimText(input.claim))
      .map((input) => [getStableClaimHash(input.claim), toStableClaimRow(projectId, input)]),
  );
  const rows = [...claimsByHash.values()];
  if (rows.length === 0) return;

  const inserted = await supabase.from("claims").upsert(rows, {
    onConflict: "project_id,claim_hash",
    ignoreDuplicates: true,
  });
  if (inserted.error) {
    throw new Error(`Could not preserve stable claims: ${inserted.error.message}`);
  }

  const current = await supabase
    .from("claims")
    .select("id,claim_hash,status")
    .eq("project_id", projectId)
    .in(
      "claim_hash",
      rows.map((row) => row.claim_hash),
    );
  if (current.error) {
    throw new Error(`Could not load stable claims: ${current.error.message}`);
  }

  const byHash = new Map(rows.map((row) => [row.claim_hash, row]));
  for (const existing of current.data ?? []) {
    const updated = byHash.get(existing.claim_hash);
    if (!updated || existing.status === "verified") continue;
    const updateResult = await supabase
      .from("claims")
      .update({
        claim_text: updated.claim_text,
        normalized_claim: updated.normalized_claim,
        claim_type: updated.claim_type,
        status: updated.status,
        last_checked_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", existing.id);
    if (updateResult.error) {
      throw new Error(`Could not update stable claim status: ${updateResult.error.message}`);
    }
  }
}
