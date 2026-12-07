import React, { useMemo, startTransition, useRef } from "react";
import { useSearchParams, useLocation } from "react-router-dom";
import { ASRDataTable, type ASRDataTableRef } from "../list/ASRDataTable";
import { ErrorBoundary } from "../common/ErrorBoundary";
import { ASRBottomSheet } from "../common/ASRBottomSheet";
import { PlayerProfile, SkillData } from "../../types";
import { useDataStore } from "../../store/useDataStore";
import { useAppNavigation, useSkillList, useURLState } from "../../hooks/useDerivedData";
import { useDebounce } from "../../hooks/useDataHooks";
import { fetchPlayerDetail } from "../../hooks/useASRData";
import { useAppStore } from "../../store/useAppStore";
import { useSessionQueueStore } from "../../store/useSessionQueueStore";
import {
  cn,
  SKILL_RATING_TIERS,
  SkillRatingTierId,
  getSkillRating,
  getSkillTierConfig,
  parseRatingRangesList,
  toggleRatingTierParam,
  parseSearchQueryWithRating,
  createSlug,
  normalizeForSearch,
  normalizeName,
  computeRatingUpgradeMetrics,
  scrollToTopSmooth,
  matchesPlayerIdentity,
} from "../../lib/asr-utils";
import {
  extractPlayerClearedSkills,
  filterChallengesByLocationAndSetter,
} from "../../lib/asr-snapshot";
import { computeDistanceKm } from "../../lib/geo-utils";
import { ChevronLeft, ChevronRight, X, Compass, Navigation, Radar, MapPin, User, Sliders, Pin, ArrowUpRight, Sparkles, Plus } from "lucide-react";
import { ASRSearchInput } from "../common/ASRSearchInput";
import { StackedSpotPicker } from "./map/StackedSpotPicker";
import { SessionQueuePanel } from "./map/SessionQueuePanel";
import type { ASRMapHandle } from "../ASRMap";

const ASRMap = React.lazy(() => import("../ASRMap").then((m) => ({ default: m.ASRMap })));

const DEFAULT_MAP_SHEET_SNAP = 0.2;
const MAP_SHEET_SNAP_POINTS = [0, 0.2, 0.5, 0.85];

type MapSortMode = "sends_desc" | "sends_asc" | "easiest" | "hardest" | "nearest";

interface MapBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

function useIsMobileViewport(): boolean {
  const [isMobile, setIsMobile] = React.useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth < 768 : false
  );

  React.useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mql = window.matchMedia("(max-width: 767px)");
    const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    setIsMobile(mql.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);

  return isMobile;
}

