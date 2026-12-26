import React, { useEffect, useState } from "react";
import { MapPin, Trophy, Plus, Home, Search } from "lucide-react";
import { cn, scrollToTopSmooth } from "../../lib/core-utils";
import { preloadRouteChunk } from "../../lib/route-preload";
import { useLocalReceiptsSummary } from "../../hooks/useLocalReceiptsSummary";
import { useDataStore } from "../../store/useDataStore";
import { useAppStore } from "../../store/useAppStore";

interface ASRNavDockProps {
  currentView: string;
  setView: (view: string) => void;
  theme: "light" | "dark";
}

const NAV_ITEMS = [
  { id: "home", icon: Home, label: "Home" },
  { id: "challenges", icon: MapPin, label: "Map" },
  { id: "submit", icon: Plus, label: "Submit" },
  { id: "rankings", icon: Trophy, label: "Stats" },
  { id: "search", icon: Search, label: "Global Search" },
] as const;

function resolveActiveTabId(view: string, isSearchOpen: boolean): string | null {
  if (isSearchOpen) return "search";
  if (view === "home") return "home";
  if (view === "challenges" || view === "map") return "challenges";
  if (
    view === "rankings" ||
    view === "stats" ||
    view === "hof" ||
    view === "wof" ||
    view === "players" ||
    view === "teams" ||
    view === "gyms" ||
    view === "regions" ||
    view === "setters"
  ) {
    return "rankings";
  }
  return null;
}

