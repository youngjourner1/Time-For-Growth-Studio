import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { isSupabaseConfigured } from "@/integrations/supabase/config";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Sign in — Time For Growth Studio" },
      {
        name: "description",
        content: "Sign in to your production studio to keep every script, storyboard and upload pack saved.",
      },
      { property: "og:title", content: "Sign in — Time For Growth Studio" },
      { property: "og:description", content: "Access your saved channels, projects and YouTube packs." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Auth,
});

function Auth() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const configured = isSupabaseConfigured();

  useEffect(() => {
    if (!configured) return;
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) navigate({ to: "/studio" });
    });
  }, [configured, navigate]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!configured) return;
    setBusy(true);
    setError("");
    setNote("");
    try {
      if (mode === "signup") {
        const { data, error: err } = await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: `${window.location.origin}/studio` },
        });
        if (err) throw err;
        if (data.session) navigate({ to: "/studio" });
        else setNote("Check your inbox and confirm your email, then sign in.");
      } else {
        const { error: err } = await supabase.auth.signInWithPassword({ email, password });
        if (err) throw err;
        navigate({ to: "/studio" });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const google = async () => {
    if (!configured) return;
    setBusy(true);
    setError("");
    try {
      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${window.location.origin}/studio`,
          queryParams: { prompt: "select_account" },
        },
      });
      if (oauthError) throw oauthError;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Google sign-in did not work. Try again.");
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto flex max-w-md flex-col px-5 py-16">
      {!configured ? (
        <>
          <h1 className="font-display text-3xl tracking-tight">STUDIO SETUP INCOMPLETE</h1>
          <p className="mt-3 text-sm text-muted-foreground">
            Connect this app to Supabase before signing in. Copy <code>.env.example</code> to{" "}
            <code>.env</code>, add your project URL and publishable key, then restart the dev server.
          </p>
          <Link
            to="/"
            className="mt-6 inline-flex w-fit items-center justify-center rounded-md border border-border px-4 py-2 text-sm font-semibold transition-colors hover:bg-accent"
          >
            Go home
          </Link>
        </>
      ) : (
        <>
      <h1 className="font-display text-3xl tracking-tight">
        {mode === "signin" ? "WELCOME BACK" : "CREATE YOUR STUDIO"}
      </h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Your channels, scripts, storyboards and upload packs stay saved to your account.
      </p>

      <button
        type="button"
        onClick={google}
        disabled={busy}
        className="mt-7 rounded-md border border-border px-4 py-3 text-sm font-semibold transition-colors hover:bg-accent"
      >
        {busy ? "Connecting…" : "Continue with Google"}
      </button>

      <div className="my-5 flex items-center gap-3 text-xs text-muted-foreground">
        <span className="h-px flex-1 bg-border" /> or email <span className="h-px flex-1 bg-border" />
      </div>

      <form onSubmit={submit} className="grid gap-3">
        <input
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@email.com"
          className="rounded-md border border-border bg-background p-3 text-sm outline-none focus:border-foreground"
        />
        <input
          type="password"
          required
          minLength={6}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Password"
          className="rounded-md border border-border bg-background p-3 text-sm outline-none focus:border-foreground"
        />
        {error && <p className="text-xs text-destructive">{error}</p>}
        {note && <p className="text-xs text-muted-foreground">{note}</p>}
        <button
          type="submit"
          disabled={busy}
          className="inline-flex items-center justify-center gap-2 rounded-md bg-foreground px-5 py-3 text-sm font-semibold text-background disabled:opacity-50"
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {mode === "signin" ? "Sign in" : "Create account"}
        </button>
      </form>

      <button
        type="button"
        onClick={() => setMode(mode === "signin" ? "signup" : "signin")}
        className="mt-5 text-xs font-semibold underline underline-offset-4"
      >
        {mode === "signin" ? "New here? Create an account" : "Already have an account? Sign in"}
      </button>
        </>
      )}
    </div>
  );
}
