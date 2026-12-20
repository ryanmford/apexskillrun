import React, { useEffect, useMemo, useRef, useState } from "react";
import { Bookmark, CheckCircle2, ChevronRight, MapPin, Navigation } from "lucide-react";
import type { SkillData } from "../../../types";
import { cn, getSkillRating, getSkillTierConfig, formatLocation } from "../../../lib/asr-utils";
import { Z_LAYER } from "../../../lib/z-layers";
import { ASRModalShell } from "../../common/ASRModalShell";
import {
  MAX_SESSION_QUEUE_ITEMS,
  useQueueCapToast,
  useSessionQueueStore,
} from "../../../store/useSessionQueueStore";

type StackSortMode = "lvl_desc" | "lvl_asc" | "unsent";

interface StackedSpotPickerProps {
  challenges: SkillData[];
  onSelect: (challenge: SkillData) => void;
  onClose: () => void;
  clearedSet?: Set<string>;
  upgradeDeltaMap?: Map<string, number>;
  theme: "light" | "dark";
}

export const StackedSpotPicker = React.memo(
  ({
    challenges,
    onSelect,
    onClose,
    clearedSet,
    upgradeDeltaMap,
    theme,
  }: StackedSpotPickerProps) => {
    const isOpen = challenges.length > 0;
    const [sortMode, setSortMode] = useState<StackSortMode>("lvl_desc");
    const [capRejectedUpper, setCapRejectedUpper] = useState<string | null>(null);
    const capTimerRef = useRef<number | null>(null);
    const queuedNames = useSessionQueueStore((s) => s.queuedNames);
    const toggleQueueChallenge = useSessionQueueStore((s) => s.toggleChallenge);
    const showCapToast = useQueueCapToast();
    const queuedSet = useMemo(() => new Set(queuedNames), [queuedNames]);

    useEffect(() => {
      if (!isOpen) {
        setSortMode("lvl_desc");
        setCapRejectedUpper(null);
        if (capTimerRef.current !== null) {
          window.clearTimeout(capTimerRef.current);
          capTimerRef.current = null;
        }
      }
    }, [isOpen]);

    useEffect(() => {
      return () => {
        if (capTimerRef.current !== null) {
          window.clearTimeout(capTimerRef.current);
        }
      };
    }, []);

    const displayedChallenges = useMemo(() => {
      if (challenges.length === 0) return [];
      const base =
        sortMode === "unsent" && clearedSet && clearedSet.size > 0
          ? challenges.filter((c) => !clearedSet.has((c.name || "").toUpperCase()))
          : challenges;
      if (sortMode === "lvl_asc") {
        return [...base].sort((a, b) => {
          const ra = getSkillRating(a) || 999;
          const rb = getSkillRating(b) || 999;
          return ra - rb;
        });
      }
      if (sortMode === "unsent") {
        return [...base].sort((a, b) => getSkillRating(b) - getSkillRating(a));
      }
      return base;
    }, [challenges, sortMode, clearedSet]);

    if (!isOpen) return null;

    const first = challenges[0];
    const spotLocation = formatLocation(first);
    const hasCleared = Boolean(clearedSet && clearedSet.size > 0);
    const showQuickSort = challenges.length >= 6;

    return (
      <ASRModalShell
        isOpen={isOpen}
        onClose={onClose}
        theme={theme}
        mobileSheet
        maxWidthClass="sm:max-w-md"
        zLayer={Z_LAYER.SPOT_PICKER}
        title="Co-located challenges at this spot"
        headerLeft={
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-blue-500">
              <MapPin size={12} className="shrink-0" />
              <span>{challenges.length} Challenges Here</span>
            </div>
            <div className="text-xs font-bold opacity-65 truncate mt-0.5">
              {spotLocation}
            </div>
          </div>
        }
      >
        {showCapToast && (
          <div
            role="status"
            className={cn(
              "px-4 py-1.5 border-b text-[11px] font-mono font-bold",
              theme === "dark"
                ? "bg-amber-500/12 border-amber-500/25 text-amber-300"
                : "bg-amber-50 border-amber-500/25 text-amber-800",
            )}
          >
            Queue full ({MAX_SESSION_QUEUE_ITEMS}/{MAX_SESSION_QUEUE_ITEMS}) — remove a stop first
          </div>
        )}

        {showQuickSort && (
          <div
            className={cn(
              "px-3 py-1.5 border-b flex items-center gap-1.5 sticky top-0 z-10",
              theme === "dark"
                ? "border-white/8 bg-[#050507]"
                : "border-black/6 bg-white",
            )}
          >
            {(
              [
                { id: "lvl_desc", label: "HARDEST" },
                { id: "lvl_asc", label: "EASIEST" },
                ...(hasCleared ? ([{ id: "unsent", label: "UNSENT" }] as const) : []),
              ] as const
            ).map((opt) => {
              const active = sortMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSortMode(opt.id)}
                  className={cn(
                    "min-h-[44px] px-3 rounded-lg font-mono text-[11px] font-black uppercase tracking-wider transition-colors cursor-pointer",
                    active
                      ? "bg-blue-600 text-white"
                      : theme === "dark"
                        ? "text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                        : "text-zinc-600 hover:text-zinc-950 hover:bg-black/[0.05]",
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        )}

        <div
          className={cn(
            "divide-y",
            theme === "dark" ? "divide-white/[0.06]" : "divide-black/[0.06]",
          )}
        >
          {displayedChallenges.length === 0 ? (
            <div className="p-6 text-center text-xs font-mono uppercase opacity-65">
              All challenges at this spot cleared!
            </div>
          ) : (
            displayedChallenges.map((c) => {
              const upper = (c.name || "").toUpperCase();
              const lvl = Math.round(getSkillRating(c));
              const tier = getSkillTierConfig(lvl);
              const isCleared = Boolean(clearedSet?.has(upper));
              const delta = upgradeDeltaMap?.get(upper) || 0;
              const sends = Number(c.totalAllTimeRuns || c.totalRuns || 0);
              const coords = c.parsedCoords;
              const directionsUrl =
                Array.isArray(coords) &&
                coords.length === 2 &&
                Number.isFinite(coords[0]) &&
                Number.isFinite(coords[1])
                  ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${coords[0]},${coords[1]}`)}&travelmode=walking`
                  : null;

              return (
                <div
                  key={c.name}
                  className={cn(
                    "w-full flex items-center transition-colors",
                    theme === "dark"
                      ? "hover:bg-white/[0.04]"
                      : "hover:bg-black/[0.03]",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onSelect(c);
                    }}
                    className={cn(
                      "flex-1 min-w-0 min-h-[54px] pl-4 pr-2 py-2.5 flex items-center justify-between gap-3 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-inset cursor-pointer",
                      theme === "dark"
                        ? "active:bg-white/[0.07]"
                        : "active:bg-black/[0.05]",
                    )}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className="w-8 h-8 rounded-lg flex items-center justify-center font-mono text-xs font-black text-white shrink-0"
                        style={{ backgroundColor: tier.pinHex }}
                      >
                        {lvl > 0 ? lvl : "--"}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-sm font-black uppercase tracking-tight truncate">
                            {c.name}
                          </span>
                          {isCleared && (
                            <CheckCircle2
                              size={14}
                              className="text-emerald-500 shrink-0"
                              aria-label="Cleared"
                            />
                          )}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums opacity-60">
                          {sends} {sends === 1 ? "send" : "sends"}
                          {delta > 0 && (
                            <span className="ml-2 text-blue-500 font-black opacity-100">
                              +{delta.toFixed(2)} Rating
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <ChevronRight size={16} className="opacity-40 shrink-0" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const wasQueued = queuedSet.has(upper);
                      const ok = toggleQueueChallenge(upper);
                      if (!wasQueued && !ok) {
                        setCapRejectedUpper(upper);
                        if (capTimerRef.current !== null) {
                          window.clearTimeout(capTimerRef.current);
                        }
                        capTimerRef.current = window.setTimeout(() => {
                          setCapRejectedUpper(null);
                          capTimerRef.current = null;
                        }, 2400);
                      } else if (capRejectedUpper === upper) {
                        setCapRejectedUpper(null);
                      }
                    }}
                    aria-pressed={queuedSet.has(upper)}
                    aria-label={
                      queuedSet.has(upper)
                        ? `Remove ${c.name} from Session Queue`
                        : capRejectedUpper === upper
                          ? `Queue full (${MAX_SESSION_QUEUE_ITEMS}/${MAX_SESSION_QUEUE_ITEMS} max)`
                          : `Add ${c.name} to Session Queue`
                    }
                    title={
                      queuedSet.has(upper)
                        ? "Remove from Session Queue"
                        : capRejectedUpper === upper
                          ? `Queue full (${MAX_SESSION_QUEUE_ITEMS}/${MAX_SESSION_QUEUE_ITEMS} max)`
                          : "Add to Session Queue"
                    }
                    className={cn(
                      "min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center shrink-0 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer",
                      queuedSet.has(upper)
                        ? "text-blue-500 bg-blue-500/15"
                        : capRejectedUpper === upper
                          ? theme === "dark"
                            ? "px-2 text-amber-300 bg-amber-500/18 border border-amber-500/35"
                            : "px-2 text-amber-800 bg-amber-500/12 border border-amber-500/30"
                          : theme === "dark"
                            ? "text-zinc-400 hover:text-blue-400 hover:bg-blue-500/15"
                            : "text-zinc-500 hover:text-blue-700 hover:bg-blue-500/10",
                    )}
                  >
                    {capRejectedUpper === upper && !queuedSet.has(upper) ? (
                      <span className="font-mono text-[10px] font-black leading-none">
                        {MAX_SESSION_QUEUE_ITEMS}/{MAX_SESSION_QUEUE_ITEMS}
                      </span>
                    ) : (
                      <Bookmark
                        size={15}
                        strokeWidth={2}
                        className={queuedSet.has(upper) ? "fill-current" : undefined}
                      />
                    )}
                  </button>
                  {directionsUrl && (
                    <a
                      href={directionsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Walking directions to ${c.name}`}
                      title="Walking directions in Google Maps"
                      className={cn(
                        "min-w-[44px] min-h-[44px] mr-1.5 rounded-xl flex items-center justify-center shrink-0 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                        theme === "dark"
                          ? "text-zinc-400 hover:text-blue-400 hover:bg-blue-500/15"
                          : "text-zinc-500 hover:text-blue-700 hover:bg-blue-500/10",
                      )}
                    >
                      <Navigation size={15} strokeWidth={2} />
                    </a>
                  )}
                </div>
              );
            })
          )}
        </div>
      </ASRModalShell>
    );
  },
);
