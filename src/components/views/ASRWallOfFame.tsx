import React, { useEffect, useMemo, useState } from "react";
import { ChevronDown, ArrowUpDown, Flame } from "lucide-react";
import { useDataStore } from "../../store/useDataStore";
import { useSettersDerived } from "../../hooks/useDerivedData";
import {
  prefetchPlayerDetail,
  cancelPrefetchPlayerDetail,
  promoteToFullSnapshot,
} from "../../hooks/useASRData";
import { calculateWofStats } from "../../lib/asr-data";
import {
  cn,
  computeActivityStreaks,
  fixCountryEntity,
  getCombinedFlags,
  scrollToTopSmooth,
} from "../../lib/asr-utils";
import { useOnlineStatus } from "../../hooks/useOnlineStatus";
import { ASRSectionHeading } from "../common/ASRSectionHeading";
import { ASRRankBadge } from "../ASRListItems";
import { CompactPromoFooter } from "../common/ASRPrimitives";
import { ASREmptyState } from "../common/ASREmptyState";
import { WallOfFameSkeleton } from "../common/Skeletons";

interface ASRWallOfFameProps {
  onEntityClick: (
    type: string,
    data: Record<string, unknown>,
    options?: Record<string, unknown>,
  ) => void;
  theme: "light" | "dark";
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

interface CountryMedalRow {
  name: string;
  flag: string;
  gold: number;
  silver: number;
  bronze: number;
  total: number;
}

type MedalSortKey = "gold" | "silver" | "bronze" | "total";

const HOF_SECTIONS = [
  { l: "TOP RATED", subtitle: "AVERAGE POINTS OF TOP 10 SENDS", k: "rating" },
  { l: "MOST POINTS", subtitle: "TOTAL POINTS FROM ALL VERIFIED SENDS", k: "pts" },
  { l: "MOST SENDS", subtitle: "TOTAL VERIFIED SENDS", k: "sends" },
  { l: "MOST FIRST SENDS", subtitle: "FIRST TO SEND A CHALLENGE", k: "firstSends" },
  { l: "MOST CITIES", subtitle: "TOTAL CITIES SENT IN", k: "cities" },
  { l: "MOST COUNTRIES", subtitle: "TOTAL COUNTRIES SENT IN", k: "countries" },
  { l: "MOST 🪙", subtitle: "COINS EARNED FROM SENDS, LEADS, & ASSISTS", k: "contributionScore" },
  { l: "MOST IMPACT", subtitle: "TOTAL SENDS ON ALL CHALLENGES SET", k: "impact" },
  { l: "MOST SETS", subtitle: "TOTAL SETS", k: "sets" },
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
  ({ onEntityClick, theme }: ASRWallOfFameProps) => {
    const data = useDataStore((s) => s.data);
    const atPerfs = useDataStore((s) => s.atPerfs);
    const lbAT = useDataStore((s) => s.lbAT);
    const atMet = useDataStore((s) => s.atMet);
    const cMet = useDataStore((s) => s.cMet);
    const snapshotKind = useDataStore((s) => s.snapshotKind);
    const hasError = useDataStore((s) => s.hasError);
    const isLoading = useDataStore((s) => s.isLoading);
    const isOnline = useOnlineStatus();
    const { settersWithImpact } = useSettersDerived();
    const [visibleCounts, setVisibleCounts] = useState<Record<string, number>>({});
    const [medalSort, setMedalSort] = useState<MedalSortKey>("gold");
    const [activeWindow, setActiveWindow] = useState<"30d" | "year">("30d");

    useEffect(() => {
      if (snapshotKind === "directory" && isOnline) {
        promoteToFullSnapshot().catch(() => {});
      }
    }, [snapshotKind, isOnline]);

    const isFullSnapshot = snapshotKind !== "directory";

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
        return { active30d: [] as Array<HofEntry & { value: number }>, activeYear: [] as Array<HofEntry & { value: number }>, consistent: [] as Array<HofEntry & { bestMonthStreak: number; currentMonthStreak: number }> };
      }

      const seen = new Set<string>();
      const active30d: Array<HofEntry & { value: number }> = [];
      const activeYear: Array<HofEntry & { value: number }> = [];
      const consistent: Array<HofEntry & { bestMonthStreak: number; currentMonthStreak: number }> = [];
      const now = new Date();

      for (const raw of data) {
        const entry = raw as unknown as HofEntry;
        if (!entry || (entry as { isDivider?: boolean }).isDivider) continue;
        const pKey = String(entry.pKey || entry.name || "");
        if (!pKey || seen.has(pKey)) continue;
        seen.add(pKey);

        const perfMap = atPerfs[pKey] || atPerfs[entry.name?.toLowerCase() || ""];
        if (!perfMap || typeof perfMap !== "object") continue;
        const perfs = Object.values(perfMap) as Array<{ date?: string | null }>;
        if (perfs.length === 0) continue;

        const streaks = computeActivityStreaks(perfs, now);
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

      const sortByCount = (a: HofEntry & { value: number }, b: HofEntry & { value: number }) =>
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
    }, [data, atPerfs, isFullSnapshot]);

