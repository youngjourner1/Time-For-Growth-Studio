import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { findVisualStylePreset } from "./visual-styles";
import { getNichePack } from "./research/niche-packs";
import { isResearchStale } from "./research/research-core";
import { getConfiguredShortCount, hasBlockingEditorialFinding } from "./growth/quality-policy";

const ProjectInput = z.object({ projectId: z.string().uuid() });
const WORDS_PER_SECOND = 2.4;
const strArray = { type: "array", items: { type: "string" } } as const;
type CallJsonArgs = Parameters<typeof import("./ai.server").callJson>[0];

async function callJson<T>(args: CallJsonArgs): Promise<T> {
  const { callJson: run } = await import("./ai.server");
  return run<T>(args);
}

export type CoreCtx = { supabase: SupabaseClient<Database>; userId: string; lockToken?: string };
type Ctx = Awaited<ReturnType<typeof loadContext>>;

export async function loadContext(
  supabase: { from: (t: string) => any },
  projectId: string,
): Promise<{
  project: any;
  channel: any;
  character: any;
  dna: any;
  strategy: any;
}> {
  const { data: project, error: projectError } = await supabase
    .from("projects")
    .select("*")
    .eq("id", projectId)
    .maybeSingle();
  if (projectError) throw new Error(`Could not load the project: ${projectError.message}`);
  if (!project) throw new Error("That project was not found.");
  const { data: channel, error: channelError } = project.channel_id
    ? await supabase
        .from("channels")
        .select("*")
        .eq("id", project.channel_id)
        .eq("user_id", project.user_id)
        .maybeSingle()
    : { data: null, error: null };
  if (channelError) throw new Error(`Could not load the channel: ${channelError.message}`);
  const { data: character, error: characterError } = project.character_id
    ? await supabase
        .from("characters")
        .select("*")
        .eq("id", project.character_id)
        .eq("user_id", project.user_id)
        .maybeSingle()
    : { data: null, error: null };
  if (characterError) throw new Error(`Could not load the character: ${characterError.message}`);
  const safeCharacter =
    character && character.channel_id && character.channel_id !== project.channel_id
      ? null
      : character;
  const { data: strategy, error: strategyError } = project.channel_id
    ? await supabase
        .from("channel_strategy_profiles")
        .select("profile")
        .eq("channel_id", project.channel_id)
        .order("version", { ascending: false })
        .limit(1)
        .maybeSingle()
    : { data: null, error: null };
  if (
    strategyError &&
    !/Could not find the table|Could not find the relation|PGRST205|schema cache/i.test(
      strategyError.message ?? "",
    )
  ) {
    throw new Error(`Could not load the channel strategy profile: ${strategyError.message}`);
  }
  return {
    project,
    channel,
    character: safeCharacter,
    dna: (channel?.dna ?? {}) as any,
    strategy: strategy?.profile ?? {},
  };
}

function formatDnaList(val: unknown): string {
  if (typeof val === "string") return val.trim();
  if (!Array.isArray(val)) return "";
  return val
    .map((item) => {
      if (typeof item === "string") return item.trim();
      if (item && typeof item === "object" && "name" in item) {
        const obj = item as { name?: unknown; topics?: unknown };
        const topics = Array.isArray(obj.topics) ? ` (${obj.topics.join(", ")})` : "";
        return `${String(obj.name ?? "")}${topics}`.trim();
      }
      return String(item ?? "").trim();
    })
    .filter(Boolean)
    .join(", ");
}

export function formatRepairInstructions(value: unknown): string {
  if (!Array.isArray(value)) return "";
  const instructions = value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 12);
  return instructions.length
    ? `\n\nREQUIRED REPAIRS FROM QUALITY REVIEW (address each specifically; do not merely restate it):\n${instructions.map((item) => `- ${item}`).join("\n")}`
    : "";
}

export function brand(ctx: Ctx) {
  const d = ctx.dna;
  const strategy =
    ctx.strategy && typeof ctx.strategy === "object"
      ? ctx.strategy
      : ({} as Record<string, unknown>);
  const pillars = formatDnaList(strategy.contentPillars ?? d.content_pillars);
  const tones = formatDnaList(strategy.tone ?? d.tone);
  const hooks = formatDnaList(Array.isArray(d.hook_formulas) ? d.hook_formulas.slice(0, 4) : []);
  const rules = formatDnaList(d.content_rules);
  const banned = formatDnaList(strategy.prohibitedTopics ?? d.banned_topics);
  return [
    `You are part of an AI production team for the YouTube channel "${ctx.channel?.name ?? "this channel"}".`,
    `Niche: ${ctx.channel?.niche ?? "the configured niche"}. Audience: ${strategy.audience ?? d.target_audience ?? "the channel's configured audience"}.`,
    pillars ? `Content pillars: ${pillars}.` : "",
    tones ? `Tone: ${tones}.` : "",
    strategy.storytellingStyle || d.storytelling_style
      ? `Storytelling style: ${strategy.storytellingStyle ?? d.storytelling_style}.`
      : "",
    d.title_style ? `Title style: ${d.title_style}.` : "",
    hooks ? `Channel hook formulas: ${hooks}.` : "",
    rules ? `Rules: ${rules}.` : "",
    strategy.preferredFormats?.length
      ? `Preferred formats: ${formatDnaList(strategy.preferredFormats)}.`
      : "",
    strategy.thumbnailRules ? `Thumbnail rules: ${strategy.thumbnailRules}.` : "",
    strategy.publishingCadence ? `Publishing cadence goal: ${strategy.publishingCadence}.` : "",
    strategy.monetizationRiskSettings?.riskTolerance === "low"
      ? "Use a conservative advertiser-suitability posture for sensitive topics."
      : "",
    banned ? `Never include: ${banned}.` : "",
    "Write completely original material. Never copy another creator's script, title, thumbnail or wording. Never invent statistics or pretend something is scientifically proven. No clichés, no filler, no keyword stuffing.",
    "Aim for advertiser-conscious, broadly accessible content: avoid gratuitous graphic violence, explicit sexual material, hateful slurs, dangerous challenges, drug glorification, and profanity. Treat sensitive subjects with factual care and a useful, non-graphic context. Do not promise monetization or make misleading packaging. Give viewers a clear, satisfying takeaway and original value rather than repetitive or mass-produced filler.",
    ctx.project.instructions
      ? `Extra instructions from the creator: ${ctx.project.instructions}`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function visualBrand(ctx: Ctx) {
  const c = ctx.character;
  const spec = (c?.spec ?? {}) as any;
  const preset = findVisualStylePreset(ctx.dna?.recommended_style_preset);
  const resolvedVisualStyle =
    ctx.project.visual_style ||
    ctx.strategy.visualIdentity ||
    ctx.dna.visual_style ||
    preset?.promptGuide ||
    "minimalist 2D hand-drawn storytelling illustration, clean black outlines, off-white backgrounds, cinematic composition";
  return [
    brand(ctx),
    `Visual DNA: ${resolvedVisualStyle}.`,
    preset
      ? `Style preset (${preset.name}): ${preset.promptGuide}. Avoid: ${preset.negativePromptAdditions}.`
      : "",
    c
      ? `Recurring character ${c.name} must stay visually identical in every scene. Canonical look: ${c.canonical_prompt}`
      : "",
    spec.hard_rules ? `Hard rules: ${(spec.hard_rules as string[]).join("; ")}.` : "",
    "Only pose, expression, body language, environment, props, camera and lighting may change between scenes.",
  ]
    .filter(Boolean)
    .join(" ");
}

export async function patchPipeline(
  supabase: any,
  projectId: string,
  patch: Record<string, unknown>,
  lockToken?: string,
) {
  let read = supabase.from("projects").select("pipeline").eq("id", projectId);
  if (lockToken) read = read.eq("bg_lock_token", lockToken);
  const { data, error: readError } = await read.maybeSingle();
  if (readError) throw new Error(`Could not read production progress: ${readError.message}`);
  if (!data) throw new Error("The project or its background lock is no longer available.");

  const pipeline = { ...((data.pipeline ?? {}) as Record<string, unknown>) };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete pipeline[key];
    else pipeline[key] = value;
  }

  let update = supabase
    .from("projects")
    .update({ pipeline, updated_at: new Date().toISOString() })
    .eq("id", projectId);
  if (lockToken) update = update.eq("bg_lock_token", lockToken);
  const { data: updated, error } = await update.select("id").maybeSingle();
  if (error) throw new Error(`Could not save production progress: ${error.message}`);
  if (!updated) throw new Error("The project or its background lock is no longer available.");
  return pipeline;
}

export async function markStage(
  supabase: any,
  project: any,
  stage: string,
  value: unknown,
  lockToken?: string,
) {
  return patchPipeline(supabase, project.id, { [stage]: value }, lockToken);
}

const recentUsageByProject = new Map<string, { provider: string; model: string }>();

/** Latest provider/model recorded for a project during this process. Stage events are insert-only. */
export function consumeRecentUsage(
  projectId: string,
): { provider: string; model: string } | null {
  return recentUsageByProject.get(projectId) ?? null;
}

export async function logUsage(
  supabase: any,
  userId: string,
  projectId: string | null,
  kind: string,
  provider?: { name: string; model: string },
) {
  if (projectId && provider?.name && provider.model) {
    recentUsageByProject.set(projectId, { provider: provider.name, model: provider.model });
  }
  const { error } = await supabase.from("api_usage").insert({
    user_id: userId,
    project_id: projectId,
    kind,
    provider: provider?.name ?? "Unknown provider",
    model: provider?.model ?? "Unknown model",
    success: true,
  });
  // Usage logging must not turn a successful production step into a failed step.
  if (error) console.error(`[usage] Could not record usage for ${kind}.`);
}

export async function loadCheckpoint(
  supabase: any,
  projectId: string,
  stage: string,
  key: string,
): Promise<any | null> {
  const { data, error } = await supabase
    .from("production_checkpoints")
    .select("payload")
    .eq("project_id", projectId)
    .eq("stage", stage)
    .eq("checkpoint_key", key)
    .maybeSingle();
  if (error) throw new Error(`Could not read the ${stage} checkpoint: ${error.message}`);
  return data?.payload ?? null;
}

export async function saveCheckpoint(
  context: CoreCtx,
  projectId: string,
  stage: string,
  key: string,
  payload: unknown,
): Promise<void> {
  if (context.lockToken) {
    const { data: owner, error: ownerError } = await context.supabase
      .from("projects")
      .select("id")
      .eq("id", projectId)
      .eq("bg_lock_token", context.lockToken)
      .eq("bg_status", "running")
      .maybeSingle();
    if (ownerError || !owner) {
      throw new Error("The background job lock was lost before saving an AI checkpoint.");
    }
  }
  const { error } = await context.supabase.from("production_checkpoints").upsert(
    {
      project_id: projectId,
      stage,
      checkpoint_key: key,
      payload: payload as any,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "project_id,stage,checkpoint_key" },
  );
  if (error) throw new Error(`Could not save the ${stage} checkpoint: ${error.message}`);
}

/* ------------------- STEP 1: research, angle, outline ------------------- */

export async function runFoundationCore({ context, data }: { context: CoreCtx; data: any }) {
  const ctx = await loadContext(context.supabase as any, data.projectId);
  const minutes = ctx.project.duration_minutes;
  const sections = Math.max(5, Math.min(9, Math.round(minutes)));

  const { data: projectState, error: projectStateError } = await context.supabase
    .from("projects")
    .select("pipeline")
    .eq("id", data.projectId)
    .maybeSingle();
  if (projectStateError || !projectState) {
    throw new Error("Could not load the saved production checkpoint.");
  }
  const savedPipeline = (projectState.pipeline ?? {}) as Record<string, unknown>;

  type FoundationPayload = {
    audience: string;
    audience_problem: string;
    angle: string;
    angle_reason: string;
    findings: string[];
    sources: string[];
    working_title: string;
    outline: { heading: string; purpose: string; beats: string[] }[];
  };
  let usedProvider: { name: string; model: string } | undefined;
  let out = savedPipeline["foundation_payload"] as FoundationPayload | undefined;
  if (!out || !Array.isArray(out.outline) || !out.outline.length) {
    out = await callJson<FoundationPayload>({
      userId: context.userId,
      supabase: context.supabase,
      instructions: brand(ctx),
      input: `Topic: "${ctx.project.topic}". Target length: ${minutes} minutes${
        ctx.project.content_pillar ? `. Content pillar: ${ctx.project.content_pillar}` : ""
      }.
Do this: understand the topic, name the exact audience and the single sharpest problem they feel, choose ONE original content angle and explain why it works, list 4-8 concrete research findings or grounded observations you are confident are true. Do not invent statistics. This step has no live web-search tool, so never claim to have browsed and do not invent citations, URLs, publication titles, or source details. Set sources to an empty array unless you can identify a real source precisely from known knowledge. State explicitly in findings when a claim needs external verification. Propose a working title and build an outline of exactly ${sections} sections. Each section has a heading, its purpose in the story, and 2-4 beats.`,
      schemaName: "foundation",
      schema: {
        type: "object",
        additionalProperties: false,
        required: [
          "audience",
          "audience_problem",
          "angle",
          "angle_reason",
          "findings",
          "sources",
          "working_title",
          "outline",
        ],
        properties: {
          audience: { type: "string" },
          audience_problem: { type: "string" },
          angle: { type: "string" },
          angle_reason: { type: "string" },
          findings: strArray,
          sources: strArray,
          working_title: { type: "string" },
          outline: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["heading", "purpose", "beats"],
              properties: {
                heading: { type: "string" },
                purpose: { type: "string" },
                beats: strArray,
              },
            },
          },
        },
      },
      effort: "medium",
      onProvider: (provider) => {
        usedProvider = provider;
      },
    });
    if (out.outline.length < 1) throw new Error("The AI returned an empty outline.");
  }
  // There is no live source-retrieval tool in this environment. Never persist model-invented
  // citations as if they were research sources; factual claims still require human verification.
  out.sources = [];
  // Save the sanitized result before inserting dependent rows. If the worker dies, the next
  // attempt reuses this result rather than paying for the same AI call again.
  await patchPipeline(
    context.supabase,
    data.projectId,
    { foundation_payload: out },
    context.lockToken,
  );

  const { data: priorResearch, error: researchReadError } = await context.supabase
    .from("research")
    .select("id")
    .eq("project_id", ctx.project.id)
    .is("provider", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (researchReadError) throw new Error(`Could not load research: ${researchReadError.message}`);
  const researchPayload = {
    project_id: ctx.project.id,
    audience: out.audience,
    audience_problem: out.audience_problem,
    angle: out.angle,
    angle_reason: out.angle_reason,
    findings: out.findings,
    sources: out.sources,
  };
  const researchWrite = priorResearch
    ? await context.supabase.from("research").update(researchPayload).eq("id", priorResearch.id)
    : await context.supabase.from("research").insert(researchPayload);
  if (researchWrite.error)
    throw new Error(`Could not save research: ${researchWrite.error.message}`);

  const { data: existingScript, error: scriptReadError } = await context.supabase
    .from("scripts")
    .select("id,version,body")
    .eq("project_id", ctx.project.id)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (scriptReadError) throw new Error(`Could not load the script: ${scriptReadError.message}`);

  let scriptId: string;
  if (existingScript && !existingScript.body) {
    const { error } = await context.supabase
      .from("scripts")
      .update({ outline: out.outline, updated_at: new Date().toISOString() })
      .eq("id", existingScript.id);
    if (error) throw new Error(`Could not save the script outline: ${error.message}`);
    scriptId = existingScript.id;
  } else {
    const { data: script, error } = await context.supabase
      .from("scripts")
      .insert({
        project_id: ctx.project.id,
        outline: out.outline,
        body: "",
        version: (existingScript?.version ?? 0) + 1,
      })
      .select("id")
      .single();
    if (error || !script)
      throw new Error(`Could not create the script outline${error ? `: ${error.message}` : "."}`);
    scriptId = script.id;
  }

  const { error: titleError } = await context.supabase
    .from("projects")
    .update({ title: out.working_title, updated_at: new Date().toISOString() })
    .eq("id", ctx.project.id);
  if (titleError) throw new Error(`Could not save the working title: ${titleError.message}`);

  await markStage(context.supabase, ctx.project, "foundation", "done", context.lockToken);
  if (usedProvider)
    await logUsage(context.supabase, context.userId, ctx.project.id, "foundation", usedProvider);
  return { scriptId, sections: out.outline.length, outline: out.outline };
}
export const runFoundation = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => ProjectInput.parse(d))
  .middleware([requireSupabaseAuth])
  .handler(({ context, data }) =>
    runFoundationCore({ context: context as unknown as CoreCtx, data }),
  );

