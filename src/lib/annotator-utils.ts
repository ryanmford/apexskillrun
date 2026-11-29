export type AnnotationTool = "laser" | "start-block" | "stop-block";

export interface NormalizedPoint {
  x: number;
  y: number;
}

export interface Annotation {
  id: string;
  type: AnnotationTool;
  points: NormalizedPoint[]; // Normalized coordinates 0-1
  time: number;
  freezeDuration: number;
  color: string;
  lineWidth: number;
}

/**
 * Parses a decimal string and clamps it within optional [min, max] bounds.
 * Falls back cleanly when input is empty or non-numeric.
 */
export function clampDecimalValue(
  raw: string,
  fallback: number,
  min?: number,
  max?: number,
): number {
  const parsed = parseFloat(raw);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  let clamped = parsed;
  if (min !== undefined && clamped < min) clamped = min;
  if (max !== undefined && clamped > max) clamped = max;
  return clamped;
}

/**
 * Maps a click position inside an `object-contain` canvas element to normalized [0, 1] video
 * coordinates, accounting for top/bottom letterboxing or left/right pillarboxing.
 * Returns null if the click falls inside letterbox/pillarbox bars or dimensions are invalid.
 */
export function mapCanvasClickToNormalizedPoint(
  offsetX: number,
  offsetY: number,
  rectWidth: number,
  rectHeight: number,
  bufferWidth: number,
  bufferHeight: number,
): NormalizedPoint | null {
  if (
    !Number.isFinite(offsetX) ||
    !Number.isFinite(offsetY) ||
    rectWidth <= 0 ||
    rectHeight <= 0 ||
    bufferWidth <= 0 ||
    bufferHeight <= 0
  ) {
    return null;
  }

  const canvasAsp = bufferWidth / bufferHeight;
  const rectAsp = rectWidth / rectHeight;

  let renderedW = rectWidth;
  let renderedH = rectHeight;
  let imgOffsetX = 0;
  let imgOffsetY = 0;

  if (canvasAsp > rectAsp) {
    // Letterbox top/bottom
    renderedH = rectWidth / canvasAsp;
    imgOffsetY = (rectHeight - renderedH) / 2;
  } else {
    // Pillarbox left/right
    renderedW = rectHeight * canvasAsp;
    imgOffsetX = (rectWidth - renderedW) / 2;
  }

  if (renderedW <= 0 || renderedH <= 0) return null;

  const x = (offsetX - imgOffsetX) / renderedW;
  const y = (offsetY - imgOffsetY) / renderedH;

  if (x < 0 || x > 1 || y < 0 || y > 1) return null;
  return { x, y };
}

/**
 * Returns true if the playhead has moved far enough away from the last frozen checkpoint
 * (or the checkpoint was removed) to allow future freeze triggers.
 */
export function shouldClearLastFrozen(
  annotations: Annotation[],
  currentTime: number,
  lastFrozenId: string | null,
  resetDistanceSec = 0.2,
): boolean {
  if (!lastFrozenId) return false;
  const lastFrozenAnn = annotations.find((a) => a.id === lastFrozenId);
  if (!lastFrozenAnn) return true;
  return Math.abs(currentTime - lastFrozenAnn.time) > resetDistanceSec;
}

/**
 * Finds the next annotation that should trigger a freeze frame at `currentTime`.
 */
export function findFreezeTrigger(
  annotations: Annotation[],
  currentTime: number,
  lastFrozenId: string | null,
  windowSec = 0.1,
): Annotation | undefined {
  return annotations.find(
    (a) =>
      currentTime >= a.time &&
      currentTime < a.time + windowSec &&
      lastFrozenId !== a.id,
  );
}

/**
 * Determines whether an annotation overlay should be painted on the current video frame.
 */
export function isAnnotationVisibleOnFrame(
  ann: Annotation,
  currentTime: number,
  isPaused: boolean,
  lastFrozenId: string | null,
  scrubToleranceSec = 0.05,
): boolean {
  if (!isPaused) return false;
  if (lastFrozenId === ann.id) return true;
  return Math.abs(currentTime - ann.time) <= scrubToleranceSec;
}

/**
 * Returns a new chronologically sorted array of annotations without mutating the input.
 */
export function sortAnnotationsByTime(annotations: Annotation[]): Annotation[] {
  return [...annotations].sort((a, b) => a.time - b.time);
}

/**
 * Formats a video timestamp to 2 decimal places (`0.00s` or `1:04.25`).
 */
