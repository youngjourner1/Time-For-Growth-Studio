import fs from "node:fs/promises";
import path from "node:path";
import { validateTimeline, type Timeline } from "./timeline.ts";

export async function persistRenderInputs({
  timeline,
  outputDir,
  jobId,
}: {
  timeline: Timeline;
  outputDir: string;
  jobId: string;
}): Promise<{ timeline: Timeline; inputFilePath: string }> {
  if (!/^[a-zA-Z0-9_-]{1,120}$/.test(jobId)) {
    throw new Error("Render job ID contains unsupported path characters.");
  }
  const inputDir = path.join(outputDir, ".job_inputs", jobId);
  await fs.mkdir(inputDir, { recursive: true });
  const persisted = JSON.parse(JSON.stringify(timeline)) as Timeline;
  const copiedPaths = new Map<string, string>();

  const copyInput = async (sourcePath: string, name: string): Promise<string> => {
    const resolvedSource = path.resolve(sourcePath);
    const existing = copiedPaths.get(resolvedSource);
    if (existing) return existing;
    const stat = await fs.stat(resolvedSource);
    if (!stat.isFile()) throw new Error(`Render input is not a file: ${path.basename(sourcePath)}`);
    const extension = path.extname(sourcePath).replace(/[^.a-zA-Z0-9]/g, "") || ".bin";
    const destination = path.join(inputDir, `${name}${extension}`);
    await fs.copyFile(resolvedSource, destination);
    copiedPaths.set(resolvedSource, destination);
    return destination;
  };

  for (let index = 0; index < persisted.scenes.length; index++) {
    const scene = persisted.scenes[index]!;
    scene.image_path = await copyInput(scene.image_path, `scene-${index + 1}`);
  }
  for (let index = 0; index < persisted.audio_tracks.length; index++) {
    const track = persisted.audio_tracks[index]!;
    track.file_path = await copyInput(track.file_path, `audio-${index + 1}`);
  }

  const inputFilePath = path.join(inputDir, "timeline.json");
  await fs.writeFile(inputFilePath, JSON.stringify(persisted, null, 2), "utf8");
  return { timeline: persisted, inputFilePath };
}

export async function loadPersistedRenderTimeline(inputFilePath: string): Promise<Timeline> {
  const content = await fs.readFile(inputFilePath, "utf8");
  const parsed = validateTimeline(JSON.parse(content));
  if (!parsed.success) {
    throw new Error(`Saved render input is invalid: ${parsed.errors.join("; ")}`);
  }
  return parsed.data;
}