async function loadApprovedResearchClaims(
  context: CoreCtx,
  projectId: string,
  expectedNichePackId: string,
): Promise<string> {
  const { data: researchPackage, error: researchError } = await context.supabase
    .from("research")
    .select("niche_pack_id,review_status,source_ids,claim_ids,research_settings")
    .eq("project_id", projectId)
    .not("provider", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (researchError) throw new Error(`Could not load approved research: ${researchError.message}`);
  if (!researchPackage || researchPackage.review_status !== "approved") {
    throw new Error("Approve a source-backed research package before generating script sections.");
  }
  if (researchPackage.niche_pack_id !== expectedNichePackId) {
    throw new Error(
      "The project niche changed. Collect and approve research for the selected niche.",
    );
  }
  const pack = getNichePack(researchPackage.niche_pack_id);
  const sourceIds = researchPackage.source_ids ?? [];
  const claimIds = researchPackage.claim_ids ?? [];
  if (!sourceIds.length || !claimIds.length) {
    throw new Error("The approved research package is missing sources or claims.");
  }
  const [sourcesResult, claimsResult, evidenceResult] = await Promise.all([
    context.supabase
      .from("research_sources")
      .select("id,title,publisher,source_url,citation_text,retrieved_at")
      .eq("project_id", projectId)
      .in("id", sourceIds),
    context.supabase
      .from("claims")
      .select("id,claim_text,status")
      .eq("project_id", projectId)
      .in("id", claimIds),
    context.supabase
      .from("claim_evidence")
      .select("claim_id,source_id,quotation,location,support_position,reviewer_decision")
      .eq("project_id", projectId)
      .in("claim_id", claimIds)
      .eq("reviewer_decision", "accepted"),
  ]);
  if (sourcesResult.error) {
    throw new Error(`Could not load approved research sources: ${sourcesResult.error.message}`);
  }
  if (claimsResult.error) {
    throw new Error(`Could not load approved research claims: ${claimsResult.error.message}`);
  }
  if (evidenceResult.error) {
    throw new Error(`Could not load approved claim evidence: ${evidenceResult.error.message}`);
  }
  const approvedClaims = claimsResult.data ?? [];
  const approvedSources = sourcesResult.data ?? [];
  const acceptedEvidence = evidenceResult.data ?? [];
  if (
    approvedClaims.length !== claimIds.length ||
    approvedClaims.some((claim) => claim.status !== "verified") ||
    approvedSources.length !== sourceIds.length
  ) {
    throw new Error("Research approval is no longer valid. Review the current claims and sources.");
  }
  const savedResearchSettings = researchPackage.research_settings;
  const freshnessWindowDays =
    savedResearchSettings !== null &&
    typeof savedResearchSettings === "object" &&
    !Array.isArray(savedResearchSettings) &&
    typeof savedResearchSettings["freshnessWindowDays"] === "number"
      ? savedResearchSettings["freshnessWindowDays"]
      : pack.freshnessWindowDays;
  if (
    approvedSources.some((source) => isResearchStale(source.retrieved_at, { freshnessWindowDays }))
  ) {
    throw new Error(
      "Research sources are stale for this niche. Refresh and re-approve the research package.",
    );
  }

  const sourcesById = new Map(approvedSources.map((source) => [source.id, source]));
  const evidenceByClaimId = new Map<string, typeof acceptedEvidence>();
  for (const evidence of acceptedEvidence) {
    const current = evidenceByClaimId.get(evidence.claim_id) ?? [];
    current.push(evidence);
    evidenceByClaimId.set(evidence.claim_id, current);
  }
  const groundedClaims = approvedClaims.map((claim) => {
    const evidence =
      evidenceByClaimId
        .get(claim.id)
        ?.filter(
          (item) =>
            item.support_position === "supports" &&
            item.source_id &&
            sourcesById.has(item.source_id),
        ) ?? [];
    if (!evidence.length) {
      throw new Error("Every approved claim must have accepted supporting evidence and a source.");
    }
    return [
      `- ${claim.claim_text}`,
      ...evidence.map((item) => {
        const source = sourcesById.get(item.source_id!)!;
        return `  Evidence: "${item.quotation ?? ""}" (${item.location ?? "location not specified"}); source: ${source.citation_text ?? source.title ?? source.source_url ?? source.id}.`;
      }),
    ].join("\n");
  });
  return groundedClaims.join("\n");
}

/* ------------------------- STEP 2: script writing ----------------------- */

export async function runScriptSectionCore({ context, data }: { context: CoreCtx; data: any }) {
  const ctx = await loadContext(context.supabase as any, data.projectId);
  const { data: script, error: scriptError } = await context.supabase
    .from("scripts")
    .select("*")
    .eq("project_id", data.projectId)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (scriptError) throw new Error(`Could not load the script: ${scriptError.message}`);
  if (!script) throw new Error("Run the outline step first.");

  const outline = (script.outline ?? []) as { heading: string; purpose: string; beats: string[] }[];
  const section = outline[data.index];
  if (!section) throw new Error("That script section does not exist.");
  const groundedClaims = await loadApprovedResearchClaims(
    context,
    data.projectId,
    ctx.project.niche_pack_id,
  );

  const { data: projectState, error: stateError } = await context.supabase
    .from("projects")
    .select("pipeline")
    .eq("id", data.projectId)
    .maybeSingle();
  if (stateError || !projectState) throw new Error("Could not load the script checkpoint.");
  const pipeline = (projectState.pipeline ?? {}) as Record<string, unknown>;
  const sectionParts = { ...((pipeline["script_section_parts"] ?? {}) as Record<string, string>) };
  let usedProvider: { name: string; model: string } | undefined;
  let sectionText = sectionParts[String(data.index)];

  if (!sectionText) {
    const totalWords = Math.round(ctx.project.duration_minutes * 60 * WORDS_PER_SECOND);
    const target = Math.round(totalWords / outline.length);
    const previousTail = (script.body ?? "").split(/\s+/).slice(-90).join(" ");
    const out = await callJson<{ text: string }>({
      userId: context.userId,
      supabase: context.supabase,
      instructions: `${brand(ctx)} You write spoken narration only: no headings, no stage directions, no speaker labels, no markdown. Use only the approved claims and evidence supplied below for factual statements. Do not add factual details that are not supported by this evidence.`,
      input: `Video title: "${ctx.project.title}". Approved, source-backed claims:
${groundedClaims}

Write section ${data.index + 1} of ${outline.length}: "${section.heading}" (purpose: ${section.purpose}; beats: ${section.beats.join(
        " / ",
      )}). About ${target} words. ${
        data.index === 0
          ? `CRITICAL YOUTUBE RETENTION HOOK (First 15 seconds):
- Confirm the click the title promised in sentence 1.
- Use one of the 21 proven YouTube Hook Formulas: The Statistic (unexpected number + consequence), The Mistake (name the error viewer makes right now), Someone Else's Result (named person + timeframe + outcome), Contrarian Flip (state accepted advice, then reject it with proof), or The Paradox (two true things that sound impossible together).
- Never greet the viewer, never say 'Welcome back' or 'In this video', never introduce yourself.
- Raise a high-stakes open loop that viewers must watch the video to close.`
          : `Continue naturally from this ending of the previous section: "...${previousTail}". Do not repeat it or re-introduce the topic.`
      } ${
        data.index === outline.length - 1
          ? "Land the emotional payoff and finish with a natural, quiet call to action."
          : ""
      } Sound like a calm, intelligent friend talking to a teenager. Vary sentence length. No clichés, no fake statistics.`,
      schemaName: "script_section",
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["text"],
        properties: { text: { type: "string" } },
      },
      onProvider: (provider) => {
        usedProvider = provider;
      },
    });
    sectionText = out.text.trim();
    if (!sectionText) throw new Error("The AI returned an empty script section.");
    sectionParts[String(data.index)] = sectionText;
    await patchPipeline(
      context.supabase,
      data.projectId,
      { script_section_parts: sectionParts },
      context.lockToken,
    );
  }

  // Rebuild the whole script from the saved section map. This makes a retry after a
  // partial DB write idempotent: a saved section is never appended a second time.
  const body = outline
    .map((_, index) => sectionParts[String(index)] ?? "")
    .filter((part) => part.trim())
    .join("\n\n");
  const wordCount = body.split(/\s+/).filter(Boolean).length;
  const { error: bodyError } = await context.supabase
    .from("scripts")
    .update({ body, word_count: wordCount, updated_at: new Date().toISOString() })
    .eq("id", script.id);
  if (bodyError) throw new Error(`Could not save the script section: ${bodyError.message}`);

  let contiguousSections = 0;
  while (contiguousSections < outline.length && sectionParts[String(contiguousSections)])
    contiguousSections++;
  const done = contiguousSections >= outline.length;
  const patch: Record<string, unknown> = { script_sections: contiguousSections };
  if (done) patch["script"] = "done";
  await patchPipeline(context.supabase, data.projectId, patch, context.lockToken);
  if (usedProvider)
    await logUsage(
      context.supabase,
      context.userId,
      data.projectId,
      "script_section",
      usedProvider,
    );

  return { index: data.index, total: outline.length, done, words: wordCount };
}
export const runScriptSection = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    ProjectInput.extend({ index: z.number().int().min(0).max(20) }).parse(d),
  )
  .middleware([requireSupabaseAuth])
  .handler(({ context, data }) =>
    runScriptSectionCore({ context: context as unknown as CoreCtx, data }),
  );

