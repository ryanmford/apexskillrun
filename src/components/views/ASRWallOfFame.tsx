import React, { useMemo, useState } from "react";
import { ChevronDown, ArrowUpDown, Flame } from "lucide-react";
import { useDataStore } from "../../store/useDataStore";
import { useSettersDerived } from "../../hooks/useDerivedData";
import {
  prefetchPlayerDetail,
  cancelPrefetchPlayerDetail,
} from "../../hooks/useASRData";
import { calculateWofStats } from "../../lib/asr-data";
import {
  cn,
  computeActivityStreaks,
  fixCountryEntity,
  getCombinedFlags,
  scrollToTopSmooth,
  THEME,
} from "../../lib/asr-utils";
import { ASRSectionHeading } from "../common/ASRSectionHeading";
import { ASRRankBadge } from "../ASRListItems";
import { ASRPromotionBanner, PromoType } from "../common/ASRPromotionBanner";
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
    const hasError = useDataStore((s) => s.hasError);
    const { settersWithImpact } = useSettersDerived();
    const [visibleCounts, setVisibleCounts] = useState<Record<string, number>>({});
    const [medalSort, setMedalSort] = useState<MedalSortKey>("gold");
    const [activeWindow, setActiveWindow] = useState<"30d" | "year">("30d");

    const promoType = useMemo<PromoType>(
      () => (Math.random() < 0.5 ? "skool" : "setter"),
      [],
    );

    const stats = useMemo(() => {
      if (!data || data.length === 0) return null;
      return calculateWofStats(
        data,
        atPerfs,
        lbAT,
        atMet,
        settersWithImpact,
        cMet,
      );
    }, [data, lbAT, atMet, atPerfs, settersWithImpact, cMet]);

    const activityBoards = useMemo(() => {
      if (!data || data.length === 0 || !atPerfs) {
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
    }, [data, atPerfs]);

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
      if (hasError) {
        return (
          <div className="flex flex-col items-center justify-center p-6 sm:p-10 text-center animate-in fade-in duration-700 min-h-[50vh]">
            <div className={cn("p-8 sm:p-12 w-full max-w-sm rounded-[2rem] border border-dashed flex flex-col items-center justify-center text-center gap-4 transition-colors", "theme-panel")}>
              <div className="w-14 h-14 rounded-full flex items-center justify-center mb-1 bg-red-500/10">
                <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-red-500"><path d="m2 2 20 20"/><path d="M17.5 17.5 22 22"/><path d="M22 22 17.5 17.5"/><path d="m2 22 4.5-4.5"/><path d="M6.5 17.5 2 22"/><path d="M10 17h4v4h-4z"/><path d="M12 2v4"/><path d="M12 10v4"/><path d="M2 12h4"/><path d="M10 12h4"/><path d="M18 12h4"/></svg>
              </div>
              <h3 className={cn("text-lg sm:text-xl font-black uppercase tracking-widest", theme === "dark" ? "text-red-400" : "text-red-600")}>NETWORK ERROR</h3>
              <p className={cn("text-[10px] font-bold uppercase tracking-widest opacity-50 px-2 line-clamp-2", theme === "dark" ? "text-red-400" : "text-red-600")}>WE COULDN'T CONNECT TO THE ASSETS SERVER.</p>
            </div>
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

    return (
      <div id="hof-top" className="flex flex-col gap-10 sm:gap-12 pb-32 animate-in fade-in duration-700 w-full max-w-6xl mx-auto">
        <div className="px-4 sm:px-6 w-full flex flex-col justify-between sm:justify-start min-h-[calc(100svh-3.25rem)] min-h-[calc(100dvh-3.25rem)] sm:min-h-0 pb-[calc(7.25rem+env(safe-area-inset-bottom,0px))] sm:pb-0 gap-2 xs:gap-2.5 sm:gap-3.5">
          <div className="flex items-center pt-1">
            <p className="text-[10px] sm:text-[11px] font-bold text-zinc-500/80 dark:text-zinc-500/80 tracking-widest uppercase select-none">
              * SEND 3+ CHALLENGES TO JOIN THE HOF
            </p>
          </div>

          {/* Mobile Compact TOC Bubbles */}
          <div className="grid sm:hidden grid-cols-2 gap-1.5 xs:gap-2 my-auto w-full max-w-md mx-auto py-1">
            {tocItems.map((item, index) => {
              const isLastOdd = tocItems.length % 2 === 1 && index === tocItems.length - 1;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => scrollToSection(item.id)}
                  className={cn(
                    "rounded-2xl px-2.5 py-1.5 xs:px-3 xs:py-2 flex items-center justify-center text-center transition-all duration-150 select-none cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500 active:scale-[0.97] border min-h-[38px] xs:min-h-[42px] max-h-[46px]",
                    isLastOdd ? "col-span-2 min-h-[40px] xs:min-h-[44px] max-h-[48px] py-2" : "",
                    theme === "dark"
                      ? "bg-zinc-900/60 hover:bg-zinc-800/80 active:bg-purple-500/20 text-zinc-100 hover:text-white border-white/10 hover:border-purple-500/40 shadow-sm"
                      : "bg-white hover:bg-zinc-50 active:bg-purple-500/10 text-zinc-800 hover:text-black border-zinc-200/90 hover:border-purple-500/40 shadow-xs",
                  )}
                >
                  <span
                    className={cn(
                      "font-black uppercase tracking-wider",
                      isLastOdd
                        ? "text-[11.5px] xs:text-[12.5px] flex items-center justify-center gap-1.5"
                        : "text-[10.5px] xs:text-[11.5px] leading-tight",
                    )}
                  >
                    {item.l}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Mobile scroll hint prompt - scooted up safely above the nav dock */}
          <div className="sm:hidden flex items-center justify-center pt-1 pb-2 select-none">
            <button
              type="button"
              onClick={() => scrollToSection(tocItems[0]?.id || "hof-rating")}
              aria-label="Jump to first top 20 rankings"
              className="flex items-center justify-center w-10 h-10 text-zinc-400 hover:text-zinc-200 dark:text-zinc-500 dark:hover:text-zinc-200 active:scale-90 transition-all duration-200 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500 rounded-full"
            >
              <ChevronDown size={22} strokeWidth={2.25} className="animate-bounce" />
            </button>
          </div>

          {/* Desktop Table of Contents */}
          <nav
            aria-label="Hall of Fame Table of Contents"
            className={cn(
              "hidden sm:block p-2.5 sm:p-3.5 rounded-[1.6rem] border transition-all duration-300",
              theme === "dark"
                ? "bg-zinc-900/40 border-white/5"
                : "bg-zinc-50/90 border-zinc-200/80 shadow-sm",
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
                      : "bg-white hover:bg-zinc-100 active:bg-purple-500/10 text-zinc-700 hover:text-black border border-zinc-200/90 hover:border-purple-500/40 shadow-xs active:scale-95",
                  )}
                >
                  {item.l}
                </button>
              ))}
            </div>
          </nav>
        </div>

        {/* Leaderboard Grids */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6 md:gap-8 px-4 sm:px-6">
          {HOF_SECTIONS.map((sec) => (
            <div
              key={sec.k}
              id={`hof-${sec.k}`}
              className="scroll-mt-[calc(var(--safe-top)+5.5rem)] sm:scroll-mt-28 flex flex-col gap-1.5 sm:gap-5"
            >
              <ASRSectionHeading
                title={sec.l}
                subtitle={sec.subtitle}
                theme={theme}
                className="pt-2 sm:pt-6 pb-0.5 sm:pb-2"
              />
              <div
                className={cn(
                  "rounded-2xl sm:rounded-[2.5rem] overflow-hidden transition-all duration-300 shadow-xl",
                  THEME.BENTO_CARD(theme),
                )}
              >
                <div className="flex flex-col divide-y divide-zinc-800/10">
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
                                "flex items-center justify-between py-1.5 xs:py-2 sm:py-5 px-3.5 sm:px-6 transition-colors duration-150 group relative overflow-hidden outline-none focus-visible:ring-2 focus-visible:ring-purple-500 focus-visible:ring-inset select-none",
                                hoverClass,
                                isFirst && (theme === "dark" ? "bg-white/[0.02]" : "bg-black/[0.02]"),
                              )}
                            >
                              <div className="flex items-center gap-2.5 sm:gap-4 min-w-0 z-10 relative flex-1 pr-2 sm:pr-4">
                                <ASRRankBadge rank={rank} />
                                <div className="flex flex-col text-left min-w-0">
                                  <span
                                    className={cn(
                                      "text-[12.5px] xs:text-[13.5px] sm:text-[18px] lg:text-[22px] font-black uppercase truncate pr-1 sm:pr-2 leading-none transition-colors",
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
                                    "text-[13px] xs:text-[14px] sm:text-[24px] lg:text-[28px] font-mono font-black tracking-tight whitespace-nowrap transition-all tabular-nums text-right group-hover:text-purple-500",
                                    theme === "dark" ? "text-white" : "text-zinc-900",
                                    isTop3 ? "scale-105 sm:scale-110" : "opacity-100",
                                  )}
                                >
                                  {displayVal}
                                </span>
                              </div>
                              {isFirst && (
                                <>
                                  <div className="absolute top-0 right-0 w-32 h-32 bg-zinc-500/10 rotate-45 translate-x-16 -translate-y-16 pointer-events-none blur-xl" />
                                  <div className="absolute inset-0 bg-gradient-to-r from-zinc-500/5 to-transparent pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity" />
                                </>
                              )}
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
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6 md:gap-8 px-4 sm:px-6">
            {/* MOST ACTIVE (30D / 2026) */}
            <div
              id="hof-most-active"
              className="scroll-mt-[calc(var(--safe-top)+5.5rem)] sm:scroll-mt-28 flex flex-col gap-1.5 sm:gap-5"
            >
              <div className="flex items-end justify-between gap-2 pt-2 sm:pt-4 pb-0.5 sm:pb-2">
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
              <div
                className={cn(
                  "rounded-2xl sm:rounded-[2.5rem] overflow-hidden transition-all duration-300 shadow-xl",
                  THEME.BENTO_CARD(theme),
                )}
              >
                <div className="flex flex-col divide-y divide-zinc-800/10">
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
              className="scroll-mt-[calc(var(--safe-top)+5.5rem)] sm:scroll-mt-28 flex flex-col gap-1.5 sm:gap-5"
            >
              <ASRSectionHeading
                title="MOST CONSISTENT"
                subtitle="LONGEST CONSECUTIVE MONTHLY SEND STREAK"
                theme={theme}
                className="pt-2 sm:pt-4 pb-0.5 sm:pb-2"
              />
              <div
                className={cn(
                  "rounded-2xl sm:rounded-[2.5rem] overflow-hidden transition-all duration-300 shadow-xl",
                  THEME.BENTO_CARD(theme),
                )}
              >
                <div className="flex flex-col divide-y divide-zinc-800/10">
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
            className="scroll-mt-[calc(var(--safe-top)+5.5rem)] sm:scroll-mt-28 px-4 sm:px-6 flex flex-col gap-3 sm:gap-5"
          >
            <ASRSectionHeading
              title="COUNTRY MEDAL TABLE"
              subtitle="HALL OF FAME TOP-3 PODIUMS ACROSS ALL 9 BOARDS"
              theme={theme}
              className="pt-2 sm:pt-4 pb-0.5"
            />
            <div
              className={cn(
                "rounded-2xl sm:rounded-[2.5rem] overflow-hidden shadow-xl",
                THEME.BENTO_CARD(theme),
              )}
            >
              {/* Sortable Header Row */}
              <div
                className={cn(
                  "grid grid-cols-[1fr_repeat(4,54px)] sm:grid-cols-[1fr_repeat(4,82px)] items-center px-3.5 sm:px-6 py-3 border-b text-[10px] font-black uppercase tracking-widest",
                  theme === "dark"
                    ? "border-white/10 text-zinc-400 bg-white/[0.02]"
                    : "border-black/8 text-zinc-500 bg-black/[0.02]",
                )}
              >
                <span>COUNTRY</span>
                {(
                  [
                    { key: "gold", label: "🥇" },
                    { key: "silver", label: "🥈" },
                    { key: "bronze", label: "🥉" },
                    { key: "total", label: "TOTAL" },
                  ] as const
                ).map((col) => {
                  const active = medalSort === col.key;
                  return (
                    <button
                      key={col.key}
                      type="button"
                      onClick={() => setMedalSort(col.key)}
                      className={cn(
                        "flex items-center justify-end gap-1 cursor-pointer transition-colors",
                        active ? "text-purple-500" : "hover:text-current",
                      )}
                    >
                      <span>{col.label}</span>
                      <ArrowUpDown size={10} className={active ? "opacity-100" : "opacity-35"} />
                    </button>
                  );
                })}
              </div>

              <div className="divide-y divide-zinc-800/10">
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
                      "w-full grid grid-cols-[1fr_repeat(4,54px)] sm:grid-cols-[1fr_repeat(4,82px)] items-center px-3.5 sm:px-6 py-2.5 sm:py-3.5 text-left transition-colors group",
                      theme === "dark" ? "hover:bg-purple-500/10" : "hover:bg-purple-500/5",
                    )}
                  >
                    <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0 pr-2">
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

        <div className="px-4 sm:px-6 mt-8">
          <ASRPromotionBanner type={promoType} theme={theme} />
        </div>
      </div>
    );
  },
);

export const ASRHOF = ASRWallOfFame;
