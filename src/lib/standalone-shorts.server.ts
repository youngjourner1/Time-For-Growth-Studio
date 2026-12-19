import type { CoreCtx } from "./pipeline.functions";
import {
  loadContext,
  visualBrand,
  brand,
  markStage,
  logUsage,
  loadCheckpoint,
  saveCheckpoint,
  formatRepairInstructions,
} from "./pipeline.functions";
import { callJson } from "./ai.server";
import { hasBlockingEditorialFinding } from "./growth/quality-policy";

export type StandaloneShortHookOutput = {
  title: string;
  angle: string;
  hook: string;
  retention_loop: string;
  target_duration_seconds: number;
};

export type StandaloneShortScriptOutput = {
  hook: string;
  body: string;
  outline: { segment: string; duration_seconds: number; purpose: string }[];
  word_count: number;
  call_to_action: string;
};

export type StandaloneShortScene = {
  scene_number: number;
  duration_seconds: number;
  narration: string;
  image_prompt: string;
  negative_prompt: string;
  camera_motion: string;
  emotion: string;
};

export type StandaloneShortStoryboardOutput = {
  scenes: StandaloneShortScene[];
  total_duration_seconds: number;
};

export type StandaloneShortMetadataOutput = {
  selected_title: string;
  title_candidates: string[];
  description: string;
  tags: string[];
  hashtags: string[];
  pinned_comment: string;
};

/* ------------------- STAGE 1: VIRAL HOOK & ANGLE ------------------- */
export async function runStandaloneShortHookCore({
  context,
  data,
}: {
  context: CoreCtx;
  data: { projectId: string; force?: boolean; repairInstructions?: string[] };
}) {
  const ctx = await loadContext(context.supabase as any, data.projectId);
  let usedProvider: { name: string; model: string } | undefined;

  const cached = data.force
    ? null
    : await loadCheckpoint(context.supabase, data.projectId, "short_hook", "latest");
  let out = cached?.output as StandaloneShortHookOutput | undefined;

  if (!out) {
    out = await callJson<StandaloneShortHookOutput>({
      userId: context.userId,
      supabase: context.supabase,
      instructions: `${brand(ctx)} You are a master viral short-form director specializing in YouTube Shorts, Instagram Reels, and TikTok. Your goal is maximum viewer retention (over 100% completion rate).`,
      input: `Create a high-retention 60-second vertical short video strategy based on this topic: "${ctx.project.topic}".
Channel Niche: ${ctx.channel?.niche ?? "Self-improvement"}
Content Pillar: ${ctx.project.content_pillar ?? "Mindset"}

Requirements:
- title: Punchy, curiosity-inducing, under 50 characters.
- angle: The contrarian or psychological hook angle (e.g., "The mistake 99% of people make", "Why working harder is keeping you broke").
- hook: The first 3-second spoken sentence. Must instantly stop the scroll, address a visceral feeling or curiosity, and promise an immediate payoff.
- retention_loop: The open question or suspense mechanism that keeps them glued through the final second.
- target_duration_seconds: Integer between 45 and 55.
Do not invent fake statistics or pseudo-science.`,
      schemaName: "standalone_short_hook",
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["title", "angle", "hook", "retention_loop", "target_duration_seconds"],
        properties: {
          title: { type: "string", minLength: 3, maxLength: 80 },
          angle: { type: "string", minLength: 5 },
          hook: { type: "string", minLength: 10 },
          retention_loop: { type: "string", minLength: 10 },
          target_duration_seconds: { type: "integer", minimum: 35, maximum: 60 },
        },
      },
      effort: "medium",
      onProvider: (provider) => {
        usedProvider = provider;
      },
    });

    await saveCheckpoint(context, data.projectId, "short_hook", "latest", {
      output: out,
      provider: usedProvider ?? null,
    });
    await logUsage(context.supabase, context.userId, data.projectId, "short_hook", usedProvider);
  }

  // Update project title if still the raw prompt
  if (out.title?.trim()) {
    await context.supabase
      .from("projects")
      .update({ title: out.title.trim(), updated_at: new Date().toISOString() })
      .eq("id", data.projectId);
  }

  await markStage(context.supabase, ctx.project, "short_hook", out, context.lockToken);
  return out;
}