/* --------------------------- STEP 3: fact check -------------------------- */

export async function runFactCheckCore({ context, data }: { context: CoreCtx; data: any }) {
  const ctx = await loadContext(context.supabase as any, data.projectId);
  const { data: script, error: scriptError } = await context.supabase
    .from("scripts")
    .select("*")
    .eq("project_id", data.projectId)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (scriptError) throw new Error(`Could not load the script: ${scriptError.message}`);
  if (!script?.body) throw new Error("Write the script first.");

  type ClaimCheck = { claim: string; status: string; note: string; source: string };
  const normalizeClaim = (claim: ClaimCheck): ClaimCheck => {
    const previouslyVerified = claim.status === "VERIFIED";
    const source =
      claim.source?.trim() && script.body.includes(claim.source.trim()) ? claim.source.trim() : "";
    const needsSourceNote = previouslyVerified || (Boolean(claim.source?.trim()) && !source);
    const note = needsSourceNote
      ? `${claim.note?.trim() ? `${claim.note.trim()} ` : ""}This pipeline did not independently retrieve or validate a source; verify this claim manually before publishing.`
      : claim.note;
    return {
      ...claim,
      status: previouslyVerified ? "NEEDS_REVIEW" : claim.status,
      source,
      note,
    };
  };
  let usedProvider: { name: string; model: string } | undefined;
  const cached = data.force
    ? null
    : await loadCheckpoint(context.supabase, data.projectId, "fact_check", "latest");
  let claims = cached?.claims as ClaimCheck[] | undefined;
  if (!Array.isArray(claims)) {
    const out = await callJson<{ claims: ClaimCheck[] }>({
      userId: context.userId,
      supabase: context.supabase,
      instructions:
        "You are a careful fact-check triage assistant for educational YouTube scripts. Separate fact from opinion. This environment does not provide live web search or source retrieval. Therefore NEVER label any externally verifiable factual claim VERIFIED. Use NEEDS_REVIEW when a claim is plausible but requires source confirmation, SOURCE_NEEDED when evidence is required, UNSUPPORTED when the script gives no basis or appears to make a dubious assertion, and OPINION for subjective advice. Never invent a source URL or pretend you opened a source.",
      input: `Review this narration and list every claim a viewer could challenge. For each, set status to exactly one of VERIFIED, NEEDS_REVIEW, UNSUPPORTED, OPINION or SOURCE_NEEDED, add a short note explaining the judgement, and include a source only if one is explicitly present in the supplied script (otherwise use an empty string). Ignore ordinary storytelling and advice framed as opinion unless it sounds like a factual or scientific assertion. Return at most 15 claims. Do not claim independent verification because no source retrieval tool is available.\n\n${script.body.slice(0, 20000)}`,
      schemaName: "fact_check",
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["claims"],
        properties: {
          claims: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["claim", "status", "note", "source"],
              properties: {
                claim: { type: "string" },
                status: {
                  type: "string",
                  enum: ["VERIFIED", "NEEDS_REVIEW", "UNSUPPORTED", "OPINION", "SOURCE_NEEDED"],
                },
                note: { type: "string" },
                source: { type: "string" },
              },
            },
          },
        },
      },
      onProvider: (provider) => {
        usedProvider = provider;
      },
    });
    claims = out.claims.map(normalizeClaim);
    await saveCheckpoint(context, data.projectId, "fact_check", "latest", {
      claims,
      provider: usedProvider ?? null,
    });
    await logUsage(context.supabase, context.userId, data.projectId, "fact_check", usedProvider);
  }

  // Apply the source-verification rules to cached outputs too, so old checkpoints cannot
  // accidentally retain optimistic VERIFIED labels after a deployment update.
  claims = (claims ?? []).map(normalizeClaim);
  const { syncStableClaims } = await import("./claims/stable-claims");
  await syncStableClaims(context.supabase as any, data.projectId, claims);
  const { error: deleteError } = await context.supabase
    .from("fact_checks")
    .delete()
    .eq("project_id", data.projectId);
  if (deleteError)
    throw new Error(`Could not replace the previous fact-check report: ${deleteError.message}`);
  if (claims.length) {
    const { error } = await context.supabase.from("fact_checks").insert(
      claims.map((claim) => ({
        project_id: data.projectId,
        claim: claim.claim,
        status: claim.status,
        note: claim.note,
        source: claim.source || null,
      })),
    );
    if (error) throw new Error(`Could not save the fact-check report: ${error.message}`);
  }
  await markStage(context.supabase, ctx.project, "fact_check", "done", context.lockToken);
  return { claims: claims.length };
}
export const runFactCheck = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => ProjectInput.parse(d))
  .middleware([requireSupabaseAuth])
  .handler(({ context, data }) =>
    runFactCheckCore({ context: context as unknown as CoreCtx, data }),
  );

/* ---------------------- STEP 4: storyboard (batched) --------------------- */

function chunkScript(body: string, chunks: number) {
  const paragraphs = body.split(/\n\s*\n/).filter((p) => p.trim());
  const perChunk = Math.ceil(paragraphs.length / chunks) || 1;
  const out: string[] = [];
  for (let i = 0; i < paragraphs.length; i += perChunk) {
    out.push(paragraphs.slice(i, i + perChunk).join("\n\n"));
  }
  return out;
}

export async function getStoryboardPlanCore({ context, data }: { context: CoreCtx; data: any }) {
  const ctx = await loadContext(context.supabase as any, data.projectId);
  const { data: script, error: scriptError } = await context.supabase
    .from("scripts")
    .select("body")
    .eq("project_id", data.projectId)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (scriptError) throw new Error(`Could not load the script: ${scriptError.message}`);
  if (!script?.body) throw new Error("Write the script first.");
  const chunks = Math.max(4, Math.round(ctx.project.duration_minutes * 1.5));
  return { chunks: chunkScript(script.body, chunks).length };
}
export const getStoryboardPlan = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => ProjectInput.parse(d))
  .middleware([requireSupabaseAuth])
  .handler(({ context, data }) =>
    getStoryboardPlanCore({ context: context as unknown as CoreCtx, data }),
  );

export async function runStoryboardChunkCore({ context, data }: { context: CoreCtx; data: any }) {
  const ctx = await loadContext(context.supabase as any, data.projectId);
  const { data: script, error: scriptError } = await context.supabase
    .from("scripts")
    .select("body")
    .eq("project_id", data.projectId)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (scriptError) throw new Error(`Could not load the script: ${scriptError.message}`);
  if (!script?.body) throw new Error("Write the script first.");

  const chunkCount = Math.max(4, Math.round(ctx.project.duration_minutes * 1.5));
  const chunks = chunkScript(script.body, chunkCount);
  const part = chunks[data.chunk];
  if (!part) throw new Error("That storyboard batch does not exist.");

  const { data: pipelineRow, error: pipelineReadError } = await context.supabase
    .from("projects")
    .select("pipeline")
    .eq("id", data.projectId)
    .maybeSingle();
  if (pipelineReadError || !pipelineRow)
    throw new Error("Could not load the storyboard checkpoint.");
  const pipeline = (pipelineRow.pipeline ?? {}) as Record<string, unknown>;
  if (data.chunk === 0 && !pipeline["storyboard_started"]) {
    const { error: deleteError } = await context.supabase
      .from("scenes")
      .delete()
      .eq("project_id", data.projectId);
    if (deleteError)
      throw new Error(`Could not clear the previous storyboard: ${deleteError.message}`);
    await patchPipeline(
      context.supabase,
      data.projectId,
      {
        storyboard_started: true,
        storyboard_next: 0,
        storyboard: undefined,
        metadata: undefined,
        captions: undefined,
        qc: undefined,
      },
      context.lockToken,
    );
  }

  type SceneDraft = {
    narration: string;
    visual_goal: string;
    character_action: string;
    emotion: string;
    environment: string;
    camera: string;
    composition: string;
    lighting: string;
    metaphor: string;
    props: string;
    image_prompt: string;
  };
  let usedProvider: { name: string; model: string } | undefined;
  const cached = await loadCheckpoint(
    context.supabase,
    data.projectId,
    "storyboard",
    String(data.chunk),
  );
  let sceneDrafts = cached?.scenes as SceneDraft[] | undefined;
  if (!Array.isArray(sceneDrafts)) {
    const out = await callJson<{ scenes: SceneDraft[] }>({
      userId: context.userId,
      supabase: context.supabase,
      instructions: `${visualBrand(ctx)} You are a visual director. For every moment you ask: what should the viewer SEE while hearing exactly this narration? Never illustrate a paragraph generically. Start a new scene whenever the idea, emotion, action, environment, metaphor or narrative beat changes. Vary camera angles and emotions constantly — never repeat the same framing twice in a row and never make every scene happy.${formatRepairInstructions(data.repairInstructions)}`,
      input: `Video: "${ctx.project.title}". Split this part of the narration into scenes. Keep the narration words EXACTLY as written, just divided across scenes in order (every word must appear once, in order, across the scenes). Aim for one scene per 4-8 spoken seconds.
For each scene give: narration slice, visual goal, character action, emotion, environment, camera angle (pick from wide, medium, close-up, extreme close-up, full body, side profile, three-quarter, over-the-shoulder, top-down, low angle, high angle, environmental, silhouette), composition (centered, rule of thirds, negative space...), lighting, visual metaphor (or empty string when the scene is literal), props, and a detailed image prompt.
The image prompt must fully describe the finished frame: the character's canonical look, pose, facial expression, body language, environment, props, action, metaphor, camera angle, composition, lighting, mood, background and spatial relationships, in the channel's visual style, 16:9. Never write a vague prompt like "JAY studying". Invent fresh original metaphors instead of reusing tired ones.
${formatRepairInstructions(data.repairInstructions)}

NARRATION PART ${data.chunk + 1} OF ${chunks.length}:
${part}`,
      schemaName: "storyboard",
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["scenes"],
        properties: {
          scenes: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: [
                "narration",
                "visual_goal",
                "character_action",
                "emotion",
                "environment",
                "camera",
                "composition",
                "lighting",
                "metaphor",
                "props",
                "image_prompt",
              ],
              properties: {
                narration: { type: "string" },
                visual_goal: { type: "string" },
                character_action: { type: "string" },
                emotion: { type: "string" },
                environment: { type: "string" },
                camera: { type: "string" },
                composition: { type: "string" },
                lighting: { type: "string" },
                metaphor: { type: "string" },
                props: { type: "string" },
                image_prompt: { type: "string" },
              },
            },
          },
        },
      },
      effort: "medium",
      onProvider: (provider) => {
        usedProvider = provider;
      },
    });
    sceneDrafts = out.scenes;
    await saveCheckpoint(context, data.projectId, "storyboard", String(data.chunk), {
      scenes: sceneDrafts,
      provider: usedProvider ?? null,
    });
    await logUsage(context.supabase, context.userId, data.projectId, "storyboard", usedProvider);
  } else {
    usedProvider = cached?.provider ?? undefined;
  }

  const negative =
    ctx.character?.negative_prompt ??
    "photorealistic, 3D render, anime, realistic human, different character, inconsistent clothing, extra limbs, extra fingers, distorted face, text, watermark, logo, cluttered background";

  const rows = sceneDrafts.map((s, i) => ({
    project_id: data.projectId,
    // Reserve a deterministic number range per chunk. If a worker dies after the
    // database write but before advancing storyboard_next, retrying upserts the same rows.
    scene_number: data.chunk * 1000 + i + 1,
    narration: s.narration,
    visual_goal: s.visual_goal,
    character_action: s.character_action,
    emotion: s.emotion,
    environment: s.environment,
    camera: s.camera,
    composition: s.composition,
    lighting: s.lighting,
    metaphor: s.metaphor,
    props: s.props,
    image_prompt: s.image_prompt,
    negative_prompt: negative,
    // Let the database default new rows to PENDING, but keep the stored status on retries.
  }));
  if (rows.length) {
    const { error } = await context.supabase
      .from("scenes")
      .upsert(rows, { onConflict: "project_id,scene_number" });
    if (error) throw new Error(`Could not save the storyboard: ${error.message}`);
  }

  const last = data.chunk === chunks.length - 1;
  if (last) {
    const { data: all, error: allError } = await context.supabase
      .from("scenes")
      .select("id,narration,scene_number")
      .eq("project_id", data.projectId)
      .order("scene_number");
    if (allError) throw new Error(`Could not load the completed storyboard: ${allError.message}`);

    let t = 0;
    const sceneList = all ?? [];
    for (let index = 0; index < sceneList.length; index++) {
      const scene = sceneList[index];
      if (!scene) continue;
      const words = (scene.narration ?? "").split(/\s+/).filter(Boolean).length;
      const dur = Math.max(2, Math.round((words / WORDS_PER_SECOND) * 10) / 10);
      const update: {
        start_seconds: number;
        end_seconds: number;
        duration_seconds: number;
        scene_number?: number;
      } = {
        start_seconds: t,
        end_seconds: t + dur,
        duration_seconds: dur,
      };
      // Renumber the reserved ranges after every chunk has been stored.
      if (scene.scene_number !== index + 1) update.scene_number = index + 1;
      const { error } = await context.supabase.from("scenes").update(update).eq("id", scene.id);
      if (error) throw new Error(`Could not finalise storyboard timing: ${error.message}`);
      t += dur;
    }
    await markStage(context.supabase, ctx.project, "storyboard", "done", context.lockToken);
  }

  return { chunk: data.chunk, chunks: chunks.length, scenes: rows.length, done: last };
}
export const runStoryboardChunk = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    ProjectInput.extend({ chunk: z.number().int().min(0).max(60) }).parse(d),
  )
  .middleware([requireSupabaseAuth])
  .handler(({ context, data }) =>
    runStoryboardChunkCore({ context: context as unknown as CoreCtx, data }),
  );

