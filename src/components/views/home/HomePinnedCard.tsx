import React, { useEffect, useMemo } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Pin, ArrowLeftRight, Radar, X } from "lucide-react";
import { useAppStore } from "../../../store/useAppStore";
import { useDataStore } from "../../../store/useDataStore";
import { useAppNavigation } from "../../../hooks/useDerivedData";
import {
  fetchPlayerDetail,
  prefetchPlayerDetail,
  cancelPrefetchPlayerDetail,
} from "../../../hooks/useASRData";
import {
  cn,
  computeActivityStreaks,
  computeRatingUpgradeMetrics,
  getCombinedFlags,
  matchesPlayerIdentity,
  normalizeName,
  slugify,
} from "../../../lib/asr-utils";
import { extractPlayerClearedSkills } from "../../../lib/asr-snapshot";
import { CompactKpiStrip } from "../../common/ASRPrimitives";
import { HomePinPromptCard } from "./HomePinPromptCard";

export const HomePinnedCard = React.memo(
  ({ theme }: { theme: "light" | "dark" }) => {
    const isDark = theme === "dark";
    const pinnedPlayerKey = useAppStore((s) => s.pinnedPlayerKey);
    const setPinnedPlayerKey = useAppStore((s) => s.setPinnedPlayerKey);
    const setMapFilterMode = useAppStore((s) => s.setMapFilterMode);

    const playerList_M_AT = useDataStore((s) => s.playerList_M_AT);
    const playerList_F_AT = useDataStore((s) => s.playerList_F_AT);
    const atPerfs = useDataStore((s) => s.atPerfs);
    const lbAT = useDataStore((s) => s.lbAT);
    const cMet = useDataStore((s) => s.cMet);
    const snapshotKind = useDataStore((s) => s.snapshotKind);
    const hydratedPlayers = useDataStore((s) => s.hydratedPlayers);
    const isLoading = useDataStore((s) => s.isLoading);

    const navigate = useNavigate();
    const location = useLocation();
    const { navigateToEntity } = useAppNavigation();

    useEffect(() => {
      if (!pinnedPlayerKey || snapshotKind !== "directory") return;
      const normKey = normalizeName(pinnedPlayerKey);
      if (normKey && !hydratedPlayers[normKey]) {
        fetchPlayerDetail(pinnedPlayerKey).catch(() => {});
      }
    }, [pinnedPlayerKey, snapshotKind, hydratedPlayers]);

    const pinnedData = useMemo(() => {
      if (!pinnedPlayerKey) return null;
      const all = [...(playerList_M_AT || []), ...(playerList_F_AT || [])];
      const player = all.find(
        (p) => p && !p.isDivider && matchesPlayerIdentity(p, pinnedPlayerKey),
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
        ? (Object.values(atPerfs[player.pKey]) as Array<{
            date?: string | null;
          }>)
        : [];
      const streaks = computeActivityStreaks(playerPerfs);
      const isHydrated =
        snapshotKind !== "directory" ||
        Boolean(hydratedPlayers[normalizeName(player.pKey || player.name)]) ||
        uniqueScores.length > 0;

      return {
        player,
        upgrade,
        uniqueCount,
        remainingToQualify,
        streaks,
        isHydrated,
      };
    }, [
      pinnedPlayerKey,
      playerList_M_AT,
      playerList_F_AT,
      atPerfs,
      lbAT,
      cMet,
      snapshotKind,
      hydratedPlayers,
    ]);

    const hasLoadedPlayers =
      (playerList_M_AT?.length || 0) > 0 || (playerList_F_AT?.length || 0) > 0;

    if (!pinnedPlayerKey) return <HomePinPromptCard theme={theme} />;

    if (!pinnedData) {
      if (isLoading && !hasLoadedPlayers) {
        return (
          <section
            aria-label="Loading pinned player record"
            className="w-full max-w-4xl mx-auto mt-3 mb-2 px-2"
          >
            <div
              className={cn(
                "min-h-[168px] rounded-2xl border p-4 sm:p-5 flex flex-col justify-between animate-pulse",
                isDark
                  ? "bg-zinc-950/70 border-purple-500/20"
                  : "bg-white border-purple-500/20",
              )}
            >
              <div className="space-y-2">
                <div
                  className={cn(
                    "h-3 w-28 rounded",
                    isDark ? "bg-white/10" : "bg-black/10",
                  )}
                />
                <div
                  className={cn(
                    "h-7 w-48 rounded-lg",
                    isDark ? "bg-white/10" : "bg-black/10",
                  )}
                />
              </div>
              <div
                className={cn(
                  "h-12 w-full rounded-xl mt-3",
                  isDark ? "bg-white/[0.06]" : "bg-black/[0.05]",
                )}
              />
            </div>
          </section>
        );
      }
      return <HomePinPromptCard theme={theme} />;
    }

    const {
      player,
      upgrade,
      uniqueCount,
      remainingToQualify,
      streaks,
      isHydrated,
    } = pinnedData;
    const flag = getCombinedFlags(player).trim();
    const rankDisplay =
      player.currentRank && player.currentRank !== "UR"
        ? `#${player.currentRank}`
        : "UR";

    const handlePrefetch = () => {
      const key = String(player.pKey || player.name || "");
      if (key) prefetchPlayerDetail(key);
    };

    const handleOpenProfile = () => {
      navigateToEntity("player", player as unknown as Record<string, unknown>);
    };

    const handleOpenCompare = () => {
      const slug = slugify(player.name);
      navigate(`/players/${slug}?compare=open`, {
        state: { backgroundLocation: location },
      });
    };

    const handleOpenUpgradeRadar = () => {
      setMapFilterMode("upgrades");
      navigate("/challenges?filter=upgrades");
    };

    return (
      <section
        aria-label="Pinned player record"
        className="w-full max-w-4xl mx-auto mt-3 mb-2 px-2"
      >
        <div
          onMouseEnter={handlePrefetch}
          onMouseLeave={() =>
            cancelPrefetchPlayerDetail(player.pKey || player.name)
          }
          className={cn(
            "relative group rounded-2xl border p-4 sm:p-5 transition-colors",
            isDark
              ? "bg-zinc-950/70 border-purple-500/25 hover:border-purple-400/45"
              : "bg-white border-purple-500/25 hover:border-purple-500/45",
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
                className="mt-1 flex items-center gap-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-purple-500 rounded-lg cursor-pointer after:content-[''] after:absolute after:inset-0 after:rounded-2xl"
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
                "relative z-10 min-w-[44px] min-h-[44px] -mt-1.5 -mr-1.5 rounded-xl flex items-center justify-center transition-colors shrink-0 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                isDark
                  ? "text-zinc-500 hover:text-white hover:bg-white/10"
                  : "text-zinc-400 hover:text-zinc-900 hover:bg-black/5",
              )}
            >
              <X size={17} strokeWidth={2.5} />
            </button>
          </div>

          <CompactKpiStrip
            theme={theme}
            className="mt-4 relative z-10"
            items={[
              { label: "RANK", value: rankDisplay },
              {
                label: "RATING",
                value: Number(
                  player.rating || upgrade.currentRating || 0,
                ).toFixed(2),
                accentClass: "text-purple-500",
              },
              { label: "CHALLENGES", value: uniqueCount },
              {
                label: "SENDS",
                value: Math.round(Number(player.sends || uniqueCount || 0)),
              },
            ]}
          />

          <div className="mt-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p
              className={cn(
                "text-xs font-medium leading-relaxed",
                isDark ? "text-zinc-300" : "text-zinc-600",
              )}
            >
              {!isHydrated ? (
                <span>Loading upgrade targets...</span>
              ) : remainingToQualify > 0 ? (
                <>
                  Send{" "}
                  <strong className="font-mono text-purple-500">
                    {remainingToQualify}
                  </strong>{" "}
                  more unique{" "}
                  {remainingToQualify === 1 ? "challenge" : "challenges"} to
                  qualify for an official global rank.
                </>
              ) : upgrade.slotsRemainingInTop10 > 0 ? (
                <>
                  <strong className="font-mono">
                    {upgrade.slotsRemainingInTop10}
                  </strong>{" "}
                  Top-10{" "}
                  {upgrade.slotsRemainingInTop10 === 1 ? "slot" : "slots"} open
                  · Send{" "}
                  <strong className="font-mono text-purple-500">
                    LVL {upgrade.minLvlToRaiseRating}+
                  </strong>{" "}
                  to raise Rating.
                </>
              ) : (
                <>
                  Lowest Top-10 score:{" "}
                  <strong className="font-mono">
                    LVL {Math.round(upgrade.lowestTop10Score)}
                  </strong>{" "}
                  · Send{" "}
                  <strong className="font-mono text-purple-500">
                    LVL {upgrade.minLvlToRaiseRating}+
                  </strong>{" "}
                  to raise Rating.
                </>
              )}
            </p>

            <div className="relative z-10 flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleOpenUpgradeRadar}
                className="min-h-[44px] px-3.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-[11px] font-black uppercase tracking-wider inline-flex items-center gap-1.5 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500 whitespace-nowrap"
              >
                <Radar size={14} />
                <span>Upgrade Radar</span>
              </button>
              <button
                type="button"
                onClick={handleOpenCompare}
                className={cn(
                  "min-h-[44px] px-3.5 rounded-xl border text-[11px] font-black uppercase tracking-wider inline-flex items-center gap-1.5 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500 whitespace-nowrap",
                  isDark
                    ? "border-white/12 text-zinc-200 hover:bg-white/8"
                    : "border-black/12 text-zinc-800 hover:bg-black/5",
                )}
              >
                <ArrowLeftRight size={13} />
                <span>Compare</span>
              </button>
            </div>
          </div>
        </div>
      </section>
    );
  },
);