export const ASRNavDock = React.memo(
  ({ currentView, setView, theme }: ASRNavDockProps) => {
    const isCompact = useAppStore((s) => s.isNavCompact);
    const setIsCompact = useAppStore((s) => s.setIsNavCompact);
    const isKeyboardOpen = useAppStore((s) => s.isKeyboardOpen);
    const setIsKeyboardOpen = useAppStore((s) => s.setIsKeyboardOpen);
    const isMapInspectorOpen = useAppStore((s) => s.isMapInspectorOpen);
    const isSearchOpen = useAppStore((s) => s.isSearchOpen);
    const setIsSearchOpen = useAppStore((s) => s.setIsSearchOpen);
    const triggerRefresh = useDataStore((s) => s.triggerRefresh);
    const triggerMapReset = useAppStore((s) => s.triggerMapReset);
    const openSubmitModal = useAppStore((s) => s.openSubmitModal);
    const { indicatorTone, summary: receiptSummary } = useLocalReceiptsSummary();

    const [optimisticView, setOptimisticView] = useState(currentView);

    useEffect(() => {
      setOptimisticView(currentView);
    }, [currentView]);

    const activeTabId = resolveActiveTabId(optimisticView, isSearchOpen);
    const activeIndex = activeTabId
      ? NAV_ITEMS.findIndex((item) => item.id === activeTabId)
      : -1;

    useEffect(() => {
      const NON_TEXT_INPUT_TYPES = new Set([
        "button",
        "checkbox",
        "color",
        "file",
        "hidden",
        "image",
        "radio",
        "range",
        "reset",
        "submit",
      ]);

      const isTextEntryElement = (el: Element | null): boolean => {
        if (!el || !el.isConnected) return false;
        const tag = el.tagName;
        if (tag === "TEXTAREA" || tag === "SELECT") return true;
        if ((el as HTMLElement).isContentEditable) return true;
        if (tag === "INPUT") {
          const inputType = ((el as HTMLInputElement).type || "text").toLowerCase();
          return !NON_TEXT_INPUT_TYPES.has(inputType);
        }
        return false;
      };

      const isMobileDevice = () =>
        window.matchMedia("(pointer: coarse)").matches || window.innerWidth < 768;

      const syncKeyboardState = () => {
        if (!isMobileDevice()) {
          setIsKeyboardOpen(false);
          return;
        }
        const active = document.activeElement;
        if (!isTextEntryElement(active)) {
          setIsKeyboardOpen(false);
          return;
        }
        if (active?.tagName === "SELECT") {
          setIsKeyboardOpen(true);
          return;
        }
        if (window.visualViewport) {
          const heightRatio = window.visualViewport.height / window.innerHeight;
          setIsKeyboardOpen(heightRatio < 0.85);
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
        if (!isTextEntryElement(target)) {
          setIsKeyboardOpen(false);
          return;
        }
        if (target?.tagName === "SELECT" || !window.visualViewport) {
          setIsKeyboardOpen(true);
          return;
        }
        syncKeyboardState();
      };

      const handleFocusOut = () => {
        window.requestAnimationFrame(() => {
          if (!isTextEntryElement(document.activeElement) || !isMobileDevice()) {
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

    const isHidden = (isKeyboardOpen && !isSearchOpen) || isMapInspectorOpen;

    return (
      <div
        className={cn(
          "md:hidden fixed left-1/2 -translate-x-1/2 z-[100] px-4 w-full max-w-[360px] pointer-events-none transition-[transform,opacity] duration-200 ease-out flex justify-center items-center",
          isHidden
            ? "translate-y-24 opacity-0 pointer-events-none"
            : "translate-y-0 opacity-100",
        )}
        style={{
          bottom: "var(--asr-dock-bottom, max(16px, calc(env(safe-area-inset-bottom, 0px) - 6px)))",
          height: "54px",
        }}
      >
        <div
          className="relative group pointer-events-auto w-full transition-transform duration-300 ease-out will-change-transform"
          style={{ transform: isCompact ? "scale(0.92)" : "scale(1)" }}
        >
          <nav
            aria-label="Mobile navigation"
            data-asr-no-page-zoom="true"
            className={cn(
              "relative grid grid-cols-5 items-center rounded-full border p-1 touch-none select-none",
              theme === "dark"
                ? "bg-[#0a0a0d]/[0.96] border-white/[0.1] shadow-[0_14px_32px_rgba(0,0,0,0.6)]"
                : "bg-white/[0.97] border-black/[0.08] shadow-[0_14px_32px_rgba(0,0,0,0.12)]",
            )}
          >
            {/* Pure-CSS GPU-composited sliding pill — zero layout reads or ResizeObserver */}
            <div
              aria-hidden="true"
              className={cn(
                "asr-nav-pill pointer-events-none absolute top-1 bottom-1 rounded-full z-10",
                theme === "dark"
                  ? "bg-blue-500/18 ring-1 ring-inset ring-blue-400/25"
                  : "bg-blue-500/12 ring-1 ring-inset ring-blue-500/20",
              )}
              style={{
                width: "calc((100% - 8px) / 5)",
                left: "4px",
                transform: `translate3d(${Math.max(0, activeIndex) * 100}%, 0, 0)`,
                opacity: activeIndex >= 0 ? 1 : 0,
              }}
            />

            {NAV_ITEMS.map((item) => {
              const isActive = activeTabId === item.id;
              const Icon = item.icon;
              const isActionTrigger = item.id === "submit" || item.id === "search";

              const itemAriaLabel =
                item.id === "submit"
                  ? receiptSummary.total > 0
                    ? `Submit a send or challenge (${receiptSummary.total} local ${receiptSummary.total === 1 ? "receipt" : "receipts"})`
                    : "Submit a send or challenge"
                  : item.id === "search"
                    ? "Open global search"
                    : `View ${item.label}`;

              return (
                <button
                  key={item.id}
                  type="button"
                  aria-label={itemAriaLabel}
                  aria-current={!isActionTrigger && isActive ? "page" : undefined}
                  aria-expanded={item.id === "search" ? isSearchOpen : undefined}
                  onPointerEnter={() => {
                    preloadRouteChunk(item.id);
                  }}
                  onTouchStart={() => {
                    preloadRouteChunk(item.id);
                  }}
                  onFocus={() => {
                    preloadRouteChunk(item.id);
                  }}
                  onClick={() => {
                    if (item.id === "submit") {
                      setIsSearchOpen(false);
                      openSubmitModal(
                        receiptSummary.rejected > 0 ? { showReceipts: true } : null,
                      );
                      return;
                    }
                    if (item.id === "search") {
                      setIsSearchOpen(!isSearchOpen);
                      return;
                    }
                    if (isSearchOpen) {
                      setIsSearchOpen(false);
                    }
                    const currentActiveId = resolveActiveTabId(currentView, false);
                    if (currentActiveId === item.id) {
                      if (item.id === "challenges") {
                        setIsCompact(false);
                        triggerMapReset();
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
                    "relative flex items-center justify-center flex-1 h-11 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 cursor-pointer overflow-visible transition-transform duration-150 active:scale-[0.88]",
                    isActive ? "z-20" : "z-10",
                  )}
                >
                  <div
                    className={cn(
                      "relative flex items-center justify-center z-10 pointer-events-none transition-colors duration-150",
                      item.id === "submit"
                        ? theme === "dark"
                          ? "w-9 h-9 rounded-full bg-blue-600 text-white shadow-[0_2px_10px_rgba(37,99,235,0.4)]"
                          : "w-9 h-9 rounded-full bg-blue-600 text-white shadow-[0_2px_8px_rgba(37,99,235,0.28)]"
                        : cn(
                            "w-full h-full",
                            isActive
                              ? "text-blue-500"
                              : theme === "dark"
                                ? "text-zinc-400"
                                : "text-zinc-500",
                          ),
                    )}
                  >
                    <Icon
                      size={item.id === "submit" ? 19 : 20}
                      strokeWidth={
                        item.id === "submit" || isActive ? 2.5 : 2
                      }
                    />
                    {item.id === "submit" && indicatorTone && (
                      <span
                        aria-hidden="true"
                        className={cn(
                          "absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2",
                          theme === "dark" ? "ring-[#0a0a0d]" : "ring-white",
                          indicatorTone === "rose"
                            ? "bg-rose-500"
                            : indicatorTone === "emerald"
                              ? "bg-emerald-400"
                              : "bg-amber-400",
                        )}
                      />
                    )}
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
