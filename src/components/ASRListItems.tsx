import React, { useContext } from "react";
import { Bookmark, Play, MapPin } from "lucide-react";
import { cn, trackEvent, formatFlagsWithSpace } from "../lib/asr-utils";
import { ThemeContext } from "../theme-context";
import { useAppStore } from "../store/useAppStore";
import { ASRVideoThumb } from "./common/ASRVideoThumb";
import {
  LIST_QUEUE_ACTION_GUTTER_CLS,
  LIST_VIDEO_ICON_GUTTER_CLS,
  LIST_VIDEO_THUMB_GUTTER_CLS,
  getListStatColumnWidthClass,
} from "./list/list-shared";

export const ASRRankBadge = React.memo(
  ({
    rank,
    size = "md",
    scale = 1,
  }: {
    rank?: string | number | null;
    size?: "sm" | "md" | "lg";
    scale?: number;
  }) => {
    const theme = useContext(ThemeContext);
    const isUnranked = String(rank || "").trim() === "UR";
    const rankNum = isUnranked ? "UR" : rank === "-" ? "?" : rank;
    const dim =
      size === "lg"
        ? "w-10 h-10 sm:w-11 sm:h-11"
        : size === "sm"
          ? "w-5 h-5 sm:w-6 sm:h-6"
          : "w-7 h-7 sm:w-8 sm:h-8";
    const textClass =
      size === "lg"
        ? "text-sm sm:text-base"
        : size === "sm"
          ? "text-[10px]"
          : "text-[11px] sm:text-xs";

    return (
      <span
        style={scale !== 1 ? { transform: `scale(${scale})` } : undefined}
        className={cn(
          "inline-flex items-center justify-center rounded-full font-mono font-black tabular-nums tracking-tighter transition-colors shrink-0 ios-clip-fix",
          dim,
          textClass,
          isUnranked
            ? theme === "dark"
              ? "border border-zinc-700 text-zinc-500"
              : "border border-zinc-300 text-zinc-500"
            : theme === "dark"
              ? "text-white"
              : "text-zinc-900",
        )}
      >
        {rankNum}
      </span>
    );
  },
);

export interface ASRListItemStat {
  value?: React.ReactNode;
  subValue?: React.ReactNode;
  valueClassName?: string;
  label?: React.ReactNode;
  color?: string;
  width?: string;
}

export interface ASRListItemColumn {
  isRank?: boolean;
  type?: string;
  width?: string;
}

export interface ASRListItemProps {
  rank?: string | number | null;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  variant?: "hairline" | "table" | "card" | "hero";
  stats?: ASRListItemStat[];
  columns?: ASRListItemColumn[];
  videoUrl?: string | null;
  videoTitle?: string;
  onOpenVideo?: (url: string, title: string) => void;
  videoVariant?: "thumb" | "icon";
  videoAccent?: "blue" | "emerald";
  icon?: React.ReactNode;
  onClick?: (e?: React.MouseEvent | React.KeyboardEvent) => void;
  badgeContent?: React.ReactNode;
  shouldFade?: boolean;
  flag?: string | null;
  mapUrl?: string | null;
  hideMapPin?: boolean;
  showVideoIcon?: boolean;
  isUnclaimed?: boolean;
  isCompact?: boolean;
  onHover?: (isHovering: boolean) => void;
  isHighlighted?: boolean;
  accentRail?: boolean;
  accentRailTitle?: string;
  mutePrimaryStat?: boolean;
  isQueued?: boolean;
  onToggleQueue?: () => void;
}

