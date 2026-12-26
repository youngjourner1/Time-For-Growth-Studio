import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  Clapperboard,
  Download,
  Film,
  Image as ImageIcon,
  Layers,
  ListChecks,
  Mic,
  ShieldCheck,
  Sparkles,
  Tv,
  Youtube,
  Zap,
} from "lucide-react";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Time-For-Growth-Studio — AI Video Production & Rendering Studio" },
      {
        name: "description",
        content:
          "Turn one idea into verified research, script, storyboard, consistent character visuals, Kokoro/Edge-TTS narration, Pro timeline editing, Skia captions, rendered MP4s, and YouTube publishing.",
      },
      { property: "og:title", content: "Time-For-Growth-Studio" },
      {
        property: "og:description",
        content:
          "End-to-end AI video production studio with a multi-track timeline editor, Skia captions, Kokoro-82M TTS, Windows Desktop Host, and Remote MCP for Claude & ChatGPT.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Landing,
});

const PIPELINE_STEPS = [
  {
    step: "01",
    icon: ShieldCheck,
    title: "Auto-Verified Research",
    body: "Pulls multi-source evidence from Wikipedia, OpenAlex, and arXiv, verifies verbatim quotes, and approves high-confidence claims automatically.",
  },
  {
    step: "02",
    icon: ListChecks,
    title: "Script & Storyboard",
    body: "Writes retention-tuned long-form scripts or 60s viral Shorts with beat-by-beat camera motion, emotion, and visual prompts.",
  },
  {
    step: "03",
    icon: ImageIcon,
    title: "Character & Visual DNA",
    body: "Benchmarks 8–12 top YouTube channels (with subscriber stats) or auto-discovers profitable niches to lock your visual identity.",
  },
  {
    step: "04",
    icon: Mic,
    title: "Kokoro-82M & Edge-TTS",
    body: "Free neural narration with automatic fallback, background music ducking, -14 LUFS loudness normalization, and timed captions.",
  },
  {
    step: "05",
    icon: Clapperboard,
    title: "Pro Timeline & Skia Render",
    body: "Edit on a 5-track non-linear timeline with live color grading, splits, Ken Burns motion, and crisp Skia motion-graphic overlays.",
  },
  {
    step: "06",
    icon: Youtube,
    title: "YouTube Publish & Analytics",
    body: "Connect multiple official YouTube channels with OAuth, generate titles/chapters/tags, schedule uploads, and track performance.",
  },
];

const HIGHLIGHTS = [
  { label: "MCP Tools", value: "9", sub: "Claude & ChatGPT" },
  { label: "Timeline Tracks", value: "5", sub: "Video, FX, Captions, Audio" },
  { label: "Benchmark Depth", value: "8–12", sub: "Top niche channels" },
  { label: "Cost to Run", value: "$0", sub: "Free-first local stack" },
];

