import { useState, useEffect, useRef } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import {
  Film,
  Upload,
  Music,
  CheckCircle2,
  AlertCircle,
  Video,
  Loader2,
  Download,
  RefreshCw,
  Check,
  Trash2,
  Play,
  Sliders,
  Sparkles,
  Plus,
  Youtube,
  X,
  Calendar,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { getBackgroundStatus, startBackgroundVoiceover } from "@/lib/background.functions";
import { OPENROUTER_VOICES } from "@/lib/openrouter-voices";
import { GEMINI_TTS_VOICES } from "@/lib/gemini-models";
import { EDGE_TTS_VOICES, type EdgeTtsVoiceId } from "@/lib/edge-tts-voices";
import { KOKORO_VOICES, type KokoroVoiceId } from "@/lib/kokoro-voices";
import { getAiProviderStatus, getProjectBundle } from "@/lib/studio.functions";
import { getYoutubeConnectionStatus } from "@/lib/youtube.functions";
import { ConcatEmbeddedEditor } from "@/components/ConcatEmbeddedEditor";

type Scene = {
  id: string;
  scene_number: number;
  narration?: string | null;
  duration_seconds?: number | null;
  image_url?: string | null;
  camera?: string | null;
  image_prompt?: string | null;
};

type VoiceChoice =
  | (typeof OPENROUTER_VOICES)[number]
  | (typeof GEMINI_TTS_VOICES)[number]
  | EdgeTtsVoiceId
  | KokoroVoiceId;

type RenderJob = {
  id: string;
  projectId: string;
  projectTitle: string;
  status:
    | "queued"
    | "preparing"
    | "rendering"
    | "mixing_audio"
    | "concatenating"
    | "validating"
    | "completed"
    | "failed"
    | "cancelled";
  progressPercent: number;
  stageMessage: string;
  currentScene?: number;
  totalScenes?: number;
  outputVideoPath?: string;
  renderManifestId?: string;
  error?: string;
  createdAt: string;
  finishedAt?: string;
  qualityReport?: {
    status: "PASS" | "WARN" | "FAIL";
    findings: string[];
    duration?: number;
    width?: number;
    height?: number;
    hasAudio?: boolean;
  };
};

type PublishReadiness = {
  available: boolean;
  blockers: Array<{ category: string; blocker_count: number; details: string }>;
  error: string | null;
};

export function RenderVideoTab({
  projectId,
  projectTitle,
  scenes,
  isShort,
  initialVoiceover,
  channelId,
  defaultMetadata,
  hasProjectThumbnail = false,
  publishReadiness: initialPublishReadiness,
}: {
  projectId: string;
  projectTitle: string;
  scenes: Scene[];
  isShort: boolean;
  initialVoiceover?: {
    audio_url?: string | null;
    voice?: string | null;
  } | null;
  channelId?: string | null;
  defaultMetadata?: {
    selected_title?: string | null;
    description?: string | null;
    tags?: string[] | null;
  } | null;
  hasProjectThumbnail?: boolean;
  publishReadiness?: PublishReadiness;
}) {
  const queueVoiceover = useServerFn(startBackgroundVoiceover);
  const readBackgroundStatus = useServerFn(getBackgroundStatus);
  const loadProjectBundle = useServerFn(getProjectBundle);
  const loadAiProviderStatus = useServerFn(getAiProviderStatus);
  const fetchYtStatus = useServerFn(getYoutubeConnectionStatus);
  const getRenderAuthHeaders = async () => {
    const { data, error } = await supabase.auth.getSession();
    if (error) throw new Error(`Could not verify the render session: ${error.message}`);
    const token = data.session?.access_token;
    return token ? { Authorization: `Bearer ${token}` } : null;
  };
  const { data: aiProviderStatus } = useQuery({
    queryKey: ["ai-provider-status"],
    queryFn: () => loadAiProviderStatus(),
    staleTime: 60_000,
  });
  const { data: ytStatus } = useQuery({
    queryKey: ["youtube-connection"],
    queryFn: () => fetchYtStatus(),
    staleTime: 60_000,
  });
  const voiceProvider = aiProviderStatus?.audioProvider === "gemini" ? "gemini" : "openrouter";
  const availableVoices = voiceProvider === "gemini" ? GEMINI_TTS_VOICES : OPENROUTER_VOICES;

  // Voiceover state
  const [voiceoverFile, setVoiceoverFile] = useState<File | null>(null);
  const [voiceoverUrl, setVoiceoverUrl] = useState<string | null>(null);
  const [voiceoverDuration, setVoiceoverDuration] = useState<number | null>(null);
  const [voiceChoice, setVoiceChoice] = useState<VoiceChoice>("edge-en-US-ChristopherNeural");
  const [isQueueingVoiceover, setIsQueueingVoiceover] = useState(false);
  const [isGeneratingVoiceover, setIsGeneratingVoiceover] = useState(false);
  const [voiceoverJobMessage, setVoiceoverJobMessage] = useState("");

  // Background music state
  const [musicFile, setMusicFile] = useState<File | null>(null);
  const [musicUrl, setMusicUrl] = useState<string | null>(null);
  const [isGeneratingMusic, setIsGeneratingMusic] = useState(false);
  const [musicMessage, setMusicMessage] = useState("");
  const [musicError, setMusicError] = useState(false);

  // Custom scene images uploaded by user (keyed by scene_number)
  const [customImages, setCustomImages] = useState<
    Record<number, { file: File; previewUrl: string }>
  >({});

  // Editable scenes list (initialized from props, can be added to or deleted)
  const [editableScenes, setEditableScenes] = useState<Scene[]>(() =>
    scenes && scenes.length > 0 ? scenes : [],
  );

  // Sync with scenes prop if it changes from empty to populated
  useEffect(() => {
    if (scenes && scenes.length > 0 && editableScenes.length === 0) {
      setEditableScenes(scenes);
    }
  }, [scenes, editableScenes.length]);

  // Per-scene camera motion, narration, and duration overrides
  const [sceneCameraMotions, setSceneCameraMotions] = useState<Record<number, string>>({});
  const [sceneNarrations, setSceneNarrations] = useState<Record<number, string>>({});
  const [sceneDurations, setSceneDurations] = useState<Record<number, string>>({});

  // Render settings
  const [aspectRatio, setAspectRatio] = useState<"16:9" | "9:16">(isShort ? "9:16" : "16:9");
  const [burnCaptions, setBurnCaptions] = useState(true);
  const [qualityPreset, setQualityPreset] = useState<"fast" | "medium">("fast");
  const [audioPolish, setAudioPolish] = useState(true);
  const [musicVolume, setMusicVolume] = useState(0.12);
  const [visualPolish, setVisualPolish] = useState(true);
  const [aiMotionGraphics, setAiMotionGraphics] = useState(false);
  const [kineticCaptions, setKineticCaptions] = useState(true);
  const [captionPosition, setCaptionPosition] = useState<"bottom" | "center" | "top">("bottom");
  const [captionStyle, setCaptionStyle] = useState<"box" | "outline" | "gold">("box");
  const [captionSize, setCaptionSize] = useState<"sm" | "md" | "lg">("md");
  const [autoSfx, setAutoSfx] = useState(false);
  const [visualFinish, setVisualFinish] = useState<
    "standard" | "minimal_crisp" | "warm_paper" | "retro_tv" | "survival_noir"
  >("standard");

  // Direct YouTube Publish state for completed renders
  const ytConnections = ytStatus?.connections ?? [];
  const defaultLinkedChannel =
    ytConnections.find((c) => channelId && c.linkedStudioChannelId === channelId)?.channelId ??
    ytConnections.find((c) => c.isActive)?.channelId ??
    ytConnections[0]?.channelId ??
    "";
  const [pubChannelId, setPubChannelId] = useState("");
  const [pubTitle, setPubTitle] = useState(() =>
    (defaultMetadata?.selected_title || projectTitle || "").slice(0, 100),
  );
  const [pubDesc, setPubDesc] = useState(() => (defaultMetadata?.description || "").slice(0, 5000));
  const [pubTagsText, setPubTagsText] = useState(() => (defaultMetadata?.tags ?? []).join(", "));
  const [pubPrivacy, setPubPrivacy] = useState<"private" | "unlisted" | "public">("private");
  const [pubScheduleAt, setPubScheduleAt] = useState("");
  const [pubAttachThumb, setPubAttachThumb] = useState(hasProjectThumbnail);
  const [pubSyntheticMedia, setPubSyntheticMedia] = useState<boolean | null>(null);
  const [isPublishingYt, setIsPublishingYt] = useState(false);
  const [publishReadiness, setPublishReadiness] = useState<PublishReadiness | undefined>(
    initialPublishReadiness,
  );
  useEffect(() => {
    setPublishReadiness(initialPublishReadiness);
  }, [initialPublishReadiness]);
  const publishBlockers = (publishReadiness?.blockers ?? []).filter(
    (blocker) => blocker.blocker_count > 0,
  );
  const [ytPublishResult, setYtPublishResult] = useState<{
    videoId: string;
    thumbnailAttached: boolean;
    scheduledFor?: string;
  } | null>(null);
  const [ytPublishError, setYtPublishError] = useState<string | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);

  useEffect(() => {
    if (!pubChannelId && defaultLinkedChannel) {
      setPubChannelId(defaultLinkedChannel);
    }
  }, [defaultLinkedChannel, pubChannelId]);

  // Job and rendering execution state
  const [activeJob, setActiveJob] = useState<RenderJob | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [recentJobs, setRecentJobs] = useState<RenderJob[]>([]);

  // Polling ref for cleanup
  const pollTimerRef = useRef<number | null>(null);
  const voiceoverPollInFlightRef = useRef(false);
  const voiceoverSelectionChangedRef = useRef(false);

  // Load recent jobs on mount
  useEffect(() => {
    void (async () => {
      try {
        const headers = await getRenderAuthHeaders();
        if (!headers) return;
        const res = await fetch(`/api/render-video?action=list&projectId=${projectId}`, {
          headers,
        });
        if (!res.ok) return;
        const data = await res.json();
        if (data.jobs && Array.isArray(data.jobs)) {
          setRecentJobs(data.jobs);
          const inProgress = data.jobs.find(
            (job: RenderJob) =>
              job.status !== "completed" && job.status !== "failed" && job.status !== "cancelled",
          );
          if (inProgress) {
            setActiveJob(inProgress);
          }
        }
      } catch {
        // Ignore background fetch error
      }
    })();
    return () => {
      if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
    };
  }, [projectId]);

  useEffect(() => {
    if (!initialVoiceover?.audio_url) return;

    let cancelled = false;
    void fetch(initialVoiceover.audio_url)
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load the saved voiceover.");
        const blob = await response.blob();
        if (blob.size > 50 * 1024 * 1024)
          throw new Error("The saved voiceover is too large to load.");
        return new File([blob], `${projectId}-voiceover.wav`, { type: blob.type || "audio/wav" });
      })
      .then((file) => {
        if (cancelled || voiceoverSelectionChangedRef.current) return;
        const url = URL.createObjectURL(file);
        setVoiceoverFile(file);
        setVoiceoverUrl(url);
        const audio = new Audio();
        audio.src = url;
        audio.onloadedmetadata = () => setVoiceoverDuration(audio.duration);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setSubmitError(
            error instanceof Error ? error.message : "Could not load the saved voiceover.",
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [initialVoiceover?.audio_url, projectId]);

  useEffect(() => {
    if (initialVoiceover?.voice) {
      setVoiceChoice(initialVoiceover.voice as VoiceChoice);
    }
  }, [initialVoiceover?.voice]);

  useEffect(() => {
    let cancelled = false;
    void readBackgroundStatus({ data: { projectId } })
      .then((status) => {
        if (cancelled) return;
        const task = status.pipeline["background_task"];
        const isVoiceoverTask =
          task !== null &&
          typeof task === "object" &&
          !Array.isArray(task) &&
          (task as Record<string, unknown>)["kind"] === "voiceover";
        if (isVoiceoverTask && status.status === "running") {
          setVoiceoverJobMessage(status.note || "Voiceover generation is queued.");
          setIsGeneratingVoiceover(true);
        } else if (isVoiceoverTask && status.status === "failed") {
          setSubmitError(status.error || "Voiceover generation failed.");
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setSubmitError(
            error instanceof Error ? error.message : "Could not check voiceover status.",
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, readBackgroundStatus]);

  useEffect(() => {
    if (!isGeneratingVoiceover) return;
    let cancelled = false;
    const poll = async () => {
      if (cancelled || voiceoverPollInFlightRef.current) return;
      voiceoverPollInFlightRef.current = true;
      try {
        const status = await readBackgroundStatus({ data: { projectId } });
        if (cancelled) return;
        setVoiceoverJobMessage(status.note || "Voiceover generation is running in the background.");
        if (status.status === "failed") {
          setSubmitError(status.error || "Voiceover generation failed.");
          setIsGeneratingVoiceover(false);
          return;
        }
        if (status.status === "done") {
          const bundle = await loadProjectBundle({ data: { id: projectId } });
          const audioUrl = bundle.voiceover?.audio_url;
          if (typeof audioUrl !== "string" || !audioUrl) {
            throw new Error("Voiceover generation completed, but the saved audio is unavailable.");
          }
          const response = await fetch(audioUrl);
          if (!response.ok) throw new Error("The generated voiceover could not be downloaded.");
          const blob = await response.blob();
          if (blob.size > 50 * 1024 * 1024)
            throw new Error("The generated voiceover is too large to load.");
          const file = new File([blob], `${projectId}-voiceover.wav`, {
            type: blob.type || "audio/wav",
          });
          if (cancelled) return;
          const url = URL.createObjectURL(file);
          if (voiceoverUrl) URL.revokeObjectURL(voiceoverUrl);
          setVoiceoverFile(file);
          setVoiceoverUrl(url);
          const audio = new Audio();
          audio.src = url;
          audio.onloadedmetadata = () => setVoiceoverDuration(audio.duration);
          setVoiceoverJobMessage("Voiceover is ready.");
          setIsGeneratingVoiceover(false);
        }
      } catch (error) {
        if (!cancelled) {
          setSubmitError(
            error instanceof Error ? error.message : "Could not check voiceover status.",
          );
        }
      } finally {
        voiceoverPollInFlightRef.current = false;
      }
    };
    const timer = window.setInterval(() => void poll(), 2500);
    void poll();
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [isGeneratingVoiceover, projectId, readBackgroundStatus, loadProjectBundle, voiceoverUrl]);

  useEffect(
    () => () => {
      if (voiceoverUrl) URL.revokeObjectURL(voiceoverUrl);
    },
    [voiceoverUrl],
  );

  useEffect(
    () => () => {
      if (musicUrl) URL.revokeObjectURL(musicUrl);
    },
    [musicUrl],
  );

  const fetchRecentJobs = async () => {
    try {
      const headers = await getRenderAuthHeaders();
      if (!headers) return;
      const res = await fetch(`/api/render-video?action=list&projectId=${projectId}`, { headers });
      if (res.ok) {
        const data = await res.json();
        if (data.jobs && Array.isArray(data.jobs)) {
          setRecentJobs(data.jobs);
          // If a job is currently in progress, track it
          const inProgress = data.jobs.find(
            (j: RenderJob) =>
              j.status !== "completed" && j.status !== "failed" && j.status !== "cancelled",
          );
          if (inProgress && !activeJob) {
            setActiveJob(inProgress);
            startPolling(inProgress.id);
          }
        }
      }
    } catch {
      // Ignore background fetch error
    }
  };

  const refreshPublishReadiness = async () => {
    try {
      const bundle = await loadProjectBundle({ data: { id: projectId } });
      setPublishReadiness(bundle.publishingGate);
    } catch (error) {
      setPublishReadiness({
        available: false,
        blockers: [],
        error: error instanceof Error ? error.message : "Could not load publishing checks.",
      });
    }
  };

  const startPolling = (jobId: string) => {
    if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);

    pollTimerRef.current = window.setInterval(async () => {
      try {
        const headers = await getRenderAuthHeaders();
        if (!headers) return;
        const res = await fetch(`/api/render-video?action=status&jobId=${jobId}`, { headers });
        if (!res.ok) return;
        const data = await res.json();
        if (data.job) {
          setActiveJob(data.job);
          if (
            data.job.status === "completed" ||
            data.job.status === "failed" ||
            data.job.status === "cancelled"
          ) {
            if (pollTimerRef.current) {
              window.clearInterval(pollTimerRef.current);
              pollTimerRef.current = null;
            }
            fetchRecentJobs();
            if (data.job.status === "completed") void refreshPublishReadiness();
          }
        }
      } catch {
        // Polling retry on next interval
      }
    }, 1500);
  };

  const applyVoiceoverFile = (file: File) => {
    if (voiceoverUrl) URL.revokeObjectURL(voiceoverUrl);
    const url = URL.createObjectURL(file);
    setVoiceoverFile(file);
    setVoiceoverUrl(url);

    // Read audio duration
    const audio = new Audio();
    audio.src = url;
    audio.onloadedmetadata = () => {
      setVoiceoverDuration(audio.duration);
    };
  };

  // Handle voiceover file change
  const handleVoiceoverChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      voiceoverSelectionChangedRef.current = true;
      applyVoiceoverFile(file);
    }
  };

  const handleGenerateVoiceover = async () => {
    setSubmitError(null);
    setVoiceoverJobMessage("");
    setIsQueueingVoiceover(true);
    voiceoverSelectionChangedRef.current = true;
    try {
      await queueVoiceover({ data: { projectId, voice: voiceChoice } });
      setVoiceoverJobMessage("Queued for the next server-side pipeline tick.");
      setIsGeneratingVoiceover(true);
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : "Could not generate the voiceover.");
    } finally {
      setIsQueueingVoiceover(false);
    }
  };

  const removeVoiceover = () => {
    voiceoverSelectionChangedRef.current = true;
    if (voiceoverUrl) URL.revokeObjectURL(voiceoverUrl);
    setVoiceoverFile(null);
    setVoiceoverUrl(null);
    setVoiceoverDuration(null);
  };

  // Handle background music file change
  const applyMusicFile = (file: File) => {
    if (musicUrl) URL.revokeObjectURL(musicUrl);
    const url = URL.createObjectURL(file);
    setMusicFile(file);
    setMusicUrl(url);
    setMusicError(false);
    setMusicMessage("");
  };

  const handleMusicChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    applyMusicFile(file);
  };

  const handleGenerateMusic = async () => {
    setIsGeneratingMusic(true);
    setMusicError(false);
    setMusicMessage("Generating a 30-second instrumental soundtrack with Gemini…");
    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError || !sessionData.session?.access_token) {
        throw new Error("Your session expired. Please sign in again.");
      }
      const response = await fetch("/api/generate-music", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${sessionData.session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ projectId }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(
          typeof result?.error === "string" ? result.error : "Could not generate background music.",
        );
      }

      const blob = await response.blob();
      if (!blob.size || blob.size > 20 * 1024 * 1024) {
        throw new Error("The generated soundtrack is empty or too large to load.");
      }
      const audioType = blob.type || "audio/mpeg";
      const extension = audioType === "audio/wav" ? "wav" : "mp3";
      const file = new File([blob], `${projectId}-ai-soundtrack.${extension}`, {
        type: audioType,
      });
      applyMusicFile(file);
      setMusicMessage(
        "AI soundtrack ready. It will loop under narration and fade out with the video.",
      );
    } catch (error) {
      setMusicError(true);
      setMusicMessage(
        error instanceof Error ? error.message : "Could not generate background music.",
      );
    } finally {
      setIsGeneratingMusic(false);
    }
  };

  const removeMusic = () => {
    if (musicUrl) URL.revokeObjectURL(musicUrl);
    setMusicFile(null);
    setMusicUrl(null);
    setMusicMessage("");
    setMusicError(false);
  };

  // Handle custom image upload for a single scene
  const handleSceneImageChange = (sceneNumber: number, file: File) => {
    const current = customImages[sceneNumber];
    if (current) URL.revokeObjectURL(current.previewUrl);

    const previewUrl = URL.createObjectURL(file);
    setCustomImages((prev) => ({
      ...prev,
      [sceneNumber]: { file, previewUrl },
    }));
  };

  // Add a blank scene slot
  const handleAddSceneSlot = () => {
    const nextNum =
      editableScenes.length > 0 ? Math.max(...editableScenes.map((s) => s.scene_number)) + 1 : 1;
    const newScene: Scene = {
      id: `custom_scene_${nextNum}_${Date.now()}`,
      scene_number: nextNum,
      narration: "",
      duration_seconds: 5,
      camera: "zoom_in",
      image_url: null,
    };
    setEditableScenes((prev) => [...prev, newScene]);
  };

  // Remove a scene slot
  const handleRemoveSceneSlot = (sceneNumber: number) => {
    const img = customImages[sceneNumber];
    if (img) URL.revokeObjectURL(img.previewUrl);
    setCustomImages((prev) => {
      const copy = { ...prev };
      delete copy[sceneNumber];
      return copy;
    });
    setEditableScenes((prev) => prev.filter((s) => s.scene_number !== sceneNumber));
  };

  // Handle bulk scene images upload
  const handleBulkImagesChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const fileList = Array.from(files);
    // Sort naturally by filename (e.g. 1.png, 2.png, 10.png)
    fileList.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

    const updated: Record<number, { file: File; previewUrl: string }> = { ...customImages };
    let currentScenes = [...editableScenes];

    // If no scenes exist yet, dynamically initialize scene slots from the uploaded files!
    if (currentScenes.length === 0) {
      currentScenes = fileList.map((_, idx) => ({
        id: `custom_scene_${idx + 1}`,
        scene_number: idx + 1,
        narration: "",
        duration_seconds: 5,
        camera: idx % 2 === 1 ? "zoom_out" : "zoom_in",
        image_url: null,
      }));
    }

    fileList.forEach((file, index) => {
      // Try to match by filename like "scene-01", "scene-2", "scene_3", "1.png"
      const match = file.name.match(/(?:scene[_-]?)?(\d+)/i);
      let sceneNum: number;
      if (match && match[1]) {
        sceneNum = parseInt(match[1], 10);
      } else {
        sceneNum = index + 1;
      }

      // If sceneNum exceeds current scenes, add slots up to sceneNum
      if (sceneNum > currentScenes.length) {
        while (currentScenes.length < sceneNum) {
          const nextNum = currentScenes.length + 1;
          currentScenes.push({
            id: `custom_scene_${nextNum}`,
            scene_number: nextNum,
            narration: "",
            duration_seconds: 5,
            camera: nextNum % 2 === 0 ? "zoom_out" : "zoom_in",
            image_url: null,
          });
        }
      }

      if (sceneNum >= 1) {
        const existing = updated[sceneNum];
        if (existing) URL.revokeObjectURL(existing.previewUrl);
        updated[sceneNum] = {
          file,
          previewUrl: URL.createObjectURL(file),
        };
      }
    });

    setEditableScenes(currentScenes);
    setCustomImages(updated);
  };

  // Submit and start the rendering process
  const handleStartRender = async () => {
    setSubmitError(null);

    if (editableScenes.length === 0) {
      setSubmitError("Please add at least one scene or upload scene images before rendering.");
      return;
    }

    setIsSubmitting(true);

    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError || !sessionData.session?.access_token) {
        throw new Error("Your session expired. Please sign in again.");
      }

      const formData = new FormData();
      formData.append("projectId", projectId);
      formData.append("aspectRatio", aspectRatio);
      formData.append("burnCaptions", String(burnCaptions));
      formData.append("qualityPreset", qualityPreset);
      formData.append("audioPolish", String(audioPolish));
      formData.append("musicVolume", String(musicVolume));
      formData.append("visualPolish", String(visualPolish));
      formData.append("aiMotionGraphics", String(aiMotionGraphics));
      formData.append("kineticCaptions", String(kineticCaptions));
      formData.append("captionPosition", captionPosition);
      formData.append("captionStyle", captionStyle);
      formData.append("captionSize", captionSize);
      formData.append("autoSfx", String(autoSfx));
      formData.append("visualFinish", visualFinish);
      formData.append("scene_count", String(editableScenes.length));

      if (voiceoverFile) {
        formData.append("voiceover", voiceoverFile);
      }

      if (musicFile) {
        formData.append("music", musicFile);
      }

      // Append custom scene images, narration text, duration, and camera motion overrides
      editableScenes.forEach((s) => {
        const customImg = customImages[s.scene_number];
        if (customImg) {
          formData.append(`scene_image_${s.scene_number}`, customImg.file);
        }
        const narration = sceneNarrations[s.scene_number] ?? s.narration ?? "";
        if (narration.trim()) {
          formData.append(`scene_narration_${s.scene_number}`, narration.trim());
        }
        const camera = sceneCameraMotions[s.scene_number] ?? s.camera ?? "zoom_in";
        formData.append(`scene_camera_${s.scene_number}`, camera);
        const customDur = sceneDurations[s.scene_number];
        if (customDur && customDur.trim()) {
          formData.append(`scene_duration_${s.scene_number}`, customDur.trim());
        }
      });

      const response = await fetch("/api/render-video", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${sessionData.session.access_token}`,
        },
        body: formData,
      });

      const result = await response.json().catch(() => null);

      if (!response.ok || !result?.ok) {
        throw new Error(result?.error || "Failed to start rendering process.");
      }

      setYtPublishResult(null);
      setYtPublishError(null);

      // Initial active job setup and start polling
      setActiveJob({
        id: result.jobId,
        projectId,
        projectTitle,
        status: result.status === "rendering" ? "rendering" : "queued",
        progressPercent: 0,
        stageMessage: result.stageMessage ?? "Queued for the durable render worker.",
        createdAt: new Date().toISOString(),
      });

      startPolling(result.jobId);
    } catch (err) {
      setSubmitError((err as Error).message || "An error occurred while launching render.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const imagesCount = editableScenes.filter(
    (s) => customImages[s.scene_number] || (s.image_url && s.image_url.trim()),
  ).length;

  return (
    <div className="mt-6 grid gap-6">
      <ConcatEmbeddedEditor projectId={projectId} projectTitle={projectTitle} isShort={isShort} />

      {/* Overview Banner */}
      <div className="rounded-xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-semibold flex items-center gap-2">
              <Film className="h-5 w-5 text-primary" />
              Automated Video Rendering Studio
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Provide your scene images and voiceover audio. Animated scene titles and HUD accents
              are included by default; optional AI callouts, audio polish, music ducking, and FFmpeg
              rendering are available below.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span className="rounded-full bg-secondary px-3 py-1 text-xs font-semibold">
              {imagesCount}/{editableScenes.length} Scenes Imaged
            </span>
            <span
              className={`rounded-full px-3 py-1 text-xs font-semibold ${
                voiceoverFile
                  ? "bg-emerald-500/15 text-emerald-500"
                  : "bg-amber-500/15 text-amber-500"
              }`}
            >
              {voiceoverFile
                ? `Voiceover Ready (${Math.round(voiceoverDuration ?? 0)}s)`
                : "Voiceover Optional"}
            </span>
          </div>
        </div>
      </div>

      {submitError && (
        <div className="flex items-center gap-2 rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-xs text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{submitError}</span>
        </div>
      )}

      {/* Render Active Job / Player Section */}
      {activeJob && (
        <div className="rounded-xl border border-primary/30 bg-primary/5 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <Video className="h-4 w-4 text-primary" />
              Render Job: {activeJob.id}
            </h3>
            <div className="flex items-center gap-2">
              {(activeJob.status === "queued" ||
                activeJob.status === "preparing" ||
                activeJob.status === "rendering" ||
                activeJob.status === "mixing_audio" ||
                activeJob.status === "concatenating") && (
                <button
                  type="button"
                  disabled={isCancelling}
                  onClick={async () => {
                    setIsCancelling(true);
                    try {
                      const { data: sData } = await supabase.auth.getSession();
                      const tok = sData.session?.access_token;
                      if (!tok) return;
                      const resp = await fetch(
                        `/api/render-video?action=cancel&jobId=${encodeURIComponent(activeJob.id)}`,
                        {
                          method: "POST",
                          headers: { Authorization: `Bearer ${tok}` },
                        },
                      );
                      const body = await resp.json().catch(() => null);
                      if (body?.job) setActiveJob(body.job);
                      await fetchRecentJobs();
                    } finally {
                      setIsCancelling(false);
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-1 text-[11px] font-semibold text-destructive hover:bg-destructive/20 disabled:opacity-50"
                >
                  <X className="h-3 w-3" /> {isCancelling ? "Cancelling..." : "Cancel"}
                </button>
              )}
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-bold uppercase tracking-wider ${
                  activeJob.status === "completed"
                    ? "bg-emerald-500/20 text-emerald-400"
                    : activeJob.status === "failed" || activeJob.status === "cancelled"
                      ? "bg-destructive/20 text-destructive"
                      : "bg-primary/20 text-primary animate-pulse"
                }`}
              >
                {activeJob.status.replace("_", " ")}
              </span>
            </div>
          </div>

          {/* Progress Bar */}
          <div className="mt-4">
            <div className="flex items-center justify-between text-xs text-muted-foreground mb-1">
              <span>{activeJob.stageMessage}</span>
              <span className="font-semibold text-foreground">{activeJob.progressPercent}%</span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-secondary">
              <div
                className="h-full bg-primary transition-all duration-300"
                style={{ width: `${Math.max(activeJob.progressPercent, 5)}%` }}
              />
            </div>
          </div>

          {/* Video Preview & Direct YouTube Publish when completed */}
          {activeJob.status === "completed" && (
            <div className="mt-5 space-y-4">
              <div className="overflow-hidden rounded-lg border border-border bg-black shadow-lg">
                <video
                  controls
                  className="w-full max-h-[460px] mx-auto"
                  src={
                    activeJob.outputVideoPath?.startsWith("https://")
                      ? activeJob.outputVideoPath
                      : `/api/render-video?jobId=${activeJob.id}&action=stream`
                  }
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <div className="text-xs text-muted-foreground">
                  {activeJob.outputVideoPath?.startsWith("https://")
                    ? "Ready in private shared storage: "
                    : "Saved on your computer at: "}
                  <code className="rounded bg-muted px-1.5 py-0.5 text-foreground font-mono">
                    {activeJob.outputVideoPath?.startsWith("https://")
                      ? "Downloadable render"
                      : activeJob.outputVideoPath}
                  </code>
                </div>
                <a
                  href={
                    activeJob.outputVideoPath?.startsWith("https://")
                      ? activeJob.outputVideoPath
                      : `/api/render-video?jobId=${activeJob.id}&action=download`
                  }
                  download
                  className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground shadow hover:bg-primary/90"
                >
                  <Download className="h-4 w-4" /> Download Final Video (.mp4)
                </a>
              </div>

              {/* One-Click Direct YouTube Publishing */}
              <div className="rounded-lg border border-border bg-card p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Youtube className="h-4 w-4 text-red-500" />
                    <h4 className="text-xs font-bold uppercase tracking-wider">
                      Publish Directly to YouTube
                    </h4>
                  </div>
                  {ytConnections.length === 0 && (
                    <span className="text-[11px] text-amber-400">
                      Connect a channel on the YouTube page first
                    </span>
                  )}
                </div>

                {!publishReadiness?.available ? (
                  <p className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
                    Publishing is disabled because the safety gate is unavailable.{" "}
                    {publishReadiness?.error ?? "Apply migrations 0007 and 0008 and reload."}
                  </p>
                ) : publishBlockers.length > 0 ? (
                  <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3">
                    <p className="text-xs font-semibold text-amber-300">
                      Resolve these publish blockers first:
                    </p>
                    <ul className="mt-2 grid gap-1 text-xs text-muted-foreground">
                      {publishBlockers.map((blocker) => (
                        <li key={blocker.category}>
                          <span>
                            {blocker.blocker_count} {blocker.category.replaceAll("_", " ")}{" "}
                            blocker(s):{" "}
                          </span>
                          {blocker.details}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-400">
                    Current render passes the server-side evidence, rights, and QC checks. Clicking
                    publish records your approval for this exact manifest and metadata.
                  </p>
                )}

                {ytConnections.length > 0 && (
                  <div className="grid gap-3">
                    <div className="grid gap-2 sm:grid-cols-2">
                      <label className="grid gap-1 text-xs">
                        <span className="text-[11px] text-muted-foreground">
                          Target YouTube channel
                        </span>
                        <select
                          value={pubChannelId || defaultLinkedChannel}
                          onChange={(e) => setPubChannelId(e.target.value)}
                          className="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
                        >
                          {ytConnections.map((c) => (
                            <option key={c.channelId} value={c.channelId}>
                              {c.channelTitle}
                              {channelId && c.linkedStudioChannelId === channelId
                                ? " (Linked to channel)"
                                : ""}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="grid gap-1 text-xs">
                        <span className="text-[11px] text-muted-foreground">Visibility</span>
                        <select
                          value={pubScheduleAt ? "private" : pubPrivacy}
                          disabled={Boolean(pubScheduleAt)}
                          onChange={(e) =>
                            setPubPrivacy(e.target.value as "private" | "unlisted" | "public")
                          }
                          className="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs disabled:opacity-60"
                        >
                          <option value="private">Private</option>
                          <option value="unlisted">Unlisted</option>
                          <option value="public">Public</option>
                        </select>
                      </label>
                    </div>

                    <label className="grid gap-1 text-xs">
                      <span className="text-[11px] text-muted-foreground">Video title</span>
                      <input
                        value={pubTitle}
                        onChange={(e) => setPubTitle(e.target.value)}
                        maxLength={100}
                        className="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
                        placeholder="YouTube title"
                      />
                    </label>

                    <label className="grid gap-1 text-xs">
                      <span className="text-[11px] text-muted-foreground">Description</span>
                      <textarea
                        rows={2}
                        value={pubDesc}
                        onChange={(e) => setPubDesc(e.target.value)}
                        maxLength={5000}
                        className="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
                      />
                    </label>

                    <div className="grid gap-2 sm:grid-cols-2">
                      <label className="grid gap-1 text-xs">
                        <span className="text-[11px] text-muted-foreground">
                          Tags (comma-separated)
                        </span>
                        <input
                          value={pubTagsText}
                          onChange={(e) => setPubTagsText(e.target.value)}
                          className="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
                        />
                      </label>
                      <label className="grid gap-1 text-xs">
                        <span className="text-[11px] text-muted-foreground flex items-center gap-1">
                          <Calendar className="h-3 w-3" /> Schedule publish (optional)
                        </span>
                        <input
                          type="datetime-local"
                          value={pubScheduleAt}
                          onChange={(e) => setPubScheduleAt(e.target.value)}
                          className="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
                        />
                      </label>
                    </div>

                    <label className="grid gap-1 text-xs">
                      <span className="text-[11px] text-muted-foreground">
                        Does this video contain realistic altered or synthetic media?
                      </span>
                      <select
                        value={pubSyntheticMedia === null ? "" : String(pubSyntheticMedia)}
                        onChange={(event) =>
                          setPubSyntheticMedia(
                            event.target.value === "" ? null : event.target.value === "true",
                          )
                        }
                        className="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
                      >
                        <option value="">Review and choose Yes or No</option>
                        <option value="true">Yes — disclose to YouTube</option>
                        <option value="false">No — disclosure is not applicable</option>
                      </select>
                      <span className="text-[11px] text-muted-foreground">
                        Assess realistic generated or altered depictions before submitting. This
                        choice is included in the immutable publish metadata.
                      </span>
                    </label>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <label className="flex items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={pubAttachThumb}
                          disabled={!hasProjectThumbnail}
                          onChange={(e) => setPubAttachThumb(e.target.checked)}
                          className="rounded border-border h-3.5 w-3.5"
                        />
                        <span className={!hasProjectThumbnail ? "text-muted-foreground" : ""}>
                          Attach project thumbnail{" "}
                          {!hasProjectThumbnail && "(generate one on Thumbnails tab first)"}
                        </span>
                      </label>
                      <button
                        type="button"
                        disabled={
                          isPublishingYt ||
                          !pubTitle.trim() ||
                          pubSyntheticMedia === null ||
                          !publishReadiness?.available ||
                          publishBlockers.length > 0
                        }
                        onClick={async () => {
                          setIsPublishingYt(true);
                          setYtPublishError(null);
                          setYtPublishResult(null);
                          try {
                            const { data: sData } = await supabase.auth.getSession();
                            const tok = sData.session?.access_token;
                            if (!tok) throw new Error("Sign in again before publishing.");
                            const selectedChannelId = pubChannelId || defaultLinkedChannel;
                            const isoSchedule = pubScheduleAt
                              ? new Date(pubScheduleAt).toISOString()
                              : undefined;
                            const tags = pubTagsText
                              .split(",")
                              .map((t) => t.trim())
                              .filter(Boolean)
                              .slice(0, 30);
                            const resp = await fetch("/api/youtube/publish-render", {
                              method: "POST",
                              headers: {
                                "Content-Type": "application/json",
                                Authorization: `Bearer ${tok}`,
                              },
                              body: JSON.stringify({
                                projectId,
                                jobId: activeJob.id,
                                title: pubTitle.trim(),
                                description: pubDesc,
                                tags,
                                privacyStatus: isoSchedule ? "private" : pubPrivacy,
                                ...(isoSchedule ? { publishAt: isoSchedule } : {}),
                                ...(selectedChannelId
                                  ? { youtubeChannelId: selectedChannelId }
                                  : {}),
                                attachThumbnail: pubAttachThumb,
                                containsSyntheticMedia: pubSyntheticMedia,
                              }),
                            });
                            const resBody = await resp.json().catch(() => null);
                            if (!resp.ok || !resBody?.ok) {
                              throw new Error(resBody?.error || "YouTube publish failed.");
                            }
                            setYtPublishResult({
                              videoId: resBody.video?.id ?? "",
                              thumbnailAttached: Boolean(resBody.thumbnailAttached),
                              ...(isoSchedule ? { scheduledFor: isoSchedule } : {}),
                            });
                          } catch (err) {
                            setYtPublishError(
                              err instanceof Error ? err.message : "Could not publish to YouTube.",
                            );
                          } finally {
                            setIsPublishingYt(false);
                          }
                        }}
                        className="inline-flex items-center gap-2 rounded-md bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                      >
                        {isPublishingYt ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Uploading to YouTube...
                          </>
                        ) : (
                          <>
                            <Youtube className="h-3.5 w-3.5" />{" "}
                            {pubScheduleAt ? "Schedule on YouTube" : "Publish Rendered MP4"}
                          </>
                        )}
                      </button>
                    </div>

                    {ytPublishError && <p className="text-xs text-destructive">{ytPublishError}</p>}
                    {ytPublishResult && (
                      <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-xs text-emerald-300">
                        Uploaded to YouTube (ID:{" "}
                        <a
                          href={`https://studio.youtube.com/video/${ytPublishResult.videoId}/edit`}
                          target="_blank"
                          rel="noreferrer"
                          className="underline font-mono"
                        >
                          {ytPublishResult.videoId}
                        </a>
                        ){ytPublishResult.thumbnailAttached ? " · Thumbnail attached" : ""}
                        {ytPublishResult.scheduledFor
                          ? ` · Scheduled for ${new Date(ytPublishResult.scheduledFor).toLocaleString()}`
                          : ""}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeJob.status === "failed" && (
            <div className="mt-4 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
              <strong>Rendering Failed:</strong> {activeJob.error || activeJob.stageMessage}
            </div>
          )}
        </div>
      )}

      {/* Grid: Inputs & Configuration */}
      <div className="grid gap-6 md:grid-cols-2">
        {/* Step 1: Voiceover Audio Upload */}
        <div className="rounded-xl border border-border bg-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground flex items-center gap-2">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-foreground text-[10px] text-background">
                1
              </span>
              Voiceover Audio File
            </h3>
            {voiceoverFile && (
              <button
                type="button"
                onClick={removeVoiceover}
                className="text-xs text-muted-foreground hover:text-destructive flex items-center gap-1"
              >
                <Trash2 className="h-3.5 w-3.5" /> Remove
              </button>
            )}
          </div>

          <p className="text-xs text-muted-foreground">
            Upload your spoken narration audio. Scene images will automatically be timed and aligned
            to your voice!
          </p>

          <div className="grid gap-2 rounded-lg border border-border bg-background p-3">
            <label className="grid gap-1">
              <span className="text-xs font-medium text-muted-foreground">Preset voice</span>
              <select
                value={voiceChoice}
                onChange={(event) => setVoiceChoice(event.target.value as VoiceChoice)}
                disabled={isGeneratingVoiceover || isQueueingVoiceover}
                className="rounded-md border border-border bg-card p-2 text-xs"
              >
                <optgroup label="Kokoro-82M Neural Voices (Free Local / Sidecar)">
                  {KOKORO_VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Edge-TTS (100% Free Neural Voices)">
                  {EDGE_TTS_VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </optgroup>
                <optgroup label={`Cloud API Voices (${voiceProvider.toUpperCase()})`}>
                  {availableVoices.map((voice) => (
                    <option key={voice} value={voice}>
                      {voice}
                    </option>
                  ))}
                </optgroup>
              </select>
            </label>
            <button
              type="button"
              onClick={() => void handleGenerateVoiceover()}
              disabled={
                isGeneratingVoiceover ||
                isQueueingVoiceover ||
                !scenes.some((scene) => scene.narration?.trim())
              }
              className="inline-flex items-center justify-center gap-2 rounded-md border border-primary/30 bg-primary/10 px-3 py-2 text-xs font-semibold text-primary hover:bg-primary/15 disabled:opacity-50"
            >
              {isGeneratingVoiceover || isQueueingVoiceover ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {isQueueingVoiceover
                ? "Queueing voiceover…"
                : isGeneratingVoiceover
                  ? "Generating voiceover…"
                  : `Generate with ${voiceProvider === "gemini" ? "Gemini" : "OpenRouter"}`}
            </button>
            {voiceoverJobMessage && (
              <span className="text-[11px] text-muted-foreground">{voiceoverJobMessage}</span>
            )}
            <p className="text-[11px] text-muted-foreground">
              Uses saved scene narration and the selected{" "}
              {voiceProvider === "gemini" ? "Gemini" : "OpenRouter"} audio model. Generation may
              incur charges; available preset voices vary by provider and model.
            </p>
          </div>

          {!voiceoverFile ? (
            <label className="flex flex-col items-center justify-center rounded-lg border-2 border-dashed border-border p-6 text-center hover:border-primary/50 cursor-pointer transition-colors bg-accent/20">
              <Upload className="h-8 w-8 text-muted-foreground mb-2" />
              <span className="text-sm font-semibold">Select voiceover audio file</span>
              <span className="text-xs text-muted-foreground mt-1">
                Supports MP3, WAV, M4A, AAC, OGG
              </span>
              <input
                type="file"
                accept="audio/*"
                onChange={handleVoiceoverChange}
                className="hidden"
              />
            </label>
          ) : (
            <div className="rounded-lg border border-border bg-background p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold truncate max-w-[220px]">
                  {voiceoverFile.name}
                </span>
                <span className="text-[11px] text-muted-foreground">
                  {(voiceoverFile.size / (1024 * 1024)).toFixed(2)} MB
                </span>
              </div>
              {voiceoverUrl && <audio controls src={voiceoverUrl} className="w-full h-8" />}
            </div>
          )}
        </div>

        {/* Step 2: Background Music & Render Settings */}
        <div className="rounded-xl border border-border bg-card p-5 space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground flex items-center gap-2">
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-foreground text-[10px] text-background">
              2
            </span>
            Music & Render Settings
          </h3>

          <div className="space-y-4 pt-1">
            {/* Optional Background Music */}
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="font-semibold flex items-center gap-1">
                  <Music className="h-3.5 w-3.5 text-muted-foreground" /> Background Music
                  (Optional)
                </span>
                {musicFile && (
                  <button
                    type="button"
                    onClick={removeMusic}
                    className="text-xs text-muted-foreground hover:text-destructive"
                  >
                    Remove
                  </button>
                )}
              </div>
              {!musicFile ? (
                <div className="grid gap-2">
                  <label className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-xs font-semibold cursor-pointer hover:bg-accent transition-colors">
                    <Upload className="h-3.5 w-3.5 text-muted-foreground" />
                    <span>Upload background track</span>
                    <input
                      type="file"
                      accept="audio/*"
                      onChange={handleMusicChange}
                      className="hidden"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleGenerateMusic()}
                    disabled={isGeneratingMusic}
                    className="inline-flex items-center justify-center gap-2 rounded-md border border-primary/30 bg-primary/10 px-3 py-2 text-xs font-semibold text-primary hover:bg-primary/15 disabled:opacity-50"
                  >
                    {isGeneratingMusic ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    {isGeneratingMusic ? "Generating soundtrack…" : "Generate AI soundtrack"}
                  </button>
                </div>
              ) : (
                <div className="space-y-2 rounded-md border border-border p-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate">{musicFile.name}</span>
                    <span className="shrink-0 text-muted-foreground">Ducked under speech</span>
                  </div>
                  {musicUrl && <audio controls src={musicUrl} className="h-8 w-full" />}
                  <button
                    type="button"
                    onClick={() => void handleGenerateMusic()}
                    disabled={isGeneratingMusic}
                    className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-primary hover:underline disabled:opacity-50"
                  >
                    {isGeneratingMusic && <Loader2 className="h-3 w-3 animate-spin" />}
                    Generate a different AI soundtrack
                  </button>
                </div>
              )}
              {musicMessage && (
                <p
                  className={`mt-2 text-[11px] ${musicError ? "text-destructive" : "text-muted-foreground"}`}
                >
                  {musicMessage}
                </p>
              )}
              <p className="mt-2 text-[11px] text-muted-foreground">
                Gemini generates a 30-second instrumental clip. Generation may incur charges; add an
                enabled Gemini key in Settings.
              </p>
            </div>

            {/* Aspect Ratio Selector */}
            <div>
              <label className="text-xs font-semibold block mb-1 flex items-center gap-1">
                <Sliders className="h-3.5 w-3.5 text-muted-foreground" /> Aspect Ratio
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setAspectRatio("16:9")}
                  className={`rounded-md border py-2 text-xs font-semibold ${
                    aspectRatio === "16:9"
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border text-muted-foreground hover:bg-accent"
                  }`}
                >
                  16:9 Landscape (YouTube)
                </button>
                <button
                  type="button"
                  onClick={() => setAspectRatio("9:16")}
                  className={`rounded-md border py-2 text-xs font-semibold ${
                    aspectRatio === "9:16"
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border text-muted-foreground hover:bg-accent"
                  }`}
                >
                  9:16 Vertical (Shorts/Reels)
                </button>
              </div>
            </div>

            {/* Captions Toggle & Quality */}
            <div className="flex items-center justify-between pt-1">
              <label className="flex items-center gap-2 text-xs cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={burnCaptions}
                  onChange={(e) => setBurnCaptions(e.target.checked)}
                  className="rounded border-border h-4 w-4 text-primary focus:ring-primary"
                />
                <span className="font-semibold">Burn Captions on Video</span>
              </label>

              <select
                value={qualityPreset}
                onChange={(e) => setQualityPreset(e.target.value as "fast" | "medium")}
                className="rounded-md border border-border bg-background px-2 py-1 text-xs"
              >
                <option value="fast">Fast Render</option>
                <option value="medium">High Quality</option>
              </select>
            </div>

            <div className="grid gap-2 rounded-lg border border-border bg-background p-3">
              <label className="flex items-start gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={audioPolish}
                  onChange={(event) => setAudioPolish(event.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-border text-primary"
                />
                <span>
                  <span className="font-semibold">Clean dialogue and balance audio</span>
                  <span className="mt-0.5 block text-[11px] text-muted-foreground">
                    Light noise reduction, loudness control, music ducking, and fades.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={visualPolish}
                  onChange={(event) => setVisualPolish(event.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-border text-primary"
                />
                <span>
                  <span className="font-semibold">Apply subtle visual polish</span>
                  <span className="mt-0.5 block text-[11px] text-muted-foreground">
                    Gentle contrast, color, and sharpening adjustments.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={aiMotionGraphics}
                  onChange={(event) => setAiMotionGraphics(event.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-border text-primary"
                />
                <span>
                  <span className="font-semibold">Add AI-generated contextual callouts</span>
                  <span className="mt-0.5 block text-[11px] text-muted-foreground">
                    AI selects key narration moments and adds extra animated callouts. Default
                    scene-title graphics are included without this option. Uses a configured text
                    model and may incur provider charges.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={kineticCaptions}
                  onChange={(event) => setKineticCaptions(event.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-border text-primary"
                />
                <span>
                  <span className="font-semibold">Kinetic captions (word-pop animation)</span>
                  <span className="mt-0.5 block text-[11px] text-muted-foreground">
                    Each caption word pops in on cue with the narration for a dynamic, engaging
                    look. Only visible when Burn Captions is on.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={autoSfx}
                  onChange={(event) => setAutoSfx(event.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-border text-primary"
                />
                <span>
                  <span className="font-semibold">Auto procedural SFX</span>
                  <span className="mt-0.5 block text-[11px] text-muted-foreground">
                    Synthesizes subtle hook and whoosh sound effects using FFmpeg — no external
                    audio files needed.
                  </span>
                </span>
              </label>

              {burnCaptions && (
                <div className="grid grid-cols-3 gap-2 pt-1 border-t border-border/60">
                  <label className="grid gap-1 text-[11px]">
                    <span className="text-muted-foreground">Caption Position</span>
                    <select
                      value={captionPosition}
                      onChange={(e) =>
                        setCaptionPosition(e.target.value as "bottom" | "center" | "top")
                      }
                      className="rounded border border-border bg-card px-2 py-1 text-xs"
                    >
                      <option value="bottom">Bottom Safe</option>
                      <option value="center">Center Pop</option>
                      <option value="top">Top Hook</option>
                    </select>
                  </label>
                  <label className="grid gap-1 text-[11px]">
                    <span className="text-muted-foreground">Caption Style</span>
                    <select
                      value={captionStyle}
                      onChange={(e) =>
                        setCaptionStyle(e.target.value as "box" | "outline" | "gold")
                      }
                      className="rounded border border-border bg-card px-2 py-1 text-xs"
                    >
                      <option value="box">Clean Box</option>
                      <option value="outline">Bold Outline</option>
                      <option value="gold">Gold Highlight</option>
                    </select>
                  </label>
                  <label className="grid gap-1 text-[11px]">
                    <span className="text-muted-foreground">Caption Size</span>
                    <select
                      value={captionSize}
                      onChange={(e) => setCaptionSize(e.target.value as "sm" | "md" | "lg")}
                      className="rounded border border-border bg-card px-2 py-1 text-xs"
                    >
                      <option value="sm">Compact</option>
                      <option value="md">Standard</option>
                      <option value="lg">Large Impact</option>
                    </select>
                  </label>
                </div>
              )}

              <div className="flex items-center gap-3 pt-1">
                <label className="text-xs font-semibold shrink-0">Music Level</label>
                <input
                  type="range"
                  min={0}
                  max={0.4}
                  step={0.02}
                  value={musicVolume}
                  onChange={(e) => setMusicVolume(parseFloat(e.target.value))}
                  className="flex-1 accent-primary"
                />
                <span className="text-[11px] font-mono w-10 text-right">
                  {Math.round(musicVolume * 100)}%
                </span>
              </div>
              <div className="flex items-center gap-3 pt-1">
                <label className="text-xs font-semibold shrink-0">Visual Finish</label>
                <select
                  value={visualFinish}
                  onChange={(e) =>
                    setVisualFinish(
                      e.target.value as
                        "standard" | "minimal_crisp" | "warm_paper" | "retro_tv" | "survival_noir",
                    )
                  }
                  className="rounded-md border border-border bg-background px-2 py-1 text-xs flex-1"
                >
                  <option value="standard">Standard (no extra filter)</option>
                  <option value="minimal_crisp">Minimal Crisp (sharp, slightly desaturated)</option>
                  <option value="warm_paper">Warm Paper (film-like, golden tones)</option>
                  <option value="retro_tv">Retro TV (scanlines + vignette)</option>
                  <option value="survival_noir">
                    Survival Noir (high contrast, dark vignette)
                  </option>
                </select>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Step 3: Scene Images Review & Custom Uploads */}
      <div className="rounded-xl border border-border bg-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground flex items-center gap-2">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-foreground text-[10px] text-background">
                3
              </span>
              Scene Images ({editableScenes.length} Scenes)
            </h3>
            <p className="text-xs text-muted-foreground mt-1">
              Provide scene images and optional captions. Each scene will be timed to your voiceover
              or standard 5s duration.
            </p>
          </div>

          <div className="flex items-center gap-2">
            {/* Add Scene Slot */}
            <button
              type="button"
              onClick={handleAddSceneSlot}
              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-3 py-2 text-xs font-semibold hover:bg-accent transition-colors shadow-sm"
            >
              <Plus className="h-3.5 w-3.5 text-primary" />
              <span>Add Scene Slot</span>
            </button>

            {/* Bulk Images Upload */}
            <label className="inline-flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-xs font-semibold cursor-pointer hover:bg-accent transition-colors shadow-sm">
              <Upload className="h-3.5 w-3.5 text-muted-foreground" />
              <span>Upload Multiple Scene Images</span>
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={handleBulkImagesChange}
                className="hidden"
              />
            </label>
          </div>
        </div>

        {/* Empty State */}
        {editableScenes.length === 0 ? (
          <div className="rounded-lg border-2 border-dashed border-border p-8 text-center bg-accent/10 space-y-3">
            <Film className="h-8 w-8 mx-auto text-muted-foreground opacity-50" />
            <p className="text-sm font-semibold">No scenes configured yet</p>
            <p className="text-xs text-muted-foreground max-w-md mx-auto">
              Upload multiple scene images from your computer or click &ldquo;Add Scene Slot&rdquo;
              to create scene slots manually.
            </p>
            <div className="flex flex-wrap justify-center gap-3 pt-1">
              <label className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground cursor-pointer hover:bg-primary/90">
                <Upload className="h-3.5 w-3.5" />
                <span>Select Images</span>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={handleBulkImagesChange}
                  className="hidden"
                />
              </label>
              <button
                type="button"
                onClick={handleAddSceneSlot}
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-3 py-2 text-xs font-semibold hover:bg-accent"
              >
                <Plus className="h-3.5 w-3.5 text-primary" /> Add Scene Slot
              </button>
            </div>
          </div>
        ) : (
          /* Scene Cards Grid */
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {editableScenes.map((s) => {
              const custom = customImages[s.scene_number];
              const activeImage = custom?.previewUrl || s.image_url;
              const currentCamera = sceneCameraMotions[s.scene_number] ?? s.camera ?? "zoom_in";
              const currentNarration = sceneNarrations[s.scene_number] ?? s.narration ?? "";
              const estimatedSec = voiceoverDuration
                ? (voiceoverDuration / editableScenes.length).toFixed(1)
                : "5.0";

              return (
                <div
                  key={s.id}
                  className="rounded-lg border border-border bg-background p-3 flex flex-col justify-between space-y-2.5"
                >
                  {/* Scene Header */}
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-bold text-foreground">
                        Scene {String(s.scene_number).padStart(2, "0")}
                      </span>
                      <span className="text-[10px] text-muted-foreground">({estimatedSec}s)</span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          custom
                            ? "bg-purple-500/15 text-purple-400"
                            : s.image_url
                              ? "bg-emerald-500/15 text-emerald-400"
                              : "bg-amber-500/15 text-amber-500"
                        }`}
                      >
                        {custom ? "Custom" : s.image_url ? "Generated" : "Missing Image"}
                      </span>

                      <button
                        type="button"
                        onClick={() => handleRemoveSceneSlot(s.scene_number)}
                        className="rounded p-1 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                        title="Remove scene"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>

                  {/* Image Preview Box */}
                  <div className="relative aspect-video w-full overflow-hidden rounded-md border border-border bg-muted/40 flex items-center justify-center">
                    {activeImage ? (
                      <img
                        src={activeImage}
                        alt={`Scene ${s.scene_number}`}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="text-center p-2 text-muted-foreground">
                        <Film className="h-6 w-6 mx-auto mb-1 opacity-40" />
                        <span className="text-[10px]">No image uploaded</span>
                      </div>
                    )}
                  </div>

                  {/* Camera Motion & Duration Overrides */}
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-1">
                      <span className="text-muted-foreground font-medium text-[10px]">Motion:</span>
                      <select
                        value={currentCamera}
                        onChange={(e) =>
                          setSceneCameraMotions((prev) => ({
                            ...prev,
                            [s.scene_number]: e.target.value,
                          }))
                        }
                        className="rounded border border-border bg-card px-1.5 py-0.5 text-[10px] font-medium"
                      >
                        <option value="zoom_in">Zoom In</option>
                        <option value="zoom_out">Zoom Out</option>
                        <option value="pan_left">Pan Left</option>
                        <option value="pan_right">Pan Right</option>
                        <option value="pan_up">Pan Up</option>
                        <option value="pan_down">Pan Down</option>
                        <option value="static">Static</option>
                      </select>
                    </div>
                    <div className="flex items-center gap-1">
                      <span className="text-muted-foreground text-[10px]">Sec:</span>
                      <input
                        type="number"
                        min={1.5}
                        max={120}
                        step={0.5}
                        placeholder={estimatedSec}
                        value={sceneDurations[s.scene_number] ?? ""}
                        onChange={(e) =>
                          setSceneDurations((prev) => ({
                            ...prev,
                            [s.scene_number]: e.target.value,
                          }))
                        }
                        className="w-14 rounded border border-border bg-card px-1.5 py-0.5 text-[10px] font-mono"
                        title="Optional custom scene duration in seconds (used when no voiceover overrides timing)"
                      />
                    </div>
                  </div>

                  {/* Caption / Narration Input */}
                  <div className="space-y-1">
                    <textarea
                      rows={2}
                      placeholder="Caption / narration for this scene..."
                      value={currentNarration}
                      onChange={(e) =>
                        setSceneNarrations((prev) => ({
                          ...prev,
                          [s.scene_number]: e.target.value,
                        }))
                      }
                      className="w-full rounded border border-border bg-card p-1.5 text-[11px] placeholder:text-muted-foreground/50 resize-none font-sans"
                    />
                  </div>

                  {/* Upload Image Button */}
                  <label className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-border py-1.5 text-[11px] font-semibold hover:bg-accent cursor-pointer transition-colors">
                    <Upload className="h-3 w-3" />
                    <span>{activeImage ? "Replace Image" : "Upload Image"}</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleSceneImageChange(s.scene_number, f);
                      }}
                      className="hidden"
                    />
                  </label>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Primary Action Button */}
      <div className="flex flex-col items-center justify-center gap-3 pt-2">
        <button
          type="button"
          disabled={
            isSubmitting || activeJob?.status === "rendering" || activeJob?.status === "preparing"
          }
          onClick={handleStartRender}
          className="inline-flex items-center gap-2 rounded-xl bg-primary px-8 py-3.5 text-sm font-bold text-primary-foreground shadow-lg hover:bg-primary/90 disabled:opacity-50 transition-all cursor-pointer"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Preparing Video Pipeline...</span>
            </>
          ) : (
            <>
              <Sparkles className="h-4 w-4" />
              <span>Render Video with FFmpeg</span>
            </>
          )}
        </button>
        <p className="text-xs text-muted-foreground">
          Uses local FFmpeg for composition and audio processing. Each render is saved separately so
          the previous export remains available.
        </p>
      </div>

      {/* Recent Renders History */}
      {recentJobs.length > 0 && (
        <div className="rounded-xl border border-border bg-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
              Previous Renders For This Project
            </h3>
            <button
              type="button"
              onClick={fetchRecentJobs}
              className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1"
            >
              <RefreshCw className="h-3 w-3" /> Refresh
            </button>
          </div>

          <div className="divide-y divide-border">
            {recentJobs.map((job) => (
              <div
                key={job.id}
                className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div>
                  <span className="font-semibold block">{job.id}</span>
                  <span className="text-muted-foreground text-[11px]">
                    {new Date(job.createdAt).toLocaleString()} · {job.totalScenes ?? 0} scenes
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                      job.status === "completed"
                        ? "bg-emerald-500/20 text-emerald-400"
                        : job.status === "failed"
                          ? "bg-destructive/20 text-destructive"
                          : "bg-primary/20 text-primary"
                    }`}
                  >
                    {job.status}
                  </span>
                  {job.status === "completed" && (
                    <a
                      href={
                        job.outputVideoPath?.startsWith("https://")
                          ? job.outputVideoPath
                          : `/api/render-video?jobId=${job.id}&action=download`
                      }
                      download
                      className="inline-flex items-center gap-1 rounded border border-border px-2.5 py-1 text-xs font-medium hover:bg-accent"
                    >
                      <Download className="h-3.5 w-3.5" /> Download MP4
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
