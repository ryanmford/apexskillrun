import React, { useEffect, useMemo } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  Pin,
  ArrowLeftRight,
  Radar,
  X,
  Calendar,
  MapPin,
  TrendingUp,
} from "lucide-react";
import { useAppStore } from "../../../store/useAppStore";
import { useDataStore } from "../../../store/useDataStore";
import { useAppNavigation } from "../../../hooks/useDerivedData";
import {
  fetchPlayerDetail,
  prefetchPlayerDetail,
  cancelPrefetchPlayerDetail,
  prefetchChallengeDetail,
  cancelPrefetchChallengeDetail,
} from "../../../hooks/useASRData";
import {
  cn,
  computeActivityStreaks,
  computeRatingUpgradeMetrics,
  getCombinedFlags,
  getSkillRating,
  matchesPlayerIdentity,
  normalizeName,
  slugify,
} from "../../../lib/asr-utils";
import { computeDistanceKm } from "../../../lib/geo-utils";
import { computeNextRankUpPlan } from "../../../lib/asr-client-stats";
import { extractPlayerClearedSkills } from "../../../lib/asr-snapshot";
import { loadCoarseHomeAnchor } from "../map/map-utils";
import { CompactKpiStrip } from "../../common/ASRPrimitives";
import { HomePinPromptCard } from "./HomePinPromptCard";
import type { SkillData } from "../../../types";

