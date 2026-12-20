import React from "react";
import { cn } from "../../lib/core-utils";
import {
  prefetchChallengeDetail,
  cancelPrefetchChallengeDetail,
  prefetchPlayerDetail,
  cancelPrefetchPlayerDetail,
} from "../../hooks/useASRData";

/**
 * Shared hairline card container class used by both ASRRankList and ASRDataTable.
 */
export function getListFrameClass(
  isDark: boolean,
  opts?: { divide?: boolean; overflowVisible?: boolean },
): string {
  const divide = opts?.divide ?? false;
  const overflowVisible = opts?.overflowVisible ?? false;
  return cn(
    "rounded-2xl border",
    overflowVisible ? "overflow-visible" : "overflow-hidden",
    divide && "divide-y",
    isDark
      ? cn(
          "bg-[#050507] border-white/[0.08]",
          divide && "divide-white/[0.06]",
        )
      : cn(
          "bg-white border-black/[0.08]",
          divide && "divide-black/[0.06]",
        ),
  );
}

/**
 * Shared column width and action gutter tokens consumed by both ASRDataTable headers
 * and ASRListItem body rows so headers and cells remain strictly pixel-aligned.
 */
export const LIST_VIDEO_THUMB_GUTTER_CLS = "w-16 shrink-0 ml-2";
export const LIST_VIDEO_ICON_GUTTER_CLS = "w-11 shrink-0 ml-1";
export const LIST_QUEUE_ACTION_GUTTER_CLS = "w-9 shrink-0 ml-1 -mr-1";

export function getListStatColumnWidthClass(
  explicitWidth?: string,
  isCompact?: boolean,
): string {
  return (
    explicitWidth ||
    (isCompact ? "min-w-[52px]" : "min-w-[56px] sm:min-w-[84px]")
  );
}

interface ASRListDividerRowProps {
  isDark: boolean;
  label: string;
  value?: string;
  meta?: string;
  ariaLabel?: string;
  variant?: "accent" | "subtle";
  dataIndex?: number;
  style?: React.CSSProperties;
  measureRef?: (node: Element | null) => void;
  className?: string;
}

/**
 * Unified section divider row used across ASRRankList (squad cutoffs)
 * and ASRDataTable (qualification gates).
 */
export const ASRListDividerRow = React.memo(
  ({
    isDark,
    label,
    value,
    meta,
    ariaLabel,
    variant = "subtle",
    dataIndex,
    style,
    measureRef,
    className,
  }: ASRListDividerRowProps) => {
    const isAccent = variant === "accent";
    const lineCls = isAccent
      ? isDark
        ? "bg-blue-500/25"
        : "bg-blue-600/20"
      : isDark
        ? "bg-white/[0.08]"
        : "bg-black/[0.08]";

    return (
      <div
        ref={measureRef}
        data-index={dataIndex}
        role="separator"
        aria-label={ariaLabel || label || "Section divider"}
        style={style}
        className={cn(
          "flex items-center gap-3 px-4 select-none",
          isAccent ? "py-2" : "py-2.5 border-b",
          isAccent
            ? isDark
              ? "bg-white/[0.02]"
              : "bg-black/[0.02]"
            : isDark
              ? "bg-white/[0.03] border-white/[0.06]"
              : "bg-black/[0.03] border-black/[0.06]",
          className,
        )}
      >
        <div className={cn("h-[1px] flex-1 min-w-[16px]", lineCls)} />
        {isAccent ? (
          <div className="flex flex-col sm:flex-row items-center justify-center gap-y-0.5 sm:gap-x-2 text-[10px] font-mono font-black uppercase tracking-[0.13em] text-center">
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span
                className={cn(
                  isDark ? "text-blue-400/90" : "text-blue-700/90",
                )}
              >
                {label}
              </span>
              {value && (
                <span
                  className={cn(
                    "tabular-nums",
                    isDark ? "text-zinc-100" : "text-zinc-900",
                  )}
                >
                  {value}
                </span>
              )}
            </span>
            {meta && (
              <>
                <span
                  aria-hidden="true"
                  className={cn(
                    "hidden sm:inline",
                    isDark ? "text-zinc-600" : "text-zinc-400",
                  )}
                >
                  ·
                </span>
                <span
                  className={cn(
                    "tabular-nums whitespace-nowrap",
                    isDark ? "text-zinc-400" : "text-zinc-500",
                  )}
                >
                  {meta}
                </span>
              </>
            )}
          </div>
        ) : (
          <span className="text-[10px] font-black uppercase tracking-[0.18em] text-zinc-500">
            {label}
          </span>
        )}
        <div className={cn("h-[1px] flex-1 min-w-[16px]", lineCls)} />
      </div>
    );
  },
);

/**
 * Shared hover prefetch dispatcher for challenge/player/setter list rows.
 */
export function triggerEntityRowPrefetch(opts: {
  isHovering: boolean;
  isChallenge: boolean;
  isPlayerOrSetter: boolean;
  challengeName?: string;
  playerKey?: string;
}): void {
  const { isHovering, isChallenge, isPlayerOrSetter, challengeName, playerKey } =
    opts;
  if (isChallenge && challengeName) {
    if (isHovering) prefetchChallengeDetail(challengeName);
    else cancelPrefetchChallengeDetail(challengeName);
    return;
  }
  if (isPlayerOrSetter && playerKey) {
    if (isHovering) prefetchPlayerDetail(playerKey);
    else cancelPrefetchPlayerDetail(playerKey);
  }
}
