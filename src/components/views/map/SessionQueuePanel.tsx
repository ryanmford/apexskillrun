import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Filter,
  Link2,
  Navigation,
  Pencil,
  Plus,
  Route,
  Trash2,
  X,
} from "lucide-react";
import {
  MAX_CIRCUIT_TITLE_LENGTH,
  MAX_SESSION_QUEUE_ITEMS,
  buildShareableCircuitUrl,
  useQueueCapToast,
  useSessionQueueStore,
} from "../../../store/useSessionQueueStore";
import { useAppStore } from "../../../store/useAppStore";
import { simulateMultiSendRating } from "../../inspector/ASRRatingSimulator";
import {
  buildMultiStopWalkingUrl,
  computeCircuitDistanceKm,
  computeDistanceKm,
  isValidCoordPair,
  optimizeNearestNeighborCircuit,
} from "../../../lib/geo-utils";
import {
  QUALIFICATION_CHALLENGES_REQUIRED,
  cn,
  copyTextWithFallback,
  formatLocation,
  getSkillRating,
  getSkillTierConfig,
  matchesPlayerIdentity,
} from "../../../lib/asr-utils";
import type { PlayerProfile, SkillData } from "../../../types";

export interface SessionCircuitSharedProps {
  theme: "light" | "dark";
  cMet: Record<string, SkillData>;
  skillList: SkillData[];
  clearedSet?: Set<string>;
  pinnedPlayer?: PlayerProfile | null;
  pinnedScores?: number[];
  divisionLeaderboard?: PlayerProfile[];
}

export interface SessionQueuePanelProps extends SessionCircuitSharedProps {
  onOpenDrawer: () => void;
}

export interface SessionCircuitDrawerProps extends SessionCircuitSharedProps {
  currentSnap?: number;
  onSelectChallenge: (challenge: SkillData) => void;
  onClose: () => void;
}

