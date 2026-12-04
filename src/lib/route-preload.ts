import { prefetchSubmitCapabilities } from "./submission-utils";

/**
 * Speculative route-chunk preloader triggered on pointerenter/touchstart/focus
 * in desktop and mobile navigation surfaces. Deduplicated per session.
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
  hof: () => import("../components/views/ASRWallOfFame"),
  submit: () => import("../components/common/ASRSubmitModal"),
  inspector: () => import("../components/inspector/InspectorBody"),
};

export function preloadRouteChunk(routeId: string): void {
  const key = String(routeId || "").toLowerCase();
  const normalizedKey =
    key === "players" ||
    key === "teams" ||
    key === "gyms" ||
    key === "regions" ||
    key === "setters"
      ? "rankings"
      : key;

  if (normalizedKey === "submit") {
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
