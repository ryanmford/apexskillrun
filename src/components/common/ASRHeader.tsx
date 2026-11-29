/* eslint-disable @typescript-eslint/no-explicit-any */

import React, { useState, useRef, useEffect } from "react";
import {
  Moon,
  Sun,
  Search,
  ChevronDown,
  ArrowUpRight,
  Plus,
  Check,
} from "lucide-react";
import {
  cn,
  CONFIG,
  buildSisterAppUrl,
  getSearchShortcutLabel,
  slugify,
} from "../../lib/asr-utils";
import { ASRNeonToggle } from "./ASRNeonToggle";
import { PWAInstallButton } from "./PWAInstallButton";
import { useAppStore } from "../../store/useAppStore";

interface ASRHeaderProps {
  theme: "light" | "dark";
  setTheme: (theme: "light" | "dark") => void;
  eventType: "all-time" | "2026";
  setEventType: (type: "all-time" | "2026") => void;
  currentView: string;
  onNavigateView: (view: string) => void;
  activeEntity?: { type?: string; data?: any } | null;
  hideTabs?: boolean;
  centerSlot?: React.ReactNode;
  leftSlot?: React.ReactNode;
  isTransparent?: boolean;
  showSearch?: boolean;
}

const DESKTOP_NAV_ITEMS = [
  { id: "home", label: "Home" },
  { id: "challenges", label: "Challenges" },
  { id: "rankings", label: "Rankings" },
  { id: "hof", label: "HOF" },
];

