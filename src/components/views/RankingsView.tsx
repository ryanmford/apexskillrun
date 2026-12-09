import React, { useState, useEffect, useMemo, useRef } from "react";
import { useLocation } from "react-router-dom";
import { Pin, ArrowUpRight, Crosshair } from "lucide-react";
import { AnimatedListView, type AnimatedListViewHandle } from "../common/AnimatedListView";
import {
  CompactPromoFooter,
  InspectorSegmentedControl,
  InspectorSortMenu,
  type InspectorSortOption,
} from "../common/ASRPrimitives";
import { HomePinPromptCard } from "./home/HomePinPromptCard";
import { ASRWallOfFame } from "./ASRWallOfFame";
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
  normalizeForSearch,
  normalizeName,
  resolvePlayerCountries,
  scrollToTopSmooth,
} from "../../lib/asr-utils";

type RankingsMode = "players" | "setters" | "teams" | "hof";
export type PlayerSortKey = "rating" | "pts" | "sends" | "firstSends";
type SetterSortKey = "impact" | "sets" | "leads";
type TeamSortKey = "pts" | "sends" | "roster";
type SortDir = "asc" | "desc";
type RankingsRow = PlayerProfile | SetterProfile | TeamProfile;

const MODE_OPTIONS = [
  { label: "PLAYERS", value: "players" },
  { label: "SETTERS", value: "setters" },
  { label: "TEAMS", value: "teams" },
  { label: "HOF", value: "hof" },
] as const;

const DIVISION_OPTIONS = [
  { label: "ALL-TIME", value: "all-time" },
  { label: "2026", value: "2026" },
] as const;

const GENDER_OPTIONS = [
  { label: "MEN", value: "M" },
  { label: "WOMEN", value: "F" },
] as const;

const TEAM_TYPE_OPTIONS = [
  { label: "TEAMS", value: "teams" },
  { label: "GYMS", value: "gyms" },
] as const;

const PLAYER_SORT_OPTIONS: ReadonlyArray<InspectorSortOption<PlayerSortKey>> = [
  { value: "rating", label: "RATING", desc: "Top-10 unique challenge average" },
  { value: "pts", label: "POINTS", desc: "Sum of unique challenge levels" },
  { value: "sends", label: "SENDS", desc: "Total verified challenge sends" },
  { value: "firstSends", label: "1ST SENDS", desc: "First verified sends on challenges" },
];

const SETTER_SORT_OPTIONS: ReadonlyArray<InspectorSortOption<SetterSortKey>> = [
  { value: "impact", label: "IMPACT", desc: "Verified sends across authored challenges" },
  { value: "sets", label: "SETS", desc: "Total challenges authored" },
  { value: "leads", label: "LEADS", desc: "Challenges credited as Lead Setter" },
];

