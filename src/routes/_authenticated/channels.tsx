import { createFileRoute, Link } from "@tanstack/react-router";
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
  ChevronDown,
  ChevronUp,
  Plus,
  X,
  Code,
  LayoutGrid,
  CheckCircle2,
  AlertCircle,
  Search,
  Wand2,
  UserPlus,
  Link2,
  PlayCircle,
  Palette,
} from "lucide-react";
import {
  createCharacter,
  createStarterWorkspace,
  addLegacyTimeForGrowthChannel,
  getWorkspace,
  updateChannel,
  updateCharacter,
  deleteChannel,
  deleteCharacter,
  setDefaultChannel,
  importYouTubeChannel,
} from "@/lib/studio.functions";
import {
  autoDiscoverNicheAndCreateChannel,
  generateBestCharacterDna,
  learnFromYouTubeChannel,
  saveYouTubeApiKey,
  searchYouTubeNiche,
  synthesizeChannelAndCharacterFromSearch,
  type YouTubeSearchChannelHit,
  type YouTubeSearchVideoHit,
} from "@/lib/youtube-channel-learn.server";
import { getYoutubeConnectionStatus } from "@/lib/youtube.functions";
import { supabase } from "@/integrations/supabase/client";
import { VISUAL_STYLE_PRESETS, findVisualStylePreset } from "@/lib/visual-styles";
import { EDGE_TTS_VOICES } from "@/lib/edge-tts-voices";
import { KOKORO_VOICES } from "@/lib/kokoro-voices";
import { ChannelStrategyPanel } from "@/components/ChannelStrategyPanel";

