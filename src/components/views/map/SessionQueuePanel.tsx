import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Bookmark,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardCheck,
  Compass,
  Filter,
  Link2,
  List,
  Navigation,
  Pencil,
  Play,
  Plus,
  Route,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  MAX_CIRCUIT_TITLE_LENGTH,
  MAX_SESSION_QUEUE_ITEMS,
  buildShareableCircuitUrl,
  useQueueCapToast,
  useSessionQueueStore,
} from "../../../store/useSessionQueueStore";
import { useAppStore, type VideoQueueItem } from "../../../store/useAppStore";
import { simulateMultiSendRating } from "../../inspector/ASRRatingSimulator";
import {
  buildMultiStopWalkingUrl,
  buildStreetViewPanoUrl,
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
  isSafeHttpUrl,
  matchesPlayerIdentity,
} from "../../../lib/asr-utils";
import { formatObstacleMicroSpecs } from "./map-utils";
import type { PlayerProfile, SkillData } from "../../../types";

const FIELD_DONE_STORAGE_KEY = "asr_field_done_stops_v1";

function loadFieldDoneStops(): string[] {
  try {
    const raw = localStorage.getItem(FIELD_DONE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

function saveFieldDoneStops(stops: string[]): void {
  try {
    localStorage.setItem(FIELD_DONE_STORAGE_KEY, JSON.stringify(stops.slice(0, 64)));
  } catch {
    // ignore storage errors
  }
}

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
          } else if (Math.abs(rPts - projectedPts) <= 1e-6 && rSends >= projectedSends) {
            // Existing peer's earlier completion date wins chronological tiebreaker #4 over a future simulated send.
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
      metaParts.push(`${summary.clearedCount} OF ${queuedItems.length} SENT`);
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
                {metaParts.join(" / ")}
              </div>
              {sim && (hasPositiveDelta || rankImproved) && (
                <div className="text-[10px] font-mono font-bold tabular-nums text-blue-500 truncate mt-0.5">
                  {hasPositiveDelta
                    ? `PROJECTED ${sim.projectedRating.toFixed(2)} (+${sim.ratingDelta.toFixed(2)})`
                    : `PROJECTED ${sim.projectedRating.toFixed(2)}`}
                  {rankImproved && summary.projectedRank !== null
                    ? ` / ${summary.currentRank === "UR" ? "UR" : `#${summary.currentRank}`} → #${summary.projectedRank}`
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

    const openVideo = useAppStore((s) => s.openVideo);
    const openSubmitModal = useAppStore((s) => s.openSubmitModal);
    const [isRenaming, setIsRenaming] = useState(false);
    const [draftTitle, setDraftTitle] = useState(circuitTitle);
    const [confirmClear, setConfirmClear] = useState(false);
    const [justOptimized, setJustOptimized] = useState(false);
    const [fieldMode, setFieldMode] = useState(false);
    const [fieldStopIdx, setFieldStopIdx] = useState(0);
    const [fieldDoneStops, setFieldDoneStops] = useState<string[]>(() =>
      loadFieldDoneStops(),
    );
    const clearTimerRef = useRef<number | null>(null);
    const optimizeTimerRef = useRef<number | null>(null);
    const titleInputRef = useRef<HTMLInputElement | null>(null);

    const fieldDoneSet = useMemo(() => new Set(fieldDoneStops), [fieldDoneStops]);
    const { circuitVideoQueue, queueIdxByStop } = useMemo(() => {
      const queue: VideoQueueItem[] = [];
      const byStop = new Map<string, number>();
      queuedItems.forEach((it, idx) => {
        const rawUrl = String(
          it.challenge.firstRunVideoUrl ||
            it.challenge.demoVideo ||
            it.challenge.videoUrl ||
            "",
        ).trim();
        if (!rawUrl || !isSafeHttpUrl(rawUrl)) return;
        byStop.set(it.upperName, queue.length);
        queue.push({
          url: rawUrl,
          title: `${it.upperName} — ${it.challenge.firstRunVideoUrl ? "1st Send" : "Demo"}`,
          subtitle: `STOP ${idx + 1} OF ${queuedItems.length}${it.lvl > 0 ? ` / LVL ${it.lvl}` : ""}`,
        });
      });
      return { circuitVideoQueue: queue, queueIdxByStop: byStop };
    }, [queuedItems]);
    const clampedFieldIdx = Math.min(
      Math.max(0, fieldStopIdx),
      Math.max(0, queuedItems.length - 1),
    );

    useEffect(() => {
      if (fieldStopIdx !== clampedFieldIdx) {
        setFieldStopIdx(clampedFieldIdx);
      }
    }, [fieldStopIdx, clampedFieldIdx]);

    const toggleFieldStopDone = (upperName: string, advanceNext: boolean) => {
      setFieldDoneStops((prev) => {
        const has = prev.includes(upperName);
        const next = has
          ? prev.filter((item) => item !== upperName)
          : [...prev, upperName];
        saveFieldDoneStops(next);
        if (!has && advanceNext && queuedItems.length > 1) {
          const nextDoneSet = new Set(next);
          let nextIdx = -1;
          for (let offset = 1; offset <= queuedItems.length; offset++) {
            const candidateIdx = (clampedFieldIdx + offset) % queuedItems.length;
            const cand = queuedItems[candidateIdx];
            if (cand && !cand.isCleared && !nextDoneSet.has(cand.upperName)) {
              nextIdx = candidateIdx;
              break;
            }
          }
          if (nextIdx >= 0) {
            setFieldStopIdx(nextIdx);
          } else if (clampedFieldIdx + 1 < queuedItems.length) {
            setFieldStopIdx(clampedFieldIdx + 1);
          }
        }
        return next;
      });
    };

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
    summaryParts.push(`${summary.clearedCount} OF ${queuedItems.length} SENT`);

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
            {summaryParts.join(" / ")}
          </div>

          {sim && (hasPositiveDelta || rankImproved) && (
            <div className="mt-1 text-[11px] font-mono font-bold tabular-nums text-blue-500">
              {hasPositiveDelta
                ? `PROJECTED ${sim.projectedRating.toFixed(2)} (+${sim.ratingDelta.toFixed(2)})`
                : `PROJECTED ${sim.projectedRating.toFixed(2)}`}
              {rankImproved && summary.projectedRank !== null
                ? ` / ${summary.currentRank === "UR" ? "UR" : `#${summary.currentRank}`} → #${summary.projectedRank}`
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
            "px-4 py-1.5 sm:py-1 border-y shrink-0 pointer-events-auto flex flex-wrap items-center justify-between gap-x-2 gap-y-1",
            isDark
              ? "border-white/[0.08] bg-white/[0.02]"
              : "border-black/[0.08] bg-black/[0.015]",
          )}
        >
          <span className="text-[10px] font-mono font-bold uppercase tracking-wider opacity-60 tabular-nums whitespace-nowrap">
            STOPS ({queuedItems.length}/{MAX_SESSION_QUEUE_ITEMS})
          </span>

          <div className="flex flex-wrap items-center gap-1 -my-0.5 sm:my-0">
            <button
              type="button"
              aria-pressed={fieldMode}
              onClick={() => setFieldMode((v) => !v)}
              title={
                fieldMode
                  ? "Return to full stop list"
                  : "Switch to step-by-step Field Session Checklist"
              }
              className={cn(
                "min-h-[44px] sm:min-h-[34px] px-2 rounded-lg border inline-flex items-center gap-1 text-[10px] font-mono font-bold uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap",
                fieldMode
                  ? "bg-blue-600 border-blue-500 text-white"
                  : isDark
                    ? "border-white/10 text-zinc-300 hover:text-white hover:bg-white/[0.06]"
                    : "border-black/10 text-zinc-700 hover:text-zinc-950 hover:bg-black/[0.05]",
              )}
            >
              {fieldMode ? (
                <>
                  <List size={11} strokeWidth={2.5} />
                  <span>LIST</span>
                </>
              ) : (
                <>
                  <ClipboardCheck size={11} strokeWidth={2.5} className="text-blue-500" />
                  <span>FIELD MODE</span>
                </>
              )}
            </button>

            {routeMeta.coordinatedCount >= 2 && !fieldMode && (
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

        {/* Full-Height Scrollable Stop List or Step-by-Step Field Checklist */}
        {fieldMode ? (
          (() => {
            const activeStop = queuedItems[clampedFieldIdx];
            if (!activeStop) return null;
            const { upperName, challenge, lvl, isCleared, distKm } = activeStop;
            const tier = getSkillTierConfig(lvl);
            const isMarkedDone = isCleared || fieldDoneSet.has(upperName);
            const completedCount = queuedItems.filter(
              (it) => it.isCleared || fieldDoneSet.has(it.upperName),
            ).length;
            const rawBetaVideoUrl = String(
              challenge.firstRunVideoUrl || challenge.demoVideo || challenge.videoUrl || "",
            ).trim();
            const betaVideoUrl = isSafeHttpUrl(rawBetaVideoUrl) ? rawBetaVideoUrl : "";
            const microSpecs = formatObstacleMicroSpecs(challenge);
            const stopCoords = isValidCoordPair(challenge.parsedCoords)
              ? challenge.parsedCoords
              : null;
            const directionsUrl = stopCoords
              ? buildMultiStopWalkingUrl(userLocation, [stopCoords])
              : null;
            const streetViewUrl = stopCoords ? buildStreetViewPanoUrl(stopCoords) : null;

            return (
              <div
                data-sheet-scrollable={currentSnap >= 0.45 ? "true" : undefined}
                data-asr-allow-page-zoom="true"
                style={{ touchAction: currentSnap >= 0.45 ? "pan-y" : "none" }}
                className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 pb-24 md:pb-6 pointer-events-auto flex flex-col gap-3"
              >
                {/* Stepper + Progress Dots */}
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={queuedItems.length <= 1}
                    onClick={() =>
                      setFieldStopIdx(
                        (clampedFieldIdx - 1 + queuedItems.length) % queuedItems.length,
                      )
                    }
                    aria-label="Previous stop"
                    className={cn(
                      "min-w-[44px] min-h-[44px] rounded-xl border inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-30 outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                      isDark
                        ? "border-white/10 text-zinc-200 hover:bg-white/[0.06]"
                        : "border-black/10 text-zinc-800 hover:bg-black/[0.05]",
                    )}
                  >
                    <ChevronLeft size={16} strokeWidth={2.5} />
                  </button>

                  <div className="flex flex-col items-center gap-1 min-w-0">
                    <span className="text-[10px] font-mono font-black uppercase tracking-widest text-blue-500 tabular-nums">
                      STOP {clampedFieldIdx + 1} OF {queuedItems.length} / {completedCount} OF{" "}
                      {queuedItems.length} SENT
                    </span>
                    <div className="flex items-center gap-0.5 flex-wrap justify-center">
                      {queuedItems.map((it, i) => {
                        const done = it.isCleared || fieldDoneSet.has(it.upperName);
                        const active = i === clampedFieldIdx;
                        return (
                          <button
                            key={it.upperName}
                            type="button"
                            onClick={() => setFieldStopIdx(i)}
                            aria-label={`Jump to stop ${i + 1}: ${it.upperName}`}
                            aria-current={active ? "step" : undefined}
                            className="min-w-[28px] min-h-[36px] px-1 rounded-lg inline-flex items-center justify-center cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                          >
                            <span
                              aria-hidden="true"
                              className={cn(
                                "w-2.5 h-2.5 rounded-full transition-all",
                                done
                                  ? "bg-emerald-500"
                                  : active
                                    ? "bg-blue-500 scale-125"
                                    : isDark
                                      ? "bg-white/20 hover:bg-white/40"
                                      : "bg-black/20 hover:bg-black/40",
                                active &&
                                  "ring-2 ring-blue-400/60 ring-offset-1 ring-offset-transparent",
                              )}
                            />
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={queuedItems.length <= 1}
                    onClick={() =>
                      setFieldStopIdx((clampedFieldIdx + 1) % queuedItems.length)
                    }
                    aria-label="Next stop"
                    className={cn(
                      "min-w-[44px] min-h-[44px] rounded-xl border inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-30 outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                      isDark
                        ? "border-white/10 text-zinc-200 hover:bg-white/[0.06]"
                        : "border-black/10 text-zinc-800 hover:bg-black/[0.05]",
                    )}
                  >
                    <ChevronRight size={16} strokeWidth={2.5} />
                  </button>
                </div>

                {/* Focused Stop Card */}
                <div
                  className={cn(
                    "rounded-2xl border p-4 flex flex-col gap-3",
                    isMarkedDone
                      ? isDark
                        ? "bg-emerald-500/[0.06] border-emerald-500/30"
                        : "bg-emerald-50/70 border-emerald-500/30"
                      : isDark
                        ? "bg-white/[0.03] border-white/[0.1]"
                        : "bg-zinc-50 border-black/[0.1]",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => onSelectChallenge(challenge)}
                    className="text-left group cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-lg"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={cn(
                          "font-mono text-xs font-black uppercase tracking-wider tabular-nums",
                          lvl > 0
                            ? isDark
                              ? tier.textDarkCls
                              : tier.textLightCls
                            : "opacity-50",
                        )}
                      >
                        {lvl > 0 ? `LVL ${lvl} / ${tier.label}` : "UNRATED"}
                      </span>
                      {isMarkedDone && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-mono font-black uppercase tracking-wider text-emerald-500">
                          <Check size={12} strokeWidth={2.5} />
                          <span>{isCleared ? "VERIFIED" : "DONE"}</span>
                        </span>
                      )}
                    </div>
                    <h3 className="mt-1 font-display text-lg font-black uppercase tracking-tight group-hover:text-blue-500 transition-colors">
                      {upperName}
                    </h3>
                    <div className="mt-0.5 text-[11px] font-mono tabular-nums opacity-65">
                      {typeof distKm === "number"
                        ? `${distKm.toFixed(2)} KM / ${formatLocation(challenge)}`
                        : formatLocation(challenge)}
                    </div>
                    {microSpecs && (
                      <div className="mt-1 text-[10px] font-mono uppercase tracking-wider opacity-60">
                        {microSpecs}
                      </div>
                    )}
                  </button>

                  {/* Outdoor Quick Actions */}
                  <div className="grid grid-cols-2 gap-2">
                    {betaVideoUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          const qIdx = queueIdxByStop.get(upperName);
                          openVideo(
                            betaVideoUrl,
                            `${upperName} — ${challenge.firstRunVideoUrl ? "1st Send" : "Demo"}`,
                            circuitVideoQueue.length > 1 ? circuitVideoQueue : undefined,
                            qIdx,
                          );
                        }}
                        className={cn(
                          "min-h-[44px] px-3 rounded-xl border text-[11px] font-display font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                          isDark
                            ? "border-white/12 bg-white/[0.04] hover:bg-white/[0.08] text-white"
                            : "border-black/12 bg-white hover:bg-black/[0.04] text-zinc-900",
                        )}
                      >
                        <Play size={13} className="fill-current text-blue-500 shrink-0" />
                        <span>WATCH BETA</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        openSubmitModal({
                          mode: "send",
                          challengeName: upperName,
                          challengeLvl: lvl > 0 ? lvl : undefined,
                        })
                      }
                      className={cn(
                        "min-h-[44px] px-3 rounded-xl border text-[11px] font-display font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                        isDark
                          ? "border-blue-500/35 bg-blue-500/12 hover:bg-blue-500/20 text-blue-300"
                          : "border-blue-500/35 bg-blue-50 hover:bg-blue-100 text-blue-700",
                        !betaVideoUrl && "col-span-2",
                      )}
                    >
                      <Upload size={13} strokeWidth={2.5} className="shrink-0" />
                      <span>LOG SEND</span>
                    </button>

                    {directionsUrl && (
                      <a
                        href={directionsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={cn(
                          "min-h-[44px] px-3 rounded-xl border text-[11px] font-display font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                          isDark
                            ? "border-white/12 bg-white/[0.04] hover:bg-white/[0.08] text-zinc-200"
                            : "border-black/12 bg-white hover:bg-black/[0.04] text-zinc-800",
                          !streetViewUrl && "col-span-2",
                        )}
                      >
                        <Navigation size={13} className="text-blue-500 shrink-0" />
                        <span>MAP</span>
                        <ArrowUpRight size={12} className="opacity-60 shrink-0" />
                      </a>
                    )}

                    {streetViewUrl && (
                      <a
                        href={streetViewUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={cn(
                          "min-h-[44px] px-3 rounded-xl border text-[11px] font-display font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                          isDark
                            ? "border-white/12 bg-white/[0.04] hover:bg-white/[0.08] text-zinc-200"
                            : "border-black/12 bg-white hover:bg-black/[0.04] text-zinc-800",
                        )}
                      >
                        <Compass size={13} className="text-blue-500 shrink-0" />
                        <span>360°</span>
                        <ArrowUpRight size={12} className="opacity-60 shrink-0" />
                      </a>
                    )}
                  </div>

                  {/* Primary Field Progression Button */}
                  {isCleared ? (
                    queuedItems.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setFieldStopIdx((clampedFieldIdx + 1) % queuedItems.length)
                        }
                        className="w-full min-h-[48px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-display text-xs font-black uppercase tracking-wider inline-flex items-center justify-center gap-2 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                      >
                        <Check size={15} strokeWidth={2.5} />
                        <span>ALREADY SENT / NEXT STOP</span>
                      </button>
                    )
                  ) : (
                    <button
                      type="button"
                      onClick={() => toggleFieldStopDone(upperName, true)}
                      className={cn(
                        "w-full min-h-[48px] px-4 rounded-xl font-display text-xs font-black uppercase tracking-wider inline-flex items-center justify-center gap-2 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                        fieldDoneSet.has(upperName)
                          ? isDark
                            ? "bg-white/[0.08] hover:bg-white/[0.14] text-zinc-200"
                            : "bg-black/[0.08] hover:bg-black/[0.12] text-zinc-800"
                          : "bg-blue-600 hover:bg-blue-500 text-white shadow-sm",
                      )}
                    >
                      <Check size={15} strokeWidth={2.5} />
                      <span>
                        {fieldDoneSet.has(upperName)
                          ? "UNMARK DONE"
                          : queuedItems.length > 1
                            ? "MARK SENT / NEXT STOP"
                            : "MARK SENT"}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            );
          })()
        ) : (
          <div
            data-sheet-scrollable={currentSnap >= 0.45 ? "true" : undefined}
            data-asr-allow-page-zoom="true"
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
                          ? `${distKm.toFixed(2)} KM / ${formatLocation(challenge)}`
                          : formatLocation(challenge)}
                    </div>
                  </div>
                </button>

                <div className="flex items-center gap-0.5 shrink-0">
                  {(() => {
                    const qIdx = queueIdxByStop.get(upperName);
                    const stopClip =
                      qIdx !== undefined ? circuitVideoQueue[qIdx] : undefined;
                    if (!stopClip) return null;
                    return (
                      <button
                        type="button"
                        onClick={() =>
                          openVideo(
                            stopClip.url,
                            stopClip.title,
                            circuitVideoQueue.length > 1
                              ? circuitVideoQueue
                              : undefined,
                            qIdx,
                          )
                        }
                        aria-label={`Watch ${upperName} beta`}
                        title="Watch challenge beta"
                        className={cn(
                          "min-w-[36px] min-h-[44px] rounded-lg flex items-center justify-center text-blue-500 opacity-80 hover:opacity-100 transition-opacity cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                          isDark ? "hover:bg-white/10" : "hover:bg-black/5",
                        )}
                      >
                        <Play size={13} className="fill-current" />
                      </button>
                    );
                  })()}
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
                  {isCleared && (
                    <span
                      className="min-w-[36px] min-h-[44px] flex items-center justify-center text-emerald-500"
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
        )}
      </div>
    );
  },
);
