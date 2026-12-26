import { useMemo, useCallback, startTransition, useSyncExternalStore } from "react";
import { useDataStore } from "../store/useDataStore";
import { useAppStore } from "../store/useAppStore";
import {
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import {
  ACTIVE_SEASON_YEAR,
  createSlug,
  fixCountryEntity,
  formatCountryDisplayName,
  formatLocation,
  getCombinedFlags,
  normalizeCountryKey,
  normalizeDivisionParam,
  normalizeName,
} from "../lib/asr-utils";
import { safeDecodeSegment } from "../lib/core-utils";
import { buildSearchLocations } from "../lib/asr-snapshot";
import { hasActiveModalHistorySlot } from "./useModalBehavior";
import { fetchChallengeDetail, fetchPlayerDetail } from "./useASRData";
import { isUnbundledDevServer, warmChunk } from "../lib/route-preload";
import {
  SkillData,
  SetterProfile,
  TeamProfile,
  PlayerProfile,
  SearchLocationItem,
} from "../types";

let hasPrefetchedInspector = false;

export const useURLState = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const storeSeasonYear = useDataStore((s) => s.activeSeasonYear);
  const activeSeasonYear = storeSeasonYear || ACTIVE_SEASON_YEAR;
  const activeSeasonLabel = String(activeSeasonYear);
  const rawEventType = searchParams.get("eventType");
  const legacyMode = searchParams.get("mode");
  const eventType: "all-time" | "2026" = rawEventType
    ? normalizeDivisionParam(rawEventType, activeSeasonYear)
    : normalizeDivisionParam(legacyMode, activeSeasonYear);
  const isAllTimeContext = eventType === "all-time";

  const setEventType = useCallback(
    (nextType: "all-time" | "2026") => {
      startTransition(() => {
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            if (nextType === "all-time") {
              next.delete("eventType");
            } else {
              next.set("eventType", "2026");
            }
            const prevMode = next.get("mode");
            if (
              prevMode === "2026" ||
              prevMode === "all-time" ||
              prevMode === "season" ||
              prevMode === activeSeasonLabel
            ) {
              next.delete("mode");
            }
            return next;
          },
          { replace: true, state: location.state },
        );
      });
    },
    [setSearchParams, location.state, activeSeasonLabel],
  );

  return useMemo(
    () => ({
      eventType,
      isAllTimeContext,
      activeSeasonYear,
      activeSeasonLabel,
      setEventType,
      searchParams,
      setSearchParams,
    }),
    [
      eventType,
      isAllTimeContext,
      activeSeasonYear,
      activeSeasonLabel,
      setEventType,
      searchParams,
      setSearchParams,
    ],
  );
};

interface ForwardStackEntry {
  pathname: string;
  search: string;
  state: unknown;
}

const modalForwardStack: ForwardStackEntry[] = [];
const forwardStackListeners = new Set<() => void>();
let forwardStackVersion = 0;

function notifyForwardStack() {
  forwardStackVersion += 1;
  forwardStackListeners.forEach((fn) => fn());
}

function subscribeForwardStack(listener: () => void) {
  forwardStackListeners.add(listener);
  return () => {
    forwardStackListeners.delete(listener);
  };
}

function getForwardStackVersion() {
  return forwardStackVersion;
}

function pushForwardEntry(entry: ForwardStackEntry) {
  modalForwardStack.push(entry);
  if (modalForwardStack.length > 25) {
    modalForwardStack.shift();
  }
  notifyForwardStack();
}

function popForwardEntry(): ForwardStackEntry | undefined {
  const entry = modalForwardStack.pop();
  notifyForwardStack();
  return entry;
}

function clearForwardStack() {
  if (modalForwardStack.length > 0) {
    modalForwardStack.length = 0;
    notifyForwardStack();
  }
}

const ENTITY_SCOPED_PARAMS = [
  "tab",
  "sort",
  "dir",
  "div",
  "compare",
  "q",
  "filter",
  "country",
  "city",
  "setter",
  "mode",
  "teamType",
  "minLvl",
  "rating",
  "tier",
];

