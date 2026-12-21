import { useEffect, useLayoutEffect, useState, type RefObject } from "react";

export const MOBILE_BREAKPOINT_PX = 768;

export function isMobileViewport(): boolean {
  return typeof window !== "undefined" && window.innerWidth < MOBILE_BREAKPOINT_PX;
}

/**
 * Responsive mobile breakpoint hook (`< 768px`) with Safari < 14 `addListener` fallback.
 */
export function useIsMobileViewport(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(isMobileViewport);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT_PX - 1}px)`);
    const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    setIsMobile(mql.matches);
    if (typeof mql.addEventListener === "function") {
      mql.addEventListener("change", onChange);
      return () => mql.removeEventListener("change", onChange);
    }
    mql.addListener(onChange);
    return () => mql.removeListener(onChange);
  }, []);

  return isMobile;
}

/**
 * Tracks viewport width/height including `window.visualViewport` resize events
 * so bottom sheets adapt accurately when iOS/Android browser chrome or software
 * keyboards resize the visible viewport.
 */
export function useVisualViewportSize(): { width: number; height: number } {
  const readSize = () => {
    if (typeof window === "undefined") return { width: 0, height: 0 };
    const vv = window.visualViewport;
    const width = Math.round(vv?.width ?? window.innerWidth);
    const height = Math.round(vv?.height ?? window.innerHeight);
    return { width, height };
  };

  const [size, setSize] = useState(readSize);

  useLayoutEffect(() => {
    if (typeof window === "undefined") return;
    const sync = () => {
      const next = readSize();
      setSize((prev) =>
        prev.width === next.width && prev.height === next.height ? prev : next,
      );
    };
    sync();
    window.addEventListener("resize", sync, { passive: true });
    const vv = window.visualViewport;
    vv?.addEventListener("resize", sync);
    return () => {
      window.removeEventListener("resize", sync);
      vv?.removeEventListener("resize", sync);
    };
  }, []);

  return size;
}

/**
 * Sets a CSS custom property on `targetRef.current` representing the available
 * vertical space inside `window.visualViewport` so modals and sheets shrink
 * cleanly above iOS/Android software keyboards.
 */
export function useVisualViewportHeight(
  enabled: boolean,
  targetRef: RefObject<HTMLElement | null>,
  cssVarName = "--asr-modal-max-h",
  options?: {
    minHeight?: number;
    verticalMargin?: number;
    overlayRef?: RefObject<HTMLElement | null>;
  },
): void {
  const minHeight = options?.minHeight ?? 240;
  const verticalMargin = options?.verticalMargin ?? 16;
  const overlayRef = options?.overlayRef;

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    const vv = window.visualViewport;
    const targetEl = targetRef.current;
    const initialOverlayEl = overlayRef?.current ?? null;
    if (!vv || !targetEl) return;

    const clearOverlayVars = (overlay: HTMLElement | null) => {
      if (!overlay) return;
      overlay.style.removeProperty("--asr-vv-bottom");
      overlay.style.removeProperty("--asr-vv-top");
      overlay.removeAttribute("data-kb-open");
    };

    const sync = () => {
      const el = targetRef.current;
      if (!el) return;
      const available = Math.max(
        minHeight,
        Math.floor(vv.height - verticalMargin),
      );
      el.style.setProperty(cssVarName, `${available}px`);

      const overlay = overlayRef?.current ?? null;
      if (!overlay) return;

      // Only shift fixed overlays for unzoomed software-keyboard / toolbar occlusion
      if ((vv.scale ?? 1) > 1.05) {
        clearOverlayVars(overlay);
        return;
      }

      const layoutHeight = overlay.clientHeight || window.innerHeight;
      const occludedBottom = Math.max(
        0,
        Math.round(layoutHeight - (vv.height + vv.offsetTop)),
      );
      const offsetTop = Math.max(0, Math.round(vv.offsetTop));

      overlay.style.setProperty("--asr-vv-bottom", `${occludedBottom}px`);
      overlay.style.setProperty("--asr-vv-top", `${offsetTop}px`);
      if (occludedBottom > 48) {
        overlay.setAttribute("data-kb-open", "true");
      } else {
        overlay.removeAttribute("data-kb-open");
      }
    };

    sync();
    vv.addEventListener("resize", sync);
    vv.addEventListener("scroll", sync);
    window.addEventListener("resize", sync, { passive: true });
    return () => {
      vv.removeEventListener("resize", sync);
      vv.removeEventListener("scroll", sync);
      window.removeEventListener("resize", sync);
      targetEl.style.removeProperty(cssVarName);
      clearOverlayVars(initialOverlayEl);
    };
  }, [enabled, targetRef, overlayRef, cssVarName, minHeight, verticalMargin]);
}


