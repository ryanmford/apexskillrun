import { useMemo, useCallback, startTransition, useSyncExternalStore } from "react";
import { useDataStore } from "../store/useDataStore";
import { useAppStore } from "../store/useAppStore";
import {
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { createSlug, normalizeName } from "../lib/asr-utils";
import { buildSearchLocations } from "../lib/asr-snapshot";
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
  const rawEventType = searchParams.get("eventType");
  const eventType: "all-time" | "2026" =
    rawEventType === "2026" ? "2026" : "all-time";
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
              next.set("eventType", nextType);
            }
            return next;
          },
          { replace: true, state: location.state },
        );
      });
    },
    [setSearchParams, location.state],
  );

  return useMemo(
    () => ({
      eventType,
      isAllTimeContext,
      setEventType,
      searchParams,
      setSearchParams,
    }),
    [eventType, isAllTimeContext, setEventType, searchParams, setSearchParams],
  );
};

export function safeDecodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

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
  "compare",
  "q",
  "filter",
  "country",
  "city",
  "setter",
  "mode",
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
    if (hasPrefetchedInspector) return;
    hasPrefetchedInspector = true;
    // Zero-Latency Hover Prefetching: Eagerly load the inspector chunks once per session
    import("../components/inspector/InspectorBody").catch(() => {});
    import("../components/inspector/PlayerDetails").catch(() => {});
    import("../components/inspector/SkillDetails").catch(() => {});
    import("../components/inspector/TeamDetails").catch(() => {});
  }, []);

  const navigateToEntity = useCallback(
    (type: string, entityData: Record<string, unknown> | string) => {
      try {
        const entityName =
          (entityData as { name?: string })?.name ||
          (entityData as { pKey?: string })?.pKey ||
          (entityData as { label?: string })?.label ||
          (typeof entityData === "string" ? entityData : "");
        if (entityName && typeof entityName === "string") {
          clearForwardStack();
          const slug = encodeURIComponent(createSlug(entityName));
          const entityCategory =
            typeof entityData === "object" && entityData !== null
              ? (entityData as { category?: string }).category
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
              (entityName.includes(",") ? entityName.split(",")[0].trim() : "");
            const countryVal =
              obj?.country ||
              (entityName.includes(",")
                ? entityName.split(",").slice(1).join(",").trim()
                : entityName.trim());
            if (cityVal) searchParams.set("city", String(cityVal).toUpperCase());
            if (countryVal) {
              searchParams.set("country", String(countryVal).toUpperCase());
            }
            navigate(`/challenges?${searchParams.toString()}`, {
              state: {
                customIdx: (location.state?.customIdx || 0) + 1,
              },
              replace: false,
            });
            return;
          }

          // Strip entity-scoped URL params (tab/sort/compare/q/mode/etc.) while preserving global eventType
          const search = stripEntityScopedParams(location.search);

          navigate(`/${prefix}/${slug}${search}`, {
            state: {
              backgroundLocation: location,
              customIdx: (location.state?.customIdx || 0) + 1,
            },
            replace: false,
          });
        }
      } catch (e) {
        console.error("Navigation error:", e);
      }
    },
    [navigate, location],
  );

  const closeModals = useCallback(() => {
    try {
      clearForwardStack();
      useAppStore.getState().setActiveSkillId(null);
      let current = location;
      while (current.state && current.state.backgroundLocation) {
        current = current.state.backgroundLocation;
      }

      let rootPath = current.pathname;
      const segments = rootPath.split("/").filter(Boolean);
      if (
        segments.length > 1 &&
        ["players", "challenges", "setters", "teams", "gyms", "regions"].includes(segments[0])
      ) {
        rootPath = segments[0] === "regions" ? "/rankings" : `/${segments[0]}`;
      }

      navigate(`${rootPath}${current.search}`, { replace: false, state: {} });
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

  return useMemo(
    () => ({
      navigateToEntity,
      closeModals,
      goBackOne,
      canGoForward,
      goForwardOne,
      prefetchEntity,
    }),
    [navigateToEntity, closeModals, goBackOne, canGoForward, goForwardOne, prefetchEntity],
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
    // Fallback against cMet keys for diacritic / legacy keys not yet in masterSkillList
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
    const foundRegion = (locationsSource || []).find(
      (l) =>
        createSlug(l.name) === slugKey ||
        normalizeName(l.name) === normalizedKey ||
        (!l.city &&
          l.country &&
          (createSlug(l.country) === slugKey ||
            normalizeName(l.country) === normalizedKey)),
    );
    return {
      type: "region",
      data: foundRegion
        ? { ...foundRegion }
        : { name: searchKey.toUpperCase() },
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
    let currentLoc: { pathname: string; state?: { backgroundLocation?: unknown } } | null = {
      pathname: locationPathname,
      state: locationState as { backgroundLocation?: unknown } | undefined,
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
        history.unshift(data);
      }
      if (currentLoc.state && currentLoc.state.backgroundLocation) {
        currentLoc = currentLoc.state.backgroundLocation as {
          pathname: string;
          state?: { backgroundLocation?: unknown };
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
