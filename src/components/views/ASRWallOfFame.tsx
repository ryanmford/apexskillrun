import React, { useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";
import { Calendar, ChevronDown } from "lucide-react";
import { useDataStore } from "../../store/useDataStore";
import { useSettersDerived } from "../../hooks/useDerivedData";
import {
  prefetchPlayerDetail,
  cancelPrefetchPlayerDetail,
  promoteToFullSnapshot,
} from "../../hooks/useASRData";
import { calculateWofStats } from "../../lib/asr-client-stats";
import { sortAthletesWithTiebreakers } from "../../lib/asr-snapshot";
import {
  cn,
  computeActivityStreaks,
  expandPerfActivityItems,
  getCombinedFlags,
  scrollToTopSmooth,
} from "../../lib/asr-utils";
import { useOnlineStatus } from "../../hooks/useOnlineStatus";
import { ASRSectionHeading } from "../common/ASRSectionHeading";
import { ASRRankBadge } from "../ASRListItems";
import {
  CompactPromoFooter,
  InspectorSegmentedControl,
} from "../common/ASRPrimitives";
import { ASREmptyState } from "../common/ASREmptyState";
import { WallOfFameSkeleton } from "../common/Skeletons";

interface ASRWallOfFameProps {
  onEntityClick: (
    type: string,
    data: Record<string, unknown>,
    options?: Record<string, unknown>,
  ) => void;
  theme: "light" | "dark";
  embedded?: boolean;
}

interface HofEntry extends Record<string, unknown> {
  id?: string;
  pKey?: string;
  name: string;
  country?: string;
  flag?: string;
  location?: string;
  rating?: number;
  pts?: number;
  contributionScore?: number;
  impact?: number;
  sets?: number;
  cities?: number;
  countries?: number;
  sends?: number;
  firstSends?: number;
}

const HOF_SECTIONS = [
  { l: "TOP RATED", pill: "TOP RATED", subtitle: "AVERAGE POINTS OF TOP 10 SENDS", k: "rating" },
  { l: "MOST POINTS", pill: "POINTS", subtitle: "TOTAL POINTS FROM ALL VERIFIED SENDS", k: "pts" },
  { l: "MOST SENDS", pill: "SENDS", subtitle: "TOTAL VERIFIED SENDS", k: "sends" },
  { l: "MOST FIRST SENDS", pill: "1ST SENDS", subtitle: "FIRST TO SEND A CHALLENGE", k: "firstSends" },
  { l: "MOST CITIES", pill: "CITIES", subtitle: "TOTAL CITIES SENT IN", k: "cities" },
  { l: "MOST COUNTRIES", pill: "COUNTRIES", subtitle: "TOTAL COUNTRIES SENT IN", k: "countries" },
  { l: "MOST 🪙", pill: "MOST 🪙", subtitle: "COINS EARNED FROM SENDS, LEADS, & ASSISTS", k: "contributionScore" },
  { l: "MOST IMPACT", pill: "IMPACT", subtitle: "TOTAL SENDS ON ALL CHALLENGES SET", k: "impact" },
  { l: "MOST SETS", pill: "SETS", subtitle: "TOTAL SETS", k: "sets" },
] as const;

function formatHofVal(secKey: string, a: HofEntry): string | number {
  if (secKey === "rating") return Number(a.rating || 0).toFixed(2);
  if (secKey === "pts") return Number(a.pts || 0).toFixed(2);
  if (secKey === "contributionScore") return Number(a.contributionScore || 0).toFixed(2);
  if (secKey === "impact") return Number(a.impact || 0);
  if (secKey === "sets") return Number(a.sets || 0);
  if (secKey === "cities") return Number(a.cities || 0);
  if (secKey === "countries") return Number(a.countries || 0);
  const raw = a[secKey];
  return typeof raw === "number" ? raw : 0;
}

export const ASRWallOfFame = React.memo(
  ({ onEntityClick, theme, embedded = false }: ASRWallOfFameProps) => {
    const data = useDataStore((s) => s.data);
    const atPerfs = useDataStore((s) => s.atPerfs);
    const lbAT = useDataStore((s) => s.lbAT);
    const atMet = useDataStore((s) => s.atMet);
    const cMet = useDataStore((s) => s.cMet);
    const skillRunsHistory = useDataStore((s) => s.skillRunsHistory);
    const snapshotKind = useDataStore((s) => s.snapshotKind);
    const hasError = useDataStore((s) => s.hasError);
    const isLoading = useDataStore((s) => s.isLoading);
    const isOnline = useOnlineStatus();
    const { settersWithImpact } = useSettersDerived();
    const location = useLocation();

    const [visibleCounts, setVisibleCounts] = useState<Record<string, number>>({});
    const [activeWindow, setActiveWindow] = useState<"30d" | "year">("30d");
    const [activeJumpId, setActiveJumpId] = useState<string | null>(null);

    useEffect(() => {
      if (snapshotKind === "directory" && isOnline) {
        promoteToFullSnapshot().catch(() => {});
      }
    }, [snapshotKind, isOnline]);

    const isFullSnapshot = snapshotKind === "full";

    const stats = useMemo(() => {
      if (!data || data.length === 0) return null;
      return calculateWofStats(
        data,
        isFullSnapshot ? atPerfs : {},
        lbAT,
        atMet,
        settersWithImpact,
        cMet,
      );
    }, [data, lbAT, atMet, atPerfs, isFullSnapshot, settersWithImpact, cMet]);

    const activityBoards = useMemo(() => {
      if (!isFullSnapshot || !data || data.length === 0 || !atPerfs) {
        return {
          active30d: [] as Array<HofEntry & { value: number }>,
          activeYear: [] as Array<HofEntry & { value: number }>,
          consistent: [] as Array<HofEntry & { bestMonthStreak: number; currentMonthStreak: number }>,
        };
      }

      const seen = new Set<string>();
      const active30d: Array<HofEntry & { value: number }> = [];
      const activeYear: Array<HofEntry & { value: number }> = [];
      const consistent: Array<
        HofEntry & { bestMonthStreak: number; currentMonthStreak: number }
      > = [];
      const now = new Date();

      for (const raw of data) {
        const entry = raw as unknown as HofEntry;
        if (!entry || (entry as { isDivider?: boolean }).isDivider) continue;
        const pKey = String(entry.pKey || entry.name || "");
        if (!pKey || seen.has(pKey)) continue;
        seen.add(pKey);

        const perfMap = atPerfs[pKey] || atPerfs[entry.name?.toLowerCase() || ""];
        if (!perfMap || typeof perfMap !== "object") continue;
        const perfs = Object.values(perfMap) as Array<{
          date?: string | null;
          firstDate?: string | null;
          sendCount?: number | null;
          label?: string | null;
        }>;
        if (perfs.length === 0) continue;

        const streaks = computeActivityStreaks(
          expandPerfActivityItems(perfs, { pKey, skillRunsHistory }),
          now,
        );
        if (streaks.sends30d > 0) {
          active30d.push({ ...entry, value: streaks.sends30d });
        }
        if (streaks.sendsYear > 0) {
          activeYear.push({ ...entry, value: streaks.sendsYear });
        }
        if (streaks.bestMonthStreak >= 2) {
          consistent.push({
            ...entry,
            bestMonthStreak: streaks.bestMonthStreak,
            currentMonthStreak: streaks.currentMonthStreak,
          });
        }
      }

      const sortByCount = (
        a: HofEntry & { value: number },
        b: HofEntry & { value: number },
      ) =>
        b.value - a.value ||
        Number(b.sends || 0) - Number(a.sends || 0) ||
        Number(b.rating || 0) - Number(a.rating || 0) ||
        String(a.name || "").localeCompare(String(b.name || ""));

      active30d.sort(sortByCount);
      activeYear.sort(sortByCount);
      consistent.sort(
        (a, b) =>
          b.bestMonthStreak - a.bestMonthStreak ||
          b.currentMonthStreak - a.currentMonthStreak ||
          Number(b.sends || 0) - Number(a.sends || 0) ||
          String(a.name || "").localeCompare(String(b.name || "")),
      );

      return { active30d, activeYear, consistent };
    }, [data, atPerfs, skillRunsHistory, isFullSnapshot]);

    const scrollToSection = React.useCallback((id: string) => {
      const el = document.getElementById(id);
      if (!el) return;

      const header = document.querySelector("header");
      const headerHeight = header ? header.getBoundingClientRect().height : 56;
      const extraPadding = 16;

      const elementTop =
        el.getBoundingClientRect().top +
        (window.pageYOffset ||
          window.scrollY ||
          document.documentElement.scrollTop ||
          0);
      const targetScrollY = Math.max(0, elementTop - headerHeight - extraPadding);

      scrollToTopSmooth(window, targetScrollY);
    }, []);

    // Smooth-scroll when deep-linking directly to a #hof-* board (re-runs after stats / full-snapshot hydration)
    useEffect(() => {
      const rawHash = location.hash?.replace(/^#/, "") || "";
      if (!rawHash.startsWith("hof-") || rawHash === "hof-top" || !stats) return;

      setActiveJumpId(rawHash);
      const raf = window.requestAnimationFrame(() => {
        scrollToSection(rawHash);
      });
      return () => window.cancelAnimationFrame(raf);
    }, [location.hash, stats, isFullSnapshot, scrollToSection]);

    if (!stats) {
      if (hasError || !isOnline || !isLoading) {
        return (
          <div className="flex flex-col items-center justify-center p-6 sm:p-10 min-h-[50vh]">
            <ASREmptyState
              title={!isOnline ? "OFFLINE" : hasError ? "NETWORK ERROR" : "NO HALL OF FAME DATA"}
              description={
                !isOnline
                  ? "Reconnect to load the Hall of Fame."
                  : hasError
                    ? "Could not reach the leaderboard feed."
                    : "No Hall of Fame records are available yet."
              }
              theme={theme}
            />
          </div>
        );
      }
      return <WallOfFameSkeleton />;
    }

    const isHydratingActivityBoards =
      !isFullSnapshot && snapshotKind === "directory" && isOnline;
    const showMostActive =
      isHydratingActivityBoards ||
      activityBoards.active30d.length > 0 ||
      activityBoards.activeYear.length > 0;
    const showMostConsistent =
      isHydratingActivityBoards || activityBoards.consistent.length > 0;

    const quickJumpItems: ReadonlyArray<{ id: string; label: string; ariaLabel: string }> = [
      ...HOF_SECTIONS.map((sec) => ({
        id: `hof-${sec.k}`,
        label: sec.pill,
        ariaLabel: `Jump to ${sec.l}`,
      })),
      ...(showMostActive
        ? [{ id: "hof-most-active", label: "ACTIVE", ariaLabel: "Jump to Most Active" }]
        : []),
      ...(showMostConsistent
        ? [{ id: "hof-most-consistent", label: "CONSISTENT", ariaLabel: "Jump to Most Consistent" }]
        : []),
    ];

    const cardSurface =
      theme === "dark"
        ? "bg-zinc-950/90 text-zinc-100 border border-white/[0.08]"
        : "bg-white text-zinc-900 border border-black/[0.08]";
    const rowDivide =
      theme === "dark" ? "divide-y divide-white/[0.06]" : "divide-y divide-black/[0.06]";

    return (
      <div
        id="hof-top"
        className={cn(
          "flex flex-col gap-4 sm:gap-6 animate-in fade-in duration-300 w-full mx-auto",
          embedded ? "pb-8 max-w-5xl" : "pb-32 max-w-6xl",
        )}
      >
        {/* Sleek Individual Pill Quick-Jump Rail */}
        <div
          className={cn(
            "w-full flex flex-col gap-1.5",
            embedded ? "px-3 sm:px-4 pt-1" : "px-4 sm:px-6 pt-3",
          )}
        >
          <div className="relative">
            <nav
              aria-label="Hall of Fame quick jumps"
              className="flex flex-nowrap sm:flex-wrap items-center gap-1.5 overflow-x-auto sm:overflow-visible no-scrollbar overscroll-x-contain py-1.5 pr-8 sm:pr-0"
            >
              {quickJumpItems.map((item) => {
                const isSelected = activeJumpId === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-label={item.ariaLabel}
                    onClick={() => {
                      setActiveJumpId(item.id);
                      scrollToSection(item.id);
                    }}
                    className={cn(
                      "relative before:content-[''] before:absolute before:-inset-y-1.5 before:inset-x-0 h-8 px-3.5 rounded-full border text-[10.5px] sm:text-[11px] font-display font-black uppercase tracking-[0.07em] leading-none whitespace-nowrap shrink-0 transition-colors duration-150 active:scale-[0.97] cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 select-none",
                      isSelected
                        ? theme === "dark"
                          ? "bg-blue-500/15 border-blue-400/50 text-blue-300"
                          : "bg-blue-600 border-blue-600 text-white"
                        : theme === "dark"
                          ? "bg-white/[0.035] border-white/[0.08] text-zinc-400 hover:text-white hover:bg-blue-500/10 hover:border-blue-400/40"
                          : "bg-black/[0.025] border-black/[0.08] text-zinc-600 hover:text-zinc-950 hover:bg-blue-500/[0.08] hover:border-blue-500/35",
                    )}
                  >
                    {item.label}
                  </button>
                );
              })}
            </nav>
            <div
              aria-hidden="true"
              className={cn(
                "pointer-events-none sm:hidden absolute right-0 inset-y-0 w-8 bg-gradient-to-l to-transparent",
                theme === "dark" ? "from-[#030303]" : "from-[#FAFAFA]",
              )}
            />
          </div>

          <p className="text-[10px] font-bold text-zinc-500/80 tracking-[0.12em] uppercase select-none">
            * 10+ CHALLENGES TO QUALIFY (CAREER BOARDS)
          </p>
        </div>

        {/* Leaderboard Grids */}
        <div
          className={cn(
            "grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6",
            embedded ? "px-3 sm:px-4" : "px-4 sm:px-6",
          )}
        >
          {HOF_SECTIONS.map((sec) => (
            <div
              key={sec.k}
              id={`hof-${sec.k}`}
              className="scroll-mt-[calc(var(--asr-header-h,56px)+1rem)] sm:scroll-mt-24 flex flex-col gap-2 sm:gap-3"
            >
              <ASRSectionHeading
                title={sec.l}
                subtitle={sec.subtitle}
                theme={theme}
                className="pt-1 pb-0.5"
              />
              <div className={cn("rounded-2xl overflow-hidden", cardSurface)}>
                <div className={cn("flex flex-col", rowDivide)}>
                  {(() => {
                    const limit = visibleCounts[sec.k] || 10;
                    const items = (stats.topStats as Record<string, HofEntry[]>)[sec.k] || [];
                    const isSetterBoard = sec.k === "impact" || sec.k === "sets";

                    if (items.length === 0) {
                      return (
                        <div className="py-10 px-6 text-center text-xs font-bold uppercase tracking-widest opacity-50">
                          No qualifying records yet
                        </div>
                      );
                    }

                    const getNumericMetric = (entry: HofEntry): number => {
                      if (sec.k === "rating") return Number(entry.rating || 0);
                      if (sec.k === "pts") return Number(entry.pts || 0);
                      if (sec.k === "contributionScore") {
                        return Number(entry.contributionScore || 0);
                      }
                      if (sec.k === "impact") return Number(entry.impact || 0);
                      if (sec.k === "sets") return Number(entry.sets || 0);
                      if (sec.k === "cities") return Number(entry.cities || 0);
                      if (sec.k === "countries") return Number(entry.countries || 0);
                      const raw = entry[sec.k];
                      return typeof raw === "number" ? raw : Number(raw || 0);
                    };

                    const visibleSlice = items.slice(0, limit);
                    let currentRank = 1;
                    const rankedVisibleItems = visibleSlice.map((a, i) => {
                      const displayVal = formatHofVal(sec.k, a);
                      if (i > 0) {
                        const prev = visibleSlice[i - 1];
                        const isTied =
                          sec.k === "rating"
                            ? sortAthletesWithTiebreakers(
                                prev as never,
                                a as never,
                              ) === 0
                            : Math.abs(
                                getNumericMetric(a) - getNumericMetric(prev),
                              ) < 1e-6;
                        if (!isTied) {
                          currentRank = i + 1;
                        }
                      }
                      return { a, displayVal, rank: currentRank };
                    });

                    return (
                      <>
                        {rankedVisibleItems.map(({ a, displayVal, rank }, i) => {
                          const isTop3 = rank <= 3;
                          const isFirst = rank === 1;
                          const flags = getCombinedFlags(a);
                          const hoverClass =
                            theme === "dark"
                              ? "hover:bg-blue-500/10"
                              : "hover:bg-blue-500/5";

                          return (
                            <button
                              key={a.id || a.pKey || i}
                              type="button"
                              onMouseEnter={() => {
                                const key = String(a.pKey || a.name || "");
                                if (key) prefetchPlayerDetail(key);
                              }}
                              onFocus={() => {
                                const key = String(a.pKey || a.name || "");
                                if (key) prefetchPlayerDetail(key);
                              }}
                              onMouseLeave={() =>
                                cancelPrefetchPlayerDetail(String(a.pKey || a.name || ""))
                              }
                              onClick={() =>
                                onEntityClick(
                                  isSetterBoard ? "setter" : "player",
                                  a,
                                  { initialMode: "all-time" },
                                )
                              }
                              className={cn(
                                "min-h-[44px] flex items-center justify-between py-2 sm:py-3.5 px-3.5 sm:px-5 transition-colors duration-150 group relative overflow-hidden outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-inset select-none cursor-pointer",
                                hoverClass,
                                isFirst && (theme === "dark" ? "bg-white/[0.02]" : "bg-black/[0.02]"),
                              )}
                            >
                              <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0 z-10 relative flex-1 pr-2 sm:pr-4">
                                <ASRRankBadge rank={rank} />
                                <div className="flex flex-col text-left min-w-0">
                                  <span
                                    className={cn(
                                      "text-[13px] sm:text-[16px] lg:text-[18px] font-black uppercase truncate pr-1 sm:pr-2 leading-none transition-colors group-hover:text-blue-500",
                                      isFirst
                                        ? theme === "dark"
                                          ? "text-white"
                                          : "text-zinc-900"
                                        : theme === "dark"
                                          ? "text-zinc-100"
                                          : "text-zinc-900",
                                    )}
                                  >
                                    {flags} {a.name}
                                  </span>
                                </div>
                              </div>
                              <div className="flex items-center justify-end gap-1.5 sm:gap-2 shrink-0 text-right z-10 relative">
                                <span
                                  className={cn(
                                    "text-[13px] sm:text-[19px] lg:text-[22px] font-mono font-black tracking-tight whitespace-nowrap transition-colors tabular-nums text-right group-hover:text-blue-500",
                                    isTop3
                                      ? "text-blue-500"
                                      : theme === "dark"
                                        ? "text-white"
                                        : "text-zinc-900",
                                  )}
                                >
                                  {displayVal}
                                </span>
                              </div>
                            </button>
                          );
                        })}
                        {items.length > limit && (
                          <div className="flex justify-center p-2.5 sm:p-4">
                            <button
                              type="button"
                              className="min-h-[44px] group flex flex-col items-center justify-center gap-0.5 px-6 py-1.5 sm:py-3 bg-transparent hover:bg-black/5 dark:hover:bg-white/5 active:bg-black/10 dark:active:bg-white/10 active:scale-[0.98] text-[9.5px] sm:text-[10px] font-black tracking-widest uppercase text-zinc-400 hover:text-blue-500 active:text-blue-500 transition-all duration-300 rounded-2xl cursor-pointer"
                              onClick={() =>
                                setVisibleCounts((prev) => ({
                                  ...prev,
                                  [sec.k]: limit + 10,
                                }))
                              }
                            >
                              <ChevronDown className="w-4 h-4 sm:w-5 sm:h-5 group-hover:translate-y-0.5 transition-transform" />
                              Load More
                            </button>
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>
              </div>
            </div>
          ))}

          {/* MOST ACTIVE (30D / YEAR) */}
          {showMostActive && (
            <div
              id="hof-most-active"
              className="scroll-mt-[calc(var(--asr-header-h,56px)+1rem)] sm:scroll-mt-24 flex flex-col gap-2 sm:gap-3"
            >
              <div className="flex items-end justify-between gap-2 pt-1 pb-0.5">
                <ASRSectionHeading
                  title="MOST ACTIVE"
                  subtitle={
                    activeWindow === "30d"
                      ? "VERIFIED SENDS IN THE LAST 30 DAYS"
                      : `VERIFIED SENDS IN ${new Date().getFullYear()}`
                  }
                  theme={theme}
                />
                <InspectorSegmentedControl
                  options={
                    [
                      { value: "30d", label: "30D" },
                      { value: "year", label: String(new Date().getFullYear()) },
                    ] as const
                  }
                  value={activeWindow}
                  onChange={setActiveWindow}
                  theme={theme}
                  ariaLabel="Most active time window"
                  size="sm"
                />
              </div>
              <div className={cn("rounded-2xl overflow-hidden", cardSurface)}>
                <div className={cn("flex flex-col", rowDivide)}>
                  {(() => {
                    const list =
                      activeWindow === "30d"
                        ? activityBoards.active30d
                        : activityBoards.activeYear;
                    const limitKey = `most-active-${activeWindow}`;
                    const limit = visibleCounts[limitKey] || 10;

                    if (isHydratingActivityBoards && list.length === 0) {
                      return (
                        <>
                          {Array.from({ length: 5 }, (_, idx) => (
                            <div
                              key={idx}
                              aria-hidden="true"
                              className="min-h-[44px] flex items-center justify-between py-2 sm:py-3.5 px-3.5 sm:px-5"
                            >
                              <div className="flex items-center gap-3 flex-1">
                                <div
                                  className={cn(
                                    "w-6 h-6 rounded-full animate-pulse",
                                    theme === "dark" ? "bg-white/[0.08]" : "bg-black/[0.07]",
                                  )}
                                />
                                <div
                                  className={cn(
                                    "h-4 w-32 sm:w-44 rounded animate-pulse",
                                    theme === "dark" ? "bg-white/[0.08]" : "bg-black/[0.07]",
                                  )}
                                />
                              </div>
                              <div
                                className={cn(
                                  "h-5 w-10 rounded animate-pulse",
                                  theme === "dark" ? "bg-white/[0.08]" : "bg-black/[0.07]",
                                )}
                              />
                            </div>
                          ))}
                        </>
                      );
                    }

                    if (list.length === 0) {
                      return (
                        <div className="py-10 px-6 text-center text-xs font-bold uppercase tracking-widest opacity-50">
                          No dated sends in this window yet
                        </div>
                      );
                    }

                    let currentRank = 1;
                    let prevVal: number | null = null;
                    const ranked = list.slice(0, limit).map((a, i) => {
                      if (i > 0 && a.value !== prevVal) currentRank = i + 1;
                      prevVal = a.value;
                      return { a, rank: currentRank };
                    });

                    return (
                      <>
                        {ranked.map(({ a, rank }, i) => {
                          const flags = getCombinedFlags(a);
                          const isTop3 = rank <= 3;
                          return (
                            <button
                              key={a.id || a.pKey || i}
                              type="button"
                              onMouseEnter={() => {
                                const key = String(a.pKey || a.name || "");
                                if (key) prefetchPlayerDetail(key);
                              }}
                              onFocus={() => {
                                const key = String(a.pKey || a.name || "");
                                if (key) prefetchPlayerDetail(key);
                              }}
                              onMouseLeave={() =>
                                cancelPrefetchPlayerDetail(String(a.pKey || a.name || ""))
                              }
                              onClick={() =>
                                onEntityClick("player", a, { initialMode: "all-time" })
                              }
                              className={cn(
                                "min-h-[44px] flex items-center justify-between py-2 sm:py-3.5 px-3.5 sm:px-5 transition-colors duration-150 group relative overflow-hidden outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-inset select-none cursor-pointer",
                                theme === "dark"
                                  ? "hover:bg-blue-500/10"
                                  : "hover:bg-blue-500/5",
                              )}
                            >
                              <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0 flex-1 pr-2">
                                <ASRRankBadge rank={rank} />
                                <span
                                  className={cn(
                                    "text-[13px] sm:text-[16px] lg:text-[18px] font-black uppercase truncate leading-none transition-colors group-hover:text-blue-500",
                                    theme === "dark" ? "text-zinc-100" : "text-zinc-900",
                                  )}
                                >
                                  {flags} {a.name}
                                </span>
                              </div>
                              <span
                                className={cn(
                                  "text-[13px] sm:text-[19px] lg:text-[22px] font-mono font-black tracking-tight tabular-nums whitespace-nowrap group-hover:text-blue-500",
                                  isTop3
                                    ? "text-blue-500"
                                    : theme === "dark"
                                      ? "text-white"
                                      : "text-zinc-900",
                                )}
                              >
                                {Math.round(a.value)}
                              </span>
                            </button>
                          );
                        })}
                        {list.length > limit && (
                          <div className="flex justify-center p-2.5 sm:p-4">
                            <button
                              type="button"
                              className="min-h-[44px] group flex flex-col items-center justify-center gap-0.5 px-6 py-1.5 sm:py-3 bg-transparent hover:bg-black/5 dark:hover:bg-white/5 text-[9.5px] sm:text-[10px] font-black tracking-widest uppercase text-zinc-400 hover:text-blue-500 transition-all duration-300 rounded-2xl cursor-pointer"
                              onClick={() =>
                                setVisibleCounts((prev) => ({
                                  ...prev,
                                  [limitKey]: limit + 10,
                                }))
                              }
                            >
                              <ChevronDown className="w-4 h-4 sm:w-5 sm:h-5 group-hover:translate-y-0.5 transition-transform" />
                              Load More
                            </button>
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>
              </div>
            </div>
          )}

          {/* MOST CONSISTENT (MONTHLY STREAKS) */}
          {showMostConsistent && (
            <div
              id="hof-most-consistent"
              className="scroll-mt-[calc(var(--asr-header-h,56px)+1rem)] sm:scroll-mt-24 flex flex-col gap-2 sm:gap-3"
            >
              <ASRSectionHeading
                title="MOST CONSISTENT"
                subtitle="LONGEST CONSECUTIVE MONTHLY SEND STREAK"
                theme={theme}
                className="pt-1 pb-0.5"
              />
              <div className={cn("rounded-2xl overflow-hidden", cardSurface)}>
                <div className={cn("flex flex-col", rowDivide)}>
                  {(() => {
                    const list = activityBoards.consistent;
                    const limitKey = "most-consistent";
                    const limit = visibleCounts[limitKey] || 10;

                    if (isHydratingActivityBoards && list.length === 0) {
                      return (
                        <>
                          {Array.from({ length: 5 }, (_, idx) => (
                            <div
                              key={idx}
                              aria-hidden="true"
                              className="min-h-[44px] flex items-center justify-between py-2 sm:py-3.5 px-3.5 sm:px-5"
                            >
                              <div className="flex items-center gap-3 flex-1">
                                <div
                                  className={cn(
                                    "w-6 h-6 rounded-full animate-pulse",
                                    theme === "dark" ? "bg-white/[0.08]" : "bg-black/[0.07]",
                                  )}
                                />
                                <div
                                  className={cn(
                                    "h-4 w-32 sm:w-44 rounded animate-pulse",
                                    theme === "dark" ? "bg-white/[0.08]" : "bg-black/[0.07]",
                                  )}
                                />
                              </div>
                              <div
                                className={cn(
                                  "h-5 w-14 rounded animate-pulse",
                                  theme === "dark" ? "bg-white/[0.08]" : "bg-black/[0.07]",
                                )}
                              />
                            </div>
                          ))}
                        </>
                      );
                    }

                    if (list.length === 0) {
                      return (
                        <div className="py-10 px-6 text-center text-xs font-bold uppercase tracking-widest opacity-50">
                          No multi-month streaks recorded yet
                        </div>
                      );
                    }

                    let currentRank = 1;
                    let prevVal: number | null = null;
                    const ranked = list.slice(0, limit).map((a, i) => {
                      if (i > 0 && a.bestMonthStreak !== prevVal) currentRank = i + 1;
                      prevVal = a.bestMonthStreak;
                      return { a, rank: currentRank };
                    });

                    return (
                      <>
                        {ranked.map(({ a, rank }, i) => {
                          const flags = getCombinedFlags(a);
                          const isTop3 = rank <= 3;
                          const isActive = a.currentMonthStreak > 0;
                          return (
                            <button
                              key={a.id || a.pKey || i}
                              type="button"
                              onMouseEnter={() => {
                                const key = String(a.pKey || a.name || "");
                                if (key) prefetchPlayerDetail(key);
                              }}
                              onFocus={() => {
                                const key = String(a.pKey || a.name || "");
                                if (key) prefetchPlayerDetail(key);
                              }}
                              onMouseLeave={() =>
                                cancelPrefetchPlayerDetail(String(a.pKey || a.name || ""))
                              }
                              onClick={() =>
                                onEntityClick("player", a, { initialMode: "all-time" })
                              }
                              className={cn(
                                "min-h-[44px] flex items-center justify-between py-2 sm:py-3.5 px-3.5 sm:px-5 transition-colors duration-150 group relative overflow-hidden outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-inset select-none cursor-pointer",
                                theme === "dark"
                                  ? "hover:bg-blue-500/10"
                                  : "hover:bg-blue-500/5",
                              )}
                            >
                              <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0 flex-1 pr-2">
                                <ASRRankBadge rank={rank} />
                                <div className="flex flex-col text-left min-w-0">
                                  <span
                                    className={cn(
                                      "text-[13px] sm:text-[16px] lg:text-[18px] font-black uppercase truncate leading-none transition-colors group-hover:text-blue-500",
                                      theme === "dark" ? "text-zinc-100" : "text-zinc-900",
                                    )}
                                  >
                                    {flags} {a.name}
                                  </span>
                                  {isActive && (
                                    <span className="mt-1 inline-flex items-center gap-1 text-[9px] font-mono font-black uppercase tracking-widest text-emerald-500">
                                      <Calendar size={10} className="shrink-0" />
                                      ACTIVE ({a.currentMonthStreak} MO)
                                    </span>
                                  )}
                                </div>
                              </div>
                              <span
                                className={cn(
                                  "text-[13px] sm:text-[19px] lg:text-[22px] font-mono font-black tracking-tight tabular-nums whitespace-nowrap group-hover:text-blue-500",
                                  isTop3
                                    ? "text-blue-500"
                                    : theme === "dark"
                                      ? "text-white"
                                      : "text-zinc-900",
                                )}
                              >
                                {Math.round(a.bestMonthStreak)} MO
                              </span>
                            </button>
                          );
                        })}
                        {list.length > limit && (
                          <div className="flex justify-center p-2.5 sm:p-4">
                            <button
                              type="button"
                              className="min-h-[44px] group flex flex-col items-center justify-center gap-0.5 px-6 py-1.5 sm:py-3 bg-transparent hover:bg-black/5 dark:hover:bg-white/5 text-[9.5px] sm:text-[10px] font-black tracking-widest uppercase text-zinc-400 hover:text-blue-500 transition-all duration-300 rounded-2xl cursor-pointer"
                              onClick={() =>
                                setVisibleCounts((prev) => ({
                                  ...prev,
                                  [limitKey]: limit + 10,
                                }))
                              }
                            >
                              <ChevronDown className="w-4 h-4 sm:w-5 sm:h-5 group-hover:translate-y-0.5 transition-transform" />
                              Load More
                            </button>
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>
              </div>
            </div>
          )}
        </div>

        {!embedded && (
          <div className="px-4 sm:px-6 mt-2">
            <CompactPromoFooter scope="page" entityKey="hof" theme={theme} />
          </div>
        )}
      </div>
    );
  },
);
