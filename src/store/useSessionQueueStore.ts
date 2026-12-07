import { create } from "zustand";

const SESSION_QUEUE_STORAGE_KEY = "asr_session_queue_v1";
const MAX_SESSION_QUEUE_ITEMS = 12;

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
  toggleChallenge: (challengeName: string) => boolean;
  removeChallenge: (challengeName: string) => void;
  reorderQueue: (orderedNames: string[]) => void;
  clearQueue: () => void;
  syncFromStorage: () => void;
}

export const useSessionQueueStore = create<SessionQueueState>((set, get) => ({
  queuedNames: readStoredQueue(),

  toggleChallenge: (challengeName: string) => {
    const norm = normalizeChallengeKey(challengeName);
    if (!norm) return false;
    const current = get().queuedNames;
    if (current.includes(norm)) {
      const next = current.filter((n) => n !== norm);
      writeStoredQueue(next);
      set({ queuedNames: next });
      return false;
    }
    const next = [...current, norm].slice(-MAX_SESSION_QUEUE_ITEMS);
    writeStoredQueue(next);
    set({ queuedNames: next });
    return true;
  },

  removeChallenge: (challengeName: string) => {
    const norm = normalizeChallengeKey(challengeName);
    if (!norm) return;
    const next = get().queuedNames.filter((n) => n !== norm);
    writeStoredQueue(next);
    set({ queuedNames: next });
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

  clearQueue: () => {
    writeStoredQueue([]);
    set({ queuedNames: [] });
  },

  syncFromStorage: () => {
    set({ queuedNames: readStoredQueue() });
  },
}));

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e: StorageEvent) => {
    if (e.key === SESSION_QUEUE_STORAGE_KEY) {
      useSessionQueueStore.getState().syncFromStorage();
    }
  });
}
