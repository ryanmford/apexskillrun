import { useCallback, useEffect, useRef } from "react";
import { idbKv } from "../lib/idb-kv";
import { CONFIG, normalizeName, slugify, trackEvent } from "../lib/core-utils";
import { useDataStore } from "../store/useDataStore";
import { validateMinimumFeedIntegrity } from "../lib/asr-client-stats";
import {
  dehydrateSnapshot,
  extractWeeklySendActivity,
  hydrateSnapshot,
  isDegradedSnapshotUpdate,
  type PlayerDetailPayload,
  type ChallengeDetailPayload,
} from "../lib/asr-snapshot";
import type { ASRDataContext } from "../types";

export let dataWorker: Worker | null = null;
const WORKER_IDLE_TERMINATE_MS = 30_000;
let activeWorkerTasks = 0;
let workerIdleTimer: ReturnType<typeof setTimeout> | null = null;

function clearWorkerIdleTimer(): void {
  if (workerIdleTimer !== null) {
    clearTimeout(workerIdleTimer);
    workerIdleTimer = null;
  }
}

function scheduleWorkerIdleTerminate(): void {
  clearWorkerIdleTimer();
  if (activeWorkerTasks > 0 || !dataWorker) return;
  workerIdleTimer = setTimeout(() => {
    workerIdleTimer = null;
    if (activeWorkerTasks === 0 && dataWorker) {
      try {
        dataWorker.terminate();
      } catch {
        // Ignore worker termination errors
      }
      dataWorker = null;
    }
  }, WORKER_IDLE_TERMINATE_MS);
}

function getDataWorker(): Worker | null {
  clearWorkerIdleTimer();
  if (dataWorker) return dataWorker;
  if (typeof Worker !== "undefined") {
    try {
      dataWorker = new Worker(new URL("../workers/dataWorker", import.meta.url), {
        type: "module",
      });
    } catch {
      dataWorker = null;
    }
  }
  return dataWorker;
}

export function retainDataWorker(): Worker | null {
  const worker = getDataWorker();
  if (worker) {
    activeWorkerTasks += 1;
    clearWorkerIdleTimer();
  }
  return worker;
}

export function releaseDataWorker(): void {
  activeWorkerTasks = Math.max(0, activeWorkerTasks - 1);
  scheduleWorkerIdleTerminate();
}

let latestComputeReqId = 0;
const STATIC_SNAPSHOT_FRESH_MS = CONFIG.REFRESH_INTERVAL || 5 * 60 * 1000;
const VISIBILITY_THROTTLE_MS = 90 * 1000;
const SNAPSHOT_ETAG_KEY = `${CONFIG.SNAPSHOT_KEY}_etag`;
const ETAG_HINT_STORAGE_KEY = "asr_etag_hint_v1";
const LIVE_SYNC_STAMP_KEY = `${CONFIG.SNAPSHOT_KEY}_live_sync_ts`;
const RAW_CSV_HASH_KEY = `${CONFIG.SNAPSHOT_KEY}_raw_csv_hash_v1`;
const DETAIL_CACHE_KEY = "asr_entity_detail_cache_v2";
const MAX_DETAIL_CACHE_ITEMS = 40;
const PREFETCH_DEBOUNCE_MS = 130;
const MAX_CONCURRENT_PREFETCH = 2;

function hashCsvBundle(
  rM: string | null,
  rF: string | null,
  rLive: string | null,
  rSet: string | null,
): string {
  const parts = [rM || "", rF || "", rLive || "", rSet || ""];
  let h = 2166136261 >>> 0;
  for (let p = 0; p < parts.length; p++) {
    const s = parts[p];
    h ^= s.length;
    h = Math.imul(h, 16777619) >>> 0;
    const step = s.length > 32768 ? 3 : 1;
    for (let i = 0; i < s.length; i += step) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    const tailStart = Math.max(0, s.length - 128);
    for (let i = tailStart; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
  }
  return `${h.toString(36)}:${parts.map((x) => x.length).join(",")}`;
}

function readRawCsvHash(): string | null {
  try {
    return typeof localStorage !== "undefined"
      ? localStorage.getItem(RAW_CSV_HASH_KEY)
      : null;
  } catch {
    return null;
  }
}

function writeRawCsvHash(hash: string): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(RAW_CSV_HASH_KEY, hash);
    }
  } catch {
    // ignore storage quota or privacy mode errors
  }
}

const IS_STATIC_DEPLOY = (() => {
  try {
    return String(import.meta.env.VITE_STATIC_DEPLOY || "").toLowerCase() === "true";
  } catch {
    return false;
  }
})();

let snapshotEndpointUnavailable = IS_STATIC_DEPLOY;

async function runComputeInWorker(
  payload: {
    rM: string;
    rF: string;
    rLive: string;
    rSet: string;
    hasTotalError: boolean;
    hasPartialError: boolean;
  },
  requestId: number,
  timeoutMs = 15000,
): Promise<ASRDataContext> {
  const worker = retainDataWorker();
  if (worker) {
    try {
      const workerResult = await new Promise<ASRDataContext>((resolve, reject) => {
        let settled = false;
        const cleanup = () => {
          clearTimeout(timer);
          worker.removeEventListener("message", onMessage);
          worker.removeEventListener("error", onError);
        };
        const onMessage = (e: MessageEvent) => {
          if (e.data?.requestId !== requestId) return;
          if (e.data?.type === "COMPUTE_ALL_READY") {
            if (settled) return;
            settled = true;
            cleanup();
            resolve(e.data.payload as ASRDataContext);
          } else if (e.data?.type === "COMPUTE_ERROR") {
            if (settled) return;
            settled = true;
            cleanup();
            reject(new Error(e.data.error || "Worker compute failed"));
          }
        };
        const onError = (err: ErrorEvent) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new Error(err.message || "Worker runtime error"));
        };
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new Error(`Worker compute timed out after ${timeoutMs}ms`));
        }, timeoutMs);

        worker.addEventListener("message", onMessage);
        worker.addEventListener("error", onError);
        worker.postMessage({
          type: "PROCESS_AND_COMPUTE",
          requestId,
          payload,
        });
      });
      return workerResult;
    } catch (workerErr) {
      console.warn(
        "Web Worker compute unavailable; falling back to main thread:",
        workerErr,
      );
    } finally {
      releaseDataWorker();
    }
  }

  const mod = await import("../lib/asr-data-compute");
  return mod.computeAllState(payload) as ASRDataContext;
}

