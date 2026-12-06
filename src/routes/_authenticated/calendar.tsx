import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import {
  listCalendarSlots,
  listProductionNotifications,
  markProductionNotificationRead,
  saveCalendarSlot,
  setCalendarSlotEnabled,
} from "@/lib/calendar.functions";
import { listNichePacks } from "@/lib/research/niche-packs";

export const Route = createFileRoute("/_authenticated/calendar")({
  head: () => ({ meta: [{ title: "Production calendar — Time For Growth Studio" }] }),
  component: CalendarPage,
});

const WEEKDAYS = [
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
  { value: 7, label: "Sun" },
];

function CalendarPage() {
  const queryClient = useQueryClient();
  const loadSlots = useServerFn(listCalendarSlots);
  const loadNotifications = useServerFn(listProductionNotifications);
  const saveSlot = useServerFn(saveCalendarSlot);
  const setEnabled = useServerFn(setCalendarSlotEnabled);
  const markRead = useServerFn(markProductionNotificationRead);
  const {
    data: slots = [],
    isLoading,
    error,
  } = useQuery({
    queryKey: ["calendar-slots"],
    queryFn: () => loadSlots(),
  });
  const { data: notifications = [], error: notificationError } = useQuery({
    queryKey: ["production-notifications"],
    queryFn: () => loadNotifications(),
  });
  const [title, setTitle] = useState("");
  const [topic, setTopic] = useState("");
  const [time, setTime] = useState("09:00");
  const [timezone, setTimezone] = useState(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  );
  const [frequency, setFrequency] = useState<"daily" | "weekly">("weekly");
  const [weekdays, setWeekdays] = useState([1, 2, 3, 4, 5]);
  const [latePolicy, setLatePolicy] = useState<
    "run_next_tick" | "skip_after_grace" | "require_review"
  >("run_next_tick");
  const [graceMinutes, setGraceMinutes] = useState(120);
  const [durationMinutes, setDurationMinutes] = useState(8);
  const [nichePackId, setNichePackId] = useState("universal");
  const [formError, setFormError] = useState<string | null>(null);

  const saveMutation = useMutation({
    mutationFn: () =>
      saveSlot({
        data: {
          localTime: time,
          timezone,
          recurrence:
            frequency === "daily" ? { frequency: "daily" } : { frequency: "weekly", weekdays },
          latePolicy,
          graceMinutes,
          missionTemplate: { title, topic, durationMinutes, nichePackId },
        },
      }),
    onSuccess: async () => {
      setTitle("");
      setTopic("");
      setFormError(null);
      await queryClient.invalidateQueries({ queryKey: ["calendar-slots"] });
    },
    onError: (saveError) => setFormError(saveError.message),
  });
  const toggleMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      setEnabled({ data: { id, enabled } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["calendar-slots"] }),
    onError: (toggleError) => setFormError(toggleError.message),
  });
  const readMutation = useMutation({
    mutationFn: (id: string) => markRead({ data: { id } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["production-notifications"] }),
    onError: (readError) => setFormError(readError.message),
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    saveMutation.mutate();
  };

  return (
    <main className="space-y-8">
      <header className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
          Server-side scheduling
        </p>
        <h1 className="font-display text-3xl tracking-tight">PRODUCTION CALENDAR</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">
          A calendar occurrence creates a project and mission only. It never uploads or publishes;
          production and public-publishing approvals remain separate.
        </p>
      </header>

      <form onSubmit={submit} className="grid gap-4 rounded-xl border border-border bg-card p-5">
        <h2 className="font-display text-xl">Add a recurring mission slot</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">
            Mission title
            <input
              required
              maxLength={200}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              className="rounded-md border border-border bg-background px-3 py-2"
            />
          </label>
          <label className="grid gap-1 text-sm">
            Topic or editorial prompt
            <input
              required
              maxLength={1000}
              value={topic}
              onChange={(event) => setTopic(event.target.value)}
              className="rounded-md border border-border bg-background px-3 py-2"
            />
          </label>
          <label className="grid gap-1 text-sm">
            Local start time
            <input
              type="time"
              required
              value={time}
              onChange={(event) => setTime(event.target.value)}
              className="rounded-md border border-border bg-background px-3 py-2"
            />
          </label>
          <label className="grid gap-1 text-sm">
            IANA timezone
            <input
              required
              value={timezone}
              onChange={(event) => setTimezone(event.target.value)}
              className="rounded-md border border-border bg-background px-3 py-2"
              placeholder="America/New_York"
            />
          </label>
          <label className="grid gap-1 text-sm">
            Repeats
            <select
              value={frequency}
              onChange={(event) => setFrequency(event.target.value as "daily" | "weekly")}
              className="rounded-md border border-border bg-background px-3 py-2"
            >
              <option value="weekly">Weekly</option>
              <option value="daily">Daily</option>
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            Niche pack
            <select
              value={nichePackId}
              onChange={(event) => setNichePackId(event.target.value)}
              className="rounded-md border border-border bg-background px-3 py-2"
            >
              {listNichePacks().map((pack) => (
                <option key={pack.id} value={pack.id}>
                  {pack.displayName}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            Duration (minutes)
            <input
              type="number"
              min={1}
              max={180}
              required
              value={durationMinutes}
              onChange={(event) => setDurationMinutes(Number(event.target.value))}
              className="rounded-md border border-border bg-background px-3 py-2"
            />
          </label>
          <label className="grid gap-1 text-sm">
            Late occurrence behavior
            <select
              value={latePolicy}
              onChange={(event) =>
                setLatePolicy(
                  event.target.value as "run_next_tick" | "skip_after_grace" | "require_review",
                )
              }
              className="rounded-md border border-border bg-background px-3 py-2"
            >
              <option value="run_next_tick">Create on next scheduler tick</option>
              <option value="skip_after_grace">Mark missed after grace period</option>
              <option value="require_review">Require review after grace period</option>
            </select>
          </label>
          {latePolicy !== "run_next_tick" && (
            <label className="grid gap-1 text-sm">
              Grace period (minutes)
              <input
                type="number"
                min={0}
                max={10080}
                value={graceMinutes}
                onChange={(event) => setGraceMinutes(Number(event.target.value))}
                className="rounded-md border border-border bg-background px-3 py-2"
              />
            </label>
          )}
        </div>

        {frequency === "weekly" && (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Weekdays</legend>
            <div className="flex flex-wrap gap-3">
              {WEEKDAYS.map((day) => (
                <label key={day.value} className="flex items-center gap-1.5 text-sm">
                  <input
                    type="checkbox"
                    checked={weekdays.includes(day.value)}
                    onChange={(event) =>
                      setWeekdays((current) =>
                        event.target.checked
                          ? [...current, day.value].sort()
                          : current.filter((value) => value !== day.value),
                      )
                    }
                  />
                  {day.label}
                </label>
              ))}
            </div>
          </fieldset>
        )}

        {formError && (
          <p role="alert" className="text-sm text-destructive">
            {formError}
          </p>
        )}
        <button
          type="submit"
          disabled={saveMutation.isPending || (frequency === "weekly" && weekdays.length === 0)}
          className="w-fit rounded-md bg-foreground px-4 py-2 text-sm font-semibold text-background disabled:opacity-50"
        >
          {saveMutation.isPending ? "Saving…" : "Save calendar slot"}
        </button>
      </form>

      <section className="space-y-3">
        <h2 className="font-display text-xl">Production notifications</h2>
        {notificationError && (
          <p role="alert" className="text-sm text-destructive">
            {notificationError.message}
          </p>
        )}
        {notifications.length === 0 && (
          <p className="rounded-xl border border-border p-5 text-sm text-muted-foreground">
            No production notifications yet.
          </p>
        )}
        <div className="grid gap-2">
          {notifications.map((notification) => (
            <article
              key={notification.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3"
            >
              <div>
                <p className="text-sm font-semibold">
                  {notification.kind.replaceAll("_", " ")}
                  {!notification.read_at && (
                    <span className="ml-2 text-xs font-normal text-primary">New</span>
                  )}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {JSON.stringify(notification.payload)}
                </p>
              </div>
              {!notification.read_at && (
                <button
                  type="button"
                  disabled={readMutation.isPending}
                  onClick={() => readMutation.mutate(notification.id)}
                  className="rounded-md border border-border px-3 py-1.5 text-xs font-medium"
                >
                  Mark read
                </button>
              )}
            </article>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-xl">Scheduled slots</h2>
        {isLoading && <p className="text-sm text-muted-foreground">Loading calendar…</p>}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error.message}
          </p>
        )}
        {!isLoading && slots.length === 0 && (
          <p className="rounded-xl border border-border p-5 text-sm text-muted-foreground">
            No recurring slots yet.
          </p>
        )}
        <div className="grid gap-3">
          {slots.map((slot) => {
            const template =
              slot.mission_template && typeof slot.mission_template === "object"
                ? (slot.mission_template as Record<string, unknown>)
                : {};
            return (
              <article
                key={slot.id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-card p-4"
              >
                <div>
                  <h3 className="font-semibold">
                    {String(template["title"] ?? "Untitled mission")}
                  </h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {slot.local_time.slice(0, 5)} · {slot.timezone} ·{" "}
                    {slot.late_policy.replaceAll("_", " ")}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {slot.enabled ? "Enabled" : "Paused"} · niche{" "}
                    {String(template["nichePackId"] ?? "universal")}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={toggleMutation.isPending}
                  onClick={() => toggleMutation.mutate({ id: slot.id, enabled: !slot.enabled })}
                  className="rounded-md border border-border px-3 py-2 text-sm font-medium"
                >
                  {slot.enabled ? "Pause" : "Resume"}
                </button>
              </article>
            );
          })}
        </div>
      </section>
    </main>
  );
}
