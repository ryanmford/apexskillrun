/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, {
  useState,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { useLocation, useNavigate, useParams, Routes, Route, Navigate } from "react-router-dom";
import { ASRHeader } from "./components/common/ASRHeader";
import { ASRNavDock } from "./components/common/ASRNavDock";
import { ASRBaseModal } from "./components/common/ASRBaseModal";
import { ASRFooter } from "./components/common/ASRFooter";
import { OfflineIndicator } from "./components/common/OfflineIndicator";
import { NotFoundView } from "./components/views/NotFoundView";
import { useTouchZoomPolicy } from "./hooks/useTouchZoomPolicy";

import {
  ModalChunkErrorBoundary,
  ModalChunkLoadingFallback,
} from "./components/common/ModalChunkBoundary";
import {
  flushPendingSwUpdateReload,
  registerAutoReloadBusyCheck,
} from "./lib/pwa-reload-guard";
import { isChunkLoadError, lazyWithRetry } from "./lib/lazy-with-retry";

export { isChunkLoadError, lazyWithRetry };

const ASROnboarding = lazyWithRetry(() => import("./components/common/ASROnboarding").then(m => ({ default: m.ASROnboarding })));
const ASRGlobalSearch = lazyWithRetry(() => import("./components/common/ASRGlobalSearch").then(m => ({ default: m.ASRGlobalSearch })));
const ASRVideoModal = lazyWithRetry(() => import("./components/common/ASRVideoModal").then(m => ({ default: m.ASRVideoModal })));
const ASRSubmitModal = lazyWithRetry(() => import("./components/common/ASRSubmitModal").then(m => ({ default: m.ASRSubmitModal })));
const StoryCardPreviewModal = lazyWithRetry(() => import("./components/common/StoryCardPreviewModal").then(m => ({ default: m.StoryCardPreviewModal })));
const RankingsView = lazyWithRetry(() => import("./components/views/RankingsView").then(m => ({ default: m.RankingsView })));
const HomeView = lazyWithRetry(() => import("./components/views/HomeView").then(m => ({ default: m.HomeView })));
const MapSkillsView = lazyWithRetry(() => import("./components/views/MapSkillsView").then(m => ({ default: m.MapSkillsView })));
const InspectorBody = lazyWithRetry(() => import("./components/inspector/InspectorBody").then(m => ({ default: m.InspectorBody })));

import { RouteScrollRestoration } from "./components/common/RouteScrollRestoration";
import {
  hasBlockingModalForSearch,
  useTopOpenModalChrome,
  type ModalTopChrome,
} from "./hooks/useModalBehavior";
import { useAppStore } from "./store/useAppStore";
import { useDataStore } from "./store/useDataStore";
import {
  CONFIG,
  captureSessionUtms,
  cn,
  hasExplicitStoredTheme,
  normalizeName,
  persistExplicitTheme,
  readExplicitStoredTheme,
  scrollToTopSmooth,
  slugify,
  trackPageview,
} from "./lib/core-utils";
import { ThemeContext } from "./theme-context";
import { GlobalErrorBoundary } from "./components/common/GlobalErrorBoundary";
import { ErrorBoundary as RouteErrorBoundary } from "./components/common/ErrorBoundary";
import {
  resolveEntityFallbackCloseUrl,
  useAppNavigation,
  useInspectorData,
} from "./hooks/useDerivedData";
import { fetchPlayerDetail, useFetchASRData } from "./hooks/useASRData";
import {
  extractCoordsFromMapsUrl,
  extractFirstUrlFromText,
  isLikelyGoogleMapsLink,
  isStaticDeployWithoutApi,
  prefetchSubmitCapabilities,
} from "./lib/submission-utils";
import { scheduleIdleCoreChunkWarmup } from "./lib/route-preload";
import {
  buildChallengeJsonLd,
  buildPersonJsonLd,
  buildWebAppJsonLd,
  syncClientJsonLdTag,
} from "./lib/asr-seo";

function LegacyMapRedirect() {
  const { id } = useParams();
  const location = useLocation();
  const target = id
    ? `/challenges/${encodeURIComponent(id)}${location.search}`
    : `/challenges${location.search}`;
  return <Navigate to={target} replace state={location.state} />;
}

function LegacyStatsRedirect() {
  const location = useLocation();
  return (
    <Navigate
      to={`/rankings${location.search}`}
      replace
      state={location.state}
    />
  );
}

function BareRegionsRedirect() {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  if (!params.get("mode")) {
    params.set("mode", "hof");
  }
  const qs = params.toString();
  return (
    <Navigate
      to={`/rankings${qs ? `?${qs}` : ""}`}
      replace
      state={location.state}
    />
  );
}

function SubmitRouteRedirect() {
  const location = useLocation();
  const openSubmitModal = useAppStore((s) => s.openSubmitModal);
  const masterSkillList = useDataStore((s) => s.masterSkillList);
  const cMet = useDataStore((s) => s.cMet);
  const isLoading = useDataStore((s) => s.isLoading);

  const params = new URLSearchParams(location.search);
  const rawMode = params.get("mode");
  const rawChallenge = (params.get("challenge") || params.get("skill") || "").trim();
  const waitingForCatalog =
    Boolean(rawChallenge) && isLoading && masterSkillList.length === 0;

  useEffect(() => {
    if (waitingForCatalog) return;
    if (rawChallenge) {
      const upper = rawChallenge.toUpperCase();
      const targetSlug = slugify(rawChallenge);
      const matched =
        cMet?.[upper] ||
        masterSkillList.find(
          (s) =>
            s?.name &&
            (s.name.toUpperCase() === upper || slugify(s.name) === targetSlug),
        );
      const fallbackName = rawChallenge.replace(/-/g, " ").toUpperCase();
      openSubmitModal({
        mode: "send",
        challengeName: matched?.name || fallbackName,
        challengeLvl: matched?.points ? Math.round(Number(matched.points)) : undefined,
      });
    } else if (
      rawMode === "challenge" ||
      rawMode === "spot" ||
      rawMode === "set-challenge" ||
      rawMode === "set-spot"
    ) {
      openSubmitModal({ mode: "challenge" });
    } else {
      openSubmitModal({ mode: "send" });
    }
  }, [waitingForCatalog, rawChallenge, rawMode, openSubmitModal, masterSkillList, cMet]);

  if (waitingForCatalog) {
    return (
      <div className="flex-1 flex flex-col">
        <HomeView />
      </div>
    );
  }

  const cleanParams = new URLSearchParams(location.search);
  cleanParams.delete("challenge");
  cleanParams.delete("skill");
  cleanParams.delete("mode");
  const qs = cleanParams.toString();
  return <Navigate to={qs ? `/?${qs}` : "/"} replace state={location.state} />;
}

function getInitialTheme(): "light" | "dark" {
  // 1. Honor cross-app `?theme=light|dark` handoff from Apex Parkour World / Apex Speed Run
  if (typeof window !== "undefined") {
    try {
      captureSessionUtms(window.location.search);
      const params = new URLSearchParams(window.location.search);
      const urlTheme = params.get("theme");
      if (urlTheme === "light" || urlTheme === "dark") {
        persistExplicitTheme(urlTheme);
        params.delete("theme");
        const cleanSearch = params.toString();
        const nextUrl = `${window.location.pathname}${cleanSearch ? `?${cleanSearch}` : ""}${window.location.hash}`;
        window.history.replaceState(window.history.state, "", nextUrl);
        return urlTheme;
      }
    } catch {
      // ignore URL parsing errors
    }
  }
  const storedTheme = readExplicitStoredTheme();
  if (storedTheme) {
    return storedTheme;
  }
  if (typeof document !== "undefined") {
    const datasetTheme = document.documentElement.dataset.asrTheme;
    if (datasetTheme === "light" || datasetTheme === "dark") {
      return datasetTheme;
    }
  }
  if (typeof window !== "undefined" && window.matchMedia) {
    if (window.matchMedia("(prefers-color-scheme: light)").matches) return "light";
  }
  return "dark";
}

export default function App() {
  const [theme, setThemeState] = useState<"light" | "dark">(getInitialTheme);

  const handleSelectTheme = useCallback((nextTheme: "light" | "dark") => {
    persistExplicitTheme(nextTheme);
    setThemeState(nextTheme);
  }, []);

  // Follow live OS prefers-color-scheme transitions whenever no explicit user override is stored
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mql = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = (e: MediaQueryListEvent) => {
      if (!hasExplicitStoredTheme()) {
        setThemeState(e.matches ? "light" : "dark");
      }
    };
    if (typeof mql.addEventListener === "function") {
      mql.addEventListener("change", onChange);
      return () => mql.removeEventListener("change", onChange);
    }
    mql.addListener(onChange);
    return () => mql.removeListener(onChange);
  }, []);

  return (
    <GlobalErrorBoundary theme={theme}>
      <ThemeContext.Provider value={theme}>
        <MainAppContent
          theme={theme}
          setTheme={handleSelectTheme}
          syncThemeFromStorage={setThemeState}
        />
      </ThemeContext.Provider>
    </GlobalErrorBoundary>
  );
}