/* --------------------------- STEP 5: metadata ---------------------------- */

export async function runMetadataCore({ context, data }: { context: CoreCtx; data: any }) {
  const ctx = await loadContext(context.supabase as any, data.projectId);
  const [scriptResult, researchResult, scenesResult] = await Promise.all([
    context.supabase
      .from("scripts")
      .select("body")
      .eq("project_id", data.projectId)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle(),
    context.supabase
      .from("research")
      .select("*")
      .eq("project_id", data.projectId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    context.supabase
      .from("scenes")
      .select("scene_number,start_seconds,narration")
      .eq("project_id", data.projectId)
      .order("scene_number"),
  ]);
  if (scriptResult.error || researchResult.error || scenesResult.error) {
    throw new Error(
      "Could not load all inputs required for YouTube metadata. Check database access and retry.",
    );
  }
  const script = scriptResult.data;
  const research = researchResult.data;
  const scenes = scenesResult.data;

  const timeline = (scenes ?? [])
    .filter((_, i) => i % 6 === 0)
    .slice(0, 40)
    .map((s) => `${fmt(Number(s.start_seconds))} ${String(s.narration).slice(0, 90)}`)
    .join("\n");

  type MetadataOutput = {
    title_options: { title: string; angle: string }[];
    description: string;
    tags: string[];
    hashtags: string[];
    chapters: { time: string; label: string }[];
    pinned_comment: string;
  };
  let usedProvider: { name: string; model: string } | undefined;
  const cached = data.force
    ? null
    : await loadCheckpoint(context.supabase, data.projectId, "metadata", "latest");
  let out = cached?.output as MetadataOutput | undefined;
  if (!out) {
    out = await callJson<MetadataOutput>({
      userId: context.userId,
      supabase: context.supabase,
      instructions: `${brand(ctx)} You write YouTube packaging that is accurate to the actual script. Titles are curiosity-driven but never misleading. Description style: ${
        ctx.dna.description_style ?? "natural and accurate"
      }. Title style: ${ctx.dna.title_style ?? "clear and honest"}.`,
      input: `Topic: "${ctx.project.topic}". Angle: ${research?.angle ?? ""}. Audience: ${
        research?.audience ?? ctx.dna.target_audience ?? ""
      }.
Script:
${(script?.body ?? "").slice(0, 16000)}

Scene timeline (start time + narration opening):
${timeline || "none"}

Produce: 8 truthful title options across different angles each labelled with its angle; a full YouTube description that accurately reflects the script with natural keywords and a genuine call to action; 20 relevant search tags; 3-6 relevant hashtags each starting with #; chapters built only from real turning points in the timeline (use MM:SS, start at 00:00, no filler chapters, skip chapters entirely if the video has no meaningful sections); and a human pinned comment that asks one useful question. Never use sensational, explicit, hateful, dangerous, or misleading wording to attract clicks.${formatRepairInstructions(data.repairInstructions)}`,
      schemaName: "youtube_metadata",
      schema: {
        type: "object",
        additionalProperties: false,
        required: [
          "title_options",
          "description",
          "tags",
          "hashtags",
          "chapters",
          "pinned_comment",
        ],
        properties: {
          title_options: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["title", "angle"],
              properties: { title: { type: "string" }, angle: { type: "string" } },
            },
          },
          description: { type: "string" },
          tags: strArray,
          hashtags: strArray,
          chapters: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["time", "label"],
              properties: { time: { type: "string" }, label: { type: "string" } },
            },
          },
          pinned_comment: { type: "string" },
        },
      },
      onProvider: (provider) => {
        usedProvider = provider;
      },
    });
    await saveCheckpoint(context, data.projectId, "metadata", "latest", {
      output: out,
      provider: usedProvider ?? null,
    });
    await logUsage(context.supabase, context.userId, data.projectId, "metadata", usedProvider);
  }

  const payload = {
    project_id: data.projectId,
    title_options: out.title_options,
    selected_title: out.title_options[0]?.title ?? ctx.project.title,
    description: out.description,
    tags: out.tags,
    hashtags: out.hashtags,
    chapters: out.chapters,
    pinned_comment: out.pinned_comment,
    updated_at: new Date().toISOString(),
  };
  const { error } = await context.supabase
    .from("metadata")
    .upsert(payload, { onConflict: "project_id" });
  if (error) throw new Error(`Could not save the YouTube details: ${error.message}`);

  await markStage(context.supabase, ctx.project, "metadata", "done", context.lockToken);
  return { ok: true };
}
export const runMetadata = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => ProjectInput.extend({ force: z.boolean().optional() }).parse(d))
  .middleware([requireSupabaseAuth])
  .handler(({ context, data }) =>
    runMetadataCore({ context: context as unknown as CoreCtx, data }),
  );

/* ----------------------- STEP 6: short-form spin-offs -------------------- */

export type ShortScene = {
  scene_number: number;
  duration_seconds: number;
  narration: string;
  image_prompt: string;
  negative_prompt: string;
  camera_motion: string;
};

export type ShortVideoPackage = {
  title: string;
  angle: string;
  hook: string;
  script: string;
  call_to_action: string;
  duration_seconds: number;
  description: string;
  hashtags: string[];
  scenes: ShortScene[];
};

