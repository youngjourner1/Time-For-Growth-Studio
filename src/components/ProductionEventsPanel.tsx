import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getProductionJobEvents } from "@/lib/production/events.functions";

export function ProductionEventsPanel({ projectId }: { projectId: string }) {
  const loadEvents = useServerFn(getProductionJobEvents);
  const query = useQuery({
    queryKey: ["production-job-events", projectId],
    queryFn: () => loadEvents({ data: { projectId } }),
  });

  return (
    <section className="rounded-lg border border-border p-4">
      <h3 className="text-sm font-semibold">Worker event timeline</h3>
      {query.isLoading ? (
        <p className="mt-2 text-xs text-muted-foreground">Loading recent job events…</p>
      ) : query.error ? (
        <p className="mt-2 text-xs text-destructive">
          {query.error instanceof Error
            ? query.error.message
            : "Could not load the worker event timeline."}
        </p>
      ) : query.data?.length ? (
        <ol className="mt-3 grid gap-2">
          {query.data.map((event) => (
            <li
              key={event.id}
              className="grid gap-1 rounded-md bg-muted/40 p-2 text-xs sm:grid-cols-[1fr_auto]"
            >
              <span className="font-medium">
                {event.stage ?? "job"} · {event.event_name.replaceAll("_", " ")}
                {event.error_class ? ` · ${event.error_class}` : ""}
              </span>
              <time className="text-muted-foreground">
                {new Date(event.created_at).toLocaleString()}
              </time>
              <span className="text-muted-foreground sm:col-span-2">
                Run {event.run_id} · attempt {event.attempt_id ?? "—"} · retries {event.retry_count}
                {event.duration_ms === null ? "" : ` · ${event.duration_ms} ms`}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-2 text-xs text-muted-foreground">
          No recorded events yet. New worker stages will appear here after migration 0012 is
          applied.
        </p>
      )}
    </section>
  );
}