    const hasActivityBoards =
      activityBoards.active30d.length > 0 ||
      activityBoards.activeYear.length > 0 ||
      activityBoards.consistent.length > 0;

    const countryMedals = useMemo(() => {
      if (!stats) return [];
      const topStats = stats.topStats as Record<string, HofEntry[]>;
      const tally = new Map<string, CountryMedalRow>();

      for (const sec of HOF_SECTIONS) {
        const items = topStats[sec.k] || [];
        let currentRank = 1;
        let prevValKey: string | null = null;

        for (let i = 0; i < items.length; i++) {
          const entry = items[i];
          const valKey = String(formatHofVal(sec.k, entry));
          if (i > 0 && valKey !== prevValKey) {
            currentRank = i + 1;
          }
          prevValKey = valKey;
          if (currentRank > 3) break;

          const metaFallback =
            (entry.pKey && atMet?.[entry.pKey]) ||
            (entry.name && atMet?.[entry.name.toLowerCase()]);
          const rawCountry = String(
            entry.country || metaFallback?.country || "",
          ).trim();
          const rawFlag = String(
            entry.flag || metaFallback?.flag || getCombinedFlags(entry) || "",
          ).trim();

          const resolved = fixCountryEntity(rawCountry, rawFlag);
          const countryName = (resolved.name || "").trim();
          if (!countryName || countryName === "UNKNOWN" || countryName === "UNAFFILIATED") {
            continue;
          }

          const key = countryName.toUpperCase();
          let row = tally.get(key);
          if (!row) {
            row = {
              name: countryName,
              flag: resolved.flag && resolved.flag !== "🏳️" ? resolved.flag : rawFlag || "🌍",
              gold: 0,
              silver: 0,
              bronze: 0,
              total: 0,
            };
            tally.set(key, row);
          }

          if (currentRank === 1) row.gold += 1;
          else if (currentRank === 2) row.silver += 1;
          else if (currentRank === 3) row.bronze += 1;
          row.total += 1;
        }
      }

      const sorted = Array.from(tally.values()).sort((a, b) => {
        if (medalSort === "total") {
          return (
            b.total - a.total ||
            b.gold - a.gold ||
            b.silver - a.silver ||
            b.bronze - a.bronze ||
            a.name.localeCompare(b.name)
          );
        }
        if (medalSort === "silver") {
          return (
            b.silver - a.silver ||
            b.gold - a.gold ||
            b.total - a.total ||
            a.name.localeCompare(b.name)
          );
        }
        if (medalSort === "bronze") {
          return (
            b.bronze - a.bronze ||
            b.gold - a.gold ||
            b.total - a.total ||
            a.name.localeCompare(b.name)
          );
        }
        return (
          b.gold - a.gold ||
          b.silver - a.silver ||
          b.bronze - a.bronze ||
          b.total - a.total ||
          a.name.localeCompare(b.name)
        );
      });

      let currentRank = 1;
      return sorted.map((row, idx) => {
        if (idx > 0) {
          const prev = sorted[idx - 1];
          const tied =
            medalSort === "total"
              ? row.total === prev.total && row.gold === prev.gold
              : medalSort === "silver"
                ? row.silver === prev.silver && row.gold === prev.gold
                : medalSort === "bronze"
                  ? row.bronze === prev.bronze && row.gold === prev.gold
                  : row.gold === prev.gold &&
                    row.silver === prev.silver &&
                    row.bronze === prev.bronze;
          if (!tied) currentRank = idx + 1;
        }
        return { ...row, rank: currentRank };
      });
    }, [atMet, medalSort, stats]);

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

