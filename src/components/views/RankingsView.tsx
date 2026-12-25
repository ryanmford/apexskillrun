import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useLocation } from "react-router-dom";
import { Pin } from "lucide-react";
import { AnimatedListView, type AnimatedListViewHandle } from "../common/AnimatedListView";
import {
  CompactPromoFooter,
  DivisionSegmentedControl,
  InspectorSegmentedControl,
  InspectorSortMenu,
  SeasonSegmentedControl,
  type InspectorSortOption,
} from "../common/ASRPrimitives";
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
  QUALIFICATION_CHALLENGES_REQUIRED,
  TEAM_QUALIFICATION_PLAYERS_REQUIRED,
  UNRANKED_DIVIDER_LABEL,
  UNRANKED_TEAM_DIVIDER_LABEL,
  cn,
  getCombinedFlags,
  getSetterLevel,
  isQualifiedTeam,
  matchesPlayerIdentity,
  normalizeForSearch,
  normalizeName,
  resolvePlayerCountries,
  scrollToTopSmooth,
} from "../../lib/asr-utils";
import {
  buildTieAwareRankMap,
  sortAthletesWithTiebreakers,
  sortTeamsWithTiebreakers,
} from "../../lib/asr-snapshot";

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
  { value: "pts", label: "POINTS", desc: "Top-5 active squad points" },
  { value: "sends", label: "SENDS", desc: "Combined verified sends" },
  { value: "roster", label: "ROSTER", desc: "Active affiliated players" },
];

const UNRANKED_DIVIDER_FALLBACK: PlayerProfile = {
  id: "divider-unranked",
  name: UNRANKED_DIVIDER_LABEL,
  pKey: "__divider__",
  gender: "M",
  isDivider: true,
  pts: 0,
  rating: 0,
  sends: 0,
};

const UNRANKED_TEAM_DIVIDER_FALLBACK: TeamProfile = {
  id: "divider-unranked-teams",
  name: UNRANKED_TEAM_DIVIDER_LABEL,
  label: UNRANKED_TEAM_DIVIDER_LABEL,
  flag: "",
  isDivider: true,
  pts: 0,
  players: [],
  playersCount: 0,
  bestPlayers: [],
  runsCount: 0,
};

function getTeamSendsCount(t: TeamProfile): number {
  return Number(t.runsCount ?? t.sends ?? 0);
}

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
 * Sorts players by the selected metric while strictly preserving the 10+ unique
 * Challenge qualification gate (`isQualifiedAthlete`): qualified players earn
 * tie-aware `#1, #2, ...` ranks above the divider, while `< 10` challenge (`UR`)
 * players sort by the metric below the divider and retain `currentRank: "UR"`.
 * When `reRankRating` is true (e.g. country-scoped view), qualified players are
 * re-numbered `#1..#N` within the filtered subset on Rating sort as well.
 */
