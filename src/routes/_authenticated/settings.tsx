import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { getAiProviderStatus, getUsage, getWorkspace, saveSettings } from "@/lib/studio.functions";
import { CustomAiKeysSection } from "@/components/CustomAiKeysSection";
import { YoutubeConnectionSection } from "@/components/YoutubeConnectionSection";
import type { Json } from "@/integrations/supabase/types";

export const Route = createFileRoute("/_authenticated/settings")({
  head: () => ({
    meta: [
      { title: "Settings & usage — Time For Growth Studio" },
      {
        name: "description",
        content: "Providers, defaults and a log of every AI call in your studio.",
      },
      { property: "og:title", content: "Settings & usage" },
      { property: "og:description", content: "Studio defaults, providers and AI usage." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Settings,
});

function Settings() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["workspace"], queryFn: () => getWorkspace() });
  const { data: usage } = useQuery({ queryKey: ["usage"], queryFn: () => getUsage() });
  const { data: ai } = useQuery({
    queryKey: ["ai-provider-status"],
    queryFn: () => getAiProviderStatus(),
  });
  const save = useServerFn(saveSettings);
  const [prefs, setPrefs] = useState<Record<string, Json>>({});
  const [msg, setMsg] = useState("");

  useEffect(() => {
    if (data?.settings) setPrefs(data.settings);
  }, [data]);

  const counts = new Map<string, number>();
  for (const u of usage ?? []) counts.set(u.kind, (counts.get(u.kind) ?? 0) + 1);

  const handleSavePrefs = async (updatedPrefs: Record<string, Json>) => {
    await save({ data: { prefs: updatedPrefs } });
    const customKeys = Array.isArray(updatedPrefs["custom_ai_keys"])
      ? updatedPrefs["custom_ai_keys"].map((key) => {
          if (!key || typeof key !== "object" || Array.isArray(key)) {
            throw new Error("A saved AI provider key is invalid.");
          }
          const { apiKey, ...metadata } = key;
          return {
            ...metadata,
            keyConfigured:
              (typeof apiKey === "string" && Boolean(apiKey.trim())) ||
              metadata["keyConfigured"] === true,
          } as Json;
        })
      : [];
    setPrefs({ ...updatedPrefs, custom_ai_keys: customKeys });
    await qc.invalidateQueries({ queryKey: ["workspace"] });
    await qc.invalidateQueries({ queryKey: ["ai-provider-status"] });
  };

  const configuredWriting =
    ai?.gemini ||
    ai?.openrouter ||
    ai?.openai ||
    ai?.groq ||
    ai?.deepseek ||
    ai?.mistral ||
    ai?.ollama;

  return (
    <div className="grid gap-6">
      <h1 className="font-display text-3xl tracking-tight">SETTINGS</h1>

      {/* Provider Status Summary */}
      <section className="grid gap-3 rounded-xl border border-border bg-card p-5 text-sm">
        <h2 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
          System Overview
        </h2>
        <p>
          Writing AI:{" "}
          <b>{ai ? (configuredWriting ? "Configured" : "Not configured") : "Checking…"}</b>
          {ai && configuredWriting && (
            <span className="text-muted-foreground">
              {` (${[
                ai.groq && "Groq",
                ai.gemini && "Gemini",
                ai.openrouter && "OpenRouter",
                ai.openai && "OpenAI",
                ai.deepseek && "DeepSeek",
                ai.mistral && "Mistral",
                ai.ollama && "Ollama",
              ]
                .filter(Boolean)
                .join(", ")})`}
            </span>
          )}
        </p>
        <p>
          Paid AI fallback: <b>{ai ? (ai.paidFallback ? "Enabled" : "Disabled") : "Checking…"}</b>
          {ai?.paidFallback && (
            <span className="text-muted-foreground">
              {" "}
              — OpenAI may be used and can incur charges.
            </span>
          )}
        </p>
        <p>
          Image generation:{" "}
          <b>
            {ai
              ? ai.openrouterImagesConfigured
                ? "OpenRouter configured"
                : "Not configured"
              : "Checking…"}
          </b>
        </p>
        <p>
          Voiceover:{" "}
          <b>
            {ai
              ? ai.openrouterVoiceConfigured
                ? "OpenRouter configured"
                : "Not configured"
              : "Checking…"}
          </b>
        </p>

        <label className="grid gap-1 pt-2">
          <span className="text-xs text-muted-foreground">Default aspect ratio</span>
          <select
            value={typeof prefs["aspect_ratio"] === "string" ? prefs["aspect_ratio"] : "16:9"}
            onChange={(e) => setPrefs({ ...prefs, aspect_ratio: e.target.value })}
            className="rounded-md border border-border bg-background p-2 text-xs"
          >
            <option>16:9</option>
            <option>9:16</option>
          </select>
        </label>
        <button
          type="button"
          onClick={async () => {
            try {
              await handleSavePrefs(prefs);
              setMsg("Settings saved successfully.");
              setTimeout(() => setMsg(""), 2500);
            } catch (e) {
              setMsg(e instanceof Error ? e.message : "Could not save.");
            }
          }}
          className="w-fit rounded-md border border-border px-3 py-2 text-xs font-semibold hover:bg-accent"
        >
          Save defaults
        </button>
        {msg && <p className="text-xs text-emerald-400 font-semibold">{msg}</p>}
      </section>

      {/* Custom AI Models & API Keys Management */}
      <CustomAiKeysSection prefs={prefs} onSavePrefs={handleSavePrefs} />

      <YoutubeConnectionSection />

      {/* AI Usage Log */}
      <section className="rounded-xl border border-border bg-card p-5">
        <h2 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
          AI usage
        </h2>
        <p className="mt-2 text-sm">
          {usage?.length ?? 0} recorded AI calls. Pricing is not estimated here.
        </p>
        <ul className="mt-3 grid gap-1 text-sm text-muted-foreground">
          {[...counts].map(([k, v]) => (
            <li key={k}>
              {k.replace("_", " ")}: {v}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
