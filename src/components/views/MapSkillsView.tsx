import React, { useMemo, startTransition, useRef } from "react";
import { useSearchParams, useLocation, useNavigate } from "react-router-dom";
import { ASRDataTable, type ASRDataTableRef } from "../list/ASRDataTable";
import { ErrorBoundary } from "../common/ErrorBoundary";
import { ASRBottomSheet } from "../common/ASRBottomSheet";
import { InspectorSegmentedControl } from "../common/ASRPrimitives";
import { PlayerProfile, SkillData } from "../../types";
import { useDataStore } from "../../store/useDataStore";
import { useAppNavigation, useSkillList, useURLState } from "../../hooks/useDerivedData";
import { useDebounce } from "../../hooks/useDataHooks";
import { fetchPlayerDetail, prefetchChallengeDetail } from "../../hooks/useASRData";
import { useAppStore } from "../../store/useAppStore";
import {
  MAX_SESSION_QUEUE_ITEMS,
  parseShareableCircuitParams,
  useQueueCapToast,
  useSessionQueueStore,
} from "../../store/useSessionQueueStore";
import {
  QUALIFICATION_CHALLENGES_REQUIRED,
  cn,
  SKILL_RATING_TIERS,
  SkillRatingTierId,
  getCombinedFlags,
  getSkillRating,
  getSkillTierConfig,
  parseRatingRangesList,
  toggleRatingTierParam,
  parseSearchQueryWithRating,
  createSlug,
  normalizeForSearch,
  normalizeName,
  computeRatingUpgradeMetrics,
  resolveVideoThumbnailUrl,
  scrollToTopSmooth,
  matchesPlayerIdentity,
} from "../../lib/asr-utils";
import {
  extractPlayerClearedSkills,
  filterChallengesByLocationAndSetter,
} from "../../lib/asr-snapshot";
import { buildStreetViewPanoUrl, computeDistanceKm } from "../../lib/geo-utils";
import {
  ChevronLeft,
  ChevronRight,
  X,
  Compass,
  Navigation,
  Radar,
  MapPin,
  User,
  Sliders,
  Pin,
  ArrowUpRight,
  TrendingUp,
  Plus,
  Bookmark,
  Play,
  Eye,
  ArrowRight,
  List,
} from "lucide-react";
import { ASRSearchInput } from "../common/ASRSearchInput";
import { StackedSpotPicker } from "./map/StackedSpotPicker";
import {
  SessionCircuitDrawer,
  SessionQueuePanel,
} from "./map/SessionQueuePanel";
import {
  formatObstacleMicroSpecs,
  parseObstacleElevationMeters,
  parseObstacleLengthMeters,
} from "./map/map-utils";
import type { ASRMapHandle } from "../ASRMap";

const ASRMap = React.lazy(() => import("../ASRMap").then((m) => ({ default: m.ASRMap })));