export async function runShortsCore({ context, data }: { context: CoreCtx; data: any }) {
  const ctx = await loadContext(context.supabase as any, data.projectId);
  const [scriptResult, researchResult] = await Promise.all([
    context.supabase
      .from("scripts")
      .select("body")
      .eq("project_id", data.projectId)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle(),
    context.supabase
      .from("research")
      .select("angle,audience")
      .eq("project_id", data.projectId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (scriptResult.error || researchResult.error) {
    throw new Error("Could not load the long-form script required to create short videos.");
  }
  const script = scriptResult.data?.body;
  if (!script?.trim())
    throw new Error("Write the long-form script before generating short-form videos.");
  const shortCount = getConfiguredShortCount(ctx.strategy.shortsPerMission);

  const cached = data.force
    ? null
    : await loadCheckpoint(context.supabase, data.projectId, "shorts", "latest");
  let output = cached?.output as { shorts: ShortVideoPackage[] } | undefined;
  let usedProvider: { name: string; model: string } | undefined;
  if (output?.shorts?.length !== shortCount) output = undefined;
  if (!output?.shorts?.length) {
    output = await callJson<{ shorts: ShortVideoPackage[] }>({
      userId: context.userId,
      supabase: context.supabase,
      instructions: `${visualBrand(ctx)} You are a short-form video producer. Create original vertical-video spin-offs from the user's long-form script. Do not simply cut off the long script. Each short must make sense alone, deliver one complete useful/emotional idea, and use a strong first-second hook. The recurring character must retain the canonical appearance described in the visual DNA. Prompts are for external image/video tools; do not generate images or audio.${formatRepairInstructions(data.repairInstructions)}`,
      input: `Create EXACTLY ${shortCount} distinct short-form videos derived from this long-form video.
Long-form topic: ${ctx.project.topic}
Long-form angle: ${researchResult.data?.angle ?? ""}
Target audience: ${researchResult.data?.audience ?? ""}
Visual style: ${ctx.project.visual_style ?? ctx.dna.visual_style ?? "minimalist 2D hand-drawn storytelling illustration"}
Canonical character rules: ${ctx.character?.canonical_prompt ?? "Use the project's established recurring character consistently."}
Long-form script:
${script.slice(0, 22000)}

Requirements for each short:
- Vertical 9:16, target 35-55 seconds, with a complete beginning, middle, payoff and natural CTA.
- Hook must fire in the first 2 seconds using YouTube retention hook formulas (The Statistic, The Mistake, The Paradox, or Someone Else's Result). Never waste the first second on greeting, channel intros, or filler.
- Give each short a distinct angle from the others: for example, a surprising insight, a practical action, and an emotional/contrarian angle when the configured count allows. Do not repeat the same idea or hook.
- Script is voiceover-ready, natural, no scene labels embedded in narration, and approximately 80-135 spoken words.
- Produce 4-7 scenes. Each scene narration must exactly match a contiguous part of that short's script, and all scene narration together must cover the full short script without omissions.
- Every image prompt must be a complete, standalone prompt usable in Google Flow. Include canonical JAY design, pose/action, expression, environment, composition, camera framing, lighting, muted colours, clean black outlines, and 9:16 vertical framing. Keep JAY's identity stable; vary only pose, expression, setting and props.
- Include a negative prompt and a camera-motion/animation instruction for every scene. Do not include readable text in generated visuals.
- Titles should be short and honest. Hashtags should be relevant and start with #. Description should be suitable for a YouTube Short.
- Do not invent facts, statistics, studies, or quotations. Avoid unsupported factual certainty.
- Return exactly ${shortCount} short objects.
`,
      schemaName: "short_form_video_packages",
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["shorts"],
        properties: {
          shorts: {
            type: "array",
            minItems: shortCount,
            maxItems: shortCount,
            items: {
              type: "object",
              additionalProperties: false,
              required: [
                "title",
                "angle",
                "hook",
                "script",
                "call_to_action",
                "duration_seconds",
                "description",
                "hashtags",
                "scenes",
              ],
              properties: {
                title: { type: "string", minLength: 3, maxLength: 100 },
                angle: { type: "string", minLength: 3 },
                hook: { type: "string", minLength: 3 },
                script: { type: "string", minLength: 100 },
                call_to_action: { type: "string" },
                duration_seconds: { type: "integer" },
                description: { type: "string" },
                hashtags: { type: "array", minItems: 3, maxItems: 8, items: { type: "string" } },
                scenes: {
                  type: "array",
                  minItems: 4,
                  maxItems: 7,
                  items: {
                    type: "object",
                    additionalProperties: false,
                    required: [
                      "scene_number",
                      "duration_seconds",
                      "narration",
                      "image_prompt",
                      "negative_prompt",
                      "camera_motion",
                    ],
                    properties: {
                      scene_number: { type: "integer" },
                      duration_seconds: { type: "integer" },
                      narration: { type: "string", minLength: 2 },
                      image_prompt: { type: "string", minLength: 30 },
                      negative_prompt: { type: "string" },
                      camera_motion: { type: "string" },
                    },
                  },
                },
              },
            },
          },
        },
      },
      effort: "medium",
      onProvider: (provider) => {
        usedProvider = provider;
      },
    });

    // Deterministic post-validation catches malformed short packages before saving.
    if (output.shorts.length !== shortCount) {
      throw new Error(`The AI did not return exactly ${shortCount} short videos.`);
    }
    output.shorts.forEach((short, index) => {
      if (!short.script.trim() || short.scenes.length < 4) {
        throw new Error(`Short ${index + 1} is incomplete. Retry this stage to repair it.`);
      }
      short.scenes.sort((a, b) => a.scene_number - b.scene_number);
      short.scenes.forEach((scene, sceneIndex) => {
        scene.scene_number = sceneIndex + 1;
        scene.duration_seconds = Math.max(2, Math.min(15, Math.round(scene.duration_seconds || 5)));
      });
      short.duration_seconds = Math.max(
        20,
        Math.min(
          60,
          short.scenes.reduce((sum, scene) => sum + scene.duration_seconds, 0),
        ),
      );
      short.hashtags = short.hashtags
        .map((tag) => (tag.startsWith("#") ? tag : `#${tag.replace(/^#+/, "")}`))
        .slice(0, 8);
    });
    await saveCheckpoint(context, data.projectId, "shorts", "latest", {
      output,
      provider: usedProvider ?? null,
    });
    await logUsage(context.supabase, context.userId, data.projectId, "shorts", usedProvider);
  }

  await markStage(context.supabase, ctx.project, "shorts", output, context.lockToken);
  return { ok: true, shorts: output.shorts };
}

export const runShorts = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => ProjectInput.extend({ force: z.boolean().optional() }).parse(d))
  .middleware([requireSupabaseAuth])
  .handler(({ context, data }) => runShortsCore({ context: context as unknown as CoreCtx, data }));

function fmt(seconds: number) {
  const s = Math.max(0, Math.round(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/* --------------------------- STEP 6: captions ---------------------------- */

export async function buildCaptionsCore({ context, data }: { context: CoreCtx; data: any }) {
  const { data: scenes, error: scenesError } = await context.supabase
    .from("scenes")
    .select("scene_number,narration,start_seconds,end_seconds")
    .eq("project_id", data.projectId)
    .order("scene_number");
  if (scenesError) throw new Error(`Could not load storyboard scenes: ${scenesError.message}`);
  if (!scenes?.length) throw new Error("Create the storyboard first.");

  const srt = scenes
    .map((s, i) => {
      const stamp = (v: number) => {
        const ms = Math.round((v % 1) * 1000);
        const total = Math.floor(v);
        return `${String(Math.floor(total / 3600)).padStart(2, "0")}:${String(
          Math.floor((total % 3600) / 60),
        ).padStart(2, "0")}:${String(total % 60).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
      };
      return `${i + 1}\n${stamp(Number(s.start_seconds))} --> ${stamp(
        Number(s.end_seconds),
      )}\n${s.narration}\n`;
    })
    .join("\n");

  const { error: captionError } = await context.supabase
    .from("captions")
    .upsert(
      { project_id: data.projectId, srt, updated_at: new Date().toISOString() },
      { onConflict: "project_id" },
    );
  if (captionError) throw new Error(`Could not save captions: ${captionError.message}`);

  const ctx = await loadContext(context.supabase as any, data.projectId);
  await markStage(context.supabase, ctx.project, "captions", "done", context.lockToken);
  return { lines: scenes.length };
}
export const buildCaptions = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => ProjectInput.parse(d))
  .middleware([requireSupabaseAuth])
  .handler(({ context, data }) =>
    buildCaptionsCore({ context: context as unknown as CoreCtx, data }),
  );

/* ------------------------- STEP 7: quality control ----------------------- */

export async function runQualityControlCore({ context, data }: { context: CoreCtx; data: any }) {
  const ctx = await loadContext(context.supabase as any, data.projectId);
  const [scriptResult, scenesResult, metadataResult, factsResult, captionsResult, thumbnailResult] =
    await Promise.all([
      context.supabase
        .from("scripts")
        .select("body")
        .eq("project_id", data.projectId)
        .order("version", { ascending: false })
        .limit(1)
        .maybeSingle(),
      context.supabase
        .from("scenes")
        .select("*")
        .eq("project_id", data.projectId)
        .order("scene_number"),
      context.supabase.from("metadata").select("*").eq("project_id", data.projectId).maybeSingle(),
      context.supabase.from("fact_checks").select("*").eq("project_id", data.projectId),
      context.supabase
        .from("captions")
        .select("id,srt")
        .eq("project_id", data.projectId)
        .maybeSingle(),
      context.supabase
        .from("thumbnails")
        .select("concept,curiosity_angle,emotional_angle,prompt,suggested_text")
        .eq("project_id", data.projectId)
        .eq("status", "COMPLETED")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);
  if (
    scriptResult.error ||
    scenesResult.error ||
    metadataResult.error ||
    factsResult.error ||
    captionsResult.error ||
    thumbnailResult.error
  ) {
    throw new Error(
      "Could not load all inputs required for quality control. Check database access and retry.",
    );
  }
  const script = scriptResult.data;
  const scenes = scenesResult.data;
  const meta = metadataResult.data;
  const facts = factsResult.data;
  const captions = captionsResult.data;
  const thumbnail = thumbnailResult.data;

  const sample = (scenes ?? [])
    .slice(0, 40)
    .map(
      (scene) =>
        `#${scene.scene_number} [${scene.emotion} | ${scene.camera}] ${scene.image_prompt?.slice(0, 160)}`,
    )
    .join("\n");
  type Finding = { area: string; verdict: "PASS" | "WARN" | "FAIL"; note: string };
  type QCOutput = {
    status: "READY_TO_RENDER" | "READY_FOR_CAPCUT" | "NEEDS_ATTENTION";
    findings: Finding[];
  };

  let usedProvider: { name: string; model: string } | undefined;
  const cached = data.force
    ? null
    : await loadCheckpoint(context.supabase, data.projectId, "quality_control", "latest");
  let out = cached?.output as QCOutput | undefined;
  if (!out) {
    out = await callJson<QCOutput>({
      userId: context.userId,
      supabase: context.supabase,
      instructions: `${visualBrand(ctx)} You are the final quality controller. Be honest and specific. This app has no live source retrieval, so do not claim that factual claims have been independently verified.`,
      input: `Check this project and report. Areas to judge: research completeness, topic relevance, script quality, factual claims, originality, audience fit, narrative quality, visual variety, title and thumbnail promise, retention-aware pacing, character consistency across prompts, visual DNA, scene/narration match, unwanted text or watermarks in prompts, description accuracy, tag relevance, hashtag relevance, chapter accuracy, and completeness of the configured short-form packages.
Review whether the content is satisfying and useful (clear promise, coherent development, meaningful payoff, natural ending, no filler), original and transformative rather than repetitive or mass-produced, and reasonably advertiser-conscious. Assess reused-content risk and whether there is substantive original commentary or educational value. Assess context, not isolated keywords: flag potentially unsuitable graphic violence, explicit sexual content, hateful slurs, dangerous acts framed as challenges, drug glorification, profanity, or exploitative treatment of sensitive events. Flag misleading metadata, unsupported factual certainty, copyright/provenance gaps, and realistic AI-generated or altered content that may need disclosure. This is an editorial preflight, not a YouTube policy decision or monetization guarantee.
Use FAIL only for a material blocker that must be resolved before render or publish. WARN is advisory and must not block by itself. Set overall status to NEEDS_ATTENTION only when at least one finding is FAIL; otherwise use READY_TO_RENDER. For each finding use verdict PASS, WARN or FAIL and a short, specific, actionable note. Treat any claim flagged UNSUPPORTED or SOURCE_NEEDED as a blocker. Treat NEEDS_REVIEW as a warning, not as verified fact. Do not silently downgrade any warning or failure to PASS.

TITLE: ${meta?.selected_title ?? ctx.project.title}
DESCRIPTION: ${(meta?.description ?? "").slice(0, 2000)}
THUMBNAIL CONCEPT: ${thumbnail?.concept ?? ""}
THUMBNAIL CURIOSITY / EMOTIONAL ANGLE: ${[thumbnail?.curiosity_angle, thumbnail?.emotional_angle].filter(Boolean).join(" | ")}
THUMBNAIL TEXT OPTIONS: ${JSON.stringify(thumbnail?.suggested_text ?? [])}
TAGS: ${((meta?.tags ?? []) as string[]).join(", ")}
HASHTAGS: ${((meta?.hashtags ?? []) as string[]).join(" ")}
FACT CHECK FLAGS: ${(facts ?? [])
        .filter((fact) => fact.status !== "VERIFIED" && fact.status !== "OPINION")
        .map((fact) => `${fact.status}: ${fact.claim}`)
        .join(" | ")}
SCENES (${scenes?.length ?? 0} total, first 40):
${sample}
SCRIPT SAMPLE:
${(script?.body ?? "").slice(0, 6000)}`,
      schemaName: "quality_control",
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["status", "findings"],
        properties: {
          status: {
            type: "string",
            enum: ["READY_TO_RENDER", "READY_FOR_CAPCUT", "NEEDS_ATTENTION"],
          },
          findings: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["area", "verdict", "note"],
              properties: {
                area: { type: "string" },
                verdict: { type: "string", enum: ["PASS", "WARN", "FAIL"] },
                note: { type: "string" },
              },
            },
          },
        },
      },
      effort: "medium",
      onProvider: (provider) => {
        usedProvider = provider;
      },
    });
    await saveCheckpoint(context, data.projectId, "quality_control", "latest", {
      output: out,
      provider: usedProvider ?? null,
    });
    await logUsage(
      context.supabase,
      context.userId,
      data.projectId,
      "quality_control",
      usedProvider,
    );
  }

  // Deterministic checks override optimistic model judgement. These run without extra API calls.
  const findings: Finding[] = [...(out.findings ?? [])];
  let forceAttention = hasBlockingEditorialFinding(out.findings ?? []);
  const addFailure = (area: string, note: string) => {
    findings.push({ area, verdict: "FAIL", note });
    forceAttention = true;
  };
  const addWarning = (area: string, note: string) => {
    if (!findings.some((finding) => finding.area === area && finding.note === note)) {
      findings.push({ area, verdict: "WARN", note });
    }
  };

  if (out.status === "NEEDS_ATTENTION" && !forceAttention) {
    addWarning(
      "Editorial review",
      "The review requested attention but identified no blocking finding; review the advisory notes.",
    );
  }

  if (!script?.body?.trim()) addFailure("Script completeness", "The script is empty.");
  if (!scenes?.length) addFailure("Storyboard completeness", "No storyboard scenes were saved.");
  const shortPackages = (((ctx.project.pipeline ?? {}) as any).shorts?.shorts ?? []) as any[];
  const expectedShortCount = getConfiguredShortCount(ctx.strategy.shortsPerMission);
  if (shortPackages.length !== expectedShortCount) {
    addFailure(
      "Short-form production",
      `Exactly ${expectedShortCount} short-form package(s) must be saved for this channel.`,
    );
  } else {
    shortPackages.forEach((short, index) => {
      if (
        !short?.script?.trim() ||
        !Array.isArray(short.scenes) ||
        short.scenes.length < 4 ||
        !short.title?.trim()
      ) {
        addFailure(
          "Short-form production",
          `Short ${index + 1} is missing a script, title, or at least four scene prompts.`,
        );
      }
    });
  }
  if (!meta?.description?.trim() || !meta?.selected_title?.trim()) {
    addFailure("YouTube metadata", "A selected title and description are required.");
  }
  if (!thumbnail) {
    addWarning(
      "Thumbnail promise",
      "No completed thumbnail concept is available to compare with the selected title; review promise accuracy before publishing.",
    );
  }
  if (!captions?.srt?.trim()) addFailure("Captions", "The SRT caption file is missing or empty.");
  if ((scenes ?? []).some((scene) => !String(scene.image_prompt ?? "").trim())) {
    addFailure("Image prompts", "At least one scene has no image prompt.");
  }

  const normalizeWords = (value: string) =>
    (value.toLocaleLowerCase().match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu) ?? []).join(" ");
  if (script?.body && scenes?.length) {
    const originalWords = normalizeWords(script.body);
    const storyboardWords = normalizeWords(scenes.map((scene) => scene.narration ?? "").join(" "));
    if (originalWords !== storyboardWords) {
      addFailure(
        "Narration coverage",
        "The storyboard narration does not match the script word-for-word. Regenerate the storyboard after reviewing the script.",
      );
    }
  }

  const seriousClaims = (facts ?? []).filter((fact) =>
    ["UNSUPPORTED", "SOURCE_NEEDED"].includes(fact.status),
  );
  if (seriousClaims.length) {
    addFailure(
      "Fact-check blockers",
      `${seriousClaims.length} claim(s) are unsupported or still require a source. Review them before publishing.`,
    );
  }
  const reviewClaims = (facts ?? []).filter((fact) => fact.status === "NEEDS_REVIEW");
  if (reviewClaims.length) {
    addWarning(
      "Fact-check review",
      `${reviewClaims.length} factual claim(s) still need independent source verification; they are not marked as verified.`,
    );
  }
  const result: QCOutput = {
    status: forceAttention ? "NEEDS_ATTENTION" : "READY_TO_RENDER",
    findings,
  };
  const { data: latestQC, error: qcReadError } = await context.supabase
    .from("quality_checks")
    .select("id")
    .eq("project_id", data.projectId)
    .eq("scope", "final")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (qcReadError)
    throw new Error(`Could not load the previous quality report: ${qcReadError.message}`);

  const qcWrite = latestQC
    ? await context.supabase
        .from("quality_checks")
        .update({ status: result.status, findings: result.findings })
        .eq("id", latestQC.id)
    : await context.supabase.from("quality_checks").insert({
        project_id: data.projectId,
        scope: "final",
        status: result.status,
        findings: result.findings,
      });
  if (qcWrite.error) throw new Error(`Could not save the quality report: ${qcWrite.error.message}`);

  const { error: policyReviewError } = await context.supabase
    .from("content_policy_reviews")
    .insert({
      project_id: data.projectId,
      user_id: context.userId,
      review_kind: "pre_publish",
      outcome: result.status === "NEEDS_ATTENTION" ? "needs_attention" : "ready",
      findings: result.findings,
    });
  if (policyReviewError) {
    throw new Error(
      `Could not save the content policy review history: ${policyReviewError.message}`,
    );
  }

  await markStage(context.supabase, ctx.project, "qc", result.status, context.lockToken);
  let projectUpdate = context.supabase
    .from("projects")
    .update({
      status:
        result.status === "READY_TO_RENDER" || result.status === "READY_FOR_CAPCUT"
          ? "ready"
          : "needs_attention",
      updated_at: new Date().toISOString(),
    })
    .eq("id", data.projectId);
  if (context.lockToken) projectUpdate = projectUpdate.eq("bg_lock_token", context.lockToken);
  const { error: projectUpdateError } = await projectUpdate;
  if (projectUpdateError)
    throw new Error(`Could not update project quality status: ${projectUpdateError.message}`);
  return result;
}
export const runQualityControl = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => ProjectInput.extend({ force: z.boolean().optional() }).parse(d))
  .middleware([requireSupabaseAuth])
  .handler(({ context, data }) =>
    runQualityControlCore({ context: context as unknown as CoreCtx, data }),
  );

/* ------------------------- RESUME: what is left ------------------------- */
export async function getResumeStateCore({ context, data }: { context: CoreCtx; data: any }) {
  const { data: project, error: projectError } = await context.supabase
    .from("projects")
    .select("pipeline")
    .eq("id", data.projectId)
    .maybeSingle();
  if (projectError) throw new Error(`Could not load project progress: ${projectError.message}`);
  if (!project) throw new Error("That project was not found.");
  const { data: script, error: scriptError } = await context.supabase
    .from("scripts")
    .select("outline,body")
    .eq("project_id", data.projectId)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (scriptError) throw new Error(`Could not load script progress: ${scriptError.message}`);
  const pipeline = (project.pipeline ?? {}) as Record<string, any>;
  const total = Array.isArray(script?.outline) ? (script!.outline as unknown[]).length : 0;
  const parts = pipeline["script_section_parts"];
  let sectionsDone = 0;
  if (parts && typeof parts === "object" && !Array.isArray(parts)) {
    while (
      sectionsDone < total &&
      typeof parts[String(sectionsDone)] === "string" &&
      parts[String(sectionsDone)].trim()
    ) {
      sectionsDone++;
    }
  } else {
    sectionsDone = Number(pipeline["script_sections"] ?? NaN);
    if (!Number.isFinite(sectionsDone)) {
      sectionsDone = script?.body ? String(script.body).split(/\n\n+/).filter(Boolean).length : 0;
    }
  }
  return { pipeline, sectionsTotal: total, sectionsDone: Math.min(sectionsDone, total) };
}
export const getResumeState = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => ProjectInput.parse(d))
  .middleware([requireSupabaseAuth])
  .handler(({ context, data }) =>
    getResumeStateCore({ context: context as unknown as CoreCtx, data }),
  );

