import React, { useEffect } from "react";
import { MapPin, Trophy, Plus, Home, Users } from "lucide-react";
import { motion } from "motion/react";
import { cn } from "../../lib/asr-utils";
import { useDataStore } from "../../store/useDataStore";
import { useAppStore } from "../../store/useAppStore";

interface ASRNavDockProps {
  currentView: string;
  setView: (view: string) => void;
  theme: "light" | "dark";
}

export const ASRNavDock = React.memo(
  ({ currentView, setView, theme }: ASRNavDockProps) => {
    const isCompact = useAppStore((s) => s.isNavCompact);
    const setIsCompact = useAppStore((s) => s.setIsNavCompact);
    const isKeyboardOpen = useAppStore((s) => s.isKeyboardOpen);
    const setIsKeyboardOpen = useAppStore((s) => s.setIsKeyboardOpen);
    const isMapInspectorOpen = useAppStore((s) => s.isMapInspectorOpen);
    const triggerRefresh = useDataStore((s) => s.triggerRefresh);
    const setIsSubmitModalOpen = useAppStore((s) => s.setIsSubmitModalOpen);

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

    const navItems = [
      { id: "home", icon: Home, label: "HOME" },
      { id: "challenges", icon: MapPin, label: "CHALLENGES" },
      { id: "submit", icon: Plus, label: "SUBMIT" },
      { id: "rankings", icon: Users, label: "RANKINGS" },
      { id: "hof", icon: Trophy, label: "HOF" },
    ];

    const isHidden = isKeyboardOpen || isMapInspectorOpen;

    return (
      <div
        className={cn(
          "md:hidden fixed left-1/2 -translate-x-1/2 z-[100] px-4 w-full pointer-events-none transition-all duration-300 ease-out flex justify-center items-center",
          isCompact ? "max-w-[332px]" : "max-w-[392px]",
          isHidden
            ? "translate-y-24 opacity-0 pointer-events-none"
            : "translate-y-0 opacity-100",
        )}
        style={{
          bottom: "max(16px, calc(env(safe-area-inset-bottom, 0px) - 6px))",
          height: "58px",
        }}
      >
        <div className="relative group pointer-events-auto w-full">
          <nav
            aria-label="Mobile navigation"
            className={cn(
              "relative flex items-center justify-around rounded-full border backdrop-blur-2xl transition-all duration-300 ease-out p-1",
              theme === "dark"
                ? "bg-zinc-900/75 border-white/10 shadow-[0_20px_40px_rgba(0,0,0,0.55)]"
                : "bg-white/85 border-black/[0.06] shadow-[0_20px_40px_rgba(0,0,0,0.12)]",
            )}
          >
            {navItems.map((item) => {
              const isActive =
                currentView === item.id ||
                (item.id === "challenges" && currentView === "map") ||
                (item.id === "rankings" &&
                  ["players", "teams", "gyms", "regions", "setters"].includes(currentView));
              const Icon = item.icon;

              return (
                <motion.button
                  key={item.id}
                  type="button"
                  aria-label={`View ${item.label}`}
                  onMouseEnter={() => {
                    if (item.id === "challenges") import("../views/MapSkillsView");
                    if (item.id === "rankings") import("../views/RankingsView");
                    if (item.id === "hof") import("../views/ASRWallOfFame");
                  }}
                  onTouchStart={() => {
                    if (item.id === "challenges") import("../views/MapSkillsView");
                    if (item.id === "rankings") import("../views/RankingsView");
                    if (item.id === "hof") import("../views/ASRWallOfFame");
                  }}
                  onClick={() => {
                    if (item.id === "submit") {
                      setIsSubmitModalOpen(true);
                      return;
                    }
                    if (isActive || (item.id === "hof" && currentView === "hof")) {
                      if (item.id === "challenges") {
                        setIsCompact(false);
                        triggerRefresh();
                        return;
                      }
                      window.scrollTo({ top: 0, left: 0, behavior: "smooth" });
                      if (document.scrollingElement) {
                        document.scrollingElement.scrollTo({ top: 0, left: 0, behavior: "smooth" });
                      }
                      if (window.scrollY < 40) {
                        triggerRefresh();
                      }
                    } else {
                      setView(item.id);
                    }
                  }}
                  whileTap={{ scale: 0.86 }}
                  style={{ WebkitTapHighlightColor: "transparent" }}
                  className={cn(
                    "relative flex flex-col items-center justify-center flex-1 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-purple-500 cursor-pointer overflow-visible transition-[height] duration-300 ease-out",
                    isCompact ? "h-10" : "h-12",
                    isActive ? "z-20" : "z-10",
                  )}
                >
                  {isActive && (
                    <motion.div
                      layoutId="active-pill"
                      className={cn(
                        "absolute inset-0 rounded-full",
                        theme === "dark"
                          ? "bg-purple-500/15"
                          : "bg-purple-500/10",
                      )}
                      transition={{
                        type: "spring",
                        stiffness: 500,
                        damping: 35,
                        mass: 0.8,
                      }}
                    />
                  )}

                  <div className="relative flex flex-col items-center justify-center z-10 w-full h-full pointer-events-none">
                    <motion.div
                      initial={false}
                      animate={{
                        y: isActive ? -1 : 0,
                        color: isActive
                          ? "#a855f7"
                          : theme === "dark"
                            ? "#a1a1aa"
                            : "#71717a",
                      }}
                      transition={{
                        type: "spring",
                        stiffness: 500,
                        damping: 35,
                        mass: 0.8,
                      }}
                    >
                      <Icon
                        size={
                          item.id === "submit"
                            ? isCompact
                              ? 22
                              : 25
                            : isCompact
                              ? 18
                              : 22
                        }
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
                    </motion.div>
                  </div>
                </motion.button>
              );
            })}
          </nav>
        </div>
      </div>
    );
  },
);