function stripEntityScopedParams(rawSearch: string): string {
  if (!rawSearch) return "";
  const params = new URLSearchParams(rawSearch);
  for (const key of ENTITY_SCOPED_PARAMS) {
    params.delete(key);
  }
  const serialized = params.toString();
  return serialized ? `?${serialized}` : "";
}

export function resolveEntityFallbackCloseUrl(
  pathname: string,
  search: string,
  activeSeasonYear: number | string = ACTIVE_SEASON_YEAR,
): string | null {
  const segments = pathname.split("/").filter(Boolean);
  if (
    segments.length <= 1 ||
    !["players", "challenges", "setters", "teams", "gyms", "regions"].includes(
      segments[0],
    )
  ) {
    return null;
  }

  const entityPrefix = segments[0];
  const incomingParams = new URLSearchParams(search);
  const cleanParams = new URLSearchParams();
  const normalizedYear = Number(activeSeasonYear) || ACTIVE_SEASON_YEAR;
  const incomingEventType = normalizeDivisionParam(
    incomingParams.get("eventType") || incomingParams.get("mode"),
    normalizedYear,
  );
  if (incomingEventType === "2026") {
    cleanParams.set("eventType", "2026");
  }

  let rootPath = `/${entityPrefix}`;
  if (entityPrefix === "teams") {
    rootPath = "/rankings";
    cleanParams.set("mode", "teams");
    cleanParams.set("teamType", "teams");
  } else if (entityPrefix === "gyms") {
    rootPath = "/rankings";
    cleanParams.set("mode", "teams");
    cleanParams.set("teamType", "gyms");
  } else if (entityPrefix === "setters") {
    rootPath = "/rankings";
    cleanParams.set("mode", "setters");
  } else if (entityPrefix === "players" || entityPrefix === "regions") {
    rootPath = "/rankings";
  }

  const qs = cleanParams.toString();
  return `${rootPath}${qs ? `?${qs}` : ""}`;
}


