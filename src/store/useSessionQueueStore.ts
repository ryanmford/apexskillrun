import { useEffect, useState } from "react";
import { create } from "zustand";
import { createSlug } from "../lib/core-utils";

const SESSION_QUEUE_STORAGE_KEY = "asr_session_queue_v1";
const SESSION_CIRCUIT_META_STORAGE_KEY = "asr_session_circuit_meta_v1";
export const MAX_SESSION_QUEUE_ITEMS = 12;
export const MAX_CIRCUIT_TITLE_LENGTH = 48;

function normalizeChallengeKey(name: string): string {
  return String(name || "").trim().toUpperCase();
}

export function sanitizeCircuitTitle(raw: unknown, trimTrailing = true): string {
  const withoutControls = Array.from(String(raw ?? ""))
    .map((ch) => {
      const code = ch.charCodeAt(0);
      return code <= 0x1f || code === 0x7f ? " " : ch;
    })
    .join("");
  const cleaned = withoutControls.replace(/\s+/g, " ").replace(/^\s+/, "");
  const trimmed = trimTrailing ? cleaned.trim() : cleaned;
  return trimmed.slice(0, MAX_CIRCUIT_TITLE_LENGTH);
}

export function buildShareableCircuitUrl(
  origin: string,
  challengeNames: string[],
  title?: string,
): string {
  const seen = new Set<string>();
  const slugs: string[] = [];
  for (const raw of challengeNames) {
    const slug = createSlug(normalizeChallengeKey(raw));
    if (slug && !seen.has(slug)) {
      seen.add(slug);
      slugs.push(slug);
      if (slugs.length >= MAX_SESSION_QUEUE_ITEMS) break;
    }
  }
  if (slugs.length === 0) return "";
  const cleanOrigin = String(origin || "").replace(/\/+$/, "");
  const cleanTitle = sanitizeCircuitTitle(title, true);
  const titleQuery = cleanTitle ? `&title=${encodeURIComponent(cleanTitle)}` : "";
  return `${cleanOrigin}/challenges?circuit=${slugs.join(",")}${titleQuery}`;
}

export function parseShareableCircuitParams(
  searchParams: URLSearchParams,
): { tokens: string[]; title: string; isExplicitCircuit: boolean } | null {
  const rawCircuit = searchParams.get("circuit");
  const rawSession = searchParams.get("session");
  const rawList = rawCircuit || rawSession || "";
  if (!rawList.trim()) return null;

  const tokens = rawList
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, MAX_SESSION_QUEUE_ITEMS);
  if (tokens.length === 0) return null;

  return {
    tokens,
    title: sanitizeCircuitTitle(searchParams.get("title") || "", true),
    isExplicitCircuit: Boolean(rawCircuit),
  };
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

function readStoredCircuitTitle(): string {
  if (typeof window === "undefined") return "";
  try {
    const raw = window.localStorage.getItem(SESSION_CIRCUIT_META_STORAGE_KEY);
    if (!raw) return "";
    const parsed = JSON.parse(raw) as { title?: unknown };
    return sanitizeCircuitTitle(parsed?.title, true);
  } catch {
    return "";
  }
}

