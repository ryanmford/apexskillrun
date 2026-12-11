import { ensureMapboxPreconnect } from "./mapbox";
import { prefetchSubmitCapabilities } from "./submission-utils";

/**
 * Speculative route-chunk preloader triggered on pointerenter/touchstart/focus
 * in desktop and mobile navigation surfaces, plus pre-hydration boot in main.tsx.
 * Deduplicated per session.
 */
const preloaded = new Set<string>();

const ROUTE_LOADERS: Record<string, () => Promise<unknown>> = {
  home: () => import("../components/views/HomeView"),
  challenges: () => import("../components/views/MapSkillsView"),
  rankings: () => import("../components/views/RankingsView"),
  players: () => import("../components/views/RankingsView"),
  teams: () => import("../components/views/RankingsView"),
  gyms: () => import("../components/views/RankingsView"),
  regions: () => import("../components/views/RankingsView"),
  setters: () => import("../components/views/RankingsView"),
  hof: () => import("../components/views/RankingsView"),
  submit: () => import("../components/common/ASRSubmitModal"),
  inspector: () => import("../components/inspector/InspectorBody"),
};

/**
 * Maps an initial browser pathname to its primary lazy route chunk key
 * (plus optional `inspector` chunk when deep-linking directly to an entity).
 */
export function resolveInitialRouteKeys(
  pathname: string,
  baseUrl: string = "/",
): string[] {
  const cleanBase = (baseUrl || "/").replace(/\/+$/, "");
  let rel = String(pathname || "/");
  if (cleanBase && cleanBase !== "/" && rel.startsWith(cleanBase)) {
    rel = rel.slice(cleanBase.length) || "/";
  }
  const parts = rel.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
  const first = (parts[0] || "").toLowerCase();

  if (!first || first === "home") {
    return ["home"];
  }
  if (first === "submit") {
    return ["home", "submit"];
  }
  if (first === "challenges" || first === "map") {
    return parts.length >= 2 ? ["challenges", "inspector"] : ["challenges"];
  }
  if (
    first === "rankings" ||
    first === "stats" ||
    first === "hof" ||
    first === "wof" ||
    first === "players" ||
    first === "setters" ||
    first === "gyms" ||
    first === "teams" ||
    first === "regions"
  ) {
    const isEntityDeepLink =
      first !== "rankings" &&
      first !== "stats" &&
      first !== "hof" &&
      first !== "wof" &&
      parts.length >= 2;
    return isEntityDeepLink ? ["rankings", "inspector"] : ["rankings"];
  }
  return [];
}

export function resolveInitialRouteKey(
  pathname: string,
  baseUrl: string = "/",
): string | null {
  return resolveInitialRouteKeys(pathname, baseUrl)[0] ?? null;
}

function isSlowConnection(): boolean {
  if (typeof navigator === "undefined") return false;
  const conn = (
    navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }
  ).connection;
  if (!conn) return false;
  if (conn.saveData) return true;
  return conn.effectiveType === "slow-2g" || conn.effectiveType === "2g";
}

export function preloadRouteChunk(
  routeId: string,
  options?: { force?: boolean },
): void {
  if (!options?.force && isSlowConnection()) return;

  const key = String(routeId || "").toLowerCase();
  const normalizedKey =
    key === "stats" ||
    key === "players" ||
    key === "teams" ||
    key === "gyms" ||
    key === "regions" ||
    key === "setters" ||
    key === "hof" ||
    key === "wof"
      ? "rankings"
      : key === "map"
        ? "challenges"
        : key;

  if (normalizedKey === "challenges") {
    ensureMapboxPreconnect();
  } else if (normalizedKey === "submit") {
    ensureMapboxPreconnect();
    void prefetchSubmitCapabilities();
  }

  if (preloaded.has(normalizedKey)) return;
  const loader = ROUTE_LOADERS[normalizedKey];
  if (!loader) return;

  preloaded.add(normalizedKey);
  void loader().catch(() => {
    // Allow retry on next hover/tap if network hiccups
    preloaded.delete(normalizedKey);
  });
}