function getBaseUrl(): string {
  try {
    return import.meta.env.BASE_URL || "/";
  } catch {
    return "/";
  }
}

interface DetailCacheEntry<T> {
  snapshotStamp: number;
  payload: T;
  touchedAt: number;
}

const inFlightDetailPromises = new Map<string, Promise<boolean>>();
const inFlightPrefetchPromises = new Map<string, Promise<void>>();
const inMemoryPlayerDetails = new Map<string, PlayerDetailPayload>();
const inMemoryChallengeDetails = new Map<string, ChallengeDetailPayload>();
const prefetchTimers = new Map<string, ReturnType<typeof setTimeout>>();
let activePrefetchCount = 0;
let inFlightFullPromote: Promise<boolean> | null = null;

interface PrimedInitialSnapshot {
  kind: "api-dir" | "api-full" | "static-dir";
  etagHint: string | null;
  promise: Promise<Response>;
}

let primedInitialSnapshot: PrimedInitialSnapshot | null = null;

function readSyncEtagHint(): string | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage.getItem(ETAG_HINT_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeSyncEtagHint(etag: string | null | undefined): void {
  if (!etag) return;
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(ETAG_HINT_STORAGE_KEY, etag);
    }
  } catch {
    // ignore quota or privacy mode errors
  }
}

function clearSyncEtagHint(): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(ETAG_HINT_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

function readLiveSyncStamp(): number {
  try {
    if (typeof localStorage === "undefined") return 0;
    const raw = Number(localStorage.getItem(LIVE_SYNC_STAMP_KEY) || 0);
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
  } catch {
    return 0;
  }
}

function writeLiveSyncStamp(ts: number): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(LIVE_SYNC_STAMP_KEY, String(ts));
    }
  } catch {
    // ignore quota or privacy mode errors
  }
}

function waitForIdleSlot(timeoutMs = 1200): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  return new Promise((resolve) => {
    const win = window as Window & {
      requestIdleCallback?: (
        cb: () => void,
        opts?: { timeout: number },
      ) => number;
    };
    if (typeof win.requestIdleCallback === "function") {
      win.requestIdleCallback(() => resolve(), { timeout: timeoutMs });
    } else {
      window.setTimeout(resolve, 120);
    }
  });
}

/**
 * Starts the initial snapshot network request in `main.tsx` before React mounts
 * so network RTT overlaps JS bundle evaluation and IndexedDB cache lookup.
 */
export function primeInitialSnapshotFetch(): void {
  if (
    typeof window === "undefined" ||
    typeof fetch !== "function" ||
    primedInitialSnapshot
  ) {
    return;
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return;
  }
  try {
    if (IS_STATIC_DEPLOY) {
      const base = getBaseUrl();
      const promise = fetch(`${base}snapshot-directory.json`, {
        headers: { Accept: "application/json" },
        cache: "no-cache",
      });
      promise.catch(() => {});
      primedInitialSnapshot = { kind: "static-dir", etagHint: null, promise };
    } else {
      const etagHint = readSyncEtagHint();
      if (etagHint) {
        const promise = fetch("/api/snapshot?full=1", {
          headers: { Accept: "application/json", "If-None-Match": etagHint },
          cache: "no-cache",
        });
        promise.catch(() => {});
        primedInitialSnapshot = { kind: "api-full", etagHint, promise };
      } else {
        const promise = fetch("/api/snapshot", {
          headers: { Accept: "application/json" },
          cache: "no-cache",
        });
        promise.catch(() => {});
        primedInitialSnapshot = { kind: "api-dir", etagHint: null, promise };
      }
    }
  } catch {
    primedInitialSnapshot = null;
  }
}

const SAFE_PRIME_SLUG_REGEX = /^[a-z0-9][a-z0-9-]{0,99}$/i;
let hasPrimedInitialEntity = false;

/**
 * Starts the deep-linked Player/Setter or Challenge detail JSON fetch in `main.tsx`
 * in parallel with `snapshot-directory.json` and React mount, eliminating a sequential RTT.
 */
export function primeInitialEntityDetailFetch(
  target: { kind: "player" | "challenge"; slug: string } | null,
): void {
  if (
    !target ||
    hasPrimedInitialEntity ||
    typeof window === "undefined" ||
    typeof fetch !== "function"
  ) {
    return;
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return;
  }
  // Returning non-static visitors with a valid ETag hint already prime `/api/snapshot?full=1`
  if (!IS_STATIC_DEPLOY && Boolean(readSyncEtagHint())) {
    return;
  }
  const cleanSlug = slugify(target.slug) || normalizeName(target.slug);
  if (!cleanSlug || !SAFE_PRIME_SLUG_REGEX.test(cleanSlug)) {
    return;
  }
  hasPrimedInitialEntity = true;
  if (target.kind === "player") {
    void fetchPlayerDetail(cleanSlug);
  } else {
    void fetchChallengeDetail(cleanSlug);
  }
}

function consumePrimedSnapshot(
  expectedKind: PrimedInitialSnapshot["kind"],
): PrimedInitialSnapshot | null {
  if (!primedInitialSnapshot || primedInitialSnapshot.kind !== expectedKind) {
    return null;
  }
  const entry = primedInitialSnapshot;
  primedInitialSnapshot = null;
  return entry;
}

function rememberPlayerDetail(normKey: string, payload: PlayerDetailPayload) {
  inMemoryPlayerDetails.delete(normKey);
  inMemoryPlayerDetails.set(normKey, payload);
  if (inMemoryPlayerDetails.size > MAX_DETAIL_CACHE_ITEMS) {
    const oldest = inMemoryPlayerDetails.keys().next().value;
    if (oldest) inMemoryPlayerDetails.delete(oldest);
  }
}

