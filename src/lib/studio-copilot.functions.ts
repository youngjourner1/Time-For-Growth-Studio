import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { CINEMATIC_LOOKS, CINEMATIC_STORY_RULES } from "@/lib/cinematic-looks";

const CopilotClipSchema = z.object({
  id: z.string(),
  sourceSceneNumber: z.number(),
  label: z.string(),
  narration: z.string(),
  duration: z.number(),
  camera: z.enum(["zoom_in", "zoom_out", "pan_left", "pan_right", "static"]),
  transition: z.enum(["crossfade", "fade", "cut"]),
  motionGraphicText: z.string(),
  captionText: z.string(),
});

const CopilotStateSchema = z.object({
  projectTitle: z.string(),
  aspect: z.enum(["16:9", "9:16"]),
  captionStyle: z.enum(["gold", "box", "plain"]),
  captionPosition: z.enum(["bottom", "center", "top"]),
  captionSize: z.enum(["sm", "md", "lg"]),
  grade: z.object({
    preset: z.string(),
    brightness: z.number(),
    contrast: z.number(),
    saturation: z.number(),
    warmth: z.number(),
  }),
  tracks: z.object({
    videoVisible: z.boolean(),
    mgVisible: z.boolean(),
    captionsVisible: z.boolean(),
    voMuted: z.boolean(),
    voVolume: z.number(),
    musicMuted: z.boolean(),
    musicVolume: z.number(),
    autoDuck: z.boolean(),
  }),
  selectedClipId: z.string().nullable().optional(),
  clips: z.array(CopilotClipSchema).max(120),
});

export type CopilotAction = {
  type:
    | "set_aspect"
    | "set_color_preset"
    | "adjust_color"
    | "set_caption_style"
    | "set_caption_position"
    | "set_caption_size"
    | "set_track_visibility"
    | "update_audio"
    | "update_clip"
    | "update_all_clips"
    | "duplicate_clip"
    | "delete_clip"
    | "move_clip"
    | "jump_to_clip"
    | "reset_timeline";
  aspect?: "16:9" | "9:16";
  preset?:
    | "Standard"
    | "Minimal Crisp"
    | "Warm Story"
    | "Survival Noir"
    | "Retro TV"
    | "Vibrant Shorts"
    | "Evidence Wall"
    | "Dark Slate"
    | "Light Studio"
    | "Charcoal"
    | "Blueprint"
    | "Warm Paper"
    | "Night Space";
  brightness?: number;
  contrast?: number;
  saturation?: number;
  warmth?: number;
  captionStyle?: "gold" | "box" | "plain";
  captionPosition?: "bottom" | "center" | "top";
  captionSize?: "sm" | "md" | "lg";
  track?: "video" | "motion" | "captions" | "voice" | "music";
  visible?: boolean;
  voVolume?: number;
  musicVolume?: number;
  autoDuck?: boolean;
  voMuted?: boolean;
  musicMuted?: boolean;
  clipId?: string;
  sceneNumber?: number;
  duration?: number;
  camera?: "zoom_in" | "zoom_out" | "pan_left" | "pan_right" | "static";
  transition?: "crossfade" | "fade" | "cut";
  motionGraphicText?: string;
  captionText?: string;
  direction?: "left" | "right";
};

export type CopilotResponse = {
  reply: string;
  actions: CopilotAction[];
};

const COPILOT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["reply", "actions"],
  properties: {
    reply: { type: "string", minLength: 1, maxLength: 600 },
    actions: {
      type: "array",
      maxItems: 20,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["type"],
        properties: {
          type: {
            type: "string",
            enum: [
              "set_aspect",
              "set_color_preset",
              "adjust_color",
              "set_caption_style",
              "set_caption_position",
              "set_caption_size",
              "set_track_visibility",
              "update_audio",
              "update_clip",
              "update_all_clips",
              "duplicate_clip",
              "delete_clip",
              "move_clip",
              "jump_to_clip",
              "reset_timeline",
            ],
          },
          aspect: { type: "string", enum: ["16:9", "9:16"] },
          preset: {
            type: "string",
            enum: [
              "Standard",
              "Minimal Crisp",
              "Warm Story",
              "Survival Noir",
              "Retro TV",
              "Vibrant Shorts",
              "Evidence Wall",
              "Dark Slate",
              "Light Studio",
              "Charcoal",
              "Blueprint",
              "Warm Paper",
              "Night Space",
            ],
          },
          brightness: { type: "number", minimum: 60, maximum: 140 },
          contrast: { type: "number", minimum: 60, maximum: 150 },
          saturation: { type: "number", minimum: 0, maximum: 180 },
          warmth: { type: "number", minimum: -30, maximum: 45 },
          captionStyle: { type: "string", enum: ["gold", "box", "plain"] },
          captionPosition: { type: "string", enum: ["bottom", "center", "top"] },
          captionSize: { type: "string", enum: ["sm", "md", "lg"] },
          track: { type: "string", enum: ["video", "motion", "captions", "voice", "music"] },
          visible: { type: "boolean" },
          voVolume: { type: "number", minimum: 0, maximum: 120 },
          musicVolume: { type: "number", minimum: 0, maximum: 100 },
          autoDuck: { type: "boolean" },
          voMuted: { type: "boolean" },
          musicMuted: { type: "boolean" },
          clipId: { type: "string" },
          sceneNumber: { type: "integer" },
          duration: { type: "number", minimum: 1.5, maximum: 25 },
          camera: { type: "string", enum: ["zoom_in", "zoom_out", "pan_left", "pan_right", "static"] },
          transition: { type: "string", enum: ["crossfade", "fade", "cut"] },
          motionGraphicText: { type: "string", maxLength: 60 },
          captionText: { type: "string", maxLength: 180 },
          direction: { type: "string", enum: ["left", "right"] },
        },
      },
    },
  },
};

