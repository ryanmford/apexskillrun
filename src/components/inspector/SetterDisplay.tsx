import React from "react";
import { cn, normalizeName, getSetterLevel } from "../../lib/asr-utils";
import { FallbackAvatar } from "../common/FallbackAvatar";
import type { ASRDataContext } from "../../types";

interface SetterDisplayProps {
  text: string;
  dataContext: ASRDataContext;
  onSetterClick?: (type: string, data: Record<string, unknown>) => void;
  theme: "light" | "dark";
  isLead?: boolean;
}

export const SetterDisplay = React.memo(
  ({ text, dataContext, onSetterClick }: SetterDisplayProps) => {
    if (!text) return null;
    const rawNames = text
      .split(",")
      .map((s: string) => s.trim())
      .filter(Boolean);

    const names = [...rawNames].sort((a, b) => {
      const aKey = normalizeName(a);
      const bKey = normalizeName(b);

      const aImpact = dataContext?.setterMet?.[aKey]?.impact || 0;
      const bImpact = dataContext?.setterMet?.[bKey]?.impact || 0;

      const aSets = dataContext?.setterMet?.[aKey]?.sets || 0;
      const bSets = dataContext?.setterMet?.[bKey]?.sets || 0;

      const aLevel = Number(getSetterLevel(aImpact, aSets) || 0);
      const bLevel = Number(getSetterLevel(bImpact, bSets) || 0);

      if (aLevel !== bLevel) return bLevel - aLevel;
      return bImpact - aImpact;
    });

    return (
      <div className="flex flex-col gap-3 mt-1 relative w-full">
        <div
          className={cn(
            "absolute left-[25px] top-4 bottom-4 w-[2px]",
            "bg-black/10 dark:bg-white/10",
          )}
        />
        {names.map((name: string, i: number) => {
          const pKey = normalizeName(name);
          const pImpact = dataContext?.setterMet?.[pKey]?.impact || 0;
          const pSets = dataContext?.setterMet?.[pKey]?.sets || 0;
          const certLevel = getSetterLevel(pImpact, pSets);
          const hasBadge = !!certLevel;

          return (
            <button
              key={`${pKey}-${i}`}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSetterClick?.("setter", { name });
              }}
              className={cn(
                "group flex flex-col relative pl-[52px] pr-5 py-3.5 rounded-[1.25rem] transition-all text-left w-full outline-none hover:scale-[1.02] active:scale-95 focus-visible:ring-2 focus-visible:ring-purple-500 focus-visible:ring-offset-2",
                "theme-focus theme-card border",
              )}
            >
              <div
                className={cn(
                  "absolute left-[8px] top-1/2 -translate-y-1/2 w-[34px] h-[34px] rounded-full border-[3px] flex items-center justify-center transition-colors overflow-hidden",
                  "bg-zinc-100 border-white group-hover:border-zinc-50 dark:bg-zinc-900 dark:border-zinc-900 dark:group-hover:border-zinc-800",
                  "theme-text-base",
                )}
              >
                <FallbackAvatar name={name} sizeCls="w-full h-full text-sm" />
              </div>
              <div className="flex justify-between items-center w-full min-w-0 gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={cn(
                      "font-black text-sm uppercase tracking-tight truncate",
                      "theme-text-base group-hover:text-purple-500",
                    )}
                  >
                    {name}
                  </span>
                  {hasBadge && (
                    <span className="inline-flex items-center justify-center bg-red-600 text-white rounded-[4px] px-1.5 py-[1px] min-w-[20px] shadow-[0_0_8px_rgba(220,38,38,0.3)] leading-none border border-red-500/50 font-black text-[10px]">
                      {certLevel}
                    </span>
                  )}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    );
  },
);
