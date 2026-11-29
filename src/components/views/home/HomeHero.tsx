import React, { useMemo } from "react";
import { ChevronRight, ChevronDown } from "lucide-react";
import { motion, type Variants } from "motion/react";
import { cn } from "../../../lib/asr-utils";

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
  itemVariants: Variants;
}

export const HomeHero = React.memo(
  ({ theme, onGetStarted, onJumpToContent, itemVariants }: HomeHeroProps) => {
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

    return (
      <motion.div
        ref={heroContainerRef}
        variants={itemVariants}
        className={cn(
          "relative h-[100dvh] md:h-[calc(100dvh-40px)] w-full flex flex-col justify-start overflow-hidden transition-colors duration-500 group z-10",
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
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_0%,rgba(0,0,0,0.6)_100%)] pointer-events-none" />
          <div className="absolute inset-0 bg-gradient-to-b from-black/75 via-black/15 to-black/70 pointer-events-none" />
        </div>

        <div
          className="absolute left-0 right-0 w-full max-w-5xl mx-auto px-4 pointer-events-none z-10 flex flex-col items-center bottom-[200px] md:bottom-[120px]"
          style={{
            marginBottom: "env(safe-area-inset-bottom, 0px)",
            gap: "24px",
          }}
        >
          <div className="flex w-auto mx-auto relative z-30 pointer-events-auto">
            <button
              type="button"
              className="group/btn relative px-8 py-4 sm:py-5 overflow-hidden rounded-full font-medium text-sm sm:text-base tracking-[0.2em] text-white transition-all duration-500 active:scale-[0.98] shadow-2xl bg-black/45 backdrop-blur-md border border-white/25 hover:border-purple-400/60 outline-none focus-visible:ring-2 focus-visible:ring-purple-500 focus-visible:ring-offset-2 focus-visible:ring-offset-black cursor-pointer"
              onClick={onGetStarted}
              onTouchStart={() => {}}
            >
              <div className="absolute inset-0 bg-white/5 opacity-0 group-hover/btn:opacity-100 transition-opacity duration-500 z-10" />
              <div className="absolute inset-0 ring-1 ring-inset ring-white/20 rounded-full z-[15]" />
              <span className="relative z-20 flex items-center justify-center gap-2 uppercase font-black tracking-widest text-[#FFF]">
                Get Started
                <ChevronRight className="w-4 h-4 sm:w-5 sm:h-5 group-hover/btn:translate-x-1.5 transition-transform duration-500 opacity-90" />
              </span>
            </button>
          </div>
        </div>

        <div
          className="absolute left-0 right-0 w-full mx-auto px-4 z-20 flex justify-center bottom-[104px] sm:bottom-[116px] md:bottom-[36px] pointer-events-auto select-none"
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
      </motion.div>
    );
  },
);