export const runStudioEditingCopilot = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        message: z.string().trim().min(1).max(1500),
        state: CopilotStateSchema,
        history: z
          .array(
            z.object({
              role: z.enum(["user", "assistant"]),
              content: z.string().max(1000),
            }),
          )
          .max(10)
          .optional(),
      })
      .parse(d),
  )
  .handler(async ({ context, data }): Promise<CopilotResponse> => {
    const { callJson } = await import("@/lib/ai.server");

    const clipSummary = data.state.clips
      .slice(0, 40)
      .map(
        (c, i) =>
          `${i + 1}. id="${c.id}" scene=${c.sourceSceneNumber} label="${c.label}" dur=${c.duration}s cam=${c.camera} trans=${c.transition} mg="${c.motionGraphicText}" cap="${c.captionText.slice(0, 60)}"`,
      )
      .join("\n");

    const historyText = (data.history ?? [])
      .slice(-6)
      .map((m) => `${m.role.toUpperCase()}: ${m.content}`)
      .join("\n");

    const cinematicSummary = CINEMATIC_LOOKS.map((l) => `${l.name} (${l.bestFor})`).join("; ");
    const instructions = `You are the built-in AI Video Editing Copilot inside Time-For-Growth-Studio.
When the user asks to edit their video timeline, return the exact structured actions to apply immediately on the timeline and a brief, friendly reply summarizing what you changed.
Only include fields relevant to each action type.
Available color presets: Standard, Minimal Crisp, Warm Story, Survival Noir, Retro TV, Vibrant Shorts, plus Cinematic Film looks from Moh4696/cinematic-skill: ${cinematicSummary}.
Follow these cinematic storytelling rules when directing edits or advising the creator:
${CINEMATIC_STORY_RULES.map((r, i) => `${i + 1}. ${r}`).join("\n")}
Use "update_clip" with either clipId or sceneNumber to edit one scene.
Use "update_all_clips" to change camera, transition, or duration across every clip.
If the user asks a general question or asks for advice without requesting an edit, return actions: [].
Do not invent clip IDs that are not in the timeline.`;

    const input = `PROJECT: "${data.state.projectTitle}"
ASPECT: ${data.state.aspect}
SELECTED CLIP ID: ${data.state.selectedClipId ?? "none"}
CAPTION: style=${data.state.captionStyle}, position=${data.state.captionPosition}, size=${data.state.captionSize}
COLOR: preset=${data.state.grade.preset}, brightness=${data.state.grade.brightness}, contrast=${data.state.grade.contrast}, saturation=${data.state.grade.saturation}, warmth=${data.state.grade.warmth}
AUDIO: voVolume=${data.state.tracks.voVolume}%, voMuted=${data.state.tracks.voMuted}, musicVolume=${data.state.tracks.musicVolume}%, musicMuted=${data.state.tracks.musicMuted}, autoDuck=${data.state.tracks.autoDuck}
TRACK VISIBILITY: video=${data.state.tracks.videoVisible}, motion=${data.state.tracks.mgVisible}, captions=${data.state.tracks.captionsVisible}

CLIPS (${data.state.clips.length} total):
${clipSummary}

${historyText ? `RECENT CHAT:\n${historyText}\n` : ""}USER REQUEST: "${data.message}"`;

    return callJson<CopilotResponse>({
      instructions,
      input,
      userId: context.userId,
      supabase: context.supabase,
      effort: "low",
      schemaName: "studio_editing_copilot",
      schema: COPILOT_SCHEMA,
    });
  });
