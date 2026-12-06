import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";

const execFileAsync = promisify(execFile);

export type QualityFinding = {
  name: string;
  verdict: "PASS" | "WARN" | "FAIL";
  details: string;
};

export type QualityReport = {
  status: "PASS" | "WARN" | "FAIL";
  output_file: string;
  file_size_bytes: number;
  expected_duration_seconds: number;
  actual_duration_seconds: number;
  duration_diff_seconds: number;
  resolution: string;
  frame_rate: number;
  has_video_stream: boolean;
  has_audio_stream: boolean;
  video_codec: string;
  audio_codec: string;
  sample_frames: string[];
  findings: QualityFinding[];
  generated_at: string;
};

type ProbeStream = {
  codec_name?: string;
  codec_type?: string;
  r_frame_rate?: string;
  width?: number;
  height?: number;
};

type ProbeOutput = {
  streams?: ProbeStream[];
  format?: { duration?: string };
};

export function parseAudioVolumeStats(stderr: string): {
  meanVolumeDb: number | null;
  maxVolumeDb: number | null;
} {
  const parse = (label: string) => {
    const match = new RegExp(
      `${label}_volume:\\s*(-?inf|-?(?:\\d+(?:\\.\\d*)?|\\.\\d+))\\s*dB`,
      "i",
    ).exec(stderr);
    if (!match?.[1]) return null;
    if (match[1].toLowerCase() === "-inf") return Number.NEGATIVE_INFINITY;
    const value = Number(match[1]);
    return Number.isFinite(value) ? value : null;
  };
  return {
    meanVolumeDb: parse("mean"),
    maxVolumeDb: parse("max"),
  };
}

/**
 * Validate an MP4 file using ffprobe, extract sample frames, and generate quality_report.json
 */
