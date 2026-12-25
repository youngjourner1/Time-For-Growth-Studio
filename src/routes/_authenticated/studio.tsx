import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { deleteProject, getWorkspace } from "@/lib/studio.functions";
import { isIncomplete } from "@/lib/pipeline-runner";
import { ContinueButton } from "@/components/ContinueButton";

export const Route = createFileRoute("/_authenticated/studio")({
  head: () => ({
    meta: [
      { title: "Dashboard — Time-For-Growth-Studio" },
      {
        name: "description",
        content: "Every project, its pipeline progress and what still needs your attention.",
      },
      { property: "og:title", content: "Studio dashboard" },
      {
        property: "og:description",
        content: "Track scripts, storyboards, images and YouTube packs.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Dashboard,
});

const STAGES = [
  "foundation",
  "script",
  "fact_check",
  "storyboard",
  "metadata",
  "captions",
  "qc",
] as const;
const LABELS: Record<string, string> = {
  foundation: "Research",
  script: "Script",
  fact_check: "Fact check",
  storyboard: "Storyboard",
  metadata: "YouTube",
  captions: "Captions",
  qc: "Quality",
};

const SHORT_STAGES = [
  "short_hook",
  "short_script",
  "short_storyboard",
  "short_metadata",
  "short_captions",
  "short_qc",
] as const;
const SHORT_LABELS: Record<string, string> = {
  short_hook: "Hook",
  short_script: "Script",
  short_storyboard: "Storyboard",
  short_metadata: "Metadata",
  short_captions: "Captions",
  short_qc: "QC",
};

function Dashboard() {
  const { data, isLoading, error } = useQuery({
    queryKey: ["workspace"],
    queryFn: () => getWorkspace(),
  });
  const qc = useQueryClient();
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const removeProject = async (e: React.MouseEvent, id: string, title: string) => {
    e.preventDefault();
    e.stopPropagation();
    if (
      !window.confirm(
        `Delete "${title}"? This removes the project and all its scenes, scripts and metadata. This cannot be undone.`,
      )
    )
      return;
    setDeletingId(id);
    try {
      await deleteProject({ data: { id } });
      qc.setQueryData(["workspace"], (current: unknown) => {
        if (!current || typeof current !== "object") return current;
        const workspace = current as {
          projects?: Array<{ id: string }>;
          sceneStats?: Array<{ project_id: string }>;
        };
        return {
          ...workspace,
          projects: (workspace.projects ?? []).filter((project) => project.id !== id),
          sceneStats: (workspace.sceneStats ?? []).filter((scene) => scene.project_id !== id),
        };
      });
      await qc.invalidateQueries({ queryKey: ["workspace"] });
    } catch (err) {
      window.alert((err as Error).message);
    } finally {
      setDeletingId(null);
    }
  };

  if (isLoading)
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading your studio…
      </p>
    );
  if (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("schema cache") || message.includes("Could not find the table")) {
      return (
        <div role="alert" className="max-w-2xl space-y-3 rounded-md border border-border p-5">
          <h1 className="font-display text-xl">DATABASE SETUP REQUIRED</h1>
          <p className="text-sm text-muted-foreground">
            This Supabase project is missing app tables or the authenticated project schema. In
            Supabase Dashboard, open SQL Editor and apply all files in{" "}
            <code>drizzle/migrations</code> in numeric order from <code>0000</code> through the
            latest migration. Do not delete or recreate existing projects.
          </p>
          <button
            type="button"
            onClick={() => void qc.invalidateQueries({ queryKey: ["workspace"] })}
            className="rounded-md bg-foreground px-4 py-2 text-sm font-semibold text-background"
          >
            Retry database connection
          </button>
        </div>
      );
    }
    return <p className="text-sm text-destructive">{message}</p>;
  }

  const projects = data?.projects ?? [];
  const scenesByProject = new Map<string, number>();
  for (const s of data?.sceneStats ?? []) {
    scenesByProject.set(s.project_id, (scenesByProject.get(s.project_id) ?? 0) + 1);
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-3xl tracking-tight">YOUR PROJECTS</h1>
        <Link
          to="/create"
          className="inline-flex items-center gap-2 rounded-md bg-foreground px-4 py-2 text-sm font-semibold text-background"
        >
          <Plus className="h-4 w-4" /> Create new video
        </Link>
      </div>

      {projects.length === 0 && (
        <p className="mt-8 rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">
          Nothing here yet. Start with an idea and the studio will build the whole episode pack
          around it.
        </p>
      )}

      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        {projects.map((p) => {
          const pipeline = (p.pipeline ?? {}) as Record<string, unknown>;
          const isShort = pipeline["type"] === "standalone_short";
          const currentStages = isShort ? SHORT_STAGES : STAGES;
          const currentLabels = isShort ? SHORT_LABELS : LABELS;
          const qcKey = isShort ? "short_qc" : "qc";
          const done = currentStages.filter((s) => pipeline[s]).length;

          return (
            <div
              key={p.id}
              className="relative rounded-xl border border-border bg-card p-5 transition-colors hover:border-foreground"
            >
              <Link to="/projects/$id" params={{ id: p.id }} className="block pr-10">
                <div className="flex flex-wrap items-center gap-2">
                  {isShort && (
                    <span className="rounded bg-primary/15 text-primary text-[10px] font-mono px-1.5 py-0.5 uppercase tracking-wider font-semibold">
                      ⚡ Standalone Short
                    </span>
                  )}
                  <p className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
                    {isShort ? "60s Vertical" : `${p.duration_minutes} min`} ·{" "}
                    {p.content_pillar ?? "no pillar"} · {scenesByProject.get(p.id) ?? 0} scenes
                  </p>
                </div>
                <div className="mt-2">
                  <h2 className="font-display text-lg leading-tight tracking-tight">{p.title}</h2>
                </div>
                <div className="mt-4 h-1.5 w-full rounded-full bg-secondary">
                  <div
                    className="h-1.5 rounded-full bg-foreground"
                    style={{ width: `${(done / currentStages.length) * 100}%` }}
                  />
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {currentStages.map((s) => (
                    <span
                      key={s}
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                        pipeline[s]
                          ? "border-foreground text-foreground"
                          : "border-border text-muted-foreground"
                      }`}
                    >
                      {currentLabels[s]}
                    </span>
                  ))}
                </div>
              </Link>
              <button
                type="button"
                aria-label="Delete project"
                title="Delete project"
                disabled={deletingId === p.id}
                onClick={(e) => void removeProject(e, p.id, p.title)}
                className="absolute right-3 top-3 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-destructive disabled:opacity-50"
              >
                {deletingId === p.id ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Trash2 className="h-4 w-4" />
                )}
              </button>
              {(isIncomplete(pipeline) || pipeline[qcKey] === "NEEDS_ATTENTION") && (
                <div className="mt-4">
                  <ContinueButton projectId={p.id} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
