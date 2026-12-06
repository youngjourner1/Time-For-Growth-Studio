import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  addLocalCalendarDays,
  createOccurrenceKey,
  getLocalDateTime,
  isScheduledWeekday,
  resolveLocalOccurrence,
} from "@/lib/production/calendar";

const MAX_CATCH_UP_DAYS = 14;

export async function runCalendarTick(now = Date.now()) {
  const { data: slots, error } = await supabaseAdmin
    .from("calendar_slots")
    .select("id,local_time,timezone,recurrence,last_processed_local_date,late_policy,grace_minutes")
    .eq("enabled", true)
    .order("created_at");
  if (error) throw new Error(`Could not load calendar slots: ${error.message}`);

  const results = await Promise.allSettled(
    (slots ?? []).map(async (slot) => {
      const localNow = getLocalDateTime(now, slot.timezone);
      let completedThrough =
        slot.last_processed_local_date ?? addLocalCalendarDays(localNow.localDate, -1);
      for (let count = 0; count < MAX_CATCH_UP_DAYS; count += 1) {
        const occurrenceDate = addLocalCalendarDays(completedThrough, 1);
        if (occurrenceDate > localNow.localDate) break;

        if (isScheduledWeekday(occurrenceDate, slot.recurrence)) {
          const localTime = slot.local_time.slice(0, 5);
          if (occurrenceDate === localNow.localDate && localNow.localTime < localTime) break;
          const localOccurrence = {
            localDate: occurrenceDate,
            localTime,
            timezone: slot.timezone,
          };
          const resolved = resolveLocalOccurrence(localOccurrence);
          if (resolved.scheduledAt && Date.parse(resolved.scheduledAt) > now) break;
          const { error: materializeError } = await supabaseAdmin.rpc(
            "materialize_calendar_occurrence",
            {
              _slot_id: slot.id,
              _occurrence_key: createOccurrenceKey(slot.id, localOccurrence),
              _local_date: occurrenceDate,
              _local_time: `${localTime}:00`,
              _timezone: slot.timezone,
              _scheduled_at: resolved.scheduledAt,
              _dst_resolution: resolved.dstResolution,
            },
          );
          if (materializeError) {
            throw new Error(
              `Could not materialize calendar occurrence for slot ${slot.id}: ${materializeError.message}`,
            );
          }
        }
        completedThrough = occurrenceDate;
      }

      if (completedThrough !== slot.last_processed_local_date) {
        const { error: cursorError } = await supabaseAdmin
          .from("calendar_slots")
          .update({ last_processed_local_date: completedThrough })
          .eq("id", slot.id);
        if (cursorError) {
          throw new Error(`Could not advance calendar slot ${slot.id}: ${cursorError.message}`);
        }
      }
      return slot.id;
    }),
  );
  const errors = results.filter((result) => result.status === "rejected");
  for (const result of errors) {
    if (result.status === "rejected") {
      console.error("[calendar-tick] A calendar slot could not be processed.", result.reason);
    }
  }
  return { processed: results.length - errors.length, errors: errors.length };
}
