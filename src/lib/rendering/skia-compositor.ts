import fs from "node:fs/promises";
import path from "node:path";
import type {
  CaptionPosition,
  CaptionSize,
  CaptionStyle,
  TimelineScene,
  VisualFinish,
} from "./timeline.ts";

export type SkiaOverlayState = {
  pngPath: string;
  startSeconds: number;
  endSeconds: number;
};

type CanvasRenderingContext2DLike = {
  clearRect: (x: number, y: number, w: number, h: number) => void;
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  font: string;
  textAlign: string;
  textBaseline: string;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetY: number;
  beginPath: () => void;
  roundRect: (x: number, y: number, w: number, h: number, radii: number) => void;
  fill: () => void;
  stroke: () => void;
  measureText: (text: string) => { width: number };
  fillText: (text: string, x: number, y: number) => void;
  strokeText: (text: string, x: number, y: number) => void;
  createLinearGradient: (x0: number, y0: number, x1: number, y1: number) => {
    addColorStop: (offset: number, color: string) => void;
  };
  save: () => void;
  restore: () => void;
};

type SkiaModuleLike = {
  createCanvas: (w: number, h: number) => {
    getContext: (type: "2d") => CanvasRenderingContext2DLike;
    toBuffer: (mime: "image/png") => Buffer;
  };
};

let cachedSkiaPromise: Promise<SkiaModuleLike | null> | null = null;

export async function loadSkiaModule(): Promise<SkiaModuleLike | null> {
  if (process.env["RENDER_DISABLE_SKIA"] === "true") return null;
  if (!cachedSkiaPromise) {
    cachedSkiaPromise = (async () => {
      try {
        const modName = "@napi-rs/canvas";
        const mod = (await import(/* @vite-ignore */ modName)) as unknown as SkiaModuleLike;
        return typeof mod.createCanvas === "function" ? mod : null;
      } catch {
        return null;
      }
    })();
  }
  return cachedSkiaPromise;
}

const FINISH_PALETTES: Record<
  VisualFinish,
  { accent: string; accentEnd: string; cardBg: string; border: string; badgeText: string }
> = {
  standard: {
    accent: "#22d3ee",
    accentEnd: "#3b82f6",
    cardBg: "rgba(15, 23, 42, 0.86)",
    border: "rgba(56, 189, 248, 0.45)",
    badgeText: "#67e8f9",
  },
  minimal_crisp: {
    accent: "#60a5fa",
    accentEnd: "#818cf8",
    cardBg: "rgba(17, 24, 39, 0.86)",
    border: "rgba(96, 165, 250, 0.4)",
    badgeText: "#93c5fd",
  },
  warm_paper: {
    accent: "#fbbf24",
    accentEnd: "#f97316",
    cardBg: "rgba(41, 24, 8, 0.88)",
    border: "rgba(251, 191, 36, 0.45)",
    badgeText: "#fde68a",
  },
  retro_tv: {
    accent: "#f472b6",
    accentEnd: "#c084fc",
    cardBg: "rgba(32, 12, 66, 0.88)",
    border: "rgba(244, 114, 182, 0.45)",
    badgeText: "#f9a8d4",
  },
  survival_noir: {
    accent: "#4ade80",
    accentEnd: "#10b981",
    cardBg: "rgba(5, 26, 15, 0.90)",
    border: "rgba(74, 222, 128, 0.45)",
    badgeText: "#86efac",
  },
};

function wrapLines(
  ctx: CanvasRenderingContext2DLike,
  text: string,
  maxWidth: number,
  maxLines = 3,
): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (!words.length) return [];
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) break;
    }
  }
  const usedWordsCount =
    lines.join(" ").split(" ").filter(Boolean).length +
    (current ? current.split(" ").filter(Boolean).length : 0);
  if (usedWordsCount < words.length) {
    const remaining = [current, ...words.slice(usedWordsCount)].filter(Boolean).join(" ");
    lines.push(remaining);
  } else if (current) {
    lines.push(current);
  }
  return lines.slice(0, maxLines);
}

/**
 * Computes discrete non-overlapping overlay intervals inside a scene (0 .. scene.duration_seconds)
 * pairing any caption cue changes with the opening motion-graphic banner window.
 */
