import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import {
  Loader2,
  Youtube,
  Sparkles,
  Trash2,
  Star,
  Key,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  Plus,
  X,
  Code,
  LayoutGrid,
  CheckCircle2,
  AlertCircle,
  HelpCircle,
} from "lucide-react";
import {
  createChannel,
  createStarterWorkspace,
  addLegacyTimeForGrowthChannel,
  getWorkspace,
  updateChannel,
  updateCharacter,
  deleteChannel,
  setDefaultChannel,
  importYouTubeChannel,
} from "@/lib/studio.functions";
import {
  learnFromYouTubeChannel,
  saveYouTubeApiKey,
} from "@/lib/youtube-channel-learn.server";

export const Route = createFileRoute("/_authenticated/channels")({
  head: () => ({
    meta: [
      { title: "Channels & DNA — Time For Growth Studio" },
      {
        name: "description",
        content:
          "Manage multiple YouTube channels, import styles from YouTube, and customize channel DNA.",
      },
      { property: "og:title", content: "Channels & DNA" },
      {
        property: "og:description",
        content: "Multi-channel management and YouTube DNA learning.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Channels,
});

function Channels() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["workspace"],
    queryFn: () => getWorkspace(),
  });
  const saveChannel = useServerFn(updateChannel);
  const addChannel = useServerFn(createChannel);
  const removeChannel = useServerFn(deleteChannel);
  const makeDefaultChannel = useServerFn(setDefaultChannel);
  const importChannelFromYt = useServerFn(importYouTubeChannel);
  const setUpStarter = useServerFn(createStarterWorkspace);
  const addLegacyChannel = useServerFn(addLegacyTimeForGrowthChannel);
  const saveCharacter = useServerFn(updateCharacter);
  const saveYtKey = useServerFn(saveYouTubeApiKey);

  // Form states
  const [addMode, setAddMode] = useState<"youtube" | "manual">("youtube");
  const [ytImportUrl, setYtImportUrl] = useState("");
  const [isImporting, setIsImporting] = useState(false);
  const [name, setName] = useState("");
  const [niche, setNiche] = useState("");
  const [msg, setMsg] = useState<{ text: string; type: "ok" | "err" } | null>(null);

  // YouTube API Key drawer
  const [showKeySetup, setShowKeySetup] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [savingKey, setSavingKey] = useState(false);

  const run = async (fn: () => Promise<unknown>, okMsg: string) => {
    setMsg(null);
    try {
      await fn();
      setMsg({ text: okMsg, type: "ok" });
      await qc.invalidateQueries({ queryKey: ["workspace"] });
    } catch (e) {
      setMsg({
        text: e instanceof Error ? e.message : "Action failed.",
        type: "err",
      });
    }
  };

  const handleImportYouTube = async () => {
    if (!ytImportUrl.trim()) return;
    setIsImporting(true);
    setMsg(null);
    try {
      const res = await importChannelFromYt({
        data: { youtubeUrl: ytImportUrl.trim() },
      });
      setMsg({
        text: `Successfully imported "${res.channelName}" (${res.niche}) with learned DNA!`,
        type: "ok",
      });
      setYtImportUrl("");
      await qc.invalidateQueries({ queryKey: ["workspace"] });
    } catch (e) {
      setMsg({
        text: e instanceof Error ? e.message : "Failed to import YouTube channel.",
        type: "err",
      });
    } finally {
      setIsImporting(false);
    }
  };

  const handleSaveApiKey = async () => {
    if (!apiKeyInput.trim()) return;
    setSavingKey(true);
    try {
      await saveYtKey({ data: { apiKey: apiKeyInput.trim() } });
      setMsg({ text: "YouTube API key saved successfully!", type: "ok" });
      setApiKeyInput("");
      setShowKeySetup(false);
    } catch (e) {
      setMsg({
        text: e instanceof Error ? e.message : "Failed to save API key.",
        type: "err",
      });
    } finally {
      setSavingKey(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 py-12 text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" />
        <span>Loading channels & DNA...</span>
      </div>
    );
  }

  const channels = data?.channels ?? [];

  return (
    <div className="grid gap-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
        <div>
          <h1 className="font-display text-3xl tracking-tight">CHANNELS & DNA</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage multiple YouTube channels across different niches. Learn tone, style, and content rules directly from YouTube.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowKeySetup(!showKeySetup)}
          className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium hover:bg-accent"
        >
          <Key className="h-3.5 w-3.5 text-muted-foreground" />
          <span>YouTube API Key</span>
          {showKeySetup ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>
      </div>

      {/* API Key Drawer */}
      {showKeySetup && (
        <section className="rounded-xl border border-primary/20 bg-primary/5 p-4">
          <div className="flex items-start gap-3">
            <Key className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <div className="flex-1 space-y-2">
              <h3 className="text-sm font-semibold">YouTube Data API Key</h3>
              <p className="text-xs text-muted-foreground">
                Required to fetch channel metadata and top videos for YouTube DNA learning. If you don't have one, get a free key from the{" "}
                <a
                  href="https://console.cloud.google.com/apis/credentials"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline hover:text-foreground"
                >
                  Google Cloud Console (YouTube Data API v3)
                </a>
                .
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <input
                  type="password"
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  placeholder="Paste AIzaSy... key"
                  className="w-full max-w-md rounded-md border border-border bg-background px-3 py-2 text-xs font-mono"
                />
                <button
                  type="button"
                  disabled={!apiKeyInput.trim() || savingKey}
                  onClick={handleSaveApiKey}
                  className="rounded-md bg-foreground px-3 py-2 text-xs font-semibold text-background hover:opacity-90 disabled:opacity-50"
                >
                  {savingKey ? "Saving..." : "Save Key"}
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Global alert message */}
      {msg && (
        <div
          className={`flex items-center gap-2 rounded-lg border p-3 text-sm ${
            msg.type === "ok"
              ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-400"
              : "border-destructive/20 bg-destructive/10 text-destructive"
          }`}
        >
          {msg.type === "ok" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0" />
          )}
          <span className="flex-1">{msg.text}</span>
          <button
            type="button"
            onClick={() => setMsg(null)}
            className="text-xs opacity-70 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Starter Channel setup prompts */}
      {(!channels.length || !(data?.characters.length ?? 0)) && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4">
          <p className="max-w-xl text-sm text-muted-foreground">
            Start with a ready-made Time For Growth channel and character, then customize their DNA.
          </p>
          <button
            type="button"
            onClick={() =>
              run(async () => {
                const result = await setUpStarter();
                return result.channelCreated || result.characterCreated
                  ? "Starter setup complete."
                  : "Starter channel and character already exist.";
              }, "Starter setup complete.")
            }
            className="rounded-md bg-foreground px-4 py-2 text-sm font-semibold text-background"
          >
            Set up starter channel and character
          </button>
        </section>
      )}

      {!channels.some((c) => c.name === "Time For Growth") && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4">
          <p className="max-w-xl text-sm text-muted-foreground">
            Add the original Time For Growth channel DNA and its JAY character from the previous version.
          </p>
          <button
            type="button"
            onClick={() =>
              run(async () => {
                const result = await addLegacyChannel();
                return result.created
                  ? "Legacy channel and JAY character added."
                  : "Legacy channel already exists.";
              }, "Legacy channel + JAY added.")
            }
            className="rounded-md border border-border px-4 py-2 text-sm font-semibold hover:bg-accent"
          >
            Add legacy channel + JAY
          </button>
        </section>
      )}

      {/* Channel List */}
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
            YOUR CHANNELS ({channels.length})
          </h2>
          <span className="text-xs text-muted-foreground">
            Each channel holds distinct visual styles, niches, and storytelling DNA.
          </span>
        </div>

        {channels.map((c) => (
          <ChannelCard
            key={c.id}
            channel={c}
            isDefault={c.is_default}
            onSave={(patch) =>
              run(() => saveChannel({ data: { id: c.id, ...patch } }), "Channel saved.")
            }
            onDelete={() =>
              run(() => removeChannel({ data: { id: c.id } }), `Channel "${c.name}" deleted.`)
            }
            onSetDefault={() =>
              run(
                () => makeDefaultChannel({ data: { id: c.id } }),
                `"${c.name}" set as default channel.`,
              )
            }
            onLearnSuccess={(title) => {
              setMsg({
                text: `Successfully learned DNA from YouTube channel "${title}"!`,
                type: "ok",
              });
              qc.invalidateQueries({ queryKey: ["workspace"] });
            }}
          />
        ))}
      </div>

      {/* Add a Channel Section */}
      <section className="rounded-xl border border-border bg-card p-6">
        <div className="flex items-center justify-between border-b border-border pb-4">
          <div>
            <h2 className="font-display text-xl tracking-tight">ADD NEW CHANNEL</h2>
            <p className="text-xs text-muted-foreground">
              Run multiple channels with different niches. Learn from existing YouTube channels or build manually.
            </p>
          </div>

          <div className="flex rounded-lg border border-border bg-muted/30 p-1 text-xs font-medium">
            <button
              type="button"
              onClick={() => setAddMode("youtube")}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 transition-colors ${
                addMode === "youtube"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Youtube className="h-3.5 w-3.5 text-red-500" />
              <span>Learn from YouTube</span>
            </button>
            <button
              type="button"
              onClick={() => setAddMode("manual")}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 transition-colors ${
                addMode === "manual"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Manual Setup</span>
            </button>
          </div>
        </div>

        {addMode === "youtube" ? (
          <div className="mt-4 space-y-3">
            <p className="text-xs text-muted-foreground">
              Enter any YouTube channel URL or handle (e.g.{" "}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                https://youtube.com/@hubermanlab
              </code>{" "}
              or{" "}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                @aliabdaal
              </code>
              ). The AI will fetch their public videos, extract their audience, tone, storytelling style, and content rules, and create a ready-to-use channel for you.
            </p>
            <div className="flex flex-wrap gap-2">
              <input
                value={ytImportUrl}
                onChange={(e) => setYtImportUrl(e.target.value)}
                placeholder="https://youtube.com/@channel or @handle"
                className="min-w-[280px] flex-1 rounded-md border border-border bg-background p-3 text-sm"
              />
              <button
                type="button"
                disabled={!ytImportUrl.trim() || isImporting}
                onClick={handleImportYouTube}
                className="flex items-center gap-2 rounded-md bg-red-600 px-5 py-3 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {isImporting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Analyzing & Learning DNA...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    <span>Import & Learn Channel</span>
                  </>
                )}
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-4 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Channel name (e.g. Mindset Daily)"
              className="rounded-md border border-border bg-background p-3 text-sm"
            />
            <input
              value={niche}
              onChange={(e) => setNiche(e.target.value)}
              placeholder="Niche (e.g. self-improvement, finance, gaming)"
              className="rounded-md border border-border bg-background p-3 text-sm"
            />
            <button
              type="button"
              disabled={!name.trim() || !niche.trim()}
              onClick={() => {
                run(
                  () => addChannel({ data: { name: name.trim(), niche: niche.trim() } }),
                  `Channel "${name}" added.`,
                );
                setName("");
                setNiche("");
              }}
              className="rounded-md bg-foreground px-5 py-3 text-sm font-semibold text-background hover:opacity-90 disabled:opacity-50"
            >
              Add Channel
            </button>
          </div>
        )}
      </section>

      {/* Characters Section */}
      <div className="mt-6 space-y-4">
        <h2 className="font-display text-2xl tracking-tight">CHARACTERS & VISUAL IDENTITY</h2>
        <p className="text-xs text-muted-foreground">
          Define recurring characters (like JAY) to maintain visual consistency across all scene generations for your channels.
        </p>

        {(data?.characters ?? []).map((ch) => (
          <CharacterCard
            key={ch.id}
            character={ch}
            onSave={(patch) =>
              run(() => saveCharacter({ data: { id: ch.id, ...patch } }), "Character saved.")
            }
          />
        ))}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Channel Card Component
// ─────────────────────────────────────────────────────────────────────────────

interface ChannelCardProps {
  channel: any;
  isDefault: boolean;
  onSave: (patch: any) => void;
  onDelete: () => void;
  onSetDefault: () => void;
  onLearnSuccess: (name: string) => void;
}

function ChannelCard({
  channel,
  isDefault,
  onSave,
  onDelete,
  onSetDefault,
  onLearnSuccess,
}: ChannelCardProps) {
  const [description, setDescription] = useState(channel.description ?? "");
  const [niche, setNiche] = useState(channel.niche ?? "");
  const [dnaObj, setDnaObj] = useState<Record<string, any>>(channel.dna ?? {});
  const [rawDnaText, setRawDnaText] = useState(JSON.stringify(channel.dna ?? {}, null, 2));
  const [viewMode, setViewMode] = useState<"visual" | "json">("visual");
  const [err, setErr] = useState("");

  // YouTube learning states
  const [ytUrl, setYtUrl] = useState(channel.dna?.youtube_channel_url ?? "");
  const [isLearning, setIsLearning] = useState(false);
  const [learnMsg, setLearnMsg] = useState("");

  const learnFromYt = useServerFn(learnFromYouTubeChannel);

  const handleLearnFromYouTube = async () => {
    if (!ytUrl.trim()) return;
    setIsLearning(true);
    setLearnMsg("");
    setErr("");
    try {
      const res = await learnFromYt({
        data: { channelDbId: channel.id, youtubeUrl: ytUrl.trim() },
      });
      setDnaObj((prev) => ({ ...prev, ...res.learnedDna }));
      setRawDnaText(
        JSON.stringify(
          {
            ...dnaObj,
            ...res.learnedDna,
            youtube_channel_title: res.channelName,
            youtube_subscriber_count: res.subscriberCount,
          },
          null,
          2,
        ),
      );
      if (res.learnedDna.niche) setNiche(res.learnedDna.niche);
      setLearnMsg(`Learned from "${res.channelName}" (${res.videoCount} videos analyzed)!`);
      onLearnSuccess(res.channelName);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "YouTube learning failed.");
    } finally {
      setIsLearning(false);
    }
  };

  const updateDnaField = (field: string, value: any) => {
    const next = { ...dnaObj, [field]: value };
    setDnaObj(next);
    setRawDnaText(JSON.stringify(next, null, 2));
  };

  const handleSave = () => {
    setErr("");
    try {
      let finalDna = dnaObj;
      if (viewMode === "json") {
        finalDna = JSON.parse(rawDnaText);
      }
      onSave({ niche, description, dna: finalDna });
    } catch {
      setErr("The DNA has a JSON formatting error — check commas and quotes.");
    }
  };

  const ytTitle = channel.dna?.youtube_channel_title;
  const ytSubs = channel.dna?.youtube_subscriber_count;
  const ytLearnedAt = channel.dna?.youtube_learned_at;

  const toText = (val: any): string => {
    if (typeof val === "string") return val;
    if (!val) return "";
    if (typeof val === "object") {
      if ("summary" in val && typeof val.summary === "string") return val.summary;
      if ("description" in val && typeof val.description === "string") return val.description;
      return JSON.stringify(val);
    }
    return String(val);
  };

  return (
    <section className="rounded-xl border border-border bg-card p-6 shadow-sm">
      {/* Card Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="font-display text-2xl tracking-tight">{channel.name}</h2>
            {isDefault ? (
              <span className="flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
                <Star className="h-3 w-3 fill-current" />
                Default
              </span>
            ) : (
              <button
                type="button"
                onClick={onSetDefault}
                className="text-xs text-muted-foreground hover:text-foreground"
                title="Make default channel for new projects"
              >
                Set as default
              </button>
            )}
          </div>
          <div className="mt-1 flex items-center gap-2">
            <span className="rounded bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
              {niche || "No niche set"}
            </span>
            {ytTitle && (
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                <Youtube className="h-3.5 w-3.5 text-red-500" />
                <span>Learned from: <strong>{ytTitle}</strong></span>
                {ytSubs && <span>({parseInt(ytSubs, 10).toLocaleString()} subs)</span>}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onDelete}
            className="flex items-center gap-1 rounded-md border border-destructive/20 px-2.5 py-1.5 text-xs text-destructive hover:bg-destructive/10"
            title="Delete this channel"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Delete</span>
          </button>
        </div>
      </div>

      {/* YouTube DNA Learning Bar */}
      <div className="mt-4 rounded-lg border border-border/80 bg-muted/20 p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Youtube className="h-4 w-4 text-red-500" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Learn & Sync from YouTube
            </h3>
          </div>
          {ytLearnedAt && (
            <span className="text-[11px] text-muted-foreground">
              Last synced: {new Date(ytLearnedAt).toLocaleDateString()}
            </span>
          )}
        </div>

        <p className="mt-1 text-xs text-muted-foreground">
          Point to any YouTube channel URL or @handle to extract their niche, tone, storytelling style, and content rules.
        </p>

        <div className="mt-3 flex flex-wrap gap-2">
          <input
            value={ytUrl}
            onChange={(e) => setYtUrl(e.target.value)}
            placeholder="https://youtube.com/@channel or @handle"
            className="min-w-[260px] flex-1 rounded-md border border-border bg-background px-3 py-2 text-xs"
          />
          <button
            type="button"
            disabled={!ytUrl.trim() || isLearning}
            onClick={handleLearnFromYouTube}
            className="flex items-center gap-1.5 rounded-md bg-red-600 px-3 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
          >
            {isLearning ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Learning DNA...</span>
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" />
                <span>{ytTitle ? "Re-learn from YouTube" : "Learn from YouTube"}</span>
              </>
            )}
          </button>
        </div>

        {learnMsg && <p className="mt-2 text-xs font-medium text-emerald-500">{learnMsg}</p>}
      </div>

      {/* General Settings */}
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div>
          <label className="text-xs font-semibold text-muted-foreground">Niche</label>
          <input
            value={niche}
            onChange={(e) => setNiche(e.target.value)}
            placeholder="e.g. Personal Finance, Tech, Health"
            className="mt-1 w-full rounded-md border border-border bg-background p-2.5 text-sm"
          />
        </div>
        <div>
          <label className="text-xs font-semibold text-muted-foreground">Description</label>
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Brief channel summary"
            className="mt-1 w-full rounded-md border border-border bg-background p-2.5 text-sm"
          />
        </div>
      </div>

      {/* Channel DNA Section */}
      <div className="mt-5 border-t border-border pt-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
              CHANNEL DNA & STYLE
            </p>
            <span className="text-[11px] text-muted-foreground">
              (Guides all scriptwriting, hooks, and video tone)
            </span>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                if (viewMode === "json") {
                  try {
                    setDnaObj(JSON.parse(rawDnaText));
                  } catch {
                    // keep raw
                  }
                }
                setViewMode(viewMode === "visual" ? "json" : "visual");
              }}
              className="flex items-center gap-1 rounded border border-border px-2 py-1 text-xs text-muted-foreground hover:bg-accent"
            >
              {viewMode === "visual" ? (
                <>
                  <Code className="h-3 w-3" />
                  <span>JSON Editor</span>
                </>
              ) : (
                <>
                  <LayoutGrid className="h-3 w-3" />
                  <span>Visual Editor</span>
                </>
              )}
            </button>
          </div>
        </div>

        {viewMode === "visual" ? (
          <div className="mt-3 space-y-4">
            {/* Target Audience */}
            <div>
              <label className="text-xs font-medium text-foreground">Target Audience</label>
              <input
                value={toText(dnaObj["target_audience"])}
                onChange={(e) => updateDnaField("target_audience", e.target.value)}
                placeholder="e.g. Young professionals age 22-35 looking to build passive income"
                className="mt-1 w-full rounded-md border border-border bg-background p-2 text-xs"
              />
            </div>

            {/* Content Pillars */}
            <ChipListEditor
              label="Content Pillars"
              items={Array.isArray(dnaObj["content_pillars"]) ? dnaObj["content_pillars"] : []}
              onChange={(items) => updateDnaField("content_pillars", items)}
              placeholder="Add pillar (e.g. Investing, Career, Habits)"
            />

            {/* Tone */}
            <ChipListEditor
              label="Tone & Voice"
              items={Array.isArray(dnaObj["tone"]) ? dnaObj["tone"] : []}
              onChange={(items) => updateDnaField("tone", items)}
              placeholder="Add tone adjective (e.g. Pragmatic, Inspiring, Direct)"
            />

            {/* Storytelling Style */}
            <div>
              <label className="text-xs font-medium text-foreground">Storytelling Style</label>
              <textarea
                value={toText(dnaObj["storytelling_style"])}
                onChange={(e) => updateDnaField("storytelling_style", e.target.value)}
                rows={3}
                placeholder="e.g. Starts with an unexpected paradox or mistake, delivers 3 actionable frameworks, ends with a reflective challenge."
                className="mt-1 w-full rounded-md border border-border bg-background p-2 text-xs"
              />
            </div>

            {/* Content Rules */}
            <ChipListEditor
              label="Content Rules (Do's)"
              items={Array.isArray(dnaObj["content_rules"]) ? dnaObj["content_rules"] : []}
              onChange={(items) => updateDnaField("content_rules", items)}
              placeholder="Add rule (e.g. Always use real-world numbers)"
            />

            {/* Banned Topics */}
            <ChipListEditor
              label="Banned Topics (Don'ts)"
              items={Array.isArray(dnaObj["banned_topics"]) ? dnaObj["banned_topics"] : []}
              onChange={(items) => updateDnaField("banned_topics", items)}
              placeholder="Add topic to avoid (e.g. Crypto hype, Get rich quick)"
            />
          </div>
        ) : (
          <div className="mt-3">
            <textarea
              value={rawDnaText}
              onChange={(e) => {
                setRawDnaText(e.target.value);
                try {
                  setDnaObj(JSON.parse(e.target.value));
                  setErr("");
                } catch {
                  // user is still typing JSON
                }
              }}
              rows={14}
              className="w-full rounded-md border border-border bg-background p-3 font-mono text-xs"
            />
          </div>
        )}
      </div>

      {err && <p className="mt-2 text-xs text-destructive">{err}</p>}

      {/* Save Button */}
      <div className="mt-4 flex items-center justify-end gap-2 border-t border-border pt-4">
        <button
          type="button"
          onClick={handleSave}
          className="rounded-md bg-foreground px-4 py-2 text-xs font-semibold text-background hover:opacity-90"
        >
          Save Channel
        </button>
      </div>
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Chip List Editor Component
// ─────────────────────────────────────────────────────────────────────────────

function ChipListEditor({
  label,
  items,
  onChange,
  placeholder,
}: {
  label: string;
  items: any[];
  onChange: (items: any[]) => void;
  placeholder: string;
}) {
  const [inputVal, setInputVal] = useState("");

  const formatItem = (item: any): string => {
    if (typeof item === "string") return item;
    if (item && typeof item === "object") {
      if ("name" in item && typeof item.name === "string") {
        const topics = Array.isArray(item.topics) ? ` (${item.topics.join(", ")})` : "";
        return `${item.name}${topics}`;
      }
      return JSON.stringify(item);
    }
    return String(item ?? "");
  };

  const safeList = Array.isArray(items) ? items : [];

  const handleAdd = () => {
    if (!inputVal.trim()) return;
    const currentList = safeList.map(formatItem);
    onChange([...currentList, inputVal.trim()]);
    setInputVal("");
  };

  const handleRemove = (idx: number) => {
    const currentList = safeList.map(formatItem);
    onChange(currentList.filter((_, i) => i !== idx));
  };

  return (
    <div>
      <label className="text-xs font-medium text-foreground">{label}</label>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {safeList.map((item, idx) => (
          <span
            key={idx}
            className="flex items-center gap-1 rounded-md border border-border bg-muted/60 px-2 py-0.5 text-xs"
          >
            <span>{formatItem(item)}</span>
            <button
              type="button"
              onClick={() => handleRemove(idx)}
              className="text-muted-foreground hover:text-foreground"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
      </div>
      <div className="mt-1.5 flex gap-2">
        <input
          value={inputVal}
          onChange={(e) => setInputVal(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              handleAdd();
            }
          }}
          placeholder={placeholder}
          className="flex-1 rounded-md border border-border bg-background px-2.5 py-1 text-xs"
        />
        <button
          type="button"
          onClick={handleAdd}
          disabled={!inputVal.trim()}
          className="rounded-md border border-border px-2.5 py-1 text-xs font-medium hover:bg-accent disabled:opacity-40"
        >
          Add
        </button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Character Card Component
// ─────────────────────────────────────────────────────────────────────────────

function CharacterCard({
  character,
  onSave,
}: {
  character: any;
  onSave: (p: any) => void;
}) {
  const [canonical, setCanonical] = useState(character.canonical_prompt ?? "");
  const [negative, setNegative] = useState(character.negative_prompt ?? "");
  return (
    <section className="rounded-xl border border-border bg-card p-5">
      <h3 className="font-display text-xl tracking-tight">{character.name}</h3>
      <p className="mt-3 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
        Canonical look
      </p>
      <textarea
        value={canonical}
        onChange={(e) => setCanonical(e.target.value)}
        rows={5}
        className="mt-2 w-full rounded-md border border-border bg-background p-3 text-sm"
      />
      <p className="mt-3 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
        Never show
      </p>
      <textarea
        value={negative}
        onChange={(e) => setNegative(e.target.value)}
        rows={3}
        className="mt-2 w-full rounded-md border border-border bg-background p-3 text-sm"
      />
      <button
        type="button"
        onClick={() =>
          onSave({ canonical_prompt: canonical, negative_prompt: negative })
        }
        className="mt-3 rounded-md border border-border px-3 py-2 text-xs font-semibold hover:bg-accent"
      >
        Save character
      </button>
    </section>
  );
}
