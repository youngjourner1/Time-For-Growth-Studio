import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import {
  listCalendarChannels,
  listCalendarSlots,
  listProductionNotifications,
  markProductionNotificationRead,
  saveCalendarSlot,
  setCalendarSlotEnabled,
} from "@/lib/calendar.functions";
import { listNichePacks } from "@/lib/research/niche-packs";

export const Route = createFileRoute("/_authenticated/calendar")({
  head: () => ({ meta: [{ title: "Production calendar — Time-For-Growth-Studio" }] }),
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
  const loadChannels = useServerFn(listCalendarChannels);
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
  const {
    data: channels = [],
    isLoading: channelsLoading,
    error: channelsError,
  } = useQuery({
    queryKey: ["calendar-channels"],
    queryFn: () => loadChannels(),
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
  const [channelId, setChannelId] = useState("");
  const [contentFormat, setContentFormat] = useState("explainer");
  const [autoProduction, setAutoProduction] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingEnabled, setEditingEnabled] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  const saveMutation = useMutation({
    mutationFn: () =>
      saveSlot({
        data: {
          ...(editingId ? { id: editingId } : {}),
          channelId,
          localTime: time,
          timezone,
          recurrence:
            frequency === "daily" ? { frequency: "daily" } : { frequency: "weekly", weekdays },
          latePolicy,
          graceMinutes,
          enabled: editingEnabled,
          missionTemplate: {
            title,
            topic,
            durationMinutes,
            nichePackId,
            contentFormat,
            targetPlatform: "youtube",
            autoProduction,
            autoPublishEnabled: false,
            reviewPolicy: "human_review_required",
          },
        },
      }),
    onSuccess: async () => {
      setTitle("");
      setTopic("");
      setEditingId(null);
      setEditingEnabled(true);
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
  const saveButtonLabel = editingId ? "Update calendar slot" : "Save calendar slot";

  const editSlot = (slot: (typeof slots)[number]) => {
    const template =
      slot.mission_template && typeof slot.mission_template === "object"
        ? (slot.mission_template as Record<string, unknown>)
        : {};
    const recurrence =
      slot.recurrence && typeof slot.recurrence === "object"
        ? (slot.recurrence as Record<string, unknown>)
        : {};
    setEditingId(slot.id);
    setEditingEnabled(slot.enabled);
    setChannelId(slot.channel_id ?? "");
    setTitle(String(template["title"] ?? ""));
    setTopic(String(template["topic"] ?? ""));
    setDurationMinutes(Number(template["durationMinutes"] ?? 8));
    setNichePackId(String(template["nichePackId"] ?? "universal"));
    setContentFormat(String(template["contentFormat"] ?? "explainer"));
    setAutoProduction(template["autoProduction"] !== false);
    setTime(slot.local_time.slice(0, 5));
    setTimezone(slot.timezone);
    setLatePolicy(slot.late_policy as "run_next_tick" | "skip_after_grace" | "require_review");
    setGraceMinutes(slot.grace_minutes);
    if (recurrence["frequency"] === "daily") {
      setFrequency("daily");
      setWeekdays([]);
    } else {
      setFrequency("weekly");
      setWeekdays(
        Array.isArray(recurrence["weekdays"])
          ? recurrence["weekdays"].filter(
              (day): day is number => typeof day === "number" && Number.isInteger(day),
            )
          : [1, 2, 3, 4, 5],
      );
    }
    setFormError(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <main className="space-y-6">
      <header className="rounded-2xl border border-border bg-gradient-to-br from-card via-card to-primary/5 p-6">
        <div className="space-y-1.5">
          <p className="inline-flex items-center rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-primary">
            Server-Side Automation
          </p>
          <h1 className="font-display text-3xl tracking-tight">PRODUCTION CALENDAR</h1>
          <p className="max-w-3xl text-sm text-muted-foreground">
            Schedule recurring video productions with durable server-side ticks. Public YouTube
            publishing remains safe and manual unless explicitly triggered.
          </p>
        </div>
        <div className="mt-4 flex flex-wrap gap-2 text-[11px] font-semibold">
          <span className="rounded-lg border border-border/80 bg-background/70 px-3 py-1.5">
            {slots.filter((s) => s.enabled).length} Active Slot(s)
          </span>
          <span className="rounded-lg border border-border/80 bg-background/70 px-3 py-1.5">
            {channels.length} Channel(s)
          </span>
          <span className="rounded-lg border border-border/80 bg-background/70 px-3 py-1.5">
            {notifications.filter((n) => !n.read_at).length} Unread Alert(s)
          </span>
        </div>
      </header>

      <form
        onSubmit={submit}
        className="grid gap-4 rounded-2xl border border-border bg-card p-6 shadow-sm"
      >
        <h2 className="font-display text-xl">
          {editingId ? "Edit recurring mission slot" : "Add a recurring mission slot"}
        </h2>
        {channelsError && (
          <p role="alert" className="text-sm text-destructive">
            {channelsError.message}
          </p>
        )}
        {channels.length === 0 && !channelsLoading && !channelsError && (
          <p role="alert" className="text-sm text-destructive">
            Connect or create a channel before scheduling production.
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">
            Channel
            <select
              required
              value={channelId}
              onChange={(event) => setChannelId(event.target.value)}
              className="rounded-md border border-border bg-background px-3 py-2"
            >
              <option value="">Select a channel</option>
              {channels.map((channel) => (
                <option key={channel.id} value={channel.id}>
                  {channel.name} {channel.niche ? `· ${channel.niche}` : ""}
                </option>
              ))}
            </select>
          </label>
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
            Content format
            <select
              value={contentFormat}
              onChange={(event) => setContentFormat(event.target.value)}
              className="rounded-md border border-border bg-background px-3 py-2"
            >
              <option value="explainer">Explainer</option>
              <option value="documentary">Documentary</option>
              <option value="narrative">Narrative</option>
              <option value="analysis">Analysis</option>
            </select>
          </label>
          <p className="self-end text-sm text-muted-foreground">
            Target: YouTube · human review gates required · auto-publishing off
          </p>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={autoProduction}
              onChange={(event) => setAutoProduction(event.target.checked)}
            />
            Queue production automatically when the slot occurs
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
          disabled={
            saveMutation.isPending ||
            channels.length === 0 ||
            !channelId ||
            (frequency === "weekly" && weekdays.length === 0)
          }
          className="w-fit rounded-md bg-foreground px-4 py-2 text-sm font-semibold text-background disabled:opacity-50"
        >
          {saveMutation.isPending ? "Saving…" : saveButtonLabel}
        </button>
        {editingId && (
          <button
            type="button"
            onClick={() => {
              setEditingId(null);
              setEditingEnabled(true);
              setFormError(null);
            }}
            className="w-fit rounded-md border border-border px-4 py-2 text-sm font-medium"
          >
            Cancel edit
          </button>
        )}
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
                  <p className="mt-1 text-xs text-muted-foreground">
                    Channel:{" "}
                    {channels.find((channel) => channel.id === slot.channel_id)?.name ??
                      "Needs selection"}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => editSlot(slot)}
                    className="rounded-md border border-border px-3 py-2 text-sm font-medium"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    disabled={toggleMutation.isPending || !slot.channel_id}
                    onClick={() => toggleMutation.mutate({ id: slot.id, enabled: !slot.enabled })}
                    className="rounded-md border border-border px-3 py-2 text-sm font-medium"
                  >
                    {slot.enabled ? "Pause" : "Resume"}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </main>
  );
}