export function buildOverlayIntervals(
  scene: TimelineScene,
  burnCaptions: boolean,
  kineticCaptions: boolean,
  motionGraphicText?: string,
): Array<{ start: number; end: number; captionText: string; showMotionCard: boolean }> {
  const duration = Math.max(0.2, scene.duration_seconds);
  const mgText = motionGraphicText?.trim() ?? "";
  const mgEnd = mgText ? Math.min(4.5, Math.max(1.0, duration - 0.1)) : 0;

  type CaptionSegment = { start: number; end: number; text: string };
  let captionSegments: CaptionSegment[] = [];

  if (burnCaptions) {
    if (kineticCaptions && scene.caption_words?.length) {
      captionSegments = scene.caption_words
        .map((c) => ({
          start: Math.max(0, Math.min(duration, c.start)),
          end: Math.max(0, Math.min(duration, c.end)),
          text: c.word.trim(),
        }))
        .filter((c) => c.text && c.end > c.start + 0.05);
    } else if (scene.caption_text?.trim()) {
      captionSegments = [{ start: 0, end: duration, text: scene.caption_text.trim() }];
    }
  }

  const boundaries = new Set<number>([0, duration]);
  if (mgEnd > 0.15 && mgEnd < duration - 0.05) {
    boundaries.add(Number(mgEnd.toFixed(2)));
  }
  for (const seg of captionSegments) {
    boundaries.add(Number(seg.start.toFixed(2)));
    boundaries.add(Number(seg.end.toFixed(2)));
  }

  const sorted = [...boundaries].sort((a, b) => a - b);
  const intervals: Array<{
    start: number;
    end: number;
    captionText: string;
    showMotionCard: boolean;
  }> = [];

  for (let i = 0; i < sorted.length - 1; i++) {
    const start = sorted[i]!;
    const end = sorted[i + 1]!;
    if (end - start < 0.05) continue;
    const mid = (start + end) / 2;
    const activeCaption =
      captionSegments.find((seg) => mid >= seg.start && mid <= seg.end)?.text ?? "";
    const showMotionCard = Boolean(mgText && mid >= 0.08 && mid <= mgEnd);
    if (!activeCaption && !showMotionCard) continue;
    intervals.push({ start, end, captionText: activeCaption, showMotionCard });
  }
  return intervals;
}

/**
 * Renders crisp Skia (GPU/Rust-backed 2D canvas) transparent PNG overlays for a scene.
 * Returns null if Skia canvas is unavailable so the renderer falls back cleanly to FFmpeg drawtext.
 */
