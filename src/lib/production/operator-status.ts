export type OperatorStatus = {
  tone: "waiting" | "failed" | "progress";
  title: string;
  detail: string;
};

/** Turns a persisted production error or handoff note into the next thing a person should do. */
export function describeOperatorStatus(message: string | null | undefined): OperatorStatus | null {
  const detail = message?.trim() ?? "";
  if (!detail) return null;
  const normalized = detail.toLowerCase();

  if (/approve/.test(normalized) && /research/.test(normalized)) {
    return {
      tone: "waiting",
      title: "Waiting for research approval",
      detail:
        "Open Sources & Rights, review the package, and approve it. Script writing starts on the next tick.",
    };
  }
  if (/editorial quality|needs_attention|quality failures/.test(normalized)) {
    return {
      tone: "waiting",
      title: "Waiting on editorial QC",
      detail,
    };
  }
  if (/rights/.test(normalized)) {
    return {
      tone: "waiting",
      title: "Waiting on rights review",
      detail,
    };
  }
  if (/auto voiceover and render is off/.test(normalized)) {
    return {
      tone: "progress",
      title: "QC finished, render not queued",
      detail,
    };
  }
  if (/voiceover and render continue/.test(normalized) || normalized.startsWith("auto render:")) {
    return {
      tone: "progress",
      title: "Render handoff in progress",
      detail,
    };
  }
  if (/could not queue|auto render/.test(normalized)) {
    return {
      tone: "failed",
      title: "Auto render did not finish",
      detail,
    };
  }
  return null;
}
