import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Film, Loader2 } from "lucide-react";
import { getProjectBundle, getWorkspace } from "@/lib/studio.functions";
import { RenderVideoTab } from "@/components/RenderVideoTab";

export const Route = createFileRoute("/_authenticated/render")({
  head: () => ({
    meta: [
      { title: "Render & Edit — Time-For-Growth-Studio" },
      {
        name: "description",
        content: "Choose an existing production, then render or edit it.",
      },
    ],
  }),
  component: RenderAndEdit,
});

function RenderAndEdit() {
  const [selectedProjectId, setSelectedProjectId] = useState("");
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

  return (
    <div className="grid gap-5">
      <div className="rounded-xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-center gap-3">
          <Film className="h-5 w-5 text-primary" />
          <div>
            <h1 className="font-display text-2xl tracking-tight">RENDER &amp; EDIT</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Choose a production project, then render it with FFmpeg or open it in Concat.
            </p>
          </div>
        </div>

        {workspace.isLoading ? (
          <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading projects…
          </p>
        ) : workspace.error ? (
          <p className="mt-4 text-sm text-destructive">
            {workspace.error instanceof Error
              ? workspace.error.message
              : "Could not load projects."}
          </p>
        ) : projects.length === 0 ? (
          <p className="mt-4 rounded-md border border-border p-4 text-sm text-muted-foreground">
            Create or import a production project before rendering or editing.
          </p>
        ) : (
          <label className="mt-5 block">
            <span className="mb-2 block text-xs font-semibold uppercase tracking-widest text-muted-foreground">
              Production project
            </span>
            <select
              value={activeProjectId}
              onChange={(event) => setSelectedProjectId(event.target.value)}
              className="w-full max-w-xl rounded-md border border-input bg-background px-3 py-2 text-sm"
            >
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.title}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {bundle.isLoading && (
        <p className="flex items-center gap-2 rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading production assets…
        </p>
      )}
      {bundle.error && (
        <p className="rounded-xl border border-destructive/30 bg-destructive/10 p-5 text-sm text-destructive">
          {bundle.error instanceof Error ? bundle.error.message : "Could not load project assets."}
        </p>
      )}
      {bundle.data && selectedProject && (
        <RenderVideoTab
          projectId={activeProjectId}
          projectTitle={selectedProject.title ?? "Untitled"}
          scenes={bundle.data.scenes ?? []}
          isShort={
            ((selectedProject.pipeline ?? {}) as Record<string, unknown>)["type"] ===
            "standalone_short"
          }
        />
      )}
    </div>
  );
}