/* ---------------------- TITLE IDEAS (before a project) ------------------- */
export async function suggestTitlesCore({ context, data }: { context: CoreCtx; data: any }) {
  const { data: channel, error: channelError } = await context.supabase
    .from("channels")
    .select("*")
    .eq("id", data.channelId)
    .maybeSingle();
  if (channelError) throw new Error(`Could not load the selected channel: ${channelError.message}`);
  if (!channel) throw new Error("Pick a channel first.");
  const ctx = {
    project: { instructions: null },
    channel,
    character: null,
    dna: (channel.dna ?? {}) as any,
    strategy: {},
  };
  let usedProvider: { name: string; model: string } | undefined;
  const out = await callJson<{ ideas: { title: string; angle: string; hook: string }[] }>({
    userId: context.userId,
    supabase: context.supabase,
    instructions: brand(ctx as any),
    input: `Suggest 8 original YouTube video title ideas built for high viewer retention${
      data.pillar ? ` in the "${data.pillar}" pillar` : ""
    }${data.seed?.trim() ? `, inspired by this rough idea: "${data.seed.trim()}"` : ""}.
Each title must be honest (no misleading clickbait), curiosity-driven, specific, under 70 characters, and promise a payoff the video can actually deliver. Mix angle types: curiosity, problem, transformation, mistake, system, emotional, list. For each give the angle type and a one-sentence opening hook that would keep viewers watching past the first 30 seconds.`,
    schemaName: "title_ideas",
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["ideas"],
      properties: {
        ideas: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["title", "angle", "hook"],
            properties: {
              title: { type: "string" },
              angle: { type: "string" },
              hook: { type: "string" },
            },
          },
        },
      },
    },
    onProvider: (provider) => {
      usedProvider = provider;
    },
  });
  await logUsage(context.supabase, context.userId, null, "title_ideas", usedProvider);
  const ideas = (out.ideas ?? [])
    .filter((i) => i && typeof i.title === "string" && i.title.trim())
    .slice(0, 10);
  if (!ideas.length) throw new Error("The AI didn't return any ideas. Try again.");
  return { ideas };
}
export const suggestTitles = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        channelId: z.string().uuid(),
        seed: z.string().max(500).optional(),
        pillar: z.string().max(80).nullable().optional(),
      })
      .parse(d),
  )
  .middleware([requireSupabaseAuth])
  .handler(({ context, data }) =>
    suggestTitlesCore({ context: context as unknown as CoreCtx, data }),
  );

