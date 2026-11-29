import React, { useEffect, useMemo, useRef } from "react";
import {
  cn,
  formatFlagsWithSpace,
  getCombinedFlags,
  getSkillTierConfig,
} from "../../lib/asr-utils";
import { useDataStore } from "../../store/useDataStore";
import type { PlayerProfile, SkillData } from "../../types";

interface LiveFeedItem {
  id?: string;
  name?: string;
  skillName?: string;
  timeString?: string;
  athlete?: PlayerProfile;
  challenge?: SkillData;
}

interface ASRLiveTickerProps {
  onEntityClick: (type: string, data: Record<string, unknown>) => void;
  theme: "light" | "dark";
  className?: string;
}

const MIN_LOOP_ITEMS = 20;
const SCROLL_SPEED_PX_PER_SEC = 54;

interface TickerEntry {
  key: string;
  item: LiveFeedItem;
  timeString: string;
  athleteFlag: string;
  playerName: string;
  skillFlag: string;
  skillName: string;
  skillScore: number | null;
  badgeDarkCls: string;
  badgeLightCls: string;
}

export const ASRLiveTicker = React.memo(
  ({ onEntityClick, theme, className }: ASRLiveTickerProps) => {
    const rawFeed = useDataStore((s) => s.recentFeed);
    const cMet = useDataStore((s) => s.cMet);
    const viewportRef = useRef<HTMLDivElement>(null);
    const firstSetRef = useRef<HTMLDivElement>(null);
    const posRef = useRef(0);
    const lastIntScrollRef = useRef(-1);
    const loopWidthRef = useRef(0);
    const isPausedRef = useRef(false);

    const entries = useMemo<TickerEntry[]>(() => {
      if (!rawFeed || rawFeed.length === 0) return [];

      // Extend feed to ensure it's wider than any screen for seamless looping
      let extendedFeed = [...rawFeed];
      while (extendedFeed.length > 0 && extendedFeed.length < MIN_LOOP_ITEMS) {
        extendedFeed = [...extendedFeed, ...rawFeed];
      }

      return extendedFeed.map((item, idx: number) => {
        const athleteFlag = getCombinedFlags(item.athlete).trim();
        const skillFlag = formatFlagsWithSpace(
          String(item.challenge?.flag || ""),
        ).trim();
        const playerName = String(item.name || "")
          .trim()
          .toUpperCase();
        const skillName = String(
          item.skillName || item.challenge?.name || "UNKNOWN CHALLENGE",
        )
          .trim()
          .toUpperCase();
        const rawPoints = Number(
          item.challenge?.points ??
            cMet?.[skillName]?.points ??
            item.challenge?.difficulty ??
            cMet?.[skillName]?.difficulty ??
            0,
        );
        const skillScore =
          Number.isFinite(rawPoints) && rawPoints > 0
            ? Math.round(rawPoints)
            : null;
        const tier = getSkillTierConfig(skillScore || 0);

        return {
          key: `${item.id}-${idx}`,
          item,
          timeString: item.timeString || "00:00",
          athleteFlag,
          playerName,
          skillFlag,
          skillName,
          skillScore,
          badgeDarkCls: tier.badgeDarkCls,
          badgeLightCls: tier.badgeLightCls,
        };
      });
    }, [rawFeed, cMet]);

    useEffect(() => {
      if (entries.length === 0) return;
      const viewport = viewportRef.current;
      const firstSet = firstSetRef.current;
      if (!viewport || !firstSet) return;

      const measureLoopWidth = () => {
        const width = firstSet.offsetWidth;
        if (width > 0) {
          loopWidthRef.current = width;
          if (posRef.current >= width) {
            posRef.current = posRef.current % width;
          }
        }
      };

      measureLoopWidth();

      let resizeObserver: ResizeObserver | null = null;
      if (typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(measureLoopWidth);
        resizeObserver.observe(firstSet);
      }

      let cancelled = false;
      if (typeof document !== "undefined" && document.fonts?.ready) {
        document.fonts.ready.then(() => {
          if (!cancelled) measureLoopWidth();
        });
      }

      const reducedMotionQuery =
        typeof window !== "undefined" && window.matchMedia
          ? window.matchMedia("(prefers-reduced-motion: reduce)")
          : null;
      let prefersReducedMotion = Boolean(reducedMotionQuery?.matches);
      const handleMotionChange = (e: MediaQueryListEvent) => {
        prefersReducedMotion = e.matches;
      };
      reducedMotionQuery?.addEventListener?.("change", handleMotionChange);

      let rafId = 0;
      let lastTimestamp = performance.now();

      const tick = (now: number) => {
        const dt = Math.min(Math.max((now - lastTimestamp) / 1000, 0), 0.05);
        lastTimestamp = now;

        const isVisible =
          typeof document === "undefined" ||
          document.visibilityState === "visible";

        if (
          isVisible &&
          !prefersReducedMotion &&
          !isPausedRef.current &&
          loopWidthRef.current > 0
        ) {
          posRef.current += SCROLL_SPEED_PX_PER_SEC * dt;
          if (posRef.current >= loopWidthRef.current) {
            posRef.current -= loopWidthRef.current;
          }

          const nextScroll = Math.floor(posRef.current);
          if (nextScroll !== lastIntScrollRef.current) {
            lastIntScrollRef.current = nextScroll;
            viewport.scrollLeft = nextScroll;
          }
        }

        rafId = window.requestAnimationFrame(tick);
      };

      rafId = window.requestAnimationFrame(tick);

      return () => {
        cancelled = true;
        window.cancelAnimationFrame(rafId);
        resizeObserver?.disconnect();
        reducedMotionQuery?.removeEventListener?.("change", handleMotionChange);
      };
    }, [entries]);

    const shellClass = cn(
      "relative z-20 w-full h-10 flex items-center select-none border-y transition-colors duration-300",
      theme === "dark"
        ? "bg-[#08080a] border-white/[0.08] text-zinc-100"
        : "bg-white border-black/[0.08] text-zinc-900",
      className,
    );

    if (entries.length === 0) {
      return (
        <div className={cn(shellClass, "justify-center")}>
          <div className="opacity-40 text-[10px] font-display font-black uppercase tracking-[0.2em] animate-pulse px-6">
            SCANNING LIVE SENDS...
          </div>
        </div>
      );
    }

    const renderEntry = (
      entry: TickerEntry,
      copyPrefix: string,
      isDuplicate = false,
    ) => (
      <div
        key={`${copyPrefix}-${entry.key}`}
        className="flex items-center gap-2 text-[11px] sm:text-xs select-none"
      >
        <span
          className={cn(
            "shrink-0 font-mono tabular-nums text-[10px] font-bold",
            theme === "dark" ? "text-zinc-500" : "text-zinc-400",
          )}
        >
          {entry.timeString}
        </span>

        <button
          type="button"
          tabIndex={isDuplicate ? -1 : undefined}
          onClick={(e) => {
            e.stopPropagation();
            onEntityClick(
              "player",
              (entry.item.athlete as unknown as Record<string, unknown>) || {
                name: entry.item.name,
              },
            );
          }}
          className={cn(
            "transition-colors cursor-pointer inline-flex items-center gap-1 outline-none focus-visible:ring-2 focus-visible:ring-purple-500 rounded px-0.5 active:scale-95",
            theme === "dark"
              ? "text-white hover:text-purple-400"
              : "text-zinc-950 hover:text-purple-600",
          )}
        >
          {entry.athleteFlag && (
            <span className="shrink-0">{entry.athleteFlag}</span>
          )}
          <span className="shrink-0 font-display font-black uppercase tracking-tight">
            {entry.playerName}
          </span>
        </button>

        <span
          aria-hidden="true"
          className={cn(
            "text-[10px] font-mono",
            theme === "dark" ? "text-zinc-600" : "text-zinc-300",
          )}
        >
          /
        </span>

        <button
          type="button"
          tabIndex={isDuplicate ? -1 : undefined}
          onClick={(e) => {
            e.stopPropagation();
            onEntityClick(
              "challenge",
              (entry.item.challenge as unknown as Record<string, unknown>) || {
                name: entry.item.skillName,
              },
            );
          }}
          className={cn(
            "transition-colors cursor-pointer inline-flex items-center gap-1.5 outline-none focus-visible:ring-2 focus-visible:ring-purple-500 rounded px-0.5 active:scale-95",
            theme === "dark"
              ? "text-zinc-300 hover:text-purple-300"
              : "text-zinc-700 hover:text-purple-600",
          )}
        >
          {entry.skillFlag && (
            <span className="shrink-0">{entry.skillFlag}</span>
          )}
          <span className="shrink-0 font-display font-bold uppercase tracking-tight">
            {entry.skillName}
          </span>
          {entry.skillScore !== null && (
            <span
              className={cn(
                "shrink-0 font-mono tabular-nums text-[10px] font-black px-1.5 py-0.5 rounded-md border",
                theme === "dark" ? entry.badgeDarkCls : entry.badgeLightCls,
              )}
            >
              LVL {entry.skillScore}
            </span>
          )}
        </button>
      </div>
    );

    return (
      <div
        role="region"
        aria-label="Recent verified sends"
        className={shellClass}
        onPointerEnter={(e) => {
          if (e.pointerType === "mouse") {
            isPausedRef.current = true;
          }
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse") {
            isPausedRef.current = false;
          }
        }}
        onFocusCapture={() => {
          isPausedRef.current = true;
        }}
        onBlurCapture={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            isPausedRef.current = false;
          }
        }}
      >
        {/* Viewport-sized edge fade mask (never applied to the wide scrolling track) */}
        <div className="relative z-10 flex-1 min-w-0 h-full overflow-hidden ticker-edge-mask flex items-center">
          <div
            ref={viewportRef}
            className="w-full overflow-x-hidden overflow-y-hidden no-scrollbar flex items-center touch-pan-y"
          >
            <div className="flex items-center w-max whitespace-nowrap">
              <div
                ref={firstSetRef}
                className="flex items-center shrink-0 gap-10 sm:gap-14 pr-10 sm:pr-14"
              >
                {entries.map((entry) => renderEntry(entry, "a", false))}
              </div>
              <div
                aria-hidden="true"
                className="flex items-center shrink-0 gap-10 sm:gap-14 pr-10 sm:pr-14"
              >
                {entries.map((entry) => renderEntry(entry, "b", true))}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  },
);