function writeStoredCircuitTitle(title: string): void {
  if (typeof window === "undefined") return;
  try {
    const clean = sanitizeCircuitTitle(title, true);
    if (!clean) {
      window.localStorage.removeItem(SESSION_CIRCUIT_META_STORAGE_KEY);
    } else {
      window.localStorage.setItem(
        SESSION_CIRCUIT_META_STORAGE_KEY,
        JSON.stringify({ title: clean }),
      );
    }
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export interface CircuitElevationStats {
  gainMeters: number;
  lossMeters: number;
  minMeters: number;
  maxMeters: number;
  sampledStops: number;
}

interface SessionQueueState {
  queuedNames: string[];
  circuitTitle: string;
  circuitOnlyFilter: boolean;
  circuitElevation: CircuitElevationStats | null;
  maxItems: number;
  lastCapRejectedAt: number;
  toggleChallenge: (challengeName: string) => boolean;
  removeChallenge: (challengeName: string) => void;
  moveChallenge: (challengeName: string, direction: -1 | 1) => void;
  reorderQueue: (orderedNames: string[]) => void;
  setQueue: (names: string[]) => void;
  loadCircuit: (names: string[], title?: string, activateFilter?: boolean) => void;
  setCircuitTitle: (title: string) => void;
  setCircuitOnlyFilter: (active: boolean) => void;
  setCircuitElevation: (stats: CircuitElevationStats | null) => void;
  clearQueue: () => void;
  syncFromStorage: () => void;
}

export const useSessionQueueStore = create<SessionQueueState>((set, get) => ({
  queuedNames: readStoredQueue(),
  circuitTitle: readStoredCircuitTitle(),
  circuitOnlyFilter: false,
  circuitElevation: null,
  maxItems: MAX_SESSION_QUEUE_ITEMS,
  lastCapRejectedAt: 0,

  toggleChallenge: (challengeName: string) => {
    const norm = normalizeChallengeKey(challengeName);
    if (!norm) return false;
    const current = get().queuedNames;
    if (current.includes(norm)) {
      const next = current.filter((n) => n !== norm);
      writeStoredQueue(next);
      set({
        queuedNames: next,
        circuitElevation: null,
        lastCapRejectedAt: 0,
        ...(next.length === 0 ? { circuitOnlyFilter: false } : {}),
      });
      return false;
    }
    if (current.length >= MAX_SESSION_QUEUE_ITEMS) {
      set({ lastCapRejectedAt: Date.now() });
      return false;
    }
    const next = [...current, norm];
    writeStoredQueue(next);
    set({ queuedNames: next, circuitElevation: null, lastCapRejectedAt: 0 });
    return true;
  },

  removeChallenge: (challengeName: string) => {
    const norm = normalizeChallengeKey(challengeName);
    if (!norm) return;
    const next = get().queuedNames.filter((n) => n !== norm);
    writeStoredQueue(next);
    set({
      queuedNames: next,
      circuitElevation: null,
      lastCapRejectedAt: 0,
      ...(next.length === 0 ? { circuitOnlyFilter: false } : {}),
    });
  },

  moveChallenge: (challengeName: string, direction: -1 | 1) => {
    const norm = normalizeChallengeKey(challengeName);
    if (!norm) return;
    const current = get().queuedNames;
    const idx = current.indexOf(norm);
    if (idx === -1) return;
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= current.length) return;
    const next = [...current];
    const [moved] = next.splice(idx, 1);
    next.splice(targetIdx, 0, moved);
    writeStoredQueue(next);
    set({ queuedNames: next, circuitElevation: null });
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
    set({ queuedNames: capped, circuitElevation: null });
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
    set({
      queuedNames: next,
      circuitElevation: null,
      lastCapRejectedAt: 0,
      ...(next.length === 0 ? { circuitOnlyFilter: false } : {}),
    });
  },

  loadCircuit: (names: string[], title?: string, activateFilter?: boolean) => {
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
    const cleanTitle = sanitizeCircuitTitle(title || "", true);
    writeStoredQueue(next);
    writeStoredCircuitTitle(cleanTitle);
    set({
      queuedNames: next,
      circuitTitle: cleanTitle,
      circuitElevation: null,
      lastCapRejectedAt: 0,
      ...(next.length === 0
        ? { circuitOnlyFilter: false }
        : typeof activateFilter === "boolean"
          ? { circuitOnlyFilter: activateFilter }
          : {}),
    });
  },

  setCircuitTitle: (title: string) => {
    const cleanForInput = sanitizeCircuitTitle(title, false);
    writeStoredCircuitTitle(cleanForInput);
    set({ circuitTitle: cleanForInput });
  },

  setCircuitOnlyFilter: (active: boolean) => {
    const hasStops = get().queuedNames.length > 0;
    set({ circuitOnlyFilter: Boolean(active && hasStops) });
  },

  setCircuitElevation: (stats: CircuitElevationStats | null) => {
    set({ circuitElevation: stats });
  },

  clearQueue: () => {
    writeStoredQueue([]);
    writeStoredCircuitTitle("");
    set({
      queuedNames: [],
      circuitTitle: "",
      circuitOnlyFilter: false,
      circuitElevation: null,
      lastCapRejectedAt: 0,
    });
  },

  syncFromStorage: () => {
    const nextQueue = readStoredQueue();
    set({
      queuedNames: nextQueue,
      circuitTitle: readStoredCircuitTitle(),
      circuitElevation: null,
      ...(nextQueue.length === 0 ? { circuitOnlyFilter: false } : {}),
    });
  },
}));

/**
 * Returns `true` for 3.2 seconds after a user attempts to add a 13th stop
 * to a full 12/12 Session Circuit, resetting immediately if a stop is removed.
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
    if (
      e.key === SESSION_QUEUE_STORAGE_KEY ||
      e.key === SESSION_CIRCUIT_META_STORAGE_KEY
    ) {
      useSessionQueueStore.getState().syncFromStorage();
    }
  });
}
