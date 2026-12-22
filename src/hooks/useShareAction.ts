import { useCallback, useEffect, useRef, useState } from "react";
import { copyTextWithFallback, shareOrCopyUrl } from "../lib/asr-utils";

export type ShareActionStatus = "idle" | "copied" | "shared" | "failed";

/**
 * Unified copy & native-share feedback hook with automatic reset timer and uniform
 * failure state across modals, inspectors, and toolbars.
 */
export function useShareAction(resetDelayMs = 2000) {
  const [status, setStatus] = useState<ShareActionStatus>("idle");
  const timerRef = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const flashStatus = useCallback(
    (next: ShareActionStatus) => {
      clearTimer();
      setStatus(next);
      if (next !== "idle" && typeof window !== "undefined") {
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          setStatus("idle");
        }, resetDelayMs);
      }
    },
    [clearTimer, resetDelayMs],
  );

  useEffect(() => clearTimer, [clearTimer]);

  const reset = useCallback(() => {
    clearTimer();
    setStatus("idle");
  }, [clearTimer]);

  const triggerShare = useCallback(
    async (
      payload: { title: string; text?: string; url: string },
      options?: { syncFirst?: boolean },
    ) => {
      const outcome = await shareOrCopyUrl(payload, options);
      if (outcome === "shared" || outcome === "copied" || outcome === "failed") {
        flashStatus(outcome);
      }
      return outcome;
    },
    [flashStatus],
  );

  const triggerCopy = useCallback(
    async (text: string, options?: { syncFirst?: boolean }) => {
      const ok = await copyTextWithFallback(text, options);
      flashStatus(ok ? "copied" : "failed");
      return ok;
    },
    [flashStatus],
  );

  return {
    status,
    triggerShare,
    triggerCopy,
    reset,
  };
}