/* ------------------- STAGE 2: 60S VERTICAL SCRIPT ------------------- */
export async function runStandaloneShortScriptCore({
  context,
  data,
}: {
  context: CoreCtx;
  data: { projectId: string; force?: boolean; repairInstructions?: string[] };
}) {
  const ctx = await loadContext(context.supabase as any, data.projectId);
  const hookData = ((ctx.project.pipeline ?? {}) as any).short_hook as
    StandaloneShortHookOutput | undefined;

  let usedProvider: { name: string; model: string } | undefined;
  const cached = data.force
    ? null
    : await loadCheckpoint(context.supabase, data.projectId, "short_script", "latest");
  let out = cached?.output as StandaloneShortScriptOutput | undefined;

  if (!out) {
    out = await callJson<StandaloneShortScriptOutput>({
      userId: context.userId,
      supabase: context.supabase,
      instructions: `${brand(ctx)} You are an elite short-form scriptwriter. You write spoken, conversational, ultra-engaging scripts for YouTube Shorts and TikTok. Spoken rate is ~2.4 words/sec. A 50-second video requires 110-135 words. Every word must earn its place.${formatRepairInstructions(data.repairInstructions)}`,
      input: `Write the complete voiceover script for a 45-55 second vertical short.
Topic: "${ctx.project.topic}"
Hook Angle: ${hookData?.angle ?? "Curiosity-driven psychological shift"}
Opening Hook: ${hookData?.hook ?? "Stop doing this if you want real results."}

Script Structure (exactly 5 outline segments):
1. HOOK (0-3s, ~8 words): Deliver the explosive opening hook.
2. THE TRAP / PAIN (3-15s, ~28 words): The relatable struggle the viewer currently faces.
3. THE SHIFT (15-35s, ~48 words): The core principle, mechanism, or truth that solves it.
4. THE ACTION (35-48s, ~30 words): The exact tangible micro-step to do today.
5. THE LOOP / CTA (48-55s, ~12 words): A natural parting thought or loop question to replay the video.

Requirements:
- body: The entire spoken voiceover joined together naturally. No stage directions, no narrator tags, no bracketed text.
- Total word count must be between 110 and 145 words.
- Natural, punchy, spoken cadence with strong emotional resonance.`,
      schemaName: "standalone_short_script",
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["hook", "body", "outline", "word_count", "call_to_action"],
        properties: {
          hook: { type: "string" },
          body: { type: "string", minLength: 80 },
          outline: {
            type: "array",
            minItems: 5,
            maxItems: 5,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["segment", "duration_seconds", "purpose"],
              properties: {
                segment: { type: "string" },
                duration_seconds: { type: "integer" },
                purpose: { type: "string" },
              },
            },
          },
          word_count: { type: "integer" },
          call_to_action: { type: "string" },
        },
      },
      effort: "medium",
      onProvider: (provider) => {
        usedProvider = provider;
      },
    });

    const words = out.body.trim().split(/\s+/).length;
    out.word_count = words;

    await saveCheckpoint(context, data.projectId, "short_script", "latest", {
      output: out,
      provider: usedProvider ?? null,
    });
    await logUsage(context.supabase, context.userId, data.projectId, "short_script", usedProvider);
  }

  // Save into the scripts table so the existing Script editor and export pack can read it!
  const { data: existingScript } = await context.supabase
    .from("scripts")
    .select("id")
    .eq("project_id", data.projectId)
    .maybeSingle();

  if (existingScript) {
    await context.supabase
      .from("scripts")
      .update({
        body: out.body,
        outline: out.outline as any,
        word_count: out.word_count,
        updated_at: new Date().toISOString(),
      })
      .eq("id", existingScript.id);
  } else {
    await context.supabase.from("scripts").insert({
      project_id: data.projectId,
      body: out.body,
      outline: out.outline as any,
      word_count: out.word_count,
      version: 1,
    });
  }

  await markStage(context.supabase, ctx.project, "short_script", "done", context.lockToken);
  return out;
}

