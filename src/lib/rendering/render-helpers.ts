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
    motion_graphics_version: 3,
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
