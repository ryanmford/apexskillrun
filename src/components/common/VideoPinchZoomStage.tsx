import React, { useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { cn, matchesMediaQuery } from "../../lib/core-utils";

export const VIDEO_ZOOM_MIN = 1;
export const VIDEO_ZOOM_MAX = 4;
export const VIDEO_ZOOM_SNAP_RESET = 1.08;
const PAN_SLOP_PX = 5;

export interface VideoZoomTransform {
  scale: number;
  tx: number;
  ty: number;
}

const IDENTITY_TRANSFORM: VideoZoomTransform = {
  scale: 1,
  tx: 0,
  ty: 0,
};

export function clampVideoZoomPan(
  scale: number,
  tx: number,
  ty: number,
  stageWidth: number,
  stageHeight: number,
): VideoZoomTransform {
  const clampedScale = Math.min(
    VIDEO_ZOOM_MAX,
    Math.max(VIDEO_ZOOM_MIN, Number.isFinite(scale) ? scale : 1),
  );
  if (clampedScale <= 1.001 || stageWidth <= 0 || stageHeight <= 0) {
    return { ...IDENTITY_TRANSFORM };
  }
  const maxTx = ((clampedScale - 1) * stageWidth) / 2;
  const maxTy = ((clampedScale - 1) * stageHeight) / 2;
  const safeTx = Number.isFinite(tx) ? tx : 0;
  const safeTy = Number.isFinite(ty) ? ty : 0;
  return {
    scale: clampedScale,
    tx: Math.min(maxTx, Math.max(-maxTx, safeTx)),
    ty: Math.min(maxTy, Math.max(-maxTy, safeTy)),
  };
}

export function computeFocalPinchTransform(params: {
  startTransform: VideoZoomTransform;
  startDistance: number;
  currentDistance: number;
  startMidOffsetX: number;
  startMidOffsetY: number;
  currentMidOffsetX: number;
  currentMidOffsetY: number;
  stageWidth: number;
  stageHeight: number;
}): VideoZoomTransform {
  const {
    startTransform,
    startDistance,
    currentDistance,
    startMidOffsetX,
    startMidOffsetY,
    currentMidOffsetX,
    currentMidOffsetY,
    stageWidth,
    stageHeight,
  } = params;

  const safeStartDist = Math.max(1, startDistance);
  const safeCurrentDist = Math.max(1, currentDistance);
  const safeStartScale = Math.max(VIDEO_ZOOM_MIN, startTransform.scale || 1);
  const targetScale = Math.min(
    VIDEO_ZOOM_MAX,
    Math.max(VIDEO_ZOOM_MIN, safeStartScale * (safeCurrentDist / safeStartDist)),
  );

  // Content coordinate under initial pinch midpoint stays locked under current midpoint
  const localX = (startMidOffsetX - startTransform.tx) / safeStartScale;
  const localY = (startMidOffsetY - startTransform.ty) / safeStartScale;
  const nextTx = currentMidOffsetX - localX * targetScale;
  const nextTy = currentMidOffsetY - localY * targetScale;

  return clampVideoZoomPan(targetScale, nextTx, nextTy, stageWidth, stageHeight);
}

interface PinchBaseline {
  startTransform: VideoZoomTransform;
  startDistance: number;
  startMidOffsetX: number;
  startMidOffsetY: number;
  stageWidth: number;
  stageHeight: number;
}

interface PanBaseline {
  startX: number;
  startY: number;
  startTx: number;
  startTy: number;
  stageWidth: number;
  stageHeight: number;
  moved: boolean;
}

interface VideoPinchZoomStageProps {
  resetKey?: string | number | null;
  className?: string;
  onZoomChange?: (isZoomed: boolean) => void;
  passthroughSingleFingerAt1x?: boolean;
  children: React.ReactNode;
}

/**
 * Zero-dependency sticky 1x–4x focal-point pinch-zoom & pan wrapper for direct `<video>`
 * playback (`ASRVideoModal` & `LocalVideoLightbox`).
 *
 * - At `1x`, `transform` is completely unset (`""`) and single-finger touches pass straight
 *   through untouched so native `<video controls>` (Play/Pause, scrubber, volume, fullscreen)
 *   and hardware compositing behave natively.
 * - Two-finger touch pinches (and trackpad `ctrlKey` wheel pinches) zoom smoothly around the
 *   focal point up to `4.0x` and stay sticky on release so athletes/verifiers can pause, scrub,
 *   or toggle `0.5x` slow-mo with one hand to audit footwork and surface contact.
 * - Single-finger drag pans while zoomed (`> 1x`), clamped strictly to the stage bounds, with
 *   a 1-tap `2.4x ×` reset badge (plus `0` keyboard shortcut and automatic clip-step reset).
 */
export const VideoPinchZoomStage: React.FC<VideoPinchZoomStageProps> = ({
  resetKey,
  className,
  onZoomChange,
  passthroughSingleFingerAt1x = true,
  children,
}) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const transformRef = useRef<VideoZoomTransform>({ ...IDENTITY_TRANSFORM });
  const pinchRef = useRef<PinchBaseline | null>(null);
  const panRef = useRef<PanBaseline | null>(null);
  const snapTimerRef = useRef<number | null>(null);
  const wheelSettleTimerRef = useRef<number | null>(null);
  const badgeQuantizedRef = useRef<number>(1);
  const isZoomedRef = useRef<boolean>(false);
  const onZoomChangeRef = useRef(onZoomChange);
  onZoomChangeRef.current = onZoomChange;
  const [badgeScale, setBadgeScale] = useState<number>(1);

  const clearTimers = useCallback(() => {
    if (snapTimerRef.current !== null) {
      window.clearTimeout(snapTimerRef.current);
      snapTimerRef.current = null;
    }
    if (wheelSettleTimerRef.current !== null) {
      window.clearTimeout(wheelSettleTimerRef.current);
      wheelSettleTimerRef.current = null;
    }
  }, []);

  const syncBadgeScale = useCallback((scale: number) => {
    const quantized = scale <= 1.04 ? 1 : Math.round(scale * 10) / 10;
    if (badgeQuantizedRef.current !== quantized) {
      badgeQuantizedRef.current = quantized;
      setBadgeScale(quantized);
    }
  }, []);

  const applyTransform = useCallback(
    (next: VideoZoomTransform, animate = false) => {
      transformRef.current = next;
      const content = contentRef.current;
      if (content) {
        if (snapTimerRef.current !== null) {
          window.clearTimeout(snapTimerRef.current);
          snapTimerRef.current = null;
        }
        const prefersReduced = matchesMediaQuery("(prefers-reduced-motion: reduce)");
        const useTransition = animate && !prefersReduced;
        content.style.transition = useTransition
          ? "transform 160ms cubic-bezier(0.22, 1, 0.36, 1)"
          : "none";

        if (next.scale <= 1.001) {
          if (useTransition) {
            content.style.transform = "translate3d(0px, 0px, 0) scale(1)";
            snapTimerRef.current = window.setTimeout(() => {
              snapTimerRef.current = null;
              if (contentRef.current && transformRef.current.scale <= 1.001) {
                contentRef.current.style.transition = "none";
                contentRef.current.style.transform = "";
              }
            }, 170);
          } else {
            content.style.transform = "";
          }
        } else {
          content.style.transform = `translate3d(${next.tx.toFixed(2)}px, ${next.ty.toFixed(2)}px, 0) scale(${next.scale.toFixed(4)})`;
          if (useTransition) {
            snapTimerRef.current = window.setTimeout(() => {
              snapTimerRef.current = null;
              if (contentRef.current) {
                contentRef.current.style.transition = "none";
              }
            }, 170);
          }
        }
      }
      const nextZoomed = next.scale > 1.04;
      if (isZoomedRef.current !== nextZoomed) {
        isZoomedRef.current = nextZoomed;
        onZoomChangeRef.current?.(nextZoomed);
      }
      syncBadgeScale(next.scale);
    },
    [syncBadgeScale],
  );

  const resetZoom = useCallback(
    (animate = true) => {
      pinchRef.current = null;
      panRef.current = null;
      applyTransform({ ...IDENTITY_TRANSFORM }, animate);
    },
    [applyTransform],
  );

  useEffect(() => {
    clearTimers();
    resetZoom(false);
  }, [resetKey, clearTimers, resetZoom]);

  useEffect(() => {
    return () => {
      clearTimers();
      if (isZoomedRef.current) {
        isZoomedRef.current = false;
        onZoomChangeRef.current?.(false);
      }
    };
  }, [clearTimers]);

  // Keyboard `0` shortcut resets active zoom to 1x
  useEffect(() => {
    if (badgeScale <= 1) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "0" || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      resetZoom(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [badgeScale, resetZoom]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const isResetControlTarget = (target: EventTarget | null): boolean =>
      target instanceof Element &&
      Boolean(target.closest('[data-no-video-zoom="true"]'));

    const beginTwoFingerPinch = (t0: Touch, t1: Touch) => {
      const rect = stage.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const midX = (t0.clientX + t1.clientX) / 2;
      const midY = (t0.clientY + t1.clientY) / 2;
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);

      if (contentRef.current) {
        contentRef.current.style.transition = "none";
      }
      panRef.current = null;
      pinchRef.current = {
        startTransform: { ...transformRef.current },
        startDistance: Math.max(1, dist),
        startMidOffsetX: midX - cx,
        startMidOffsetY: midY - cy,
        stageWidth: rect.width,
        stageHeight: rect.height,
      };
    };

    const beginOneFingerPan = (t0: Touch, alreadyMoved = false) => {
      if (transformRef.current.scale <= 1.001) {
        panRef.current = null;
        return;
      }
      const rect = stage.getBoundingClientRect();
      if (contentRef.current) {
        contentRef.current.style.transition = "none";
      }
      pinchRef.current = null;
      panRef.current = {
        startX: t0.clientX,
        startY: t0.clientY,
        startTx: transformRef.current.tx,
        startTy: transformRef.current.ty,
        stageWidth: rect.width,
        stageHeight: rect.height,
        moved: alreadyMoved,
      };
    };

    const onTouchStart = (e: TouchEvent) => {
      if (isResetControlTarget(e.target)) return;
      if (e.touches.length >= 2) {
        e.preventDefault();
        beginTwoFingerPinch(e.touches[0], e.touches[1]);
      } else if (e.touches.length === 1) {
        if (transformRef.current.scale > 1.001) {
          beginOneFingerPan(e.touches[0], false);
        } else if (!passthroughSingleFingerAt1x) {
          e.stopPropagation();
        }
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length >= 2) {
        e.preventDefault();
        if (!pinchRef.current) {
          beginTwoFingerPinch(e.touches[0], e.touches[1]);
        }
        const baseline = pinchRef.current;
        if (!baseline) return;

        const rect = stage.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        const midX = (t0.clientX + t1.clientX) / 2;
        const midY = (t0.clientY + t1.clientY) / 2;
        const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);

        const next = computeFocalPinchTransform({
          startTransform: baseline.startTransform,
          startDistance: baseline.startDistance,
          currentDistance: dist,
          startMidOffsetX: baseline.startMidOffsetX,
          startMidOffsetY: baseline.startMidOffsetY,
          currentMidOffsetX: midX - cx,
          currentMidOffsetY: midY - cy,
          stageWidth: rect.width || baseline.stageWidth,
          stageHeight: rect.height || baseline.stageHeight,
        });
        applyTransform(next, false);
        return;
      }

      if (e.touches.length === 1 && panRef.current && transformRef.current.scale > 1.001) {
        const pan = panRef.current;
        const t0 = e.touches[0];
        const dx = t0.clientX - pan.startX;
        const dy = t0.clientY - pan.startY;
        if (!pan.moved && Math.hypot(dx, dy) <= PAN_SLOP_PX) {
          return;
        }
        pan.moved = true;
        e.preventDefault();
        const next = clampVideoZoomPan(
          transformRef.current.scale,
          pan.startTx + dx,
          pan.startTy + dy,
          pan.stageWidth,
          pan.stageHeight,
        );
        applyTransform(next, false);
      }
    };

    const onTouchEndOrCancel = (e: TouchEvent) => {
      if (e.touches.length >= 2) {
        beginTwoFingerPinch(e.touches[0], e.touches[1]);
        return;
      }
      if (e.touches.length === 1) {
        if (transformRef.current.scale > 1.001) {
          // Seamless handoff from 2-finger pinch down to 1 remaining finger with zero jump
          beginOneFingerPan(e.touches[0], Boolean(pinchRef.current));
        } else {
          pinchRef.current = null;
          panRef.current = null;
        }
        return;
      }

      pinchRef.current = null;
      panRef.current = null;
      if (
        transformRef.current.scale > 1 &&
        transformRef.current.scale < VIDEO_ZOOM_SNAP_RESET
      ) {
        applyTransform({ ...IDENTITY_TRANSFORM }, true);
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) {
        e.preventDefault();
        const rect = stage.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const offsetX = e.clientX - cx;
        const offsetY = e.clientY - cy;
        const zoomFactor = Math.exp(-e.deltaY * 0.01);

        const next = computeFocalPinchTransform({
          startTransform: transformRef.current,
          startDistance: 100,
          currentDistance: 100 * zoomFactor,
          startMidOffsetX: offsetX,
          startMidOffsetY: offsetY,
          currentMidOffsetX: offsetX,
          currentMidOffsetY: offsetY,
          stageWidth: rect.width,
          stageHeight: rect.height,
        });
        applyTransform(next, false);

        if (wheelSettleTimerRef.current !== null) {
          window.clearTimeout(wheelSettleTimerRef.current);
        }
        wheelSettleTimerRef.current = window.setTimeout(() => {
          wheelSettleTimerRef.current = null;
          if (
            transformRef.current.scale > 1 &&
            transformRef.current.scale < VIDEO_ZOOM_SNAP_RESET
          ) {
            applyTransform({ ...IDENTITY_TRANSFORM }, true);
          }
        }, 160);
        return;
      }

      if (transformRef.current.scale > 1.001) {
        e.preventDefault();
        const rect = stage.getBoundingClientRect();
        const next = clampVideoZoomPan(
          transformRef.current.scale,
          transformRef.current.tx - e.deltaX,
          transformRef.current.ty - e.deltaY,
          rect.width,
          rect.height,
        );
        applyTransform(next, false);
      }
    };

    const nonPassive: AddEventListenerOptions = { passive: false };
    stage.addEventListener("touchstart", onTouchStart, nonPassive);
    stage.addEventListener("touchmove", onTouchMove, nonPassive);
    stage.addEventListener("touchend", onTouchEndOrCancel);
    stage.addEventListener("touchcancel", onTouchEndOrCancel);
    stage.addEventListener("wheel", onWheel, nonPassive);

    return () => {
      stage.removeEventListener("touchstart", onTouchStart, nonPassive);
      stage.removeEventListener("touchmove", onTouchMove, nonPassive);
      stage.removeEventListener("touchend", onTouchEndOrCancel);
      stage.removeEventListener("touchcancel", onTouchEndOrCancel);
      stage.removeEventListener("wheel", onWheel, nonPassive);
    };
  }, [applyTransform, passthroughSingleFingerAt1x]);

  return (
    <div
      ref={stageRef}
      data-video-zoom-stage="true"
      data-no-swipe="true"
      className={cn(
        "relative w-full h-full overflow-hidden flex items-center justify-center touch-none",
        className,
      )}
    >
      <div
        ref={contentRef}
        data-video-zoom-content="true"
        className="w-full h-full flex items-center justify-center origin-center"
      >
        {children}
      </div>

      {badgeScale > 1 && (
        <button
          type="button"
          data-no-video-zoom="true"
          onClick={() => resetZoom(true)}
          aria-label={`Reset ${badgeScale.toFixed(1)}x video zoom to 1x`}
          title="Reset zoom to 1x (0)"
          className="absolute top-2 right-2 z-20 min-w-[44px] min-h-[44px] px-1 flex items-center justify-end cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-full"
        >
          <span className="px-2.5 py-1 rounded-full bg-black/80 hover:bg-blue-600/90 border border-blue-400/45 text-blue-200 hover:text-white shadow-lg font-mono text-[11px] font-black uppercase tracking-wider tabular-nums inline-flex items-center gap-1 transition-colors">
            <span>{badgeScale.toFixed(1)}x</span>
            <X size={12} strokeWidth={2.75} />
          </span>
        </button>
      )}
    </div>
  );
};
