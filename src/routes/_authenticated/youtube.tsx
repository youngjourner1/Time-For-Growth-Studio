import { createFileRoute } from "@tanstack/react-router";
import { YoutubeConnectionSection } from "@/components/YoutubeConnectionSection";

export const Route = createFileRoute("/_authenticated/youtube")({
  head: () => ({
    meta: [
      { title: "YouTube channel — Time For Growth Studio" },
      {
        name: "description",
        content: "Connect and manage your YouTube channel from the studio.",
      },
    ],
  }),
  component: YoutubePage,
});

function YoutubePage() {
  return (
    <div className="grid gap-6">
      <h1 className="font-display text-3xl tracking-tight">YOUTUBE CHANNEL</h1>
      <YoutubeConnectionSection />
    </div>
  );
}
