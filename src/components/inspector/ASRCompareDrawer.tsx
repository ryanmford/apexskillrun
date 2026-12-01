import React, { useMemo, useState, useCallback, useEffect } from "react";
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
} from "lucide-react";
import { useDataStore } from "../../store/useDataStore";
import { useAppStore } from "../../store/useAppStore";
import { fetchPlayerDetail } from "../../hooks/useASRData";
import {
  cn,
  computeRatingUpgradeMetrics,
  copyTextWithFallback,
  formatLocation,
  getCombinedFlags,
  getSkillRating,
  getSkillTierConfig,
  normalizeForSearch,
  normalizeName,
  slugify,
} from "../../lib/asr-utils";
import { PlayerProfile, ASRDataContext } from "../../types";

interface ASRCompareDrawerProps {
  basePlayer: PlayerProfile & Record<string, unknown>;
  opponentSlug: string; // "open" when picker only, or slug of opponent
  onSelectOpponent: (slug: string | null) => void;
  onEntityClick: (type: string, data: Record<string, unknown>) => void;
  dataContext: ASRDataContext;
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
    theme,
  }: ASRCompareDrawerProps) => {
    const navigate = useNavigate();
    const openSubmitModal = useAppStore((s) => s.openSubmitModal);
    const playerList_M_AT = useDataStore((s) => s.playerList_M_AT);
    const playerList_F_AT = useDataStore((s) => s.playerList_F_AT);
    const atPerfs = useDataStore((s) => s.atPerfs);
    const setterMet = useDataStore((s) => s.setterMet);
    const cMet = useDataStore((s) => s.cMet);
    const snapshotKind = useDataStore((s) => s.snapshotKind);
    const hydratedPlayers = useDataStore((s) => s.hydratedPlayers);

    const [searchQuery, setSearchQuery] = useState("");
    const [matrixTab, setMatrixTab] = useState<MatrixTab>("shared");
    const [copiedLink, setCopiedLink] = useState(false);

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

    const baseKey = basePlayer.pKey || basePlayer.name;
    const baseRecord = useMemo<PlayerProfile>(() => {
      return (
        allPlayers.find(
          (p) =>
            p.pKey === baseKey ||
            normalizeForSearch(p.name) === normalizeForSearch(basePlayer.name),
        ) || basePlayer
      );
    }, [allPlayers, baseKey, basePlayer]);

    const opponent = useMemo<PlayerProfile | null>(() => {
      if (!opponentSlug || opponentSlug === "open") return null;
      const target = opponentSlug.toLowerCase();
      return (
        allPlayers.find(
          (p) =>
            slugify(p.name) === target ||
            normalizeForSearch(p.name) === normalizeForSearch(target) ||
            String(p.pKey || "").toLowerCase() === target,
        ) || null
      );
    }, [allPlayers, opponentSlug]);

    // Ensure both compared players have hydrated performance maps in directory-snapshot mode
    useEffect(() => {
      if (snapshotKind !== "directory") return;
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
    }, [snapshotKind, baseRecord, opponent, hydratedPlayers]);

    const getPlayerChallengeMap = useCallback(
      (p: PlayerProfile): Map<string, number> => {
        const map = new Map<string, number>();
        const perfs = (atPerfs?.[p.pKey] || {}) as Record<string, { pts?: number }>;
        Object.keys(perfs).forEach((skillName) => {
          const upper = skillName.toUpperCase();
          const meta = cMet?.[upper] || dataContext?.cMet?.[upper];
          const lvl = getSkillRating(meta || { points: perfs[skillName]?.pts });
          map.set(upper, lvl);
        });
        return map;
      },
      [atPerfs, cMet, dataContext?.cMet],
    );

    const baseChallengeKeys = useMemo(() => {
      const perfs = (atPerfs?.[baseRecord.pKey] || {}) as Record<string, unknown>;
      return new Set(Object.keys(perfs).map((k) => k.toUpperCase()));
    }, [atPerfs, baseRecord.pKey]);

    // Overlap-aware rival suggestions when search is empty (rating proximity + same-gender + shared challenges)
    const candidates = useMemo<SuggestedCandidate[]>(() => {
      const pool = allPlayers.filter(
        (p) => p.pKey !== baseRecord.pKey && p.name !== baseRecord.name,
      );

      const countShared = (p: PlayerProfile): number => {
        if (baseChallengeKeys.size === 0) return 0;
        const perfs = (atPerfs?.[p.pKey] || {}) as Record<string, unknown>;
        let count = 0;
        for (const k of Object.keys(perfs)) {
          if (baseChallengeKeys.has(k.toUpperCase())) count++;
        }
        return count;
      };

      const q = normalizeForSearch(searchQuery);
      if (q.length >= 1) {
        return pool
          .filter((p) => normalizeForSearch(`${p.name} ${p.location || ""}`).includes(q))
          .sort((a, b) => (b.rating || 0) - (a.rating || 0))
          .slice(0, 10)
          .map((player) => ({ player, sharedCount: countShared(player) }));
      }

      const baseRating = Number(baseRecord.rating || 0);
      const baseGender = baseRecord.gender;

      return pool
        .filter((p) => (p.challenges || 0) >= 3)
        .map((player) => {
          const sharedCount = countShared(player);
          const ratingDiff = Math.abs(Number(player.rating || 0) - baseRating);
          const genderPenalty = baseGender && player.gender && player.gender !== baseGender ? 12 : 0;
          const overlapBonus = Math.min(sharedCount, 5) * 1.5;
          const score = ratingDiff + genderPenalty - overlapBonus;
          return { player, sharedCount, score };
        })
        .sort((a, b) => a.score - b.score)
        .slice(0, 6)
        .map(({ player, sharedCount }) => ({ player, sharedCount }));
    }, [allPlayers, atPerfs, baseChallengeKeys, baseRecord, searchQuery]);

    const comparison = useMemo(() => {
      if (!opponent) return null;
      const baseMap = getPlayerChallengeMap(baseRecord);
      const oppMap = getPlayerChallengeMap(opponent);

      const baseScores: number[] = [];
      baseMap.forEach((v) => baseScores.push(v));
      const oppScores: number[] = [];
      oppMap.forEach((v) => oppScores.push(v));

      const baseMaxLvl = baseScores.length > 0 ? Math.max(...baseScores) : 0;
      const oppMaxLvl = oppScores.length > 0 ? Math.max(...oppScores) : 0;

      const baseSetter = setterMet?.[baseRecord.pKey] || { impact: 0, sets: 0 };
      const oppSetter = setterMet?.[opponent.pKey] || { impact: 0, sets: 0 };

      const shared: Array<{ name: string; lvl: number }> = [];
      const onlyBase: Array<{ name: string; lvl: number }> = [];
      const onlyOpp: Array<{ name: string; lvl: number }> = [];

      baseMap.forEach((lvl, name) => {
        if (oppMap.has(name)) {
          shared.push({ name, lvl });
        } else {
          onlyBase.push({ name, lvl });
        }
      });
      oppMap.forEach((lvl, name) => {
        if (!baseMap.has(name)) {
          onlyOpp.push({ name, lvl });
        }
      });

      const sortByLvl = (a: { name: string; lvl: number }, b: { name: string; lvl: number }) =>
        b.lvl - a.lvl || a.name.localeCompare(b.name);
      shared.sort(sortByLvl);
      onlyBase.sort(sortByLvl);
      onlyOpp.sort(sortByLvl);

      const baseUpgrade = computeRatingUpgradeMetrics(baseScores);
      const baseRating = Number(baseRecord.rating || baseUpgrade.currentRating || 0);
      const oppRating = Number(opponent.rating || 0);
      const ratingGap = oppRating - baseRating;

      let oneSendTargetLvl: number | null = null;
      if (ratingGap > 0) {
        for (let lvl = 1; lvl <= 100; lvl++) {
          if (baseRating + baseUpgrade.simulateNewSendDelta(lvl) > oppRating) {
            oneSendTargetLvl = lvl;
            break;
          }
        }
      }

      const maxOneSendGain = baseUpgrade.simulateNewSendDelta(100);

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
          a: Number(baseRecord.challenges || baseMap.size),
          b: Number(opponent.challenges || oppMap.size),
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
      };
    }, [opponent, baseRecord, getPlayerChallengeMap, setterMet]);

    const handleCopyMatchup = async () => {
      const ok = await copyTextWithFallback(window.location.href);
      if (ok) {
        setCopiedLink(true);
        window.setTimeout(() => setCopiedLink(false), 2000);
      }
    };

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
          "border-b px-4 py-5 space-y-4",
          theme === "dark"
            ? "bg-zinc-950/90 border-purple-500/25"
            : "bg-purple-50/40 border-purple-500/20",
        )}
      >
        {/* Header Bar */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <ArrowLeftRight size={15} className="text-purple-500 shrink-0" />
            <span className="font-display text-xs font-black uppercase tracking-widest truncate">
              Head-to-Head Compare
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {opponent && (
              <button
                type="button"
                onClick={handleCopyMatchup}
                className={cn(
                  "min-h-[44px] px-3 rounded-xl border text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                  theme === "dark"
                    ? "border-white/12 text-zinc-200 hover:bg-white/10"
                    : "border-black/12 text-zinc-700 hover:bg-black/5",
                )}
              >
                {copiedLink ? <Check size={13} className="text-emerald-500" /> : <Link2 size={13} />}
                <span>{copiedLink ? "Copied" : "Matchup Link"}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onSelectOpponent(null)}
              aria-label="Close compare"
              className={cn(
                "min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                theme === "dark"
                  ? "text-zinc-400 hover:text-white hover:bg-white/10"
                  : "text-zinc-500 hover:text-zinc-900 hover:bg-black/5",
              )}
            >
              <X size={17} />
            </button>
          </div>
        </div>

        {/* Opponent Picker */}
        {!opponent ? (
          <div className="space-y-3">
            <div
              className={cn(
                "flex items-center gap-2 px-3 py-2 rounded-xl border",
                theme === "dark"
                  ? "bg-zinc-900 border-white/10"
                  : "bg-white border-black/10",
              )}
            >
              <Search size={15} className="opacity-50 shrink-0" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Find opponent to compare..."
                className="flex-1 bg-transparent outline-none text-[16px] font-medium placeholder:opacity-50"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear opponent search"
                  className="opacity-60 hover:opacity-100"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            <div>
              <div className="text-[10px] font-black uppercase tracking-widest opacity-50 mb-1.5">
                {searchQuery ? "Matches" : "Suggested Rivals"}
              </div>
              <div className="space-y-1">
                {candidates.map(({ player: cand, sharedCount }) => (
                  <button
                    key={cand.pKey || cand.name}
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      onSelectOpponent(slugify(cand.name));
                    }}
                    className={cn(
                      "w-full min-h-[42px] px-3 py-2 rounded-xl flex items-center justify-between gap-2 text-left transition-colors",
                      theme === "dark" ? "hover:bg-white/8" : "hover:bg-black/5",
                    )}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-sm leading-none shrink-0">
                        {getCombinedFlags(cand).trim()}
                      </span>
                      <span className="text-xs font-bold uppercase truncate">{cand.name}</span>
                      {sharedCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-purple-500/15 text-purple-500 font-mono text-[9px] font-black uppercase shrink-0">
                          {sharedCount} SHARED
                        </span>
                      )}
                    </div>
                    <span className="font-mono tabular-nums text-xs font-bold text-purple-500 shrink-0">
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
                  theme === "dark"
                    ? "bg-zinc-900/70 border-white/10"
                    : "bg-white border-black/10",
                )}
              >
                <div className="min-w-0">
                  <div className="text-[10px] font-black uppercase tracking-widest text-purple-500">
                    Subject
                  </div>
                  <div className="text-xs font-black uppercase truncate mt-0.5">
                    {baseRecord.name}
                  </div>
                </div>
                <span className="text-[10px] font-mono font-black opacity-40 px-1">VS</span>
                <div className="min-w-0 text-right">
                  <button
                    type="button"
                    onClick={() => onSelectOpponent("open")}
                    className="text-[10px] font-black uppercase tracking-widest opacity-55 hover:text-purple-500 transition-colors"
                  >
                    Change
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onEntityClick("player", opponent as unknown as Record<string, unknown>)
                    }
                    className="block w-full text-right text-xs font-black uppercase truncate mt-0.5 hover:text-purple-500 transition-colors"
                  >
                    {opponent.name}
                  </button>
                </div>
              </div>

              {/* Pass Target Readout */}
              <div
                className={cn(
                  "p-3 rounded-xl border text-xs leading-relaxed flex items-start gap-2.5",
                  theme === "dark"
                    ? "bg-purple-500/10 border-purple-500/25 text-zinc-200"
                    : "bg-purple-500/8 border-purple-500/20 text-zinc-800",
                )}
              >
                <Target size={15} className="text-purple-500 shrink-0 mt-0.5" />
                <div>
                  {comparison.ratingGap <= 0 ? (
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
                      Gap: <span className="font-mono font-black">-{comparison.ratingGap.toFixed(2)}</span> Rating.
                      Sending one unsent{" "}
                      <span className="font-mono font-black text-purple-500">
                        LVL {comparison.oneSendTargetLvl}+
                      </span>{" "}
                      challenge passes {opponent.name}.
                    </>
                  ) : (
                    <>
                      Gap: <span className="font-mono font-black">-{comparison.ratingGap.toFixed(2)}</span> Rating.
                      One LVL 100 send adds{" "}
                      <span className="font-mono font-black text-purple-500">
                        +{comparison.maxOneSendGain.toFixed(2)}
                      </span>{" "}
                      — multiple Top-10 upgrades needed to pass.
                    </>
                  )}
                </div>
              </div>

              {/* Metric Comparison Bars */}
              <div className="space-y-2.5">
                {comparison.metrics.map((m) => {
                  const maxVal = Math.max(m.a, m.b, 1);
                  const pctA = Math.min(100, (m.a / maxVal) * 100);
                  const pctB = Math.min(100, (m.b / maxVal) * 100);
                  const aWins = m.a > m.b;
                  const bWins = m.b > m.a;

                  return (
                    <div key={m.label} className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                        <span className={cn("font-black", aWins ? "text-purple-500" : "opacity-75")}>
                          {m.fmt(m.a)}
                        </span>
                        <span className="font-sans text-[10px] font-black uppercase tracking-widest opacity-50">
                          {m.label}
                        </span>
                        <span className={cn("font-black", bWins ? "text-emerald-500" : "opacity-75")}>
                          {m.fmt(m.b)}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 h-1.5">
                        <div className="bg-current/10 rounded-full overflow-hidden flex justify-end">
                          <div
                            className={cn(
                              "h-full rounded-full transition-all duration-300",
                              aWins ? "bg-purple-500" : "bg-zinc-400 dark:bg-zinc-600",
                            )}
                            style={{ width: `${pctA}%` }}
                          />
                        </div>
                        <div className="bg-current/10 rounded-full overflow-hidden">
                          <div
                            className={cn(
                              "h-full rounded-full transition-all duration-300",
                              bWins ? "bg-emerald-500" : "bg-zinc-400 dark:bg-zinc-600",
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
              <div className="pt-2 space-y-2.5">
                <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-current/[0.05]">
                  {[
                    { id: "shared" as MatrixTab, label: `Shared (${comparison.shared.length})` },
                    { id: "onlyBase" as MatrixTab, label: `Only A (${comparison.onlyBase.length})` },
                    { id: "onlyOpp" as MatrixTab, label: `Only B (${comparison.onlyOpp.length})` },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setMatrixTab(tab.id)}
                      className={cn(
                        "py-1.5 px-2 rounded-lg text-[10px] font-black uppercase tracking-wider transition-colors truncate",
                        matrixTab === tab.id
                          ? theme === "dark"
                            ? "bg-zinc-800 text-white"
                            : "bg-white text-zinc-950 shadow-xs"
                          : "opacity-60 hover:opacity-100",
                      )}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {activeMatrixRows.length > 0 ? (
                  <div className="max-h-52 overflow-y-auto overscroll-contain space-y-1 pr-0.5">
                    {activeMatrixRows.map((row) => {
                      const tier = getSkillTierConfig(row.lvl);
                      const meta = cMet?.[row.name];
                      const skillObj = (meta || { name: row.name }) as unknown as Record<string, unknown>;
                      const hasMapCoords = Boolean(
                        meta?.parsedCoords && meta.parsedCoords.length === 2,
                      );
                      return (
                        <div
                          key={row.name}
                          className={cn(
                            "w-full min-h-[44px] rounded-xl flex items-center gap-0.5 transition-colors",
                            theme === "dark" ? "hover:bg-white/6" : "hover:bg-black/5",
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => onEntityClick("challenge", skillObj)}
                            className="flex-1 min-w-0 min-h-[44px] px-2.5 py-1.5 flex items-center justify-between gap-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-purple-500 rounded-xl"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: tier.pinHex }}
                              />
                              <span className="text-xs font-bold uppercase truncate">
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
                                  challengeLvl: row.lvl > 0 ? Math.round(row.lvl) : undefined,
                                  location: meta ? formatLocation(meta) : undefined,
                                })
                              }
                              title={`Submit send for ${row.name}`}
                              aria-label={`Submit send for ${row.name}`}
                              className={cn(
                                "min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center shrink-0 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                                theme === "dark"
                                  ? "text-purple-400 hover:text-white hover:bg-purple-600/30"
                                  : "text-purple-600 hover:text-purple-800 hover:bg-purple-500/15",
                              )}
                            >
                              <Plus size={15} strokeWidth={2.6} />
                            </button>
                          )}
                          {hasMapCoords && (
                            <button
                              type="button"
                              onClick={() => navigate(`/challenges/${slugify(row.name)}`)}
                              title={`View ${row.name} on map`}
                              aria-label={`View ${row.name} on map`}
                              className={cn(
                                "min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center shrink-0 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                                theme === "dark"
                                  ? "text-zinc-400 hover:text-purple-400 hover:bg-purple-500/15"
                                  : "text-zinc-500 hover:text-purple-600 hover:bg-purple-500/10",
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
                  <div className="text-center text-xs opacity-50 py-4">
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
