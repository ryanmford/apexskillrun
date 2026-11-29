import { describe, it, expect } from "vitest";
import {
  type Annotation,
  clampDecimalValue,
  mapCanvasClickToNormalizedPoint,
  shouldClearLastFrozen,
  findFreezeTrigger,
  isAnnotationVisibleOnFrame,
  sortAnnotationsByTime,
  formatAnnotatorTimer,
  stepFrameTime,
  buildHdRenderNodeScript,
} from "../annotator-utils";

const sampleAnnotations: Annotation[] = [
  {
    id: "a2",
    type: "stop-block",
    points: [
      { x: 0.2, y: 0.2 },
      { x: 0.4, y: 0.4 },
    ],
    time: 4.5,
    freezeDuration: 0.66,
    color: "#ff3838",
    lineWidth: 4,
  },
  {
    id: "a1",
    type: "start-block",
    points: [
      { x: 0.1, y: 0.1 },
      { x: 0.3, y: 0.3 },
    ],
    time: 1.25,
    freezeDuration: 0.66,
    color: "#3ae374",
    lineWidth: 4,
  },
];

describe("ASR Video Annotator Utilities", () => {
  it("clamps decimal inputs and falls back on non-numeric values", () => {
    expect(clampDecimalValue("2.45", 1, 0, 10)).toBeCloseTo(2.45, 4);
    expect(clampDecimalValue("-3", 1, 0, 10)).toBe(0);
    expect(clampDecimalValue("25", 1, 0, 10)).toBe(10);
    expect(clampDecimalValue("abc", 1.5, 0, 10)).toBe(1.5);
  });

  it("maps letterboxed and pillarboxed canvas clicks to normalized [0, 1] coordinates", () => {
    // 16:9 video (1920x1080) inside 800x800 square container -> letterbox top/bottom
    // renderedW = 800, renderedH = 450, imgOffsetY = 175
    const centerLetterbox = mapCanvasClickToNormalizedPoint(
      400,
      400,
      800,
      800,
      1920,
      1080,
    );
    expect(centerLetterbox).not.toBeNull();
    expect(centerLetterbox!.x).toBeCloseTo(0.5, 4);
    expect(centerLetterbox!.y).toBeCloseTo(0.5, 4);

    // Click inside top letterbox bar (y = 50 < 175) -> rejected
    expect(
      mapCanvasClickToNormalizedPoint(400, 50, 800, 800, 1920, 1080),
    ).toBeNull();

    // 9:16 portrait video (1080x1920) inside 800x800 square container -> pillarbox left/right
    // renderedW = 450, renderedH = 800, imgOffsetX = 175
    const topLeftPillar = mapCanvasClickToNormalizedPoint(
      175,
      0,
      800,
      800,
      1080,
      1920,
    );
    expect(topLeftPillar).not.toBeNull();
    expect(topLeftPillar!.x).toBeCloseTo(0, 4);
    expect(topLeftPillar!.y).toBeCloseTo(0, 4);

    // Click inside left pillarbox bar (x = 50 < 175) -> rejected
    expect(
      mapCanvasClickToNormalizedPoint(50, 400, 800, 800, 1080, 1920),
    ).toBeNull();

    // Invalid dimensions
    expect(mapCanvasClickToNormalizedPoint(10, 10, 0, 100, 1920, 1080)).toBeNull();
  });

  it("evaluates freeze triggers, organic scrub resets, and frame visibility", () => {
    const sorted = sortAnnotationsByTime(sampleAnnotations);
    expect(sorted.map((a) => a.id)).toEqual(["a1", "a2"]);
    // Non-mutating check
    expect(sampleAnnotations[0].id).toBe("a2");

    expect(findFreezeTrigger(sorted, 1.28, null)?.id).toBe("a1");
    expect(findFreezeTrigger(sorted, 1.28, "a1")).toBeUndefined();
    expect(findFreezeTrigger(sorted, 1.4, null)).toBeUndefined();

    expect(shouldClearLastFrozen(sorted, 1.35, "a1")).toBe(false);
    expect(shouldClearLastFrozen(sorted, 1.5, "a1")).toBe(true);
    expect(shouldClearLastFrozen(sorted, 1.25, "deleted-id")).toBe(true);

    expect(isAnnotationVisibleOnFrame(sorted[0], 1.25, false, "a1")).toBe(false);
    expect(isAnnotationVisibleOnFrame(sorted[0], 1.25, true, "a1")).toBe(true);
    expect(isAnnotationVisibleOnFrame(sorted[0], 1.28, true, null)).toBe(true);
    expect(isAnnotationVisibleOnFrame(sorted[0], 2.0, true, null)).toBe(false);
  });

  it("formats timers to 2 decimals and steps frame timestamps safely", () => {
    expect(formatAnnotatorTimer(0)).toBe("0.00s");
    expect(formatAnnotatorTimer(12.345)).toBe("12.35s");
    expect(formatAnnotatorTimer(64.5)).toBe("1:04.50");

    expect(stepFrameTime(1.0, 1, 30, 10)).toBeCloseTo(1 + 1 / 30, 5);
    expect(stepFrameTime(0.01, -5, 30, 10)).toBe(0);
    expect(stepFrameTime(9.99, 5, 30, 10)).toBe(10);
  });

  it("generates a real standalone Node.js HD render script using execFileSync and @resvg/resvg-js", () => {
    const script = buildHdRenderNodeScript(sampleAnnotations, "clip_raw.mov", 60);
    expect(script).toContain('import { execFileSync } from "node:child_process"');
    expect(script).toContain('import { Resvg } from "@resvg/resvg-js"');
    expect(script).toContain('const INPUT_VIDEO = process.argv[2] || "clip_raw.mov"');
    expect(script).toContain("const TARGET_FPS = 60");
    // Ensure annotations are sorted chronologically in output (a1 before a2)
    expect(script.indexOf('"id": "a1"')).toBeLessThan(script.indexOf('"id": "a2"'));
  });
});
