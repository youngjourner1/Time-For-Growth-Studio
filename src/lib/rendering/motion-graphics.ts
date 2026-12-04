export type MotionGraphicCue = {
  scene_number: number;
  text: string;
};

export function createDefaultMotionGraphicText(
  value: string | null | undefined,
): string | undefined {
  const text = value
    ?.replace(/[^\p{L}\p{N}\s,.'!?-]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 42);
  return text && text.length >= 3 ? text : undefined;
}

export function createMotionGraphicMap(
  cues: MotionGraphicCue[],
  sceneNumbers: number[],
): Record<number, string> {
  const validSceneNumbers = new Set(sceneNumbers);
  const result: Record<number, string> = {};

  for (const cue of cues) {
    if (!Number.isInteger(cue.scene_number) || !validSceneNumbers.has(cue.scene_number)) {
      throw new Error("The AI returned a motion graphic for an unknown scene.");
    }
    if (Object.hasOwn(result, cue.scene_number)) {
      throw new Error("The AI returned duplicate motion graphics for a scene.");
    }

    const text = cue.text
      .replace(/[^\p{L}\p{N}\s,.'!?-]/gu, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 42);
    if (text.length < 2) throw new Error("The AI returned an empty motion graphic.");
    result[cue.scene_number] = text;
  }

  if (Object.keys(result).length === 0) {
    throw new Error("The AI did not return any usable motion graphics.");
  }
  return result;
}