/* ------------------- STAGE 3: 9:16 VERTICAL STORYBOARD ------------------- */
export async function runStandaloneShortStoryboardCore({
  context,
  data,
}: {
  context: CoreCtx;
  data: { projectId: string; force?: boolean; repairInstructions?: string[] };
}) {
  const ctx = await loadContext(context.supabase as any, data.projectId);
  const { data: scriptRow } = await context.supabase
    .from("scripts")
    .select("body")
    .eq("project_id", data.projectId)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();

  const scriptText = scriptRow?.body?.trim() || ctx.project.topic;

  let usedProvider: { name: string; model: string } | undefined;
  const cached = data.force
    ? null
    : await loadCheckpoint(context.supabase, data.projectId, "short_storyboard", "latest");
  let out = cached?.output as StandaloneShortStoryboardOutput | undefined;

  if (!out) {
    out = await callJson<StandaloneShortStoryboardOutput>({
      userId: context.userId,
      supabase: context.supabase,
      instructions: `${visualBrand(ctx)} You are a world-class vertical storyboard artist and visual director. You create 9:16 aspect ratio vertical image prompts for AI image generators (such as Google Flow or DALL-E) that maintain character identity, high visual contrast, and cinematic motion.${formatRepairInstructions(data.repairInstructions)}`,
      input: `Break this 60s vertical script into 5 to 7 high-impact visual scenes.
Full Voiceover Script:
${scriptText}

Requirements for every scene:
- scene_number: 1, 2, 3...
- duration_seconds: Between 5 and 10 seconds.
- narration: The exact contiguous section of the voiceover spoken during this scene. All scenes combined must cover the complete script without skipping any word.
- image_prompt: A complete, self-contained visual prompt for a 9:16 vertical image. Specify character presence (if applicable), exact pose, facial expression, dramatic lighting, minimalist illustration style, clean black outlines, off-white background, and vertical composition (9:16 aspect ratio).
- negative_prompt: "photorealistic, 3d render, watermark, text, signature, low quality, bad anatomy, deformed limbs, blurry"
- camera_motion: Specific editing/camera motion cue (e.g., "rapid zoom-in on eyes", "slow upward pan", "dutch angle push", "static dramatic portrait").
- emotion: One dominant emotion (e.g. "overwhelmed", "determined", "enlightened", "focus").`,
      schemaName: "standalone_short_storyboard",
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["scenes", "total_duration_seconds"],
        properties: {
          scenes: {
            type: "array",
            minItems: 5,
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
                "emotion",
              ],
              properties: {
                scene_number: { type: "integer" },
                duration_seconds: { type: "integer", minimum: 3, maximum: 15 },
                narration: { type: "string", minLength: 2 },
                image_prompt: { type: "string", minLength: 30 },
                negative_prompt: { type: "string" },
                camera_motion: { type: "string" },
                emotion: { type: "string" },
              },
            },
          },
          total_duration_seconds: { type: "integer" },
        },
      },
      effort: "medium",
      onProvider: (provider) => {
        usedProvider = provider;
      },
    });

    // Ensure scenes have ascending order and correct timing
    out.scenes.sort((a, b) => a.scene_number - b.scene_number);
    let totalSec = 0;
    out.scenes.forEach((s, idx) => {
      s.scene_number = idx + 1;
      s.duration_seconds = Math.max(3, Math.min(12, Math.round(s.duration_seconds || 6)));
      totalSec += s.duration_seconds;
    });
    out.total_duration_seconds = totalSec;

    await saveCheckpoint(context, data.projectId, "short_storyboard", "latest", {
      output: out,
      provider: usedProvider ?? null,
    });
    await logUsage(
      context.supabase,
      context.userId,
      data.projectId,
      "short_storyboard",
      usedProvider,
    );
  }

  // Persist into the scenes table so the Storyboard tab, image generator, and CapCut export can use them!
  await context.supabase.from("scenes").delete().eq("project_id", data.projectId);

  let elapsed = 0;
  const sceneInserts = out.scenes.map((s) => {
    const start = elapsed;
    elapsed += s.duration_seconds;
    return {
      project_id: data.projectId,
      scene_number: s.scene_number,
      duration_seconds: s.duration_seconds,
      start_seconds: start,
      end_seconds: elapsed,
      narration: s.narration,
      image_prompt: s.image_prompt,
      negative_prompt: s.negative_prompt,
      camera: s.camera_motion,
      emotion: s.emotion,
      status: "pending",
      approval_status: "approved",
    };
  });

  const { error: insertError } = await context.supabase.from("scenes").insert(sceneInserts);
  if (insertError) throw new Error(`Could not save storyboard scenes: ${insertError.message}`);

  await markStage(context.supabase, ctx.project, "short_storyboard", "done", context.lockToken);
  return out;
}

