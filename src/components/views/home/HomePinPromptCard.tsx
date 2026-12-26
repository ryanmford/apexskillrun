import React, { useMemo, useState } from "react";
import { ArrowRight, Pin, Plus, Search, X } from "lucide-react";
import { useAppStore } from "../../../store/useAppStore";
import { useDataStore } from "../../../store/useDataStore";
import {
  QUALIFICATION_CHALLENGES_REQUIRED,
  cn,
  getCombinedFlags,
  normalizeForSearch,
} from "../../../lib/asr-utils";
import type { PlayerProfile } from "../../../types";

const HIDE_PIN_PROMPT_STORAGE_KEY = "asr_hide_pin_prompt_v1";
const HOME_COLLAPSE_PIN_PROMPT_KEY = "asr_collapse_home_pin_prompt_v1";

function readInitialDismissed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(HIDE_PIN_PROMPT_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function readInitialHomeCollapsed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(HOME_COLLAPSE_PIN_PROMPT_KEY) === "1";
  } catch {
    return false;
  }
}

export const HomePinPromptCard = React.memo(
  ({
    theme,
    compact = false,
  }: {
    theme: "light" | "dark";
    compact?: boolean;
  }) => {
    const isDark = theme === "dark";
    const setPinnedPlayerKey = useAppStore((s) => s.setPinnedPlayerKey);
    const openSubmitModal = useAppStore((s) => s.openSubmitModal);
    const playerList_M_AT = useDataStore((s) => s.playerList_M_AT);
    const playerList_F_AT = useDataStore((s) => s.playerList_F_AT);
    const kpiStats = useDataStore((s) => s.kpiStats);
    const isLoading = useDataStore((s) => s.isLoading);

    const [dismissed, setDismissed] = useState<boolean>(readInitialDismissed);
    const [homeCollapsed, setHomeCollapsed] = useState<boolean>(readInitialHomeCollapsed);
    const [query, setQuery] = useState("");
    const homeInputRef = React.useRef<HTMLInputElement | null>(null);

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
      out.sort(
        (a, b) =>
          Number(b.rating || 0) - Number(a.rating || 0) ||
          Number(b.pts || 0) - Number(a.pts || 0),
      );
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

    // Full dismissal applies only to compact mode (Rankings); Home Slot-1 collapses into a 1-line restore strip
    if ((compact && dismissed) || (isLoading && allPlayers.length === 0)) {
      return null;
    }

    const handleDismiss = () => {
      setDismissed(true);
      try {
        window.localStorage.setItem(HIDE_PIN_PROMPT_STORAGE_KEY, "1");
      } catch {
        // ignore storage restrictions
      }
    };

    const handleToggleHomeCollapse = (nextCollapsed: boolean) => {
      setHomeCollapsed(nextCollapsed);
      try {
        if (nextCollapsed) {
          window.localStorage.setItem(HOME_COLLAPSE_PIN_PROMPT_KEY, "1");
        } else {
          window.localStorage.removeItem(HOME_COLLAPSE_PIN_PROMPT_KEY);
        }
      } catch {
        // ignore storage restrictions
      }
      if (!nextCollapsed) {
        window.requestAnimationFrame(() => {
          homeInputRef.current?.focus();
        });
      }
    };

    const topPlayer =
      allPlayers.find(
        (p) =>
          p.currentRank !== "UR" &&
          Number(p.challenges ?? p.sends ?? 0) >= QUALIFICATION_CHALLENGES_REQUIRED,
      ) ||
      allPlayers[0] ||
      null;
    const totalPlayersCount = Number(
      kpiStats?.players || kpiStats?.totalAthletes || allPlayers.length || 0,
    );

    const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter" && matchedPlayers.length > 0) {
        e.preventDefault();
        const first = matchedPlayers[0];
        const key = String(first.pKey || first.name || "");
        if (key) {
          setPinnedPlayerKey(key, first.gender === "F" ? "F" : "M");
          setQuery("");
        }
      }
    };

    const renderMatches = () => {
      if (query.trim().length === 0) return null;
      return (
        <div
          className={cn(
            "mt-2 rounded-xl border divide-y overflow-hidden",
            isDark
              ? "bg-zinc-900/80 border-white/[0.08] divide-white/[0.06]"
              : "bg-zinc-50/90 border-black/[0.08] divide-black/[0.06]",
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
                  onClick={() => {
                    setPinnedPlayerKey(key, p.gender === "F" ? "F" : "M");
                    setQuery("");
                  }}
                  className={cn(
                    "w-full min-h-[44px] px-3 py-2 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500",
                    isDark
                      ? "hover:bg-blue-500/15 text-zinc-100"
                      : "hover:bg-blue-500/10 text-zinc-900",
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
                    <span className="px-2 py-1 rounded-md bg-blue-600 text-white text-[10px] font-display font-black uppercase tracking-wider inline-flex items-center gap-1">
                      <Pin size={10} className="fill-current" />
                      <span>PIN</span>
                    </span>
                  </div>
                </button>
              );
            })
          ) : isLoading ? (
            <div className="px-3 py-2.5 text-xs opacity-65">
              Searching player directory...
            </div>
          ) : (
            <div className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="opacity-75">
                No record for &ldquo;{query.trim()}&rdquo; yet — submit your 1st send to claim your profile.
              </span>
              <div className="flex items-center gap-2 shrink-0">
                {topPlayer && (
                  <button
                    type="button"
                    onClick={() => {
                      const key = String(topPlayer.pKey || topPlayer.name || "");
                      if (key) {
                        setPinnedPlayerKey(
                          key,
                          topPlayer.gender === "F" ? "F" : "M",
                        );
                        setQuery("");
                      }
                    }}
                    className={cn(
                      "min-h-[44px] sm:min-h-[34px] px-2.5 rounded-lg border text-[10px] font-display font-black uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                      isDark
                        ? "border-white/10 bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08]"
                        : "border-black/10 bg-white text-zinc-800 hover:bg-zinc-100",
                    )}
                  >
                    PIN #1 PLAYER
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openSubmitModal({ mode: "send" })}
                  className={cn(
                    "min-h-[44px] sm:min-h-[34px] px-2.5 rounded-lg text-[10px] font-display font-black uppercase tracking-wider hover:underline inline-flex items-center gap-1 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                    isDark ? "text-blue-400" : "text-blue-700",
                  )}
                >
                  <span>SUBMIT 1ST SEND</span>
                  <ArrowRight size={11} strokeWidth={2.5} className="shrink-0" />
                </button>
              </div>
            </div>
          )}
        </div>
      );
    };

    if (compact) {
      return (
        <div
          aria-label="Pin your profile"
          className={cn(
            "w-full rounded-xl border p-2.5 transition-colors",
            isDark
              ? "bg-zinc-950/70 border-white/[0.08]"
              : "bg-white border-black/[0.08]",
          )}
        >
          <div className="flex items-center gap-2">
            <div
              className={cn(
                "flex-1 min-h-[44px] sm:min-h-[38px] px-2.5 rounded-lg border flex items-center gap-2 transition-colors focus-within:border-blue-500",
                isDark
                  ? "bg-white/[0.03] border-white/[0.08]"
                  : "bg-zinc-50 border-black/[0.08]",
              )}
            >
              <Pin size={13} className="text-blue-500 shrink-0" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleInputKeyDown}
                placeholder="pin your player name for rank jump & upgrade radar..."
                aria-label="Search your player name to pin"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                className={cn(
                  "flex-1 min-w-0 bg-transparent outline-none text-[16px] font-medium placeholder:opacity-50",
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
                  <X size={13} />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={handleDismiss}
              aria-label="Dismiss pin player prompt"
              title="Dismiss"
              className={cn(
                "min-w-[44px] min-h-[44px] sm:min-w-[38px] sm:min-h-[38px] rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                isDark
                  ? "text-zinc-500 hover:text-white hover:bg-white/10"
                  : "text-zinc-400 hover:text-zinc-900 hover:bg-black/5",
              )}
            >
              <X size={14} strokeWidth={2.5} />
            </button>
          </div>
          {renderMatches()}
        </div>
      );
    }

    if (homeCollapsed) {
      return (
        <section
          aria-label="Pin your profile"
          className="w-full max-w-4xl mx-auto mt-3 mb-2 px-2"
        >
          <div
            className={cn(
              "rounded-2xl border px-3 py-1.5 flex items-center justify-between gap-2 transition-colors",
              isDark
                ? "bg-zinc-950/70 border-white/[0.08]"
                : "bg-white border-black/[0.08]",
            )}
          >
            <button
              type="button"
              onClick={() => handleToggleHomeCollapse(false)}
              className={cn(
                "min-h-[44px] px-2 -ml-1 rounded-xl inline-flex items-center gap-2 text-left transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                isDark ? "text-zinc-300 hover:text-white" : "text-zinc-700 hover:text-zinc-950",
              )}
            >
              <Pin size={13} className="text-blue-500 shrink-0" />
              <span className="text-[11px] font-display font-black uppercase tracking-wider">
                PIN YOUR PROFILE
              </span>
            </button>

            <button
              type="button"
              onClick={() => openSubmitModal({ mode: "send" })}
              className={cn(
                "min-h-[44px] px-3 rounded-xl border text-[10px] font-display font-black uppercase tracking-wider inline-flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap",
                isDark
                  ? "border-blue-500/35 bg-blue-500/12 text-blue-200 hover:bg-blue-500/20"
                  : "border-blue-500/30 bg-blue-50 text-blue-800 hover:bg-blue-100",
              )}
            >
              <Plus size={12} strokeWidth={2.5} />
              <span>SUBMIT 1ST SEND</span>
            </button>
          </div>
        </section>
      );
    }

    return (
      <section
        aria-label="Pin your profile"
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
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div
                className={cn(
                  "inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest",
                  isDark ? "text-blue-400" : "text-blue-700",
                )}
              >
                <Pin size={12} className="shrink-0" />
                <span>PIN YOUR PROFILE</span>
              </div>
              <p
                className={cn(
                  "mt-1 text-xs sm:text-sm font-medium leading-relaxed",
                  isDark ? "text-zinc-300" : "text-zinc-600",
                )}
              >
                Unlock personalized training tools, tips, and head-to-head matchups.
              </p>
            </div>

            <button
              type="button"
              onClick={() => handleToggleHomeCollapse(true)}
              aria-label="Minimize pin player card"
              title="Minimize"
              className={cn(
                "min-w-[44px] min-h-[44px] -mt-1.5 -mr-1.5 rounded-xl flex items-center justify-center shrink-0 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                isDark
                  ? "text-zinc-500 hover:text-white hover:bg-white/10"
                  : "text-zinc-400 hover:text-zinc-900 hover:bg-black/5",
              )}
            >
              <X size={15} strokeWidth={2.5} />
            </button>
          </div>

          <div className="mt-3 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <div
              className={cn(
                "flex-1 min-h-[44px] px-3 rounded-xl border flex items-center gap-2.5 transition-colors focus-within:border-blue-500",
                isDark
                  ? "bg-white/[0.03] border-white/[0.08]"
                  : "bg-zinc-50 border-black/[0.08]",
              )}
            >
              <Search size={15} className="text-blue-500 shrink-0" />
              <input
                ref={homeInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleInputKeyDown}
                placeholder={
                  totalPlayersCount > 0
                    ? `search ${totalPlayersCount.toLocaleString()} players to pin...`
                    : "search your player name to pin..."
                }
                aria-label="Search your player name to pin"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                className={cn(
                  "flex-1 min-w-0 bg-transparent outline-none text-[16px] font-medium placeholder:opacity-50",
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
              onClick={() => openSubmitModal({ mode: "send" })}
              className={cn(
                "min-h-[44px] px-3.5 rounded-xl border text-[11px] font-display font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap",
                isDark
                  ? "border-blue-500/35 bg-blue-500/12 text-blue-200 hover:bg-blue-500/20"
                  : "border-blue-500/30 bg-blue-50 text-blue-800 hover:bg-blue-100",
              )}
            >
              <Plus size={13} strokeWidth={2.5} />
              <span>SUBMIT 1ST SEND</span>
            </button>
          </div>

          {renderMatches()}
        </div>
      </section>
    );
  },
);