    const tocItems = [
      ...HOF_SECTIONS.map((sec) => ({ l: sec.l, id: `hof-${sec.k}` })),
      ...(hasActivityBoards
        ? [
            { l: "MOST ACTIVE", id: "hof-most-active" },
            { l: "MOST CONSISTENT", id: "hof-most-consistent" },
          ]
        : []),
      ...(countryMedals.length > 0
        ? [{ l: "COUNTRY MEDALS", id: "hof-countries-medals" }]
        : []),
    ];

    const scrollToSection = (id: string) => {
      const el = document.getElementById(id);
      if (!el) return;

      // Dynamically query header height to account for mobile safe areas and PWA notch
      const header = document.querySelector("header");
      const headerHeight = header ? header.getBoundingClientRect().height : 105;
      const extraPadding = 16;

      const elementTop =
        el.getBoundingClientRect().top +
        (window.pageYOffset ||
          window.scrollY ||
          document.documentElement.scrollTop ||
          0);
      const targetScrollY = Math.max(0, elementTop - headerHeight - extraPadding);

      scrollToTopSmooth(window, targetScrollY);
    };

    const cardSurface =
      theme === "dark"
        ? "bg-zinc-950/90 border border-white/[0.08]"
        : "bg-white border border-black/[0.08]";
    const rowDivide =
      theme === "dark" ? "divide-y divide-white/[0.06]" : "divide-y divide-black/[0.06]";

