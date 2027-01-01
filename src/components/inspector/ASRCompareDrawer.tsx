import React, { useMemo, useState, useCallback, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import {
  Search,
  X,
  Check,
  Link2,
  ArrowLeftRight,
  Target,
  ChevronRight,
  MapPin,
  Plus,
  ImageDown,
  Loader2,
} from "lucide-react";
import { useDataStore } from "../../store/useDataStore";
import { useAppStore } from "../../store/useAppStore";
import { fetchPlayerDetail, promoteToFullSnapshot } from "../../hooks/useASRData";
import {
  extractPlayerChallengeScores,
  sortAthletesWithTiebreakers,
} from "../../lib/asr-snapshot";
import {
  ACTIVE_SEASON_YEAR,
  QUALIFICATION_CHALLENGES_REQUIRED,
  cn,
  computeRatingUpgradeMetrics,
  copyTextWithFallback,
  formatLocation,
  getCombinedFlags,
  getSkillTierConfig,
  matchesPlayerIdentity,
  normalizeForSearch,
  normalizeName,
  slugify,
} from "../../lib/asr-utils";
import { PlayerProfile, ASRDataContext } from "../../types";
import { shareOrDownloadCompareStoryCard } from "../../lib/asr-story-card";
import { resolveStatDefinition } from "../../lib/stat-definitions";
import { ModalStoryActionContext } from "../common/ASRBaseModal";
import {
  InspectorSegmentedControl,
  SeasonSegmentedControl,
  StatHintPopout,
  isInsideStatPopout,
  shouldFlipPopoutUpward,
} from "../common/ASRPrimitives";

interface ASRCompareDrawerProps {
  basePlayer: PlayerProfile & Record<string, unknown>;
  opponentSlug: string; // "open" when picker only, or slug of opponent
  onSelectOpponent: (slug: string | null) => void;
  onEntityClick: (type: string, data: Record<string, unknown>) => void;
  dataContext: ASRDataContext;
  division?: "all-time" | "2026";
  onDivisionChange?: (next: "all-time" | "2026") => void;
  theme: "light" | "dark";
}

type MatrixTab = "shared" | "onlyBase" | "onlyOpp";

interface SuggestedCandidate {
  player: PlayerProfile;
  sharedCount: number;
}

export const ASRCompareDrawer = React.memo(
  ({
    basePlayer,
    opponentSlug,
    onSelectOpponent,
    onEntityClick,
    dataContext,
    division = "all-time",
    onDivisionChange,
    theme,
  }: ASRCompareDrawerProps) => {
    const navigate = useNavigate();
    const registerStoryAction = React.useContext(ModalStoryActionContext);
    const openSubmitModal = useAppStore((s) => s.openSubmitModal);
    const playerList_M_AT = useDataStore((s) => s.playerList_M_AT);
    const playerList_F_AT = useDataStore((s) => s.playerList_F_AT);
    const playerList_M_2026 = useDataStore((s) => s.playerList_M_2026);
    const playerList_F_2026 = useDataStore((s) => s.playerList_F_2026);
    const atPerfs = useDataStore((s) => s.atPerfs);
    const season26Perfs = useDataStore((s) => s.season26Perfs);
    const lbAT = useDataStore((s) => s.lbAT);
    const lbSeason26 = useDataStore((s) => s.lbSeason26);
    const setterMet = useDataStore((s) => s.setterMet);
    const cMet = useDataStore((s) => s.cMet);
    const snapshotKind = useDataStore((s) => s.snapshotKind);
    const hydratedPlayers = useDataStore((s) => s.hydratedPlayers);

    const [searchQuery, setSearchQuery] = useState("");
    const [matrixTab, setMatrixTab] = useState<MatrixTab>("shared");
    const [copyLinkStatus, setCopyLinkStatus] = useState<"idle" | "copied" | "error">("idle");
    const [storyStatus, setStoryStatus] = useState<"idle" | "busy" | "done">("idle");
    const [pinnedMetricHint, setPinnedMetricHint] = useState<string | null>(null);
    const [hoveredMetricHint, setHoveredMetricHint] = useState<string | null>(null);
    const [metricPopoutUpward, setMetricPopoutUpward] = useState(false);
    const metricsRootRef = useRef<HTMLDivElement>(null);
    const copyTimerRef = useRef<number | null>(null);
    const storyTimerRef = useRef<number | null>(null);

    useEffect(() => {
      setMatrixTab("shared");
      setPinnedMetricHint(null);
      setHoveredMetricHint(null);
    }, [opponentSlug]);

    useEffect(() => {
      if (!pinnedMetricHint) return;
      const handlePointerDown = (e: PointerEvent) => {
        if (isInsideStatPopout(e.target)) return;
        if (
          metricsRootRef.current &&
          !metricsRootRef.current.contains(e.target as Node)
        ) {
          setPinnedMetricHint(null);
        }
      };
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setPinnedMetricHint(null);
          setHoveredMetricHint(null);
        }
      };
      document.addEventListener("pointerdown", handlePointerDown);
      window.addEventListener("keydown", handleKeyDown, true);
      return () => {
        document.removeEventListener("pointerdown", handlePointerDown);
        window.removeEventListener("keydown", handleKeyDown, true);
      };
    }, [pinnedMetricHint]);

    useEffect(() => {
      return () => {
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current);
        }
        if (storyTimerRef.current !== null) {
          window.clearTimeout(storyTimerRef.current);
        }
      };
    }, []);

    const isDark = theme === "dark";
    const is2026 = division === "2026";
    const activePerfs = is2026 ? season26Perfs : atPerfs;
    const activeLb = is2026 ? lbSeason26 : lbAT;

    const allTimePlayers = useMemo<PlayerProfile[]>(() => {
      const seen = new Set<string>();
      const out: PlayerProfile[] = [];
      for (const p of [...(playerList_M_AT || []), ...(playerList_F_AT || [])]) {
        if (!p || p.isDivider) continue;
        const key = p.pKey || p.name;
        if (key && !seen.has(key)) {
          seen.add(key);
          out.push(p);
        }
      }
      return out;
    }, [playerList_M_AT, playerList_F_AT]);

    const divisionPlayers = useMemo<PlayerProfile[]>(() => {
      if (!is2026) return allTimePlayers;
      const seen = new Set<string>();
      const out: PlayerProfile[] = [];
      for (const p of [...(playerList_M_2026 || []), ...(playerList_F_2026 || [])]) {
        if (!p || p.isDivider) continue;
        const key = p.pKey || p.name;
        if (key && !seen.has(key)) {
          seen.add(key);
          out.push(p);
        }
      }
      return out;
    }, [is2026, allTimePlayers, playerList_M_2026, playerList_F_2026]);

    const resolvePlayerInDivision = useCallback(
      (identity: PlayerProfile): PlayerProfile => {
        const key = identity.pKey || identity.name;
        const inDiv = divisionPlayers.find((p) => matchesPlayerIdentity(p, key));
        if (inDiv) return inDiv;
        const inAllTime =
          allTimePlayers.find((p) => matchesPlayerIdentity(p, key)) || identity;
        if (!is2026) return inAllTime;
        return {
          ...inAllTime,
          currentRank: "UR",
          rank: "UR",
          rating: 0,
          pts: 0,
          sends: 0,
          challenges: 0,
          firstSends: 0,
        };
      },
      [divisionPlayers, allTimePlayers, is2026],
    );

    const baseRecord = useMemo<PlayerProfile>(
      () => resolvePlayerInDivision(basePlayer),
      [resolvePlayerInDivision, basePlayer],
    );

    const opponent = useMemo<PlayerProfile | null>(() => {
      if (!opponentSlug || opponentSlug === "open") return null;
      const target = opponentSlug.toLowerCase();
      const matchFn = (p: PlayerProfile) =>
        slugify(p.name) === target ||
        normalizeForSearch(p.name) === normalizeForSearch(target) ||
        String(p.pKey || "").toLowerCase() === target;
      const found =
        divisionPlayers.find(matchFn) || allTimePlayers.find(matchFn) || null;
      return found ? resolvePlayerInDivision(found) : null;
    }, [divisionPlayers, allTimePlayers, opponentSlug, resolvePlayerInDivision]);

    useEffect(() => {
      if (snapshotKind !== "directory") return;
      if (is2026) {
        void promoteToFullSnapshot();
      }
      const baseNorm = normalizeName(baseRecord.pKey || baseRecord.name || "");
      if (baseNorm && !hydratedPlayers[baseNorm]) {
        void fetchPlayerDetail(baseRecord.pKey || baseRecord.name);
      }
      if (opponent) {
        const oppNorm = normalizeName(opponent.pKey || opponent.name || "");
        if (oppNorm && !hydratedPlayers[oppNorm]) {
          void fetchPlayerDetail(opponent.pKey || opponent.name);
        }
      }
    }, [snapshotKind, is2026, baseRecord, opponent, hydratedPlayers]);

    const effectiveCMet = useMemo(
      () => (cMet && Object.keys(cMet).length > 0 ? cMet : dataContext?.cMet),
      [cMet, dataContext?.cMet],
    );

    const getPlayerChallengeMap = useCallback(
      (p: PlayerProfile): Map<string, number> =>
        extractPlayerChallengeScores(
          String(p.pKey || p.name || ""),
          activePerfs,
          activeLb,
          effectiveCMet,
        ),
      [activePerfs, activeLb, effectiveCMet],
    );

    const baseChallengeKeys = useMemo(() => {
      const scoreMap = getPlayerChallengeMap(baseRecord);
      return new Set(scoreMap.keys());
    }, [getPlayerChallengeMap, baseRecord]);

    const candidates = useMemo<SuggestedCandidate[]>(() => {
      const sourcePool =
        divisionPlayers.length > 0 ? divisionPlayers : allTimePlayers;
      const pool = sourcePool.filter(
        (p) => !matchesPlayerIdentity(p, baseRecord.pKey || baseRecord.name),
      );

      const countShared = (p: PlayerProfile): number => {
        if (baseChallengeKeys.size === 0) return 0;
        const oppMap = getPlayerChallengeMap(p);
        let count = 0;
        oppMap.forEach((_lvl, key) => {
          if (baseChallengeKeys.has(key)) count++;
        });
        return count;
      };

      const q = normalizeForSearch(searchQuery);
      if (q.length >= 1) {
        const terms = q.split(/\s+/).filter(Boolean);
        const searchSource =
          allTimePlayers.length > divisionPlayers.length
            ? allTimePlayers.filter(
                (p) => !matchesPlayerIdentity(p, baseRecord.pKey || baseRecord.name),
              )
            : pool;
        const scoreCandidateMatch = (p: PlayerProfile): number => {
          const normName = normalizeForSearch(p.name || "");
          if (normName === q) return 0;
          if (normName.startsWith(q)) return 1;
          if (normName.includes(` ${q}`)) return 2;
          if (normName.includes(q)) return 3;
          return 4;
        };
        return searchSource
          .filter((p) => {
            const hay = normalizeForSearch(`${p.name} ${p.location || ""}`);
            return terms.every((t) => hay.includes(t));
          })
          .map((p) => resolvePlayerInDivision(p))
          .sort((a, b) => {
            const tierDiff = scoreCandidateMatch(a) - scoreCandidateMatch(b);
            if (tierDiff !== 0) return tierDiff;
            return (b.rating || 0) - (a.rating || 0);
          })
          .slice(0, 10)
          .map((player) => ({ player, sharedCount: countShared(player) }));
      }

      const baseRating = Number(baseRecord.rating || 0);
      const baseGender = baseRecord.gender;
      const qualifiedPool = pool.filter((p) => (p.challenges || 0) >= 10);
      const effectivePool = qualifiedPool.length >= 3 ? qualifiedPool : pool;

      return effectivePool
        .map((player) => {
          const sharedCount = countShared(player);
          const ratingDiff = Math.abs(Number(player.rating || 0) - baseRating);
          const genderPenalty =
            baseGender && player.gender && player.gender !== baseGender ? 12 : 0;
          const overlapBonus = Math.min(sharedCount, 5) * 1.5;
          const score = ratingDiff + genderPenalty - overlapBonus;
          return { player, sharedCount, score };
        })
        .sort((a, b) => a.score - b.score)
        .slice(0, 6)
        .map(({ player, sharedCount }) => ({ player, sharedCount }));
    }, [
      divisionPlayers,
      allTimePlayers,
      baseChallengeKeys,
      baseRecord,
      getPlayerChallengeMap,
      resolvePlayerInDivision,
      searchQuery,
    ]);

    const comparison = useMemo(() => {
      if (!opponent) return null;
      const baseMap = getPlayerChallengeMap(baseRecord);
      const oppMap = getPlayerChallengeMap(opponent);

      const baseScores: number[] = [];
      baseMap.forEach((v) => {
        if (v > 0) baseScores.push(v);
      });
      const oppScores: number[] = [];
      oppMap.forEach((v) => {
        if (v > 0) oppScores.push(v);
      });

      const baseMaxLvl = baseScores.length > 0 ? Math.max(...baseScores) : 0;
      const oppMaxLvl = oppScores.length > 0 ? Math.max(...oppScores) : 0;

      const baseSetter =
        setterMet?.[normalizeName(baseRecord.pKey || baseRecord.name || "")] ||
        setterMet?.[baseRecord.pKey] || { impact: 0, sets: 0 };
      const oppSetter =
        setterMet?.[normalizeName(opponent.pKey || opponent.name || "")] ||
        setterMet?.[opponent.pKey] || { impact: 0, sets: 0 };

      const shared: Array<{ name: string; lvl: number; hasCoords: boolean }> = [];
      const onlyBase: Array<{ name: string; lvl: number; hasCoords: boolean }> = [];
      const onlyOpp: Array<{ name: string; lvl: number; hasCoords: boolean }> = [];

      const hasCoordsFor = (name: string) => {
        const meta = effectiveCMet?.[name];
        return Boolean(meta?.parsedCoords && meta.parsedCoords.length === 2);
      };

      baseMap.forEach((lvl, name) => {
        if (oppMap.has(name)) {
          shared.push({ name, lvl, hasCoords: hasCoordsFor(name) });
        } else {
          onlyBase.push({ name, lvl, hasCoords: hasCoordsFor(name) });
        }
      });
      oppMap.forEach((lvl, name) => {
        if (!baseMap.has(name)) {
          onlyOpp.push({ name, lvl, hasCoords: hasCoordsFor(name) });
        }
      });

      const sortByLvl = (
        a: { name: string; lvl: number },
        b: { name: string; lvl: number },
      ) => b.lvl - a.lvl || a.name.localeCompare(b.name);
      shared.sort(sortByLvl);
      onlyBase.sort(sortByLvl);
      onlyOpp.sort(sortByLvl);

      const baseUpgrade = computeRatingUpgradeMetrics(baseScores);
      const baseRating = Number(
        baseRecord.rating || baseUpgrade.currentRating || 0,
      );
      const oppRating = Number(opponent.rating || 0);
      const ratingGap = oppRating - baseRating;
      const baseChallenges = Number(baseRecord.challenges ?? baseMap.size);
      const oppChallenges = Number(opponent.challenges ?? oppMap.size);
      const baseRankVal = baseRecord.currentRank ?? baseRecord.rank;
      const oppRankVal = opponent.currentRank ?? opponent.rank;
      const baseQualified =
        baseChallenges >= QUALIFICATION_CHALLENGES_REQUIRED &&
        baseRankVal !== "UR";
      const oppQualified =
        oppChallenges >= QUALIFICATION_CHALLENGES_REQUIRED &&
        oppRankVal !== "UR";
      const baseChallengesNeeded = Math.max(
        0,
        QUALIFICATION_CHALLENGES_REQUIRED - baseChallenges,
      );
      const oppChallengesNeeded = Math.max(
        0,
        QUALIFICATION_CHALLENGES_REQUIRED - oppChallenges,
      );

      // Only claim "1 unsent LVL X send passes Rival" if subject is already ranked, matches Rival's UR tier,
      // or is at 9/10 challenges where that 10th send simultaneously unlocks official Rank #!
      const canPassInOneSend =
        baseQualified || !oppQualified || baseChallengesNeeded <= 1;

      let oneSendTargetLvl: number | null = null;
      if (canPassInOneSend && ratingGap > 1e-6) {
        for (let lvl = 1; lvl <= 100; lvl++) {
          if (baseRating + baseUpgrade.simulateNewSendDelta(lvl) > oppRating + 1e-6) {
            oneSendTargetLvl = lvl;
            break;
          }
        }
      }

      const maxOneSendGain = baseUpgrade.simulateNewSendDelta(100);
      const tieOrder = sortAthletesWithTiebreakers(baseRecord, opponent);
      const tiebreakerWinnerName =
        tieOrder < 0
          ? baseRecord.name
          : tieOrder > 0
            ? opponent.name
            : null;
      const tiebreakerReason =
        Number(baseRecord.pts || 0) !== Number(opponent.pts || 0)
          ? "Total Points"
          : Number(baseRecord.sends || 0) !== Number(opponent.sends || 0)
            ? "Total Sends"
            : tiebreakerWinnerName
              ? "earlier completion date"
              : null;

      const metrics = [
        {
          label: "Top-10 Rating",
          a: baseRating,
          b: oppRating,
          fmt: (v: number) => v.toFixed(2),
        },
        {
          label: "Total Points",
          a: Number(baseRecord.pts || 0),
          b: Number(opponent.pts || 0),
          fmt: (v: number) => v.toFixed(2),
        },
        {
          label: "Challenges",
          a: Number(baseRecord.challenges ?? baseMap.size),
          b: Number(opponent.challenges ?? oppMap.size),
          fmt: (v: number) => String(Math.round(v)),
        },
        {
          label: "Total Sends",
          a: Number(baseRecord.sends || 0),
          b: Number(opponent.sends || 0),
          fmt: (v: number) => String(Math.round(v)),
        },
        {
          label: "1st Sends",
          a: Number(baseRecord.firstSends || 0),
          b: Number(opponent.firstSends || 0),
          fmt: (v: number) => String(Math.round(v)),
        },
        {
          label: "Max LVL",
          a: baseMaxLvl,
          b: oppMaxLvl,
          fmt: (v: number) => (v > 0 ? `LVL ${Math.round(v)}` : "-"),
        },
        {
          label: "Setter Impact",
          a: Number(baseSetter.impact || 0),
          b: Number(oppSetter.impact || 0),
          fmt: (v: number) => String(Math.round(v)),
        },
      ];

      return {
        metrics,
        shared,
        onlyBase,
        onlyOpp,
        ratingGap,
        oneSendTargetLvl,
        maxOneSendGain,
        baseMaxLvl,
        oppMaxLvl,
        baseRating,
        oppRating,
        baseQualified,
        oppQualified,
        baseChallengesNeeded,
        oppChallengesNeeded,
        tiebreakerWinnerName,
        tiebreakerReason,
      };
    }, [opponent, baseRecord, getPlayerChallengeMap, setterMet, effectiveCMet]);

    const handleCopyMatchup = async () => {
      const ok = await copyTextWithFallback(window.location.href);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      setCopyLinkStatus(ok ? "copied" : "error");
      copyTimerRef.current = window.setTimeout(
        () => {
          setCopyLinkStatus("idle");
          copyTimerRef.current = null;
        },
        ok ? 2000 : 2500,
      );
    };

    const handleSwapPlayers = () => {
      if (!opponent) return;
      const params = new URLSearchParams();
      params.set("compare", slugify(baseRecord.name));
      if (division === "2026") {
        params.set("mode", "2026");
      }
      navigate(
        `/players/${encodeURIComponent(slugify(opponent.name))}?${params.toString()}`,
        { replace: true },
      );
    };

    const handleExportStoryCard = async () => {
      if (!opponent || !comparison || storyStatus === "busy") return;
      setStoryStatus("busy");
      try {
        const outcome = await shareOrDownloadCompareStoryCard({
          division,
          playerA: {
            name: baseRecord.name,
            slug: slugify(baseRecord.name),
            flags: getCombinedFlags(baseRecord).trim(),
            rank: baseRecord.currentRank ?? baseRecord.rank,
            rating: comparison.baseRating,
            pts: Number(baseRecord.pts || 0),
            challenges: Number(baseRecord.challenges || 0),
            sends: Number(baseRecord.sends || 0),
            firstSends: Number(baseRecord.firstSends || 0),
            maxLvl: comparison.baseMaxLvl,
          },
          playerB: {
            name: opponent.name,
            slug: slugify(opponent.name),
            flags: getCombinedFlags(opponent).trim(),
            rank: opponent.currentRank ?? opponent.rank,
            rating: comparison.oppRating,
            pts: Number(opponent.pts || 0),
            challenges: Number(opponent.challenges || 0),
            sends: Number(opponent.sends || 0),
            firstSends: Number(opponent.firstSends || 0),
            maxLvl: comparison.oppMaxLvl,
          },
          sharedChallenges: comparison.shared.map((r) => ({
            name: r.name,
            lvl: r.lvl,
          })),
          totalShared: comparison.shared.length,
          onlyACount: comparison.onlyBase.length,
          onlyBCount: comparison.onlyOpp.length,
          oneSendTargetLvl: comparison.oneSendTargetLvl,
        });
        if (outcome === "shared" || outcome === "downloaded") {
          setStoryStatus("done");
          if (storyTimerRef.current !== null) {
            window.clearTimeout(storyTimerRef.current);
          }
          storyTimerRef.current = window.setTimeout(() => {
            setStoryStatus("idle");
            storyTimerRef.current = null;
          }, 2000);
        } else {
          setStoryStatus("idle");
        }
      } catch {
        setStoryStatus("idle");
      }
    };

    const exportH2HStoryRef = useRef(handleExportStoryCard);
    exportH2HStoryRef.current = handleExportStoryCard;

    const activeSeasonLabel = String(
      dataContext.activeSeasonYear || ACTIVE_SEASON_YEAR,
    );

    useEffect(() => {
      if (!opponent || !comparison) return;
      registerStoryAction({
        label: is2026
          ? `Save 9:16 ${activeSeasonLabel} H2H Story`
          : "Save 9:16 H2H Story",
        onExportStory: () => exportH2HStoryRef.current(),
        isBusy: storyStatus === "busy",
      });
      return () => registerStoryAction(null);
    }, [
      opponent,
      comparison,
      registerStoryAction,
      storyStatus,
      is2026,
      activeSeasonLabel,
    ]);

    const firstNameA = useMemo(() => {
      const token = String(baseRecord.name || "").trim().split(/\s+/)[0] || "Subject";
      return token.length > 10 ? `${token.slice(0, 9)}…` : token;
    }, [baseRecord.name]);

    const firstNameB = useMemo(() => {
      const token = String(opponent?.name || "").trim().split(/\s+/)[0] || "Rival";
      return token.length > 10 ? `${token.slice(0, 9)}…` : token;
    }, [opponent?.name]);

    const activeMatrixRows = comparison
      ? matrixTab === "shared"
        ? comparison.shared
        : matrixTab === "onlyBase"
          ? comparison.onlyBase
          : comparison.onlyOpp
      : [];

    return (
      <div
        className={cn(
          "px-4 py-4 space-y-4",
          isDark ? "bg-[#030303] text-zinc-100" : "bg-white text-zinc-900",
        )}
      >
        {/* Action Strip — Top row stays pinned with Close [X] on the right; Season switch drops cleanly to row 2 on <sm screens */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <ArrowLeftRight size={15} className="text-blue-500 shrink-0" />
              <span className="font-display text-xs font-black uppercase tracking-widest truncate">
                Head-to-Head
              </span>
              {onDivisionChange && (
                <SeasonSegmentedControl
                  ariaLabel="Compare season"
                  theme={theme}
                  tone="subtle"
                  size="sm"
                  className="hidden sm:inline-flex ml-1"
                  seasonLabel={
                    dataContext.activeSeasonYear
                      ? String(dataContext.activeSeasonYear)
                      : undefined
                  }
                  value={division}
                  onChange={onDivisionChange}
                />
              )}
            </div>
            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0 ml-auto">
              {opponent && (
                <>
                  <button
                    type="button"
                    onClick={handleSwapPlayers}
                    title="Swap subject and rival"
                    className={cn(
                      "min-h-[44px] px-2 sm:px-2.5 rounded-xl border text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap",
                      isDark
                        ? "border-white/[0.1] text-zinc-200 hover:bg-white/[0.08]"
                        : "border-black/[0.1] text-zinc-700 hover:bg-black/[0.05]",
                    )}
                  >
                    <ArrowLeftRight size={12} />
                    <span>Swap</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportStoryCard}
                    disabled={storyStatus === "busy"}
                    title={
                      is2026
                        ? `Save 9:16 ${activeSeasonLabel} Head-to-Head Story Card`
                        : "Save 9:16 Head-to-Head Story Card"
                    }
                    className={cn(
                      "min-h-[44px] px-2 sm:px-2.5 rounded-xl border text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap",
                      isDark
                        ? "border-blue-500/35 bg-blue-500/12 text-blue-300 hover:bg-blue-500/20"
                        : "border-blue-500/30 bg-blue-500/10 text-blue-700 hover:bg-blue-500/15",
                    )}
                  >
                    {storyStatus === "busy" ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : storyStatus === "done" ? (
                      <Check size={12} className="text-emerald-500" />
                    ) : (
                      <ImageDown size={12} />
                    )}
                    <span>{storyStatus === "done" ? "Saved" : "Story"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyMatchup}
                    className={cn(
                      "min-h-[44px] px-2 sm:px-2.5 rounded-xl border text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1 sm:gap-1.5 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap",
                      copyLinkStatus === "error"
                        ? isDark
                          ? "border-rose-500/40 bg-rose-500/12 text-rose-300"
                          : "border-rose-500/35 bg-rose-500/10 text-rose-700"
                        : isDark
                          ? "border-white/[0.1] text-zinc-200 hover:bg-white/[0.08]"
                          : "border-black/[0.1] text-zinc-700 hover:bg-black/[0.05]",
                    )}
                  >
                    {copyLinkStatus === "copied" ? (
                      <Check size={13} className="text-emerald-500" />
                    ) : copyLinkStatus === "error" ? (
                      <X size={13} className="text-rose-500" />
                    ) : (
                      <Link2 size={13} />
                    )}
                    <span>
                      {copyLinkStatus === "copied"
                        ? "Copied"
                        : copyLinkStatus === "error"
                          ? "Copy Failed"
                          : "Link"}
                    </span>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => onSelectOpponent(null)}
                aria-label="Close compare"
                className={cn(
                  "min-w-[40px] sm:min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                  isDark
                    ? "text-zinc-400 hover:text-white hover:bg-white/[0.08]"
                    : "text-zinc-500 hover:text-zinc-900 hover:bg-black/[0.05]",
                )}
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {onDivisionChange && (
            <div className="sm:hidden">
              <SeasonSegmentedControl
                ariaLabel="Compare season"
                theme={theme}
                tone="subtle"
                size="sm"
                seasonLabel={
                  dataContext.activeSeasonYear
                    ? String(dataContext.activeSeasonYear)
                    : undefined
                }
                value={division}
                onChange={onDivisionChange}
              />
            </div>
          )}
        </div>

        {/* Opponent Picker */}
        {!opponent ? (
          <div className="space-y-3">
            <div
              className={cn(
                "flex items-center gap-2 px-3 min-h-[44px] rounded-xl border",
                isDark
                  ? "bg-white/[0.02] border-white/[0.1]"
                  : "bg-black/[0.02] border-black/[0.1]",
              )}
            >
              <Search size={15} className="text-zinc-500 shrink-0" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="search player to compare..."
                className="flex-1 bg-transparent outline-none text-[16px] font-medium placeholder:opacity-50"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear opponent search"
                  className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center opacity-60 hover:opacity-100 cursor-pointer"
                >
                  <X size={15} />
                </button>
              )}
            </div>

            <div>
              <div className="text-[10px] font-black uppercase tracking-widest text-zinc-500 mb-1.5 pl-0.5">
                {searchQuery ? "Matches" : "Suggested Rivals"}
              </div>
              <div
                className={cn(
                  "rounded-2xl border overflow-hidden divide-y",
                  isDark
                    ? "bg-[#050507] border-white/[0.08] divide-white/[0.06]"
                    : "bg-white border-black/[0.08] divide-black/[0.06]",
                )}
              >
                {candidates.map(({ player: cand, sharedCount }) => (
                  <button
                    key={cand.pKey || cand.name}
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      onSelectOpponent(slugify(cand.name));
                    }}
                    className={cn(
                      "w-full min-h-[48px] px-3.5 py-2 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500",
                      isDark ? "hover:bg-white/[0.04]" : "hover:bg-black/[0.03]",
                    )}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-sm leading-none shrink-0">
                        {getCombinedFlags(cand).trim()}
                      </span>
                      <span className="font-display text-xs font-black uppercase truncate">
                        {cand.name}
                      </span>
                      {sharedCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-blue-500/15 text-blue-500 font-mono text-[10px] font-black uppercase shrink-0">
                          {sharedCount} SHARED
                        </span>
                      )}
                    </div>
                    <span className="font-mono tabular-nums text-xs font-black text-blue-500 shrink-0">
                      {Number(cand.rating || 0).toFixed(2)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          comparison && (
            <div className="space-y-4">
              {/* Matchup Header */}
              <div
                className={cn(
                  "grid grid-cols-[1fr_auto_1fr] items-center gap-2 p-3 rounded-2xl border",
                  isDark
                    ? "bg-[#050507] border-white/[0.08]"
                    : "bg-black/[0.02] border-black/[0.08]",
                )}
              >
                <div className="min-w-0">
                  <div className="text-[10px] font-black uppercase tracking-widest text-blue-500">
                    Subject
                  </div>
                  <div className="font-display text-xs font-black uppercase truncate mt-0.5">
                    {baseRecord.name}
                  </div>
                </div>
                <span className="text-[10px] font-mono font-black opacity-40 px-1">
                  VS
                </span>
                <div className="min-w-0 text-right">
                  <button
                    type="button"
                    onClick={() => onSelectOpponent("open")}
                    className="text-[10px] font-black uppercase tracking-widest text-zinc-500 hover:text-blue-500 transition-colors cursor-pointer"
                  >
                    Change
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onEntityClick(
                        "player",
                        opponent as unknown as Record<string, unknown>,
                      )
                    }
                    className="block w-full text-right font-display text-xs font-black uppercase truncate mt-0.5 hover:text-blue-500 transition-colors cursor-pointer"
                  >
                    {opponent.name}
                  </button>
                </div>
              </div>

              {/* Pass Target Readout */}
              <div
                className={cn(
                  "p-3 rounded-2xl border text-xs leading-relaxed flex items-start gap-2.5",
                  isDark
                    ? "bg-blue-500/10 border-blue-500/25 text-zinc-200"
                    : "bg-blue-50 border-blue-500/25 text-zinc-800",
                )}
              >
                <Target size={15} className="text-blue-500 shrink-0 mt-0.5" />
                <div>
                  {!comparison.baseQualified && comparison.oppQualified ? (
                    comparison.baseChallengesNeeded === 1 &&
                    comparison.oneSendTargetLvl !== null ? (
                      <>
                        <strong>{baseRecord.name}</strong> is provisional (
                        <span className="font-mono font-black">UR</span>, 1
                        challenge from Ranked). Sending one unsent{" "}
                        <span
                          className={cn(
                            "font-mono font-black",
                            isDark ? "text-blue-400" : "text-blue-700",
                          )}
                        >
                          LVL {comparison.oneSendTargetLvl}+
                        </span>{" "}
                        challenge qualifies and passes{" "}
                        <strong>{opponent.name}</strong>.
                      </>
                    ) : (
                      <>
                        <strong>{opponent.name}</strong> holds official Rank{" "}
                        <span className="font-mono font-black">
                          #{opponent.currentRank ?? opponent.rank}
                        </span>
                        . <strong>{baseRecord.name}</strong> is provisional (
                        <span className="font-mono font-black">UR</span>) and
                        needs{" "}
                        <span
                          className={cn(
                            "font-mono font-black",
                            isDark ? "text-blue-400" : "text-blue-700",
                          )}
                        >
                          {comparison.baseChallengesNeeded}
                        </span>{" "}
                        more unique{" "}
                        {comparison.baseChallengesNeeded === 1
                          ? "challenge"
                          : "challenges"}{" "}
                        to qualify for official rank.
                      </>
                    )
                  ) : comparison.baseQualified && !comparison.oppQualified ? (
                    <>
                      <strong>{baseRecord.name}</strong> holds official Rank{" "}
                      <span className="font-mono font-black text-emerald-500">
                        #{baseRecord.currentRank ?? baseRecord.rank}
                      </span>{" "}
                      ({comparison.baseRating.toFixed(2)} Rating).{" "}
                      <strong>{opponent.name}</strong> is provisional (
                      <span className="font-mono font-black">UR</span>,{" "}
                      {comparison.oppChallengesNeeded} more{" "}
                      {comparison.oppChallengesNeeded === 1
                        ? "challenge"
                        : "challenges"}{" "}
                      to qualify).
                    </>
                  ) : Math.abs(comparison.ratingGap) < 1e-6 ? (
                    <>
                      Dead heat at{" "}
                      <span
                        className={cn(
                          "font-mono font-black",
                          isDark ? "text-blue-400" : "text-blue-700",
                        )}
                      >
                        {comparison.baseRating.toFixed(2)}
                      </span>{" "}
                      Rating.
                      {comparison.tiebreakerWinnerName &&
                      comparison.tiebreakerReason ? (
                        <>
                          {" "}
                          <strong>{comparison.tiebreakerWinnerName}</strong>{" "}
                          holds the tiebreaker on {comparison.tiebreakerReason}.
                        </>
                      ) : (
                        " Tied across all active tiebreakers."
                      )}
                    </>
                  ) : comparison.ratingGap < 0 ? (
                    <>
                      <strong>{baseRecord.name}</strong> leads{" "}
                      <strong>{opponent.name}</strong> by{" "}
                      <span className="font-mono font-black text-emerald-500">
                        +{Math.abs(comparison.ratingGap).toFixed(2)}
                      </span>{" "}
                      Rating points.
                    </>
                  ) : comparison.oneSendTargetLvl !== null ? (
                    <>
                      Gap:{" "}
                      <span className="font-mono font-black">
                        -{comparison.ratingGap.toFixed(2)}
                      </span>{" "}
                      Rating. Sending one unsent{" "}
                      <span
                        className={cn(
                          "font-mono font-black",
                          isDark ? "text-blue-400" : "text-blue-700",
                        )}
                      >
                        LVL {comparison.oneSendTargetLvl}+
                      </span>{" "}
                      challenge passes {opponent.name}.
                    </>
                  ) : (
                    <>
                      Gap:{" "}
                      <span className="font-mono font-black">
                        -{comparison.ratingGap.toFixed(2)}
                      </span>{" "}
                      Rating. One LVL 100 send adds{" "}
                      <span
                        className={cn(
                          "font-mono font-black",
                          isDark ? "text-blue-400" : "text-blue-700",
                        )}
                      >
                        +{comparison.maxOneSendGain.toFixed(2)}
                      </span>{" "}
                      — multiple Top-10 upgrades needed to pass.
                    </>
                  )}
                </div>
              </div>

              {/* Metric Comparison Bars */}
              <div
                ref={metricsRootRef}
                onPointerLeave={(e) => {
                  if (e.pointerType === "mouse") {
                    setHoveredMetricHint(null);
                  }
                }}
                className={cn(
                  "p-3.5 rounded-2xl border space-y-2.5",
                  isDark
                    ? "bg-[#050507] border-white/[0.08]"
                    : "bg-white border-black/[0.08]",
                )}
              >
                {comparison.metrics.map((m) => {
                  const maxVal = Math.max(m.a, m.b, 1);
                  const pctA = Math.min(100, (m.a / maxVal) * 100);
                  const pctB = Math.min(100, (m.b / maxVal) * 100);
                  const aWins = m.a > m.b;
                  const bWins = m.b > m.a;
                  const def = resolveStatDefinition(m.label);
                  const activeMetric = pinnedMetricHint ?? hoveredMetricHint;
                  const isHintOpen = Boolean(def && activeMetric === m.label);

                  return (
                    <div key={m.label} className="relative space-y-1">
                      <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                        <span
                          className={cn(
                            "font-black",
                            aWins
                              ? isDark
                                ? "text-blue-400"
                                : "text-blue-700"
                              : "opacity-75",
                          )}
                        >
                          {m.fmt(m.a)}
                        </span>
                        {def ? (
                          <button
                            type="button"
                            aria-expanded={isHintOpen}
                            onPointerEnter={(e) => {
                              if (e.pointerType === "mouse") {
                                setMetricPopoutUpward(
                                  shouldFlipPopoutUpward(e.currentTarget),
                                );
                                setHoveredMetricHint(m.label);
                              }
                            }}
                            onPointerLeave={(e) => {
                              if (e.pointerType === "mouse") {
                                setHoveredMetricHint((prev) =>
                                  prev === m.label ? null : prev,
                                );
                              }
                            }}
                            onClick={(e) => {
                              setMetricPopoutUpward(
                                shouldFlipPopoutUpward(e.currentTarget),
                              );
                              setPinnedMetricHint((prev) =>
                                prev === m.label ? null : m.label,
                              );
                            }}
                            className={cn(
                              "font-sans text-[10px] font-black uppercase tracking-widest pb-0.5 border-b border-dotted transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-xs",
                              isDark
                                ? "text-zinc-400 border-zinc-600 hover:text-zinc-200 hover:border-zinc-400"
                                : "text-zinc-500 border-zinc-400 hover:text-zinc-900 hover:border-zinc-600",
                            )}
                          >
                            {m.label}
                          </button>
                        ) : (
                          <span className="font-sans text-[10px] font-black uppercase tracking-widest text-zinc-500">
                            {m.label}
                          </span>
                        )}
                        <span
                          className={cn(
                            "font-black",
                            bWins ? "text-emerald-500" : "opacity-75",
                          )}
                        >
                          {m.fmt(m.b)}
                        </span>
                      </div>
                      {isHintOpen && def && (
                        <StatHintPopout
                          title={def.title}
                          description={def.description}
                          theme={theme}
                          align="center"
                          widthClass="w-64 sm:w-72 max-w-full"
                          openUpward={metricPopoutUpward}
                          interactive={Boolean(pinnedMetricHint)}
                          onDismiss={() => {
                            setPinnedMetricHint(null);
                            setHoveredMetricHint(null);
                          }}
                        />
                      )}
                      <div className="grid grid-cols-2 gap-1.5 h-1.5">
                        <div className="bg-current/10 rounded-full overflow-hidden flex justify-end">
                          <div
                            className={cn(
                              "h-full rounded-full transition-all duration-300",
                              aWins
                                ? "bg-blue-500"
                                : "bg-zinc-400 dark:bg-zinc-600",
                            )}
                            style={{ width: `${pctA}%` }}
                          />
                        </div>
                        <div className="bg-current/10 rounded-full overflow-hidden">
                          <div
                            className={cn(
                              "h-full rounded-full transition-all duration-300",
                              bWins
                                ? "bg-emerald-500"
                                : "bg-zinc-400 dark:bg-zinc-600",
                            )}
                            style={{ width: `${pctB}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Shared vs. Exclusive Challenge Matrix */}
              <div className="space-y-2.5">
                <InspectorSegmentedControl
                  value={matrixTab}
                  onChange={(v) => setMatrixTab(v as MatrixTab)}
                  theme={theme}
                  ariaLabel="Challenge comparison bucket"
                  options={[
                    {
                      value: "shared" as MatrixTab,
                      label: `Shared (${comparison.shared.length})`,
                    },
                    {
                      value: "onlyBase" as MatrixTab,
                      label: `Only ${firstNameA} (${comparison.onlyBase.length})`,
                    },
                    {
                      value: "onlyOpp" as MatrixTab,
                      label: `Only ${firstNameB} (${comparison.onlyOpp.length})`,
                    },
                  ]}
                />

                {activeMatrixRows.length > 0 ? (
                  <div
                    className={cn(
                      "rounded-2xl border overflow-hidden divide-y max-h-60 overflow-y-auto overscroll-contain",
                      isDark
                        ? "bg-[#050507] border-white/[0.08] divide-white/[0.06]"
                        : "bg-white border-black/[0.08] divide-black/[0.06]",
                    )}
                  >
                    {activeMatrixRows.map((row) => {
                      const tier = getSkillTierConfig(row.lvl);
                      const meta = effectiveCMet?.[row.name];
                      const skillObj = (meta || {
                        name: row.name,
                      }) as unknown as Record<string, unknown>;
                      return (
                        <div
                          key={row.name}
                          className={cn(
                            "w-full min-h-[44px] flex items-center gap-0.5 transition-colors",
                            isDark ? "hover:bg-white/[0.04]" : "hover:bg-black/[0.03]",
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => onEntityClick("challenge", skillObj)}
                            className="flex-1 min-w-0 min-h-[44px] px-3 py-1.5 flex items-center justify-between gap-2 text-left cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: tier.pinHex }}
                              />
                              <span className="font-display text-xs font-black uppercase truncate">
                                {row.name}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="font-mono text-[11px] font-black opacity-75">
                                {row.lvl > 0 ? `LVL ${Math.round(row.lvl)}` : "-"}
                              </span>
                              <ChevronRight size={13} className="opacity-35" />
                            </div>
                          </button>
                          {matrixTab === "onlyOpp" && (
                            <button
                              type="button"
                              onClick={() =>
                                openSubmitModal({
                                  challengeName: row.name,
                                  challengeLvl:
                                    row.lvl > 0 ? Math.round(row.lvl) : undefined,
                                  location: meta ? formatLocation(meta) : undefined,
                                })
                              }
                              title={`Submit send for ${row.name}`}
                              aria-label={`Submit send for ${row.name}`}
                              className={cn(
                                "min-w-[44px] min-h-[44px] flex items-center justify-center shrink-0 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                                isDark
                                  ? "text-blue-400 hover:text-white hover:bg-blue-600/25"
                                  : "text-blue-600 hover:text-blue-800 hover:bg-blue-500/15",
                              )}
                            >
                              <Plus size={15} strokeWidth={2.5} />
                            </button>
                          )}
                          {row.hasCoords && (
                            <button
                              type="button"
                              onClick={() =>
                                navigate(`/challenges?q=${encodeURIComponent(row.name)}`)
                              }
                              title={`View ${row.name} on map`}
                              aria-label={`View ${row.name} on map`}
                              className={cn(
                                "min-w-[44px] min-h-[44px] flex items-center justify-center shrink-0 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                                isDark
                                  ? "text-zinc-400 hover:text-blue-400 hover:bg-blue-500/15"
                                  : "text-zinc-500 hover:text-blue-600 hover:bg-blue-500/10",
                              )}
                            >
                              <MapPin size={15} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="text-center text-xs text-zinc-500 py-4">
                    No challenges in this bucket.
                  </div>
                )}
              </div>
            </div>
          )
        )}
      </div>
    );
  },
);
