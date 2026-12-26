import { createFileRoute, Link, Outlet, redirect, useRouterState } from "@tanstack/react-router";
import { useState } from "react";
import {
  CalendarDays,
  Clapperboard,
  Folder,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings,
  Sparkles,
  Tv,
  Youtube,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { isSupabaseConfigured } from "@/integrations/supabase/config";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async () => {
    if (!isSupabaseConfigured()) throw redirect({ to: "/auth" });
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) throw redirect({ to: "/auth" });
    return { user: data.user };
  },
  component: Shell,
});

const NAV = [
  { to: "/studio", label: "Dashboard", icon: LayoutDashboard },
  { to: "/create", label: "Create content", icon: Sparkles },
  { to: "/render", label: "Studio", icon: Clapperboard },
  { to: "/channels", label: "Channels & DNA", icon: Tv },
  { to: "/calendar", label: "Calendar", icon: CalendarDays },
  { to: "/youtube", label: "YouTube channel", icon: Youtube },
  { to: "/settings", label: "Settings", icon: Settings },
] as const;

function Shell() {
  const [open, setOpen] = useState(false);
  const path = useRouterState({ select: (s) => s.location.pathname });

  return (
    <div className="mx-auto flex w-full max-w-7xl gap-6 px-4 py-6">
      <aside className="hidden w-56 shrink-0 lg:block">
        <Nav path={path} />
      </aside>

      <div className="min-w-0 flex-1">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="mb-4 inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-xs font-semibold lg:hidden"
        >
          <Menu className="h-4 w-4" /> Studio menu
        </button>
        {open && (
          <div className="mb-4 lg:hidden" onClick={() => setOpen(false)}>
            <Nav path={path} />
          </div>
        )}
        <Outlet />
      </div>
    </div>
  );
}

function Nav({ path }: { path: string }) {
  return (
    <nav className="sticky top-6 grid gap-1 rounded-2xl border border-border bg-gradient-to-b from-card via-card to-primary/5 p-3 shadow-sm">
      <div className="mb-2 flex items-center gap-2.5 border-b border-border/70 px-2 pb-3">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm">
          <Clapperboard className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <p className="truncate text-xs font-bold tracking-tight">TIME FOR GROWTH</p>
          <p className="text-[10px] font-medium uppercase tracking-widest text-muted-foreground">
            Pro Studio
          </p>
        </div>
      </div>

      <div className="grid gap-1">
        {NAV.map((item) => {
          const active = path === item.to || path.startsWith(`${item.to}/`);
          return (
            <Link
              key={item.to}
              to={item.to}
              className={`group flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-semibold transition-all ${
                active
                  ? "bg-foreground text-background shadow-sm"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              }`}
            >
              <item.icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{item.label}</span>
              {item.to === "/render" && (
                <span
                  className={`ml-auto rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider ${
                    active
                      ? "bg-background/20 text-background"
                      : "bg-primary/15 text-primary"
                  }`}
                >
                  Pro
                </span>
              )}
            </Link>
          );
        })}
      </div>

      <div className="mt-2 grid gap-1 border-t border-border/70 pt-2">
        <Link
          to="/studio"
          search={{}}
          className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground"
        >
          <Folder className="h-3.5 w-3.5" /> All projects
        </Link>
        <button
          type="button"
          onClick={async () => {
            await supabase.auth.signOut();
            window.location.href = "/";
          }}
          className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive"
        >
          <LogOut className="h-3.5 w-3.5" /> Sign out
        </button>
      </div>
    </nav>
  );
}