/* ---------------------- AUTO-REPAIR & RECONCILIATION ------------------- */
export async function autoRepairProjectCore({
  context,
  data,
}: {
  context: CoreCtx;
  data: { projectId: string; repairAttempt?: number };
}): Promise<{
  success: boolean;
  fixedIssues: string[];
  repairedStages: string[];
  unresolvedIssues: string[];
  qualityStatus: string;
  message: string;
}> {
  const projectId = data.projectId;
  const fixedIssues: string[] = [];
  const repairedStages: string[] = [];
  const supabase = context.supabase;

  // 1. Fetch current project and verify ownership
  const { data: project, error: projectError } = await supabase
    .from("projects")
    .select("*")
    .eq("id", projectId)
    .eq("user_id", context.userId)
    .maybeSingle();

  if (projectError || !project) {
    throw new Error("Project not found in your account.");
  }

  const now = new Date();
  const lockedUntil = project.bg_locked_until ? new Date(project.bg_locked_until) : null;
  if (project.bg_status === "running" && (!lockedUntil || lockedUntil.getTime() > now.getTime())) {
    return {
      success: false,
      fixedIssues: [],
      repairedStages: [],
      unresolvedIssues: [
        "A production task is still running. Wait for it to finish before repairing this project.",
      ],
      qualityStatus: "NOT_CHECKED",
      message: "No changes were made because production is still running.",
    };
  }

  let pipeline = { ...((project.pipeline ?? {}) as Record<string, any>) };
  const { data: previousQc, error: previousQcError } = await supabase
    .from("quality_checks")
    .select("findings")
    .eq("project_id", projectId)
    .eq("scope", "final")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (previousQcError) {
    throw new Error(`Could not load the previous quality report: ${previousQcError.message}`);
  }
  const previousFindings = (Array.isArray(previousQc?.findings) ? previousQc.findings : []).filter(
    (finding): finding is { area: string; verdict: string; note: string } =>
      typeof finding === "object" &&
      finding !== null &&
      !Array.isArray(finding) &&
      typeof finding["area"] === "string" &&
      typeof finding["verdict"] === "string" &&
      typeof finding["note"] === "string",
  );
  const needsRefresh = (...areas: string[]) =>
    previousFindings.some(
      (finding) =>
        finding.verdict !== "PASS" &&
        areas.some((area) => finding.area.toLowerCase().includes(area)),
    );
  const repairNotesFor = (...areas: string[]) =>
    previousFindings
      .filter(
        (finding) =>
          finding.verdict !== "PASS" &&
          areas.some((area) => finding.area.toLowerCase().includes(area)),
      )
      .map((finding) => `${finding.verdict}: ${finding.area} — ${finding.note}`);

  // 2. Clear stale job state only after confirming the project has no live worker.
  if (project.bg_lock_token || project.bg_status === "failed" || project.bg_error) {
    const { error: lockResetError } = await supabase
      .from("projects")
      .update({
        bg_status: "idle",
        bg_locked_until: null,
        bg_lock_token: null,
        bg_error: null,
        bg_attempts: 0,
        updated_at: new Date().toISOString(),
      })
      .eq("id", projectId)
      .eq("user_id", context.userId);
    if (lockResetError) {
      throw new Error(`Could not clear stale background state: ${lockResetError.message}`);
    }
    fixedIssues.push("Cleared stale background job locks and reset error counters");
  }

  // Clear pipeline level error flags if any
  if (pipeline["error"] || pipeline["failed_step"] || pipeline["last_error"]) {
    delete pipeline["error"];
    delete pipeline["failed_step"];
    delete pipeline["last_error"];
    fixedIssues.push("Cleared failed step error flags from pipeline state");
  }

  // Clear stuck or invalid voiceover background task
  if (pipeline["background_task"]) {
    delete pipeline["background_task"];
    fixedIssues.push("Reset stuck background voiceover task queue");
  }

  // 3. Foundation / Research check
  const { data: research, error: researchError } = await supabase
    .from("research")
    .select("id,findings")
    .eq("project_id", projectId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (researchError)
    throw new Error(`Could not load research during repair: ${researchError.message}`);

  if (research && (!pipeline["foundation"] || pipeline["foundation"] !== "done")) {
    pipeline["foundation"] = "done";
    repairedStages.push("foundation");
    fixedIssues.push("Reconciled research & outline stage with database records");
  }

  // 4. Script check and auto-assembly
  const { data: scriptRow, error: scriptRowError } = await supabase
    .from("scripts")
    .select("id,body,word_count,version")
    .eq("project_id", projectId)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (scriptRowError)
    throw new Error(`Could not load the project script: ${scriptRowError.message}`);

  const scriptParts = (pipeline["script_section_parts"] ?? {}) as Record<string, string>;
  const partKeys = Object.keys(scriptParts).sort((a, b) => Number(a) - Number(b));

  if ((!scriptRow || !scriptRow.body?.trim()) && partKeys.length > 0) {
    const assembledBody = partKeys
      .map((k) => scriptParts[k]?.trim())
      .filter(Boolean)
      .join("\n\n");
    const wordCount = assembledBody.split(/\s+/).filter(Boolean).length;

    if (scriptRow) {
      const { error: scriptWriteError } = await supabase
        .from("scripts")
        .update({
          body: assembledBody,
          word_count: wordCount,
          updated_at: new Date().toISOString(),
        })
        .eq("id", scriptRow.id);
      if (scriptWriteError)
        throw new Error(`Could not restore the project script: ${scriptWriteError.message}`);
    } else {
      const { error: scriptWriteError } = await supabase.from("scripts").insert({
        project_id: projectId,
        version: 1,
        body: assembledBody,
        word_count: wordCount,
      });
      if (scriptWriteError)
        throw new Error(`Could not restore the project script: ${scriptWriteError.message}`);
    }
    pipeline["script"] = "done";
    pipeline["script_sections"] = partKeys.length;
    repairedStages.push("script");
    fixedIssues.push(
      `Reconstructed script body from ${partKeys.length} section drafts (${wordCount} words)`,
    );
  } else if (scriptRow?.body?.trim()) {
    if (!pipeline["script"] || pipeline["script"] !== "done") {
      pipeline["script"] = "done";
      repairedStages.push("script");
      fixedIssues.push("Synchronized completed script stage with database");
    }
    const realWords = scriptRow.body.split(/\s+/).filter(Boolean).length;
    if (scriptRow.word_count !== realWords) {
      const { error: wordCountError } = await supabase
        .from("scripts")
        .update({ word_count: realWords })
        .eq("id", scriptRow.id);
      if (wordCountError)
        throw new Error(`Could not repair the script word count: ${wordCountError.message}`);
      fixedIssues.push(`Recalculated script word count (${realWords} words)`);
    }
  }

  // 5. Fact checks check
  const { data: factChecks, error: factChecksError } = await supabase
    .from("fact_checks")
    .select("id")
    .eq("project_id", projectId);
  if (factChecksError) throw new Error(`Could not load fact checks: ${factChecksError.message}`);

  if (factChecks && factChecks.length > 0 && !pipeline["fact_check"]) {
    pipeline["fact_check"] = "done";
    repairedStages.push("fact_check");
    fixedIssues.push(`Synchronized ${factChecks.length} fact checks with pipeline status`);
  }

  // 6. Storyboard / Scenes check, renumbering & continuous timestamp repair
  const { data: scenes, error: scenesError } = await supabase
    .from("scenes")
    .select(
      "id,scene_number,narration,duration_seconds,start_seconds,end_seconds,camera,image_prompt",
    )
    .eq("project_id", projectId)
    .order("scene_number");
  if (scenesError) throw new Error(`Could not load storyboard scenes: ${scenesError.message}`);

  if (scenes && scenes.length > 0) {
    let cursor = 0;
    let timingRepairedCount = 0;

    for (let i = 0; i < scenes.length; i++) {
      const scene = scenes[i]!;
      const expectedNumber = i + 1;
      const words = (scene.narration ?? "").split(/\s+/).filter(Boolean).length;
      let dur = Number(scene.duration_seconds);
      if (!Number.isFinite(dur) || dur < 1.5) {
        dur = Math.max(2, Math.round((words / WORDS_PER_SECOND) * 10) / 10);
      }
      const start = Math.round(cursor * 100) / 100;
      const end = Math.round((start + dur) * 100) / 100;
      cursor = end;

      const needsUpdate =
        scene.scene_number !== expectedNumber ||
        scene.start_seconds !== start ||
        scene.end_seconds !== end ||
        scene.duration_seconds !== dur ||
        !scene.image_prompt;

      if (needsUpdate) {
        timingRepairedCount++;
        const { error: sceneUpdateError } = await supabase
          .from("scenes")
          .update({
            scene_number: expectedNumber,
            start_seconds: start,
            end_seconds: end,
            duration_seconds: dur,
            camera: scene.camera || "zoom_in",
            image_prompt: scene.image_prompt || scene.narration || `Scene ${expectedNumber}`,
          })
          .eq("id", scene.id);
        if (sceneUpdateError) {
          throw new Error(
            `Could not repair storyboard scene ${expectedNumber}: ${sceneUpdateError.message}`,
          );
        }
      }
    }

    if (timingRepairedCount > 0) {
      fixedIssues.push(
        `Renumbered and repaired continuous timing alignment across ${scenes.length} scenes`,
      );
    }

    if (!pipeline["storyboard"] || pipeline["storyboard"] !== "done") {
      pipeline["storyboard"] = "done";
      delete pipeline["storyboard_next"];
      delete pipeline["storyboard_started"];
      repairedStages.push("storyboard");
      fixedIssues.push("Synchronized storyboard completion status");
    }
  }

  // 7. Captions check and auto-generation if missing
  const { data: captionsRow, error: captionsError } = await supabase
    .from("captions")
    .select("id,srt")
    .eq("project_id", projectId)
    .maybeSingle();
  if (captionsError) throw new Error(`Could not load captions: ${captionsError.message}`);

  if ((!captionsRow || !captionsRow.srt?.trim()) && scenes && scenes.length > 0) {
    const { data: updatedScenes } = await supabase
      .from("scenes")
      .select("scene_number,narration,start_seconds,end_seconds")
      .eq("project_id", projectId)
      .order("scene_number");

    if (updatedScenes && updatedScenes.length > 0) {
      const formatTime = (sec: number) => {
        const totalMs = Math.round(sec * 1000);
        const hours = Math.floor(totalMs / 3600000);
        const minutes = Math.floor((totalMs % 3600000) / 60000);
        const seconds = Math.floor((totalMs % 60000) / 1000);
        const ms = totalMs % 1000;
        return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
      };

      const srtBlocks = updatedScenes.map((s) => {
        return `${s.scene_number}\n${formatTime(s.start_seconds ?? 0)} --> ${formatTime(s.end_seconds ?? 5)}\n${s.narration ?? ""}`;
      });

      const srtContent = srtBlocks.join("\n\n");
      if (captionsRow) {
        const { error: captionUpdateError } = await supabase
          .from("captions")
          .update({ srt: srtContent, updated_at: new Date().toISOString() })
          .eq("id", captionsRow.id);
        if (captionUpdateError) {
          throw new Error(`Could not repair captions: ${captionUpdateError.message}`);
        }
      } else {
        const { error: captionInsertError } = await supabase.from("captions").insert({
          project_id: projectId,
          srt: srtContent,
        });
        if (captionInsertError) {
          throw new Error(`Could not repair captions: ${captionInsertError.message}`);
        }
      }
      pipeline["captions"] = "done";
      repairedStages.push("captions");
      fixedIssues.push("Generated synchronized SRT subtitle file from storyboard narrations");
    }
  } else if (captionsRow?.srt?.trim() && !pipeline["captions"]) {
    pipeline["captions"] = "done";
    repairedStages.push("captions");
    fixedIssues.push("Synchronized captions stage status with database");
  }

  // 8. YouTube metadata check
  const { data: metadataRow, error: metadataError } = await supabase
    .from("metadata")
    .select("id,selected_title,description")
    .eq("project_id", projectId)
    .maybeSingle();
  if (metadataError) throw new Error(`Could not load YouTube metadata: ${metadataError.message}`);

  if (
    (metadataRow?.selected_title?.trim() || metadataRow?.description?.trim()) &&
    !pipeline["metadata"]
  ) {
    pipeline["metadata"] = "done";
    repairedStages.push("metadata");
    fixedIssues.push("Synchronized YouTube metadata stage status");
  }

  // 9. Shorts check
  const { data: shortsCheckpoint, error: shortsCheckpointError } = await supabase
    .from("production_checkpoints")
    .select("checkpoint_key, payload")
    .eq("project_id", projectId)
    .eq("stage", "shorts")
    .maybeSingle();
  if (shortsCheckpointError) {
    throw new Error(`Could not load the short-form checkpoint: ${shortsCheckpointError.message}`);
  }

  const hasShortsInPipeline = Boolean(
    Array.isArray(pipeline["shorts"]?.["shorts"]) && pipeline["shorts"]["shorts"].length > 0,
  );
  if (shortsCheckpoint?.payload || hasShortsInPipeline) {
    if (!pipeline["shorts"] || pipeline["shorts"] === "NEEDS_ATTENTION") {
      pipeline["shorts"] = "done";
      repairedStages.push("shorts");
      fixedIssues.push("Synchronized short-form video packages status");
    }
  }

  let { data: latestScriptForRepair, error: latestScriptForRepairError } = await supabase
    .from("scripts")
    .select("id,body")
    .eq("project_id", projectId)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (latestScriptForRepairError) {
    throw new Error(`Could not load the latest script: ${latestScriptForRepairError.message}`);
  }

  const isStandaloneShort = pipeline["type"] === "standalone_short";
  let scriptRewriteLimitIssue = "";
  if (!isStandaloneShort && latestScriptForRepair?.body?.trim()) {
    await runFactCheckCore({ context, data: { projectId, force: true } });
    pipeline["fact_check"] = "done";
    const { data: currentFacts, error: currentFactsError } = await supabase
      .from("fact_checks")
      .select("claim,status")
      .eq("project_id", projectId);
    if (currentFactsError) {
      throw new Error(`Could not load refreshed fact-check findings: ${currentFactsError.message}`);
    }
    const unresolvedClaims = (currentFacts ?? []).filter((fact) =>
      ["NEEDS_REVIEW", "UNSUPPORTED", "SOURCE_NEEDED"].includes(fact.status),
    );
    const scriptFindings = previousFindings.filter(
      (finding) =>
        finding.verdict !== "PASS" &&
        [
          "script",
          "pacing",
          "topic relevance",
          "originality",
          "audience fit",
          "fact",
          "claim",
          "advertiser",
          "suitability",
          "monetization",
          "sensitive",
          "profanity",
          "dangerous",
          "violence",
          "sexual",
          "hate",
          "satisfying",
          "payoff",
          "filler",
        ].some((area) => finding.area.toLowerCase().includes(area)),
    );
    if (
      (unresolvedClaims.length || scriptFindings.length) &&
      latestScriptForRepair.body.length > 30_000
    ) {
      scriptRewriteLimitIssue =
        "The script is too long for a safe automatic content rewrite; review its quality findings manually.";
    } else if (unresolvedClaims.length || scriptFindings.length) {
      let repairProvider: { name: string; model: string } | undefined;
      const repaired = await callJson<{ script: string }>({
        userId: context.userId,
        supabase,
        instructions:
          "You are repairing an original YouTube narration script. Directly fix every listed script, audience-satisfaction, originality, and advertiser-consciousness issue. Remove unsupported externally verifiable claims instead of merely making them sound certain; this environment has no live source retrieval. Do not claim verification, add facts, invent statistics, add quotations, or fabricate citations. Keep advice and subjective opinions clearly framed as opinions. Avoid gratuitous graphic violence, explicit sexual material, hateful slurs, dangerous challenges, drug glorification, and profanity. Keep the content useful, coherent, original, and satisfying, with a clear payoff and no filler. Preserve the script's core purpose. Return only the revised complete narration text in the required JSON field.",
        input: `Claims to remove or qualify:\n${
          unresolvedClaims
            .slice(0, 15)
            .map((fact) => `- ${fact.status}: ${fact.claim}`)
            .join("\n") || "None"
        }\n\nScript-specific quality issues to address:\n${
          scriptFindings
            .slice(0, 10)
            .map((finding) => `- ${finding.area}: ${finding.note}`)
            .join("\n") || "None"
        }\n\nCurrent script:\n${latestScriptForRepair.body}`,
        schemaName: "auto_repair_script",
        schema: {
          type: "object",
          additionalProperties: false,
          required: ["script"],
          properties: {
            script: { type: "string", minLength: 100, maxLength: 200000 },
          },
        },
        effort: "medium",
        onProvider: (provider) => {
          repairProvider = provider;
        },
      });
      const revisedScript = repaired.script.trim();
      if (revisedScript && revisedScript !== latestScriptForRepair.body) {
        const { data: updateResult, error: scriptUpdateError } = await supabase.rpc(
          "update_script_and_invalidate",
          { _script_id: latestScriptForRepair.id, _body: revisedScript },
        );
        if (scriptUpdateError) {
          throw new Error(`Could not save the repaired script: ${scriptUpdateError.message}`);
        }
        const updateResultObject =
          updateResult && typeof updateResult === "object" && !Array.isArray(updateResult)
            ? updateResult
            : null;
        if (updateResultObject?.["changed"] === true) {
          const { error: shortsCheckpointDeleteError } = await supabase
            .from("production_checkpoints")
            .delete()
            .eq("project_id", projectId)
            .eq("stage", "shorts");
          if (shortsCheckpointDeleteError) {
            throw new Error(
              `The script was updated, but old short-form outputs could not be invalidated: ${shortsCheckpointDeleteError.message}`,
            );
          }
          const { data: resetProject, error: resetProjectError } = await supabase
            .from("projects")
            .select("pipeline")
            .eq("id", projectId)
            .eq("user_id", context.userId)
            .maybeSingle();
          if (resetProjectError || !resetProject) {
            throw new Error(
              "The script was updated, but repaired production state could not be reloaded.",
            );
          }
          pipeline = { ...((resetProject.pipeline ?? {}) as Record<string, any>) };
          for (const stage of [
            "fact_check",
            "storyboard",
            "storyboard_started",
            "storyboard_next",
            "metadata",
            "captions",
            "qc",
            "shorts",
          ]) {
            delete pipeline[stage];
          }
          pipeline["script"] = "done";
          pipeline["storyboard_started"] = false;
          pipeline["storyboard_next"] = 0;
          latestScriptForRepair = { ...latestScriptForRepair, body: revisedScript };
          repairedStages.push("fact_check", "storyboard", "metadata", "shorts", "captions");
          fixedIssues.push(
            "Applied a script revision targeting flagged issues and invalidated dependent outputs",
          );
          await logUsage(supabase, context.userId, projectId, "auto_repair_script", repairProvider);
        }
      }
    }
  }

  if (isStandaloneShort) {
    if (
      !scenes?.length ||
      needsRefresh(
        "storyboard",
        "scene",
        "image prompt",
        "visual",
        "character",
        "camera",
        "emotion",
        "watermark",
        "narration coverage",
      )
    ) {
      pipeline["short_storyboard"] = undefined;
      pipeline["short_metadata"] = undefined;
      pipeline["short_captions"] = undefined;
      pipeline["short_qc"] = undefined;
      repairedStages.push("short_storyboard");
    }
    if (
      needsRefresh(
        "script",
        "pacing",
        "originality",
        "audience fit",
        "advertiser",
        "suitability",
        "monetization",
        "sensitive",
        "filler",
      )
    ) {
      pipeline["short_script"] = undefined;
      pipeline["short_storyboard"] = undefined;
      pipeline["short_metadata"] = undefined;
      pipeline["short_captions"] = undefined;
      pipeline["short_qc"] = undefined;
      repairedStages.push("short_script", "short_storyboard");
    }
    if (
      !metadataRow?.selected_title?.trim() ||
      needsRefresh("metadata", "title", "description", "tag", "hashtag", "packaging")
    ) {
      pipeline["short_metadata"] = undefined;
      pipeline["short_qc"] = undefined;
      repairedStages.push("short_metadata");
    }
    if (!captionsRow?.srt?.trim() || needsRefresh("captions", "subtitle")) {
      pipeline["short_captions"] = undefined;
      pipeline["short_qc"] = undefined;
      repairedStages.push("short_captions");
    }
  } else {
    if (
      latestScriptForRepair?.body?.trim() &&
      (repairedStages.includes("storyboard") ||
        !scenes?.length ||
        needsRefresh(
          "storyboard",
          "scene",
          "narration coverage",
          "image prompt",
          "visual",
          "character",
          "camera",
          "emotion",
          "watermark",
        ))
    ) {
      const { error: checkpointDeleteError } = await supabase
        .from("production_checkpoints")
        .delete()
        .eq("project_id", projectId)
        .eq("stage", "storyboard");
      if (checkpointDeleteError) {
        throw new Error(`Could not clear storyboard checkpoints: ${checkpointDeleteError.message}`);
      }
      pipeline["storyboard"] = undefined;
      pipeline["storyboard_started"] = false;
      pipeline["storyboard_next"] = 0;
      pipeline["metadata"] = undefined;
      pipeline["captions"] = undefined;
      pipeline["qc"] = undefined;
      repairedStages.push("storyboard");
    }
    if (
      !metadataRow?.selected_title?.trim() ||
      !metadataRow.description?.trim() ||
      repairedStages.includes("metadata") ||
      needsRefresh(
        "metadata",
        "title",
        "description",
        "tag",
        "hashtag",
        "chapter",
        "pinned",
        "packaging",
      )
    ) {
      pipeline["metadata"] = undefined;
      pipeline["qc"] = undefined;
      repairedStages.push("metadata");
    }
    if (
      !hasShortsInPipeline ||
      repairedStages.includes("shorts") ||
      needsRefresh("short-form", "shorts", "short")
    ) {
      pipeline["shorts"] = undefined;
      pipeline["qc"] = undefined;
      repairedStages.push("shorts");
    }
    if (
      !captionsRow?.srt?.trim() ||
      repairedStages.includes("captions") ||
      needsRefresh("captions", "subtitle")
    ) {
      pipeline["captions"] = undefined;
      pipeline["qc"] = undefined;
      repairedStages.push("captions");
    }
  }

  // Save reconciled state before running fresh verification.
  const { error: pipelineSaveError } = await supabase
    .from("projects")
    .update({
      pipeline,
      updated_at: new Date().toISOString(),
    })
    .eq("id", projectId)
    .eq("user_id", context.userId);
  if (pipelineSaveError) {
    throw new Error(`Could not save repaired production state: ${pipelineSaveError.message}`);
  }

  if (isStandaloneShort) {
    const {
      runStandaloneShortScriptCore,
      runStandaloneShortStoryboardCore,
      runStandaloneShortMetadataCore,
      runStandaloneShortCaptionsCore,
    } = await import("@/lib/standalone-shorts.server");
    if (repairedStages.includes("short_script")) {
      await runStandaloneShortScriptCore({
        context,
        data: {
          projectId,
          force: true,
          repairInstructions: repairNotesFor(
            "script",
            "pacing",
            "originality",
            "audience fit",
            "advertiser",
            "suitability",
            "monetization",
            "sensitive",
            "filler",
          ),
        },
      });
      fixedIssues.push("Regenerated standalone short script to address pacing");
    }
    if (repairedStages.includes("short_storyboard")) {
      await runStandaloneShortStoryboardCore({
        context,
        data: {
          projectId,
          force: true,
          repairInstructions: repairNotesFor(
            "storyboard",
            "scene",
            "image prompt",
            "visual",
            "character",
            "camera",
            "emotion",
            "watermark",
          ),
        },
      });
      fixedIssues.push("Regenerated standalone short storyboard");
      await runStandaloneShortMetadataCore({
        context,
        data: {
          projectId,
          force: true,
          repairInstructions: repairNotesFor(
            "metadata",
            "title",
            "description",
            "tag",
            "hashtag",
            "packaging",
          ),
        },
      });
      fixedIssues.push("Regenerated standalone short metadata");
      await runStandaloneShortCaptionsCore({ context, data: { projectId } });
      fixedIssues.push("Rebuilt synchronized captions");
    } else {
      if (repairedStages.includes("short_metadata")) {
        await runStandaloneShortMetadataCore({
          context,
          data: {
            projectId,
            force: true,
            repairInstructions: repairNotesFor(
              "metadata",
              "title",
              "description",
              "tag",
              "hashtag",
              "packaging",
            ),
          },
        });
        fixedIssues.push("Regenerated standalone short metadata");
      }
      if (repairedStages.includes("short_captions")) {
        await runStandaloneShortCaptionsCore({ context, data: { projectId } });
        fixedIssues.push("Rebuilt synchronized captions");
      }
    }
  } else {
    if (repairedStages.includes("storyboard") && latestScriptForRepair?.body?.trim()) {
      const plan = await getStoryboardPlanCore({ context, data: { projectId } });
      await patchPipeline(supabase, projectId, { storyboard_started: false, storyboard_next: 0 });
      for (let chunk = 0; chunk < plan.chunks; chunk++) {
        await runStoryboardChunkCore({
          context,
          data: {
            projectId,
            chunk,
            repairInstructions: repairNotesFor(
              "storyboard",
              "scene",
              "narration coverage",
              "image prompt",
              "visual",
              "character",
              "camera",
              "emotion",
              "watermark",
            ),
          },
        });
      }
      fixedIssues.push("Regenerated storyboard scenes and narration alignment");
    }
    if (repairedStages.includes("metadata") && latestScriptForRepair?.body?.trim()) {
      await runMetadataCore({
        context,
        data: {
          projectId,
          force: true,
          repairInstructions: repairNotesFor(
            "metadata",
            "title",
            "description",
            "tag",
            "hashtag",
            "chapter",
            "pinned",
            "packaging",
          ),
        },
      });
      fixedIssues.push("Regenerated YouTube metadata");
    }
    if (repairedStages.includes("shorts") && latestScriptForRepair?.body?.trim()) {
      await runShortsCore({
        context,
        data: {
          projectId,
          force: true,
          repairInstructions: repairNotesFor("short", "short-form", "shorts"),
        },
      });
      fixedIssues.push("Regenerated short-form packages");
    }
    if (repairedStages.includes("captions") && latestScriptForRepair?.body?.trim()) {
      await buildCaptionsCore({ context, data: { projectId } });
      fixedIssues.push("Rebuilt synchronized captions");
    }
  }

  let verification: {
    status: string;
    findings: { area: string; verdict: string; note: string }[];
  };
  if (isStandaloneShort) {
    const { runStandaloneShortQCCore } = await import("@/lib/standalone-shorts.server");
    verification = await runStandaloneShortQCCore({ context, data: { projectId } });
  } else {
    const { data: latestScript, error: latestScriptError } = await supabase
      .from("scripts")
      .select("body")
      .eq("project_id", projectId)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (latestScriptError) {
      throw new Error(`Could not load the script for verification: ${latestScriptError.message}`);
    }
    if (latestScript?.body?.trim()) {
      await runFactCheckCore({ context, data: { projectId, force: true } });
    }
    verification = await runQualityControlCore({
      context,
      data: { projectId, force: true },
    });
  }

  const unresolvedIssues = verification.findings
    .filter((finding) => finding.verdict !== "PASS")
    .map((finding) => `${finding.verdict}: ${finding.area} — ${finding.note}`);
  if (
    verification.status !== "READY_TO_RENDER" &&
    verification.status !== "READY_FOR_CAPCUT" &&
    unresolvedIssues.length === 0
  ) {
    unresolvedIssues.push(
      `The quality check returned ${verification.status} without actionable findings. Review the report and retry verification.`,
    );
  }
  if (scriptRewriteLimitIssue) unresolvedIssues.push(scriptRewriteLimitIssue);
  const success =
    (verification.status === "READY_TO_RENDER" || verification.status === "READY_FOR_CAPCUT") &&
    unresolvedIssues.length === 0;
  if (!success && (data.repairAttempt ?? 0) < 1 && unresolvedIssues.length > 0) {
    const retry = await autoRepairProjectCore({
      context,
      data: { projectId, repairAttempt: (data.repairAttempt ?? 0) + 1 },
    });
    const allFixedIssues = [...new Set([...fixedIssues, ...retry.fixedIssues])];
    return {
      ...retry,
      fixedIssues: allFixedIssues,
      repairedStages: [...new Set([...repairedStages, ...retry.repairedStages])],
      message: retry.success
        ? `A second targeted repair pass addressed the remaining findings. ${allFixedIssues.length} repair(s) applied and fresh verification passed.`
        : retry.message,
    };
  }
  const message = success
    ? `Repair completed and fresh quality verification passed. ${fixedIssues.length} repair(s) applied.`
    : `Repair completed, but verification still found ${unresolvedIssues.length} issue(s). Review them before publishing.`;

  return {
    success,
    fixedIssues,
    repairedStages,
    unresolvedIssues,
    qualityStatus: verification.status,
    message,
  };
}

export const autoRepairProject = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => ProjectInput.parse(d))
  .middleware([requireSupabaseAuth])
  .handler(({ context, data }) =>
    autoRepairProjectCore({ context: context as unknown as CoreCtx, data }),
  );
