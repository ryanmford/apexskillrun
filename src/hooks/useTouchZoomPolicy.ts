import { useEffect } from "react";

export const NO_PAGE_ZOOM_SELECTOR = '[data-asr-no-page-zoom="true"]';
export const ALLOW_PAGE_ZOOM_SELECTOR = '[data-asr-allow-page-zoom="true"]';

/**
 * Determines whether a native WebKit multi-touch page-zoom gesture (`gesturestart` /
 * `gesturechange`) should be suppressed for the current event target and route state.
 *
 * 4-Zone Touch & Zoom Policy:
 * - Zone 1 (Locked Chrome) & Zone 4 (Video Lightbox): `[data-asr-no-page-zoom="true"]` -> prevent
 * - Zone 3 Carve-out on Map Route: `[data-asr-allow-page-zoom="true"]` (scrollable challenge/circuit list bodies) -> allow
 * - Zone 2 (Spatial Map Route `/challenges` when no reading modal is open): `html[data-map-route="true"]`
 *   without `html[data-modal-lock="true"]` -> prevent (eliminates the stranded `visualViewport` over WebGL map bug
 *   even when thumbs straddle floating map overlays/sheets and the Mapbox canvas)
 * - Zone 3 (Reading, Lists, Rankings & Inspector Stat Bodies): allow native accessibility pinch-zoom
 */
export function shouldPreventNativePageZoom(
  target: EventTarget | null,
  doc: Document | null = typeof document !== "undefined" ? document : null,
): boolean {
  if (!doc) return false;

  const el =
    target instanceof Element
      ? target
      : target instanceof Node
        ? target.parentElement
        : null;

  if (el?.closest(NO_PAGE_ZOOM_SELECTOR)) {
    return true;
  }

  if (el?.closest(ALLOW_PAGE_ZOOM_SELECTOR)) {
    return false;
  }

  const root = doc.documentElement;
  if (!root) return false;

  const isMapRoute = root.getAttribute("data-map-route") === "true";
  const hasModalLock = root.getAttribute("data-modal-lock") === "true";
  if (isMapRoute && !hasModalLock) {
    return true;
  }

  return false;
}

/**
 * Guards iOS Safari & Standalone PWA (`WKWebView`) against accidental `visualViewport`
 * page-zoom on fixed chrome, WebGL map screens, and video lightboxes while keeping
 * `<meta name="viewport">` unlocked (WCAG 1.4.4 / Lighthouse 100) and preserving zero-overhead
 * passive single-finger scrolling across lists and tables.
 *
 * Note: Mapbox GL JS (`TouchZoomRotateHandler`) and `VideoPinchZoomStage` both operate on
 * standard `TouchEvent`s (`touchstart`/`touchmove`), so preventing WebKit's proprietary
 * `GestureEvent` (`gesturestart`/`gesturechange`) blocks browser page-zoom without interfering
 * with custom map or video pinch-zoom.
 */
export function useTouchZoomPolicy(): void {
  useEffect(() => {
    if (typeof document === "undefined") return;

    const onGesture = (event: Event) => {
      if (shouldPreventNativePageZoom(event.target, document)) {
        event.preventDefault();
      }
    };

    const opts: AddEventListenerOptions = { passive: false };
    document.addEventListener("gesturestart", onGesture, opts);
    document.addEventListener("gesturechange", onGesture, opts);

    return () => {
      document.removeEventListener("gesturestart", onGesture, opts);
      document.removeEventListener("gesturechange", onGesture, opts);
    };
  }, []);
}
