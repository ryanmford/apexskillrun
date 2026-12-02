import React from "react";
import { cn, normalizeName, getSetterLevel } from "../../lib/asr-utils";
import { FallbackAvatar } from "../common/FallbackAvatar";
import type { ASRDataContext } from "../../types";

interface SetterDisplayProps {
  text?: string | string[] | null;
  dataContext: ASRDataContext;
  onSetterClick?: (type: string, data: Record<string, unknown>) => void;
  theme: "light" | "dark";
  isLead?: boolean;
}

export const SetterDisplay = React.memo(
  ({ text, dataContext, onSetterClick, theme }: SetterDisplayProps) => {
    if (!text) return null;
    const rawNames = Array.isArray(text)
      ? text.flatMap((entry) => String(entry || "").split(",")).map((s) => s.trim()).filter(Boolean)
      : String(text)
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);

    if (rawNames.length === 0) return null;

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

    const isDark = theme === "dark";

    return (
      <div
        className={cn(
          "rounded-2xl border overflow-hidden divide-y w-full",
          isDark
            ? "bg-[#050507] border-white/[0.08] divide-white/[0.06]"
            : "bg-white border-black/[0.08] divide-black/[0.06]",
        )}
      >
        {names.map((name, i) => {
          const pKey = normalizeName(name);
          const pImpact = dataContext?.setterMet?.[pKey]?.impact || 0;
          const pSets = dataContext?.setterMet?.[pKey]?.sets || 0;
          const certLevel = getSetterLevel(pImpact, pSets);
          const hasBadge = Boolean(certLevel);

          return (
            <button
              key={`${pKey}-${i}`}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSetterClick?.("setter", { name });
              }}
              className={cn(
                "group w-full min-h-[52px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-purple-500",
                isDark ? "hover:bg-white/[0.04]" : "hover:bg-black/[0.03]",
              )}
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={cn(
                    "w-8 h-8 rounded-full border overflow-hidden shrink-0 flex items-center justify-center",
                    isDark
                      ? "bg-zinc-900 border-white/[0.1]"
                      : "bg-zinc-100 border-black/[0.08]",
                  )}
                >
                  <FallbackAvatar name={name} sizeCls="w-full h-full text-xs" />
                </div>
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-display font-black text-xs sm:text-sm uppercase tracking-tight truncate theme-text-base group-hover:text-purple-500 transition-colors">
                    {name}
                  </span>
                  {hasBadge && (
                    <span className="inline-flex items-center justify-center bg-red-600 text-white rounded px-1.5 py-0.5 min-w-[20px] leading-none font-mono font-black text-[10px] shrink-0">
                      {certLevel}
                    </span>
                  )}
                </div>
              </div>
              {pSets > 0 && (
                <span className="font-mono tabular-nums text-[11px] font-bold text-zinc-500 shrink-0">
                  {pSets} {pSets === 1 ? "SET" : "SETS"}
                </span>
              )}
            </button>
          );
        })}
      </div>
    );
  },
);
