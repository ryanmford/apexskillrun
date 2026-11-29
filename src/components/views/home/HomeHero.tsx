import React, { useMemo } from "react";
import { ChevronRight, ChevronDown } from "lucide-react";
import { motion } from "motion/react";
import { cn } from "../../../lib/asr-utils";

const HERO_VIDEOS = [
  "https://raw.githubusercontent.com/ryanmford/apexskillrun-old/main/public/jason-bergeron-UMC-1.mp4",
  "https://raw.githubusercontent.com/ryanmford/apexskillrun-old/main/public/olof-wood-tac-stride-plyo-stick.mp4",
];

interface HomeHeroProps {
  theme: "light" | "dark";
  onGetStarted: () => void;
  onJumpToContent: () => void;
  itemVariants: any;
}

export const HomeHero = React.memo(
  ({ theme, onGetStarted, onJumpToContent, itemVariants }: HomeHeroProps) => {
    const [failedVideos, setFailedVideos] = React.useState<string[]>([]);
    const [activeVideoIndex, setActiveVideoIndex] = React.useState(() =>
      Math.floor(Math.random() * HERO_VIDEOS.length),
    );

    const availableVideos = useMemo(() => {
      const working = HERO_VIDEOS.filter((v) => !failedVideos.includes(v));
      return working.length > 0 ? working : HERO_VIDEOS;
    }, [failedVideos]);

    const currentVideoSrc = useMemo(() => {
      const preferred = HERO_VIDEOS[activeVideoIndex] || HERO_VIDEOS[0];
      if (failedVideos.includes(preferred)) {
        return availableVideos[0];
      }
      return preferred;
    }, [activeVideoIndex, failedVideos, availableVideos]);

    const videoRef = React.useRef<HTMLVideoElement>(null);

    React.useEffect(() => {
      const video = videoRef.current;
      if (!video) return;
      const prefersReducedMotion =
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      video.load();
      if (prefersReducedMotion) {
        video.pause();
        return;
      }
      const playPromise = video.play();
      if (playPromise !== undefined) {
        playPromise.catch(() => {
          // Safe catch for autoplay restrictions
        });
      }
    }, [currentVideoSrc]);

    const handleVideoError = React.useCallback(() => {
      setFailedVideos((prev) =>
        prev.includes(currentVideoSrc) ? prev : [...prev, currentVideoSrc],
      );
    }, [currentVideoSrc]);

    return (
      <motion.div
        variants={itemVariants}
        className={cn(
          "relative h-[100dvh] md:h-[calc(100dvh-40px)] w-full flex flex-col justify-start overflow-hidden transition-colors duration-500 group z-10",
          theme === "dark" ? "bg-[#0A0A0A]" : "bg-black",
        )}
      >
        <div className="absolute inset-0 z-0 bg-black">
          {availableVideos.length > 0 &&
          !failedVideos.includes(currentVideoSrc) ? (
            <video
              ref={videoRef}
              src={currentVideoSrc}
              autoPlay
              playsInline
              muted
              onEnded={() => {
                setActiveVideoIndex(
                  (prev) => (prev + 1) % availableVideos.length,
                );
              }}
              onError={handleVideoError}
              className="w-full h-full object-cover opacity-85 transition-opacity duration-700"
            />
          ) : (
            <div
              className="w-full h-full object-cover opacity-60 bg-center bg-cover"
              style={{ backgroundImage: "url('/asr.png')" }}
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
