import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

export type PublishBlocker = {
  category: string;
  blocker_count: number;
  details: string;
};

export async function getProjectPublishBlockers(
  supabase: SupabaseClient<Database>,
  projectId: string,
  renderManifestId: string | null = null,
  additionalAssetIds: string[] = [],
): Promise<PublishBlocker[]> {
  const { data, error } = await supabase.rpc("get_project_publish_blockers", {
    _project_id: projectId,
    _render_manifest_id: renderManifestId,
    _additional_asset_ids: additionalAssetIds,
  });
  if (error || !data) {
    throw new Error(
      `Publish safety gate is unavailable. Apply migrations 0007 and 0008 before publishing${error?.message ? `: ${error.message}` : "."}`,
    );
  }
  return data;
}

export function getBlockingPublishIssues(blockers: PublishBlocker[]): PublishBlocker[] {
  return blockers.filter((blocker) => blocker.blocker_count > 0);
}

export function isYoutubeVisibilityPromotion(
  currentStatus: string | undefined,
  requestedStatus: "private" | "unlisted" | "public",
): boolean {
  return requestedStatus !== "private" && currentStatus !== requestedStatus;
}
