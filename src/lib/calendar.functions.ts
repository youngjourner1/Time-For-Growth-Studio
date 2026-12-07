import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Json } from "@/integrations/supabase/types";
import { getNichePack } from "@/lib/research/niche-packs";
import { resolveLocalOccurrence } from "@/lib/production/calendar";
import { z } from "zod";

const recurrenceSchema = z.discriminatedUnion("frequency", [
  z.object({ frequency: z.literal("daily") }),
  z.object({
    frequency: z.literal("weekly"),
    weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
  }),
]);

const SaveCalendarSlotInput = z.object({
  id: z.string().uuid().optional(),
  channelId: z.string().uuid(),
  localTime: z.string().regex(/^\d{2}:\d{2}$/),
  timezone: z.string().min(1).max(100),
  recurrence: recurrenceSchema,
  latePolicy: z.enum(["run_next_tick", "skip_after_grace", "require_review"]),
  graceMinutes: z.number().int().min(0).max(10080),
  enabled: z.boolean().default(true),
  missionTemplate: z.object({
    title: z.string().trim().min(1).max(200),
    topic: z.string().trim().min(1).max(1000),
    durationMinutes: z.number().int().min(1).max(180),
    nichePackId: z.string().min(1).max(100),
    contentFormat: z.string().trim().min(1).max(80),
    targetPlatform: z.literal("youtube"),
    autoProduction: z.boolean(),
    autoPublishEnabled: z.boolean().default(false),
    reviewPolicy: z.literal("human_review_required"),
  }),
});

export const listCalendarChannels = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("channels")
      .select("id,name,niche")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: true });
    if (error) throw new Error(`Could not load calendar channels: ${error.message}`);
    return data ?? [];
  });

export const listCalendarSlots = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("calendar_slots")
      .select(
        "id,channel_id,local_time,timezone,recurrence,mission_template,late_policy,grace_minutes,enabled,last_processed_local_date,created_at,updated_at",
      )
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false });
    if (error) throw new Error(`Could not load calendar slots: ${error.message}`);
    return data ?? [];
  });

export const saveCalendarSlot = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => SaveCalendarSlotInput.parse(input))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const timezone = new Intl.DateTimeFormat("en-US", { timeZone: data.timezone }).resolvedOptions()
      .timeZone;
    resolveLocalOccurrence({
      localDate: "2025-01-15",
      localTime: data.localTime,
      timezone,
    });
    getNichePack(data.missionTemplate.nichePackId);
    const { data: channel, error: channelError } = await context.supabase
      .from("channels")
      .select("id")
      .eq("id", data.channelId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (channelError) {
      throw new Error(`Could not verify the calendar channel: ${channelError.message}`);
    }
    if (!channel) {
      throw new Error("Choose a channel that belongs to your account.");
    }

    const values = {
      user_id: context.userId,
      channel_id: data.channelId,
      local_time: `${data.localTime}:00`,
      timezone,
      recurrence: data.recurrence as Json,
      mission_template: data.missionTemplate as Json,
      late_policy: data.latePolicy,
      grace_minutes: data.graceMinutes,
      enabled: data.enabled,
      updated_at: new Date().toISOString(),
    };

    if (data.id) {
      const { data: updated, error } = await context.supabase
        .from("calendar_slots")
        .update(values)
        .eq("id", data.id)
        .eq("user_id", context.userId)
        .select("id")
        .maybeSingle();
      if (error) throw new Error(`Could not update calendar slot: ${error.message}`);
      if (!updated) throw new Error("That calendar slot was not found.");
      return updated;
    }

    const { data: created, error } = await context.supabase
      .from("calendar_slots")
      .insert({ ...values, last_processed_local_date: null })
      .select("id")
      .single();
    if (error) throw new Error(`Could not create calendar slot: ${error.message}`);
    return created;
  });

export const setCalendarSlotEnabled = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    z.object({ id: z.string().uuid(), enabled: z.boolean() }).parse(input),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const { data: updated, error } = await context.supabase
      .from("calendar_slots")
      .update({ enabled: data.enabled, updated_at: new Date().toISOString() })
      .eq("id", data.id)
      .eq("user_id", context.userId)
      .select("id")
      .maybeSingle();
    if (error) throw new Error(`Could not update calendar slot status: ${error.message}`);
    if (!updated) throw new Error("That calendar slot was not found.");
    return updated;
  });

export const listProductionNotifications = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("notifications")
      .select("id,kind,payload,read_at,created_at")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false })
      .limit(30);
    if (error) throw new Error(`Could not load notifications: ${error.message}`);
    return data ?? [];
  });

export const markProductionNotificationRead = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context, data }) => {
    const { data: updated, error } = await context.supabase
      .from("notifications")
      .update({ read_at: new Date().toISOString() })
      .eq("id", data.id)
      .eq("user_id", context.userId)
      .select("id")
      .maybeSingle();
    if (error) throw new Error(`Could not mark notification as read: ${error.message}`);
    if (!updated) throw new Error("That notification was not found.");
    return updated;
  });
