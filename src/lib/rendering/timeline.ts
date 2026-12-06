import { z } from "zod";
import { SceneAnimationSpecSchema } from "./animation-spec.ts";

export const AspectRatioSchema = z.enum(["16:9", "9:16", "1:1"]);
export type AspectRatio = z.infer<typeof AspectRatioSchema>;

export const CameraMotionSchema = z.enum([
  "static",
  "zoom_in",
  "zoom_out",
  "pan_left",
  "pan_right",
  "pan_up",
  "pan_down",
]);
export type CameraMotion = z.infer<typeof CameraMotionSchema>;

export const TransitionTypeSchema = z.enum(["cut", "fade", "crossfade"]);
export type TransitionType = z.infer<typeof TransitionTypeSchema>;

export const VisualFinishSchema = z.enum([
  "standard",
  "minimal_crisp",
  "warm_paper",
  "retro_tv",
  "survival_noir",
]);
export type VisualFinish = z.infer<typeof VisualFinishSchema>;

export const CaptionPositionSchema = z.enum(["bottom", "center", "top"]);
export type CaptionPosition = z.infer<typeof CaptionPositionSchema>;

export const CaptionStyleSchema = z.enum(["box", "outline", "gold"]);
export type CaptionStyle = z.infer<typeof CaptionStyleSchema>;

export const CaptionSizeSchema = z.enum(["sm", "md", "lg"]);
export type CaptionSize = z.infer<typeof CaptionSizeSchema>;

export const CaptionWordSchema = z.object({
  word: z.string(),
  start: z.number(),
  end: z.number(),
});
export type CaptionWord = z.infer<typeof CaptionWordSchema>;

export const TimelineSceneSchema = z.object({
  id: z.string(),
  scene_number: z.number().int().min(1),
  duration_seconds: z.number().positive(),
  start_seconds: z.number().nonnegative(),
  end_seconds: z.number().positive(),
  narration: z.string(),
  image_path: z.string(), // Absolute or project-relative local file path
  image_prompt: z.string().optional(),
  camera_motion: CameraMotionSchema.default("zoom_in"),
  transition: TransitionTypeSchema.default("crossfade"),
  transition_duration_seconds: z.number().nonnegative().default(0.5),
  caption_text: z.string().optional(),
  caption_words: z.array(CaptionWordSchema).optional(),
  motion_graphic_text: z.string().max(42).optional(),
  asset_hash: z.string().optional(),
  animation_spec: SceneAnimationSpecSchema.optional(),
});
export type TimelineScene = z.infer<typeof TimelineSceneSchema>;

export const AudioTrackSchema = z.object({
  id: z.string(),
  type: z.enum(["voiceover", "music", "sfx"]),
  file_path: z.string(),
  volume: z.number().min(0).max(2).default(1.0),
  ducking_factor: z.number().min(0).max(1).optional(), // Volume reduction when voiceover plays
  start_time_seconds: z.number().default(0),
  duration_seconds: z.number().optional(),
  fade_in_seconds: z.number().default(0),
  fade_out_seconds: z.number().default(0),
});
export type AudioTrack = z.infer<typeof AudioTrackSchema>;

export const RenderSettingsSchema = z.object({
  width: z.number().int().positive().default(1920),
  height: z.number().int().positive().default(1080),
  fps: z.number().int().positive().default(30),
  aspect_ratio: AspectRatioSchema.default("16:9"),
  burn_captions: z.boolean().default(true),
  kinetic_captions: z.boolean().default(true),
  caption_position: CaptionPositionSchema.default("bottom"),
  caption_style: CaptionStyleSchema.default("box"),
  caption_size: CaptionSizeSchema.default("md"),
  audio_polish: z.boolean().default(false),
  music_volume: z.number().min(0).max(0.5).default(0.12),
  visual_polish: z.boolean().default(false),
  visual_finish: VisualFinishSchema.default("standard"),
  auto_sfx: z.boolean().default(false),
  ai_motion_graphics: z.boolean().default(false),
  video_bitrate: z.string().default("6M"),
  audio_bitrate: z.string().default("192k"),
  video_codec: z.string().default("libx264"),
  audio_codec: z.string().default("aac"),
  quality_preset: z
    .enum(["ultrafast", "superfast", "veryfast", "faster", "fast", "medium"])
    .default("ultrafast"),
});
export type RenderSettings = z.infer<typeof RenderSettingsSchema>;

export const TimelineSchema = z.object({
  schema_version: z.literal("1.0.0").default("1.0.0"),
  project_id: z.string(),
  project_title: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
  target_duration_seconds: z.number().positive(),
  settings: RenderSettingsSchema,
  scenes: z.array(TimelineSceneSchema).min(1),
  audio_tracks: z.array(AudioTrackSchema).default([]),
  output_directory: z.string().optional(),
  output_filename: z.string().default("final_video.mp4"),
  metadata: z.record(z.unknown()).optional(),
});
export type Timeline = z.infer<typeof TimelineSchema>;

export function createDefaultSettings(aspectRatio: AspectRatio = "16:9"): RenderSettings {
  const base: RenderSettings = {
    width: aspectRatio === "9:16" ? 1080 : aspectRatio === "1:1" ? 1080 : 1920,
    height: aspectRatio === "9:16" ? 1920 : 1080,
    fps: 30,
    aspect_ratio: aspectRatio,
    burn_captions: true,
    kinetic_captions: true,
    caption_position: "bottom",
    caption_style: "box",
    caption_size: "md",
    audio_polish: false,
    music_volume: 0.12,
    visual_polish: false,
    visual_finish: "standard",
    auto_sfx: false,
    ai_motion_graphics: false,
    video_bitrate: aspectRatio === "1:1" ? "5M" : "6M",
    audio_bitrate: "192k",
    video_codec: "libx264",
    audio_codec: "aac",
    quality_preset: "ultrafast",
  };
  return base;
}

export function validateTimeline(
  timeline: unknown,
): { success: true; data: Timeline } | { success: false; errors: string[] } {
  const result = TimelineSchema.safeParse(timeline);
  if (result.success) {
    return { success: true, data: result.data };
  }
  const errors = result.error.errors.map((e) => `${e.path.join(".") || "root"}: ${e.message}`);
  return { success: false, errors };
}
