import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Bookmark,
  Check,
  ChevronDown,
  ChevronUp,
  Filter,
  Link2,
  Navigation,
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

interface SessionQueuePanelProps {
  theme: "light" | "dark";
  cMet: Record<string, SkillData>;
  skillList: SkillData[];
  clearedSet?: Set<string>;
  pinnedPlayer?: PlayerProfile | null;
  pinnedScores?: number[];
  divisionLeaderboard?: PlayerProfile[];
  onSelectChallenge: (challenge: SkillData) => void;
}

export const SessionQueuePanel = React.memo(
  ({
    theme,
    cMet,
    skillList,
    clearedSet,
    pinnedPlayer,
    pinnedScores,
    divisionLeaderboard,
    onSelectChallenge,
  }: SessionQueuePanelProps) => {
    const queuedNames = useSessionQueueStore((s) => s.queuedNames);
    const circuitTitle = useSessionQueueStore((s) => s.circuitTitle);
    const setCircuitTitle = useSessionQueueStore((s) => s.setCircuitTitle);
    const circuitOnlyFilter = useSessionQueueStore((s) => s.circuitOnlyFilter);
    const setCircuitOnlyFilter = useSessionQueueStore((s) => s.setCircuitOnlyFilter);
    const removeChallenge = useSessionQueueStore((s) => s.removeChallenge);
    const moveChallenge = useSessionQueueStore((s) => s.moveChallenge);
    const reorderQueue = useSessionQueueStore((s) => s.reorderQueue);
    const clearQueue = useSessionQueueStore((s) => s.clearQueue);
    const showCapToast = useQueueCapToast();
    const userLocation = useAppStore((s) => s.userLocation);
    const openSubmitModal = useAppStore((s) => s.openSubmitModal);
    const [expanded, setExpanded] = useState(false);
    const [copiedShareUrl, setCopiedShareUrl] = useState(false);
    const copyTimerRef = useRef<number | null>(null);

    useEffect(() => {
      return () => {
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current);
        }
      };
    }, []);

    const isDark = theme === "dark";

    const queuedItems = useMemo(() => {
      if (queuedNames.length === 0) return [];
      const byUpper = new Map<string, SkillData>();
      for (const s of skillList) {
        if (s && !s.isDivider && s.name) {
          byUpper.set(s.name.toUpperCase(), s);
        }
      }
      return queuedNames.map((upperName) => {
        const found = byUpper.get(upperName) || cMet?.[upperName] || ({ name: upperName } as SkillData);
        const lvl = Math.round(getSkillRating(found));
        const isCleared = Boolean(clearedSet?.has(upperName));
        const distKm =
          userLocation && Array.isArray(found.parsedCoords) && found.parsedCoords.length === 2
            ? computeDistanceKm(userLocation, found.parsedCoords)
            : null;
        const rawLen = found.length ? parseFloat(String(found.length)) : NaN;
        const lengthMeters = Number.isFinite(rawLen) && rawLen > 0 ? Math.round(rawLen) : 0;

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

    const handleOptimizeRoute = () => {
      const result = optimizeNearestNeighborCircuit(
        userLocation,
        queuedItems.map((it) => ({
          key: it.upperName,
          coords: it.challenge.parsedCoords,
        })),
      );
      reorderQueue(result.orderedKeys);
    };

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

    if (queuedItems.length === 0) return null;

    const sim = summary.simulation;
    const hasPositiveDelta = Boolean(sim && sim.ratingDelta > 0.004);
    const rankImproved =
      summary.projectedRank !== null &&
      summary.projectedRank !== "UR" &&
      (summary.currentRank === "UR" ||
        (typeof summary.currentRank === "number" && summary.projectedRank < summary.currentRank));
    const displayTitle = circuitTitle.trim()
      ? circuitTitle.trim().toUpperCase()
      : "SESSION CIRCUIT";
    const progressPct = Math.min(
      100,
      Math.round((summary.clearedCount / queuedItems.length) * 100),
    );

    return (
      <div
        className={cn(
          "w-full rounded-xl border overflow-hidden transition-colors",
          isDark
            ? "bg-zinc-900/90 border-blue-500/30 text-zinc-100"
            : "bg-blue-50/70 border-blue-500/25 text-zinc-900",
        )}
      >
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          className="w-full min-h-[44px] px-3 py-2 flex items-center justify-between gap-2 text-left cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          <div className="flex items-center gap-2 min-w-0">
            <Bookmark size={13} className="text-blue-500 fill-blue-500 shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-display font-black uppercase tracking-wider truncate">
                <span className="truncate">{displayTitle}</span>
                <span className="font-mono text-[10px] opacity-75 shrink-0">
                  ({queuedItems.length})
                </span>
                {summary.avgCircuitLvl > 0 && (
                  <span className="font-mono text-[10px] opacity-75 shrink-0">
                    · AVG LVL {summary.avgCircuitLvl}
                  </span>
                )}
                {summary.clearedCount > 0 && (
                  <span className="font-mono text-[10px] text-emerald-500 shrink-0">
                    · {summary.clearedCount}/{queuedItems.length} SENT
                  </span>
                )}
                {routeMeta.circuitKm > 0 && (
                  <span className="font-mono text-[10px] opacity-75 shrink-0">
                    · {routeMeta.circuitKm.toFixed(2)} KM
                  </span>
                )}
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
          </div>

          <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold uppercase opacity-70 shrink-0">
            {circuitOnlyFilter && (
              <span className="px-1.5 py-0.5 rounded bg-blue-600 text-white text-[9px] font-display font-black">
                FOCUSED
              </span>
            )}
            {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </span>
        </button>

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

        {expanded && (
          <div
            className={cn(
              "border-t divide-y",
              isDark ? "border-white/10 divide-white/[0.06]" : "border-black/10 divide-black/[0.06]",
            )}
          >
            {/* Circuit Title + CIRCUIT ONLY Map Focus Toggle + Stats */}
            <div className="px-2.5 py-2 space-y-2">
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={circuitTitle}
                  onChange={(e) => setCircuitTitle(e.target.value)}
                  maxLength={MAX_CIRCUIT_TITLE_LENGTH}
                  placeholder="Name this circuit..."
                  aria-label="Circuit title"
                  className={cn(
                    "flex-1 min-w-0 min-h-[44px] px-2.5 rounded-lg border text-[16px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                    isDark
                      ? "bg-zinc-950/80 border-white/12 text-zinc-100 placeholder:text-zinc-500"
                      : "bg-white border-black/12 text-zinc-900 placeholder:text-zinc-400",
                  )}
                />
                <button
                  type="button"
                  aria-pressed={circuitOnlyFilter}
                  onClick={() => setCircuitOnlyFilter(!circuitOnlyFilter)}
                  title="Isolate map and challenge list to stops in this circuit"
                  className={cn(
                    "shrink-0 min-h-[44px] px-2.5 rounded-lg border text-[10px] font-display font-black uppercase tracking-wider inline-flex items-center gap-1 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                    circuitOnlyFilter
                      ? "bg-blue-600 border-blue-500 text-white"
                      : isDark
                        ? "bg-white/[0.04] border-white/12 text-zinc-200 hover:bg-white/[0.08]"
                        : "bg-white border-black/12 text-zinc-800 hover:bg-black/[0.04]",
                  )}
                >
                  <Filter size={11} />
                  <span>CIRCUIT ONLY</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[10px] font-mono font-bold uppercase opacity-75 px-0.5 tabular-nums">
                <span>
                  {queuedItems.length} {queuedItems.length === 1 ? "STOP" : "STOPS"}
                  {summary.avgCircuitLvl > 0 ? ` · AVG LVL ${summary.avgCircuitLvl}` : ""}
                  {summary.totalCircuitPts > 0 ? ` · ${summary.totalCircuitPts.toFixed(2)} PTS` : ""}
                </span>
                <span>
                  {summary.clearedCount}/{queuedItems.length} SENT
                  {summary.totalMeters > 0 ? ` · ${summary.totalMeters}m` : ""}
                </span>
              </div>
            </div>

            {(routeMeta.coordinatedCount >= 2 || routeMeta.walkingUrl) && (
              <div className="px-2.5 py-2 flex flex-wrap items-center gap-1.5">
                {routeMeta.coordinatedCount >= 2 && (
                  <button
                    type="button"
                    onClick={handleOptimizeRoute}
                    className={cn(
                      "flex-1 min-h-[44px] px-3 rounded-xl border text-[10px] font-display font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                      isDark
                        ? "bg-white/[0.04] border-white/12 text-zinc-100 hover:bg-white/[0.08]"
                        : "bg-white border-black/12 text-zinc-900 hover:bg-black/[0.04]",
                    )}
                  >
                    <Route size={13} className="text-blue-500 shrink-0" />
                    <span>OPTIMIZE ROUTE</span>
                  </button>
                )}
                {routeMeta.walkingUrl && (
                  <a
                    href={routeMeta.walkingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 min-h-[44px] px-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-[10px] font-display font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                  >
                    <Navigation size={12} className="fill-current shrink-0" />
                    <span>WALKING ROUTE</span>
                  </a>
                )}
              </div>
            )}

            <div
              className={cn(
                "divide-y max-h-[240px] overflow-y-auto overscroll-contain",
                isDark ? "divide-white/[0.06]" : "divide-black/[0.06]",
              )}
            >
              {queuedItems.map(({ upperName, challenge, lvl, isCleared, distKm }, idx) => {
                const tier = getSkillTierConfig(lvl);
                return (
                  <div
                    key={upperName}
                    className="flex items-center justify-between gap-1 px-2.5 py-1"
                  >
                    <button
                      type="button"
                      onClick={() => onSelectChallenge(challenge)}
                      className="flex-1 min-w-0 min-h-[44px] flex items-center gap-2 text-left cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-lg"
                    >
                      <span className="font-mono text-[10px] font-bold opacity-45 w-4 shrink-0 tabular-nums">
                        {idx + 1}.
                      </span>
                      <span
                        className={cn(
                          "font-mono text-[11px] font-black tabular-nums w-9 shrink-0",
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
                            "text-xs font-display font-black uppercase truncate",
                            isCleared && "line-through opacity-60",
                          )}
                        >
                          {upperName}
                        </div>
                        <div className="text-[10px] font-mono tabular-nums opacity-60 truncate">
                          {isCleared
                            ? "SENT"
                            : typeof distKm === "number"
                              ? `${distKm.toFixed(2)} KM`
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
                            className="w-7 h-5 rounded flex items-center justify-center opacity-65 hover:opacity-100 disabled:opacity-25 cursor-pointer disabled:cursor-default outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                          >
                            <ChevronUp size={13} />
                          </button>
                          <button
                            type="button"
                            disabled={idx === queuedItems.length - 1}
                            onClick={() => moveChallenge(upperName, 1)}
                            aria-label={`Move ${upperName} down`}
                            title="Move stop down"
                            className="w-7 h-5 rounded flex items-center justify-center opacity-65 hover:opacity-100 disabled:opacity-25 cursor-pointer disabled:cursor-default outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                          >
                            <ChevronDown size={13} />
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
                              ? "text-blue-300 hover:bg-blue-500/20"
                              : "text-blue-700 hover:bg-blue-500/15",
                          )}
                        >
                          <Plus size={15} strokeWidth={2.6} />
                        </button>
                      ) : (
                        <span
                          className="min-w-[40px] min-h-[44px] flex items-center justify-center text-emerald-500"
                          title="Cleared"
                        >
                          <Check size={15} strokeWidth={2.8} />
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => removeChallenge(upperName)}
                        aria-label={`Remove ${upperName} from circuit`}
                        title="Remove from circuit"
                        className={cn(
                          "min-w-[40px] min-h-[44px] rounded-lg flex items-center justify-center opacity-65 hover:opacity-100 transition-opacity cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                          isDark ? "hover:bg-white/10" : "hover:bg-black/5",
                        )}
                      >
                        <X size={15} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="px-2.5 py-1 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleCopyShareUrl}
                className={cn(
                  "min-h-[44px] px-2.5 inline-flex items-center gap-1.5 text-[10px] font-mono font-black uppercase tracking-wider rounded-lg transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                  copiedShareUrl
                    ? "text-emerald-500"
                    : isDark
                      ? "text-blue-300 hover:bg-white/5"
                      : "text-blue-700 hover:bg-black/5",
                )}
              >
                {copiedShareUrl ? (
                  <Check size={12} className="text-emerald-500" />
                ) : (
                  <Link2 size={12} />
                )}
                <span>{copiedShareUrl ? "CIRCUIT LINK COPIED" : "SHARE CIRCUIT"}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  clearQueue();
                  setExpanded(false);
                }}
                className="min-h-[44px] px-2.5 inline-flex items-center gap-1 text-[10px] font-mono font-black uppercase tracking-wider text-rose-500 hover:opacity-80 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-rose-500 rounded-lg"
              >
                <Trash2 size={12} />
                <span>CLEAR</span>
              </button>
            </div>
          </div>
        )}
      </div>
    );
  },
);
