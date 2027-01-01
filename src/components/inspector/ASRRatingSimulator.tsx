import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Bookmark,
  ChevronDown,
  ChevronRight,
  MapPin,
  Plus,
  RotateCcw,
  Sliders,
  Target,
  Trash2,
  X,
} from "lucide-react";
import { useDataStore } from "../../store/useDataStore";
import { useAppStore } from "../../store/useAppStore";
import { useSessionQueueStore } from "../../store/useSessionQueueStore";
import { fetchPlayerDetail, promoteToFullSnapshot } from "../../hooks/useASRData";
import { extractPlayerClearedSkills } from "../../lib/asr-snapshot";
import {
  ACTIVE_SEASON_YEAR,
  QUALIFICATION_CHALLENGES_REQUIRED,
  RATING_SCORECARD_SLOTS,
  cn,
  computeRatingUpgradeMetrics,
  formatLocation,
  getSkillRating,
  getSkillTierConfig,
  matchesPlayerIdentity,
  normalizeName,
  prefersReducedMotion,
} from "../../lib/asr-utils";
import { computeDistanceKm } from "../../lib/geo-utils";
import { PlayerProfile, SkillData } from "../../types";

export interface MultiSendSimulationResult {
  currentRating: number;
  projectedRating: number;
  ratingDelta: number;
  currentUniqueCount: number;
  projectedUniqueCount: number;
  isQualifiedNow: boolean;
  isQualifiedAfter: boolean;
  projectedTop10: number[];
  displacedScores: number[];
  addedPointsTotal: number;
}

/**
 * Pure simulation helper: computes projected 10-slot Rating, delta, qualification
 * gate (10+ unique challenges), and displaced Top-10 scores after adding 1..N new sends.
 */
export function simulateMultiSendRating(
  existingUniqueScores: number[],
  addedLvls: number[],
): MultiSendSimulationResult {
  const cleanExisting = existingUniqueScores
    .filter((v) => Number.isFinite(v) && v > 0)
    .sort((a, b) => b - a);
  const currentTop10 = cleanExisting.slice(0, RATING_SCORECARD_SLOTS);
  const currentRating =
    currentTop10.length > 0
      ? currentTop10.reduce((sum, v) => sum + v, 0) / currentTop10.length
      : 0;

  const cleanAdded = addedLvls
    .map((v) => Math.max(1, Math.min(100, Math.round(Number(v)))))
    .filter((v) => Number.isFinite(v) && v > 0);

  const combined = [...cleanExisting, ...cleanAdded].sort((a, b) => b - a);
  const projectedTop10 = combined.slice(0, RATING_SCORECARD_SLOTS);
  const projectedRating =
    projectedTop10.length > 0
      ? projectedTop10.reduce((sum, v) => sum + v, 0) / projectedTop10.length
      : 0;

  // Identify scores from currentTop10 that were pushed outside the new Top 10
  const remainingFromCurrent = [...projectedTop10];
  const addedPool = [...cleanAdded];
  for (const a of addedPool) {
    const idx = remainingFromCurrent.indexOf(a);
    if (idx !== -1) remainingFromCurrent.splice(idx, 1);
  }
  const displacedScores: number[] = [];
  const keptCopy = [...remainingFromCurrent];
  for (const score of currentTop10) {
    const idx = keptCopy.indexOf(score);
    if (idx !== -1) {
      keptCopy.splice(idx, 1);
    } else {
      displacedScores.push(score);
    }
  }

  return {
    currentRating,
    projectedRating,
    ratingDelta: Number((projectedRating - currentRating).toFixed(4)),
    currentUniqueCount: cleanExisting.length,
    projectedUniqueCount: cleanExisting.length + cleanAdded.length,
    isQualifiedNow: cleanExisting.length >= QUALIFICATION_CHALLENGES_REQUIRED,
    isQualifiedAfter:
      cleanExisting.length + cleanAdded.length >=
      QUALIFICATION_CHALLENGES_REQUIRED,
    projectedTop10,
    displacedScores,
    addedPointsTotal: cleanAdded.reduce((sum, v) => sum + v, 0),
  };
}

export interface TargetRatingPlan {
  achievableInOneSend: boolean;
  minSingleSendLvl: number | null;
  minSendsAtMaxLvl: number | null;
  targetRating: number;
  currentRating: number;
  gap: number;
}

/**
 * Calculates the minimum single-send Challenge LVL (1–100) needed to reach or exceed
 * `targetRating`, or the minimum number of LVL 100 sends if 1 send is mathematically insufficient.
 */
