import React, { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronRight, ChevronDown, MapPin, Users } from "lucide-react";
import { cn } from "../../../lib/asr-utils";
import { useDataStore } from "../../../store/useDataStore";
import { preloadRouteChunk } from "../../../lib/route-preload";

interface HeroVideoAsset {
  src: string;
  fallbackSrc?: string;
  poster: string;
}

const ALL_HERO_VIDEOS: HeroVideoAsset[] = [
  {
    src: "/hero-clip-0060.mp4",
    poster: "/posters/hero-clip-0060.webp",
  },
  {
    src: "/hero-clip-2066.mp4",
    poster: "/posters/hero-clip-2066.webp",
  },
  {
    src: "/hero-clip-7801.mp4",
    poster: "/posters/hero-clip-7801.webp",
  },
  {
    src: "/jason-bergeron-UMC-1.mp4",
    fallbackSrc:
      "https://raw.githubusercontent.com/ryanmford/apexskillrun-old/main/public/jason-bergeron-UMC-1.mp4",
    poster: "/posters/jason-bergeron-UMC-1.webp",
  },
  {
    src: "/olof-wood-tac-stride-plyo-stick.mp4",
    fallbackSrc:
      "https://raw.githubusercontent.com/ryanmford/apexskillrun-old/main/public/olof-wood-tac-stride-plyo-stick.mp4",
    poster: "/posters/olof-wood-tac-stride-plyo-stick.webp",
  },
];

interface WorkingHeroEntry {
  index: number;
  video: HeroVideoAsset;
  src: string;
}

