import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { CheckCircle2, Clapperboard, Film, Loader2, Plus, Sparkles, Trash2, Zap } from "lucide-react";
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
  const [filter, setFilter] = useState<"all" | "long" | "short" | "attention">("all");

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
  const totalScenes = [...scenesByProject.values()].reduce((a, b) => a + b, 0);
  const shortCount = projects.filter(
    (p) => ((p.pipeline ?? {}) as Record<string, unknown>)["type"] === "standalone_short",
  ).length;
  const attentionCount = projects.filter((p) => {
    const pipeline = (p.pipeline ?? {}) as Record<string, unknown>;
    const qcKey = pipeline["type"] === "standalone_short" ? "short_qc" : "qc";
    return isIncomplete(pipeline) || pipeline[qcKey] === "NEEDS_ATTENTION";
  }).length;
  const completedCount = Math.max(0, projects.length - attentionCount);

  const filteredProjects = projects.filter((p) => {
    const pipeline = (p.pipeline ?? {}) as Record<string, unknown>;
    const isShort = pipeline["type"] === "standalone_short";
    const qcKey = isShort ? "short_qc" : "qc";
    if (filter === "short") return isShort;
    if (filter === "long") return !isShort;
    if (filter === "attention") return isIncomplete(pipeline) || pipeline[qcKey] === "NEEDS_ATTENTION";
    return true;
  });

  return (
    <div className="grid gap-6">
      {/* Studio Hero Header */}
      <div className="rounded-2xl border border-border bg-gradient-to-br from-card via-card to-primary/5 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-primary">
              <Sparkles className="h-3 w-3" /> Production Workspace
            </div>
            <h1 className="font-display text-3xl tracking-tight">YOUR PROJECTS</h1>
            <p className="text-sm text-muted-foreground">
              Manage every video pipeline, track QC readiness, or jump directly into the Studio editor.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              to="/render"
              className="inline-flex items-center gap-2 rounded-xl border border-border bg-background/80 px-4 py-2.5 text-xs font-semibold hover:bg-accent"
            >
              <Clapperboard className="h-4 w-4 text-primary" /> Open Studio
            </Link>
            <Link
              to="/create"
              className="inline-flex items-center gap-2 rounded-xl bg-foreground px-4 py-2.5 text-xs font-semibold text-background hover:opacity-90"
            >
              <Plus className="h-4 w-4" /> Create New Video
            </Link>
          </div>
        </div>

        {/* Live Metrics Strip */}
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-border/80 bg-background/70 p-3.5">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              Total Projects
            </p>
            <p className="mt-1 text-2xl font-bold">{projects.length}</p>
          </div>
          <div className="rounded-xl border border-border/80 bg-background/70 p-3.5">
            <p className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              <CheckCircle2 className="h-3 w-3 text-emerald-500" /> Ready / Complete
            </p>
            <p className="mt-1 text-2xl font-bold">{completedCount}</p>
          </div>
          <div className="rounded-xl border border-border/80 bg-background/70 p-3.5">
            <p className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              <Zap className="h-3 w-3 text-amber-500" /> Needs Action
            </p>
            <p className="mt-1 text-2xl font-bold">{attentionCount}</p>
          </div>
          <div className="rounded-xl border border-border/80 bg-background/70 p-3.5">
            <p className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              <Film className="h-3 w-3 text-primary" /> Scenes Built
            </p>
            <p className="mt-1 text-2xl font-bold">{totalScenes}</p>
          </div>
        </div>
      </div>

      {/* Filter Pills */}
      {projects.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ["all", `All (${projects.length})`],
              ["long", `Long-Form (${projects.length - shortCount})`],
              ["short", `Shorts (${shortCount})`],
              ["attention", `Needs Action (${attentionCount})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                filter === id
                  ? "border-foreground bg-foreground text-background"
                  : "border-border bg-card text-muted-foreground hover:text-foreground"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {projects.length === 0 && (
        <div className="rounded-2xl border border-dashed border-border bg-card p-10 text-center">
          <Sparkles className="mx-auto h-8 w-8 text-primary/70" />
          <p className="mt-3 text-sm font-semibold">No projects yet</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Start with one idea and the studio will build the whole episode pack around it.
          </p>
          <Link
            to="/create"
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-foreground px-4 py-2 text-xs font-semibold text-background"
          >
            <Plus className="h-4 w-4" /> Create your first video
          </Link>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        {filteredProjects.map((p) => {
          const pipeline = (p.pipeline ?? {}) as Record<string, unknown>;
          const isShort = pipeline["type"] === "standalone_short";
          const currentStages = isShort ? SHORT_STAGES : STAGES;
          const currentLabels = isShort ? SHORT_LABELS : LABELS;
          const qcKey = isShort ? "short_qc" : "qc";
          const done = currentStages.filter((s) => pipeline[s]).length;
          const pct = Math.round((done / currentStages.length) * 100);

          return (
            <div
              key={p.id}
              className="group relative rounded-2xl border border-border bg-card p-5 transition-all hover:border-primary/60 hover:shadow-md"
            >
              <Link to="/projects/$id" params={{ id: p.id }} className="block pr-10">
                <div className="flex flex-wrap items-center gap-2">
                  {isShort ? (
                    <span className="rounded-full bg-primary/15 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-primary">
                      ⚡ Short
                    </span>
                  ) : (
                    <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      🎬 Long-Form
                    </span>
                  )}
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    {isShort ? "60s Vertical" : `${p.duration_minutes} min`} ·{" "}
                    {p.content_pillar ?? "no pillar"} · {scenesByProject.get(p.id) ?? 0} scenes
                  </p>
                </div>
                <div className="mt-2.5 flex items-baseline justify-between gap-2">
                  <h2 className="font-display text-lg leading-tight tracking-tight">{p.title}</h2>
                  <span className="shrink-0 font-mono text-[11px] font-semibold text-muted-foreground">
                    {pct}%
                  </span>
                </div>
                <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-secondary">
                  <div
                    className={`h-full rounded-full transition-all ${
                      pct === 100 ? "bg-emerald-500" : "bg-primary"
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {currentStages.map((s) => (
                    <span
                      key={s}
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                        pipeline[s]
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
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
                className="absolute right-3 top-3 rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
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
