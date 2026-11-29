import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { MapPin, Trophy, Plus, Home, Users } from "lucide-react";
import { cn, scrollToTopSmooth } from "../../lib/asr-utils";
import { preloadRouteChunk } from "../../lib/route-preload";
import { useDataStore } from "../../store/useDataStore";
import { useAppStore } from "../../store/useAppStore";

interface ASRNavDockProps {
  currentView: string;
  setView: (view: string) => void;
  theme: "light" | "dark";
}

const NAV_ITEMS = [
  { id: "home", icon: Home, label: "HOME" },
  { id: "challenges", icon: MapPin, label: "CHALLENGES" },
  { id: "submit", icon: Plus, label: "SUBMIT" },
  { id: "rankings", icon: Users, label: "RANKINGS" },
  { id: "hof", icon: Trophy, label: "HOF" },
] as const;

function resolveActiveTabId(view: string): string | null {
  if (view === "home") return "home";
  if (view === "challenges" || view === "map") return "challenges";
  if (
    view === "rankings" ||
    view === "players" ||
    view === "teams" ||
    view === "gyms" ||
    view === "regions" ||
    view === "setters"
  ) {
    return "rankings";
  }
  if (view === "hof") return "hof";
  return null;
}

export const ASRNavDock = React.memo(
  ({ currentView, setView, theme }: ASRNavDockProps) => {
    const isCompact = useAppStore((s) => s.isNavCompact);
    const setIsCompact = useAppStore((s) => s.setIsNavCompact);
    const isKeyboardOpen = useAppStore((s) => s.isKeyboardOpen);
    const setIsKeyboardOpen = useAppStore((s) => s.setIsKeyboardOpen);
    const isMapInspectorOpen = useAppStore((s) => s.isMapInspectorOpen);
    const triggerRefresh = useDataStore((s) => s.triggerRefresh);
    const openSubmitModal = useAppStore((s) => s.openSubmitModal);

    const [optimisticView, setOptimisticView] = useState(currentView);
    const navRef = useRef<HTMLElement>(null);
    const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
    const [pillMetrics, setPillMetrics] = useState<{
      left: number;
      width: number;
      ready: boolean;
    }>({ left: 0, width: 0, ready: false });

    useEffect(() => {
      setOptimisticView(currentView);
    }, [currentView]);

    const activeTabId = resolveActiveTabId(optimisticView);

    useLayoutEffect(() => {
      const updatePill = () => {
        if (!activeTabId) {
          setPillMetrics((prev) => (prev.ready ? { ...prev, ready: false } : prev));
          return;
        }
        const activeBtn = tabRefs.current[activeTabId];
        if (!activeBtn) return;
        const nextLeft = activeBtn.offsetLeft;
        const nextWidth = activeBtn.offsetWidth;
        setPillMetrics((prev) =>
          prev.left === nextLeft && prev.width === nextWidth && prev.ready
            ? prev
            : { left: nextLeft, width: nextWidth, ready: true },
        );
      };

      updatePill();
      const navEl = navRef.current;
      if (!navEl || typeof ResizeObserver === "undefined") return;
      const observer = new ResizeObserver(updatePill);
      observer.observe(navEl);
      return () => observer.disconnect();
    }, [activeTabId]);

    useEffect(() => {
      const isEditableElement = (el: Element | null): boolean => {
        if (!el || !el.isConnected) return false;
        const tag = el.tagName;
        return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      };

      const isMobileDevice = () =>
        window.matchMedia("(pointer: coarse)").matches || window.innerWidth < 768;

      const syncKeyboardState = () => {
        if (!isMobileDevice()) {
          setIsKeyboardOpen(false);
          return;
        }
        const active = document.activeElement;
        if (!isEditableElement(active)) {
          setIsKeyboardOpen(false);
          return;
        }
        if (window.visualViewport) {
          const heightRatio = window.visualViewport.height / window.innerHeight;
          setIsKeyboardOpen(heightRatio < 0.85 || isEditableElement(active));
        } else {
          setIsKeyboardOpen(true);
        }
      };

      const handleFocusIn = (e: Event) => {
        if (!isMobileDevice()) {
          setIsKeyboardOpen(false);
          return;
        }
        const target = e.target as Element | null;
        if (isEditableElement(target)) {
          setIsKeyboardOpen(true);
        }
      };

      const handleFocusOut = () => {
        window.requestAnimationFrame(() => {
          if (!isEditableElement(document.activeElement) || !isMobileDevice()) {
            setIsKeyboardOpen(false);
          }
        });
      };

      window.addEventListener("focusin", handleFocusIn);
      window.addEventListener("focusout", handleFocusOut);
      window.addEventListener("resize", syncKeyboardState, { passive: true });
      window.visualViewport?.addEventListener("resize", syncKeyboardState);

      return () => {
        window.removeEventListener("focusin", handleFocusIn);
        window.removeEventListener("focusout", handleFocusOut);
        window.removeEventListener("resize", syncKeyboardState);
        window.visualViewport?.removeEventListener("resize", syncKeyboardState);
      };
    }, [setIsKeyboardOpen]);

    useEffect(() => {
      if (
        !document.activeElement ||
        !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)
      ) {
        setIsKeyboardOpen(false);
      }
    }, [currentView, setIsKeyboardOpen]);

    useEffect(() => {
      let lastScrollY = window.scrollY;
      let ticking = false;

      const performScrollCheck = (currentScrollY: number) => {
        if (!ticking) {
          window.requestAnimationFrame(() => {
            if (currentScrollY > lastScrollY && currentScrollY > 150) {
              setIsCompact(true);
            } else if (currentScrollY < lastScrollY - 10 || currentScrollY < 150) {
              setIsCompact(false);
            }
            lastScrollY = currentScrollY;
            ticking = false;
          });
          ticking = true;
        }
      };

      const handleScroll = () => performScrollCheck(window.scrollY);
      const handleCustomScroll = (e: Event) => {
        const ce = e as CustomEvent<{ scrollTop: number }>;
        if (ce.detail && typeof ce.detail.scrollTop === "number") {
          performScrollCheck(ce.detail.scrollTop);
        }
      };

      window.addEventListener("scroll", handleScroll, { passive: true });
      window.addEventListener("asr-scroll", handleCustomScroll, { passive: true });
      return () => {
        window.removeEventListener("scroll", handleScroll);
        window.removeEventListener("asr-scroll", handleCustomScroll);
      };
    }, [setIsCompact]);

    const isHidden = isKeyboardOpen || isMapInspectorOpen;

    return (
      <div
        className={cn(
          "md:hidden fixed left-1/2 -translate-x-1/2 z-[100] px-4 w-full max-w-[392px] pointer-events-none transition-[transform,opacity] duration-300 ease-out flex justify-center items-center",
          isHidden
            ? "translate-y-24 opacity-0 pointer-events-none"
            : "translate-y-0 opacity-100",
        )}
        style={{
          bottom: "max(16px, calc(env(safe-area-inset-bottom, 0px) - 6px))",
          height: "58px",
        }}
      >
        <div
          className="relative group pointer-events-auto w-full transition-transform duration-300 ease-out will-change-transform"
          style={{ transform: isCompact ? "scale(0.92)" : "scale(1)" }}
        >
          <nav
            ref={navRef}
            aria-label="Mobile navigation"
            className={cn(
              "relative flex items-center justify-around rounded-full border backdrop-blur-2xl p-1",
              theme === "dark"
                ? "bg-zinc-900/75 border-white/10 shadow-[0_20px_40px_rgba(0,0,0,0.55)]"
                : "bg-white/85 border-black/[0.06] shadow-[0_20px_40px_rgba(0,0,0,0.12)]",
            )}
          >
            {/* Native CSS linear() spring pill — zero JS frames */}
            <div
              aria-hidden="true"
              className={cn(
                "asr-nav-pill pointer-events-none absolute top-1 bottom-1 left-0 rounded-full z-10",
                theme === "dark" ? "bg-purple-500/15" : "bg-purple-500/10",
              )}
              style={{
                width: `${pillMetrics.width}px`,
                transform: `translate3d(${pillMetrics.left}px, 0, 0)`,
                opacity: pillMetrics.ready ? 1 : 0,
              }}
            />

            {NAV_ITEMS.map((item) => {
              const isActive = activeTabId === item.id;
              const Icon = item.icon;

              return (
                <button
                  key={item.id}
                  ref={(el) => {
                    tabRefs.current[item.id] = el;
                  }}
                  type="button"
                  aria-label={`View ${item.label}`}
                  aria-current={isActive ? "page" : undefined}
                  onPointerEnter={() => preloadRouteChunk(item.id)}
                  onTouchStart={() => preloadRouteChunk(item.id)}
                  onFocus={() => preloadRouteChunk(item.id)}
                  onClick={() => {
                    if (item.id === "submit") {
                      openSubmitModal();
                      return;
                    }
                    const currentActiveId = resolveActiveTabId(currentView);
                    if (currentActiveId === item.id) {
                      if (item.id === "challenges") {
                        setIsCompact(false);
                        triggerRefresh();
                        return;
                      }
                      scrollToTopSmooth();
                      if (document.scrollingElement) {
                        scrollToTopSmooth(document.scrollingElement);
                      }
                      if (window.scrollY < 40) {
                        triggerRefresh();
                      }
                    } else {
                      setOptimisticView(item.id);
                      React.startTransition(() => {
                        setView(item.id);
                      });
                    }
                  }}
                  style={{ WebkitTapHighlightColor: "transparent" }}
                  className={cn(
                    "relative flex flex-col items-center justify-center flex-1 h-12 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-purple-500 cursor-pointer overflow-visible transition-transform duration-150 active:scale-[0.86]",
                    isActive ? "z-20" : "z-10",
                  )}
                >
                  <div className="relative flex flex-col items-center justify-center z-10 w-full h-full pointer-events-none">
                    <div
                      className="asr-nav-icon"
                      style={{
                        transform: isActive ? "translateY(-1px)" : "translateY(0)",
                        color: isActive
                          ? "#a855f7"
                          : theme === "dark"
                            ? "#a1a1aa"
                            : "#71717a",
                      }}
                    >
                      <Icon
                        size={item.id === "submit" ? 25 : 22}
                        strokeWidth={
                          item.id === "submit" && !isActive
                            ? 2.5
                            : isActive
                              ? 2.5
                              : 2
                        }
                        className={cn(
                          "transition-shadow duration-300",
                          isActive && theme === "dark"
                            ? "drop-shadow-[0_0_8px_rgba(168,85,247,0.65)]"
                            : "",
                        )}
                      />
                    </div>
                  </div>
                </button>
              );
            })}
          </nav>
        </div>
      </div>
    );
  },
);