export const useAppNavigation = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const stackVersion = useSyncExternalStore(
    subscribeForwardStack,
    getForwardStackVersion,
    getForwardStackVersion,
  );

  const canGoForward = stackVersion >= 0 && modalForwardStack.length > 0;

  const goForwardOne = useCallback(() => {
    try {
      const nextEntry = popForwardEntry();
      if (!nextEntry) return;
      navigate(`${nextEntry.pathname}${nextEntry.search}`, {
        state: nextEntry.state,
        replace: true,
      });
    } catch (e) {
      console.error(e);
    }
  }, [navigate]);

  const prefetchEntity = useCallback((entity?: unknown) => {
    void entity;
    if (hasPrefetchedInspector || isUnbundledDevServer()) return;
    hasPrefetchedInspector = true;
    warmChunk("inspector", () => import("../components/inspector/InspectorBody"));
    warmChunk("inspector:player", () => import("../components/inspector/PlayerDetails"));
    warmChunk("inspector:skill", () => import("../components/inspector/SkillDetails"));
    warmChunk("inspector:team", () => import("../components/inspector/TeamDetails"));
  }, []);

  const navigateToEntity = useCallback(
    (type: string, entityData: Record<string, unknown> | string) => {
      try {
        const entityObj =
          typeof entityData === "object" && entityData !== null
            ? (entityData as Record<string, unknown>)
            : null;
        const rawEntityName =
          (entityObj?.name as string | undefined) ||
          (entityObj?.pKey as string | undefined) ||
          (entityObj?.label as string | undefined) ||
          (typeof entityData === "string" ? entityData : "");
        if (rawEntityName && typeof rawEntityName === "string") {
          clearForwardStack();

          let slugSource = rawEntityName;
          let resolvedRegionMeta: Record<string, unknown> | undefined;

          if (type === "region" && entityObj) {
            const rawCity =
              typeof entityObj.city === "string" ? entityObj.city.trim() : "";
            const rawState =
              typeof entityObj.stateProv === "string"
                ? entityObj.stateProv.trim()
                : "";
            const rawCountry =
              typeof entityObj.country === "string"
                ? entityObj.country.trim()
                : "";
            const rawFlag =
              typeof entityObj.flag === "string" ? entityObj.flag.trim() : "";
            const rawRegionType =
              typeof entityObj.type === "string" ? entityObj.type.trim() : "";
            const structuredLabel = [rawCity, rawState, rawCountry]
              .filter(
                (v, idx, arr) =>
                  Boolean(v) &&
                  v.toUpperCase() !== "UNKNOWN" &&
                  arr.findIndex((x) => x.toUpperCase() === v.toUpperCase()) === idx,
              )
              .join(", ");
            const displayName =
              !rawEntityName.includes(",") && structuredLabel.includes(",")
                ? structuredLabel
                : rawEntityName;
            slugSource = displayName;
            resolvedRegionMeta = {
              name: displayName,
              ...(rawCity ? { city: rawCity } : {}),
              ...(rawState ? { stateProv: rawState } : {}),
              ...(rawCountry ? { country: rawCountry } : {}),
              ...(rawFlag ? { flag: rawFlag } : {}),
              ...(rawRegionType ? { type: rawRegionType } : {}),
            };
          }

          const slug = encodeURIComponent(createSlug(slugSource));
          const entityCategory = entityObj
            ? (entityObj.category as string | undefined)
            : undefined;
          let prefix = "players";
          if (type === "challenge") prefix = "challenges";
          if (type === "setter") prefix = "setters";
          if (type === "team") prefix = entityCategory === "gyms" ? "gyms" : "teams";
          if (type === "gym") prefix = "gyms";
          if (type === "region") prefix = "regions";

          if (type === "location") {
            const searchParams = new URLSearchParams(location.search);
            searchParams.delete("q");
            searchParams.delete("city");
            searchParams.delete("country");
            const obj =
              typeof entityData === "object" && entityData !== null
                ? (entityData as { city?: string; country?: string })
                : null;
            const cityVal =
              obj?.city ||
              (rawEntityName.includes(",")
                ? rawEntityName.split(",")[0].trim()
                : "");
            const countryVal =
              obj?.country ||
              (rawEntityName.includes(",")
                ? rawEntityName.split(",").slice(1).join(",").trim()
                : rawEntityName.trim());
            if (cityVal) searchParams.set("city", String(cityVal).toUpperCase());
            if (countryVal) {
              searchParams.set("country", String(countryVal).toUpperCase());
            }
            navigate(`/challenges?${searchParams.toString()}`, {
              state: {
                customIdx: (location.state?.customIdx || 0) + 1,
              },
              replace: hasActiveModalHistorySlot(),
            });
            return;
          }

          // Kick off inspector JS chunks + entity detail JSON in parallel with router commit
          prefetchEntity();
          if (type === "challenge") {
            void fetchChallengeDetail(rawEntityName);
          } else if (type === "player" || type === "setter") {
            const targetPlayerKey =
              (typeof entityObj?.pKey === "string" && entityObj.pKey.trim()) ||
              rawEntityName;
            void fetchPlayerDetail(targetPlayerKey);
          }

          // Preserve only global view context (eventType); strip entity-scoped params
          const search = stripEntityScopedParams(location.search);

          // Replace when drilling modal-to-modal or consuming a temporary modal history slot
          // so browser Back never accumulates ghost modal stacks;
          // in-modal breadcrumb history remains intact via location.state.backgroundLocation chain.
          const isAlreadyInModal = Boolean(location.state?.backgroundLocation);

          navigate(`/${prefix}/${slug}${search}`, {
            state: {
              backgroundLocation: location,
              customIdx: (location.state?.customIdx || 0) + 1,
              ...(resolvedRegionMeta ? { regionMeta: resolvedRegionMeta } : {}),
            },
            replace: isAlreadyInModal || hasActiveModalHistorySlot(),
          });
        }
      } catch (e) {
        console.error("Navigation error:", e);
      }
    },
    [navigate, location, prefetchEntity],
  );

  const closeModals = useCallback(() => {
    try {
      clearForwardStack();
      let current = location;
      while (current.state && current.state.backgroundLocation) {
        current = current.state.backgroundLocation;
      }

      const rootPath = current.pathname;
      const rootSearch = current.search;
      const segments = rootPath.split("/").filter(Boolean);
      const isDirectChallengeRoute =
        segments.length > 1 && segments[0] === "challenges";

      if (!isDirectChallengeRoute) {
        useAppStore.getState().setActiveSkillId(null);
      }

      const activeYear =
        useDataStore.getState().activeSeasonYear || ACTIVE_SEASON_YEAR;
      const fallbackUrl = resolveEntityFallbackCloseUrl(
        rootPath,
        rootSearch,
        activeYear,
      );
      if (fallbackUrl) {
        navigate(fallbackUrl, { replace: true, state: {} });
        return;
      }

      navigate(`${rootPath}${rootSearch}`, { replace: true, state: {} });
    } catch (e) {
      console.error(e);
    }
  }, [navigate, location]);

  const goBackOne = useCallback(() => {
    try {
      const backgroundLocation = location.state?.backgroundLocation;
      if (backgroundLocation) {
        pushForwardEntry({
          pathname: location.pathname,
          search: location.search,
          state: location.state,
        });
        navigate(`${backgroundLocation.pathname}${backgroundLocation.search}`, {
          state: backgroundLocation.state,
          replace: true,
        });
      } else {
        closeModals();
      }
    } catch (e) {
      console.error(e);
    }
  }, [navigate, location, closeModals]);

  const jumpBackSteps = useCallback(
    (steps: number) => {
      try {
        if (steps <= 0) return;
        let targetLoc = location as {
          pathname: string;
          search: string;
          state?: { backgroundLocation?: unknown } & Record<string, unknown>;
        };
        const skipped: ForwardStackEntry[] = [];
        for (let i = 0; i < steps; i++) {
          const nextBg = targetLoc.state?.backgroundLocation as
            | typeof targetLoc
            | undefined;
          if (!nextBg) break;
          skipped.push({
            pathname: targetLoc.pathname,
            search: targetLoc.search,
            state: targetLoc.state,
          });
          targetLoc = nextBg;
        }
        if (skipped.length === 0) return;
        for (const entry of skipped) {
          pushForwardEntry(entry);
        }
        navigate(`${targetLoc.pathname}${targetLoc.search}`, {
          state: targetLoc.state,
          replace: true,
        });
      } catch (e) {
        console.error(e);
      }
    },
    [navigate, location],
  );

  return useMemo(
    () => ({
      navigateToEntity,
      closeModals,
      goBackOne,
      jumpBackSteps,
      canGoForward,
      goForwardOne,
      prefetchEntity,
    }),
    [
      navigateToEntity,
      closeModals,
      goBackOne,
      jumpBackSteps,
      canGoForward,
      goForwardOne,
      prefetchEntity,
    ],
  );
};

