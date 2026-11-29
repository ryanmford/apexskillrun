import { useCallback, useEffect, useRef } from "react";
import localforage from "localforage";
import { CONFIG, trackEvent } from "../lib/asr-utils";
import { useDataStore } from "../store/useDataStore";
import { fetchGoogleSheetCSV, validateMinimumFeedIntegrity } from "../lib/asr-data";
import type { ASRDataContext } from "../types";

export let dataWorker: Worker | null = null;
if (typeof Worker !== "undefined") {
  dataWorker = new Worker(new URL("../workers/dataWorker", import.meta.url), {
    type: "module",
  });
}

let latestComputeReqId = 0;
const STATIC_SNAPSHOT_FRESH_MS = 10 * 60 * 1000; // 10 min fresh window for prebuilt static snapshot
const VISIBILITY_THROTTLE_MS = 90 * 1000; // avoid burst re-fetches on rapid tab switching

export const useFetchASRData = () => {
  const setData = useDataStore((s) => s.setData);
  const setFetchStatus = useDataStore((s) => s.setFetchStatus);
  const refreshTrigger = useDataStore((s) => s.refreshTrigger);
  const initialDataConsumed = useRef(false);
  const inFlightRef = useRef(false);
  const lastSyncAtRef = useRef(0);

  const fetchData = useCallback(
    async (isInitialFetch: boolean = true, forceRefresh: boolean = false) => {
      if (inFlightRef.current && !forceRefresh) return;
      inFlightRef.current = true;
      setFetchStatus({ isSyncing: true, hasError: false });

      const RAW_CSV_KEY = `${CONFIG.SNAPSHOT_KEY}_raw_csvs`;

      try {
        if (isInitialFetch) {
          let restored = false;

          // Stage 1: SSR Data injected into HTML
          if (!initialDataConsumed.current) {
            if (
              typeof window !== "undefined" &&
              "window" in globalThis &&
              (window as unknown as { __INITIAL_DATA__?: ASRDataContext }).__INITIAL_DATA__
            ) {
              const ssrData = (window as unknown as { __INITIAL_DATA__?: ASRDataContext })
                .__INITIAL_DATA__!;
              setData({ ...ssrData, isLoading: false });
              initialDataConsumed.current = true;
              restored = true;
              if (ssrData.lastUpdated && Date.now() - Number(ssrData.lastUpdated) < 60000) {
                setFetchStatus({ isLoading: false, isSyncing: false });
                localforage.setItem(CONFIG.SNAPSHOT_KEY, ssrData).catch(() => {});
                return;
              }
            }
          }

          // Stage 2: IndexedDB localforage snapshot cache
          if (!restored) {
            try {
              const cachedSnap = (await localforage.getItem(CONFIG.SNAPSHOT_KEY)) as
                | ASRDataContext
                | null;
              if (cachedSnap && Array.isArray(cachedSnap.data) && cachedSnap.data.length > 0) {
                setData({ ...cachedSnap, isLoading: false });
                restored = true;
              }
            } catch (e) {
              console.warn("Failed to retrieve snapshot from localforage:", e);
            }
          }

          // Stage 3: Prebuilt static snapshot.json fast-path (production GitHub Pages / cold load)
          if (import.meta.env.PROD) {
            try {
              const baseUrl =
                (import.meta as unknown as { env?: { BASE_URL?: string } })?.env?.BASE_URL || "/";
              const snapRes = await fetch(`${baseUrl}snapshot.json`, {
                cache: forceRefresh ? "no-store" : "no-cache",
              });
              if (snapRes.ok) {
                const ct = (snapRes.headers.get("content-type") || "").toLowerCase();
                if (ct.includes("application/json")) {
                  const prebuilt = (await snapRes.json()) as ASRDataContext;
                  if (prebuilt && Array.isArray(prebuilt.data) && prebuilt.data.length > 0) {
                    const currentTs = Number(useDataStore.getState().lastUpdated || 0);
                    const prebuiltTs = Number(prebuilt.lastUpdated || 0);
                    if (!restored || prebuiltTs > currentTs) {
                      setData({ ...prebuilt, isLoading: false });
                      restored = true;
                      localforage.setItem(CONFIG.SNAPSHOT_KEY, prebuilt).catch(() => {});
                    }
                    if (
                      !forceRefresh &&
                      prebuiltTs > 0 &&
                      Date.now() - prebuiltTs < STATIC_SNAPSHOT_FRESH_MS
                    ) {
                      setFetchStatus({ isLoading: false, isSyncing: false, hasError: false });
                      return;
                    }
                  }
                }
              }
            } catch {
              // Static snapshot absent — proceed to cached raw CSVs / live sync
            }
          }

          // Stage 4: Cached raw CSVs processed off-thread
          if (!restored) {
            try {
              const rawCached = (await localforage.getItem(RAW_CSV_KEY)) as Record<
                string,
                string
              > | null;
              if (rawCached && rawCached.rM && rawCached.rF && rawCached.rLive && dataWorker) {
                restored = await new Promise<boolean>((resolve) => {
                  const cacheReqId = ++latestComputeReqId;
                  let settled = false;
                  const finish = (val: boolean) => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timeoutId);
                    dataWorker?.removeEventListener("message", handleCacheWorkerMessage);
                    resolve(val);
                  };
                  const handleCacheWorkerMessage = (e: MessageEvent) => {
                    if (
                      e.data.type === "COMPUTE_ALL_READY" &&
                      e.data.requestId === cacheReqId
                    ) {
                      if (cacheReqId === latestComputeReqId) {
                        setData({ ...e.data.payload, isLoading: false });
                      }
                      finish(true);
                    }
                  };
                  const timeoutId = setTimeout(() => finish(false), 5000);
                  dataWorker?.addEventListener("message", handleCacheWorkerMessage);
                  dataWorker?.postMessage({
                    type: "PROCESS_AND_COMPUTE",
                    requestId: cacheReqId,
                    payload: { ...rawCached, hasTotalError: false, hasPartialError: false },
                  });
                });
              }
            } catch (e) {
              console.warn("Failed to hydrate cached raw sheets from localforage:", e);
            }
          }

          if (!restored) {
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
        const hasHealthyCache = prevStore.data.length > 0 || prevStore.masterSkillList.length > 0;

        if (hasTotalError || (hasPartialError && hasHealthyCache)) {
          setFetchStatus({
            isLoading: false,
            isSyncing: false,
            hasError: !hasHealthyCache,
            hasPartialError: hasPartialError,
          });
          return;
        }

        if (!hasTotalError && !forceRefresh) {
          try {
            const oldCsvs = (await localforage.getItem(RAW_CSV_KEY)) as Record<
              string,
              unknown
            > | null;
            if (
              oldCsvs &&
              !isInitialFetch &&
              oldCsvs.rM === rM &&
              oldCsvs.rF === rF &&
              oldCsvs.rLive === rLive &&
              oldCsvs.rSet === rSet
            ) {
              setFetchStatus({ isSyncing: false });
              return;
            }
          } catch {
            // ignore cache comparison error
          }
        }

        if (dataWorker) {
          const liveReqId = ++latestComputeReqId;
          await new Promise<void>((resolve) => {
            const handleLiveMapping = async (e: MessageEvent) => {
              if (
                e.data.type === "COMPUTE_ALL_READY" &&
                e.data.requestId === liveReqId
              ) {
                dataWorker?.removeEventListener("message", handleLiveMapping);
                if (liveReqId !== latestComputeReqId) {
                  resolve();
                  return;
                }

                const resultingData = e.data.payload;
                const currentPrev = useDataStore.getState();
                const integrity = validateMinimumFeedIntegrity(
                  { rM, rF, rLive, rSet },
                  resultingData,
                  currentPrev.data.length > 0 ? currentPrev : null,
                );

                if (!integrity.ok && currentPrev.data.length > 0) {
                  console.warn("Rejected degraded live sheet update:", integrity.reason);
                  setFetchStatus({ isLoading: false, isSyncing: false, hasPartialError: true });
                  resolve();
                  return;
                }

                setData({
                  ...resultingData,
                  isLoading: false,
                });
                setFetchStatus({ isSyncing: false, hasError: false, hasPartialError });

                try {
                  await Promise.all([
                    localforage.setItem(RAW_CSV_KEY, { rM, rF, rLive, rSet }),
                    localforage.setItem(CONFIG.SNAPSHOT_KEY, resultingData),
                  ]);
                } catch (storageError) {
                  console.warn("Could not write cache to localforage.", storageError);
                }
                resolve();
              }
            };

            dataWorker.addEventListener("message", handleLiveMapping);
            dataWorker.postMessage({
              type: "PROCESS_AND_COMPUTE",
              requestId: liveReqId,
              payload: { rM, rF, rLive, rSet, hasTotalError, hasPartialError },
            });
          });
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