const TEAM_SORT_OPTIONS: ReadonlyArray<InspectorSortOption<TeamSortKey>> = [
  { value: "pts", label: "POINTS", desc: "Combined roster points" },
  { value: "sends", label: "SENDS", desc: "Combined verified sends" },
  { value: "roster", label: "ROSTER", desc: "Active affiliated players" },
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

function resolveModeAndTeamType(
  pathname: string,
  searchParams: URLSearchParams,
): { mode: RankingsMode; forcedTeamType: "teams" | "gyms" | null } {
  const queryMode = searchParams.get("mode");
  const queryTeamType = searchParams.get("teamType");

  if (
    pathname.includes("/hof") ||
    pathname.includes("/wof") ||
    queryMode === "hof" ||
    queryMode === "records"
  ) {
    return { mode: "hof", forcedTeamType: null };
  }
  if (pathname.includes("/setters") || queryMode === "setters") {
    return { mode: "setters", forcedTeamType: null };
  }
  if (pathname.includes("/gyms") || queryMode === "gyms") {
    return { mode: "teams", forcedTeamType: "gyms" };
  }
  if (
    pathname.includes("/teams") ||
    queryMode === "teams" ||
    queryMode === "clubs"
  ) {
    return {
      mode: "teams",
      forcedTeamType: queryTeamType === "gyms" ? "gyms" : "teams",
    };
  }
  return { mode: "players", forcedTeamType: null };
}

/**
 * Sorts players by the selected metric while strictly preserving the 3+ unique
 * Challenge qualification gate (`isQualifiedAthlete`): qualified players earn
 * tie-aware `#1, #2, ...` ranks above the divider, while `< 3` challenge (`UR`)
 * players sort by the metric below the divider and retain `currentRank: "UR"`.
 * When `sortDir === "asc"`, qualified and unranked groups reverse independently
 * around the divider while preserving true descending `#1..#N` rank numbers.
 */
export function sortPlayersWithQualificationGate(
  base: PlayerProfile[],
  playerSort: PlayerSortKey,
  sortDir: SortDir = "desc",
): PlayerProfile[] {
  const existingDivider = base.find((p) => p && p.isDivider);
  const realPlayers = base.filter((p) => p && !p.isDivider);

  const isQualified = (p: PlayerProfile): boolean =>
    Number(p.challenges ?? p.sends ?? 0) >= 3 && p.currentRank !== "UR";

  let rankedQual: PlayerProfile[];
  let sortedUnranked: PlayerProfile[];

  if (playerSort === "rating") {
    const qual = realPlayers.filter(isQualified);
    let currentRank = 1;
    rankedQual = qual.map((p, idx) => {
      if (
        idx > 0 &&
        Math.abs(Number(qual[idx - 1].rating || 0) - Number(p.rating || 0)) >= 1e-6
      ) {
        currentRank = idx + 1;
      }
      return {
        ...p,
        currentRank: typeof p.currentRank === "number" ? p.currentRank : currentRank,
      };
    });
    sortedUnranked = realPlayers
      .filter((p) => !isQualified(p))
      .map((p) => ({ ...p, currentRank: "UR" as const }));
  } else {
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
    rankedQual = sortedQual.map((p, idx) => {
      if (idx > 0 && Math.abs(getMetric(sortedQual[idx - 1]) - getMetric(p)) >= 1e-6) {
        currentRank = idx + 1;
      }
      return {
        ...p,
        currentRank,
      };
    });

    sortedUnranked = realPlayers
      .filter((p) => !isQualified(p))
      .sort(compareByMetric)
      .map((p) => ({
        ...p,
        currentRank: "UR" as const,
      }));
  }

  const finalQual = sortDir === "asc" ? [...rankedQual].reverse() : rankedQual;
  const finalUnranked =
    sortDir === "asc" ? [...sortedUnranked].reverse() : sortedUnranked;

  if (finalQual.length > 0 && finalUnranked.length > 0) {
    return [
      ...finalQual,
      existingDivider || UNRANKED_DIVIDER_FALLBACK,
      ...finalUnranked,
    ];
  }
  return [...finalQual, ...finalUnranked];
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
  const teamCategory = useAppStore((s) => s.teamCategory);
  const setTeamCategory = useAppStore((s) => s.setTeamCategory);
  const pinnedPlayerKey = useAppStore((s) => s.pinnedPlayerKey);
  const { navigateToEntity, prefetchEntity } = useAppNavigation();
  const { eventType, setEventType, searchParams, setSearchParams } = useURLState();
  const location = useLocation();

  useEffect(() => {
    const t = window.setTimeout(() => prefetchEntity(), 150);
    return () => window.clearTimeout(t);
  }, [prefetchEntity]);

  const resolvedInitial = resolveModeAndTeamType(location.pathname, searchParams);
  const [uiMode, setUiMode] = useState<RankingsMode>(resolvedInitial.mode);
  const [contentMode, setContentMode] = useState<RankingsMode>(resolvedInitial.mode);
  const [uiGen, setUiGen] = useState<"M" | "F">(gen);
  const [uiTeamType, setUiTeamType] = useState<"teams" | "gyms">(
    resolvedInitial.forcedTeamType || teamCategory || "teams",
  );

  const rawSortParam = searchParams.get("sort");
  const initialSort: PlayerSortKey =
    rawSortParam === "pts" || rawSortParam === "sends" || rawSortParam === "firstSends"
      ? rawSortParam
      : "rating";
  const [playerSort, setPlayerSort] = useState<PlayerSortKey>(initialSort);
  const [playerSortDir, setPlayerSortDir] = useState<SortDir>("desc");

  const [setterSort, setSetterSort] = useState<SetterSortKey>("impact");
  const [setterSortDir, setSetterSortDir] = useState<SortDir>("desc");

  const [teamSort, setTeamSort] = useState<TeamSortKey>("pts");
  const [teamSortDir, setTeamSortDir] = useState<SortDir>("desc");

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
    setUiTeamType(teamCategory);
  }, [teamCategory]);

  useEffect(() => {
    const next = resolveModeAndTeamType(location.pathname, searchParams);
    setUiMode(next.mode);
    setContentMode(next.mode);
    if (next.forcedTeamType) {
      setUiTeamType(next.forcedTeamType);
      setTeamCategory(next.forcedTeamType);
    }
  }, [location.pathname, searchParams, setTeamCategory]);

  const rawPlayerList = usePlayerList();
  const teamList = useTeamList();

  const filteredAndSortedPlayers = useMemo<PlayerProfile[]>(() => {
    if (playerSort === "rating" && playerSortDir === "desc") {
      return rawPlayerList;
    }

    return sortPlayersWithQualificationGate(rawPlayerList, playerSort, playerSortDir);
  }, [rawPlayerList, playerSort, playerSortDir]);

  const enrichedSettersList = useMemo<SetterProfile[]>(() => {
    const source =
      settersList && settersList.length > 0 ? settersList : settersWithImpact || [];
    const base = source
      .filter((s) => s && !s.isDivider && (Number(s.sets || 0) > 0 || Number(s.impact || 0) > 0))
      .map((s) => {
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
          flag: getCombinedFlags(s, athlete) || "",
          subtitle: roleParts.join(" · ") || `${sets} SETS`,
          searchKey: normalizeForSearch(
            `${s.searchKey || ""} ${s.name || ""} ${s.location || athlete?.location || ""} ${athlete?.countryName || ""} ${countryTerms}`,
          ),
        };
      });

    const getMetric = (s: SetterProfile): number => {
      if (setterSort === "sets") return Number(s.sets || 0);
      if (setterSort === "leads") return Number(s.leads || 0);
      return Number(s.impact || 0);
    };

    const sortedDesc = [...base].sort((a, b) => {
      const diff = getMetric(b) - getMetric(a);
      if (diff !== 0) return diff;
      const impactDiff = Number(b.impact || 0) - Number(a.impact || 0);
      if (impactDiff !== 0) return impactDiff;
      const setsDiff = Number(b.sets || 0) - Number(a.sets || 0);
      if (setsDiff !== 0) return setsDiff;
      return String(a.name || "").localeCompare(String(b.name || ""));
    });

    let currentRank = 1;
    const ranked = sortedDesc.map((s, idx) => {
      if (idx > 0 && getMetric(sortedDesc[idx - 1]) !== getMetric(s)) {
        currentRank = idx + 1;
      }
      return {
        ...s,
        currentRank,
      };
    });

    return setterSortDir === "asc" ? [...ranked].reverse() : ranked;
  }, [settersList, settersWithImpact, atMet, setterSort, setterSortDir]);

  const sortedTeamList = useMemo<TeamProfile[]>(() => {
    const base = (teamList || []).filter((t) => t && !t.isDivider);
    if (teamSort === "pts" && teamSortDir === "desc") {
      return teamList;
    }

    const getMetric = (t: TeamProfile): number => {
      if (teamSort === "sends") return Number(t.sends || 0);
      if (teamSort === "roster") return Number(t.playersCount || t.players?.length || 0);
      return Number(t.pts || 0);
    };

    const sortedDesc = [...base].sort((a, b) => {
      const diff = getMetric(b) - getMetric(a);
      if (Math.abs(diff) > 1e-6) return diff;
      const ptsDiff = Number(b.pts || 0) - Number(a.pts || 0);
      if (Math.abs(ptsDiff) > 1e-6) return ptsDiff;
      return String(a.name || "").localeCompare(String(b.name || ""));
    });

    let currentRank = 1;
    const ranked = sortedDesc.map((t, idx) => {
      if (idx > 0 && Math.abs(getMetric(sortedDesc[idx - 1]) - getMetric(t)) >= 1e-6) {
        currentRank = idx + 1;
      }
      return {
        ...t,
        currentRank,
      };
    });

    return teamSortDir === "asc" ? [...ranked].reverse() : ranked;
  }, [teamList, teamSort, teamSortDir]);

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
      const entityType = t.category === "gyms" || uiTeamType === "gyms" ? "gym" : "team";
      navigateToEntity(entityType, t);
    },
    [navigateToEntity, uiTeamType],
  );

  const handleGenChange = React.useCallback(
    (g: "M" | "F") => {
      setUiGen(g);
      React.startTransition(() => {
        setGen(g);
      });
      if (window.scrollY > 150) {
        scrollToTopSmooth();
      }
    },
    [setGen],
  );

  const handleModeChange = React.useCallback(
    (nextMode: RankingsMode) => {
      setUiMode(nextMode);
      React.startTransition(() => {
        setContentMode(nextMode);
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            if (nextMode === "players") next.delete("mode");
            else next.set("mode", nextMode);
            if (nextMode !== "teams") next.delete("teamType");
            if (nextMode !== "hof") {
              next.delete("cat");
              next.delete("div");
            }
            return next;
          },
          { replace: true, preventScrollReset: true, state: location.state },
        );
      });
      if (window.scrollY > 150) {
        scrollToTopSmooth();
      }
    },
    [setSearchParams, location.state],
  );

  const handleTeamTypeChange = React.useCallback(
    (nextType: "teams" | "gyms") => {
      setUiTeamType(nextType);
      React.startTransition(() => {
        setTeamCategory(nextType);
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            next.set("mode", "teams");
            if (nextType === "gyms") next.set("teamType", "gyms");
            else next.delete("teamType");
            return next;
          },
          { replace: true, preventScrollReset: true, state: location.state },
        );
      });
    },
    [setTeamCategory, setSearchParams, location.state],
  );

  const handleSortChange = React.useCallback(
    (nextSort: PlayerSortKey) => {
      setPlayerSort(nextSort);
      setPlayerSortDir("desc");
      React.startTransition(() => {
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            if (nextSort === "rating") next.delete("sort");
            else next.set("sort", nextSort);
            return next;
          },
          { replace: true, preventScrollReset: true, state: location.state },
        );
      });
    },
    [setSearchParams, location.state],
  );

  const handleJumpToPinnedRow = React.useCallback(() => {
    if (!pinnedEntry) return;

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
      navigateToEntity("player", pinnedEntry.player);
    }
  }, [
    pinnedEntry,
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

  const playerSortMenu = useMemo(
    () => (
      <InspectorSortMenu
        options={PLAYER_SORT_OPTIONS}
        value={playerSort}
        direction={playerSortDir}
        onSelect={handleSortChange}
        onToggleDirection={() =>
          setPlayerSortDir((d) => (d === "desc" ? "asc" : "desc"))
        }
        theme={theme}
        ariaLabel="Sort players"
        size="sm"
      />
    ),
    [playerSort, playerSortDir, handleSortChange, theme],
  );

  const setterSortMenu = useMemo(
    () => (
      <InspectorSortMenu
        options={SETTER_SORT_OPTIONS}
        value={setterSort}
        direction={setterSortDir}
        onSelect={(next) => {
          setSetterSort(next);
          setSetterSortDir("desc");
        }}
        onToggleDirection={() =>
          setSetterSortDir((d) => (d === "desc" ? "asc" : "desc"))
        }
        theme={theme}
        ariaLabel="Sort setters"
        size="sm"
      />
    ),
    [setterSort, setterSortDir, theme],
  );

  const teamSortMenu = useMemo(
    () => (
      <InspectorSortMenu
        options={TEAM_SORT_OPTIONS}
        value={teamSort}
        direction={teamSortDir}
        onSelect={(next) => {
          setTeamSort(next);
          setTeamSortDir("desc");
        }}
        onToggleDirection={() =>
          setTeamSortDir((d) => (d === "desc" ? "asc" : "desc"))
        }
        theme={theme}
        ariaLabel="Sort teams"
        size="sm"
      />
    ),
    [teamSort, teamSortDir, theme],
  );

  const playerColumns = useMemo(() => {
    if (playerSort === "pts") {
      return [
        {
          label: "POINTS",
          key: "pts",
          headerControl: playerSortMenu,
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
          headerControl: playerSortMenu,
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
          headerControl: playerSortMenu,
          getValue: (p: PlayerProfile) => String(Math.round(Number(p.firstSends || 0))),
          getSubValue: (p: PlayerProfile) => `${Math.round(Number(p.sends || 0))} SENDS`,
        },
      ];
    }
    return [
      {
        label: "RATING",
        key: "rating",
        headerControl: playerSortMenu,
        getValue: (p: PlayerProfile) => Number(p.rating || 0).toFixed(2),
        getSubValue: (p: PlayerProfile) => `${Number(p.pts || 0).toFixed(2)} PTS`,
      },
    ];
  }, [playerSort, playerSortMenu]);

  const setterColumns = useMemo(() => {
    if (setterSort === "sets") {
      return [
        {
          label: "SETS",
          key: "sets",
          headerControl: setterSortMenu,
          getValue: (s: SetterProfile) => String(Math.round(Number(s.sets || 0))),
          getSubValue: (s: SetterProfile) => `${Math.round(Number(s.impact || 0))} IMPACT`,
        },
      ];
    }
    if (setterSort === "leads") {
      return [
        {
          label: "LEADS",
          key: "leads",
          headerControl: setterSortMenu,
          getValue: (s: SetterProfile) => String(Math.round(Number(s.leads || 0))),
          getSubValue: (s: SetterProfile) => `${Math.round(Number(s.sets || 0))} SETS`,
        },
      ];
    }
    return [
      {
        label: "IMPACT",
        key: "impact",
        headerControl: setterSortMenu,
        getValue: (s: SetterProfile) => String(Math.round(Number(s.impact || 0))),
        getSubValue: (s: SetterProfile) => `${Math.round(Number(s.sets || 0))} SETS`,
      },
    ];
  }, [setterSort, setterSortMenu]);

  const teamColumns = useMemo(() => {
    if (teamSort === "sends") {
      return [
        {
          label: "SENDS",
          key: "sends",
          headerControl: teamSortMenu,
          getValue: (t: TeamProfile) => String(Math.round(Number(t.sends || 0))),
          getSubValue: (t: TeamProfile) => `${Number(t.pts || 0).toFixed(2)} PTS`,
        },
      ];
    }
    if (teamSort === "roster") {
      return [
        {
          label: "ROSTER",
          key: "roster",
          headerControl: teamSortMenu,
          getValue: (t: TeamProfile) =>
            String(Math.round(Number(t.playersCount || t.players?.length || 0))),
          getSubValue: (t: TeamProfile) => `${Number(t.pts || 0).toFixed(2)} PTS`,
        },
      ];
    }
    return [
      {
        label: "POINTS",
        key: "pts",
        headerControl: teamSortMenu,
        getValue: (t: TeamProfile) => Number(t.pts || 0).toFixed(2),
        getSubValue: (t: TeamProfile) =>
          `${Math.round(Number(t.playersCount || t.players?.length || 0))} PLAYERS`,
      },
    ];
  }, [teamSort, teamSortMenu]);

  const listData = useMemo<RankingsRow[]>(() => {
    if (contentMode === "setters") return enrichedSettersList;
    if (contentMode === "teams") return sortedTeamList;
    if (contentMode === "hof") return [];
    return filteredAndSortedPlayers;
  }, [contentMode, enrichedSettersList, sortedTeamList, filteredAndSortedPlayers]);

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
      } else if (contentMode === "teams") {
        handleTeamClick(item as TeamProfile);
      }
    },
    [contentMode, handlePlayerClick, handleSetterClick, handleTeamClick],
  );

  const searchPlaceholder =
    contentMode === "hof"
      ? undefined
      : contentMode === "players"
        ? "search players, teams, cities, etc..."
        : contentMode === "setters"
          ? "search setters, cities, etc..."
          : uiTeamType === "gyms"
            ? "search gyms, cities, etc..."
            : "search teams, cities, etc...";

  const middleLabel =
    contentMode === "players"
      ? "PLAYER"
      : contentMode === "setters"
        ? "SETTER"
        : uiTeamType === "gyms"
          ? "GYM"
          : "TEAM";

  const isDark = theme === "dark";

  const searchSubtext =
    contentMode === "players" ? (
      <div className="flex flex-col gap-2 mt-1 mb-0.5 w-full">
        {!pinnedPlayerKey && <HomePinPromptCard theme={theme} compact />}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[10px] sm:text-[11px] font-bold text-zinc-500/80 tracking-widest uppercase">
            {playerSort === "rating"
              ? "* SEND 3+ CHALLENGES TO GET RANKED"
              : `* SORTED BY ${PLAYER_SORT_OPTIONS.find((o) => o.value === playerSort)?.label} · 3+ CHALLENGES TO RANK`}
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
                  "inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-[34px] px-2.5 py-1 text-[10px] font-mono font-black uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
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
                  "inline-flex items-center justify-center min-w-[44px] sm:min-w-[34px] min-h-[44px] sm:min-h-[34px] px-2 border-l transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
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
      <div className="flex items-center justify-between gap-2 mt-1 mb-0.5 w-full">
        <p className="text-[10px] sm:text-[11px] font-bold text-zinc-500/80 tracking-widest uppercase">
          * RANKED BY COMMUNITY IMPACT (TOTAL VERIFIED SENDS ON AUTHORED CHALLENGES)
        </p>
      </div>
    ) : undefined;

  const headerControls =
    uiMode === "players" ? (
      <div className="flex items-center justify-between md:justify-end gap-2 w-full md:w-auto">
        <InspectorSegmentedControl
          options={DIVISION_OPTIONS}
          value={eventType}
          onChange={setEventType}
          theme={theme}
          ariaLabel="Leaderboard division"
          size="sm"
        />
        <InspectorSegmentedControl
          options={GENDER_OPTIONS}
          value={uiGen}
          onChange={handleGenChange}
          theme={theme}
          ariaLabel="Player gender"
          size="sm"
        />
      </div>
    ) : uiMode === "teams" ? (
      <div className="flex items-center justify-between md:justify-end gap-2 w-full md:w-auto">
        <InspectorSegmentedControl
          options={DIVISION_OPTIONS}
          value={eventType}
          onChange={setEventType}
          theme={theme}
          ariaLabel="Team division"
          size="sm"
        />
        <InspectorSegmentedControl
          options={TEAM_TYPE_OPTIONS}
          value={uiTeamType}
          onChange={handleTeamTypeChange}
          theme={theme}
          ariaLabel="Teams or Gyms"
          size="sm"
        />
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
        <InspectorSegmentedControl
          options={MODE_OPTIONS}
          value={uiMode}
          onChange={handleModeChange}
          theme={theme}
          ariaLabel="Rankings view mode"
          roleVariant="tablist"
          fullWidth
          className="w-full md:w-[340px]"
        />
      }
      headerControls={headerControls}
      footer={<CompactPromoFooter scope="page" entityKey="rankings" theme={theme} />}
    >
      {contentMode === "hof" ? (
        <ASRWallOfFame
          embedded
          theme={theme}
          onEntityClick={navigateToEntity}
        />
      ) : undefined}
    </AnimatedListView>
  );
});
