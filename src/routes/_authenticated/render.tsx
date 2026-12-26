import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Clapperboard, Layers, Loader2, Sparkles } from "lucide-react";
import { getProjectBundle, getWorkspace } from "@/lib/studio.functions";
import { RenderVideoTab } from "@/components/RenderVideoTab";
import { ProStudioTimeline } from "@/components/ProStudioTimeline";

export const Route = createFileRoute("/_authenticated/render")({
  head: () => ({
    meta: [
      { title: "Studio — Time-For-Growth-Studio" },
      {
        name: "description",
        content:
          "Professional multi-track video editing timeline, color grading, Skia captions, Kokoro/Edge-TTS voiceover, and FFmpeg MP4 rendering studio.",
      },
    ],
  }),
  component: StudioPage,
});

function StudioPage() {
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [mode, setMode] = useState<"timeline" | "render">("timeline");

  const workspace = useQuery({
    queryKey: ["workspace"],
    queryFn: () => getWorkspace(),
  });
  const projects = workspace.data?.projects ?? [];

  const selectedProject =
    projects.find((project) => project.id === selectedProjectId) ?? projects[0];
  const activeProjectId = selectedProject?.id ?? "";
  const bundle = useQuery({
    queryKey: ["project", activeProjectId],
    queryFn: () => getProjectBundle({ data: { id: activeProjectId } }),
    enabled: Boolean(activeProjectId),
  });

  const isShort =
    ((selectedProject?.pipeline ?? {}) as Record<string, unknown>)["type"] === "standalone_short";

  return (
    <div className="grid gap-4">
      <div className="rounded-2xl border border-border bg-gradient-to-br from-card via-card to-primary/5 p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/15 text-primary">
              <Clapperboard className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-display text-2xl tracking-tight">STUDIO</h1>
              <p className="text-xs text-muted-foreground">
                Pro multi-track timeline editor, color grading, Skia captions, neural voiceover,
                FFmpeg MP4 render engine &amp; Concat integration.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {projects.length > 0 && (
              <select
                value={activeProjectId}
                onChange={(event) => setSelectedProjectId(event.target.value)}
                className="max-w-xs rounded-lg border border-input bg-background px-3 py-2 text-xs font-medium"
              >
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.title}
                  </option>
                ))}
              </select>
            )}

            <div className="inline-flex rounded-lg border border-border bg-background p-1 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setMode("timeline")}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition ${
                  mode === "timeline"
                    ? "bg-foreground text-background"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Layers className="h-3.5 w-3.5" /> Timeline Editor
              </button>
              <button
                type="button"
                onClick={() => setMode("render")}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition ${
                  mode === "render"
                    ? "bg-foreground text-background"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" /> Render &amp; Export
              </button>
            </div>
          </div>
        </div>

        {workspace.isLoading && (
          <p className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading projects…
          </p>
        )}
        {workspace.error && (
          <p className="mt-4 text-xs text-destructive">
            {workspace.error instanceof Error
              ? workspace.error.message
              : "Could not load projects."}
          </p>
        )}
        {!workspace.isLoading && !workspace.error && projects.length === 0 && (
          <p className="mt-4 rounded-md border border-border p-4 text-xs text-muted-foreground">
            Create or import a production project before opening Studio.
          </p>
        )}
      </div>

      {bundle.isLoading && (
        <p className="flex items-center gap-2 rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading studio assets &amp; timeline…
        </p>
      )}
      {bundle.error && (
        <p className="rounded-xl border border-destructive/30 bg-destructive/10 p-5 text-sm text-destructive">
          {bundle.error instanceof Error ? bundle.error.message : "Could not load project assets."}
        </p>
      )}

      {bundle.data && selectedProject && mode === "timeline" && (
        <ProStudioTimeline
          projectId={activeProjectId}
          projectTitle={selectedProject.title ?? "Untitled"}
          scenes={bundle.data.scenes ?? []}
          isShort={isShort}
          voiceoverUrl={bundle.data.voiceover?.audio_url ?? null}
          onSwitchToRender={() => setMode("render")}
        />
      )}

      {bundle.data && selectedProject && mode === "render" && (
        <RenderVideoTab
          projectId={activeProjectId}
          projectTitle={selectedProject.title ?? "Untitled"}
          scenes={bundle.data.scenes ?? []}
          isShort={isShort}
          initialVoiceover={bundle.data.voiceover ?? null}
        />
      )}
    </div>
  );
}
