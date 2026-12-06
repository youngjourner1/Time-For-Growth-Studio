import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const ChannelId = z.object({ channelId: z.string().uuid() });

const StrategyProfile = z.object({
  audience: z.string().trim().min(1).max(1000),
  shortsPerMission: z.number().int().min(1).max(10).default(3),
  contentPillars: z.array(z.string().trim().min(1).max(160)).max(12),
  tone: z.string().trim().min(1).max(500),
  storytellingStyle: z.string().trim().min(1).max(500),
  preferredFormats: z.array(z.string().trim().min(1).max(100)).max(12),
  visualIdentity: z.string().trim().max(1000),
  thumbnailRules: z.string().trim().max(1000),
  publishingCadence: z.string().trim().max(500),
  prohibitedTopics: z.array(z.string().trim().min(1).max(160)).max(50),
  monetizationRiskSettings: z.object({
    riskTolerance: z.enum(["low", "balanced"]),
    requireSensitiveTopicReview: z.boolean(),
  }),
  approvalPolicy: z.object({
    research: z.literal("required"),
    rights: z.literal("required"),
    quality: z.literal("required"),
    publishing: z.literal("manual"),
  }),
});

export const getChannelStrategyProfiles = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => ChannelId.parse(input))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const { data: profiles, error } = await context.supabase
      .from("channel_strategy_profiles")
      .select("id,channel_id,user_id,version,profile,created_by,created_at")
      .eq("channel_id", data.channelId)
      .order("version", { ascending: false });
    if (error) throw new Error(`Could not load channel strategy history: ${error.message}`);
    return profiles ?? [];
  });

export const saveChannelStrategyProfile = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    z.object({ channelId: z.string().uuid(), profile: StrategyProfile }).parse(input),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const { data: channel, error: channelError } = await context.supabase
      .from("channels")
      .select("id,user_id")
      .eq("id", data.channelId)
      .maybeSingle();
    if (channelError)
      throw new Error(`Could not verify channel ownership: ${channelError.message}`);
    if (!channel || channel.user_id !== context.userId) throw new Error("Channel not found.");

    const { data: latest, error: latestError } = await context.supabase
      .from("channel_strategy_profiles")
      .select("version")
      .eq("channel_id", data.channelId)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (latestError)
      throw new Error(`Could not load the current strategy version: ${latestError.message}`);

    const { data: saved, error: saveError } = await context.supabase
      .from("channel_strategy_profiles")
      .insert({
        channel_id: data.channelId,
        user_id: context.userId,
        created_by: context.userId,
        version: (latest?.version ?? 0) + 1,
        profile: data.profile,
      })
      .select("id,channel_id,version,profile,created_at")
      .single();
    if (saveError || !saved) {
      throw new Error(
        `Could not save a new channel strategy version: ${saveError?.message ?? "No profile returned."}`,
      );
    }
    return saved;
  });