export function computeRequiredSendsForTargetRating(
  existingUniqueScores: number[],
  targetRating: number,
): TargetRatingPlan {
  const safeTarget = Math.max(0, Math.min(100, Number(targetRating) || 0));
  const metrics = computeRatingUpgradeMetrics(existingUniqueScores);
  const currentRating = metrics.currentRating;
  const gap = Math.max(0, safeTarget - currentRating);

  if (gap <= 1e-6) {
    return {
      achievableInOneSend: true,
      minSingleSendLvl: null,
      minSendsAtMaxLvl: 0,
      targetRating: safeTarget,
      currentRating,
      gap: 0,
    };
  }

  for (let lvl = 1; lvl <= 100; lvl++) {
    const sim = simulateMultiSendRating(existingUniqueScores, [lvl]);
    if (sim.projectedRating + 1e-6 >= safeTarget) {
      return {
        achievableInOneSend: true,
        minSingleSendLvl: lvl,
        minSendsAtMaxLvl: 1,
        targetRating: safeTarget,
        currentRating,
        gap,
      };
    }
  }

  // Try up to 10 sends at LVL 100
  for (let count = 2; count <= 10; count++) {
    const sim = simulateMultiSendRating(
      existingUniqueScores,
      Array.from({ length: count }, () => 100),
    );
    if (sim.projectedRating + 1e-6 >= safeTarget) {
      return {
        achievableInOneSend: false,
        minSingleSendLvl: null,
        minSendsAtMaxLvl: count,
        targetRating: safeTarget,
        currentRating,
        gap,
      };
    }
  }

  return {
    achievableInOneSend: false,
    minSingleSendLvl: null,
    minSendsAtMaxLvl: null,
    targetRating: safeTarget,
    currentRating,
    gap,
  };
}

/**
 * Computes the exact Target Rating slider preset needed to overtake `peer` under the
 * 4-tier player leaderboard tiebreaker (rating -> pts -> sends -> chronological date),
 * avoiding +0.01 rating overshoot (+1 LVL error) when tying rating with higher pts wins.
 */
export function computeMinOvertakeTargetRating(
  existingUniqueScores: number[],
  existingPts: number,
  existingSends: number,
  peer: { rating?: number; pts?: number; sends?: number },
): number | null {
  const peerRating = Number(peer.rating || 0);
  if (peerRating >= 100) return null;
  const peerPts = Number(peer.pts || 0);
  const peerSends = Number(peer.sends || 0);
  const baseMetrics = computeRatingUpgradeMetrics(existingUniqueScores);
  const currentRating = baseMetrics.currentRating;

  const overtakesPeer = (
    projRating: number,
    projPts: number,
    projSends: number,
    qualified: boolean,
  ): boolean => {
    if (!qualified) return false;
    if (projRating > peerRating + 1e-6) return true;
    if (Math.abs(projRating - peerRating) <= 1e-6) {
      if (projPts > peerPts + 1e-6) return true;
      if (Math.abs(projPts - peerPts) <= 1e-6 && projSends > peerSends) {
        return true;
      }
    }
    return false;
  };

  for (let lvl = 1; lvl <= 100; lvl++) {
    const sim = simulateMultiSendRating(existingUniqueScores, [lvl]);
    if (
      sim.projectedRating > currentRating + 1e-6 &&
      overtakesPeer(
        sim.projectedRating,
        existingPts + lvl,
        existingSends + 1,
        sim.isQualifiedAfter,
      )
    ) {
      return Math.min(100, Number(sim.projectedRating.toFixed(2)));
    }
  }

  for (let count = 2; count <= 10; count++) {
    const sim = simulateMultiSendRating(
      existingUniqueScores,
      Array.from({ length: count }, () => 100),
    );
    if (
      overtakesPeer(
        sim.projectedRating,
        existingPts + count * 100,
        existingSends + count,
        sim.isQualifiedAfter,
      )
    ) {
      const exactPeerRounded = Number(peerRating.toFixed(2));
      const tiesAtPeerRatingWinPts = existingPts + count * 100 > peerPts + 1e-6;
      const needed = tiesAtPeerRatingWinPts
        ? Math.max(exactPeerRounded, Number((currentRating + 0.01).toFixed(2)))
        : Math.min(100, Number((peerRating + 0.01).toFixed(2)));
      return needed > currentRating ? needed : null;
    }
  }

  return null;
}

export function rankSuggestedChallengesForPlayer(
  challengePool: SkillData[],
  opts: {
    clearedUpperSet: Set<string>;
    minLvl: number;
    is2026: boolean;
    userLocation?: [number, number] | null;
    player?: Partial<PlayerProfile> & Record<string, unknown>;
    limit?: number;
  },
): SkillData[] {
  const {
    clearedUpperSet,
    minLvl,
    is2026,
    userLocation = null,
    player,
    limit = 5,
  } = opts;

  const homeTokens = new Set<string>();
  const rawLocFields = [
    player?.city,
    player?.countryName,
    player?.country,
    ...(typeof player?.location === "string" ? player.location.split(",") : []),
  ];
  for (const raw of rawLocFields) {
    const norm = normalizeName(String(raw || ""));
    if (norm.length >= 2) homeTokens.add(norm);
  }

  const runsKey = is2026 ? "season26Runs" : "totalAllTimeRuns";

  const scored = challengePool
    .filter((c) => {
      if (!c || c.isDivider) return false;
      const upper = (c.name || "").toUpperCase();
      if (clearedUpperSet.has(upper)) return false;
      const lvl = Math.round(getSkillRating(c));
      return lvl >= minLvl;
    })
    .map((c) => {
      const lvlDiff = Math.round(getSkillRating(c)) - minLvl;
      const distKm =
        userLocation &&
        Array.isArray(c.parsedCoords) &&
        c.parsedCoords.length === 2
          ? computeDistanceKm(userLocation, c.parsedCoords)
          : null;
      const cityNorm = normalizeName(String(c.city || ""));
      const countryNorm = normalizeName(String(c.country || ""));
      const matchesHomeCity = Boolean(cityNorm && homeTokens.has(cityNorm));
      const matchesHomeCountry = Boolean(countryNorm && homeTokens.has(countryNorm));

      const geoTier =
        distKm !== null && distKm <= 150
          ? 0
          : matchesHomeCity
            ? 1
            : matchesHomeCountry
              ? 2
              : 3;

      const sends = Number(c[runsKey] || c.totalAllTimeRuns || 0);
      return { c, geoTier, lvlDiff, distKm, sends };
    });

  scored.sort((a, b) => {
    if (a.geoTier !== b.geoTier) return a.geoTier - b.geoTier;
    if (a.lvlDiff !== b.lvlDiff) return a.lvlDiff - b.lvlDiff;
    if (a.distKm !== null && b.distKm !== null && Math.abs(a.distKm - b.distKm) > 0.5) {
      return a.distKm - b.distKm;
    }
    return b.sends - a.sends;
  });

  return scored.slice(0, limit).map((item) => item.c);
}

