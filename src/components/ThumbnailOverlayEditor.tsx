import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Loader2, Type, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";

type OverlayTheme = "white_stroke" | "yellow_pop" | "red_banner" | "cyan_studio";
type OverlayPlacement = "left" | "top" | "center" | "bottom";
type OverlaySize = "md" | "lg" | "xl";

const THEMES: Record<
  OverlayTheme,
  { label: string; fill: string; stroke: string; badgeBg: string | null; badgeText: string }
> = {
  white_stroke: {
    label: "Crisp White",
    fill: "#FFFFFF",
    stroke: "#09090B",
    badgeBg: null,
    badgeText: "#FFFFFF",
  },
  yellow_pop: {
    label: "YouTube Yellow",
    fill: "#FACC15",
    stroke: "#09090B",
    badgeBg: null,
    badgeText: "#FACC15",
  },
  red_banner: {
    label: "Alert Badge",
    fill: "#FFFFFF",
    stroke: "#09090B",
    badgeBg: "#DC2626",
    badgeText: "#FFFFFF",
  },
  cyan_studio: {
    label: "Electric Cyan",
    fill: "#22D3EE",
    stroke: "#09090B",
    badgeBg: "#0F172A",
    badgeText: "#22D3EE",
  },
};

function wrapCanvasLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const explicitLines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const result: string[] = [];

  for (const rawLine of explicitLines) {
    const words = rawLine.split(/\s+/).filter(Boolean);
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth || !current) {
        current = candidate;
      } else {
        result.push(current);
        current = word;
      }
    }
    if (current) result.push(current);
  }
  return result.slice(0, 3);
}

