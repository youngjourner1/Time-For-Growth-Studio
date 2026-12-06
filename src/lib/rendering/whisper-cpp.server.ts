import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

const execFileAsync = promisify(execFile);

export type WhisperCppConfig = {
  binary: string;
  model: string;
  language: string;
};

export function resolveWhisperCppConfig(
  env: NodeJS.ProcessEnv = process.env,
): WhisperCppConfig | null {
  const binary = env["WHISPER_CPP_BINARY"]?.trim();
  const model = env["WHISPER_CPP_MODEL"]?.trim();
  if (!binary && !model) return null;
  if (!binary || !model) {
    throw new Error("Configure both WHISPER_CPP_BINARY and WHISPER_CPP_MODEL.");
  }
  if (!path.isAbsolute(model)) {
    throw new Error("WHISPER_CPP_MODEL must be an absolute local model path.");
  }
  return {
    binary,
    model,
    language: env["WHISPER_CPP_LANGUAGE"]?.trim() || "auto",
  };
}

export async function transcribeWithWhisperCpp({
  audioPath,
  outputDir,
}: {
  audioPath: string;
  outputDir: string;
}): Promise<{ srt: string; provider: "whisper.cpp" } | null> {
  const config = resolveWhisperCppConfig();
  if (!config) return null;
  const [binaryStat, modelStat, audioStat] = await Promise.all([
    config.binary.includes(path.sep) ? fs.stat(config.binary) : Promise.resolve(null),
    fs.stat(config.model),
    fs.stat(audioPath),
  ]);
  if ((binaryStat && !binaryStat.isFile()) || !modelStat.isFile() || !audioStat.isFile()) {
    throw new Error("whisper.cpp binary, model, and audio inputs must be files.");
  }

  const outputBase = path.join(outputDir, `transcription-${randomUUID()}`);
  const args = ["-m", config.model, "-f", audioPath, "-osrt", "-of", outputBase];
  if (config.language !== "auto") args.push("-l", config.language);
  try {
    await execFileAsync(config.binary, args, {
      timeout: 10 * 60 * 1000,
      maxBuffer: 2 * 1024 * 1024,
    });
  } catch (error) {
    console.error(
      "[whisper.cpp] Local transcription failed:",
      error instanceof Error ? error.message : "Unexpected process error.",
    );
    throw new Error("Local whisper.cpp transcription failed; inspect server logs for details.");
  }

  const outputPath = `${outputBase}.srt`;
  const stat = await fs.stat(outputPath);
  if (!stat.isFile() || stat.size === 0 || stat.size > 2 * 1024 * 1024) {
    throw new Error("whisper.cpp produced an empty or oversized subtitle file.");
  }
  const srt = await fs.readFile(outputPath, "utf8");
  if (!/^\s*1\s*\r?\n\d{2}:\d{2}:\d{2}[,.]\d{3}\s+-->/m.test(srt)) {
    throw new Error("whisper.cpp output is not valid SRT.");
  }
  return { srt, provider: "whisper.cpp" };
}