export const MapSkillsView = React.memo(
  ({
    theme,
    isActive = true,
  }: {
    theme: "light" | "dark";
    isActive?: boolean;
  }) => {
  const isLoading = useDataStore(s => s.isLoading);
  const { navigateToEntity } = useAppNavigation();
  const { isAllTimeContext, eventType } = useURLState();
  const skillList = useSkillList();
  const isMobile = useIsMobileViewport();
  const setIsSearchOpen = useAppStore((s) => s.setIsSearchOpen);
  const queuedNames = useSessionQueueStore((s) => s.queuedNames);
  const toggleQueueChallenge = useSessionQueueStore((s) => s.toggleChallenge);
  const queuedSet = useMemo(() => new Set(queuedNames), [queuedNames]);
  const handleToggleQueueItem = React.useCallback(
    (c: SkillData) => {
      if (c?.name) toggleQueueChallenge(c.name);
    },
    [toggleQueueChallenge],
  );

  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const lastActiveSearchRef = useRef(location.search);
  if (isActive) {
    lastActiveSearchRef.current = location.search;
  }
  const activeSearchParams = useMemo(
    () =>
      isActive
        ? searchParams
        : new URLSearchParams(lastActiveSearchRef.current),
    [isActive, searchParams],
  );
  const searchKey = `q_SKILLS`;
  const search =
    activeSearchParams.get("q") || activeSearchParams.get(searchKey) || "";
  const ratingParam =
    activeSearchParams.get("rating") || activeSearchParams.get("tier") || "all";
  const rawMinLvl = activeSearchParams.get("minLvl");
  const minLvlParam = useMemo(() => {
    if (!rawMinLvl) return null;
    const parsed = parseInt(rawMinLvl, 10);
    return Number.isFinite(parsed) && parsed >= 1 && parsed <= 100 ? parsed : null;
  }, [rawMinLvl]);
  const rawSort = activeSearchParams.get("sort");
  const setterParam = activeSearchParams.get("setter") || "";
  const countryParam = activeSearchParams.get("country") || "";
  const cityParam = activeSearchParams.get("city") || "";

  const [isSidebarOpen, setIsSidebarOpen] = React.useState(true);
  const listRefDesktop = useRef<ASRDataTableRef | null>(null);
  const listRefMobile = useRef<ASRDataTableRef | null>(null);
  const scrollContainerRefDesktop = React.useRef<HTMLDivElement>(null);
  const scrollContainerRefMobile = React.useRef<HTMLDivElement>(null);
  const mapRef = useRef<ASRMapHandle | null>(null);
  const [visibleBounds, setVisibleBounds] = React.useState<MapBounds | null>(null);
  const [snap, setSnap] = React.useState<number>(DEFAULT_MAP_SHEET_SNAP);
  const [snapResetKey, setSnapResetKey] = React.useState<number>(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const setActiveSkillId = useAppStore(s => s.setActiveSkillId);
  const setIsNavCompact = useAppStore(s => s.setIsNavCompact);
  const userLocation = useAppStore(s => s.userLocation);
  const isMapReady = useAppStore(s => s.isMapReady);
  const skillSortMode = useAppStore(s => s.skillSortMode);
  const setSkillSortMode = useAppStore(s => s.setSkillSortMode);
  const pinnedPlayerKey = useAppStore(s => s.pinnedPlayerKey);
  const setPinnedPlayerKey = useAppStore(s => s.setPinnedPlayerKey);
  const mapFilterMode = useAppStore(s => s.mapFilterMode);
  const setMapFilterMode = useAppStore(s => s.setMapFilterMode);
  const setIsMapInspectorOpen = useAppStore(s => s.setIsMapInspectorOpen);
  const openSubmitModal = useAppStore(s => s.openSubmitModal);
  const mapViewport = useAppStore(s => s.mapViewport);

  const rawFilterParam = activeSearchParams.get("filter");
  const rawUnsentShorthand = activeSearchParams.get("unsent");
  React.useEffect(() => {
    if (!isActive) return;
    if (rawFilterParam === "unsent" || rawFilterParam === "upgrades" || rawFilterParam === "sent") {
      if (mapFilterMode !== rawFilterParam) {
        setMapFilterMode(rawFilterParam);
      }
    } else if (rawUnsentShorthand === "1" || rawUnsentShorthand === "true") {
      if (mapFilterMode !== "unsent") {
        setMapFilterMode("unsent");
      }
    } else if (rawFilterParam === "all" && mapFilterMode !== "all") {
      setMapFilterMode("all");
    }
  }, [isActive, rawFilterParam, rawUnsentShorthand, mapFilterMode, setMapFilterMode]);

  const handleSetMapFilterMode = React.useCallback(
    (nextMode: "all" | "unsent" | "upgrades" | "sent") => {
      setMapFilterMode(nextMode);
      startTransition(() => {
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            if (nextMode === "all") {
              next.delete("filter");
            } else {
              next.set("filter", nextMode);
            }
            return next;
          },
          { replace: true, state: location.state },
        );
      });
    },
    [setMapFilterMode, setSearchParams, location.state],
  );

  const snapshotKind = useDataStore(s => s.snapshotKind);
  const hydratedPlayers = useDataStore(s => s.hydratedPlayers);
  const playerList_M_AT = useDataStore(s => s.playerList_M_AT);
  const playerList_F_AT = useDataStore(s => s.playerList_F_AT);
  const playerList_M_2026 = useDataStore(s => s.playerList_M_2026);
  const playerList_F_2026 = useDataStore(s => s.playerList_F_2026);
  const atPerfs = useDataStore(s => s.atPerfs);
  const season26Perfs = useDataStore(s => s.season26Perfs);
  const lbAT = useDataStore(s => s.lbAT);
  const lbSeason26 = useDataStore(s => s.lbSeason26);
  const cMet = useDataStore(s => s.cMet);
  const setterMet = useDataStore(s => s.setterMet);
  const atMet = useDataStore(s => s.atMet);

  const [stackedChallenges, setStackedChallenges] = React.useState<SkillData[]>([]);

  React.useEffect(() => {
    if (!isActive) {
      setStackedChallenges((prev) => (prev.length > 0 ? [] : prev));
      setIsNavCompact(false);
      setIsMapInspectorOpen(false);
      return;
    }
    setIsMapInspectorOpen(stackedChallenges.length > 0);
    return () => setIsMapInspectorOpen(false);
  }, [isActive, stackedChallenges.length, setIsMapInspectorOpen, setIsNavCompact]);

  const setterDisplayName = useMemo(() => {
    if (!setterParam) return "";
    const norm = normalizeName(setterParam);
    return (
      setterMet?.[norm]?.name ||
      atMet?.[norm]?.name ||
      setterParam.replace(/-/g, " ").toUpperCase()
    );
  }, [setterParam, setterMet, atMet]);

  const clearUrlParam = React.useCallback(
    (key: "setter" | "country" | "city" | "minLvl") => {
      startTransition(() => {
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            next.delete(key);
            return next;
          },
          { replace: true, state: location.state },
        );
      });
    },
    [setSearchParams, location.state],
  );

  // Hydrate pinned player's perfs automatically when running on directory snapshot
  React.useEffect(() => {
    if (!pinnedPlayerKey || snapshotKind !== "directory") return;
    const normKey = normalizeName(pinnedPlayerKey);
    if (!normKey || hydratedPlayers[normKey]) return;
    fetchPlayerDetail(pinnedPlayerKey).catch(() => {});
  }, [pinnedPlayerKey, snapshotKind, hydratedPlayers]);

  const {
    pinnedPlayerName,
    pinnedPlayerObj,
    pinnedScores,
    pinnedDivisionLB,
    clearedSet,
    upgradeDeltaMap,
    pinnedUniqueCount,
    remainingToQualify,
  } = useMemo(() => {
    if (!pinnedPlayerKey) {
      return {
        pinnedPlayerName: null as string | null,
        pinnedPlayerObj: null as PlayerProfile | null,
        pinnedScores: undefined as number[] | undefined,
        pinnedDivisionLB: undefined as PlayerProfile[] | undefined,
        clearedSet: undefined as Set<string> | undefined,
        upgradeDeltaMap: undefined as Map<string, number> | undefined,
        pinnedUniqueCount: 0,
        remainingToQualify: 0,
      };
    }

    const divPlayers =
      eventType === "2026"
        ? [...(playerList_M_2026 || []), ...(playerList_F_2026 || [])]
        : [...(playerList_M_AT || []), ...(playerList_F_AT || [])];
    const allPlayers = [...(playerList_M_AT || []), ...(playerList_F_AT || [])];

    const matchPlayer = (list: PlayerProfile[]) =>
      list.find(
        (p: PlayerProfile) => p && !p.isDivider && matchesPlayerIdentity(p, pinnedPlayerKey),
      );

    const divPlayer = matchPlayer(divPlayers);
    const player = divPlayer || matchPlayer(allPlayers);
    if (!player) {
      return {
        pinnedPlayerName: null,
        pinnedPlayerObj: null,
        pinnedScores: undefined,
        pinnedDivisionLB: undefined,
        clearedSet: undefined,
        upgradeDeltaMap: undefined,
        pinnedUniqueCount: 0,
        remainingToQualify: 0,
      };
    }

    const activePerfs = eventType === "2026" ? season26Perfs : atPerfs;
    const activeLb = eventType === "2026" ? lbSeason26 : lbAT;

    const { cleared, scores } = extractPlayerClearedSkills(
      player.pKey,
      activePerfs,
      activeLb,
      cMet,
    );
    const upgrade = computeRatingUpgradeMetrics(scores);
    const deltaMap = new Map<string, number>();
    (skillList || []).forEach((c: SkillData) => {
      if (!c || c.isDivider) return;
      const upper = (c.name || "").toUpperCase();
      if (cleared.has(upper)) return;
      const lvl = Math.round(getSkillRating(c));
      if (lvl <= 0) return;
      const delta = upgrade.simulateNewSendDelta(lvl);
      if (delta > 0) deltaMap.set(upper, delta);
    });
    const uniqueCount = Math.max(divPlayer?.challenges || 0, cleared.size);
    const playerGender = player.gender === "F" ? "F" : "M";
    const genderLb =
      eventType === "2026"
        ? playerGender === "F"
          ? playerList_F_2026
          : playerList_M_2026
        : playerGender === "F"
          ? playerList_F_AT
          : playerList_M_AT;

    return {
      pinnedPlayerName: player.name as string,
      pinnedPlayerObj: player,
      pinnedScores: scores,
      pinnedDivisionLB: genderLb || [],
      clearedSet: cleared,
      upgradeDeltaMap: deltaMap,
      pinnedUniqueCount: uniqueCount,
      remainingToQualify: Math.max(0, 3 - uniqueCount),
    };
  }, [
    pinnedPlayerKey,
    eventType,
    playerList_M_AT,
    playerList_F_AT,
    playerList_M_2026,
    playerList_F_2026,
    atPerfs,
    season26Perfs,
    lbAT,
    lbSeason26,
    cMet,
    skillList,
  ]);

  const sortMode: MapSortMode =
    (rawSort === "nearest" || (!rawSort && skillSortMode === "nearest")) && userLocation
      ? "nearest"
      : rawSort === "easiest" ||
        rawSort === "hardest" ||
        rawSort === "sends_asc" ||
        rawSort === "sends_desc"
        ? rawSort
        : "sends_desc";

  const prevSkillSortModeRef = useRef(skillSortMode);
  React.useEffect(() => {
    if (!isActive) return;
    if (skillSortMode !== prevSkillSortModeRef.current) {
      prevSkillSortModeRef.current = skillSortMode;
      if (skillSortMode === "nearest" && rawSort !== "nearest") {
        startTransition(() => {
          setSearchParams(prev => {
            const next = new URLSearchParams(prev);
            next.set("sort", "nearest");
            return next;
          }, { replace: true, state: location.state });
        });
      } else if (skillSortMode === "runs" && rawSort === "nearest") {
        startTransition(() => {
          setSearchParams(prev => {
            const next = new URLSearchParams(prev);
            next.delete("sort");
            return next;
          }, { replace: true, state: location.state });
        });
      }
    }
  }, [isActive, skillSortMode, rawSort, setSearchParams, location.state]);

  const handleBoundsChange = React.useCallback((next: MapBounds) => {
    setVisibleBounds(prev => {
      if (
        prev &&
        Math.abs(prev.north - next.north) < 1e-6 &&
        Math.abs(prev.south - next.south) < 1e-6 &&
        Math.abs(prev.east - next.east) < 1e-6 &&
        Math.abs(prev.west - next.west) < 1e-6
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  const validSkillList = useMemo<SkillData[]>(
    () => (skillList ? (skillList as SkillData[]).filter((c) => c && !c.isDivider) : []),
    [skillList]
  );

  const skillsWithDistance = useMemo(() => {
    return validSkillList.map((item) => {
      if (item?.isDivider) return item;
      const upper = (item.name || "").toUpperCase();
      const isCleared = Boolean(clearedSet?.has(upper));
      const ratingDelta = upgradeDeltaMap?.get(upper) || 0;
      const distKm =
        userLocation && item?.parsedCoords
          ? computeDistanceKm(userLocation, item.parsedCoords)
          : undefined;

      const subtitleParts: string[] = [];
      if (typeof distKm === "number") subtitleParts.push(`${distKm.toFixed(2)} KM`);
      if (isCleared) subtitleParts.push("CLEARED");
      else if (ratingDelta > 0) subtitleParts.push(`+${ratingDelta.toFixed(2)} RATING`);

      if (subtitleParts.length === 0 && typeof distKm !== "number") return item;
      return {
        ...item,
        ...(typeof distKm === "number" ? { distanceKm: distKm } : {}),
        subtitle: subtitleParts.join(" · "),
      };
    });
  }, [validSkillList, userLocation, clearedSet, upgradeDeltaMap]);

  const runKey = isAllTimeContext ? "totalAllTimeRuns" : (eventType === "2026" ? "season26Runs" : "totalAllTimeRuns");

  const setSearch = (val: string) => {
    startTransition(() => {
      setSearchParams(prev => {
        const next = new URLSearchParams(prev);
        if (val) {
          next.set(searchKey, val);
          next.delete("q");
        } else {
          next.delete(searchKey);
          next.delete("q");
        }
        return next;
      }, { replace: true, state: location.state });
    });
  };

  const setRatingFilter = React.useCallback((clickedTier: SkillRatingTierId) => {
    startTransition(() => {
      setSearchParams(prev => {
        const next = new URLSearchParams(prev);
        const current = next.get("rating") || "all";
        const nextVal = toggleRatingTierParam(current, clickedTier);
        if (nextVal === "all") {
          next.delete("rating");
        } else {
          next.set("rating", nextVal);
        }
        return next;
      }, { replace: true, state: location.state });
    });
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      setSnap(prevSnap => (prevSnap < 0.5 ? 0.5 : prevSnap));
    }
  }, [setSearchParams, location.state]);

  const setSortMode = React.useCallback((nextSort: MapSortMode) => {
    if (nextSort === "nearest") {
      setSkillSortMode("nearest");
    } else {
      setSkillSortMode("runs");
    }
    startTransition(() => {
      setSearchParams(prev => {
        const next = new URLSearchParams(prev);
        if (nextSort === "sends_desc") {
          next.delete("sort");
        } else {
          next.set("sort", nextSort);
        }
        return next;
      }, { replace: true, state: location.state });
    });
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      setSnap(prevSnap => (prevSnap < 0.5 ? 0.5 : prevSnap));
    }
    if (scrollContainerRefDesktop.current) {
      scrollToTopSmooth(scrollContainerRefDesktop.current);
    }
    if (scrollContainerRefMobile.current) {
      scrollToTopSmooth(scrollContainerRefMobile.current);
    }
  }, [setSearchParams, location.state, setSkillSortMode]);

  const handleLvlHeaderClick = React.useCallback(() => {
    // Cycle LVL sort: easiest (1 -> 100) <-> hardest (100 -> 1)
    setSortMode(sortMode === "easiest" ? "hardest" : "easiest");
  }, [sortMode, setSortMode]);

  const handleSendsHeaderClick = React.useCallback(() => {
    // Cycle SENDS sort: most sends (desc) <-> fewest sends (asc)
    setSortMode(sortMode === "sends_desc" ? "sends_asc" : "sends_desc");
  }, [sortMode, setSortMode]);

  const clearAllFilters = React.useCallback(() => {
    setActiveSkillId(null);
    setMapFilterMode("all");
    startTransition(() => {
      setSearchParams(prev => {
        const next = new URLSearchParams(prev);
        next.delete(searchKey);
        next.delete("q");
        next.delete("rating");
        next.delete("tier");
        next.delete("minLvl");
        next.delete("setter");
        next.delete("country");
        next.delete("city");
        next.delete("filter");
        return next;
      }, { replace: true, state: location.state });
    });
  }, [setActiveSkillId, setMapFilterMode, setSearchParams, location.state, searchKey]);

  const columns = React.useMemo(() => {
    const isLvlSort = sortMode === "easiest" || sortMode === "hardest";
    const isSendsSort = sortMode === "sends_desc" || sortMode === "sends_asc";

    return [
      {
        label: (
          <span className="inline-flex items-center gap-0.5">
            <span>LVL</span>
            {isLvlSort && (
              <span className="text-[9px] leading-none">
                {sortMode === "easiest" ? "↑" : "↓"}
              </span>
            )}
          </span>
        ),
        key: "points",
        width: "w-12 sm:w-14",
        isActiveSort: isLvlSort,
        onHeaderClick: handleLvlHeaderClick,
        getValue: (c: SkillData) => {
          const rating = Math.round(getSkillRating(c));
          return rating <= 0 ? "--" : rating;
        },
        getValueClassName: (c: SkillData) => {
          const rating = Math.round(getSkillRating(c));
          if (rating <= 0) {
            return "opacity-30 !text-xs font-mono";
          }
          const tier = getSkillTierConfig(rating);
          return cn(
            "font-mono font-black !text-[14px] sm:!text-[15px] tabular-nums tracking-tight",
            theme === "dark" ? tier.textDarkCls : tier.textLightCls
          );
        },
      },
      {
        label: (
          <span className="inline-flex items-center gap-0.5">
            <span>SENDS</span>
            {isSendsSort && (
              <span className="text-[9px] leading-none">
                {sortMode === "sends_desc" ? "↓" : "↑"}
              </span>
            )}
          </span>
        ),
        key: runKey,
        width: "w-14 sm:w-16",
        isActiveSort: isSendsSort,
        onHeaderClick: handleSendsHeaderClick,
      },
    ];
  }, [runKey, theme, sortMode, handleLvlHeaderClick, handleSendsHeaderClick]);

  const mapResetTrigger = useAppStore(s => s.mapResetTrigger);
  const prevMapResetTrigger = useRef(mapResetTrigger);

  React.useEffect(() => {
    if (mapResetTrigger > prevMapResetTrigger.current) {
      prevMapResetTrigger.current = mapResetTrigger;
      // Reset view & bottom sheet to Denver default when Challenges/Map nav button is intentionally clicked while active
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      setSkillSortMode("runs");
      setMapFilterMode("all");
      startTransition(() => {
        setSearchParams(prev => {
          const next = new URLSearchParams(prev);
          next.delete(searchKey);
          next.delete("q");
          next.delete("rating");
          next.delete("tier");
          next.delete("minLvl");
          next.delete("sort");
          next.delete("setter");
          next.delete("country");
          next.delete("city");
          next.delete("filter");
          return next;
        }, { replace: true, state: location.state });
      });
      setActiveSkillId(null);
      setIsNavCompact(false);
      setSnap(DEFAULT_MAP_SHEET_SNAP);
      setSnapResetKey((k) => k + 1);
      if (mapRef.current?.resetView) {
        mapRef.current.resetView();
      }
      if (scrollContainerRefDesktop.current) {
        scrollToTopSmooth(scrollContainerRefDesktop.current);
      }
      if (scrollContainerRefMobile.current) {
        scrollToTopSmooth(scrollContainerRefMobile.current);
      }
    }
  }, [mapResetTrigger, setActiveSkillId, setIsNavCompact, setSearchParams, location.state, searchKey, setSkillSortMode, setMapFilterMode]);

  const debouncedSearch = useDebounce(search, 300);
  const effectiveSearch = search === "" ? "" : debouncedSearch;

  // Parse power-syntax rating operators from search input (e.g. "<30", "10-40", ">75")
  const { textQuery, ratingRange: searchRatingRange } = useMemo(
    () => parseSearchQueryWithRating(String(effectiveSearch || "")),
    [effectiveSearch]
  );

  const urlRatingRanges = useMemo(
    () => parseRatingRangesList(ratingParam),
    [ratingParam]
  );

  const activeRatingRanges = useMemo(
    () => (searchRatingRange ? [searchRatingRange] : urlRatingRanges),
    [searchRatingRange, urlRatingRanges]
  );

  // Step 0: Filter by URL setter / country / city deep-link params
  const urlScopedData = useMemo(
    () =>
      filterChallengesByLocationAndSetter(skillsWithDistance, {
        setter: setterParam || null,
        country: countryParam || null,
        city: cityParam || null,
      }),
    [skillsWithDistance, setterParam, countryParam, cityParam],
  );

  // Step 1: Filter by text query (name, city, state, country)
  const textFilteredData = useMemo(() => {
    const term = normalizeForSearch(textQuery);
    if (!term) return urlScopedData;
    const searchTerms = term.split(/[\s,]+/).filter(Boolean);
    return urlScopedData.filter((item: SkillData) => {
      const key = item?.searchKey || "";
      return searchTerms.every((t: string) => key.includes(t));
    });
  }, [textQuery, urlScopedData]);

  // Helper to check if a challenge is inside current map viewport bounds
  const isWithinBounds = React.useCallback((item: SkillData, bounds: MapBounds | null) => {
    if (!bounds) return true;
    if (!item?.parsedCoords) return true;
    const [lat, lng] = item.parsedCoords;
    const latOk = lat >= bounds.south && lat <= bounds.north;
    let lngOk: boolean;
    if (bounds.west <= bounds.east) {
      lngOk = lng >= bounds.west && lng <= bounds.east;
    } else {
      lngOk = lng >= bounds.west || lng <= bounds.east;
    }
    return latOk && lngOk;
  }, []);

  // Compute live viewport counts per tier so empty tiers automatically dim
  const viewportTierCounts = useMemo(() => {
    const counts: Record<SkillRatingTierId, number> = {
      "1-19": 0,
      "20-39": 0,
      "40-59": 0,
      "60-79": 0,
      "80-100": 0,
    };
    textFilteredData.forEach((item: SkillData) => {
      if (!item || item.isDivider) return;
      if (!isWithinBounds(item, visibleBounds)) return;
      const r = Math.round(getSkillRating(item));
      if (r >= 1) {
        counts[getSkillTierConfig(r).id]++;
      }
    });
    return counts;
  }, [textFilteredData, visibleBounds, isWithinBounds]);

  // Step 2: Filter by active rating range(s), minLvl, and pinned player radar filter
  const searchedData = useMemo(() => {
    let base = textFilteredData;
    if (minLvlParam !== null) {
      base = base.filter((item: SkillData) => {
        if (!item || item.isDivider) return false;
        return Math.round(getSkillRating(item)) >= minLvlParam;
      });
    }
    if (activeRatingRanges.length > 0) {
      base = base.filter((item: SkillData) => {
        if (!item || item.isDivider) return false;
        const r = Math.round(getSkillRating(item));
        if (r <= 0) return false;
        return activeRatingRanges.some(range => r >= range.min && r <= range.max);
      });
    }
    if (pinnedPlayerName && mapFilterMode !== "all") {
      base = base.filter((item: SkillData) => {
        if (!item || item.isDivider) return false;
        const upper = (item.name || "").toUpperCase();
        if (mapFilterMode === "unsent") {
          return !clearedSet?.has(upper);
        }
        if (mapFilterMode === "sent") {
          return Boolean(clearedSet?.has(upper));
        }
        if (mapFilterMode === "upgrades") {
          return (upgradeDeltaMap?.get(upper) || 0) > 0;
        }
        return true;
      });
    }
    return base;
  }, [textFilteredData, minLvlParam, activeRatingRanges, pinnedPlayerName, mapFilterMode, clearedSet, upgradeDeltaMap]);

  const nearestOverallSkill = useMemo(() => {
    if (!userLocation) return null;
    // Do not hijack zero-match search/filter queries with an unrelated GPS pin
    const hasFilterQuery = Boolean(
      String(effectiveSearch || "").trim() ||
      activeRatingRanges.length > 0 ||
      minLvlParam !== null ||
      setterParam ||
      countryParam ||
      cityParam ||
      (pinnedPlayerName && mapFilterMode !== "all"),
    );
    type SkillWithDist = SkillData & { distanceKm: number };
    const isWithDist = (c: SkillData): c is SkillWithDist =>
      Boolean(c && !c.isDivider && c.parsedCoords && typeof c.distanceKm === "number");
    const source = searchedData.filter(isWithDist);
    if (source.length === 0 && hasFilterQuery) return null;
    const pool = source.length > 0 ? source : skillsWithDistance.filter(isWithDist);
    if (pool.length === 0) return null;
    let best = pool[0];
    for (let i = 1; i < pool.length; i++) {
      if (pool[i].distanceKm < best.distanceKm) {
        best = pool[i];
      }
    }
    return best;
  }, [
    userLocation,
    searchedData,
    skillsWithDistance,
    effectiveSearch,
    activeRatingRanges.length,
    minLvlParam,
    setterParam,
    countryParam,
    cityParam,
    pinnedPlayerName,
    mapFilterMode,
  ]);

  const bestNextUpgrade = useMemo(() => {
    if (!pinnedPlayerName || !upgradeDeltaMap || upgradeDeltaMap.size === 0) return null;
    const pool = searchedData.filter((c: SkillData) => {
      if (!c || c.isDivider) return false;
      return (upgradeDeltaMap.get((c.name || "").toUpperCase()) || 0) > 0;
    });
    if (pool.length === 0) return null;
    if (userLocation) {
      const withDist = pool.filter(
        (c): c is SkillData & { distanceKm: number } => typeof c.distanceKm === "number",
      );
      if (withDist.length > 0) {
        return withDist.reduce((best, cur) => (cur.distanceKm < best.distanceKm ? cur : best), withDist[0]);
      }
    }
    return [...pool].sort((a, b) => {
      const lvlDiff = Math.round(getSkillRating(a)) - Math.round(getSkillRating(b));
      if (lvlDiff !== 0) return lvlDiff;
      return Number(b[runKey] || 0) - Number(a[runKey] || 0);
    })[0];
  }, [pinnedPlayerName, upgradeDeltaMap, searchedData, userLocation, runKey]);

  const handleFocusBestUpgrade = React.useCallback(() => {
    if (!bestNextUpgrade) return;
    setActiveSkillId(bestNextUpgrade.name || null);
    if (bestNextUpgrade.parsedCoords && userLocation && mapRef.current?.frameSkillAndUser) {
      mapRef.current.frameSkillAndUser(bestNextUpgrade.parsedCoords);
    }
    navigateToEntity("challenge", bestNextUpgrade as unknown as Record<string, unknown>);
  }, [bestNextUpgrade, userLocation, setActiveSkillId, navigateToEntity]);

  const lastAutoOpenedQueryRef = useRef("");

  React.useEffect(() => {
    if (!isActive) return;
    if (textQuery && textQuery !== lastAutoOpenedQueryRef.current) {
      const activeSkills = searchedData.filter((c: SkillData) => c && !c.isDivider);
      if (activeSkills.length === 1) {
        lastAutoOpenedQueryRef.current = textQuery;
        setSnap(0.5);
        setActiveSkillId(activeSkills[0].name || null);
      } else if (lastAutoOpenedQueryRef.current) {
        lastAutoOpenedQueryRef.current = "";
        setActiveSkillId(null);
      }
    } else if (!textQuery && lastAutoOpenedQueryRef.current) {
      lastAutoOpenedQueryRef.current = "";
      setActiveSkillId(null);
    }
  }, [isActive, textQuery, searchedData, setActiveSkillId, setSnap]);

  React.useEffect(() => {
    if (!isActive) {
      setActiveSkillId(null);
    }
    return () => {
      setActiveSkillId(null);
    };
  }, [isActive, setActiveSkillId]);

  // Auto-fit map bounds when deep-linked with ?setter=, ?country=, or ?city=
  const lastFittedUrlScopeRef = useRef("");
  React.useEffect(() => {
    if (!isActive) return;
    const scopeKey = `${setterParam}|${countryParam}|${cityParam}`;
    if (!setterParam && !countryParam && !cityParam) {
      lastFittedUrlScopeRef.current = "";
      return;
    }
    if (!isMapReady || searchedData.length === 0) return;
    if (lastFittedUrlScopeRef.current === scopeKey) return;
    lastFittedUrlScopeRef.current = scopeKey;
    const timer = window.setTimeout(() => {
      mapRef.current?.fitToChallenges?.();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [isActive, setterParam, countryParam, cityParam, isMapReady, searchedData.length]);

  // Step 3: Filter to visible map bounds, apply active sort mode, and re-index currentRank (1, 2, 3...)
  const visibleData = useMemo(() => {
    const inBounds = !visibleBounds
      ? searchedData
      : searchedData.filter((item: SkillData) => {
          if (!item || item.isDivider) return false;
          return isWithinBounds(item, visibleBounds);
        });

    const sorted = [...inBounds];
    if (userLocation && sortMode === "nearest") {
      sorted.sort((a: SkillData, b: SkillData) => {
        const da = typeof a.distanceKm === "number" ? a.distanceKm : Infinity;
        const db = typeof b.distanceKm === "number" ? b.distanceKm : Infinity;
        return da - db;
      });
    } else if (sortMode === "sends_asc") {
      sorted.sort((a: SkillData, b: SkillData) => {
        const sendsA = Number(a[runKey] || 0);
        const sendsB = Number(b[runKey] || 0);
        if (sendsA !== sendsB) return sendsA - sendsB;
        const rA = Math.round(getSkillRating(a));
        const rB = Math.round(getSkillRating(b));
        return rA - rB;
      });
    } else if (sortMode === "easiest" || sortMode === "hardest") {
      sorted.sort((a: SkillData, b: SkillData) => {
        const rA = Math.round(getSkillRating(a));
        const rB = Math.round(getSkillRating(b));
        // Keep unrated (0) challenges at the bottom when sorting by easiest or hardest
        if (rA <= 0 && rB > 0) return 1;
        if (rB <= 0 && rA > 0) return -1;
        if (rA !== rB) {
          return sortMode === "easiest" ? rA - rB : rB - rA;
        }
        // Tiebreaker: most sends first
        const sendsA = Number(a[runKey] || 0);
        const sendsB = Number(b[runKey] || 0);
        return sendsB - sendsA;
      });
    }

    return sorted.map((item: SkillData, idx: number) => {
      const nextRank = idx + 1;
      return item.currentRank === nextRank ? item : { ...item, currentRank: nextRank };
    });
  }, [searchedData, visibleBounds, isWithinBounds, sortMode, runKey, userLocation]);

  const handleJumpToNearest = React.useCallback(() => {
    if (!nearestOverallSkill) return;
    if (debouncedSearch || activeRatingRanges.length > 0 || minLvlParam !== null) {
      clearAllFilters();
    }
    setActiveSkillId(nearestOverallSkill.name || null);
    setSnap(0.5);
    if (nearestOverallSkill.parsedCoords && mapRef.current?.frameSkillAndUser) {
      mapRef.current.frameSkillAndUser(nearestOverallSkill.parsedCoords);
    }
  }, [nearestOverallSkill, debouncedSearch, activeRatingRanges.length, minLvlParam, clearAllFilters, setActiveSkillId]);

  const hasVideosInView = useMemo(
    () => visibleData.some((c: SkillData) => !!(c?.videoUrl || c?.demoVideo)),
    [visibleData]
  );

  const handleItemClick = React.useCallback((c: SkillData) => {
    navigateToEntity("challenge", c);
  }, [navigateToEntity]);

  const handlePinClick = React.useCallback((c: SkillData) => {
     if (c.name && createSlug(c.name)) {
       setActiveSkillId(c.name);
     }
     navigateToEntity("challenge", c);
  }, [navigateToEntity, setActiveSkillId]);

  const handleMapBackgroundClick = React.useCallback(() => {
    setSnap((prev) => (prev > DEFAULT_MAP_SHEET_SNAP ? DEFAULT_MAP_SHEET_SNAP : prev));
    setActiveSkillId(null);
  }, [setActiveSkillId]);

  const handleSheetSnapChange = React.useCallback((nextSnap: number) => {
    setSnap(nextSnap);
    if (nextSnap < 0.8) {
      setIsNavCompact(false);
    }
  }, [setIsNavCompact]);

  const renderListContent = (
    currentSnap: number,
    scrollRef: React.RefObject<HTMLDivElement | null>,
    dRef: React.RefObject<ASRDataTableRef | null>,
  ) => {
    const skillCount = validSkillList.length;
    const visibleRealSkillsCount = visibleData.length;
    const isDark = theme === "dark";
    const hasActiveFilter =
      activeRatingRanges.length > 0 ||
      minLvlParam !== null ||
      !!effectiveSearch ||
      !!setterParam ||
      !!countryParam ||
      !!cityParam ||
      (!!pinnedPlayerName && mapFilterMode !== "all");

    const headerMiddleLabel = (
      <div className="flex items-center gap-2 min-w-0">
        <span className="truncate">
          {userLocation && sortMode === "nearest" ? "CHALLENGE • DISTANCE" : "CHALLENGE"}
        </span>
        {hasActiveFilter && (
          <button
            type="button"
            onClick={clearAllFilters}
            className={cn(
              "inline-flex items-center gap-1 min-h-[44px] -my-2.5 px-2.5 rounded-lg text-[10px] font-black uppercase tracking-wider border transition-all active:scale-95 shrink-0 cursor-pointer",
              isDark
                ? "bg-white/10 border-white/20 text-white hover:bg-white/20"
                : "bg-black/10 border-black/20 text-zinc-950 hover:bg-black/20"
            )}
          >
            <X size={11} strokeWidth={2.8} />
            <span>RESET</span>
          </button>
        )}
      </div>
    );

    return (
    <div className="flex flex-col h-full bg-transparent">
      <div className="px-4 pb-1 pt-2 shrink-0 pointer-events-auto flex flex-col gap-2">
        <ASRSearchInput
          value={search}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearch(e.target.value)}
          theme={theme}
          placeholder={`search ${skillCount} challenges...`}
          enableFocusShortcut="slash"
        />

        {/* Active URL Location / Setter / Min-LVL Scope Chips */}
        {(setterParam || countryParam || cityParam || minLvlParam !== null) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {minLvlParam !== null && (
              <button
                type="button"
                onClick={() => clearUrlParam("minLvl")}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3 rounded-full bg-purple-600 text-white text-[11px] font-mono font-black uppercase tracking-wider active:scale-95 transition-transform cursor-pointer"
              >
                <Sliders size={12} />
                <span>LVL {minLvlParam}+</span>
                <X size={12} strokeWidth={2.8} />
              </button>
            )}
            {setterParam && (
              <button
                type="button"
                onClick={() => clearUrlParam("setter")}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3 rounded-full bg-purple-600 text-white text-[11px] font-black uppercase tracking-wider active:scale-95 transition-transform cursor-pointer"
              >
                <User size={12} />
                <span>SETTER: {setterDisplayName}</span>
                <X size={12} strokeWidth={2.8} />
              </button>
            )}
            {countryParam && (
              <button
                type="button"
                onClick={() => clearUrlParam("country")}
                className={cn(
                  "min-h-[44px] inline-flex items-center gap-1.5 px-3 rounded-full border text-[11px] font-black uppercase tracking-wider active:scale-95 transition-transform cursor-pointer",
                  isDark
                    ? "bg-zinc-900 border-purple-500/40 text-purple-300"
                    : "bg-purple-50 border-purple-500/40 text-purple-700",
                )}
              >
                <MapPin size={12} />
                <span>{countryParam.toUpperCase()}</span>
                <X size={12} strokeWidth={2.8} />
              </button>
            )}
            {cityParam && (
              <button
                type="button"
                onClick={() => clearUrlParam("city")}
                className={cn(
                  "min-h-[44px] inline-flex items-center gap-1.5 px-3 rounded-full border text-[11px] font-black uppercase tracking-wider active:scale-95 transition-transform cursor-pointer",
                  isDark
                    ? "bg-zinc-900 border-purple-500/40 text-purple-300"
                    : "bg-purple-50 border-purple-500/40 text-purple-700",
                )}
              >
                <MapPin size={12} />
                <span>{cityParam.toUpperCase()}</span>
                <X size={12} strokeWidth={2.8} />
              </button>
            )}
          </div>
        )}

        {/* Difficulty Level Tier Pills (Multi-Select Capable) */}
        <div className="grid grid-cols-5 gap-1.5 w-full" role="group" aria-label="Filter by challenge level">
          {SKILL_RATING_TIERS.map((tier) => {
            const isActive = activeRatingRanges.some(
              r => r.min <= tier.min && r.max >= tier.max
            );
            const count = viewportTierCounts[tier.id];

            return (
              <button
                key={tier.id}
                type="button"
                aria-pressed={isActive}
                aria-label={`${tier.tierName} Level ${tier.label}`}
                title={`${tier.tierName} (LVL ${tier.label})`}
                onClick={() => setRatingFilter(tier.id)}
                className={cn(
                  "min-h-[44px] flex flex-col items-center justify-center gap-0.5 py-1 px-1 rounded-xl border transition-all active:scale-95 outline-none select-none cursor-pointer",
                  isActive
                    ? isDark
                      ? tier.activePillDarkCls
                      : tier.activePillLightCls
                    : isDark
                      ? "bg-zinc-900/60 border-white/10 text-zinc-300 hover:bg-white/10 hover:border-white/20"
                      : "bg-zinc-100/80 border-black/10 text-zinc-700 hover:bg-black/5 hover:border-black/20",
                  count === 0 && !isActive && "opacity-35"
                )}
              >
                <span className="flex items-center justify-center gap-1 leading-none">
                  <span
                    className={cn(
                      "w-1.5 h-1.5 rounded-full shrink-0",
                      isActive && !isDark ? "bg-white" : tier.dotCls
                    )}
                  />
                  <span className="font-display text-[10px] font-black uppercase tracking-wider leading-none">
                    {tier.tierName}
                  </span>
                </span>
                <span className="text-[10px] sm:text-[11px] font-mono font-bold tracking-tighter leading-none opacity-80 tabular-nums">
                  {tier.label}
                </span>
              </button>
            );
          })}
        </div>

        {/* Unpinned Player Upgrade Radar Activation CTA */}
        {!pinnedPlayerName && (
          <button
            type="button"
            onClick={() => setIsSearchOpen(true)}
            className={cn(
              "w-full min-h-[44px] px-3 py-1.5 rounded-xl border flex items-center justify-between gap-2 text-left transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
              isDark
                ? "bg-zinc-900/70 border-purple-500/25 text-zinc-200 hover:bg-purple-500/12 hover:border-purple-500/45"
                : "bg-purple-50/70 border-purple-500/25 text-zinc-800 hover:bg-purple-100/70",
            )}
          >
            <span className="flex items-center gap-2 min-w-0">
              <Radar size={13} className="text-purple-500 shrink-0" />
              <span className="text-[11px] font-display font-black uppercase tracking-wider truncate">
                PIN YOUR PLAYER · UNLOCK UPGRADE RADAR
              </span>
            </span>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-600 text-white text-[10px] font-display font-black uppercase tracking-wider shrink-0">
              <Pin size={10} className="fill-current" />
              <span>FIND</span>
            </span>
          </button>
        )}

        {/* Pinned Player Identity Strip + Quick Unpin */}
        {pinnedPlayerName && pinnedPlayerObj && (
          <div
            className={cn(
              "w-full rounded-xl border pl-3 pr-1 py-1 flex items-center justify-between gap-2",
              isDark
                ? "bg-purple-500/10 border-purple-500/25 text-zinc-100"
                : "bg-purple-50/90 border-purple-500/25 text-zinc-900",
            )}
          >
            <button
              type="button"
              onClick={() =>
                navigateToEntity("player", pinnedPlayerObj as unknown as Record<string, unknown>)
              }
              className="flex-1 min-w-0 min-h-[44px] -my-1 flex items-center gap-2 text-left group outline-none focus-visible:ring-2 focus-visible:ring-purple-500 rounded-lg cursor-pointer"
            >
              <Pin size={12} className="text-purple-500 fill-purple-500 shrink-0" />
              <span className="text-[11px] font-display font-black uppercase tracking-wider truncate group-hover:text-purple-500 transition-colors">
                {pinnedPlayerName}
              </span>
              <ArrowUpRight size={12} className="opacity-45 group-hover:opacity-100 group-hover:text-purple-500 shrink-0" />
            </button>
            <button
              type="button"
              onClick={() => {
                setPinnedPlayerKey(null);
                handleSetMapFilterMode("all");
              }}
              aria-label={`Unpin ${pinnedPlayerName}`}
              title="Unpin player"
              className={cn(
                "min-w-[44px] min-h-[44px] -my-1 rounded-xl flex items-center justify-center shrink-0 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                isDark
                  ? "text-zinc-400 hover:text-white hover:bg-white/10"
                  : "text-zinc-500 hover:text-zinc-950 hover:bg-black/5",
              )}
            >
              <X size={15} strokeWidth={2.5} />
            </button>
          </div>
        )}

        {/* Pinned Player Qualification Progress Strip (when < 3 unique challenges) */}
        {pinnedPlayerName && remainingToQualify > 0 && (
          <button
            type="button"
            onClick={() => {
              handleSetMapFilterMode("unsent");
              if (currentSnap < 0.5) setSnap(0.5);
            }}
            className={cn(
              "w-full min-h-[44px] px-3 py-2 rounded-xl border flex flex-col gap-1.5 text-left transition-all active:scale-[0.99] outline-none focus-visible:ring-2 focus-visible:ring-purple-500 cursor-pointer",
              isDark
                ? "bg-purple-500/10 border-purple-500/30 hover:bg-purple-500/15"
                : "bg-purple-50 border-purple-500/25 hover:bg-purple-100/70",
            )}
          >
            <div className="w-full flex items-center justify-between gap-2 text-[10px] font-mono tabular-nums font-black uppercase tracking-wider">
              <span className={isDark ? "text-purple-300" : "text-purple-700"}>
                QUALIFY: {pinnedUniqueCount}/3 CHALLENGES
              </span>
              <span className={isDark ? "text-purple-400" : "text-purple-600"}>
                {remainingToQualify} LEFT →
              </span>
            </div>
            <div
              className={cn(
                "w-full h-1.5 rounded-full overflow-hidden",
                isDark ? "bg-white/10" : "bg-black/10",
              )}
            >
              <div
                className="h-full rounded-full bg-purple-500 transition-all duration-500"
                style={{ width: `${Math.min(100, Math.max(8, (pinnedUniqueCount / 3) * 100))}%` }}
              />
            </div>
          </button>
        )}

        {/* Pinned Player Rating Upgrade Radar Filters */}
        {pinnedPlayerName && (
          <div className="flex flex-col gap-1.5 w-full">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 w-full">
              {(
                [
                  { id: "all", label: "ALL" },
                  { id: "unsent", label: "UNSENT" },
                  { id: "upgrades", label: "RAISES RATING" },
                  { id: "sent", label: `SENT (${clearedSet?.size || 0})` },
                ] as const
              ).map((opt) => {
                const active = mapFilterMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleSetMapFilterMode(opt.id)}
                    className={cn(
                      "min-h-[44px] py-1.5 px-2.5 rounded-full border text-[11px] font-black uppercase tracking-wider flex items-center justify-center gap-1 transition-all active:scale-95 outline-none focus-visible:ring-2 focus-visible:ring-purple-500 cursor-pointer",
                      active
                        ? opt.id === "sent"
                          ? "bg-emerald-600 border-emerald-500 text-white shadow-[0_0_12px_rgba(16,185,129,0.35)]"
                          : "bg-purple-600 border-purple-500 text-white shadow-[0_0_12px_rgba(168,85,247,0.35)]"
                        : isDark
                          ? "bg-zinc-900/70 border-white/10 text-zinc-400 hover:text-white"
                          : "bg-zinc-100/80 border-black/10 text-zinc-600 hover:text-black",
                    )}
                  >
                    {opt.id === "upgrades" && <Radar size={11} strokeWidth={2.5} />}
                    <span className="truncate">{opt.label}</span>
                  </button>
                );
              })}
            </div>

            {mapFilterMode === "upgrades" && bestNextUpgrade && (
              <button
                type="button"
                onClick={handleFocusBestUpgrade}
                className={cn(
                  "w-full min-h-[44px] px-3 py-1.5 rounded-xl border flex items-center justify-between gap-2 text-left transition-all active:scale-[0.99] outline-none focus-visible:ring-2 focus-visible:ring-purple-500 cursor-pointer",
                  isDark
                    ? "bg-purple-500/12 border-purple-500/35 text-purple-200 hover:bg-purple-500/20"
                    : "bg-purple-50 border-purple-500/30 text-purple-900 hover:bg-purple-100/80",
                )}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Sparkles size={13} className="text-purple-500 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[10px] font-mono font-black uppercase tracking-widest text-purple-500 leading-none">
                      {userLocation && typeof bestNextUpgrade.distanceKm === "number"
                        ? `BEST NEXT UPGRADE · ${bestNextUpgrade.distanceKm.toFixed(2)} KM`
                        : "BEST NEXT UPGRADE"}
                    </div>
                    <div className="text-xs font-display font-black uppercase truncate mt-0.5">
                      {bestNextUpgrade.name}
                    </div>
                  </div>
                </div>
                <span className="font-mono tabular-nums text-[11px] font-black text-emerald-500 shrink-0">
                  +{(upgradeDeltaMap?.get((bestNextUpgrade.name || "").toUpperCase()) || 0).toFixed(2)}
                </span>
              </button>
            )}
          </div>
        )}

        {/* Local Session Queue Circuit & Live Rating Projection */}
        <SessionQueuePanel
          theme={theme}
          cMet={cMet}
          skillList={validSkillList}
          clearedSet={clearedSet}
          pinnedPlayer={pinnedPlayerObj}
          pinnedScores={pinnedScores}
          divisionLeaderboard={pinnedDivisionLB}
          onSelectChallenge={handleItemClick}
        />

        {/* Viewport Count & Proximity Sort Controls */}
        <div className="flex items-center justify-between px-1">
          <span className="text-[11px] font-black uppercase tracking-widest opacity-55 tabular-nums">
            {visibleRealSkillsCount} IN VIEW
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (!userLocation) {
                  mapRef.current?.locateUser?.();
                } else {
                  setSortMode(sortMode === "nearest" ? "sends_desc" : "nearest");
                }
              }}
              className={cn(
                "min-h-[44px] flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border text-[11px] font-black uppercase tracking-wider transition-all active:scale-95 outline-none cursor-pointer",
                userLocation && sortMode === "nearest"
                  ? "bg-purple-600 border-purple-400 text-white shadow-[0_0_12px_rgba(168,85,247,0.4)]"
                  : isDark
                    ? "bg-zinc-900/80 border-white/10 text-zinc-300 hover:text-white"
                    : "bg-white/90 border-black/10 text-zinc-700 hover:text-black"
              )}
            >
              <Navigation size={12} strokeWidth={2.5} className={cn(userLocation && sortMode === "nearest" ? "fill-current" : "")} />
              <span>{userLocation && sortMode === "nearest" ? "SORT: NEAREST" : "NEAREST"}</span>
            </button>
            {userLocation && sortMode === "nearest" && (
              <button
                type="button"
                onClick={() => setSortMode("sends_desc")}
                className={cn(
                  "min-h-[44px] px-3.5 py-1.5 rounded-full border text-[11px] font-black uppercase tracking-wider transition-all active:scale-95 outline-none cursor-pointer",
                  isDark
                    ? "bg-zinc-900/80 border-white/10 text-zinc-300 hover:text-white"
                    : "bg-white/90 border-black/10 text-zinc-700 hover:text-black"
                )}
              >
                SENDS
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const coords = userLocation
                  ? `${userLocation[0].toFixed(6)}, ${userLocation[1].toFixed(6)}`
                  : mapViewport?.center
                    ? `${mapViewport.center[1].toFixed(6)}, ${mapViewport.center[0].toFixed(6)}`
                    : undefined;
                openSubmitModal({
                  mode: "challenge",
                  coordinates: coords,
                });
              }}
              aria-label="Add a new challenge spot"
              className={cn(
                "min-h-[44px] flex items-center gap-1 px-3.5 py-1.5 rounded-full border text-[11px] font-black uppercase tracking-wider transition-all active:scale-95 outline-none cursor-pointer",
                isDark
                  ? "bg-purple-500/15 border-purple-500/35 text-purple-200 hover:bg-purple-500/25"
                  : "bg-purple-50 border-purple-500/35 text-purple-700 hover:bg-purple-100"
              )}
            >
              <Plus size={12} strokeWidth={2.8} />
              <span>ADD SPOT</span>
            </button>
          </div>
        </div>
      </div>

      <div 
        ref={scrollRef}
        data-sheet-scrollable="true"
        onScroll={(e) => {
          if (window.innerWidth < 768) {
            const target = e.target as HTMLDivElement;
            window.dispatchEvent(new CustomEvent("asr-scroll", { detail: { scrollTop: target.scrollTop } }));
          }
        }}
        className="flex-1 px-0 pb-4 pt-0 overflow-y-auto overscroll-none"
        style={{ touchAction: currentSnap >= 0.45 ? 'pan-y' : 'none' }}
      >
        {!isLoading && visibleRealSkillsCount === 0 && nearestOverallSkill ? (
          <div className="px-4">
            <div
              className={cn(
                "flex flex-col items-center justify-center p-6 mt-2 text-center rounded-[2rem] border animate-in fade-in duration-300",
                isDark
                  ? "bg-zinc-900/50 border-zinc-800"
                  : "bg-white/80 border-slate-200 shadow-sm"
              )}
            >
              <div
                className={cn(
                  "w-12 h-12 rounded-full flex items-center justify-center mb-3",
                  isDark
                    ? "bg-purple-500/15 text-purple-400 border border-purple-500/30"
                    : "bg-purple-50 text-purple-600 border border-purple-200"
                )}
              >
                <Compass size={22} strokeWidth={2} />
              </div>
              <span className="text-[10px] font-black uppercase tracking-[0.2em] text-purple-500 mb-1">
                NO CHALLENGES IN THIS AREA
              </span>
              <h4
                className={cn(
                  "text-sm sm:text-base font-black uppercase tracking-tight mb-1",
                  isDark ? "text-white" : "text-zinc-900"
                )}
              >
                {nearestOverallSkill.flag ? `${nearestOverallSkill.flag} ` : ""}
                {nearestOverallSkill.name}
              </h4>
              <p
                className={cn(
                  "text-xs font-mono font-bold uppercase tracking-widest tabular-nums mb-4",
                  isDark ? "text-zinc-400" : "text-zinc-500"
                )}
              >
                {nearestOverallSkill.distanceKm.toFixed(2)} KM FROM YOUR LOCATION
              </p>
              <div className="flex flex-col sm:flex-row items-center gap-2 w-full max-w-xs">
                <button
                  type="button"
                  onClick={handleJumpToNearest}
                  className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-black uppercase tracking-wider transition-all active:scale-95 shadow-[0_4px_14px_rgba(168,85,247,0.4)] cursor-pointer"
                >
                  SHOW NEAREST CHALLENGE
                </button>
                <button
                  type="button"
                  onClick={() => handleItemClick(nearestOverallSkill)}
                  className={cn(
                    "w-full sm:w-auto min-h-[44px] py-2.5 px-4 rounded-xl border text-xs font-black uppercase tracking-wider transition-all active:scale-95 cursor-pointer shrink-0",
                    isDark
                      ? "bg-zinc-900 border-white/10 text-zinc-200 hover:bg-zinc-800"
                      : "bg-white border-black/10 text-zinc-800 hover:bg-zinc-50"
                  )}
                >
                  INSPECT
                </button>
              </div>
            </div>
          </div>
        ) : visibleData.length === 0 && searchedData.length > 0 && !isLoading ? (
          <div className="px-4">
            <div
              className={cn(
                "flex flex-col items-center justify-center text-center p-6 mt-4 rounded-2xl border gap-3",
                isDark ? "bg-zinc-900/40 border-white/10" : "bg-white/60 border-black/10"
              )}
            >
              <Compass className={cn("w-7 h-7 opacity-50", isDark ? "text-white" : "text-zinc-900")} />
              <div className="flex flex-col gap-1">
                <span className={cn("text-xs font-black uppercase tracking-widest", isDark ? "text-white" : "text-zinc-900")}>
                  NO MATCHING CHALLENGES IN THIS MAP AREA
                </span>
                <span className="text-[11px] font-bold text-zinc-500 uppercase tracking-wider">
                  {searchedData.length} MATCHING CHALLENGES EXIST GLOBALLY
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
                <button
                  type="button"
                  onClick={() => mapRef.current?.fitToChallenges?.()}
                  className={cn(
                    "min-h-[44px] px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider transition-all active:scale-95 cursor-pointer",
                    isDark ? "bg-white text-black hover:bg-zinc-200" : "bg-zinc-900 text-white hover:bg-zinc-800"
                  )}
                >
                  ZOOM TO {searchedData.length} MATCHES
                </button>
                {hasActiveFilter && (
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className={cn(
                      "min-h-[44px] px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider border transition-all active:scale-95 cursor-pointer",
                      isDark ? "border-white/20 text-white hover:bg-white/10" : "border-black/20 text-zinc-900 hover:bg-black/5"
                    )}
                  >
                    CLEAR FILTERS
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : (
          <ErrorBoundary fallbackMessage="Failed to render the data list.">
            <ASRDataTable
              ref={dRef}
              scrollElementRef={scrollRef}
              data={visibleData}
              isLoading={isLoading}
              viewType="hairline"
              isCompact={true}
              onItemClick={handleItemClick}
              middleLabel={headerMiddleLabel}
              columns={columns}
              showVideoColumn={hasVideosInView}
              enableHoverSync={true}
              queuedItemKeys={queuedSet}
              onToggleQueueItem={handleToggleQueueItem}
            />
          </ErrorBoundary>
        )}
      </div>
    </div>
    );
  };

  return (
    <div ref={containerRef} className="relative flex-1 w-full overflow-hidden bg-slate-100 dark:bg-zinc-900">
      {/* Map Layer */}
      <div className="absolute inset-0 z-0">
        <React.Suspense
          fallback={
            <div className="w-full h-full flex items-center justify-center text-sm font-bold tracking-widest text-zinc-500 animate-pulse">
              LOADING ASR MAP...
            </div>
          }
        >
          <ASRMap
            ref={mapRef}
            challenges={searchedData}
            totalSkills={validSkillList.length}
            searchQuery={String(effectiveSearch || "").trim()}
            theme={theme}
            isActive={isActive}
            onSkillClick={handleItemClick}
            onPinClick={handlePinClick}
            onOpenStackedPicker={setStackedChallenges}
            onMapClick={handleMapBackgroundClick}
            onBoundsChange={handleBoundsChange}
            clearedSet={clearedSet}
            upgradeDeltaMap={upgradeDeltaMap}
            isSidebarOpen={isSidebarOpen}
            className="w-full h-full rounded-none border-none"
          />
        </React.Suspense>
      </div>

      <StackedSpotPicker
        challenges={stackedChallenges}
        onSelect={handlePinClick}
        onClose={() => setStackedChallenges([])}
        clearedSet={clearedSet}
        upgradeDeltaMap={upgradeDeltaMap}
        theme={theme}
      />

      {!isMobile ? (
        <>
          {/* Desktop Panel (Crisp Solid-Tinted Sidebar — avoids WebGL backdrop-blur GPU readback) */}
          <div
            className={cn(
              "hidden md:flex flex-col absolute top-4 bottom-4 left-4 z-10 shadow-xl rounded-2xl overflow-hidden border transition-all duration-300 ease-in-out",
              isSidebarOpen ? "w-[400px] lg:w-[450px]" : "w-[0px] opacity-0 -translate-x-full pointer-events-none",
              theme === "dark"
                ? "bg-zinc-950/[0.96] border-white/10"
                : "bg-white/[0.97] border-black/10"
            )}
          >
            <div className="flex-1 overflow-hidden h-full rounded-2xl">
              {renderListContent(1, scrollContainerRefDesktop, listRefDesktop)}
            </div>
          </div>

          {/* Desktop Sidebar Toggle Button */}
          <button
            type="button"
            aria-label={isSidebarOpen ? "Collapse challenge list" : "Expand challenge list"}
            onClick={() => setIsSidebarOpen(!isSidebarOpen)}
            className={cn(
              "hidden md:flex absolute top-6 z-20 items-center justify-center w-11 h-12 rounded-r-xl border border-l-0 shadow-md transition-all duration-300 ease-in-out cursor-pointer",
              isSidebarOpen ? "left-[416px] lg:left-[466px]" : "left-0",
              theme === "dark"
                ? "bg-zinc-900/[0.96] border-white/10 text-white hover:bg-zinc-800"
                : "bg-white/[0.97] border-black/10 text-zinc-900 hover:bg-zinc-100"
            )}
          >
            {isSidebarOpen ? <ChevronLeft size={20} /> : <ChevronRight size={20} />}
          </button>
        </>
      ) : (
        /* Mobile Bottom Sheet */
        <div className="md:hidden pointer-events-none absolute inset-0 z-50">
          <ASRBottomSheet
            snapPoints={MAP_SHEET_SNAP_POINTS}
            initialSnap={DEFAULT_MAP_SHEET_SNAP}
            activeSnap={snap}
            onSnapChange={handleSheetSnapChange}
            resetSignal={snapResetKey}
          >
            <div className="flex-1 overflow-hidden h-full pt-2">
              {renderListContent(snap, scrollContainerRefMobile, listRefMobile)}
            </div>
          </ASRBottomSheet>
        </div>
      )}
    </div>
  );
});