export const ASRHeader = React.memo(
  ({
    theme,
    setTheme,
    eventType,
    setEventType,
    currentView,
    onNavigateView,
    activeEntity,
    hideTabs,
    centerSlot,
    isTransparent,
  }: ASRHeaderProps) => {
    const setIsSearchOpen = useAppStore((s) => s.setIsSearchOpen);
    const setIsSubmitModalOpen = useAppStore((s) => s.setIsSubmitModalOpen);
    const [isNetworkOpen, setIsNetworkOpen] = useState(false);
    const [isScrolled, setIsScrolled] = useState(false);
    const networkRef = useRef<HTMLDivElement>(null);

    const shortcutLabel = getSearchShortcutLabel();

    useEffect(() => {
      if (!isTransparent) {
        setIsScrolled(false);
        return;
      }
      const handleScroll = () => {
        setIsScrolled(window.scrollY > 40);
      };
      handleScroll();
      window.addEventListener("scroll", handleScroll, { passive: true });
      return () => window.removeEventListener("scroll", handleScroll);
    }, [isTransparent]);

    // Over the dark full-bleed Home hero, force light-on-dark surface until scrolled past hero
    const isOverDarkHero = Boolean(isTransparent && !isScrolled);
    const useDarkSurface = theme === "dark" || isOverDarkHero;
    const surfaceTheme: "light" | "dark" = useDarkSurface ? "dark" : "light";

    useEffect(() => {
      if (!isNetworkOpen) return;
      const onPointerDown = (e: MouseEvent) => {
        if (networkRef.current && !networkRef.current.contains(e.target as Node)) {
          setIsNetworkOpen(false);
        }
      };
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape") setIsNetworkOpen(false);
      };
      window.addEventListener("mousedown", onPointerDown);
      window.addEventListener("keydown", onKeyDown);
      return () => {
        window.removeEventListener("mousedown", onPointerDown);
        window.removeEventListener("keydown", onKeyDown);
      };
    }, [isNetworkOpen]);

    // Deep-link to matching athlete slug on sister apps when inspecting a player/setter
    const entitySlug =
      activeEntity && (activeEntity.type === "player" || activeEntity.type === "setter") && activeEntity.data?.name
        ? slugify(activeEntity.data.name)
        : null;

    const apwSegment = activeEntity?.type === "setter" ? "setters" : "players";
    const apwHref = buildSisterAppUrl(CONFIG.LINKS.APW, {
      path: entitySlug ? `${apwSegment}/${entitySlug}` : "",
      theme,
    });
    const speedRunHref = buildSisterAppUrl(CONFIG.LINKS.SPEED_RUN, {
      path: entitySlug ? `players/${entitySlug}` : "",
      theme,
    });

    const isMapOrRankings =
      currentView === "rankings" ||
      currentView === "players" ||
      currentView === "teams" ||
      currentView === "gyms" ||
      currentView === "regions" ||
      currentView === "setters" ||
      currentView === "challenges";

    return (
      <header
        className={cn(
          "z-[60] w-full px-3 sm:px-5 pb-2.5 sm:pb-3 flex flex-col gap-2.5 pointer-events-auto transition-[background-color,border-color,box-shadow,color] duration-300 select-none border-b",
          isOverDarkHero
            ? "bg-gradient-to-b from-black/75 via-black/40 to-transparent border-transparent shadow-none pt-[max(0.65rem,var(--safe-top))] sm:pt-3.5 text-white"
            : cn(
                "backdrop-blur-xl pt-[max(0.65rem,var(--safe-top))] sm:pt-[max(0.85rem,var(--safe-top))]",
                theme === "dark"
                  ? "bg-zinc-950/85 border-white/[0.06] text-white"
                  : "bg-white/90 border-black/[0.08] text-zinc-950 shadow-xs",
              ),
        )}
      >
        {/* Primary Top Row */}
        <div className="w-full max-w-6xl mx-auto flex items-center justify-between gap-1.5 sm:gap-2">
          {/* Left Zone: Brand + Apex Network Switcher */}
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 shrink-0" ref={networkRef}>
            <button
              type="button"
              onClick={() => {
                setIsNetworkOpen(false);
                onNavigateView("home");
              }}
              className={cn(
                "flex items-center gap-1.5 sm:gap-2 min-h-[40px] px-1 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-purple-500 group transition-colors cursor-pointer",
                useDarkSurface ? "text-white" : "text-zinc-950",
              )}
              aria-label="Apex Skill Run Home"
            >
              <span className="w-2.5 h-2.5 rounded-full bg-purple-500 shadow-[0_0_10px_rgba(168,85,247,0.75)] shrink-0" />
              <span className="font-display text-[13px] sm:text-base font-black uppercase tracking-tight whitespace-nowrap">
                APEX SKILL RUN
              </span>
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setIsNetworkOpen((o) => !o)}
                aria-expanded={isNetworkOpen}
                aria-haspopup="menu"
                aria-label="Switch Apex Network app"
                className={cn(
                  "min-h-[34px] sm:min-h-[36px] px-2 sm:px-2.5 rounded-lg border text-[10px] font-black uppercase tracking-widest inline-flex items-center gap-1 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                  isOverDarkHero
                    ? "border-white/20 bg-black/35 text-zinc-100 hover:text-white hover:bg-black/55 hover:border-white/35"
                    : theme === "dark"
                      ? "border-white/10 bg-white/[0.04] text-zinc-300 hover:text-white hover:border-white/20"
                      : "border-black/10 bg-black/[0.04] text-zinc-700 hover:text-zinc-950 hover:border-black/25",
                )}
              >
                <span className="hidden sm:inline">Apps</span>
                <ChevronDown
                  size={13}
                  className={cn("transition-transform duration-200", isNetworkOpen && "rotate-180")}
                />
              </button>

              {isNetworkOpen && (
                <div
                  role="menu"
                  className={cn(
                    "absolute left-0 top-[calc(100%+8px)] w-72 rounded-2xl border p-1.5 shadow-2xl z-[90]",
                    theme === "dark"
                      ? "bg-zinc-950/98 border-white/12 text-zinc-100"
                      : "bg-white border-black/10 text-zinc-900",
                  )}
                >
                  <div className="px-3 py-1.5 text-[10px] font-black uppercase tracking-widest text-zinc-500">
                    Apex Parkour Ecosystem
                  </div>

                  {/* Current App: APEX SKILL RUN */}
                  <div
                    role="menuitem"
                    className={cn(
                      "flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl",
                      theme === "dark" ? "bg-purple-500/15" : "bg-purple-500/10",
                    )}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wide">
                        <span className="w-2 h-2 rounded-full bg-purple-500 shrink-0" />
                        APEX SKILL RUN
                      </div>
                      <div className="text-[11px] opacity-65 mt-0.5">
                        LVL 1–100 challenge league
                      </div>
                    </div>
                    <Check size={14} className="text-purple-500 shrink-0" />
                  </div>

                  {/* Sister App: APEX SPEED RUN */}
                  <a
                    role="menuitem"
                    href={speedRunHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setIsNetworkOpen(false)}
                    className={cn(
                      "mt-1 flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl transition-colors",
                      theme === "dark" ? "hover:bg-white/5" : "hover:bg-black/5",
                    )}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wide">
                        <span className="w-2 h-2 rounded-full bg-blue-500 shrink-0" />
                        APEX SPEED RUN
                      </div>
                      <div className="text-[11px] opacity-65 mt-0.5">
                        {entitySlug ? "View athlete timed courses" : "Timed speed courses & splits"}
                      </div>
                    </div>
                    <ArrowUpRight size={14} className="opacity-50 shrink-0" />
                  </a>

                  {/* Sister App: APEX PARKOUR WORLD */}
                  <a
                    role="menuitem"
                    href={apwHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setIsNetworkOpen(false)}
                    className={cn(
                      "mt-1 flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl transition-colors",
                      theme === "dark" ? "hover:bg-white/5" : "hover:bg-black/5",
                    )}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wide">
                        <span className="w-2 h-2 rounded-full bg-zinc-400 shrink-0" />
                        APEX PARKOUR WORLD
                      </div>
                      <div className="text-[11px] opacity-65 mt-0.5">
                        {entitySlug ? "View athlete reps & training log" : "Training, coaching & reps hub"}
                      </div>
                    </div>
                    <ArrowUpRight size={14} className="opacity-50 shrink-0" />
                  </a>
                </div>
              )}
            </div>
          </div>

          {/* Center Zone: Desktop Navigation */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-1"
          >
            {DESKTOP_NAV_ITEMS.map((item) => {
              const isActive =
                currentView === item.id ||
                (item.id === "rankings" &&
                  ["players", "teams", "gyms", "regions", "setters"].includes(currentView));
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigateView(item.id)}
                  className={cn(
                    "min-h-[40px] px-3.5 rounded-xl text-xs font-black uppercase tracking-wider transition-colors relative outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                    isActive
                      ? useDarkSurface
                        ? "text-white bg-white/[0.12]"
                        : "text-zinc-950 bg-black/[0.06]"
                      : useDarkSurface
                        ? "text-zinc-200/80 hover:text-white hover:bg-white/[0.08]"
                        : "text-zinc-600 hover:text-zinc-950 hover:bg-black/[0.04]",
                  )}
                >
                  {item.label}
                  {isActive && (
                    <span className="absolute bottom-1 left-3.5 right-3.5 h-0.5 rounded-full bg-purple-500" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right Zone: Search Trigger, Desktop Submit, PWA Install, Theme Toggle */}
          <div className="flex items-center justify-end gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsSearchOpen(true)}
              aria-label="Open global search"
              className={cn(
                "w-9 h-9 sm:w-auto sm:min-h-[40px] sm:px-3 rounded-full border flex items-center justify-center gap-2 text-xs font-bold transition-all active:scale-95 outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                isOverDarkHero
                  ? "bg-black/40 border-white/20 text-white hover:bg-black/60 hover:border-purple-400/70"
                  : theme === "dark"
                    ? "bg-zinc-900/80 border-white/10 text-zinc-300 hover:text-white hover:border-purple-500/40"
                    : "bg-white border-zinc-200 text-zinc-700 hover:text-zinc-950 hover:border-purple-500/40 shadow-xs",
              )}
            >
              <Search size={14} strokeWidth={2.5} />
              <span className="hidden lg:inline opacity-70 font-medium">Search</span>
              <kbd
                className={cn(
                  "hidden sm:inline-block px-1.5 py-0.5 rounded text-[10px] font-mono",
                  useDarkSurface ? "bg-white/15 text-zinc-100" : "bg-black/5 text-zinc-600",
                )}
              >
                {shortcutLabel}
              </kbd>
            </button>

            <button
              type="button"
              onClick={() => setIsSubmitModalOpen(true)}
              className="hidden md:inline-flex min-h-[40px] px-3.5 rounded-full items-center gap-1.5 text-[11px] font-black uppercase tracking-wider transition-all active:scale-95 outline-none focus-visible:ring-2 focus-visible:ring-purple-500 bg-purple-600 hover:bg-purple-500 text-white"
            >
              <Plus size={14} strokeWidth={2.75} />
              <span>Submit</span>
            </button>

            <PWAInstallButton theme={theme} surfaceTheme={surfaceTheme} compact />

            <button
              type="button"
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
              className={cn(
                "w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center rounded-full border transition-all active:scale-95 outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                isOverDarkHero
                  ? "bg-black/40 border-white/20 text-white hover:bg-black/60"
                  : theme === "dark"
                    ? "bg-zinc-900/80 border-white/10 text-zinc-300 hover:text-white hover:bg-zinc-800"
                    : "bg-white border-zinc-200 text-zinc-700 hover:text-zinc-950 hover:bg-zinc-50 shadow-xs",
              )}
            >
              {theme === "dark" ? <Sun size={16} strokeWidth={2.2} /> : <Moon size={16} strokeWidth={2.2} />}
            </button>
          </div>
        </div>

        {/* Secondary Compact Row: Division Toggle (only on Rankings / Challenges) */}
        {!hideTabs && isMapOrRankings && (
          <div className="w-full max-w-6xl mx-auto flex items-center justify-center">
            <ASRNeonToggle
              options={[
                { label: "ALL-TIME", value: "all-time" },
                { label: "2026", value: "2026" },
              ]}
              activeOption={eventType}
              onChange={(t) => setEventType(t as "all-time" | "2026")}
              layoutId="header-pill"
              theme={theme}
              className="w-full max-w-[260px] sm:max-w-[320px]"
            />
          </div>
        )}
        {hideTabs && centerSlot && (
          <div className="w-full max-w-6xl mx-auto flex items-center justify-center">
            {centerSlot}
          </div>
        )}
      </header>
    );
  },
);
