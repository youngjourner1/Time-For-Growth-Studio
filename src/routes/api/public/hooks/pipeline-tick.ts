import { createFileRoute } from "@tanstack/react-router";

// The scheduler must send Authorization: Bearer <LOVABLE_CRON_SECRET>.
// Never allow an arbitrary caller to trigger service-role background work.
export const Route = createFileRoute("/api/public/hooks/pipeline-tick")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { authenticateCronRequest } = await import("@/integrations/supabase/cron-auth");
        const authFailure = await authenticateCronRequest(request);
        if (authFailure) return authFailure;

        const { runPipelineTick } = await import("@/lib/pipeline-tick.server");
        try {
          const result = await runPipelineTick();
          return Response.json(result);
        } catch (error) {
          console.error("[pipeline-tick] Could not process runnable projects.", error);
          return Response.json({ error: "Could not process runnable projects." }, { status: 500 });
        }
      },
    },
  },
});
