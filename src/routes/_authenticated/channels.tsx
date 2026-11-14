import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Loader2 } from "lucide-react";
import {
  createChannel,
  createStarterWorkspace,
  addLegacyTimeForGrowthChannel,
  getWorkspace,
  updateChannel,
  updateCharacter,
} from "@/lib/studio.functions";

export const Route = createFileRoute("/_authenticated/channels")({
  head: () => ({
    meta: [
      { title: "Channels & DNA — Time For Growth Studio" },
      { name: "description", content: "Channel DNA, visual style and recurring characters for every channel." },
      { property: "og:title", content: "Channels & DNA" },
      { property: "og:description", content: "Keep every channel's identity consistent." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Channels,
});

function Channels() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["workspace"], queryFn: () => getWorkspace() });
  const saveChannel = useServerFn(updateChannel);
  const addChannel = useServerFn(createChannel);
  const setUpStarter = useServerFn(createStarterWorkspace);
  const addLegacyChannel = useServerFn(addLegacyTimeForGrowthChannel);
  const saveCharacter = useServerFn(updateCharacter);
  const [name, setName] = useState("");
  const [niche, setNiche] = useState("");
  const [msg, setMsg] = useState("");

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setMsg("");
    try {
      await fn();
      setMsg(ok);
      await qc.invalidateQueries({ queryKey: ["workspace"] });
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "That did not save.");
    }
  };

  if (isLoading) return <Loader2 className="h-4 w-4 animate-spin" />;

  return (
    <div className="grid gap-5">
      <h1 className="font-display text-3xl tracking-tight">CHANNELS & DNA</h1>
      {msg && <p className="text-xs text-muted-foreground">{msg}</p>}

      {(!(data?.channels.length ?? 0) || !(data?.characters.length ?? 0)) && (
        <section className="flex flex-wrap items-center justify-between gap-3 border-y border-border py-4">
          <p className="max-w-xl text-sm text-muted-foreground">
            Start with a ready-made Time For Growth channel and character, then customize their DNA.
          </p>
          <button
            type="button"
            onClick={async () => {
              setMsg("");
              try {
                const result = await setUpStarter();
                setMsg(
                  result.channelCreated || result.characterCreated
                    ? "Starter setup complete."
                    : "Starter channel and character already exist.",
                );
                await qc.invalidateQueries({ queryKey: ["workspace"] });
              } catch (e) {
                setMsg(e instanceof Error ? e.message : "Starter setup failed.");
              }
            }}
            className="rounded-md bg-foreground px-4 py-2 text-sm font-semibold text-background"
          >
            Set up starter channel and character
          </button>
        </section>
      )}

      {!(data?.channels ?? []).some((channel) => channel.name === "Time For Growth") && (
        <section className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
          <p className="max-w-xl text-sm text-muted-foreground">
            Add the original Time For Growth channel DNA and its JAY character from the previous version.
          </p>
          <button
            type="button"
            onClick={async () => {
              setMsg("");
              try {
                const result = await addLegacyChannel();
                setMsg(result.created ? "Legacy channel and JAY character added." : "Legacy channel already exists.");
                await qc.invalidateQueries({ queryKey: ["workspace"] });
              } catch (e) {
                setMsg(e instanceof Error ? e.message : "Could not add the legacy channel.");
              }
            }}
            className="rounded-md border border-border px-4 py-2 text-sm font-semibold hover:bg-accent"
          >
            Add legacy channel + JAY
          </button>
        </section>
      )}

      {(data?.channels ?? []).map((c) => (
        <ChannelCard
          key={c.id}
          channel={c}
          onSave={(patch) => run(() => saveChannel({ data: { id: c.id, ...patch } }), "Channel saved.")}
        />
      ))}

      <section className="rounded-xl border border-border bg-card p-5">
        <h2 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Add a channel</h2>
        <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Channel name" className="rounded-md border border-border bg-background p-3 text-sm" />
          <input value={niche} onChange={(e) => setNiche(e.target.value)} placeholder="Niche (e.g. finance)" className="rounded-md border border-border bg-background p-3 text-sm" />
          <button
            type="button"
            disabled={!name || !niche}
            onClick={() => run(() => addChannel({ data: { name, niche } }), "Channel added.")}
            className="rounded-md bg-foreground px-4 py-2 text-sm font-semibold text-background disabled:opacity-50"
          >
            Add
          </button>
        </div>
      </section>

      <h2 className="mt-4 font-display text-2xl tracking-tight">CHARACTERS</h2>
      {(data?.characters ?? []).map((ch) => (
        <CharacterCard
          key={ch.id}
          character={ch}
          onSave={(patch) => run(() => saveCharacter({ data: { id: ch.id, ...patch } }), "Character saved.")}
        />
      ))}
    </div>
  );
}

function ChannelCard({ channel, onSave }: { channel: any; onSave: (p: any) => void }) {
  const [description, setDescription] = useState(channel.description ?? "");
  const [niche, setNiche] = useState(channel.niche ?? "");
  const [dna, setDna] = useState(JSON.stringify(channel.dna ?? {}, null, 2));
  const [err, setErr] = useState("");
  return (
    <section className="rounded-xl border border-border bg-card p-5">
      <h2 className="font-display text-xl tracking-tight">{channel.name}</h2>
      <input value={niche} onChange={(e) => setNiche(e.target.value)} placeholder="Niche" className="mt-3 w-full rounded-md border border-border bg-background p-3 text-sm" />
      <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} placeholder="Description" className="mt-2 w-full rounded-md border border-border bg-background p-3 text-sm" />
      <p className="mt-3 text-xs font-semibold uppercase tracking-widest text-muted-foreground">Channel DNA</p>
      <textarea value={dna} onChange={(e) => setDna(e.target.value)} rows={12} className="mt-2 w-full rounded-md border border-border bg-background p-3 font-mono text-xs" />
      {err && <p className="text-xs text-destructive">{err}</p>}
      <button
        type="button"
        onClick={() => {
          try {
            setErr("");
            onSave({ niche, description, dna: JSON.parse(dna) });
          } catch {
            setErr("The DNA has a formatting mistake — check commas and quotes.");
          }
        }}
        className="mt-3 rounded-md border border-border px-3 py-2 text-xs font-semibold hover:bg-accent"
      >
        Save channel
      </button>
    </section>
  );
}

function CharacterCard({ character, onSave }: { character: any; onSave: (p: any) => void }) {
  const [canonical, setCanonical] = useState(character.canonical_prompt ?? "");
  const [negative, setNegative] = useState(character.negative_prompt ?? "");
  return (
    <section className="rounded-xl border border-border bg-card p-5">
      <h3 className="font-display text-xl tracking-tight">{character.name}</h3>
      <p className="mt-3 text-xs font-semibold uppercase tracking-widest text-muted-foreground">Canonical look</p>
      <textarea value={canonical} onChange={(e) => setCanonical(e.target.value)} rows={5} className="mt-2 w-full rounded-md border border-border bg-background p-3 text-sm" />
      <p className="mt-3 text-xs font-semibold uppercase tracking-widest text-muted-foreground">Never show</p>
      <textarea value={negative} onChange={(e) => setNegative(e.target.value)} rows={3} className="mt-2 w-full rounded-md border border-border bg-background p-3 text-sm" />
      <button type="button" onClick={() => onSave({ canonical_prompt: canonical, negative_prompt: negative })} className="mt-3 rounded-md border border-border px-3 py-2 text-xs font-semibold hover:bg-accent">
        Save character
      </button>
    </section>
  );
}
