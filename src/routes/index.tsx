import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, Film, Image as ImageIcon, ListChecks, Youtube } from "lucide-react";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Time-For-Growth-Studio — AI production factory for faceless YouTube channels" },
      {
        name: "description",
        content:
          "Turn one idea into an original script, full storyboard, consistent character visuals, voiceover, rendered MP4 video and YouTube publish pack.",
      },
      { property: "og:title", content: "Time-For-Growth-Studio" },
      {
        property: "og:description",
        content:
          "Idea to script, storyboard, images, voiceover, rendered video and YouTube publish pack.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Landing,
});

const STEPS = [
  { icon: ListChecks, title: "Original script", body: "Research, angle, outline and a fact-checked script written in your channel's voice." },
  { icon: Film, title: "Real storyboard", body: "Scenes built around what the viewer should see, with emotion, camera and metaphor for every beat." },
  { icon: ImageIcon, title: "Consistent images", body: "Detailed prompts locked to your character and visual DNA, generated and reviewed in a queue." },
  { icon: Youtube, title: "YouTube pack", body: "Titles, description, tags, hashtags, chapters and a pinned comment built from the real script." },
];

function Landing() {
  return (
    <div className="mx-auto max-w-5xl px-5 py-16">
      <p className="text-xs font-semibold uppercase tracking-[0.35em] text-muted-foreground">
        Production factory
      </p>
      <h1 className="mt-4 font-display text-4xl leading-[0.95] tracking-tight sm:text-6xl">
        ONE IDEA.
        <br />
        THE WHOLE EPISODE.
      </h1>
      <p className="mt-5 max-w-xl text-sm text-muted-foreground">
        Your AI production team writes the script, storyboards every shot, draws your character
        consistently, renders the final MP4 with voiceover and captions, and publishes straight to
        your connected YouTube channels.
      </p>
      <Link
        to="/studio"
        className="mt-7 inline-flex items-center gap-2 rounded-md bg-foreground px-6 py-3 text-sm font-semibold text-background transition-opacity hover:opacity-85"
      >
        Open the studio <ArrowRight className="h-4 w-4" />
      </Link>

      <div className="mt-14 grid gap-4 sm:grid-cols-2">
        {STEPS.map((s) => (
          <div key={s.title} className="rounded-xl border border-border bg-card p-5">
            <s.icon className="h-5 w-5" />
            <h2 className="mt-3 font-display text-lg tracking-tight">{s.title}</h2>
            <p className="mt-2 text-sm text-muted-foreground">{s.body}</p>
          </div>
        ))}
      </div>

      <p className="mt-10 text-xs text-muted-foreground">
        Render finished MP4 videos directly in the studio or download the complete production asset
        archive anytime.
      </p>
    </div>
  );
}