/* ------------------- STAGE 4: SHORTS & REELS METADATA PACK ------------------- */
export async function runStandaloneShortMetadataCore({
  context,
  data,
}: {
  context: CoreCtx;
  data: { projectId: string; force?: boolean; repairInstructions?: string[] };
}) {
  const ctx = await loadContext(context.supabase as any, data.projectId);
  const { data: scriptRow } = await context.supabase
    .from("scripts")
    .select("body")
    .eq("project_id", data.projectId)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();

  const { data: scenesRows } = await context.supabase
    .from("scenes")
    .select("*")
    .eq("project_id", data.projectId)
    .order("scene_number");

  let usedProvider: { name: string; model: string } | undefined;
  const cached = data.force
    ? null
    : await loadCheckpoint(context.supabase, data.projectId, "short_metadata", "latest");
  let out = cached?.output as StandaloneShortMetadataOutput | undefined;

  if (!out) {
    out = await callJson<StandaloneShortMetadataOutput>({
      userId: context.userId,
      supabase: context.supabase,
      instructions: `${brand(ctx)} You are a short-form metadata editor. Write accurate, useful descriptions and titles that match the actual content; do not make unsupported promises or use sensational or policy-inappropriate language.${formatRepairInstructions(data.repairInstructions)}`,
      input: `Generate the metadata pack for this 60s vertical video.
Topic: "${ctx.project.topic}"
Script: "${scriptRow?.body ?? ctx.project.topic}"

Requirements:
- selected_title: Punchy, clickable title under 50 characters with high emotional pull.
- title_candidates: 5 high-CTR variations (curiosity, direct challenge, mistake, counter-intuitive, transformation).
- description: Concise 2-3 sentence description optimized for Shorts discovery, with a clear takeaway.
- tags: 10-15 targeted search tags.
- hashtags: 6-8 trending, high-relevance hashtags (must start with #, e.g. #Shorts, #PersonalGrowth).
- pinned_comment: An open-ended, thought-provoking question to generate comment velocity in the first 2 hours.`,
      schemaName: "standalone_short_metadata",
      schema: {
        type: "object",
        additionalProperties: false,
        required: [
          "selected_title",
          "title_candidates",
          "description",
          "tags",
          "hashtags",
          "pinned_comment",
        ],
        properties: {
          selected_title: { type: "string", maxLength: 70 },
          title_candidates: { type: "array", minItems: 5, maxItems: 5, items: { type: "string" } },
          description: { type: "string" },
          tags: { type: "array", minItems: 8, maxItems: 15, items: { type: "string" } },
          hashtags: { type: "array", minItems: 5, maxItems: 8, items: { type: "string" } },
          pinned_comment: { type: "string" },
        },
      },
      effort: "medium",
      onProvider: (provider) => {
        usedProvider = provider;
      },
    });

    out.hashtags = out.hashtags.map((h) => (h.startsWith("#") ? h : `#${h.replace(/^#+/, "")}`));

    await saveCheckpoint(context, data.projectId, "short_metadata", "latest", {
      output: out,
      provider: usedProvider ?? null,
    });
    await logUsage(
      context.supabase,
      context.userId,
      data.projectId,
      "short_metadata",
      usedProvider,
    );
  }

  // Save into metadata table
  const metaPayload = {
    project_id: data.projectId,
    selected_title: out.selected_title,
    title_options: out.title_candidates.map((t) => ({ title: t, angle: "Short Hook" })),
    description: out.description,
    tags: out.tags,
    hashtags: out.hashtags,
    pinned_comment: out.pinned_comment,
    updated_at: new Date().toISOString(),
  };
  const { error: metaError } = await context.supabase
    .from("metadata")
    .upsert(metaPayload as any, { onConflict: "project_id" });
  if (metaError) throw new Error(`Could not save metadata: ${metaError.message}`);

  // Also package as a short package inside pipeline.shorts so the Shorts tab & asset ZIP work seamlessly
  const shortScenes = (scenesRows ?? []).map((s) => ({
    scene_number: s.scene_number,
    duration_seconds: s.duration_seconds,
    narration: s.narration,
    image_prompt: s.image_prompt,
    negative_prompt: s.negative_prompt,
    camera_motion: s.camera,
  }));

  const standalonePackage = {
    title: out.selected_title,
    angle: "Standalone Viral Short",
    hook: out.title_candidates[0] ?? out.selected_title,
    script: scriptRow?.body ?? "",
    call_to_action: out.pinned_comment,
    duration_seconds: shortScenes.reduce((sum, s) => sum + (s.duration_seconds || 5), 0),
    description: out.description,
    hashtags: out.hashtags,
    scenes: shortScenes,
  };

  await markStage(
    context.supabase,
    ctx.project,
    "shorts",
    { shorts: [standalonePackage] },
    context.lockToken,
  );
  await markStage(context.supabase, ctx.project, "short_metadata", "done", context.lockToken);
  return out;
}

