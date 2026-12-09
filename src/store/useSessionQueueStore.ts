import { useEffect, useState } from "react";
import { create } from "zustand";

const SESSION_QUEUE_STORAGE_KEY = "asr_session_queue_v1";
export const MAX_SESSION_QUEUE_ITEMS = 12;

function normalizeChallengeKey(name: string): string {
  return String(name || "").trim().toUpperCase();
}

function readStoredQueue(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(SESSION_QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const entry of parsed) {
      if (typeof entry !== "string") continue;
      const norm = normalizeChallengeKey(entry);
      if (norm && !seen.has(norm)) {
        seen.add(norm);
        out.push(norm);
        if (out.length >= MAX_SESSION_QUEUE_ITEMS) break;
      }
    }
    return out;
  } catch {
    return [];
  }
}

function writeStoredQueue(names: string[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SESSION_QUEUE_STORAGE_KEY, JSON.stringify(names));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

interface SessionQueueState {
  queuedNames: string[];
  maxItems: number;
  lastCapRejectedAt: number;
  toggleChallenge: (challengeName: string) => boolean;
  removeChallenge: (challengeName: string) => void;
  reorderQueue: (orderedNames: string[]) => void;
  setQueue: (names: string[]) => void;
  clearQueue: () => void;
  syncFromStorage: () => void;
}

export const useSessionQueueStore = create<SessionQueueState>((set, get) => ({
  queuedNames: readStoredQueue(),
  maxItems: MAX_SESSION_QUEUE_ITEMS,
  lastCapRejectedAt: 0,

  toggleChallenge: (challengeName: string) => {
    const norm = normalizeChallengeKey(challengeName);
    if (!norm) return false;
    const current = get().queuedNames;
    if (current.includes(norm)) {
      const next = current.filter((n) => n !== norm);
      writeStoredQueue(next);
      set({ queuedNames: next, lastCapRejectedAt: 0 });
      return false;
    }
    if (current.length >= MAX_SESSION_QUEUE_ITEMS) {
      set({ lastCapRejectedAt: Date.now() });
      return false;
    }
    const next = [...current, norm];
    writeStoredQueue(next);
    set({ queuedNames: next, lastCapRejectedAt: 0 });
    return true;
  },

  removeChallenge: (challengeName: string) => {
    const norm = normalizeChallengeKey(challengeName);
    if (!norm) return;
    const next = get().queuedNames.filter((n) => n !== norm);
    writeStoredQueue(next);
    set({ queuedNames: next, lastCapRejectedAt: 0 });
  },

  reorderQueue: (orderedNames: string[]) => {
    const current = get().queuedNames;
    const currentSet = new Set(current);
    const seen = new Set<string>();
    const next: string[] = [];

    for (const raw of orderedNames) {
      const norm = normalizeChallengeKey(raw);
      if (norm && currentSet.has(norm) && !seen.has(norm)) {
        seen.add(norm);
        next.push(norm);
      }
    }
    for (const existing of current) {
      if (!seen.has(existing)) {
        seen.add(existing);
        next.push(existing);
      }
    }

    const capped = next.slice(0, MAX_SESSION_QUEUE_ITEMS);
    writeStoredQueue(capped);
    set({ queuedNames: capped });
  },

  setQueue: (names: string[]) => {
    const seen = new Set<string>();
    const next: string[] = [];
    for (const raw of names) {
      const norm = normalizeChallengeKey(raw);
      if (norm && !seen.has(norm)) {
        seen.add(norm);
        next.push(norm);
        if (next.length >= MAX_SESSION_QUEUE_ITEMS) break;
      }
    }
    writeStoredQueue(next);
    set({ queuedNames: next, lastCapRejectedAt: 0 });
  },

  clearQueue: () => {
    writeStoredQueue([]);
    set({ queuedNames: [], lastCapRejectedAt: 0 });
  },

  syncFromStorage: () => {
    set({ queuedNames: readStoredQueue() });
  },
}));

/**
 * Returns `true` for 3.2 seconds after a user attempts to add a 13th stop
 * to a full 12/12 Session Queue, resetting immediately if a stop is removed.
 */
export function useQueueCapToast(durationMs = 3200): boolean {
  const lastCapRejectedAt = useSessionQueueStore((s) => s.lastCapRejectedAt);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!lastCapRejectedAt) {
      setVisible(false);
      return;
    }
    const elapsed = Date.now() - lastCapRejectedAt;
    if (elapsed >= durationMs) {
      setVisible(false);
      return;
    }
    setVisible(true);
    const timer = window.setTimeout(() => {
      setVisible(false);
    }, durationMs - elapsed);
    return () => window.clearTimeout(timer);
  }, [lastCapRejectedAt, durationMs]);

  return visible;
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e: StorageEvent) => {
    if (e.key === SESSION_QUEUE_STORAGE_KEY) {
      useSessionQueueStore.getState().syncFromStorage();
    }
  });
}
