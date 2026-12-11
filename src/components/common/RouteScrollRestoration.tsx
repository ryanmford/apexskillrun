import { useEffect, useLayoutEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router-dom";

function safeGetScroll(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetScroll(key: string, value: string): void {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export function RouteScrollRestoration() {
  const location = useLocation();
  const navType = useNavigationType();
  const prevActivePathRef = useRef<string | null>(null);

  let rootLoc = location;
  while (rootLoc.state?.backgroundLocation) {
    rootLoc = rootLoc.state.backgroundLocation;
  }
  const activePath = rootLoc.pathname;
  const activeKey = rootLoc.key;

  useLayoutEffect(() => {
    // Query-only or modal-overlay POP/REPLACE transitions on the exact same root pathname
    // must never yank or reset the underlying page scroll position.
    if (prevActivePathRef.current === activePath) {
      return;
    }

    let rafId = 0;
    let timeoutId = 0;

    if (navType === "POP") {
      const savedScroll =
        safeGetScroll(`scroll-${activeKey}`) ??
        safeGetScroll(`scroll-path-${activePath}`);
      if (savedScroll !== null) {
        const targetY = parseInt(savedScroll, 10);
        if (Number.isFinite(targetY)) {
          const attemptScroll = () => {
            window.scrollTo({ top: targetY, behavior: "instant" });
          };
          attemptScroll();
          rafId = requestAnimationFrame(() => {
            attemptScroll();
            timeoutId = window.setTimeout(attemptScroll, 100);
          });
        }
      }
    } else if (prevActivePathRef.current !== null) {
      window.scrollTo({ top: 0, behavior: "instant" });
      rafId = requestAnimationFrame(() => {
        window.scrollTo({ top: 0, behavior: "instant" });
      });
    }

    prevActivePathRef.current = activePath;

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      if (timeoutId) window.clearTimeout(timeoutId);
    };
  }, [activeKey, activePath, navType]);

  useEffect(() => {
    let isThrottled = false;
    let pendingTrailing = false;
    let lastScrollY = typeof window !== "undefined" ? window.scrollY : 0;
    let throttleTimer = 0;

    const persistScroll = (y: number) => {
      const val = String(Math.round(y));
      safeSetScroll(`scroll-${activeKey}`, val);
      safeSetScroll(`scroll-path-${activePath}`, val);
    };

    const handleScroll = () => {
      lastScrollY = window.scrollY;
      if (!isThrottled) {
        persistScroll(lastScrollY);
        isThrottled = true;
        pendingTrailing = false;
        throttleTimer = window.setTimeout(() => {
          isThrottled = false;
          throttleTimer = 0;
          if (pendingTrailing) {
            pendingTrailing = false;
            persistScroll(lastScrollY);
          }
        }, 200);
      } else {
        pendingTrailing = true;
      }
    };

    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", handleScroll);
      if (throttleTimer) {
        window.clearTimeout(throttleTimer);
        throttleTimer = 0;
      }
      if (pendingTrailing) {
        persistScroll(lastScrollY);
      }
    };
  }, [activeKey, activePath]);

  return null;
}
