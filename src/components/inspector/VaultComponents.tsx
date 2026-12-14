import React from "react";
import { Trophy } from "lucide-react";
import { cn } from "../../lib/asr-utils";

const MAX_TOKEN_ICONS = 12;

export const TokenChip = React.memo(
  ({
    token,
    onClick,
    theme = "dark",
  }: {
    token: { count: number | string; title: string; icon: React.ReactNode };
    onClick?: () => void;
    theme?: "light" | "dark";
  }) => {
    const countNum = Number(token.count) || 0;
    const isInteractive = Boolean(countNum > 0 && onClick);
    const maxVisual = Math.min(MAX_TOKEN_ICONS, Math.max(0, Math.floor(countNum)));
    const isDark = theme === "dark";

    const body = (
      <>
        <div className="flex flex-col items-start min-w-[56px] shrink-0 z-10">
          <span className="font-mono text-xl font-black tabular-nums tracking-tight leading-none theme-text-base">
            {token.count}
          </span>
          <span className="text-[10px] font-black uppercase tracking-widest mt-1 text-zinc-500">
            {token.title}
          </span>
        </div>

        <div className="flex-1 flex items-center justify-end gap-0.5 z-10 overflow-hidden">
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
      </>
    );

    const sharedClass = cn(
      "flex flex-row items-center justify-between px-4 py-3 rounded-2xl border transition-colors group relative overflow-hidden w-full min-h-[64px] gap-3 text-left",
      isDark ? "text-zinc-100" : "text-zinc-900",
      isInteractive
        ? isDark
          ? "bg-[#050507] border-white/[0.08] cursor-pointer hover:border-blue-500/40 hover:bg-white/[0.03] active:scale-[0.98] outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          : "bg-white border-black/[0.08] cursor-pointer hover:border-blue-500/40 hover:bg-black/[0.02] active:scale-[0.98] outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        : countNum > 0
          ? isDark
            ? "bg-[#050507] border-white/[0.08] cursor-default"
            : "bg-white border-black/[0.08] cursor-default"
          : isDark
            ? "bg-transparent opacity-35 grayscale border-white/[0.06] cursor-default"
            : "bg-transparent opacity-35 grayscale border-black/[0.06] cursor-default",
    );

    if (isInteractive) {
      return (
        <button type="button" onClick={onClick} className={sharedClass}>
          {body}
        </button>
      );
    }

    return <div className={sharedClass}>{body}</div>;
  },
);

export const TrophyStand = React.memo(
  ({
    trophy,
    onClick,
    theme,
  }: {
    trophy: { tier: number; title: string; metric: string | number };
    onClick?: () => void;
    theme: "light" | "dark";
  }) => (
    <button
      type="button"
      onClick={onClick}
      className="flex flex-col items-center gap-3 group cursor-pointer active:scale-95 outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-2xl p-2"
    >
      <div
        className={cn(
          "w-16 h-16 rounded-full border-2 flex items-center justify-center relative transition-transform group-hover:scale-105",
          trophy.tier === 1
            ? "bg-amber-500/15 border-amber-500 text-amber-500"
            : trophy.tier === 2
              ? theme === "dark"
                ? "bg-zinc-400/15 border-zinc-400 text-zinc-300"
                : "bg-zinc-500/12 border-zinc-400 text-zinc-600"
              : "bg-[#CE8946]/15 border-[#CE8946] text-[#CE8946]",
        )}
      >
        <Trophy size={26} strokeWidth={2.25} />
      </div>
      <div className="flex flex-col items-center text-center max-w-[104px]">
        <span
          className={cn(
            "text-[10px] font-black uppercase tracking-tight line-clamp-1",
            theme === "dark" ? "text-white" : "text-zinc-900",
          )}
        >
          {trophy.title}
        </span>
        <span
          className={cn(
            "font-mono text-[13px] font-black tabular-nums tracking-tight mt-0.5 transition-colors group-hover:text-blue-500",
            theme === "dark" ? "text-zinc-400" : "text-zinc-500",
          )}
        >
          {trophy.metric}
        </span>
      </div>
    </button>
  ),
);

export const FlatCard = React.memo(
  ({
    card,
    onClick,
    theme,
  }: {
    card: {
      rarity: "rare" | "epic" | "mythic" | string;
      icon: React.ReactNode;
      title: string;
      metricLabel: string;
      progress: number;
      nextGoal: number;
    };
    onClick?: () => void;
    theme: "light" | "dark";
  }) => {
    const isDark = theme === "dark";
    const pct = card.nextGoal > 0 ? Math.min(100, (card.progress / card.nextGoal) * 100) : 0;
    return (
      <button
        type="button"
        onClick={onClick}
        className={cn(
          "flex items-center gap-3.5 p-3.5 rounded-2xl border transition-colors active:scale-[0.98] group text-left cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
          isDark
            ? "bg-[#050507] border-white/[0.08] hover:border-blue-500/40"
            : "bg-white border-black/[0.08] hover:border-blue-500/40",
        )}
      >
        <div
          className={cn(
            "w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 transition-transform group-hover:scale-105",
            card.rarity === "mythic"
              ? "bg-amber-500/15 border-amber-500/40 text-amber-500"
              : card.rarity === "epic"
                ? isDark
                  ? "bg-purple-500/15 border-purple-500/40 text-purple-400"
                  : "bg-purple-500/12 border-purple-500/35 text-purple-600"
                : isDark
                  ? "bg-zinc-500/15 border-zinc-500/35 text-zinc-400"
                  : "bg-zinc-500/12 border-zinc-500/30 text-zinc-600",
          )}
        >
          {card.icon}
        </div>
        <div className="flex flex-col min-w-0 flex-1">
          <span
            className={cn(
              "font-display text-xs font-black uppercase tracking-tight line-clamp-1 group-hover:text-blue-500 transition-colors",
              isDark ? "text-white" : "text-zinc-900",
            )}
          >
            {card.title}
          </span>
          <div className="flex items-center justify-between gap-3 mt-0.5">
            <span className="text-[10px] font-black uppercase tracking-wider text-zinc-500">
              {card.metricLabel}
            </span>
            <span
              className={cn(
                "font-mono tabular-nums text-[10px] font-black transition-colors group-hover:text-blue-500",
                isDark ? "text-zinc-400" : "text-zinc-500",
              )}
            >
              {card.progress} / {card.nextGoal}
            </span>
          </div>
          <div
            className={cn(
              "mt-1.5 h-1 rounded-full overflow-hidden",
              isDark ? "bg-white/[0.06]" : "bg-black/[0.08]",
            )}
          >
            <div
              className={cn(
                "h-full",
                card.rarity === "mythic"
                  ? "bg-amber-500"
                  : card.rarity === "epic"
                    ? "bg-purple-500"
                    : "bg-zinc-500",
              )}
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      </button>
    );
  },
);
