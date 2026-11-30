import React, { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronRight, ChevronDown, MapPin, Users } from "lucide-react";
import { cn } from "../../../lib/asr-utils";
import { useDataStore } from "../../../store/useDataStore";
import { preloadRouteChunk } from "../../../lib/route-preload";

interface HeroVideoAsset {
  src: string;
  fallbackSrc: string;
  poster: string;
}

const ALL_HERO_VIDEOS: HeroVideoAsset[] = [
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

function resolveWorkingSrc(
  video: HeroVideoAsset,
  failedUrls: string[],
): string | null {
  if (!failedUrls.includes(video.src)) return video.src;
  if (!failedUrls.includes(video.fallbackSrc)) return video.fallbackSrc;
  return null;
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

    const [activeVideoIndex, setActiveVideoIndex] = React.useState(() => {
      const key = "asr_skill_hero_video_index";
      let nextIndex = Math.floor(Math.random() * ALL_HERO_VIDEOS.length);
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
    });

    const workingEntries = useMemo(
      () =>
        ALL_HERO_VIDEOS.map((video, index) => ({
          index,
          video,
          src: resolveWorkingSrc(video, failedUrls),
        })).filter(
          (entry): entry is { index: number; video: HeroVideoAsset; src: string } =>
            entry.src !== null,
        ),
      [failedUrls],
    );

    const activeEntry = useMemo(() => {
      const preferred = workingEntries.find((e) => e.index === activeVideoIndex);
      return preferred ?? workingEntries[0] ?? null;
    }, [workingEntries, activeVideoIndex]);

    const currentVideoSrc = activeEntry?.src ?? null;
    const currentPosterSrc =
      activeEntry?.video.poster ??
      ALL_HERO_VIDEOS[activeVideoIndex]?.poster ??
      ALL_HERO_VIDEOS[0].poster;

    const videoRef = React.useRef<HTMLVideoElement>(null);
    const heroContainerRef = React.useRef<HTMLDivElement>(null);
    const isHeroVisibleRef = React.useRef(true);
    const reducedMotionRef = React.useRef(false);

    React.useEffect(() => {
      const mq =
        typeof window !== "undefined" && window.matchMedia
          ? window.matchMedia("(prefers-reduced-motion: reduce)")
          : null;
      reducedMotionRef.current = Boolean(mq?.matches);

      const video = videoRef.current;
      if (!video || !currentVideoSrc) return;
      video.muted = true;
      video.load();
      if (reducedMotionRef.current) {
        video.pause();
        return;
      }
      if (isHeroVisibleRef.current && document.visibilityState === "visible") {
        video.play()?.catch(() => {
          // Safe catch for autoplay restrictions
        });
      }
    }, [currentVideoSrc]);

    React.useEffect(() => {
      const container = heroContainerRef.current;
      const mq =
        typeof window !== "undefined" && window.matchMedia
          ? window.matchMedia("(prefers-reduced-motion: reduce)")
          : null;
      reducedMotionRef.current = Boolean(mq?.matches);

      const syncPlayback = () => {
        const video = videoRef.current;
        if (!video) return;
        const shouldPlay =
          !reducedMotionRef.current &&
          isHeroVisibleRef.current &&
          (typeof document === "undefined" || document.visibilityState === "visible");
        if (shouldPlay) {
          video.muted = true;
          if (video.paused) video.play()?.catch(() => {});
        } else if (!video.paused) {
          video.pause();
        }
      };

      const onMotionChange = (e: MediaQueryListEvent) => {
        reducedMotionRef.current = e.matches;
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

    const handleVideoError = React.useCallback(() => {
      if (!currentVideoSrc) return;
      setFailedUrls((prev) =>
        prev.includes(currentVideoSrc) ? prev : [...prev, currentVideoSrc],
      );
    }, [currentVideoSrc]);

    const handleVideoEnded = React.useCallback(() => {
      if (workingEntries.length <= 1) return;
      setActiveVideoIndex((prev) => {
        const currentPos = workingEntries.findIndex((e) => e.index === prev);
        const nextEntry =
          workingEntries[(currentPos + 1) % workingEntries.length];
        return nextEntry ? nextEntry.index : (prev + 1) % ALL_HERO_VIDEOS.length;
      });
    }, [workingEntries]);

    const hasLiveCounts =
      (kpiStats?.countries || 0) > 0 &&
      (kpiStats?.cities || 0) > 0 &&
      (kpiStats?.challenges || 0) > 0;

    return (
      <div
        ref={heroContainerRef}
        className={cn(
          "relative h-[100dvh] md:h-[calc(100dvh-44px)] w-full flex flex-col justify-start overflow-hidden transition-colors duration-500 group z-10",
          theme === "dark" ? "bg-[#0A0A0A]" : "bg-black",
        )}
      >
        <div className="absolute inset-0 z-0 bg-black">
          {currentVideoSrc ? (
            <video
              ref={videoRef}
              src={currentVideoSrc}
              poster={currentPosterSrc}
              preload="metadata"
              autoPlay
              playsInline
              muted
              loop={workingEntries.length <= 1}
              onEnded={handleVideoEnded}
              onError={handleVideoError}
              className="w-full h-full object-cover opacity-85 transition-opacity duration-700"
            />
          ) : (
            <img
              src={currentPosterSrc}
              alt=""
              aria-hidden="true"
              className="w-full h-full object-cover opacity-85"
            />
          )}
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_0%,rgba(0,0,0,0.65)_100%)] pointer-events-none" />
          <div className="absolute inset-0 bg-gradient-to-b from-black/75 via-black/20 to-black/85 pointer-events-none" />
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