function rememberChallengeDetail(routeSlug: string, payload: ChallengeDetailPayload) {
  inMemoryChallengeDetails.delete(routeSlug);
  inMemoryChallengeDetails.set(routeSlug, payload);
  if (inMemoryChallengeDetails.size > MAX_DETAIL_CACHE_ITEMS) {
    const oldest = inMemoryChallengeDetails.keys().next().value;
    if (oldest) inMemoryChallengeDetails.delete(oldest);
  }
}

function applyPromotedFullSnapshot(
  rawSnap: ASRDataContext,
  hydratedSnap: ASRDataContext,
): boolean {
  const current = useDataStore.getState();
  if (current.snapshotKind === "full") return true;

  const hasCurrentData = current.data.length > 0 || current.masterSkillList.length > 0;
  if (hasCurrentData) {
    const check = isDegradedSnapshotUpdate(current, hydratedSnap);
    if (check.degraded) {
      console.warn("Skipped degraded full snapshot promotion:", check.reason);
      return false;
    }
  }

  const currentTs = Number(current.lastUpdated || 0);
  const incomingTs = Number(hydratedSnap.lastUpdated || 0);

  if (!hasCurrentData || incomingTs >= currentTs) {
    useDataStore.getState().setData({
      ...hydratedSnap,
      snapshotKind: "full",
      isLoading: false,
    });
    idbKv.setItem(CONFIG.SNAPSHOT_KEY, rawSnap).catch(() => {});
    return true;
  }

  // Current directory state is newer than the static full snapshot: backfill only missing
  // detail maps (perfs + send histories) without regressing fresher rankings/KPIs/timestamps.
  useDataStore.setState((prev) => ({
    snapshotKind: "full",
    atPerfs: { ...(hydratedSnap.atPerfs || {}), ...(prev.atPerfs || {}) },
    season26Perfs: {
      ...(hydratedSnap.season26Perfs || {}),
      ...(prev.season26Perfs || {}),
    },
    skillRunsHistory: {
      ...(hydratedSnap.skillRunsHistory || {}),
      ...(prev.skillRunsHistory || {}),
    },
    skillRecords_M_AT: {
      ...(hydratedSnap.skillRecords_M_AT || {}),
      ...(prev.skillRecords_M_AT || {}),
    },
    skillRecords_F_AT: {
      ...(hydratedSnap.skillRecords_F_AT || {}),
      ...(prev.skillRecords_F_AT || {}),
    },
    skillRecords_M_2026: {
      ...(hydratedSnap.skillRecords_M_2026 || {}),
      ...(prev.skillRecords_M_2026 || {}),
    },
    skillRecords_F_2026: {
      ...(hydratedSnap.skillRecords_F_2026 || {}),
      ...(prev.skillRecords_F_2026 || {}),
    },
    weeklySendActivity:
      prev.weeklySendActivity && prev.weeklySendActivity.length > 0
        ? prev.weeklySendActivity
        : hydratedSnap.weeklySendActivity,
  }));
  return true;
}

export async function promoteToFullSnapshot(): Promise<boolean> {
  const store = useDataStore.getState();
  if (store.snapshotKind === "full") return true;
  if (inFlightFullPromote) return inFlightFullPromote;

  inFlightFullPromote = (async () => {
    try {
      if (!snapshotEndpointUnavailable) {
        const res = await fetch("/api/snapshot?full=1", {
          headers: { Accept: "application/json" },
        });
        const ct = (res.headers.get("content-type") || "").toLowerCase();
        if (res.ok && ct.includes("application/json")) {
          const rawSnap = (await res.json()) as ASRDataContext;
          if (rawSnap && Array.isArray(rawSnap.data) && rawSnap.data.length > 0) {
            const snap = hydrateSnapshot(rawSnap);
            const applied = applyPromotedFullSnapshot(rawSnap, snap);
            const newEtag = res.headers.get("etag");
            if (applied && newEtag) {
              writeSyncEtagHint(newEtag);
              idbKv.setItem(SNAPSHOT_ETAG_KEY, newEtag).catch(() => {});
            }
            if (applied) return true;
          }
        }
      }

      const base = getBaseUrl();
      const staticRes = await fetch(`${base}snapshot.json`, {
        headers: { Accept: "application/json" },
      });
      const staticCt = (staticRes.headers.get("content-type") || "").toLowerCase();
      if (staticRes.ok && staticCt.includes("application/json")) {
        const rawPrebuilt = (await staticRes.json()) as ASRDataContext;
        if (rawPrebuilt && Array.isArray(rawPrebuilt.data) && rawPrebuilt.data.length > 0) {
          const prebuilt = hydrateSnapshot(rawPrebuilt);
          return applyPromotedFullSnapshot(rawPrebuilt, prebuilt);
        }
      }
      return false;
    } catch {
      return false;
    } finally {
      inFlightFullPromote = null;
    }
  })();

  return inFlightFullPromote;
}

async function readDetailCache<T>(cacheKey: string): Promise<T | null> {
  try {
    const store = (await idbKv.getItem(DETAIL_CACHE_KEY)) as Record<
      string,
      DetailCacheEntry<T>
    > | null;
    if (!store || !store[cacheKey]) return null;
    const entry = store[cacheKey];
    const currentStamp = Number(useDataStore.getState().lastUpdated || 0);
    if (
      currentStamp > 0 &&
      entry.snapshotStamp > 0 &&
      entry.snapshotStamp !== currentStamp
    ) {
      return null;
    }
    entry.touchedAt = Date.now();
    idbKv.setItem(DETAIL_CACHE_KEY, store).catch(() => {});
    return entry.payload;
  } catch {
    return null;
  }
}

async function writeDetailCache<T>(cacheKey: string, payload: T): Promise<void> {
  try {
    const store =
      ((await idbKv.getItem(DETAIL_CACHE_KEY)) as Record<
        string,
        DetailCacheEntry<T>
      > | null) || {};
    const snapshotStamp = Number(useDataStore.getState().lastUpdated || 0);
    store[cacheKey] = {
      snapshotStamp,
      payload,
      touchedAt: Date.now(),
    };

    const keys = Object.keys(store);
    if (keys.length > MAX_DETAIL_CACHE_ITEMS) {
      keys
        .sort((a, b) => (store[a]?.touchedAt || 0) - (store[b]?.touchedAt || 0))
        .slice(0, keys.length - MAX_DETAIL_CACHE_ITEMS)
        .forEach((k) => delete store[k]);
    }
    await idbKv.setItem(DETAIL_CACHE_KEY, store);
  } catch {
    // ignore cache write failure
  }
}

