import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  addLocalCalendarDays,
  createOccurrenceKey,
  getLocalDateTime,
  isScheduledWeekday,
  resolveLocalOccurrence,
} from "@/lib/production/calendar";
import { redactSensitiveText } from "@/lib/security/redaction";

const MAX_CATCH_UP_DAYS = 14;

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, canonicalize(item)]),
    );
  }
  return value;
}

async function hashManifest(manifest: Record<string, unknown>) {
  const bytes = new TextEncoder().encode(JSON.stringify(canonicalize(manifest)));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function runCalendarTick(now = Date.now()) {
  const { data: slots, error } = await supabaseAdmin
    .from("calendar_slots")
    .select(
      "id,user_id,channel_id,local_time,timezone,recurrence,mission_template,last_processed_local_date,late_policy,grace_minutes",
    )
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
          const occurrenceKey = createOccurrenceKey(slot.id, localOccurrence);
          const inputManifest = {
            source: "calendar",
            slotId: slot.id,
            occurrenceKey,
            scheduledAt: resolved.scheduledAt,
            channelId: slot.channel_id,
            userId: slot.user_id,
            missionTemplate: slot.mission_template,
          };
          const inputHash = await hashManifest(inputManifest);
          const materialize = await supabaseAdmin.rpc("materialize_calendar_occurrence", {
            _slot_id: slot.id,
            _occurrence_key: occurrenceKey,
            _local_date: occurrenceDate,
            _local_time: `${localTime}:00`,
            _timezone: slot.timezone,
            _scheduled_at: resolved.scheduledAt,
            _dst_resolution: resolved.dstResolution,
            _input_manifest: inputManifest,
            _input_hash: inputHash,
          });
          if (materialize.error) {
            const message = redactSensitiveText(materialize.error.message).slice(0, 2000);
            const { error: recordError } = await supabaseAdmin.rpc(
              "record_calendar_occurrence_failure",
              {
                _slot_id: slot.id,
                _occurrence_key: occurrenceKey,
                _local_date: occurrenceDate,
                _local_time: `${localTime}:00`,
                _timezone: slot.timezone,
                _scheduled_at: resolved.scheduledAt,
                _dst_resolution: resolved.dstResolution,
                _error_message: message,
              },
            );
            if (recordError) {
              throw new Error(
                `Could not persist calendar occurrence failure for slot ${slot.id}: ${recordError.message}`,
              );
            }
            console.error(
              `[calendar-tick] Calendar occurrence failed for slot ${slot.id}: ${message}`,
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