function useResolvedCircuitData({
  cMet,
  skillList,
  clearedSet,
  pinnedPlayer,
  pinnedScores,
  divisionLeaderboard,
}: Omit<SessionCircuitSharedProps, "theme">) {
  const queuedNames = useSessionQueueStore((s) => s.queuedNames);
  const circuitTitle = useSessionQueueStore((s) => s.circuitTitle);
  const circuitOnlyFilter = useSessionQueueStore((s) => s.circuitOnlyFilter);
  const circuitElevation = useSessionQueueStore((s) => s.circuitElevation);
  const userLocation = useAppStore((s) => s.userLocation);

  const queuedItems = useMemo(() => {
    if (queuedNames.length === 0) return [];
    const byUpper = new Map<string, SkillData>();
    for (const s of skillList) {
      if (s && !s.isDivider && s.name) {
        byUpper.set(s.name.toUpperCase(), s);
      }
    }
    return queuedNames.map((upperName) => {
      const found =
        byUpper.get(upperName) ||
        cMet?.[upperName] ||
        ({ name: upperName } as SkillData);
      const lvl = Math.round(getSkillRating(found));
      const isCleared = Boolean(clearedSet?.has(upperName));
      const distKm =
        userLocation &&
        Array.isArray(found.parsedCoords) &&
        found.parsedCoords.length === 2
          ? computeDistanceKm(userLocation, found.parsedCoords)
          : null;
      const rawLen = found.length ? parseFloat(String(found.length)) : NaN;
      const lengthMeters =
        Number.isFinite(rawLen) && rawLen > 0 ? Math.round(rawLen) : 0;

      return {
        upperName,
        challenge: found,
        lvl,
        isCleared,
        distKm,
        lengthMeters,
      };
    });
  }, [queuedNames, skillList, cMet, clearedSet, userLocation]);

  const summary = useMemo(() => {
    const totalMeters = queuedItems.reduce((acc, it) => acc + it.lengthMeters, 0);
    const ratedItems = queuedItems.filter((it) => it.lvl > 0);
    const totalCircuitPts = ratedItems.reduce((acc, it) => acc + it.lvl, 0);
    const avgCircuitLvl =
      ratedItems.length > 0 ? Math.round(totalCircuitPts / ratedItems.length) : 0;
    const unsentLvls = queuedItems
      .filter((it) => !it.isCleared && it.lvl > 0)
      .map((it) => it.lvl);
    const clearedCount = queuedItems.filter((it) => it.isCleared).length;

    if (!pinnedPlayer || !pinnedScores) {
      return {
        totalMeters,
        totalCircuitPts,
        avgCircuitLvl,
        clearedCount,
        simulation: null,
        currentRank: null as number | "UR" | null,
        projectedRank: null as number | "UR" | null,
      };
    }

    const sim = simulateMultiSendRating(pinnedScores, unsentLvls);
    const currentRank: number | "UR" =
      typeof pinnedPlayer.currentRank === "number" ? pinnedPlayer.currentRank : "UR";

    let projectedRank: number | "UR" = sim.isQualifiedAfter ? 1 : "UR";
    if (sim.isQualifiedAfter && divisionLeaderboard && divisionLeaderboard.length > 0) {
      const projectedPts = Number(pinnedPlayer.pts || 0) + sim.addedPointsTotal;
      const projectedSends = Number(pinnedPlayer.sends || 0) + unsentLvls.length;
      let betterCount = 0;
      for (const rival of divisionLeaderboard) {
        if (!rival || rival.isDivider) continue;
        if (matchesPlayerIdentity(rival, pinnedPlayer.pKey || pinnedPlayer.name)) continue;
        if ((rival.challenges || 0) < QUALIFICATION_CHALLENGES_REQUIRED) continue;
        const rRating = Number(rival.rating || 0);
        const rPts = Number(rival.pts || 0);
        const rSends = Number(rival.sends || 0);
        if (rRating - sim.projectedRating > 1e-6) {
          betterCount++;
        } else if (Math.abs(rRating - sim.projectedRating) <= 1e-6) {
          if (rPts - projectedPts > 1e-6) {
            betterCount++;
          } else if (Math.abs(rPts - projectedPts) <= 1e-6 && rSends > projectedSends) {
            betterCount++;
          }
        }
      }
      projectedRank = betterCount + 1;
    }

    return {
      totalMeters,
      totalCircuitPts,
      avgCircuitLvl,
      clearedCount,
      simulation: sim,
      currentRank,
      projectedRank,
    };
  }, [queuedItems, pinnedPlayer, pinnedScores, divisionLeaderboard]);

  const routeMeta = useMemo(() => {
    const coordsList = queuedItems.map((it) => it.challenge.parsedCoords);
    const coordinatedCount = coordsList.filter(isValidCoordPair).length;
    const circuitKm = computeCircuitDistanceKm(userLocation, coordsList);
    const walkingUrl = buildMultiStopWalkingUrl(userLocation, coordsList);
    return {
      coordinatedCount,
      circuitKm,
      walkingUrl,
    };
  }, [queuedItems, userLocation]);

  const sim = summary.simulation;
  const hasPositiveDelta = Boolean(sim && sim.ratingDelta > 0.004);
  const rankImproved =
    summary.projectedRank !== null &&
    summary.projectedRank !== "UR" &&
    (summary.currentRank === "UR" ||
      (typeof summary.currentRank === "number" &&
        summary.projectedRank < summary.currentRank));

  const displayTitle = circuitTitle.trim()
    ? circuitTitle.trim().toUpperCase()
    : "SESSION CIRCUIT";

  return {
    queuedItems,
    circuitTitle,
    circuitOnlyFilter,
    circuitElevation,
    userLocation,
    summary,
    routeMeta,
    sim,
    hasPositiveDelta,
    rankImproved,
    displayTitle,
  };
}

function useShareCircuitClipboard(
  queuedItems: Array<{ upperName: string }>,
  circuitTitle: string,
) {
  const [copiedShareUrl, setCopiedShareUrl] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyShareUrl = async () => {
    if (typeof window === "undefined" || queuedItems.length === 0) return;
    const url = buildShareableCircuitUrl(
      window.location.origin,
      queuedItems.map((it) => it.upperName),
      circuitTitle,
    );
    if (!url) return;
    const ok = await copyTextWithFallback(url);
    if (ok) {
      setCopiedShareUrl(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedShareUrl(false);
        copyTimerRef.current = null;
      }, 2200);
    }
  };

  return { copiedShareUrl, handleCopyShareUrl };
}

/**
 * Slim, non-collapsing 1-card summary bar shown on the Map Challenge list.
 * Tapping the row opens the full-height SessionCircuitDrawer; tapping SHARE
 * copies the shareable `/challenges?circuit=...&title=...` URL in 1 tap.
 */
