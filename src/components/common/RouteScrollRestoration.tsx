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

  useLayoutEffect(() => {
    let activeLoc = location;
    while (activeLoc.state?.backgroundLocation) {
      activeLoc = activeLoc.state.backgroundLocation;
    }

    // Key strictly on pathname so filter/sort/tab query updates never jump the viewport to top
    const activePath = activeLoc.pathname;
    let rafId = 0;
    let timeoutId = 0;

    if (navType === "POP") {
      const savedScroll = safeGetScroll(`scroll-${activeLoc.key}`);
      if (savedScroll) {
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
    } else if (
      prevActivePathRef.current !== null &&
      activePath !== prevActivePathRef.current
    ) {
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
  }, [location, navType]);

  useEffect(() => {
    let activeLoc = location;
    while (activeLoc.state?.backgroundLocation) {
      activeLoc = activeLoc.state.backgroundLocation;
    }

    const key = activeLoc.key;
    let isThrottled = false;
    let pendingTrailing = false;
    let lastScrollY = window.scrollY;
    let throttleTimer = 0;

    const handleScroll = () => {
      lastScrollY = window.scrollY;
      if (!isThrottled) {
        safeSetScroll(`scroll-${key}`, lastScrollY.toString());
        isThrottled = true;
        pendingTrailing = false;
        throttleTimer = window.setTimeout(() => {
          isThrottled = false;
          if (pendingTrailing) {
            pendingTrailing = false;
            safeSetScroll(`scroll-${key}`, lastScrollY.toString());
          }
        }, 200);
      } else {
        pendingTrailing = true;
      }
    };

    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", handleScroll);
      if (throttleTimer) window.clearTimeout(throttleTimer);
      if (pendingTrailing) {
        safeSetScroll(`scroll-${key}`, lastScrollY.toString());
      }
    };
  }, [location]);

  return null;
}