export function ThumbnailOverlayEditor({
  projectId,
  thumbnailId,
  suggestedTexts,
  onSaved,
  onClose,
}: {
  projectId: string;
  thumbnailId: string;
  suggestedTexts: string[];
  onSaved: () => void;
  onClose: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const [loadingSource, setLoadingSource] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [text, setText] = useState(() => suggestedTexts[0] ?? "THE HIDDEN TRUTH");
  const [theme, setTheme] = useState<OverlayTheme>("yellow_pop");
  const [placement, setPlacement] = useState<OverlayPlacement>("left");
  const [size, setSize] = useState<OverlaySize>("lg");
  const [darkScrim, setDarkScrim] = useState(true);
  const [uppercase, setUppercase] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let objectUrl = "";

    const loadSourceImage = async () => {
      setLoadingSource(true);
      setLoadError(null);
      try {
        const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
        const token = sessionData.session?.access_token;
        if (sessionError || !token) {
          throw new Error("Sign in again to edit this thumbnail.");
        }
        const response = await fetch(
          `/api/save-thumbnail?projectId=${encodeURIComponent(projectId)}&thumbnailId=${encodeURIComponent(thumbnailId)}`,
          {
            headers: { Authorization: `Bearer ${token}` },
          },
        );
        if (!response.ok) {
          const payload = await response.json().catch(() => null);
          throw new Error(payload?.error || "Could not load thumbnail source.");
        }
        const blob = await response.blob();
        objectUrl = URL.createObjectURL(blob);
        const img = new Image();
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error("Could not decode thumbnail image."));
          img.src = objectUrl;
        });
        if (!active) return;
        imageRef.current = img;
        setLoadingSource(false);
      } catch (err) {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : "Could not load source image.");
        setLoadingSource(false);
      }
    };

    void loadSourceImage();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [projectId, thumbnailId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const img = imageRef.current;
    if (!canvas || !img || loadingSource) return;

    const width = 1280;
    const height = 720;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // Cover-crop onto standard 16:9 1280x720 YouTube canvas
    const srcRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
    const targetRatio = width / height;
    let drawW = width;
    let drawH = height;
    let drawX = 0;
    let drawY = 0;
    if (srcRatio > targetRatio) {
      drawW = height * srcRatio;
      drawX = (width - drawW) / 2;
    } else {
      drawH = width / srcRatio;
      drawY = (height - drawH) / 2;
    }
    ctx.drawImage(img, drawX, drawY, drawW, drawH);

    // Optional directional contrast scrim so headline pops on any background
    if (darkScrim) {
      let grad: CanvasGradient;
      if (placement === "left") {
        grad = ctx.createLinearGradient(0, 0, width * 0.68, 0);
        grad.addColorStop(0, "rgba(0,0,0,0.72)");
        grad.addColorStop(1, "rgba(0,0,0,0)");
      } else if (placement === "top") {
        grad = ctx.createLinearGradient(0, 0, 0, height * 0.55);
        grad.addColorStop(0, "rgba(0,0,0,0.72)");
        grad.addColorStop(1, "rgba(0,0,0,0)");
      } else if (placement === "bottom") {
        grad = ctx.createLinearGradient(0, height * 0.45, 0, height);
        grad.addColorStop(0, "rgba(0,0,0,0)");
        grad.addColorStop(1, "rgba(0,0,0,0.78)");
      } else {
        grad = ctx.createRadialGradient(width / 2, height / 2, 40, width / 2, height / 2, width * 0.55);
        grad.addColorStop(0, "rgba(0,0,0,0.62)");
        grad.addColorStop(1, "rgba(0,0,0,0.12)");
      }
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
    }

    const displayText = (uppercase ? text.toUpperCase() : text).trim();
    if (!displayText) return;

    const palette = THEMES[theme];
    const fontPx = size === "md" ? 76 : size === "xl" ? 112 : 92;
    const lineHeight = Math.round(fontPx * 1.12);
    ctx.font = `900 ${fontPx}px "Archivo Black", Impact, "Arial Black", sans-serif`;
    ctx.textBaseline = "top";
    const maxTextWidth = placement === "left" ? width * 0.52 : width * 0.84;
    const lines = wrapCanvasLines(ctx, displayText, maxTextWidth);
    const totalBlockHeight = lines.length * lineHeight;

    const marginX = 64;
    const marginY = 56;
    const startY =
      placement === "top"
        ? marginY
        : placement === "bottom"
          ? height - marginY - totalBlockHeight
          : Math.round((height - totalBlockHeight) / 2);

    ctx.textAlign = placement === "left" ? "left" : "center";
    const anchorX = placement === "left" ? marginX : Math.round(width / 2);

    lines.forEach((line, idx) => {
      const y = startY + idx * lineHeight;
      if (palette.badgeBg) {
        const metrics = ctx.measureText(line);
        const padX = 24;
        const padY = 10;
        const boxW = metrics.width + padX * 2;
        const boxX = placement === "left" ? anchorX - padX : anchorX - boxW / 2;
        ctx.fillStyle = palette.badgeBg;
        ctx.fillRect(boxX, y - padY / 2, boxW, fontPx + padY);
      }
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.75)";
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 6;
      ctx.lineJoin = "round";
      ctx.lineWidth = Math.max(8, Math.round(fontPx * 0.14));
      ctx.strokeStyle = palette.stroke;
      ctx.strokeText(line, anchorX, y);
      ctx.fillStyle = palette.badgeBg ? palette.badgeText : palette.fill;
      ctx.fillText(line, anchorX, y);
      ctx.restore();
    });
  }, [darkScrim, loadingSource, placement, size, text, theme, uppercase]);

  const handleSave = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setSaving(true);
    setSaveError(null);
    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (sessionError || !token) throw new Error("Sign in again before saving.");

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.92),
      );
      if (!blob) throw new Error("Could not encode thumbnail image.");

      const formData = new FormData();
      formData.append("projectId", projectId);
      formData.append("sourceThumbnailId", thumbnailId);
      formData.append("overlayText", text.trim());
      formData.append("file", blob, "thumbnail-overlay.jpg");

      const response = await fetch("/api/save-thumbnail", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || "Could not save composited thumbnail.");
      }
      onSaved();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Could not save thumbnail.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-4 rounded-xl border border-primary/40 bg-background p-4 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-primary">
          <Type className="h-4 w-4" /> Thumbnail Text Compositor (1280×720 YouTube Standard)
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {loadingSource ? (
        <p className="flex items-center gap-2 text-xs text-muted-foreground py-8 justify-center">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading thumbnail onto canvas...
        </p>
      ) : loadError ? (
        <p className="text-xs text-destructive">{loadError}</p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
          <div className="overflow-hidden rounded-lg border border-border bg-black">
            <canvas ref={canvasRef} className="w-full h-auto block" />
          </div>

          <div className="space-y-3 text-xs">
            <label className="grid gap-1">
              <span className="font-semibold text-muted-foreground">Headline Text</span>
              <textarea
                rows={2}
                maxLength={80}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="2-4 bold words (press Enter for 2nd line)"
                className="rounded-md border border-border bg-card p-2 text-xs"
              />
            </label>

            {suggestedTexts.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {suggestedTexts.slice(0, 4).map((candidate) => (
                  <button
                    key={candidate}
                    type="button"
                    onClick={() => setText(candidate.slice(0, 42))}
                    className="rounded-full border border-border bg-card px-2.5 py-1 text-[11px] hover:bg-accent truncate max-w-[220px]"
                    title={candidate}
                  >
                    {candidate}
                  </button>
                ))}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <label className="grid gap-1">
                <span className="font-semibold text-muted-foreground">Color Theme</span>
                <select
                  value={theme}
                  onChange={(e) => setTheme(e.target.value as OverlayTheme)}
                  className="rounded-md border border-border bg-card px-2 py-1.5 text-xs"
                >
                  {Object.entries(THEMES).map(([id, item]) => (
                    <option key={id} value={id}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="grid gap-1">
                <span className="font-semibold text-muted-foreground">Placement</span>
                <select
                  value={placement}
                  onChange={(e) => setPlacement(e.target.value as OverlayPlacement)}
                  className="rounded-md border border-border bg-card px-2 py-1.5 text-xs"
                >
                  <option value="left">Left Third</option>
                  <option value="top">Top Banner</option>
                  <option value="center">Center Impact</option>
                  <option value="bottom">Bottom Scrim</option>
                </select>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="grid gap-1">
                <span className="font-semibold text-muted-foreground">Font Size</span>
                <select
                  value={size}
                  onChange={(e) => setSize(e.target.value as OverlaySize)}
                  className="rounded-md border border-border bg-card px-2 py-1.5 text-xs"
                >
                  <option value="md">Medium</option>
                  <option value="lg">Large</option>
                  <option value="xl">Extra Bold</option>
                </select>
              </label>

              <div className="flex flex-col justify-end gap-1.5 pb-1">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={darkScrim}
                    onChange={(e) => setDarkScrim(e.target.checked)}
                    className="rounded border-border"
                  />
                  <span>Dark scrim</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={uppercase}
                    onChange={(e) => setUppercase(e.target.checked)}
                    className="rounded border-border"
                  />
                  <span>ALL CAPS</span>
                </label>
              </div>
            </div>

            {saveError && <p className="text-xs text-destructive">{saveError}</p>}

            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="w-full inline-flex items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              {saving ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving to Project...
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" /> Save Composited Thumbnail
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
