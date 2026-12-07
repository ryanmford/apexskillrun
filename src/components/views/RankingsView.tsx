import React, { useState, useEffect, useMemo, useRef } from "react";
import { useLocation } from "react-router-dom";
import { Pin, ArrowUpRight, Crosshair, Globe } from "lucide-react";
import { ASRNeonToggle } from "../common/ASRNeonToggle";
import { AnimatedListView, type AnimatedListViewHandle } from "../common/AnimatedListView";
import { CompactPromoFooter } from "../common/ASRPrimitives";
import { PlayerProfile, SetterProfile, TeamProfile } from "../../types";
import { useDataStore } from "../../store/useDataStore";
import { useAppStore } from "../../store/useAppStore";
import {
  useAppNavigation,
  usePlayerList,
  useTeamList,
  useURLState,
} from "../../hooks/useDerivedData";
import {
  cn,
  getCombinedFlags,
  getSetterLevel,
  matchesPlayerIdentity,
  normalizeCountryKey,
  normalizeForSearch,
  normalizeName,
  resolvePlayerCountries,
  scrollToTopSmooth,
} from "../../lib/asr-utils";

type RankingsMode = "players" | "setters" | "gyms" | "teams";
export type PlayerSortKey = "rating" | "pts" | "sends" | "firstSends";
type RankingsRow = PlayerProfile | SetterProfile | TeamProfile;

const PLAYER_SORT_OPTIONS: { key: PlayerSortKey; label: string }[] = [
  { key: "rating", label: "RATING" },
  { key: "pts", label: "POINTS" },
  { key: "sends", label: "SENDS" },
  { key: "firstSends", label: "1ST SENDS" },
];

const UNRANKED_DIVIDER_FALLBACK: PlayerProfile = {
  id: "divider-unranked",
  name: "SEND 3+ CHALLENGES TO GET RANKED",
  pKey: "__divider__",
  gender: "M",
  isDivider: true,
  pts: 0,
  rating: 0,
  sends: 0,
};

/**
 * Sorts players by the selected metric while strictly preserving the 3+ unique
 * Challenge qualification gate (`isQualifiedAthlete`): qualified players earn
 * tie-aware `#1, #2, ...` ranks above the divider, while `< 3` challenge (`UR`)
 * players sort by the metric below the divider and retain `currentRank: "UR"`.
 */
export function sortPlayersWithQualificationGate(
  base: PlayerProfile[],
  playerSort: PlayerSortKey,
): PlayerProfile[] {
  const existingDivider = base.find((p) => p && p.isDivider);
  const realPlayers = base.filter((p) => p && !p.isDivider);

  const isQualified = (p: PlayerProfile): boolean =>
    Number(p.challenges ?? p.sends ?? 0) >= 3 && p.currentRank !== "UR";

  if (playerSort === "rating") {
    const qual = realPlayers.filter(isQualified);
    const unranked = realPlayers.filter((p) => !isQualified(p));
    if (qual.length > 0 && unranked.length > 0) {
      return [...qual, existingDivider || UNRANKED_DIVIDER_FALLBACK, ...unranked];
    }
    return [...qual, ...unranked];
  }

  const getMetric = (p: PlayerProfile): number => {
    if (playerSort === "pts") return Number(p.pts || 0);
    if (playerSort === "sends") return Number(p.sends || 0);
    if (playerSort === "firstSends") return Number(p.firstSends || 0);
    return Number(p.rating || 0);
  };

  const compareByMetric = (a: PlayerProfile, b: PlayerProfile): number => {
    const diff = getMetric(b) - getMetric(a);
    if (Math.abs(diff) > 1e-6) return diff;
    const ratingDiff = Number(b.rating || 0) - Number(a.rating || 0);
    if (Math.abs(ratingDiff) > 1e-6) return ratingDiff;
    const ptsDiff = Number(b.pts || 0) - Number(a.pts || 0);
    if (Math.abs(ptsDiff) > 1e-6) return ptsDiff;
    const sendsDiff = Number(b.sends || 0) - Number(a.sends || 0);
    if (sendsDiff !== 0) return sendsDiff;
    return String(a.name || "").localeCompare(String(b.name || ""));
  };

  const sortedQual = realPlayers.filter(isQualified).sort(compareByMetric);
  let currentRank = 1;
  const rankedQual = sortedQual.map((p, idx) => {
    if (idx > 0 && Math.abs(getMetric(sortedQual[idx - 1]) - getMetric(p)) >= 1e-6) {
      currentRank = idx + 1;
    }
    return {
      ...p,
      currentRank,
    };
  });

  const sortedUnranked = realPlayers
    .filter((p) => !isQualified(p))
    .sort(compareByMetric)
    .map((p) => ({
      ...p,
      currentRank: "UR" as const,
    }));

  if (rankedQual.length > 0 && sortedUnranked.length > 0) {
    return [
      ...rankedQual,
      existingDivider || UNRANKED_DIVIDER_FALLBACK,
      ...sortedUnranked,
    ];
  }
  return [...rankedQual, ...sortedUnranked];
}