export const ASRListItem = React.memo(
  ({
    rank,
    title,
    subtitle,
    stats = [],
    columns = [],
    videoUrl,
    videoTitle,
    onOpenVideo,
    videoVariant = "thumb",
    videoAccent = "blue",
    icon,
    onClick,
    badgeContent,
    shouldFade = false,
    flag,
    mapUrl,
    hideMapPin = false,
    showVideoIcon = false,
    isUnclaimed = false,
    isCompact = false,
    onHover,
    isHighlighted,
    accentRail = false,
    accentRailTitle,
    mutePrimaryStat = false,
    isQueued = false,
    onToggleQueue,
  }: ASRListItemProps) => {
    const openVideo = useAppStore((s) => s.openVideo);
    const theme = useContext(ThemeContext);
    const isDark = theme === "dark";
    const accentColor = mutePrimaryStat
      ? isDark
        ? "text-zinc-400"
        : "text-zinc-500"
      : isDark
        ? "text-white"
        : "text-zinc-900";
    const isInteractiveRow = Boolean(onClick && !isUnclaimed);
    const accessibleTitle =
      typeof title === "string" && title.trim() ? title.trim() : "View details";

    const showLeadingSlot =
      Boolean(icon) ||
      (rank !== undefined && rank !== null) ||
      Boolean(mapUrl && !hideMapPin);

    const statCols = columns.filter((c) => !c.isRank && c.type !== "profile");

    return (
      <div
        onPointerEnter={(e) => {
          if (e.pointerType === "mouse" && onHover) onHover(true);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse" && onHover) onHover(false);
        }}
        className={cn(
          "relative group flex items-center justify-between gap-2.5 transition-colors duration-150 text-left w-full",
          isCompact
            ? "px-3 py-2 min-h-[58px]"
            : "px-3 sm:px-4 py-2.5 sm:py-3 min-h-[60px] sm:min-h-[64px]",
          isInteractiveRow
            ? isDark
              ? "hover:bg-white/[0.04] active:bg-white/[0.06]"
              : "hover:bg-black/[0.03] active:bg-black/[0.05]"
            : "cursor-default",
          isHighlighted &&
            (isDark
              ? "bg-blue-500/[0.12] ring-1 ring-inset ring-blue-500/40"
              : "bg-blue-50 ring-1 ring-inset ring-blue-500/35"),
          shouldFade ? "opacity-40 grayscale" : "opacity-100",
        )}
      >
        {accentRail && (
          <span
            aria-hidden="true"
            title={accentRailTitle}
            className={cn(
              "pointer-events-none absolute left-0 top-3 bottom-3 w-[2px] rounded-r-full",
              isDark ? "bg-blue-500/75" : "bg-blue-600/80",
            )}
          />
        )}
        {isInteractiveRow && (
          <button
            type="button"
            onClick={onClick}
            aria-label={accessibleTitle}
            title={accentRail ? accentRailTitle : undefined}
            className="absolute inset-0 z-0 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
          />
        )}

        <div className="relative z-10 pointer-events-none flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
          {icon ? (
            <div className="shrink-0">{icon}</div>
          ) : showLeadingSlot ? (
            <div
              className={cn(
                "shrink-0 flex items-center justify-center",
                isCompact ? "w-7" : "w-7 sm:w-9",
              )}
            >
              {rank !== undefined && rank !== null ? (
                <ASRRankBadge rank={rank} size="md" />
              ) : mapUrl && !hideMapPin ? (
                <a
                  href={
                    mapUrl.startsWith("http")
                      ? mapUrl
                      : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapUrl)}`
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Open ${accessibleTitle} directions`}
                  onClick={(e) => e.stopPropagation()}
                  className={cn(
                    "pointer-events-auto w-11 h-11 -m-2 rounded-xl flex items-center justify-center transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                    isDark
                      ? "text-zinc-400 hover:text-blue-400 hover:bg-white/10"
                      : "text-zinc-500 hover:text-blue-600 hover:bg-black/5",
                  )}
                  title="Open in Google Maps"
                >
                  <MapPin className="w-4 h-4" strokeWidth={2} />
                </a>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-col min-w-0 flex-1 text-left">
            <div className="flex items-center gap-1 min-w-0">
              <div
                className={cn(
                  "font-display font-black uppercase leading-tight truncate",
                  isCompact ? "text-[13px] sm:text-[14px]" : "text-[13px] sm:text-[15px]",
                  isUnclaimed
                    ? isDark
                      ? "text-zinc-500"
                      : "text-zinc-400"
                    : isDark
                      ? "text-zinc-100"
                      : "text-zinc-900",
                )}
              >
                {flag && (
                  <span className="mr-1.5 shrink-0 select-none">
                    {formatFlagsWithSpace(flag)}
                  </span>
                )}
                {title}
              </div>
              {badgeContent && (
                <div className="flex items-center gap-1 shrink-0 ml-1 scale-75 origin-left">
                  {badgeContent}
                </div>
              )}
            </div>
            {subtitle !== undefined && subtitle !== null && subtitle !== false && (
              <div
                className={cn(
                  "text-[11px] font-bold uppercase mt-0.5 w-fit max-w-full leading-tight",
                  typeof subtitle === "string" && "truncate",
                  isUnclaimed
                    ? isDark
                      ? "text-zinc-600"
                      : "text-zinc-400"
                    : isDark
                      ? "text-zinc-400"
                      : "text-zinc-500",
                )}
              >
                {subtitle}
              </div>
            )}
          </div>
        </div>

        <div className="relative z-10 pointer-events-none flex items-center shrink-0">
          {stats && stats.length > 0 && (
            <div
              className={cn(
                "flex items-center justify-end text-right",
                isCompact ? "gap-2" : "gap-2 sm:gap-4",
              )}
            >
              {stats.map((s, idx) => {
                const colDef = statCols[idx];
                const widthCls = s.width
                  ? s.width
                  : getListStatColumnWidthClass(colDef?.width, isCompact);
                return (
                  <div
                    key={idx}
                    className={cn(
                      "flex flex-col items-end justify-center shrink-0",
                      widthCls,
                    )}
                  >
                    <span
                      className={cn(
                        "font-mono font-black tabular-nums tracking-tighter text-right transition-colors",
                        idx === 0
                          ? cn(
                              isCompact
                                ? "text-[14px] sm:text-[15px]"
                                : "text-[15px] sm:text-[18px] tracking-tight",
                              s.value !== undefined && s.value !== null && s.value !== ""
                                ? accentColor
                                : "opacity-25",
                            )
                          : cn(
                              "text-[12px] sm:text-[13px] font-bold",
                              isDark ? "text-zinc-400" : "text-zinc-500",
                            ),
                        s.valueClassName,
                        idx === 0 && mutePrimaryStat && s.valueClassName && "opacity-55",
                      )}
                    >
                      {s.subValue !== undefined && s.subValue !== null ? (
                        <span className="flex flex-col items-end leading-none justify-center">
                          <span>{s.value ?? "--"}</span>
                          <span className="text-[9px] text-zinc-500 font-bold uppercase tracking-wider mt-1">
                            {s.subValue}
                          </span>
                        </span>
                      ) : (
                        s.value ?? "--"
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {showVideoIcon &&
            (videoVariant === "thumb" ? (
              <div
                className={cn(
                  LIST_VIDEO_THUMB_GUTTER_CLS,
                  "h-10 flex items-center justify-center",
                )}
              >
                {videoUrl ? (
                  <ASRVideoThumb
                    videoUrl={videoUrl}
                    size="sm"
                    accent={videoAccent}
                    ariaLabel={`Watch video for ${accessibleTitle}`}
                    title="Watch Video"
                    onPlay={() => {
                      trackEvent("outbound_click", {
                        link_url: videoUrl,
                        link_type: "video",
                      });
                      const resolvedTitle = videoTitle || accessibleTitle;
                      if (onOpenVideo) {
                        onOpenVideo(videoUrl, resolvedTitle);
                      } else {
                        openVideo(videoUrl, resolvedTitle);
                      }
                    }}
                  />
                ) : null}
              </div>
            ) : (
              <div
                className={cn(
                  LIST_VIDEO_ICON_GUTTER_CLS,
                  "h-11 flex items-center justify-center",
                )}
              >
                {videoUrl ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      trackEvent("outbound_click", {
                        link_url: videoUrl,
                        link_type: "video",
                      });
                      const resolvedTitle = videoTitle || accessibleTitle;
                      if (onOpenVideo) {
                        onOpenVideo(videoUrl, resolvedTitle);
                      } else {
                        openVideo(videoUrl, resolvedTitle);
                      }
                    }}
                    aria-label={`Watch video for ${accessibleTitle}`}
                    title="Watch Video"
                    className={cn(
                      "pointer-events-auto w-11 h-11 rounded-xl transition-colors active:scale-95 flex items-center justify-center cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                      isDark
                        ? "text-zinc-400 hover:text-blue-400 hover:bg-white/[0.08]"
                        : "text-zinc-500 hover:text-blue-600 hover:bg-black/[0.05]",
                    )}
                  >
                    <Play className="w-4 h-4 fill-current" strokeWidth={2} />
                  </button>
                ) : null}
              </div>
            ))}

          {onToggleQueue && (
            <div
              className={cn(
                LIST_QUEUE_ACTION_GUTTER_CLS,
                "h-10 flex items-center justify-center",
              )}
            >
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onToggleQueue();
                }}
                aria-pressed={isQueued}
                aria-label={
                  isQueued
                    ? `Remove ${accessibleTitle} from Session Queue`
                    : `Add ${accessibleTitle} to Session Queue`
                }
                title={
                  isQueued
                    ? "Remove from Session Queue"
                    : "Add to Session Queue"
                }
                className={cn(
                  "relative pointer-events-auto w-9 h-10 rounded-xl transition-colors active:scale-95 flex items-center justify-center cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 after:content-[''] after:absolute after:-inset-y-1 after:-inset-x-1",
                  isQueued
                    ? "text-blue-500 bg-blue-500/15"
                    : isDark
                      ? "text-zinc-400 hover:text-blue-400 hover:bg-white/[0.08]"
                      : "text-zinc-500 hover:text-blue-600 hover:bg-black/[0.05]",
                )}
              >
                <Bookmark
                  className={cn("w-4 h-4", isQueued && "fill-current")}
                  strokeWidth={2}
                />
              </button>
            </div>
          )}
        </div>
      </div>
    );
  },
);