    return (
      <div id="hof-top" className="flex flex-col gap-8 sm:gap-10 pb-32 animate-in fade-in duration-500 w-full max-w-6xl mx-auto">
        {/* Sticky Mobile Horizontal Quick-Jump Bar */}
        <nav
          aria-label="Hall of Fame Quick Jump"
          className={cn(
            "sm:hidden sticky top-[var(--asr-header-h,56px)] z-20 border-b px-3 py-2 overflow-x-auto no-scrollbar",
            theme === "dark"
              ? "bg-zinc-950/95 border-white/[0.08]"
              : "bg-white/95 border-black/[0.08]",
          )}
        >
          <div className="flex items-center gap-1.5 w-max">
            {tocItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => scrollToSection(item.id)}
                className={cn(
                  "min-h-[32px] px-2.5 py-1 rounded-full border text-[10px] font-black uppercase tracking-wider whitespace-nowrap transition-colors active:scale-95 outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                  theme === "dark"
                    ? "bg-white/[0.04] border-white/10 text-zinc-300 active:bg-purple-500/20 active:text-white"
                    : "bg-zinc-50 border-black/10 text-zinc-700 active:bg-purple-500/10 active:text-black",
                )}
              >
                {item.l}
              </button>
            ))}
          </div>
        </nav>

        <div className="px-4 sm:px-6 w-full flex flex-col gap-2.5 sm:gap-3.5">
          <div className="flex items-center pt-1">
            <p className="text-[10px] sm:text-[11px] font-bold text-zinc-500/80 dark:text-zinc-500/80 tracking-widest uppercase select-none">
              * SEND 3+ CHALLENGES TO JOIN THE HOF
            </p>
          </div>

          {/* Desktop Table of Contents */}
          <nav
            aria-label="Hall of Fame Table of Contents"
            className={cn(
              "hidden sm:block p-2.5 sm:p-3 rounded-2xl border transition-colors",
              theme === "dark"
                ? "bg-zinc-950/90 border-white/[0.08]"
                : "bg-white border-black/[0.08]",
            )}
          >
            <div className="flex flex-wrap gap-1.5 sm:gap-2">
              {tocItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => scrollToSection(item.id)}
                  className={cn(
                    "px-2.5 sm:px-3 py-1.5 rounded-xl text-[10px] sm:text-[11px] font-black uppercase tracking-wider transition-all duration-150 select-none cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                    theme === "dark"
                      ? "bg-white/[0.04] hover:bg-white/[0.08] active:bg-purple-500/20 text-zinc-300 hover:text-white border border-white/5 hover:border-purple-500/40 active:scale-95"
                      : "bg-zinc-50 hover:bg-zinc-100 active:bg-purple-500/10 text-zinc-700 hover:text-black border border-black/[0.08] hover:border-purple-500/40 active:scale-95",
                  )}
                >
                  {item.l}
                </button>
              ))}
            </div>
          </nav>
        </div>

        {/* Leaderboard Grids */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6 px-4 sm:px-6">
          {HOF_SECTIONS.map((sec) => (
            <div
              key={sec.k}
              id={`hof-${sec.k}`}
              className="scroll-mt-[calc(var(--asr-header-h,56px)+3.75rem)] sm:scroll-mt-24 flex flex-col gap-2 sm:gap-3"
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

                    let currentRank = 1;
                    let prevValKey: string | null = null;
                    const rankedVisibleItems = items.slice(0, limit).map((a, i) => {
                      const displayVal = formatHofVal(sec.k, a);
                      const valKey = String(displayVal);
                      if (i > 0 && valKey !== prevValKey) {
                        currentRank = i + 1;
                      }
                      prevValKey = valKey;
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
                              ? "hover:bg-purple-500/10"
                              : "hover:bg-purple-500/5";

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
                                "flex items-center justify-between py-2 sm:py-3.5 px-3.5 sm:px-5 transition-colors duration-150 group relative overflow-hidden outline-none focus-visible:ring-2 focus-visible:ring-purple-500 focus-visible:ring-inset select-none",
                                hoverClass,
                                isFirst && (theme === "dark" ? "bg-white/[0.02]" : "bg-black/[0.02]"),
                              )}
                            >
                              <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0 z-10 relative flex-1 pr-2 sm:pr-4">
                                <ASRRankBadge rank={rank} />
                                <div className="flex flex-col text-left min-w-0">
                                  <span
                                    className={cn(
                                      "text-[13px] sm:text-[16px] lg:text-[18px] font-black uppercase truncate pr-1 sm:pr-2 leading-none transition-colors",
                                      theme === "dark"
                                        ? "text-zinc-100"
                                        : "text-zinc-900",
                                      isFirst
                                        ? "text-zinc-900 dark:text-white group-hover:text-purple-500"
                                        : "group-hover:text-purple-500",
                                    )}
                                  >
                                    {flags} {a.name}
                                  </span>
                                </div>
                              </div>
                              <div className="flex items-center justify-end gap-1.5 sm:gap-2 shrink-0 text-right z-10 relative">
                                <span
                                  className={cn(
                                    "text-[13px] sm:text-[19px] lg:text-[22px] font-mono font-black tracking-tight whitespace-nowrap transition-colors tabular-nums text-right group-hover:text-purple-500",
                                    theme === "dark" ? "text-white" : "text-zinc-900",
                                    isTop3 ? "text-purple-500" : "",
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
                              className="group flex flex-col items-center gap-0.5 px-6 py-1.5 sm:py-3 bg-transparent hover:bg-black/5 dark:hover:bg-white/5 active:bg-black/10 dark:active:bg-white/10 active:scale-[0.98] text-[9.5px] sm:text-[10px] font-black tracking-widest uppercase text-zinc-400 hover:text-purple-500 active:text-purple-500 transition-all duration-300 rounded-2xl cursor-pointer"
                              onClick={() =>
                                setVisibleCounts((prev) => ({
                                  ...prev,
                                  [sec.k]: limit + 10,
                                }))
                              }
                              onTouchStart={() => {}}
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
        </div>

        {/* Activity & Consistency Boards (excluded from All-Time Country Medal Table) */}
        {hasActivityBoards && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6 px-4 sm:px-6">
            {/* MOST ACTIVE (30D / 2026) */}
            <div
              id="hof-most-active"
              className="scroll-mt-[calc(var(--asr-header-h,56px)+3.75rem)] sm:scroll-mt-24 flex flex-col gap-2 sm:gap-3"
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
                <div
                  className={cn(
                    "flex items-center p-1 rounded-xl border shrink-0",
                    theme === "dark"
                      ? "bg-zinc-900/70 border-white/10"
                      : "bg-zinc-100 border-black/10",
                  )}
                >
                  {(
                    [
                      { id: "30d", label: "30D" },
                      { id: "year", label: String(new Date().getFullYear()) },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setActiveWindow(opt.id)}
                      className={cn(
                        "min-h-[34px] px-2.5 rounded-lg text-[10px] font-mono font-black uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                        activeWindow === opt.id
                          ? "bg-purple-600 text-white"
                          : theme === "dark"
                            ? "text-zinc-400 hover:text-white"
                            : "text-zinc-600 hover:text-zinc-950",
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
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
                                "flex items-center justify-between py-2 sm:py-4 px-3.5 sm:px-6 transition-colors duration-150 group relative overflow-hidden outline-none focus-visible:ring-2 focus-visible:ring-purple-500 focus-visible:ring-inset select-none",
                                theme === "dark"
                                  ? "hover:bg-purple-500/10"
                                  : "hover:bg-purple-500/5",
                              )}
                            >
                              <div className="flex items-center gap-2.5 sm:gap-4 min-w-0 flex-1 pr-2">
                                <ASRRankBadge rank={rank} />
                                <span
                                  className={cn(
                                    "text-[12.5px] xs:text-[13.5px] sm:text-[18px] font-black uppercase truncate leading-none transition-colors group-hover:text-purple-500",
                                    theme === "dark" ? "text-zinc-100" : "text-zinc-900",
                                  )}
                                >
                                  {flags} {a.name}
                                </span>
                              </div>
                              <span
                                className={cn(
                                  "text-[13px] xs:text-[14px] sm:text-[22px] font-mono font-black tracking-tight tabular-nums whitespace-nowrap group-hover:text-purple-500",
                                  theme === "dark" ? "text-white" : "text-zinc-900",
                                  isTop3 ? "scale-105" : "",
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
                              className="group flex flex-col items-center gap-0.5 px-6 py-1.5 sm:py-3 bg-transparent hover:bg-black/5 dark:hover:bg-white/5 text-[9.5px] sm:text-[10px] font-black tracking-widest uppercase text-zinc-400 hover:text-purple-500 transition-all duration-300 rounded-2xl cursor-pointer"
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

            {/* MOST CONSISTENT (MONTHLY STREAKS) */}
            <div
              id="hof-most-consistent"
              className="scroll-mt-[calc(var(--asr-header-h,56px)+3.75rem)] sm:scroll-mt-24 flex flex-col gap-2 sm:gap-3"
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
                                "flex items-center justify-between py-2 sm:py-4 px-3.5 sm:px-6 transition-colors duration-150 group relative overflow-hidden outline-none focus-visible:ring-2 focus-visible:ring-purple-500 focus-visible:ring-inset select-none",
                                theme === "dark"
                                  ? "hover:bg-purple-500/10"
                                  : "hover:bg-purple-500/5",
                              )}
                            >
                              <div className="flex items-center gap-2.5 sm:gap-4 min-w-0 flex-1 pr-2">
                                <ASRRankBadge rank={rank} />
                                <div className="flex flex-col text-left min-w-0">
                                  <span
                                    className={cn(
                                      "text-[12.5px] xs:text-[13.5px] sm:text-[18px] font-black uppercase truncate leading-none transition-colors group-hover:text-purple-500",
                                      theme === "dark" ? "text-zinc-100" : "text-zinc-900",
                                    )}
                                  >
                                    {flags} {a.name}
                                  </span>
                                  {isActive && (
                                    <span className="mt-1 inline-flex items-center gap-1 text-[9px] font-mono font-black uppercase tracking-widest text-emerald-500">
                                      <Flame size={10} className="shrink-0" />
                                      ACTIVE ({a.currentMonthStreak} MO)
                                    </span>
                                  )}
                                </div>
                              </div>
                              <span
                                className={cn(
                                  "text-[13px] xs:text-[14px] sm:text-[22px] font-mono font-black tracking-tight tabular-nums whitespace-nowrap group-hover:text-purple-500",
                                  theme === "dark" ? "text-white" : "text-zinc-900",
                                  isTop3 ? "scale-105" : "",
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
                              className="group flex flex-col items-center gap-0.5 px-6 py-1.5 sm:py-3 bg-transparent hover:bg-black/5 dark:hover:bg-white/5 text-[9.5px] sm:text-[10px] font-black tracking-widest uppercase text-zinc-400 hover:text-purple-500 transition-all duration-300 rounded-2xl cursor-pointer"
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
          </div>
        )}

        {/* Country Podium / Medal Tally */}
        {countryMedals.length > 0 && (
          <div
            id="hof-countries-medals"
            className="scroll-mt-[calc(var(--asr-header-h,56px)+3.75rem)] sm:scroll-mt-24 px-4 sm:px-6 flex flex-col gap-2.5 sm:gap-3.5"
          >
            <ASRSectionHeading
              title="COUNTRY MEDAL TABLE"
              subtitle="HALL OF FAME TOP-3 PODIUMS ACROSS ALL 9 BOARDS"
              theme={theme}
              className="pt-1 pb-0.5"
            />
            <div className={cn("rounded-2xl overflow-hidden", cardSurface)}>
              {/* Sortable Header Row */}
              <div
                role="row"
                className={cn(
                  "grid grid-cols-[1fr_repeat(3,44px)_52px] sm:grid-cols-[1fr_repeat(4,82px)] items-center px-3.5 sm:px-5 py-2.5 border-b text-[10px] font-black uppercase tracking-widest",
                  theme === "dark"
                    ? "border-white/[0.08] text-zinc-400 bg-white/[0.02]"
                    : "border-black/[0.08] text-zinc-500 bg-black/[0.02]",
                )}
              >
                <span role="columnheader">COUNTRY</span>
                {(
                  [
                    { key: "gold", label: "🥇", ariaLabel: "Sort by gold medals" },
                    { key: "silver", label: "🥈", ariaLabel: "Sort by silver medals" },
                    { key: "bronze", label: "🥉", ariaLabel: "Sort by bronze medals" },
                    { key: "total", label: "TOTAL", ariaLabel: "Sort by total medals" },
                  ] as const
                ).map((col) => {
                  const active = medalSort === col.key;
                  return (
                    <div
                      key={col.key}
                      role="columnheader"
                      aria-sort={active ? "descending" : "none"}
                      className="flex justify-end"
                    >
                      <button
                        type="button"
                        aria-label={col.ariaLabel}
                        onClick={() => setMedalSort(col.key)}
                        className={cn(
                          "flex items-center justify-end gap-0.5 sm:gap-1 cursor-pointer transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500 rounded px-0.5",
                          active ? "text-purple-500" : "hover:text-current",
                        )}
                      >
                        <span>{col.label}</span>
                        <ArrowUpDown size={10} className={active ? "opacity-100" : "opacity-35"} />
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className={rowDivide}>
                {countryMedals.map((c) => (
                  <button
                    key={c.name}
                    type="button"
                    onClick={() =>
                      onEntityClick("region", {
                        name: c.name,
                        flag: c.flag,
                        country: c.name,
                        type: "country",
                      })
                    }
                    className={cn(
                      "w-full grid grid-cols-[1fr_repeat(3,44px)_52px] sm:grid-cols-[1fr_repeat(4,82px)] items-center px-3.5 sm:px-5 py-2.5 sm:py-3 text-left transition-colors group outline-none focus-visible:ring-2 focus-visible:ring-purple-500 focus-visible:ring-inset",
                      theme === "dark" ? "hover:bg-purple-500/10" : "hover:bg-purple-500/5",
                    )}
                  >
                    <div className="flex items-center gap-2 sm:gap-3 min-w-0 pr-2">
                      <ASRRankBadge rank={c.rank} />
                      <span className="text-base leading-none shrink-0">{c.flag}</span>
                      <span className="font-display font-black text-xs sm:text-base uppercase truncate group-hover:text-purple-500 transition-colors">
                        {c.name}
                      </span>
                    </div>
                    <span className="font-mono tabular-nums text-xs sm:text-base font-black text-right">
                      {c.gold}
                    </span>
                    <span className="font-mono tabular-nums text-xs sm:text-base font-black text-right opacity-80">
                      {c.silver}
                    </span>
                    <span className="font-mono tabular-nums text-xs sm:text-base font-black text-right opacity-70">
                      {c.bronze}
                    </span>
                    <span className="font-mono tabular-nums text-xs sm:text-base font-black text-right text-purple-500">
                      {c.total}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        <div className="px-4 sm:px-6 mt-2">
          <CompactPromoFooter scope="page" entityKey="hof" theme={theme} />
        </div>
      </div>
    );
  },
);

export const ASRHOF = ASRWallOfFame;
