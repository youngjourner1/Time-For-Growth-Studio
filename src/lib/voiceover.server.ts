import type { CoreCtx } from "@/lib/pipeline.functions";
import { collectOpenRouterAudio } from "@/lib/openrouter-audio";
import { getOpenRouterMediaConfig } from "@/lib/openrouter-media-settings.server";
import type { OpenRouterVoice } from "@/lib/openrouter-voices";

const BUCKET = "generated-assets";
const AUDIO_LIMIT = 50 * 1024 * 1024;
const MAX_SCRIPT_LENGTH = 24_000;

export async function generateOpenRouterVoiceover(
  ctx: CoreCtx,
  projectId: string,
  voice: OpenRouterVoice,
  requestId: string,
) {
  const { data: checkpoint, error: checkpointError } = await ctx.supabase
    .from("production_checkpoints")
    .select("payload")
    .eq("project_id", projectId)
    .eq("stage", "voiceover_generation")
    .eq("checkpoint_key", requestId)
    .maybeSingle();
  if (checkpointError) throw new Error("Could not check the voiceover generation checkpoint.");
  if (checkpoint?.payload && typeof checkpoint.payload === "object") return;

  const { data: settings, error: settingsError } = await ctx.supabase
    .from("user_settings")
    .select("prefs")
    .eq("user_id", ctx.userId)
    .maybeSingle();
  if (settingsError) throw new Error("Could not load your OpenRouter voice settings.");
  const config = getOpenRouterMediaConfig(settings?.prefs, "audio");

  const minuteLimit = await ctx.supabase.rpc("consume_api_rate_limit", {
    _user_id: ctx.userId,
    _action: "voice_generation_minute",
    _limit: 5,
    _window_seconds: 60,
  });
  if (minuteLimit.error) throw new Error("Voice generation rate limiting is unavailable.");
  if (minuteLimit.data !== true)
    throw new Error("Voice generation rate limit reached. Wait a minute and try again.");
  const dayLimit = await ctx.supabase.rpc("consume_api_rate_limit", {
    _user_id: ctx.userId,
    _action: "voice_generation_day",
    _limit: 50,
    _window_seconds: 86_400,
  });
  if (dayLimit.error) throw new Error("Voice generation rate limiting is unavailable.");
  if (dayLimit.data !== true)
    throw new Error("Your daily voice generation limit has been reached.");

  const { data: project, error: projectError } = await ctx.supabase
    .from("projects")
    .select("id,user_id")
    .eq("id", projectId)
    .maybeSingle();
  if (projectError) throw new Error("Could not load the requested project.");
  if (!project || project.user_id !== ctx.userId)
    throw new Error("That project was not found in your account.");

  const { data: scenes, error: scenesError } = await ctx.supabase
    .from("scenes")
    .select("scene_number,narration")
    .eq("project_id", projectId)
    .order("scene_number");
  if (scenesError) throw new Error("Could not load the project narration.");
  const script = (scenes ?? [])
    .map((scene: { narration?: string | null }) => scene.narration?.trim() ?? "")
    .filter(Boolean)
    .join("\n\n");
  if (script.length < 20)
    throw new Error("Add scene narration to this project before generating a voiceover.");
  if (script.length > MAX_SCRIPT_LENGTH) {
    throw new Error("The scene narration is too long for one voiceover. Shorten it and try again.");
  }

  let upstream: Response;
  try {
    upstream = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: config.model,
        messages: [
          {
            role: "user",
            content: [
              "Generate a natural spoken voiceover reading the narration below exactly. Do not summarize, omit, or add words. Use clear pacing and a warm, engaging delivery.",
              script,
            ].join("\n\n"),
          },
        ],
        modalities: ["text", "audio"],
        audio: { voice, format: "wav" },
        stream: true,
      }),
      signal: AbortSignal.timeout(240_000),
    });
  } catch {
    throw new Error("OpenRouter could not be reached. Try again shortly.");
  }
  if (!upstream.ok) {
    if (upstream.status === 429)
      throw new Error("OpenRouter is rate-limiting voice requests. Try again shortly.");
    throw new Error(
      "OpenRouter could not generate the voiceover. Check the selected model and account credits.",
    );
  }

  let audio: Uint8Array;
  try {
    audio = (await collectOpenRouterAudio(upstream, AUDIO_LIMIT)).audio;
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : "OpenRouter returned invalid audio.");
  }

  const objectPath = `${ctx.userId}/${projectId}/voiceovers/${crypto.randomUUID()}.wav`;
  const audioBody = audio.buffer.slice(
    audio.byteOffset,
    audio.byteOffset + audio.byteLength,
  ) as ArrayBuffer;
  const { error: uploadError } = await ctx.supabase.storage
    .from(BUCKET)
    .upload(objectPath, audioBody, {
      contentType: "audio/wav",
      upsert: false,
      cacheControl: "31536000",
    });
  if (uploadError)
    throw new Error(
      "The voiceover was generated but could not be saved. Check storage setup and retry.",
    );

  const audioReference = `storage://${BUCKET}/${objectPath}`;
  const { data: previousVoiceover, error: previousError } = await ctx.supabase
    .from("voiceovers")
    .select("id,audio_url")
    .eq("project_id", projectId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (previousError) {
    await ctx.supabase.storage.from(BUCKET).remove([objectPath]);
    throw new Error("Could not load the existing project voiceover.");
  }

  const voiceoverWrite = previousVoiceover
    ? await ctx.supabase
        .from("voiceovers")
        .update({
          provider: "OpenRouter",
          voice,
          speed: 1,
          status: "COMPLETED",
          audio_url: audioReference,
          error: null,
        })
        .eq("id", previousVoiceover.id)
        .select("id")
        .maybeSingle()
    : await ctx.supabase
        .from("voiceovers")
        .insert({
          project_id: projectId,
          provider: "OpenRouter",
          voice,
          speed: 1,
          status: "COMPLETED",
          audio_url: audioReference,
          error: null,
        })
        .select("id")
        .maybeSingle();
  if (voiceoverWrite.error || !voiceoverWrite.data) {
    await ctx.supabase.storage.from(BUCKET).remove([objectPath]);
    throw new Error("The voiceover was generated but could not be attached to the project.");
  }

  const previousReference = previousVoiceover?.audio_url;
  const oldPrefix = `storage://${BUCKET}/`;
  if (
    typeof previousReference === "string" &&
    previousReference.startsWith(oldPrefix) &&
    previousReference !== audioReference
  ) {
    const oldPath = previousReference.slice(oldPrefix.length);
    if (oldPath.startsWith(`${ctx.userId}/${projectId}/voiceovers/`) && !oldPath.includes("..")) {
      await ctx.supabase.storage.from(BUCKET).remove([oldPath]);
    }
  }

  const { error: checkpointWriteError } = await ctx.supabase.from("production_checkpoints").upsert(
    {
      project_id: projectId,
      stage: "voiceover_generation",
      checkpoint_key: requestId,
      payload: { audio_url: audioReference, model: config.model, voice },
      updated_at: new Date().toISOString(),
    },
    { onConflict: "project_id,stage,checkpoint_key" },
  );
  if (checkpointWriteError) {
    console.error("[voiceover] Could not save the generation checkpoint.");
  }

  const { error: usageError } = await ctx.supabase.from("api_usage").insert({
    user_id: ctx.userId,
    project_id: projectId,
    kind: "voiceover_generation",
    provider: "OpenRouter",
    model: config.model,
    success: true,
  });
  if (usageError) console.error("[voiceover] Could not record generation usage.");
}
