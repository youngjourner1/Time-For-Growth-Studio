import crypto from "node:crypto";
import type {
  CaptionPosition,
  CaptionSize,
  CaptionStyle,
  TimelineScene,
  VisualFinish,
} from "./timeline";

export async function mapConcurrentOrdered<T, R>(
  items: readonly T[],
  concurrency: number,
  mapper: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  const workerCount = Math.min(items.length, Math.max(1, Math.floor(concurrency)));
  let nextIndex = 0;
  let firstError: unknown;

  const worker = async () => {
    while (firstError === undefined) {
      const index = nextIndex++;
      if (index >= items.length) return;
      try {
        results[index] = await mapper(items[index]!, index);
      } catch (error) {
        firstError = error;
      }
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  if (firstError !== undefined) throw firstError;
  return results;
}

export function getSceneCacheKey(
  scene: TimelineScene,
  width: number,
  height: number,
  fps: number,
  visualPolish = false,
  visualFinish: VisualFinish = "standard",
  kineticCaptions = true,
  qualityPreset = "fast",
  captionPosition: CaptionPosition = "bottom",
  captionStyle: CaptionStyle = "box",
  captionSize: CaptionSize = "md",
): string {
  const payload = {
    image_hash: scene.asset_hash || scene.image_path,
    duration: scene.duration_seconds,
    camera_motion: scene.camera_motion,
    caption: scene.caption_text,
    caption_words: kineticCaptions ? scene.caption_words : undefined,
    caption_position: captionPosition,
    caption_style: captionStyle,
    caption_size: captionSize,
    motion_graphic: scene.motion_graphic_text,
    motion_graphics_version: 4,
    skia_enabled: process.env["RENDER_DISABLE_SKIA"] !== "true",
    animation_spec: scene.animation_spec,
    visual_polish: visualPolish,
    visual_finish: visualFinish,
    kinetic_captions: kineticCaptions,
    quality_preset: qualityPreset,
    width,
    height,
    fps,
  };
  return crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 16);
}

/**
 * Maps a visual finish preset into safe FFmpeg filter steps.
 */
export function buildVisualFinishFilter(visualFinish: VisualFinish, visualPolish: boolean): string {
  const filters: string[] = [];
  if (visualFinish === "minimal_crisp") {
    filters.push("eq=contrast=1.08:saturation=0.95", "unsharp=5:5:0.35:3:3:0.0");
  } else if (visualFinish === "warm_paper") {
    filters.push("eq=contrast=1.03:saturation=1.06", "colorbalance=rs=0.04:gs=0.02:bs=-0.03");
  } else if (visualFinish === "retro_tv") {
    filters.push("eq=contrast=1.08:saturation=0.92", "drawgrid=w=0:h=4:t=1:c=black@0.20", "vignette=PI/5");
  } else if (visualFinish === "survival_noir") {
    filters.push("eq=contrast=1.14:brightness=-0.03:saturation=0.78", "vignette=PI/4");
  } else if (visualPolish) {
    filters.push("eq=contrast=1.04:saturation=1.06", "unsharp=5:5:0.25:3:3:0.0");
  }
  return filters.length ? `,${filters.join(",")}` : "";
}
