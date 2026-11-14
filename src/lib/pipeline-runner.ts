import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { getBackgroundStatus, startBackground } from "@/lib/background.functions";

export type Step = {
  key: string;
  label: string;
  state: "waiting" | "running" | "done" | "failed";
  note?: string | undefined;
};

export const PIPELINE_STEPS: Step[] = [
  { key: "foundation", label: "Research, audience and original angle", state: "waiting" },
  { key: "script", label: "Writing the script", state: "waiting" },
  { key: "fact_check", label: "Fact-checking the claims", state: "waiting" },
  { key: "storyboard", label: "Building the storyboard", state: "waiting" },
  { key: "metadata", label: "YouTube title, description, tags, hashtags, chapters", state: "waiting" },
  { key: "shorts", label: "Create 3 short-form video packages", state: "waiting" },
  { key: "captions", label: "Captions file", state: "waiting" },
  { key: "qc", label: "Final quality control", state: "waiting" },
];

export const STANDALONE_SHORT_STEPS: Step[] = [
  { key: "short_hook", label: "Viral hook and retention angle", state: "waiting" },
  { key: "short_script", label: "Writing 60s vertical script", state: "waiting" },
  { key: "short_storyboard", label: "Building 9:16 vertical storyboard", state: "waiting" },
  { key: "short_metadata", label: "Shorts & Reels metadata pack", state: "waiting" },
  { key: "short_captions", label: "Fast-paced vertical captions", state: "waiting" },
  { key: "short_qc", label: "Short-form quality check", state: "waiting" },
];

export const PIPELINE_KEYS = PIPELINE_STEPS.map((s) => s.key);
export const STANDALONE_SHORT_KEYS = STANDALONE_SHORT_STEPS.map((s) => s.key);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Starts (or resumes) production on the server. Work keeps going even if the
 * browser is closed or you leave the page; this hook only shows progress.
 */
export function usePipelineRunner() {
  const start = useServerFn(startBackground);
  const status = useServerFn(getBackgroundStatus);

  const [steps, setSteps] = useState<Step[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const set = (key: string, patch: Partial<Step>) =>
    setSteps((prev) => prev.map((s) => (s.key === key ? { ...s, ...patch } : s)));

  const run = async (
    projectId: string,
    prefix: Step[] = [],
    pipelineType?: "long_form" | "standalone_short",
  ) => {
    setError("");
    setBusy(true);
    const initialSteps =
      pipelineType === "standalone_short" ? STANDALONE_SHORT_STEPS : PIPELINE_STEPS;
    setSteps([...prefix, ...initialSteps.map((s) => ({ ...s }))]);
    try {
      await start({ data: { projectId } });
      for (;;) {
        const st = await status({ data: { projectId } });
        const p = st.pipeline;
        const isShort = p["type"] === "standalone_short" || pipelineType === "standalone_short";
        const targetSteps = isShort ? STANDALONE_SHORT_STEPS : PIPELINE_STEPS;
        const targetKeys = isShort ? STANDALONE_SHORT_KEYS : PIPELINE_KEYS;
        const qcKey = isShort ? "short_qc" : "qc";

        let marked = false;
        setSteps((prev) => {
          const hasKeys = prev.some((s) => targetKeys.includes(s.key));
          const base = hasKeys ? prev : [...prefix, ...targetSteps.map((s) => ({ ...s }))];

          return base.map((s): Step => {
            if (!targetKeys.includes(s.key)) return s;
            if (p[s.key] && !(s.key === qcKey && p[s.key] === "NEEDS_ATTENTION")) {
              return { ...s, state: "done" as const, note: undefined };
            }
            if (s.key === qcKey && p[s.key] === "NEEDS_ATTENTION") {
              return {
                ...s,
                state: "failed" as const,
                note: "Quality control found issues that need review.",
              };
            }
            if (!marked) {
              marked = true;
              return {
                ...s,
                state: (st.status === "failed" ? "failed" : "running") as Step["state"],
                note: st.note ?? undefined,
              };
            }
            return { ...s, state: "waiting" as const, note: undefined };
          });
        });
        if (st.status === "done") return p[qcKey] !== "NEEDS_ATTENTION";
        if (st.status === "failed") throw new Error(st.error ?? "A step kept failing.");
        if (st.status !== "running") return false;
        await sleep(4000);
        await start({ data: { projectId, nudge: true } }).catch(() => {});
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  return { steps, setSteps, set, busy, setBusy, error, setError, run };
}

export function isIncomplete(pipeline: Record<string, unknown> | null | undefined) {
  const p = pipeline ?? {};
  if (p["type"] === "standalone_short") {
    return STANDALONE_SHORT_KEYS.some((k) => !p[k] || (k === "short_qc" && p[k] === "NEEDS_ATTENTION"));
  }
  return PIPELINE_KEYS.some((k) => !p[k] || (k === "qc" && p[k] === "NEEDS_ATTENTION"));
}
