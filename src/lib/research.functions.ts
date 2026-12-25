import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  autoApproveResearchPackage,
  collectProjectResearch,
  DEFAULT_RESEARCH_SETTINGS,
  refreshResearchClaimStatus,
  type ResearchSettings,
} from "@/lib/research/research.server";
import { getNichePack, isKnownNichePack } from "@/lib/research/niche-packs";
import { calculateResearchCompleteness } from "@/lib/research/research-core";

const ResearchSettingsSchema = z.object({
  provider: z.enum(["multi", "mediawiki", "openalex", "arxiv"]).default("multi"),
  maxRequests: z.number().int().min(2).max(6).default(6),
  maxCostUsd: z.number().min(0).max(0).default(0),
  freshnessWindowDays: z.number().int().min(1).max(3650).optional(),
  minimumSourceCount: z.number().int().min(1).max(5).default(3),
  minimumPrimarySourceRatio: z.number().min(0).max(1).default(0),
  languageRegion: z
    .string()
    .regex(/^[a-z]{2,3}(?:-[A-Z]{2})?$/i)
    .default("en"),
  humanReviewMode: z.literal(true).default(true),
});

export const runProjectResearch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        projectId: z.string().uuid(),
        nichePackId: z.string().min(1).max(80),
        researchSettings: ResearchSettingsSchema.optional(),
        referenceUrls: z.array(z.string().url().max(1000)).max(5).optional(),
        saveAsChannelDefault: z.boolean().default(false),
        forceRefresh: z.boolean().default(false),
        autoApprove: z.boolean().default(true),
      })
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    if (!isKnownNichePack(data.nichePackId)) {
      throw new Error(`Unknown niche pack: ${data.nichePackId}.`);
    }
    const { data: project, error: projectError } = await context.supabase
      .from("projects")
      .select("id,topic,channel_id,niche_pack_id")
      .eq("id", data.projectId)
      .maybeSingle();
    if (projectError) throw new Error(`Could not load research project: ${projectError.message}`);
    if (!project) throw new Error("Project not found or access denied.");

    const { error: projectUpdateError } = await context.supabase
      .from("projects")
      .update({ niche_pack_id: data.nichePackId, updated_at: new Date().toISOString() })
      .eq("id", data.projectId);
    if (projectUpdateError) {
      throw new Error(`Could not save project niche selection: ${projectUpdateError.message}`);
    }

    let rawResearchSettings: unknown = data.researchSettings;
    if (!rawResearchSettings && project.channel_id) {
      const { data: channel, error: channelError } = await context.supabase
        .from("channels")
        .select("research_settings")
        .eq("id", project.channel_id)
        .maybeSingle();
      if (channelError)
        throw new Error(`Could not load channel research settings: ${channelError.message}`);
      if (channel?.research_settings && typeof channel.research_settings === "object") {
        rawResearchSettings = channel.research_settings;
      }
    }
    const parsedSettings = ResearchSettingsSchema.parse(rawResearchSettings ?? {});
    const settings: ResearchSettings = {
      ...DEFAULT_RESEARCH_SETTINGS,
      ...parsedSettings,
      freshnessWindowDays:
        parsedSettings.freshnessWindowDays ?? getNichePack(data.nichePackId).freshnessWindowDays,
    };

    if (data.saveAsChannelDefault && project.channel_id) {
      const { data: updatedChannel, error: channelUpdateError } = await context.supabase
        .from("channels")
        .update({
          niche_pack_id: data.nichePackId,
          research_settings: settings,
          updated_at: new Date().toISOString(),
        })
        .eq("id", project.channel_id)
        .select("id")
        .maybeSingle();
      if (channelUpdateError || !updatedChannel) {
        throw new Error(
          `Could not save channel research defaults: ${channelUpdateError?.message ?? "Channel not found."}`,
        );
      }
    }

    const result = await collectProjectResearch({
      supabase: context.supabase,
      userId: context.userId,
      projectId: data.projectId,
      topic: project.topic,
      nichePackId: data.nichePackId,
      settings,
      forceRefresh: data.forceRefresh,
      referenceUrls: data.referenceUrls ?? [],
    });

    if (data.autoApprove) {
      try {
        const approval = await autoApproveResearchPackage({
          supabase: context.supabase,
          userId: context.userId,
          projectId: data.projectId,
          researchId: result.researchId,
        });
        if (approval.approved) {
          return {
            ...result,
            status: "approved",
            claimCount: approval.verifiedClaimCount,
            unresolvedQuestions: [],
            autoApproval: approval,
          };
        }
        return { ...result, autoApproval: approval };
      } catch (err) {
        console.warn("[research] Auto-approval could not complete:", err);
      }
    }
    return result;
  });

export const autoApproveProjectResearch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ projectId: z.string().uuid() }).parse(input))
  .handler(async ({ context, data }) => {
    return autoApproveResearchPackage({
      supabase: context.supabase,
      userId: context.userId,
      projectId: data.projectId,
    });
  });

