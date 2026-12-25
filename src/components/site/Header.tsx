import { Link } from "@tanstack/react-router";
import { ThemeToggle } from "./ThemeToggle";
import { YOUTUBE_URL } from "@/data/links";

export function Header() {
  return (
    <header className="sticky top-0 z-40 border-b border-border bg-background/85 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-5">
        <Link to="/" className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-foreground text-[11px] font-black tracking-tighter text-background">
            T4G
          </span>
          <span className="font-display text-base leading-none tracking-tight sm:text-lg">
            TIME-FOR-GROWTH-STUDIO
          </span>
        </Link>
        <div className="flex items-center gap-2">
          <ThemeToggle />
          <a
            href={YOUTUBE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex rounded-md border border-border px-3 py-2 text-xs font-semibold transition-colors hover:bg-accent sm:px-4 sm:text-sm"
          >
            My channel
          </a>
        </div>
      </div>
    </header>
  );
}
