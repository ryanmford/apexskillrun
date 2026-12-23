import { useEffect, useRef, useCallback, type RefObject, type PointerEvent as ReactPointerEvent } from 'react';

export interface UseSwipeSheetOptions {
  /** Ref to the sliding sheet container */
  sheetRef: RefObject<HTMLElement | null>;
  /** Optional ref to the modal backdrop for synchronized opacity fade */
  backdropRef?: RefObject<HTMLElement | null>;
  /** Optional ref to the scrollable body; allows pull-to-dismiss when scrollTop <= 0 */
  scrollRef?: RefObject<HTMLElement | null>;
  /** Dismiss callback */
  onClose: () => void;
  /** Whether the sheet is currently open/active */
  enabled: boolean;
  /** Only enable swipe gestures on mobile sheet viewports (< maxWidthPx, default 640px matching Tailwind `sm:`). Default: true */
  mobileOnly?: boolean;
  /** Maximum viewport width (px) where mobile sheet swipe-to-dismiss is active when `mobileOnly` is true. Default: 640 */
  maxWidthPx?: number;
  /** Vertical drag distance (px) required to dismiss. Default: 110 */
  distanceThreshold?: number;
  /** Downward velocity (px/ms) required to dismiss when dragged >= 40px. Default: 0.55 */
  velocityThreshold?: number;
  /** Activation slop (px) before locking into a vertical dismiss drag. Default: 6 */
  slop?: number;
  /** When true, crossing the dismiss threshold snaps the sheet back to rest and invokes `onClose` (so close-confirmation guards render visibly instead of stranding the sheet off-screen). Default: false */
  preventDismiss?: boolean;
}

interface DragState {
  active: boolean;
  locked: boolean;
  source: 'handle' | 'body' | null;
  pointerId: number | null;
  startX: number;
  startY: number;
  lastY: number;
  lastTime: number;
  velocityY: number;
  offsetY: number;
}

const INITIAL_DRAG_STATE: DragState = {
  active: false,
  locked: false,
  source: null,
  pointerId: null,
  startX: 0,
  startY: 0,
  lastY: 0,
  lastTime: 0,
  velocityY: 0,
  offsetY: 0,
};

const BODY_SWIPE_GUARD_SELECTOR =
  'pre, code, canvas, video, iframe, .mapboxgl-map, .mapboxgl-canvas, .mapboxgl-marker, .asr-mapbox-map, [data-no-swipe]';
const HANDLE_INTERACTIVE_SELECTOR = 'button, a, input, select, textarea, [data-no-swipe]';

function isInsideNestedActiveScroller(
  target: EventTarget | null,
  rootScrollEl: HTMLElement,
  sheetEl: HTMLElement | null,
): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest(BODY_SWIPE_GUARD_SELECTOR)) return true;

  let el: HTMLElement | null = target instanceof HTMLElement ? target : target.parentElement;
  while (el && el !== rootScrollEl && el !== sheetEl && el !== document.body) {
    const style = window.getComputedStyle(el);
    const ox = style.overflowX;
    const oy = style.overflowY;
    const canScrollX =
      (ox === 'auto' || ox === 'scroll' || ox === 'overlay') &&
      el.scrollWidth > el.clientWidth + 1;
    const canScrollY =
      (oy === 'auto' || oy === 'scroll' || oy === 'overlay') &&
      el.scrollHeight > el.clientHeight + 1 &&
      el.scrollTop > 0;
    if (canScrollX || canScrollY) return true;
    el = el.parentElement;
  }
  return false;
}

/**
 * Zero-re-render swipe-to-dismiss hook for mobile bottom sheets & modals.
 * Manipulates `sheetRef` transform and `backdropRef` opacity directly via DOM
 * styles during drag frames, with guarded snap-back timer cleanup.
 */
