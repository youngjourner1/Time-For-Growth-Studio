import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { AlertCircle, Check, Lightbulb, Loader2, Sparkles } from "lucide-react";
import { createProject, getWorkspace } from "@/lib/studio.functions";
import { suggestTitles } from "@/lib/pipeline.functions";
import { usePipelineRunner } from "@/lib/pipeline-runner";

export const Route = createFileRoute("/_authenticated/create")({
  head: () => ({
    meta: [
      { title: "Create content — Time-For-Growth-Studio" },
      { name: "description", content: "Turn one idea into a script, storyboard and YouTube pack in one run." },
      { property: "og:title", content: "Create content" },
      { property: "og:description", content: "Idea in, full episode production pack out." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Create,
});

const DURATIONS = [8, 10, 12] as const;
const PILLARS = [
  "Mindset",
  "Discipline",
  "Habits",
  "Productivity",
  "Studying",
  "Confidence",
  "Focus",
  "Sleep",
  "Money",
  "Goals",
];

function Create() {
  const navigate = useNavigate();
  const {
    data: workspace,
    error: workspaceError,
    isPending: workspacePending,
    refetch: refetchWorkspace,
  } = useQuery({ queryKey: ["workspace"], queryFn: () => getWorkspace() });

  const create = useServerFn(createProject);
  const suggest = useServerFn(suggestTitles);
  const runner = usePipelineRunner();
  const { steps, busy, error, setError } = runner;

  const [pipelineType, setPipelineType] = useState<"long_form" | "standalone_short">("long_form");
  const [topic, setTopic] = useState("");
  const [channelId, setChannelId] = useState("");
  const [characterId, setCharacterId] = useState("");
  const [minutes, setMinutes] = useState<number>(8);
  const [shortSeconds, setShortSeconds] = useState<number>(55);
  const [pillar, setPillar] = useState("Mindset");
  const [instructions, setInstructions] = useState("");
  const [visualStyle, setVisualStyle] = useState("");
  const [projectId, setProjectId] = useState<string | null>(null);

  const [ideas, setIdeas] = useState<{ title: string; angle: string; hook: string }[]>([]);
  const [ideasBusy, setIdeasBusy] = useState(false);
  const [ideasError, setIdeasError] = useState("");

  const channels = workspace?.channels ?? [];
  const channel =
    channelId || channels.find((item) => item.is_default)?.id || channels[0]?.id || "";
  const selectedChannel = channels.find((item) => item.id === channel);
  const channelDna = selectedChannel?.dna as Record<string, unknown> | null | undefined;
  const storedPillars = Array.isArray(channelDna?.["content_pillars"])
    ? channelDna["content_pillars"].filter(
        (value): value is string => typeof value === "string" && value.trim().length > 0,
      )
    : [];
  const pillars = storedPillars.length
    ? storedPillars
    : selectedChannel?.niche?.trim()
      ? [selectedChannel.niche.trim()]
      : PILLARS;
  const preferredPillar =
    typeof channelDna?.["default_content_pillar"] === "string" &&
    pillars.includes(channelDna["default_content_pillar"])
      ? channelDna["default_content_pillar"]
      : (pillars[0] ?? "");
  const selectedPillar = pillars.includes(pillar) ? pillar : preferredPillar;
  const characters = (workspace?.characters ?? []).filter(
    (item) => !item.channel_id || item.channel_id === channel,
  );
  const character = characters.some((item) => item.id === characterId)
    ? characterId
    : (characters.find((item) => item.is_default)?.id ?? characters[0]?.id ?? "");

  useEffect(() => {
    setPillar(preferredPillar);
  }, [channel, preferredPillar]);

  const getIdeas = async () => {
    if (!channel) return setIdeasError("Create a channel first on the Channels page.");
    setIdeasBusy(true);
    setIdeasError("");
    try {
      const promptSeed =
        pipelineType === "standalone_short"
          ? topic
            ? `${topic} (format: high retention 60s viral vertical short hook)`
            : "viral 60s hook"
          : topic;
      const res = await suggest({
        data: { channelId: channel, seed: promptSeed, pillar: selectedPillar },
      });
      setIdeas(res.ideas);
    } catch (err) {
      setIdeasError(err instanceof Error ? err.message : "Couldn't get ideas. Try again.");
    } finally {
      setIdeasBusy(false);
    }
  };

  const run = async (e: React.FormEvent) => {
    e.preventDefault();
    if (topic.trim().length < 6) return setError("Describe the video idea in a few more words.");
    if (!channel) return setError("Create a channel first on the Channels page.");
    setError("");
    runner.setBusy(true);
    runner.setSteps([{ key: "project", label: "Saving the project", state: "running" }]);
    try {
      const project = await create({
        data: {
          topic: topic.trim(),
          channel_id: channel,
          character_id: character || null,
          duration_minutes: pipelineType === "standalone_short" ? 1 : minutes,
          content_pillar: selectedPillar || null,
          instructions: instructions.trim() || null,
          visual_style: visualStyle.trim() || null,
          pipeline_type: pipelineType,
        },
      });
      setProjectId(project.id);
      await runner.run(
        project.id,
        [{ key: "project", label: "Saving the project", state: "done" }],
        pipelineType,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      runner.set("project", { state: "failed" });
      runner.setBusy(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <form
        onSubmit={run}
        className="rounded-2xl border border-border bg-gradient-to-br from-card via-card to-primary/5 p-6 shadow-sm"
      >
        <div className="mb-5 space-y-1.5">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-primary">
            <Sparkles className="h-3 w-3" /> AI Production Launcher
          </div>
          <h1 className="font-display text-3xl tracking-tight">CREATE NEW CONTENT</h1>
          <p className="text-sm text-muted-foreground">
            Choose a production pipeline — research, script, storyboard, captions &amp; Shorts pack
            run automatically.
          </p>
        </div>

        {/* Pipeline Selector */}
        <div className="mb-6 grid grid-cols-1 sm:grid-cols-2 gap-3 p-1 rounded-xl bg-muted/40 border border-border">
          <button
            type="button"
            onClick={() => {
              setPipelineType("long_form");
              setMinutes(8);
            }}
            className={`flex flex-col items-start p-3.5 rounded-lg text-left transition-all ${
              pipelineType === "long_form"
                ? "bg-card border border-foreground/30 shadow-sm text-foreground ring-1 ring-foreground/10"
                : "opacity-75 hover:opacity-100 border border-transparent"
            }`}
          >
            <div className="flex items-center gap-2 font-display text-sm font-semibold">
              <span className="text-base">🎬</span> Long-Form Video Pipeline
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              8–12 min episode script, full storyboard, fact-check + 3 auto-derived shorts packages.
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              setPipelineType("standalone_short");
              setMinutes(1);
            }}
            className={`flex flex-col items-start p-3.5 rounded-lg text-left transition-all ${
              pipelineType === "standalone_short"
                ? "bg-card border border-primary/50 shadow-sm text-foreground ring-1 ring-primary/20"
                : "opacity-75 hover:opacity-100 border border-transparent"
            }`}
          >
            <div className="flex items-center gap-2 font-display text-sm font-semibold">
              <span className="text-base">⚡</span> Standalone Short Pipeline
              <span className="rounded bg-primary/20 text-primary text-[10px] px-1.5 py-0.5 uppercase tracking-wider font-mono">
                New
              </span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Direct 60s vertical video. Instant viral hook, 9:16 vertical scenes, captions & sound directions.
            </p>
          </button>
        </div>

        <Field label={pipelineType === "standalone_short" ? "Short video topic or hook idea" : "Video topic"}>
          <textarea
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            rows={2}
            placeholder={
              pipelineType === "standalone_short"
                ? "The 2-Minute Rule That Cured My Procrastination"
                : "Why You Feel Behind in Life — And What To Do About It"
            }
            className="w-full rounded-md border border-border bg-background p-3 text-sm outline-none focus:border-foreground"
          />
          <button
            type="button"
            onClick={getIdeas}
            disabled={ideasBusy}
            className="mt-2 inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-xs font-semibold hover:bg-accent disabled:opacity-50"
          >
            {ideasBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lightbulb className="h-4 w-4" />}
            {ideasBusy
              ? "Thinking…"
              : pipelineType === "standalone_short"
              ? "Suggest viral 60s hooks"
              : "Suggest high-retention titles"}
          </button>
          {ideasError && <p className="mt-2 text-xs text-destructive">{ideasError}</p>}
          {ideas.length > 0 && (
            <ul className="mt-3 grid gap-2">
              {ideas.map((i) => (
                <li key={i.title}>
                  <button
                    type="button"
                    onClick={() => setTopic(i.title)}
                    className={`w-full rounded-md border p-3 text-left transition-colors hover:border-foreground ${
                      topic === i.title ? "border-foreground" : "border-border"
                    }`}
                  >
                    <span className="block text-sm font-semibold">{i.title}</span>
                    <span className="mt-1 block text-[11px] uppercase tracking-widest text-muted-foreground">
                      {i.angle}
                    </span>
                    <span className="mt-1 block text-xs text-muted-foreground">Hook: {i.hook}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Channel">
            <select
              value={channel}
              onChange={(e) => {
                setChannelId(e.target.value);
                setCharacterId("");
              }}
              className="w-full rounded-md border border-border bg-background p-3 text-sm"
            >
              {workspacePending ? (
                <option value="">Loading channels…</option>
              ) : channels.length ? (
                channels.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))
              ) : (
                <option value="">
                  {workspaceError ? "Channel data unavailable" : "No channels found"}
                </option>
              )}
            </select>
            {workspaceError && (
              <p role="alert" className="mt-2 text-xs text-destructive">
                Could not load workspace data:{" "}
                {workspaceError instanceof Error ? workspaceError.message : "Unknown error."}{" "}
                <button
                  type="button"
                  onClick={() => void refetchWorkspace()}
                  className="underline underline-offset-2"
                >
                  Retry
                </button>
              </p>
            )}
          </Field>
          <Field label="Character">
            <select
              value={character}
              onChange={(e) => setCharacterId(e.target.value)}
              className="w-full rounded-md border border-border bg-background p-3 text-sm"
            >
              {characters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <Field label="Duration">
          {pipelineType === "standalone_short" ? (
            <div className="flex flex-wrap gap-2 items-center">
              {[30, 45, 55, 60].map((s) => (
                <Chip key={s} active={shortSeconds === s} onClick={() => setShortSeconds(s)}>
                  {s}s (Vertical)
                </Chip>
              ))}
              <span className="text-xs text-muted-foreground ml-1">
                Optimized for YouTube Shorts & Reels algorithms
              </span>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {DURATIONS.map((d) => (
                <Chip key={d} active={minutes === d} onClick={() => setMinutes(d)}>
                  {d} min
                </Chip>
              ))}
              <input
                type="number"
                min={1}
                max={30}
                value={minutes}
                onChange={(e) => setMinutes(Number(e.target.value))}
                className="w-20 rounded-full border border-border bg-background px-3 py-1.5 text-xs"
              />
            </div>
          )}
        </Field>

        <Field label="Content pillar">
          <div className="flex flex-wrap gap-2">
            {pillars.map((p) => (
              <Chip key={p} active={pillar === p} onClick={() => setPillar(p)}>
                {p}
              </Chip>
            ))}
          </div>
        </Field>

        <Field label="Visual style (optional override)">
          <input
            value={visualStyle}
            onChange={(e) => setVisualStyle(e.target.value)}
            placeholder="Minimalist 2D hand-drawn storytelling, clean black outlines, off-white backgrounds"
            className="w-full rounded-md border border-border bg-background p-3 text-sm outline-none focus:border-foreground"
          />
        </Field>

        <Field label="Extra instructions (optional)">
          <textarea
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            rows={3}
            placeholder="Anything this specific video must include or avoid."
            className="w-full rounded-md border border-border bg-background p-3 text-sm outline-none focus:border-foreground"
          />
        </Field>

        {error && (
          <p className="mt-2 flex items-start gap-2 text-xs text-destructive">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
          </p>
        )}

        <button
          type="submit"
          disabled={busy}
          className="mt-5 inline-flex items-center gap-2 rounded-md bg-foreground px-6 py-3 text-sm font-semibold text-background disabled:opacity-50"
        >
          {busy ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Sparkles className="h-4 w-4" />
          )}
          {busy
            ? "Producing…"
            : pipelineType === "standalone_short"
            ? "⚡ Produce Standalone Short"
            : "Create content"}
        </button>
      </form>

      <aside className="rounded-xl border border-border bg-card p-5">
        <h2 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
          Production pipeline
        </h2>
        {steps.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">
            Each stage runs on its own and saves as it finishes, so nothing is lost if one step fails.
          </p>
        ) : (
          <ul className="mt-4 grid gap-3">
            {steps.map((s) => (
              <li key={s.key} className="flex items-start gap-2 text-sm">
                <span className="mt-0.5">
                  {s.state === "done" ? (
                    <Check className="h-4 w-4" />
                  ) : s.state === "running" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : s.state === "failed" ? (
                    <AlertCircle className="h-4 w-4 text-destructive" />
                  ) : (
                    <span className="block h-4 w-4 rounded-full border border-border" />
                  )}
                </span>
                <span className={s.state === "waiting" ? "text-muted-foreground" : ""}>
                  {s.label}
                  {s.note && <span className="block text-xs text-muted-foreground">{s.note}</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
        {projectId && (
          <button
            type="button"
            onClick={() => navigate({ to: "/projects/$id", params: { id: projectId } })}
            className="mt-5 w-full rounded-md border border-border px-4 py-2 text-xs font-semibold hover:bg-accent"
          >
            Open project workspace
          </button>
        )}
      </aside>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="mt-5">
      <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
        {label}
      </p>
      {children}
    </div>
  );
}

function Chip({
  children,
  active,
  onClick,
}: {
  children: React.ReactNode;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
        active
          ? "border-foreground bg-foreground text-background"
          : "border-border text-muted-foreground hover:bg-accent hover:text-foreground"
      }`}
    >
      {children}
    </button>
  );
}