export const SessionQueuePanel = React.memo(
  ({
    theme,
    cMet,
    skillList,
    clearedSet,
    pinnedPlayer,
    pinnedScores,
    divisionLeaderboard,
    onOpenDrawer,
  }: SessionQueuePanelProps) => {
    const isDark = theme === "dark";
    const showCapToast = useQueueCapToast();
    const {
      queuedItems,
      circuitTitle,
      circuitOnlyFilter,
      circuitElevation,
      summary,
      routeMeta,
      sim,
      hasPositiveDelta,
      rankImproved,
      displayTitle,
    } = useResolvedCircuitData({
      cMet,
      skillList,
      clearedSet,
      pinnedPlayer,
      pinnedScores,
      divisionLeaderboard,
    });
    const { copiedShareUrl, handleCopyShareUrl } = useShareCircuitClipboard(
      queuedItems,
      circuitTitle,
    );

    if (queuedItems.length === 0) return null;

    const progressPct = Math.min(
      100,
      Math.round((summary.clearedCount / queuedItems.length) * 100),
    );

    const metaParts: string[] = [
      `${queuedItems.length} ${queuedItems.length === 1 ? "STOP" : "STOPS"}`,
    ];
    if (summary.avgCircuitLvl > 0) {
      metaParts.push(`AVG LVL ${summary.avgCircuitLvl}`);
    }
    if (routeMeta.circuitKm > 0) {
      metaParts.push(`${routeMeta.circuitKm.toFixed(2)} KM`);
    }
    if (
      circuitElevation &&
      circuitElevation.sampledStops >= 2 &&
      (circuitElevation.gainMeters > 0 || circuitElevation.lossMeters > 0)
    ) {
      metaParts.push(
        `↑${Math.round(circuitElevation.gainMeters)}M ↓${Math.round(circuitElevation.lossMeters)}M`,
      );
    }
    if (summary.clearedCount > 0) {
      metaParts.push(`${summary.clearedCount}/${queuedItems.length} SENT`);
    }
    if (circuitOnlyFilter) {
      metaParts.push("MAP FILTERED");
    }

    return (
      <div
        className={cn(
          "w-full shrink-0 rounded-xl border overflow-hidden transition-colors",
          isDark
            ? "bg-zinc-900/90 border-blue-500/30 text-zinc-100"
            : "bg-blue-50/75 border-blue-500/25 text-zinc-900",
        )}
      >
        <div className="flex items-center justify-between pr-1.5">
          <button
            type="button"
            onClick={onOpenDrawer}
            aria-label={`Open circuit ${displayTitle}`}
            className="flex-1 min-w-0 min-h-[52px] pl-3 pr-2 py-2 flex items-center justify-between gap-2 text-left cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-l-xl group"
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <Bookmark size={13} className="text-blue-500 fill-blue-500 shrink-0" />
                <span className="text-xs font-display font-black uppercase tracking-wider truncate group-hover:text-blue-500 transition-colors">
                  {displayTitle}
                </span>
              </div>
              <div className="mt-0.5 text-[10px] font-mono font-bold uppercase tracking-wider opacity-70 truncate tabular-nums">
                {metaParts.join(" · ")}
              </div>
              {sim && (hasPositiveDelta || rankImproved) && (
                <div className="text-[10px] font-mono font-bold tabular-nums text-blue-500 truncate mt-0.5">
                  {hasPositiveDelta
                    ? `PROJECTED ${sim.projectedRating.toFixed(2)} (+${sim.ratingDelta.toFixed(2)})`
                    : `PROJECTED ${sim.projectedRating.toFixed(2)}`}
                  {rankImproved && summary.projectedRank !== null
                    ? ` · ${summary.currentRank === "UR" ? "UR" : `#${summary.currentRank}`} → #${summary.projectedRank}`
                    : ""}
                </div>
              )}
            </div>

            <ChevronRight
              size={16}
              className="opacity-55 group-hover:opacity-100 group-hover:translate-x-0.5 transition-all shrink-0"
            />
          </button>

          <button
            type="button"
            onClick={handleCopyShareUrl}
            aria-label={copiedShareUrl ? "Circuit link copied" : "Copy shareable circuit link"}
            title="Copy shareable Apex Skill Run circuit link"
            className={cn(
              "shrink-0 min-h-[44px] px-2.5 rounded-lg border inline-flex items-center justify-center gap-1 text-[10px] font-display font-black uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap",
              copiedShareUrl
                ? "bg-emerald-600 border-emerald-500 text-white"
                : isDark
                  ? "bg-white/[0.04] border-white/12 text-blue-400 hover:bg-white/[0.09]"
                  : "bg-white border-black/12 text-blue-700 hover:bg-black/[0.04]",
            )}
          >
            {copiedShareUrl ? (
              <>
                <Check size={12} strokeWidth={2.5} className="shrink-0" />
                <span>COPIED</span>
              </>
            ) : (
              <>
                <Link2 size={12} strokeWidth={2.5} className="shrink-0" />
                <span>SHARE</span>
              </>
            )}
          </button>
        </div>

        {summary.clearedCount > 0 && (
          <div className={cn("w-full h-1", isDark ? "bg-white/10" : "bg-black/10")}>
            <div
              className="h-full bg-emerald-500 transition-all duration-300"
              style={{ width: `${Math.max(8, progressPct)}%` }}
            />
          </div>
        )}

        {showCapToast && (
          <div
            role="status"
            className={cn(
              "px-3 py-1.5 border-t text-[11px] font-mono font-bold",
              isDark
                ? "bg-amber-500/12 border-amber-500/25 text-amber-300"
                : "bg-amber-50 border-amber-500/25 text-amber-800",
            )}
          >
            Circuit full ({MAX_SESSION_QUEUE_ITEMS}/{MAX_SESSION_QUEUE_ITEMS}) — remove a stop first
          </div>
        )}
      </div>
    );
  },
);