export function useSwipeSheet({
  sheetRef,
  backdropRef,
  scrollRef,
  onClose,
  enabled,
  mobileOnly = true,
  maxWidthPx = 640,
  distanceThreshold = 110,
  velocityThreshold = 0.55,
  slop = 6,
  preventDismiss = false,
}: UseSwipeSheetOptions) {
  const dragRef = useRef<DragState>({ ...INITIAL_DRAG_STATE });
  const snapBackTimerRef = useRef<number | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const preventDismissRef = useRef(preventDismiss);
  preventDismissRef.current = preventDismiss;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const clearSnapBackTimer = useCallback(() => {
    if (snapBackTimerRef.current !== null) {
      window.clearTimeout(snapBackTimerRef.current);
      snapBackTimerRef.current = null;
    }
  }, []);

  const resetStylesImmediate = useCallback(() => {
    clearSnapBackTimer();
    const sheet = sheetRef.current;
    const backdrop = backdropRef?.current;
    if (sheet) {
      sheet.style.transition = '';
      sheet.style.transform = '';
      sheet.style.willChange = '';
    }
    if (backdrop) {
      backdrop.style.transition = '';
      backdrop.style.opacity = '';
    }
  }, [clearSnapBackTimer, sheetRef, backdropRef]);

  const isViewportEligible = useCallback(() => {
    if (!enabled) return false;
    if (!mobileOnly) return true;
    return typeof window !== 'undefined' && window.innerWidth < maxWidthPx;
  }, [enabled, mobileOnly, maxWidthPx]);

  const applyDragTransform = useCallback(
    (dy: number) => {
      const sheet = sheetRef.current;
      const backdrop = backdropRef?.current;
      const clamped = Math.max(0, dy);
      if (sheet) {
        sheet.style.transition = 'none';
        sheet.style.willChange = 'transform';
        sheet.style.transform = `translate3d(0, ${clamped}px, 0)`;
      }
      if (backdrop) {
        const sheetHeight = sheet?.offsetHeight || 420;
        const fadeRange = Math.max(240, sheetHeight * 0.85);
        const progress = Math.min(1, clamped / fadeRange);
        backdrop.style.transition = 'none';
        backdrop.style.opacity = String(Math.max(0, 1 - progress));
      }
    },
    [sheetRef, backdropRef]
  );

  const snapBackToRest = useCallback(() => {
    const sheet = sheetRef.current;
    const backdrop = backdropRef?.current;
    clearSnapBackTimer();
    if (sheet) {
      sheet.style.transition = 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1)';
      sheet.style.transform = 'translate3d(0, 0, 0)';
    }
    if (backdrop) {
      backdrop.style.transition = 'opacity 240ms ease-out';
      backdrop.style.opacity = '';
    }
    snapBackTimerRef.current = window.setTimeout(() => {
      snapBackTimerRef.current = null;
      resetStylesImmediate();
    }, 250);
  }, [sheetRef, backdropRef, clearSnapBackTimer, resetStylesImmediate]);

  const finishDrag = useCallback(() => {
    const state = dragRef.current;
    const wasLocked = state.locked;
    const dy = state.offsetY;
    const vel = state.velocityY;
    dragRef.current = { ...INITIAL_DRAG_STATE };

    if (!wasLocked) return;

    const shouldDismiss = dy >= distanceThreshold || (dy >= 40 && vel >= velocityThreshold);
    const sheet = sheetRef.current;
    const backdrop = backdropRef?.current;

    if (shouldDismiss) {
      // Never slide the sheet off-screen when dismissal is guarded (e.g. unsaved draft / active video upload):
      // snap back cleanly while firing onClose so the close-confirmation guard renders inside the visible modal.
      if (preventDismissRef.current) {
        snapBackToRest();
        onCloseRef.current();
        return;
      }

      clearSnapBackTimer();
      if (sheet) {
        const exitY = Math.max(sheet.offsetHeight || 400, 360);
        sheet.style.transition = 'transform 180ms cubic-bezier(0.32, 0.72, 0, 1)';
        sheet.style.transform = `translate3d(0, ${exitY}px, 0)`;
      }
      if (backdrop) {
        backdrop.style.transition = 'opacity 180ms ease-out';
        backdrop.style.opacity = '0';
      }
      snapBackTimerRef.current = window.setTimeout(() => {
        snapBackTimerRef.current = null;
        onCloseRef.current();
        // Defensive recovery: if the caller vetoed `onClose()` without setting `preventDismiss`,
        // restore the sheet on the next macrotask so an invisible overlay never traps the screen.
        snapBackTimerRef.current = window.setTimeout(() => {
          snapBackTimerRef.current = null;
          if (enabledRef.current && sheetRef.current) {
            snapBackToRest();
          }
        }, 32);
      }, 170);
      return;
    }

    snapBackToRest();
  }, [distanceThreshold, velocityThreshold, sheetRef, backdropRef, clearSnapBackTimer, snapBackToRest]);

  // Reset inline styles & cancel pending snap-back timers whenever enabled toggles, component unmounts,
  // or a foldable device (e.g. Pixel Fold 412px -> 884px) unfolds past the sheet breakpoint mid-gesture
  useEffect(() => {
    dragRef.current = { ...INITIAL_DRAG_STATE };
    resetStylesImmediate();
    if (!enabled || !mobileOnly || typeof window === 'undefined') {
      return () => {
        dragRef.current = { ...INITIAL_DRAG_STATE };
        resetStylesImmediate();
      };
    }
    const onResize = () => {
      if (window.innerWidth >= maxWidthPx && (dragRef.current.active || snapBackTimerRef.current !== null)) {
        dragRef.current = { ...INITIAL_DRAG_STATE };
        resetStylesImmediate();
      }
    };
    window.addEventListener('resize', onResize, { passive: true });
    return () => {
      window.removeEventListener('resize', onResize);
      dragRef.current = { ...INITIAL_DRAG_STATE };
      resetStylesImmediate();
    };
  }, [enabled, mobileOnly, maxWidthPx, resetStylesImmediate]);

  // Body pull-to-dismiss via touch events when scrollRef is scrolled to the very top (scrollTop <= 0)
  useEffect(() => {
    if (!enabled) return;
    const scrollEl = scrollRef?.current;
    if (!scrollEl) return;

    const onTouchStart = (e: TouchEvent) => {
      if (!isViewportEligible()) return;
      if (e.touches.length !== 1) return;
      if (scrollEl.scrollTop > 0) return;
      if (isInsideNestedActiveScroller(e.target, scrollEl, sheetRef.current)) return;

      clearSnapBackTimer();
      const t = e.touches[0];
      dragRef.current = {
        active: true,
        locked: false,
        source: 'body',
        pointerId: null,
        startX: t.clientX,
        startY: t.clientY,
        lastY: t.clientY,
        lastTime: performance.now(),
        velocityY: 0,
        offsetY: 0,
      };
    };

    const onTouchMove = (e: TouchEvent) => {
      const state = dragRef.current;
      if (!state.active || state.source !== 'body') return;
      if (e.touches.length !== 1) return;

      const t = e.touches[0];
      const dx = t.clientX - state.startX;
      const dy = t.clientY - state.startY;

      if (!state.locked) {
        // User scrolled upward or swiped horizontally -> abort pull-to-dismiss
        if (dy < -slop || Math.abs(dx) > Math.abs(dy) + slop || scrollEl.scrollTop > 0) {
          dragRef.current = { ...INITIAL_DRAG_STATE };
          return;
        }
        if (dy > slop && Math.abs(dy) > Math.abs(dx)) {
          state.locked = true;
          state.startY = t.clientY;
          state.lastY = t.clientY;
          state.lastTime = performance.now();
        } else {
          return;
        }
      }

      const now = performance.now();
      const dt = Math.max(1, now - state.lastTime);
      const stepY = t.clientY - state.lastY;
      state.velocityY = stepY / dt;
      state.lastY = t.clientY;
      state.lastTime = now;
      state.offsetY = Math.max(0, t.clientY - state.startY);

      if (e.cancelable) {
        e.preventDefault();
      }
      applyDragTransform(state.offsetY);
    };

    const onTouchEndOrCancel = () => {
      if (dragRef.current.source === 'body') {
        finishDrag();
      }
    };

    scrollEl.addEventListener('touchstart', onTouchStart, { passive: true });
    scrollEl.addEventListener('touchmove', onTouchMove, { passive: false });
    scrollEl.addEventListener('touchend', onTouchEndOrCancel, { passive: true });
    scrollEl.addEventListener('touchcancel', onTouchEndOrCancel, { passive: true });

    return () => {
      scrollEl.removeEventListener('touchstart', onTouchStart);
      scrollEl.removeEventListener('touchmove', onTouchMove);
      scrollEl.removeEventListener('touchend', onTouchEndOrCancel);
      scrollEl.removeEventListener('touchcancel', onTouchEndOrCancel);
    };
  }, [enabled, scrollRef, sheetRef, isViewportEligible, clearSnapBackTimer, slop, applyDragTransform, finishDrag]);

  // Drag-handle / header Pointer Events handlers (touch/pen only so desktop mouse clicks never drag-dismiss)
  const onHandlePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      if (!isViewportEligible()) return;
      if (e.pointerType === 'mouse' || !e.isPrimary || e.button > 0) return;
      if (e.target instanceof Element && e.target.closest(HANDLE_INTERACTIVE_SELECTOR)) return;

      clearSnapBackTimer();
      dragRef.current = {
        active: true,
        locked: false,
        source: 'handle',
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        lastY: e.clientY,
        lastTime: performance.now(),
        velocityY: 0,
        offsetY: 0,
      };
    },
    [isViewportEligible, clearSnapBackTimer]
  );

  const onHandlePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      if (!enabled) return;
      const state = dragRef.current;
      if (!state.active || state.source !== 'handle' || state.pointerId !== e.pointerId) return;

      const dx = e.clientX - state.startX;
      const dy = e.clientY - state.startY;

      if (!state.locked) {
        if (dy < -slop || Math.abs(dx) > Math.abs(dy) + slop) {
          dragRef.current = { ...INITIAL_DRAG_STATE };
          return;
        }
        if (dy > slop && Math.abs(dy) > Math.abs(dx)) {
          state.locked = true;
          state.startY = e.clientY;
          state.lastY = e.clientY;
          state.lastTime = performance.now();
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Pointer capture not supported or pointer already released
          }
        } else {
          return;
        }
      }

      const now = performance.now();
      const dt = Math.max(1, now - state.lastTime);
      const stepY = e.clientY - state.lastY;
      state.velocityY = stepY / dt;
      state.lastY = e.clientY;
      state.lastTime = now;
      state.offsetY = Math.max(0, e.clientY - state.startY);

      applyDragTransform(state.offsetY);
    },
    [enabled, slop, applyDragTransform]
  );

  const onHandlePointerEnd = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      const state = dragRef.current;
      if (state.source !== 'handle' || state.pointerId !== e.pointerId) return;
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore release errors
      }
      finishDrag();
    },
    [finishDrag]
  );

  return {
    handleProps: {
      onPointerDown: onHandlePointerDown,
      onPointerMove: onHandlePointerMove,
      onPointerUp: onHandlePointerEnd,
      onPointerCancel: onHandlePointerEnd,
    },
  };
}
