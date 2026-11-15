import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Json } from "@/integrations/supabase/types";
import { OPENROUTER_VOICES } from "@/lib/openrouter-voices";
import { z } from "zod";

const Input = z.object({ projectId: z.string().uuid() });
const VoiceoverInput = z.object({
  projectId: z.string().uuid(),
  voice: z.enum(OPENROUTER_VOICES),
});

export const startBackgroundVoiceover = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => VoiceoverInput.parse(d))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const [{ data: project, error: projectError }, { data: settings, error: settingsError }] =
      await Promise.all([
        context.supabase
          .from("projects")
          .select("pipeline,bg_status")
          .eq("id", data.projectId)
          .maybeSingle(),
        context.supabase
          .from("user_settings")
          .select("prefs")
          .eq("user_id", context.userId)
          .maybeSingle(),
      ]);
    if (projectError) throw new Error(`Could not load the project: ${projectError.message}`);
    if (!project) throw new Error("That project was not found.");
    if (settingsError) throw new Error(`Could not load your settings: ${settingsError.message}`);
    if (project.bg_status === "running") {
      throw new Error(
        "This project already has a background task running. Wait for it to finish first.",
      );
    }

    const prefs = settings?.prefs;
    if (!prefs || typeof prefs !== "object" || Array.isArray(prefs)) {
      throw new Error("Choose an OpenRouter audio key and model in Settings first.");
    }
    const savedPrefs = prefs as Record<string, unknown>;
    const keyId = savedPrefs["openrouter_audio_key_id"];
    const model = savedPrefs["openrouter_audio_model"];
    const keys = savedPrefs["custom_ai_keys"];
    const selectedKey = Array.isArray(keys)
      ? keys.find(
          (item): item is Record<string, unknown> =>
            Boolean(item) &&
            typeof item === "object" &&
            !Array.isArray(item) &&
            (item as Record<string, unknown>)["id"] === keyId &&
            (item as Record<string, unknown>)["provider"] === "openrouter",
        )
      : null;
    if (typeof keyId !== "string" || !keyId || typeof model !== "string" || !model.trim()) {
      throw new Error("Choose an OpenRouter audio key and model in Settings first.");
    }
    if (
      !selectedKey ||
      selectedKey["enabled"] === false ||
      typeof selectedKey["apiKey"] !== "string" ||
      !selectedKey["apiKey"].trim()
    ) {
      throw new Error(
        "The selected OpenRouter audio key is unavailable. Choose an enabled key in Settings.",
      );
    }

    const backgroundTask = {
      kind: "voiceover",
      voice: data.voice,
      requestId: crypto.randomUUID(),
    };
    const pipeline = {
      ...((project.pipeline ?? {}) as Record<string, unknown>),
      background_task: backgroundTask,
    };
    const { data: queued, error: queueError } = await context.supabase
      .from("projects")
      .update({
        bg_status: "running",
        bg_note: "Voiceover generation queued for the next pipeline tick.",
        bg_error: null,
        bg_attempts: 0,
        pipeline: pipeline as Json,
      })
      .eq("id", data.projectId)
      .or("bg_status.is.null,bg_status.neq.running")
      .select("id")
      .maybeSingle();
    if (queueError) throw new Error(`Could not queue voiceover generation: ${queueError.message}`);
    if (!queued)
      throw new Error(
        "This project already has a background task running. Wait for it to finish first.",
      );
    return { ok: true };
  });

/** Queues the project for the local or deployed background scheduler. */
export const startBackground = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => Input.parse(d))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const { data: project, error: projectError } = await context.supabase
      .from("projects")
      .select("pipeline,bg_status")
      .eq("id", data.projectId)
      .maybeSingle();
    if (projectError) throw new Error(`Could not load the project: ${projectError.message}`);
    if (!project) throw new Error("That project was not found.");
    if (project.bg_status === "running") return { ok: true };

    const pipeline = { ...((project.pipeline ?? {}) as Record<string, unknown>) };
    const retryQC = pipeline["qc"] === "NEEDS_ATTENTION";
    if (retryQC) delete pipeline["qc"];
    if (retryQC) {
      const { error: checkpointError } = await context.supabase
        .from("production_checkpoints")
        .delete()
        .eq("project_id", data.projectId)
        .eq("stage", "quality_control");
      if (checkpointError)
        throw new Error(`Could not clear the previous QC result: ${checkpointError.message}`);
    }

    const { data: started, error: startError } = await context.supabase
      .from("projects")
      .update({
        bg_status: "running",
        bg_error: null,
        bg_attempts: 0,
        pipeline: pipeline as Json,
      })
      .eq("id", data.projectId)
      .or("bg_status.is.null,bg_status.neq.running")
      .select("id")
      .maybeSingle();
    if (startError) throw new Error(`Could not queue the project: ${startError.message}`);
    if (!started) {
      const { data: current, error: currentError } = await context.supabase
        .from("projects")
        .select("bg_status")
        .eq("id", data.projectId)
        .maybeSingle();
      if (currentError) throw new Error(`Could not verify project status: ${currentError.message}`);
      if (current?.bg_status !== "running")
        throw new Error("The project could not be queued for production.");
      return { ok: true };
    }
    return { ok: true };
  });

export const getBackgroundStatus = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => Input.parse(d))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const { data: p } = await context.supabase
      .from("projects")
      .select("pipeline,bg_status,bg_note,bg_error")
      .eq("id", data.projectId)
      .maybeSingle();
    if (!p) throw new Error("That project was not found.");
    return {
      pipeline: (p.pipeline ?? {}) as Record<string, string | number | boolean>,
      status: p.bg_status,
      note: p.bg_note,
      error: p.bg_error,
    };
  });
