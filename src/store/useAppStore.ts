import { create } from "zustand";
import { isSafeHttpUrl } from "../lib/core-utils";

export interface RecentSearchItem {
  type: "player" | "challenge" | "setter" | "gym" | "team" | "region";
  name: string;
  pKey?: string;
  flag?: string;
}

export type MapFilterMode = "all" | "unsent" | "upgrades" | "sent";

export interface SubmitModalContext {
  mode?: "send" | "challenge";
  challengeName?: string;
  challengeLvl?: number;
  location?: string;
  coordinates?: string;
  city?: string;
  stateProv?: string;
  country?: string;
  videoUrl?: string;
  mapsLink?: string;
  showReceipts?: boolean;
}

export interface StoryCardPreviewPayload {
  blob: Blob;
  filename: string;
  shareTitle: string;
}

export interface VideoQueueItem {
  url: string;
  title?: string | null;
  subtitle?: string | null;
}

export interface AppState {
  gen: "M" | "F";
  setGen: (gen: "M" | "F") => void;
  teamCategory: "gyms" | "teams";
  setTeamCategory: (cat: "gyms" | "teams") => void;
  playingVideoUrl: string | null;
  playingVideoTitle: string | null;
  playingVideoQueue: VideoQueueItem[];
  playingVideoQueueIndex: number;
  openVideo: (
    url: string,
    title?: string | null,
    queue?: VideoQueueItem[],
    startIndex?: number,
  ) => void;
  stepVideoQueue: (delta: -1 | 1) => void;
  selectVideoQueueIndex: (index: number) => void;
  closeVideo: () => void;
  showOnboarding: boolean;
  setShowOnboarding: (show: boolean) => void;
  isSubmitModalOpen: boolean;
  isSubmitMinimized: boolean;
  submitModalContext: SubmitModalContext | null;
  setIsSubmitModalOpen: (val: boolean) => void;
  setIsSubmitMinimized: (val: boolean) => void;
  openSubmitModal: (context?: SubmitModalContext | null) => void;
  storyCardPreview: StoryCardPreviewPayload | null;
  openStoryCardPreview: (payload: StoryCardPreviewPayload) => void;
  closeStoryCardPreview: () => void;
  isSearchOpen: boolean;
  setIsSearchOpen: (val: boolean) => void;
  activeSkillId: string | null;
  setActiveSkillId: (id: string | null) => void;
  hoveredSkillId: string | null;
  setHoveredSkillId: (id: string | null) => void;

  // Pinned Player & Recent Searches
  pinnedPlayerKey: string | null;
  setPinnedPlayerKey: (pKey: string | null, gender?: "M" | "F") => void;
  lastViewedChallengeName: string | null;
  setLastViewedChallengeName: (name: string | null) => void;
  recentSearchItems: RecentSearchItem[];
  addRecentSearchItem: (item: RecentSearchItem) => void;
  clearRecentSearches: () => void;

  // Global UI Toggles & States
  isNavCompact: boolean;
  setIsNavCompact: (val: boolean) => void;
  isKeyboardOpen: boolean;
  setIsKeyboardOpen: (val: boolean) => void;
  isMapInspectorOpen: boolean;
  setIsMapInspectorOpen: (val: boolean) => void;
  isMapLocating: boolean;
  setIsMapLocating: (val: boolean) => void;
  isMapReady: boolean;
  setIsMapReady: (val: boolean) => void;
  userLocation: [number, number] | null;
  setUserLocation: (loc: [number, number] | null) => void;
  userLocationAccuracy: number | null;
  setUserLocationAccuracy: (acc: number | null) => void;
  mapViewport: { center: [number, number]; zoom: number } | null;
  setMapViewport: (vp: { center: [number, number]; zoom: number } | null) => void;
  mapResetTrigger: number;
  triggerMapReset: () => void;
  mapLayerMode: "street" | "satellite";
  setMapLayerMode: (mode: "street" | "satellite") => void;
  mapFilterMode: MapFilterMode;
  setMapFilterMode: (mode: MapFilterMode) => void;
  skillSortMode: "runs" | "nearest";
  setSkillSortMode: (mode: "runs" | "nearest") => void;