export const useSettersDerived = () => {
  const settersWithImpact = useDataStore((s) => s.settersWithImpact);
  const setterMet = useDataStore((s) => s.setterMet);

  return useMemo(
    () => ({
      settersWithImpact,
      setterMet,
    }),
    [settersWithImpact, setterMet],
  );
};

export const usePlayerList = () => {
  const { eventType } = useURLState();
  const gen = useAppStore((s) => s.gen);
  return (
    useDataStore((s) => {
      if (eventType === "2026") return gen === "M" ? s.playerList_M_2026 : s.playerList_F_2026;
      return gen === "M" ? s.playerList_M_AT : s.playerList_F_AT;
    }) || []
  );
};

export const getInspectorDataForPath = (
  pathname: string,
  atMet: Record<string, PlayerProfile>,
  masterSkillList: SkillData[],
  settersWithImpact: SetterProfile[],
  setterMet: Record<string, SetterProfile>,
  cMet: Record<string, unknown>,
  teamsAggregated?: Record<string, Record<string, TeamProfile[]>>,
  searchLocations?: SearchLocationItem[],
) => {
  const pathSegments = pathname.split("/").filter(Boolean);
  const viewPrefix = pathSegments[0];
  const entitySlug = pathSegments[1] ? safeDecodeSegment(pathSegments[1]) : null;

  if (!entitySlug) return null;

  const searchKey = entitySlug.toLowerCase().replace(/-/g, " ");
  const slugKey = createSlug(entitySlug);
  const normalizedKey = normalizeName(entitySlug);

  if (viewPrefix === "players") {
    let found = atMet?.[normalizedKey];
    if (!found) {
      for (const k in atMet) {
        const a = atMet[k];
        if (
          normalizeName(a.name || "") === normalizedKey ||
          normalizeName(a.pKey || "") === normalizedKey ||
          createSlug(a.name || "") === slugKey
        ) {
          found = a;
          break;
        }
      }
    }
    return {
      type: "player",
      data: found || { name: searchKey, pKey: normalizedKey },
      isNotFound: !found,
      requestedId: entitySlug,
    };
  }

  if (viewPrefix === "challenges") {
    let found: SkillData | undefined = undefined;
    for (let i = 0; i < masterSkillList.length; i++) {
      const c = masterSkillList[i];
      if (!c) continue;
      if (
        normalizeName(c.name || "") === normalizedKey ||
        normalizeName(c.pKey || "") === normalizedKey ||
        createSlug(c.name || "") === slugKey
      ) {
        found = c;
        break;
      }
    }
    if (!found && cMet) {
      const matchedKey = Object.keys(cMet).find(
        (k) => normalizeName(k) === normalizedKey || createSlug(k) === slugKey,
      );
      if (matchedKey) {
        const meta = cMet[matchedKey] as SkillData | undefined;
        found = meta ? { ...meta, name: meta.name || matchedKey } : { name: matchedKey };
      }
    }
    return {
      type: "challenge",
      data: found || { name: searchKey },
      isNotFound: !found,
      requestedId: entitySlug,
    };
  }

  if (viewPrefix === "setters") {
    let found = setterMet?.[normalizedKey];
    if (!found) {
      for (let i = 0; i < settersWithImpact.length; i++) {
        const s = settersWithImpact[i];
        if (
          normalizeName(s.name || "") === normalizedKey ||
          normalizeName(s.pKey || "") === normalizedKey ||
          createSlug(s.name || "") === slugKey
        ) {
          found = s;
          break;
        }
      }
    }
    return {
      type: "setter",
      data: found || { name: searchKey },
      isNotFound: !found,
      requestedId: entitySlug,
    };
  }

  if (viewPrefix === "gyms" || viewPrefix === "teams") {
    const matchTeam = (arr?: TeamProfile[]) =>
      (arr || []).find(
        (t) =>
          normalizeName(t.name || "") === normalizedKey ||
          createSlug(t.name || "") === slugKey,
      );

    const gymsAll = teamsAggregated?.gyms?.allTime;
    const teamsAll = teamsAggregated?.teams?.allTime;
    const hasLoadedTeams = Boolean(
      (gymsAll && gymsAll.length > 0) || (teamsAll && teamsAll.length > 0),
    );

    if (viewPrefix === "gyms") {
      const matchedGym = matchTeam(gymsAll);
      const matchedTeamFallback = !matchedGym ? matchTeam(teamsAll) : undefined;
      const foundGym = matchedGym || matchedTeamFallback;
      const resolvedCat = matchedGym ? "gyms" : matchedTeamFallback ? "teams" : "gyms";
      return {
        type: resolvedCat === "gyms" ? "gym" : "team",
        data: foundGym
          ? { ...foundGym, category: resolvedCat }
          : { name: searchKey, category: "gyms" },
        isNotFound: hasLoadedTeams && !foundGym,
        requestedId: entitySlug,
      };
    }

    const foundTeam = matchTeam(teamsAll);
    const foundGymFallback = !foundTeam ? matchTeam(gymsAll) : undefined;
    const resolved = foundTeam || foundGymFallback;
    const resolvedCat = foundTeam ? "teams" : foundGymFallback ? "gyms" : "teams";

    return {
      type: "team",
      data: resolved
        ? { ...resolved, category: resolvedCat }
        : { name: searchKey, category: "teams" },
      isNotFound: hasLoadedTeams && !resolved,
      requestedId: entitySlug,
    };
  }

  if (viewPrefix === "regions") {
    const locationsSource =
      searchLocations && searchLocations.length > 0
        ? searchLocations
        : useDataStore.getState().searchLocations?.length
          ? useDataStore.getState().searchLocations
          : buildSearchLocations(masterSkillList);

    // 1. Exact disambiguated slug / full-label slug match (e.g. /regions/boulder-co-united-states or /regions/london-uk)
    const exactSearchLoc = (locationsSource || []).find(
      (l) =>
        l.slug === slugKey ||
        createSlug(l.name) === slugKey ||
        normalizeName(l.name) === normalizedKey,
    );
    if (exactSearchLoc) {
      return {
        type: "region",
        data: {
          ...exactSearchLoc,
          type: exactSearchLoc.city ? "city" : "country",
        },
      };
    }

    for (let i = 0; i < masterSkillList.length; i++) {
      const c = masterSkillList[i];
      if (!c || c.isDivider) continue;
      const fullLabel = formatLocation(c);
      if (fullLabel && fullLabel !== "UNKNOWN" && createSlug(fullLabel) === slugKey) {
        return {
          type: "region",
          data: {
            name: fullLabel,
            city: c.city,
            stateProv: c.stateProv,
            country: c.country,
            flag: c.flag,
            type: "city",
          },
        };
      }
      const cityCountry = [c.city, c.country].filter(Boolean).join(", ");
      if (cityCountry && createSlug(cityCountry) === slugKey) {
        return {
          type: "region",
          data: {
            name: fullLabel && fullLabel !== "UNKNOWN" ? fullLabel : cityCountry.toUpperCase(),
            city: c.city,
            stateProv: c.stateProv,
            country: c.country,
            flag: c.flag,
            type: "city",
          },
        };
      }
    }

    // 2. Known country slug match (e.g., /regions/usa, /regions/united-states, /regions/japan)
    const countryInfo = fixCountryEntity(searchKey, "");
    const countryKey = normalizeCountryKey(searchKey);
    if (countryInfo.flag && countryInfo.flag !== "🏳️" && countryKey) {
      return {
        type: "region",
        data: {
          name: formatCountryDisplayName(countryKey) || countryKey,
          country: countryKey,
          flag: countryInfo.flag,
          type: "country",
        },
      };
    }

    // 3. Bare city slug match against challenges (e.g., /regions/boulder or /regions/denver)
    const cityChallenges = masterSkillList.filter(
      (c) => c && !c.isDivider && c.city && createSlug(c.city) === slugKey,
    );
    if (cityChallenges.length > 0) {
      const uniqueCountries = new Set(
        cityChallenges
          .map((c) => normalizeCountryKey(c.country))
          .filter(Boolean),
      );
      const best = [...cityChallenges].sort(
        (a, b) =>
          Number(b.totalAllTimeRuns || 0) - Number(a.totalAllTimeRuns || 0),
      )[0];
      if (uniqueCountries.size === 1 && best) {
        const fullLabel = formatLocation(best);
        return {
          type: "region",
          data: {
            name:
              fullLabel && fullLabel !== "UNKNOWN"
                ? fullLabel
                : (best.city || searchKey).toUpperCase(),
            city: best.city,
            stateProv: best.stateProv,
            country: best.country,
            flag: best.flag,
            type: "city",
          },
        };
      }
      if (best) {
        return {
          type: "region",
          data: {
            name: (best.city || searchKey).toUpperCase(),
            city: best.city,
            flag: best.flag,
          },
        };
      }
    }

    // 4. Player hometown location match when no challenge is set in that city yet
    if (atMet) {
      for (const k in atMet) {
        const p = atMet[k];
        if (!p?.location) continue;
        const formattedPlayerLoc = formatLocation(p.location);
        if (
          formattedPlayerLoc &&
          formattedPlayerLoc !== "UNKNOWN" &&
          (createSlug(formattedPlayerLoc) === slugKey ||
            createSlug(p.location.split(",")[0] || "") === slugKey)
        ) {
          return {
            type: "region",
            data: {
              name: formattedPlayerLoc,
              country: p.countryName || p.country,
              flag: p.townFlag || p.region || p.flag,
            },
          };
        }
      }
    }

    return {
      type: "region",
      data: { name: searchKey.toUpperCase() },
    };
  }

  return null;
};

