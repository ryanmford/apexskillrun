import React from "react";
import {
  canAttemptChunkErrorReload,
  getLazyRetryEpoch,
} from "./pwa-reload-guard";

const RETRY_DELAYS_MS = [300, 800, 1600] as const;

export function isChunkLoadError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || "");
  return (
    msg.includes("Failed to fetch dynamically imported module") ||
    msg.includes("Importing a module script failed") ||
    msg.includes("ChunkLoadError") ||
    msg.includes("Loading chunk") ||
    msg.includes("Unable to preload CSS")
  );
}

/**
 * Universal resettable lazy component wrapper (`SPEED-154` / `SKILL-105`).
 * Retries transient chunk/network misses with backoff (300ms -> 800ms -> 1600ms)
 * when online, evicts rejected `React.lazy` payloads whenever `bumpLazyRetryEpoch()`
 * increments, and guards against reload loops via `canAttemptChunkErrorReload()`.
 */
export function lazyWithRetry<P extends object = Record<string, never>>(
  importer: () => Promise<{ default: React.ComponentType<P> }>,
  retries: number = RETRY_DELAYS_MS.length,
): React.ComponentType<P> {
  const createLazy = () =>
    React.lazy(async () => {
      let lastError: unknown;
      const isOfflineNow =
        typeof navigator !== "undefined" && navigator.onLine === false;
      const maxAttempts = isOfflineNow ? 0 : Math.max(0, retries);

      for (let attempt = 0; attempt <= maxAttempts; attempt++) {
        try {
          return await importer();
        } catch (err) {
          lastError = err;
          if (!isChunkLoadError(err)) {
            throw err;
          }
          if (attempt < maxAttempts) {
            const delay =
              RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)] ??
              250 * (attempt + 1);
            await new Promise((resolve) => setTimeout(resolve, delay));
          }
        }
      }

      if (canAttemptChunkErrorReload()) {
        window.location.reload();
        return await new Promise<never>(() => {});
      }

      throw lastError;
    });

  let activeEpoch = getLazyRetryEpoch();
  let LazyComp = createLazy();
  const ResettableLazyWrapper: React.FC<P> = (props) => {
    const currentEpoch = getLazyRetryEpoch();
    if (activeEpoch !== currentEpoch) {
      activeEpoch = currentEpoch;
      LazyComp = createLazy();
    }
    const CurrentLazy = LazyComp;
    return React.createElement(CurrentLazy, props);
  };
  return ResettableLazyWrapper;
}