/**
 * Full-height dedicated Circuit Drawer replacing the Map filter stack and table
 * while active so 100% of the sidebar / bottom-sheet height belongs to the circuit.
 */
export const SessionCircuitDrawer = React.memo(
  ({
    theme,
    cMet,
    skillList,
    clearedSet,
    pinnedPlayer,
    pinnedScores,
    divisionLeaderboard,
    currentSnap = 1,
    onSelectChallenge,
    onClose,
  }: SessionCircuitDrawerProps) => {
    const isDark = theme === "dark";
    const setCircuitTitle = useSessionQueueStore((s) => s.setCircuitTitle);
    const setCircuitOnlyFilter = useSessionQueueStore((s) => s.setCircuitOnlyFilter);
    const removeChallenge = useSessionQueueStore((s) => s.removeChallenge);
    const moveChallenge = useSessionQueueStore((s) => s.moveChallenge);
    const reorderQueue = useSessionQueueStore((s) => s.reorderQueue);
    const clearQueue = useSessionQueueStore((s) => s.clearQueue);
    const openSubmitModal = useAppStore((s) => s.openSubmitModal);
    const showCapToast = useQueueCapToast();

    const {
      queuedItems,
      circuitTitle,
      circuitOnlyFilter,
      circuitElevation,
      userLocation,
      summary,
      routeMeta,
      sim,
      hasPositiveDelta,
      rankImproved,
      displayTitle,
    } = useResolvedCircuitData({
      cMet,
      skillList,
      clearedSet,
      pinnedPlayer,
      pinnedScores,
      divisionLeaderboard,
    });
    const { copiedShareUrl, handleCopyShareUrl } = useShareCircuitClipboard(
      queuedItems,
      circuitTitle,
    );

    const [isRenaming, setIsRenaming] = useState(false);
    const [draftTitle, setDraftTitle] = useState(circuitTitle);
    const [confirmClear, setConfirmClear] = useState(false);
    const [justOptimized, setJustOptimized] = useState(false);
    const clearTimerRef = useRef<number | null>(null);
    const optimizeTimerRef = useRef<number | null>(null);
    const titleInputRef = useRef<HTMLInputElement | null>(null);

    useEffect(() => {
      if (!isRenaming) {
        setDraftTitle(circuitTitle);
      }
    }, [circuitTitle, isRenaming]);

    useEffect(() => {
      if (isRenaming && titleInputRef.current) {
        titleInputRef.current.focus();
        titleInputRef.current.select();
      }
    }, [isRenaming]);

    useEffect(() => {
      return () => {
        if (clearTimerRef.current !== null) {
          window.clearTimeout(clearTimerRef.current);
        }
        if (optimizeTimerRef.current !== null) {
          window.clearTimeout(optimizeTimerRef.current);
        }
      };
    }, []);

    if (queuedItems.length === 0) return null;

    const handleStartRename = () => {
      setDraftTitle(circuitTitle);
      setIsRenaming(true);
    };

    const handleCommitRename = (e?: React.FormEvent) => {
      if (e) e.preventDefault();
      setCircuitTitle(draftTitle.trim());
      setIsRenaming(false);
    };

    const handleClearClick = () => {
      if (!confirmClear) {
        setConfirmClear(true);
        if (clearTimerRef.current !== null) {
          window.clearTimeout(clearTimerRef.current);
        }
        clearTimerRef.current = window.setTimeout(() => {
          setConfirmClear(false);
          clearTimerRef.current = null;
        }, 2800);
        return;
      }
      if (clearTimerRef.current !== null) {
        window.clearTimeout(clearTimerRef.current);
        clearTimerRef.current = null;
      }
      setConfirmClear(false);
      clearQueue();
      onClose();
    };

    const handleOptimizeRoute = () => {
      const result = optimizeNearestNeighborCircuit(
        userLocation,
        queuedItems.map((it) => ({
          key: it.upperName,
          coords: it.challenge.parsedCoords,
        })),
      );
      reorderQueue(result.orderedKeys);
      setJustOptimized(true);
      if (optimizeTimerRef.current !== null) {
        window.clearTimeout(optimizeTimerRef.current);
      }
      optimizeTimerRef.current = window.setTimeout(() => {
        setJustOptimized(false);
        optimizeTimerRef.current = null;
      }, 1600);
    };

    const handleReturnToAllChallenges = () => {
      if (circuitOnlyFilter) {
        setCircuitOnlyFilter(false);
      }
      onClose();
    };

    const summaryParts: string[] = [
      `${queuedItems.length} ${queuedItems.length === 1 ? "STOP" : "STOPS"}`,
    ];
    if (summary.avgCircuitLvl > 0) {
      summaryParts.push(`AVG LVL ${summary.avgCircuitLvl}`);
    }
    if (summary.totalCircuitPts > 0) {
      summaryParts.push(`${summary.totalCircuitPts.toFixed(2)} PTS`);
    }
    if (routeMeta.circuitKm > 0) {
      summaryParts.push(`${routeMeta.circuitKm.toFixed(2)} KM`);
    }
    if (
      circuitElevation &&
      circuitElevation.sampledStops >= 2 &&
      (circuitElevation.gainMeters > 0 || circuitElevation.lossMeters > 0)
    ) {
      summaryParts.push(
        `↑${Math.round(circuitElevation.gainMeters)}M ↓${Math.round(circuitElevation.lossMeters)}M`,
      );
    }
    summaryParts.push(`${summary.clearedCount}/${queuedItems.length} SENT`);

    return (
      <div className="flex flex-col h-full bg-transparent">
        {/* Top Back Row, Tap-to-Rename Heading & Single Unboxed Metadata Summary */}
        <div className="px-4 pt-2 pb-2.5 shrink-0 pointer-events-auto">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleReturnToAllChallenges}
              className={cn(
                "min-h-[44px] -ml-2 px-2 rounded-xl inline-flex items-center gap-1.5 text-[11px] font-display font-black uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap",
                isDark
                  ? "text-zinc-300 hover:text-white hover:bg-white/[0.06]"
                  : "text-zinc-700 hover:text-zinc-950 hover:bg-black/[0.05]",
              )}
            >
              <ArrowLeft size={15} strokeWidth={2.5} className="shrink-0" />
              <span>ALL CHALLENGES</span>
            </button>

            <button
              type="button"
              onClick={handleClearClick}
              aria-label={confirmClear ? "Confirm clear circuit" : "Clear circuit"}
              className={cn(
                "min-h-[44px] px-2.5 rounded-xl inline-flex items-center gap-1.5 text-[10px] font-display font-black uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-rose-500 whitespace-nowrap",
                confirmClear
                  ? "bg-rose-600 text-white"
                  : isDark
                    ? "text-zinc-400 hover:text-rose-400 hover:bg-rose-500/10"
                    : "text-zinc-500 hover:text-rose-600 hover:bg-rose-500/10",
              )}
            >
              <Trash2 size={13} className="shrink-0" />
              <span>{confirmClear ? "TAP TO CLEAR" : "CLEAR"}</span>
            </button>
          </div>

          {isRenaming ? (
            <form onSubmit={handleCommitRename} className="mt-1 flex items-center gap-1.5">
              <input
                ref={titleInputRef}
                type="text"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                onBlur={() => handleCommitRename()}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setDraftTitle(circuitTitle);
                    setIsRenaming(false);
                  }
                }}
                maxLength={MAX_CIRCUIT_TITLE_LENGTH}
                placeholder="Name this circuit..."
                aria-label="Circuit title"
                className={cn(
                  "flex-1 min-w-0 min-h-[44px] px-3 rounded-xl border text-[16px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                  isDark
                    ? "bg-zinc-900 border-white/15 text-zinc-100 placeholder:text-zinc-500"
                    : "bg-white border-black/15 text-zinc-900 placeholder:text-zinc-400",
                )}
              />
              <button
                type="submit"
                onMouseDown={(e) => e.preventDefault()}
                className={cn(
                  "shrink-0 min-h-[44px] px-3 rounded-xl border text-[11px] font-display font-black uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap",
                  isDark
                    ? "bg-white/10 border-white/15 text-white hover:bg-white/15"
                    : "bg-zinc-900 border-zinc-900 text-white hover:bg-zinc-800",
                )}
              >
                DONE
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={handleStartRename}
              title="Rename circuit"
              className={cn(
                "w-full min-h-[44px] -mx-1.5 px-1.5 py-1 rounded-xl flex items-center justify-between gap-2 text-left transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 group",
                isDark ? "hover:bg-white/[0.04]" : "hover:bg-black/[0.03]",
              )}
            >
              <div className="flex items-center gap-2 min-w-0">
                <Bookmark size={15} className="text-blue-500 fill-blue-500 shrink-0" />
                <h2 className="text-base sm:text-lg font-display font-black uppercase tracking-tight truncate">
                  {displayTitle}
                </h2>
              </div>
              <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold uppercase tracking-wider opacity-50 group-hover:opacity-100 shrink-0 whitespace-nowrap">
                <Pencil size={11} />
                <span>{circuitTitle.trim() ? "RENAME" : "NAME"}</span>
              </span>
            </button>
          )}

          {/* Single Unboxed Tabular Summary Line (Zero-Pill Discipline) */}
          <div className="mt-0.5 text-[11px] font-mono font-bold uppercase tracking-wider opacity-70 tabular-nums">
            {summaryParts.join(" · ")}
          </div>

          {sim && (hasPositiveDelta || rankImproved) && (
            <div className="mt-1 text-[11px] font-mono font-bold tabular-nums text-blue-500">
              {hasPositiveDelta
                ? `PROJECTED ${sim.projectedRating.toFixed(2)} (+${sim.ratingDelta.toFixed(2)})`
                : `PROJECTED ${sim.projectedRating.toFixed(2)}`}
              {rankImproved && summary.projectedRank !== null
                ? ` · ${summary.currentRank === "UR" ? "UR" : `#${summary.currentRank}`} → #${summary.projectedRank}`
                : ""}
            </div>
          )}

          {/* Single Primary 2-Button Action Row (1 Focal Electric Blue CTA + 1 Neutral Google Maps Action) */}
          <div
            className={cn(
              "mt-2.5 grid gap-2",
              routeMeta.walkingUrl ? "grid-cols-2" : "grid-cols-1",
            )}
          >
            <button
              type="button"
              onClick={handleCopyShareUrl}
              title="Copy shareable Apex Skill Run circuit link"
              className={cn(
                "min-h-[44px] px-3 rounded-xl text-[11px] font-display font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap",
                copiedShareUrl
                  ? "bg-emerald-600 text-white"
                  : "bg-blue-600 hover:bg-blue-500 text-white",
              )}
            >
              {copiedShareUrl ? (
                <>
                  <Check size={14} strokeWidth={2.5} className="shrink-0" />
                  <span>LINK COPIED</span>
                </>
              ) : (
                <>
                  <Link2 size={14} strokeWidth={2.5} className="shrink-0" />
                  <span>COPY SHARE LINK</span>
                </>
              )}
            </button>

            {routeMeta.walkingUrl && (
              <a
                href={routeMeta.walkingUrl}
                target="_blank"
                rel="noopener noreferrer"
                title="Open multi-stop walking directions in Google Maps"
                className={cn(
                  "min-h-[44px] px-3 rounded-xl border text-[11px] font-display font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap",
                  isDark
                    ? "bg-white/[0.04] border-white/12 text-zinc-100 hover:bg-white/[0.08]"
                    : "bg-zinc-100/80 border-black/12 text-zinc-900 hover:bg-zinc-200/70",
                )}
              >
                <Navigation size={13} className="text-blue-500 fill-blue-500 shrink-0" />
                <span>GOOGLE MAPS</span>
              </a>
            )}
          </div>
        </div>

        {showCapToast && (
          <div
            role="status"
            className={cn(
              "mx-4 mb-2 px-3 py-1.5 rounded-xl border text-[11px] font-mono font-bold shrink-0",
              isDark
                ? "bg-amber-500/12 border-amber-500/25 text-amber-300"
                : "bg-amber-50 border-amber-500/25 text-amber-800",
            )}
          >
            Circuit full ({MAX_SESSION_QUEUE_ITEMS}/{MAX_SESSION_QUEUE_ITEMS}) — remove a stop first
          </div>
        )}

        {/* Quiet Hairline Sub-Bar Directly Above the Stop List */}
        <div
          className={cn(
            "px-4 py-1 border-y shrink-0 pointer-events-auto flex items-center justify-between gap-1.5",
            isDark
              ? "border-white/[0.08] bg-white/[0.02]"
              : "border-black/[0.08] bg-black/[0.015]",
          )}
        >
          <span className="text-[10px] font-mono font-bold uppercase tracking-wider opacity-60 tabular-nums whitespace-nowrap">
            STOPS ({queuedItems.length}/{MAX_SESSION_QUEUE_ITEMS})
          </span>

          <div className="flex items-center gap-1 shrink-0 -my-1 sm:my-0">
            {routeMeta.coordinatedCount >= 2 && (
              <button
                type="button"
                onClick={handleOptimizeRoute}
                title="Reorder stops into shortest walking route"
                className={cn(
                  "min-h-[44px] sm:min-h-[34px] px-2 rounded-lg inline-flex items-center gap-1 text-[10px] font-mono font-bold uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap",
                  justOptimized
                    ? "text-emerald-500"
                    : isDark
                      ? "text-zinc-300 hover:text-white hover:bg-white/[0.06]"
                      : "text-zinc-700 hover:text-zinc-950 hover:bg-black/[0.05]",
                )}
              >
                {justOptimized ? (
                  <>
                    <Check size={12} strokeWidth={2.5} />
                    <span>ORDERED</span>
                  </>
                ) : (
                  <>
                    <Route size={12} className="text-blue-500" />
                    <span>SHORTEST ORDER</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              aria-pressed={circuitOnlyFilter}
              onClick={() => setCircuitOnlyFilter(!circuitOnlyFilter)}
              title="Isolate map pins to stops in this circuit"
              className={cn(
                "min-h-[44px] sm:min-h-[34px] px-2 rounded-lg border inline-flex items-center gap-1 text-[10px] font-mono font-bold uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap",
                circuitOnlyFilter
                  ? isDark
                    ? "bg-blue-500/15 border-blue-500/40 text-blue-300"
                    : "bg-blue-50 border-blue-500/40 text-blue-700"
                  : isDark
                    ? "border-transparent text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                    : "border-transparent text-zinc-600 hover:text-zinc-950 hover:bg-black/[0.05]",
              )}
            >
              <Filter size={11} />
              <span>{circuitOnlyFilter ? "MAP: CIRCUIT" : "MAP: ALL PINS"}</span>
              {circuitOnlyFilter && <Check size={11} strokeWidth={2.5} className="shrink-0" />}
            </button>
          </div>
        </div>

        {/* Full-Height Scrollable Stop List */}
        <div
          data-sheet-scrollable={currentSnap >= 0.45 ? "true" : undefined}
          style={{ touchAction: currentSnap >= 0.45 ? "pan-y" : "none" }}
          className={cn(
            "flex-1 min-h-0 overflow-y-auto overscroll-contain divide-y pb-24 md:pb-6 pointer-events-auto",
            isDark ? "divide-white/[0.06]" : "divide-black/[0.06]",
          )}
        >
          {queuedItems.map(({ upperName, challenge, lvl, isCleared, distKm }, idx) => {
            const tier = getSkillTierConfig(lvl);
            return (
              <div
                key={upperName}
                className="flex items-center justify-between gap-1 px-4 py-1.5"
              >
                <button
                  type="button"
                  onClick={() => onSelectChallenge(challenge)}
                  className="flex-1 min-w-0 min-h-[48px] flex items-center gap-2.5 text-left cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-lg"
                >
                  <span className="font-mono text-[11px] font-bold opacity-45 w-5 shrink-0 tabular-nums">
                    {idx + 1}.
                  </span>
                  <span
                    className={cn(
                      "font-mono text-xs font-black tabular-nums w-9 shrink-0",
                      lvl > 0
                        ? isDark
                          ? tier.textDarkCls
                          : tier.textLightCls
                        : "opacity-40",
                    )}
                  >
                    {lvl > 0 ? `L${lvl}` : "--"}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div
                      className={cn(
                        "text-xs sm:text-[13px] font-display font-black uppercase truncate",
                        isCleared && "line-through opacity-60",
                      )}
                    >
                      {upperName}
                    </div>
                    <div className="text-[10px] font-mono tabular-nums opacity-60 truncate">
                      {isCleared
                        ? "SENT"
                        : typeof distKm === "number"
                          ? `${distKm.toFixed(2)} KM · ${formatLocation(challenge)}`
                          : formatLocation(challenge)}
                    </div>
                  </div>
                </button>

                <div className="flex items-center gap-0.5 shrink-0">
                  {queuedItems.length > 1 && (
                    <div className="flex flex-col items-center justify-center mr-0.5">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveChallenge(upperName, -1)}
                        aria-label={`Move ${upperName} up`}
                        title="Move stop up"
                        className="w-8 h-6 rounded flex items-center justify-center opacity-65 hover:opacity-100 disabled:opacity-25 cursor-pointer disabled:cursor-default outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                      >
                        <ChevronUp size={14} />
                      </button>
                      <button
                        type="button"
                        disabled={idx === queuedItems.length - 1}
                        onClick={() => moveChallenge(upperName, 1)}
                        aria-label={`Move ${upperName} down`}
                        title="Move stop down"
                        className="w-8 h-6 rounded flex items-center justify-center opacity-65 hover:opacity-100 disabled:opacity-25 cursor-pointer disabled:cursor-default outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                      >
                        <ChevronDown size={14} />
                      </button>
                    </div>
                  )}
                  {!isCleared ? (
                    <button
                      type="button"
                      onClick={() =>
                        openSubmitModal({
                          challengeName: upperName,
                          challengeLvl: lvl > 0 ? lvl : undefined,
                          location: formatLocation(challenge),
                        })
                      }
                      aria-label={`Submit send for ${upperName}`}
                      title="Submit a send"
                      className={cn(
                        "min-w-[40px] min-h-[44px] rounded-lg flex items-center justify-center transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                        isDark
                          ? "text-blue-400 hover:bg-blue-500/15"
                          : "text-blue-700 hover:bg-blue-500/10",
                      )}
                    >
                      <Plus size={16} strokeWidth={2.5} />
                    </button>
                  ) : (
                    <span
                      className="min-w-[40px] min-h-[44px] flex items-center justify-center text-emerald-500"
                      title="Sent"
                    >
                      <Check size={16} strokeWidth={2.5} />
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => removeChallenge(upperName)}
                    aria-label={`Remove ${upperName} from circuit`}
                    title="Remove from circuit"
                    className={cn(
                      "min-w-[40px] min-h-[44px] rounded-lg flex items-center justify-center opacity-60 hover:opacity-100 transition-opacity cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                      isDark ? "hover:bg-white/10" : "hover:bg-black/5",
                    )}
                  >
                    <X size={15} />
                  </button>
                </div>
              </div>
            );
          })}

          {queuedItems.length < MAX_SESSION_QUEUE_ITEMS && (
            <div className="px-4 py-3">
              <button
                type="button"
                onClick={handleReturnToAllChallenges}
                className={cn(
                  "w-full min-h-[44px] px-3 rounded-xl border border-dashed inline-flex items-center justify-center gap-1.5 text-[11px] font-display font-black uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                  isDark
                    ? "border-white/15 text-zinc-400 hover:text-white hover:border-white/30 hover:bg-white/[0.03]"
                    : "border-black/15 text-zinc-600 hover:text-zinc-950 hover:border-black/30 hover:bg-black/[0.03]",
                )}
              >
                <Plus size={14} strokeWidth={2.5} />
                <span>ADD MORE CHALLENGES</span>
              </button>
            </div>
          )}
        </div>
      </div>
    );
  },
);