export async function renderSceneSkiaOverlays(input: {
  scene: TimelineScene;
  width: number;
  height: number;
  overlayDir: string;
  burnCaptions: boolean;
  kineticCaptions: boolean;
  captionPosition: CaptionPosition;
  captionStyle: CaptionStyle;
  captionSize: CaptionSize;
  visualFinish: VisualFinish;
  motionGraphicText?: string;
}): Promise<SkiaOverlayState[] | null> {
  const skia = await loadSkiaModule();
  if (!skia) return null;

  const intervals = buildOverlayIntervals(
    input.scene,
    input.burnCaptions,
    input.kineticCaptions,
    input.motionGraphicText,
  );
  if (intervals.length === 0) return [];

  await fs.mkdir(input.overlayDir, { recursive: true });
  const isPortrait = input.height > input.width;
  const palette = FINISH_PALETTES[input.visualFinish];
  const outputs: SkiaOverlayState[] = [];

  for (let idx = 0; idx < intervals.length; idx++) {
    const iv = intervals[idx]!;
    const canvas = skia.createCanvas(input.width, input.height);
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, input.width, input.height);

    // 1. Top Motion-Graphic Callout Card & Scene Index Pill
    if (iv.showMotionCard && input.motionGraphicText?.trim()) {
      const mgText = input.motionGraphicText.trim();
      const margin = Math.round(input.width * 0.05);
      const top = Math.round(input.height * 0.065);
      const fontSize = Math.max(20, Math.round(isPortrait ? input.width * 0.032 : input.height * 0.034));
      ctx.font = `700 ${fontSize}px "Inter", "Segoe UI", Arial, sans-serif`;
      const textWidth = ctx.measureText(mgText).width;
      const padX = Math.round(fontSize * 0.85);
      const padY = Math.round(fontSize * 0.45);
      const barWidth = 6;
      const cardW = Math.min(input.width - margin * 2 - 90, Math.round(textWidth + padX * 2 + barWidth + 10));
      const cardH = Math.round(fontSize * 1.35 + padY * 2);

      ctx.save();
      ctx.shadowColor = "rgba(0, 0, 0, 0.48)";
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 6;
      ctx.fillStyle = palette.cardBg;
      ctx.beginPath();
      ctx.roundRect(margin, top, cardW, cardH, 14);
      ctx.fill();
      ctx.restore();

      ctx.strokeStyle = palette.border;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(margin, top, cardW, cardH, 14);
      ctx.stroke();

      const grad = ctx.createLinearGradient(margin + 10, top + 8, margin + 10, top + cardH - 8);
      grad.addColorStop(0, palette.accent);
      grad.addColorStop(1, palette.accentEnd);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.roundRect(margin + 10, top + 9, barWidth, cardH - 18, 4);
      ctx.fill();

      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.font = `700 ${fontSize}px "Inter", "Segoe UI", Arial, sans-serif`;
      ctx.fillText(mgText, margin + 28, top + cardH / 2 + 1);

      // Scene badge pill on top right
      const badgeText = String(input.scene.scene_number).padStart(2, "0");
      const badgeFontSize = Math.max(15, Math.round(fontSize * 0.62));
      ctx.font = `800 ${badgeFontSize}px "Inter", "Segoe UI", Arial, sans-serif`;
      const badgeW = Math.round(ctx.measureText(badgeText).width + 24);
      const badgeH = Math.round(badgeFontSize * 1.9);
      const badgeX = input.width - margin - badgeW;
      ctx.fillStyle = palette.cardBg;
      ctx.beginPath();
      ctx.roundRect(badgeX, top, badgeW, badgeH, 999);
      ctx.fill();
      ctx.strokeStyle = palette.border;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(badgeX, top, badgeW, badgeH, 999);
      ctx.stroke();
      ctx.fillStyle = palette.badgeText;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(badgeText, badgeX + badgeW / 2, top + badgeH / 2 + 1);
    }

    // 2. Crisp Kinetic / Styled Subtitles via Skia
    if (iv.captionText) {
      const sizeMult = input.captionSize === "sm" ? 0.85 : input.captionSize === "lg" ? 1.22 : 1.0;
      const baseSize = isPortrait ? input.width * 0.052 : input.height * 0.044;
      const fontSize = Math.max(20, Math.round(baseSize * sizeMult));
      ctx.font = `800 ${fontSize}px "Inter", "Segoe UI", Arial, sans-serif`;

      const maxTextWidth = Math.round(input.width * 0.82);
      const lines = wrapLines(ctx, iv.captionText, maxTextWidth, 3);
      const lineHeight = Math.round(fontSize * 1.26);
      const totalTextH = lines.length * lineHeight;
      const widestLine = lines.reduce((m, line) => Math.max(m, ctx.measureText(line).width), 0);

      const boxPadX = Math.round(fontSize * 0.65);
      const boxPadY = Math.round(fontSize * 0.34);
      const boxW = Math.min(input.width - 40, Math.round(widestLine + boxPadX * 2));
      const boxH = Math.round(totalTextH + boxPadY * 2);

      const bottomMargin = isPortrait
        ? Math.round(input.height * 0.17)
        : Math.round(input.height * 0.075);
      const blockTopY =
        input.captionPosition === "top"
          ? Math.round(isPortrait ? input.height * 0.14 : input.height * 0.13)
          : input.captionPosition === "center"
            ? Math.round((input.height - boxH) / 2)
            : input.height - bottomMargin - boxH;
      const boxX = Math.round((input.width - boxW) / 2);

      if (input.captionStyle === "box" || input.captionStyle === "gold") {
        ctx.save();
        ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
        ctx.shadowBlur = 16;
        ctx.shadowOffsetY = 5;
        ctx.fillStyle =
          input.captionStyle === "gold" ? "rgba(10, 10, 14, 0.84)" : "rgba(9, 13, 24, 0.78)";
        ctx.beginPath();
        ctx.roundRect(boxX, blockTopY, boxW, boxH, 16);
        ctx.fill();
        ctx.restore();

        if (input.captionStyle === "gold") {
          ctx.strokeStyle = "rgba(250, 204, 21, 0.55)";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.roundRect(boxX, blockTopY, boxW, boxH, 16);
          ctx.stroke();
        }
      }

      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const textColor = input.captionStyle === "gold" ? "#fde047" : "#ffffff";

      for (let li = 0; li < lines.length; li++) {
        const lineY = blockTopY + boxPadY + lineHeight * li + lineHeight / 2;
        ctx.lineWidth = Math.max(4, Math.round(fontSize * 0.14));
        ctx.strokeStyle = "rgba(0, 0, 0, 0.88)";
        ctx.strokeText(lines[li]!, input.width / 2, lineY);
        ctx.fillStyle = textColor;
        ctx.fillText(lines[li]!, input.width / 2, lineY);
      }
    }

    const pngPath = path.join(input.overlayDir, `skia_s${input.scene.scene_number}_${idx}.png`);
    await fs.writeFile(pngPath, canvas.toBuffer("image/png"));
    outputs.push({
      pngPath,
      startSeconds: iv.start,
      endSeconds: iv.end,
    });
  }

  return outputs;
}