export function formatAnnotatorTimer(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  if (safe >= 60) {
    const mins = Math.floor(safe / 60);
    const rem = safe - mins * 60;
    return `${mins}:${rem.toFixed(2).padStart(5, "0")}`;
  }
  return `${safe.toFixed(2)}s`;
}

/**
 * Steps a video timestamp forward or backward by `deltaFrames` at the given `fps`,
 * clamped to `[0, duration]` when a positive duration is supplied.
 */
export function stepFrameTime(
  currentTime: number,
  deltaFrames: number,
  fps = 30,
  duration?: number,
): number {
  const safeFps = fps > 0 && Number.isFinite(fps) ? fps : 30;
  const safeCurrent = Number.isFinite(currentTime) ? currentTime : 0;
  const next = safeCurrent + deltaFrames / safeFps;
  const floored = Math.max(0, next);
  if (duration !== undefined && Number.isFinite(duration) && duration >= 0) {
    return Math.min(duration, floored);
  }
  return floored;
}

/**
 * Generates a standalone Node.js HD render script that probes source video
 * dimensions/audio via ffprobe, rasterizes vector SVG annotation overlays at
 * native resolution with @resvg/resvg-js, splices freeze frames, and encodes a
 * clean MP4 using ffmpeg via execFileSync argument arrays.
 */
