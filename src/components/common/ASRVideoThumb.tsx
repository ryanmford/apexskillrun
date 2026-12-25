import React, { useContext, useState } from "react";
import { Play } from "lucide-react";
import {
  cn,
  recordDriveVideoAspect,
  resolveVideoThumbnailUrl,
} from "../../lib/asr-utils";
import { ThemeContext } from "../../theme-context";

export type ASRVideoThumbSize = "xs" | "sm" | "md";

const SIZE_CLASSES: Record<ASRVideoThumbSize, string> = {
  xs: "w-14 h-9",
  sm: "w-16 h-10",
  md: "w-16 sm:w-[72px] h-10 sm:h-11",
};

const PLAY_BADGE_CLASSES: Record<ASRVideoThumbSize, string> = {
  xs: "w-5 h-5",
  sm: "w-[22px] h-[22px]",
  md: "w-6 h-6",
};

const PLAY_ICON_CLASSES: Record<ASRVideoThumbSize, string> = {
  xs: "w-2.5 h-2.5",
  sm: "w-2.5 h-2.5",
  md: "w-3 h-3",
};

export interface ASRVideoThumbProps {
  videoUrl: string;
  ariaLabel?: string;
  title?: string;
  size?: ASRVideoThumbSize;
  accent?: "blue" | "emerald";
  /**
   * When true (default), renders a standalone <button> with >=44px mobile touch expansion.
   * When false, renders a decorative <span> for embedding inside an existing interactive button.
   */
  interactive?: boolean;
  onPlay?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  className?: string;
}

/**
 * Unified compact video thumbnail primitive shared across all media-backed lists
 * (Map Challenges, Player Sends/Sets, Challenge Sends, Region Challenges, Home Feeds).
 *
 * Guarantees locked geometry across YouTube, Google Drive, Instagram, and fallback hosts
 * (Vimeo/TikTok/iCloud/blocked IG) with zero backdrop-blur for 60fps mobile list scrolling.
 */
export const ASRVideoThumb = React.memo(
  ({
    videoUrl,
    ariaLabel = "Watch video",
    title = "Watch Video",
    size = "sm",
    accent = "blue",
    interactive = true,
    onPlay,
    className,
  }: ASRVideoThumbProps) => {
    const theme = useContext(ThemeContext);
    const isDark = theme === "dark";
    const posterUrl = resolveVideoThumbnailUrl(videoUrl, "sm");
    const [failedUrl, setFailedUrl] = useState<string | null>(null);
    const hasPoster = Boolean(posterUrl && failedUrl !== posterUrl);

    const accentHoverBg =
      accent === "emerald"
        ? "group-hover/thumb:bg-emerald-600"
        : "group-hover/thumb:bg-blue-600";

    const fallbackFrameHoverCls =
      accent === "emerald"
        ? isDark
          ? "group-hover/thumb:border-emerald-500/40 group-hover/thumb:bg-emerald-500/12"
          : "group-hover/thumb:border-emerald-500/40 group-hover/thumb:bg-emerald-500/10"
        : isDark
          ? "group-hover/thumb:border-blue-500/40 group-hover/thumb:bg-blue-500/12"
          : "group-hover/thumb:border-blue-500/40 group-hover/thumb:bg-blue-500/10";

    const fallbackTextHoverCls =
      accent === "emerald"
        ? isDark
          ? "group-hover/thumb:text-emerald-400"
          : "group-hover/thumb:text-emerald-700"
        : isDark
          ? "group-hover/thumb:text-blue-400"
          : "group-hover/thumb:text-blue-700";

    const sharedBoxCls = cn(
      "group/thumb relative rounded-lg flex items-center justify-center shrink-0 select-none transition-transform",
      SIZE_CLASSES[size],
      !hasPoster &&
        cn(
          isDark ? "text-zinc-300" : "text-zinc-700",
          interactive && fallbackTextHoverCls,
        ),
      interactive &&
        "pointer-events-auto cursor-pointer active:scale-95 outline-none focus-visible:ring-2 focus-visible:ring-blue-500 after:content-[''] after:absolute after:-inset-y-1 after:-inset-x-0.5",
      className,
    );

    const visualFrameCls = cn(
      "absolute inset-0 rounded-lg overflow-hidden border pointer-events-none transition-colors",
      hasPoster
        ? isDark
          ? "bg-zinc-950 border-white/15"
          : "bg-zinc-950 border-black/15"
        : cn(
            isDark
              ? "bg-white/[0.04] border-white/[0.10]"
              : "bg-black/[0.035] border-black/[0.10]",
            interactive && fallbackFrameHoverCls,
          ),
    );

    const innerContent =
      hasPoster && posterUrl ? (
        <>
          <span aria-hidden="true" className={visualFrameCls}>
            <img
              src={posterUrl}
              alt=""
              aria-hidden="true"
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onLoad={(e) => {
                recordDriveVideoAspect(
                  videoUrl,
                  e.currentTarget.naturalWidth,
                  e.currentTarget.naturalHeight,
                );
              }}
              onError={() => setFailedUrl(posterUrl)}
              className="absolute inset-0 w-full h-full object-cover transition-transform duration-200 group-hover/thumb:scale-105"
            />
            <span
              aria-hidden="true"
              className="absolute inset-0 bg-black/25 group-hover/thumb:bg-black/15 transition-colors"
            />
          </span>
          <span
            aria-hidden="true"
            className={cn(
              "relative z-10 rounded-full bg-black/75 border border-white/30 text-white flex items-center justify-center shadow-sm transition-colors",
              PLAY_BADGE_CLASSES[size],
              accentHoverBg,
            )}
          >
            <Play
              className={cn("fill-current ml-0.5", PLAY_ICON_CLASSES[size])}
              strokeWidth={2}
            />
          </span>
        </>
      ) : (
        <>
          <span aria-hidden="true" className={visualFrameCls} />
          <span
            aria-hidden="true"
            className={cn(
              "relative z-10 rounded-full flex items-center justify-center transition-colors",
              PLAY_BADGE_CLASSES[size],
              isDark ? "bg-white/[0.08]" : "bg-black/[0.06]",
              interactive &&
                (accent === "emerald"
                  ? "group-hover/thumb:bg-emerald-600 group-hover/thumb:text-white"
                  : "group-hover/thumb:bg-blue-600 group-hover/thumb:text-white"),
            )}
          >
            <Play
              className={cn("fill-current ml-0.5", PLAY_ICON_CLASSES[size])}
              strokeWidth={2}
            />
          </span>
        </>
      );

    if (!interactive) {
      return <span className={sharedBoxCls}>{innerContent}</span>;
    }

    return (
      <button
        type="button"
        aria-label={ariaLabel}
        title={title}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onPlay?.(e);
        }}
        className={sharedBoxCls}
      >
        {innerContent}
      </button>
    );
  },
);
