import { z } from "zod";

export const AnimationPresetSchema = z.enum([
  "photo_reveal",
  "parallax_portrait",
  "map_route",
  "historical_timeline",
  "statistics",
  "quote_card",
  "diagram_build",
  "tactical_movement",
  "document_reveal",
  "chapter_transition",
  "branded_intro_outro",
  "three_d_camera_orbit",
]);
const FallbackPresetSchema = z.enum([
  "photo_reveal",
  "parallax_portrait",
  "map_route",
  "historical_timeline",
  "statistics",
  "quote_card",
  "diagram_build",
  "tactical_movement",
  "document_reveal",
  "chapter_transition",
  "branded_intro_outro",
]);

export const SceneAnimationSpecSchema = z.object({
  engine: z.enum(["image_motion", "motion_graphics", "three_d", "lottie_overlay", "ai_video"]),
  preset: AnimationPresetSchema,
  duration_seconds: z.number().positive(),
  aspect_ratio: z.enum(["16:9", "9:16", "1:1"]),
  assets: z.array(
    z.object({
      asset_id: z.string().uuid().optional(),
      role: z.string().min(1).max(80),
      required: z.boolean(),
      rights_status: z.enum(["approved", "needs_review", "blocked", "expired", "unknown"]),
    }),
  ),
  text_layers: z.array(
    z.object({
      text: z.string().max(120),
      start_seconds: z.number().nonnegative(),
      end_seconds: z.number().positive(),
    }),
  ),
  camera: z.object({
    motion: z
      .enum(["static", "zoom_in", "zoom_out", "pan_left", "pan_right", "pan_up", "pan_down"])
      .optional(),
    zoom_factor: z.number().min(1).max(1.5),
  }),
  narration_timing: z.object({
    start_seconds: z.number().nonnegative(),
    end_seconds: z.number().positive(),
  }),
  transition: z.object({
    type: z.enum(["cut", "fade", "crossfade"]),
    duration_seconds: z.number().nonnegative(),
  }),
  fallback_preset: FallbackPresetSchema,
  qc_rules: z.array(
    z.enum(["asset_present", "text_within_safe_area", "fixed_frame_rate", "rights_approved"]),
  ),
});

export type AnimationPreset = z.infer<typeof AnimationPresetSchema>;
export type SceneAnimationSpec = z.infer<typeof SceneAnimationSpecSchema>;
export type RenderedAnimationEngine = "image_motion" | "motion_graphics";

const PRESET_CAMERA_MOTION: Record<AnimationPreset, SceneAnimationSpec["camera"]["motion"]> = {
  photo_reveal: "zoom_in",
  parallax_portrait: "pan_right",
  map_route: "pan_left",
  historical_timeline: "pan_right",
  statistics: "static",
  quote_card: "static",
  diagram_build: "pan_up",
  tactical_movement: "pan_right",
  document_reveal: "pan_down",
  chapter_transition: "zoom_out",
  branded_intro_outro: "static",
  three_d_camera_orbit: "zoom_in",
};

const SUPPORTED_PRESETS = new Set<AnimationPreset>([
  "photo_reveal",
  "parallax_portrait",
  "map_route",
  "historical_timeline",
  "statistics",
  "quote_card",
  "diagram_build",
  "tactical_movement",
  "document_reveal",
  "chapter_transition",
  "branded_intro_outro",
]);

export function inferAnimationPreset(description: string): AnimationPreset {
  const text = description.toLowerCase();
  if (/map|route|journey/.test(text)) return "map_route";
  if (/timeline|era|histor/.test(text)) return "historical_timeline";
  if (/statistic|number|data/.test(text)) return "statistics";
  if (/quote|statement|speech/.test(text)) return "quote_card";
  if (/diagram|process|steps/.test(text)) return "diagram_build";
  if (/tactic|formation|movement/.test(text)) return "tactical_movement";
  if (/document|letter|archive/.test(text)) return "document_reveal";
  if (/chapter|transition|intro|outro/.test(text)) return "chapter_transition";
  if (/portrait|person|character/.test(text)) return "parallax_portrait";
  return "photo_reveal";
}

export function resolveSceneAnimation(spec: SceneAnimationSpec): {
  engine: RenderedAnimationEngine;
  preset: AnimationPreset;
  cameraMotion: SceneAnimationSpec["camera"]["motion"];
  fallbackApplied: boolean;
  warning: string | null;
} {
  const engineSupported = spec.engine === "image_motion" || spec.engine === "motion_graphics";
  const presetSupported = SUPPORTED_PRESETS.has(spec.preset);
  const fallbackApplied = !engineSupported || !presetSupported;
  const preset = fallbackApplied ? spec.fallback_preset : spec.preset;
  const engine: RenderedAnimationEngine =
    engineSupported && spec.engine === "motion_graphics" ? "motion_graphics" : "image_motion";
  return {
    engine: fallbackApplied ? "image_motion" : engine,
    preset,
    cameraMotion: spec.camera.motion ?? PRESET_CAMERA_MOTION[preset],
    fallbackApplied,
    warning: fallbackApplied
      ? `${spec.engine}/${spec.preset} is not available in the FFmpeg renderer; using ${preset}.`
      : null,
  };
}
