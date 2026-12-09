import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  cn,
  formatFlagsWithSpace,
  getCombinedFlags,
  getSkillTierConfig,
  prefersReducedMotion,
} from "../../lib/asr-utils";
import { useDataStore } from "../../store/useDataStore";
import {
  prefetchPlayerDetail,
  cancelPrefetchPlayerDetail,
  prefetchChallengeDetail,
  cancelPrefetchChallengeDetail,
} from "../../hooks/useASRData";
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

function mapRawToEntry(
  item: LiveFeedItem,
  idx: number,
  cMet: Record<string, SkillData> | undefined,
): TickerEntry {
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
    Number.isFinite(rawPoints) && rawPoints > 0 ? Math.round(rawPoints) : null;
  const tier = getSkillTierConfig(skillScore || 0);

  return {
    key: `${item.id || "send"}-${idx}`,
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
}

export const ASRLiveTicker = React.memo(
  ({ onEntityClick, theme, className }: ASRLiveTickerProps) => {
    const rawFeed = useDataStore((s) => s.recentFeed) as LiveFeedItem[];
    const cMet = useDataStore((s) => s.cMet) as Record<string, SkillData>;
    const firstSetRef = useRef<HTMLDivElement>(null);
    const [durationSec, setDurationSec] = useState(45);
    const [isTouchPaused, setIsTouchPaused] = useState(false);
    const [isReducedMotion, setIsReducedMotion] = useState(() =>
      prefersReducedMotion(),
    );

    useEffect(() => {
      if (typeof window === "undefined" || !window.matchMedia) return;
      const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
      const update = () => setIsReducedMotion(mq.matches);
      update();
      mq.addEventListener?.("change", update);
      return () => mq.removeEventListener?.("change", update);
    }, []);

    // Single deduplicated set for reduced-motion horizontal scrolling
    const singleEntries = useMemo<TickerEntry[]>(() => {
      if (!rawFeed || rawFeed.length === 0) return [];
      return rawFeed.map((item, idx) => mapRawToEntry(item, idx, cMet));
    }, [rawFeed, cMet]);

    // Extended set for seamless GPU marquee looping when motion is allowed
    const entries = useMemo<TickerEntry[]>(() => {
      if (!rawFeed || rawFeed.length === 0) return [];
      let extendedFeed = [...rawFeed];
      while (extendedFeed.length > 0 && extendedFeed.length < MIN_LOOP_ITEMS) {
        extendedFeed = [...extendedFeed, ...rawFeed];
      }
      return extendedFeed.map((item, idx) => mapRawToEntry(item, idx, cMet));
    }, [rawFeed, cMet]);

    // Measure first set width once (and on resize/font load) to compute constant px/sec CSS duration
    useEffect(() => {
      if (isReducedMotion || entries.length === 0) return;
      const firstSet = firstSetRef.current;
      if (!firstSet) return;

      const updateDuration = () => {
        const width = firstSet.offsetWidth;
        if (width > 0) {
          const next = Math.max(12, Math.round((width / SCROLL_SPEED_PX_PER_SEC) * 10) / 10);
          setDurationSec(next);
        }
      };

      updateDuration();

      let ro: ResizeObserver | null = null;
      if (typeof ResizeObserver !== "undefined") {
        ro = new ResizeObserver(updateDuration);
        ro.observe(firstSet);
      }

      let cancelled = false;
      if (typeof document !== "undefined" && document.fonts?.ready) {
        void document.fonts.ready.then(() => {
          if (!cancelled) updateDuration();
        });
      }

      return () => {
        cancelled = true;
        ro?.disconnect();
      };
    }, [entries, isReducedMotion]);

    const shellClass = cn(
      "relative z-20 w-full h-11 flex items-center select-none border-y transition-colors duration-300 asr-marquee-region",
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
        className="flex items-center gap-2 text-[11px] sm:text-xs leading-none select-none"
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
          onMouseEnter={() => {
            const key = String(entry.item.athlete?.pKey || entry.item.name || "");
            if (key) prefetchPlayerDetail(key);
          }}
          onFocus={() => {
            const key = String(entry.item.athlete?.pKey || entry.item.name || "");
            if (key) prefetchPlayerDetail(key);
          }}
          onMouseLeave={() => {
            const key = String(entry.item.athlete?.pKey || entry.item.name || "");
            cancelPrefetchPlayerDetail(key);
          }}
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
          onMouseEnter={() => {
            const name = String(entry.item.challenge?.name || entry.item.skillName || "");
            if (name) prefetchChallengeDetail(name);
          }}
          onFocus={() => {
            const name = String(entry.item.challenge?.name || entry.item.skillName || "");
            if (name) prefetchChallengeDetail(name);
          }}
          onMouseLeave={() => {
            const name = String(entry.item.challenge?.name || entry.item.skillName || "");
            cancelPrefetchChallengeDetail(name);
          }}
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
                "shrink-0 inline-flex items-center font-mono tabular-nums text-[10px] font-black leading-none px-1.5 py-[3px] rounded-md border",
                theme === "dark" ? entry.badgeDarkCls : entry.badgeLightCls,
              )}
            >
              LVL {entry.skillScore}
            </span>
          )}
        </button>
      </div>
    );

    if (isReducedMotion) {
      return (
        <div
          role="region"
          aria-label="Recent verified sends"
          className={shellClass}
        >
          <div className="relative z-10 flex-1 min-w-0 h-full overflow-x-auto overflow-y-hidden no-scrollbar flex items-center px-4">
            <div className="flex items-center shrink-0 gap-10 sm:gap-14 whitespace-nowrap">
              {singleEntries.map((entry) => renderEntry(entry, "rm", false))}
            </div>
          </div>
        </div>
      );
    }

    return (
      <div
        role="region"
        aria-label="Recent verified sends"
        className={shellClass}
        onTouchStart={() => setIsTouchPaused(true)}
        onTouchEnd={() => setIsTouchPaused(false)}
        onTouchCancel={() => setIsTouchPaused(false)}
      >
        {/* Viewport-sized edge fade mask (never applied to the wide scrolling track) */}
        <div className="relative z-10 flex-1 min-w-0 h-full overflow-hidden ticker-edge-mask flex items-center">
          <div
            className="asr-marquee-track"
            style={
              {
                "--asr-marquee-duration": `${durationSec}s`,
                animationPlayState: isTouchPaused ? "paused" : undefined,
              } as React.CSSProperties
            }
          >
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
    );
  },
);
