import React, { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { MapPin, Trophy } from "lucide-react";
import { cn } from "../../../lib/core-utils";
import { useAppStore } from "../../../store/useAppStore";
import { useDataStore } from "../../../store/useDataStore";
import { preloadRouteChunk } from "../../../lib/route-preload";
import {
  CountUp,
  resetCountUpSessionKeysForTest,
} from "../../common/CountUp";

interface HeroVideoAsset {
  src: string;
  fallbackSrc?: string;
  poster: string;
}

const HERO_ASSET_REV = "?v=4";
const RAW_HERO_BASE =
  "https://raw.githubusercontent.com/ryanmford/apexskillrun/main/public";

const ALL_HERO_VIDEOS: HeroVideoAsset[] = [
  "hero-clip-0060",
  "hero-clip-1710",
  "hero-clip-7801",
  "jason-bergeron-UMC-1",
  "olof-wood-tac-stride-plyo-stick",
].map((slug) => ({
  src: `/${slug}.mp4${HERO_ASSET_REV}`,
  fallbackSrc: `${RAW_HERO_BASE}/${slug}.mp4`,
  poster: `/posters/${slug}.webp${HERO_ASSET_REV}`,
}));

interface WorkingHeroEntry {
  index: number;
  video: HeroVideoAsset;
  src: string;
}

type VideoWithFrameCallback = HTMLVideoElement & {
  requestVideoFrameCallback?: (callback: () => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

type NetworkInformationLike = {
  saveData?: boolean;
  effectiveType?: string;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
};

const CROSSFADE_MS = 320;
const PRE_END_LEAD_SEC = 0.35;
const MAX_AUTO_RESUME_RETRIES = 3;

function getNetworkConnection(): NetworkInformationLike | undefined {
  if (typeof navigator === "undefined") return undefined;
  return (
    navigator as Navigator & {
      connection?: NetworkInformationLike;
    }
  ).connection;
}

function isSaveDataEnabled(): boolean {
  const conn = getNetworkConnection();
  // Only suppress video for explicit user Data Saver or crippled 2G links.
  // Never gate on "3g": Chromium classifies high-RTT (>270ms) Wi-Fi/VPNs as "3g".
  return Boolean(
    conn?.saveData ||
      conn?.effectiveType === "slow-2g" ||
      conn?.effectiveType === "2g",
  );
}

function enforceMutedInlineVideoAttrs(el: HTMLVideoElement | null): void {
  if (!el) return;
  el.defaultMuted = true;
  el.muted = true;
  el.playsInline = true;
  if (!el.hasAttribute("muted")) el.setAttribute("muted", "");
  if (!el.hasAttribute("playsinline")) el.setAttribute("playsinline", "");
  if (!el.hasAttribute("webkit-playsinline")) {
    el.setAttribute("webkit-playsinline", "");
  }
}

function resolveWorkingSrc(
  video: HeroVideoAsset,
  failedUrls: string[],
): string | null {
  if (!failedUrls.includes(video.src)) return video.src;
  if (video.fallbackSrc && !failedUrls.includes(video.fallbackSrc)) {
    return video.fallbackSrc;
  }
  return null;
}

function resolveEntryForIndex(
  workingEntries: WorkingHeroEntry[],
  desiredIndex: number,
): WorkingHeroEntry | null {
  if (workingEntries.length === 0) return null;
  const exact = workingEntries.find((e) => e.index === desiredIndex);
  if (exact) return exact;
  const next = workingEntries.find((e) => e.index > desiredIndex);
  return next ?? workingEntries[0];
}

function getNextWorkingIndex(
  workingEntries: WorkingHeroEntry[],
  currentIndex: number,
): number {
  if (workingEntries.length === 0) return currentIndex;
  const pos = workingEntries.findIndex((e) => e.index === currentIndex);
  if (pos === -1) return workingEntries[0].index;
  return workingEntries[(pos + 1) % workingEntries.length].index;
}

const HERO_SESSION_INDEX_KEY = "asr_skill_hero_video_index";

function pickInitialHeroIndex(): number {
  // Pure read: cold session deterministically starts on clip 0 to match preloaded LCP poster
  let nextIndex = 0;
  try {
    const saved = sessionStorage.getItem(HERO_SESSION_INDEX_KEY);
    if (saved !== null) {
      const parsed = parseInt(saved, 10);
      if (
        !Number.isNaN(parsed) &&
        parsed >= 0 &&
        parsed < ALL_HERO_VIDEOS.length
      ) {
        nextIndex = (parsed + 1) % ALL_HERO_VIDEOS.length;
      }
    }
  } catch {
    // safe fallback if sessionStorage is unavailable
  }
  return nextIndex;
}

export function resetHeroKpiCountUpForTest(): void {
  resetCountUpSessionKeysForTest();
}

interface HomeHeroProps {
  theme: "light" | "dark";
  onGetStarted: () => void;
}

export const HomeHero = React.memo(
  ({ theme, onGetStarted }: HomeHeroProps) => {
    const navigate = useNavigate();
    const kpiStats = useDataStore((s) => s.kpiStats);
    const isVideoModalOpen = useAppStore((s) => Boolean(s.playingVideoUrl));
    const [failedUrls, setFailedUrls] = React.useState<string[]>([]);
    const [activeSlot, setActiveSlot] = React.useState<0 | 1>(0);
    const [outgoingSlot, setOutgoingSlot] = React.useState<0 | 1 | null>(null);
    const [standbyArmed, setStandbyArmed] = React.useState(false);
    const [hasFirstFrame, setHasFirstFrame] = React.useState(false);
    const [videoMountReady, setVideoMountReady] = React.useState(false);
    const [reducedMotion, setReducedMotion] = React.useState(() =>
      typeof window !== "undefined" && window.matchMedia
        ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
        : false,
    );
    const [saveData, setSaveData] = React.useState(isSaveDataEnabled);

    // Track live Data Saver / connection changes so transient cold-boot readings self-correct
    React.useEffect(() => {
      const conn = getNetworkConnection();
      if (!conn || typeof conn.addEventListener !== "function") return;
      const onConnectionChange = () => {
        setSaveData(isSaveDataEnabled());
      };
      conn.addEventListener("change", onConnectionChange);
      return () => {
        conn.removeEventListener?.("change", onConnectionChange);
      };
    }, []);

    // Mount primary <video> immediately after the Frame-0 LCP poster commits (~2 frames)
    // with a 120ms timer fallback so backgrounded tabs (throttled rAF) still arm cleanly.
    React.useEffect(() => {
      if (reducedMotion || saveData) return;
      if (typeof window === "undefined") return;
      let cancelled = false;
      let raf1: number | null = null;
      let raf2: number | null = null;
      const markReady = () => {
        if (!cancelled) setVideoMountReady(true);
      };
      const fallbackTimer = window.setTimeout(markReady, 120);
      if (typeof window.requestAnimationFrame === "function") {
        raf1 = window.requestAnimationFrame(() => {
          raf2 = window.requestAnimationFrame(() => {
            window.clearTimeout(fallbackTimer);
            markReady();
          });
        });
      }
      return () => {
        cancelled = true;
        window.clearTimeout(fallbackTimer);
        if (raf1 !== null) window.cancelAnimationFrame(raf1);
        if (raf2 !== null) window.cancelAnimationFrame(raf2);
      };
    }, [reducedMotion, saveData]);

    const [slotIndices, setSlotIndices] = React.useState<[number, number]>(
      () => {
        const first = pickInitialHeroIndex();
        const second = (first + 1) % ALL_HERO_VIDEOS.length;
        return [first, second];
      },
    );

    const initialIndexPersistedRef = React.useRef(false);
    React.useEffect(() => {
      if (initialIndexPersistedRef.current) return;
      initialIndexPersistedRef.current = true;
      try {
        sessionStorage.setItem(HERO_SESSION_INDEX_KEY, String(slotIndices[0]));
      } catch {
        // safe fallback if sessionStorage is unavailable
      }
    }, [slotIndices]);

    const workingEntries = useMemo<WorkingHeroEntry[]>(
      () =>
        ALL_HERO_VIDEOS.map((video, index) => ({
          index,
          video,
          src: resolveWorkingSrc(video, failedUrls),
        })).filter((entry): entry is WorkingHeroEntry => entry.src !== null),
      [failedUrls],
    );

    const activeEntry = useMemo(
      () => resolveEntryForIndex(workingEntries, slotIndices[activeSlot]),
      [workingEntries, slotIndices, activeSlot],
    );

    const standbySlot: 0 | 1 = activeSlot === 0 ? 1 : 0;

    const standbyEntry = useMemo(() => {
      if (workingEntries.length <= 1 || !activeEntry) return null;
      const candidate = resolveEntryForIndex(
        workingEntries,
        slotIndices[standbySlot],
      );
      if (candidate && candidate.index !== activeEntry.index) return candidate;
      const nextIdx = getNextWorkingIndex(workingEntries, activeEntry.index);
      return resolveEntryForIndex(workingEntries, nextIdx);
    }, [workingEntries, slotIndices, standbySlot, activeEntry]);

    const slotEntries: [WorkingHeroEntry | null, WorkingHeroEntry | null] =
      activeSlot === 0
        ? [activeEntry, standbyArmed ? standbyEntry : null]
        : [standbyArmed ? standbyEntry : null, activeEntry];

    const fallbackPosterSrc =
      activeEntry?.video.poster ??
      ALL_HERO_VIDEOS[slotIndices[activeSlot]]?.poster ??
      ALL_HERO_VIDEOS[0].poster;

    const showVideos =
      videoMountReady &&
      workingEntries.length > 0 &&
      !reducedMotion &&
      !saveData;

    const slotRefs = React.useRef<
      [HTMLVideoElement | null, HTMLVideoElement | null]
    >([null, null]);
    const heroContainerRef = React.useRef<HTMLDivElement>(null);
    const isHeroVisibleRef = React.useRef(true);
    const reducedMotionRef = React.useRef(reducedMotion);
    const saveDataRef = React.useRef(saveData);
    const isVideoModalOpenRef = React.useRef(isVideoModalOpen);
    const showVideosRef = React.useRef(showVideos);
    const activeSlotRef = React.useRef<0 | 1>(activeSlot);
    const workingEntriesRef = React.useRef<WorkingHeroEntry[]>(workingEntries);
    const isSwappingRef = React.useRef(false);
    const swapCleanupTimerRef = React.useRef<number | null>(null);
    const swapWaitCleanupRef = React.useRef<(() => void) | null>(null);
    const firstFrameCleanupRef = React.useRef<(() => void) | null>(null);
    const pauseResumeTimerRef = React.useRef<number | null>(null);
    const wakeSettleTimerRef = React.useRef<number | null>(null);
    const autoResumeCountRef = React.useRef(0);
    const needsGestureUnlockRef = React.useRef(false);

    activeSlotRef.current = activeSlot;
    workingEntriesRef.current = workingEntries;
    reducedMotionRef.current = reducedMotion;
    saveDataRef.current = saveData;
    isVideoModalOpenRef.current = isVideoModalOpen;
    showVideosRef.current = showVideos;

    React.useEffect(() => {
      if (!showVideos) {
        setHasFirstFrame(false);
        setStandbyArmed(false);
      }
    }, [showVideos]);

    const clearPendingSwapTimers = React.useCallback(() => {
      if (swapCleanupTimerRef.current !== null) {
        window.clearTimeout(swapCleanupTimerRef.current);
        swapCleanupTimerRef.current = null;
      }
      if (swapWaitCleanupRef.current) {
        swapWaitCleanupRef.current();
        swapWaitCleanupRef.current = null;
      }
      isSwappingRef.current = false;
    }, []);

    React.useEffect(
      () => () => {
        clearPendingSwapTimers();
        if (firstFrameCleanupRef.current) {
          firstFrameCleanupRef.current();
          firstFrameCleanupRef.current = null;
        }
        if (pauseResumeTimerRef.current !== null) {
          window.clearTimeout(pauseResumeTimerRef.current);
          pauseResumeTimerRef.current = null;
        }
        if (wakeSettleTimerRef.current !== null) {
          window.clearTimeout(wakeSettleTimerRef.current);
          wakeSettleTimerRef.current = null;
        }
      },
      [clearPendingSwapTimers],
    );

    const shouldPlayActive = React.useCallback((): boolean => {
      return (
        showVideosRef.current &&
        !reducedMotionRef.current &&
        !saveDataRef.current &&
        !isVideoModalOpenRef.current &&
        isHeroVisibleRef.current &&
        (typeof document === "undefined" ||
          document.visibilityState !== "hidden")
      );
    }, []);

    const syncPlayback = React.useCallback(() => {
      const currentSlot = activeSlotRef.current;
      const activeVideo = slotRefs.current[currentSlot];
      const inactiveVideo = slotRefs.current[currentSlot === 0 ? 1 : 0];

      if (inactiveVideo && !isSwappingRef.current && !inactiveVideo.paused) {
        inactiveVideo.pause();
      }
      if (!activeVideo) return;

      enforceMutedInlineVideoAttrs(activeVideo);

      if (shouldPlayActive()) {
        if (activeVideo.ended && workingEntriesRef.current.length <= 1) {
          try {
            activeVideo.currentTime = 0;
          } catch {
            // ignore seek errors before metadata is ready
          }
        }
        if (activeVideo.paused) {
          const playPromise = activeVideo.play();
          if (playPromise && typeof playPromise.then === "function") {
            playPromise
              .then(() => {
                needsGestureUnlockRef.current = false;
              })
              .catch(() => {
                // Autoplay gated (e.g. iOS Low Power Mode or strict browser setting);
                // retry passively on the user's first pointer/touch/key interaction.
                needsGestureUnlockRef.current = true;
              });
          }
        }
      } else if (!activeVideo.paused) {
        activeVideo.pause();
      }
    }, [shouldPlayActive]);

    // Kick playback whenever <video> mounts (`showVideos`), active source/slot swaps, or modal/motion flags change
    const activeSrc = activeEntry?.src ?? null;
    React.useEffect(() => {
      autoResumeCountRef.current = 0;
      syncPlayback();
    }, [
      showVideos,
      activeSrc,
      activeSlot,
      isVideoModalOpen,
      reducedMotion,
      saveData,
      syncPlayback,
    ]);

    // Pause/resume active video on viewport intersection, tab/PWA wake, BFCache restore, reduced-motion, and first user gesture
    React.useEffect(() => {
      const container = heroContainerRef.current;
      const mq =
        typeof window !== "undefined" && window.matchMedia
          ? window.matchMedia("(prefers-reduced-motion: reduce)")
          : null;

      const onMotionChange = (e: MediaQueryListEvent) => {
        reducedMotionRef.current = e.matches;
        setReducedMotion(e.matches);
        syncPlayback();
      };
      if (mq) {
        if (typeof mq.addEventListener === "function") {
          mq.addEventListener("change", onMotionChange);
        } else {
          mq.addListener(onMotionChange);
        }
      }

      let observer: IntersectionObserver | null = null;
      if (container && typeof IntersectionObserver !== "undefined") {
        observer = new IntersectionObserver(
          (entries) => {
            isHeroVisibleRef.current = Boolean(entries[0]?.isIntersecting);
            syncPlayback();
          },
          { threshold: 0.01 },
        );
        observer.observe(container);
      }

      const handleWakeOrVisibility = () => {
        autoResumeCountRef.current = 0;
        syncPlayback();
        if (wakeSettleTimerRef.current !== null) {
          window.clearTimeout(wakeSettleTimerRef.current);
          wakeSettleTimerRef.current = null;
        }
        // iOS Standalone PWA (WKWebView) can take ~100ms to wake AVPlayer after app-switch or lock screen
        if (
          typeof document !== "undefined" &&
          document.visibilityState !== "hidden"
        ) {
          wakeSettleTimerRef.current = window.setTimeout(() => {
            wakeSettleTimerRef.current = null;
            syncPlayback();
          }, 160);
        }
      };

      const handleUserGestureUnlock = () => {
        const activeVideo = slotRefs.current[activeSlotRef.current];
        if (!activeVideo) return;
        if (
          (needsGestureUnlockRef.current || activeVideo.paused) &&
          shouldPlayActive()
        ) {
          syncPlayback();
        }
      };

      document.addEventListener("visibilitychange", handleWakeOrVisibility);
      window.addEventListener("pageshow", handleWakeOrVisibility);
      window.addEventListener("focus", handleWakeOrVisibility);
      window.addEventListener("pointerdown", handleUserGestureUnlock, {
        passive: true,
      });
      window.addEventListener("touchstart", handleUserGestureUnlock, {
        passive: true,
      });
      window.addEventListener("keydown", handleUserGestureUnlock, {
        passive: true,
      });

      return () => {
        observer?.disconnect();
        if (mq) {
          if (typeof mq.removeEventListener === "function") {
            mq.removeEventListener("change", onMotionChange);
          } else {
            mq.removeListener(onMotionChange);
          }
        }
        document.removeEventListener(
          "visibilitychange",
          handleWakeOrVisibility,
        );
        window.removeEventListener("pageshow", handleWakeOrVisibility);
        window.removeEventListener("focus", handleWakeOrVisibility);
        window.removeEventListener("pointerdown", handleUserGestureUnlock);
        window.removeEventListener("touchstart", handleUserGestureUnlock);
        window.removeEventListener("keydown", handleUserGestureUnlock);
      };
    }, [syncPlayback, shouldPlayActive]);

    const replaySlotFromStart = React.useCallback(
      (slot: 0 | 1) => {
        const v = slotRefs.current[slot];
        if (!v || !shouldPlayActive()) return;
        enforceMutedInlineVideoAttrs(v);
        try {
          v.currentTime = 0;
        } catch {
          // ignore seek errors before metadata loads
        }
        v.play()?.catch(() => {});
      },
      [shouldPlayActive],
    );

    const beginSwapToStandby = React.useCallback(
      (fromSlot: 0 | 1, requireBuffered: boolean): boolean => {
        if (
          isSwappingRef.current ||
          fromSlot !== activeSlotRef.current ||
          !shouldPlayActive() ||
          workingEntriesRef.current.length <= 1
        ) {
          return false;
        }

        const toSlot: 0 | 1 = fromSlot === 0 ? 1 : 0;
        const nextVideo = slotRefs.current[
          toSlot
        ] as VideoWithFrameCallback | null;
        if (!nextVideo || !standbyEntry) return false;
        if (requireBuffered && nextVideo.readyState < 2) return false;

        isSwappingRef.current = true;
        const targetIndex = standbyEntry.index;

        if (nextVideo.currentTime > 0.05) {
          try {
            nextVideo.currentTime = 0;
          } catch {
            // ignore seek errors before metadata loads
          }
        }
        enforceMutedInlineVideoAttrs(nextVideo);

        let committed = false;
        let frameWaitStarted = false;
        let frameCbHandle: number | null = null;
        let frameCapTimer: number | null = null;
        let fallbackTimer: number | null = null;
        let rafHandle: number | null = null;

        const detachWaiters = () => {
          nextVideo.removeEventListener("playing", onNextPlaying);
          nextVideo.removeEventListener("error", onNextError);
          if (
            frameCbHandle !== null &&
            typeof nextVideo.cancelVideoFrameCallback === "function"
          ) {
            nextVideo.cancelVideoFrameCallback(frameCbHandle);
            frameCbHandle = null;
          }
          if (frameCapTimer !== null) {
            window.clearTimeout(frameCapTimer);
            frameCapTimer = null;
          }
          if (fallbackTimer !== null) {
            window.clearTimeout(fallbackTimer);
            fallbackTimer = null;
          }
          if (rafHandle !== null) {
            window.cancelAnimationFrame(rafHandle);
            rafHandle = null;
          }
          if (swapWaitCleanupRef.current === detachWaiters) {
            swapWaitCleanupRef.current = null;
          }
        };

        const abortSwapAndKeepMotion = () => {
          detachWaiters();
          isSwappingRef.current = false;
          const activeVideo = slotRefs.current[fromSlot];
          if (
            activeVideo &&
            fromSlot === activeSlotRef.current &&
            (activeVideo.ended || activeVideo.paused)
          ) {
            replaySlotFromStart(fromSlot);
          }
        };

        const commitSwap = () => {
          if (committed) return;
          committed = true;
          detachWaiters();

          autoResumeCountRef.current = 0;
          setOutgoingSlot(fromSlot);
          setActiveSlot(toSlot);
          activeSlotRef.current = toSlot;
          setHasFirstFrame(true);

          if (swapCleanupTimerRef.current !== null) {
            window.clearTimeout(swapCleanupTimerRef.current);
          }
          swapCleanupTimerRef.current = window.setTimeout(() => {
            swapCleanupTimerRef.current = null;
            const prevVideo = slotRefs.current[fromSlot];
            if (prevVideo && !prevVideo.paused) {
              prevVideo.pause();
            }
            setOutgoingSlot(null);
            const nextAfterTarget = getNextWorkingIndex(
              workingEntriesRef.current,
              targetIndex,
            );
            setSlotIndices(() =>
              fromSlot === 0
                ? [nextAfterTarget, targetIndex]
                : [targetIndex, nextAfterTarget],
            );
            isSwappingRef.current = false;
          }, CROSSFADE_MS + 60);
        };

        const onNextPlaying = () => {
          if (frameWaitStarted || committed) return;
          frameWaitStarted = true;
          if (typeof nextVideo.requestVideoFrameCallback === "function") {
            // Cap rVFC wait at 120ms so WebKit background-layer throttling never delays crossfades
            frameCapTimer = window.setTimeout(() => {
              frameCapTimer = null;
              commitSwap();
            }, 120);
            frameCbHandle = nextVideo.requestVideoFrameCallback(() => {
              frameCbHandle = null;
              commitSwap();
            });
          } else {
            rafHandle = window.requestAnimationFrame(() => {
              rafHandle = null;
              commitSwap();
            });
          }
        };

        const onNextError = () => {
          abortSwapAndKeepMotion();
        };

        swapWaitCleanupRef.current = detachWaiters;
        nextVideo.addEventListener("playing", onNextPlaying, { once: true });
        nextVideo.addEventListener("error", onNextError, { once: true });

        // Tight safety cap: commit if buffered & playing, otherwise replay active clip so motion never freezes
        fallbackTimer = window.setTimeout(() => {
          if (!committed) {
            if (nextVideo.readyState >= 2 && !nextVideo.paused) {
              commitSwap();
            } else {
              abortSwapAndKeepMotion();
            }
          }
        }, 1200);

        const playPromise = nextVideo.play();
        if (playPromise && typeof playPromise.then === "function") {
          playPromise
            .then(() => {
              if (!committed && nextVideo.readyState >= 2 && !nextVideo.paused) {
                onNextPlaying();
              }
            })
            .catch(() => {
              abortSwapAndKeepMotion();
            });
        }
        return true;
      },
      [standbyEntry, shouldPlayActive, replaySlotFromStart],
    );

    // If the active clip ended while standby was recovering from an error, advance once standby resolves
    const standbySrc = standbyEntry?.src ?? null;
    React.useEffect(() => {
      if (!standbySrc || !standbyArmed || isSwappingRef.current) return;
      const currentSlot = activeSlotRef.current;
      const activeVideo = slotRefs.current[currentSlot];
      if (activeVideo?.ended) {
        if (!beginSwapToStandby(currentSlot, true)) {
          replaySlotFromStart(currentSlot);
        }
      }
    }, [standbySrc, standbyArmed, beginSwapToStandby, replaySlotFromStart]);

    // Defer arming the standby video slot until 1.0s after the first clip starts playing
    // so cold-boot bandwidth prioritizes the active clip and live snapshot over a second MP4 fetch.
    React.useEffect(() => {
      if (!hasFirstFrame || standbyArmed || reducedMotion || saveData) return;
      const timer = window.setTimeout(() => {
        setStandbyArmed(true);
      }, 1000);
      return () => window.clearTimeout(timer);
    }, [hasFirstFrame, standbyArmed, reducedMotion, saveData]);

    const handleSlotCanPlay = React.useCallback(
      (slot: 0 | 1) => {
        if (slot !== activeSlotRef.current || isSwappingRef.current) return;
        const v = slotRefs.current[slot];
        if (v && v.paused && shouldPlayActive()) {
          syncPlayback();
        }
      },
      [shouldPlayActive, syncPlayback],
    );

    const handleSlotPlaying = React.useCallback((slot: 0 | 1) => {
      if (slot !== activeSlotRef.current) return;
      const v = slotRefs.current[slot] as VideoWithFrameCallback | null;
      if (!v) {
        setHasFirstFrame(true);
        return;
      }
      if (firstFrameCleanupRef.current) {
        firstFrameCleanupRef.current();
        firstFrameCleanupRef.current = null;
      }
      if (typeof v.requestVideoFrameCallback === "function") {
        let handle: number | null = null;
        const timer = window.setTimeout(() => {
          firstFrameCleanupRef.current = null;
          if (!v.paused && v.readyState >= 2) {
            setHasFirstFrame(true);
          }
        }, 120);
        handle = v.requestVideoFrameCallback(() => {
          window.clearTimeout(timer);
          firstFrameCleanupRef.current = null;
          setHasFirstFrame(true);
        });
        firstFrameCleanupRef.current = () => {
          window.clearTimeout(timer);
          if (
            handle !== null &&
            typeof v.cancelVideoFrameCallback === "function"
          ) {
            v.cancelVideoFrameCallback(handle);
          }
        };
      } else {
        setHasFirstFrame(true);
      }
    }, []);

    const handleSlotPause = React.useCallback(
      (slot: 0 | 1, e: React.SyntheticEvent<HTMLVideoElement>) => {
        if (slot !== activeSlotRef.current || isSwappingRef.current) return;
        const v = e.currentTarget;
        if (v.ended || !shouldPlayActive()) return;
        // Self-heal transient browser pauses (AirPods connect/disconnect, iOS Control Center swipe, PWA launch)
        if (autoResumeCountRef.current >= MAX_AUTO_RESUME_RETRIES) return;
        autoResumeCountRef.current += 1;
        if (pauseResumeTimerRef.current !== null) {
          window.clearTimeout(pauseResumeTimerRef.current);
        }
        pauseResumeTimerRef.current = window.setTimeout(() => {
          pauseResumeTimerRef.current = null;
          if (slot === activeSlotRef.current && shouldPlayActive()) {
            syncPlayback();
          }
        }, 180);
      },
      [shouldPlayActive, syncPlayback],
    );

    const handleSlotTimeUpdate = React.useCallback(
      (slot: 0 | 1, e: React.SyntheticEvent<HTMLVideoElement>) => {
        if (slot !== activeSlotRef.current || isSwappingRef.current) return;
        const v = e.currentTarget;
        if (v.currentTime > 0.02) {
          if (!hasFirstFrame) {
            setHasFirstFrame(true);
          }
          if (v.currentTime > 0.1) {
            autoResumeCountRef.current = 0;
          }
        }
        if (
          !standbyArmed &&
          workingEntriesRef.current.length > 1 &&
          Number.isFinite(v.duration) &&
          v.duration > 1.2 &&
          v.duration - v.currentTime <= 1.5
        ) {
          setStandbyArmed(true);
        }
        if (
          standbyArmed &&
          workingEntriesRef.current.length > 1 &&
          Number.isFinite(v.duration) &&
          v.duration > 1.2 &&
          v.duration - v.currentTime <= PRE_END_LEAD_SEC
        ) {
          beginSwapToStandby(slot, true);
        }
      },
      [hasFirstFrame, standbyArmed, beginSwapToStandby],
    );

    const handleSlotEnded = React.useCallback(
      (slot: 0 | 1) => {
        if (slot !== activeSlotRef.current) return;
        if (workingEntriesRef.current.length <= 1) {
          replaySlotFromStart(slot);
          return;
        }
        if (!standbyArmed) {
          setStandbyArmed(true);
        }
        const toSlot: 0 | 1 = slot === 0 ? 1 : 0;
        const nextVideo = slotRefs.current[toSlot];
        // If standby is already buffered, swap immediately; otherwise loop active clip so motion never freezes
        if (nextVideo && nextVideo.readyState >= 2) {
          if (!beginSwapToStandby(slot, false)) {
            replaySlotFromStart(slot);
          }
        } else {
          replaySlotFromStart(slot);
        }
      },
      [standbyArmed, beginSwapToStandby, replaySlotFromStart],
    );

    const handleSlotError = React.useCallback(
      (slot: 0 | 1, failedSrc: string | null) => {
        if (!failedSrc) return;
        if (slot === activeSlotRef.current && isSwappingRef.current) {
          clearPendingSwapTimers();
        }
        setFailedUrls((prev) =>
          prev.includes(failedSrc) ? prev : [...prev, failedSrc],
        );
      },
      [clearPendingSwapTimers],
    );

    const challengesCount = Math.max(0, Math.round(kpiStats?.challenges || 0));
    const citiesCount = Math.max(0, Math.round(kpiStats?.cities || 0));
    const countriesCount = Math.max(0, Math.round(kpiStats?.countries || 0));
    const hasLiveCounts =
      challengesCount > 0 && citiesCount > 0 && countriesCount > 0;

    const isDark = theme === "dark";

    return (
      <div
        ref={heroContainerRef}
        className={cn(
          "relative h-[82vh] h-[82dvh] md:h-[calc(100vh-44px)] md:h-[calc(100dvh-44px)] w-full flex flex-col justify-start overflow-hidden transition-colors duration-300 group z-10",
          isDark ? "bg-[#0A0A0A]" : "bg-[#FAFAFA]",
        )}
      >
        <div
          className={cn(
            "absolute inset-0 z-0",
            isDark ? "bg-black" : "bg-[#FAFAFA]",
          )}
        >
          <div
            className={cn(
              "absolute inset-0",
              isDark ? "opacity-85" : "opacity-[0.66]",
            )}
          >
            {showVideos &&
              ([0, 1] as const).map((slot) => {
                const entry = slotEntries[slot];
                if (!entry) return null;
                const isActive = slot === activeSlot;
                const isOutgoing = slot === outgoingSlot;

                return (
                  <video
                    key={slot}
                    ref={(el) => {
                      slotRefs.current[slot] = el;
                      enforceMutedInlineVideoAttrs(el);
                    }}
                    src={entry.src}
                    preload="auto"
                    autoPlay={isActive}
                    playsInline
                    muted
                    disablePictureInPicture
                    disableRemotePlayback
                    tabIndex={-1}
                    aria-hidden="true"
                    data-asr-hero-video="true"
                    data-asr-hero-active={isActive ? "true" : "false"}
                    loop={isActive && workingEntries.length <= 1}
                    onLoadedMetadata={() => handleSlotCanPlay(slot)}
                    onLoadedData={() => handleSlotCanPlay(slot)}
                    onCanPlay={() => handleSlotCanPlay(slot)}
                    onPlaying={() => handleSlotPlaying(slot)}
                    onPause={(e) => handleSlotPause(slot, e)}
                    onTimeUpdate={(e) => handleSlotTimeUpdate(slot, e)}
                    onEnded={() => handleSlotEnded(slot)}
                    onError={() => handleSlotError(slot, entry.src)}
                    className={cn(
                      "asr-hero-video absolute inset-0 w-full h-full object-cover pointer-events-none",
                      isActive
                        ? "z-[2] opacity-100 transition-opacity duration-300"
                        : isOutgoing
                          ? "z-[1] opacity-100"
                          : "z-[1] opacity-[0.01]",
                    )}
                  />
                );
              })}
            {/* Frame-0 LCP poster sits above video at z-[3] and fades out once active video renders its first frame,
                so active <video> mounts at opacity:1 (never opacity:0, avoiding WebKit invisible-media throttling) */}
            <img
              src={fallbackPosterSrc}
              alt=""
              aria-hidden="true"
              fetchPriority="high"
              decoding="sync"
              className={cn(
                "absolute inset-0 w-full h-full object-cover z-[3] pointer-events-none transition-opacity duration-300",
                showVideos && hasFirstFrame ? "opacity-0" : "opacity-100",
              )}
            />
          </div>
          <div
            className={cn(
              "absolute inset-0 pointer-events-none z-[4]",
              isDark
                ? "bg-[radial-gradient(ellipse_at_center,transparent_0%,rgba(0,0,0,0.65)_100%)]"
                : "bg-[radial-gradient(ellipse_at_center,rgba(250,250,250,0.06)_0%,rgba(250,250,250,0.58)_100%)]",
            )}
          />
          <div
            className={cn(
              "absolute inset-0 pointer-events-none z-[4]",
              isDark
                ? "bg-gradient-to-b from-black/75 via-black/20 to-black/85"
                : "bg-gradient-to-b from-[#FAFAFA]/88 via-[#FAFAFA]/28 to-[#FAFAFA]",
            )}
          />
        </div>

        <div
          className="absolute left-0 right-0 w-full max-w-4xl mx-auto px-4 pointer-events-none z-10 flex flex-col items-center text-center bottom-8 sm:bottom-12 md:bottom-[76px] gap-3.5 sm:gap-5 asr-fade-in"
          style={{
            marginBottom: "env(safe-area-inset-bottom, 0px)",
          }}
        >
          <div className="space-y-2 w-full">
            <h1
              className={cn(
                "font-display text-[clamp(1.375rem,7.2vw,2.5rem)] sm:text-5xl md:text-6xl font-black uppercase tracking-tight leading-[0.95]",
                isDark
                  ? "text-white drop-shadow-[0_4px_24px_rgba(0,0,0,0.75)]"
                  : "text-zinc-950 drop-shadow-[0_2px_16px_rgba(255,255,255,0.92)]",
              )}
            >
              <span className="block whitespace-nowrap">LVL 1-100 PARKOUR</span>{" "}
              <span className="block whitespace-nowrap">SKILL CHALLENGES</span>
            </h1>
            <p
              aria-label={
                hasLiveCounts
                  ? `${challengesCount} CHALLENGES / ${citiesCount} CITIES / ${countriesCount} COUNTRIES`
                  : undefined
              }
              className={cn(
                "whitespace-nowrap text-[10px] xs:text-[11px] sm:text-sm font-mono uppercase tracking-[0.08em] sm:tracking-[0.14em] tabular-nums",
                isDark ? "text-zinc-200/90" : "text-zinc-800 font-bold",
              )}
            >
              {hasLiveCounts ? (
                <span aria-hidden="true">
                  <CountUp
                    end={challengesCount}
                    immediate
                    useGrouping={false}
                    reserveSlotWidth
                    ariaHidden
                    sessionKey="hero-kpi:challenges"
                  />{" "}
                  CHALLENGES{" "}
                  <span
                    className={
                      isDark ? "text-zinc-400/70" : "text-zinc-400 font-normal"
                    }
                  >
                    /
                  </span>{" "}
                  <CountUp
                    end={citiesCount}
                    immediate
                    useGrouping={false}
                    reserveSlotWidth
                    ariaHidden
                    sessionKey="hero-kpi:cities"
                  />{" "}
                  CITIES{" "}
                  <span
                    className={
                      isDark ? "text-zinc-400/70" : "text-zinc-400 font-normal"
                    }
                  >
                    /
                  </span>{" "}
                  <CountUp
                    end={countriesCount}
                    immediate
                    useGrouping={false}
                    reserveSlotWidth
                    ariaHidden
                    sessionKey="hero-kpi:countries"
                  />{" "}
                  COUNTRIES
                </span>
              ) : (
                "PASS OR FAIL. VERIFIED ON VIDEO."
              )}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 w-full max-w-md sm:max-w-none relative z-30 pointer-events-auto">
            <button
              type="button"
              onPointerEnter={() => preloadRouteChunk("challenges")}
              onFocus={() => preloadRouteChunk("challenges")}
              onTouchStart={() => preloadRouteChunk("challenges")}
              onClick={() => navigate("/challenges")}
              className={cn(
                "w-full sm:w-auto min-h-[48px] px-7 py-3.5 rounded-full bg-blue-600 hover:bg-blue-500 border border-blue-300/25 text-white font-display text-xs sm:text-sm font-black uppercase tracking-[0.14em] inline-flex items-center justify-center gap-2 shadow-[0_10px_28px_rgba(37,99,235,0.42)] transform-gpu backface-hidden transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.98] outline-none focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:ring-offset-2 cursor-pointer whitespace-nowrap",
                isDark
                  ? "focus-visible:ring-offset-black"
                  : "focus-visible:ring-offset-[#FAFAFA]",
              )}
            >
              <MapPin size={16} strokeWidth={2.5} />
              <span>Explore Map</span>
            </button>

            <button
              type="button"
              onPointerEnter={() => preloadRouteChunk("rankings")}
              onFocus={() => preloadRouteChunk("rankings")}
              onTouchStart={() => preloadRouteChunk("rankings")}
              onClick={() => navigate("/rankings")}
              className={cn(
                "w-full sm:w-auto min-h-[48px] px-7 py-3.5 rounded-full border sm:backdrop-blur-sm font-display text-xs sm:text-sm font-black uppercase tracking-[0.14em] inline-flex items-center justify-center gap-2 transform-gpu backface-hidden transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.98] outline-none focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:ring-offset-2 cursor-pointer whitespace-nowrap",
                isDark
                  ? "bg-black/70 hover:bg-black/85 border-white/25 hover:border-white/40 text-white shadow-xl focus-visible:ring-offset-black"
                  : "bg-white/92 hover:bg-white border-black/15 hover:border-black/25 text-zinc-950 shadow-lg focus-visible:ring-offset-[#FAFAFA]",
              )}
            >
              <Trophy size={16} strokeWidth={2.5} />
              <span>See Stats</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onGetStarted}
            className={cn(
              "pointer-events-auto min-h-[44px] sm:min-h-[36px] px-3 py-1 rounded-full text-[11px] font-mono font-bold uppercase tracking-[0.18em] transition-colors underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-blue-400 cursor-pointer whitespace-nowrap",
              isDark
                ? "text-zinc-200/80 hover:text-white decoration-white/35 hover:decoration-blue-400"
                : "text-zinc-700 hover:text-zinc-950 decoration-zinc-900/35 hover:decoration-blue-600",
            )}
          >
            How it works
          </button>
        </div>
      </div>
    );
  },
);
