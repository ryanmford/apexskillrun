import React, { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { Pin, ArrowLeftRight, Radar, ArrowUpRight, X } from "lucide-react";
import { useAppStore } from "../../../store/useAppStore";
import { useDataStore } from "../../../store/useDataStore";
import { useAppNavigation } from "../../../hooks/useDerivedData";
import {
  prefetchPlayerDetail,
  cancelPrefetchPlayerDetail,
} from "../../../hooks/useASRData";
import {
  cn,
  computeActivityStreaks,
  computeRatingUpgradeMetrics,
  getCombinedFlags,
  slugify,
} from "../../../lib/asr-utils";
import { extractPlayerClearedSkills } from "../../../lib/asr-snapshot";

export const HomePinnedCard = React.memo(({ theme }: { theme: "light" | "dark" }) => {
  const pinnedPlayerKey = useAppStore((s) => s.pinnedPlayerKey);
  const setPinnedPlayerKey = useAppStore((s) => s.setPinnedPlayerKey);
  const setMapFilterMode = useAppStore((s) => s.setMapFilterMode);

  const playerList_M_AT = useDataStore((s) => s.playerList_M_AT);
  const playerList_F_AT = useDataStore((s) => s.playerList_F_AT);
  const atPerfs = useDataStore((s) => s.atPerfs);
  const lbAT = useDataStore((s) => s.lbAT);
  const cMet = useDataStore((s) => s.cMet);

  const navigate = useNavigate();
  const { navigateToEntity } = useAppNavigation();

  const pinnedData = useMemo(() => {
    if (!pinnedPlayerKey) return null;
    const all = [...(playerList_M_AT || []), ...(playerList_F_AT || [])];
    const player = all.find(
      (p) => p && !p.isDivider && (p.pKey === pinnedPlayerKey || p.name === pinnedPlayerKey),
    );
    if (!player) return null;

    const { cleared, scores: uniqueScores } = extractPlayerClearedSkills(
      player.pKey,
      atPerfs,
      lbAT,
      cMet,
    );

    const upgrade = computeRatingUpgradeMetrics(uniqueScores);
    const uniqueCount = Math.max(player.challenges || 0, cleared.size);
    const remainingToQualify = Math.max(0, 3 - uniqueCount);
    const playerPerfs = atPerfs?.[player.pKey]
      ? (Object.values(atPerfs[player.pKey]) as Array<{ date?: string | null }>)
      : [];
    const streaks = computeActivityStreaks(playerPerfs);

    return {
      player,
      upgrade,
      uniqueCount,
      remainingToQualify,
      streaks,
    };
  }, [pinnedPlayerKey, playerList_M_AT, playerList_F_AT, atPerfs, lbAT, cMet]);

  if (!pinnedData) return null;

  const { player, upgrade, uniqueCount, remainingToQualify, streaks } = pinnedData;
  const flag = getCombinedFlags(player).trim();
  const rankDisplay =
    player.currentRank && player.currentRank !== "UR" ? `#${player.currentRank}` : "UR";

  const handlePrefetch = () => {
    const key = String(player.pKey || player.name || "");
    if (key) prefetchPlayerDetail(key);
  };

  const handleOpenProfile = () => {
    navigateToEntity("player", player as unknown as Record<string, unknown>);
  };

  const handleOpenCompare = () => {
    const slug = slugify(player.name);
    navigate(`/players/${slug}?compare=open`);
  };

  const handleOpenUpgradeRadar = () => {
    setMapFilterMode("upgrades");
    navigate("/challenges?filter=upgrades");
  };

  return (
    <section
      aria-label="Pinned player record"
      className={cn(
        "w-full max-w-4xl mx-auto mt-5 mb-2 px-2",
      )}
    >
      <div
        onMouseEnter={handlePrefetch}
        onMouseLeave={() => cancelPrefetchPlayerDetail(player.pKey || player.name)}
        className={cn(
          "relative group rounded-3xl border p-5 sm:p-6 transition-all cursor-pointer",
          theme === "dark"
            ? "bg-zinc-950/90 border-purple-500/25 hover:border-purple-400/50"
            : "bg-white border-purple-500/25 hover:border-purple-500/50 shadow-sm",
        )}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10px] font-black uppercase tracking-widest text-purple-500">
              <span className="inline-flex items-center gap-1.5">
                <Pin size={12} className="fill-purple-500 shrink-0" />
                <span>Pinned Record</span>
              </span>
              {streaks.currentMonthStreak > 0 ? (
                <span className="font-mono tabular-nums text-emerald-500">
                  · {streaks.currentMonthStreak}MO STREAK
                </span>
              ) : streaks.sends30d > 0 ? (
                <span className="font-mono tabular-nums text-emerald-500">
                  · {streaks.sends30d} IN 30D
                </span>
              ) : null}
            </div>
            <button
              type="button"
              onClick={handleOpenProfile}
              onFocus={handlePrefetch}
              className="mt-1 flex items-center gap-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-purple-500 rounded-lg after:content-[''] after:absolute after:inset-0 after:rounded-3xl"
            >
              {flag && <span className="text-lg leading-none">{flag}</span>}
              <h2 className="font-display text-xl sm:text-2xl font-black uppercase tracking-tight truncate group-hover:text-purple-500 transition-colors">
                {player.name}
              </h2>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setPinnedPlayerKey(null)}
            aria-label="Unpin record"
            title="Unpin"
            className={cn(
              "relative z-10 min-w-[44px] min-h-[44px] -mt-1.5 -mr-1.5 rounded-xl flex items-center justify-center transition-colors shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
              theme === "dark"
                ? "text-zinc-500 hover:text-white hover:bg-white/10"
                : "text-zinc-400 hover:text-zinc-900 hover:bg-black/5",
            )}
          >
            <X size={17} strokeWidth={2.5} />
          </button>
        </div>

        {/* Inline Performance Readout (Zero-Pill Discipline) */}
        <div className="mt-4 grid grid-cols-3 gap-3 sm:gap-5 border-y py-3.5 border-current/10">
          <div>
            <div className="text-[10px] font-black uppercase tracking-widest opacity-50">
              Rank
            </div>
            <div className="font-mono tabular-nums text-lg sm:text-xl font-black mt-0.5">
              {rankDisplay}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-black uppercase tracking-widest opacity-50">
              Top-10 Rating
            </div>
            <div className="font-mono tabular-nums text-lg sm:text-xl font-black mt-0.5 text-purple-500">
              {Number(player.rating || upgrade.currentRating || 0).toFixed(2)}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-black uppercase tracking-widest opacity-50">
              Challenges
            </div>
            <div className="font-mono tabular-nums text-lg sm:text-xl font-black mt-0.5">
              {uniqueCount}
            </div>
          </div>
        </div>

        {/* Actionable Performance Threshold */}
        <div className="mt-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className={cn("text-xs font-medium leading-relaxed", theme === "dark" ? "text-zinc-300" : "text-zinc-600")}>
            {remainingToQualify > 0 ? (
              <>
                Send <strong className="font-mono text-purple-500">{remainingToQualify}</strong> more unique{" "}
                {remainingToQualify === 1 ? "challenge" : "challenges"} to qualify for an official global rank.
              </>
            ) : upgrade.slotsRemainingInTop10 > 0 ? (
              <>
                <strong className="font-mono">{upgrade.slotsRemainingInTop10}</strong> Top-10{" "}
                {upgrade.slotsRemainingInTop10 === 1 ? "slot" : "slots"} open · Send{" "}
                <strong className="font-mono text-purple-500">LVL {upgrade.minLvlToRaiseRating}+</strong> to raise Rating.
              </>
            ) : (
              <>
                Lowest Top-10 score:{" "}
                <strong className="font-mono">LVL {Math.round(upgrade.lowestTop10Score)}</strong> · Send{" "}
                <strong className="font-mono text-purple-500">LVL {upgrade.minLvlToRaiseRating}+</strong> to raise Rating.
              </>
            )}
          </p>

          <div className="relative z-10 flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleOpenUpgradeRadar}
              className="min-h-[44px] px-3.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-[11px] font-black uppercase tracking-wider inline-flex items-center gap-1.5 transition-colors active:scale-95 outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
            >
              <Radar size={14} />
              <span>Upgrade Radar</span>
            </button>
            <button
              type="button"
              onClick={handleOpenCompare}
              className={cn(
                "min-h-[44px] px-3.5 rounded-xl border text-[11px] font-black uppercase tracking-wider inline-flex items-center gap-1.5 transition-colors active:scale-95 outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                theme === "dark"
                  ? "border-white/12 text-zinc-200 hover:bg-white/8"
                  : "border-black/12 text-zinc-800 hover:bg-black/5",
              )}
            >
              <ArrowLeftRight size={13} />
              <span>Compare</span>
            </button>
            <button
              type="button"
              onClick={handleOpenProfile}
              className={cn(
                "min-h-[44px] px-3.5 rounded-xl border text-[11px] font-black uppercase tracking-wider inline-flex items-center gap-1 transition-colors active:scale-95 outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                theme === "dark"
                  ? "border-white/12 text-zinc-300 hover:bg-white/8"
                  : "border-black/12 text-zinc-700 hover:bg-black/5",
              )}
            >
              <span>Profile</span>
              <ArrowUpRight size={13} />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
});