function RollingNumber({
  value,
  decimals = 2,
  prefix = "",
  suffix = "",
  className,
}: {
  value: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  className?: string;
}) {
  const [display, setDisplay] = useState(value);
  const prevRef = useRef(value);

  useEffect(() => {
    const from = prevRef.current;
    prevRef.current = value;
    if (Math.abs(from - value) < 1e-6 || prefersReducedMotion()) {
      setDisplay(value);
      return;
    }
    const durationMs = 320;
    const startTime = performance.now();
    let rafId = 0;
    const step = (now: number) => {
      const progress = Math.min(1, (now - startTime) / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(from + (value - from) * eased);
      if (progress < 1) {
        rafId = window.requestAnimationFrame(step);
      } else {
        setDisplay(value);
      }
    };
    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [value]);

  return (
    <span className={cn("font-mono tabular-nums", className)}>
      {prefix}
      {display.toFixed(decimals)}
      {suffix}
    </span>
  );
}

interface ASRRatingSimulatorProps {
  player: PlayerProfile & Record<string, unknown>;
  playerNormKey: string;
  division?: "all-time" | "2026";
  onEntityClick: (type: string, data: Record<string, unknown>) => void;
  theme: "light" | "dark";
  defaultOpen?: boolean;
  onClose?: () => void;
}

interface HypotheticalSend {
  id: string;
  lvl: number;
}

export const ASRRatingSimulator = React.memo(
  ({
    player,
    playerNormKey,
    division = "all-time",
    onEntityClick,
    theme,
    defaultOpen = false,
    onClose,
  }: ASRRatingSimulatorProps) => {
    const navigate = useNavigate();
    const pinnedPlayerKey = useAppStore((s) => s.pinnedPlayerKey);
    const userLocation = useAppStore((s) => s.userLocation);
    const setMapFilterMode = useAppStore((s) => s.setMapFilterMode);
    const openSubmitModal = useAppStore((s) => s.openSubmitModal);
    const queuedNames = useSessionQueueStore((s) => s.queuedNames);
    const toggleChallenge = useSessionQueueStore((s) => s.toggleChallenge);

    const atPerfs = useDataStore((s) => s.atPerfs);
    const season26Perfs = useDataStore((s) => s.season26Perfs);
    const lbAT = useDataStore((s) => s.lbAT);
    const lbSeason26 = useDataStore((s) => s.lbSeason26);
    const cMet = useDataStore((s) => s.cMet);
    const masterSkillList = useDataStore((s) => s.masterSkillList);
    const skillList_2026 = useDataStore((s) => s.skillList_2026);
    const playerList_M_AT = useDataStore((s) => s.playerList_M_AT);
    const playerList_F_AT = useDataStore((s) => s.playerList_F_AT);
    const playerList_M_2026 = useDataStore((s) => s.playerList_M_2026);
    const playerList_F_2026 = useDataStore((s) => s.playerList_F_2026);
    const snapshotKind = useDataStore((s) => s.snapshotKind);
    const hydratedPlayers = useDataStore((s) => s.hydratedPlayers);
    const storeSeasonYear = useDataStore((s) => s.activeSeasonYear);
    const activeSeasonLabel = String(storeSeasonYear || ACTIVE_SEASON_YEAR);

    const [isOpen, setIsOpen] = useState(Boolean(defaultOpen));
    const [tab, setTab] = useState<"sandbox" | "goal">("sandbox");

    const is2026 = division === "2026";

    useEffect(() => {
      if (!isOpen || snapshotKind !== "directory") return;
      if (is2026) {
        void promoteToFullSnapshot();
      }
      const norm = normalizeName(player.pKey || playerNormKey || player.name || "");
      if (norm && !hydratedPlayers[norm]) {
        void fetchPlayerDetail(player.pKey || player.name || playerNormKey);
      }
    }, [
      isOpen,
      snapshotKind,
      is2026,
      player.pKey,
      player.name,
      playerNormKey,
      hydratedPlayers,
    ]);
    const activePlayerPool = useMemo(() => {
      const mPool = is2026 ? playerList_M_2026 : playerList_M_AT;
      const fPool = is2026 ? playerList_F_2026 : playerList_F_AT;
      return player.gender === "F" ? fPool : mPool;
    }, [is2026, player.gender, playerList_F_2026, playerList_F_AT, playerList_M_2026, playerList_M_AT]);

    const divisionPlayerRecord = useMemo(() => {
      const targetKey = player.pKey || playerNormKey || player.name;
      return (
        (activePlayerPool || []).find(
          (p) => p && !p.isDivider && matchesPlayerIdentity(p, targetKey),
        ) || null
      );
    }, [activePlayerPool, player.name, player.pKey, playerNormKey]);

    // Extract player's unique sent challenge LVLs & cleared set for the active division
    const { existingScores, clearedUpperSet, existingPts, existingSends } = useMemo(() => {
      const key = String(divisionPlayerRecord?.pKey || player.pKey || playerNormKey || "");
      const perfsSource = is2026 ? season26Perfs : atPerfs;
      const lbSource = is2026 ? lbSeason26 : lbAT;
      const { cleared, scores } = extractPlayerClearedSkills(
        key,
        perfsSource,
        lbSource,
        cMet,
      );
      const fallbackPts = scores.reduce((sum, v) => sum + v, 0);
      return {
        existingScores: scores,
        clearedUpperSet: cleared,
        existingPts:
          divisionPlayerRecord !== null
            ? Number(divisionPlayerRecord.pts || 0)
            : is2026
              ? fallbackPts
              : Number(player.pts || fallbackPts),
        existingSends:
          divisionPlayerRecord !== null
            ? Number(divisionPlayerRecord.sends || 0)
            : is2026
              ? cleared.size
              : Number(player.sends || cleared.size),
      };
    }, [
      atPerfs,
      cMet,
      divisionPlayerRecord,
      is2026,
      lbAT,
      lbSeason26,
      player.pKey,
      player.pts,
      player.sends,
      playerNormKey,
      season26Perfs,
    ]);

    const upgradeMetrics = useMemo(
      () => computeRatingUpgradeMetrics(existingScores),
      [existingScores],
    );

    const defaultSandboxLvl = Math.min(100, Math.max(10, upgradeMetrics.minLvlToRaiseRating));
    const [hypotheticals, setHypotheticals] = useState<HypotheticalSend[]>([
      { id: "h-1", lvl: defaultSandboxLvl },
    ]);

    // Keep default sandbox level synced when switching player or division
    useEffect(() => {
      setHypotheticals([{ id: "h-1", lvl: Math.min(100, Math.max(10, upgradeMetrics.minLvlToRaiseRating)) }]);
    }, [playerNormKey, division, upgradeMetrics.minLvlToRaiseRating]);

    const defaultGoalRating = Math.min(
      100,
      Number((upgradeMetrics.currentRating + 2).toFixed(2)),
    );
    const [targetRating, setTargetRating] = useState<number>(defaultGoalRating);
    useEffect(() => {
      setTargetRating(Math.min(100, Number((upgradeMetrics.currentRating + 2).toFixed(2))));
    }, [playerNormKey, division, upgradeMetrics.currentRating]);

    const divisionRoster = useMemo(() => {
      return (activePlayerPool || []).filter(
        (p) =>
          p &&
          !p.isDivider &&
          p.currentRank !== "UR" &&
          (p.challenges || 0) >= QUALIFICATION_CHALLENGES_REQUIRED,
      );
    }, [activePlayerPool]);

    const currentNumericRank = useMemo(() => {
      const targetKey = player.pKey || playerNormKey || player.name;
      const match = divisionRoster.find((p) => matchesPlayerIdentity(p, targetKey));
      if (match && typeof match.currentRank === "number") return match.currentRank;
      return null;
    }, [divisionRoster, player.name, player.pKey, playerNormKey]);

    const simulation = useMemo(
      () =>
        simulateMultiSendRating(
          existingScores,
          hypotheticals.map((h) => h.lvl),
        ),
      [existingScores, hypotheticals],
    );

    const projectedRank = useMemo(() => {
      if (!simulation.isQualifiedAfter) return "UR" as const;
      const selfIdentity = player.pKey || playerNormKey || player.name;
      const projectedPts = existingPts + simulation.addedPointsTotal;
      const projectedSends = existingSends + hypotheticals.length;

      let betterCount = 0;
      for (const peer of divisionRoster) {
        if (matchesPlayerIdentity(peer, selfIdentity)) continue;
        const peerRating = Number(peer.rating || 0);
        if (peerRating > simulation.projectedRating + 1e-6) {
          betterCount++;
        } else if (Math.abs(peerRating - simulation.projectedRating) <= 1e-6) {
          const peerPts = Number(peer.pts || 0);
          if (peerPts > projectedPts + 1e-6) {
            betterCount++;
          } else if (
            Math.abs(peerPts - projectedPts) <= 1e-6 &&
            Number(peer.sends || 0) >= projectedSends
          ) {
            // Existing peer's earlier completion date wins tiebreaker #4 over a future simulated send.
            betterCount++;
          }
        }
      }
      return betterCount + 1;
    }, [
      divisionRoster,
      existingPts,
      existingSends,
      hypotheticals.length,
      player.name,
      player.pKey,
      playerNormKey,
      simulation,
    ]);

    const goalPlan = useMemo(
      () => computeRequiredSendsForTargetRating(existingScores, targetRating),
      [existingScores, targetRating],
    );

    // Quick rank-jump presets for the Goal tab (only when 1+ sends can reach 10-challenge qualification)
    const rankGoalPresets = useMemo(() => {
      if (existingScores.length + 1 < QUALIFICATION_CHALLENGES_REQUIRED) {
        return [];
      }
      const targets = [50, 25, 10, 5, 1];
      const out: Array<{ label: string; rating: number }> = [];
      for (const targetRank of targets) {
        if (currentNumericRank !== null && targetRank >= currentNumericRank) continue;
        const peersAtOrAbove = divisionRoster.filter(
          (p) => typeof p.currentRank === "number" && p.currentRank <= targetRank,
        );
        const targetPlayer =
          peersAtOrAbove.length > 0
            ? peersAtOrAbove[peersAtOrAbove.length - 1]
            : divisionRoster[targetRank - 1];
        if (!targetPlayer) continue;
        const neededRating = computeMinOvertakeTargetRating(
          existingScores,
          existingPts,
          existingSends,
          targetPlayer,
        );
        if (neededRating !== null && neededRating > upgradeMetrics.currentRating) {
          out.push({ label: `#${targetRank}`, rating: neededRating });
        }
      }
      return out.slice(0, 4);
    }, [
      currentNumericRank,
      divisionRoster,
      existingPts,
      existingScores,
      existingSends,
      upgradeMetrics.currentRating,
    ]);

    // Real unsent challenges that satisfy the goal LVL (or minimum upgrade LVL), prioritizing nearby/home-region spots
    const suggestedChallenges = useMemo<SkillData[]>(() => {
      const minLvl =
        tab === "goal"
          ? goalPlan.minSingleSendLvl ?? 80
          : upgradeMetrics.minLvlToRaiseRating;
      const challengePool =
        is2026 && skillList_2026 && skillList_2026.length > 0
          ? skillList_2026
          : (masterSkillList || []).filter((c) => !is2026 || c.is2026Skill);
      return rankSuggestedChallengesForPlayer(challengePool, {
        clearedUpperSet,
        minLvl,
        is2026,
        userLocation,
        player,
        limit: 5,
      });
    }, [
      clearedUpperSet,
      goalPlan.minSingleSendLvl,
      is2026,
      masterSkillList,
      player,
      skillList_2026,
      tab,
      upgradeMetrics.minLvlToRaiseRating,
      userLocation,
    ]);

    const queuedSet = useMemo(() => new Set(queuedNames), [queuedNames]);
    const isDark = theme === "dark";

    return (
      <div className="w-full">
        <div
          className={cn(
            "rounded-2xl border overflow-hidden transition-colors",
            isDark
              ? "bg-[#050507] text-zinc-100 border-white/[0.08]"
              : "bg-white text-zinc-900 border-black/[0.08]",
          )}
        >
          {/* Header: direct close button in toolbar-drawer mode, collapsible otherwise */}
          {onClose ? (
            <div className="w-full min-h-[48px] pl-3.5 pr-1.5 py-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-blue-500/15 text-blue-500 flex items-center justify-center shrink-0">
                  <Sliders size={15} strokeWidth={2.5} />
                </div>
                <div className="min-w-0">
                  <div
                    className={cn(
                      "font-display font-black text-xs uppercase tracking-widest truncate",
                      isDark ? "text-zinc-100" : "text-zinc-900",
                    )}
                  >
                    {is2026
                      ? `${activeSeasonLabel} STAT SIMULATOR`
                      : "STAT SIMULATOR"}
                  </div>
                  <div
                    className={cn(
                      "text-[10px] font-mono truncate",
                      isDark ? "text-zinc-400" : "text-zinc-500",
                    )}
                  >
                    {upgradeMetrics.slotsRemainingInTop10 > 0
                      ? `${upgradeMetrics.slotsRemainingInTop10} OPEN TOP-10 SLOTS / LVL ${upgradeMetrics.minLvlToRaiseRating}+ RAISES RATING`
                      : `TOP-10 FLOOR LVL ${Math.round(upgradeMetrics.lowestTop10Score)} / LVL ${upgradeMetrics.minLvlToRaiseRating}+ RAISES RATING`}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close stat simulator"
                title="Close"
                className={cn(
                  "p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl active:scale-95 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 shrink-0",
                  isDark
                    ? "text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                    : "text-zinc-500 hover:text-zinc-950 hover:bg-black/[0.05]",
                )}
              >
                <X size={16} strokeWidth={2.5} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setIsOpen((v) => !v)}
              aria-expanded={isOpen}
              className={cn(
                "w-full min-h-[48px] px-3.5 py-3 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500",
                isDark
                  ? "text-zinc-100 hover:bg-white/[0.03]"
                  : "text-zinc-900 hover:bg-black/[0.03]",
              )}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-blue-500/15 text-blue-500 flex items-center justify-center shrink-0">
                  <Sliders size={15} strokeWidth={2.5} />
                </div>
                <div className="min-w-0">
                  <div
                    className={cn(
                      "font-display font-black text-xs uppercase tracking-widest truncate",
                      isDark ? "text-zinc-100" : "text-zinc-900",
                    )}
                  >
                    {is2026
                      ? `${activeSeasonLabel} STAT SIMULATOR`
                      : "STAT SIMULATOR"}
                  </div>
                  <div
                    className={cn(
                      "text-[10px] font-mono truncate",
                      isDark ? "text-zinc-400" : "text-zinc-500",
                    )}
                  >
                    {upgradeMetrics.slotsRemainingInTop10 > 0
                      ? `${upgradeMetrics.slotsRemainingInTop10} OPEN TOP-10 SLOTS / LVL ${upgradeMetrics.minLvlToRaiseRating}+ RAISES RATING`
                      : `TOP-10 FLOOR LVL ${Math.round(upgradeMetrics.lowestTop10Score)} / LVL ${upgradeMetrics.minLvlToRaiseRating}+ RAISES RATING`}
                  </div>
                </div>
              </div>
              <ChevronDown
                size={16}
                className={cn(
                  "transition-transform duration-200 shrink-0",
                  isDark ? "text-zinc-400" : "text-zinc-500",
                  isOpen && "rotate-180",
                )}
              />
            </button>
          )}

          {isOpen && (
            <div
              className={cn(
                "px-3.5 pb-4 pt-3 border-t space-y-4",
                isDark ? "border-white/[0.08]" : "border-black/[0.08]",
              )}
            >
              {/* Mode Tabs */}
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl border border-current/[0.08] bg-current/[0.03]">
                <button
                  type="button"
                  onClick={() => setTab("sandbox")}
                  className={cn(
                    "min-h-[44px] sm:min-h-[38px] py-1 px-2.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-colors flex items-center justify-center gap-1.5 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                    tab === "sandbox"
                      ? isDark
                        ? "bg-white text-black"
                        : "bg-zinc-900 text-white"
                      : "opacity-60 hover:opacity-100",
                  )}
                >
                  <Sliders size={11} />
                  <span>WHAT-IF SANDBOX</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTab("goal")}
                  className={cn(
                    "min-h-[44px] sm:min-h-[38px] py-1 px-2.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-colors flex items-center justify-center gap-1.5 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                    tab === "goal"
                      ? isDark
                        ? "bg-white text-black"
                        : "bg-zinc-900 text-white"
                      : "opacity-60 hover:opacity-100",
                  )}
                >
                  <Target size={11} />
                  <span>TARGET GOAL</span>
                </button>
              </div>

              {tab === "sandbox" ? (
                <div className="space-y-4">
                  {/* Projected Readout Cards */}
                  <div className="grid grid-cols-3 gap-2">
                    <div
                      className={cn(
                        "p-2.5 sm:p-3 rounded-xl border",
                        isDark ? "bg-white/[0.02] border-white/[0.08]" : "bg-black/[0.02] border-black/[0.08]",
                      )}
                    >
                      <div className="text-[9px] sm:text-[10px] font-black uppercase tracking-wider text-zinc-500 leading-tight">
                        NEW RATING
                      </div>
                      <div className="text-lg sm:text-xl font-black mt-0.5">
                        <RollingNumber value={simulation.projectedRating} decimals={2} />
                      </div>
                      <div
                        className={cn(
                          "text-[10px] font-mono font-bold",
                          simulation.ratingDelta > 0.004
                            ? "text-emerald-500"
                            : simulation.ratingDelta < -0.004
                              ? "text-amber-500"
                              : "opacity-50",
                        )}
                      >
                        {simulation.ratingDelta > 0.004
                          ? `+${simulation.ratingDelta.toFixed(2)}`
                          : simulation.ratingDelta < -0.004
                            ? simulation.ratingDelta.toFixed(2)
                            : "0.00"}
                      </div>
                    </div>

                    <div
                      className={cn(
                        "p-2.5 sm:p-3 rounded-xl border",
                        isDark ? "bg-zinc-900/70 border-white/10" : "bg-zinc-50 border-black/8",
                      )}
                    >
                      <div className="text-[9px] sm:text-[10px] font-black uppercase tracking-wider text-zinc-500 leading-tight">
                        PROJ. RANK
                      </div>
                      <div className="text-lg sm:text-xl font-mono font-black mt-0.5 text-blue-500">
                        {projectedRank === "UR" ? "UR" : `#${projectedRank}`}
                      </div>
                      <div className="text-[10px] font-mono opacity-60">
                        {projectedRank === "UR"
                          ? `NEED ${Math.max(0, QUALIFICATION_CHALLENGES_REQUIRED - simulation.projectedUniqueCount)} MORE`
                          : currentNumericRank !== null
                            ? currentNumericRank - projectedRank > 0
                              ? `▲ ${currentNumericRank - projectedRank} SPOTS`
                              : "NO CHANGE"
                            : "RANKED"}
                      </div>
                    </div>

                    <div
                      className={cn(
                        "p-2.5 sm:p-3 rounded-xl border",
                        isDark ? "bg-zinc-900/70 border-white/10" : "bg-zinc-50 border-black/8",
                      )}
                    >
                      <div className="text-[9px] sm:text-[10px] font-black uppercase tracking-wider text-zinc-500 leading-tight">
                        NEW POINTS
                      </div>
                      <div className="text-lg sm:text-xl font-black mt-0.5">
                        <RollingNumber
                          value={existingPts + simulation.addedPointsTotal}
                          decimals={2}
                        />
                      </div>
                      <div className="text-[10px] font-mono text-emerald-500 font-bold">
                        +{simulation.addedPointsTotal.toFixed(2)}
                      </div>
                    </div>
                  </div>

                  {/* Hypothetical Send Sliders (1-5 sends) */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-black uppercase tracking-widest opacity-60">
                        SIMULATED NEW SENDS ({hypotheticals.length}/5)
                      </span>
                      <div className="flex items-center gap-1.5">
                        {hypotheticals.length < 5 && (
                          <button
                            type="button"
                            onClick={() =>
                              setHypotheticals((prev) => [
                                ...prev,
                                {
                                  id: `h-${Date.now()}-${prev.length}`,
                                  lvl: Math.min(100, Math.max(10, upgradeMetrics.minLvlToRaiseRating)),
                                },
                              ])
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-blue-600 text-white text-[9px] font-black uppercase tracking-wider hover:bg-blue-500 active:scale-95 transition-all"
                          >
                            <Plus size={10} strokeWidth={2.5} />
                            <span>ADD SEND</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setHypotheticals([
                              {
                                id: "h-1",
                                lvl: Math.min(100, Math.max(10, upgradeMetrics.minLvlToRaiseRating)),
                              },
                            ])
                          }
                          aria-label="Reset simulated sends"
                          className="p-1.5 rounded-lg opacity-60 hover:opacity-100 hover:bg-current/10 transition-colors"
                        >
                          <RotateCcw size={12} />
                        </button>
                      </div>
                    </div>

                    {hypotheticals.map((item, idx) => {
                      const tier = getSkillTierConfig(item.lvl);
                      return (
                        <div
                          key={item.id}
                          className={cn(
                            "p-3 rounded-xl border flex flex-col gap-2",
                            isDark ? "bg-zinc-900/50 border-white/8" : "bg-zinc-50 border-black/8",
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="text-[10px] font-mono font-black opacity-55">
                                SEND #{idx + 1}
                              </span>
                              <span
                                className="px-1.5 py-0.5 rounded text-[9px] font-mono font-black text-white uppercase"
                                style={{ backgroundColor: tier.pinHex }}
                              >
                                LVL {item.lvl} / {tier.tierName}
                              </span>
                            </div>
                            {hypotheticals.length > 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setHypotheticals((prev) => prev.filter((x) => x.id !== item.id))
                                }
                                aria-label={`Remove simulated send ${idx + 1}`}
                                className="text-rose-500 opacity-70 hover:opacity-100 p-1"
                              >
                                <Trash2 size={12} />
                              </button>
                            )}
                          </div>
                          <input
                            type="range"
                            min={1}
                            max={100}
                            step={1}
                            value={item.lvl}
                            onChange={(e) => {
                              const nextLvl = Number(e.target.value);
                              setHypotheticals((prev) =>
                                prev.map((x) => (x.id === item.id ? { ...x, lvl: nextLvl } : x)),
                              );
                            }}
                            className="w-full accent-blue-500 cursor-pointer"
                          />
                        </div>
                      );
                    })}
                  </div>

                  {simulation.displacedScores.length > 0 && (
                    <div className="text-[10px] font-mono opacity-65">
                      REPLACES TOP-10 SCORES:{" "}
                      {simulation.displacedScores.map((s) => `LVL ${Math.round(s)}`).join(", ")}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-4">
                  {/* Target Rating Slider & Rank Presets */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-black uppercase tracking-widest opacity-60">
                        TARGET RATING
                      </span>
                      <span className="font-mono font-black text-base text-blue-500 tabular-nums">
                        {targetRating.toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={Math.min(99, Math.floor(upgradeMetrics.currentRating))}
                      max={100}
                      step={0.25}
                      value={targetRating}
                      onChange={(e) => setTargetRating(Number(e.target.value))}
                      className="w-full accent-blue-500 cursor-pointer"
                    />
                    {rankGoalPresets.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[9px] font-black uppercase tracking-widest opacity-50 mr-1">
                          JUMP TO:
                        </span>
                        {rankGoalPresets.map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() => setTargetRating(preset.rating)}
                            className={cn(
                              "px-2.5 py-1 rounded-full border text-[10px] font-mono font-black uppercase transition-colors",
                              Math.abs(targetRating - preset.rating) < 0.05
                                ? "bg-blue-600 border-blue-500 text-white"
                                : isDark
                                  ? "border-white/15 hover:bg-white/10"
                                  : "border-black/15 hover:bg-black/5",
                            )}
                          >
                            {preset.label} ({preset.rating.toFixed(2)})
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Goal Math Readout */}
                  <div
                    className={cn(
                      "p-3.5 rounded-xl border text-xs leading-relaxed",
                      isDark
                        ? "bg-blue-500/10 border-blue-500/25 text-zinc-200"
                        : "bg-blue-50 border-blue-500/25 text-zinc-800",
                    )}
                  >
                    {goalPlan.gap <= 1e-6 ? (
                      <span>
                        Already at{" "}
                        <strong className="font-mono">
                          {upgradeMetrics.currentRating.toFixed(2)}
                        </strong>
                        . Raise the target slider to plan your next milestone.
                      </span>
                    ) : goalPlan.achievableInOneSend && goalPlan.minSingleSendLvl !== null ? (
                      <span>
                        Send one unsent{" "}
                        <strong className="font-mono text-blue-500">
                          LVL {goalPlan.minSingleSendLvl}+
                        </strong>{" "}
                        challenge to reach{" "}
                        <strong className="font-mono">{targetRating.toFixed(2)}</strong> Rating
                        {existingScores.length + 1 < QUALIFICATION_CHALLENGES_REQUIRED
                          ? ` (${QUALIFICATION_CHALLENGES_REQUIRED - existingScores.length} more unique challenges needed to unlock a global rank).`
                          : "."}
                      </span>
                    ) : goalPlan.minSendsAtMaxLvl !== null ? (
                      <span>
                        Requires at least{" "}
                        <strong className="font-mono text-blue-500">
                          {goalPlan.minSendsAtMaxLvl}
                        </strong>{" "}
                        new LVL 100 sends to reach{" "}
                        <strong className="font-mono">{targetRating.toFixed(2)}</strong> Rating
                        {existingScores.length + goalPlan.minSendsAtMaxLvl <
                        QUALIFICATION_CHALLENGES_REQUIRED
                          ? ` (${QUALIFICATION_CHALLENGES_REQUIRED - existingScores.length} total new unique challenges needed to unlock a global rank).`
                          : "."}
                      </span>
                    ) : (
                      <span>
                        Exceeds maximum possible Top-10 Rating gain. Lower your target slightly.
                      </span>
                    )}
                  </div>
                </div>
              )}

              {/* Clickable Unsent Real Challenges */}
              {suggestedChallenges.length > 0 && (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-black uppercase tracking-widest opacity-55">
                      UNSENT TARGET CHALLENGES
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const minLvl =
                          tab === "goal"
                            ? goalPlan.minSingleSendLvl ?? 80
                            : upgradeMetrics.minLvlToRaiseRating;
                        if (
                          pinnedPlayerKey &&
                          (pinnedPlayerKey.toLowerCase() === (player.pKey || "").toLowerCase() ||
                            pinnedPlayerKey.toLowerCase() === playerNormKey.toLowerCase())
                        ) {
                          setMapFilterMode("unsent");
                        }
                        navigate(
                          `/challenges?minLvl=${minLvl}${is2026 ? "&eventType=2026" : ""}`,
                        );
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-blue-600 hover:bg-blue-500 text-white text-[9px] font-mono font-black uppercase tracking-wider transition-all active:scale-95 cursor-pointer"
                    >
                      <MapPin size={10} strokeWidth={2.5} />
                      <span>
                        FIND LVL{" "}
                        {tab === "goal"
                          ? goalPlan.minSingleSendLvl ?? 80
                          : upgradeMetrics.minLvlToRaiseRating}
                        + ON MAP
                      </span>
                    </button>
                  </div>
                  <div className="space-y-1">
                    {suggestedChallenges.map((c) => {
                      const upper = (c.name || "").toUpperCase();
                      const isQueued = queuedSet.has(upper);
                      const lvl = Math.round(getSkillRating(c));
                      const tier = getSkillTierConfig(lvl);
                      const delta = upgradeMetrics.simulateNewSendDelta(lvl);
                      return (
                        <div
                          key={c.name}
                          className={cn(
                            "w-full min-h-[44px] rounded-xl flex items-center gap-0.5 transition-colors",
                            isDark ? "hover:bg-white/6" : "hover:bg-black/5",
                          )}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              onEntityClick("challenge", c as unknown as Record<string, unknown>)
                            }
                            className="flex-1 min-w-0 min-h-[44px] px-3 py-1.5 flex items-center justify-between gap-2 text-left rounded-xl cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: tier.pinHex }}
                              />
                              <span className="text-xs font-bold uppercase truncate">
                                {c.name}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-mono text-[11px] font-black opacity-80">
                                LVL {lvl}
                              </span>
                              {delta > 0 && (
                                <span className="font-mono text-[10px] font-black text-emerald-500">
                                  +{delta.toFixed(2)}
                                </span>
                              )}
                              <ChevronRight size={13} className="opacity-40" />
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleChallenge(c.name)}
                            aria-pressed={isQueued}
                            title={
                              isQueued
                                ? `Remove ${c.name} from session queue`
                                : `Add ${c.name} to session queue`
                            }
                            aria-label={
                              isQueued
                                ? `Remove ${c.name} from session queue`
                                : `Add ${c.name} to session queue`
                            }
                            className={cn(
                              "min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center shrink-0 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                              isQueued
                                ? "text-blue-500 bg-blue-500/12"
                                : isDark
                                  ? "text-zinc-400 hover:text-white hover:bg-white/10"
                                  : "text-zinc-500 hover:text-zinc-950 hover:bg-black/5",
                            )}
                          >
                            <Bookmark
                              size={15}
                              strokeWidth={2}
                              className={cn(isQueued && "fill-current")}
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              openSubmitModal({
                                challengeName: c.name,
                                challengeLvl: lvl > 0 ? lvl : undefined,
                                location: formatLocation(c),
                              })
                            }
                            title={`Submit send for ${c.name}`}
                            aria-label={`Submit send for ${c.name}`}
                            className={cn(
                              "min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center shrink-0 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                              isDark
                                ? "text-blue-400 hover:text-white hover:bg-blue-600/30"
                                : "text-blue-600 hover:text-blue-800 hover:bg-blue-500/15",
                            )}
                          >
                            <Plus size={15} strokeWidth={2.5} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  },
);
