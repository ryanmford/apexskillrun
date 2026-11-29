/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, {
  useState,
  useCallback,
  useEffect,
} from "react";
import { useLocation, useNavigate, useParams, Routes, Route, Navigate } from "react-router-dom";
import { AlertCircle, Pin, ArrowLeftRight } from "lucide-react";
import { ASRHeader } from "./components/common/ASRHeader";
import { ASRNavDock } from "./components/common/ASRNavDock";
import { ASRBaseModal } from "./components/common/ASRBaseModal";
import { ASRFooter } from "./components/common/ASRFooter";
import { ASRGlobalSearch } from "./components/common/ASRGlobalSearch";
import { OfflineIndicator } from "./components/common/OfflineIndicator";

const CHUNK_RELOAD_KEY = "asr_chunk_reload_ts";

function isChunkLoadError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || "");
  return (
    msg.includes("Failed to fetch dynamically imported module") ||
    msg.includes("Importing a module script failed") ||
    msg.includes("ChunkLoadError") ||
    msg.includes("Loading chunk")
  );
}

function lazyWithRetry<T extends React.ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
  retries = 2,
) {
  return React.lazy(async () => {
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        return await importer();
      } catch (err) {
        lastError = err;
        if (!isChunkLoadError(err)) throw err;
        if (attempt < retries) {
          await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
        }
      }
    }

    if (typeof window !== "undefined") {
      try {
        const lastReload = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || "0");
        const now = Date.now();
        if (!lastReload || now - lastReload > 15000) {
          sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
          window.location.reload();
          return await new Promise<never>(() => {});
        }
      } catch {
        // Ignore sessionStorage errors in restricted frames
      }
    }

    throw lastError;
  });
}

const ASROnboarding = lazyWithRetry(() => import("./components/common/ASROnboarding").then(m => ({ default: m.ASROnboarding })));
const ASRVideoModal = lazyWithRetry(() => import("./components/common/ASRVideoModal").then(m => ({ default: m.ASRVideoModal })));
const ASRSubmitModal = lazyWithRetry(() => import("./components/common/ASRSubmitModal").then(m => ({ default: m.ASRSubmitModal })));
const RankingsView = lazyWithRetry(() => import("./components/views/RankingsView").then(m => ({ default: m.RankingsView })));
const HomeView = lazyWithRetry(() => import("./components/views/HomeView").then(m => ({ default: m.HomeView })));
const MapSkillsView = lazyWithRetry(() => import("./components/views/MapSkillsView").then(m => ({ default: m.MapSkillsView })));
const ASRWallOfFame = lazyWithRetry(() => import("./components/views/ASRWallOfFame").then(m => ({ default: m.ASRWallOfFame })));
const ASRVideoAnnotator = lazyWithRetry(() => import("./components/views/ASRVideoAnnotator").then(m => ({ default: m.ASRVideoAnnotator })));
const InspectorBody = lazyWithRetry(() => import("./components/inspector/InspectorBody").then(m => ({ default: m.InspectorBody })));

import { motion } from "motion/react";
import { RouteScrollRestoration } from "./components/common/RouteScrollRestoration";
import { useAppStore } from "./store/useAppStore";
import { useDataStore } from "./store/useDataStore";
import { CONFIG, cn, trackPageview } from "./lib/asr-utils";
import { ThemeContext } from "./theme-context";
import { GlobalErrorBoundary } from "./components/common/GlobalErrorBoundary";
import { ErrorBoundary as RouteErrorBoundary } from "./components/common/ErrorBoundary";
import {
  useURLState,
  useAppNavigation,
  useInspectorData,
} from "./hooks/useDerivedData";
import { useFetchASRData } from "./hooks/useASRData";

function LegacyMapRedirect() {
  const { id } = useParams();
  const location = useLocation();
  const target = id
    ? `/challenges/${encodeURIComponent(id)}${location.search}`
    : `/challenges${location.search}`;
  return <Navigate to={target} replace state={location.state} />;
}

