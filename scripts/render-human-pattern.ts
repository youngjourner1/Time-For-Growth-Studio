/**
 * Renders a finished long-form episode for the channel The Human Pattern.
 * Uses Edge-TTS for narration and the studio FFmpeg timeline. Scene art comes
 * from Gemini when the server image key works, and from designed stills otherwise.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { synthesizeEdgeTts } from "../src/lib/edge-tts.server.ts";
import { renderTimeline } from "../src/lib/rendering/renderer.ts";
import { buildSceneCaptionChunks } from "../src/lib/subtitles.ts";
import { TimelineSchema, type Timeline } from "../src/lib/rendering/timeline.ts";

const execFileAsync = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const workDir = path.join(root, "output", "the-human-pattern");

const EPISODE = {
  channel: "The Human Pattern",
  title: "The Loop You Call a Personality",
  projectId: "the-human-pattern-episode-01",
};

const SCENES: { label: string; narration: string }[] = [
  {
    label: "The morning already known",
    narration: `You already know how today starts. The same cup. The same first thought. The same small bargain you make before your feet hit the floor. You tell yourself this is just your nature, the way you are wired, the personality people would recognize if they watched you for a week. The Human Pattern is a channel about that story, and about the quieter fact underneath it. A lot of what feels like character is a loop that learned how to introduce itself. It is fast, familiar, and convincing. It does not need a villain. It only needs a cue, a behavior that dulls the cue, and a little relief at the end. Then it needs you to call the whole thing you.`,
  },
  {
    label: "A pattern is a shortcut",
    narration: `A pattern is not a moral failure. It is a shortcut your nervous system kept because it worked once, then twice, then often enough to stop asking permission. Someone raises their voice, and you go quiet. A hard task appears, and your hand finds the phone. A kind sentence lands, and you deflect it before it can stay. None of those moves began as an identity. They began as protection, or as a way to get through an afternoon that felt too large. The trouble starts when the shortcut outlives the room it was built for. You are no longer in that kitchen, that job, that year. The loop still is. It fires on a smell, a tone, a time of day, a face that only resembles the old one. And because it fires so quickly, it feels like instinct. Instinct is often just memory that learned to skip the explanation.`,
  },
  {
    label: "Cue behavior relief",
    narration: `Watch one loop closely and it almost always has three beats. First the cue. It can be tiny. A notification. A silence at dinner. The moment a plan becomes real. Second, the behavior. You explain, you withdraw, you overwork, you joke, you spend, you rehearse the argument you are not going to have. Third, the relief. The body drops a fraction. The mind says, there, I handled it. Relief is the teacher. It does not care whether the behavior helped your life. It only cares that the tension fell. So the loop gets a vote tomorrow. This is why advice that says just stop rarely lands. You are not attached to the behavior. You are attached to the moment the pressure leaves. If the channel has one promise, it is this. We will name the relief without shaming the person who needed it.`,
  },
  {
    label: "Insight is not the exit",
    narration: `Understanding a pattern is a beginning, and people get stuck when they treat it as the exit. You can describe your loop beautifully. You can tell a friend the childhood scene, the old rule, the exact sentence you hear in your head. Then the cue arrives and the body moves first. Insight lives in language. The loop lives in timing. By the time you have a sentence, the behavior has already spent its relief. That gap is not proof that you are fake, or weak, or uniquely broken. It is the ordinary distance between a story you can tell and a sequence you have practiced ten thousand times. The work is to move one step earlier. Not to become a different person by Thursday. To notice the cue while it is still a sensation, before it has hired a personality to speak for it.`,
  },
  {
    label: "Other people keep it warm",
    narration: `Loops rarely survive alone. Someone else learns the other half. If you chase, they withdraw. If you go silent, they pursue. If you over-function, they under-function, and then both of you have evidence that this is simply how the relationship is. Families are gifted at this. So are workplaces. A role gets praised, so you keep playing it past the point of honesty. The reliable one. The calm one. The difficult one. The person who never needs anything. Praise is a kind of relief too. It tells the loop it is welcome here. The Human Pattern will keep returning to this, because a private habit and a shared dance are not the same problem. You can change your step and still meet a partner who only knows the old rhythm. That does not mean the change failed. It means the pattern had an accomplice, and the accomplice may need a new cue as well.`,
  },
  {
    label: "Personality as a repeated story",
    narration: `Here is the sentence that sounds true and costs the most. This is just how I am. Sometimes it is humility. Often it is the loop asking for a permanent name. Personality is real. Temperament is real. You are not clay, and this channel will not pretend that a notebook can rewrite a nervous system over a weekend. But a repeated story is not the same thing as a fixed self. When you say I am bad with money, I am too much, I am the one who leaves, I am the one who stays too long, listen for the behavior hiding inside the noun. A noun does not have a cue. A behavior does. The moment you turn a pattern into an identity, you stop looking for the three beats, because identities do not have beats. They have essence. Essence feels dignified. It also has nowhere to intervene. We are more interested in the place you can still touch.`,
  },
  {
    label: "Interrupt the cue",
    narration: `Interrupting a pattern is smaller than people want it to be. You do not argue with the whole self. You change one beat, once, on purpose, while the cue is still warm. If the phone is the behavior, the cue might be the drop in your stomach when a task gets specific. Stay with that drop for ninety seconds before you unlock anything. If the behavior is a speech you use to keep people close, the cue might be the fear that silence means rejection. Let the silence last one breath longer than the loop prefers. If the behavior is disappearing, the cue might be the first sign that someone is disappointed. Send one plain sentence instead of a vanishing act. These are not transformations. They are interruptions. An interruption teaches the body that relief can arrive by a second door. The old door does not brick itself shut. It just stops being the only one.`,
  },
  {
    label: "A smaller next repetition",
    narration: `So here is a practice you can actually finish. Pick one loop, not your whole personality. Name the cue in physical language. Tight jaw. Hot face. The reach. The joke. Name the relief in one line. I get to feel done. I get to feel safe. I get to feel chosen. Then choose a smaller repetition for the next time the cue shows up. Smaller, not pure. Ten minutes instead of none. One honest sentence instead of the full speech. A walk to the door and back instead of the old exit. Write it down before you need it, because in the moment the loop will offer you a better argument than any video can. The Human Pattern is going to keep making films like this. Ten minutes. One loop. No promise that you will become unrecognizable. Only a clearer look at the sequence, and a smaller door beside the one you already know. If you recognized yourself in any of these beats, that recognition is not the end of the pattern. It is the first time the pattern had to share the room.`,
  },
];

function loadEnvFile(filePath: string) {
  return fs.readFile(filePath, "utf8").then((text) => {
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let value = trimmed.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (!process.env[key]) process.env[key] = value;
    }
  });
}

function walkInline(value: unknown, found: string[]) {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const entry of value) walkInline(entry, found);
    return;
  }
  const record = value as Record<string, unknown>;
  const inline = record["inlineData"] ?? record["inline_data"];
  if (inline && typeof inline === "object" && !Array.isArray(inline)) {
    const data = (inline as Record<string, unknown>)["data"];
    if (typeof data === "string" && data.length > 80) found.push(data);
  }
  for (const entry of Object.values(record)) walkInline(entry, found);
}

async function generateSceneArt(prompt: string, dest: string): Promise<"gemini" | "plate"> {
  const apiKey = process.env["GEMINI_API_KEY"];
  if (apiKey) {
    try {
      const response = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Api-Revision": "2026-05-20",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          model: "gemini-2.5-flash-image",
          input: `${prompt}\n\nWidescreen 16:9 illustration. No visible text, letters, numbers, watermarks, or logos.`,
        }),
      });
      if (response.ok) {
        const payload = (await response.json()) as unknown;
        const blobs: string[] = [];
        walkInline(payload, blobs);
        const encoded = blobs[0]?.replace(/\s/g, "");
        if (encoded && /^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
          const bytes = Buffer.from(encoded, "base64");
          if (bytes.length > 1000) {
            await fs.writeFile(dest, bytes);
            return "gemini";
          }
        }
      }
    } catch {
      // Designed plates keep the episode renderable when the image model is unavailable.
    }
  }
  const title = prompt.split(".")[0]?.slice(0, 42) ?? "The Human Pattern";
  await execFileAsync("ffmpeg", [
    "-y",
    "-f",
    "lavfi",
    "-i",
    "color=c=0x1c1410:s=1280x720:d=1",
    "-frames:v",
    "1",
    "-vf",
    [
      "drawbox=x=80:y=80:w=1120:h=560:color=0x3f2a22@0.95:t=fill",
      "drawbox=x=80:y=80:w=14:h=560:color=0xd6a15a@1:t=fill",
      `drawtext=fontfile='C\\:/Windows/Fonts/georgia.ttf':text='THE HUMAN PATTERN':fontcolor=0xd6a15a:fontsize=28:x=130:y=140`,
      `drawtext=fontfile='C\\:/Windows/Fonts/georgia.ttf':text='${title.replace(/[:'%]/g, " ")}':fontcolor=white:fontsize=42:x=130:y=320`,
    ].join(","),
    dest,
  ]);
  return "plate";
}

async function probeDuration(filePath: string): Promise<number> {
  const { stdout } = await execFileAsync("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "format=duration",
    "-of",
    "default=noprint_wrappers=1:nokey=1",
    filePath,
  ]);
  const duration = Number(stdout.trim());
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error("Could not read the narration duration.");
  }
  return duration;
}

async function main() {
  await loadEnvFile(path.join(root, ".env"));
  await fs.mkdir(workDir, { recursive: true });
  const narration = SCENES.map((scene) => scene.narration.trim()).join("\n\n");
  const words = narration.split(/\s+/).filter(Boolean).length;
  console.log(`[human-pattern] Narration words: ${words}`);

  const voicePath = path.join(workDir, "narration.mp3");
  let rate = "-8%";
  let cues = [] as Awaited<ReturnType<typeof synthesizeEdgeTts>>["subtitleCues"];
  for (let attempt = 0; attempt < 3; attempt++) {
    const spoken = await synthesizeEdgeTts(narration, "edge-en-US-ChristopherNeural", { rate });
    await fs.writeFile(voicePath, spoken.bytes);
    cues = spoken.subtitleCues;
    const duration = await probeDuration(voicePath);
    console.log(`[human-pattern] Voice duration ${duration.toFixed(1)}s at rate ${rate}`);
    if (duration >= 570 && duration <= 650) break;
    if (duration < 570) rate = duration < 520 ? "-18%" : "-12%";
    else rate = duration > 700 ? "+8%" : "+4%";
  }
  const duration = await probeDuration(voicePath);
  const weights = SCENES.map((scene) => scene.narration.split(/\s+/).filter(Boolean).length);
  const weightTotal = weights.reduce((sum, value) => sum + value, 0);
  let cursor = 0;
  const imageSources: string[] = [];
  const scenes = [];
  for (let index = 0; index < SCENES.length; index++) {
    const scene = SCENES[index]!;
    const isLast = index === SCENES.length - 1;
    const share = weights[index]! / weightTotal;
    const start = cursor;
    const end = isLast ? duration : cursor + duration * share;
    cursor = end;
    const sceneDuration = Math.max(1, end - start);
    const imagePath = path.join(workDir, `scene-${String(index + 1).padStart(2, "0")}.png`);
    const source = await generateSceneArt(
      `Editorial illustration for a documentary about human behavior. Scene: ${scene.label}. Warm paper, ink line, muted ochre and charcoal. One clear human gesture, quiet room, no distorted anatomy, no text.`,
      imagePath,
    );
    imageSources.push(source);
    console.log(`[human-pattern] Scene ${index + 1} art: ${source}`);
    scenes.push({
      id: `scene-${index + 1}`,
      scene_number: index + 1,
      duration_seconds: Math.round(sceneDuration * 100) / 100,
      start_seconds: Math.round(start * 100) / 100,
      end_seconds: Math.round(end * 100) / 100,
      narration: scene.narration.trim(),
      image_path: imagePath,
      image_prompt: scene.label,
      camera_motion: "static" as const,
      transition: "crossfade" as const,
      transition_duration_seconds: 0.4,
      caption_words: buildSceneCaptionChunks(cues, start, end, scene.narration, sceneDuration, 4),
      motion_graphic_text: scene.label.slice(0, 42),
    });
  }

  const now = new Date().toISOString();
  const timeline: Timeline = TimelineSchema.parse({
    schema_version: "1.0.0",
    project_id: EPISODE.projectId,
    project_title: `${EPISODE.channel}: ${EPISODE.title}`,
    created_at: now,
    updated_at: now,
    target_duration_seconds: duration,
    settings: {
      width: 1280,
      height: 720,
      fps: 24,
      aspect_ratio: "16:9",
      burn_captions: true,
      kinetic_captions: true,
      caption_position: "bottom",
      caption_style: "box",
      caption_size: "md",
      audio_polish: true,
      music_volume: 0,
      visual_polish: true,
      visual_finish: "warm_paper",
      auto_sfx: false,
      ai_motion_graphics: false,
      video_bitrate: "4M",
      audio_bitrate: "192k",
      video_codec: "libx264",
      audio_codec: "aac",
      quality_preset: "ultrafast",
    },
    scenes,
    audio_tracks: [
      {
        id: "voice",
        type: "voiceover",
        file_path: voicePath,
        volume: 1,
        start_time_seconds: 0,
        fade_in_seconds: 0.2,
        fade_out_seconds: 0.6,
      },
    ],
    output_filename: "the-loop-you-call-a-personality.mp4",
  });

  const result = await renderTimeline({
    timeline,
    outputDir: workDir,
    onProgress: (progress) => {
      console.log(`[human-pattern] ${progress.percent}% ${progress.message}`);
    },
  });
  console.log(
    `[human-pattern] Finished ${result.outputVideoPath} (${result.durationSeconds.toFixed(1)}s, art: ${imageSources.join(",")})`,
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Episode render failed.");
  process.exitCode = 1;
});
