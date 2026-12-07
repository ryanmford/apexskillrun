import React, { useMemo, useState } from "react";
import { Pin, Plus, Search, X } from "lucide-react";
import { useAppStore } from "../../../store/useAppStore";
import { useDataStore } from "../../../store/useDataStore";
import {
  cn,
  getCombinedFlags,
  normalizeForSearch,
} from "../../../lib/asr-utils";
import type { PlayerProfile } from "../../../types";

const HIDE_PIN_PROMPT_STORAGE_KEY = "asr_hide_pin_prompt_v1";

function readInitialDismissed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(HIDE_PIN_PROMPT_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export const HomePinPromptCard = React.memo(
  ({ theme }: { theme: "light" | "dark" }) => {
    const isDark = theme === "dark";
    const setPinnedPlayerKey = useAppStore((s) => s.setPinnedPlayerKey);
    const openSubmitModal = useAppStore((s) => s.openSubmitModal);
    const playerList_M_AT = useDataStore((s) => s.playerList_M_AT);
    const playerList_F_AT = useDataStore((s) => s.playerList_F_AT);
    const isLoading = useDataStore((s) => s.isLoading);

    const [dismissed, setDismissed] = useState<boolean>(readInitialDismissed);
    const [query, setQuery] = useState("");

    const allPlayers = useMemo<PlayerProfile[]>(() => {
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

    const matchedPlayers = useMemo<PlayerProfile[]>(() => {
      const q = normalizeForSearch(query.trim());
      if (!q) return [];
      const terms = q.split(/[\s,]+/).filter(Boolean);
      return allPlayers
        .filter((p) => {
          const key =
            p.searchKey ||
            normalizeForSearch(`${p.name} ${p.location || ""} ${p.homeGym || ""}`);
          return terms.every((t) => key.includes(t));
        })
        .sort((a, b) => {
          const aNorm = normalizeForSearch(a.name || "");
          const bNorm = normalizeForSearch(b.name || "");
          const aExact = aNorm === q ? 0 : aNorm.startsWith(q) ? 1 : 2;
          const bExact = bNorm === q ? 0 : bNorm.startsWith(q) ? 1 : 2;
          if (aExact !== bExact) return aExact - bExact;
          return Number(b.rating || 0) - Number(a.rating || 0);
        })
        .slice(0, 5);
    }, [allPlayers, query]);

    if (dismissed || (isLoading && allPlayers.length === 0)) return null;

    const handleDismiss = () => {
      setDismissed(true);
      try {
        window.localStorage.setItem(HIDE_PIN_PROMPT_STORAGE_KEY, "1");
      } catch {
        // ignore storage restrictions
      }
    };

    return (
      <section
        aria-label="Pin your player record"
        className="w-full max-w-4xl mx-auto mt-3 mb-2 px-2"
      >
        <div
          className={cn(
            "relative rounded-2xl border p-4 sm:p-5 transition-colors",
            isDark
              ? "bg-zinc-950/70 border-white/[0.08]"
              : "bg-white border-black/[0.08]",
          )}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-purple-500">
                <Pin size={12} className="shrink-0" />
                <span>PIN YOUR PLAYER RECORD</span>
              </div>
              <p
                className={cn(
                  "mt-1 text-xs sm:text-sm font-medium leading-relaxed",
                  isDark ? "text-zinc-300" : "text-zinc-600",
                )}
              >
                Unlock Map Upgrade Radar, Top-10 Rating targets, and live 3-challenge rank progress.
              </p>
            </div>

            <button
              type="button"
              onClick={handleDismiss}
              aria-label="Dismiss pin player card"
              title="Dismiss"
              className={cn(
                "min-w-[44px] min-h-[44px] -mt-1.5 -mr-1.5 rounded-xl flex items-center justify-center shrink-0 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                isDark
                  ? "text-zinc-500 hover:text-white hover:bg-white/10"
                  : "text-zinc-400 hover:text-zinc-900 hover:bg-black/5",
              )}
            >
              <X size={16} strokeWidth={2.5} />
            </button>
          </div>

          <div className="mt-3 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <div
              className={cn(
                "flex-1 min-h-[44px] px-3 rounded-xl border flex items-center gap-2.5 transition-colors focus-within:border-purple-500",
                isDark
                  ? "bg-white/[0.03] border-white/[0.08]"
                  : "bg-zinc-50 border-black/[0.08]",
              )}
            >
              <Search size={15} className="text-purple-500 shrink-0" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search your player name to pin..."
                aria-label="Search your player name to pin"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                className={cn(
                  "flex-1 min-w-0 bg-transparent outline-none text-[16px] sm:text-sm font-medium placeholder:opacity-50",
                  isDark ? "text-white" : "text-zinc-900",
                )}
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="Clear name search"
                  className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center opacity-60 hover:opacity-100 cursor-pointer"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => openSubmitModal(null)}
              className={cn(
                "min-h-[44px] px-3.5 rounded-xl border text-[11px] font-display font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                isDark
                  ? "border-purple-500/35 bg-purple-500/12 text-purple-200 hover:bg-purple-500/20"
                  : "border-purple-500/30 bg-purple-50 text-purple-800 hover:bg-purple-100",
              )}
            >
              <Plus size={13} strokeWidth={2.6} />
              <span>SUBMIT 1ST SEND</span>
            </button>
          </div>

          {query.trim().length > 0 && (
            <div
              className={cn(
                "mt-2 rounded-xl border divide-y overflow-hidden",
                isDark
                  ? "bg-zinc-900/70 border-white/[0.08] divide-white/[0.06]"
                  : "bg-zinc-50/80 border-black/[0.08] divide-black/[0.06]",
              )}
            >
              {matchedPlayers.length > 0 ? (
                matchedPlayers.map((p) => {
                  const key = String(p.pKey || p.name || "");
                  const flag = getCombinedFlags(p).trim();
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setPinnedPlayerKey(key)}
                      className={cn(
                        "w-full min-h-[44px] px-3 py-2 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-purple-500",
                        isDark
                          ? "hover:bg-purple-500/15 text-zinc-100"
                          : "hover:bg-purple-500/10 text-zinc-900",
                      )}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {flag && <span className="text-sm leading-none shrink-0">{flag}</span>}
                        <span className="font-display text-xs sm:text-sm font-black uppercase truncate">
                          {p.name}
                        </span>
                      </div>
                      <div className="flex items-center gap-2.5 shrink-0">
                        <span className="font-mono tabular-nums text-[11px] opacity-65">
                          {Number(p.rating || 0).toFixed(2)} RTG · {Math.round(Number(p.challenges || 0))} CHAL
                        </span>
                        <span className="px-2 py-1 rounded-md bg-purple-600 text-white text-[10px] font-display font-black uppercase tracking-wider inline-flex items-center gap-1">
                          <Pin size={10} className="fill-current" />
                          <span>PIN</span>
                        </span>
                      </div>
                    </button>
                  );
                })
              ) : (
                <div className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs">
                  <span className="opacity-65">No player record found for "{query.trim()}".</span>
                  <button
                    type="button"
                    onClick={() => openSubmitModal(null)}
                    className="min-h-[36px] px-2.5 rounded-lg text-[10px] font-display font-black uppercase tracking-wider text-purple-500 hover:underline cursor-pointer"
                  >
                    SUBMIT YOUR 1ST SEND →
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    );
  },
);
