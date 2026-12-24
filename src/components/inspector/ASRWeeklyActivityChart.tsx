import React, { useMemo, useContext, useState, useRef } from "react";
import {
  cn,
  computeActivityStreaks,
  expandPerfActivityItems,
  getSkillTierConfig,
  parseCalendarDate,
  type SkillRatingTierId,
} from "../../lib/asr-utils";
import { ThemeContext } from "../../theme-context";
import { ASREmptyState } from "../common/ASREmptyState";

interface ActivityItem {
  date?: string | null;
  firstDate?: string | null;
  sendCount?: number | null;
  points?: number | string | null;
  pts?: number | string | null;
  skillPoints?: number | string | null;
}

interface ActivityChartProps {
  sends: ActivityItem[];
  type?: "send" | "set" | "challenge";
  themeColor?: "purple" | "blue" | "emerald";
  isLoading?: boolean;
  hideWhenEmpty?: boolean;
}

interface WeekBucket {
  count: number;
  dateStr: string;
  shortDateStr: string;
  tierCounts: Record<string, number>;
}

const TIER_META: ReadonlyArray<{
  id: SkillRatingTierId;
  label: string;
  dot: string;
  color: string;
}> = [
  { id: "1-19", label: "ENTRY", dot: "bg-emerald-500", color: "text-emerald-500" },
  { id: "20-39", label: "CORE", dot: "bg-sky-500", color: "text-sky-500" },
  { id: "40-59", label: "SOLID", dot: "bg-amber-500", color: "text-amber-500" },
  { id: "60-79", label: "HARD", dot: "bg-rose-500", color: "text-rose-500" },
  { id: "80-100", label: "APEX", dot: "bg-purple-500", color: "text-purple-500" },
];