export const Route = createFileRoute("/_authenticated/channels")({
  head: () => ({
    meta: [
      { title: "Channels & DNA — Time-For-Growth-Studio" },
      {
        name: "description",
        content:
          "Search YouTube niches, connect multiple channels, and synthesize Channel DNA and Character DNA.",
      },
      { property: "og:title", content: "Channels & DNA" },
      {
        property: "og:description",
        content: "Multi-channel management, YouTube search, and DNA synthesis.",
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
  const ytStatusQuery = useQuery({
    queryKey: ["youtube-connection"],
    queryFn: () => getYoutubeConnectionStatus(),
  });

  const saveChannel = useServerFn(updateChannel);
  const removeChannel = useServerFn(deleteChannel);
  const makeDefaultChannel = useServerFn(setDefaultChannel);
  const importChannelFromYt = useServerFn(importYouTubeChannel);
  const setUpStarter = useServerFn(createStarterWorkspace);
  const addLegacyChannel = useServerFn(addLegacyTimeForGrowthChannel);
  const saveCharacter = useServerFn(updateCharacter);
  const addCharacter = useServerFn(createCharacter);
  const removeCharacter = useServerFn(deleteCharacter);
  const saveYtKey = useServerFn(saveYouTubeApiKey);
  const searchYt = useServerFn(searchYouTubeNiche);
  const synthesizeNiche = useServerFn(synthesizeChannelAndCharacterFromSearch);
  const autoDiscoverNiche = useServerFn(autoDiscoverNicheAndCreateChannel);

  // Add / Discover states
  const [addMode, setAddMode] = useState<"search" | "youtube" | "manual">("search");
  const [ytImportUrl, setYtImportUrl] = useState("");
  const [isImporting, setIsImporting] = useState(false);
  const [name, setName] = useState("");
  const [niche, setNiche] = useState("");
  const [msg, setMsg] = useState<{ text: string; type: "ok" | "err" } | null>(null);

  // YouTube Niche Search & Synthesis states
  const [searchQuery, setSearchQuery] = useState("");
  const [isSearching, setIsSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<{
    source: string;
    query: string;
    channels: YouTubeSearchChannelHit[];
    videos: YouTubeSearchVideoHit[];
  } | null>(null);
  const [selectedBenchmarks, setSelectedBenchmarks] = useState<string[]>([]);
  const [synthChannelName, setSynthChannelName] = useState("");
  const [synthRatio, setSynthRatio] = useState<"16:9" | "9:16">("16:9");
  const [isSynthesizing, setIsSynthesizing] = useState(false);
  const [isAutoDiscovering, setIsAutoDiscovering] = useState(false);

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

  const handleSearchYouTube = async () => {
    if (!searchQuery.trim()) return;
    setIsSearching(true);
    setMsg(null);
    try {
      const res = await searchYt({ data: { query: searchQuery.trim() } });
      setSearchResults(res);
      setSelectedBenchmarks(res.channels.slice(0, 8).map((c) => c.handleUrl));
    } catch (e) {
      setMsg({
        text: e instanceof Error ? e.message : "YouTube search failed.",
        type: "err",
      });
    } finally {
      setIsSearching(false);
    }
  };

  const toggleBenchmark = (url: string) => {
    setSelectedBenchmarks((prev) =>
      prev.includes(url) ? prev.filter((u) => u !== url) : prev.length < 12 ? [...prev, url] : prev,
    );
  };

  const handleSynthesizeFromSearch = async () => {
    const query = searchResults?.query || searchQuery.trim();
    if (!query) return;
    const availableCount = searchResults?.channels.length ?? 0;
    const minRequired = availableCount >= 8 ? 8 : Math.min(availableCount, 1);
    if (selectedBenchmarks.length < minRequired) {
      setMsg({
        text: `Select at least ${minRequired} benchmark channels (8–12 recommended) before synthesizing DNA.`,
        type: "err",
      });
      return;
    }
    setIsSynthesizing(true);
    setMsg(null);
    try {
      const res = await synthesizeNiche({
        data: {
          nicheQuery: query,
          customChannelName: synthChannelName.trim() || undefined,
          benchmarkChannelUrls: selectedBenchmarks,
          topVideos: (searchResults?.videos ?? []).slice(0, 12).map((v) => ({
            title: v.title,
            channelTitle: v.channelTitle,
            viewCountText: v.viewCountText,
            descriptionExcerpt: v.descriptionExcerpt,
          })),
          aspectRatio: synthRatio,
        },
      });
      setMsg({
        text: `Created channel "${res.channel?.name}" from ${selectedBenchmarks.length} benchmark channels and tailored Character DNA "${res.character?.name}"!`,
        type: "ok",
      });
      setSynthChannelName("");
      await qc.invalidateQueries({ queryKey: ["workspace"] });
    } catch (e) {
      setMsg({
        text: e instanceof Error ? e.message : "Could not synthesize Channel & Character DNA.",
        type: "err",
      });
    } finally {
      setIsSynthesizing(false);
    }
  };

  const handleAutoDiscoverNiche = async () => {
    setIsAutoDiscovering(true);
    setMsg(null);
    try {
      const res = await autoDiscoverNiche({
        data: {
          broadInterest: searchQuery.trim() || niche.trim() || undefined,
          aspectRatio: synthRatio,
        },
      });
      setMsg({
        text: `Auto-discovered niche "${res.discoveredNiche}" (${res.benchmarkCount} benchmark channels synced) → Created channel "${res.channel?.name}" + Character "${res.character?.name}"!`,
        type: "ok",
      });
      await qc.invalidateQueries({ queryKey: ["workspace"] });
    } catch (e) {
      setMsg({
        text: e instanceof Error ? e.message : "Auto niche discovery failed.",
        type: "err",
      });
    } finally {
      setIsAutoDiscovering(false);
    }
  };

  const handleCreateChannelFromNiche = async () => {
    if (!name.trim() || !niche.trim()) return;
    setIsSynthesizing(true);
    setMsg(null);
    try {
      const res = await synthesizeNiche({
        data: {
          nicheQuery: niche.trim(),
          customChannelName: name.trim(),
          benchmarkChannelUrls: [],
          topVideos: [],
          aspectRatio: synthRatio,
        },
      });
      setMsg({
        text: `Created channel "${res.channel?.name}" with its content pillars and default character "${res.character?.name}".`,
        type: "ok",
      });
      setName("");
      setNiche("");
      await qc.invalidateQueries({ queryKey: ["workspace"] });
    } catch (e) {
      setMsg({
        text: e instanceof Error ? e.message : "Could not create the channel from this niche.",
        type: "err",
      });
    } finally {
      setIsSynthesizing(false);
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
        text: `Imported "${res.channelName}" (${res.niche})${res.characterName ? ` + Character "${res.characterName}"` : ""}!`,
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

  const connectYoutubeOAuthForChannel = async (studioChannelId: string) => {
    setMsg(null);
    try {
      const { data: sessionData, error } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;
      if (error || !accessToken) throw new Error("Your session expired. Please sign in again.");
      const response = await fetch("/api/youtube/oauth/start", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ studioChannelId, returnTo: "/channels" }),
      });
      const result = (await response.json()) as { authorizationUrl?: string; error?: string };
      if (!response.ok || !result.authorizationUrl) {
        throw new Error(result.error ?? "Could not start YouTube authorization.");
      }
      window.location.assign(result.authorizationUrl);
    } catch (e) {
      setMsg({
        text: e instanceof Error ? e.message : "Could not connect YouTube channel.",
        type: "err",
      });
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 py-12 text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" />
        <span>Loading channels &amp; DNA...</span>
      </div>
    );
  }

  const channels = data?.channels ?? [];
  const allCharacters = data?.characters ?? [];
  const ytConnections = ytStatusQuery.data?.connections ?? [];
  const unassignedCharacters = allCharacters.filter(
    (ch) => !ch.channel_id || !channels.some((c) => c.id === ch.channel_id),
  );

  return (
    <div className="grid gap-6">
      {/* Header */}
      <div className="rounded-2xl border border-border bg-gradient-to-br from-card via-card to-primary/5 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-primary">
              <Sparkles className="h-3 w-3" /> Multi-Channel Intelligence
            </div>
            <h1 className="font-display text-3xl tracking-tight">CHANNELS &amp; DNA</h1>
            <p className="max-w-2xl text-sm text-muted-foreground">
              Search YouTube niches with 8–12 channel benchmarks, auto-discover profitable niches,
              and synthesize Channel &amp; Character DNA.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/youtube"
              className="flex items-center gap-1.5 rounded-xl border border-border bg-background/80 px-3.5 py-2 text-xs font-semibold hover:bg-accent"
            >
              <Youtube className="h-3.5 w-3.5 text-red-500" />
              <span>{ytConnections.length} YouTube Account(s)</span>
            </Link>

            <button
              type="button"
              onClick={() => setShowKeySetup(!showKeySetup)}
              className="flex items-center gap-2 rounded-xl border border-border bg-background/80 px-3.5 py-2 text-xs font-semibold hover:bg-accent"
            >
              <Key className="h-3.5 w-3.5 text-muted-foreground" />
              <span>YouTube API Key</span>
              {showKeySetup ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2 text-[11px] font-semibold">
          <span className="rounded-lg border border-border/80 bg-background/70 px-3 py-1.5">
            {channels.length} Channel{channels.length === 1 ? "" : "s"}
          </span>
          <span className="rounded-lg border border-border/80 bg-background/70 px-3 py-1.5">
            {allCharacters.length} Character{allCharacters.length === 1 ? "" : "s"}
          </span>
          <span className="rounded-lg border border-border/80 bg-background/70 px-3 py-1.5">
            {ytConnections.length} Connected YouTube
          </span>
        </div>
      </div>

      {/* API Key Drawer */}
      {showKeySetup && (
        <section className="rounded-xl border border-primary/20 bg-primary/5 p-4">
          <div className="flex items-start gap-3">
            <Key className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <div className="flex-1 space-y-2">
              <h3 className="text-sm font-semibold">YouTube Data API v3 Key (Optional Upgrade)</h3>
              <p className="text-xs text-muted-foreground">
                Public YouTube search and channel learning work automatically even without a key. Adding
                a free{" "}
                <a
                  href="https://console.cloud.google.com/apis/credentials"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline hover:text-foreground"
                >
                  Google Cloud YouTube Data API v3 key
                </a>{" "}
                unlocks exact subscriber counts, tags, and top-25 video sort metrics.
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

      {/* Add / Search YouTube & Synthesize Channel + Character DNA */}
      <section className="rounded-xl border border-border bg-card p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
          <div>
            <h2 className="font-display text-xl tracking-tight">
              DISCOVER &amp; ADD NEW CHANNEL
            </h2>
            <p className="text-xs text-muted-foreground">
              Search YouTube niches to synthesize winning Channel &amp; Character DNA, clone a
              channel URL, or configure manually.
            </p>
          </div>

          <div className="flex flex-wrap rounded-lg border border-border bg-muted/30 p-1 text-xs font-medium">
            <button
              type="button"
              onClick={() => setAddMode("search")}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 transition-colors ${
                addMode === "search"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Search className="h-3.5 w-3.5 text-primary" />
              <span>Search YouTube Niche</span>
            </button>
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
              <span>Import Channel URL</span>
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

        {addMode === "search" ? (
          <div className="mt-4 space-y-4">
            <p className="text-xs text-muted-foreground">
              Search any niche, topic, or visual format on YouTube (e.g.{" "}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                psychology stickman storytelling
              </code>
              ,{" "}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                dark history facts
              </code>
              ,{" "}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                personal finance animation
              </code>
              ). The studio inspects top channels and viral videos to synthesize the best Channel DNA
              and recurring Character DNA for that niche.
            </p>

            <div className="flex flex-wrap gap-2">
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handleSearchYouTube();
                  }
                }}
                placeholder="Search YouTube niche, topic, or style..."
                className="min-w-[260px] flex-1 rounded-md border border-border bg-background p-3 text-sm"
              />
              <button
                type="button"
                disabled={!searchQuery.trim() || isSearching}
                onClick={handleSearchYouTube}
                className="flex items-center gap-2 rounded-md bg-foreground px-5 py-3 text-sm font-semibold text-background hover:opacity-90 disabled:opacity-50"
              >
                {isSearching ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Searching YouTube...</span>
                  </>
                ) : (
                  <>
                    <Search className="h-4 w-4" />
                    <span>Search YouTube</span>
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={isAutoDiscovering || isSynthesizing}
                onClick={handleAutoDiscoverNiche}
                title="No topic in mind? Automatically discover a high-potential niche, analyze 8–12 benchmark channels, and sync DNA + Character DNA."
                className="flex items-center gap-2 rounded-md border border-primary/40 bg-primary/10 px-4 py-3 text-sm font-semibold text-primary hover:bg-primary/20 disabled:opacity-50"
              >
                {isAutoDiscovering ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Discovering Niche &amp; Syncing DNA...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    <span>Auto-Discover Niche &amp; Sync DNA</span>
                  </>
                )}
              </button>
            </div>

            {searchResults && (
              <div className="space-y-4 rounded-xl border border-border bg-muted/20 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Results for &ldquo;{searchResults.query}&rdquo; (
                    {searchResults.channels.length} channels · {searchResults.videos.length} top
                    videos)
                  </span>
                  <span
                    className={`rounded border px-2 py-0.5 text-[11px] font-medium ${
                      selectedBenchmarks.length >= 8 && selectedBenchmarks.length <= 12
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        : "border-border bg-background text-muted-foreground"
                    }`}
                  >
                    Benchmark selection: {selectedBenchmarks.length} / 8–12 channels
                  </span>
                </div>

                {searchResults.channels.length > 0 && (
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {searchResults.channels.map((ch) => {
                      const picked = selectedBenchmarks.includes(ch.handleUrl);
                      return (
                        <button
                          key={ch.channelId}
                          type="button"
                          onClick={() => toggleBenchmark(ch.handleUrl)}
                          className={`flex items-start gap-2.5 rounded-lg border p-2.5 text-left transition-colors ${
                            picked
                              ? "border-primary bg-primary/10"
                              : "border-border bg-background hover:border-foreground/50"
                          }`}
                        >
                          {ch.thumbnailUrl ? (
                            <img
                              src={ch.thumbnailUrl}
                              alt=""
                              className="h-9 w-9 shrink-0 rounded-full border border-border"
                            />
                          ) : (
                            <Youtube className="h-8 w-8 shrink-0 text-red-500" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1">
                              <p className="truncate text-xs font-semibold">{ch.title}</p>
                              {picked && <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-primary" />}
                            </div>
                            <p className="mt-0.5 inline-flex items-center rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-foreground/85">
                              {ch.subscriberCount || "Subscribers hidden"}
                            </p>
                            {ch.description && (
                              <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">
                                {ch.description}
                              </p>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {searchResults.videos.length > 0 && (
                  <details className="rounded-lg border border-border bg-background p-3">
                    <summary className="cursor-pointer text-xs font-semibold">
                      View {searchResults.videos.length} Top Performing YouTube Videos Found
                    </summary>
                    <div className="mt-3 grid gap-2 sm:grid-cols-2">
                      {searchResults.videos.slice(0, 8).map((v) => (
                        <div
                          key={v.videoId}
                          className="flex items-start gap-2 rounded border border-border/70 p-2 text-xs"
                        >
                          {v.thumbnailUrl && (
                            <img
                              src={v.thumbnailUrl}
                              alt=""
                              className="h-12 w-20 shrink-0 rounded object-cover"
                            />
                          )}
                          <div className="min-w-0">
                            <p className="line-clamp-2 font-medium leading-snug">{v.title}</p>
                            <p className="mt-0.5 text-[11px] text-muted-foreground">
                              {v.channelTitle} {v.viewCountText ? `· ${v.viewCountText}` : ""}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </details>
                )}

                <div className="flex flex-wrap items-end gap-3 border-t border-border pt-3">
                  <label className="grid gap-1 text-xs">
                    <span className="text-muted-foreground">New Channel Name (optional)</span>
                    <input
                      value={synthChannelName}
                      onChange={(e) => setSynthChannelName(e.target.value)}
                      placeholder="Auto-name from niche if blank"
                      className="rounded-md border border-border bg-background px-3 py-2 text-xs"
                    />
                  </label>
                  <label className="grid gap-1 text-xs">
                    <span className="text-muted-foreground">Primary Format</span>
                    <select
                      value={synthRatio}
                      onChange={(e) => setSynthRatio(e.target.value as "16:9" | "9:16")}
                      className="rounded-md border border-border bg-background px-3 py-2 text-xs"
                    >
                      <option value="16:9">16:9 Long-Form + Shorts</option>
                      <option value="9:16">9:16 Vertical Shorts Focus</option>
                    </select>
                  </label>
                  <button
                    type="button"
                    disabled={isSynthesizing}
                    onClick={handleSynthesizeFromSearch}
                    className="flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                  >
                    {isSynthesizing ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Synthesizing Channel + Character DNA...</span>
                      </>
                    ) : (
                      <>
                        <Wand2 className="h-3.5 w-3.5" />
                        <span>Create Best Channel DNA + Character DNA</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : addMode === "youtube" ? (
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
              ). The AI will inspect their videos, extract their full Channel DNA + visual style, and
              automatically craft a matching Character DNA.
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
                    <span>Analyzing &amp; Learning DNA...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    <span>Import &amp; Learn Channel + Character</span>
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
              disabled={!name.trim() || !niche.trim() || isSynthesizing}
              onClick={handleCreateChannelFromNiche}
              className="rounded-md bg-foreground px-5 py-3 text-sm font-semibold text-background hover:opacity-90 disabled:opacity-50"
            >
              {isSynthesizing ? "Creating channel + DNA..." : "Add Channel + Create DNA"}
            </button>
          </div>
        )}
      </section>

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
            Add the original Time For Growth channel DNA and its JAY character from the previous
            version.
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
            Each channel maintains independent niches, visual styles, characters, and YouTube links.
          </span>
        </div>

        {channels.map((c) => {
          const channelCharacters = allCharacters.filter((ch) => ch.channel_id === c.id);
          const linkedYt = ytConnections.find((yt) => yt.linkedStudioChannelId === c.id) ?? null;
          return (
            <div key={c.id} className="space-y-2">
            <ChannelCard
              channel={c}
              characters={channelCharacters}
              linkedYoutube={linkedYt}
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
              onSaveCharacter={(id, patch) =>
                run(() => saveCharacter({ data: { id, ...patch } }), "Character saved.")
              }
              onCreateCharacter={(payload) =>
                run(
                  () => addCharacter({ data: { channel_id: c.id, ...payload } }),
                  `Character "${payload.name}" created.`,
                )
              }
              onDeleteCharacter={(id, charName) =>
                run(() => removeCharacter({ data: { id } }), `Character "${charName}" deleted.`)
              }
              onConnectYoutube={() => void connectYoutubeOAuthForChannel(c.id)}
              onLearnSuccess={(title) => {
                setMsg({
                  text: `Successfully learned DNA & Character from YouTube channel "${title}"!`,
                  type: "ok",
                });
                void qc.invalidateQueries({ queryKey: ["workspace"] });
              }}
              onCharacterGenerated={(charName) => {
                setMsg({
                  text: `Generated tailored Character DNA "${charName}" for "${c.name}"!`,
                  type: "ok",
                });
                void qc.invalidateQueries({ queryKey: ["workspace"] });
              }}
            />
            <ChannelStrategyPanel channelId={c.id} />
            </div>
          );
        })}
      </div>

      {/* Unassigned / Shared Characters Section */}
      {unassignedCharacters.length > 0 && (
        <div className="mt-6 space-y-4">
          <h2 className="font-display text-2xl tracking-tight">SHARED CHARACTERS</h2>
          <p className="text-xs text-muted-foreground">
            Characters available across channels or not yet assigned to a specific channel.
          </p>

          {unassignedCharacters.map((ch) => (
            <CharacterCard
              key={ch.id}
              character={ch}
              onSave={(patch) =>
                run(() => saveCharacter({ data: { id: ch.id, ...patch } }), "Character saved.")
              }
              onDelete={() =>
                run(
                  () => removeCharacter({ data: { id: ch.id } }),
                  `Character "${ch.name}" deleted.`,
                )
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Channel Card Component
// ─────────────────────────────────────────────────────────────────────────────

interface ChannelCardProps {
  channel: any;
  characters: any[];
  linkedYoutube: {
    channelId: string;
    channelTitle: string;
    thumbnailUrl: string | null;
  } | null;
  isDefault: boolean;
  onSave: (patch: any) => void;
  onDelete: () => void;
  onSetDefault: () => void;
  onSaveCharacter: (id: string, patch: any) => void;
  onCreateCharacter: (payload: {
    name: string;
    description?: string;
    canonical_prompt?: string;
    negative_prompt?: string;
    is_default?: boolean;
  }) => void;
  onDeleteCharacter: (id: string, name: string) => void;
  onConnectYoutube: () => void;
  onLearnSuccess: (name: string) => void;
  onCharacterGenerated: (name: string) => void;
}

function ChannelCard({
  channel,
  characters,
  linkedYoutube,
  isDefault,
  onSave,
  onDelete,
  onSetDefault,
  onSaveCharacter,
  onCreateCharacter,
  onDeleteCharacter,
  onConnectYoutube,
  onLearnSuccess,
  onCharacterGenerated,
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

  // Character generation / creation states
  const [isGeneratingChar, setIsGeneratingChar] = useState(false);
  const [charTopicSeed, setCharTopicSeed] = useState("");
  const [showAddChar, setShowAddChar] = useState(false);
  const [newCharName, setNewCharName] = useState("");
  const [newCharPrompt, setNewCharPrompt] = useState("");
  const [newCharNegative, setNewCharNegative] = useState("");

  const learnFromYt = useServerFn(learnFromYouTubeChannel);
  const genBestCharacter = useServerFn(generateBestCharacterDna);

  const handleLearnFromYouTube = async () => {
    if (!ytUrl.trim()) return;
    setIsLearning(true);
    setLearnMsg("");
    setErr("");
    try {
      const res = await learnFromYt({
        data: { channelDbId: channel.id, youtubeUrl: ytUrl.trim(), createCharacter: true },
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

  const handleGenerateCharacter = async () => {
    setIsGeneratingChar(true);
    setErr("");
    try {
      const res = await genBestCharacter({
        data: {
          channelId: channel.id,
          videoTopic: charTopicSeed.trim() || undefined,
          stylePresetId: dnaObj["recommended_style_preset"] || undefined,
          saveToChannel: true,
          makeDefault: characters.length === 0,
        },
      });
      setCharTopicSeed("");
      onCharacterGenerated(res.generated.name);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not generate character DNA.");
    } finally {
      setIsGeneratingChar(false);
    }
  };

  const updateDnaField = (field: string, value: any) => {
    const next = { ...dnaObj, [field]: value };
    setDnaObj(next);
    setRawDnaText(JSON.stringify(next, null, 2));
  };

  const handleApplyStylePreset = (presetId: string) => {
    const preset = findVisualStylePreset(presetId);
    if (!preset) return;
    const next = {
      ...dnaObj,
      recommended_style_preset: preset.id,
      visual_style: preset.promptGuide,
    };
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
          <div className="flex flex-wrap items-center gap-2">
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
            {linkedYoutube ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-400">
                <Link2 className="h-3 w-3" />
                Connected: {linkedYoutube.channelTitle}
              </span>
            ) : (
              <button
                type="button"
                onClick={onConnectYoutube}
                className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-0.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <Youtube className="h-3 w-3 text-red-500" />
                Connect Official YouTube
              </button>
            )}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <span className="rounded bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
              {niche || "No niche set"}
            </span>
            {ytTitle && (
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                <Youtube className="h-3.5 w-3.5 text-red-500" />
                <span>
                  Modeled on: <strong>{ytTitle}</strong>
                </span>
                {ytSubs && parseInt(ytSubs, 10) > 0 && (
                  <span>({parseInt(ytSubs, 10).toLocaleString()} subs)</span>
                )}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Link
            to="/create"
            search={{ channelId: channel.id } as any}
            className="flex items-center gap-1.5 rounded-md bg-foreground px-3 py-1.5 text-xs font-semibold text-background hover:opacity-90"
          >
            <PlayCircle className="h-3.5 w-3.5" />
            <span>Create Video</span>
          </Link>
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
              Learn &amp; Sync Style + Character DNA from YouTube
            </h3>
          </div>
          {ytLearnedAt && (
            <span className="text-[11px] text-muted-foreground">
              Last synced: {new Date(ytLearnedAt).toLocaleDateString()}
            </span>
          )}
        </div>

        <p className="mt-1 text-xs text-muted-foreground">
          Point to any YouTube channel URL or @handle to extract their niche, tone, visual style,
          and a tailored Character DNA.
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

      {/* Visual Style Preset Picker */}
      <div className="mt-4 rounded-lg border border-border bg-muted/10 p-4 space-y-2.5">
        <div className="flex items-center gap-2">
          <Palette className="h-4 w-4 text-primary" />
          <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Visual Style Preset &amp; Render Aesthetic
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {VISUAL_STYLE_PRESETS.map((preset) => {
            const active = dnaObj["recommended_style_preset"] === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleApplyStylePreset(preset.id)}
                title={preset.shortDescription}
                className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                  active
                    ? "border-primary bg-primary/15 text-primary"
                    : "border-border bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                {preset.badge} · {preset.name}
              </button>
            );
          })}
        </div>
        <textarea
          value={toText(dnaObj["visual_style"])}
          onChange={(e) => updateDnaField("visual_style", e.target.value)}
          rows={2}
          placeholder="Visual prompt DNA used across all storyboard scenes for this channel..."
          className="w-full rounded-md border border-border bg-background p-2 text-xs"
        />
      </div>

      {/* Channel DNA Section */}
      <div className="mt-5 border-t border-border pt-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
              CHANNEL DNA &amp; STYLE
            </p>
            <span className="text-[11px] text-muted-foreground">
              (Guides all scriptwriting, hooks, titles, and video tone)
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

            <div>
              <label className="text-xs font-medium text-foreground">
                Synthetic Voice Delivery
              </label>
              <textarea
                value={toText(dnaObj["voice_delivery_style"])}
                onChange={(e) => updateDnaField("voice_delivery_style", e.target.value)}
                rows={2}
                placeholder="Energetic, clear delivery with natural pacing and expressive emphasis"
                className="mt-1 w-full rounded-md border border-border bg-background p-2 text-xs"
              />
              <p className="mt-1 text-[11px] text-muted-foreground">
                Guides the selected synthetic voice; it does not copy a creator's voice.
              </p>
            </div>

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

            {/* Hook Formulas */}
            <ChipListEditor
              label="Channel Hook Formulas"
              items={Array.isArray(dnaObj["hook_formulas"]) ? dnaObj["hook_formulas"] : []}
              onChange={(items) => updateDnaField("hook_formulas", items)}
              placeholder="Add hook pattern (e.g. Why 90% of people fail at X)"
            />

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

            {/* Automated Post-QC Voiceover + Durable Render Handoff */}
            <div className="rounded-lg border border-border bg-background/70 p-3 space-y-2.5">
              <label className="flex items-start gap-2.5 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={dnaObj["auto_voiceover_render"] === true}
                  onChange={(e) => updateDnaField("auto_voiceover_render", e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-border"
                />
                <span>
                  <span className="font-semibold text-foreground">
                    Auto-generate Edge-TTS voiceover &amp; queue FFmpeg render after QC
                  </span>
                  <span className="mt-0.5 block text-[11px] text-muted-foreground">
                    When editorial QC passes, automatically synthesize free neural narration and
                    queue a durable render job so the MP4 is ready for your publish review.
                  </span>
                </span>
              </label>
              {dnaObj["auto_voiceover_render"] === true && (
                <label className="grid gap-1 text-xs">
                  <span className="text-[11px] font-medium text-muted-foreground">
                    Default Auto-Narration Voice (Kokoro-82M or Edge-TTS)
                  </span>
                  <select
                    value={toText(dnaObj["default_edge_voice"]) || "edge-en-US-ChristopherNeural"}
                    onChange={(e) => updateDnaField("default_edge_voice", e.target.value)}
                    className="rounded-md border border-border bg-card px-2.5 py-1.5 text-xs"
                  >
                    <optgroup label="Kokoro-82M (Warm Documentary Neural)">
                      {KOKORO_VOICES.map((voice) => (
                        <option key={voice.id} value={voice.id}>
                          {voice.name}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Edge-TTS (Free Cloud Neural)">
                      {EDGE_TTS_VOICES.map((voice) => (
                        <option key={voice.id} value={voice.id}>
                          {voice.name}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </label>
              )}
            </div>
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

      {/* Per-Channel Characters & AI Character DNA Generator */}
      <div className="mt-6 border-t border-border pt-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
              CHANNEL CHARACTERS ({characters.length})
            </p>
            <p className="text-[11px] text-muted-foreground">
              Recurring characters keep visual consistency across every video on this channel.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAddChar(!showAddChar)}
            className="flex items-center gap-1 rounded-md border border-border px-2.5 py-1 text-xs font-medium hover:bg-accent"
          >
            <UserPlus className="h-3.5 w-3.5" />
            <span>Add Manual Character</span>
          </button>
        </div>

        {/* AI Generate Character DNA Bar */}
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/20 bg-primary/5 p-3">
          <input
            value={charTopicSeed}
            onChange={(e) => setCharTopicSeed(e.target.value)}
            placeholder="Optional video topic or vibe (leave blank for best channel-wide character)..."
            className="min-w-[220px] flex-1 rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
          />
          <button
            type="button"
            disabled={isGeneratingChar}
            onClick={handleGenerateCharacter}
            className="flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            {isGeneratingChar ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Designing Character DNA...</span>
              </>
            ) : (
              <>
                <Wand2 className="h-3.5 w-3.5" />
                <span>AI Generate Best Character DNA</span>
              </>
            )}
          </button>
        </div>

        {showAddChar && (
          <div className="rounded-lg border border-border bg-muted/20 p-3 space-y-2">
            <input
              value={newCharName}
              onChange={(e) => setNewCharName(e.target.value)}
              placeholder="Character name (e.g. NOVA, MARCUS)"
              className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
            />
            <textarea
              value={newCharPrompt}
              onChange={(e) => setNewCharPrompt(e.target.value)}
              rows={3}
              placeholder="Canonical look prompt (appearance, outfit, proportions, linework, colors)..."
              className="w-full rounded-md border border-border bg-background p-2 text-xs"
            />
            <textarea
              value={newCharNegative}
              onChange={(e) => setNewCharNegative(e.target.value)}
              rows={2}
              placeholder="Negative prompt (never show: photorealistic, extra limbs, text...)"
              className="w-full rounded-md border border-border bg-background p-2 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddChar(false)}
                className="rounded-md border border-border px-3 py-1 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!newCharName.trim()}
                onClick={() => {
                  onCreateCharacter({
                    name: newCharName.trim(),
                    canonical_prompt: newCharPrompt.trim(),
                    negative_prompt: newCharNegative.trim(),
                    is_default: characters.length === 0,
                  });
                  setNewCharName("");
                  setNewCharPrompt("");
                  setNewCharNegative("");
                  setShowAddChar(false);
                }}
                className="rounded-md bg-foreground px-3 py-1 text-xs font-semibold text-background disabled:opacity-50"
              >
                Save New Character
              </button>
            </div>
          </div>
        )}

        {characters.length > 0 && (
          <div className="grid gap-3">
            {characters.map((ch) => (
              <CharacterCard
                key={ch.id}
                character={ch}
                onSave={(patch) => onSaveCharacter(ch.id, patch)}
                onDelete={() => onDeleteCharacter(ch.id, ch.name)}
              />
            ))}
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
  onDelete,
}: {
  character: any;
  onSave: (p: any) => void;
  onDelete?: () => void;
}) {
  const [canonical, setCanonical] = useState(character.canonical_prompt ?? "");
  const [negative, setNegative] = useState(character.negative_prompt ?? "");
  return (
    <section className="rounded-xl border border-border bg-background/70 p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="font-display text-lg tracking-tight">{character.name}</h3>
          {character.is_default && (
            <span className="rounded bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
              Default
            </span>
          )}
        </div>
        {onDelete && (
          <button
            type="button"
            onClick={onDelete}
            className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            title="Delete character"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {character.description && (
        <p className="mt-1 text-xs text-muted-foreground">{character.description}</p>
      )}
      <p className="mt-3 text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
        Canonical look
      </p>
      <textarea
        value={canonical}
        onChange={(e) => setCanonical(e.target.value)}
        rows={4}
        className="mt-1.5 w-full rounded-md border border-border bg-background p-2.5 text-xs"
      />
      <p className="mt-3 text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
        Never show
      </p>
      <textarea
        value={negative}
        onChange={(e) => setNegative(e.target.value)}
        rows={2}
        className="mt-1.5 w-full rounded-md border border-border bg-background p-2.5 text-xs"
      />
      <button
        type="button"
        onClick={() =>
          onSave({ canonical_prompt: canonical, negative_prompt: negative })
        }
        className="mt-3 rounded-md border border-border px-3 py-1.5 text-xs font-semibold hover:bg-accent"
      >
        Save character
      </button>
    </section>
  );
}
