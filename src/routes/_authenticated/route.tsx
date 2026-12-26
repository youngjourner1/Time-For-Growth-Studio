import { createFileRoute, Link, Outlet, redirect, useRouterState } from "@tanstack/react-router";
import { useState } from "react";
import {
  CalendarDays,
  Clapperboard,
  Folder,
  LayoutDashboard,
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
    <nav className="grid gap-1 rounded-xl border border-border bg-card p-2">
      {NAV.map((item) => {
        const active = path === item.to || path.startsWith(`${item.to}/`);
        return (
          <Link
            key={item.to}
            to={item.to}
            className={`flex items-center gap-2 rounded-md px-3 py-2 text-sm font-semibold transition-colors ${
              active ? "bg-foreground text-background" : "text-muted-foreground hover:bg-accent"
            }`}
          >
            <item.icon className="h-4 w-4" />
            {item.label}
          </Link>
        );
      })}
      <Link
        to="/studio"
        search={{}}
        className="mt-1 flex items-center gap-2 rounded-md px-3 py-2 text-xs text-muted-foreground hover:bg-accent"
      >
        <Folder className="h-4 w-4" /> All projects
      </Link>
      <button
        type="button"
        onClick={async () => {
          await supabase.auth.signOut();
          window.location.href = "/";
        }}
        className="mt-2 rounded-md px-3 py-2 text-left text-xs font-semibold text-muted-foreground hover:bg-accent"
      >
        Sign out
      </button>
    </nav>
  );
}