type VideoWithFrameCallback = HTMLVideoElement & {
  requestVideoFrameCallback?: (callback: () => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

const CROSSFADE_MS = 320;
const PRE_END_LEAD_SEC = 0.35;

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

function isSaveDataEnabled(): boolean {
  if (typeof navigator === "undefined") return false;
  const conn = (
    navigator as Navigator & { connection?: { saveData?: boolean } }
  ).connection;
  return Boolean(conn?.saveData);
}

function pickInitialHeroIndex(): number {
  const key = "asr_skill_hero_video_index";
  // Cold session deterministically starts on clip 0 to match preloaded LCP poster
  let nextIndex = 0;
  try {
    const saved = sessionStorage.getItem(key);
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
    sessionStorage.setItem(key, String(nextIndex));
  } catch {
    // safe fallback if sessionStorage is unavailable
  }
  return nextIndex;
}

interface HomeHeroProps {
  theme: "light" | "dark";
  onGetStarted: () => void;
  onJumpToContent: () => void;
}

export const HomeHero = React.memo(
  ({ theme, onGetStarted, onJumpToContent }: HomeHeroProps) => {
    const navigate = useNavigate();
    const kpiStats = useDataStore((s) => s.kpiStats);
    const [failedUrls, setFailedUrls] = React.useState<string[]>([]);
    const [activeSlot, setActiveSlot] = React.useState<0 | 1>(0);
    const [outgoingSlot, setOutgoingSlot] = React.useState<0 | 1 | null>(null);
    const [standbyArmed, setStandbyArmed] = React.useState(false);
    const [hasFirstFrame, setHasFirstFrame] = React.useState(false);
    const [reducedMotion, setReducedMotion] = React.useState(() =>
      typeof window !== "undefined" && window.matchMedia
        ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
        : false,
    );
    const [saveData] = React.useState(isSaveDataEnabled);

    const [slotIndices, setSlotIndices] = React.useState<[number, number]>(
      () => {
        const first = pickInitialHeroIndex();
        const second = (first + 1) % ALL_HERO_VIDEOS.length;
        return [first, second];
      },
    );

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

    const slotRefs = React.useRef<
      [HTMLVideoElement | null, HTMLVideoElement | null]
    >([null, null]);
    const heroContainerRef = React.useRef<HTMLDivElement>(null);
    const isHeroVisibleRef = React.useRef(true);
    const reducedMotionRef = React.useRef(reducedMotion);
    const activeSlotRef = React.useRef<0 | 1>(activeSlot);
    const workingEntriesRef = React.useRef<WorkingHeroEntry[]>(workingEntries);
    const isSwappingRef = React.useRef(false);
    const swapCleanupTimerRef = React.useRef<number | null>(null);
    const swapWaitCleanupRef = React.useRef<(() => void) | null>(null);

    React.useEffect(() => {
      activeSlotRef.current = activeSlot;
    }, [activeSlot]);

    React.useEffect(() => {
      workingEntriesRef.current = workingEntries;
    }, [workingEntries]);

    React.useEffect(() => {
      reducedMotionRef.current = reducedMotion;
    }, [reducedMotion]);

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

    React.useEffect(() => clearPendingSwapTimers, [clearPendingSwapTimers]);

    // Ensure the active video plays whenever its resolved src changes (initial mount or fallback swap)
    const activeSrc = activeEntry?.src ?? null;
    React.useEffect(() => {
      const video = slotRefs.current[activeSlotRef.current];
      if (!video || !activeSrc) return;
      video.muted = true;
      if (reducedMotionRef.current) {
        video.pause();
        return;
      }
      if (isHeroVisibleRef.current && document.visibilityState === "visible") {
        if (video.paused) {
          video.play()?.catch(() => {
            // Safe catch for autoplay restrictions
          });
        }
      }
    }, [activeSrc, activeSlot]);

    // Pause/resume active video on viewport visibility, tab visibility, and reduced-motion changes
    React.useEffect(() => {
      const container = heroContainerRef.current;
      const mq =
        typeof window !== "undefined" && window.matchMedia
          ? window.matchMedia("(prefers-reduced-motion: reduce)")
          : null;

      const syncPlayback = () => {
        const activeVideo = slotRefs.current[activeSlotRef.current];
        const inactiveVideo =
          slotRefs.current[activeSlotRef.current === 0 ? 1 : 0];

        if (inactiveVideo && !isSwappingRef.current && !inactiveVideo.paused) {
          inactiveVideo.pause();
        }
        if (!activeVideo) return;

        const shouldPlay =
          !reducedMotionRef.current &&
          isHeroVisibleRef.current &&
          (typeof document === "undefined" ||
            document.visibilityState === "visible");
        if (shouldPlay) {
          activeVideo.muted = true;
          if (activeVideo.paused) activeVideo.play()?.catch(() => {});
        } else if (!activeVideo.paused) {
          activeVideo.pause();
        }
      };

      const onMotionChange = (e: MediaQueryListEvent) => {
        reducedMotionRef.current = e.matches;
        setReducedMotion(e.matches);
        syncPlayback();
      };
      mq?.addEventListener?.("change", onMotionChange);

      let observer: IntersectionObserver | null = null;
      if (container && typeof IntersectionObserver !== "undefined") {
        observer = new IntersectionObserver(
          (entries) => {
            isHeroVisibleRef.current = Boolean(entries[0]?.isIntersecting);
            syncPlayback();
          },
          { threshold: 0.05 },
        );
        observer.observe(container);
      }

      document.addEventListener("visibilitychange", syncPlayback);
      return () => {
        observer?.disconnect();
        mq?.removeEventListener?.("change", onMotionChange);
        document.removeEventListener("visibilitychange", syncPlayback);
      };
    }, []);

    const beginSwapToStandby = React.useCallback(
      (fromSlot: 0 | 1, requireBuffered: boolean) => {
        if (
          isSwappingRef.current ||
          fromSlot !== activeSlotRef.current ||
          reducedMotionRef.current ||
          workingEntriesRef.current.length <= 1
        ) {
          return;
        }

        const toSlot: 0 | 1 = fromSlot === 0 ? 1 : 0;
        const nextVideo = slotRefs.current[toSlot] as VideoWithFrameCallback | null;
        if (!nextVideo || !standbyEntry) return;
        if (requireBuffered && nextVideo.readyState < 2) return;

        isSwappingRef.current = true;
        const targetIndex = standbyEntry.index;

        if (nextVideo.currentTime > 0.05) {
          try {
            nextVideo.currentTime = 0;
          } catch {
            // ignore seek errors before metadata loads
          }
        }
        nextVideo.muted = true;

        let committed = false;
        let frameWaitStarted = false;
        let frameCbHandle: number | null = null;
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

        const commitSwap = () => {
          if (committed) return;
          committed = true;
          detachWaiters();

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
          detachWaiters();
          isSwappingRef.current = false;
        };

        swapWaitCleanupRef.current = detachWaiters;
        nextVideo.addEventListener("playing", onNextPlaying, { once: true });
        nextVideo.addEventListener("error", onNextError, { once: true });

        // Safety fallback so a slow/stalled clip never permanently locks swapping
        fallbackTimer = window.setTimeout(() => {
          if (!committed) {
            if (nextVideo.readyState >= 2) {
              commitSwap();
            } else {
              detachWaiters();
              isSwappingRef.current = false;
            }
          }
        }, 2500);

        const playPromise = nextVideo.play();
        if (playPromise) {
          playPromise
            .then(() => {
              if (!committed && nextVideo.readyState >= 2 && !nextVideo.paused) {
                onNextPlaying();
              }
            })
            .catch(() => {
              detachWaiters();
              isSwappingRef.current = false;
            });
        }
      },
      [standbyEntry],
    );

    // If the active clip already ended while standby was recovering from an error, advance once standby has a new src
    const standbySrc = standbyEntry?.src ?? null;
    React.useEffect(() => {
      if (!standbySrc || !standbyArmed || isSwappingRef.current) return;
      const currentSlot = activeSlotRef.current;
      const activeVideo = slotRefs.current[currentSlot];
      if (activeVideo?.ended) {
        beginSwapToStandby(currentSlot, false);
      }
    }, [standbySrc, standbyArmed, beginSwapToStandby]);

    const handleSlotPlaying = React.useCallback((slot: 0 | 1) => {
      if (slot === activeSlotRef.current) {
        setHasFirstFrame(true);
        setStandbyArmed(true);
      }
    }, []);

    const handleSlotTimeUpdate = React.useCallback(
      (slot: 0 | 1, e: React.SyntheticEvent<HTMLVideoElement>) => {
        if (slot !== activeSlotRef.current || isSwappingRef.current) return;
        const v = e.currentTarget;
        if (!hasFirstFrame && v.currentTime > 0) {
          setHasFirstFrame(true);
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
        if (workingEntriesRef.current.length <= 1) return;
        if (!standbyArmed) setStandbyArmed(true);
        beginSwapToStandby(slot, false);
      },
      [standbyArmed, beginSwapToStandby],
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

    const hasLiveCounts =
      (kpiStats?.countries || 0) > 0 &&
      (kpiStats?.cities || 0) > 0 &&
      (kpiStats?.challenges || 0) > 0;

    const showVideos = workingEntries.length > 0 && !reducedMotion && !saveData;

    return (
      <div
        ref={heroContainerRef}
        className={cn(
          "relative h-[100dvh] md:h-[calc(100dvh-44px)] w-full flex flex-col justify-start overflow-hidden transition-colors duration-500 group z-10",
          theme === "dark" ? "bg-[#0A0A0A]" : "bg-black",
        )}
      >
        <div className="absolute inset-0 z-0 bg-black">
          <div className="absolute inset-0 opacity-85">
            <img
              src={fallbackPosterSrc}
              alt=""
              aria-hidden="true"
              className={cn(
                "absolute inset-0 w-full h-full object-cover z-0 transition-opacity duration-300",
                showVideos && hasFirstFrame ? "opacity-0" : "opacity-100",
              )}
            />
            {showVideos &&
              ([0, 1] as const).map((slot) => {
                const entry = slotEntries[slot];
                if (!entry) return null;
                const isActive = slot === activeSlot;
                const isOutgoing = slot === outgoingSlot;
                const isVisible = (isActive && hasFirstFrame) || isOutgoing;

                return (
                  <video
                    key={slot}
                    ref={(el) => {
                      slotRefs.current[slot] = el;
                    }}
                    src={entry.src}
                    preload="auto"
                    playsInline
                    muted
                    loop={isActive && workingEntries.length <= 1}
                    onPlaying={() => handleSlotPlaying(slot)}
                    onTimeUpdate={(e) => handleSlotTimeUpdate(slot, e)}
                    onEnded={() => handleSlotEnded(slot)}
                    onError={() => handleSlotError(slot, entry.src)}
                    className={cn(
                      "absolute inset-0 w-full h-full object-cover",
                      isActive ? "z-[2] transition-opacity duration-300" : "z-[1]",
                      isVisible
                        ? "opacity-100"
                        : "opacity-0 pointer-events-none",
                    )}
                  />
                );
              })}
          </div>
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_0%,rgba(0,0,0,0.65)_100%)] pointer-events-none z-[3]" />
          <div className="absolute inset-0 bg-gradient-to-b from-black/75 via-black/20 to-black/85 pointer-events-none z-[3]" />
        </div>

        <div
          className="absolute left-0 right-0 w-full max-w-4xl mx-auto px-4 pointer-events-none z-10 flex flex-col items-center text-center bottom-[152px] sm:bottom-[168px] md:bottom-[96px] gap-4 sm:gap-5 asr-fade-in"
          style={{
            marginBottom: "env(safe-area-inset-bottom, 0px)",
          }}
        >
          <div className="space-y-2 max-w-2xl">
            <h1 className="font-display text-3xl sm:text-5xl md:text-6xl font-black uppercase tracking-tight leading-[0.95] text-white drop-shadow-[0_4px_24px_rgba(0,0,0,0.75)]">
              LVL 1–100 OUTDOOR SKILL PARKOUR.
            </h1>
            <p className="text-xs sm:text-sm font-mono uppercase tracking-[0.14em] text-zinc-200/90 tabular-nums">
              {hasLiveCounts
                ? `${kpiStats.countries} COUNTRIES · ${kpiStats.cities} CITIES · ${kpiStats.challenges} CHALLENGES`
                : "PASS OR FAIL. VERIFIED ON VIDEO."}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2.5 sm:gap-3 relative z-30 pointer-events-auto">
            <button
              type="button"
              onPointerEnter={() => preloadRouteChunk("challenges")}
              onFocus={() => preloadRouteChunk("challenges")}
              onClick={() => navigate("/challenges")}
              className="group/btn min-h-[48px] px-6 sm:px-7 py-3 rounded-full bg-purple-600 hover:bg-purple-500 text-white font-display text-xs sm:text-sm font-black uppercase tracking-widest inline-flex items-center justify-center gap-2 shadow-[0_8px_30px_rgba(147,51,234,0.45)] transition-all active:scale-[0.97] outline-none focus-visible:ring-2 focus-visible:ring-purple-400 focus-visible:ring-offset-2 focus-visible:ring-offset-black cursor-pointer"
            >
              <MapPin size={15} strokeWidth={2.5} />
              <span>Explore Map</span>
              <ChevronRight className="w-4 h-4 group-hover/btn:translate-x-0.5 transition-transform" />
            </button>

            <button
              type="button"
              onPointerEnter={() => preloadRouteChunk("rankings")}
              onFocus={() => preloadRouteChunk("rankings")}
              onClick={() => navigate("/rankings")}
              className="min-h-[48px] px-5 sm:px-6 py-3 rounded-full bg-black/50 hover:bg-black/70 backdrop-blur-md border border-white/25 hover:border-white/45 text-white font-display text-xs sm:text-sm font-black uppercase tracking-widest inline-flex items-center justify-center gap-2 transition-all active:scale-[0.97] outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black cursor-pointer"
            >
              <Users size={15} strokeWidth={2.5} />
              <span>Leaderboards</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onGetStarted}
            className="pointer-events-auto min-h-[36px] px-3 py-1 rounded-full text-[11px] font-mono font-bold uppercase tracking-[0.18em] text-zinc-200/80 hover:text-white transition-colors underline underline-offset-4 decoration-white/35 hover:decoration-purple-400 outline-none focus-visible:ring-2 focus-visible:ring-purple-400 cursor-pointer"
          >
            How it works
          </button>
        </div>

        <div
          className="absolute left-0 right-0 w-full mx-auto px-4 z-20 flex justify-center bottom-[96px] sm:bottom-[108px] md:bottom-[30px] pointer-events-auto select-none"
          style={{
            marginBottom: "env(safe-area-inset-bottom, 0px)",
          }}
        >
          <button
            type="button"
            onClick={onJumpToContent}
            aria-label="Jump to next section"
            className="flex items-center justify-center w-11 h-11 text-zinc-300 hover:text-white active:scale-90 transition-all duration-200 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500 rounded-full"
          >
            <ChevronDown size={24} strokeWidth={2.25} className="motion-safe:animate-bounce" />
          </button>
        </div>
      </div>
    );
  },
);