export function buildHdRenderNodeScript(
  annotations: Annotation[],
  inputFilename = "video.mp4",
  fps: 30 | 60 = 60,
): string {
  const safeInput = (inputFilename || "video.mp4").replace(/[\r\n]/g, "").trim() || "video.mp4";
  const sorted = sortAnnotationsByTime(annotations).map((a) => ({
    id: a.id,
    type: a.type,
    time: Number(a.time.toFixed(3)),
    freezeDuration: Number(Math.max(0, a.freezeDuration).toFixed(3)),
    color: /^#[0-9a-fA-F]{3,8}$/.test(a.color) ? a.color : "#a855f7",
    lineWidth: Number.isFinite(a.lineWidth) ? Math.max(1, Math.min(30, a.lineWidth)) : 4,
    points: a.points.map((p) => ({
      x: Number(Math.max(0, Math.min(1, p.x)).toFixed(6)),
      y: Number(Math.max(0, Math.min(1, p.y)).toFixed(6)),
    })),
  }));

  const payloadJson = JSON.stringify(sorted, null, 2);
  const inputLiteral = JSON.stringify(safeInput);

  return `#!/usr/bin/env node
/**
 * APEX SKILL RUN — Offline HD Annotation Render Pipeline
 *
 * Requirements:
 *   1. ffmpeg & ffprobe installed on PATH (brew install ffmpeg / apt install ffmpeg)
 *   2. Place this file next to your source video: ${safeInput}
 *   3. Install SVG rasterizer once: npm install @resvg/resvg-js
 *   4. Run: node asr_hd_render.mjs [optional-input-video]
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Resvg } from "@resvg/resvg-js";

const INPUT_VIDEO = process.argv[2] || ${inputLiteral};
const TARGET_FPS = ${fps};
const OUTPUT_VIDEO = path.basename(INPUT_VIDEO, path.extname(INPUT_VIDEO)) + "_asr_annotated.mp4";

const ANNOTATIONS = ${payloadJson};

function run(cmd, args) {
  return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function probeVideo(filePath) {
  const raw = run("ffprobe", [
    "-v", "error",
    "-show_streams",
    "-show_format",
    "-of", "json",
    filePath,
  ]);
  const info = JSON.parse(raw);
  const vStream = (info.streams || []).find((s) => s.codec_type === "video");
  const aStream = (info.streams || []).find((s) => s.codec_type === "audio");
  if (!vStream) throw new Error("No video stream found in " + filePath);
  return {
    width: Number(vStream.width),
    height: Number(vStream.height),
    duration: Number(info.format?.duration || vStream.duration || 0),
    hasAudio: Boolean(aStream),
  };
}

function buildOverlaySvg(ann, w, h) {
  const pts = ann.points.map((p) => (p.x * w).toFixed(2) + "," + (p.y * h).toFixed(2)).join(" ");
  const strokeW = Math.max(2, Math.round((ann.lineWidth || 4) * (w / 1280)));
  const shape =
    ann.type === "laser" || ann.points.length < 3
      ? '<polyline points="' + pts + '" fill="none" stroke="' + ann.color + '" stroke-width="' + strokeW + '" stroke-linecap="round" stroke-linejoin="round" />'
      : '<polygon points="' + pts + '" fill="' + ann.color + '" fill-opacity="0.25" stroke="' + ann.color + '" stroke-width="' + strokeW + '" stroke-linejoin="round" />';
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">',
    "  " + shape,
    "</svg>",
  ].join("\\n");
}

function main() {
  if (!fs.existsSync(INPUT_VIDEO)) {
    console.error("Source video not found:", INPUT_VIDEO);
    process.exit(1);
  }
  const meta = probeVideo(INPUT_VIDEO);
  console.log(\`Probed \${INPUT_VIDEO}: \${meta.width}x\${meta.height}, \${meta.duration.toFixed(2)}s, audio=\${meta.hasAudio}\`);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "asr-render-"));
  const segmentPaths = [];

  try {
    let cursor = 0;
    let segIdx = 0;

    const addVideoSegment = (startSec, endSec) => {
      if (endSec - startSec < 0.02) return;
      const segFile = path.join(tmpDir, \`seg_\${String(segIdx++).padStart(3, "0")}.mp4\`);
      const args = [
        "-y",
        "-ss", startSec.toFixed(3),
        "-to", endSec.toFixed(3),
        "-i", INPUT_VIDEO,
        "-r", String(TARGET_FPS),
        "-c:v", "libx264",
        "-preset", "medium",
        "-crf", "16",
        "-pix_fmt", "yuv420p",
      ];
      if (meta.hasAudio) {
        args.push("-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2");
      } else {
        args.push("-an");
      }
      args.push(segFile);
      run("ffmpeg", args);
      segmentPaths.push(segFile);
    };

    for (const ann of ANNOTATIONS) {
      const t = Math.max(0, Math.min(meta.duration, ann.time));
      addVideoSegment(cursor, t);

      if (ann.freezeDuration > 0.02 && ann.points.length >= 2) {
        const framePng = path.join(tmpDir, \`frame_\${segIdx}.png\`);
        const overlayPng = path.join(tmpDir, \`overlay_\${segIdx}.png\`);
        const freezeMp4 = path.join(tmpDir, \`seg_\${String(segIdx++).padStart(3, "0")}.mp4\`);

        run("ffmpeg", [
          "-y",
          "-ss", t.toFixed(3),
          "-i", INPUT_VIDEO,
          "-frames:v", "1",
          framePng,
        ]);

        const svg = buildOverlaySvg(ann, meta.width, meta.height);
        const resvg = new Resvg(svg, { fitTo: { mode: "width", value: meta.width } });
        fs.writeFileSync(overlayPng, resvg.render().asPng());

        const freezeArgs = [
          "-y",
          "-loop", "1", "-t", ann.freezeDuration.toFixed(3), "-i", framePng,
          "-loop", "1", "-t", ann.freezeDuration.toFixed(3), "-i", overlayPng,
        ];
        if (meta.hasAudio) {
          freezeArgs.push(
            "-f", "lavfi", "-t", ann.freezeDuration.toFixed(3),
            "-i", "anullsrc=channel_layout=stereo:sample_rate=48000",
          );
        }
        freezeArgs.push(
          "-filter_complex", "[0:v][1:v]overlay=0:0:shortest=1[v]",
          "-map", "[v]",
        );
        if (meta.hasAudio) {
          freezeArgs.push("-map", "2:a", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2");
        } else {
          freezeArgs.push("-an");
        }
        freezeArgs.push(
          "-r", String(TARGET_FPS),
          "-c:v", "libx264",
          "-preset", "medium",
          "-crf", "16",
          "-pix_fmt", "yuv420p",
          "-shortest",
          freezeMp4,
        );
        run("ffmpeg", freezeArgs);
        segmentPaths.push(freezeMp4);
      }

      cursor = t;
    }

    addVideoSegment(cursor, meta.duration);

    const concatListPath = path.join(tmpDir, "concat.txt");
    const concatContent = segmentPaths
      .map((p) => "file '" + p.replace(/'/g, "'\\\\''") + "'")
      .join("\\n");
    fs.writeFileSync(concatListPath, concatContent, "utf8");

    run("ffmpeg", [
      "-y",
      "-f", "concat",
      "-safe", "0",
      "-i", concatListPath,
      "-c", "copy",
      "-movflags", "+faststart",
      OUTPUT_VIDEO,
    ]);

    console.log("Rendered HD video:", OUTPUT_VIDEO);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main();
`;
}

