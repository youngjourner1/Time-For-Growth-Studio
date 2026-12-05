import type { CaptionWord } from "@/lib/rendering/timeline";

export type SubtitleCue = {
  index: number;
  start: number;
  end: number;
  text: string;
};

function parseTimestampToSeconds(raw: string): number {
  const cleaned = raw.trim().replace(",", ".");
  const parts = cleaned.split(":");
  if (parts.length === 3) {
    return (
      parseInt(parts[0]!, 10) * 3600 +
      parseInt(parts[1]!, 10) * 60 +
      parseFloat(parts[2]!)
    );
  }
  if (parts.length === 2) {
    return parseInt(parts[0]!, 10) * 60 + parseFloat(parts[1]!);
  }
  return 0;
}

/**
 * Parses SRT or WebVTT subtitle content into normalized time-coded cues.
 */
export function parseSubtitleCues(content: string): SubtitleCue[] {
  const normalized = content.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;
    if (lines[0] === "WEBVTT" || lines[0]?.startsWith("NOTE")) continue;

    const timeLineIndex = lines.findIndex((line) => line.includes("-->"));
    if (timeLineIndex === -1) continue;

    const timeLine = lines[timeLineIndex]!;
    const match =
      /((?:\d{1,2}:)?\d{2}:\d{2}[,.]\d{3})\s*-->\s*((?:\d{1,2}:)?\d{2}:\d{2}[,.]\d{3})/.exec(
        timeLine,
      );
    if (!match) continue;

    const start = parseTimestampToSeconds(match[1]!);
    const end = parseTimestampToSeconds(match[2]!);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;

    const text = lines
      .slice(timeLineIndex + 1)
      .join(" ")
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!text) continue;

    const parsedIndex =
      timeLineIndex > 0 && /^\d+$/.test(lines[0]!)
        ? parseInt(lines[0]!, 10)
        : cues.length + 1;
    cues.push({ index: parsedIndex, start, end, text });
  }

  return cues;
}

function formatSrtTimestamp(seconds: number): string {
  const clamped = Math.max(0, seconds);
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const secs = Math.floor(clamped % 60);
  const ms = Math.round((clamped - Math.floor(clamped)) * 1000);
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

export function serializeCuesToSrt(cues: { start: number; end: number; text: string }[]): string {
  return cues
    .filter((cue) => cue.text.trim() && cue.end > cue.start)
    .map(
      (cue, idx) =>
        `${idx + 1}\n${formatSrtTimestamp(cue.start)} --> ${formatSrtTimestamp(cue.end)}\n${cue.text.trim()}`,
    )
    .join("\n\n");
}

/**
 * Splits a scene's narration into crisp 3-5 word kinetic caption chunks
 * spaced proportionally over the scene's local duration (0 .. durationSeconds).
 */
export function splitNarrationIntoCaptionChunks(
  text: string,
  durationSeconds: number,
  maxWordsPerChunk = 4,
): CaptionWord[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (!words.length || durationSeconds <= 0) return [];

  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += maxWordsPerChunk) {
    chunks.push(words.slice(i, i + maxWordsPerChunk).join(" "));
  }

  const totalChars = chunks.reduce((sum, c) => sum + Math.max(4, c.length), 0);
  let cursor = 0;
  return chunks.map((chunk, idx) => {
    const share = Math.max(4, chunk.length) / totalChars;
    const isLast = idx === chunks.length - 1;
    const len = isLast
      ? Math.max(0.2, durationSeconds - cursor)
      : Math.max(0.35, durationSeconds * share);
    const start = Math.round(cursor * 100) / 100;
    const end = isLast
      ? Math.round(durationSeconds * 100) / 100
      : Math.round((cursor + len) * 100) / 100;
    cursor = end;
    return { word: chunk, start, end };
  });
}

/**
 * Projects timed voiceover subtitle cues overlapping [sceneStart, sceneEnd] into
 * local scene-relative kinetic caption chunks, or splits scene narration cleanly.
 */
export function buildSceneCaptionChunks(
  cues: SubtitleCue[],
  sceneStart: number,
  sceneEnd: number,
  fallbackNarration: string,
  durationSeconds: number,
  maxWordsPerChunk = 4,
): CaptionWord[] {
  const overlapping = cues.filter((cue) => cue.end > sceneStart + 0.05 && cue.start < sceneEnd - 0.05);
  if (overlapping.length >= 2) {
    const localChunks: CaptionWord[] = [];
    for (const cue of overlapping) {
      const clippedStart = Math.max(sceneStart, cue.start) - sceneStart;
      const clippedEnd = Math.min(sceneEnd, cue.end) - sceneStart;
      const span = clippedEnd - clippedStart;
      if (span <= 0.08) continue;

      const words = cue.text.split(/\s+/).filter(Boolean);
      if (words.length <= maxWordsPerChunk) {
        localChunks.push({
          word: cue.text,
          start: Math.round(clippedStart * 100) / 100,
          end: Math.round(clippedEnd * 100) / 100,
        });
      } else {
        const subChunks = splitNarrationIntoCaptionChunks(cue.text, span, maxWordsPerChunk);
        for (const sub of subChunks) {
          localChunks.push({
            word: sub.word,
            start: Math.round((clippedStart + sub.start) * 100) / 100,
            end: Math.round((clippedStart + sub.end) * 100) / 100,
          });
        }
      }
    }
    if (localChunks.length > 0) return localChunks;
  }

  return fallbackNarration.trim()
    ? splitNarrationIntoCaptionChunks(fallbackNarration, durationSeconds, maxWordsPerChunk)
    : [];
}