export const useInspectorData = () => {
  const location = useLocation();

  const atMet = useDataStore((s) => s.atMet as Record<string, PlayerProfile>);
  const masterSkillList = useDataStore((s) => s.masterSkillList);
  const settersWithImpact = useDataStore((s) => s.settersWithImpact);
  const setterMet = useDataStore((s) => s.setterMet as Record<string, SetterProfile>);
  const cMet = useDataStore((s) => s.cMet as Record<string, unknown>);
  const teamsAggregated = useDataStore(
    (s) => s.teamsAggregated as unknown as Record<string, Record<string, TeamProfile[]>>,
  );
  const searchLocations = useDataStore((s) => s.searchLocations);

  const locationPathname = location.pathname;
  const locationState = location.state;

  return useMemo(() => {
    const history = [];
    let currentLoc: {
      pathname: string;
      state?: {
        backgroundLocation?: unknown;
        regionMeta?: Record<string, unknown>;
      };
    } | null = {
      pathname: locationPathname,
      state: locationState as
        | { backgroundLocation?: unknown; regionMeta?: Record<string, unknown> }
        | undefined,
    };

    while (currentLoc) {
      const data = getInspectorDataForPath(
        currentLoc.pathname,
        atMet,
        masterSkillList,
        settersWithImpact,
        setterMet,
        cMet,
        teamsAggregated,
        searchLocations,
      );
      if (data) {
        const mergedData =
          data.type === "region" && currentLoc.state?.regionMeta
            ? {
                ...(data.data as Record<string, unknown>),
                ...currentLoc.state.regionMeta,
              }
            : (data.data as Record<string, unknown> | null | undefined);
        const flagSource =
          data.type === "setter" && mergedData
            ? atMet?.[normalizeName(String(mergedData.pKey || mergedData.name || ""))] ||
              mergedData
            : mergedData;
        const titleFlags = flagSource ? getCombinedFlags(flagSource).trim() : "";

        history.unshift({
          ...data,
          data: mergedData,
          titleFlags,
        });
      }
      if (currentLoc.state && currentLoc.state.backgroundLocation) {
        currentLoc = currentLoc.state.backgroundLocation as {
          pathname: string;
          state?: {
            backgroundLocation?: unknown;
            regionMeta?: Record<string, unknown>;
          };
        };
      } else {
        break;
      }
    }

    return {
      current: history.length > 0 ? history[history.length - 1] : null,
      history,
      historyIndex: history.length > 0 ? history.length - 1 : -1,
    };
  }, [
    locationPathname,
    locationState,
    atMet,
    masterSkillList,
    settersWithImpact,
    setterMet,
    cMet,
    teamsAggregated,
    searchLocations,
  ]);
};

export const useSkillList = () => {
  const { eventType } = useURLState();
  return (
    useDataStore((s) =>
      eventType === "2026" ? s.skillList_2026 : s.skillList_AT,
    ) || []
  );
};

export const useTeamList = () => {
  const teamCategory = useAppStore((s) => s.teamCategory);
  const { eventType } = useURLState();
  return (
    useDataStore((s) => {
      if (eventType === "2026") {
        if (teamCategory === "gyms") return s.teamList_gyms_2026;
        if (teamCategory === "teams") return s.teamList_teams_2026;
        return null;
      }
      if (teamCategory === "gyms") return s.teamList_gyms_AT;
      if (teamCategory === "teams") return s.teamList_teams_AT;
      return null;
    }) || []
  );
};