export const HomePinnedCard = React.memo(
  ({ theme }: { theme: "light" | "dark" }) => {
    const isDark = theme === "dark";
    const pinnedPlayerKey = useAppStore((s) => s.pinnedPlayerKey);
    const setPinnedPlayerKey = useAppStore((s) => s.setPinnedPlayerKey);
    const setMapFilterMode = useAppStore((s) => s.setMapFilterMode);
    const userLocation = useAppStore((s) => s.userLocation);

    const playerList_M_AT = useDataStore((s) => s.playerList_M_AT);
    const playerList_F_AT = useDataStore((s) => s.playerList_F_AT);
    const masterSkillList = useDataStore((s) => s.masterSkillList);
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
      const inMens = (playerList_M_AT || []).find(
        (p) => p && !p.isDivider && matchesPlayerIdentity(p, pinnedPlayerKey),
      );
      const inWomens = !inMens
        ? (playerList_F_AT || []).find(
            (p) => p && !p.isDivider && matchesPlayerIdentity(p, pinnedPlayerKey),
          )
        : undefined;
      const player = inMens || inWomens;
      if (!player) return null;
      const divisionPool = inMens ? playerList_M_AT : playerList_F_AT;

      const { cleared, scores: uniqueScores } = extractPlayerClearedSkills(
        player.pKey,
        atPerfs,
        lbAT,
        cMet,
      );

      const upgrade = computeRatingUpgradeMetrics(uniqueScores);
      const nextRankUp = computeNextRankUpPlan({
        player,
        divisionPlayers: divisionPool,
        uniqueScores,
      });
      const uniqueCount = Math.max(player.challenges || 0, cleared.size);
      const remainingToQualify = Math.max(0, 10 - uniqueCount);
      const playerPerfs = atPerfs?.[player.pKey]
        ? (Object.values(atPerfs[player.pKey]) as Array<{
            date?: string | null;
          }>)
        : [];
      const streaks = computeActivityStreaks(playerPerfs);
      const isHydrated =
        snapshotKind === "full" ||
        Boolean(hydratedPlayers[normalizeName(player.pKey || player.name)]) ||
        uniqueScores.length > 0;

      // GPS or cached coarse-anchor nearest upgrade / unsent challenge (zero extra network calls)
      const coarseAnchor = !userLocation ? loadCoarseHomeAnchor() : null;
      const effectiveCoords = userLocation || coarseAnchor;
      const isApproximateAnchor = !userLocation && Boolean(coarseAnchor);
      let nearestUpgrade: {
        skill: SkillData;
        distanceKm: number;
        approximate: boolean;
        kind: "upgrade" | "unsent";
        lvl: number;
        delta: number;
      } | null = null;
      let nearestUnsent: {
        skill: SkillData;
        distanceKm: number;
        approximate: boolean;
        kind: "upgrade" | "unsent";
        lvl: number;
        delta: number;
      } | null = null;

      if (
        isHydrated &&
        effectiveCoords &&
        masterSkillList &&
        masterSkillList.length > 0
      ) {
        for (const s of masterSkillList) {
          if (!s || s.isDivider || !s.parsedCoords || !s.name) continue;
          const upper = s.name.toUpperCase();
          if (cleared.has(upper)) continue;
          const dist = computeDistanceKm(effectiveCoords, s.parsedCoords);
          if (!Number.isFinite(dist)) continue;
          const lvl = Math.round(getSkillRating(s));
          const delta = lvl > 0 ? upgrade.simulateNewSendDelta(lvl) : 0;
          const isUpgradeTarget =
            remainingToQualify === 0 &&
            lvl >= upgrade.minLvlToRaiseRating &&
            delta > 0;

          if (isUpgradeTarget) {
            if (!nearestUpgrade || dist < nearestUpgrade.distanceKm) {
              nearestUpgrade = {
                skill: s,
                distanceKm: dist,
                approximate: isApproximateAnchor,
                kind: "upgrade",
                lvl,
                delta,
              };
            }
          }
          if (!nearestUnsent || dist < nearestUnsent.distanceKm) {
            nearestUnsent = {
              skill: s,
              distanceKm: dist,
              approximate: isApproximateAnchor,
              kind: "unsent",
              lvl,
              delta,
            };
          }
        }
      }

      const nearestActionChallenge =
        remainingToQualify > 0
          ? nearestUnsent
          : nearestUpgrade || nearestUnsent;

      return {
        player,
        upgrade,
        nextRankUp,
        uniqueCount,
        remainingToQualify,
        streaks,
        isHydrated,
        nearestActionChallenge,
      };
    }, [
      pinnedPlayerKey,
      playerList_M_AT,
      playerList_F_AT,
      masterSkillList,
      atPerfs,
      lbAT,
      cMet,
      snapshotKind,
      hydratedPlayers,
      userLocation,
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
                  ? "bg-zinc-950/70 border-blue-500/20"
                  : "bg-white border-blue-500/20",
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
      nextRankUp,
      uniqueCount,
      remainingToQualify,
      streaks,
      isHydrated,
      nearestActionChallenge,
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
              ? "bg-zinc-950/70 border-blue-500/25 hover:border-blue-400/45"
              : "bg-white border-blue-500/25 hover:border-blue-500/45",
          )}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10px] font-black uppercase tracking-widest text-blue-500">
                <span className="inline-flex items-center gap-1.5">
                  <Pin size={12} className="fill-blue-500 shrink-0" />
                  <span>Pinned Record</span>
                </span>
                {streaks.currentMonthStreak > 0 ? (
                  <span
                    className="inline-flex items-center gap-1 font-mono tabular-nums text-emerald-500"
                    title={`Best monthly streak: ${streaks.bestMonthStreak} mo · ${streaks.sends30d} sends in last 30d`}
                  >
                    <Calendar size={10} className="shrink-0" />
                    <span>{streaks.currentMonthStreak}MO STREAK</span>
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
                className="mt-1 flex items-center gap-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-lg cursor-pointer after:content-[''] after:absolute after:inset-0 after:rounded-2xl"
              >
                {flag && <span className="text-lg leading-none">{flag}</span>}
                <h2 className="font-display text-xl sm:text-2xl font-black uppercase tracking-tight truncate group-hover:text-blue-500 transition-colors">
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
                "relative z-10 min-w-[44px] min-h-[44px] -mt-1.5 -mr-1.5 rounded-xl flex items-center justify-center transition-colors shrink-0 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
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
                accentClass: "text-blue-500",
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
                  <strong className="font-mono text-blue-500">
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
                  <strong className="font-mono text-blue-500">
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
                  <strong className="font-mono text-blue-500">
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
                className="min-h-[44px] px-3.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-black uppercase tracking-wider inline-flex items-center gap-1.5 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap"
              >
                <Radar size={14} />
                <span>Upgrade Radar</span>
              </button>
              <button
                type="button"
                onClick={handleOpenCompare}
                className={cn(
                  "min-h-[44px] px-3.5 rounded-xl border text-[11px] font-black uppercase tracking-wider inline-flex items-center gap-1.5 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap",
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

          {isHydrated && nextRankUp && (
            <button
              type="button"
              onClick={() => {
                const slug = slugify(player.name);
                navigate(
                  `/players/${slug}?compare=${encodeURIComponent(nextRankUp.rivalName)}`,
                  { state: { backgroundLocation: location } },
                );
              }}
              onMouseEnter={() => prefetchPlayerDetail(nextRankUp.rivalPKey)}
              onMouseLeave={() => cancelPrefetchPlayerDetail(nextRankUp.rivalPKey)}
              className={cn(
                "relative z-10 mt-3 w-full min-h-[42px] px-3 py-2 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-left text-[11px] transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                isDark
                  ? "bg-blue-500/[0.08] border-blue-500/25 hover:border-blue-400/50 text-zinc-100"
                  : "bg-blue-50/70 border-blue-500/25 hover:border-blue-500/50 text-zinc-900",
              )}
            >
              <span className="inline-flex items-center gap-1.5 min-w-0">
                <TrendingUp size={13} className="text-blue-500 shrink-0" />
                <span className="font-display font-black uppercase tracking-wider text-[10px] text-blue-500 shrink-0">
                  {nextRankUp.clearsRivalInOneSend
                    ? `Next Rank · #${nextRankUp.rivalRank}`
                    : `Chasing #${nextRankUp.rivalRank}`}
                </span>
                <span className="font-display font-black uppercase truncate">
                  {nextRankUp.rivalName}
                </span>
                <span className="font-mono tabular-nums text-[10px] opacity-65 shrink-0">
                  ({nextRankUp.rivalRating.toFixed(2)})
                </span>
              </span>
              <span className="font-mono tabular-nums font-black text-[11px] shrink-0">
                {nextRankUp.clearsRivalInOneSend ? (
                  <span className="text-blue-500">
                    1× LVL {nextRankUp.targetLvl}+ → +{nextRankUp.projectedRatingGain.toFixed(2)}
                  </span>
                ) : (
                  <span className="text-blue-500">
                    STEP 1: LVL {nextRankUp.targetLvl}+ · GAP {nextRankUp.ratingGap.toFixed(2)}
                  </span>
                )}
              </span>
            </button>
          )}

          {nearestActionChallenge && (
            <button
              type="button"
              onClick={() =>
                navigateToEntity(
                  "challenge",
                  nearestActionChallenge.skill as unknown as Record<string, unknown>,
                )
              }
              onMouseEnter={() =>
                prefetchChallengeDetail(nearestActionChallenge.skill.name)
              }
              onMouseLeave={() =>
                cancelPrefetchChallengeDetail(nearestActionChallenge.skill.name)
              }
              className={cn(
                "relative z-10 mt-3 w-full min-h-[40px] px-3 py-2 rounded-xl border flex items-center justify-between gap-2 text-left text-[11px] transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                isDark
                  ? "bg-white/[0.03] border-white/[0.08] hover:border-blue-400/45 text-zinc-200"
                  : "bg-zinc-50 border-black/[0.08] hover:border-blue-500/45 text-zinc-800",
              )}
            >
              <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                <MapPin size={12} className="text-blue-500 shrink-0" />
                <span className="font-display font-black uppercase tracking-wider text-[10px] opacity-65 shrink-0">
                  {nearestActionChallenge.kind === "upgrade"
                    ? "Nearest Upgrade"
                    : "Nearest Unsent"}
                </span>
                <span className="font-display font-black uppercase truncate">
                  {nearestActionChallenge.skill.name}
                </span>
                {nearestActionChallenge.lvl > 0 && (
                  <span className="font-mono tabular-nums text-[10px] opacity-65 shrink-0">
                    LVL {nearestActionChallenge.lvl}
                  </span>
                )}
              </span>
              <span className="font-mono tabular-nums text-blue-500 font-black shrink-0">
                {nearestActionChallenge.approximate ? "~" : ""}
                {nearestActionChallenge.distanceKm.toFixed(2)} KM
              </span>
            </button>
          )}
        </div>
      </section>
    );
  },
);
