import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  getChannelStrategyProfiles,
  saveChannelStrategyProfile,
} from "@/lib/growth/strategy.functions";

type StrategyProfile = {
  audience: string;
  shortsPerMission: number;
  contentPillars: string[];
  tone: string;
  storytellingStyle: string;
  preferredFormats: string[];
  visualIdentity: string;
  thumbnailRules: string;
  publishingCadence: string;
  prohibitedTopics: string[];
  monetizationRiskSettings: {
    riskTolerance: "low" | "balanced";
    requireSensitiveTopicReview: boolean;
  };
  approvalPolicy: {
    research: "required";
    rights: "required";
    quality: "required";
    publishing: "manual";
  };
};

const EMPTY_PROFILE: StrategyProfile = {
  audience: "",
  shortsPerMission: 3,
  contentPillars: [],
  tone: "",
  storytellingStyle: "",
  preferredFormats: [],
  visualIdentity: "",
  thumbnailRules: "",
  publishingCadence: "",
  prohibitedTopics: [],
  monetizationRiskSettings: {
    riskTolerance: "low",
    requireSensitiveTopicReview: true,
  },
  approvalPolicy: {
    research: "required",
    rights: "required",
    quality: "required",
    publishing: "manual",
  },
};

function splitList(value: string) {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

export function ChannelStrategyPanel({ channelId }: { channelId: string }) {
  const queryClient = useQueryClient();
  const getProfiles = useServerFn(getChannelStrategyProfiles);
  const saveProfile = useServerFn(saveChannelStrategyProfile);
  const [profile, setProfile] = useState<StrategyProfile>(EMPTY_PROFILE);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [saving, setSaving] = useState(false);
  const profilesQuery = useQuery({
    queryKey: ["channel-strategy-profiles", channelId],
    queryFn: () => getProfiles({ data: { channelId } }),
  });
  const latest = profilesQuery.data?.[0];
  const latestProfile = latest?.profile;

  useEffect(() => {
    if (latestProfile && typeof latestProfile === "object" && !Array.isArray(latestProfile)) {
      setProfile({ ...EMPTY_PROFILE, ...(latestProfile as Partial<StrategyProfile>) });
    }
  }, [latest?.id, latestProfile]);

  const update = <K extends keyof StrategyProfile>(key: K, value: StrategyProfile[K]) => {
    setProfile((current) => ({ ...current, [key]: value }));
  };

  const submit = async () => {
    setSaving(true);
    setError("");
    setSaved("");
    try {
      const result = await saveProfile({ data: { channelId, profile } });
      setSaved(`Saved immutable version ${result.version}.`);
      await queryClient.invalidateQueries({ queryKey: ["channel-strategy-profiles", channelId] });
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save channel strategy.");
    } finally {
      setSaving(false);
    }
  };

  const listInput = (
    label: string,
    key: "contentPillars" | "preferredFormats" | "prohibitedTopics",
  ) => (
    <label className="grid gap-1 text-xs">
      {label} <span className="font-normal text-muted-foreground">(comma-separated)</span>
      <input
        value={profile[key].join(", ")}
        onChange={(event) => update(key, splitList(event.target.value))}
        className="rounded-md border border-border bg-background px-2.5 py-1.5 text-sm"
      />
    </label>
  );

  return (
    <details className="mt-4 rounded-lg border border-border p-3">
      <summary className="cursor-pointer text-sm font-semibold">
        Versioned channel strategy
        {latest ? ` · v${latest.version}` : " · not configured"}
      </summary>
      <p className="mt-2 text-xs text-muted-foreground">
        Strategy is channel-specific; the production engine remains universal. Each save creates an
        immutable version. Research, rights, and quality approval remain required, and publishing
        stays manual.
      </p>
      {profilesQuery.isLoading ? (
        <p className="mt-3 text-xs text-muted-foreground">Loading strategy history…</p>
      ) : profilesQuery.error ? (
        <p className="mt-3 text-xs text-destructive">
          {profilesQuery.error instanceof Error
            ? profilesQuery.error.message
            : "Could not load strategy history."}
        </p>
      ) : (
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <label className="grid gap-1 text-xs">
            Audience
            <textarea
              value={profile.audience}
              onChange={(event) => update("audience", event.target.value)}
              className="rounded-md border border-border bg-background px-2.5 py-1.5 text-sm"
              rows={2}
            />
          </label>
          <label className="grid gap-1 text-xs">
            Short-form derivatives per mission (default 3)
            <input
              type="number"
              min={1}
              max={10}
              step={1}
              value={profile.shortsPerMission}
              onChange={(event) => update("shortsPerMission", event.target.valueAsNumber || 3)}
              className="rounded-md border border-border bg-background px-2.5 py-1.5 text-sm"
            />
          </label>
          {listInput("Content pillars", "contentPillars")}
          <label className="grid gap-1 text-xs">
            Tone
            <input
              value={profile.tone}
              onChange={(event) => update("tone", event.target.value)}
              className="rounded-md border border-border bg-background px-2.5 py-1.5 text-sm"
            />
          </label>
          <label className="grid gap-1 text-xs">
            Storytelling style
            <input
              value={profile.storytellingStyle}
              onChange={(event) => update("storytellingStyle", event.target.value)}
              className="rounded-md border border-border bg-background px-2.5 py-1.5 text-sm"
            />
          </label>
          {listInput("Preferred formats", "preferredFormats")}
          {listInput("Prohibited topics", "prohibitedTopics")}
          <label className="grid gap-1 text-xs">
            Visual identity
            <textarea
              value={profile.visualIdentity}
              onChange={(event) => update("visualIdentity", event.target.value)}
              className="rounded-md border border-border bg-background px-2.5 py-1.5 text-sm"
              rows={2}
            />
          </label>
          <label className="grid gap-1 text-xs">
            Thumbnail rules
            <textarea
              value={profile.thumbnailRules}
              onChange={(event) => update("thumbnailRules", event.target.value)}
              className="rounded-md border border-border bg-background px-2.5 py-1.5 text-sm"
              rows={2}
            />
          </label>
          <label className="grid gap-1 text-xs">
            Publishing cadence
            <input
              value={profile.publishingCadence}
              onChange={(event) => update("publishingCadence", event.target.value)}
              className="rounded-md border border-border bg-background px-2.5 py-1.5 text-sm"
            />
          </label>
          <label className="grid gap-1 text-xs">
            Monetization risk tolerance
            <select
              value={profile.monetizationRiskSettings.riskTolerance}
              onChange={(event) =>
                setProfile((current) => ({
                  ...current,
                  monetizationRiskSettings: {
                    ...current.monetizationRiskSettings,
                    riskTolerance: event.target.value as "low" | "balanced",
                  },
                }))
              }
              className="rounded-md border border-border bg-background px-2.5 py-1.5 text-sm"
            >
              <option value="low">Low</option>
              <option value="balanced">Balanced</option>
            </select>
          </label>
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={profile.monetizationRiskSettings.requireSensitiveTopicReview}
              onChange={(event) =>
                setProfile((current) => ({
                  ...current,
                  monetizationRiskSettings: {
                    ...current.monetizationRiskSettings,
                    requireSensitiveTopicReview: event.target.checked,
                  },
                }))
              }
            />
            Require human review for sensitive topics
          </label>
          <div className="flex items-center gap-2 md:col-span-2">
            <button
              type="button"
              onClick={() => void submit()}
              disabled={saving}
              className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-50"
            >
              {saving ? "Saving…" : "Save new version"}
            </button>
            {saved && <span className="text-xs text-muted-foreground">{saved}</span>}
            {error && <span className="text-xs text-destructive">{error}</span>}
          </div>
          {profilesQuery.data && profilesQuery.data.length > 1 && (
            <p className="text-xs text-muted-foreground md:col-span-2">
              {profilesQuery.data.length} immutable versions are available; latest is v
              {profilesQuery.data[0]?.version}.
            </p>
          )}
        </div>
      )}
    </details>
  );
}
