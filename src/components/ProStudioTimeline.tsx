import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  Captions,
  Copy,
  Download,
  Eye,
  EyeOff,
  Film,
  Layers,
  Loader2,
  Lock,
  Magnet,
  Maximize2,
  Music,
  Palette,
  Pause,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Scissors,
  Send,
  SkipBack,
  SkipForward,
  Sliders,
  Sparkles,
  Trash2,
  Type,
  Undo2,
  Unlock,
  Volume2,
  VolumeX,
  Wand2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  runStudioEditingCopilot,
  type CopilotAction,
} from "@/lib/studio-copilot.functions";
import { CINEMATIC_LOOKS } from "@/lib/cinematic-looks";

export type StudioSceneInput = {
  id: string;
  scene_number: number;
  narration?: string | null;
  duration_seconds?: number | null;
  image_url?: string | null;
  camera?: string | null;
  image_prompt?: string | null;
};

type CameraMotion = "zoom_in" | "zoom_out" | "pan_left" | "pan_right" | "static";
type TransitionType = "crossfade" | "fade" | "cut";
type CaptionStyle = "gold" | "box" | "plain";
type CaptionPosition = "bottom" | "center" | "top";
type CaptionSize = "sm" | "md" | "lg";

type EditableClip = {
  id: string;
  sourceSceneNumber: number;
  label: string;
  narration: string;
  duration: number;
  imageUrl: string | null;
  camera: CameraMotion;
  transition: TransitionType;
  motionGraphicText: string;
  captionText: string;
  volume: number;
};

type ColorGrade = {
  preset: string;
  brightness: number;
  contrast: number;
  saturation: number;
  warmth: number;
};

type TrackState = {
  videoVisible: boolean;
  videoLocked: boolean;
  mgVisible: boolean;
  captionsVisible: boolean;
  voMuted: boolean;
  voVolume: number;
  musicMuted: boolean;
  musicVolume: number;
  autoDuck: boolean;
};

type StudioProjectState = {
  clips: EditableClip[];
  aspect: "16:9" | "9:16";
  captionStyle: CaptionStyle;
  captionPosition: CaptionPosition;
  captionSize: CaptionSize;
  grade: ColorGrade;
  tracks: TrackState;
};

const COLOR_PRESETS: Array<{ name: string; grade: ColorGrade; tag?: string }> = [
  {
    name: "Standard",
    grade: { preset: "Standard", brightness: 100, contrast: 100, saturation: 100, warmth: 0 },
  },
  {
    name: "Minimal Crisp",
    grade: { preset: "Minimal Crisp", brightness: 104, contrast: 108, saturation: 94, warmth: -4 },
  },
  {
    name: "Warm Story",
    grade: { preset: "Warm Story", brightness: 102, contrast: 105, saturation: 112, warmth: 18 },
  },
  {
    name: "Survival Noir",
    grade: { preset: "Survival Noir", brightness: 92, contrast: 122, saturation: 68, warmth: -10 },
  },
  {
    name: "Retro TV",
    grade: { preset: "Retro TV", brightness: 98, contrast: 114, saturation: 125, warmth: 12 },
  },
  {
    name: "Vibrant Shorts",
    grade: { preset: "Vibrant Shorts", brightness: 106, contrast: 112, saturation: 128, warmth: 6 },
  },
  ...CINEMATIC_LOOKS.map((look) => ({
    name: look.name,
    grade: look.colorGrade,
    tag: look.bestFor,
  })),
];

