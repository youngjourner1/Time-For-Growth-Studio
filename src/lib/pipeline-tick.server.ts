import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { workProject } from "@/lib/background.server";
import { runCalendarTick } from "@/lib/calendar-tick.server";

const MAX_PROJECTS_PER_TICK = 6;
const WORK_BUDGET_MS = 45_000;

export async function runPipelineTick() {
  const calendarResult = await runCalendarTick();
  const now = new Date().toISOString();
  const { data: projects, error } = await supabaseAdmin
    .from("projects")
    .select("id,user_id")
    .eq("bg_status", "running")
    .or(`bg_locked_until.is.null,bg_locked_until.lt.${now}`)
    .order("updated_at")
    .limit(MAX_PROJECTS_PER_TICK);

  if (error) throw new Error(`Could not fetch runnable projects: ${error.message}`);

  const results = await Promise.allSettled(
    (projects ?? []).map((project) =>
      workProject({ supabase: supabaseAdmin, userId: project.user_id }, project.id, WORK_BUDGET_MS),
    ),
  );
  const workerErrors = results.filter((result) => result.status === "rejected").length;
  if (workerErrors) {
    console.error(`[pipeline-tick] ${workerErrors} worker(s) failed during this tick.`);
  }

  return {
    calendarSlotsProcessed: calendarResult.processed,
    calendarSlotErrors: calendarResult.errors,
    selected: projects?.length ?? 0,
    completedWithoutThrowing: results.length - workerErrors,
    workerErrors,
  };
}