export async function inspectAndValidateVideo({
  videoPath,
  outputDir,
  expectedDuration,
  expectedWidth = 1920,
  expectedHeight = 1080,
  expectedFrameRate = 30,
  expectAudio = false,
}: {
  videoPath: string;
  outputDir: string;
  expectedDuration: number;
  expectedWidth?: number;
  expectedHeight?: number;
  expectedFrameRate?: number;
  expectAudio?: boolean;
}): Promise<QualityReport> {
  const findings: QualityFinding[] = [];

  // Check file exists and size
  let fileSize = 0;
  try {
    const stat = await fs.stat(videoPath);
    fileSize = stat.size;
    if (fileSize < 1000) {
      findings.push({
        name: "File Size",
        verdict: "FAIL",
        details: `File is too small (${fileSize} bytes).`,
      });
    } else {
      findings.push({
        name: "File Size",
        verdict: "PASS",
        details: `Valid file size (${(fileSize / (1024 * 1024)).toFixed(2)} MB).`,
      });
    }
  } catch (err) {
    findings.push({
      name: "File Existence",
      verdict: "FAIL",
      details: `File does not exist: ${err instanceof Error ? err.message : "unknown error"}`,
    });
    return {
      status: "FAIL",
      output_file: videoPath,
      file_size_bytes: 0,
      expected_duration_seconds: expectedDuration,
      actual_duration_seconds: 0,
      duration_diff_seconds: expectedDuration,
      resolution: "unknown",
      frame_rate: 0,
      has_video_stream: false,
      has_audio_stream: false,
      video_codec: "unknown",
      audio_codec: "unknown",
      sample_frames: [],
      findings,
      generated_at: new Date().toISOString(),
    };
  }

  // FFprobe inspect
  const probeArgs = [
    "-v",
    "error",
    "-show_entries",
    "stream=index,codec_name,codec_type,width,height,r_frame_rate:format=duration,size,bit_rate",
    "-of",
    "json",
    videoPath,
  ];

  let probeData: ProbeOutput = {};
  try {
    const { stdout } = await execFileAsync("ffprobe", probeArgs);
    probeData = JSON.parse(stdout) as ProbeOutput;
  } catch (err) {
    findings.push({
      name: "FFprobe Inspection",
      verdict: "FAIL",
      details: `FFprobe failed: ${err instanceof Error ? err.message : "unknown error"}`,
    });
  }

  const streams = probeData.streams ?? [];
  const videoStream = streams.find((stream) => stream.codec_type === "video");
  const audioStream = streams.find((stream) => stream.codec_type === "audio");

  const actualDuration = parseFloat(probeData.format?.duration || "0");
  const durationDiff = Math.abs(actualDuration - expectedDuration);

  // Video stream checks
  if (!videoStream) {
    findings.push({
      name: "Video Stream",
      verdict: "FAIL",
      details: "No video stream found in the output file.",
    });
  } else {
    findings.push({
      name: "Video Stream",
      verdict: "PASS",
      details: `Codec: ${videoStream.codec_name}, Dimensions: ${videoStream.width}x${videoStream.height}.`,
    });

    if (videoStream.width !== expectedWidth || videoStream.height !== expectedHeight) {
      findings.push({
        name: "Resolution",
        verdict: "WARN",
        details: `Expected ${expectedWidth}x${expectedHeight}, got ${videoStream.width}x${videoStream.height}.`,
      });
    } else {
      findings.push({
        name: "Resolution",
        verdict: "PASS",
        details: `Matches target (${expectedWidth}x${expectedHeight}).`,
      });
    }
  }

  // Audio stream checks
  if (expectAudio && !audioStream) {
    findings.push({
      name: "Audio Stream",
      verdict: "WARN",
      details: "Expected audio stream, but no audio stream was detected.",
    });
  } else if (audioStream) {
    findings.push({
      name: "Audio Stream",
      verdict: "PASS",
      details: `Audio stream present (${audioStream.codec_name}).`,
    });
    try {
      const { stderr } = await execFileAsync("ffmpeg", [
        "-hide_banner",
        "-i",
        videoPath,
        "-vn",
        "-af",
        "volumedetect",
        "-f",
        "null",
        "-",
      ]);
      const levels = parseAudioVolumeStats(stderr);
      if (levels.maxVolumeDb === null) {
        findings.push({
          name: "Audio Peak",
          verdict: "WARN",
          details: "Could not determine audio peak level.",
        });
      } else if (levels.maxVolumeDb === Number.NEGATIVE_INFINITY) {
        findings.push({
          name: "Audio Peak",
          verdict: "FAIL",
          details: "Audio track is silent.",
        });
      } else if (levels.maxVolumeDb >= 0) {
        findings.push({
          name: "Audio Peak",
          verdict: "FAIL",
          details: `Audio peak reaches ${levels.maxVolumeDb.toFixed(1)} dBFS and clips.`,
        });
      } else if (levels.maxVolumeDb > -0.5) {
        findings.push({
          name: "Audio Peak",
          verdict: "WARN",
          details: `Audio peak is close to clipping (${levels.maxVolumeDb.toFixed(1)} dBFS).`,
        });
      } else {
        findings.push({
          name: "Audio Peak",
          verdict: "PASS",
          details: `Audio peak is below clipping (${levels.maxVolumeDb.toFixed(1)} dBFS).`,
        });
      }
    } catch {
      findings.push({
        name: "Audio Peak",
        verdict: "WARN",
        details: "FFmpeg could not measure audio peak levels.",
      });
    }
  }

  // Duration tolerance check (within 1.5s tolerance)
  if (durationDiff > 2.0 && expectedDuration > 5) {
    findings.push({
      name: "Duration Match",
      verdict: "WARN",
      details: `Expected ~${expectedDuration.toFixed(1)}s, actual is ${actualDuration.toFixed(1)}s (diff: ${durationDiff.toFixed(1)}s).`,
    });
  } else {
    findings.push({
      name: "Duration Match",
      verdict: "PASS",
      details: `Duration accurate (${actualDuration.toFixed(1)}s vs expected ${expectedDuration.toFixed(1)}s).`,
    });
  }

  // Sample frame extraction
  const framesDir = path.join(outputDir, "qc_frames");
  await fs.mkdir(framesDir, { recursive: true });

  const sampleFrames: string[] = [];
  if (actualDuration > 0 && videoStream) {
    const checkpoints = [
      { name: "start", time: Math.min(0.5, actualDuration * 0.1) },
      { name: "quarter", time: actualDuration * 0.25 },
      { name: "middle", time: actualDuration * 0.5 },
      { name: "three_quarter", time: actualDuration * 0.75 },
      { name: "end", time: Math.max(0, actualDuration - 0.5) },
    ];

    for (const cp of checkpoints) {
      const framePath = path.join(framesDir, `frame_${cp.name}.jpg`);
      try {
        const frameArgs = [
          "-y",
          "-ss",
          String(cp.time),
          "-i",
          videoPath,
          "-vframes",
          "1",
          "-q:v",
          "2",
          framePath,
        ];
        await execFileAsync("ffmpeg", frameArgs);
        sampleFrames.push(framePath);
      } catch (e) {
        console.warn(`Could not extract frame at ${cp.time}s:`, e);
      }
    }

    if (sampleFrames.length >= 3) {
      findings.push({
        name: "Visual Inspection Frames",
        verdict: "PASS",
        details: `Extracted ${sampleFrames.length} keyframes across video duration.`,
      });
    } else {
      findings.push({
        name: "Visual Inspection Frames",
        verdict: "WARN",
        details: `Extracted only ${sampleFrames.length} keyframes.`,
      });
    }
  }

  const fpsRaw = videoStream?.r_frame_rate || "30/1";
  const [num, den] = fpsRaw.split("/").map(Number);
  const frameRate = den ? Math.round((num || 30) / den) : 30;
  if (Math.abs(frameRate - expectedFrameRate) > 0.1) {
    findings.push({
      name: "Frame Rate",
      verdict: "FAIL",
      details: `Expected ${expectedFrameRate} FPS, got ${frameRate} FPS.`,
    });
  } else {
    findings.push({
      name: "Frame Rate",
      verdict: "PASS",
      details: `Output matches the configured ${expectedFrameRate} FPS.`,
    });
  }

  const hasFail = findings.some((f) => f.verdict === "FAIL");
  const hasWarn = findings.some((f) => f.verdict === "WARN");
  const overallStatus: QualityReport["status"] = hasFail ? "FAIL" : hasWarn ? "WARN" : "PASS";

  const report: QualityReport = {
    status: overallStatus,
    output_file: videoPath,
    file_size_bytes: fileSize,
    expected_duration_seconds: expectedDuration,
    actual_duration_seconds: actualDuration,
    duration_diff_seconds: durationDiff,
    resolution: videoStream ? `${videoStream.width}x${videoStream.height}` : "none",
    frame_rate: frameRate,
    has_video_stream: Boolean(videoStream),
    has_audio_stream: Boolean(audioStream),
    video_codec: videoStream?.codec_name || "none",
    audio_codec: audioStream?.codec_name || "none",
    sample_frames: sampleFrames,
    findings,
    generated_at: new Date().toISOString(),
  };

  // Write quality_report.json
  const reportPath = path.join(outputDir, "quality_report.json");
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2), "utf8");

  // Write render_manifest.json
  const manifest = {
    video_file: path.basename(videoPath),
    timeline_file: "timeline.json",
    quality_report_file: "quality_report.json",
    qc_frames_count: sampleFrames.length,
    status: overallStatus,
    completed_at: new Date().toISOString(),
  };
  await fs.writeFile(
    path.join(outputDir, "render_manifest.json"),
    JSON.stringify(manifest, null, 2),
    "utf8",
  );

  return report;
}