const DEFAULT_MAP_SHEET_SNAP = 0.32;
const MAP_SHEET_SNAP_POINTS = [0, 0.32, 0.52, 0.88];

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
  const { isAllTimeContext, eventType, activeSeasonLabel } = useURLState();
  const skillList = useSkillList();
  const isMobile = useIsMobileViewport();
  const setIsSearchOpen = useAppStore((s) => s.setIsSearchOpen);
  const openVideo = useAppStore((s) => s.openVideo);
  const queuedNames = useSessionQueueStore((s) => s.queuedNames);
  const circuitOnlyFilter = useSessionQueueStore((s) => s.circuitOnlyFilter);
  const setCircuitOnlyFilter = useSessionQueueStore((s) => s.setCircuitOnlyFilter);
  const toggleQueueChallenge = useSessionQueueStore((s) => s.toggleChallenge);
  const loadCircuit = useSessionQueueStore((s) => s.loadCircuit);
  const isQueueCapToastVisible = useQueueCapToast();
  const queuedSet = useMemo(() => new Set(queuedNames), [queuedNames]);
  const handleToggleQueueItem = React.useCallback(
    (c: SkillData) => {
      if (c?.name) toggleQueueChallenge(c.name);
    },
    [toggleQueueChallenge],
  );

  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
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
  const rawCircuitView = activeSearchParams.get("circuitView");
  const circuitParamKey = useMemo(() => {
    const c = activeSearchParams.get("circuit") || "";
    const s = activeSearchParams.get("session") || "";
    const t = activeSearchParams.get("title") || "";
    return c || s ? `${c}|${s}|${t}` : "";
  }, [activeSearchParams]);
  const hydratedSessionRef = useRef<string>("");
  const pushedCircuitHistoryRef = useRef(false);

  const [isSidebarOpen, setIsSidebarOpen] = React.useState(true);
  const isCircuitDrawerOpen = rawCircuitView === "1" && queuedNames.length > 0;
  const prevCircuitDrawerOpenRef = useRef(isCircuitDrawerOpen);
  const [mobileFiltersOpen, setMobileFiltersOpen] = React.useState<boolean>(
    () => ratingParam !== "all",
  );
  const [selectedPinChallenge, setSelectedPinChallenge] =
    React.useState<SkillData | null>(null);
  const [confirmUnpin, setConfirmUnpin] = React.useState(false);
  const unpinTimerRef = useRef<number | null>(null);
  const pendingNearestSortRef = useRef(false);

  const handleCloseCircuitDrawer = React.useCallback(() => {
    if (circuitOnlyFilter) {
      setCircuitOnlyFilter(false);
    }
    const currentHasCircuitView =
      new URLSearchParams(location.search).get("circuitView") === "1";
    if (
      pushedCircuitHistoryRef.current &&
      location.pathname === "/challenges" &&
      currentHasCircuitView
    ) {
      pushedCircuitHistoryRef.current = false;
      navigate(-1);
      return;
    }
    pushedCircuitHistoryRef.current = false;
    if (currentHasCircuitView || rawCircuitView === "1") {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete("circuitView");
          return next;
        },
        { replace: true, state: location.state },
      );
    }
  }, [
    circuitOnlyFilter,
    setCircuitOnlyFilter,
    location.pathname,
    location.search,
    location.state,
    navigate,
    rawCircuitView,
    setSearchParams,
  ]);

  React.useEffect(() => {
    const wasOpen = prevCircuitDrawerOpenRef.current;
    prevCircuitDrawerOpenRef.current = isCircuitDrawerOpen;
    if (wasOpen && !isCircuitDrawerOpen) {
      pushedCircuitHistoryRef.current = false;
      if (circuitOnlyFilter) {
        setCircuitOnlyFilter(false);
      }
    }
  }, [isCircuitDrawerOpen, circuitOnlyFilter, setCircuitOnlyFilter]);

  React.useEffect(() => {
    if (!isActive) return;
    if (queuedNames.length === 0 && rawCircuitView === "1") {
      handleCloseCircuitDrawer();
    }
  }, [isActive, queuedNames.length, rawCircuitView, handleCloseCircuitDrawer]);

  const listRefDesktop = useRef<ASRDataTableRef | null>(null);
  const listRefMobile = useRef<ASRDataTableRef | null>(null);
  const scrollContainerRefDesktop = React.useRef<HTMLDivElement>(null);
  const scrollContainerRefMobile = React.useRef<HTMLDivElement>(null);
  const savedScrollTopDesktopRef = React.useRef<number>(0);
  const savedScrollTopMobileRef = React.useRef<number>(0);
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

  React.useEffect(() => {
    return () => {
      if (unpinTimerRef.current !== null) {
        window.clearTimeout(unpinTimerRef.current);
      }
    };
  }, []);

  React.useEffect(() => {
    setConfirmUnpin(false);
  }, [pinnedPlayerKey]);

  // Preserve desktop & mobile list scrollTop across tab switches and SessionCircuitDrawer toggles
  React.useLayoutEffect(() => {
    if (!isActive || isCircuitDrawerOpen) return;
    if (
      scrollContainerRefDesktop.current &&
      savedScrollTopDesktopRef.current > 0
    ) {
      scrollContainerRefDesktop.current.scrollTop =
        savedScrollTopDesktopRef.current;
    }
    if (
      scrollContainerRefMobile.current &&
      savedScrollTopMobileRef.current > 0
    ) {
      scrollContainerRefMobile.current.scrollTop =
        savedScrollTopMobileRef.current;
    }
  }, [isActive, isCircuitDrawerOpen]);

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

  const handleDivisionChange = React.useCallback(
    (nextDiv: "all-time" | "2026") => {
      startTransition(() => {
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            next.delete("mode");
            if (nextDiv === "2026") {
              next.set("eventType", "2026");
            } else {
              next.delete("eventType");
            }
            return next;
          },
          { replace: true, state: location.state },
        );
      });
    },
    [setSearchParams, location.state],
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
  const [failedPinPosterUrl, setFailedPinPosterUrl] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!isActive) {
      setStackedChallenges((prev) => (prev.length > 0 ? [] : prev));
      setSelectedPinChallenge(null);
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
      remainingToQualify: Math.max(0, QUALIFICATION_CHALLENGES_REQUIRED - uniqueCount),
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

  // Hydrate shareable /challenges?circuit=slug1,slug2&title=... (and legacy ?session=) links into Session Circuit
  React.useEffect(() => {
    if (!isActive || !circuitParamKey || validSkillList.length === 0) return;
    if (hydratedSessionRef.current === circuitParamKey) return;
    hydratedSessionRef.current = circuitParamKey;

    const parsedCircuit = parseShareableCircuitParams(activeSearchParams);
    if (!parsedCircuit || parsedCircuit.tokens.length === 0) return;

    const bySlug = new Map<string, string>();
    const byNorm = new Map<string, string>();
    for (const item of validSkillList) {
      if (!item?.name) continue;
      const upper = item.name.toUpperCase();
      const slug = createSlug(upper);
      const norm = normalizeName(upper);
      if (slug) bySlug.set(slug, upper);
      if (norm) byNorm.set(norm, upper);
    }

    const matched: string[] = [];
    for (const raw of parsedCircuit.tokens) {
      const slug = createSlug(raw);
      const norm = normalizeName(raw);
      const hit = (slug && bySlug.get(slug)) || (norm && byNorm.get(norm));
      if (hit) matched.push(hit);
    }

    if (matched.length > 0) {
      loadCircuit(matched, parsedCircuit.title);
      if (parsedCircuit.isExplicitCircuit) {
        setCircuitOnlyFilter(true);
      }
      if (isMobile) {
        setSelectedPinChallenge(null);
        setSnap((prev) => (prev < 0.88 ? 0.88 : prev));
      } else {
        setIsSidebarOpen(true);
      }
    }

    const baseParams = new URLSearchParams(activeSearchParams);
    baseParams.delete("circuit");
    baseParams.delete("session");
    baseParams.delete("title");
    baseParams.delete("circuitView");
    const baseQs = baseParams.toString();

    startTransition(() => {
      // Replace raw ?circuit=... link with clean /challenges base entry first,
      // then push ?circuitView=1 so Browser Back / swipe-back returns to All Challenges
      navigate(`${location.pathname}${baseQs ? `?${baseQs}` : ""}`, {
        replace: true,
        state: location.state,
      });
      if (matched.length > 0) {
        const drawerParams = new URLSearchParams(baseParams);
        drawerParams.set("circuitView", "1");
        pushedCircuitHistoryRef.current = true;
        window.setTimeout(() => {
          navigate(`${location.pathname}?${drawerParams.toString()}`, {
            replace: false,
            state: location.state,
          });
        }, 0);
      }
    });
  }, [
    isActive,
    isMobile,
    circuitParamKey,
    activeSearchParams,
    validSkillList,
    loadCircuit,
    setCircuitOnlyFilter,
    navigate,
    location.pathname,
    location.state,
  ]);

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
    if (val && typeof window !== "undefined" && window.innerWidth < 768) {
      setSelectedPinChallenge(null);
      setSnap(prevSnap => (prevSnap < 0.52 ? 0.52 : prevSnap));
    }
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
      setSelectedPinChallenge(null);
      setSnap(prevSnap => (prevSnap < 0.52 ? 0.52 : prevSnap));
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
      setSelectedPinChallenge(null);
      setSnap(prevSnap => (prevSnap < 0.52 ? 0.52 : prevSnap));
    }
    savedScrollTopDesktopRef.current = 0;
    savedScrollTopMobileRef.current = 0;
    if (scrollContainerRefDesktop.current) {
      scrollToTopSmooth(scrollContainerRefDesktop.current);
    }
    if (scrollContainerRefMobile.current) {
      scrollToTopSmooth(scrollContainerRefMobile.current);
    }
  }, [setSearchParams, location.state, setSkillSortMode]);

  // Automatically activate "nearest" sort once GPS coordinates arrive from a 1-tap request
  React.useEffect(() => {
    if (userLocation && pendingNearestSortRef.current) {
      pendingNearestSortRef.current = false;
      setSortMode("nearest");
    }
  }, [userLocation, setSortMode]);

  const handleRequestNearestGps = React.useCallback(() => {
    pendingNearestSortRef.current = true;
    mapRef.current?.locateUser?.();
  }, []);

  const handleLvlHeaderClick = React.useCallback(() => {
    setSortMode(sortMode === "easiest" ? "hardest" : "easiest");
  }, [sortMode, setSortMode]);

  const handleSendsHeaderClick = React.useCallback(() => {
    setSortMode(sortMode === "sends_desc" ? "sends_asc" : "sends_desc");
  }, [sortMode, setSortMode]);

  const clearAllFilters = React.useCallback(() => {
    setActiveSkillId(null);
    setSelectedPinChallenge(null);
    setMapFilterMode("all");
    setCircuitOnlyFilter(false);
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
  }, [setActiveSkillId, setMapFilterMode, setCircuitOnlyFilter, setSearchParams, location.state, searchKey]);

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
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      setSkillSortMode("runs");
      setMapFilterMode("all");
      setCircuitOnlyFilter(false);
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
      setSelectedPinChallenge(null);
      setIsNavCompact(false);
      setSnap(DEFAULT_MAP_SHEET_SNAP);
      setSnapResetKey((k) => k + 1);
      if (mapRef.current?.resetView) {
        mapRef.current.resetView();
      }
      savedScrollTopDesktopRef.current = 0;
      savedScrollTopMobileRef.current = 0;
      if (scrollContainerRefDesktop.current) {
        scrollToTopSmooth(scrollContainerRefDesktop.current);
      }
      if (scrollContainerRefMobile.current) {
        scrollToTopSmooth(scrollContainerRefMobile.current);
      }
    }
  }, [mapResetTrigger, setActiveSkillId, setIsNavCompact, setSearchParams, location.state, searchKey, setSkillSortMode, setMapFilterMode, setCircuitOnlyFilter]);

  const debouncedSearch = useDebounce(search, 300);
  const effectiveSearch = search === "" ? "" : debouncedSearch;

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

  const urlScopedData = useMemo(
    () =>
      filterChallengesByLocationAndSetter(skillsWithDistance, {
        setter: setterParam || null,
        country: countryParam || null,
        city: cityParam || null,
      }),
    [skillsWithDistance, setterParam, countryParam, cityParam],
  );

  const textFilteredData = useMemo(() => {
    const term = normalizeForSearch(textQuery);
    if (!term) return urlScopedData;
    const searchTerms = term.split(/[\s,]+/).filter(Boolean);
    return urlScopedData.filter((item: SkillData) => {
      const key = item?.searchKey || "";
      return searchTerms.every((t: string) => key.includes(t));
    });
  }, [textQuery, urlScopedData]);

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
    if (circuitOnlyFilter && queuedSet.size > 0) {
      base = base.filter((item: SkillData) => {
        if (!item || item.isDivider) return false;
        return queuedSet.has((item.name || "").toUpperCase());
      });
    }
    return base;
  }, [textFilteredData, minLvlParam, activeRatingRanges, pinnedPlayerName, mapFilterMode, clearedSet, upgradeDeltaMap, circuitOnlyFilter, queuedSet]);

  const nearestOverallSkill = useMemo(() => {
    if (!userLocation) return null;
    const hasFilterQuery = Boolean(
      String(effectiveSearch || "").trim() ||
      activeRatingRanges.length > 0 ||
      minLvlParam !== null ||
      setterParam ||
      countryParam ||
      cityParam ||
      (circuitOnlyFilter && queuedSet.size > 0) ||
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
    circuitOnlyFilter,
    queuedSet.size,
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
        setSnap(DEFAULT_MAP_SHEET_SNAP);
        setActiveSkillId(activeSkills[0].name || null);
        if (isMobile) {
          setSelectedPinChallenge(activeSkills[0]);
        }
      } else if (lastAutoOpenedQueryRef.current) {
        lastAutoOpenedQueryRef.current = "";
        setActiveSkillId(null);
      }
    } else if (!textQuery && lastAutoOpenedQueryRef.current) {
      lastAutoOpenedQueryRef.current = "";
      setActiveSkillId(null);
    }
  }, [isActive, isMobile, textQuery, searchedData, setActiveSkillId, setSnap]);

  React.useEffect(() => {
    if (!isActive) {
      setActiveSkillId(null);
    }
    return () => {
      setActiveSkillId(null);
    };
  }, [isActive, setActiveSkillId]);

  const lastFittedUrlScopeRef = useRef("");
  React.useEffect(() => {
    if (!isActive) return;
    const circuitScope = circuitOnlyFilter && queuedNames.length > 0 ? `circuit:${queuedNames.join(",")}` : "";
    const scopeKey = `${setterParam}|${countryParam}|${cityParam}|${circuitScope}`;
    if (!setterParam && !countryParam && !cityParam && !circuitScope) {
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
  }, [isActive, setterParam, countryParam, cityParam, circuitOnlyFilter, queuedNames, isMapReady, searchedData.length]);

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
        return da - db || String(a.name || "").localeCompare(String(b.name || ""));
      });
    } else if (sortMode === "sends_asc") {
      sorted.sort((a: SkillData, b: SkillData) => {
        const sendsA = Number(a[runKey] || 0);
        const sendsB = Number(b[runKey] || 0);
        if (sendsA !== sendsB) return sendsA - sendsB;
        const rA = Math.round(getSkillRating(a));
        const rB = Math.round(getSkillRating(b));
        return rA - rB || String(a.name || "").localeCompare(String(b.name || ""));
      });
    } else if (sortMode === "easiest" || sortMode === "hardest") {
      sorted.sort((a: SkillData, b: SkillData) => {
        const rA = Math.round(getSkillRating(a));
        const rB = Math.round(getSkillRating(b));
        if (rA <= 0 && rB > 0) return 1;
        if (rB <= 0 && rA > 0) return -1;
        if (rA !== rB) {
          return sortMode === "easiest" ? rA - rB : rB - rA;
        }
        const sendsA = Number(a[runKey] || 0);
        const sendsB = Number(b[runKey] || 0);
        return sendsB - sendsA || String(a.name || "").localeCompare(String(b.name || ""));
      });
    } else {
      // sends_desc: explicitly sort by active division runKey (totalAllTimeRuns vs season26Runs)
      sorted.sort((a: SkillData, b: SkillData) => {
        const sendsA = Number(a[runKey] || 0);
        const sendsB = Number(b[runKey] || 0);
        if (sendsB !== sendsA) return sendsB - sendsA;
        const rA = Math.round(getSkillRating(a));
        const rB = Math.round(getSkillRating(b));
        return rB - rA || String(a.name || "").localeCompare(String(b.name || ""));
      });
    }

    const isSamePrimaryMetric = (prev: SkillData, curr: SkillData): boolean => {
      if (userLocation && sortMode === "nearest") {
        const dPrev = typeof prev.distanceKm === "number" ? prev.distanceKm : Infinity;
        const dCurr = typeof curr.distanceKm === "number" ? curr.distanceKm : Infinity;
        return Math.abs(dPrev - dCurr) < 1e-4;
      }
      if (sortMode === "easiest" || sortMode === "hardest") {
        return Math.round(getSkillRating(prev)) === Math.round(getSkillRating(curr));
      }
      return Number(prev[runKey] || 0) === Number(curr[runKey] || 0);
    };

    let activeRank = 1;
    return sorted.map((item: SkillData, idx: number) => {
      if (idx > 0 && !isSamePrimaryMetric(sorted[idx - 1], item)) {
        activeRank = idx + 1;
      }
      return item.currentRank === activeRank ? item : { ...item, currentRank: activeRank };
    });
  }, [searchedData, visibleBounds, isWithinBounds, sortMode, runKey, userLocation]);

  const handleJumpToNearest = React.useCallback(() => {
    if (!nearestOverallSkill) return;
    if (debouncedSearch || activeRatingRanges.length > 0 || minLvlParam !== null) {
      clearAllFilters();
    }
    setActiveSkillId(nearestOverallSkill.name || null);
    setSnap(DEFAULT_MAP_SHEET_SNAP);
    if (isMobile) {
      setSelectedPinChallenge(nearestOverallSkill);
    }
    if (nearestOverallSkill.parsedCoords && mapRef.current?.frameSkillAndUser) {
      mapRef.current.frameSkillAndUser(nearestOverallSkill.parsedCoords);
    }
  }, [nearestOverallSkill, isMobile, debouncedSearch, activeRatingRanges.length, minLvlParam, clearAllFilters, setActiveSkillId]);

  const hasVideosInView = useMemo(
    () => visibleData.some((c: SkillData) => !!(c?.videoUrl || c?.demoVideo)),
    [visibleData]
  );

  const handleItemClick = React.useCallback((c: SkillData) => {
    setSelectedPinChallenge(null);
    navigateToEntity("challenge", c);
  }, [navigateToEntity]);

  const handlePinClick = React.useCallback((c: SkillData) => {
    if (c.name && createSlug(c.name)) {
      setActiveSkillId(c.name);
      prefetchChallengeDetail(c.name);
    }
    setStackedChallenges([]);
    if (isMobile) {
      setSelectedPinChallenge(c);
      setSnap((prev) => (prev > DEFAULT_MAP_SHEET_SNAP ? DEFAULT_MAP_SHEET_SNAP : prev));
    } else {
      navigateToEntity("challenge", c);
    }
  }, [isMobile, navigateToEntity, setActiveSkillId]);

  const handleMapBackgroundClick = React.useCallback(() => {
    setSelectedPinChallenge(null);
    setSnap((prev) => (prev > DEFAULT_MAP_SHEET_SNAP ? DEFAULT_MAP_SHEET_SNAP : prev));
    setActiveSkillId(null);
  }, [setActiveSkillId]);

  const handleSheetSnapChange = React.useCallback((nextSnap: number) => {
    setSnap(nextSnap);
    if (nextSnap > 0.56) {
      setSelectedPinChallenge(null);
    }
    if (nextSnap < 0.8) {
      setIsNavCompact(false);
    }
  }, [setIsNavCompact]);

  const handleUnpinButtonClick = React.useCallback(() => {
    if (!confirmUnpin) {
      setConfirmUnpin(true);
      if (unpinTimerRef.current !== null) {
        window.clearTimeout(unpinTimerRef.current);
      }
      unpinTimerRef.current = window.setTimeout(() => {
        setConfirmUnpin(false);
      }, 2500);
      return;
    }
    if (unpinTimerRef.current !== null) {
      window.clearTimeout(unpinTimerRef.current);
    }
    setConfirmUnpin(false);
    setPinnedPlayerKey(null);
    handleSetMapFilterMode("all");
  }, [confirmUnpin, setPinnedPlayerKey, handleSetMapFilterMode]);

  const renderTierFilterGrid = (isDark: boolean, className?: string) => (
    <div
      className={cn("grid grid-cols-5 gap-1.5 w-full", className)}
      role="group"
      aria-label="Filter by challenge level"
    >
      {SKILL_RATING_TIERS.map((tier) => {
        const isActiveTier = activeRatingRanges.some(
          (r) => r.min <= tier.min && r.max >= tier.max,
        );
        const count = viewportTierCounts[tier.id];

        return (
          <button
            key={tier.id}
            type="button"
            aria-pressed={isActiveTier}
            aria-label={`${tier.tierName} Level ${tier.label}`}
            title={`${tier.tierName} (LVL ${tier.label})`}
            onClick={() => setRatingFilter(tier.id)}
            className={cn(
              "min-h-[44px] flex flex-col items-center justify-center gap-0.5 py-1 px-1 rounded-xl border transition-all active:scale-95 outline-none select-none cursor-pointer",
              isActiveTier
                ? isDark
                  ? tier.activePillDarkCls
                  : tier.activePillLightCls
                : isDark
                  ? "bg-zinc-900/60 border-white/10 text-zinc-300 hover:bg-white/10 hover:border-white/20"
                  : "bg-zinc-100/80 border-black/10 text-zinc-700 hover:bg-black/5 hover:border-black/20",
              count === 0 && !isActiveTier && "opacity-35",
            )}
          >
            <span className="flex items-center justify-center gap-1 leading-none">
              <span
                className={cn(
                  "w-1.5 h-1.5 rounded-full shrink-0",
                  isActiveTier && !isDark ? "bg-white" : tier.dotCls,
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
  );

  const renderListContent = (
    currentSnap: number,
    scrollRef: React.RefObject<HTMLDivElement | null>,
    dRef: React.RefObject<ASRDataTableRef | null>,
  ) => {
    const visibleRealSkillsCount = visibleData.length;
    const isDark = theme === "dark";
    const hasActiveFilter =
      activeRatingRanges.length > 0 ||
      minLvlParam !== null ||
      !!effectiveSearch ||
      !!setterParam ||
      !!countryParam ||
      !!cityParam ||
      (circuitOnlyFilter && queuedSet.size > 0) ||
      (!!pinnedPlayerName && mapFilterMode !== "all");

    const activeTierFilterCount =
      activeRatingRanges.length + (minLvlParam !== null ? 1 : 0);

    const headerMiddleLabel =
      userLocation && sortMode === "nearest" ? "CHALLENGE · DISTANCE" : "CHALLENGE";

    const handleOpenCircuitDrawer = () => {
      if (rawCircuitView !== "1") {
        pushedCircuitHistoryRef.current = true;
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            next.set("circuitView", "1");
            return next;
          },
          { replace: false, state: location.state },
        );
      }
      if (isMobile) {
        setSelectedPinChallenge(null);
        setSnap((prev) => (prev < 0.88 ? 0.88 : prev));
      }
    };

    const showCircuitDrawer = isCircuitDrawerOpen && queuedNames.length > 0;

    return (
      <div className="flex flex-col h-full bg-transparent">
        {showCircuitDrawer && (
          <SessionCircuitDrawer
            theme={theme}
            cMet={cMet}
            skillList={validSkillList}
            clearedSet={clearedSet}
            pinnedPlayer={pinnedPlayerObj}
            pinnedScores={pinnedScores}
            divisionLeaderboard={pinnedDivisionLB}
            currentSnap={currentSnap}
            onSelectChallenge={handleItemClick}
            onClose={handleCloseCircuitDrawer}
          />
        )}

        <div
          aria-hidden={showCircuitDrawer || undefined}
          className={cn(
            "flex flex-col h-full bg-transparent",
            showCircuitDrawer && "hidden",
          )}
        >
      {/* Pinned Top Search Row */}
      <div className="px-4 pt-2 pb-1.5 shrink-0 pointer-events-auto">
        <div className="flex items-center gap-2">
          <div className="flex-1 min-w-0">
            <ASRSearchInput
              value={search}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearch(e.target.value)}
              theme={theme}
              placeholder="search challenges, cities..."
              enableFocusShortcut="slash"
            />
          </div>

          {/* Mobile collapsible LVL filter toggle (desktop keeps all 5 LVL tier chips directly visible) */}
          <button
            type="button"
            onClick={() => setMobileFiltersOpen((o) => !o)}
            aria-expanded={mobileFiltersOpen}
            aria-label="Toggle level filters"
            className={cn(
              "md:hidden min-h-[44px] px-3 rounded-xl border inline-flex items-center gap-1.5 text-[11px] font-display font-black uppercase tracking-wider shrink-0 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap",
              mobileFiltersOpen || activeTierFilterCount > 0
                ? "bg-blue-600 border-blue-500 text-white"
                : isDark
                  ? "bg-zinc-900/80 border-white/10 text-zinc-300"
                  : "bg-zinc-100/90 border-black/10 text-zinc-700",
            )}
          >
            <Sliders size={13} strokeWidth={2.5} />
            <span>
              {activeTierFilterCount > 0
                ? `FILTERS (${activeTierFilterCount})`
                : "FILTERS"}
            </span>
          </button>
        </div>
      </div>

      {/* Filters, Upgrade Radar & Compact 1-Card Session Circuit Summary */}
      <div
        data-sheet-scrollable={currentSnap >= 0.45 ? "true" : undefined}
        style={{ touchAction: currentSnap >= 0.45 ? "pan-y" : "none" }}
        className={cn(
          "px-4 pb-1.5 shrink-0 pointer-events-auto flex flex-col gap-2",
          currentSnap >= 0.45
            ? "max-h-[48%] overflow-y-auto overscroll-contain"
            : "overflow-hidden",
        )}
      >
        {/* Active URL Location / Setter / Min-LVL / Circuit-Only Scope Chips */}
        {(setterParam ||
          countryParam ||
          cityParam ||
          minLvlParam !== null ||
          (circuitOnlyFilter && queuedSet.size > 0)) && (
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {circuitOnlyFilter && queuedSet.size > 0 && (
              <button
                type="button"
                onClick={() => setCircuitOnlyFilter(false)}
                aria-label={`Disable circuit only filter (${queuedSet.size} challenges)`}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3 rounded-full bg-blue-600 text-white text-[11px] font-mono font-black uppercase tracking-wider active:scale-95 transition-transform cursor-pointer"
              >
                <Bookmark size={12} className="fill-current" />
                <span>CIRCUIT ONLY ({queuedSet.size})</span>
                <X size={12} strokeWidth={2.5} />
              </button>
            )}
            {minLvlParam !== null && (
              <button
                type="button"
                onClick={() => clearUrlParam("minLvl")}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3 rounded-full bg-blue-600 text-white text-[11px] font-mono font-black uppercase tracking-wider active:scale-95 transition-transform cursor-pointer"
              >
                <Sliders size={12} />
                <span>LVL {minLvlParam}+</span>
                <X size={12} strokeWidth={2.5} />
              </button>
            )}
            {setterParam && (
              <button
                type="button"
                onClick={() => clearUrlParam("setter")}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3 rounded-full bg-blue-600 text-white text-[11px] font-black uppercase tracking-wider active:scale-95 transition-transform cursor-pointer"
              >
                <User size={12} />
                <span>SETTER: {setterDisplayName}</span>
                <X size={12} strokeWidth={2.5} />
              </button>
            )}
            {countryParam && (
              <button
                type="button"
                onClick={() => clearUrlParam("country")}
                className={cn(
                  "min-h-[44px] inline-flex items-center gap-1.5 px-3 rounded-full border text-[11px] font-black uppercase tracking-wider active:scale-95 transition-transform cursor-pointer",
                  isDark
                    ? "bg-zinc-900 border-blue-500/40 text-blue-300"
                    : "bg-blue-50 border-blue-500/40 text-blue-700",
                )}
              >
                <MapPin size={12} />
                <span>{countryParam.toUpperCase()}</span>
                <X size={12} strokeWidth={2.5} />
              </button>
            )}
            {cityParam && (
              <button
                type="button"
                onClick={() => clearUrlParam("city")}
                className={cn(
                  "min-h-[44px] inline-flex items-center gap-1.5 px-3 rounded-full border text-[11px] font-black uppercase tracking-wider active:scale-95 transition-transform cursor-pointer",
                  isDark
                    ? "bg-zinc-900 border-blue-500/40 text-blue-300"
                    : "bg-blue-50 border-blue-500/40 text-blue-700",
                )}
              >
                <MapPin size={12} />
                <span>{cityParam.toUpperCase()}</span>
                <X size={12} strokeWidth={2.5} />
              </button>
            )}
          </div>
        )}

        {/* Desktop: Always show 5 LVL Tier Chips directly. Mobile: Collapsible behind [ FILTERS ] */}
        {renderTierFilterGrid(isDark, "hidden md:grid shrink-0")}
        {mobileFiltersOpen && renderTierFilterGrid(isDark, "grid md:hidden shrink-0")}

        {/* Unpinned Player Upgrade Radar Activation CTA (auto-hidden on mobile when an active Circuit bar is visible) */}
        {!pinnedPlayerName && (
          <button
            type="button"
            onClick={() => setIsSearchOpen(true)}
            className={cn(
              "w-full shrink-0 min-h-[44px] px-3 py-1.5 rounded-xl border items-center justify-between gap-2 text-left transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
              queuedSet.size > 0 ? "hidden md:flex" : "flex",
              isDark
                ? "bg-zinc-900/70 border-white/10 text-zinc-300 hover:bg-white/[0.06]"
                : "bg-zinc-100/80 border-black/10 text-zinc-800 hover:bg-zinc-200/70",
            )}
          >
            <span className="flex items-center gap-2 min-w-0">
              <Radar size={13} className="text-blue-500 shrink-0" />
              <span className="text-[11px] font-display font-black uppercase tracking-wider truncate">
                PIN YOUR PLAYER · UNLOCK UPGRADE RADAR
              </span>
            </span>
            <span className="inline-flex items-center gap-0.5 text-[10px] font-mono font-black uppercase tracking-wider text-blue-500 shrink-0 whitespace-nowrap">
              <Pin size={10} className="fill-current" />
              <span>PIN</span>
            </span>
          </button>
        )}

        {/* Pinned Player Identity Strip + Folded Qualification Progress + 2-Tap Unpin Guard */}
        {pinnedPlayerName && pinnedPlayerObj && (
          <div
            className={cn(
              "w-full shrink-0 rounded-xl border overflow-hidden",
              isDark
                ? "bg-blue-500/10 border-blue-500/25 text-zinc-100"
                : "bg-blue-50/90 border-blue-500/25 text-zinc-900",
            )}
          >
            <div className="pl-3 pr-1 py-1 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() =>
                  navigateToEntity("player", pinnedPlayerObj as unknown as Record<string, unknown>)
                }
                className="flex-1 min-w-0 min-h-[44px] -my-1 flex items-center gap-1.5 text-left group outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-lg cursor-pointer"
              >
                <Pin size={12} className="text-blue-500 fill-blue-500 shrink-0" />
                <span className="text-[11px] font-display font-black uppercase tracking-wider truncate group-hover:text-blue-500 transition-colors">
                  {pinnedPlayerName}
                </span>
                {remainingToQualify > 0 && (
                  <span className="text-[10px] font-mono font-black tabular-nums uppercase tracking-wider text-blue-500 shrink-0">
                    · QUALIFY {pinnedUniqueCount}/{QUALIFICATION_CHALLENGES_REQUIRED}
                  </span>
                )}
                <ArrowUpRight size={12} className="opacity-45 group-hover:opacity-100 group-hover:text-blue-500 shrink-0" />
              </button>
              <button
                type="button"
                onClick={handleUnpinButtonClick}
                aria-label={
                  confirmUnpin
                    ? `Confirm unpin ${pinnedPlayerName}`
                    : `Unpin ${pinnedPlayerName}`
                }
                title={confirmUnpin ? "Tap again to unpin" : "Unpin player"}
                className={cn(
                  "min-h-[44px] -my-1 rounded-xl flex items-center justify-center shrink-0 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer",
                  confirmUnpin
                    ? "px-2.5 bg-rose-600 text-white text-[10px] font-display font-black uppercase tracking-wider"
                    : cn(
                        "min-w-[44px]",
                        isDark
                          ? "text-zinc-400 hover:text-white hover:bg-white/10"
                          : "text-zinc-500 hover:text-zinc-950 hover:bg-black/5",
                      ),
                )}
              >
                {confirmUnpin ? "UNPIN?" : <X size={15} strokeWidth={2.5} />}
              </button>
            </div>
            {remainingToQualify > 0 && (
              <div
                className={cn(
                  "w-full h-1",
                  isDark ? "bg-white/10" : "bg-black/10",
                )}
              >
                <div
                  className="h-full bg-blue-500 transition-all duration-300"
                  style={{
                    width: `${Math.min(100, Math.max(10, (pinnedUniqueCount / QUALIFICATION_CHALLENGES_REQUIRED) * 100))}%`,
                  }}
                />
              </div>
            )}
          </div>
        )}

        {/* Pinned Player Rating Upgrade Radar Filters */}
        {pinnedPlayerName && (
          <div className="flex flex-col gap-1.5 w-full shrink-0">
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
                      "min-h-[44px] py-1.5 px-2.5 rounded-full border text-[11px] font-black uppercase tracking-wider flex items-center justify-center gap-1 transition-all active:scale-95 outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer whitespace-nowrap",
                      active
                        ? opt.id === "sent"
                          ? "bg-emerald-600 border-emerald-500 text-white shadow-[0_0_12px_rgba(16,185,129,0.35)]"
                          : "bg-blue-600 border-blue-500 text-white shadow-[0_0_12px_rgba(59,130,246,0.35)]"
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
                  "w-full min-h-[44px] px-3 py-1.5 rounded-xl border flex items-center justify-between gap-2 text-left transition-all active:scale-[0.99] outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer",
                  isDark
                    ? "bg-blue-500/12 border-blue-500/35 text-blue-200 hover:bg-blue-500/20"
                    : "bg-blue-50 border-blue-500/30 text-blue-900 hover:bg-blue-100/80",
                )}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <TrendingUp size={13} strokeWidth={2.5} className="text-blue-500 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[10px] font-mono font-black uppercase tracking-widest text-blue-500 leading-none">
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

        {/* Slim 1-Card Session Circuit Summary Bar (opens full-height Circuit Drawer on tap) */}
        <SessionQueuePanel
          theme={theme}
          cMet={cMet}
          skillList={validSkillList}
          clearedSet={clearedSet}
          pinnedPlayer={pinnedPlayerObj}
          pinnedScores={pinnedScores}
          divisionLeaderboard={pinnedDivisionLB}
          onOpenDrawer={handleOpenCircuitDrawer}
        />
      </div>

      {/* Viewport Count / Filter Reset, Inline Division Switcher & Proximity Sort Controls */}
      <div className="px-4 pb-1.5 shrink-0 pointer-events-auto">
        <div className="flex items-center justify-between gap-1.5 px-0.5">
          {visibleRealSkillsCount === 0 && searchedData.length > 0 ? (
            <button
              type="button"
              onClick={() => mapRef.current?.fitToChallenges?.()}
              className="min-h-[44px] sm:min-h-[36px] px-2.5 rounded-xl border border-blue-500/35 bg-blue-500/12 text-blue-500 text-[10px] font-mono font-black uppercase tracking-wider tabular-nums hover:bg-blue-500/20 transition-colors cursor-pointer whitespace-nowrap"
            >
              FIT {searchedData.length}
            </button>
          ) : hasActiveFilter ? (
            <button
              type="button"
              onClick={clearAllFilters}
              title="Reset active map filters"
              className={cn(
                "min-h-[44px] sm:min-h-[36px] px-2.5 rounded-xl border inline-flex items-center gap-1 text-[10px] font-mono font-black uppercase tracking-wider tabular-nums transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap",
                isDark
                  ? "bg-white/[0.06] border-white/15 text-zinc-200 hover:bg-white/[0.12]"
                  : "bg-black/[0.05] border-black/15 text-zinc-800 hover:bg-black/[0.09]",
              )}
            >
              <span>{visibleRealSkillsCount}</span>
              <span aria-hidden="true">·</span>
              <span>RESET</span>
              <X size={11} strokeWidth={2.5} className="shrink-0" />
            </button>
          ) : eventType === "2026" ? (
            <span className="text-[10px] font-mono font-black uppercase tracking-wider opacity-55 tabular-nums whitespace-nowrap">
              {visibleRealSkillsCount} IN VIEW
            </span>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-1.5 ml-auto shrink-0">
            <InspectorSegmentedControl
              ariaLabel="Challenge division"
              theme={theme}
              tone="subtle"
              size="sm"
              value={eventType === "2026" ? "2026" : "all-time"}
              onChange={(d) => handleDivisionChange(d as "all-time" | "2026")}
              options={[
                { value: "all-time", label: "ALL-TIME" },
                { value: "2026", label: activeSeasonLabel },
              ]}
            />

            <button
              type="button"
              onClick={() => {
                if (!userLocation) {
                  handleRequestNearestGps();
                } else {
                  setSortMode(sortMode === "nearest" ? "sends_desc" : "nearest");
                }
              }}
              aria-label={
                !userLocation
                  ? "Find challenges near me"
                  : sortMode === "nearest"
                    ? "Sorted by nearest challenges"
                    : "Sort challenges by nearest"
              }
              title={
                !userLocation
                  ? "Find challenges near me"
                  : "Sort by nearest challenges"
              }
              className={cn(
                "min-h-[44px] sm:min-h-[36px] flex items-center gap-1 px-2.5 rounded-xl border text-[10px] font-display font-black uppercase tracking-wider transition-all active:scale-95 outline-none cursor-pointer whitespace-nowrap",
                userLocation && sortMode === "nearest"
                  ? "bg-blue-600 border-blue-400 text-white shadow-[0_0_12px_rgba(59,130,246,0.4)]"
                  : isDark
                    ? "bg-zinc-900/80 border-white/10 text-zinc-200 hover:text-white"
                    : "bg-white/90 border-black/10 text-zinc-800 hover:text-black"
              )}
            >
              <Navigation
                size={11}
                strokeWidth={2.5}
                className={cn(
                  userLocation && sortMode === "nearest"
                    ? "fill-current"
                    : !userLocation
                      ? "text-blue-500 fill-blue-500"
                      : "",
                )}
              />
              <span>NEAREST</span>
            </button>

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
                "min-h-[44px] sm:min-h-[36px] flex items-center gap-1 px-2.5 rounded-xl border text-[10px] font-display font-black uppercase tracking-wider transition-all active:scale-95 outline-none cursor-pointer whitespace-nowrap",
                isDark
                  ? "bg-blue-500/15 border-blue-500/35 text-blue-200 hover:bg-blue-500/25"
                  : "bg-blue-50 border-blue-500/35 text-blue-700 hover:bg-blue-100"
              )}
            >
              <Plus size={11} strokeWidth={2.5} />
              <span>SPOT</span>
            </button>
          </div>
        </div>
      </div>

      <div 
        ref={scrollRef}
        data-sheet-scrollable="true"
        onScroll={(e) => {
          const target = e.target as HTMLDivElement;
          if (scrollRef === scrollContainerRefDesktop) {
            savedScrollTopDesktopRef.current = target.scrollTop;
          } else if (scrollRef === scrollContainerRefMobile) {
            savedScrollTopMobileRef.current = target.scrollTop;
          }
          if (window.innerWidth < 768) {
            window.dispatchEvent(new CustomEvent("asr-scroll", { detail: { scrollTop: target.scrollTop } }));
          }
        }}
        className="flex-1 px-0 pb-4 pt-0 overflow-y-auto overscroll-none"
        style={{ touchAction: currentSnap >= 0.45 ? 'pan-y' : 'none' }}
      >
        {!isLoading && searchedData.length === 0 ? (() => {
          const trimmedSearch = search.trim();
          const looksLikeCitySearch =
            !cityParam &&
            /^[\p{L}\s.'-]{2,40}$/u.test(trimmedSearch) &&
            !/^(lvl|level|entry|core|solid|hard|apex|unrated)$/i.test(trimmedSearch);
          const prefillCity = cityParam.trim() || (looksLikeCitySearch ? trimmedSearch : "");
          const prefillCoords = userLocation
            ? `${userLocation[0].toFixed(6)}, ${userLocation[1].toFixed(6)}`
            : undefined;
          return (
            <div className="px-4">
              <div
                className={cn(
                  "flex flex-col items-center justify-center text-center p-6 mt-3 rounded-2xl border gap-3",
                  isDark
                    ? "bg-zinc-900/40 border-white/10"
                    : "bg-white/60 border-black/10",
                )}
              >
                <Compass
                  className={cn(
                    "w-7 h-7 opacity-50",
                    isDark ? "text-white" : "text-zinc-900",
                  )}
                />
                <div className="flex flex-col gap-1">
                  <span
                    className={cn(
                      "text-xs font-black uppercase tracking-widest",
                      isDark ? "text-white" : "text-zinc-900",
                    )}
                  >
                    NO MATCHING CHALLENGES
                  </span>
                  <span className="text-[11px] font-bold text-zinc-500 uppercase tracking-wider max-w-xs">
                    {prefillCity
                      ? `No challenges mapped in ${prefillCity} yet. Set the 1st permanent outdoor challenge.`
                      : "No challenges match your active search or filters. Unmapped spot? Set the 1st challenge."}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 mt-0.5">
                  <button
                    type="button"
                    onClick={() =>
                      openSubmitModal({
                        mode: "challenge",
                        city: prefillCity || undefined,
                        country: countryParam.trim() || undefined,
                        coordinates: prefillCoords,
                      })
                    }
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-black uppercase tracking-wider inline-flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer"
                  >
                    <Plus size={14} strokeWidth={2.5} />
                    <span>{prefillCity ? `SET 1ST IN ${prefillCity}` : "SET A CHALLENGE"}</span>
                  </button>
                  {hasActiveFilter && (
                    <button
                      type="button"
                      onClick={clearAllFilters}
                      className={cn(
                        "min-h-[44px] px-4 py-2 rounded-xl border text-xs font-black uppercase tracking-wider transition-all active:scale-95 cursor-pointer",
                        isDark
                          ? "bg-zinc-900 border-white/15 text-zinc-200 hover:bg-zinc-800"
                          : "bg-white border-black/15 text-zinc-800 hover:bg-zinc-50",
                      )}
                    >
                      RESET FILTERS
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })() : !isLoading && visibleRealSkillsCount === 0 && nearestOverallSkill ? (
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
                    ? "bg-blue-500/15 text-blue-400 border border-blue-500/30"
                    : "bg-blue-50 text-blue-600 border border-blue-200"
                )}
              >
                <Compass size={22} strokeWidth={2} />
              </div>
              <span className="text-[10px] font-black uppercase tracking-[0.2em] text-blue-500 mb-1">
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
              <div className="flex flex-col gap-2 w-full max-w-xs">
                <div className="flex flex-col sm:flex-row items-center gap-2 w-full">
                  <button
                    type="button"
                    onClick={handleJumpToNearest}
                    className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-black uppercase tracking-wider transition-all active:scale-95 shadow-[0_4px_14px_rgba(59,130,246,0.4)] cursor-pointer"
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
                      city: cityParam.trim() || undefined,
                      country: countryParam.trim() || undefined,
                    });
                  }}
                  className={cn(
                    "w-full min-h-[44px] py-2 px-4 rounded-xl border text-xs font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-all active:scale-95 cursor-pointer",
                    isDark
                      ? "bg-blue-500/12 border-blue-500/35 text-blue-200 hover:bg-blue-500/20"
                      : "bg-blue-50 border-blue-500/30 text-blue-700 hover:bg-blue-100",
                  )}
                >
                  <Plus size={14} strokeWidth={2.5} />
                  <span>SET A CHALLENGE HERE</span>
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
      </div>
    );
  };

  const isDarkTheme = theme === "dark";
  const pinPreviewUpper = selectedPinChallenge
    ? (selectedPinChallenge.name || "").toUpperCase()
    : "";
  const pinPreviewLvl = selectedPinChallenge
    ? Math.round(getSkillRating(selectedPinChallenge))
    : 0;
  const pinPreviewTier = getSkillTierConfig(pinPreviewLvl);
  const pinPreviewSends = selectedPinChallenge
    ? Number(selectedPinChallenge[runKey] || 0)
    : 0;
  const pinPreviewDistKm =
    selectedPinChallenge && userLocation && selectedPinChallenge.parsedCoords
      ? computeDistanceKm(userLocation, selectedPinChallenge.parsedCoords)
      : typeof selectedPinChallenge?.distanceKm === "number"
        ? selectedPinChallenge.distanceKm
        : null;
  const pinPreviewIsQueued = Boolean(
    pinPreviewUpper && queuedSet.has(pinPreviewUpper),
  );
  const pinPreviewIsCleared = Boolean(
    pinPreviewUpper && clearedSet?.has(pinPreviewUpper),
  );
  const pinPreviewDelta = pinPreviewUpper
    ? upgradeDeltaMap?.get(pinPreviewUpper) || 0
    : 0;
  const pinPreviewVideoUrl = selectedPinChallenge
    ? String(
        selectedPinChallenge.firstRunVideoUrl ||
          selectedPinChallenge.videoUrl ||
          selectedPinChallenge.demoVideo ||
          "",
      ).trim() || null
    : null;
  const pinPreviewPosterUrl = pinPreviewVideoUrl
    ? resolveVideoThumbnailUrl(pinPreviewVideoUrl, "sm")
    : null;
  const showPinPreviewPoster = Boolean(
    pinPreviewVideoUrl &&
      pinPreviewPosterUrl &&
      failedPinPosterUrl !== pinPreviewPosterUrl,
  );
  const pinPreviewStreetViewUrl = selectedPinChallenge
    ? buildStreetViewPanoUrl(selectedPinChallenge.parsedCoords)
    : null;
  const pinPreviewMicroSpecs = selectedPinChallenge
    ? formatObstacleMicroSpecs({
        lengthMeters: parseObstacleLengthMeters(selectedPinChallenge.length),
        elevationMeters: parseObstacleElevationMeters(
          selectedPinChallenge.elevation,
        ),
        spotType: selectedPinChallenge.type,
        textures: selectedPinChallenge.textures,
      })
    : [];

  const pinPreviewMetaParts: string[] = [];
  if (pinPreviewLvl > 0) {
    pinPreviewMetaParts.push(`LVL ${pinPreviewLvl} ${pinPreviewTier.tierName}`);
  } else {
    pinPreviewMetaParts.push("UNRATED");
  }
  if (pinPreviewMicroSpecs.length > 0) {
    pinPreviewMetaParts.push(...pinPreviewMicroSpecs);
  }
  if (pinPreviewDistKm !== null) {
    pinPreviewMetaParts.push(`${pinPreviewDistKm.toFixed(2)} KM`);
  }
  pinPreviewMetaParts.push(
    `${pinPreviewSends} ${pinPreviewSends === 1 ? "SEND" : "SENDS"}`,
  );
  if (pinPreviewIsCleared) {
    pinPreviewMetaParts.push("CLEARED");
  } else if (pinPreviewDelta > 0) {
    pinPreviewMetaParts.push(`+${pinPreviewDelta.toFixed(2)} RATING`);
  }

  return (
    <div ref={containerRef} className="relative flex-1 w-full overflow-hidden bg-[#FAFAFA] dark:bg-[#030303]">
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
            onOpenMobileSheet={
              isMobile && snap <= 0.05
                ? () => setSnap(DEFAULT_MAP_SHEET_SNAP)
                : undefined
            }
            clearedSet={clearedSet}
            upgradeDeltaMap={upgradeDeltaMap}
            isSidebarOpen={isSidebarOpen}
            mobileAttributionLift={
              !isMobile
                ? "none"
                : snap <= 0.05
                  ? selectedPinChallenge && stackedChallenges.length === 0
                    ? "pin"
                    : "none"
                  : selectedPinChallenge &&
                      stackedChallenges.length === 0 &&
                      snap <= 0.36
                    ? "peek-pin"
                    : "peek"
            }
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
                ? "bg-zinc-950/[0.96] text-zinc-100 border-white/10"
                : "bg-white/[0.97] text-zinc-900 border-black/10"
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
        <>
          {/* Mobile Thumb-Zone Map Pin Preview Card */}
          {selectedPinChallenge &&
            stackedChallenges.length === 0 &&
            snap <= 0.56 && (
              <div
                role="region"
                aria-label={`Selected challenge ${selectedPinChallenge.name}`}
                className={cn(
                  "md:hidden fixed left-3 right-3 z-[45] pointer-events-auto rounded-2xl border shadow-2xl p-3 asr-dialog-in motion-safe:transition-[bottom] motion-safe:duration-200 motion-safe:ease-out",
                  isDarkTheme
                    ? "bg-zinc-950/95 border-white/15 text-zinc-100"
                    : "bg-white/95 border-black/12 text-zinc-900",
                )}
                style={{
                  bottom:
                    snap <= 0.05
                      ? "calc(max(16px, env(safe-area-inset-bottom, 0px) - 6px) + 64px)"
                      : `max(82px, calc(env(safe-area-inset-bottom, 0px) + 60px), calc(${Math.round(Math.min(snap, 0.56) * 100)}dvh + 10px))`,
                }}
              >
                <div className="flex items-start justify-between gap-2.5">
                  {showPinPreviewPoster && pinPreviewVideoUrl && pinPreviewPosterUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        openVideo(
                          pinPreviewVideoUrl,
                          `${selectedPinChallenge.name} · VIDEO`,
                        )
                      }
                      aria-label={`Play ${selectedPinChallenge.name} video`}
                      className="group/pinvid relative w-[84px] min-h-[47px] aspect-video rounded-lg overflow-hidden bg-zinc-900 border border-white/10 shrink-0 flex items-center justify-center cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                    >
                      <img
                        src={pinPreviewPosterUrl}
                        alt={`${selectedPinChallenge.name} video thumbnail`}
                        referrerPolicy="no-referrer"
                        loading="lazy"
                        onError={() => setFailedPinPosterUrl(pinPreviewPosterUrl)}
                        className="absolute inset-0 w-full h-full object-cover"
                      />
                      <div
                        aria-hidden="true"
                        className="absolute inset-0 bg-black/25 group-active/pinvid:bg-black/15 transition-colors"
                      />
                      <span
                        aria-hidden="true"
                        className="relative z-10 w-6 h-6 rounded-full bg-black/75 border border-white/30 flex items-center justify-center text-white shadow-md"
                      >
                        <Play size={11} className="fill-current ml-0.5" />
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => handleItemClick(selectedPinChallenge)}
                    className="flex-1 min-w-0 min-h-[44px] text-left outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-lg cursor-pointer flex flex-col justify-center"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="shrink-0 leading-none">
                        {getCombinedFlags(selectedPinChallenge)}
                      </span>
                      <span className="font-display text-sm font-black uppercase tracking-tight truncate">
                        {selectedPinChallenge.name}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] font-mono font-bold uppercase tracking-wider opacity-75 truncate tabular-nums">
                      {pinPreviewMetaParts.join(" · ")}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPinChallenge(null);
                      setActiveSkillId(null);
                    }}
                    aria-label="Close challenge preview"
                    className={cn(
                      "min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center shrink-0 transition-colors cursor-pointer",
                      isDarkTheme
                        ? "text-zinc-400 hover:text-white hover:bg-white/10"
                        : "text-zinc-500 hover:text-zinc-950 hover:bg-black/5",
                    )}
                  >
                    <X size={16} strokeWidth={2.5} />
                  </button>
                </div>

                {isQueueCapToastVisible && !pinPreviewIsQueued && (
                  <div className="mt-1.5 text-[10px] font-mono font-black uppercase tracking-wider text-amber-500">
                    Circuit Full ({MAX_SESSION_QUEUE_ITEMS}/{MAX_SESSION_QUEUE_ITEMS} Max)
                  </div>
                )}

                <div className="mt-2.5 flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleToggleQueueItem(selectedPinChallenge)}
                    aria-pressed={pinPreviewIsQueued}
                    className={cn(
                      "min-h-[44px] px-2.5 rounded-xl border inline-flex items-center justify-center gap-1.5 text-[11px] font-display font-black uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap shrink-0",
                      pinPreviewIsQueued
                        ? "bg-blue-500/15 border-blue-500/40 text-blue-400"
                        : isDarkTheme
                          ? "bg-zinc-900 border-white/10 text-zinc-200 hover:bg-zinc-800"
                          : "bg-zinc-100 border-black/10 text-zinc-800 hover:bg-zinc-200/80",
                    )}
                  >
                    <Bookmark
                      size={13}
                      strokeWidth={2.5}
                      className={cn(pinPreviewIsQueued && "fill-current")}
                    />
                    <span>{pinPreviewIsQueued ? "In Circuit" : "+ Circuit"}</span>
                  </button>

                  {pinPreviewVideoUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        openVideo(
                          pinPreviewVideoUrl,
                          `${selectedPinChallenge.name} · VIDEO`,
                        )
                      }
                      className={cn(
                        "min-h-[44px] px-2.5 rounded-xl border inline-flex items-center justify-center gap-1.5 text-[11px] font-display font-black uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap shrink-0",
                        isDarkTheme
                          ? "bg-zinc-900 border-white/10 text-zinc-200 hover:bg-zinc-800"
                          : "bg-zinc-100 border-black/10 text-zinc-800 hover:bg-zinc-200/80",
                      )}
                    >
                      <Play size={12} className="fill-current" />
                      <span>Video</span>
                    </button>
                  )}

                  {pinPreviewStreetViewUrl && (
                    <a
                      href={pinPreviewStreetViewUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Open 360 degree Street View for ${selectedPinChallenge.name}`}
                      title="Curb-level 360° Street View"
                      className={cn(
                        "min-h-[44px] min-w-[44px] px-2.5 rounded-xl border inline-flex items-center justify-center gap-1 text-[11px] font-display font-black uppercase tracking-wider transition-colors whitespace-nowrap shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                        isDarkTheme
                          ? "bg-zinc-900 border-white/10 text-zinc-200 hover:bg-zinc-800"
                          : "bg-zinc-100 border-black/10 text-zinc-800 hover:bg-zinc-200/80",
                      )}
                    >
                      <Eye size={13} strokeWidth={2} className="shrink-0" />
                      <span>360°</span>
                    </a>
                  )}

                  <button
                    type="button"
                    onClick={() => handleItemClick(selectedPinChallenge)}
                    className="flex-1 min-h-[44px] px-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white inline-flex items-center justify-center gap-1.5 text-[11px] font-display font-black uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <span>Open</span>
                    <ArrowRight size={13} strokeWidth={2.5} />
                  </button>
                </div>
              </div>
            )}

          {/* Thumb-Zone Restore Pill when Mobile Sheet is Minimized */}
          {snap <= 0.05 &&
            !selectedPinChallenge &&
            stackedChallenges.length === 0 && (
              <div
                className="md:hidden fixed inset-x-0 z-[45] flex justify-center pointer-events-none"
                style={{
                  bottom:
                    "calc(max(16px, env(safe-area-inset-bottom, 0px) - 6px) + 64px)",
                }}
              >
                <button
                  type="button"
                  onClick={() => setSnap(DEFAULT_MAP_SHEET_SNAP)}
                  aria-label="Show challenge list"
                  className={cn(
                    "pointer-events-auto min-h-[44px] px-4 rounded-full border shadow-xl inline-flex items-center gap-2 text-[11px] font-display font-black uppercase tracking-wider transition-transform active:scale-95 outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer",
                    isDarkTheme
                      ? "bg-zinc-950/95 border-white/15 text-zinc-100"
                      : "bg-white/95 border-black/12 text-zinc-900",
                  )}
                >
                  <List size={14} className="text-blue-500 shrink-0" />
                  <span>Challenges ({visibleData.length})</span>
                </button>
              </div>
            )}

          {/* Mobile Bottom Sheet */}
          <div className="md:hidden pointer-events-none absolute inset-0 z-50">
            <ASRBottomSheet
              snapPoints={MAP_SHEET_SNAP_POINTS}
              initialSnap={DEFAULT_MAP_SHEET_SNAP}
              activeSnap={snap}
              onSnapChange={handleSheetSnapChange}
              resetSignal={snapResetKey}
            >
              <div className="flex-1 overflow-hidden h-full">
                {renderListContent(snap, scrollContainerRefMobile, listRefMobile)}
              </div>
            </ASRBottomSheet>
          </div>
        </>
      )}
    </div>
  );
});
