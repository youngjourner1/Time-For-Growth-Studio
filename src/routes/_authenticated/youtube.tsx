import { createFileRoute } from "@tanstack/react-router";
import { Youtube } from "lucide-react";
import { YoutubeConnectionSection } from "@/components/YoutubeConnectionSection";

export const Route = createFileRoute("/_authenticated/youtube")({
  head: () => ({
    meta: [
      { title: "YouTube channels — Time-For-Growth-Studio" },
      {
        name: "description",
        content: "Connect and manage multiple YouTube channels from the studio.",
      },
    ],
  }),
  component: YoutubePage,
});

function YoutubePage() {
  return (
    <div className="grid gap-6">
      <div className="rounded-2xl border border-border bg-gradient-to-br from-card via-card to-red-500/5 p-6">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-red-500/30 bg-red-500/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-red-600 dark:text-red-400">
            <Youtube className="h-3.5 w-3.5" /> Publishing &amp; Analytics
          </div>
          <h1 className="font-display text-3xl tracking-tight">YOUTUBE CHANNELS</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Connect multiple official YouTube channels, link each one to a Studio Channel &amp; DNA
            niche, and publish, schedule, or track videos independently.
          </p>
        </div>
      </div>
      <YoutubeConnectionSection />
    </div>
  );
}
