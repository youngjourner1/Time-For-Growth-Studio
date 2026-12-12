import { createFileRoute } from "@tanstack/react-router";

// The scheduler must send Authorization: Bearer <CRON_SECRET>.
// Never allow an arbitrary caller to trigger service-role background work.
export const Route = createFileRoute("/api/public/hooks/pipeline-tick")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { authenticateCronRequest } = await import("@/integrations/supabase/cron-auth");
        const authFailure = await authenticateCronRequest(request);
        if (authFailure) return authFailure;

        const [{ runCalendarTick }, { runPipelineTick }] = await Promise.all([
          import("@/lib/calendar-tick.server"),
          import("@/lib/pipeline-tick.server"),
        ]);
        try {
          let calendarResult: { processed: number; errors: number };
          try {
            calendarResult = await runCalendarTick();
          } catch (error) {
            console.error("[pipeline-tick] Could not process calendar slots.", error);
            calendarResult = { processed: 0, errors: 1 };
          }
          const pipelineResult = await runPipelineTick();
          return Response.json({
            calendarSlotsProcessed: calendarResult.processed,
            calendarSlotErrors: calendarResult.errors,
            ...pipelineResult,
          });
        } catch (error) {
          console.error("[pipeline-tick] Could not process runnable projects.", error);
          return Response.json({ error: "Could not process runnable projects." }, { status: 500 });
        }
      },
    },
  },
});
