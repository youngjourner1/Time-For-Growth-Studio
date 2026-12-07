import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { workProject } from "@/lib/background.server";
import { runCalendarTick } from "@/lib/calendar-tick.server";
import { isProductionJobClaimable } from "@/lib/production/calendar";

const MAX_PROJECTS_PER_TICK = 6;
const WORK_BUDGET_MS = 45_000;

export async function runPipelineTick() {
  const calendarResult = await runCalendarTick();
  const now = new Date().toISOString();
  const { data: durableJobs, error: jobsError } = await supabaseAdmin
    .from("production_jobs")
    .select("project_id,status,available_at,lease_until")
    .in("job_type", ["pipeline", "voiceover"])
    .in("status", ["queued", "retry_wait", "running"])
    .order("created_at")
    .limit(500);
  if (jobsError) throw new Error(`Could not fetch durable production jobs: ${jobsError.message}`);

  const activeJobProjects = new Set((durableJobs ?? []).map((job) => job.project_id));
  const runnableJobProjects = (durableJobs ?? [])
    .filter((job) =>
      isProductionJobClaimable(job.status, job.available_at, job.lease_until, Date.now()),
    )
    .map((job) => job.project_id);
  const uniqueRunnableJobProjects = [...new Set(runnableJobProjects)];

  const { data: projects, error } = await supabaseAdmin
    .from("projects")
    .select("id,user_id")
    .eq("bg_status", "running")
    .or(`bg_locked_until.is.null,bg_locked_until.lt.${now}`)
    .order("updated_at")
    .limit(MAX_PROJECTS_PER_TICK);

  if (error) throw new Error(`Could not fetch runnable projects: ${error.message}`);
  const legacyProjects = (projects ?? []).filter((project) => !activeJobProjects.has(project.id));
  const runnableProjectIds = [
    ...uniqueRunnableJobProjects,
    ...legacyProjects.map((project) => project.id),
  ].slice(0, MAX_PROJECTS_PER_TICK);
  type RunnableProject = { id: string; user_id: string };
  const projectById = new Map<string, RunnableProject>();
  for (const project of projects ?? []) projectById.set(project.id, project);
  const missingJobProjects = uniqueRunnableJobProjects.filter(
    (projectId) => !projectById.has(projectId),
  );
  if (missingJobProjects.length) {
    const { data: jobProjects, error: jobProjectsError } = await supabaseAdmin
      .from("projects")
      .select("id,user_id")
      .in("id", missingJobProjects);
    if (jobProjectsError)
      throw new Error(`Could not load projects for durable jobs: ${jobProjectsError.message}`);
    for (const project of jobProjects ?? []) projectById.set(project.id, project);
  }
  const runnableProjects = runnableProjectIds.flatMap((projectId) => {
    const project = projectById.get(projectId);
    return project ? [project] : [];
  });

  const results = await Promise.allSettled(
    runnableProjects.map((project) =>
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
    selected: runnableProjects.length,
    completedWithoutThrowing: results.length - workerErrors,
    workerErrors,
  };
}
