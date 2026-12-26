import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import {
  Activity,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  KeyRound,
  Laptop,
  Loader2,
  Plug,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Sparkles,
  Terminal,
  Trash2,
  Unplug,
  Volume2,
  AlertTriangle,
  XCircle,
  ExternalLink,
  Download,
  MonitorDown,
} from "lucide-react";
import { getAiProviderStatus, getUsage, getWorkspace, saveSettings } from "@/lib/studio.functions";
import {
  disconnectMcpAgent,
  getAgentConnectionStatus,
  runSystemReadinessCheck,
  type ReadinessCheckItem,
  type SystemReadinessReport,
} from "@/lib/desktop-host.functions";
import {
  applyStudioUpdateAndRestart,
  checkForStudioUpdates,
  installDesktopShortcut,
  type StudioUpdateCheckResult,
} from "@/lib/app-updater.functions";
import { CINEMATIC_SKILL_INSTALL_CMD } from "@/lib/cinematic-looks";
import { CustomAiKeysSection } from "@/components/CustomAiKeysSection";
import { EDGE_TTS_VOICES } from "@/lib/edge-tts-voices";
import { KOKORO_VOICES } from "@/lib/kokoro-voices";
import type { Json } from "@/integrations/supabase/types";

export const Route = createFileRoute("/_authenticated/settings")({
  head: () => ({
    meta: [
      { title: "Settings & Desktop Host — Time-For-Growth-Studio" },
      {
        name: "description",
        content:
          "Studio control center: system readiness checks, AI agent MCP hub, provider keys, voice/render defaults, and desktop host settings.",
      },
      { property: "og:title", content: "Settings & Desktop Host" },
      {
        property: "og:description",
        content: "Manage your computer readiness, AI agents, providers, voice, and render defaults.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Settings,
});

type TabId = "readiness" | "agents" | "providers" | "media" | "desktop" | "usage";

const TABS: Array<{ id: TabId; label: string; icon: typeof Sliders }> = [
  { id: "readiness", label: "System Check", icon: ShieldCheck },
  { id: "agents", label: "AI Agents (MCP)", icon: Bot },
  { id: "providers", label: "AI Providers", icon: KeyRound },
  { id: "media", label: "Voice & Render", icon: Volume2 },
  { id: "desktop", label: "Desktop Host", icon: Laptop },
  { id: "usage", label: "Usage & Audit", icon: Activity },
];

const CATEGORY_LABELS: Record<ReadinessCheckItem["category"], string> = {
  core: "Core Engine",
  media: "Video, Audio & Skia",
  agents: "Remote AI & Containers",
  cloud: "Cloud & Integrations",
};

function Settings() {
  const qc = useQueryClient();
  const [activeTab, setActiveTab] = useState<TabId>("readiness");
  const { data } = useQuery({ queryKey: ["workspace"], queryFn: () => getWorkspace() });
  const { data: usage } = useQuery({ queryKey: ["usage"], queryFn: () => getUsage() });
  const { data: ai } = useQuery({
    queryKey: ["ai-provider-status"],
    queryFn: () => getAiProviderStatus(),
  });
  const agentQuery = useQuery({
    queryKey: ["mcp-agent-status"],
    queryFn: () => getAgentConnectionStatus(),
    refetchInterval: 15_000,
  });

  const save = useServerFn(saveSettings);
  const checkSystem = useServerFn(runSystemReadinessCheck);
  const revokeAgent = useServerFn(disconnectMcpAgent);
  const checkUpdatesFn = useServerFn(checkForStudioUpdates);
  const applyUpdateFn = useServerFn(applyStudioUpdateAndRestart);
  const installShortcutFn = useServerFn(installDesktopShortcut);

  const [prefs, setPrefs] = useState<Record<string, Json>>({});
  const [msg, setMsg] = useState<{ text: string; type: "ok" | "err" } | null>(null);
  const [savingDefaults, setSavingDefaults] = useState(false);

  const [readiness, setReadiness] = useState<SystemReadinessReport | null>(null);
  const [checkingSystem, setCheckingSystem] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<StudioUpdateCheckResult | null>(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [applyingUpdate, setApplyingUpdate] = useState(false);
  const [installingShortcut, setInstallingShortcut] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [disconnectingId, setDisconnectingId] = useState<string | null>(null);
  const [connectTarget, setConnectTarget] = useState<
    "claude" | "chatgpt" | "cursor" | "windsurf" | "vscode" | "custom" | null
  >(null);

  useEffect(() => {
    if (data?.settings) setPrefs(data.settings);
  }, [data]);

  const counts = new Map<string, number>();
  for (const u of usage ?? []) counts.set(u.kind, (counts.get(u.kind) ?? 0) + 1);

  const flash = (text: string, type: "ok" | "err" = "ok") => {
    setMsg({ text, type });
    setTimeout(() => setMsg((cur) => (cur?.text === text ? null : cur)), 3500);
  };

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 2000);
    } catch {
      flash("Could not copy to clipboard.", "err");
    }
  };

  const handleCheckSystem = async () => {
    setCheckingSystem(true);
    setActiveTab("readiness");
    try {
      const report = await checkSystem();
      setReadiness(report);
      flash(
        report.requiredReady
          ? `Computer check complete: ${report.readyCount}/${report.totalCount} capabilities ready.`
          : `Missing required tools: ${report.readyCount}/${report.totalCount} ready.`,
        report.requiredReady ? "ok" : "err",
      );
    } catch (e) {
      flash(e instanceof Error ? e.message : "System readiness check failed.", "err");
    } finally {
      setCheckingSystem(false);
    }
  };

  const handleSavePrefs = async (updatedPrefs: Record<string, Json>) => {
    await save({ data: { prefs: updatedPrefs } });
    const customKeys = Array.isArray(updatedPrefs["custom_ai_keys"])
      ? updatedPrefs["custom_ai_keys"].map((key) => {
          if (!key || typeof key !== "object" || Array.isArray(key)) {
            throw new Error("A saved AI provider key is invalid.");
          }
          const { apiKey, ...metadata } = key;
          return {
            ...metadata,
            keyConfigured:
              (typeof apiKey === "string" && Boolean(apiKey.trim())) ||
              metadata["keyConfigured"] === true,
          } as Json;
        })
      : [];
    setPrefs({ ...updatedPrefs, custom_ai_keys: customKeys });
    await qc.invalidateQueries({ queryKey: ["workspace"] });
    await qc.invalidateQueries({ queryKey: ["ai-provider-status"] });
  };

  const handleDisconnectAgent = async (clientId: string, clientName: string) => {
    setDisconnectingId(clientId);
    try {
      await revokeAgent({ data: { clientId } });
      await qc.invalidateQueries({ queryKey: ["mcp-agent-status"] });
      flash(`Disconnected "${clientName}".`);
    } catch (e) {
      flash(e instanceof Error ? e.message : "Could not disconnect agent.", "err");
    } finally {
      setDisconnectingId(null);
    }
  };

  const handleCheckUpdates = async () => {
    setCheckingUpdates(true);
    try {
      const res = await checkUpdatesFn();
      setUpdateInfo(res);
      if (res.error) {
        flash(res.error, "err");
      } else if (res.updateAvailable) {
        flash(`Update available: v${res.latestVersion} (you are on v${res.currentVersion}).`);
      } else {
        flash(`You're up to date on v${res.currentVersion}!`);
      }
    } catch (e) {
      flash(e instanceof Error ? e.message : "Could not check for updates.", "err");
    } finally {
      setCheckingUpdates(false);
    }
  };

  const handleApplyUpdate = async () => {
    if (!updateInfo?.downloadUrl) return;
    setApplyingUpdate(true);
    try {
      const port =
        typeof window !== "undefined" && window.location.port
          ? parseInt(window.location.port, 10) || 8080
          : 8080;
      const res = await applyUpdateFn({
        data: { downloadUrl: updateInfo.downloadUrl, port },
      });
      flash(res.message);
    } catch (e) {
      flash(e instanceof Error ? e.message : "Auto-update failed.", "err");
      setApplyingUpdate(false);
    }
  };

  const handleInstallShortcut = async () => {
    setInstallingShortcut(true);
    try {
      const res = await installShortcutFn();
      flash(res.message);
    } catch (e) {
      flash(e instanceof Error ? e.message : "Could not install desktop shortcut.", "err");
    } finally {
      setInstallingShortcut(false);
    }
  };

  const configuredWriting = Boolean(
    ai?.gemini || ai?.openrouter || ai?.openai || ai?.groq || ai?.deepseek || ai?.mistral || ai?.ollama,
  );
  const connectedAgents = agentQuery.data?.connectedAgents ?? [];
  const currentOrigin = typeof window !== "undefined" ? window.location.origin : "http://127.0.0.1:8080";
  const liveMcpUrl = `${currentOrigin}/api/mcp`;

  return (
    <div className="grid gap-6">
      {/* Hero Header */}
      <div className="relative overflow-hidden rounded-2xl border border-border bg-gradient-to-br from-card via-card to-primary/5 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-primary">
              <Sparkles className="h-3.5 w-3.5" />
              Studio Control Center
            </div>
            <h1 className="font-display text-3xl tracking-tight">SETTINGS &amp; DESKTOP HOST</h1>
            <p className="max-w-2xl text-sm text-muted-foreground">
              Verify your computer readiness, connect Claude / ChatGPT / Cursor over MCP, configure
              Kokoro &amp; Edge-TTS narration, Skia rendering, AI providers, and studio defaults.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Live Agent Connection Pill */}
            <button
              type="button"
              onClick={() => setActiveTab("agents")}
              className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                connectedAgents.length > 0
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "border-border bg-background/80 text-muted-foreground hover:border-foreground/40"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  connectedAgents.length > 0 ? "bg-emerald-500 animate-pulse" : "bg-muted-foreground/50"
                }`}
              />
              {connectedAgents.length > 0
                ? `${connectedAgents.length} Agent${connectedAgents.length > 1 ? "s" : ""} Connected`
                : "No Agent Connected"}
            </button>

            {/* Quick Check My Computer Button */}
            <button
              type="button"
              onClick={() => void handleCheckSystem()}
              disabled={checkingSystem}
              className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground shadow-sm transition hover:bg-primary/90 disabled:opacity-60"
            >
              {checkingSystem ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Cpu className="h-4 w-4" />
              )}
              <span>{checkingSystem ? "Scanning Computer…" : "Check My Computer"}</span>
            </button>
          </div>
        </div>

        {/* Status Snapshot Row */}
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-border/80 bg-background/70 p-3.5">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              Writing AI
            </p>
            <p className="mt-1 text-sm font-semibold">
              {ai ? (configuredWriting ? "Ready" : "Not configured") : "Checking…"}
            </p>
          </div>
          <div className="rounded-xl border border-border/80 bg-background/70 p-3.5">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              Image &amp; Voice AI
            </p>
            <p className="mt-1 text-sm font-semibold">
              {ai
                ? `${ai.imagesConfigured ? "Images ✓" : "Images —"} · ${ai.voiceConfigured ? "Voice ✓" : "Free TTS"}`
                : "Checking…"}
            </p>
          </div>
          <div className="rounded-xl border border-border/80 bg-background/70 p-3.5">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              Computer Readiness
            </p>
            <p className="mt-1 text-sm font-semibold">
              {readiness
                ? `${readiness.readyCount} / ${readiness.totalCount} Ready`
                : "Click Check My Computer"}
            </p>
          </div>
          <div className="rounded-xl border border-border/80 bg-background/70 p-3.5">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              Recorded AI Calls
            </p>
            <p className="mt-1 text-sm font-semibold">{usage?.length ?? 0} total</p>
          </div>
        </div>
      </div>

      {/* Feedback Banner */}
      {msg && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-medium ${
            msg.type === "ok"
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : "border-destructive/40 bg-destructive/10 text-destructive"
          }`}
        >
          {msg.type === "ok" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0" />
          )}
          <span>{msg.text}</span>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 rounded-xl border border-border bg-card p-1.5">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                active
                  ? "bg-foreground text-background shadow-sm"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
              {tab.id === "agents" && connectedAgents.length > 0 && (
                <span className="rounded-full bg-emerald-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                  {connectedAgents.length}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* TAB 1: System Readiness Checker */}
      {activeTab === "readiness" && (
        <section className="grid gap-5 rounded-2xl border border-border bg-card p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold">Computer Readiness Diagnostics</h2>
              <p className="text-xs text-muted-foreground">
                One-click check for everything needed on this device to generate scripts, neural
                voices, Skia captions, Cinematic Film renders, FFmpeg MP4s, and remote AI agents.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleCheckSystem()}
              disabled={checkingSystem}
              className="inline-flex items-center gap-2 rounded-md border border-border px-3.5 py-2 text-xs font-semibold hover:bg-accent disabled:opacity-50"
            >
              {checkingSystem ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              <span>{readiness ? "Re-run Check" : "Run Check Now"}</span>
            </button>
          </div>

          {/* Cinematic Film Skill Quick Card */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-xs">
            <div>
              <p className="font-semibold text-foreground">
                Cinematic Film Engine (Moh4696/cinematic-skill)
              </p>
              <p className="mt-0.5 text-muted-foreground">
                7 Cinematic looks (Evidence Wall, Slate, Light Studio, Charcoal, Blueprint, Warm
                Paper, Night) are built into <b>Studio → FX</b> &amp; the AI Copilot. Install the
                full coding-agent skill for Python Skia documentaries:
              </p>
            </div>
            <div className="flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-1.5">
              <code className="font-mono text-[11px]">{CINEMATIC_SKILL_INSTALL_CMD}</code>
              <button
                type="button"
                onClick={() => void copyText("cinematic-cmd", CINEMATIC_SKILL_INSTALL_CMD)}
                className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                title="Copy install command"
              >
                {copiedId === "cinematic-cmd" ? (
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>

          {!readiness ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted/20 p-10 text-center">
              <Cpu className="h-10 w-10 text-muted-foreground/70" />
              <h3 className="mt-3 text-sm font-semibold">Ready to scan this computer</h3>
              <p className="mt-1 max-w-md text-xs text-muted-foreground">
                Click <b>Check My Computer</b> to inspect Node.js, FFmpeg, Skia, Edge-TTS, Kokoro,
                Cloudflare Tunnel, .NET Desktop Host, Docker, Supabase, and YouTube OAuth.
              </p>
              <button
                type="button"
                onClick={() => void handleCheckSystem()}
                disabled={checkingSystem}
                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              >
                {checkingSystem ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ShieldCheck className="h-4 w-4" />
                )}
                <span>Check My Computer</span>
              </button>
            </div>
          ) : (
            <div className="grid gap-5">
              {/* Progress Bar */}
              <div className="rounded-xl border border-border bg-background/60 p-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold">
                    {readiness.requiredReady
                      ? "All required components are installed!"
                      : "Some required components need attention."}
                  </span>
                  <span className="text-muted-foreground">
                    {readiness.readyCount} / {readiness.totalCount} ready · Checked{" "}
                    {new Date(readiness.checkedAt).toLocaleTimeString()}
                  </span>
                </div>
                <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={`h-full transition-all ${
                      readiness.requiredReady ? "bg-emerald-500" : "bg-amber-500"
                    }`}
                    style={{
                      width: `${Math.round((readiness.readyCount / Math.max(1, readiness.totalCount)) * 100)}%`,
                    }}
                  />
                </div>
              </div>

              {(["core", "media", "agents", "cloud"] as const).map((cat) => {
                const items = readiness.checks.filter((c) => c.category === cat);
                if (!items.length) return null;
                return (
                  <div key={cat} className="grid gap-2.5">
                    <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                      {CATEGORY_LABELS[cat]}
                    </h3>
                    <div className="grid gap-2.5 md:grid-cols-2">
                      {items.map((item) => (
                        <div
                          key={item.id}
                          className={`flex flex-col justify-between gap-2 rounded-xl border p-3.5 ${
                            item.ok
                              ? "border-emerald-500/25 bg-emerald-500/5"
                              : item.required
                                ? "border-destructive/40 bg-destructive/5"
                                : "border-amber-500/30 bg-amber-500/5"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-start gap-2.5">
                              {item.ok ? (
                                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                              ) : item.required ? (
                                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                              ) : (
                                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                              )}
                              <div>
                                <p className="text-xs font-semibold">
                                  {item.label}{" "}
                                  {item.required && (
                                    <span className="ml-1 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                                      Required
                                    </span>
                                  )}
                                </p>
                                <p className="mt-0.5 text-[11px] text-muted-foreground">
                                  {item.detail}
                                </p>
                              </div>
                            </div>
                            <span
                              className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                item.ok
                                  ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                  : item.required
                                    ? "bg-destructive/15 text-destructive"
                                    : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                              }`}
                            >
                              {item.ok ? "Ready" : item.required ? "Missing" : "Optional"}
                            </span>
                          </div>

                          {!item.ok && item.fixCommand && (
                            <div className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-background px-2.5 py-1.5">
                              <code className="truncate font-mono text-[11px] text-foreground/90">
                                {item.fixCommand}
                              </code>
                              <button
                                type="button"
                                onClick={() => void copyText(item.id, item.fixCommand!)}
                                className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                                title="Copy install command"
                              >
                                {copiedId === item.id ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>
                          )}

                          {!item.ok && item.fixUrl && (
                            <a
                              href={item.fixUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex w-fit items-center gap-1 text-[11px] font-semibold text-primary hover:underline"
                            >
                              Open dashboard <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* TAB 2: AI Agents & MCP Hub */}
      {activeTab === "agents" && (
        <section className="grid gap-5 rounded-2xl border border-border bg-card p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold">AI Agent Connection Hub (MCP + OAuth 2.1)</h2>
              <p className="text-xs text-muted-foreground">
                Connect Claude, ChatGPT, Cursor, or any MCP-compatible assistant to run research,
                generate voices &amp; visuals, render MP4s, and manage YouTube straight from chat.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void agentQuery.refetch()}
              className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-xs font-semibold hover:bg-accent"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${agentQuery.isFetching ? "animate-spin" : ""}`} />
              <span>Refresh Status</span>
            </button>
          </div>

          {/* Connection Status Banner */}
          <div
            className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 ${
              connectedAgents.length > 0
                ? "border-emerald-500/35 bg-emerald-500/10"
                : "border-border bg-muted/20"
            }`}
          >
            <div className="flex items-center gap-3">
              {connectedAgents.length > 0 ? (
                <Plug className="h-5 w-5 text-emerald-500" />
              ) : (
                <Unplug className="h-5 w-5 text-muted-foreground" />
              )}
              <div>
                <p className="text-sm font-semibold">
                  {connectedAgents.length > 0
                    ? `Connected (${connectedAgents.length} active AI agent session${connectedAgents.length > 1 ? "s" : ""})`
                    : "Not connected yet"}
                </p>
                <p className="text-xs text-muted-foreground">
                  {agentQuery.data?.oauthTablesReady
                    ? `${agentQuery.data.registeredClientsCount} registered OAuth client(s) · 9 Studio MCP tools exposed`
                    : agentQuery.data?.error || "Checking OAuth status…"}
                </p>
              </div>
            </div>
          </div>

          {/* Active Connected Agents List */}
          {connectedAgents.length > 0 && (
            <div className="grid gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                Active Connected Agents
              </h3>
              <div className="grid gap-2 sm:grid-cols-2">
                {connectedAgents.map((agent) => (
                  <div
                    key={agent.clientId}
                    className="flex items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-background p-3.5"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-emerald-500" />
                        <p className="truncate text-xs font-semibold">{agent.clientName}</p>
                      </div>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        Scopes: {agent.scope}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {Date.parse(agent.expiresAt) - Date.now() > 365 * 86_400 * 1000
                          ? "Session: Persistent until disconnected"
                          : `Expires: ${new Date(agent.expiresAt).toLocaleString()}`}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={disconnectingId === agent.clientId}
                      onClick={() => void handleDisconnectAgent(agent.clientId, agent.clientName)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-destructive/40 px-2.5 py-1.5 text-[11px] font-semibold text-destructive hover:bg-destructive/10 disabled:opacity-50"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>Disconnect</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* VidIQ-Style One-Click Agent Connect Gallery */}
          <div className="grid gap-3">
            <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
              Choose an AI Agent to Connect
            </h3>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {(
                [
                  {
                    id: "claude",
                    name: "Claude",
                    sub: "Web, Mobile & Desktop",
                    mode: "OAuth 2.1 Remote MCP",
                    url: "https://claude.ai/settings/connectors",
                    match: /claude|anthropic/i,
                    accent: "text-amber-500",
                  },
                  {
                    id: "chatgpt",
                    name: "ChatGPT",
                    sub: "Apps & Connectors",
                    mode: "OAuth 2.1 Remote MCP",
                    url: "https://chatgpt.com/#settings/Connectors",
                    match: /chatgpt|openai/i,
                    accent: "text-emerald-500",
                  },
                  {
                    id: "cursor",
                    name: "Cursor",
                    sub: "AI Code Editor",
                    mode: "Local stdio / Remote MCP",
                    url: "https://docs.cursor.com/context/model-context-protocol",
                    match: /cursor/i,
                    accent: "text-sky-500",
                  },
                  {
                    id: "windsurf",
                    name: "Windsurf",
                    sub: "Cascade Agent IDE",
                    mode: "Local stdio / Remote MCP",
                    url: "https://docs.windsurf.com/windsurf/cascade/mcp",
                    match: /windsurf|codeium/i,
                    accent: "text-cyan-500",
                  },
                  {
                    id: "vscode",
                    name: "VS Code",
                    sub: "GitHub Copilot MCP",
                    mode: "Local stdio / Remote MCP",
                    url: "https://code.visualstudio.com/docs/copilot/chat/mcp-servers",
                    match: /vscode|copilot/i,
                    accent: "text-blue-500",
                  },
                  {
                    id: "custom",
                    name: "Other MCP Agent",
                    sub: "Any compatible client",
                    mode: "OAuth 2.1 / Bearer",
                    url: "",
                    match: /agent|mcp/i,
                    accent: "text-purple-500",
                  },
                ] as const
              ).map((card) => {
                const isConnected = connectedAgents.some((a) => card.match.test(a.clientName));
                const isOpen = connectTarget === card.id;
                return (
                  <div
                    key={card.id}
                    className={`flex flex-col justify-between gap-3 rounded-xl border p-4 transition ${
                      isOpen
                        ? "border-primary bg-primary/5 ring-1 ring-primary/30"
                        : isConnected
                          ? "border-emerald-500/35 bg-emerald-500/5"
                          : "border-border bg-background/60 hover:border-foreground/40"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className={`text-sm font-bold ${card.accent}`}>{card.name}</p>
                        <p className="text-[11px] text-muted-foreground">{card.sub}</p>
                      </div>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          isConnected
                            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            : "bg-muted text-muted-foreground"
                        }`}
                      >
                        {isConnected ? "Connected" : "Not linked"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] text-muted-foreground">{card.mode}</span>
                      <button
                        type="button"
                        onClick={() => setConnectTarget(isOpen ? null : card.id)}
                        className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${
                          isConnected
                            ? "border border-border bg-background hover:bg-accent"
                            : "bg-foreground text-background hover:opacity-90"
                        }`}
                      >
                        <Plug className="h-3 w-3" />
                        <span>{isConnected ? "Manage" : "Connect"}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {connectTarget && (
              <div className="grid gap-3 rounded-xl border border-primary/35 bg-primary/5 p-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold text-foreground">
                    Connect{" "}
                    {connectTarget === "claude"
                      ? "Claude"
                      : connectTarget === "chatgpt"
                        ? "ChatGPT"
                        : connectTarget === "cursor"
                          ? "Cursor"
                          : connectTarget === "windsurf"
                            ? "Windsurf"
                            : connectTarget === "vscode"
                              ? "VS Code"
                              : "Custom MCP Client"}{" "}
                    — Account Selection Flow
                  </p>
                  <button
                    type="button"
                    onClick={() => setConnectTarget(null)}
                    className="text-[11px] text-muted-foreground hover:text-foreground"
                  >
                    Close
                  </button>
                </div>

                {connectTarget === "claude" || connectTarget === "chatgpt" || connectTarget === "custom" ? (
                  <ol className="list-decimal space-y-2 pl-5 text-muted-foreground">
                    <li>
                      Ensure your public HTTPS tunnel is running (copy the{" "}
                      <code>cloudflared</code> command below if connecting remotely).
                    </li>
                    <li>
                      Copy your Remote MCP URL below and paste it into{" "}
                      <strong className="text-foreground">
                        {connectTarget === "claude"
                          ? "Claude → Settings → Connectors → Add custom connector"
                          : connectTarget === "chatgpt"
                            ? "ChatGPT → Settings → Apps & Connectors → Create (OAuth)"
                            : "your MCP client's remote server URL"}
                      </strong>
                      .
                    </li>
                    <li>
                      Click <strong className="text-foreground">Connect</strong> — your Studio
                      account selector opens automatically (choose{" "}
                      <strong className="text-foreground">Continue with Google</strong> or email).
                      Once approved, your session stays{" "}
                      <strong className="text-foreground">persistent until you disconnect</strong>.
                    </li>
                  </ol>
                ) : (
                  <p className="text-muted-foreground">
                    Copy the pre-filled <code>stdio</code> JSON config below (already linked to your
                    Studio account ID) and paste it into your editor&apos;s MCP settings file.
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {(connectTarget === "claude" || connectTarget === "chatgpt") && (
                    <a
                      href={
                        connectTarget === "claude"
                          ? "https://claude.ai/settings/connectors"
                          : "https://chatgpt.com/#settings/Connectors"
                      }
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
                    >
                      <span>
                        Open {connectTarget === "claude" ? "Claude" : "ChatGPT"} Connectors
                      </span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => void copyText("modal-mcp-url", liveMcpUrl)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-2 text-xs font-semibold hover:bg-accent"
                  >
                    {copiedId === "modal-mcp-url" ? (
                      <Check className="h-3.5 w-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>Copy MCP URL</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void agentQuery.refetch()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-2 text-xs font-semibold hover:bg-accent"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${agentQuery.isFetching ? "animate-spin" : ""}`}
                    />
                    <span>Verify Connection</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Remote MCP URL + Tunnel Command */}
          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-border bg-background/60 p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                1. Remote MCP Endpoint (Claude / ChatGPT)
              </h3>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Paste this URL (or your public <code>trycloudflare.com</code> tunnel URL +{" "}
                <code>/api/mcp</code>) into Claude or ChatGPT connectors.
              </p>
              <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2">
                <code className="truncate font-mono text-xs">{liveMcpUrl}</code>
                <button
                  type="button"
                  onClick={() => void copyText("mcp-url", liveMcpUrl)}
                  className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  {copiedId === "mcp-url" ? (
                    <Check className="h-4 w-4 text-emerald-500" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-background/60 p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                2. Expose Over HTTPS (Free Cloudflare Tunnel)
              </h3>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Run this command in PowerShell to get an instant HTTPS URL for Claude &amp; ChatGPT.
              </p>
              <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2">
                <code className="truncate font-mono text-xs">
                  cloudflared tunnel --url http://localhost:8080
                </code>
                <button
                  type="button"
                  onClick={() =>
                    void copyText("cf-cmd", "cloudflared tunnel --url http://localhost:8080")
                  }
                  className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  {copiedId === "cf-cmd" ? (
                    <Check className="h-4 w-4 text-emerald-500" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Local Desktop Stdio Config */}
          <div className="rounded-xl border border-border bg-background/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  3. Local Claude Desktop / Cursor Config (No Tunnel Needed)
                </h3>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Pre-filled with your real <code>MCP_USER_ID</code>. Paste into{" "}
                  <code>claude_desktop_config.json</code>.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void copyText("stdio-json", agentQuery.data?.stdioSnippet ?? "")}
                className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-semibold hover:bg-accent"
              >
                {copiedId === "stdio-json" ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-500" /> Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" /> Copy JSON
                  </>
                )}
              </button>
            </div>
            <pre className="mt-3 max-h-64 overflow-auto rounded-lg border border-border bg-background p-3 font-mono text-[11px] leading-relaxed">
              {agentQuery.data?.stdioSnippet ?? "Loading config…"}
            </pre>
          </div>
        </section>
      )}

      {/* TAB 3: AI Providers & Keys */}
      {activeTab === "providers" && (
        <div className="grid gap-5">
          <section className="grid gap-3 rounded-2xl border border-border bg-card p-6 text-sm">
            <h2 className="text-base font-semibold">Provider Health Summary</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div className="rounded-xl border border-border bg-background/60 p-3.5">
                <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                  Writing AI
                </p>
                <p className="mt-1 font-semibold">
                  {ai ? (configuredWriting ? "Configured" : "Not configured") : "Checking…"}
                </p>
                {ai && configuredWriting && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {[
                      ai.groq && "Groq",
                      ai.gemini && "Gemini",
                      ai.openrouter && "OpenRouter",
                      ai.openai && "OpenAI",
                      ai.deepseek && "DeepSeek",
                      ai.mistral && "Mistral",
                      ai.ollama && "Ollama",
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </p>
                )}
              </div>
              <div className="rounded-xl border border-border bg-background/60 p-3.5">
                <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                  Paid AI Fallback
                </p>
                <p className="mt-1 font-semibold">
                  {ai ? (ai.paidFallback ? "Enabled" : "Disabled (Free-first)") : "Checking…"}
                </p>
              </div>
              <div className="rounded-xl border border-border bg-background/60 p-3.5">
                <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                  Image &amp; Voice Providers
                </p>
                <p className="mt-1 font-semibold">
                  {ai
                    ? `Images: ${ai.imagesConfigured ? (ai.imageProvider === "gemini" ? "Gemini" : "OpenRouter") : "—"}`
                    : "Checking…"}
                </p>
                <p className="text-xs text-muted-foreground">
                  {ai
                    ? `Voice: ${ai.voiceConfigured ? (ai.audioProvider === "gemini" ? "Gemini" : "OpenRouter") : "Edge-TTS / Kokoro"}`
                    : ""}
                </p>
              </div>
            </div>
          </section>

          <CustomAiKeysSection prefs={prefs} onSavePrefs={handleSavePrefs} />
        </div>
      )}

      {/* TAB 4: Voice, Video & Rendering Defaults */}
      {activeTab === "media" && (
        <section className="grid gap-5 rounded-2xl border border-border bg-card p-6">
          <div>
            <h2 className="text-base font-semibold">Voice, Video &amp; Rendering Defaults</h2>
            <p className="text-xs text-muted-foreground">
              Customize default narration voices (Kokoro-82M &amp; Edge-TTS), Skia overlay
              compositing, captions, aspect ratio, and automatic research approval.
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <label className="grid gap-1.5 text-xs">
              <span className="font-semibold">Default Aspect Ratio</span>
              <select
                value={typeof prefs["aspect_ratio"] === "string" ? prefs["aspect_ratio"] : "16:9"}
                onChange={(e) => setPrefs({ ...prefs, aspect_ratio: e.target.value })}
                className="rounded-lg border border-border bg-background p-2.5 text-xs"
              >
                <option value="16:9">16:9 — Landscape Long-Form</option>
                <option value="9:16">9:16 — Vertical Shorts</option>
              </select>
            </label>

            <label className="grid gap-1.5 text-xs">
              <span className="font-semibold">Default Narration Voice</span>
              <select
                value={
                  typeof prefs["default_voice"] === "string"
                    ? prefs["default_voice"]
                    : "kokoro-am_michael"
                }
                onChange={(e) => setPrefs({ ...prefs, default_voice: e.target.value })}
                className="rounded-lg border border-border bg-background p-2.5 text-xs"
              >
                <optgroup label="Kokoro-82M Neural Voices (auto-falls back to Edge-TTS)">
                  {KOKORO_VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Edge-TTS Free Voices">
                  {EDGE_TTS_VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </optgroup>
              </select>
            </label>

            <label className="grid gap-1.5 text-xs">
              <span className="font-semibold">Caption Style</span>
              <select
                value={
                  typeof prefs["default_caption_style"] === "string"
                    ? prefs["default_caption_style"]
                    : "gold"
                }
                onChange={(e) => setPrefs({ ...prefs, default_caption_style: e.target.value })}
                className="rounded-lg border border-border bg-background p-2.5 text-xs"
              >
                <option value="gold">Gold Highlight Card</option>
                <option value="box">Clean Dark Pill Box</option>
                <option value="plain">Bold Outlined Text</option>
              </select>
            </label>

            <label className="grid gap-1.5 text-xs">
              <span className="font-semibold">Caption Position</span>
              <select
                value={
                  typeof prefs["default_caption_position"] === "string"
                    ? prefs["default_caption_position"]
                    : "bottom"
                }
                onChange={(e) => setPrefs({ ...prefs, default_caption_position: e.target.value })}
                className="rounded-lg border border-border bg-background p-2.5 text-xs"
              >
                <option value="bottom">Bottom</option>
                <option value="center">Center</option>
                <option value="top">Top</option>
              </select>
            </label>
          </div>

          <div className="grid gap-3 pt-1">
            <label className="flex items-center justify-between gap-3 rounded-xl border border-border bg-background/60 p-3.5 text-xs">
              <div>
                <p className="font-semibold">Auto-Approve Verified Multi-Source Research</p>
                <p className="text-muted-foreground">
                  Automatically accept verbatim quotes backed by captured snapshots and mark
                  supported claims verified.
                </p>
              </div>
              <input
                type="checkbox"
                checked={prefs["auto_approve_research"] !== false}
                onChange={(e) => setPrefs({ ...prefs, auto_approve_research: e.target.checked })}
                className="h-4 w-4 accent-primary"
              />
            </label>

            <label className="flex items-center justify-between gap-3 rounded-xl border border-border bg-background/60 p-3.5 text-xs">
              <div>
                <p className="font-semibold">Prefer Skia Overlay Compositor</p>
                <p className="text-muted-foreground">
                  Render crisp rounded callout cards, scene badges, and kinetic captions via{" "}
                  <code>@napi-rs/canvas</code>.
                </p>
              </div>
              <input
                type="checkbox"
                checked={prefs["prefer_skia_overlays"] !== false}
                onChange={(e) => setPrefs({ ...prefs, prefer_skia_overlays: e.target.checked })}
                className="h-4 w-4 accent-primary"
              />
            </label>
          </div>

          <div className="flex items-center gap-3 pt-2">
            <button
              type="button"
              disabled={savingDefaults}
              onClick={async () => {
                setSavingDefaults(true);
                try {
                  await handleSavePrefs(prefs);
                  flash("Studio voice, video, and automation defaults saved.");
                } catch (e) {
                  flash(e instanceof Error ? e.message : "Could not save defaults.", "err");
                } finally {
                  setSavingDefaults(false);
                }
              }}
              className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              {savingDefaults ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              <span>Save All Defaults</span>
            </button>
          </div>
        </section>
      )}

      {/* TAB 5: Desktop Host & Release */}
      {activeTab === "desktop" && (
        <section className="grid gap-5 rounded-2xl border border-border bg-card p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold">
                Windows Desktop Host{" "}
                <span className="ml-1 rounded-full bg-primary/15 px-2.5 py-0.5 text-[11px] font-semibold text-primary">
                  v{updateInfo?.currentVersion ?? "1.0.2"}
                </span>
              </h2>
              <p className="text-xs text-muted-foreground">
                Auto-update straight from GitHub Releases, auto-install Desktop &amp; Start Menu
                shortcuts, and verify your PC before launching productions.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={installingShortcut}
                onClick={() => void handleInstallShortcut()}
                className="inline-flex items-center gap-2 rounded-lg border border-border px-3.5 py-2 text-xs font-semibold hover:bg-accent disabled:opacity-50"
              >
                {installingShortcut ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <MonitorDown className="h-3.5 w-3.5" />
                )}
                <span>Install Desktop Shortcut</span>
              </button>
              <button
                type="button"
                disabled={checkingUpdates}
                onClick={() => void handleCheckUpdates()}
                className="inline-flex items-center gap-2 rounded-lg bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              >
                {checkingUpdates ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                <span>{checkingUpdates ? "Checking…" : "Check for Updates"}</span>
              </button>
            </div>
          </div>

          {/* Software Update Status Card */}
          {updateInfo && (
            <div
              className={`grid gap-3 rounded-xl border p-4 ${
                updateInfo.updateAvailable
                  ? "border-emerald-500/40 bg-emerald-500/10"
                  : updateInfo.error
                    ? "border-amber-500/35 bg-amber-500/10"
                    : "border-border bg-background/60"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold">
                    {updateInfo.updateAvailable
                      ? `New version available: v${updateInfo.latestVersion}`
                      : updateInfo.error
                        ? "Could not check GitHub Releases"
                        : `You're up to date (v${updateInfo.currentVersion})`}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {updateInfo.updateAvailable
                      ? `Current: v${updateInfo.currentVersion} → Latest: v${updateInfo.latestVersion}${updateInfo.publishedAt ? ` (${new Date(updateInfo.publishedAt).toLocaleDateString()})` : ""}`
                      : updateInfo.error || "No newer Desktop Host release found."}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {updateInfo.updateAvailable && updateInfo.downloadUrl && (
                    <button
                      type="button"
                      disabled={applyingUpdate}
                      onClick={() => void handleApplyUpdate()}
                      className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {applyingUpdate ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      <span>{applyingUpdate ? "Updating & Restarting…" : "Update & Restart"}</span>
                    </button>
                  )}
                  <a
                    href={updateInfo.releaseUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-2 text-xs font-semibold hover:bg-accent"
                  >
                    <span>Release Notes</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              </div>
              {updateInfo.updateAvailable && updateInfo.releaseNotes && (
                <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-lg border border-border/60 bg-background/80 p-3 font-sans text-[11px] text-muted-foreground">
                  {updateInfo.releaseNotes}
                </pre>
              )}
              <p className="text-[11px] text-muted-foreground">
                Your <code>.env</code> secrets and database stay untouched during automatic updates.
              </p>
            </div>
          )}

          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-border bg-background/60 p-4">
              <div className="flex items-center gap-2 text-xs font-semibold">
                <Laptop className="h-4 w-4 text-primary" />
                Auto-Installed Desktop Shortcut
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">
                Launching <code>Start-TimeForGrowth-Studio.bat</code> automatically creates a{" "}
                <b>Time-For-Growth-Studio</b> shortcut on your <b>Desktop</b> and{" "}
                <b>Start Menu</b>, skips unnecessary <code>npm install</code> when bundled, and
                opens the native Desktop Host window.
              </p>
            </div>

            <div className="rounded-xl border border-border bg-background/60 p-4">
              <div className="flex items-center gap-2 text-xs font-semibold">
                <Terminal className="h-4 w-4 text-primary" />
                Build Portable Release Zip
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">
                Package the Windows Desktop Host executable and pre-built server bundle for GitHub
                Releases:
              </p>
              <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2">
                <code className="truncate font-mono text-xs">npm run release:desktop</code>
                <button
                  type="button"
                  onClick={() => void copyText("rel-cmd", "npm run release:desktop")}
                  className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  {copiedId === "rel-cmd" ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-primary/25 bg-primary/5 p-4 text-xs">
            <p className="font-semibold text-foreground">Helpful Tip for New Devices</p>
            <p className="mt-1 text-muted-foreground">
              After downloading the release on a new Windows PC, run{" "}
              <code>Start-TimeForGrowth-Studio.bat</code>, then click{" "}
              <b>Check My Computer</b> in the top-right corner of Settings to see instant install
              commands for FFmpeg, Edge-TTS, or Cloudflare Tunnel.
            </p>
          </div>
        </section>
      )}

      {/* TAB 6: Usage & Audit */}
      {activeTab === "usage" && (
        <section className="grid gap-4 rounded-2xl border border-border bg-card p-6">
          <div>
            <h2 className="text-base font-semibold">AI Usage &amp; Audit Log</h2>
            <p className="text-xs text-muted-foreground">
              {usage?.length ?? 0} recorded AI calls in your workspace. Exact provider billing is
              tracked inside each provider dashboard.
            </p>
          </div>
          {counts.size === 0 ? (
            <p className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
              No AI calls recorded yet.
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[...counts].map(([k, v]) => (
                <div key={k} className="rounded-xl border border-border bg-background/60 p-4">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    {k.replace(/_/g, " ")}
                  </p>
                  <p className="mt-1 text-2xl font-bold">{v}</p>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