export const reviewResearchEvidence = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        projectId: z.string().uuid(),
        claimId: z.string().uuid(),
        evidenceId: z.string().uuid(),
        decision: z.enum(["accepted", "rejected"]),
        reviewerNote: z.string().trim().max(2000).optional(),
      })
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    const { data: researchPackage, error: packageError } = await context.supabase
      .from("research")
      .select("id,claim_ids,review_status")
      .eq("project_id", data.projectId)
      .not("provider", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (packageError) throw new Error(`Could not load research package: ${packageError.message}`);
    if (
      !researchPackage ||
      researchPackage.review_status !== "review_required" ||
      !(researchPackage.claim_ids ?? []).includes(data.claimId)
    ) {
      throw new Error("This claim is not part of a research package awaiting review.");
    }
    const { data: claim, error: claimError } = await context.supabase
      .from("claims")
      .select("status,reviewed_by")
      .eq("id", data.claimId)
      .eq("project_id", data.projectId)
      .maybeSingle();
    if (claimError)
      throw new Error(`Could not load claim before reviewing evidence: ${claimError.message}`);
    if (!claim || (claim.status === "unsupported" && claim.reviewed_by)) {
      throw new Error("This claim was explicitly excluded from the research package.");
    }
    const { data: reviewedEvidence, error } = await context.supabase
      .from("claim_evidence")
      .update({
        reviewer_decision: data.decision,
        reviewer_id: context.userId,
        reviewer_note: data.reviewerNote ?? null,
        checked_at: new Date().toISOString(),
      })
      .eq("id", data.evidenceId)
      .eq("claim_id", data.claimId)
      .eq("project_id", data.projectId)
      .select("id")
      .maybeSingle();
    if (error) throw new Error(`Could not record evidence review: ${error.message}`);
    if (!reviewedEvidence) throw new Error("Claim evidence was not found or access was denied.");
    await refreshResearchClaimStatus(context.supabase, data.projectId, data.claimId);
    return { ok: true };
  });

export const excludeResearchClaim = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        projectId: z.string().uuid(),
        claimId: z.string().uuid(),
        reviewerNote: z.string().trim().min(8).max(2000),
      })
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    const { data: packageRow, error: packageError } = await context.supabase
      .from("research")
      .select("id,niche_pack_id,claim_ids,source_ids,research_settings,review_status")
      .eq("project_id", data.projectId)
      .not("provider", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (packageError) throw new Error(`Could not load research package: ${packageError.message}`);
    if (!packageRow || packageRow.review_status !== "review_required") {
      throw new Error("There is no research package awaiting review.");
    }
    const claimIds = packageRow.claim_ids ?? [];
    if (!claimIds.includes(data.claimId)) {
      return { ok: true, alreadyExcluded: true };
    }
    const remainingClaimIds = claimIds.filter((claimId) => claimId !== data.claimId);
    if (!remainingClaimIds.length) {
      throw new Error("A research package must retain at least one source-backed claim.");
    }

    const { data: excludedClaim, error: excludeError } = await context.supabase
      .from("claims")
      .update({
        status: "unsupported",
        reviewed_by: context.userId,
        reviewed_at: new Date().toISOString(),
        reviewer_note: data.reviewerNote,
        updated_at: new Date().toISOString(),
      })
      .eq("id", data.claimId)
      .eq("project_id", data.projectId)
      .select("id")
      .maybeSingle();
    if (excludeError) throw new Error(`Could not record claim exclusion: ${excludeError.message}`);
    if (!excludedClaim) throw new Error("Claim was not found or access was denied.");

    const sourceIds = packageRow.source_ids ?? [];
    const [remainingClaimsResult, sourcesResult, snapshotsResult, evidenceResult] =
      await Promise.all([
        context.supabase
          .from("claims")
          .select("id,status")
          .eq("project_id", data.projectId)
          .in("id", remainingClaimIds),
        context.supabase
          .from("research_sources")
          .select("id,raw_metadata")
          .eq("project_id", data.projectId)
          .in("id", sourceIds),
        context.supabase
          .from("source_snapshots")
          .select("id", { count: "exact", head: true })
          .eq("project_id", data.projectId)
          .in("source_id", sourceIds),
        context.supabase
          .from("claim_evidence")
          .select("id", { count: "exact", head: true })
          .eq("project_id", data.projectId)
          .in("claim_id", remainingClaimIds)
          .in("source_id", sourceIds),
      ]);
    if (remainingClaimsResult.error) {
      throw new Error(`Could not reload remaining claims: ${remainingClaimsResult.error.message}`);
    }
    if (sourcesResult.error)
      throw new Error(`Could not reload research sources: ${sourcesResult.error.message}`);
    if (snapshotsResult.error) {
      throw new Error(`Could not count source snapshots: ${snapshotsResult.error.message}`);
    }
    if (evidenceResult.error)
      throw new Error(`Could not count claim evidence: ${evidenceResult.error.message}`);
    const remainingClaims = remainingClaimsResult.data ?? [];
    const sources = sourcesResult.data ?? [];
    if (
      remainingClaims.length !== remainingClaimIds.length ||
      sources.length !== sourceIds.length
    ) {
      throw new Error(
        "Research package references are incomplete; refresh research before excluding a claim.",
      );
    }
    const pack = getNichePack(packageRow.niche_pack_id);
    const parsedSettings = ResearchSettingsSchema.parse(packageRow.research_settings ?? {});
    const settings: ResearchSettings = {
      ...DEFAULT_RESEARCH_SETTINGS,
      ...parsedSettings,
      freshnessWindowDays: parsedSettings.freshnessWindowDays ?? pack.freshnessWindowDays,
    };
    const completeness = calculateResearchCompleteness({
      sourceCount: sourceIds.length,
      snapshotCount: snapshotsResult.count ?? 0,
      claimCount: remainingClaimIds.length,
      evidenceCount: evidenceResult.count ?? 0,
      primarySourceCount: sources.filter((source) => {
        const metadata = source.raw_metadata;
        return (
          metadata !== null &&
          typeof metadata === "object" &&
          !Array.isArray(metadata) &&
          metadata["source_category"] === "primary"
        );
      }).length,
      minimumSourceCount: settings.minimumSourceCount,
      minimumPrimarySourceRatio: settings.minimumPrimarySourceRatio,
    });
    const conflictCount = remainingClaims.filter((claim) => claim.status === "conflict").length;
    if (conflictCount > 0) {
      completeness.unresolvedQuestions.push(
        `${conflictCount} claim(s) have contradictory source evidence.`,
      );
    }
    completeness.unresolvedQuestions.push(
      "Research quotations and claims remain unverified until a human reviewer approves the evidence.",
    );
    const { error: packageUpdateError } = await context.supabase
      .from("research")
      .update({
        claim_ids: remainingClaimIds,
        completeness_score: completeness.score,
        primary_source_ratio: completeness.primarySourceRatio,
        unresolved_questions: completeness.unresolvedQuestions,
        findings: remainingClaims.map((claim) => ({
          claim_id: claim.id,
          status: claim.status,
        })),
        reviewed_by: null,
        reviewed_at: null,
      })
      .eq("id", packageRow.id)
      .eq("project_id", data.projectId);
    if (packageUpdateError) {
      throw new Error(
        `Could not update the research package after claim exclusion: ${packageUpdateError.message}`,
      );
    }
    return { ok: true, alreadyExcluded: false };
  });