function Landing() {
  return (
    <div className="mx-auto max-w-6xl px-5 py-12 sm:py-16">
      {/* Hero Section */}
      <section className="relative overflow-hidden rounded-3xl border border-border bg-gradient-to-br from-card via-card to-primary/10 p-8 sm:p-12 shadow-sm">
        <div className="grid gap-10 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:items-center">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/10 px-3.5 py-1 text-[11px] font-semibold uppercase tracking-widest text-primary">
              <Sparkles className="h-3.5 w-3.5" />
              Pro AI Video Production Suite
            </div>

            <h1 className="mt-5 font-display text-4xl leading-[0.98] tracking-tight sm:text-6xl">
              ONE IDEA.
              <br />
              <span className="bg-gradient-to-r from-primary via-amber-500 to-orange-500 bg-clip-text text-transparent">
                THE WHOLE STUDIO.
              </span>
            </h1>

            <p className="mt-5 max-w-xl text-sm leading-relaxed text-muted-foreground sm:text-base">
              Research, script, storyboard, neural voiceovers, a full 5-track timeline editor, Skia
              motion graphics, FFmpeg MP4 rendering, and multi-channel YouTube publishing — runnable
              from your browser, Windows Desktop Host, or directly inside{" "}
              <strong className="text-foreground">Claude &amp; ChatGPT</strong>.
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Link
                to="/studio"
                className="inline-flex items-center gap-2 rounded-xl bg-foreground px-6 py-3 text-sm font-semibold text-background shadow-sm transition hover:opacity-90"
              >
                Open Studio <ArrowRight className="h-4 w-4" />
              </Link>

              <a
                href="https://github.com/youngjourner1/Time-For-Growth-Studio/releases/latest"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 rounded-xl border border-border bg-background/80 px-5 py-3 text-sm font-semibold transition hover:bg-accent"
              >
                <Download className="h-4 w-4 text-primary" /> Windows Desktop Host
              </a>
            </div>

            <div className="mt-7 flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" /> Auto-updating Desktop App
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" /> OAuth 2.1 Remote MCP
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" /> Free Kokoro &amp; Edge-TTS
              </span>
            </div>
          </div>

          {/* Stylized Live Timeline Preview Mockup */}
          <div className="rounded-2xl border border-zinc-800 bg-zinc-950 p-4 text-zinc-100 shadow-2xl">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-2.5 text-[10px] font-semibold">
              <div className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-red-500/80" />
                <span className="h-2.5 w-2.5 rounded-full bg-amber-400/80" />
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-500/80" />
                <span className="ml-2 text-zinc-300">STUDIO · TIMELINE EDITOR</span>
              </div>
              <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-amber-300">16:9 / 9:16</span>
            </div>

            <div className="relative mt-3 flex aspect-video items-center justify-center overflow-hidden rounded-xl border border-zinc-800 bg-gradient-to-br from-slate-900 via-zinc-900 to-amber-950/40">
              <div className="absolute left-3 top-3 flex items-center gap-1.5 rounded-md border border-cyan-400/40 bg-slate-950/80 px-2 py-1 text-[10px] font-bold text-cyan-200">
                <span className="h-3 w-1 rounded-full bg-cyan-400" />
                Key Insight
              </div>
              <Film className="h-10 w-10 text-zinc-500/60" />
              <div className="absolute bottom-3 rounded-md border border-yellow-400/50 bg-zinc-950/85 px-3 py-1 text-[11px] font-bold text-yellow-300">
                Small daily habits compound fast.
              </div>
            </div>

            {/* 5 Mini Timeline Tracks */}
            <div className="mt-3 space-y-1.5 font-mono text-[9px]">
              <div className="flex items-center gap-2">
                <span className="w-8 text-sky-400">V1</span>
                <div className="grid flex-1 grid-cols-4 gap-1">
                  <div className="h-5 rounded bg-sky-600/40 border border-sky-400/50 px-1.5 flex items-center">S01</div>
                  <div className="h-5 rounded bg-sky-600/40 border border-amber-400 px-1.5 flex items-center">S02</div>
                  <div className="h-5 rounded bg-sky-600/40 border border-sky-400/50 px-1.5 flex items-center">S03</div>
                  <div className="h-5 rounded bg-sky-600/40 border border-sky-400/50 px-1.5 flex items-center">S04</div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-8 text-cyan-400">T1</span>
                <div className="h-3.5 w-2/5 rounded border border-cyan-400/50 bg-cyan-900/50" />
              </div>
              <div className="flex items-center gap-2">
                <span className="w-8 text-yellow-400">C1</span>
                <div className="grid flex-1 grid-cols-3 gap-1">
                  <div className="h-3.5 rounded border border-yellow-500/40 bg-yellow-900/40" />
                  <div className="h-3.5 rounded border border-yellow-500/40 bg-yellow-900/40" />
                  <div className="h-3.5 rounded border border-yellow-500/40 bg-yellow-900/40" />
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-8 text-emerald-400">A1</span>
                <div className="h-4 flex-1 rounded border border-emerald-500/40 bg-emerald-950/70" />
              </div>
              <div className="flex items-center gap-2">
                <span className="w-8 text-purple-400">A2</span>
                <div className="h-4 flex-1 rounded border border-purple-500/40 bg-gradient-to-r from-purple-950/80 via-purple-900/50 to-purple-950/20" />
              </div>
            </div>
          </div>
        </div>

        {/* Highlights Strip */}
        <div className="mt-10 grid gap-3 border-t border-border/70 pt-6 sm:grid-cols-2 lg:grid-cols-4">
          {HIGHLIGHTS.map((h) => (
            <div key={h.label} className="rounded-xl border border-border/80 bg-background/70 p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                {h.label}
              </p>
              <p className="mt-1 font-display text-2xl tracking-tight">{h.value}</p>
              <p className="text-xs text-muted-foreground">{h.sub}</p>
            </div>
          ))}
        </div>
      </section>

      {/* 6-Stage Production Pipeline */}
      <section className="mt-16">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.25em] text-primary">
              End-to-End Pipeline
            </p>
            <h2 className="mt-2 font-display text-3xl tracking-tight">
              EVERYTHING FROM IDEA TO PUBLISHED MP4
            </h2>
          </div>
          <Link
            to="/create"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline"
          >
            Launch a production <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {PIPELINE_STEPS.map((s) => (
            <div
              key={s.step}
              className="group rounded-2xl border border-border bg-card p-6 transition hover:border-primary/50 hover:shadow-md"
            >
              <div className="flex items-center justify-between">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <s.icon className="h-5 w-5" />
                </div>
                <span className="font-mono text-xs font-bold text-muted-foreground">{s.step}</span>
              </div>
              <h3 className="mt-4 font-display text-lg tracking-tight">{s.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{s.body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Remote MCP + AI Agents Spotlight */}
      <section className="mt-16 rounded-3xl border border-border bg-card p-8 sm:p-10">
        <div className="grid gap-8 lg:grid-cols-2 lg:items-center">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
              <Bot className="h-3.5 w-3.5" /> Remote AI Control
            </div>
            <h2 className="mt-4 font-display text-3xl tracking-tight">
              CONTROL YOUR STUDIO FROM CLAUDE, CHATGPT &amp; CURSOR
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              Built-in <strong>OAuth 2.1 + PKCE Streamable HTTP MCP</strong> exposes 9 production
              tools directly inside your favorite AI assistant. Create Shorts, gather research,
              synthesize Kokoro voices, generate visuals, and trigger Skia + FFmpeg renders without
              even opening the dashboard.
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              <span className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-semibold">
                <Zap className="mr-1 inline h-3.5 w-3.5 text-amber-500" /> Auto-Discover Niche
              </span>
              <span className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-semibold">
                <Layers className="mr-1 inline h-3.5 w-3.5 text-primary" /> Skia Compositor
              </span>
              <span className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-semibold">
                <Tv className="mr-1 inline h-3.5 w-3.5 text-red-500" /> Multi-Channel YouTube
              </span>
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-800 bg-zinc-950 p-5 font-mono text-xs text-zinc-200 shadow-lg">
            <p className="text-zinc-500">// Example prompt in ChatGPT or Claude</p>
            <p className="mt-2 text-amber-300">
              &ldquo;Create a 60s Short on why habits beat motivation using Kokoro Michael voice and
              render the final MP4.&rdquo;
            </p>
            <div className="mt-4 space-y-1.5 border-t border-zinc-800 pt-3 text-[11px]">
              <p className="text-emerald-400">✓ studio_create_and_start_project</p>
              <p className="text-emerald-400">✓ studio_collect_research (auto-approved)</p>
              <p className="text-emerald-400">✓ studio_generate_visuals</p>
              <p className="text-emerald-400">✓ studio_synthesize_voiceover (kokoro-am_michael)</p>
              <p className="text-emerald-400">✓ studio_render_mp4 (Skia + FFmpeg -14 LUFS)</p>
            </div>
          </div>
        </div>
      </section>

      {/* Bottom CTA */}
      <section className="mt-16 rounded-3xl border border-primary/25 bg-gradient-to-r from-primary/10 via-card to-amber-500/10 p-8 text-center sm:p-12">
        <h2 className="font-display text-3xl tracking-tight sm:text-4xl">
          READY TO BUILD YOUR NEXT EPISODE?
        </h2>
        <p className="mx-auto mt-3 max-w-xl text-sm text-muted-foreground">
          Launch the web Studio right away or download the self-contained Windows Desktop Host with
          one-click system checks, Desktop shortcuts, and automatic updates.
        </p>
        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          <Link
            to="/studio"
            className="inline-flex items-center gap-2 rounded-xl bg-foreground px-6 py-3 text-sm font-semibold text-background hover:opacity-90"
          >
            Open Studio <ArrowRight className="h-4 w-4" />
          </Link>
          <a
            href="https://github.com/youngjourner1/Time-For-Growth-Studio/releases/latest"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 rounded-xl border border-border bg-background px-6 py-3 text-sm font-semibold hover:bg-accent"
          >
            <Download className="h-4 w-4 text-primary" /> Download v1.2+ Desktop Host
          </a>
        </div>
      </section>
    </div>
  );
}
