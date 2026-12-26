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
  appendEcosystemUtm,
  buildApwEntityPath,
  buildSpeedRunEntityPath,
  buildSisterAppUrl,
  getSearchShortcutLabel,
  trackEvent,
} from "../../lib/core-utils";
import { preloadRouteChunk } from "../../lib/route-preload";
import { useLocalReceiptsSummary } from "../../hooks/useLocalReceiptsSummary";
import { PWAInstallButton } from "./PWAInstallButton";
import { ASRLogoMark } from "./ASRLogoMark";
import { useAppStore } from "../../store/useAppStore";

interface ASRHeaderProps {
  theme: "light" | "dark";
  setTheme: (theme: "light" | "dark") => void;
  currentView: string;
  onNavigateView: (view: string) => void;
  activeEntitySlug?: string | null;
  activeEntityType?: string | null;
  activeEntityName?: string | null;
  activeEntityCountry?: string | null;
  activeEntityCity?: string | null;
  centerSlot?: React.ReactNode;
  isTransparent?: boolean;
  overHero?: boolean;
  overDarkHero?: boolean;
}

const DESKTOP_NAV_ITEMS = [
  { id: "home", label: "Home" },
  { id: "challenges", label: "Map" },
  { id: "rankings", label: "Stats" },
];

export const ASRHeader = React.memo(
  ({
    theme,
    setTheme,
    currentView,
    onNavigateView,
    activeEntitySlug,
    activeEntityType,
    activeEntityName,
    activeEntityCountry,
    activeEntityCity,
    centerSlot,
    isTransparent,
    overHero: overHeroProp,
    overDarkHero: overDarkHeroProp,
  }: ASRHeaderProps) => {
    const setIsSearchOpen = useAppStore((s) => s.setIsSearchOpen);
    const openSubmitModal = useAppStore((s) => s.openSubmitModal);
    const { indicatorTone, summary: receiptSummary } = useLocalReceiptsSummary();
    const submitLabel =
      receiptSummary.rejected > 0
        ? "Submit send or challenge — action needed on submission"
        : receiptSummary.pending > 0
          ? "Submit send or challenge — submission pending audit"
          : receiptSummary.approved > 0
            ? "Submit send or challenge — submission verified live"
            : "Submit send or challenge";
    const handleHeaderSubmitClick = () => {
      openSubmitModal(
        receiptSummary.rejected > 0 ? { showReceipts: true } : null,
      );
    };
    const [isNetworkOpen, setIsNetworkOpen] = useState(false);
    const [isScrolled, setIsScrolled] = useState(false);
    const headerRef = useRef<HTMLElement>(null);
    const networkRef = useRef<HTMLDivElement>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const focusFirstOnOpenRef = useRef(false);

    const shortcutLabel = getSearchShortcutLabel();

    const prevViewRef = useRef(currentView);
    const allowSurfaceTransition =
      currentView === "home" && prevViewRef.current === "home";

    useEffect(() => {
      prevViewRef.current = currentView;
    }, [currentView]);

    const useIsomorphicLayoutEffect =
      typeof window !== "undefined" ? React.useLayoutEffect : useEffect;

    useIsomorphicLayoutEffect(() => {
      const el = headerRef.current;
      if (!el || typeof window === "undefined") return;
      const syncHeight = () => {
        const h = Math.floor(el.getBoundingClientRect().height);
        if (h > 0) {
          document.documentElement.style.setProperty("--asr-header-h", `${h}px`);
        }
      };
      syncHeight();
      if (typeof ResizeObserver === "undefined") return;
      const ro = new ResizeObserver(syncHeight);
      ro.observe(el);
      return () => ro.disconnect();
    }, []);

    useEffect(() => {
      if (typeof overHeroProp === "boolean" || typeof overDarkHeroProp === "boolean") return;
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
    }, [isTransparent, overHeroProp, overDarkHeroProp]);

    // Over the full-bleed Home hero, feather borderless/shadowless chrome in both Dark and Light themes until scrolled
    const isOverHero =
      typeof overHeroProp === "boolean"
        ? overHeroProp
        : typeof overDarkHeroProp === "boolean"
          ? overDarkHeroProp
          : Boolean(isTransparent && !isScrolled);
    const isOverDarkHero =
      typeof overDarkHeroProp === "boolean"
        ? overDarkHeroProp
        : Boolean(isOverHero && theme === "dark");
    const isOverLightHero = Boolean(isOverHero && !isOverDarkHero && theme === "light");
    const useDarkSurface = theme === "dark" || isOverDarkHero;
    const surfaceTheme: "light" | "dark" = useDarkSurface ? "dark" : "light";

    useEffect(() => {
      if (!isNetworkOpen) return;

      const getMenuItems = () =>
        menuRef.current
          ? (Array.from(
              menuRef.current.querySelectorAll('[role="menuitem"]'),
            ) as HTMLElement[])
          : [];

      if (focusFirstOnOpenRef.current) {
        focusFirstOnOpenRef.current = false;
        window.requestAnimationFrame(() => {
          getMenuItems()[0]?.focus();
        });
      }

      const onPointerDown = (e: PointerEvent) => {
        if (networkRef.current && !networkRef.current.contains(e.target as Node)) {
          setIsNetworkOpen(false);
        }
      };

      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          setIsNetworkOpen(false);
          triggerRef.current?.focus();
          return;
        }
        const items = getMenuItems();
        if (items.length === 0) return;
        const activeIdx = items.indexOf(document.activeElement as HTMLElement);
        if (e.key === "ArrowDown") {
          e.preventDefault();
          const next = activeIdx < 0 ? 0 : (activeIdx + 1) % items.length;
          items[next]?.focus();
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          const prev =
            activeIdx < 0
              ? items.length - 1
              : (activeIdx - 1 + items.length) % items.length;
          items[prev]?.focus();
        } else if (e.key === "Home") {
          e.preventDefault();
          items[0]?.focus();
        } else if (e.key === "End") {
          e.preventDefault();
          items[items.length - 1]?.focus();
        }
      };

      window.addEventListener("pointerdown", onPointerDown);
      window.addEventListener("keydown", onKeyDown);
      return () => {
        window.removeEventListener("pointerdown", onPointerDown);
        window.removeEventListener("keydown", onKeyDown);
      };
    }, [isNetworkOpen]);

    // Deep-link to matching entity slug/search/location on sister apps when inspecting an entity
    const apwPath = buildApwEntityPath(activeEntityType, activeEntitySlug, {
      name: activeEntityName,
      country: activeEntityCountry,
      city: activeEntityCity,
    });
    const apwHref = appendEcosystemUtm(
      buildSisterAppUrl(CONFIG.LINKS.APW, {
        path: apwPath,
        theme,
        forwardUtms: false,
      }),
      "app_switcher",
      "apw",
      activeEntityType || currentView,
    );
    const speedRunPath = buildSpeedRunEntityPath(
      activeEntityType,
      activeEntitySlug,
      {
        country: activeEntityCountry,
        city: activeEntityCity,
      },
    );
    const speedRunHref = appendEcosystemUtm(
      buildSisterAppUrl(CONFIG.LINKS.SPEED_RUN, {
        path: speedRunPath,
        theme,
        forwardUtms: false,
      }),
      "app_switcher",
      "speed-run",
      activeEntityType || currentView,
    );
    const hqHref = appendEcosystemUtm(
      buildSisterAppUrl(CONFIG.LINKS.HQ, { theme, forwardUtms: false }),
      "app_switcher",
      "apex-co",
      currentView,
    );

    const speedRunHint = speedRunPath
      ? speedRunPath.startsWith("courses")
        ? "MAP"
        : activeEntityType === "setter"
          ? "SETTER"
          : "PROFILE"
      : null;
    const apwHint = apwPath
      ? apwPath.startsWith("map")
        ? "MAP"
        : activeEntityType === "setter"
          ? "SETTER"
          : "PROFILE"
      : null;

    return (
      <header
        ref={headerRef}
        data-asr-no-page-zoom="true"
        className={cn(
          "relative z-[60] w-full px-2 min-[360px]:px-3 sm:px-5 pt-[max(0.375rem,var(--safe-top))] sm:pt-[max(0.5rem,var(--safe-top))] pb-1.5 sm:pb-2 flex flex-col pointer-events-auto border-b select-none touch-none",
          allowSurfaceTransition
            ? "transition-[background-color,border-color,box-shadow,color] duration-200"
            : "transition-none",
          isOverHero
            ? cn(
                "shadow-none",
                useDarkSurface
                  ? "bg-zinc-950/0 border-white/0 text-white"
                  : "bg-[#FAFAFA]/0 border-black/0 text-zinc-950",
              )
            : theme === "dark"
              ? "bg-zinc-950 border-white/[0.08] text-white"
              : "bg-white border-black/[0.08] text-zinc-950 shadow-xs",
        )}
      >
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute inset-0 bg-gradient-to-b bg-no-repeat",
            useDarkSurface
              ? "from-black/45 via-black/15 to-transparent"
              : "from-[#FAFAFA]/55 via-[#FAFAFA]/20 to-transparent",
            allowSurfaceTransition
              ? "transition-opacity duration-200"
              : "transition-none",
            isOverHero ? "opacity-100" : "opacity-0",
          )}
        />

        {/* Primary Top Row */}
        <div className="relative z-10 w-full max-w-6xl mx-auto flex items-center justify-between gap-1 sm:gap-2">
          {/* Left Zone: Brand + Apex Network Switcher */}
          <div
            className="relative flex items-center gap-0 sm:gap-1 min-w-0 shrink-0"
            ref={networkRef}
          >
            <button
              type="button"
              onPointerEnter={() => preloadRouteChunk("home")}
              onFocus={() => preloadRouteChunk("home")}
              onClick={() => {
                setIsNetworkOpen(false);
                onNavigateView("home");
              }}
              className={cn(
                "flex items-center gap-1.5 min-[375px]:gap-2 sm:gap-2.5 min-h-[44px] px-1 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-blue-500 group transition-colors cursor-pointer",
                useDarkSurface ? "text-white" : "text-zinc-950",
              )}
              aria-label="Apex Skill Run Home"
            >
              <ASRLogoMark
                surfaceTheme={surfaceTheme}
                className="h-5 sm:h-6 w-auto"
              />
              <span className="font-display text-[12.5px] min-[375px]:text-sm sm:text-base font-black uppercase tracking-tight whitespace-nowrap">
                APEX SKILL RUN
              </span>
            </button>

            <button
              ref={triggerRef}
              type="button"
              onClick={() => setIsNetworkOpen((o) => !o)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" && !isNetworkOpen) {
                  e.preventDefault();
                  focusFirstOnOpenRef.current = true;
                  setIsNetworkOpen(true);
                }
              }}
              aria-expanded={isNetworkOpen}
              aria-haspopup="menu"
              aria-label="Switch Apex app"
              className={cn(
                "min-w-[44px] min-h-[44px] rounded-xl inline-flex items-center justify-center transition-colors cursor-pointer shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                isOverDarkHero
                  ? isNetworkOpen
                    ? "bg-white/15 text-white"
                    : "text-white/65 hover:text-white hover:bg-white/10"
                  : isOverLightHero
                    ? isNetworkOpen
                      ? "bg-black/[0.08] text-zinc-950"
                      : "text-zinc-700 hover:text-zinc-950 hover:bg-black/[0.06]"
                    : theme === "dark"
                      ? isNetworkOpen
                        ? "bg-white/10 text-white"
                        : "text-zinc-400 hover:text-white hover:bg-white/10"
                      : isNetworkOpen
                        ? "bg-zinc-100 text-zinc-950"
                        : "text-zinc-500 hover:text-zinc-950 hover:bg-zinc-100",
              )}
            >
              <ChevronDown
                className={cn(
                  "w-4 h-4 transition-transform duration-150",
                  isNetworkOpen && "rotate-180",
                )}
                aria-hidden="true"
              />
            </button>

            {isNetworkOpen && (
              <div
                ref={menuRef}
                role="menu"
                aria-label="Apex Apps"
                className={cn(
                  "asr-dialog-in absolute left-0 top-full mt-2 w-64 rounded-2xl border p-1.5 shadow-2xl z-[120]",
                  theme === "dark"
                    ? "bg-zinc-950 border-white/12 text-zinc-100"
                    : "bg-white border-zinc-200 text-zinc-950",
                )}
              >
                <div
                  className={cn(
                    "px-2.5 pt-1 pb-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.14em]",
                    theme === "dark" ? "text-zinc-400" : "text-zinc-500",
                  )}
                >
                  APEX APPS
                </div>

                {/* Current App: APEX SKILL RUN */}
                <button
                  type="button"
                  role="menuitem"
                  aria-current="page"
                  onClick={() => {
                    setIsNetworkOpen(false);
                    triggerRef.current?.focus();
                  }}
                  className={cn(
                    "w-full min-h-[44px] px-2.5 py-2 rounded-xl flex items-center justify-between gap-2.5 text-left cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                    theme === "dark" ? "bg-white/[0.08]" : "bg-zinc-100/90",
                  )}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="w-1 h-4 rounded-full bg-[#3b82f6] shrink-0"
                      aria-hidden="true"
                    />
                    <span className="font-display text-xs font-bold uppercase tracking-tight truncate">
                      APEX SKILL RUN
                    </span>
                  </div>
                  <Check
                    className={cn(
                      "w-4 h-4 shrink-0",
                      theme === "dark" ? "text-[#60a5fa]" : "text-[#1d4ed8]",
                    )}
                    aria-hidden="true"
                  />
                </button>

                {/* Sister App: APEX SPEED RUN */}
                <a
                  role="menuitem"
                  href={speedRunHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => {
                    trackEvent("outbound_click", {
                      link_url: speedRunHref,
                      link_type: "switcher_speed_run",
                    });
                    setIsNetworkOpen(false);
                  }}
                  className={cn(
                    "mt-0.5 w-full min-h-[44px] px-2.5 py-2 rounded-xl flex items-center justify-between gap-2.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                    theme === "dark" ? "hover:bg-white/[0.06]" : "hover:bg-zinc-100/80",
                  )}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="w-1 h-4 rounded-full bg-[#f4792f] shrink-0"
                      aria-hidden="true"
                    />
                    <span className="font-display text-xs font-bold uppercase tracking-tight truncate">
                      APEX SPEED RUN
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 shrink-0">
                    {speedRunHint && (
                      <span
                        className={cn(
                          "font-mono text-[10px] font-semibold uppercase",
                          theme === "dark" ? "text-[#f99b52]" : "text-[#d65317]",
                        )}
                      >
                        {speedRunHint}
                      </span>
                    )}
                    <ArrowUpRight className="w-3.5 h-3.5 text-zinc-400 shrink-0" aria-hidden="true" />
                  </span>
                </a>

                {/* Sister App: APEX PARKOUR WORLD */}
                <a
                  role="menuitem"
                  href={apwHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => {
                    trackEvent("outbound_click", {
                      link_url: apwHref,
                      link_type: "switcher_apw",
                    });
                    setIsNetworkOpen(false);
                  }}
                  className={cn(
                    "mt-0.5 w-full min-h-[44px] px-2.5 py-2 rounded-xl flex items-center justify-between gap-2.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                    theme === "dark" ? "hover:bg-white/[0.06]" : "hover:bg-zinc-100/80",
                  )}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={cn(
                        "w-1 h-4 rounded-full shrink-0",
                        theme === "dark" ? "bg-white" : "bg-zinc-950",
                      )}
                      aria-hidden="true"
                    />
                    <span className="font-display text-xs font-bold uppercase tracking-tight truncate">
                      APEX PARKOUR WORLD
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 shrink-0">
                    {apwHint && (
                      <span
                        className={cn(
                          "font-mono text-[10px] font-semibold uppercase",
                          theme === "dark" ? "text-zinc-300" : "text-zinc-600",
                        )}
                      >
                        {apwHint}
                      </span>
                    )}
                    <ArrowUpRight className="w-3.5 h-3.5 text-zinc-400 shrink-0" aria-hidden="true" />
                  </span>
                </a>

                {/* Parent Brand: APEX MOVEMENT (HQ) */}
                <a
                  role="menuitem"
                  href={hqHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => {
                    trackEvent("outbound_click", {
                      link_url: hqHref,
                      link_type: "switcher_apex_co",
                    });
                    setIsNetworkOpen(false);
                  }}
                  className={cn(
                    "mt-0.5 w-full min-h-[44px] px-2.5 py-2 rounded-xl flex items-center justify-between gap-2.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                    theme === "dark" ? "hover:bg-white/[0.06]" : "hover:bg-zinc-100/80",
                  )}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={cn(
                        "w-1 h-4 rounded-full shrink-0",
                        theme === "dark" ? "bg-zinc-500" : "bg-zinc-400",
                      )}
                      aria-hidden="true"
                    />
                    <span className="font-display text-xs font-bold uppercase tracking-tight truncate">
                      APEX MOVEMENT CO
                    </span>
                  </div>
                  <ArrowUpRight className="w-3.5 h-3.5 text-zinc-400 shrink-0" aria-hidden="true" />
                </a>
              </div>
            )}
          </div>

          {/* Center Zone: Desktop Navigation */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-1"
          >
            {DESKTOP_NAV_ITEMS.map((item) => {
              const isActive =
                currentView === item.id ||
                (item.id === "challenges" && currentView === "map") ||
                (item.id === "rankings" &&
                  [
                    "stats",
                    "hof",
                    "wof",
                    "players",
                    "teams",
                    "gyms",
                    "regions",
                    "setters",
                  ].includes(currentView));
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={isActive ? "page" : undefined}
                  onPointerEnter={() => preloadRouteChunk(item.id)}
                  onFocus={() => preloadRouteChunk(item.id)}
                  onClick={() => onNavigateView(item.id)}
                  className={cn(
                    "min-h-[44px] px-3.5 rounded-xl text-xs font-black uppercase tracking-wider transition-colors relative outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer",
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
                    <span className="absolute bottom-1.5 left-3.5 right-3.5 h-0.5 rounded-full bg-[#3b82f6]" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right Zone: Search Trigger, Mobile Subtle Submit, Desktop Submit, PWA Install, Theme Toggle */}
          <div className="flex items-center justify-end gap-1 sm:gap-2 shrink-0">
            <button
              type="button"
              onPointerEnter={() => preloadRouteChunk("search")}
              onFocus={() => preloadRouteChunk("search")}
              onClick={() => setIsSearchOpen(true)}
              aria-label="Open global search"
              className={cn(
                "hidden md:inline-flex min-h-[44px] px-3 rounded-xl border items-center justify-center gap-2 text-xs font-bold transition-[background-color,border-color,color,transform] duration-150 transform-gpu backface-hidden active:scale-95 outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer whitespace-nowrap shrink-0",
                isOverDarkHero
                  ? "bg-black/40 border-white/20 text-white hover:bg-black/60 hover:border-blue-400/70"
                  : isOverLightHero
                    ? "bg-white/75 border-black/[0.12] text-zinc-800 hover:text-zinc-950 hover:bg-white/95 hover:border-blue-500/45 shadow-none"
                    : theme === "dark"
                      ? "bg-zinc-900/85 border-white/[0.12] text-zinc-300 hover:text-white hover:bg-zinc-800 hover:border-blue-400/40"
                      : "bg-white border-black/[0.12] text-zinc-700 hover:text-zinc-950 hover:bg-zinc-50 hover:border-blue-500/40 shadow-xs",
              )}
            >
              <Search size={15} strokeWidth={2.5} />
              <span className="hidden lg:inline opacity-70 font-medium">search</span>
              <kbd
                className={cn(
                  "hidden sm:inline-block px-1.5 py-0.5 rounded text-[10px] font-mono",
                  useDarkSurface ? "bg-white/15 text-zinc-100" : "bg-black/[0.06] text-zinc-600",
                )}
              >
                {shortcutLabel}
              </kbd>
            </button>

            <button
              type="button"
              onPointerEnter={() => preloadRouteChunk("submit")}
              onTouchStart={() => preloadRouteChunk("submit")}
              onFocus={() => preloadRouteChunk("submit")}
              onClick={handleHeaderSubmitClick}
              aria-label="Submit send or challenge"
              title={submitLabel}
              className={cn(
                "md:hidden w-11 h-11 flex items-center justify-center rounded-xl border transition-[background-color,border-color,color,transform] duration-150 transform-gpu backface-hidden active:scale-95 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 shrink-0 relative",
                isOverDarkHero
                  ? "bg-black/40 border-white/20 text-white hover:bg-black/60"
                  : isOverLightHero
                    ? "bg-white/75 border-black/[0.12] text-zinc-800 hover:bg-white/95 hover:text-zinc-950 shadow-none"
                    : theme === "dark"
                      ? "bg-zinc-900/85 border-white/[0.12] text-zinc-200 hover:text-white hover:bg-zinc-800"
                      : "bg-white border-black/[0.12] text-zinc-700 hover:text-zinc-950 hover:bg-zinc-50 shadow-xs",
              )}
            >
              <Plus size={18} strokeWidth={2.5} />
              {indicatorTone && (
                <span
                  aria-hidden="true"
                  className={cn(
                    "absolute top-1.5 right-1.5 w-2 h-2 rounded-full ring-2",
                    isOverDarkHero || theme === "dark"
                      ? "ring-zinc-950"
                      : "ring-white",
                    indicatorTone === "rose"
                      ? "bg-rose-500"
                      : indicatorTone === "emerald"
                        ? "bg-emerald-500"
                        : "bg-amber-400",
                  )}
                />
              )}
            </button>

            <button
              type="button"
              onPointerEnter={() => preloadRouteChunk("submit")}
              onFocus={() => preloadRouteChunk("submit")}
              onClick={handleHeaderSubmitClick}
              aria-label={submitLabel}
              title={submitLabel}
              className="relative hidden md:inline-flex min-h-[44px] px-3.5 rounded-xl border border-blue-400/20 items-center gap-1.5 text-[11px] font-black uppercase tracking-wider transition-[background-color,border-color,color,transform] duration-150 transform-gpu backface-hidden active:scale-95 outline-none focus-visible:ring-2 focus-visible:ring-blue-500 bg-blue-600 hover:bg-blue-500 text-white cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus size={14} strokeWidth={2.5} />
              <span>Submit</span>
              {indicatorTone && (
                <span
                  aria-hidden="true"
                  className={cn(
                    "absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full ring-2",
                    isOverDarkHero || theme === "dark"
                      ? "ring-zinc-950"
                      : "ring-white",
                    indicatorTone === "rose"
                      ? "bg-rose-500"
                      : indicatorTone === "emerald"
                        ? "bg-emerald-500"
                        : "bg-amber-400",
                  )}
                />
              )}
            </button>

            <PWAInstallButton
              theme={theme}
              surfaceTheme={surfaceTheme}
              overDarkHero={isOverDarkHero}
              overLightHero={isOverLightHero}
              compact
            />

            <button
              type="button"
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
              className={cn(
                "w-11 h-11 flex items-center justify-center rounded-xl border transition-[background-color,border-color,color,transform] duration-150 transform-gpu backface-hidden active:scale-95 outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer shrink-0",
                isOverDarkHero
                  ? "bg-black/40 border-white/20 text-white hover:bg-black/60"
                  : isOverLightHero
                    ? "bg-white/75 border-black/[0.12] text-zinc-800 hover:text-zinc-950 hover:bg-white/95 shadow-none"
                    : theme === "dark"
                      ? "bg-zinc-900/85 border-white/[0.12] text-zinc-300 hover:text-white hover:bg-zinc-800"
                      : "bg-white border-black/[0.12] text-zinc-700 hover:text-zinc-950 hover:bg-zinc-50 shadow-xs",
              )}
            >
              {theme === "dark" ? <Sun size={16} strokeWidth={2} /> : <Moon size={16} strokeWidth={2} />}
            </button>
          </div>
        </div>

        {centerSlot && (
          <div className="relative z-10 w-full max-w-6xl mx-auto flex items-center justify-center pt-1.5">
            {centerSlot}
          </div>
        )}
      </header>
    );
  },
);
