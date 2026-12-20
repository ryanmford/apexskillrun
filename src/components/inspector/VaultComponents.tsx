import React, { useState, useEffect, useRef } from "react";
import { cn } from "../../lib/asr-utils";
import {
  isEmojiOnlyStatLabel,
  resolveStatDefinition,
} from "../../lib/stat-definitions";
import {
  StatHintPopout,
  isInsideStatPopout,
  shouldFlipPopoutUpward,
} from "../common/ASRPrimitives";

const MAX_TOKEN_ICONS = 12;

export interface VaultTokenData {
  id?: string;
  count: number | string;
  title: string;
  icon: React.ReactNode;
  hint?: string;
  hintTitle?: string;
}

export const TokenChip = React.memo(
  ({
    token,
    onClick,
    theme = "dark",
    popoutAlign = "left",
    popoutWidthClass = "w-64 max-w-[min(17rem,calc(100vw-3rem))]",
  }: {
    token: VaultTokenData;
    onClick?: () => void;
    theme?: "light" | "dark";
    popoutAlign?: "left" | "center" | "right";
    popoutWidthClass?: string;
  }) => {
    const [pinned, setPinned] = useState(false);
    const [hovered, setHovered] = useState(false);
    const [openUpward, setOpenUpward] = useState(false);
    const rootRef = useRef<HTMLDivElement>(null);

    const countNum = Number(token.count) || 0;
    const def = resolveStatDefinition(token.title);
    const resolvedHint = token.hint ?? def?.description;
    const resolvedTitle = token.hintTitle ?? def?.title ?? token.title;
    const hasAction = Boolean(countNum > 0 && onClick);
    const hasHint = Boolean(resolvedHint);
    const isInteractive = hasAction || hasHint;
    const maxVisual = Math.min(
      MAX_TOKEN_ICONS,
      Math.max(0, Math.floor(countNum)),
    );
    const isDark = theme === "dark";
    const isEmojiTitle = isEmojiOnlyStatLabel(token.title);
    const isOpen = hasHint && (pinned || hovered);

    useEffect(() => {
      if (!pinned) return;
      const handlePointerDown = (e: PointerEvent) => {
        if (isInsideStatPopout(e.target)) return;
        if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
          setPinned(false);
        }
      };
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setPinned(false);
          setHovered(false);
        }
      };
      document.addEventListener("pointerdown", handlePointerDown);
      window.addEventListener("keydown", handleKeyDown, true);
      return () => {
        document.removeEventListener("pointerdown", handlePointerDown);
        window.removeEventListener("keydown", handleKeyDown, true);
      };
    }, [pinned]);

    const body = (
      <>
        <div className="flex flex-col items-start min-w-[56px] shrink-0 z-10">
          <span className="font-mono text-xl font-black tabular-nums tracking-tight leading-none theme-text-base">
            {token.count}
          </span>
          <span
            className={cn(
              isEmojiTitle
                ? "text-sm leading-none tracking-normal mt-1.5"
                : "text-[10px] font-black uppercase tracking-widest mt-1",
              "text-zinc-500 inline-flex items-center transition-colors",
              hasHint &&
                cn(
                  "pb-0.5 border-b border-dotted",
                  isDark
                    ? "border-zinc-600 group-hover:text-zinc-300 group-hover:border-zinc-400"
                    : "border-zinc-400 group-hover:text-zinc-800 group-hover:border-zinc-600",
                ),
            )}
          >
            {token.title}
          </span>
        </div>

        {!isEmojiTitle && (
          <div
            className="flex-1 flex items-center justify-end gap-0.5 z-10 overflow-hidden"
            aria-hidden="true"
          >
            {maxVisual === 0 ? (
              <div className="text-xl opacity-20">{token.icon}</div>
            ) : (
              <div className="flex items-center justify-end flex-wrap gap-y-0.5">
                {Array.from({ length: maxVisual }).map((_, i) => (
                  <span
                    key={i}
                    className="text-lg leading-none -ml-1 first:ml-0"
                    style={{ zIndex: i }}
                  >
                    {token.icon}
                  </span>
                ))}
                {countNum > MAX_TOKEN_ICONS && (
                  <span className="ml-1.5 font-mono text-[10px] font-black text-zinc-500">
                    +{Math.floor(countNum) - MAX_TOKEN_ICONS}
                  </span>
                )}
              </div>
            )}
          </div>
        )}
      </>
    );

    const sharedClass = cn(
      "flex flex-row items-center justify-between px-4 py-3 rounded-2xl border transition-colors group relative overflow-hidden w-full min-h-[64px] gap-3 text-left",
      isDark ? "text-zinc-100" : "text-zinc-900",
      isInteractive
        ? isDark
          ? cn(
              "bg-[#050507] border-white/[0.08] cursor-pointer hover:border-blue-500/40 hover:bg-white/[0.03] outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
              countNum === 0 && "opacity-55",
            )
          : cn(
              "bg-white border-black/[0.08] cursor-pointer hover:border-blue-500/40 hover:bg-black/[0.02] outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
              countNum === 0 && "opacity-55",
            )
        : countNum > 0
          ? isDark
            ? "bg-[#050507] border-white/[0.08] cursor-default"
            : "bg-white border-black/[0.08] cursor-default"
          : isDark
            ? "bg-transparent opacity-35 grayscale border-white/[0.06] cursor-default"
            : "bg-transparent opacity-35 grayscale border-black/[0.06] cursor-default",
    );

    return (
      <div
        ref={rootRef}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse") {
            setHovered(false);
          }
        }}
        className="relative w-full"
      >
        {isInteractive ? (
          <button
            type="button"
            aria-expanded={hasHint ? isOpen : undefined}
            aria-label={
              isEmojiTitle ? `${resolvedTitle}: ${token.count}` : undefined
            }
            onPointerEnter={(e) => {
              if (e.pointerType === "mouse" && hasHint) {
                setOpenUpward(shouldFlipPopoutUpward(e.currentTarget));
                setHovered(true);
              }
            }}
            onClick={(e) => {
              if (hasAction && onClick) {
                onClick();
              } else if (hasHint) {
                setOpenUpward(shouldFlipPopoutUpward(e.currentTarget));
                setPinned((prev) => !prev);
              }
            }}
            className={sharedClass}
          >
            {body}
          </button>
        ) : (
          <div className={sharedClass}>{body}</div>
        )}
        {isOpen && resolvedHint && (
          <StatHintPopout
            title={resolvedTitle}
            description={resolvedHint}
            theme={theme}
            align={popoutAlign}
            widthClass={popoutWidthClass}
            openUpward={openUpward}
            interactive={pinned}
            onDismiss={() => {
              setPinned(false);
              setHovered(false);
            }}
          />
        )}
      </div>
    );
  },
);
