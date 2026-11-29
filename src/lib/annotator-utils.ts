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
