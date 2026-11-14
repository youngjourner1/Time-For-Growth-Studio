import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Check, Loader2, Play } from "lucide-react";
import { usePipelineRunner } from "@/lib/pipeline-runner";

export function ContinueButton({ projectId, showSteps = false }: { projectId: string; showSteps?: boolean }) {
  const qc = useQueryClient();
  const { run, busy, steps, error } = usePipelineRunner();
  const current = steps.find((s) => s.state === "running");

  const go = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    await run(projectId);
    await qc.invalidateQueries({ queryKey: ["workspace"] });
    await qc.invalidateQueries({ queryKey: ["project", projectId] });
  };

  return (
    <div>
      <button
        type="button"
        onClick={go}
        disabled={busy}
        className="inline-flex items-center gap-2 rounded-md bg-foreground px-4 py-2 text-xs font-semibold text-background disabled:opacity-60"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
        {busy ? `Working: ${current?.label ?? "checking progress"}…` : "Continue project"}
      </button>
      {current?.note && busy && <p className="mt-1 text-xs text-muted-foreground">{current.note}</p>}
      {error && (
        <p className="mt-2 flex items-start gap-1 text-xs text-destructive">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {error} — tap Continue to retry.
        </p>
      )}
      {showSteps && steps.length > 0 && (
        <ul className="mt-3 grid gap-1.5 text-xs">
          {steps.map((s) => (
            <li key={s.key} className="flex items-center gap-2">
              {s.state === "done" ? (
                <Check className="h-3.5 w-3.5" />
              ) : s.state === "running" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : s.state === "failed" ? (
                <AlertCircle className="h-3.5 w-3.5 text-destructive" />
              ) : (
                <span className="block h-3.5 w-3.5 rounded-full border border-border" />
              )}
              <span className={s.state === "waiting" ? "text-muted-foreground" : ""}>{s.label}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