export const ASRWeeklyActivityChart = ({
  sends,
  type = "send",
  themeColor = "blue",
  isLoading = false,
  hideWhenEmpty = false,
}: ActivityChartProps) => {
  const theme = useContext(ThemeContext);
  const containerRef = useRef<HTMLDivElement>(null);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [pinnedIdx, setPinnedIdx] = useState<number | null>(null);

  // Only attach outside-click listener while a tooltip cell is actively pinned
  React.useEffect(() => {
    if (pinnedIdx === null) return;
    const handleGlobalPointer = (e: PointerEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setPinnedIdx(null);
      }
    };
    document.addEventListener("pointerdown", handleGlobalPointer);
    return () => {
      document.removeEventListener("pointerdown", handleGlobalPointer);
    };
  }, [pinnedIdx]);

  const { weeks, totalRuns, t1, t2, t3 } = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const finalTotalWeeks = 52;

    const weekCounts: WeekBucket[] = new Array(finalTotalWeeks)
      .fill(0)
      .map((_, i) => {
        const diffWeeks = finalTotalWeeks - 1 - i;
        const wStart = new Date(today);
        wStart.setDate(today.getDate() - today.getDay() - diffWeeks * 7);
        const shortDateStr = wStart.toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
        });
        return {
          count: 0,
          dateStr: `week of ${shortDateStr}`,
          shortDateStr,
          tierCounts: {},
        };
      });

    let runCount = 0;

    const todayStartOfWeek = new Date(today);
    todayStartOfWeek.setDate(today.getDate() - today.getDay());

    const expandedSends = expandPerfActivityItems(sends);
    expandedSends.forEach((r) => {
      if (!r?.date) return;
      const parsed = parseCalendarDate(r.date);
      if (!parsed) return;
      const d = new Date(parsed);
      d.setHours(0, 0, 0, 0);

      const runStartOfWeek = new Date(d);
      runStartOfWeek.setDate(d.getDate() - d.getDay());

      const diffTime = todayStartOfWeek.getTime() - runStartOfWeek.getTime();
      if (diffTime >= 0) {
        const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
        const diffWeeks = Math.round(diffDays / 7);

        if (diffWeeks >= 0 && diffWeeks < finalTotalWeeks) {
          const bucket = weekCounts[finalTotalWeeks - 1 - diffWeeks];
          bucket.count++;
          runCount++;

          const rawLvl = Number(r.points ?? r.skillPoints ?? r.pts ?? 0);
          if (Number.isFinite(rawLvl) && rawLvl > 0) {
            const tierId = getSkillTierConfig(Math.round(rawLvl)).id;
            bucket.tierCounts[tierId] = (bucket.tierCounts[tierId] || 0) + 1;
          }
        }
      }
    });

    const nonZero = weekCounts
      .map((w) => w.count)
      .filter((c) => c > 0)
      .sort((a, b) => a - b);
    let t1Val = 1;
    let t2Val = 2;
    let t3Val = 3;
    if (nonZero.length > 0) {
      t1Val = nonZero[Math.max(0, Math.ceil(nonZero.length * 0.25) - 1)];
      t2Val = nonZero[Math.max(0, Math.ceil(nonZero.length * 0.5) - 1)];
      t3Val = nonZero[Math.max(0, Math.ceil(nonZero.length * 0.75) - 1)];
      if (t2Val <= t1Val) t2Val = t1Val + 1;
      if (t3Val <= t2Val) t3Val = t2Val + 1;
    }

    return {
      weeks: weekCounts,
      totalRuns: runCount,
      t1: t1Val,
      t2: t2Val,
      t3: t3Val,
    };
  }, [sends]);

  const streaks = useMemo(() => computeActivityStreaks(sends), [sends]);

  const unitMap = { send: "send", set: "set", challenge: "challenge" } as const;
  const pluralMap = {
    send: "sends",
    set: "sets",
    challenge: "challenges",
  } as const;

  const unit = unitMap[type] || "send";
  const unitPlural = pluralMap[type] || "sends";

  const cssColors = {
    purple: {
      dark: [
        "bg-white/[0.05]",
        "bg-purple-900/60",
        "bg-purple-700/80",
        "bg-purple-500",
      ],
      light: [
        "bg-black/[0.05]",
        "bg-purple-200",
        "bg-purple-400",
        "bg-purple-600",
      ],
      text: "text-purple-500",
      ring: "ring-purple-500",
      hoverRing: "md:hover:ring-purple-500",
    },
    blue: {
      dark: [
        "bg-white/[0.05]",
        "bg-blue-900/60",
        "bg-blue-700/80",
        "bg-blue-500",
      ],
      light: [
        "bg-black/[0.05]",
        "bg-blue-200",
        "bg-blue-400",
        "bg-blue-500",
      ],
      text: "text-blue-500",
      ring: "ring-blue-500",
      hoverRing: "md:hover:ring-blue-500",
    },
    emerald: {
      dark: [
        "bg-white/[0.05]",
        "bg-emerald-900/60",
        "bg-emerald-700/80",
        "bg-emerald-500",
      ],
      light: [
        "bg-black/[0.05]",
        "bg-emerald-200",
        "bg-emerald-400",
        "bg-emerald-500",
      ],
      text: "text-emerald-500",
      ring: "ring-emerald-500",
      hoverRing: "md:hover:ring-emerald-500",
    },
  };

  const currentColors = cssColors[themeColor] || cssColors.blue;
  const activeColorSet =
    theme === "dark" ? currentColors.dark : currentColors.light;
  const isDark = theme === "dark";

  const activeWeekIdx = hoveredIdx !== null ? hoveredIdx : pinnedIdx;
  const activeWeek = activeWeekIdx !== null ? weeks[activeWeekIdx] : null;
  const activeTierBreakdown = activeWeek
    ? TIER_META.filter((tm) => (activeWeek.tierCounts[tm.id] || 0) > 0)
    : [];

  if (isLoading) {
    return (
      <div
        className={cn(
          "flex flex-col gap-2 p-3.5 rounded-2xl border",
          isDark
            ? "bg-[#050507] text-zinc-100 border-white/[0.08]"
            : "bg-white text-zinc-900 border-black/[0.08]",
        )}
      >
        <div className="flex justify-between items-center h-5">
          <span className="text-[10px] font-black text-zinc-500 uppercase tracking-wider">
            52-WEEK ACTIVITY
          </span>
          <div className="w-16 h-3 bg-black/10 dark:bg-white/10 rounded animate-pulse" />
        </div>
        <div
          className="grid gap-[2px] sm:gap-1 w-full"
          style={{ gridTemplateColumns: `repeat(13, minmax(0, 1fr))` }}
        >
          {Array.from({ length: 52 }).map((_, i) => (
            <div
              key={i}
              className="w-full aspect-square rounded-[2px] bg-black/5 dark:bg-white/5 animate-pulse"
            />
          ))}
        </div>
      </div>
    );
  }

  if (totalRuns === 0) {
    if (hideWhenEmpty) return null;
    return (
      <ASREmptyState
        theme={theme}
        title="No Activity"
        message={`No ${unitPlural} recorded in this 52-week period.`}
      />
    );
  }

  return (
    <div
      ref={containerRef}
      className={cn(
        "flex flex-col gap-2.5 p-3.5 rounded-2xl border relative",
        isDark
          ? "bg-[#050507] text-zinc-100 border-white/[0.08]"
          : "bg-white text-zinc-900 border-black/[0.08]",
      )}
    >
      <div className="flex flex-nowrap justify-between items-center gap-2 h-5 overflow-hidden">
        <div className="flex items-center gap-1.5 min-w-0 whitespace-nowrap overflow-hidden">
          <span className="text-[10px] font-black text-zinc-500 uppercase tracking-wider shrink-0">
            52-WEEK ACTIVITY
          </span>
          {activeWeek && (
            <span
              className={cn(
                "text-[10px] font-mono tabular-nums font-bold uppercase tracking-tight truncate",
                isDark ? "text-zinc-200" : "text-zinc-800",
              )}
            >
              <span className={currentColors.text}>
                {activeWeek.count} {activeWeek.count === 1 ? unit : unitPlural}
              </span>
              <span className="opacity-55"> · {activeWeek.shortDateStr}</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
          {activeWeek ? (
            activeTierBreakdown.length > 0 ? (
              <div className="flex items-center gap-1">
                {activeTierBreakdown.map((tm) => (
                  <span
                    key={tm.id}
                    className="inline-flex items-center gap-0.5 text-[10px] font-mono tabular-nums font-black uppercase"
                    title={`${tm.label}: ${activeWeek.tierCounts[tm.id]}`}
                  >
                    <span className={cn("w-1.5 h-1.5 rounded-full shrink-0", tm.dot)} />
                    <span className={tm.color}>{activeWeek.tierCounts[tm.id]}</span>
                  </span>
                ))}
              </div>
            ) : null
          ) : (
            <span className="text-[10px] font-mono tabular-nums uppercase text-zinc-500">
              {totalRuns} {totalRuns === 1 ? unit : unitPlural}
            </span>
          )}
        </div>
      </div>

      <div className="w-full relative pb-0.5">
        <div
          className="grid gap-[2px] sm:gap-1 relative w-full"
          style={{ gridTemplateColumns: `repeat(13, minmax(0, 1fr))` }}
          onPointerLeave={(e) => {
            if (e.pointerType === "mouse") setHoveredIdx(null);
          }}
        >
          {weeks.map((week, i) => {
            let levelIdx = 0;
            if (week.count > 0 && week.count <= t1) levelIdx = 1;
            else if (week.count > t1 && week.count <= t2) levelIdx = 2;
            else if (week.count > t2) levelIdx = 3;

            const isActive = activeWeekIdx === i;
            const isPinned = pinnedIdx === i;

            return (
              <button
                key={i}
                type="button"
                aria-label={`${week.count} ${week.count === 1 ? unit : unitPlural}, ${week.dateStr}`}
                title={`${week.count} ${week.count === 1 ? unit : unitPlural} (${week.dateStr})`}
                className={cn(
                  "w-full aspect-square rounded-[2px] transition-all duration-150 cursor-pointer z-10 outline-none focus-visible:ring-2",
                  "md:hover:ring-2 md:hover:ring-opacity-60 md:hover:scale-125 md:hover:z-20",
                  currentColors.hoverRing,
                  isActive &&
                    `ring-2 ring-opacity-80 scale-125 z-20 ${currentColors.ring}`,
                  isPinned && "ring-offset-1 ring-offset-transparent",
                  activeColorSet[levelIdx],
                )}
                onClick={() => {
                  setPinnedIdx((prev) => (prev === i ? null : i));
                }}
                onFocus={() => setHoveredIdx(i)}
                onBlur={() => setHoveredIdx(null)}
                onPointerEnter={(e) => {
                  if (e.pointerType === "mouse") {
                    setHoveredIdx(i);
                  }
                }}
              />
            );
          })}
        </div>
      </div>

      <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-zinc-500">
        <span>52W AGO</span>
        <div className="flex items-center gap-1">
          <span>LESS</span>
          <span className={cn("w-2 h-2 rounded-[1px]", activeColorSet[0])} />
          <span className={cn("w-2 h-2 rounded-[1px]", activeColorSet[1])} />
          <span className={cn("w-2 h-2 rounded-[1px]", activeColorSet[2])} />
          <span
            className={cn("w-2 h-2 rounded-[1px]", activeColorSet[3])}
            title={`${t3}+`}
          />
          <span>MORE</span>
        </div>
        <span>NOW</span>
      </div>

      {type === "send" &&
        (streaks.sends30d > 0 ||
          streaks.currentMonthStreak > 0 ||
          streaks.bestMonthStreak > 0) && (
          <div
            className={cn(
              "flex flex-wrap items-center gap-x-3 gap-y-1 pt-2 border-t text-[10px] font-mono tabular-nums uppercase tracking-wider",
              isDark ? "border-white/[0.06]" : "border-black/[0.06]",
            )}
          >
            <span className="text-zinc-500">
              30D{" "}
              <strong className={cn("font-black", currentColors.text)}>
                {streaks.sends30d}
              </strong>
            </span>
            <span className="text-zinc-500">
              STREAK{" "}
              <strong
                className={cn(
                  "font-black",
                  streaks.currentMonthStreak > 0
                    ? "text-emerald-500"
                    : "theme-text-base",
                )}
              >
                {streaks.currentMonthStreak}MO
              </strong>
            </span>
            <span className="text-zinc-500">
              BEST{" "}
              <strong className="font-black theme-text-base">
                {streaks.bestMonthStreak}MO
              </strong>
            </span>
          </div>
        )}
    </div>
  );
};
