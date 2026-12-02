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
    let throttleTimer = 0;

    const handleScroll = () => {
      if (!isThrottled) {
        safeSetScroll(`scroll-${key}`, window.scrollY.toString());
        isThrottled = true;
        throttleTimer = window.setTimeout(() => {
          isThrottled = false;
        }, 200);
      }
    };

    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", handleScroll);
      if (throttleTimer) window.clearTimeout(throttleTimer);
    };
  }, [location]);

  return null;
}
