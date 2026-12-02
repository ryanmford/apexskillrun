import React, { useRef } from "react";
import { X, CheckCircle2, ChevronRight, MapPin } from "lucide-react";
import type { SkillData } from "../../../types";
import { cn, getSkillRating, getSkillTierConfig, formatLocation } from "../../../lib/asr-utils";
import { useModalBehavior } from "../../../hooks/useModalBehavior";
import { useSwipeSheet } from "../../../hooks/useSwipeSheet";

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
    const containerRef = useRef<HTMLDivElement>(null);
    const backdropRef = useRef<HTMLDivElement>(null);
    const scrollRef = useRef<HTMLDivElement>(null);

    useModalBehavior(isOpen, onClose, containerRef);

    const { handleProps } = useSwipeSheet({
      sheetRef: containerRef,
      backdropRef,
      scrollRef,
      onClose,
      enabled: isOpen,
      mobileOnly: true,
    });

    if (!isOpen) return null;

    const first = challenges[0];
    const spotLocation = formatLocation(first);

    return (
      <div
        className="fixed inset-0 z-[125] flex items-end sm:items-center justify-center p-0 sm:p-6 pointer-events-auto"
        role="dialog"
        aria-modal="true"
        aria-label="Co-located challenges at this spot"
      >
        <div
          ref={backdropRef}
          className="absolute inset-0 bg-black/55 sm:backdrop-blur-xs asr-backdrop-in"
          onClick={onClose}
          aria-hidden="true"
        />

        <div
          ref={containerRef}
          tabIndex={-1}
          className={cn(
            "relative w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border shadow-2xl overflow-hidden flex flex-col max-h-[75dvh] outline-none asr-sheet-in pb-[env(safe-area-inset-bottom)]",
            theme === "dark"
              ? "bg-zinc-950 text-zinc-100 border-white/12"
              : "bg-white text-zinc-900 border-black/10",
          )}
        >
          {/* Header + Mobile Grab Bar */}
          <div
            {...handleProps}
            className={cn(
              "px-4 pt-2.5 sm:pt-3.5 pb-3 border-b shrink-0 touch-none sm:touch-auto",
              theme === "dark" ? "border-white/10" : "border-black/8",
            )}
          >
            <div className="sm:hidden flex justify-center pb-2">
              <div
                className={cn(
                  "w-10 h-1 rounded-full",
                  theme === "dark" ? "bg-white/20" : "bg-black/15",
                )}
              />
            </div>
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-purple-500">
                  <MapPin size={12} className="shrink-0" />
                  <span>{challenges.length} Challenges At This Spot</span>
                </div>
                <div className="text-xs font-bold opacity-65 truncate mt-0.5">
                  {spotLocation}
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close spot picker"
                className={cn(
                  "min-w-[44px] min-h-[44px] -mr-1.5 rounded-xl flex items-center justify-center transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                  theme === "dark"
                    ? "text-zinc-400 hover:text-white hover:bg-white/10"
                    : "text-zinc-500 hover:text-zinc-900 hover:bg-black/5",
                )}
              >
                <X size={18} strokeWidth={2.5} />
              </button>
            </div>
          </div>

          {/* Challenge Rows */}
          <div
            ref={scrollRef}
            className={cn(
              "flex-1 min-h-0 overflow-y-auto overscroll-contain divide-y",
              theme === "dark" ? "divide-white/[0.06]" : "divide-black/[0.06]",
            )}
          >
            {challenges.map((c) => {
              const upper = (c.name || "").toUpperCase();
              const lvl = Math.round(getSkillRating(c));
              const tier = getSkillTierConfig(lvl);
              const isCleared = Boolean(clearedSet?.has(upper));
              const delta = upgradeDeltaMap?.get(upper) || 0;
              const sends = Number(c.totalAllTimeRuns || c.totalRuns || 0);

              return (
                <button
                  key={c.name}
                  type="button"
                  onClick={() => {
                    onClose();
                    onSelect(c);
                  }}
                  className={cn(
                    "w-full min-h-[54px] px-4 py-2.5 flex items-center justify-between gap-3 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500 focus-visible:ring-inset",
                    theme === "dark"
                      ? "hover:bg-white/[0.04] active:bg-white/[0.07]"
                      : "hover:bg-black/[0.03] active:bg-black/[0.05]",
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
                          <span className="ml-2 text-purple-500 font-black opacity-100">
                            +{delta.toFixed(2)} Rating
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <ChevronRight size={16} className="opacity-40 shrink-0" />
                </button>
              );
            })}
          </div>
        </div>
      </div>
    );
  },
);
