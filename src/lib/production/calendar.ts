import { redactSensitiveText } from "../security/redaction.ts";

export type LocalOccurrenceTime = {
  localDate: string;
  localTime: string;
  timezone: string;
};

export type ResolvedOccurrence = {
  scheduledAt: string | null;
  dstResolution: "normal" | "ambiguous_earlier" | "skipped_gap";
};

export function getLocalDateTime(timestamp: number, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(timestamp));
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return {
    localDate: `${value("year")}-${value("month")}-${value("day")}`,
    localTime: `${value("hour")}:${value("minute")}`,
  };
}

export function isScheduledWeekday(localDate: string, recurrence: unknown) {
  if (!recurrence || typeof recurrence !== "object" || Array.isArray(recurrence)) {
    throw new Error("Calendar recurrence settings are invalid.");
  }
  const value = recurrence as Record<string, unknown>;
  if (value["frequency"] === "daily") return true;
  if (value["frequency"] !== "weekly") {
    throw new Error("Calendar recurrence frequency must be daily or weekly.");
  }
  const weekdays = value["weekdays"];
  if (
    !Array.isArray(weekdays) ||
    weekdays.length === 0 ||
    weekdays.some((weekday) => !Number.isInteger(weekday) || weekday < 1 || weekday > 7)
  ) {
    throw new Error("Weekly calendar recurrence requires ISO weekdays from 1 to 7.");
  }
  const date = new Date(`${localDate}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== localDate) {
    throw new Error("Calendar occurrence date is invalid.");
  }
  const isoWeekday = date.getUTCDay() || 7;
  return weekdays.includes(isoWeekday);
}

export function addLocalCalendarDays(localDate: string, days: number) {
  const date = new Date(`${localDate}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) throw new Error("Calendar occurrence date is invalid.");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function parseLocalDateTime(input: LocalOccurrenceTime) {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input.localDate);
  const timeMatch = /^(\d{2}):(\d{2})$/.exec(input.localTime);
  if (!dateMatch || !timeMatch) throw new Error("Occurrence date or time is invalid.");

  const [, yearText, monthText, dayText] = dateMatch;
  const [, hourText, minuteText] = timeMatch;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const localEpoch = Date.UTC(year, month - 1, day, hour, minute);
  const check = new Date(localEpoch);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day ||
    hour > 23 ||
    minute > 59
  ) {
    throw new Error("Occurrence date or time is invalid.");
  }
  return { localEpoch, year, month, day, hour, minute };
}

function localParts(timestamp: number, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(timestamp));
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}T${value("hour")}:${value("minute")}`;
}

function timezoneOffsetMinutes(timestamp: number, timezone: string) {
  const formatted = localParts(timestamp, timezone);
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(formatted);
  if (!match) throw new Error("Could not resolve the local time in the selected timezone.");
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  return (Date.UTC(year, month - 1, day, hour, minute) - timestamp) / 60_000;
}

export function resolveLocalOccurrence(input: LocalOccurrenceTime): ResolvedOccurrence {
  const { localEpoch, year, month, day, hour, minute } = parseLocalDateTime(input);
  const timezone = new Intl.DateTimeFormat("en-US", { timeZone: input.timezone }).resolvedOptions()
    .timeZone;
  const expectedLocal = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(
    day,
  ).padStart(2, "0")}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  const offsets = new Set<number>();
  for (let hours = -36; hours <= 36; hours += 6) {
    offsets.add(timezoneOffsetMinutes(localEpoch + hours * 3_600_000, timezone));
  }
  const candidates = [...offsets]
    .map((offset) => localEpoch - offset * 60_000)
    .filter((timestamp) => localParts(timestamp, timezone) === expectedLocal)
    .sort((left, right) => left - right);

  const selectedTimestamp = candidates[0];
  if (selectedTimestamp === undefined) {
    return { scheduledAt: null, dstResolution: "skipped_gap" };
  }
  return {
    scheduledAt: new Date(selectedTimestamp).toISOString(),
    dstResolution: candidates.length > 1 ? "ambiguous_earlier" : "normal",
  };
}

export function createOccurrenceKey(
  slotId: string,
  input: LocalOccurrenceTime,
  occurrenceIdentifier = "default",
) {
  if (!slotId.trim() || !occurrenceIdentifier.trim()) {
    throw new Error("Calendar slot and occurrence identifiers are required.");
  }
  const timezone = new Intl.DateTimeFormat("en-US", { timeZone: input.timezone }).resolvedOptions()
    .timeZone;
  parseLocalDateTime(input);
  return [
    slotId.trim().toLowerCase(),
    input.localDate,
    input.localTime,
    timezone,
    occurrenceIdentifier.trim().normalize("NFKC").toLowerCase(),
  ].join(":");
}

export type RetryPolicy = { baseDelaySeconds: number; maxDelaySeconds: number };

export function isProductionJobClaimable(
  status: string,
  availableAt: string,
  leaseUntil: string | null,
  now: number,
) {
  const eligibleStatus = ["queued", "retry_wait", "running"].includes(status);
  const due = Date.parse(availableAt) <= now;
  const leaseExpired = status !== "running" || leaseUntil === null || Date.parse(leaseUntil) <= now;
  return eligibleStatus && due && leaseExpired;
}

export function getRetryDelayMs(attemptCount: number, policy: RetryPolicy) {
  if (!Number.isInteger(attemptCount) || attemptCount < 1) {
    throw new Error("Attempt count must be a positive integer.");
  }
  if (
    !Number.isFinite(policy.baseDelaySeconds) ||
    !Number.isFinite(policy.maxDelaySeconds) ||
    policy.baseDelaySeconds < 1 ||
    policy.maxDelaySeconds < policy.baseDelaySeconds
  ) {
    throw new Error("Retry policy is invalid.");
  }
  return Math.min(policy.maxDelaySeconds, policy.baseDelaySeconds * 2 ** (attemptCount - 1)) * 1000;
}

export function classifyProductionError(error: unknown) {
  const message = redactSensitiveText(error instanceof Error ? error.message : String(error));
  const normalized = message.toLowerCase();
  if (/approval|blocked|not approved|rights|policy/.test(normalized)) {
    return { errorClass: "blocked", retryable: false, message };
  }
  if (/quota|rate.?limit|429/.test(normalized)) {
    return { errorClass: "quota", retryable: true, message };
  }
  if (/oauth|unauthorized|forbidden|invalid_grant/.test(normalized)) {
    return { errorClass: "authentication", retryable: false, message };
  }
  if (/timeout|network|temporar|fetch failed|5\d\d/.test(normalized)) {
    return { errorClass: "transient", retryable: true, message };
  }
  return { errorClass: "production", retryable: true, message };
}
