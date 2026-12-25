import type { CoreCtx } from "@/lib/pipeline.functions";
import { collectOpenRouterAudio } from "@/lib/openrouter-audio";
import { getMediaConfig } from "@/lib/openrouter-media-settings.server";
import { extractGeminiAudio } from "@/lib/music-generation";
import type { OpenRouterVoice } from "@/lib/openrouter-voices";
import { OPENROUTER_VOICES } from "@/lib/openrouter-voices";
import { GEMINI_TTS_VOICES } from "@/lib/gemini-models";
import { fetchWithProviderRetry, openRouterHeaders } from "@/lib/provider-http";
import {
  isEdgeTtsVoice,
  synthesizeEdgeTts,
  EDGE_TTS_VOICES,
  type EdgeTtsVoiceId,
} from "@/lib/edge-tts.server";
import {
  isKokoroVoice,
  synthesizeKokoroTts,
  type KokoroVoiceId,
} from "@/lib/kokoro-tts.server";

const BUCKET = "generated-assets";
const AUDIO_LIMIT = 50 * 1024 * 1024;
const MAX_SCRIPT_LENGTH = 24_000;

async function readJsonResponseLimited(response: Response, maxBytes: number): Promise<unknown> {
  const contentLength = response.headers.get("content-length");
  if (contentLength && Number(contentLength) > maxBytes) {
    throw new RangeError("response_too_large");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("empty_response");
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new RangeError("response_too_large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

export async function generateVoiceover(
  ctx: CoreCtx,
  projectId: string,
  voice:
    | OpenRouterVoice
    | (typeof GEMINI_TTS_VOICES)[number]
    | EdgeTtsVoiceId
    | KokoroVoiceId
    | string,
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

  const isEdgeVoice = isEdgeTtsVoice(voice);
  const isKokoroSelected = isKokoroVoice(voice);
  let config: ReturnType<typeof getMediaConfig> | null = null;

  if (!isEdgeVoice && !isKokoroSelected) {
    const { data: settings, error: settingsError } = await ctx.supabase
      .from("user_settings")
      .select("prefs")
      .eq("user_id", ctx.userId)
      .maybeSingle();
    if (settingsError) throw new Error("Could not load your voice model settings.");
    try {
      config = getMediaConfig(settings?.prefs, "audio");
    } catch {
      // If no paid audio provider is configured, we can fallback to Edge-TTS!
      config = null;
    }

    if (config) {
      if (
        (config.provider === "openrouter" && !OPENROUTER_VOICES.includes(voice as OpenRouterVoice)) ||
        (config.provider === "gemini" &&
          !GEMINI_TTS_VOICES.includes(voice as (typeof GEMINI_TTS_VOICES)[number]))
      ) {
        throw new Error("The selected voice is not supported by the configured audio provider.");
      }
    }
  }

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
    .select("id,user_id,channel_id")
    .eq("id", projectId)
    .maybeSingle();
  if (projectError) throw new Error("Could not load the requested project.");
  if (!project || project.user_id !== ctx.userId)
    throw new Error("That project was not found in your account.");

  const [scenesResult, channelResult] = await Promise.all([
    ctx.supabase
      .from("scenes")
      .select("scene_number,narration")
      .eq("project_id", projectId)
      .order("scene_number"),
    project.channel_id
      ? ctx.supabase
          .from("channels")
          .select("dna")
          .eq("id", project.channel_id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  if (scenesResult.error) throw new Error("Could not load the project narration.");
  if (channelResult.error) {
    throw new Error("Could not load the channel's voice delivery direction.");
  }
  const channelDna =
    channelResult.data?.dna &&
    typeof channelResult.data.dna === "object" &&
    !Array.isArray(channelResult.data.dna)
      ? (channelResult.data.dna as Record<string, unknown>)
      : {};
  const voiceDeliveryStyle =
    typeof channelDna["voice_delivery_style"] === "string" &&
    channelDna["voice_delivery_style"].trim()
      ? channelDna["voice_delivery_style"].trim().slice(0, 500)
      : "Energetic, confident, clear narration with natural pacing and expressive emphasis. Do not shout or imitate a specific person's voice.";
  const script = (scenesResult.data ?? [])
    .map((scene: { narration?: string | null }) => scene.narration?.trim() ?? "")
    .filter(Boolean)
    .join("\n\n");
  if (script.length < 20)
    throw new Error("Add scene narration to this project before generating a voiceover.");
  if (script.length > MAX_SCRIPT_LENGTH) {
    throw new Error("The scene narration is too long for one voiceover. Shorten it and try again.");
  }

  let generatedAudio: { audio: Uint8Array; contentType: "audio/mpeg" | "audio/wav" };
  let alignedSubtitlesSrt: string | undefined;
  let kokoroEngineUsed: string | null = null;
  const useKokoro = isKokoroSelected;
  const useEdge = !useKokoro && (isEdgeVoice || (!config && isEdgeTtsVoice(voice)));

  if (useKokoro) {
    const kokoroResult = await synthesizeKokoroTts(script, voice);
    generatedAudio = {
      audio: kokoroResult.bytes,
      contentType: kokoroResult.contentType,
    };
    alignedSubtitlesSrt = kokoroResult.subtitleSrt;
    kokoroEngineUsed = kokoroResult.engineUsed;
  } else if (useEdge) {
    const edgeResult = await synthesizeEdgeTts(script, voice, { rate: "+5%" });
    generatedAudio = {
      audio: edgeResult.bytes,
      contentType: "audio/mpeg",
    };
    alignedSubtitlesSrt = edgeResult.subtitleSrt;
  } else if (config?.provider === "gemini") {
    let upstream: Response;
    try {
      upstream = await fetchWithProviderRetry(
        "https://generativelanguage.googleapis.com/v1beta/interactions",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Api-Revision": "2026-05-20",
            "x-goog-api-key": config.apiKey,
          },
          body: JSON.stringify({
            model: config.model,
            input: [
              {
                type: "user_input",
                content: [
                  {
                    type: "text",
                    text: script,
                    annotations: [
                      {
                        type: "speech_metadata",
                        style: `${voiceDeliveryStyle} Read the supplied script exactly; do not add, remove, or summarize words.`,
                      },
                    ],
                  },
                ],
              },
            ],
            response_format: { type: "audio" },
            generation_config: { speech_config: [{ voice }] },
          }),
        },
        { timeoutMs: 240_000 },
      );
    } catch {
      throw new Error("Gemini could not be reached. Try again shortly.");
    }
    let payload: unknown;
    try {
      payload = await readJsonResponseLimited(upstream, AUDIO_LIMIT + 2 * 1024 * 1024);
    } catch (error) {
      if (error instanceof RangeError) throw new Error("Gemini voiceover exceeded the size limit.");
      throw new Error("Gemini returned an invalid voiceover response.");
    }
    if (!upstream.ok) {
      if (upstream.status === 429)
        throw new Error("Gemini is rate-limiting voice requests. Try again shortly.");
      throw new Error("Gemini could not generate the voiceover. Check the model and key access.");
    }
    generatedAudio = extractGeminiAudio(payload, AUDIO_LIMIT, "voiceover");
  } else if (config) {
    let upstream: Response;
    try {
      upstream = await fetchWithProviderRetry(
        "https://openrouter.ai/api/v1/chat/completions",
        {
          method: "POST",
          headers: openRouterHeaders(config.apiKey, { "Content-Type": "application/json" }),
          body: JSON.stringify({
            model: config.model,
            messages: [
              {
                role: "user",
                content: [
                  `Generate a natural synthetic voiceover reading the narration below exactly. Do not summarize, omit, or add words. Delivery direction: ${voiceDeliveryStyle}. Do not imitate any specific real person.`,
                  script,
                ].join("\n\n"),
              },
            ],
            modalities: ["text", "audio"],
            audio: { voice, format: "wav" },
            provider: { allow_fallbacks: true },
            stream: true,
          }),
        },
        { timeoutMs: 240_000 },
      );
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
    try {
      generatedAudio = {
        ...(await collectOpenRouterAudio(upstream, AUDIO_LIMIT)),
        contentType: "audio/wav",
      };
    } catch (error) {
      throw new Error(
        error instanceof Error ? error.message : "OpenRouter returned invalid audio.",
      );
    }
  } else {
    throw new Error("No audio provider configured. Select an Edge-TTS voice or configure audio in Settings.");
  }

  const extension = generatedAudio.contentType === "audio/wav" ? "wav" : "mp3";
  const objectPath = `${ctx.userId}/${projectId}/voiceovers/${crypto.randomUUID()}.${extension}`;
  const audioBody = generatedAudio.audio.buffer.slice(
    generatedAudio.audio.byteOffset,
    generatedAudio.audio.byteOffset + generatedAudio.audio.byteLength,
  ) as ArrayBuffer;
  const { error: uploadError } = await ctx.supabase.storage
    .from(BUCKET)
    .upload(objectPath, audioBody, {
      contentType: generatedAudio.contentType,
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

  const providerLabel = useKokoro
    ? kokoroEngineUsed === "edge_fallback"
      ? "Kokoro TTS (Edge Fallback)"
      : "Kokoro-82M Neural TTS (Free)"
    : useEdge
      ? "Microsoft Edge Neural TTS (Free)"
      : config?.provider === "gemini"
        ? "Google Gemini"
        : "OpenRouter";
  const modelLabel = useKokoro ? voice : useEdge ? voice : config?.model ?? "edge-neural";

  const voiceoverWrite = previousVoiceover
    ? await ctx.supabase
        .from("voiceovers")
        .update({
          provider: providerLabel,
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
          provider: providerLabel,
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
      payload: { audio_url: audioReference, model: modelLabel, voice },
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
    provider: providerLabel,
    model: modelLabel,
    success: true,
  });
  if (usageError) console.error("[voiceover] Could not record generation usage.");

  if (alignedSubtitlesSrt) {
    const { error: captionsError } = await ctx.supabase
      .from("captions")
      .upsert(
        {
          project_id: projectId,
          srt: alignedSubtitlesSrt,
        },
        { onConflict: "project_id" },
      );
    if (captionsError) {
      console.warn("[voiceover] Could not update aligned captions:", captionsError.message);
    }
  }
}