/* ------------------- STAGE 5: VERTICAL CAPTIONS (SRT) ------------------- */
export async function runStandaloneShortCaptionsCore({
  context,
  data,
}: {
  context: CoreCtx;
  data: { projectId: string };
}) {
  const { data: scenes, error: scenesError } = await context.supabase
    .from("scenes")
    .select("scene_number,narration,start_seconds,end_seconds")
    .eq("project_id", data.projectId)
    .order("scene_number");

  if (scenesError) throw new Error(`Could not load scenes for captions: ${scenesError.message}`);
  if (!scenes?.length) throw new Error("Storyboard scenes required for captions.");

  const stamp = (v: number) => {
    const ms = Math.round((v % 1) * 1000);
    const total = Math.floor(v);
    return `${String(Math.floor(total / 3600)).padStart(2, "0")}:${String(
      Math.floor((total % 3600) / 60),
    ).padStart(2, "0")}:${String(total % 60).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
  };

  const srt = scenes
    .map((s, idx) => {
      return `${idx + 1}\n${stamp(Number(s.start_seconds))} --> ${stamp(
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
  await markStage(context.supabase, ctx.project, "short_captions", "done", context.lockToken);
  return { lines: scenes.length };
}

/* ------------------- STAGE 6: SHORT-FORM QUALITY CHECK ------------------- */
export async function runStandaloneShortQCCore({
  context,
  data,
}: {
  context: CoreCtx;
  data: { projectId: string };
}) {
  const ctx = await loadContext(context.supabase as any, data.projectId);
  const [scriptResult, scenesResult, metadataResult, captionsResult] = await Promise.all([
    context.supabase
      .from("scripts")
      .select("body,word_count")
      .eq("project_id", data.projectId)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle(),
    context.supabase
      .from("scenes")
      .select("*")
      .eq("project_id", data.projectId)
      .order("scene_number"),
    context.supabase
      .from("metadata")
      .select("*")
      .eq("project_id", data.projectId)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    context.supabase
      .from("captions")
      .select("id,srt")
      .eq("project_id", data.projectId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (scriptResult.error || scenesResult.error || metadataResult.error || captionsResult.error) {
    throw new Error("Could not load all inputs required for the short-form quality check.");
  }

  type Finding = { area: string; verdict: "PASS" | "WARN" | "FAIL"; note: string };
  const findings: Finding[] = [];

  const script = scriptResult.data;
  const scenes = scenesResult.data ?? [];
  const meta = metadataResult.data;
  const captions = captionsResult.data;

  // 1. Script checks
  if (!script?.body?.trim()) {
    findings.push({ area: "Script", verdict: "FAIL", note: "The vertical script is empty." });
  } else {
    const words = script.body.trim().split(/\s+/).length;
    if (words > 175) {
      findings.push({
        area: "Script Pacing",
        verdict: "WARN",
        note: `Script is ${words} words. For a 60s short, fast speech (~2.8 words/sec) is recommended.`,
      });
    } else {
      findings.push({
        area: "Script Length",
        verdict: "PASS",
        note: `Script length is optimal (${words} words).`,
      });
    }
  }

  // 2. Scene count & prompt checks
  if (scenes.length < 4) {
    findings.push({
      area: "Storyboard",
      verdict: "FAIL",
      note: `Only ${scenes.length} scenes found. Vertical shorts require at least 4 scenes.`,
    });
  } else {
    findings.push({
      area: "Storyboard Scenes",
      verdict: "PASS",
      note: `${scenes.length} visual scenes generated.`,
    });
  }

  if (scenes.some((s) => !s.image_prompt?.trim())) {
    findings.push({
      area: "Image Prompts",
      verdict: "FAIL",
      note: "One or more scenes is missing an image prompt.",
    });
  } else {
    findings.push({
      area: "Image Prompts",
      verdict: "PASS",
      note: "All scene image prompts are complete.",
    });
  }

  // 3. Metadata & Captions
  if (!meta?.selected_title?.trim()) {
    findings.push({ area: "Metadata", verdict: "FAIL", note: "Missing selected title." });
  } else {
    findings.push({ area: "Metadata Title", verdict: "PASS", note: "Viral title is ready." });
  }

  if (!captions?.srt?.trim()) {
    findings.push({ area: "Captions", verdict: "FAIL", note: "Missing SRT caption file." });
  } else {
    findings.push({ area: "Captions", verdict: "PASS", note: "Timed subtitle file is generated." });
  }

  let reviewProvider: { name: string; model: string } | undefined;
  const editorialReview = await callJson<{ findings: Finding[] }>({
    userId: context.userId,
    supabase: context.supabase,
    instructions: `${brand(ctx)} Review this short for viewer satisfaction, originality, truthful packaging, and advertiser-consciousness. Judge context rather than keywords. Flag only specific, actionable concerns about graphic violence, explicit sexual material, hateful slurs, dangerous challenges, drug glorification, profanity, misleading claims, or sensitive-event exploitation. This is an editorial preflight, not a platform policy determination or monetization guarantee.`,
    input: `SCRIPT:\n${(script?.body ?? "").slice(0, 5000)}\n\nTITLE: ${meta?.selected_title ?? ""}\nDESCRIPTION: ${(meta?.description ?? "").slice(0, 1000)}\n\nReview whether it makes a truthful promise, develops one useful idea, delivers a satisfying payoff, and avoids filler. Return findings only for specific issues; otherwise return one PASS finding.`,
    schemaName: "standalone_short_editorial_review",
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["findings"],
      properties: {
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
    effort: "low",
    onProvider: (provider) => {
      reviewProvider = provider;
    },
  });
  findings.push(...editorialReview.findings);
  await logUsage(
    context.supabase,
    context.userId,
    data.projectId,
    "short_editorial_review",
    reviewProvider,
  );

  const hasIssues = hasBlockingEditorialFinding(findings);
  const status = hasIssues ? "NEEDS_ATTENTION" : "READY_TO_RENDER";

  const { data: latestQC, error: latestQcError } = await context.supabase
    .from("quality_checks")
    .select("id")
    .eq("project_id", data.projectId)
    .eq("scope", "final")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (latestQcError) {
    throw new Error(`Could not load the previous quality report: ${latestQcError.message}`);
  }

  const qcWrite = latestQC
    ? await context.supabase
        .from("quality_checks")
        .update({ status, findings: findings as any })
        .eq("id", latestQC.id)
    : await context.supabase.from("quality_checks").insert({
        project_id: data.projectId,
        scope: "final",
        status,
        findings: findings as any,
      });
  if (qcWrite.error) throw new Error(`Could not save the quality report: ${qcWrite.error.message}`);

  const { error: policyReviewError } = await context.supabase
    .from("content_policy_reviews")
    .insert({
      project_id: data.projectId,
      user_id: context.userId,
      review_kind: "pre_publish",
      outcome: status === "NEEDS_ATTENTION" ? "needs_attention" : "ready",
      findings,
    });
  if (policyReviewError) {
    throw new Error(
      `Could not save the content policy review history: ${policyReviewError.message}`,
    );
  }

  await markStage(context.supabase, ctx.project, "short_qc", status, context.lockToken);

  let projectUpdate = context.supabase
    .from("projects")
    .update({
      status: status === "READY_TO_RENDER" ? "ready" : "needs_attention",
      updated_at: new Date().toISOString(),
    })
    .eq("id", data.projectId);
  if (context.lockToken) projectUpdate = projectUpdate.eq("bg_lock_token", context.lockToken);
  const { error: projectUpdateError } = await projectUpdate;
  if (projectUpdateError) {
    throw new Error(`Could not update project quality status: ${projectUpdateError.message}`);
  }

  return { status, findings };
}

/* ------------------- STEP ADVANCER: STANDALONE SHORT ------------------- */
export async function advanceStandaloneShortOnce(
  ctx: CoreCtx,
  projectId: string,
  lockToken: string,
): Promise<{ done: boolean; note: string }> {
  const data = { projectId };
  const { data: project, error } = await ctx.supabase
    .from("projects")
    .select("pipeline")
    .eq("id", projectId)
    .maybeSingle();

  if (error || !project) throw new Error("Project not found while advancing standalone short.");
  const p = (project.pipeline ?? {}) as Record<string, any>;

  if (!p["short_hook"]) {
    await runStandaloneShortHookCore({ context: ctx, data });
    return { done: false, note: "Viral hook and angle ready" };
  }

  if (!p["short_script"]) {
    await runStandaloneShortScriptCore({ context: ctx, data });
    return { done: false, note: "60s vertical script written" };
  }

  if (!p["short_storyboard"]) {
    await runStandaloneShortStoryboardCore({ context: ctx, data });
    return { done: false, note: "9:16 vertical storyboard ready" };
  }

  if (!p["short_metadata"]) {
    await runStandaloneShortMetadataCore({ context: ctx, data });
    return { done: false, note: "Shorts & Reels metadata pack ready" };
  }

  if (!p["short_captions"]) {
    await runStandaloneShortCaptionsCore({ context: ctx, data });
    return { done: false, note: "Vertical captions ready" };
  }

  if (!p["short_qc"]) {
    await runStandaloneShortQCCore({ context: ctx, data });
    return { done: true, note: "Short-form quality check passed" };
  }

  return { done: true, note: "All short-form steps finished" };
}