async function fetchJsonDetail<T>(
  apiPath: string,
  staticPath: string,
): Promise<T | null> {
  const urls = snapshotEndpointUnavailable ? [staticPath] : [apiPath, staticPath];
  for (const url of urls) {
    try {
      const res = await fetch(url, {
        headers: { Accept: "application/json" },
      });
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      if (!res.ok || !ct.includes("application/json")) {
        if (url === apiPath && (res.status === 404 || !ct.includes("application/json"))) {
          snapshotEndpointUnavailable = true;
        }
        continue;
      }
      return (await res.json()) as T;
    } catch {
      // try next fallback URL
    }
  }
  return null;
}

function isStoreFullyHydrated(store: ReturnType<typeof useDataStore.getState>): boolean {
  return (
    store.snapshotKind === "full" &&
    (store.data.length > 0 || store.masterSkillList.length > 0)
  );
}

export async function fetchPlayerDetail(slugOrKey: string): Promise<boolean> {
  const normKey = normalizeName(slugOrKey);
  if (!normKey) return false;

  const store = useDataStore.getState();
  if (isStoreFullyHydrated(store) || store.hydratedPlayers[normKey]) {
    return true;
  }

  const memHit = inMemoryPlayerDetails.get(normKey);
  if (memHit && memHit.pKey) {
    store.hydratePlayerDetail(memHit);
    return true;
  }

  const cacheKey = `player:${normKey}`;
  const existingPromise = inFlightDetailPromises.get(cacheKey);
  if (existingPromise) return existingPromise;

  const promise = (async () => {
    store.setDetailStatus(cacheKey, true);
    try {
      const cached = await readDetailCache<PlayerDetailPayload>(cacheKey);
      if (cached && cached.pKey) {
        rememberPlayerDetail(normKey, cached);
        useDataStore.getState().hydratePlayerDetail(cached);
        useDataStore.getState().setDetailStatus(cacheKey, false);
        return true;
      }

      const currentStore = useDataStore.getState();
      const displayName =
        currentStore.atMet?.[normKey]?.name ||
        currentStore.setterMet?.[normKey]?.name ||
        slugOrKey;
      const routeSlug = slugify(displayName) || normKey;
      const base = getBaseUrl();

      const payload = await fetchJsonDetail<PlayerDetailPayload>(
        `/api/players/${encodeURIComponent(routeSlug)}`,
        `${base}data/players/${encodeURIComponent(routeSlug)}.json`,
      );

      if (payload && payload.pKey) {
        rememberPlayerDetail(normKey, payload);
        useDataStore.getState().hydratePlayerDetail(payload);
        useDataStore.getState().setDetailStatus(cacheKey, false);
        writeDetailCache(cacheKey, payload).catch(() => {});
        return true;
      }

      useDataStore.getState().setDetailStatus(cacheKey, false);
      return false;
    } catch {
      useDataStore.getState().setDetailStatus(cacheKey, false);
      return false;
    } finally {
      inFlightDetailPromises.delete(cacheKey);
    }
  })();

  inFlightDetailPromises.set(cacheKey, promise);
  return promise;
}

export async function fetchChallengeDetail(
  slugOrName: string,
): Promise<boolean> {
  const upperName = String(slugOrName || "").trim().toUpperCase();
  const routeSlug = slugify(slugOrName) || normalizeName(slugOrName);
  if (!routeSlug) return false;

  const store = useDataStore.getState();
  if (isStoreFullyHydrated(store) || store.hydratedChallenges[upperName]) {
    return true;
  }

  const memHit = inMemoryChallengeDetails.get(routeSlug);
  if (memHit && memHit.cName) {
    store.hydrateChallengeDetail(memHit);
    return true;
  }

  const cacheKey = `challenge:${routeSlug}`;
  const existingPromise = inFlightDetailPromises.get(cacheKey);
  if (existingPromise) return existingPromise;

  const promise = (async () => {
    store.setDetailStatus(cacheKey, true);
    try {
      const cached = await readDetailCache<ChallengeDetailPayload>(cacheKey);
      if (cached && cached.cName) {
        rememberChallengeDetail(routeSlug, cached);
        useDataStore.getState().hydrateChallengeDetail(cached);
        useDataStore.getState().setDetailStatus(cacheKey, false);
        return true;
      }

      const base = getBaseUrl();
      const payload = await fetchJsonDetail<ChallengeDetailPayload>(
        `/api/challenges/${encodeURIComponent(routeSlug)}`,
        `${base}data/challenges/${encodeURIComponent(routeSlug)}.json`,
      );

      if (payload && payload.cName) {
        rememberChallengeDetail(routeSlug, payload);
        useDataStore.getState().hydrateChallengeDetail(payload);
        useDataStore.getState().setDetailStatus(cacheKey, false);
        writeDetailCache(cacheKey, payload).catch(() => {});
        return true;
      }

      useDataStore.getState().setDetailStatus(cacheKey, false);
      return false;
    } catch {
      useDataStore.getState().setDetailStatus(cacheKey, false);
      return false;
    } finally {
      inFlightDetailPromises.delete(cacheKey);
    }
  })();

  inFlightDetailPromises.set(cacheKey, promise);
  return promise;
}