  // HomeView Caching & State
  homeVisibleRuns: number;
  setHomeVisibleRuns: (val: number) => void;
  homeVisibleSets: number;
  setHomeVisibleSets: (val: number) => void;
}

const PINNED_PLAYER_STORAGE_KEY = "asr_pinned_player_pkey_v1";
const RECENT_SEARCHES_STORAGE_KEY = "asr_recent_searches_v1";
const MAP_LAYER_STORAGE_KEY = "asr_map_layer_mode_v1";

const getInitialGen = (): "M" | "F" => {
  try {
    return JSON.parse(localStorage.getItem("gen") || "null") || "M";
  } catch {
    return "M";
  }
};

const getInitialTeamCategory = (): "gyms" | "teams" => {
  try {
    const val = JSON.parse(localStorage.getItem("teamCategory") || "null");
    if (val === "countries") return "teams";
    return val === "gyms" ? "gyms" : "teams";
  } catch {
    return "teams";
  }
};

const getInitialMapLayerMode = (): "street" | "satellite" => {
  try {
    const val = localStorage.getItem(MAP_LAYER_STORAGE_KEY);
    return val === "satellite" ? "satellite" : "street";
  } catch {
    return "street";
  }
};


const getInitialPinnedPlayerKey = (): string | null => {
  try {
    const val = localStorage.getItem(PINNED_PLAYER_STORAGE_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
};

const getInitialRecentSearches = (): RecentSearchItem[] => {
  try {
    const raw = localStorage.getItem(RECENT_SEARCHES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 6) : [];
  } catch {
    return [];
  }
};

export const useAppStore = create<AppState>((set) => ({
  gen: getInitialGen(),
  setGen: (gen) => {
    try {
      localStorage.setItem("gen", JSON.stringify(gen));
    } catch {
      // ignore storage errors
    }
    set({ gen });
  },
  teamCategory: getInitialTeamCategory(),
  setTeamCategory: (teamCategory) => {
    try {
      localStorage.setItem("teamCategory", JSON.stringify(teamCategory));
    } catch {
      // ignore storage errors
    }
    set({ teamCategory });
  },
  playingVideoUrl: null,
  playingVideoTitle: null,
  playingVideoQueue: [],
  playingVideoQueueIndex: 0,
  openVideo: (url, title = null, queue, startIndex) => {
    const cleanPrimaryUrl = typeof url === "string" ? url.trim() : "";
    const targetFromRawQueue =
      Array.isArray(queue) &&
      typeof startIndex === "number" &&
      startIndex >= 0 &&
      startIndex < queue.length &&
      typeof queue[startIndex]?.url === "string"
        ? queue[startIndex].url.trim()
        : cleanPrimaryUrl;

    const seenUrls = new Set<string>();
    const validQueue: VideoQueueItem[] = [];
    if (Array.isArray(queue)) {
      for (const q of queue) {
        if (!q || typeof q.url !== "string") continue;
        const trimmed = q.url.trim();
        if (!trimmed || !isSafeHttpUrl(trimmed) || seenUrls.has(trimmed)) continue;
        seenUrls.add(trimmed);
        validQueue.push(trimmed === q.url ? q : { ...q, url: trimmed });
      }
    }

    if (validQueue.length > 1) {
      let resolvedIdx = targetFromRawQueue
        ? validQueue.findIndex((q) => q.url === targetFromRawQueue)
        : -1;
      if (resolvedIdx < 0 && cleanPrimaryUrl) {
        resolvedIdx = validQueue.findIndex((q) => q.url === cleanPrimaryUrl);
      }
      if (resolvedIdx < 0) resolvedIdx = 0;
      const active = validQueue[resolvedIdx];
      set({
        playingVideoUrl: active.url,
        playingVideoTitle: active.title ?? title ?? null,
        playingVideoQueue: validQueue,
        playingVideoQueueIndex: resolvedIdx,
      });
      return;
    }

    const fallbackUrl = isSafeHttpUrl(cleanPrimaryUrl)
      ? cleanPrimaryUrl
      : validQueue[0]?.url ?? "";
    if (!fallbackUrl) return;

    set({
      playingVideoUrl: fallbackUrl,
      playingVideoTitle: validQueue[0]?.title ?? title,
      playingVideoQueue: [],
      playingVideoQueueIndex: 0,
    });
  },
  stepVideoQueue: (delta) =>
    set((prev) => {
      const len = prev.playingVideoQueue.length;
      if (len <= 1) return prev;
      const nextIdx = (prev.playingVideoQueueIndex + delta + len) % len;
      const nextItem = prev.playingVideoQueue[nextIdx];
      if (!nextItem) return prev;
      return {
        playingVideoUrl: nextItem.url,
        playingVideoTitle: nextItem.title ?? null,
        playingVideoQueueIndex: nextIdx,
      };
    }),
  selectVideoQueueIndex: (index) =>
    set((prev) => {
      const len = prev.playingVideoQueue.length;
      if (len <= 1 || index < 0 || index >= len) return prev;
      const nextItem = prev.playingVideoQueue[index];
      if (!nextItem) return prev;
      return {
        playingVideoUrl: nextItem.url,
        playingVideoTitle: nextItem.title ?? null,
        playingVideoQueueIndex: index,
      };
    }),
  closeVideo: () =>
    set({
      playingVideoUrl: null,
      playingVideoTitle: null,
      playingVideoQueue: [],
      playingVideoQueueIndex: 0,
    }),
  showOnboarding: false,
  setShowOnboarding: (showOnboarding) => set({ showOnboarding }),
  isSubmitModalOpen: false,
  isSubmitMinimized: false,
  submitModalContext: null,
  setIsSubmitModalOpen: (isSubmitModalOpen) =>
    set((prev) => ({
      isSubmitModalOpen,
      isSubmitMinimized: isSubmitModalOpen ? prev.isSubmitMinimized : false,
      submitModalContext: isSubmitModalOpen ? prev.submitModalContext : null,
    })),
  setIsSubmitMinimized: (isSubmitMinimized) => set({ isSubmitMinimized }),
  openSubmitModal: (context = null) =>
    set((prev) => ({
      isSubmitModalOpen: true,
      isSubmitMinimized: false,
      submitModalContext:
        prev.isSubmitModalOpen && prev.isSubmitMinimized && !context
          ? prev.submitModalContext
          : context,
    })),
  storyCardPreview: null,
  openStoryCardPreview: (storyCardPreview) => set({ storyCardPreview }),
  closeStoryCardPreview: () => set({ storyCardPreview: null }),
  isSearchOpen: false,
  setIsSearchOpen: (isSearchOpen) => set({ isSearchOpen }),
  activeSkillId: null,
  setActiveSkillId: (activeSkillId) => set({ activeSkillId }),
  hoveredSkillId: null,
  setHoveredSkillId: (hoveredSkillId) => set({ hoveredSkillId }),

  pinnedPlayerKey: getInitialPinnedPlayerKey(),
  setPinnedPlayerKey: (pinnedPlayerKey, gender) => {
    const syncGen: "M" | "F" | null =
      pinnedPlayerKey && (gender === "M" || gender === "F") ? gender : null;
    try {
      if (pinnedPlayerKey) {
        localStorage.setItem(PINNED_PLAYER_STORAGE_KEY, pinnedPlayerKey);
      } else {
        localStorage.removeItem(PINNED_PLAYER_STORAGE_KEY);
      }
      if (syncGen) {
        localStorage.setItem("gen", JSON.stringify(syncGen));
      }
    } catch {
      // ignore storage errors
    }
    set((prev) => ({
      pinnedPlayerKey,
      ...(syncGen ? { gen: syncGen } : {}),
      mapFilterMode: pinnedPlayerKey ? prev.mapFilterMode : "all",
    }));
  },
  lastViewedChallengeName: null,
  setLastViewedChallengeName: (lastViewedChallengeName) =>
    set({ lastViewedChallengeName }),
  recentSearchItems: getInitialRecentSearches(),
  addRecentSearchItem: (item) =>
    set((prev) => {
      const key = `${item.type}:${(item.pKey || item.name).toLowerCase()}`;
      const next = [
        item,
        ...prev.recentSearchItems.filter(
          (existing) => `${existing.type}:${(existing.pKey || existing.name).toLowerCase()}` !== key,
        ),
      ].slice(0, 6);
      try {
        localStorage.setItem(RECENT_SEARCHES_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return { recentSearchItems: next };
    }),
  clearRecentSearches: () => {
    try {
      localStorage.removeItem(RECENT_SEARCHES_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
    set({ recentSearchItems: [] });
  },

  isNavCompact: false,
  setIsNavCompact: (isNavCompact) => set({ isNavCompact }),
  isKeyboardOpen: false,
  setIsKeyboardOpen: (isKeyboardOpen) => set({ isKeyboardOpen }),
  isMapInspectorOpen: false,
  setIsMapInspectorOpen: (isMapInspectorOpen) => set({ isMapInspectorOpen }),
  isMapLocating: false,
  setIsMapLocating: (isMapLocating) => set({ isMapLocating }),
  isMapReady: false,
  setIsMapReady: (isMapReady) => set({ isMapReady }),
  userLocation: null,
  setUserLocation: (userLocation) => set({ userLocation }),
  userLocationAccuracy: null,
  setUserLocationAccuracy: (userLocationAccuracy) => set({ userLocationAccuracy }),
  mapViewport: null,
  setMapViewport: (mapViewport) => set({ mapViewport }),
  mapResetTrigger: 0,
  triggerMapReset: () =>
    set((s) => ({ mapResetTrigger: s.mapResetTrigger + 1 })),
  mapLayerMode: getInitialMapLayerMode(),
  setMapLayerMode: (mapLayerMode) => {
    try {
      localStorage.setItem(MAP_LAYER_STORAGE_KEY, mapLayerMode);
    } catch {
      // ignore storage errors
    }
    set({ mapLayerMode });
  },
  mapFilterMode: "all",
  setMapFilterMode: (mapFilterMode) => set({ mapFilterMode }),
  skillSortMode: "runs",
  setSkillSortMode: (skillSortMode) => set({ skillSortMode }),

  homeVisibleRuns: 10,
  setHomeVisibleRuns: (homeVisibleRuns) => set({ homeVisibleRuns }),
  homeVisibleSets: 10,
  setHomeVisibleSets: (homeVisibleSets) => set({ homeVisibleSets }),
}));

export function applyCrossTabAppStorageEvent(
  key: string | null,
  newValue: string | null,
): void {
  if (!key) return;
  if (key === PINNED_PLAYER_STORAGE_KEY) {
    const nextPinned = newValue && newValue.trim() ? newValue.trim() : null;
    useAppStore.setState((prev) =>
      prev.pinnedPlayerKey === nextPinned
        ? prev
        : {
            pinnedPlayerKey: nextPinned,
            mapFilterMode: nextPinned ? prev.mapFilterMode : "all",
          },
    );
    return;
  }
  if (key === RECENT_SEARCHES_STORAGE_KEY) {
    try {
      const parsed = newValue ? JSON.parse(newValue) : [];
      const next = Array.isArray(parsed) ? parsed.slice(0, 6) : [];
      useAppStore.setState({ recentSearchItems: next });
    } catch {
      // ignore malformed payloads
    }
    return;
  }
  if (key === MAP_LAYER_STORAGE_KEY) {
    const nextMode = newValue === "satellite" ? "satellite" : "street";
    useAppStore.setState({ mapLayerMode: nextMode });
    return;
  }
  if (key === "gen") {
    try {
      const parsed = newValue ? JSON.parse(newValue) : null;
      if (parsed === "M" || parsed === "F") {
        useAppStore.setState({ gen: parsed });
      }
    } catch {
      // ignore malformed payloads
    }
    return;
  }
  if (key === "teamCategory") {
    try {
      const parsed = newValue ? JSON.parse(newValue) : null;
      if (parsed === "gyms" || parsed === "teams") {
        useAppStore.setState({ teamCategory: parsed });
      }
    } catch {
      // ignore malformed payloads
    }
  }
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("storage", (e: StorageEvent) => {
    applyCrossTabAppStorageEvent(e.key, e.newValue);
  });
}

