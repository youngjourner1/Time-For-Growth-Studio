import { createFileRoute } from "@tanstack/react-router";

// The scheduler must send Authorization: Bearer <LOVABLE_CRON_SECRET>.
// Never allow an arbitrary caller to trigger service-role background work.
export const Route = createFileRoute("/api/public/hooks/pipeline-tick")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { authenticateCronRequest } = await import(
          "@/integrations/supabase/cron-auth"
        );
        const authFailure = await authenticateCronRequest(request);
        if (authFailure) return authFailure;

        const { supabaseAdmin } = await import(
          "@/integrations/supabase/client.server"
        );
        const { workProject } = await import("@/lib/background.server");
        const now = new Date().toISOString();
        const { data: projects, error } = await supabaseAdmin
          .from("projects")
          .select("id,user_id")
          .eq("bg_status", "running")
          .or(`bg_locked_until.is.null,bg_locked_until.lt.${now}`)
          .order("updated_at")
          .limit(3);

        if (error) {
          console.error("[pipeline-tick] Could not fetch runnable projects.");
          return Response.json(
            { error: "Could not fetch runnable projects." },
            { status: 500 },
          );
        }

        const results = await Promise.allSettled(
          (projects ?? []).map((project) =>
            workProject(
              { supabase: supabaseAdmin as any, userId: project.user_id },
              project.id,
              45_000,
            ),
          ),
        );
        const failed = results.filter((result) => result.status === "rejected").length;
        if (failed) {
          console.error(`[pipeline-tick] ${failed} worker(s) failed during this tick.`);
        }

        return Response.json({
          selected: projects?.length ?? 0,
          completedWithoutThrowing: results.length - failed,
          workerErrors: failed,
        });
      },
    },
  },
});
