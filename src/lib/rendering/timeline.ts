import { z } from "zod";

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
  audio_polish: z.boolean().default(false),
  visual_polish: z.boolean().default(false),
  ai_motion_graphics: z.boolean().default(false),
  video_bitrate: z.string().default("6M"),
  audio_bitrate: z.string().default("192k"),
  video_codec: z.string().default("libx264"),
  audio_codec: z.string().default("aac"),
  quality_preset: z.enum(["ultrafast", "superfast", "veryfast", "faster", "fast", "medium"]).default("fast"),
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
  if (aspectRatio === "9:16") {
    return {
      width: 1080,
      height: 1920,
      fps: 30,
      aspect_ratio: "9:16",
      burn_captions: true,
      audio_polish: false,
      visual_polish: false,
      ai_motion_graphics: false,
      video_bitrate: "6M",
      audio_bitrate: "192k",
      video_codec: "libx264",
      audio_codec: "aac",
      quality_preset: "fast",
    };
  }
  if (aspectRatio === "1:1") {
    return {
      width: 1080,
      height: 1080,
      fps: 30,
      aspect_ratio: "1:1",
      burn_captions: true,
      audio_polish: false,
      visual_polish: false,
      ai_motion_graphics: false,
      video_bitrate: "5M",
      audio_bitrate: "192k",
      video_codec: "libx264",
      audio_codec: "aac",
      quality_preset: "fast",
    };
  }
  return {
    width: 1920,
    height: 1080,
    fps: 30,
    aspect_ratio: "16:9",
    burn_captions: true,
    audio_polish: false,
    visual_polish: false,
    ai_motion_graphics: false,
    video_bitrate: "6M",
    audio_bitrate: "192k",
    video_codec: "libx264",
    audio_codec: "aac",
    quality_preset: "fast",
  };
}

export function validateTimeline(timeline: unknown): { success: true; data: Timeline } | { success: false; errors: string[] } {
  const result = TimelineSchema.safeParse(timeline);
  if (result.success) {
    return { success: true, data: result.data };
  }
  const errors = result.error.errors.map((e) => `${e.path.join(".") || "root"}: ${e.message}`);
  return { success: false, errors };
}
