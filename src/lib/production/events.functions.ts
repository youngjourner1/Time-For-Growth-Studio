import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const Input = z.object({ projectId: z.string().uuid() });

export const getProductionJobEvents = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => Input.parse(input))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const { data: project, error: projectError } = await context.supabase
      .from("projects")
      .select("id,user_id")
      .eq("id", data.projectId)
      .maybeSingle();
    if (projectError)
      throw new Error(`Could not verify project ownership: ${projectError.message}`);
    if (!project || project.user_id !== context.userId) throw new Error("Project not found.");

    const { data: events, error } = await context.supabase
      .from("production_job_events")
      .select(
        "id,run_id,job_id,attempt_id,stage,event_name,duration_ms,retry_count,error_class,created_at",
      )
      .eq("project_id", data.projectId)
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw new Error(`Could not load the production event timeline: ${error.message}`);
    return events ?? [];
  });
