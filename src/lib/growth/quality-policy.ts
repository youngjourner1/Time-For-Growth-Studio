export type EditorialFinding = {
  verdict: "PASS" | "WARN" | "FAIL";
  area?: string;
  note?: string;
};

export function hasBlockingEditorialFinding(findings: readonly EditorialFinding[]): boolean {
  return findings.some((finding) => finding.verdict === "FAIL");
}

export function getConfiguredShortCount(value: unknown): number {
  if (value === undefined || value === null) return 3;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 10) {
    throw new Error("Configured short-form count must be an integer from 1 to 10.");
  }
  return value;
}