async function warmPlayerCacheOnly(slugOrKey: string): Promise<void> {
  const normKey = normalizeName(slugOrKey);
  if (!normKey || inMemoryPlayerDetails.has(normKey)) return;
  const store = useDataStore.getState();
  if (isStoreFullyHydrated(store) || store.hydratedPlayers[normKey]) return;

  const cacheKey = `player:${normKey}`;
  if (inFlightPrefetchPromises.has(cacheKey) || inFlightDetailPromises.has(cacheKey)) return;

  const task = (async () => {
    try {
      const cached = await readDetailCache<PlayerDetailPayload>(cacheKey);
      if (cached && cached.pKey) {
        rememberPlayerDetail(normKey, cached);
        return;
      }
      const currentStore = useDataStore.getState();
      const displayName =
        currentStore.atMet?.[normKey]?.name ||
        currentStore.setterMet?.[normKey]?.name ||
        slugOrKey;
      const routeSlug = slugify(displayName) || normKey;
      const base = getBaseUrl();
      const payload = await fetchJsonDetail<PlayerDetailPayload>(
        `/api/players/${encodeURIComponent(routeSlug)}`,
        `${base}data/players/${encodeURIComponent(routeSlug)}.json`,
      );
      if (payload && payload.pKey) {
        rememberPlayerDetail(normKey, payload);
        writeDetailCache(cacheKey, payload).catch(() => {});
      }
    } finally {
      inFlightPrefetchPromises.delete(cacheKey);
    }
  })();

  inFlightPrefetchPromises.set(cacheKey, task);
  return task;
}

async function warmChallengeCacheOnly(slugOrName: string): Promise<void> {
  const routeSlug = slugify(slugOrName) || normalizeName(slugOrName);
  const upperName = String(slugOrName || "").trim().toUpperCase();
  if (!routeSlug || inMemoryChallengeDetails.has(routeSlug)) return;
  const store = useDataStore.getState();
  if (isStoreFullyHydrated(store) || store.hydratedChallenges[upperName]) return;

  const cacheKey = `challenge:${routeSlug}`;
  if (inFlightPrefetchPromises.has(cacheKey) || inFlightDetailPromises.has(cacheKey)) return;

  const task = (async () => {
    try {
      const cached = await readDetailCache<ChallengeDetailPayload>(cacheKey);
      if (cached && cached.cName) {
        rememberChallengeDetail(routeSlug, cached);
        return;
      }
      const base = getBaseUrl();
      const payload = await fetchJsonDetail<ChallengeDetailPayload>(
        `/api/challenges/${encodeURIComponent(routeSlug)}`,
        `${base}data/challenges/${encodeURIComponent(routeSlug)}.json`,
      );
      if (payload && payload.cName) {
        rememberChallengeDetail(routeSlug, payload);
        writeDetailCache(cacheKey, payload).catch(() => {});
      }
    } finally {
      inFlightPrefetchPromises.delete(cacheKey);
    }
  })();

  inFlightPrefetchPromises.set(cacheKey, task);
  return task;
}

export function prefetchPlayerDetail(slugOrKey: string): void {
  const normKey = normalizeName(slugOrKey);
  if (!normKey || inMemoryPlayerDetails.has(normKey)) return;
  const store = useDataStore.getState();
  if (store.snapshotKind === "full" || store.hydratedPlayers[normKey]) return;

  const timerKey = `p:${normKey}`;
  if (prefetchTimers.has(timerKey)) return;

  const timer = setTimeout(() => {
    prefetchTimers.delete(timerKey);
    if (activePrefetchCount >= MAX_CONCURRENT_PREFETCH) return;
    activePrefetchCount++;
    warmPlayerCacheOnly(slugOrKey).finally(() => {
      activePrefetchCount = Math.max(0, activePrefetchCount - 1);
    });
  }, PREFETCH_DEBOUNCE_MS);
  prefetchTimers.set(timerKey, timer);
}

export function cancelPrefetchPlayerDetail(slugOrKey?: string): void {
  if (typeof slugOrKey === "string" && slugOrKey.trim()) {
    const normKey = normalizeName(slugOrKey);
    const timerKey = `p:${normKey}`;
    const timer = prefetchTimers.get(timerKey);
    if (timer) {
      clearTimeout(timer);
      prefetchTimers.delete(timerKey);
    }
    return;
  }
  for (const [key, timer] of prefetchTimers.entries()) {
    if (key.startsWith("p:")) {
      clearTimeout(timer);
      prefetchTimers.delete(key);
    }
  }
}

export function prefetchChallengeDetail(slugOrName: string): void {
  const routeSlug = slugify(slugOrName) || normalizeName(slugOrName);
  const upperName = String(slugOrName || "").trim().toUpperCase();
  if (!routeSlug || inMemoryChallengeDetails.has(routeSlug)) return;
  const store = useDataStore.getState();
  if (store.snapshotKind === "full" || store.hydratedChallenges[upperName]) {
    return;
  }

  const timerKey = `c:${routeSlug}`;
  if (prefetchTimers.has(timerKey)) return;

  const timer = setTimeout(() => {
    prefetchTimers.delete(timerKey);
    if (activePrefetchCount >= MAX_CONCURRENT_PREFETCH) return;
    activePrefetchCount++;
    warmChallengeCacheOnly(slugOrName).finally(() => {
      activePrefetchCount = Math.max(0, activePrefetchCount - 1);
    });
  }, PREFETCH_DEBOUNCE_MS);
  prefetchTimers.set(timerKey, timer);
}

export function cancelPrefetchChallengeDetail(slugOrName?: string): void {
  if (typeof slugOrName === "string" && slugOrName.trim()) {
    const routeSlug = slugify(slugOrName) || normalizeName(slugOrName);
    const timerKey = `c:${routeSlug}`;
    const timer = prefetchTimers.get(timerKey);
    if (timer) {
      clearTimeout(timer);
      prefetchTimers.delete(timerKey);
    }
    return;
  }
  for (const [key, timer] of prefetchTimers.entries()) {
    if (key.startsWith("c:")) {
      clearTimeout(timer);
      prefetchTimers.delete(key);
    }
  }
}

