import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { getAiProviderStatus, getUsage, getWorkspace, saveSettings } from "@/lib/studio.functions";

export const Route = createFileRoute("/_authenticated/settings")({
  head: () => ({
    meta: [
      { title: "Settings & usage — Time For Growth Studio" },
      { name: "description", content: "Providers, defaults and a log of every AI call in your studio." },
      { property: "og:title", content: "Settings & usage" },
      { property: "og:description", content: "Studio defaults, providers and AI usage." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Settings,
});

function Settings() {
  const { data } = useQuery({ queryKey: ["workspace"], queryFn: () => getWorkspace() });
  const { data: usage } = useQuery({ queryKey: ["usage"], queryFn: () => getUsage() });
  const { data: ai } = useQuery({ queryKey: ["ai-provider-status"], queryFn: () => getAiProviderStatus() });
  const save = useServerFn(saveSettings);
  const [prefs, setPrefs] = useState<any>({});
  const [msg, setMsg] = useState("");
  useEffect(() => {
    if (data?.settings) setPrefs(data.settings as any);
  }, [data]);

  const counts = new Map<string, number>();
  for (const u of usage ?? []) counts.set(u.kind, (counts.get(u.kind) ?? 0) + 1);

  return (
    <div className="grid gap-5">
      <h1 className="font-display text-3xl tracking-tight">SETTINGS</h1>
      <section className="grid gap-3 rounded-xl border border-border bg-card p-5 text-sm">
        <p>
          Writing AI: <b>{ai ? (ai.gemini || ai.openrouter || ai.openai || ai.ollama ? "Configured" : "Not configured") : "Checking…"}</b>
          {ai && (ai.gemini || ai.openrouter || ai.openai || ai.ollama) && (
            <span className="text-muted-foreground">
              {` (${[
                ai.gemini && "Gemini",
                ai.openrouter && "OpenRouter",
                ai.openai && "OpenAI",
                ai.ollama && "Ollama",
              ].filter(Boolean).join(", ")})`}
            </span>
          )}
        </p>
        <p>Image generation: <b>{ai ? (ai.lovableImages ? "Configured" : "Not configured") : "Checking…"}</b></p>
        {ai && !ai.gemini && !ai.openrouter && !ai.openai && !ai.ollama && (
          <p className="max-w-2xl text-sm text-muted-foreground">
            Add <code>GEMINI_API_KEY</code>, <code>OPENROUTER_API_KEY</code>, or <code>OPENAI_API_KEY</code> to the server environment,
            or configure <code>OLLAMA_BASE_URL</code> for a local model, then restart the backend.
            Provider keys belong on the server and must not use a <code>VITE_</code> or <code>NEXT_PUBLIC_</code> prefix.
          </p>
        )}
        {ai && !ai.lovableImages && (
          <p className="max-w-2xl text-sm text-muted-foreground">
            Image generation requires <code>LOVABLE_API_KEY</code> in the server environment.
          </p>
        )}
        <p>Voiceover: <b>{prefs.voice_provider && prefs.voice_provider !== "none" ? "Connected" : "Not configured"}</b></p>
        <label className="grid gap-1">
          <span className="text-xs text-muted-foreground">Default aspect ratio</span>
          <select value={prefs.aspect_ratio ?? "16:9"} onChange={(e) => setPrefs({ ...prefs, aspect_ratio: e.target.value })} className="rounded-md border border-border bg-background p-2">
            <option>16:9</option>
            <option>9:16</option>
          </select>
        </label>
        <button
          type="button"
          onClick={async () => {
            try {
              await save({ data: { prefs } });
              setMsg("Saved.");
            } catch (e) {
              setMsg(e instanceof Error ? e.message : "Could not save.");
            }
          }}
          className="w-fit rounded-md border border-border px-3 py-2 text-xs font-semibold hover:bg-accent"
        >
          Save settings
        </button>
        {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
      </section>

      <section className="rounded-xl border border-border bg-card p-5">
        <h2 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">AI usage</h2>
        <p className="mt-2 text-sm">{usage?.length ?? 0} recorded AI calls. Pricing is not estimated here.</p>
        <ul className="mt-3 grid gap-1 text-sm text-muted-foreground">
          {[...counts].map(([k, v]) => (
            <li key={k}>{k.replace("_", " ")}: {v}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}