function getInitialTheme(): "light" | "dark" {
  // 1. Honor cross-app `?theme=light|dark` handoff from Apex Parkour World / Apex Speed Run
  if (typeof window !== "undefined") {
    try {
      const params = new URLSearchParams(window.location.search);
      const urlTheme = params.get("theme");
      if (urlTheme === "light" || urlTheme === "dark") {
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
  try {
    if (typeof localStorage !== "undefined") {
      const p = localStorage.getItem(CONFIG.PREFS_KEY);
      if (p) {
        const prefs = JSON.parse(p);
        if (prefs.theme === "light" || prefs.theme === "dark") return prefs.theme;
      }
    }
  } catch (e) {
    console.warn("localStorage not available in current environment", e);
  }
  if (typeof window !== "undefined" && window.matchMedia) {
    if (window.matchMedia("(prefers-color-scheme: light)").matches) return "light";
  }
  return "dark";
}

export default function App() {
  const [theme, setTheme] = useState<"light" | "dark">(getInitialTheme);

  // Initiate global data fetching
  useFetchASRData();

  return (
    <GlobalErrorBoundary theme={theme}>
      <ThemeContext.Provider value={theme}>
        <MainAppContent theme={theme} setTheme={setTheme} />
      </ThemeContext.Provider>
    </GlobalErrorBoundary>
  );
}

function MainAppContent({
  theme,
  setTheme,
}: {
  theme: "light" | "dark";
  setTheme: (theme: "light" | "dark") => void;
}) {
  const isLoading = useDataStore((s) => s.isLoading);
  const showOnboarding = useAppStore((s) => s.showOnboarding);
  const setShowOnboarding = useAppStore((s) => s.setShowOnboarding);
  const playingVideoUrl = useAppStore((s) => s.playingVideoUrl);
  const isSubmitModalOpen = useAppStore((s) => s.isSubmitModalOpen);
  const pinnedPlayerKey = useAppStore((s) => s.pinnedPlayerKey);
  const setPinnedPlayerKey = useAppStore((s) => s.setPinnedPlayerKey);

  const { eventType, setEventType } = useURLState();
  const { navigateToEntity, closeModals, goBackOne, canGoForward, goForwardOne } =
    useAppNavigation();

  useEffect(() => {
    try {
      const p = localStorage.getItem(CONFIG.PREFS_KEY);
      const parsed = p ? JSON.parse(p) : {};
      parsed.theme = theme;
      localStorage.setItem(CONFIG.PREFS_KEY, JSON.stringify(parsed));
    } catch (e) {
      console.warn("Could not write theme to localStorage:", e);
    }

    const bg = theme === "dark" ? "#030303" : "#FAFAFA";
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.style.backgroundColor = bg;
    document.body.style.backgroundColor = bg;
    const themeMeta = document.getElementById("asr-theme-color");
    if (themeMeta) themeMeta.setAttribute("content", bg);
  }, [theme]);

  // Cross-tab theme synchronization via storage event
  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key !== CONFIG.PREFS_KEY || !e.newValue) return;
      try {
        const parsed = JSON.parse(e.newValue);
        if (parsed.theme === "light" || parsed.theme === "dark") {
          setTheme(parsed.theme);
        }
      } catch {
        // ignore malformed storage payloads
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [setTheme]);

  const activeLocation = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    trackPageview(activeLocation.pathname);
  }, [activeLocation.pathname]);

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
  const setActiveSkillId = useAppStore((s) => s.setActiveSkillId);

  const isChallengeInspectorOpen = inspectorData?.type === "challenge";
  const prevChallengeInspectorOpenRef = React.useRef(isChallengeInspectorOpen);
  useEffect(() => {
    if (prevChallengeInspectorOpenRef.current && !isChallengeInspectorOpen) {
      setActiveSkillId(null);
    }
    prevChallengeInspectorOpenRef.current = isChallengeInspectorOpen;
  }, [isChallengeInspectorOpen, setActiveSkillId]);

  const view = backgroundLocation.pathname.split("/")[1] || "rankings";

  const [isHeroScrolled, setIsHeroScrolled] = useState(false);
  useEffect(() => {
    if (view !== "home") {
      setIsHeroScrolled(false);
      return;
    }
    const handleScroll = () => {
      const threshold = Math.max(40, window.innerHeight - 120);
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

  const overDarkHero = view === "home" && !isHeroScrolled;

  const handleViewChange = useCallback(
    (v: string) => {
      const targetPath = `/${v}`;
      const isSameRoot =
        backgroundLocation.pathname === targetPath &&
        !backgroundLocation.search &&
        !inspectorData;

      if (isSameRoot) {
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }

      navigate(targetPath);
      window.scrollTo({ top: 0, behavior: "instant" });
    },
    [navigate, backgroundLocation.pathname, backgroundLocation.search, inspectorData],
  );

  // Pin & Compare actions for player / setter inspector modals
  const isPlayerInspect =
    Boolean(inspectorData) &&
    (inspectorData?.type === "player" || inspectorData?.type === "setter") &&
    Boolean(inspectorData?.data?.name);

  const inspectedPKey = inspectorData?.data?.pKey || inspectorData?.data?.name || null;
  const isCurrentPinned = Boolean(
    isPlayerInspect && inspectedPKey && pinnedPlayerKey === inspectedPKey,
  );

  const handleTogglePin = () => {
    if (!inspectedPKey) return;
    setPinnedPlayerKey(isCurrentPinned ? null : inspectedPKey);
  };

  const handleOpenCompare = () => {
    const params = new URLSearchParams(activeLocation.search);
    if (params.has("compare")) {
      params.delete("compare");
    } else {
      params.set("compare", "open");
    }
    const nextSearch = params.toString();
    navigate(`${activeLocation.pathname}${nextSearch ? `?${nextSearch}` : ""}`, {
      state: activeLocation.state,
      replace: true,
    });
  };

  const modalHeaderActions = isPlayerInspect ? (
    <>
      <button
        type="button"
        onClick={handleTogglePin}
        title={isCurrentPinned ? "Unpin player" : "Pin my record"}
        aria-label={isCurrentPinned ? "Unpin player" : "Pin my record"}
        className={cn(
          "p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl active:scale-95 transition-all outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
          isCurrentPinned
            ? "text-purple-500 bg-purple-500/15"
            : theme === "dark"
              ? "text-zinc-400 hover:text-white hover:bg-zinc-800/40"
              : "text-zinc-500 hover:text-black hover:bg-slate-100",
        )}
      >
        <Pin size={17} strokeWidth={2.5} className={isCurrentPinned ? "fill-purple-500" : ""} />
      </button>
      <button
        type="button"
        onClick={handleOpenCompare}
        title="Compare head-to-head"
        aria-label="Compare head-to-head"
        className={cn(
          "p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl active:scale-95 transition-all outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
          new URLSearchParams(activeLocation.search).has("compare")
            ? "text-purple-500 bg-purple-500/15"
            : theme === "dark"
              ? "text-zinc-400 hover:text-white hover:bg-zinc-800/40"
              : "text-zinc-500 hover:text-black hover:bg-slate-100",
        )}
      >
        <ArrowLeftRight size={17} strokeWidth={2.5} />
      </button>
    </>
  ) : undefined;

  return (
    <div
      className={cn(
        "flex flex-col transition-colors duration-500",
        view === "challenges" ? "fixed inset-0 overflow-hidden" : "min-h-[100dvh]",
        theme === "dark"
          ? "dark theme-bg-base text-zinc-100 selection:bg-purple-500/30"
          : "theme-bg-base text-zinc-900 selection:bg-purple-500/20",
      )}
    >
      {/* Background Texture/Gradient */}
      <div
        className={cn(
          "fixed inset-0 pointer-events-none transition-opacity duration-1000",
          theme === "dark"
            ? "bg-[radial-gradient(ellipse_80%_80%_at_50%_-20%,rgba(168,85,247,0.08),rgba(255,255,255,0))] opacity-100"
            : "bg-[radial-gradient(ellipse_80%_80%_at_50%_-20%,rgba(168,85,247,0.09),rgba(0,0,0,0))] opacity-100",
        )}
      />

      {/* Global Noise Texture */}
      <div
        className={cn(
          "fixed inset-0 pointer-events-none textured-surface transition-opacity duration-500",
          theme === "dark" ? "opacity-[0.03] mix-blend-screen" : "opacity-[0.04] mix-blend-multiply",
        )}
      />

      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[200] focus:px-4 focus:py-2.5 focus:rounded-xl focus:bg-purple-600 focus:text-white focus:font-bold focus:text-xs focus:uppercase focus:tracking-widest focus:shadow-xl outline-none"
      >
        Skip to content
      </a>

      <RouteScrollRestoration />

      {showOnboarding && (
        <React.Suspense fallback={null}>
          <ASROnboarding
            isOpen={showOnboarding}
            onClose={() => setShowOnboarding(false)}
          />
        </React.Suspense>
      )}

      <div className="w-full flex flex-col pointer-events-auto transition-all duration-300 sticky top-0 z-[70]">
        <ASRHeader
          theme={theme as "light" | "dark"}
          setTheme={setTheme}
          eventType={eventType as "all-time" | "2026"}
          setEventType={setEventType}
          currentView={view}
          onNavigateView={handleViewChange}
          activeEntity={inspectorData}
          hideTabs={view === "hof" || view === "setters" || view === "home"}
          isTransparent={view === "home"}
          overDarkHero={overDarkHero}
        />
      </div>

      <main
        id="main-content"
        className={cn(
          "flex-1 w-full mx-auto flex flex-col relative",
          view === "challenges" || view === "admin"
            ? "max-w-none pt-0"
            : "max-w-7xl pt-0 sm:pt-4",
          view === "home"
            ? "pt-0 sm:pt-0 -mt-[calc(64px+var(--pwa-top-clear))] sm:-mt-[calc(72px+var(--pwa-top-clear))]"
            : "",
        )}
      >
        <div className="flex-1 flex flex-col">
          <RouteErrorBoundary resetKey={backgroundLocation.pathname}>
            <React.Suspense
              fallback={
                <div className="flex-1 flex flex-col items-center justify-center min-h-[50vh]">
                  <div className="w-10 h-10 border-4 border-purple-500 border-t-transparent rounded-full animate-spin opacity-70" />
                </div>
              }
            >
              <Routes location={backgroundLocation}>
                <Route path="/" element={<Navigate to="/home" replace />} />
                <Route
                  path="/rankings"
                  element={
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ duration: 0.15 }}
                      className="flex-1 flex flex-col"
                    >
                      <RankingsView theme={theme} />
                    </motion.div>
                  }
                />
                <Route
                  path="/players/:id?"
                  element={
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ duration: 0.15 }}
                      className="flex-1 flex flex-col"
                    >
                      <RankingsView theme={theme} />
                    </motion.div>
                  }
                />
                <Route
                  path="/teams/:id?"
                  element={
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ duration: 0.15 }}
                      className="flex-1 flex flex-col"
                    >
                      <RankingsView theme={theme} />
                    </motion.div>
                  }
                />
                <Route
                  path="/gyms/:id?"
                  element={
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ duration: 0.15 }}
                      className="flex-1 flex flex-col"
                    >
                      <RankingsView theme={theme} />
                    </motion.div>
                  }
                />
                <Route
                  path="/regions/:id?"
                  element={
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ duration: 0.15 }}
                      className="flex-1 flex flex-col"
                    >
                      <RankingsView theme={theme} />
                    </motion.div>
                  }
                />
                <Route
                  path="/setters/:id?"
                  element={
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ duration: 0.15 }}
                      className="flex-1 flex flex-col"
                    >
                      <RankingsView theme={theme} />
                    </motion.div>
                  }
                />
                <Route
                  path="/home"
                  element={
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ duration: 0.15 }}
                      className="flex-1 flex flex-col"
                    >
                      <HomeView />
                    </motion.div>
                  }
                />
                <Route path="/map/:id?" element={<LegacyMapRedirect />} />
                <Route
                  path="/challenges/:id?"
                  element={
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ duration: 0.15 }}
                      className="flex-1 flex flex-col"
                    >
                      <MapSkillsView theme={theme} />
                    </motion.div>
                  }
                />
                <Route path="/wof" element={<Navigate to="/hof" replace />} />
                <Route
                  path="/hof"
                  element={
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ duration: 0.15 }}
                      className="flex flex-col"
                    >
                      <ASRWallOfFame theme={theme} onEntityClick={navigateToEntity} />
                    </motion.div>
                  }
                />
                <Route
                  path="/admin/annotator"
                  element={
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ duration: 0.15 }}
                      className="flex-1 flex flex-col bg-black min-h-0 z-50 relative"
                    >
                      <ASRVideoAnnotator theme={theme} />
                    </motion.div>
                  }
                />
                <Route
                  path="*"
                  element={
                    !isLoading ? (
                      <motion.div
                        initial={{ opacity: 0, scale: 0.95 }}
                        animate={{ opacity: 1, scale: 1 }}
                        className="flex-1 flex flex-col items-center justify-center p-12 text-center opacity-50"
                      >
                        <div className="w-12 h-12 rounded-2xl border-2 border-dashed border-current mb-4 flex items-center justify-center">
                          <AlertCircle size={24} />
                        </div>
                        <h2 className="text-sm font-black uppercase tracking-[0.2em] mb-2">
                          PAGE NOT FOUND
                        </h2>
                        <p className="text-[10px] font-medium tracking-widest max-w-[200px]">
                          THE REQUESTED VIEW &ldquo;{view.toUpperCase()}&rdquo; IS NOT AVAILABLE.
                        </p>
                        <button
                          type="button"
                          onClick={() => navigate("/home", { replace: false })}
                          className="mt-6 px-6 py-2.5 rounded-full border border-current text-[10px] font-black uppercase tracking-widest hover:bg-current/5 transition-all outline-none focus-visible:ring-2 focus-visible:ring-purple-500 active:scale-95"
                        >
                          RETURN HOME
                        </button>
                      </motion.div>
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
      <ASRGlobalSearch theme={theme} />

      {/* Details Modal */}
      <ASRBaseModal
        isOpen={Boolean(inspectorData)}
        onClose={closeModals}
        onBack={goBackOne}
        onForward={goForwardOne}
        canForward={canGoForward}
        theme={theme}
        headerActions={modalHeaderActions}
        history={inspectorDataObj.history}
        historyIndex={inspectorDataObj.historyIndex}
        onJump={(idx) => {
          const spacesToGoBack = inspectorDataObj.historyIndex - idx;
          if (spacesToGoBack > 0) {
            let targetLoc = activeLocation;
            for (let i = 0; i < spacesToGoBack; i++) {
              if (targetLoc.state?.backgroundLocation) {
                targetLoc = targetLoc.state.backgroundLocation;
              }
            }
            navigate(`${targetLoc.pathname}${targetLoc.search}`, {
              state: targetLoc.state,
              replace: true,
            });
          }
        }}
        title={
          inspectorData?.data?.name ||
          inspectorData?.data?.skillName ||
          inspectorData?.data?.athleteName ||
          "Detail"
        }
      >
        <RouteErrorBoundary
          resetKey={
            inspectorData
              ? `${inspectorData.type}-${inspectorData.data?.name || inspectorData.data?.pKey}`
              : "closed"
          }
        >
          <React.Suspense
            fallback={
              <div className="flex-1 flex flex-col items-center justify-center min-h-[50vh]">
                <div className="w-10 h-10 border-4 border-purple-500 border-t-transparent rounded-full animate-spin opacity-70" />
              </div>
            }
          >
            <InspectorBody
              key={
                inspectorData
                  ? `${inspectorData.type}-${inspectorData.data?.name || inspectorData.data?.pKey}`
                  : "empty"
              }
              item={inspectorData?.data}
              type={inspectorData?.type}
              options={(inspectorData as { options?: Record<string, unknown> })?.options}
              onEntityClick={navigateToEntity}
              theme={theme}
              initialMode={
                (inspectorData as { options?: { initialMode?: "all-time" } })?.options?.initialMode
              }
              isNotFound={(inspectorData as { isNotFound?: boolean })?.isNotFound}
              requestedId={(inspectorData as { requestedId?: string })?.requestedId}
            />
          </React.Suspense>
        </RouteErrorBoundary>
      </ASRBaseModal>

      {playingVideoUrl && (
        <React.Suspense fallback={null}>
          <ASRVideoModal />
        </React.Suspense>
      )}
      {isSubmitModalOpen && (
        <React.Suspense fallback={null}>
          <ASRSubmitModal />
        </React.Suspense>
      )}
    </div>
  );
}