export const useFetchASRData = () => {
  const setData = useDataStore((s) => s.setData);
  const setFetchStatus = useDataStore((s) => s.setFetchStatus);
  const refreshTrigger = useDataStore((s) => s.refreshTrigger);
  const inFlightRef = useRef(false);
  const lastSyncAtRef = useRef(0);

  const fetchData = useCallback(
    async (isInitialFetch: boolean = true, forceRefresh: boolean = false) => {
      if (inFlightRef.current && !forceRefresh) return;
      inFlightRef.current = true;
      setFetchStatus({ isSyncing: true, hasError: false });

      const LEGACY_RAW_CSV_KEY = `${CONFIG.SNAPSHOT_KEY}_raw_csvs`;

      try {
        let restored = useDataStore.getState().data.length > 0;
        let restoredFromLocalCache = restored;

        if (isInitialFetch) {
          // Lazily reclaim legacy multi-MB raw CSV IndexedDB entry in background
          idbKv.removeItem(LEGACY_RAW_CSV_KEY).catch(() => {});

          // Stage 1: IndexedDB local snapshot cache
          if (!restored) {
            try {
              const cachedSnap = (await idbKv.getItem(
                CONFIG.SNAPSHOT_KEY,
              )) as ASRDataContext | null;
              if (
                cachedSnap &&
                Array.isArray(cachedSnap.data) &&
                cachedSnap.data.length > 0
              ) {
                setData({ ...hydrateSnapshot(cachedSnap), isLoading: false });
                restored = true;
                restoredFromLocalCache = true;
              }
            } catch (e) {
              console.warn("Failed to retrieve snapshot from localforage:", e);
            }
          }

          if (!restored) {
            // IndexedDB was cold or evicted by the browser: purge any stale localStorage ETag hint
            // so subsequent boots don't trigger empty 304 responses without local cached data.
            clearSyncEtagHint();
            idbKv.removeItem(SNAPSHOT_ETAG_KEY).catch(() => {});
            setFetchStatus({ isLoading: true });
          } else {
            setFetchStatus({ isLoading: false, isSyncing: true });
          }
        }

        // If offline and already hydrated, skip live fetch cleanly
        if (typeof navigator !== "undefined" && navigator.onLine === false) {
          const alreadyHydrated = useDataStore.getState().data.length > 0;
          setFetchStatus({
            isLoading: false,
            isSyncing: false,
            hasError: !alreadyHydrated,
          });
          return;
        }

        // Stage 3a: Server Split-Snapshot API fast-path (directory cold paint -> full background upgrade + ETag 304)
        if (!snapshotEndpointUnavailable) {
          try {
            let apiUnavailable = false;
            let paintedDirThisTurn = false;
            if (!restored && isInitialFetch && !forceRefresh) {
              // If main.tsx primed /api/snapshot?full=1 from a stale ETag hint before IDB eviction was detected,
              // reuse it directly if it returned 200 OK JSON (saving 2 RTTs), or discard if 304 and fall through.
              const orphanPrimedFull = consumePrimedSnapshot("api-full");
              if (orphanPrimedFull) {
                try {
                  const fullRes = await orphanPrimedFull.promise;
                  const fullCt = (fullRes.headers.get("content-type") || "").toLowerCase();
                  if (fullRes.status === 200 && fullCt.includes("application/json")) {
                    const rawSnap = (await fullRes.json()) as ASRDataContext;
                    if (rawSnap && Array.isArray(rawSnap.data) && rawSnap.data.length > 0) {
                      const snap = hydrateSnapshot(rawSnap);
                      const newEtag = fullRes.headers.get("etag");
                      setData({ ...snap, snapshotKind: "full", isLoading: false });
                      setFetchStatus({
                        isLoading: false,
                        isSyncing: false,
                        hasError: false,
                        hasPartialError: Boolean(snap.hasPartialError),
                      });
                      idbKv.setItem(CONFIG.SNAPSHOT_KEY, rawSnap).catch(() => {});
                      if (newEtag) {
                        writeSyncEtagHint(newEtag);
                        idbKv.setItem(SNAPSHOT_ETAG_KEY, newEtag).catch(() => {});
                      }
                      return;
                    }
                  }
                } catch {
                  // Fall through to directory -> full fetch
                }
              }

              const primedDir = consumePrimedSnapshot("api-dir");
              const dirRes = primedDir
                ? await primedDir.promise
                : await fetch("/api/snapshot", {
                    headers: { Accept: "application/json" },
                    cache: "no-cache",
                  });
              const dirCt = (dirRes.headers.get("content-type") || "").toLowerCase();
              if (dirRes.ok && dirCt.includes("application/json")) {
                const rawDir = (await dirRes.json()) as ASRDataContext;
                if (rawDir && Array.isArray(rawDir.data) && rawDir.data.length > 0) {
                  const dirSnap = hydrateSnapshot(rawDir);
                  setData({ ...dirSnap, snapshotKind: "directory", isLoading: false });
                  setFetchStatus({ isLoading: false, isSyncing: true, hasError: false });
                  restored = true;
                  paintedDirThisTurn = true;
                }
              } else if (dirRes.status === 404 || !dirCt.includes("application/json")) {
                apiUnavailable = true;
                snapshotEndpointUnavailable = true;
              }
            } else if (!restored && isInitialFetch && forceRefresh) {
              const dirRes = await fetch("/api/snapshot", {
                headers: { Accept: "application/json" },
                cache: "no-store",
              });
              const dirCt = (dirRes.headers.get("content-type") || "").toLowerCase();
              if (dirRes.ok && dirCt.includes("application/json")) {
                const rawDir = (await dirRes.json()) as ASRDataContext;
                if (rawDir && Array.isArray(rawDir.data) && rawDir.data.length > 0) {
                  const dirSnap = hydrateSnapshot(rawDir);
                  setData({ ...dirSnap, snapshotKind: "directory", isLoading: false });
                  setFetchStatus({ isLoading: false, isSyncing: true, hasError: false });
                  restored = true;
                  paintedDirThisTurn = true;
                }
              } else if (dirRes.status === 404 || !dirCt.includes("application/json")) {
                apiUnavailable = true;
                snapshotEndpointUnavailable = true;
              }
            }

            if (!apiUnavailable) {
              if (paintedDirThisTurn) {
                await waitForIdleSlot(1200);
              }
              const hasFullInStore = useDataStore.getState().snapshotKind === "full";
              const primedFull =
                !forceRefresh && isInitialFetch
                  ? consumePrimedSnapshot("api-full")
                  : null;

              let res: Response;
              if (primedFull && restored && hasFullInStore) {
                res = await primedFull.promise;
              } else {
                const savedEtag =
                  !forceRefresh && restored && hasFullInStore
                    ? readSyncEtagHint() ||
                      ((await idbKv.getItem(SNAPSHOT_ETAG_KEY)) as string | null)
                    : null;
                const headers: Record<string, string> = {
                  Accept: "application/json",
                };
                if (savedEtag) {
                  headers["If-None-Match"] = savedEtag;
                }
                res = await fetch("/api/snapshot?full=1", {
                  headers,
                  cache: forceRefresh ? "no-store" : "no-cache",
                });
              }

              if (res.status === 304 && restored && hasFullInStore) {
                setFetchStatus({
                  isLoading: false,
                  isSyncing: false,
                  hasError: false,
                });
                return;
              }

              if (res.status === 304 && (!restored || !hasFullInStore)) {
                res = await fetch("/api/snapshot?full=1", {
                  headers: { Accept: "application/json" },
                  cache: "no-cache",
                });
              }

              const ct = (res.headers.get("content-type") || "").toLowerCase();
              if (res.ok && ct.includes("application/json")) {
                const rawSnap = (await res.json()) as ASRDataContext;
                if (rawSnap && Array.isArray(rawSnap.data) && rawSnap.data.length > 0) {
                  const snap = hydrateSnapshot(rawSnap);
                  const newEtag = res.headers.get("etag");
                  setData({ ...snap, snapshotKind: "full", isLoading: false });
                  setFetchStatus({
                    isLoading: false,
                    isSyncing: false,
                    hasError: false,
                    hasPartialError: Boolean(snap.hasPartialError),
                  });
                  idbKv.setItem(CONFIG.SNAPSHOT_KEY, rawSnap).catch(() => {});
                  if (newEtag) {
                    writeSyncEtagHint(newEtag);
                    idbKv
                      .setItem(SNAPSHOT_ETAG_KEY, newEtag)
                      .catch(() => {});
                  }
                  return;
                }
              } else if (res.status === 404 || !ct.includes("application/json")) {
                snapshotEndpointUnavailable = true;
              }
            }
          } catch {
            // /api/snapshot unavailable (e.g. static deployment) — continue to static snapshot
          }
        }

        // Stage 3b: Prebuilt static snapshot-directory.json -> snapshot.json two-phase fast-path
        if (import.meta.env.PROD || IS_STATIC_DEPLOY) {
          if (
            !forceRefresh &&
            restored &&
            useDataStore.getState().snapshotKind === "full"
          ) {
            const existingFullTs = Math.max(
              Number(useDataStore.getState().lastUpdated || 0),
              restoredFromLocalCache ? readLiveSyncStamp() : 0,
            );
            if (
              existingFullTs > 0 &&
              Date.now() - existingFullTs < STATIC_SNAPSHOT_FRESH_MS
            ) {
              consumePrimedSnapshot("static-dir");
              setFetchStatus({
                isLoading: false,
                isSyncing: false,
                hasError: false,
              });
              return;
            }
          }

          const baseUrl = getBaseUrl();
          for (const filename of ["snapshot-directory.json", "snapshot.json"] as const) {
            const isDirFile = filename === "snapshot-directory.json";
            if (
              isDirFile &&
              (restored || useDataStore.getState().snapshotKind === "full")
            ) {
              // Discard unused static-dir prime if IndexedDB already restored full state
              consumePrimedSnapshot("static-dir");
              continue;
            }
            if (
              !isDirFile &&
              !forceRefresh &&
              restoredFromLocalCache &&
              useDataStore.getState().snapshotKind === "full"
            ) {
              // Full snapshot already restored from IndexedDB; let Stage 5 check lightweight CSVs after idle
              break;
            }
            try {
              const primedStaticDir =
                isDirFile && isInitialFetch && !forceRefresh
                  ? consumePrimedSnapshot("static-dir")
                  : null;
              const snapRes = primedStaticDir
                ? await primedStaticDir.promise
                : await fetch(`${baseUrl}${filename}`, {
                    headers: { Accept: "application/json" },
                    cache: forceRefresh ? "no-store" : "no-cache",
                  });
              if (!snapRes.ok) continue;
              const ct = (snapRes.headers.get("content-type") || "").toLowerCase();
              if (!ct.includes("application/json")) continue;

              const rawPrebuilt = (await snapRes.json()) as ASRDataContext;
              if (
                rawPrebuilt &&
                Array.isArray(rawPrebuilt.data) &&
                rawPrebuilt.data.length > 0
              ) {
                const prebuilt = hydrateSnapshot(rawPrebuilt);
                const resolvedKind =
                  isDirFile || rawPrebuilt.snapshotKind === "directory"
                    ? "directory"
                    : "full";
                const currentStore = useDataStore.getState();
                const hasExistingData =
                  currentStore.data.length > 0 ||
                  currentStore.masterSkillList.length > 0;
                const currentTs = Math.max(
                  Number(currentStore.lastUpdated || 0),
                  restoredFromLocalCache ? readLiveSyncStamp() : 0,
                );
                const prebuiltTs = Number(prebuilt.lastUpdated || 0);
                const isDegraded = hasExistingData
                  ? isDegradedSnapshotUpdate(currentStore, prebuilt).degraded
                  : false;

                // Never overwrite newer in-memory/IndexedDB data with an older static build snapshot
                const shouldApply =
                  !isDegraded &&
                  (!restored ||
                    !hasExistingData ||
                    prebuiltTs > currentTs ||
                    (resolvedKind === "full" &&
                      currentStore.snapshotKind !== "full" &&
                      prebuiltTs >= currentTs));

                if (shouldApply) {
                  setData({
                    ...prebuilt,
                    snapshotKind: resolvedKind,
                    isLoading: false,
                  });
                  restored = true;
                  if (resolvedKind === "full") {
                    idbKv
                      .setItem(CONFIG.SNAPSHOT_KEY, rawPrebuilt)
                      .catch(() => {});
                  }
                } else if (
                  !isDegraded &&
                  resolvedKind === "full" &&
                  currentStore.snapshotKind !== "full"
                ) {
                  applyPromotedFullSnapshot(rawPrebuilt, prebuilt);
                }

                const freshestTs = Math.max(
                  prebuiltTs,
                  Number(useDataStore.getState().lastUpdated || 0),
                  restoredFromLocalCache ? readLiveSyncStamp() : 0,
                );
                const isStaticFresh =
                  !forceRefresh &&
                  freshestTs > 0 &&
                  Date.now() - freshestTs < STATIC_SNAPSHOT_FRESH_MS;

                if (resolvedKind === "directory") {
                  setFetchStatus({ isLoading: false, isSyncing: true, hasError: false });
                  // Only fetch full snapshot.json if it is fresh enough to skip Stage 5 live CSV sync;
                  // otherwise proceed directly to Stage 5 (~60 KB CSVs) instead of downloading both!
                  if (isStaticFresh) {
                    await waitForIdleSlot(1200);
                    continue;
                  }
                  break;
                }

                if (isStaticFresh) {
                  setFetchStatus({
                    isLoading: false,
                    isSyncing: false,
                    hasError: false,
                  });
                  return;
                }
                break;
              }
            } catch {
              // continue to next candidate
            }
          }
        }

        // Yield an idle slot when UI is already painted on initial boot so hero video & Mapbox have priority
        if (isInitialFetch && restored && !forceRefresh) {
          await waitForIdleSlot(1200);
        }

        // Stage 5: Direct Google Sheets CSV + Web Worker fallback (lazy-loaded off cold-boot main bundle)
        const { fetchGoogleSheetCSV } = await import("../lib/asr-data");
        const safeFetch = async (gid: string, retries: number = 1) => {
          try {
            return await fetchGoogleSheetCSV(CONFIG.SPREADSHEET_ID, gid, {
              timeoutMs: 12000,
              retries,
            });
          } catch (e) {
            console.error(`Final fetch failure for sheet ${gid}:`, e);
            return null;
          }
        };

        const [rM, rF, rLive, rSet] = await Promise.all([
          safeFetch(CONFIG.SHEET_GIDS.MENS),
          safeFetch(CONFIG.SHEET_GIDS.WOMENS),
          safeFetch(CONFIG.SHEET_GIDS.LIVE),
          safeFetch(CONFIG.SHEET_GIDS.SETS),
        ]);

        const hasTotalError = rM === null && rF === null && rLive === null;
        const hasPartialError =
          !hasTotalError &&
          (rM === null || rF === null || rLive === null || rSet === null);

        const prevStore = useDataStore.getState();
        const hasHealthyCache =
          prevStore.data.length > 0 || prevStore.masterSkillList.length > 0;

        if (hasTotalError || (hasPartialError && hasHealthyCache)) {
          if (prevStore.snapshotKind === "directory") {
            void promoteToFullSnapshot();
          }
          setFetchStatus({
            isLoading: false,
            isSyncing: false,
            hasError: !hasHealthyCache,
            hasPartialError: hasPartialError,
          });
          return;
        }

        const incomingCsvHash = !hasTotalError
          ? hashCsvBundle(rM, rF, rLive, rSet)
          : "";
        if (
          !hasTotalError &&
          !hasPartialError &&
          !forceRefresh &&
          hasHealthyCache &&
          prevStore.snapshotKind === "full"
        ) {
          const prevHash = readRawCsvHash();
          if (prevHash && prevHash === incomingCsvHash) {
            writeLiveSyncStamp(Date.now());
            setFetchStatus({
              isLoading: false,
              isSyncing: false,
              hasError: false,
            });
            return;
          }
        }

        const liveReqId = ++latestComputeReqId;
        const resultingData = await runComputeInWorker(
          {
            rM: rM || "",
            rF: rF || "",
            rLive: rLive || "",
            rSet: rSet || "",
            hasTotalError,
            hasPartialError,
          },
          liveReqId,
          15000,
        );

        if (liveReqId !== latestComputeReqId) {
          return;
        }

        const currentPrev = useDataStore.getState();
        const integrity = validateMinimumFeedIntegrity(
          { rM, rF, rLive, rSet },
          resultingData,
          currentPrev.data.length > 0 ? currentPrev : null,
        );

        if (!integrity.ok && currentPrev.data.length > 0) {
          console.warn(
            "Rejected degraded live sheet update:",
            integrity.reason,
          );
          setFetchStatus({
            isLoading: false,
            isSyncing: false,
            hasPartialError: true,
          });
          return;
        }

        const enrichedData: ASRDataContext = {
          ...resultingData,
          snapshotKind: "full",
          weeklySendActivity: extractWeeklySendActivity(resultingData),
          isLoading: false,
        };

        setData(enrichedData);
        if (incomingCsvHash) {
          writeRawCsvHash(incomingCsvHash);
        }
        writeLiveSyncStamp(Date.now());
        setFetchStatus({
          isSyncing: false,
          hasError: false,
          hasPartialError,
        });

        try {
          await idbKv.setItem(
            CONFIG.SNAPSHOT_KEY,
            dehydrateSnapshot(enrichedData),
          );
        } catch (storageError) {
          console.warn(
            "Could not write cache to idbKv.",
            storageError,
          );
        }
      } catch (e: unknown) {
        const errorMessage = e instanceof Error ? e.message : "Unknown Error";
        const alreadyHydrated = useDataStore.getState().data.length > 0;
        trackEvent("exception", {
          description: "sheet_fetch_failed",
          error: errorMessage,
          fatal: !alreadyHydrated,
        });
        setFetchStatus({
          isLoading: false,
          isSyncing: false,
          hasError: !alreadyHydrated,
        });
      } finally {
        lastSyncAtRef.current = Date.now();
        inFlightRef.current = false;
      }
    },
    [setData, setFetchStatus],
  );

  useEffect(() => {
    fetchData(true, false);

    // Visibility-aware background polling: never poll hidden/backgrounded tabs
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        fetchData(false, false);
      }
    }, CONFIG.REFRESH_INTERVAL || 300000);

    const handleVisibility = () => {
      if (
        document.visibilityState === "visible" &&
        Date.now() - lastSyncAtRef.current >= VISIBILITY_THROTTLE_MS
      ) {
        fetchData(false, false);
      }
    };

    const handleOnline = () => {
      if (Date.now() - lastSyncAtRef.current >= 15000) {
        fetchData(false, false);
      }
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("online", handleOnline);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("online", handleOnline);
    };
  }, [fetchData]);

  useEffect(() => {
    if (refreshTrigger > 0) {
      fetchData(false, true);
    }
  }, [refreshTrigger, fetchData]);
};
