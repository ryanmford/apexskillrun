import React, { useRef, useEffect, useLayoutEffect, useMemo, useCallback } from "react";
import { prefersReducedMotion } from "../../lib/core-utils";
import { useVisualViewportSize } from "../../hooks/useViewport";

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function mapRange(
  value: number,
  inMin: number,
  inMax: number,
  outMin: number,
  outMax: number,
): number {
  if (inMax === inMin) return outMax;
  const t = clamp((value - inMin) / (inMax - inMin), 0, 1);
  return outMin + (outMax - outMin) * t;
}

interface BottomSheetProps {
  children: React.ReactNode;
  snapPoints: number[]; // e.g., [0, 0.2, 0.5, 0.85] of window height
  initialSnap?: number;
  activeSnap?: number | null;
  onSnapChange?: (snap: number) => void;
  resetSignal?: number;
}

interface DragState {
  pointerId: number;
  startClientY: number;
  startY: number;
  lastClientY: number;
  lastTime: number;
  velocityY: number;
  started: boolean;
}

const OFFSCREEN_BUFFER_PX = 48;
const DRAG_ACTIVATION_PX = 6;

export const ASRBottomSheet: React.FC<BottomSheetProps> = ({
  children,
  snapPoints,
  initialSnap = snapPoints[0],
  activeSnap,
  onSnapChange,
  resetSignal = 0,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const dragStateRef = useRef<DragState | null>(null);
  const dragStartSnapIndexRef = useRef<number>(0);
  const skipEffectSnapRef = useRef<number | null>(null);
  const prevResetSignalRef = useRef<number>(resetSignal);
  const prevHeightRef = useRef<number>(0);

  const { height } = useVisualViewportSize();
  const H = height || (typeof window !== "undefined" ? window.innerHeight : 800);

  const sortedSnaps = useMemo(() => [...snapPoints].sort((a, b) => a - b), [snapPoints]);
  const minSnap = sortedSnaps[0] ?? 0;
  const maxSnap = sortedSnaps[sortedSnaps.length - 1] ?? 0.85;

  const getLogicalY = useCallback((p: number) => H * (1 - p), [H]);
  const getVisualY = useCallback(
    (p: number) => (p <= 0 ? H + OFFSCREEN_BUFFER_PX : H * (1 - p)),
    [H],
  );

  const currentYRef = useRef<number>(getVisualY(activeSnap ?? initialSnap));

  const applyVisualY = useCallback(
    (nextY: number, animated: boolean) => {
      currentYRef.current = nextY;
      const sheet = containerRef.current;
      const backdrop = backdropRef.current;
      const useMotion = animated && !prefersReducedMotion();

      const highestY = getVisualY(maxSnap);
      const sheetOpacity = mapRange(nextY, H - 8, H + 32, 1, 0);
      const radius = mapRange(
        nextY,
        highestY,
        highestY + 40,
        maxSnap >= 0.95 ? 0 : 32,
        32,
      );
      const bgOpacity = mapRange(nextY, H * 0.12, H * 0.78, 0.4, 0);

      if (sheet) {
        sheet.style.transition = useMotion
          ? "transform 320ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease-out, border-radius 240ms ease-out"
          : "none";
        sheet.style.transform = `translate3d(0, ${nextY}px, 0)`;
        sheet.style.opacity = String(sheetOpacity);
        sheet.style.borderTopLeftRadius = `${radius}px`;
        sheet.style.borderTopRightRadius = `${radius}px`;
      }

      if (backdrop) {
        backdrop.style.transition = useMotion ? "opacity 220ms ease-out" : "none";
        backdrop.style.opacity = String(bgOpacity);
        backdrop.style.display = bgOpacity <= 0.005 ? "none" : "block";
      }
    },
    [H, getVisualY, maxSnap],
  );

  const isHidden =
    minSnap <= 0 &&
    activeSnap !== undefined &&
    activeSnap !== null &&
    activeSnap <= 0;

  useEffect(() => {
    const el = containerRef.current as (HTMLDivElement & { inert?: boolean }) | null;
    if (el) {
      el.inert = isHidden;
    }
  }, [isHidden]);

  const initialPositionRef = useRef({
    startSnap: activeSnap !== undefined && activeSnap !== null ? activeSnap : initialSnap,
    getVisualY,
    applyVisualY,
  });

  // Position sheet immediately on initial mount
  useLayoutEffect(() => {
    const { startSnap, getVisualY: computeY, applyVisualY: applyY } = initialPositionRef.current;
    applyY(computeY(startSnap), false);
  }, []);

  // Sync external activeSnap control, height changes, and explicit resetSignal triggers
  useEffect(() => {
    const isResetTriggered = resetSignal !== prevResetSignalRef.current;
    const isHeightChanged = prevHeightRef.current !== 0 && prevHeightRef.current !== H;
    prevResetSignalRef.current = resetSignal;
    prevHeightRef.current = H;

    if (activeSnap !== undefined && activeSnap !== null && H > 0) {
      if (!isResetTriggered && !isHeightChanged && skipEffectSnapRef.current === activeSnap) {
        skipEffectSnapRef.current = null;
        return;
      }
      skipEffectSnapRef.current = null;

      const targetY = getVisualY(activeSnap);
      if (isHeightChanged && !isResetTriggered) {
        applyVisualY(targetY, false);
      } else {
        applyVisualY(targetY, true);
      }
    }
  }, [activeSnap, H, resetSignal, getVisualY, applyVisualY]);

  const handleCycleSnap = useCallback(() => {
    const positiveSnaps = sortedSnaps.filter((s) => s > 0);
    if (positiveSnaps.length <= 1 || !onSnapChange) return;
    const currentSnap =
      activeSnap !== undefined && activeSnap !== null ? activeSnap : initialSnap;
    let currentIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < positiveSnaps.length; i++) {
      const diff = Math.abs(positiveSnaps[i] - currentSnap);
      if (diff < bestDiff) {
        bestDiff = diff;
        currentIdx = i;
      }
    }
    const nextSnap = positiveSnaps[(currentIdx + 1) % positiveSnaps.length];
    const targetY = getVisualY(nextSnap);
    applyVisualY(targetY, true);
    skipEffectSnapRef.current = nextSnap;
    onSnapChange(nextSnap);
  }, [activeSnap, applyVisualY, getVisualY, initialSnap, onSnapChange, sortedSnaps]);

  const handleHandleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLButtonElement>) => {
      const positiveSnaps = sortedSnaps.filter((s) => s > 0);
      if (positiveSnaps.length <= 1 || !onSnapChange) return;
      const currentSnap =
        activeSnap !== undefined && activeSnap !== null ? activeSnap : initialSnap;
      let currentIdx = 0;
      let bestDiff = Infinity;
      for (let i = 0; i < positiveSnaps.length; i++) {
        const diff = Math.abs(positiveSnaps[i] - currentSnap);
        if (diff < bestDiff) {
          bestDiff = diff;
          currentIdx = i;
        }
      }
      let nextIdx: number | null = null;
      if (e.key === "ArrowUp" || e.key === "PageUp") {
        nextIdx = Math.min(positiveSnaps.length - 1, currentIdx + 1);
      } else if (e.key === "ArrowDown" || e.key === "PageDown") {
        nextIdx = Math.max(0, currentIdx - 1);
      } else if (e.key === "Home") {
        nextIdx = positiveSnaps.length - 1;
      } else if (e.key === "End") {
        nextIdx = 0;
      }
      if (nextIdx === null) return;
      e.preventDefault();
      const nextSnap = positiveSnaps[nextIdx];
      const targetY = getVisualY(nextSnap);
      applyVisualY(targetY, true);
      skipEffectSnapRef.current = nextSnap;
      onSnapChange(nextSnap);
    },
    [activeSnap, applyVisualY, getVisualY, initialSnap, onSnapChange, sortedSnaps],
  );

  const scrollableOriginRef = useRef<HTMLElement | null>(null);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;

      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, button, a, canvas, .mapboxgl-map, [data-no-swipe]")) {
        // Still allow dragging from the dedicated sheet handle button
        if (!target?.closest("[data-sheet-handle='true']")) {
          return;
        }
      }

      const scrollableEl = target?.closest(
        "[data-sheet-scrollable='true']",
      ) as HTMLElement | null;
      scrollableOriginRef.current = scrollableEl;

      // At 0.5+ snaps, let scrollable list content scroll natively; only allow sheet pull-down when scrolled to top
      if (
        activeSnap !== undefined &&
        activeSnap !== null &&
        activeSnap >= 0.45 &&
        scrollableEl
      ) {
        if (scrollableEl.scrollTop > 2) {
          return;
        }
      }

      const currentY = currentYRef.current;
      let startIdx = 0;
      let minDist = Infinity;
      for (let i = 0; i < sortedSnaps.length; i++) {
        const dist = Math.abs(currentY - getLogicalY(sortedSnaps[i]));
        if (dist < minDist) {
          minDist = dist;
          startIdx = i;
        }
      }
      dragStartSnapIndexRef.current = startIdx;

      dragStateRef.current = {
        pointerId: e.pointerId,
        startClientY: e.clientY,
        startY: currentY,
        lastClientY: e.clientY,
        lastTime: performance.now(),
        velocityY: 0,
        started: false,
      };
    },
    [activeSnap, getLogicalY, sortedSnaps],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = dragStateRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;

      const deltaFromStart = e.clientY - drag.startClientY;
      if (!drag.started) {
        if (Math.abs(deltaFromStart) < DRAG_ACTIVATION_PX) return;

        // If touch started inside scrollable list at 0.5+ snap and user swipes upward (to scroll down list), yield to native scroll
        const scrollableEl = scrollableOriginRef.current;
        if (
          scrollableEl &&
          activeSnap !== undefined &&
          activeSnap !== null &&
          activeSnap >= 0.45
        ) {
          if (deltaFromStart < 0 || scrollableEl.scrollTop > 2) {
            dragStateRef.current = null;
            scrollableOriginRef.current = null;
            return;
          }
        }

        drag.started = true;
        try {
          containerRef.current?.setPointerCapture(e.pointerId);
        } catch {
          // Ignore pointer capture failures on detached/synthetic pointers
        }
      }

      const now = performance.now();
      const dt = Math.max(1, now - drag.lastTime);
      const instantVelocity = ((e.clientY - drag.lastClientY) / dt) * 1000;
      drag.velocityY = drag.velocityY * 0.4 + instantVelocity * 0.6;
      drag.lastClientY = e.clientY;
      drag.lastTime = now;

      const topBound = getVisualY(maxSnap);
      const bottomBound = getVisualY(minSnap);
      let nextY = drag.startY + deltaFromStart;

      // Subtle 0.05 elastic resistance beyond bounds
      if (nextY < topBound) {
        nextY = topBound + (nextY - topBound) * 0.05;
      } else if (nextY > bottomBound) {
        nextY = bottomBound + (nextY - bottomBound) * 0.05;
      }

      applyVisualY(nextY, false);
    },
    [activeSnap, applyVisualY, getVisualY, maxSnap, minSnap],
  );

  const finishDrag = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = dragStateRef.current;
      scrollableOriginRef.current = null;
      if (!drag || drag.pointerId !== e.pointerId) return;
      dragStateRef.current = null;

      if (drag.started) {
        try {
          if (containerRef.current?.hasPointerCapture(e.pointerId)) {
            containerRef.current.releasePointerCapture(e.pointerId);
          }
        } catch {
          // Ignore release failures
        }
      } else {
        return;
      }

      const currentY = currentYRef.current;
      const velocity = drag.velocityY;
      const offsetY = e.clientY - drag.startClientY;

      // Predict where the sheet would land based on current velocity
      const predictedY = currentY + velocity * 0.22;

      // Find closest snap point using logical Y so dismiss (0) isn't biased by offscreen buffer
      let closestIndex = 0;
      let minDistance = Math.abs(predictedY - getLogicalY(sortedSnaps[0]));

      for (let i = 1; i < sortedSnaps.length; i++) {
        const distance = Math.abs(predictedY - getLogicalY(sortedSnaps[i]));
        if (distance < minDistance) {
          minDistance = distance;
          closestIndex = i;
        }
      }

      // Crisp short flick support (Google Maps style): step one snap in flick direction
      const startIdx = dragStartSnapIndexRef.current;
      if (closestIndex === startIdx) {
        if (velocity > 280 && offsetY > 15) {
          closestIndex = Math.max(0, startIdx - 1);
        } else if (velocity < -280 && offsetY < -15) {
          closestIndex = Math.min(sortedSnaps.length - 1, startIdx + 1);
        }
      }

      const targetSnap = sortedSnaps[closestIndex];
      const targetY = getVisualY(targetSnap);

      applyVisualY(targetY, true);

      if (onSnapChange) {
        if (targetSnap !== activeSnap) {
          skipEffectSnapRef.current = targetSnap;
        }
        onSnapChange(targetSnap);
      }
    },
    [activeSnap, applyVisualY, getLogicalY, getVisualY, onSnapChange, sortedSnaps],
  );

  const effectiveSnap =
    activeSnap !== undefined && activeSnap !== null ? activeSnap : initialSnap;
  const offscreenBottomCompensationPx =
    effectiveSnap > 0
      ? Math.max(0, Math.round(H * (1 - effectiveSnap))) + 76
      : 0;

  return (
    <>
      {/* Optional backdrop: removed from compositor when fully transparent at resting snap */}
      <div
        ref={backdropRef}
        className="fixed inset-0 z-40 pointer-events-none"
        style={{ display: "none", opacity: 0, backgroundColor: "rgba(0,0,0,0.35)" }}
      />

      <div
        ref={containerRef}
        aria-hidden={isHidden}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        className={`fixed left-0 right-0 bottom-0 z-50 bg-white/[0.98] dark:bg-[#050507]/[0.98] text-zinc-900 dark:text-zinc-100 border-t border-black/[0.08] dark:border-white/[0.08] shadow-[0_-8px_28px_rgba(0,0,0,0.16)] flex flex-col overflow-hidden will-change-transform ${
          isHidden ? "pointer-events-none" : "pointer-events-auto"
        }`}
        style={{
          height: H,
        }}
      >
        <button
          type="button"
          data-sheet-handle="true"
          data-asr-no-page-zoom="true"
          onClick={handleCycleSnap}
          onKeyDown={handleHandleKeyDown}
          aria-label="Resize challenge list sheet"
          className="w-full min-h-[36px] flex items-center justify-center py-2.5 shrink-0 touch-none cursor-grab active:cursor-grabbing outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          <span className="w-10 h-1 rounded-full bg-black/15 dark:bg-white/20" />
        </button>

        <div
          className="flex-1 w-full overflow-hidden flex flex-col"
          style={{
            paddingBottom: `calc(${offscreenBottomCompensationPx}px + env(safe-area-inset-bottom, 0px))`,
          }}
        >
          {children}
        </div>
      </div>
    </>
  );
};