export const approveResearchPackage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ projectId: z.string().uuid() }).parse(input))
  .handler(async ({ context, data }) => {
    const { data: packageRow, error: packageError } = await context.supabase
      .from("research")
      .select("id,claim_ids,source_ids,completeness_score,review_status,unresolved_questions")
      .eq("project_id", data.projectId)
      .not("provider", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (packageError) throw new Error(`Could not load research package: ${packageError.message}`);
    if (!packageRow || packageRow.review_status !== "review_required") {
      throw new Error("There is no research package awaiting review.");
    }
    const claimIds = packageRow.claim_ids ?? [];
    if (!claimIds.length || (packageRow.completeness_score ?? 0) < 70) {
      throw new Error("Research is incomplete. Add sources and evidence before approval.");
    }
    const { data: claims, error: claimsError } = await context.supabase
      .from("claims")
      .select("id,status")
      .eq("project_id", data.projectId)
      .in("id", claimIds);
    if (claimsError) throw new Error(`Could not load research claims: ${claimsError.message}`);
    if (
      !claims ||
      claims.length !== claimIds.length ||
      claims.some((claim) => claim.status !== "verified")
    ) {
      throw new Error(
        "Review all claim evidence and resolve contradictions before approving research.",
      );
    }
    const unresolved = Array.isArray(packageRow.unresolved_questions)
      ? packageRow.unresolved_questions.filter(
          (question): question is string =>
            typeof question === "string" &&
            question !==
              "Research quotations and claims remain unverified until a human reviewer approves the evidence." &&
            !/^\d+ claim\(s\) have contradictory source evidence\.$/.test(question),
        )
      : [];
    if (unresolved.length > 0) {
      throw new Error(
        `Resolve research completeness issues before approval: ${unresolved.join(" ")}`,
      );
    }
    const { error } = await context.supabase
      .from("research")
      .update({
        review_status: "approved",
        reviewed_by: context.userId,
        reviewed_at: new Date().toISOString(),
        unresolved_questions: [],
      })
      .eq("id", packageRow.id)
      .eq("project_id", data.projectId);
    if (error) throw new Error(`Could not approve research package: ${error.message}`);
    return { ok: true };
  });
