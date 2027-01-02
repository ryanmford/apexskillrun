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
  submit_challenge: () => import("../components/common/submit/SubmitChallengeForm"),
  spot_pin_picker: () => import("../components/common/submit/SpotPinPicker"),
  submit_receipts: () => import("../components/common/submit/SubmitReceiptsSection"),
  submit_confirmation: () => import("../components/common/submit/SubmitConfirmation"),
  search: () => import("../components/common/ASRGlobalSearch"),
  inspector: () => import("../components/inspector/InspectorBody"),
  inspector_player: () => import("../components/inspector/PlayerDetails"),
  inspector_challenge: () => import("../components/inspector/SkillDetails"),
  video: () => import("../components/common/ASRVideoModal"),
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

export interface InitialEntityTarget {
  kind: "player" | "challenge";
  slug: string;
}

function splitCleanRouteParts(pathname: string, baseUrl: string = "/"): string[] {
  const cleanBase = (baseUrl || "/").replace(/\/+$/, "");
  let rel = String(pathname || "/");
  if (cleanBase && cleanBase !== "/" && rel.startsWith(cleanBase)) {
    rel = rel.slice(cleanBase.length) || "/";
  }
  return rel.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
}

/**
 * Extracts a deep-linked Player/Setter or Challenge slug from the initial URL
 * so `main.tsx` can prime its detail JSON request in parallel with `snapshot-directory.json`.
 */
export function resolveInitialEntityTarget(
  pathname: string,
  baseUrl: string = "/",
): InitialEntityTarget | null {
  const parts = splitCleanRouteParts(pathname, baseUrl);
  if (parts.length !== 2) return null;
  const first = (parts[0] || "").toLowerCase();
  let rawSlug = parts[1] || "";
  try {
    rawSlug = decodeURIComponent(rawSlug).trim();
  } catch {
    rawSlug = rawSlug.trim();
  }
  if (!rawSlug) return null;

  if (first === "players" || first === "setters") {
    return { kind: "player", slug: rawSlug };
  }
  if (first === "challenges" || first === "map") {
    return { kind: "challenge", slug: rawSlug };
  }
  return null;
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

export function isUnbundledDevServer(): boolean {
  try {
    return Boolean(
      import.meta.env?.DEV && import.meta.env?.MODE !== "test",
    );
  } catch {
    return false;
  }
}

export function warmChunk(
  key: string,
  loader: () => Promise<unknown>,
): void {
  if (preloaded.has(key)) return;
  preloaded.add(key);
  Promise.resolve()
    .then(() => loader())
    .catch(() => {
      // Allow retry on next hover/tap if network hiccups without unhandled rejection
      preloaded.delete(key);
    });
}

export function preloadRouteChunk(
  routeId: string,
  options?: { force?: boolean },
): void {
  if (!options?.force && (isSlowConnection() || isUnbundledDevServer())) {
    return;
  }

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

  if (normalizedKey === "challenges" || normalizedKey === "spot_pin_picker") {
    ensureMapboxPreconnect();
  } else if (normalizedKey === "submit") {
    ensureMapboxPreconnect();
    void prefetchSubmitCapabilities();
  }

  const loader = ROUTE_LOADERS[normalizedKey];
  if (!loader) return;
  warmChunk(normalizedKey, loader);
}

const IDLE_WARMUP_KEYS = [
  "submit",
  "inspector",
  "inspector_challenge",
  "inspector_player",
  "video",
  "search",
  "submit_challenge",
  "submit_receipts",
  "submit_confirmation",
] as const;

/**
 * Quietly warms core modal/drawer chunks ~2.5s after mount on online, non-Save-Data connections
 * so Workbox's `asr-lazy-chunks-cache` has `ASRSubmitModal` (and its sub-tabs),
 * `InspectorBody` (`PlayerDetails` / `SkillDetails`), `ASRVideoModal`, and `ASRGlobalSearch`
 * ready before an athlete walks into a dead signal zone.
 * Skipped on unbundled Vite dev servers to prevent 200+ `.tsx` HTTP request storms against rate-limited dev proxies.
 */
export function scheduleIdleCoreChunkWarmup(): () => void {
  if (typeof window === "undefined" || isUnbundledDevServer()) {
    return () => {};
  }
  let cancelled = false;
  const timers: number[] = [];
  let idleHandle: number | null = null;

  const startStaggeredWarmup = () => {
    if (cancelled || isSlowConnection() || isUnbundledDevServer()) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    IDLE_WARMUP_KEYS.forEach((key, idx) => {
      const id = window.setTimeout(() => {
        if (cancelled || isSlowConnection() || isUnbundledDevServer()) return;
        if (typeof navigator !== "undefined" && navigator.onLine === false) return;
        preloadRouteChunk(key);
      }, idx * 300);
      timers.push(id);
    });
  };

  const bootTimer = window.setTimeout(() => {
    if (cancelled) return;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    };
    if (typeof win.requestIdleCallback === "function") {
      idleHandle = win.requestIdleCallback(startStaggeredWarmup, { timeout: 2000 });
    } else {
      startStaggeredWarmup();
    }
  }, 2500);
  timers.push(bootTimer);

  return () => {
    cancelled = true;
    for (const id of timers) {
      window.clearTimeout(id);
    }
    const win = window as Window & {
      cancelIdleCallback?: (handle: number) => void;
    };
    if (idleHandle !== null && typeof win.cancelIdleCallback === "function") {
      win.cancelIdleCallback(idleHandle);
    }
  };
}