function MainAppContent({
  theme,
  setTheme,
  syncThemeFromStorage,
}: {
  theme: "light" | "dark";
  setTheme: (theme: "light" | "dark") => void;
  syncThemeFromStorage: (theme: "light" | "dark") => void;
}) {
  // Initiate global data fetching inside GlobalErrorBoundary
  useFetchASRData();

  const isLoading = useDataStore((s) => s.isLoading);
  const snapshotKind = useDataStore((s) => s.snapshotKind);
  const pinnedPlayerKey = useAppStore((s) => s.pinnedPlayerKey);
  const pinnedNormKey = pinnedPlayerKey ? normalizeName(pinnedPlayerKey) : "";
  const isPinnedPlayerHydrated = useDataStore((s) =>
    pinnedNormKey ? Boolean(s.hydratedPlayers[pinnedNormKey]) : true,
  );
  const showOnboarding = useAppStore((s) => s.showOnboarding);
  const setShowOnboarding = useAppStore((s) => s.setShowOnboarding);
  const playingVideoUrl = useAppStore((s) => s.playingVideoUrl);
  const closeVideo = useAppStore((s) => s.closeVideo);
  const isSubmitModalOpen = useAppStore((s) => s.isSubmitModalOpen);
  const setIsSubmitModalOpen = useAppStore((s) => s.setIsSubmitModalOpen);
  const isSubmitMinimized = useAppStore((s) => s.isSubmitMinimized);
  const isSearchOpen = useAppStore((s) => s.isSearchOpen);
  const setIsSearchOpen = useAppStore((s) => s.setIsSearchOpen);
  const storyCardPreview = useAppStore((s) => s.storyCardPreview);
  const closeStoryCardPreview = useAppStore((s) => s.closeStoryCardPreview);
  const openSubmitModal = useAppStore((s) => s.openSubmitModal);
  const [hasOpenedSearch, setHasOpenedSearch] = useState(isSearchOpen);

  useEffect(() => {
    if (isSearchOpen) setHasOpenedSearch(true);
  }, [isSearchOpen]);

  // Quietly warm core lazy modal chunks into Workbox cache ~2.5s after mount on fast online links
  useEffect(() => {
    return scheduleIdleCoreChunkWarmup();
  }, []);

  // Single authoritative global search keyboard shortcuts (Cmd/Ctrl+K and '/')
  // Keeps shortcuts active immediately on boot and across lazy ASRGlobalSearch mount.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditable = Boolean(
        target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.tagName === "SELECT" ||
            target.isContentEditable),
      );
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        const { isSearchOpen: openNow, setIsSearchOpen: setOpenNow } =
          useAppStore.getState();
        if (openNow) {
          setOpenNow(false);
        } else if (!hasBlockingModalForSearch()) {
          setOpenNow(true);
        }
        return;
      }
      if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && !isEditable) {
        const { isSearchOpen: openNow, setIsSearchOpen: setOpenNow } =
          useAppStore.getState();
        if (openNow) return;
        const hasVisibleLocalSearch = Array.from(
          document.querySelectorAll<HTMLInputElement>('input[data-asr-slash-search="true"]'),
        ).some(
          (el) =>
            el.isConnected &&
            el.getClientRects().length > 0 &&
            !el.closest('[inert], [aria-hidden="true"]'),
        );
        if (hasVisibleLocalSearch) return;
        if (!hasBlockingModalForSearch()) {
          e.preventDefault();
          setOpenNow(true);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    document.documentElement.dataset.asrShortcutsReady = "true";
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      delete document.documentElement.dataset.asrShortcutsReady;
    };
  }, []);

  const {
    navigateToEntity,
    closeModals,
    goBackOne,
    jumpBackSteps,
    canGoForward,
    goForwardOne,
  } = useAppNavigation();

  // Silently warm & cache submit capabilities immediately on boot so external upload
  // relays wake early and opening the Submit modal renders native upload on frame 0.
  useEffect(() => {
    if (isStaticDeployWithoutApi()) return;
    void prefetchSubmitCapabilities();
  }, []);

  // Ensure pinned player's full sends are hydrated in lean directory-snapshot mode
  // so HomePinnedCard, MapSkillsView ("My Unsent"), and SkillDetails stay accurate.
  useEffect(() => {
    if (!pinnedPlayerKey || snapshotKind !== "directory") return;
    if (pinnedNormKey && !isPinnedPlayerHydrated) {
      fetchPlayerDetail(pinnedPlayerKey);
    }
  }, [pinnedPlayerKey, pinnedNormKey, snapshotKind, isPinnedPlayerHydrated]);

  const prevThemeRef = useRef(theme);
  useLayoutEffect(() => {
    const isDark = theme === "dark";
    const bg = isDark ? "#030303" : "#FAFAFA";
    const fg = isDark ? "#f4f4f5" : "#18181b";
    const didSwitchTheme = prevThemeRef.current !== theme;
    prevThemeRef.current = theme;

    if (didSwitchTheme) {
      document.documentElement.setAttribute("data-theme-switching", "true");
    }
    document.documentElement.classList.toggle("dark", isDark);
    document.documentElement.style.backgroundColor = bg;
    document.documentElement.style.color = fg;
    document.documentElement.style.colorScheme = isDark ? "dark" : "light";
    document.body.style.backgroundColor = bg;
    document.body.style.color = fg;

    if (!didSwitchTheme) return;
    let raf2: number | null = null;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        document.documentElement.removeAttribute("data-theme-switching");
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2 !== null) window.cancelAnimationFrame(raf2);
      document.documentElement.removeAttribute("data-theme-switching");
    };
  }, [theme]);

  // Cross-tab theme synchronization via storage event
  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key !== CONFIG.PREFS_KEY || !e.newValue) return;
      try {
        const parsed = JSON.parse(e.newValue);
        if (parsed.theme === "light" || parsed.theme === "dark") {
          syncThemeFromStorage(parsed.theme);
        }
      } catch {
        // ignore malformed storage payloads
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [syncThemeFromStorage]);

  const activeLocation = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    trackPageview(activeLocation.pathname);
  }, [activeLocation.pathname]);

  useEffect(() => {
    if (activeLocation.search) {
      captureSessionUtms(activeLocation.search);
    }
  }, [activeLocation.search]);

  // Consume PWA Web Share Target params (?share_url= / ?share_text= / ?share_title=)
  useEffect(() => {
    if (!activeLocation.search) return;
    const params = new URLSearchParams(activeLocation.search);
    const shareUrl = params.get("share_url");
    const shareText = params.get("share_text");
    const shareTitle = params.get("share_title");
    if (!shareUrl && !shareText && !shareTitle) return;

    const extracted =
      extractFirstUrlFromText(shareUrl || "") ||
      extractFirstUrlFromText(shareText || "") ||
      extractFirstUrlFromText(shareTitle || "");

    params.delete("share_url");
    params.delete("share_text");
    params.delete("share_title");
    const cleanSearch = params.toString();
    navigate(`${activeLocation.pathname}${cleanSearch ? `?${cleanSearch}` : ""}`, {
      replace: true,
      state: activeLocation.state,
    });

    const rawCombined = [shareUrl, shareText, shareTitle].filter(Boolean).join(" ").trim();
    const isMapsShare = isLikelyGoogleMapsLink(extracted || rawCombined);
    if (isMapsShare) {
      const directCoords = extractCoordsFromMapsUrl(extracted || rawCombined);
      openSubmitModal({
        mode: "challenge",
        coordinates: directCoords?.formatted || undefined,
        mapsLink: directCoords ? undefined : extracted || undefined,
      });
    } else {
      openSubmitModal({
        mode: "send",
        videoUrl: extracted || undefined,
      });
    }
  }, [activeLocation.pathname, activeLocation.search, activeLocation.state, navigate, openSubmitModal]);

  let backgroundLocation = activeLocation;
  while (
    backgroundLocation.state &&
    (backgroundLocation.state as { backgroundLocation?: typeof activeLocation }).backgroundLocation
  ) {
    backgroundLocation = (
      backgroundLocation.state as { backgroundLocation: typeof activeLocation }
    ).backgroundLocation;
  }

  const inspectorDataObj = useInspectorData() || {
    current: null,
    history: [],
    historyIndex: -1,
  };
  const inspectorData = inspectorDataObj.current;
  const activeSeasonYear = useDataStore((s) => s.activeSeasonYear);
  const triggerRefresh = useDataStore((s) => s.triggerRefresh);
  const hasModalBackgroundLocation = backgroundLocation !== activeLocation;
  const coldEntryBaseUrl =
    !hasModalBackgroundLocation && inspectorData
      ? resolveEntityFallbackCloseUrl(
          activeLocation.pathname,
          activeLocation.search,
          activeSeasonYear || undefined,
        )
      : null;
  const setActiveSkillId = useAppStore((s) => s.setActiveSkillId);
  const triggerMapReset = useAppStore((s) => s.triggerMapReset);

  const isChallengeInspectorOpen = inspectorData?.type === "challenge";
  const challengeInspectorName =
    isChallengeInspectorOpen && typeof inspectorData?.data?.name === "string"
      ? inspectorData.data.name
      : null;

  useEffect(() => {
    if (challengeInspectorName) {
      setActiveSkillId(challengeInspectorName);
    }
  }, [challengeInspectorName, setActiveSkillId]);

  const hasActiveUiOverlay = Boolean(
    isSubmitModalOpen ||
      playingVideoUrl ||
      inspectorData ||
      isSearchOpen ||
      storyCardPreview ||
      showOnboarding,
  );
  const activeUiOverlayRef = useRef(hasActiveUiOverlay);
  activeUiOverlayRef.current = hasActiveUiOverlay;

  useEffect(() => {
    return registerAutoReloadBusyCheck(() => activeUiOverlayRef.current);
  }, []);

  useEffect(() => {
    if (!hasActiveUiOverlay) {
      flushPendingSwUpdateReload();
    }
  }, [hasActiveUiOverlay]);

  const view = backgroundLocation.pathname.split("/")[1] || "home";
  const kpiStats = useDataStore((s) => s.kpiStats);
  const initialHydrationPathRef = useRef(activeLocation.pathname);
  const initialJsonLdPathRef = useRef<string | null>(activeLocation.pathname);

  // Sync client-side SPA document.title & Schema.org JSON-LD across route and entity transitions
  // while preserving server-injected metadata on initial hydration until store finishes loading.
  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") return;
    if (isLoading && activeLocation.pathname === initialHydrationPathRef.current) {
      return;
    }

    const isInitialMountPath =
      initialJsonLdPathRef.current !== null &&
      activeLocation.pathname === initialJsonLdPathRef.current;
    if (!isInitialMountPath) {
      initialJsonLdPathRef.current = null;
    }
    const jsonLdSyncOptions = { preservePrerendered: isInitialMountPath };

    const origin = window.location.origin || CONFIG.LINKS.SKILL_RUN;
    const bgSegments = backgroundLocation.pathname.split("/").filter(Boolean);
    const knownRootViews = new Set([
      "",
      "home",
      "challenges",
      "map",
      "rankings",
      "stats",
      "players",
      "teams",
      "gyms",
      "regions",
      "setters",
      "hof",
      "wof",
      "submit",
    ]);
    const isUnknownRootRoute =
      !inspectorData &&
      (bgSegments.length > 1 ||
        (bgSegments.length === 1 && !knownRootViews.has(bgSegments[0])));

    if (isUnknownRootRoute) {
      syncClientJsonLdTag(document, null);
      return;
    }

    if (inspectorData) {
      if (inspectorData.isNotFound) {
        document.title = "Not Found — APEX SKILL RUN";
        syncClientJsonLdTag(document, null);
        return;
      }
      const entity = (inspectorData.data || {}) as Record<string, unknown>;
      const rawName = String(entity.name || inspectorData.requestedId || "").trim();
      const upperName = rawName.toUpperCase();
      const entitySlug = slugify(rawName || String(inspectorData.requestedId || ""));

      if (inspectorData.type === "player" || inspectorData.type === "setter") {
        const roleLabel =
          inspectorData.type === "setter" ? "CHALLENGE SETTER" : "PLAYER";
        if (upperName) {
          document.title = `${upperName} — ${roleLabel} — APEX SKILL RUN`;
        }
        if (rawName && entitySlug) {
          syncClientJsonLdTag(
            document,
            buildPersonJsonLd(origin, {
              name: rawName,
              slug: entitySlug,
              role: inspectorData.type === "setter" ? "setter" : "player",
              countryName:
                typeof entity.countryName === "string"
                  ? entity.countryName
                  : typeof entity.country === "string"
                    ? entity.country
                    : undefined,
              homeGym:
                typeof entity.homeGym === "string" ? entity.homeGym : undefined,
              ig:
                typeof entity.igHandle === "string"
                  ? entity.igHandle
                  : typeof entity.ig === "string"
                    ? entity.ig
                    : undefined,
            }),
            jsonLdSyncOptions,
          );
        }
        return;
      }

      if (inspectorData.type === "challenge") {
        const pts = Math.round(Number(entity.points || 0));
        const lvlSuffix = pts > 0 ? `LVL ${pts} CHALLENGE` : "CHALLENGE";
        if (upperName) {
          document.title = `${upperName} — ${lvlSuffix} — APEX SKILL RUN`;
        }
        if (rawName && entitySlug) {
          syncClientJsonLdTag(
            document,
            buildChallengeJsonLd(origin, {
              name: rawName,
              slug: entitySlug,
              city: typeof entity.city === "string" ? entity.city : undefined,
              stateProv:
                typeof entity.stateProv === "string"
                  ? entity.stateProv
                  : undefined,
              country:
                typeof entity.country === "string" ? entity.country : undefined,
              points: pts > 0 ? pts : undefined,
              length:
                typeof entity.length === "number"
                  ? entity.length
                  : Number(entity.length) || undefined,
              elevation:
                typeof entity.elevation === "number"
                  ? entity.elevation
                  : Number.isFinite(Number(entity.elevation)) &&
                      entity.elevation !== "" &&
                      entity.elevation != null
                    ? Number(entity.elevation)
                    : undefined,
              parsedCoords: Array.isArray(entity.parsedCoords)
                ? (entity.parsedCoords as [number, number])
                : null,
              notes: typeof entity.notes === "string" ? entity.notes : undefined,
            }),
            jsonLdSyncOptions,
          );
        }
        return;
      }

      if (upperName) {
        const kindLabel =
          inspectorData.type === "gym"
            ? "GYM"
            : inspectorData.type === "team"
              ? "TEAM"
              : "REGION";
        document.title = `${upperName} — ${kindLabel} — APEX SKILL RUN`;
      }
      syncClientJsonLdTag(
        document,
        buildWebAppJsonLd(origin, kpiStats || undefined),
        jsonLdSyncOptions,
      );
      return;
    }

    if (view === "challenges" || view === "map") {
      document.title = "CHALLENGE MAP — APEX SKILL RUN";
    } else if (view === "hof" || view === "wof") {
      document.title = "HALL OF FAME — APEX SKILL RUN";
    } else if (
      [
        "rankings",
        "stats",
        "players",
        "teams",
        "gyms",
        "regions",
        "setters",
      ].includes(view)
    ) {
      document.title = "LEADERBOARDS — APEX SKILL RUN";
    } else {
      document.title =
        "APEX SKILL RUN — Global Skill Parkour League & Challenge Map";
    }
    syncClientJsonLdTag(
      document,
      buildWebAppJsonLd(origin, kpiStats || undefined),
      jsonLdSyncOptions,
    );
  }, [
    isLoading,
    activeLocation.pathname,
    backgroundLocation.pathname,
    inspectorData,
    view,
    kpiStats,
  ]);

  useTouchZoomPolicy();

  // Scope overscroll-behavior-y: none to the interactive map route so Home & Rankings retain native pull-to-refresh
  useEffect(() => {
    if (typeof document === "undefined") return;
    if (view === "challenges") {
      document.documentElement.setAttribute("data-map-route", "true");
    } else {
      document.documentElement.removeAttribute("data-map-route");
    }
    return () => {
      document.documentElement.removeAttribute("data-map-route");
    };
  }, [view]);

  const [hasVisitedChallenges, setHasVisitedChallenges] = useState(
    view === "challenges",
  );
  useEffect(() => {
    if (view === "challenges") {
      if (!hasVisitedChallenges) {
        setHasVisitedChallenges(true);
      }
      return;
    }
    if (!hasVisitedChallenges) return;
    // Reclaim ~100MB Mapbox WebGL context off-tab (45s on mobile touch devices to avoid iOS Safari GPU eviction, 3m on desktop); viewport restores seamlessly from mapViewport store
    const isCoarsePointer =
      typeof window !== "undefined" &&
      (window.matchMedia("(pointer: coarse)").matches || window.innerWidth < 768);
    // If a heavy GPU/media modal (Submit modal with SpotPinPicker/4K video or Video player) opens
    // while off the Challenges tab on mobile, reclaim the ~100MB background Mapbox WebGL context immediately.
    if (
      isCoarsePointer &&
      ((isSubmitModalOpen && !isSubmitMinimized) || Boolean(playingVideoUrl))
    ) {
      setHasVisitedChallenges(false);
      return;
    }
    const keepAliveMs = isCoarsePointer ? 45_000 : 180_000;
    const idleTimer = window.setTimeout(() => {
      setHasVisitedChallenges(false);
    }, keepAliveMs);
    return () => window.clearTimeout(idleTimer);
  }, [
    view,
    hasVisitedChallenges,
    isSubmitModalOpen,
    isSubmitMinimized,
    playingVideoUrl,
  ]);

  const [isHeroScrolled, setIsHeroScrolled] = useState(false);
  React.useLayoutEffect(() => {
    if (view !== "home") {
      setIsHeroScrolled(false);
      return;
    }
    const handleScroll = () => {
      const heroH =
        window.innerWidth < 768
          ? window.innerHeight * 0.82
          : window.innerHeight - 44;
      // Switch to solid header chrome before the bottom-anchored hero headline & CTAs reach the top bar
      const threshold = Math.max(40, heroH - 280);
      setIsHeroScrolled(window.scrollY > threshold);
    };
    handleScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });
    window.addEventListener("resize", handleScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", handleScroll);
      window.removeEventListener("resize", handleScroll);
    };
  }, [view]);

  const overHero = view === "home" && !isHeroScrolled;
  const overDarkHero = overHero && theme === "dark";
  const topModalChrome = useTopOpenModalChrome();

  // Keep iOS 26 Safari / standalone PWA status-bar tint (#asr-theme-color), root colorScheme,
  // and html/body overscroll background matched to the top-most LIFO surface without toggling .dark on #root.
  useLayoutEffect(() => {
    const isDarkTheme = theme === "dark";
    const baseBg = isDarkTheme ? "#030303" : "#FAFAFA";

    let effectiveChrome: ModalTopChrome | null = topModalChrome;
    if (!effectiveChrome) {
      if (playingVideoUrl) {
        effectiveChrome = "dark";
      } else if (
        isSearchOpen ||
        (isSubmitModalOpen && !isSubmitMinimized) ||
        showOnboarding ||
        storyCardPreview
      ) {
        effectiveChrome = "scrim";
      }
    }

    let metaColor: string;
    let rootBg: string;
    let rootColorScheme: "light" | "dark";

    if (effectiveChrome === "dark") {
      metaColor = "#030303";
      rootBg = "#030303";
      rootColorScheme = "dark";
    } else if (effectiveChrome === "scrim") {
      metaColor = "#030303";
      rootBg = baseBg;
      rootColorScheme = isDarkTheme ? "dark" : "light";
    } else if (effectiveChrome === "inspector") {
      metaColor = isDarkTheme ? "#030303" : "#FFFFFF";
      rootBg = isDarkTheme ? "#030303" : "#FFFFFF";
      rootColorScheme = isDarkTheme ? "dark" : "light";
    } else if (isDarkTheme) {
      metaColor = overHero ? "#030303" : "#09090b";
      rootBg = baseBg;
      rootColorScheme = "dark";
    } else {
      metaColor = overHero ? "#FAFAFA" : "#FFFFFF";
      rootBg = baseBg;
      rootColorScheme = "light";
    }

    document.documentElement.style.backgroundColor = rootBg;
    document.documentElement.style.colorScheme = rootColorScheme;
    document.body.style.backgroundColor = rootBg;

    const themeMeta = document.getElementById("asr-theme-color");
    if (themeMeta) {
      themeMeta.setAttribute("content", metaColor);
    }
  }, [
    theme,
    overHero,
    topModalChrome,
    playingVideoUrl,
    isSearchOpen,
    isSubmitModalOpen,
    isSubmitMinimized,
    showOnboarding,
    storyCardPreview,
  ]);

  const handleViewChange = useCallback(
    (v: string) => {
      const targetPath = v === "home" ? "/" : `/${v}`;
      const isOnTargetView =
        !inspectorData &&
        (backgroundLocation.pathname === targetPath ||
          (v === "rankings" && view === "rankings"));

      if (v === "challenges" && view === "challenges" && !inspectorData) {
        triggerMapReset();
        return;
      }

      if (isOnTargetView) {
        if (typeof window !== "undefined" && window.scrollY > 40) {
          scrollToTopSmooth();
          return;
        }
        if (
          !backgroundLocation.search &&
          backgroundLocation.pathname === targetPath
        ) {
          scrollToTopSmooth();
          triggerRefresh();
          return;
        }
      }

      navigate(targetPath);
      window.scrollTo({ top: 0, behavior: "auto" });
    },
    [
      navigate,
      backgroundLocation.pathname,
      backgroundLocation.search,
      inspectorData,
      view,
      triggerMapReset,
      triggerRefresh,
    ],
  );

  const inspectorScrollKey = inspectorData
    ? `${inspectorData.type}-${String(inspectorData.data?.name || inspectorData.data?.pKey || "")}`
    : "closed";

  return (
    <div
      className={cn(
        "flex flex-col transition-colors duration-150",
        view === "challenges" ? "fixed inset-0 overflow-hidden" : "min-h-[100dvh]",
        theme === "dark"
          ? "dark theme-bg-base text-zinc-100 selection:bg-blue-500/30"
          : "theme-bg-base text-zinc-900 selection:bg-blue-500/20",
      )}
    >
      {/* Background Ambient Glow (unmounted over full-bleed WebGL map) */}
      {view !== "challenges" && (
        <div
          className={cn(
            "fixed inset-0 pointer-events-none",
            theme === "dark"
              ? "bg-[radial-gradient(ellipse_80%_80%_at_50%_-20%,rgba(59,130,246,0.08),rgba(0,0,0,0))]"
              : "bg-[radial-gradient(ellipse_80%_80%_at_50%_-20%,rgba(59,130,246,0.06),rgba(255,255,255,0))]",
          )}
        />
      )}

      {/* Global Noise Texture (unmounted over full-bleed WebGL map; zero mix-blend-mode) */}
      {view !== "challenges" && (
        <div
          className={cn(
            "fixed inset-0 pointer-events-none textured-surface",
            theme === "dark" ? "opacity-[0.045]" : "opacity-[0.035]",
          )}
        />
      )}

      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[200] focus:px-4 focus:py-2.5 focus:rounded-xl focus:bg-blue-600 focus:text-white focus:font-bold focus:text-xs focus:uppercase focus:tracking-widest focus:shadow-xl outline-none"
      >
        Skip to content
      </a>

      <RouteScrollRestoration />

      {showOnboarding && (
        <ModalChunkErrorBoundary
          theme={theme}
          title="Onboarding"
          onDismiss={() => setShowOnboarding(false)}
        >
          <React.Suspense
            fallback={
              <ModalChunkLoadingFallback
                theme={theme}
                label="Loading Guide"
                onCancel={() => setShowOnboarding(false)}
              />
            }
          >
            <ASROnboarding
              isOpen={showOnboarding}
              onClose={() => setShowOnboarding(false)}
            />
          </React.Suspense>
        </ModalChunkErrorBoundary>
      )}

      <div
        data-asr-fixed-chrome={view === "home" ? "true" : undefined}
        className={cn(
          "w-full flex flex-col pointer-events-auto z-[70]",
          view === "home" ? "fixed top-0 left-0 right-0" : "sticky top-0",
        )}
      >
        <ASRHeader
          theme={theme as "light" | "dark"}
          setTheme={setTheme}
          currentView={view}
          onNavigateView={handleViewChange}
          activeEntitySlug={inspectorData?.data?.name ? slugify(inspectorData.data.name) : null}
          activeEntityType={inspectorData?.type || null}
          activeEntityName={inspectorData?.data?.name || null}
          activeEntityCountry={
            typeof inspectorData?.data?.country === "string"
              ? inspectorData.data.country
              : null
          }
          activeEntityCity={
            typeof inspectorData?.data?.city === "string"
              ? inspectorData.data.city
              : null
          }
          isTransparent={view === "home"}
          overHero={overHero}
          overDarkHero={overDarkHero}
        />
      </div>

      <main
        id="main-content"
        className={cn(
          "flex-1 w-full mx-auto flex flex-col relative pt-0",
          view === "challenges" || view === "home" ? "max-w-none" : "max-w-7xl",
        )}
      >
        <div className="flex-1 flex flex-col">
          {hasVisitedChallenges && (
            <RouteErrorBoundary resetKey="challenges-keep-alive">
              <React.Suspense
                fallback={
                  view === "challenges" ? (
                    <div className="flex-1 flex flex-col items-center justify-center min-h-[50vh]">
                      <div className="w-10 h-10 border-4 border-blue-500 border-t-transparent rounded-full animate-spin opacity-70" />
                    </div>
                  ) : null
                }
              >
                <div
                  aria-hidden={view !== "challenges"}
                  inert={view !== "challenges" ? true : undefined}
                  className={cn(
                    "flex-1 flex flex-col",
                    view === "challenges" ? "" : "hidden",
                  )}
                >
                  <MapSkillsView
                    theme={theme}
                    isActive={view === "challenges"}
                  />
                </div>
              </React.Suspense>
            </RouteErrorBoundary>
          )}
          <RouteErrorBoundary resetKey={backgroundLocation.pathname}>
            <React.Suspense
              fallback={
                view !== "challenges" ? (
                  <div
                    className={cn(
                      "flex-1 flex flex-col items-center justify-center",
                      view === "home"
                        ? theme === "dark"
                          ? "min-h-[100dvh] bg-[#030303]"
                          : "min-h-[100dvh] bg-[#FAFAFA]"
                        : "min-h-[50vh]",
                    )}
                  >
                    <div className="w-10 h-10 border-4 border-blue-500 border-t-transparent rounded-full animate-spin opacity-70" />
                  </div>
                ) : null
              }
            >
              <Routes location={backgroundLocation}>
                <Route
                  path="/"
                  element={
                    <div className="flex-1 flex flex-col">
                      <HomeView />
                    </div>
                  }
                />
                <Route
                  path="/rankings"
                  element={
                    <div className="flex-1 flex flex-col">
                      <RankingsView theme={theme} />
                    </div>
                  }
                />
                <Route path="/stats" element={<LegacyStatsRedirect />} />
                <Route
                  path="/players/:id?"
                  element={
                    <div className="flex-1 flex flex-col">
                      <RankingsView theme={theme} />
                    </div>
                  }
                />
                <Route
                  path="/teams/:id?"
                  element={
                    <div className="flex-1 flex flex-col">
                      <RankingsView theme={theme} />
                    </div>
                  }
                />
                <Route
                  path="/gyms/:id?"
                  element={
                    <div className="flex-1 flex flex-col">
                      <RankingsView theme={theme} />
                    </div>
                  }
                />
                <Route path="/regions" element={<BareRegionsRedirect />} />
                <Route
                  path="/regions/:id"
                  element={
                    <div className="flex-1 flex flex-col">
                      <RankingsView theme={theme} />
                    </div>
                  }
                />
                <Route
                  path="/setters/:id?"
                  element={
                    <div className="flex-1 flex flex-col">
                      <RankingsView theme={theme} />
                    </div>
                  }
                />
                <Route path="/home" element={<Navigate to="/" replace />} />
                <Route path="/submit" element={<SubmitRouteRedirect />} />
                <Route path="/map/:id?" element={<LegacyMapRedirect />} />
                <Route path="/challenges/:id?" element={null} />
                <Route path="/wof" element={<Navigate to="/hof" replace />} />
                <Route
                  path="/hof"
                  element={
                    <div className="flex-1 flex flex-col">
                      <RankingsView theme={theme} />
                    </div>
                  }
                />
                <Route
                  path="*"
                  element={
                    !isLoading ? (
                      <NotFoundView requestedPath={activeLocation.pathname} />
                    ) : (
                      <div />
                    )
                  }
                />
              </Routes>
            </React.Suspense>
          </RouteErrorBoundary>
        </div>
        {view !== "challenges" && <ASRFooter />}
      </main>

      <ASRNavDock currentView={view} setView={handleViewChange} theme={theme} />
      <OfflineIndicator theme={theme} />
      {(isSearchOpen || hasOpenedSearch) && (
        <ModalChunkErrorBoundary
          isOpen={isSearchOpen}
          theme={theme}
          title="Search"
          onDismiss={() => {
            setIsSearchOpen(false);
            setHasOpenedSearch(false);
          }}
        >
          <React.Suspense
            fallback={
              isSearchOpen ? (
                <ModalChunkLoadingFallback
                  theme={theme}
                  label="Loading Search"
                  onCancel={() => setIsSearchOpen(false)}
                />
              ) : null
            }
          >
            <ASRGlobalSearch theme={theme} />
          </React.Suspense>
        </ModalChunkErrorBoundary>
      )}

      {/* Details Modal */}
      <ASRBaseModal
        isOpen={Boolean(inspectorData)}
        onClose={closeModals}
        onBack={goBackOne}
        onForward={goForwardOne}
        canForward={canGoForward}
        theme={theme}
        scrollKey={inspectorScrollKey}
        coldEntryBaseUrl={coldEntryBaseUrl}
        history={inspectorDataObj.history}
        historyIndex={inspectorDataObj.historyIndex}
        onJump={(idx) => {
          const spacesToGoBack = inspectorDataObj.historyIndex - idx;
          if (spacesToGoBack > 0) {
            jumpBackSteps(spacesToGoBack);
          }
        }}
        title={
          inspectorData?.data?.name ||
          inspectorData?.data?.skillName ||
          inspectorData?.data?.athleteName ||
          "Detail"
        }
      >
        <RouteErrorBoundary resetKey={inspectorScrollKey}>
          <React.Suspense
            fallback={
              <div className="flex-1 flex flex-col items-center justify-center min-h-[50vh]">
                <div className="w-10 h-10 border-4 border-blue-500 border-t-transparent rounded-full animate-spin opacity-70" />
              </div>
            }
          >
            <InspectorBody
              key={inspectorScrollKey}
              item={inspectorData?.data}
              type={inspectorData?.type}
              options={(inspectorData as { options?: Record<string, unknown> })?.options}
              onEntityClick={navigateToEntity}
              theme={theme}
              initialMode={
                (
                  inspectorData as {
                    options?: { initialMode?: "all-time" | "2026" };
                  }
                )?.options?.initialMode
              }
              isNotFound={(inspectorData as { isNotFound?: boolean })?.isNotFound}
              requestedId={(inspectorData as { requestedId?: string })?.requestedId}
            />
          </React.Suspense>
        </RouteErrorBoundary>
      </ASRBaseModal>

      {playingVideoUrl && (
        <ModalChunkErrorBoundary
          theme={theme}
          title="Video Player"
          onDismiss={closeVideo}
        >
          <React.Suspense
            fallback={
              <ModalChunkLoadingFallback
                theme={theme}
                label="Loading Video"
                onCancel={closeVideo}
              />
            }
          >
            <ASRVideoModal />
          </React.Suspense>
        </ModalChunkErrorBoundary>
      )}
      {isSubmitModalOpen && (
        <ModalChunkErrorBoundary
          theme={theme}
          title="Submit"
          onDismiss={() => setIsSubmitModalOpen(false)}
        >
          <React.Suspense
            fallback={
              <ModalChunkLoadingFallback
                theme={theme}
                label="Opening Submit"
                onCancel={() => setIsSubmitModalOpen(false)}
              />
            }
          >
            <ASRSubmitModal />
          </React.Suspense>
        </ModalChunkErrorBoundary>
      )}
      {storyCardPreview && (
        <ModalChunkErrorBoundary
          theme={theme}
          title="Story Card"
          onDismiss={closeStoryCardPreview}
        >
          <React.Suspense
            fallback={
              <ModalChunkLoadingFallback
                theme={theme}
                label="Preparing Story Card"
                onCancel={closeStoryCardPreview}
              />
            }
          >
            <StoryCardPreviewModal theme={theme} />
          </React.Suspense>
        </ModalChunkErrorBoundary>
      )}
    </div>
  );
}
