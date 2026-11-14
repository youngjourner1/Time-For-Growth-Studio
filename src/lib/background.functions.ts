import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";

const Input = z.object({ projectId: z.string().uuid() });

/** Queues the project for background production and starts working right away. */
export const startBackground = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => Input.extend({ nudge: z.boolean().optional() }).parse(d))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const { data: project } = await context.supabase
      .from("projects")
      .select("pipeline")
      .eq("id", data.projectId)
      .maybeSingle();
    if (!project) throw new Error("That project was not found.");
    const { workProject } = await import("./background.server");
    if (data.nudge) {
      await workProject({ supabase: context.supabase as any, userId: context.userId }, data.projectId, 20_000);
      return { ok: true };
    }
    const pipeline = { ...((project.pipeline ?? {}) as Record<string, unknown>) };
    const retryQC = pipeline["qc"] === "NEEDS_ATTENTION";
    if (retryQC) delete pipeline["qc"];
    const { error: startError } = await context.supabase
      .from("projects")
      .update({ bg_status: "running", bg_error: null, bg_attempts: 0, pipeline: pipeline as any })
      .eq("id", data.projectId);
    if (startError) throw new Error(`Could not queue the project: ${startError.message}`);
    if (retryQC) {
      const { error: checkpointError } = await context.supabase
        .from("production_checkpoints")
        .delete()
        .eq("project_id", data.projectId)
        .eq("stage", "quality_control");
      if (checkpointError) throw new Error(`Could not clear the previous QC result: ${checkpointError.message}`);
    }
    await workProject({ supabase: context.supabase as any, userId: context.userId }, data.projectId, 20_000);
    return { ok: true };
  });

export const getBackgroundStatus = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => Input.parse(d))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const { data: p } = await context.supabase
      .from("projects")
      .select("pipeline,bg_status,bg_note,bg_error")
      .eq("id", data.projectId)
      .maybeSingle();
    if (!p) throw new Error("That project was not found.");
    return {
      pipeline: (p.pipeline ?? {}) as Record<string, string | number | boolean>,
      status: p.bg_status,
      note: p.bg_note,
      error: p.bg_error,
    };
  });