export function sortPlayersWithQualificationGate(
  base: PlayerProfile[],
  playerSort: PlayerSortKey,
  sortDir: SortDir = "desc",
  reRankRating = false,
): PlayerProfile[] {
  const existingDivider = base.find((p) => p && p.isDivider);
  const realPlayers = base.filter((p) => p && !p.isDivider);

  const isQualified = (p: PlayerProfile): boolean =>
    Number(p.challenges ?? p.sends ?? 0) >= QUALIFICATION_CHALLENGES_REQUIRED &&
    p.currentRank !== "UR";

  let rankedQual: PlayerProfile[];
  let sortedUnranked: PlayerProfile[];

  if (playerSort === "rating") {
    const qual = realPlayers
      .filter(isQualified)
      .sort(sortAthletesWithTiebreakers);
    const tieAwareRanks = buildTieAwareRankMap(qual);
    rankedQual = qual.map((p, idx) => {
      const computedRank = tieAwareRanks.get(p.pKey) ?? idx + 1;
      return {
        ...p,
        currentRank:
          !reRankRating && typeof p.currentRank === "number"
            ? p.currentRank
            : computedRank,
      };
    });
    sortedUnranked = realPlayers
      .filter((p) => !isQualified(p))
      .sort(sortAthletesWithTiebreakers)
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
      return sortAthletesWithTiebreakers(a, b);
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

export function sortTeamsWithQualificationGate(
  base: TeamProfile[],
  teamSort: TeamSortKey,
  sortDir: SortDir = "desc",
): TeamProfile[] {
  const existingDivider = base.find((t) => t && t.isDivider);
  const realTeams = base.filter((t) => t && !t.isDivider);

  const isQual = (t: TeamProfile): boolean =>
    isQualifiedTeam(t) && t.currentRank !== "UR";

  const getMetric = (t: TeamProfile): number => {
    if (teamSort === "sends") return getTeamSendsCount(t);
    if (teamSort === "roster") {
      return Number(t.playersCount || t.players?.length || 0);
    }
    return Number(t.pts || 0);
  };

  const compareByMetric = (a: TeamProfile, b: TeamProfile): number => {
    if (teamSort === "pts") return sortTeamsWithTiebreakers(a, b);
    const diff = getMetric(b) - getMetric(a);
    if (Math.abs(diff) > 1e-6) return diff;
    return sortTeamsWithTiebreakers(a, b);
  };

  const sortedQual = realTeams.filter(isQual).sort(compareByMetric);
  let currentRank = 1;
  const rankedQual = sortedQual.map((t, idx) => {
    if (idx > 0) {
      const prev = sortedQual[idx - 1];
      const sameMetric = Math.abs(getMetric(prev) - getMetric(t)) < 1e-6;
      const sameSquadRating =
        teamSort !== "pts" ||
        Math.abs(Number(prev.squadRating || 0) - Number(t.squadRating || 0)) < 1e-6;
      const sameRosterPts =
        teamSort !== "pts" ||
        Math.abs(
          Number(prev.totalRosterPts ?? prev.pts ?? 0) -
            Number(t.totalRosterPts ?? t.pts ?? 0),
        ) < 1e-6;
      const sameSends =
        teamSort !== "pts" || getTeamSendsCount(prev) === getTeamSendsCount(t);
      if (!(sameMetric && sameSquadRating && sameRosterPts && sameSends)) {
        currentRank = idx + 1;
      }
    }
    return {
      ...t,
      currentRank,
      rank: currentRank,
      isQualified: true,
      shouldFade: false,
    };
  });

  const sortedUnranked = realTeams
    .filter((t) => !isQual(t))
    .sort(compareByMetric)
    .map((t) => ({
      ...t,
      currentRank: "UR" as const,
      rank: "UR" as const,
      isQualified: false,
      shouldFade: true,
    }));

  const finalQual = sortDir === "asc" ? [...rankedQual].reverse() : rankedQual;
  const finalUnranked =
    sortDir === "asc" ? [...sortedUnranked].reverse() : sortedUnranked;

  if (finalQual.length > 0 && finalUnranked.length > 0) {
    return [
      ...finalQual,
      existingDivider || UNRANKED_TEAM_DIVIDER_FALLBACK,
      ...finalUnranked,
    ];
  }
  return [...finalQual, ...finalUnranked];
}

export const RankingsView = React.memo(({ theme }: { theme: "light" | "dark" }) => {
  const isDark = theme === "dark";
  const isLoading = useDataStore((s) => s.isLoading);
  const settersList = useDataStore((s) => s.settersList);
  const settersWithImpact = useDataStore((s) => s.settersWithImpact);
  const teamList_gyms_AT = useDataStore((s) => s.teamList_gyms_AT);
  const teamList_teams_AT = useDataStore((s) => s.teamList_teams_AT);
  const playerList_M_AT = useDataStore((s) => s.playerList_M_AT);
  const playerList_F_AT = useDataStore((s) => s.playerList_F_AT);
  const playerList_M_2026 = useDataStore((s) => s.playerList_M_2026);
  const playerList_F_2026 = useDataStore((s) => s.playerList_F_2026);
  const atMet = useDataStore((s) => s.atMet);
  const kpiStats = useDataStore((s) => s.kpiStats);
  const totalPlayersCount = Number(kpiStats?.players || kpiStats?.totalAthletes || 0);
  const totalClubCount = useMemo(
    () =>
      (teamList_gyms_AT || []).filter((t) => !t.isDivider).length +
      (teamList_teams_AT || []).filter((t) => !t.isDivider).length,
    [teamList_gyms_AT, teamList_teams_AT],
  );

  const gen = useAppStore((s) => s.gen);
  const setGen = useAppStore((s) => s.setGen);
  const pinnedPlayerKey = useAppStore((s) => s.pinnedPlayerKey);
  const teamCategory = useAppStore((s) => s.teamCategory);
  const setTeamCategory = useAppStore((s) => s.setTeamCategory);
  const { navigateToEntity, prefetchEntity } = useAppNavigation();
  const {
    eventType,
    activeSeasonLabel,
    setEventType,
    searchParams,
    setSearchParams,
  } = useURLState();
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
  const resolvePlayerSortFromParam = (val: string | null): PlayerSortKey =>
    val === "pts" || val === "sends" || val === "firstSends" ? val : "rating";
  const resolveSetterSortFromParam = (val: string | null): SetterSortKey =>
    val === "sets" || val === "leads" ? val : "impact";
  const resolveTeamSortFromParam = (val: string | null): TeamSortKey =>
    val === "sends" || val === "roster" ? val : "pts";

  const [playerSort, setPlayerSort] = useState<PlayerSortKey>(() =>
    resolvePlayerSortFromParam(rawSortParam),
  );
  const [playerSortDir, setPlayerSortDir] = useState<SortDir>("desc");

  const [setterSort, setSetterSort] = useState<SetterSortKey>(() =>
    resolveSetterSortFromParam(rawSortParam),
  );
  const [setterSortDir, setSetterSortDir] = useState<SortDir>("desc");

  const [teamSort, setTeamSort] = useState<TeamSortKey>(() =>
    resolveTeamSortFromParam(rawSortParam),
  );
  const [teamSortDir, setTeamSortDir] = useState<SortDir>("desc");

  const listRef = useRef<AnimatedListViewHandle<RankingsRow>>(null);

  useEffect(() => {
    setUiGen(gen);
  }, [gen]);

  useEffect(() => {
    setUiTeamType(teamCategory);
  }, [teamCategory]);

  useEffect(() => {
    const next = resolveModeAndTeamType(location.pathname, searchParams);
    const sortParam = searchParams.get("sort");
    setUiMode(next.mode);
    setContentMode(next.mode);
    if (next.mode === "players") {
      setPlayerSort(resolvePlayerSortFromParam(sortParam));
    } else if (next.mode === "setters") {
      setSetterSort(resolveSetterSortFromParam(sortParam));
    } else if (next.mode === "teams") {
      setTeamSort(resolveTeamSortFromParam(sortParam));
    }
    if (next.forcedTeamType) {
      setUiTeamType(next.forcedTeamType);
      setTeamCategory(next.forcedTeamType);
    }
  }, [location.pathname, searchParams, setTeamCategory]);

  const rawPlayerList = usePlayerList();
  const teamList = useTeamList();

  const baseSettersPool = useMemo<SetterProfile[]>(() => {
    const source =
      settersList && settersList.length > 0 ? settersList : settersWithImpact || [];
    return source
      .filter(
        (s) =>
          s &&
          !s.isDivider &&
          (Number(s.sets || 0) > 0 || Number(s.impact || 0) > 0),
      )
      .map((s) => {
        const norm = normalizeName(s.name || "");
        const athlete = norm ? atMet?.[norm] : undefined;
        const sets = Math.round(Number(s.sets || 0));
        const leads = Math.round(Number(s.leads || 0));
        const assists = Math.round(Number(s.assists || 0));
        const impact = Math.round(Number(s.impact || 0));
        const certLvl = getSetterLevel(impact, sets);
        const baseSetsLabel = `${sets} ${sets === 1 ? "SET" : "SETS"} (${leads}L · ${assists}A)`;
        const subtitle = certLvl
          ? `${baseSetsLabel} · CERT L${certLvl}`
          : baseSetsLabel;
        const countryTerms = resolvePlayerCountries(athlete || s)
          .map((c) => `${c.key} ${c.name}`)
          .join(" ");

        return {
          ...s,
          flag: getCombinedFlags(s, athlete) || "",
          subtitle,
          searchKey: normalizeForSearch(
            `${s.searchKey || ""} ${s.name || ""} ${s.location || athlete?.location || ""} ${athlete?.countryName || ""} ${countryTerms}`,
          ),
        };
      });
  }, [settersList, settersWithImpact, atMet]);

  const totalSetterCount = baseSettersPool.length;

  const filteredAndSortedPlayers = useMemo<PlayerProfile[]>(() => {
    if (playerSort === "rating" && playerSortDir === "desc") {
      return rawPlayerList;
    }
    return sortPlayersWithQualificationGate(
      rawPlayerList,
      playerSort,
      playerSortDir,
    );
  }, [rawPlayerList, playerSort, playerSortDir]);

  const enrichedSettersList = useMemo<SetterProfile[]>(() => {
    const getMetric = (s: SetterProfile): number => {
      if (setterSort === "sets") return Number(s.sets || 0);
      if (setterSort === "leads") return Number(s.leads || 0);
      return Number(s.impact || 0);
    };

    const sortedDesc = [...baseSettersPool].sort((a, b) => {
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
  }, [baseSettersPool, setterSort, setterSortDir]);

  const sortedTeamList = useMemo<TeamProfile[]>(() => {
    if (teamSort === "pts" && teamSortDir === "desc") {
      return teamList || [];
    }
    return sortTeamsWithQualificationGate(teamList || [], teamSort, teamSortDir);
  }, [teamList, teamSort, teamSortDir]);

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
            next.delete("country");
            next.delete("sort");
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

  const handleSetterSortChange = React.useCallback(
    (nextSort: SetterSortKey) => {
      setSetterSort(nextSort);
      setSetterSortDir("desc");
      React.startTransition(() => {
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            if (nextSort === "impact") next.delete("sort");
            else next.set("sort", nextSort);
            return next;
          },
          { replace: true, preventScrollReset: true, state: location.state },
        );
      });
    },
    [setSearchParams, location.state],
  );

  const handleTeamSortChange = React.useCallback(
    (nextSort: TeamSortKey) => {
      setTeamSort(nextSort);
      setTeamSortDir("desc");
      React.startTransition(() => {
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            if (nextSort === "pts") next.delete("sort");
            else next.set("sort", nextSort);
            return next;
          },
          { replace: true, preventScrollReset: true, state: location.state },
        );
      });
    },
    [setSearchParams, location.state],
  );

  const setterSortMenu = useMemo(
    () => (
      <InspectorSortMenu
        options={SETTER_SORT_OPTIONS}
        value={setterSort}
        direction={setterSortDir}
        onSelect={handleSetterSortChange}
        onToggleDirection={() =>
          setSetterSortDir((d) => (d === "desc" ? "asc" : "desc"))
        }
        theme={theme}
        ariaLabel="Sort setters"
        size="sm"
      />
    ),
    [setterSort, setterSortDir, handleSetterSortChange, theme],
  );

  const teamSortMenu = useMemo(
    () => (
      <InspectorSortMenu
        options={TEAM_SORT_OPTIONS}
        value={teamSort}
        direction={teamSortDir}
        onSelect={handleTeamSortChange}
        onToggleDirection={() =>
          setTeamSortDir((d) => (d === "desc" ? "asc" : "desc"))
        }
        theme={theme}
        ariaLabel="Sort teams"
        size="sm"
      />
    ),
    [teamSort, teamSortDir, handleTeamSortChange, theme],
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
          getValue: (t: TeamProfile) => String(Math.round(getTeamSendsCount(t))),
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

  const [highlightedKey, setHighlightedKey] = useState<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const pendingJumpKeyRef = useRef<string | null>(null);

  const triggerPinnedFlash = useCallback((key: string) => {
    setHighlightedKey(key);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedKey(null);
      highlightTimerRef.current = null;
    }, 2200);
  }, []);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  const pinnedEntry = useMemo(() => {
    if (!pinnedPlayerKey) return null;
    const isSeason = eventType === "2026";
    const listM = (isSeason ? playerList_M_2026 : playerList_M_AT) || [];
    const listF = (isSeason ? playerList_F_2026 : playerList_F_AT) || [];

    const matchInCurrent = filteredAndSortedPlayers.find(
      (p) => p && !p.isDivider && matchesPlayerIdentity(p, pinnedPlayerKey),
    );
    if (matchInCurrent) {
      return {
        pKey: matchInCurrent.pKey || matchInCurrent.name,
        name: matchInCurrent.name,
        rank: matchInCurrent.currentRank ?? matchInCurrent.rank ?? "UR",
        targetGen: uiGen,
        inCurrentDiv: true,
      };
    }

    const otherGen: "M" | "F" = uiGen === "M" ? "F" : "M";
    const otherList = otherGen === "M" ? listM : listF;
    const matchInOther = otherList.find(
      (p) => p && !p.isDivider && matchesPlayerIdentity(p, pinnedPlayerKey),
    );
    if (matchInOther) {
      return {
        pKey: matchInOther.pKey || matchInOther.name,
        name: matchInOther.name,
        rank: matchInOther.currentRank ?? matchInOther.rank ?? "UR",
        targetGen: otherGen,
        inCurrentDiv: false,
      };
    }

    return null;
  }, [
    pinnedPlayerKey,
    eventType,
    playerList_M_AT,
    playerList_F_AT,
    playerList_M_2026,
    playerList_F_2026,
    filteredAndSortedPlayers,
    uiGen,
  ]);

  // Execute deferred pinned jump after division switch or search clear settles
  useEffect(() => {
    const targetKey = pendingJumpKeyRef.current;
    if (!targetKey || contentMode !== "players") return;
    const matched = listRef.current?.scrollToMatch(
      (row) =>
        !row.isDivider &&
        matchesPlayerIdentity(row as PlayerProfile, targetKey),
      "center",
    );
    if (matched) {
      pendingJumpKeyRef.current = null;
      triggerPinnedFlash(targetKey);
    }
  }, [filteredAndSortedPlayers, contentMode, uiGen, triggerPinnedFlash]);

  const searchPlaceholder =
    contentMode === "hof"
      ? undefined
      : contentMode === "players"
        ? totalPlayersCount > 0
          ? `search ${totalPlayersCount.toLocaleString()} players...`
          : "search players..."
        : contentMode === "setters"
          ? totalSetterCount > 0
            ? `search ${totalSetterCount.toLocaleString()} setters...`
            : "search setters..."
          : totalClubCount > 0
            ? `search ${totalClubCount.toLocaleString()} gyms & teams...`
            : "search gyms & teams...";

  const middleLabel =
    contentMode === "players"
      ? "PLAYER"
      : contentMode === "setters"
        ? "SETTER"
        : uiTeamType === "gyms"
          ? "GYM"
          : "TEAM";

  const sortNoticeText =
    contentMode === "players" && playerSort !== "rating"
      ? `* SORTED BY ${PLAYER_SORT_OPTIONS.find((o) => o.value === playerSort)?.label} · 10+ CHALLENGES TO RANK`
      : contentMode === "setters" && setterSort !== "impact"
        ? `* SORTED BY ${SETTER_SORT_OPTIONS.find((o) => o.value === setterSort)?.label} · CERTIFIED BY IMPACT & SETS`
        : contentMode === "teams" && teamSort !== "pts"
          ? `* SORTED BY ${TEAM_SORT_OPTIONS.find((o) => o.value === teamSort)?.label} · ${TEAM_QUALIFICATION_PLAYERS_REQUIRED}+ PLAYERS TO RANK`
          : null;

  const renderSearchSubtext = useCallback(
    ({
      searchedData,
      search,
      clearSearch,
    }: {
      searchedData: RankingsRow[];
      search: string;
      clearSearch: () => void;
    }) => {
      const showPinnedBtn =
        uiMode === "players" && Boolean(pinnedEntry && pinnedPlayerKey);
      if (!sortNoticeText && !showPinnedBtn) return null;

      const handleJumpToPinned = () => {
        if (!pinnedEntry) return;
        const targetKey = pinnedEntry.pKey;
        if (!pinnedEntry.inCurrentDiv) {
          pendingJumpKeyRef.current = targetKey;
          if (search.trim()) clearSearch();
          handleGenChange(pinnedEntry.targetGen);
          return;
        }
        const inFiltered = searchedData.some(
          (item) =>
            !item.isDivider &&
            matchesPlayerIdentity(item as PlayerProfile, targetKey),
        );
        if (!inFiltered && search.trim()) {
          pendingJumpKeyRef.current = targetKey;
          clearSearch();
          return;
        }
        const scrolled = listRef.current?.scrollToMatch(
          (row) =>
            !row.isDivider &&
            matchesPlayerIdentity(row as PlayerProfile, targetKey),
          "center",
        );
        if (scrolled) {
          triggerPinnedFlash(targetKey);
        } else {
          pendingJumpKeyRef.current = targetKey;
        }
      };

      return (
        <div
          className={cn(
            "flex flex-wrap items-center gap-2 mt-0.5 w-full",
            sortNoticeText ? "justify-between" : "justify-end",
          )}
        >
          {sortNoticeText && (
            <p className="text-[10px] sm:text-[11px] font-bold text-zinc-500/80 tracking-widest uppercase">
              {sortNoticeText}
            </p>
          )}
          {showPinnedBtn && pinnedEntry && (
            <button
              type="button"
              onClick={handleJumpToPinned}
              className={cn(
                "inline-flex items-center gap-1.5 px-2.5 min-h-[44px] sm:min-h-[32px] rounded-lg border text-[10px] font-black uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ml-auto",
                isDark
                  ? "bg-blue-500/10 border-blue-500/25 text-blue-400 hover:bg-blue-500/20"
                  : "bg-blue-50 border-blue-500/25 text-blue-700 hover:bg-blue-100/80",
              )}
            >
              <Pin size={12} strokeWidth={2.5} className="fill-current shrink-0" />
              <span className="truncate max-w-[180px]">
                {pinnedEntry.name}
                {pinnedEntry.rank && pinnedEntry.rank !== "UR"
                  ? ` (#${pinnedEntry.rank})`
                  : !pinnedEntry.inCurrentDiv
                    ? ` (${pinnedEntry.targetGen === "F" ? "F" : "M"})`
                    : ""}
              </span>
            </button>
          )}
        </div>
      );
    },
    [
      uiMode,
      pinnedEntry,
      pinnedPlayerKey,
      sortNoticeText,
      handleGenChange,
      triggerPinnedFlash,
      isDark,
    ],
  );

  const headerControls =
    uiMode === "players" ? (
      <div className="flex items-center justify-between md:justify-end gap-1.5 w-full md:w-auto shrink-0">
        <SeasonSegmentedControl
          value={eventType}
          onChange={setEventType}
          theme={theme}
          seasonLabel={activeSeasonLabel}
          ariaLabel="Season filter"
          allTimeAriaLabel="All-Time rankings"
          seasonAriaLabel={`${activeSeasonLabel} season rankings`}
        />
        <DivisionSegmentedControl
          value={uiGen}
          onChange={handleGenChange}
          theme={theme}
          ariaLabel="Gender division"
        />
      </div>
    ) : uiMode === "teams" ? (
      <div className="flex items-center justify-between md:justify-end gap-1.5 w-full md:w-auto shrink-0">
        <SeasonSegmentedControl
          value={eventType}
          onChange={setEventType}
          theme={theme}
          seasonLabel={activeSeasonLabel}
          ariaLabel="Team season filter"
          allTimeAriaLabel="All-Time team rankings"
          seasonAriaLabel={`${activeSeasonLabel} season team rankings`}
        />
        <InspectorSegmentedControl
          options={TEAM_TYPE_OPTIONS}
          value={uiTeamType}
          onChange={handleTeamTypeChange}
          theme={theme}
          ariaLabel="Teams or Gyms"
          roleVariant="tablist"
        />
      </div>
    ) : undefined;

  return (
    <AnimatedListView<RankingsRow>
      listRef={listRef}
      highlightItemKey={highlightedKey}
      title="RANKINGS"
      hideTitle={true}
      theme={theme}
      data={listData}
      searchPlaceholder={searchPlaceholder}
      searchSubtext={renderSearchSubtext}
      isLoading={isLoading}
      onItemClick={itemClick}
      middleLabel={middleLabel}
      columns={listColumns}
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
