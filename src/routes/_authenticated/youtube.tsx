import { createFileRoute } from "@tanstack/react-router";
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
      <div>
        <h1 className="font-display text-3xl tracking-tight">YOUTUBE CHANNELS</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Connect multiple official YouTube channels, link each one to a Studio Channel &amp; DNA niche,
          and publish or manage videos independently.
        </p>
      </div>
      <YoutubeConnectionSection />
    </div>
  );
}