export const RankingsView = React.memo(({ theme }: { theme: "light" | "dark" }) => {
  const isLoading = useDataStore((s) => s.isLoading);
  const playerList_M_AT = useDataStore((s) => s.playerList_M_AT);
  const playerList_F_AT = useDataStore((s) => s.playerList_F_AT);
  const playerList_M_2026 = useDataStore((s) => s.playerList_M_2026);
  const playerList_F_2026 = useDataStore((s) => s.playerList_F_2026);
  const settersList = useDataStore((s) => s.settersList);
  const settersWithImpact = useDataStore((s) => s.settersWithImpact);
  const atMet = useDataStore((s) => s.atMet);

  const gen = useAppStore((s) => s.gen);
  const setGen = useAppStore((s) => s.setGen);
  const setTeamCategory = useAppStore((s) => s.setTeamCategory);
  const pinnedPlayerKey = useAppStore((s) => s.pinnedPlayerKey);
  const { navigateToEntity, prefetchEntity } = useAppNavigation();
  const { eventType, searchParams, setSearchParams } = useURLState();
  const location = useLocation();

  useEffect(() => {
    const t = window.setTimeout(() => prefetchEntity(), 150);
    return () => window.clearTimeout(t);
  }, [prefetchEntity]);

  const queryMode = searchParams.get("mode");
  const pathMode: RankingsMode | null = location.pathname.includes("/setters")
    ? "setters"
    : location.pathname.includes("/teams")
      ? "teams"
      : location.pathname.includes("/gyms")
        ? "gyms"
        : location.pathname.includes("/players")
          ? "players"
          : null;

  const initialMode: RankingsMode =
    pathMode ||
    (queryMode === "setters" ||
    queryMode === "teams" ||
    queryMode === "gyms" ||
    queryMode === "players"
      ? queryMode
      : "players");

  const [uiMode, setUiMode] = useState<RankingsMode>(initialMode);
  const [contentMode, setContentMode] = useState<RankingsMode>(initialMode);
  const [uiGen, setUiGen] = useState<"M" | "F">(gen);

  const rawSortParam = searchParams.get("sort");
  const initialSort: PlayerSortKey =
    rawSortParam === "pts" || rawSortParam === "sends" || rawSortParam === "firstSends"
      ? rawSortParam
      : "rating";
  const [playerSort, setPlayerSort] = useState<PlayerSortKey>(initialSort);
  const [countryFilter, setCountryFilter] = useState<string>(
    () => searchParams.get("country") || "",
  );
  const [highlightedKey, setHighlightedKey] = useState<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const listRef = useRef<AnimatedListViewHandle<RankingsRow>>(null);
  const pendingScrollToPinnedRef = useRef(false);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setUiGen(gen);
  }, [gen]);

  useEffect(() => {
    if (
      queryMode === "setters" ||
      queryMode === "teams" ||
      queryMode === "gyms" ||
      queryMode === "players"
    ) {
      setUiMode(queryMode);
      setContentMode(queryMode);
    } else if (pathMode) {
      setUiMode(pathMode);
      setContentMode(pathMode);
    }
  }, [queryMode, pathMode]);

  useEffect(() => {
    if (contentMode === "gyms") setTeamCategory("gyms");
    if (contentMode === "teams") setTeamCategory("teams");
  }, [contentMode, setTeamCategory]);

  const rawPlayerList = usePlayerList();
  const teamList = useTeamList();

  // Country options derived from active division + gender player pool (1 country per entry; dual-nationality players counted in each)
  const availableCountries = useMemo(() => {
    const counts = new Map<string, { key: string; name: string; flag: string; count: number }>();
    for (const p of rawPlayerList) {
      if (!p || p.isDivider) continue;
      const countries = resolvePlayerCountries(p);
      for (const c of countries) {
        const existing = counts.get(c.key);
        if (existing) {
          existing.count += 1;
          if (!existing.flag && c.flag) existing.flag = c.flag;
        } else {
          counts.set(c.key, { key: c.key, name: c.name, flag: c.flag, count: 1 });
        }
      }
    }
    return Array.from(counts.values()).sort(
      (a, b) => b.count - a.count || a.name.localeCompare(b.name),
    );
  }, [rawPlayerList]);

  const activeCountryKey = useMemo(
    () => normalizeCountryKey(countryFilter),
    [countryFilter],
  );

  const selectedCountryValue = useMemo(() => {
    if (!activeCountryKey) return "";
    return availableCountries.find((c) => c.key === activeCountryKey)?.name || "";
  }, [activeCountryKey, availableCountries]);

  // Reset country filter if switching gender/division makes it empty (skip before data loads)
  useEffect(() => {
    if (!countryFilter || availableCountries.length === 0) return;
    const stillExists = Boolean(
      activeCountryKey && availableCountries.some((c) => c.key === activeCountryKey),
    );
    if (!stillExists) {
      setCountryFilter("");
      setSearchParams(
        (prev) => {
          if (!prev.has("country")) return prev;
          const next = new URLSearchParams(prev);
          next.delete("country");
          return next;
        },
        { replace: true, preventScrollReset: true },
      );
    }
  }, [activeCountryKey, availableCountries, countryFilter, setSearchParams]);

  const filteredAndSortedPlayers = useMemo<PlayerProfile[]>(() => {
    let base = rawPlayerList;

    if (activeCountryKey) {
      base = base.filter((p) => {
        if (!p) return false;
        if (p.isDivider) return true;
        return resolvePlayerCountries(p).some((c) => c.key === activeCountryKey);
      });
    }

    if (playerSort === "rating" && !activeCountryKey) {
      return base;
    }

    return sortPlayersWithQualificationGate(base, playerSort);
  }, [rawPlayerList, activeCountryKey, playerSort]);

  const enrichedSettersList = useMemo<SetterProfile[]>(() => {
    const source =
      settersList && settersList.length > 0 ? settersList : settersWithImpact || [];
    return source
      .filter((s) => s && !s.isDivider && (Number(s.sets || 0) > 0 || Number(s.impact || 0) > 0))
      .map((s, idx) => {
        const norm = normalizeName(s.name || "");
        const athlete = norm ? atMet?.[norm] : undefined;
        const sets = Math.round(Number(s.sets || 0));
        const leads = Math.round(Number(s.leads || 0));
        const assists = Math.round(Number(s.assists || 0));
        const impact = Math.round(Number(s.impact || 0));
        const certLvl = getSetterLevel(impact, sets);
        const roleParts = [
          certLvl ? `CERT L${certLvl}` : null,
          leads > 0 ? `${leads} ${leads === 1 ? "LEAD" : "LEADS"}` : null,
          assists > 0 ? `${assists} ${assists === 1 ? "ASSIST" : "ASSISTS"}` : null,
        ].filter(Boolean);
        const countryTerms = resolvePlayerCountries(athlete || s)
          .map((c) => `${c.key} ${c.name}`)
          .join(" ");

        return {
          ...s,
          currentRank: s.currentRank ?? s.rank ?? idx + 1,
          flag: getCombinedFlags(s, athlete) || "",
          subtitle: roleParts.join(" · ") || `${sets} SETS`,
          searchKey: normalizeForSearch(
            `${s.searchKey || ""} ${s.name || ""} ${s.location || athlete?.location || ""} ${athlete?.countryName || ""} ${countryTerms}`,
          ),
        };
      });
  }, [settersList, settersWithImpact, atMet]);

  const pinnedEntry = useMemo<{ player: PlayerProfile; gender: "M" | "F" } | null>(() => {
    if (!pinnedPlayerKey) return null;
    const mDiv = eventType === "2026" ? playerList_M_2026 : playerList_M_AT;
    const fDiv = eventType === "2026" ? playerList_F_2026 : playerList_F_AT;
    const match = (list: PlayerProfile[]) =>
      list.find((p) => p && !p.isDivider && matchesPlayerIdentity(p, pinnedPlayerKey));
    const inM = match(mDiv || []);
    if (inM) return { player: inM, gender: "M" };
    const inF = match(fDiv || []);
    if (inF) return { player: inF, gender: "F" };
    const inMAll = match(playerList_M_AT || []);
    if (inMAll) return { player: inMAll, gender: "M" };
    const inFAll = match(playerList_F_AT || []);
    if (inFAll) return { player: inFAll, gender: "F" };
    return null;
  }, [
    pinnedPlayerKey,
    eventType,
    playerList_M_AT,
    playerList_F_AT,
    playerList_M_2026,
    playerList_F_2026,
  ]);

  const pulsePinnedHighlight = React.useCallback((player: PlayerProfile) => {
    const key = String(player.pKey || player.name || "");
    if (!key) return;
    setHighlightedKey(key);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedKey(null);
      highlightTimerRef.current = null;
    }, 2400);
  }, []);

  // Complete deferred scroll after switching gender or clearing country filter
  useEffect(() => {
    if (!pendingScrollToPinnedRef.current || !pinnedEntry) return;
    if (gen !== pinnedEntry.gender) return;
    const raf = window.requestAnimationFrame(() => {
      const scrolled = listRef.current?.scrollToMatch(
        (item) => matchesPlayerIdentity(item as PlayerProfile, pinnedPlayerKey),
        "center",
      );
      if (scrolled) {
        pendingScrollToPinnedRef.current = false;
        pulsePinnedHighlight(pinnedEntry.player);
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [gen, filteredAndSortedPlayers, pinnedEntry, pinnedPlayerKey, pulsePinnedHighlight]);

  const handlePlayerClick = React.useCallback(
    (p: PlayerProfile) => {
      navigateToEntity("player", p);
    },
    [navigateToEntity],
  );

  const handleSetterClick = React.useCallback(
    (s: SetterProfile) => {
      navigateToEntity("setter", s);
    },
    [navigateToEntity],
  );

  const handleTeamClick = React.useCallback(
    (t: TeamProfile) => {
      const entityType = t.category === "gyms" || contentMode === "gyms" ? "gym" : "team";
      navigateToEntity(entityType, t);
    },
    [navigateToEntity, contentMode],
  );

  const playerColumns = useMemo(() => {
    if (playerSort === "pts") {
      return [
        {
          label: "POINTS",
          key: "pts",
          getValue: (p: PlayerProfile) => Number(p.pts || 0).toFixed(2),
          getSubValue: (p: PlayerProfile) => `${Number(p.rating || 0).toFixed(2)} RTG`,
        },
      ];
    }
    if (playerSort === "sends") {
      return [
        {
          label: "SENDS",
          key: "sends",
          getValue: (p: PlayerProfile) => String(Math.round(Number(p.sends || 0))),
          getSubValue: (p: PlayerProfile) => `${Math.round(Number(p.challenges || 0))} CHAL`,
        },
      ];
    }
    if (playerSort === "firstSends") {
      return [
        {
          label: "1ST SENDS",
          key: "firstSends",
          getValue: (p: PlayerProfile) => String(Math.round(Number(p.firstSends || 0))),
          getSubValue: (p: PlayerProfile) => `${Math.round(Number(p.sends || 0))} SENDS`,
        },
      ];
    }
    return [
      {
        label: "RATING",
        key: "rating",
        getValue: (p: PlayerProfile) => Number(p.rating || 0).toFixed(2),
        getSubValue: (p: PlayerProfile) => `${Number(p.pts || 0).toFixed(2)} PTS`,
      },
    ];
  }, [playerSort]);

  const setterColumns = useMemo(
    () => [
      {
        label: "IMPACT",
        key: "impact",
        getValue: (s: SetterProfile) => String(Math.round(Number(s.impact || 0))),
        getSubValue: (s: SetterProfile) => `${Math.round(Number(s.sets || 0))} SETS`,
      },
    ],
    [],
  );

  const teamColumns = useMemo(
    () => [
      {
        label: "POINTS",
        key: "pts",
        getValue: (t: TeamProfile) => Number(t.pts || 0).toFixed(2),
        getSubValue: (t: TeamProfile) =>
          `${Math.round(Number(t.playersCount || t.players?.length || 0))} PLAYERS`,
      },
    ],
    [],
  );

  const handleGenChange = React.useCallback(
    (g: string) => {
      const nextGen = g as "M" | "F";
      setUiGen(nextGen);
      React.startTransition(() => {
        setGen(nextGen);
      });
      if (window.scrollY > 150) {
        scrollToTopSmooth();
      }
    },
    [setGen],
  );

  const handleModeChange = React.useCallback(
    (newMode: string) => {
      const nextMode = newMode as RankingsMode;
      setUiMode(nextMode);
      React.startTransition(() => {
        setContentMode(nextMode);
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            next.set("mode", nextMode);
            return next;
          },
          { replace: true, preventScrollReset: true },
        );
      });
      if (window.scrollY > 150) {
        scrollToTopSmooth();
      }
    },
    [setSearchParams],
  );

  const handleSortChange = React.useCallback(
    (nextSort: PlayerSortKey) => {
      setPlayerSort(nextSort);
      React.startTransition(() => {
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            if (nextSort === "rating") next.delete("sort");
            else next.set("sort", nextSort);
            return next;
          },
          { replace: true, preventScrollReset: true },
        );
      });
    },
    [setSearchParams],
  );

  const handleCountryChange = React.useCallback(
    (nextCountry: string) => {
      setCountryFilter(nextCountry);
      React.startTransition(() => {
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            if (!nextCountry) next.delete("country");
            else next.set("country", nextCountry);
            return next;
          },
          { replace: true, preventScrollReset: true },
        );
      });
    },
    [setSearchParams],
  );

  const handleJumpToPinnedRow = React.useCallback(() => {
    if (!pinnedEntry) return;

    // Clear country filter if it hides the pinned player
    if (activeCountryKey) {
      const matches = resolvePlayerCountries(pinnedEntry.player).some(
        (c) => c.key === activeCountryKey,
      );
      if (!matches) {
        handleCountryChange("");
      }
    }

    if (pinnedEntry.gender !== gen) {
      pendingScrollToPinnedRef.current = true;
      setUiGen(pinnedEntry.gender);
      React.startTransition(() => {
        setGen(pinnedEntry.gender);
      });
      return;
    }

    const scrolled = listRef.current?.scrollToMatch(
      (item) => matchesPlayerIdentity(item as PlayerProfile, pinnedPlayerKey),
      "center",
    );
    if (scrolled) {
      pulsePinnedHighlight(pinnedEntry.player);
    } else {
      // Fallback if filtered out by active text query: open profile directly
      navigateToEntity("player", pinnedEntry.player);
    }
  }, [
    pinnedEntry,
    activeCountryKey,
    handleCountryChange,
    gen,
    setGen,
    pinnedPlayerKey,
    pulsePinnedHighlight,
    navigateToEntity,
  ]);

  const handleOpenPinnedProfile = React.useCallback(() => {
    if (!pinnedEntry) return;
    navigateToEntity("player", pinnedEntry.player);
  }, [pinnedEntry, navigateToEntity]);

  const listData = useMemo<RankingsRow[]>(() => {
    if (contentMode === "setters") return enrichedSettersList;
    if (contentMode === "teams" || contentMode === "gyms") return teamList;
    return filteredAndSortedPlayers;
  }, [contentMode, enrichedSettersList, teamList, filteredAndSortedPlayers]);

  const listColumns = useMemo(() => {
    if (contentMode === "players") {
      return playerColumns.map((col) => ({
        ...col,
        getValue: (item: RankingsRow) => col.getValue(item as PlayerProfile),
        getSubValue: (item: RankingsRow) => col.getSubValue(item as PlayerProfile),
      }));
    }
    if (contentMode === "setters") {
      return setterColumns.map((col) => ({
        ...col,
        getValue: (item: RankingsRow) => col.getValue(item as SetterProfile),
        getSubValue: (item: RankingsRow) => col.getSubValue(item as SetterProfile),
      }));
    }
    return teamColumns.map((col) => ({
      ...col,
      getValue: (item: RankingsRow) => col.getValue(item as TeamProfile),
      getSubValue: (item: RankingsRow) => col.getSubValue(item as TeamProfile),
    }));
  }, [contentMode, playerColumns, setterColumns, teamColumns]);

  const itemClick = React.useCallback(
    (item: RankingsRow) => {
      if (contentMode === "players") {
        handlePlayerClick(item as PlayerProfile);
      } else if (contentMode === "setters") {
        handleSetterClick(item as SetterProfile);
      } else {
        handleTeamClick(item as TeamProfile);
      }
    },
    [contentMode, handlePlayerClick, handleSetterClick, handleTeamClick],
  );

  const searchPlaceholder =
    contentMode === "players"
      ? "search players..."
      : contentMode === "setters"
        ? "search setters..."
        : contentMode === "gyms"
          ? "search gyms..."
          : "search teams...";

  const middleLabel =
    contentMode === "players"
      ? "PLAYER"
      : contentMode === "setters"
        ? "SETTER"
        : contentMode === "gyms"
          ? "GYM"
          : "TEAM";

  const isDark = theme === "dark";

  const searchSubtext =
    contentMode === "players" ? (
      <div className="flex flex-col gap-2 mt-2 mb-1 w-full">
        {/* Filter & Sort Controls Row */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Sort Metric Tabs */}
          <div className="inline-flex items-center gap-1 overflow-x-auto no-scrollbar max-w-full">
            {PLAYER_SORT_OPTIONS.map((opt) => {
              const active = playerSort === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => handleSortChange(opt.key)}
                  className={cn(
                    "min-h-[44px] sm:min-h-[36px] px-3 sm:px-2.5 rounded-lg text-[10px] font-mono font-black uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500 shrink-0",
                    active
                      ? isDark
                        ? "bg-white/[0.1] text-white"
                        : "bg-zinc-900 text-white"
                      : isDark
                        ? "text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.04]"
                        : "text-zinc-500 hover:text-zinc-900 hover:bg-black/[0.04]",
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* Country Filter Select (text-[16px] prevents iOS Safari zoom) */}
          {availableCountries.length > 1 && (
            <div className="relative inline-flex items-center">
              <Globe
                size={13}
                className="pointer-events-none absolute left-2.5 text-zinc-500"
                aria-hidden="true"
              />
              <select
                aria-label="Filter players by country"
                value={selectedCountryValue}
                onChange={(e) => handleCountryChange(e.target.value)}
                className={cn(
                  "min-h-[44px] sm:min-h-[36px] pl-7 pr-6 py-1 rounded-lg border text-[16px] sm:text-xs font-medium appearance-none cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500 max-w-[190px] truncate",
                  selectedCountryValue
                    ? isDark
                      ? "bg-purple-500/15 border-purple-500/35 text-purple-200"
                      : "bg-purple-50 border-purple-500/30 text-purple-900"
                    : isDark
                      ? "bg-white/[0.03] border-white/[0.08] text-zinc-300"
                      : "bg-white border-black/[0.08] text-zinc-700",
                )}
              >
                <option value="">All Countries ({availableCountries.length})</option>
                {availableCountries.map((c) => (
                  <option key={c.key} value={c.name}>
                    {c.flag ? `${c.flag} ` : ""}
                    {c.name} ({c.count})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Qualification Note + Pinned Jump Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[10px] sm:text-[11px] font-bold text-zinc-500/80 tracking-widest uppercase">
            {playerSort === "rating"
              ? "* SEND 3+ CHALLENGES TO GET RANKED"
              : `* SORTED BY ${PLAYER_SORT_OPTIONS.find((o) => o.key === playerSort)?.label} · 3+ CHALLENGES TO RANK`}
          </p>

          {pinnedEntry && (
            <div
              className={cn(
                "inline-flex items-center rounded-xl border overflow-hidden",
                isDark
                  ? "bg-purple-500/12 border-purple-500/30 text-purple-300"
                  : "bg-purple-50 border-purple-500/25 text-purple-700",
              )}
            >
              <button
                type="button"
                onClick={handleJumpToPinnedRow}
                title="Scroll to pinned player in leaderboard"
                className={cn(
                  "inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-2.5 py-1 text-[10px] font-mono font-black uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                  isDark ? "hover:bg-purple-500/20" : "hover:bg-purple-100/80",
                )}
              >
                <Pin size={10} className="fill-current shrink-0" />
                <span className="truncate max-w-[135px]">
                  {typeof pinnedEntry.player.currentRank === "number"
                    ? `#${pinnedEntry.player.currentRank} `
                    : ""}
                  {pinnedEntry.player.name}
                </span>
                {pinnedEntry.gender !== uiGen && (
                  <span className="opacity-70">
                    ({pinnedEntry.gender === "M" ? "M" : "W"})
                  </span>
                )}
                <Crosshair size={11} className="shrink-0 opacity-75" />
              </button>
              <button
                type="button"
                onClick={handleOpenPinnedProfile}
                aria-label={`Open ${pinnedEntry.player.name} profile`}
                title="Open player profile"
                className={cn(
                  "inline-flex items-center justify-center min-w-[44px] sm:min-w-[36px] min-h-[44px] sm:min-h-[36px] px-2 border-l transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                  isDark
                    ? "border-purple-500/25 hover:bg-purple-500/25"
                    : "border-purple-500/20 hover:bg-purple-100",
                )}
              >
                <ArrowUpRight size={12} />
              </button>
            </div>
          )}
        </div>
      </div>
    ) : contentMode === "setters" ? (
      <div className="flex items-center justify-between gap-2 mt-2 mb-1 w-full">
        <p className="text-[10px] sm:text-[11px] font-bold text-zinc-500/80 tracking-widest uppercase">
          * RANKED BY COMMUNITY IMPACT (TOTAL VERIFIED SENDS ON AUTHORED CHALLENGES)
        </p>
      </div>
    ) : undefined;

  return (
    <AnimatedListView<RankingsRow>
      listRef={listRef}
      title="RANKINGS"
      hideTitle={true}
      theme={theme}
      data={listData}
      searchPlaceholder={searchPlaceholder}
      searchSubtext={searchSubtext}
      isLoading={isLoading}
      onItemClick={itemClick}
      middleLabel={middleLabel}
      columns={listColumns}
      highlightItemKey={highlightedKey}
      categoryName={
        contentMode === "players"
          ? "Players"
          : contentMode === "setters"
            ? "Setters"
            : "Teams"
      }
      topControls={
        <ASRNeonToggle
          options={[
            { label: "PLAYERS", value: "players" },
            { label: "SETTERS", value: "setters" },
            { label: "GYMS", value: "gyms" },
            { label: "TEAMS", value: "teams" },
          ]}
          activeOption={uiMode}
          onChange={handleModeChange}
          layoutId="primary-mode-pill"
          theme={theme}
          className="w-full max-w-[356px] mb-3"
        />
      }
      headerControls={
        uiMode === "players" ? (
          <ASRNeonToggle
            options={[
              { label: "M", value: "M" },
              { label: "W", value: "F" },
            ]}
            activeOption={uiGen}
            onChange={handleGenChange}
            layoutId="gen-pill"
            theme={theme}
            className="w-[100px] shrink-0"
          />
        ) : undefined
      }
      footer={<CompactPromoFooter scope="page" entityKey="rankings" theme={theme} />}
    />
  );
});