function formatTimecode(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const frames = Math.floor((safe - Math.floor(safe)) * 30);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(frames).padStart(2, "0")}`;
}

function normalizeCamera(raw: string | null | undefined): CameraMotion {
  const s = (raw ?? "").toLowerCase();
  if (s.includes("out")) return "zoom_out";
  if (s.includes("left")) return "pan_left";
  if (s.includes("right")) return "pan_right";
  if (s.includes("static") || s.includes("hold")) return "static";
  return "zoom_in";
}

function buildInitialState(scenes: StudioSceneInput[], isShort: boolean): StudioProjectState {
  const sorted = [...scenes].sort((a, b) => a.scene_number - b.scene_number);
  const clips: EditableClip[] = sorted.map((sc) => {
    const narration = (sc.narration ?? "").trim();
    const shortCaption = narration
      ? narration.split(/(?<=[.!?])\s+/)[0]?.slice(0, 96) ?? narration.slice(0, 96)
      : `Scene ${sc.scene_number}`;
    return {
      id: sc.id,
      sourceSceneNumber: sc.scene_number,
      label: `Scene ${String(sc.scene_number).padStart(2, "0")}`,
      narration,
      duration: Math.max(1.5, Number(sc.duration_seconds) || 5),
      imageUrl: sc.image_url ?? null,
      camera: normalizeCamera(sc.camera),
      transition: "crossfade",
      motionGraphicText: "",
      captionText: shortCaption,
      volume: 100,
    };
  });

  return {
    clips,
    aspect: isShort ? "9:16" : "16:9",
    captionStyle: "gold",
    captionPosition: "bottom",
    captionSize: "md",
    grade: COLOR_PRESETS[0]!.grade,
    tracks: {
      videoVisible: true,
      videoLocked: false,
      mgVisible: true,
      captionsVisible: true,
      voMuted: false,
      voVolume: 100,
      musicMuted: false,
      musicVolume: 28,
      autoDuck: true,
    },
  };
}

function storageKey(projectId: string) {
  return `tfg-studio-timeline-v1:${projectId}`;
}

export function ProStudioTimeline({
  projectId,
  projectTitle,
  scenes,
  isShort,
  voiceoverUrl,
  onSwitchToRender,
}: {
  projectId: string;
  projectTitle: string;
  scenes: StudioSceneInput[];
  isShort: boolean;
  voiceoverUrl?: string | null;
  onSwitchToRender?: () => void;
}) {
  const [state, setState] = useState<StudioProjectState>(() => {
    if (typeof window !== "undefined") {
      try {
        const saved = localStorage.getItem(storageKey(projectId));
        if (saved) {
          const parsed = JSON.parse(saved) as StudioProjectState;
          if (Array.isArray(parsed.clips) && parsed.clips.length > 0) return parsed;
        }
      } catch {
        // Ignore corrupt local state
      }
    }
    return buildInitialState(scenes, isShort);
  });

  const [history, setHistory] = useState<StudioProjectState[]>([]);
  const [future, setFuture] = useState<StudioProjectState[]>([]);
  const [selectedClipId, setSelectedClipId] = useState<string>(state.clips[0]?.id ?? "");
  const [leftTab, setLeftTab] = useState<"scenes" | "audio" | "styles" | "text">("scenes");
  const [inspectorTab, setInspectorTab] = useState<
    "clip" | "color" | "captions" | "audio" | "copilot"
  >("copilot");
  const [playing, setPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [loop, setLoop] = useState(false);
  const [snap, setSnap] = useState(true);
  const [pxPerSecond, setPxPerSecond] = useState(32);
  const [playhead, setPlayhead] = useState(0);
  const [toast, setToast] = useState<string | null>(null);

  const runCopilot = useServerFn(runStudioEditingCopilot);
  const [chatInput, setChatInput] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [chatMessages, setChatMessages] = useState<
    Array<{ role: "user" | "assistant"; content: string; actionCount?: number }>
  >([
    {
      role: "assistant",
      content:
        'Hi! Tell me how to edit this video and I\'ll do it right on the timeline — e.g. "Switch to 9:16, apply Survival Noir look, set captions to gold center large, and duck music to 18%."',
    },
  ]);

  const rulerRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  // Sync project switch
  useEffect(() => {
    let next = buildInitialState(scenes, isShort);
    if (typeof window !== "undefined") {
      try {
        const saved = localStorage.getItem(storageKey(projectId));
        if (saved) {
          const parsed = JSON.parse(saved) as StudioProjectState;
          if (Array.isArray(parsed.clips) && parsed.clips.length > 0) next = parsed;
        }
      } catch {
        // Ignore
      }
    }
    setState(next);
    setSelectedClipId(next.clips[0]?.id ?? "");
    setPlayhead(0);
    setPlaying(false);
    setHistory([]);
    setFuture([]);
  }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-save edits locally
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      localStorage.setItem(storageKey(projectId), JSON.stringify(state));
    } catch {
      // Ignore quota errors
    }
  }, [projectId, state]);

  const flash = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2400);
  }, []);

  const commit = useCallback(
    (updater: (prev: StudioProjectState) => StudioProjectState) => {
      setState((prev) => {
        const next = updater(prev);
        setHistory((h) => [...h.slice(-24), prev]);
        setFuture([]);
        return next;
      });
    },
    [],
  );

  const handleUndo = useCallback(() => {
    setHistory((h) => {
      if (h.length === 0) return h;
      const previous = h[h.length - 1]!;
      setFuture((f) => [state, ...f.slice(0, 24)]);
      setState(previous);
      flash("Undid last change");
      return h.slice(0, -1);
    });
  }, [state, flash]);

  const handleRedo = useCallback(() => {
    setFuture((f) => {
      if (f.length === 0) return f;
      const next = f[0]!;
      setHistory((h) => [...h.slice(-24), state]);
      setState(next);
      flash("Redid change");
      return f.slice(1);
    });
  }, [state, flash]);

  // Compute clip timeline placements
  const timelineClips = useMemo(() => {
    let cursor = 0;
    return state.clips.map((clip, index) => {
      const start = cursor;
      const end = cursor + clip.duration;
      cursor = end;
      return { ...clip, index, start, end };
    });
  }, [state.clips]);

  const totalDuration = useMemo(
    () => timelineClips[timelineClips.length - 1]?.end ?? 0,
    [timelineClips],
  );

  const activeClip = useMemo(() => {
    return (
      timelineClips.find((c) => playhead >= c.start && playhead < c.end) ??
      timelineClips[timelineClips.length - 1] ??
      null
    );
  }, [timelineClips, playhead]);

  const selectedClip = useMemo(
    () => timelineClips.find((c) => c.id === selectedClipId) ?? activeClip ?? null,
    [timelineClips, selectedClipId, activeClip],
  );

  // Playback loop
  useEffect(() => {
    if (!playing || totalDuration <= 0) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = ((now - last) / 1000) * playbackRate;
      last = now;
      setPlayhead((prev) => {
        const next = prev + dt;
        if (next >= totalDuration) {
          if (loop) return 0;
          setPlaying(false);
          return totalDuration;
        }
        return next;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, totalDuration, playbackRate, loop]);

  // Keep optional audio preview synced
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !voiceoverUrl) return;
    audio.volume = state.tracks.voMuted ? 0 : Math.min(1, state.tracks.voVolume / 100);
    audio.playbackRate = playbackRate;
    if (playing) {
      if (Math.abs(audio.currentTime - playhead) > 0.35) {
        audio.currentTime = Math.min(audio.duration || playhead, playhead);
      }
      void audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  }, [playing, playbackRate, state.tracks.voMuted, state.tracks.voVolume, voiceoverUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  // Clip actions
  const updateSelectedClip = useCallback(
    (patch: Partial<EditableClip>) => {
      if (!selectedClip) return;
      commit((prev) => ({
        ...prev,
        clips: prev.clips.map((c) => (c.id === selectedClip.id ? { ...c, ...patch } : c)),
      }));
    },
    [selectedClip, commit],
  );

  const handleSplitAtPlayhead = useCallback(() => {
    const target = activeClip;
    if (!target) return;
    const offset = playhead - target.start;
    if (offset < 0.8 || target.duration - offset < 0.8) {
      flash("Move playhead at least 0.8s inside a clip to split.");
      return;
    }
    const leftDur = Number(offset.toFixed(1));
    const rightDur = Number((target.duration - leftDur).toFixed(1));
    const words = target.narration.split(/\s+/).filter(Boolean);
    const splitIdx = Math.max(1, Math.round(words.length * (leftDur / target.duration)));
    const newId = `${target.id}-split-${Date.now()}`;

    commit((prev) => {
      const idx = prev.clips.findIndex((c) => c.id === target.id);
      if (idx === -1) return prev;
      const a: EditableClip = {
        ...target,
        duration: leftDur,
        narration: words.slice(0, splitIdx).join(" "),
        captionText: words.slice(0, Math.min(splitIdx, 12)).join(" "),
      };
      const b: EditableClip = {
        ...target,
        id: newId,
        label: `${target.label} (B)`,
        duration: rightDur,
        narration: words.slice(splitIdx).join(" ") || target.narration,
        captionText: words.slice(splitIdx, splitIdx + 12).join(" ") || target.captionText,
      };
      const nextClips = [...prev.clips];
      nextClips.splice(idx, 1, a, b);
      return { ...prev, clips: nextClips };
    });
    setSelectedClipId(newId);
    flash(`Split ${target.label} at ${formatTimecode(playhead)}`);
  }, [activeClip, playhead, commit, flash]);

  const handleDuplicateClip = useCallback(() => {
    if (!selectedClip) return;
    const newId = `${selectedClip.id}-copy-${Date.now()}`;
    commit((prev) => {
      const idx = prev.clips.findIndex((c) => c.id === selectedClip.id);
      if (idx === -1) return prev;
      const copy: EditableClip = {
        ...selectedClip,
        id: newId,
        label: `${selectedClip.label} Copy`,
      };
      const nextClips = [...prev.clips];
      nextClips.splice(idx + 1, 0, copy);
      return { ...prev, clips: nextClips };
    });
    setSelectedClipId(newId);
    flash("Duplicated clip");
  }, [selectedClip, commit, flash]);

  const handleDeleteClip = useCallback(() => {
    if (!selectedClip || state.clips.length <= 1) {
      flash("Timeline must keep at least 1 clip.");
      return;
    }
    commit((prev) => ({
      ...prev,
      clips: prev.clips.filter((c) => c.id !== selectedClip.id),
    }));
    flash(`Removed ${selectedClip.label}`);
  }, [selectedClip, state.clips.length, commit, flash]);

  const handleMoveClip = useCallback(
    (dir: -1 | 1) => {
      if (!selectedClip) return;
      commit((prev) => {
        const idx = prev.clips.findIndex((c) => c.id === selectedClip.id);
        const targetIdx = idx + dir;
        if (idx === -1 || targetIdx < 0 || targetIdx >= prev.clips.length) return prev;
        const nextClips = [...prev.clips];
        const [item] = nextClips.splice(idx, 1);
        nextClips.splice(targetIdx, 0, item!);
        return { ...prev, clips: nextClips };
      });
    },
    [selectedClip, commit],
  );

  const handleExportJson = () => {
    const payload = {
      projectId,
      projectTitle,
      exportedAt: new Date().toISOString(),
      totalDurationSeconds: Number(totalDuration.toFixed(2)),
      ...state,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${projectTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-studio-timeline.json`;
    a.click();
    URL.revokeObjectURL(url);
    flash("Exported Studio timeline JSON");
  };

  const applyCopilotActions = useCallback(
    (actions: CopilotAction[]) => {
      if (!actions.length) return;
      let jumpTarget: number | null = null;
      let selectTarget: string | null = null;

      commit((prev) => {
        let next: StudioProjectState = {
          ...prev,
          clips: prev.clips.map((c) => ({ ...c })),
          grade: { ...prev.grade },
          tracks: { ...prev.tracks },
        };

        const resolveIdx = (a: CopilotAction) => {
          if (a.clipId) {
            const byId = next.clips.findIndex((c) => c.id === a.clipId);
            if (byId !== -1) return byId;
          }
          if (typeof a.sceneNumber === "number") {
            const byNum = next.clips.findIndex((c) => c.sourceSceneNumber === a.sceneNumber);
            if (byNum !== -1) return byNum;
          }
          return next.clips.findIndex((c) => c.id === selectedClipId);
        };

        for (const a of actions) {
          switch (a.type) {
            case "set_aspect":
              if (a.aspect) next.aspect = a.aspect;
              break;
            case "set_color_preset": {
              const found = COLOR_PRESETS.find((p) => p.name === a.preset);
              if (found) next.grade = { ...found.grade };
              break;
            }
            case "adjust_color":
              next.grade = {
                ...next.grade,
                preset: "Custom",
                ...(typeof a.brightness === "number" ? { brightness: a.brightness } : {}),
                ...(typeof a.contrast === "number" ? { contrast: a.contrast } : {}),
                ...(typeof a.saturation === "number" ? { saturation: a.saturation } : {}),
                ...(typeof a.warmth === "number" ? { warmth: a.warmth } : {}),
              };
              break;
            case "set_caption_style":
              if (a.captionStyle) next.captionStyle = a.captionStyle;
              break;
            case "set_caption_position":
              if (a.captionPosition) next.captionPosition = a.captionPosition;
              break;
            case "set_caption_size":
              if (a.captionSize) next.captionSize = a.captionSize;
              break;
            case "set_track_visibility":
              if (a.track === "video" && typeof a.visible === "boolean")
                next.tracks.videoVisible = a.visible;
              if (a.track === "motion" && typeof a.visible === "boolean")
                next.tracks.mgVisible = a.visible;
              if (a.track === "captions" && typeof a.visible === "boolean")
                next.tracks.captionsVisible = a.visible;
              if (a.track === "voice" && typeof a.visible === "boolean")
                next.tracks.voMuted = !a.visible;
              if (a.track === "music" && typeof a.visible === "boolean")
                next.tracks.musicMuted = !a.visible;
              break;
            case "update_audio":
              if (typeof a.voVolume === "number") next.tracks.voVolume = a.voVolume;
              if (typeof a.musicVolume === "number") next.tracks.musicVolume = a.musicVolume;
              if (typeof a.autoDuck === "boolean") next.tracks.autoDuck = a.autoDuck;
              if (typeof a.voMuted === "boolean") next.tracks.voMuted = a.voMuted;
              if (typeof a.musicMuted === "boolean") next.tracks.musicMuted = a.musicMuted;
              break;
            case "update_clip": {
              const idx = resolveIdx(a);
              if (idx !== -1) {
                const cur = next.clips[idx]!;
                next.clips[idx] = {
                  ...cur,
                  ...(typeof a.duration === "number" ? { duration: a.duration } : {}),
                  ...(a.camera ? { camera: a.camera } : {}),
                  ...(a.transition ? { transition: a.transition } : {}),
                  ...(typeof a.motionGraphicText === "string"
                    ? { motionGraphicText: a.motionGraphicText }
                    : {}),
                  ...(typeof a.captionText === "string" ? { captionText: a.captionText } : {}),
                };
                selectTarget = cur.id;
              }
              break;
            }
            case "update_all_clips":
              next.clips = next.clips.map((c) => ({
                ...c,
                ...(typeof a.duration === "number" ? { duration: a.duration } : {}),
                ...(a.camera ? { camera: a.camera } : {}),
                ...(a.transition ? { transition: a.transition } : {}),
              }));
              break;
            case "duplicate_clip": {
              const idx = resolveIdx(a);
              if (idx !== -1) {
                const src = next.clips[idx]!;
                const copyId = `${src.id}-ai-${Date.now()}-${Math.floor(Math.random() * 999)}`;
                next.clips.splice(idx + 1, 0, {
                  ...src,
                  id: copyId,
                  label: `${src.label} Copy`,
                });
                selectTarget = copyId;
              }
              break;
            }
            case "delete_clip": {
              const idx = resolveIdx(a);
              if (idx !== -1 && next.clips.length > 1) {
                next.clips.splice(idx, 1);
                selectTarget = next.clips[Math.min(idx, next.clips.length - 1)]?.id ?? null;
              }
              break;
            }
            case "move_clip": {
              const idx = resolveIdx(a);
              const delta = a.direction === "left" ? -1 : 1;
              const target = idx + delta;
              if (idx !== -1 && target >= 0 && target < next.clips.length) {
                const [item] = next.clips.splice(idx, 1);
                next.clips.splice(target, 0, item!);
                selectTarget = item!.id;
              }
              break;
            }
            case "jump_to_clip": {
              const idx = resolveIdx(a);
              if (idx !== -1) {
                let start = 0;
                for (let j = 0; j < idx; j++) start += next.clips[j]!.duration;
                jumpTarget = start;
                selectTarget = next.clips[idx]!.id;
              }
              break;
            }
            case "reset_timeline":
              next = buildInitialState(scenes, isShort);
              selectTarget = next.clips[0]?.id ?? null;
              jumpTarget = 0;
              break;
          }
        }
        return next;
      });

      if (selectTarget) setSelectedClipId(selectTarget);
      if (jumpTarget !== null) setPlayhead(jumpTarget);
    },
    [commit, selectedClipId, scenes, isShort],
  );

  const sendCopilotMessage = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text || chatBusy) return;
      setChatInput("");
      setChatMessages((prev) => [...prev, { role: "user", content: text }]);
      setChatBusy(true);
      try {
        const res = await runCopilot({
          data: {
            message: text,
            history: chatMessages.slice(-6).map((m) => ({
              role: m.role,
              content: m.content,
            })),
            state: {
              projectTitle,
              aspect: state.aspect,
              captionStyle: state.captionStyle,
              captionPosition: state.captionPosition,
              captionSize: state.captionSize,
              grade: state.grade,
              tracks: {
                videoVisible: state.tracks.videoVisible,
                mgVisible: state.tracks.mgVisible,
                captionsVisible: state.tracks.captionsVisible,
                voMuted: state.tracks.voMuted,
                voVolume: state.tracks.voVolume,
                musicMuted: state.tracks.musicMuted,
                musicVolume: state.tracks.musicVolume,
                autoDuck: state.tracks.autoDuck,
              },
              selectedClipId: selectedClip?.id ?? null,
              clips: state.clips.map((c) => ({
                id: c.id,
                sourceSceneNumber: c.sourceSceneNumber,
                label: c.label,
                narration: c.narration.slice(0, 240),
                duration: c.duration,
                camera: c.camera,
                transition: c.transition,
                motionGraphicText: c.motionGraphicText,
                captionText: c.captionText,
              })),
            },
          },
        });
        applyCopilotActions(res.actions);
        setChatMessages((prev) => [
          ...prev,
          { role: "assistant", content: res.reply, actionCount: res.actions.length },
        ]);
        if (res.actions.length > 0) {
          flash(`AI applied ${res.actions.length} edit${res.actions.length === 1 ? "" : "s"}`);
        }
      } catch (err) {
        setChatMessages((prev) => [
          ...prev,
          {
            role: "assistant",
            content:
              err instanceof Error
                ? `Could not run AI edit: ${err.message}`
                : "Could not reach your AI provider. Check Settings → AI Providers.",
          },
        ]);
      } finally {
        setChatBusy(false);
      }
    },
    [chatBusy, runCopilot, chatMessages, projectTitle, state, selectedClip, applyCopilotActions, flash],
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space") {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.key === "s" || e.key === "S") {
        if (!e.ctrlKey && !e.metaKey) {
          e.preventDefault();
          handleSplitAtPlayhead();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (selectedClip) {
          e.preventDefault();
          handleDeleteClip();
        }
      } else if (e.key === "ArrowLeft") {
        setPlayhead((p) => Math.max(0, p - 1));
      } else if (e.key === "ArrowRight") {
        setPlayhead((p) => Math.min(totalDuration, p + 1));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSplitAtPlayhead, handleUndo, handleRedo, handleDeleteClip, selectedClip, totalDuration]);

  // Scrub handler
  const scrubFromClientX = (clientX: number) => {
    const el = rulerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = Math.max(0, clientX - rect.left);
    let secs = x / pxPerSecond;
    if (snap) {
      for (const c of timelineClips) {
        if (Math.abs(secs - c.start) < 0.25) secs = c.start;
        if (Math.abs(secs - c.end) < 0.25) secs = c.end;
      }
    }
    setPlayhead(Math.max(0, Math.min(totalDuration, secs)));
  };

  // Compute CSS filter and motion transform for live preview monitor
  const previewFilter = `brightness(${state.grade.brightness}%) contrast(${state.grade.contrast}%) saturate(${state.grade.saturation}%) sepia(${Math.max(0, state.grade.warmth)}%) hue-rotate(${Math.min(0, state.grade.warmth) * 1.2}deg)`;
  const clipProgress = activeClip
    ? Math.max(0, Math.min(1, (playhead - activeClip.start) / Math.max(0.1, activeClip.duration)))
    : 0;
  const previewTransform = useMemo(() => {
    if (!activeClip) return "scale(1)";
    switch (activeClip.camera) {
      case "zoom_in":
        return `scale(${(1 + clipProgress * 0.1).toFixed(3)})`;
      case "zoom_out":
        return `scale(${(1.1 - clipProgress * 0.1).toFixed(3)})`;
      case "pan_left":
        return `scale(1.08) translateX(${(2 - clipProgress * 4).toFixed(2)}%)`;
      case "pan_right":
        return `scale(1.08) translateX(${(-2 + clipProgress * 4).toFixed(2)}%)`;
      default:
        return "scale(1)";
    }
  }, [activeClip, clipProgress]);

  const timelineWidth = Math.max(920, Math.ceil(totalDuration * pxPerSecond) + 120);
  const rulerTicks = useMemo(() => {
    const step = pxPerSecond >= 40 ? 2 : pxPerSecond >= 24 ? 5 : 10;
    const ticks: number[] = [];
    for (let t = 0; t <= Math.ceil(totalDuration) + step; t += step) ticks.push(t);
    return ticks;
  }, [totalDuration, pxPerSecond]);

  const waveformBars = useMemo(
    () =>
      Array.from({ length: 84 }, (_, i) => {
        const v = Math.abs(Math.sin(i * 0.65) * 0.6 + Math.cos(i * 1.9) * 0.35);
        return Math.max(18, Math.round(v * 92));
      }),
    [],
  );

  return (
    <div className="grid gap-3 rounded-2xl border border-zinc-800 bg-zinc-950 p-3 text-zinc-100 shadow-2xl">
      {voiceoverUrl && <audio ref={audioRef} src={voiceoverUrl} preload="metadata" />}

      {/* Top Studio Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800/90 bg-zinc-900/90 px-3.5 py-2.5">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
            <Film className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="truncate text-xs font-bold tracking-wide">{projectTitle}</p>
              <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-300">
                {state.aspect}
              </span>
              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                {state.clips.length} clips · {formatTimecode(totalDuration)}
              </span>
            </div>
            <p className="text-[10px] text-zinc-400">
              Non-Linear Studio Editor · Auto-saved locally · Space=Play, S=Split, Ctrl+Z=Undo
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {toast && (
            <span className="rounded-md bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300">
              {toast}
            </span>
          )}
          <button
            type="button"
            onClick={() => setInspectorTab("copilot")}
            className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/25"
          >
            <Bot className="h-3.5 w-3.5" /> AI Copilot
          </button>
          <button
            type="button"
            onClick={() =>
              commit((p) => ({ ...p, aspect: p.aspect === "16:9" ? "9:16" : "16:9" }))
            }
            className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-800/80 px-2.5 py-1.5 text-[11px] font-semibold hover:bg-zinc-700"
          >
            <Maximize2 className="h-3 w-3" /> {state.aspect}
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-800/80 px-2.5 py-1.5 text-[11px] font-semibold hover:bg-zinc-700"
          >
            <Download className="h-3 w-3" /> Timeline JSON
          </button>
          {onSwitchToRender && (
            <button
              type="button"
              onClick={onSwitchToRender}
              className="inline-flex items-center gap-1.5 rounded-md bg-amber-500 px-3 py-1.5 text-[11px] font-bold text-zinc-950 hover:bg-amber-400"
            >
              <Sparkles className="h-3.5 w-3.5" /> Render &amp; Export MP4
            </button>
          )}
        </div>
      </div>

      {/* Main 3-Pane Workspace: Asset Bin | Preview Monitor | Inspector */}
      <div className="grid gap-3 lg:grid-cols-[260px_minmax(0,1fr)_280px]">
        {/* LEFT: Media & Asset Bin */}
        <div className="flex flex-col rounded-xl border border-zinc-800 bg-zinc-900/70 overflow-hidden">
          <div className="grid grid-cols-4 border-b border-zinc-800 bg-zinc-950/60 text-[10px] font-semibold">
            {(
              [
                ["scenes", "Scenes", Layers],
                ["audio", "Audio", Music],
                ["styles", "FX", Palette],
                ["text", "Text", Type],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setLeftTab(id)}
                className={`flex flex-col items-center gap-1 py-2 transition ${
                  leftTab === id
                    ? "border-b-2 border-amber-400 bg-zinc-900 text-amber-300"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>

          <div className="max-h-[340px] flex-1 overflow-y-auto p-2.5 space-y-2">
            {leftTab === "scenes" &&
              timelineClips.map((c) => {
                const isSel = selectedClip?.id === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setSelectedClipId(c.id);
                      setPlayhead(c.start);
                    }}
                    className={`flex w-full items-center gap-2 rounded-lg border p-1.5 text-left transition ${
                      isSel
                        ? "border-amber-400/70 bg-amber-500/10"
                        : "border-zinc-800 bg-zinc-950/60 hover:border-zinc-600"
                    }`}
                  >
                    {c.imageUrl ? (
                      <img
                        src={c.imageUrl}
                        alt=""
                        className="h-10 w-16 shrink-0 rounded object-cover"
                      />
                    ) : (
                      <div className="flex h-10 w-16 shrink-0 items-center justify-center rounded bg-zinc-800 text-[10px] text-zinc-400">
                        #{c.sourceSceneNumber}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[11px] font-semibold">{c.label}</p>
                      <p className="text-[10px] text-zinc-400">
                        {c.duration.toFixed(1)}s · {c.camera.replace("_", " ")}
                      </p>
                    </div>
                  </button>
                );
              })}

            {leftTab === "audio" && (
              <div className="space-y-2 text-[11px]">
                <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-3">
                  <p className="font-semibold text-zinc-200">Voiceover Track (A1)</p>
                  <p className="mt-1 text-zinc-400">
                    {voiceoverUrl
                      ? "Narration audio loaded and synced to timeline preview."
                      : "Synthesize Kokoro-82M or Edge-TTS in Render & Export MP4."}
                  </p>
                </div>
                <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-3">
                  <p className="font-semibold text-zinc-200">Background Bed (A2)</p>
                  <p className="mt-1 text-zinc-400">
                    Auto-ducking is {state.tracks.autoDuck ? "ON" : "OFF"} at {state.tracks.musicVolume}% volume.
                  </p>
                </div>
              </div>
            )}

            {leftTab === "styles" && (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-1.5">
                  {COLOR_PRESETS.filter((p) => !p.tag).map((p) => (
                    <button
                      key={p.name}
                      type="button"
                      onClick={() => {
                        commit((prev) => ({ ...prev, grade: p.grade }));
                        flash(`Applied look: ${p.name}`);
                      }}
                      className={`rounded-lg border p-2 text-left text-[10px] font-semibold transition ${
                        state.grade.preset === p.name
                          ? "border-amber-400 bg-amber-500/15 text-amber-200"
                          : "border-zinc-800 bg-zinc-950/70 text-zinc-300 hover:border-zinc-600"
                      }`}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
                <p className="pt-1 text-[9px] font-semibold uppercase tracking-wider text-amber-400">
                  Cinematic Film Looks
                </p>
                <div className="grid gap-1.5">
                  {COLOR_PRESETS.filter((p) => Boolean(p.tag)).map((p) => (
                    <button
                      key={p.name}
                      type="button"
                      onClick={() => {
                        commit((prev) => ({ ...prev, grade: p.grade }));
                        flash(`Applied Cinematic look: ${p.name}`);
                      }}
                      className={`rounded-lg border p-2 text-left transition ${
                        state.grade.preset === p.name
                          ? "border-amber-400 bg-amber-500/15 text-amber-100"
                          : "border-zinc-800 bg-zinc-950/70 text-zinc-300 hover:border-zinc-600"
                      }`}
                    >
                      <p className="text-[10px] font-semibold">{p.name}</p>
                      <p className="text-[9px] text-zinc-400">{p.tag}</p>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {leftTab === "text" && (
              <div className="space-y-2 text-[11px]">
                <p className="text-zinc-400">Add a quick Skia motion-graphic callout card to the selected clip:</p>
                {["Key Insight", "Step 01", "Pro Tip", "Watch Closely", "Summary"].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      updateSelectedClip({ motionGraphicText: preset });
                      flash(`Added "${preset}" card`);
                    }}
                    className="flex w-full items-center justify-between rounded-lg border border-zinc-800 bg-zinc-950/70 px-2.5 py-2 hover:border-amber-400/60"
                  >
                    <span>{preset}</span>
                    <Plus className="h-3 w-3 text-amber-400" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* CENTER: Preview Monitor + Transport */}
        <div className="flex flex-col rounded-xl border border-zinc-800 bg-zinc-900/70 p-3">
          <div className="flex flex-1 items-center justify-center rounded-lg bg-black p-3 min-h-[270px]">
            <div
              className={`relative overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950 shadow-2xl ${
                state.aspect === "9:16"
                  ? "aspect-[9/16] h-[300px]"
                  : "aspect-video w-full max-w-[540px]"
              }`}
            >
              {state.tracks.videoVisible && activeClip?.imageUrl ? (
                <img
                  src={activeClip.imageUrl}
                  alt={activeClip.label}
                  className="h-full w-full object-cover transition-transform duration-100 ease-linear"
                  style={{ filter: previewFilter, transform: previewTransform }}
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center text-zinc-500">
                  <Film className="h-8 w-8 opacity-40" />
                  <p className="mt-2 text-xs">
                    {activeClip ? activeClip.label : "No clip selected"}
                  </p>
                </div>
              )}

              {/* Live Motion Graphic Card Preview */}
              {state.tracks.mgVisible && activeClip?.motionGraphicText && (
                <div className="absolute left-3 top-3 flex items-center gap-2 rounded-lg border border-cyan-400/40 bg-slate-950/85 px-2.5 py-1.5 shadow-lg backdrop-blur-sm">
                  <span className="h-4 w-1 rounded-full bg-gradient-to-b from-cyan-400 to-blue-500" />
                  <span className="text-[11px] font-bold text-white">
                    {activeClip.motionGraphicText}
                  </span>
                </div>
              )}

              {/* Scene Badge */}
              {activeClip && (
                <span className="absolute right-3 top-3 rounded-full border border-zinc-600/60 bg-zinc-950/80 px-2 py-0.5 text-[10px] font-bold text-cyan-300">
                  {String(activeClip.sourceSceneNumber).padStart(2, "0")}
                </span>
              )}

              {/* Live Caption Preview */}
              {state.tracks.captionsVisible && activeClip?.captionText && (
                <div
                  className={`absolute inset-x-3 flex justify-center ${
                    state.captionPosition === "top"
                      ? "top-10"
                      : state.captionPosition === "center"
                        ? "top-1/2 -translate-y-1/2"
                        : "bottom-3"
                  }`}
                >
                  <div
                    className={`max-w-[90%] rounded-lg px-2.5 py-1 text-center font-bold leading-snug ${
                      state.captionSize === "sm"
                        ? "text-[10px]"
                        : state.captionSize === "lg"
                          ? "text-sm"
                          : "text-xs"
                    } ${
                      state.captionStyle === "gold"
                        ? "border border-yellow-400/60 bg-zinc-950/85 text-yellow-300 shadow-lg"
                        : state.captionStyle === "box"
                          ? "bg-zinc-950/80 text-white shadow-lg"
                          : "text-white drop-shadow-[0_2px_4px_rgba(0,0,0,0.95)]"
                    }`}
                  >
                    {activeClip.captionText}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Transport Bar */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-950/80 px-3 py-2">
            <div className="font-mono text-xs text-amber-300">
              {formatTimecode(playhead)}{" "}
              <span className="text-zinc-500">/ {formatTimecode(totalDuration)}</span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPlayhead(0)}
                className="rounded p-1.5 text-zinc-300 hover:bg-zinc-800"
                title="Jump to start"
              >
                <SkipBack className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (playhead >= totalDuration) setPlayhead(0);
                  setPlaying((p) => !p);
                }}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-amber-500 text-zinc-950 hover:bg-amber-400"
                title="Play / Pause (Space)"
              >
                {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 ml-0.5" />}
              </button>
              <button
                type="button"
                onClick={() => setPlayhead(totalDuration)}
                className="rounded p-1.5 text-zinc-300 hover:bg-zinc-800"
                title="Jump to end"
              >
                <SkipForward className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={() => setLoop((l) => !l)}
                className={`rounded px-2 py-1 font-semibold ${
                  loop ? "bg-amber-500/20 text-amber-300" : "text-zinc-400 hover:bg-zinc-800"
                }`}
              >
                Loop
              </button>
              <select
                value={playbackRate}
                onChange={(e) => setPlaybackRate(Number(e.target.value))}
                className="rounded border border-zinc-700 bg-zinc-900 px-1.5 py-1 text-[11px]"
              >
                <option value={0.5}>0.5×</option>
                <option value={1}>1×</option>
                <option value={1.25}>1.25×</option>
                <option value={1.5}>1.5×</option>
                <option value={2}>2×</option>
              </select>
            </div>
          </div>
        </div>

        {/* RIGHT: Properties Inspector + AI Copilot */}
        <div className="flex flex-col rounded-xl border border-zinc-800 bg-zinc-900/70 overflow-hidden">
          <div className="grid grid-cols-5 border-b border-zinc-800 bg-zinc-950/60 text-[10px] font-semibold">
            {(
              [
                ["copilot", "AI", Bot],
                ["clip", "Clip", Sliders],
                ["color", "Color", Palette],
                ["captions", "Text", Captions],
                ["audio", "Audio", Volume2],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setInspectorTab(id)}
                className={`flex flex-col items-center gap-1 py-2 transition ${
                  inspectorTab === id
                    ? "border-b-2 border-amber-400 bg-zinc-900 text-amber-300"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>

          <div className="max-h-[340px] flex-1 overflow-y-auto p-3 text-xs space-y-3">
            {inspectorTab === "clip" && selectedClip && (
              <>
                <div className="flex items-center justify-between">
                  <span className="font-bold">{selectedClip.label}</span>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => handleMoveClip(-1)}
                      className="rounded border border-zinc-700 p-1 hover:bg-zinc-800"
                      title="Move clip earlier"
                    >
                      <ArrowLeft className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMoveClip(1)}
                      className="rounded border border-zinc-700 p-1 hover:bg-zinc-800"
                      title="Move clip later"
                    >
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  </div>
                </div>
                <label className="grid gap-1">
                  <span className="text-[11px] text-zinc-400">
                    Duration: {selectedClip.duration.toFixed(1)}s
                  </span>
                  <input
                    type="range"
                    min={1.5}
                    max={25}
                    step={0.5}
                    value={selectedClip.duration}
                    onChange={(e) => updateSelectedClip({ duration: Number(e.target.value) })}
                    className="accent-amber-500"
                  />
                </label>
                <label className="grid gap-1">
                  <span className="text-[11px] text-zinc-400">Camera Motion</span>
                  <select
                    value={selectedClip.camera}
                    onChange={(e) =>
                      updateSelectedClip({ camera: e.target.value as CameraMotion })
                    }
                    className="rounded border border-zinc-700 bg-zinc-950 p-1.5 text-xs"
                  >
                    <option value="zoom_in">Slow Zoom In</option>
                    <option value="zoom_out">Slow Zoom Out</option>
                    <option value="pan_left">Pan Left</option>
                    <option value="pan_right">Pan Right</option>
                    <option value="static">Static Hold</option>
                  </select>
                </label>
                <label className="grid gap-1">
                  <span className="text-[11px] text-zinc-400">Transition</span>
                  <select
                    value={selectedClip.transition}
                    onChange={(e) =>
                      updateSelectedClip({ transition: e.target.value as TransitionType })
                    }
                    className="rounded border border-zinc-700 bg-zinc-950 p-1.5 text-xs"
                  >
                    <option value="crossfade">Crossfade</option>
                    <option value="fade">Fade to Black</option>
                    <option value="cut">Hard Cut</option>
                  </select>
                </label>
                <label className="grid gap-1">
                  <span className="text-[11px] text-zinc-400">Motion-Graphic Card</span>
                  <input
                    value={selectedClip.motionGraphicText}
                    onChange={(e) => updateSelectedClip({ motionGraphicText: e.target.value })}
                    placeholder="e.g. Key Takeaway"
                    className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-xs"
                  />
                </label>
              </>
            )}

            {inspectorTab === "color" && (
              <>
                <div className="flex items-center justify-between">
                  <span className="font-semibold">Color Grading</span>
                  <button
                    type="button"
                    onClick={() =>
                      commit((p) => ({ ...p, grade: COLOR_PRESETS[0]!.grade }))
                    }
                    className="text-[10px] text-amber-400 hover:underline"
                  >
                    Reset
                  </button>
                </div>
                {(
                  [
                    ["brightness", "Brightness", 60, 140],
                    ["contrast", "Contrast", 60, 150],
                    ["saturation", "Saturation", 0, 180],
                    ["warmth", "Temperature", -30, 45],
                  ] as const
                ).map(([key, label, min, max]) => (
                  <label key={key} className="grid gap-1">
                    <span className="flex justify-between text-[11px] text-zinc-400">
                      <span>{label}</span>
                      <span>{state.grade[key]}</span>
                    </span>
                    <input
                      type="range"
                      min={min}
                      max={max}
                      value={state.grade[key]}
                      onChange={(e) =>
                        commit((p) => ({
                          ...p,
                          grade: { ...p.grade, preset: "Custom", [key]: Number(e.target.value) },
                        }))
                      }
                      className="accent-amber-500"
                    />
                  </label>
                ))}
              </>
            )}

            {inspectorTab === "captions" && (
              <>
                <label className="grid gap-1">
                  <span className="text-[11px] text-zinc-400">Style</span>
                  <select
                    value={state.captionStyle}
                    onChange={(e) =>
                      commit((p) => ({ ...p, captionStyle: e.target.value as CaptionStyle }))
                    }
                    className="rounded border border-zinc-700 bg-zinc-950 p-1.5 text-xs"
                  >
                    <option value="gold">Gold Highlight Card</option>
                    <option value="box">Dark Pill Box</option>
                    <option value="plain">Bold Outlined</option>
                  </select>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="grid gap-1">
                    <span className="text-[11px] text-zinc-400">Position</span>
                    <select
                      value={state.captionPosition}
                      onChange={(e) =>
                        commit((p) => ({
                          ...p,
                          captionPosition: e.target.value as CaptionPosition,
                        }))
                      }
                      className="rounded border border-zinc-700 bg-zinc-950 p-1.5 text-xs"
                    >
                      <option value="bottom">Bottom</option>
                      <option value="center">Center</option>
                      <option value="top">Top</option>
                    </select>
                  </label>
                  <label className="grid gap-1">
                    <span className="text-[11px] text-zinc-400">Size</span>
                    <select
                      value={state.captionSize}
                      onChange={(e) =>
                        commit((p) => ({ ...p, captionSize: e.target.value as CaptionSize }))
                      }
                      className="rounded border border-zinc-700 bg-zinc-950 p-1.5 text-xs"
                    >
                      <option value="sm">Small</option>
                      <option value="md">Medium</option>
                      <option value="lg">Large</option>
                    </select>
                  </label>
                </div>
                {selectedClip && (
                  <label className="grid gap-1">
                    <span className="text-[11px] text-zinc-400">Active Clip Caption</span>
                    <textarea
                      rows={3}
                      value={selectedClip.captionText}
                      onChange={(e) => updateSelectedClip({ captionText: e.target.value })}
                      className="rounded border border-zinc-700 bg-zinc-950 p-2 text-xs"
                    />
                  </label>
                )}
              </>
            )}

            {inspectorTab === "audio" && (
              <>
                <label className="grid gap-1">
                  <span className="flex justify-between text-[11px] text-zinc-400">
                    <span>Voiceover (A1)</span>
                    <span>{state.tracks.voVolume}%</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={120}
                    value={state.tracks.voVolume}
                    onChange={(e) =>
                      commit((p) => ({
                        ...p,
                        tracks: { ...p.tracks, voVolume: Number(e.target.value) },
                      }))
                    }
                    className="accent-emerald-500"
                  />
                </label>
                <label className="grid gap-1">
                  <span className="flex justify-between text-[11px] text-zinc-400">
                    <span>Music Bed (A2)</span>
                    <span>{state.tracks.musicVolume}%</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={state.tracks.musicVolume}
                    onChange={(e) =>
                      commit((p) => ({
                        ...p,
                        tracks: { ...p.tracks, musicVolume: Number(e.target.value) },
                      }))
                    }
                    className="accent-purple-500"
                  />
                </label>
                <label className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-950/60 p-2.5">
                  <span className="text-[11px]">Auto-Duck Music Under Voice</span>
                  <input
                    type="checkbox"
                    checked={state.tracks.autoDuck}
                    onChange={(e) =>
                      commit((p) => ({
                        ...p,
                        tracks: { ...p.tracks, autoDuck: e.target.checked },
                      }))
                    }
                    className="accent-amber-500"
                  />
                </label>
              </>
            )}

            {inspectorTab === "copilot" && (
              <div className="flex h-[310px] flex-col gap-2">
                <div className="flex-1 space-y-2 overflow-y-auto pr-1">
                  {chatMessages.map((m, idx) => (
                    <div
                      key={idx}
                      className={`rounded-lg px-2.5 py-2 text-[11px] leading-relaxed ${
                        m.role === "user"
                          ? "ml-4 bg-amber-500/20 text-amber-100 border border-amber-500/30"
                          : "mr-2 bg-zinc-950/90 text-zinc-200 border border-zinc-800"
                      }`}
                    >
                      <p>{m.content}</p>
                      {typeof m.actionCount === "number" && m.actionCount > 0 && (
                        <p className="mt-1 text-[10px] font-semibold text-emerald-400">
                          Applied {m.actionCount} timeline edit{m.actionCount === 1 ? "" : "s"}
                        </p>
                      )}
                    </div>
                  ))}
                  {chatBusy && (
                    <div className="mr-2 flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950/90 px-2.5 py-2 text-[11px] text-zinc-400">
                      <Loader2 className="h-3 w-3 animate-spin text-emerald-400" /> Editing timeline…
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap gap-1">
                  {[
                    "Make 9:16 Short",
                    "Warm Story look",
                    "Gold center captions",
                    "Duck music to 18%",
                  ].map((quick) => (
                    <button
                      key={quick}
                      type="button"
                      disabled={chatBusy}
                      onClick={() => void sendCopilotMessage(quick)}
                      className="rounded border border-zinc-700 bg-zinc-950/70 px-1.5 py-0.5 text-[9px] text-zinc-300 hover:border-amber-400/60 hover:text-amber-200 disabled:opacity-40"
                    >
                      {quick}
                    </button>
                  ))}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void sendCopilotMessage(chatInput);
                  }}
                  className="flex items-center gap-1.5"
                >
                  <input
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    disabled={chatBusy}
                    placeholder="Ask AI to edit anything…"
                    className="min-w-0 flex-1 rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-[11px] text-zinc-100 outline-none focus:border-amber-400"
                  />
                  <button
                    type="submit"
                    disabled={chatBusy || !chatInput.trim()}
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-emerald-500 text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
                    title="Send edit instruction"
                  >
                    <Send className="h-3.5 w-3.5" />
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* BOTTOM: Multi-Track Timeline Toolbar + Tracks */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 overflow-hidden">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-950/80 px-3 py-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleSplitAtPlayhead}
              className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-800/80 px-2.5 py-1 font-semibold hover:bg-zinc-700"
              title="Split at playhead (S)"
            >
              <Scissors className="h-3.5 w-3.5" /> Split
            </button>
            <button
              type="button"
              onClick={handleDuplicateClip}
              className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-800/80 px-2.5 py-1 font-semibold hover:bg-zinc-700"
            >
              <Copy className="h-3.5 w-3.5" /> Duplicate
            </button>
            <button
              type="button"
              onClick={handleDeleteClip}
              className="inline-flex items-center gap-1 rounded border border-red-900/60 bg-red-950/50 px-2.5 py-1 font-semibold text-red-300 hover:bg-red-900/50"
            >
              <Trash2 className="h-3.5 w-3.5" /> Delete
            </button>
            <span className="mx-1 h-4 w-px bg-zinc-800" />
            <button
              type="button"
              disabled={history.length === 0}
              onClick={handleUndo}
              className="rounded border border-zinc-700 p-1 hover:bg-zinc-800 disabled:opacity-35"
              title="Undo (Ctrl+Z)"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={future.length === 0}
              onClick={handleRedo}
              className="rounded border border-zinc-700 p-1 hover:bg-zinc-800 disabled:opacity-35"
              title="Redo (Ctrl+Y)"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                const reset = buildInitialState(scenes, isShort);
                commit(() => reset);
                setSelectedClipId(reset.clips[0]?.id ?? "");
                setPlayhead(0);
                flash("Reset timeline to original scenes");
              }}
              className="inline-flex items-center gap-1 rounded border border-zinc-700 px-2 py-1 text-zinc-300 hover:bg-zinc-800"
            >
              <RotateCcw className="h-3 w-3" /> Reset
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSnap((s) => !s)}
              className={`inline-flex items-center gap-1 rounded border px-2 py-1 font-semibold ${
                snap
                  ? "border-amber-400/50 bg-amber-500/15 text-amber-300"
                  : "border-zinc-700 text-zinc-400"
              }`}
            >
              <Magnet className="h-3 w-3" /> Snap
            </button>
            <button
              type="button"
              onClick={() => setPxPerSecond((z) => Math.max(14, z - 8))}
              className="rounded border border-zinc-700 p-1 hover:bg-zinc-800"
              title="Zoom out"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setPxPerSecond((z) => Math.min(80, z + 8))}
              className="rounded border border-zinc-700 p-1 hover:bg-zinc-800"
              title="Zoom in"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Track Headers + Scrollable Lanes */}
        <div className="flex overflow-hidden">
          {/* Fixed Track Header Column */}
          <div className="w-36 shrink-0 border-r border-zinc-800 bg-zinc-950/80 text-[10px] font-semibold">
            <div className="h-7 border-b border-zinc-800 px-2.5 flex items-center text-zinc-500">
              TIMECODE
            </div>
            <div className="h-12 border-b border-zinc-800 px-2.5 flex items-center justify-between">
              <span className="text-sky-300">V1 · Scenes</span>
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() =>
                    commit((p) => ({
                      ...p,
                      tracks: { ...p.tracks, videoVisible: !p.tracks.videoVisible },
                    }))
                  }
                >
                  {state.tracks.videoVisible ? (
                    <Eye className="h-3 w-3 text-zinc-400" />
                  ) : (
                    <EyeOff className="h-3 w-3 text-red-400" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    commit((p) => ({
                      ...p,
                      tracks: { ...p.tracks, videoLocked: !p.tracks.videoLocked },
                    }))
                  }
                >
                  {state.tracks.videoLocked ? (
                    <Lock className="h-3 w-3 text-amber-400" />
                  ) : (
                    <Unlock className="h-3 w-3 text-zinc-500" />
                  )}
                </button>
              </div>
            </div>
            <div className="h-8 border-b border-zinc-800 px-2.5 flex items-center justify-between">
              <span className="text-cyan-300">T1 · Motion FX</span>
              <button
                type="button"
                onClick={() =>
                  commit((p) => ({
                    ...p,
                    tracks: { ...p.tracks, mgVisible: !p.tracks.mgVisible },
                  }))
                }
              >
                {state.tracks.mgVisible ? (
                  <Eye className="h-3 w-3 text-zinc-400" />
                ) : (
                  <EyeOff className="h-3 w-3 text-red-400" />
                )}
              </button>
            </div>
            <div className="h-8 border-b border-zinc-800 px-2.5 flex items-center justify-between">
              <span className="text-yellow-300">C1 · Captions</span>
              <button
                type="button"
                onClick={() =>
                  commit((p) => ({
                    ...p,
                    tracks: { ...p.tracks, captionsVisible: !p.tracks.captionsVisible },
                  }))
                }
              >
                {state.tracks.captionsVisible ? (
                  <Eye className="h-3 w-3 text-zinc-400" />
                ) : (
                  <EyeOff className="h-3 w-3 text-red-400" />
                )}
              </button>
            </div>
            <div className="h-9 border-b border-zinc-800 px-2.5 flex items-center justify-between">
              <span className="text-emerald-300">A1 · Voice</span>
              <button
                type="button"
                onClick={() =>
                  commit((p) => ({
                    ...p,
                    tracks: { ...p.tracks, voMuted: !p.tracks.voMuted },
                  }))
                }
              >
                {state.tracks.voMuted ? (
                  <VolumeX className="h-3 w-3 text-red-400" />
                ) : (
                  <Volume2 className="h-3 w-3 text-emerald-400" />
                )}
              </button>
            </div>
            <div className="h-9 px-2.5 flex items-center justify-between">
              <span className="text-purple-300">A2 · Music</span>
              <button
                type="button"
                onClick={() =>
                  commit((p) => ({
                    ...p,
                    tracks: { ...p.tracks, musicMuted: !p.tracks.musicMuted },
                  }))
                }
              >
                {state.tracks.musicMuted ? (
                  <VolumeX className="h-3 w-3 text-red-400" />
                ) : (
                  <Volume2 className="h-3 w-3 text-purple-400" />
                )}
              </button>
            </div>
          </div>

          {/* Scrollable Timeline Lanes */}
          <div className="relative flex-1 overflow-x-auto bg-zinc-950">
            <div className="relative" style={{ width: timelineWidth }}>
              {/* Ruler */}
              <div
                ref={rulerRef}
                onMouseDown={(e) => scrubFromClientX(e.clientX)}
                className="relative h-7 cursor-ew-resize select-none border-b border-zinc-800 bg-zinc-900/90"
              >
                {rulerTicks.map((t) => (
                  <div
                    key={t}
                    className="absolute top-0 flex h-full flex-col justify-between border-l border-zinc-700 pl-1 text-[9px] text-zinc-400"
                    style={{ left: t * pxPerSecond }}
                  >
                    <span>{formatTimecode(t).slice(0, 5)}</span>
                  </div>
                ))}
              </div>

              {/* V1 Video Track */}
              <div className="relative h-12 border-b border-zinc-800/80">
                {timelineClips.map((c) => {
                  const isSel = selectedClip?.id === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      disabled={state.tracks.videoLocked}
                      onClick={() => {
                        setSelectedClipId(c.id);
                        setPlayhead(c.start);
                      }}
                      className={`absolute top-1 bottom-1 flex items-center gap-1.5 overflow-hidden rounded-md border px-1.5 text-left transition ${
                        isSel
                          ? "border-amber-400 bg-sky-600/35 ring-1 ring-amber-400"
                          : "border-sky-500/40 bg-sky-900/40 hover:border-sky-400"
                      }`}
                      style={{
                        left: c.start * pxPerSecond + 1,
                        width: Math.max(24, c.duration * pxPerSecond - 2),
                      }}
                    >
                      {c.imageUrl && (
                        <img
                          src={c.imageUrl}
                          alt=""
                          className="h-7 w-10 shrink-0 rounded-sm object-cover"
                        />
                      )}
                      <div className="min-w-0 truncate text-[10px] font-semibold text-white">
                        {c.label}
                        <span className="ml-1 font-normal text-sky-200/80">
                          {c.duration.toFixed(1)}s
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* T1 Motion Graphic Track */}
              <div className="relative h-8 border-b border-zinc-800/80">
                {timelineClips.map(
                  (c) =>
                    c.motionGraphicText && (
                      <div
                        key={`mg-${c.id}`}
                        className="absolute top-1 bottom-1 flex items-center overflow-hidden rounded border border-cyan-400/50 bg-cyan-900/40 px-1.5 text-[9px] font-semibold text-cyan-200"
                        style={{
                          left: c.start * pxPerSecond + 1,
                          width: Math.max(20, Math.min(c.duration, 4.5) * pxPerSecond - 2),
                        }}
                      >
                        <Wand2 className="mr-1 h-2.5 w-2.5 shrink-0" />
                        <span className="truncate">{c.motionGraphicText}</span>
                      </div>
                    ),
                )}
              </div>

              {/* C1 Captions Track */}
              <div className="relative h-8 border-b border-zinc-800/80">
                {timelineClips.map(
                  (c) =>
                    c.captionText && (
                      <div
                        key={`cap-${c.id}`}
                        className="absolute top-1 bottom-1 flex items-center overflow-hidden rounded border border-yellow-500/40 bg-yellow-900/30 px-1.5 text-[9px] text-yellow-200"
                        style={{
                          left: c.start * pxPerSecond + 1,
                          width: Math.max(20, c.duration * pxPerSecond - 2),
                        }}
                      >
                        <span className="truncate">{c.captionText}</span>
                      </div>
                    ),
                )}
              </div>

              {/* A1 Voiceover Waveform Track */}
              <div className="relative h-9 border-b border-zinc-800/80">
                <div
                  className={`absolute top-1 bottom-1 flex items-center gap-[2px] overflow-hidden rounded border px-1 ${
                    state.tracks.voMuted
                      ? "border-zinc-700 bg-zinc-900/60 opacity-40"
                      : "border-emerald-500/40 bg-emerald-950/60"
                  }`}
                  style={{ left: 1, width: Math.max(40, totalDuration * pxPerSecond - 2) }}
                >
                  {waveformBars.map((h, i) => (
                    <span
                      key={i}
                      className="flex-1 rounded-full bg-emerald-400/70"
                      style={{ height: `${h}%` }}
                    />
                  ))}
                </div>
              </div>

              {/* A2 Music Bed Track */}
              <div className="relative h-9">
                <div
                  className={`absolute top-1 bottom-1 flex items-center overflow-hidden rounded border px-2 text-[9px] font-semibold ${
                    state.tracks.musicMuted
                      ? "border-zinc-700 bg-zinc-900/60 text-zinc-500 opacity-40"
                      : "border-purple-500/40 bg-gradient-to-r from-purple-950/70 via-purple-900/50 to-purple-950/20 text-purple-200"
                  }`}
                  style={{ left: 1, width: Math.max(40, totalDuration * pxPerSecond - 2) }}
                >
                  <Music className="mr-1.5 h-3 w-3 shrink-0" />
                  Background Music Bed ({state.tracks.musicVolume}%
                  {state.tracks.autoDuck ? " · Auto-Ducked" : ""})
                </div>
              </div>

              {/* Playhead Line */}
              <div
                className="pointer-events-none absolute top-0 bottom-0 z-20 w-[2px] bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)]"
                style={{ left: playhead * pxPerSecond }}
              >
                <div className=" -ml-[5px] h-3 w-3 rounded-b-sm bg-amber-400" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
