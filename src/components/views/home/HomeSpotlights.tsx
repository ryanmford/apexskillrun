import React, { useMemo } from "react";
import { Activity, User, MapPin, ChevronRight } from "lucide-react";
import { useDataStore } from "../../../store/useDataStore";
import { useAppStore } from "../../../store/useAppStore";
import { useAppNavigation } from "../../../hooks/useDerivedData";
import {
  prefetchPlayerDetail,
  cancelPrefetchPlayerDetail,
  prefetchChallengeDetail,
  cancelPrefetchChallengeDetail,
} from "../../../hooks/useASRData";
import {
  cn,
  getCombinedFlags,
  isPlaceholderPlayer,
} from "../../../lib/asr-utils";
import { PlayerProfile, SkillData } from "../../../types";
import { FEATURED_DATE_OVERRIDES } from "./featuredOverrides";

type SendTuple = [string, number, string?, string?, string?];

interface FeaturedPlayer extends PlayerProfile {
  _gRank?: number | string;
}

interface FeaturedSend {
  athleteName: string;
  playerObj: PlayerProfile | { name: string; pKey: string };
  time: string;
  lvl: number;
  pts: string;
  videoUrl: string;
  skillName: string;
  challenge: SkillData;
}

interface SpotlightCard {
  type: "video" | "player" | "challenge";
  data: Record<string, unknown> & { fallbackType?: string; videoUrl?: string };
  displayName: string;
  videoTitle?: string;
  onTitleClick?: () => void;
  onPrefetch?: () => void;
  onCancelPrefetch?: () => void;
  label: string;
  icon: React.ReactNode;
  color: string;
  bg: string;
  hoverBg: string;
  hoverText: string;
  metrics: Array<{ label: string; value: React.ReactNode }>;
}

export const HomeSpotlights = React.memo(() => {
  const playerList_M_AT = useDataStore((s) => s.playerList_M_AT);
  const playerList_F_AT = useDataStore((s) => s.playerList_F_AT);
  const playerList_M_OP = useDataStore((s) => s.playerList_M_OP);
  const playerList_F_OP = useDataStore((s) => s.playerList_F_OP);
  const skillList_AT = useDataStore((s) => s.skillList_AT);
  const dnMap = useDataStore((s) => s.dnMap);
  const openVideo = useAppStore((s) => s.openVideo);
  const { navigateToEntity } = useAppNavigation();

  const { topPlayer, topSkill, dailyRecord } = useMemo(() => {
    const timeZone = "America/Denver";
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
    });
    const seedStr = formatter.format(new Date());
    const dateOverride = FEATURED_DATE_OVERRIDES[seedStr];

    const sRandom = (str: string, max: number) => {
      let hash = 0;
      for (let i = 0; i < str.length; i++) {
        hash = (Math.imul(31, hash) + str.charCodeAt(i)) | 0;
      }
      const x = Math.sin(hash) * 10000;
      return Math.floor((x - Math.floor(x)) * max);
    };

    const combinedP = [
      ...(playerList_M_AT || []),
      ...(playerList_F_AT || []),
      ...(playerList_M_OP || []),
      ...(playerList_F_OP || []),
    ].filter(
      (p) => p && !p.isDivider && (p.isQualified || p.currentRank !== "UR"),
    );

    const uniquePlayersMap = new Map<string, PlayerProfile>();
    combinedP.forEach((p) => {
      if (p && p.pKey && !uniquePlayersMap.has(p.pKey)) {
        uniquePlayersMap.set(p.pKey, p);
      }
    });
    const uniquePlayers = Array.from(uniquePlayersMap.values());

    let pOfDay: FeaturedPlayer | null = null;
    if (uniquePlayers.length > 0) {
      let chosenPlayer: PlayerProfile;
      if (dateOverride?.playerMatch) {
        const needle = dateOverride.playerMatch.toLowerCase();
        const forcedPlayer = uniquePlayers.find((p) =>
          p.name?.toLowerCase().includes(needle),
        );
        chosenPlayer =
          forcedPlayer ||
          uniquePlayers[sRandom(seedStr + "feature_player", uniquePlayers.length)];
      } else {
        chosenPlayer =
          uniquePlayers[sRandom(seedStr + "feature_player", uniquePlayers.length)];
      }
      pOfDay = { ...chosenPlayer };

      const atPool = pOfDay.gender === "F" ? playerList_F_AT : playerList_M_AT;
      const opPool = pOfDay.gender === "F" ? playerList_F_OP : playerList_M_OP;
      const atMatch = atPool?.find((p) => !p.isDivider && p.pKey === pOfDay?.pKey);
      const opMatch = opPool?.find((p) => !p.isDivider && p.pKey === pOfDay?.pKey);
      pOfDay._gRank =
        (atMatch && atMatch.currentRank !== "UR" ? atMatch.currentRank : undefined) ??
        (opMatch && opMatch.currentRank !== "UR" ? opMatch.currentRank : undefined) ??
        pOfDay.currentRank ??
        "UR";
    }

    let cOfDay: SkillData | null = null;
    const sortedSkills = [...(skillList_AT || [])].sort(
      (a, b) =>
        (b.totalAllTimeRuns || b.totalRuns || 0) -
        (a.totalAllTimeRuns || a.totalRuns || 0),
    );

    const validSkillsForDay = sortedSkills.filter((c) => {
      const atM = (c.allTimeAthletesM || []) as SendTuple[];
      const atF = (c.allTimeAthletesF || []) as SendTuple[];
      const hasRealM = atM.some((send) => {
        if (!send || !send[0]) return false;
        const pKey = send[0];
        const name = (dnMap && dnMap[pKey]) || pKey;
        return !isPlaceholderPlayer(name);
      });
      const hasRealF = atF.some((send) => {
        if (!send || !send[0]) return false;
        const pKey = send[0];
        const name = (dnMap && dnMap[pKey]) || pKey;
        return !isPlaceholderPlayer(name);
      });
      return hasRealM && hasRealF;
    });

    if (validSkillsForDay.length > 0) {
      if (dateOverride?.challengeTerms && dateOverride.challengeTerms.length > 0) {
        const forcedSkill = sortedSkills.find((c) => {
          const lower = (c.name || "").toLowerCase();
          return dateOverride.challengeTerms!.every((t) => lower.includes(t.toLowerCase()));
        });
        cOfDay =
          forcedSkill ||
          validSkillsForDay[
            sRandom(seedStr + "feature_skill", validSkillsForDay.length)
          ];
      } else {
        cOfDay =
          validSkillsForDay[
            sRandom(seedStr + "feature_skill", validSkillsForDay.length)
          ];
      }
    }

    let rOfDay: FeaturedSend | null = null;
    const allValidRuns: Array<{ send: SendTuple; challenge: SkillData; gender: "M" | "F" }> = [];

    sortedSkills.forEach((c) => {
      const atM = (c.allTimeAthletesM || []) as SendTuple[];
      const atF = (c.allTimeAthletesF || []) as SendTuple[];

      atM.forEach((send) => {
        if (send && send[2] && uniquePlayersMap.has(send[0])) {
          allValidRuns.push({ send, challenge: c, gender: "M" });
        }
      });
      atF.forEach((send) => {
        if (send && send[2] && uniquePlayersMap.has(send[0])) {
          allValidRuns.push({ send, challenge: c, gender: "F" });
        }
      });
    });

    if (allValidRuns.length > 0) {
      let selected;
      if (dateOverride?.sendMatch) {
        const cTerm = dateOverride.sendMatch.challengeTerm.toLowerCase();
        const pTerm = dateOverride.sendMatch.playerTerm.toLowerCase();
        const forcedRun = allValidRuns.find((item) => {
          const playerName =
            uniquePlayersMap.get(item.send[0])?.name || item.send[0];
          return Boolean(
            item.challenge?.name?.toLowerCase().includes(cTerm) &&
              playerName.toLowerCase().includes(pTerm),
          );
        });
        selected =
          forcedRun ||
          allValidRuns[sRandom(seedStr + "feature_record", allValidRuns.length)];
      } else {
        selected =
          allValidRuns[sRandom(seedStr + "feature_record", allValidRuns.length)];
      }
      const bestRun = selected.send;
      const targetSkill = selected.challenge;

      const pObj = uniquePlayersMap.get(bestRun[0]);
      const pFlagStr = pObj ? getCombinedFlags(pObj) : "";
      const pFlagFmt = pFlagStr ? `${pFlagStr.trim()} ` : "";
      const athleteName = pObj ? pObj.name : bestRun[0];

      const cFlagStr = getCombinedFlags(targetSkill);
      const cFlagFmt = cFlagStr ? `${cFlagStr.trim()} ` : "";
      const lvl = Math.round(Number(targetSkill.points || 0));

      rOfDay = {
        athleteName: `${pFlagFmt}${athleteName}`,
        playerObj: pObj || { name: athleteName, pKey: bestRun[0] },
        time: Number(bestRun[1] || 0).toFixed(2),
        lvl,
        pts: Number(lvl).toFixed(2),
        videoUrl: String(bestRun[2] || ""),
        skillName: `${cFlagFmt}${targetSkill.name}`,
        challenge: targetSkill,
      };
    }

    return { topPlayer: pOfDay, topSkill: cOfDay, dailyRecord: rOfDay };
  }, [
    playerList_M_AT,
    playerList_F_AT,
    playerList_M_OP,
    playerList_F_OP,
    skillList_AT,
    dnMap,
  ]);

  if (!topPlayer && !topSkill && !dailyRecord) return null;

  const cards: SpotlightCard[] = [];

  if (dailyRecord) {
    cards.push({
      type: "video",
      data: {
        name: dailyRecord.challenge.name || dailyRecord.skillName,
        fallbackType: "challenge",
        videoUrl: dailyRecord.videoUrl,
      },
      displayName: dailyRecord.athleteName,
      videoTitle: `${dailyRecord.playerObj.name} — ${dailyRecord.challenge.name || dailyRecord.skillName}`,
      onTitleClick: () =>
        navigateToEntity(
          "player",
          dailyRecord.playerObj as unknown as Record<string, unknown>,
        ),
      onPrefetch: () => {
        if (dailyRecord.challenge.name) {
          prefetchChallengeDetail(dailyRecord.challenge.name);
        }
        if (dailyRecord.playerObj.pKey) {
          prefetchPlayerDetail(dailyRecord.playerObj.pKey);
        }
      },
      onCancelPrefetch: () => {
        cancelPrefetchChallengeDetail();
        cancelPrefetchPlayerDetail();
      },
      label: "Send of the Day",
      icon: <Activity className="w-4 h-4" />,
      color: "text-pink-500",
      bg: "bg-pink-500/10",
      hoverBg: "group-hover:bg-pink-500",
      hoverText: "group-hover:text-pink-500 dark:group-hover:text-pink-400",
      metrics: [
        {
          label: "Challenge",
          value: (
            <button
              type="button"
              onClick={() =>
                navigateToEntity(
                  "challenge",
                  dailyRecord.challenge as unknown as Record<string, unknown>,
                )
              }
              className="relative z-20 hover:underline text-left uppercase cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
            >
              {dailyRecord.skillName}
            </button>
          ),
        },
        {
          label: "LEVEL",
          value:
            dailyRecord.lvl > 0 ? `LVL ${Math.round(dailyRecord.lvl)}` : "UNRATED",
        },
      ],
    });
  }

  if (topPlayer) {
    const flags = getCombinedFlags(topPlayer);
    cards.push({
      type: "player",
      data: topPlayer as unknown as Record<string, unknown>,
      displayName: flags ? `${flags.trim()} ${topPlayer.name}` : topPlayer.name,
      onPrefetch: () =>
        prefetchPlayerDetail(String(topPlayer.pKey || topPlayer.name || "")),
      onCancelPrefetch: cancelPrefetchPlayerDetail,
      label: "Player of the Day",
      icon: <User className="w-4 h-4" />,
      color: "text-blue-500",
      bg: "bg-blue-500/10",
      hoverBg: "group-hover:bg-blue-500",
      hoverText: "group-hover:text-blue-500 dark:group-hover:text-blue-400",
      metrics: [
        { label: "Rank", value: topPlayer._gRank },
        { label: "SENDS", value: Number(topPlayer.sends || 0).toFixed(0) },
        { label: "PTS", value: Number(topPlayer.pts || 0).toFixed(2) },
      ],
    });
  }

  if (topSkill) {
    const flags = getCombinedFlags(topSkill);
    cards.push({
      type: "challenge",
      data: topSkill as unknown as Record<string, unknown>,
      displayName: flags ? `${flags.trim()} ${topSkill.name}` : topSkill.name,
      onPrefetch: () => prefetchChallengeDetail(String(topSkill.name || "")),
      onCancelPrefetch: cancelPrefetchChallengeDetail,
      label: "Challenge of the Day",
      icon: <MapPin className="w-4 h-4" />,
      color: "text-emerald-500",
      bg: "bg-emerald-500/10",
      hoverBg: "group-hover:bg-emerald-500",
      hoverText:
        "group-hover:text-emerald-600 dark:group-hover:text-emerald-400",
      metrics: [
        {
          label: "Sends",
          value: topSkill.totalAllTimeRuns || topSkill.totalRuns || 0,
        },
      ],
    });
  }

  return (
    <div className="flex flex-col gap-3 mt-4 sm:mt-8 mb-4 sm:mb-8 w-full max-w-4xl mx-auto">
      <div className="flex flex-col gap-4 px-2">
        {cards.map((feat, idx) => {
          const hasVideo = feat.type === "video" && Boolean(feat.data.videoUrl);
          const triggerPrimary = () => {
            if (hasVideo && feat.data.videoUrl) {
              openVideo(feat.data.videoUrl, feat.videoTitle || feat.displayName);
            } else {
              navigateToEntity(
                feat.data.fallbackType || feat.type,
                feat.data,
              );
            }
          };

          return (
            <div
              key={idx}
              style={{ containerType: "inline-size" }}
              onMouseEnter={() => feat.onPrefetch?.()}
              onMouseLeave={() => feat.onCancelPrefetch?.()}
              className={cn(
                "relative text-left w-full flex flex-col items-start justify-between rounded-2xl p-5 sm:p-7 cursor-pointer group overflow-hidden transition-colors border",
                "min-h-[150px] bg-white dark:bg-zinc-950/70 border-black/[0.08] dark:border-white/[0.08] hover:border-black/[0.18] dark:hover:border-white/[0.18]",
              )}
            >
              {/* Primary stretched card trigger (avoids nested interactive elements) */}
              <button
                type="button"
                onClick={triggerPrimary}
                onFocus={() => feat.onPrefetch?.()}
                aria-label={
                  hasVideo
                    ? `Watch ${feat.label}: ${feat.videoTitle || feat.displayName}`
                    : `Inspect ${feat.label}: ${feat.displayName}`
                }
                className="absolute inset-0 z-10 rounded-2xl cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-purple-500"
              />

              <div className="w-full relative flex flex-col gap-2 pointer-events-none">
                <div
                  className={cn(
                    "text-[10px] sm:text-xs md:text-[11px] font-bold tracking-widest uppercase flex items-center gap-1.5",
                    feat.color,
                  )}
                >
                  {feat.icon} {feat.label}
                </div>
                <div
                  style={{
                    fontSize: `clamp(1rem, ${80 / (Math.max(10, feat.displayName?.length || 10) * 0.6)}cqi, 3rem)`,
                  }}
                  className={cn(
                    "font-black transition-colors uppercase leading-[1.1] text-wrap break-words w-full pr-12 pb-1",
                    "text-zinc-900 dark:text-white",
                    feat.hoverText,
                  )}
                >
                  {feat.onTitleClick ? (
                    <button
                      type="button"
                      onClick={feat.onTitleClick}
                      className="relative z-20 pointer-events-auto text-left uppercase hover:underline cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                    >
                      {feat.displayName}
                    </button>
                  ) : (
                    feat.displayName
                  )}
                </div>
              </div>

              <div className="w-full relative flex items-end justify-between mt-6 sm:mt-8 pointer-events-none">
                <div className="flex items-center flex-wrap gap-4 sm:gap-6 shrink-0">
                  {feat.metrics.map((m, i) => {
                    const valStr =
                      typeof m.value === "string" || typeof m.value === "number"
                        ? String(m.value)
                        : "";
                    const len = valStr.length || 5;
                    return (
                      <div key={i} className="flex flex-col min-w-0 flex-shrink">
                        <span className="text-[9px] sm:text-[10px] font-bold uppercase tracking-widest break-words w-full text-zinc-500">
                          {m.label}
                        </span>
                        <span
                          className={cn(
                            "font-black font-mono tabular-nums flex flex-wrap items-center mt-0.5 leading-none break-words w-full max-w-[120px] sm:max-w-[180px] text-zinc-900 dark:text-white pointer-events-auto",
                            len > 15
                              ? "text-xs sm:text-sm md:text-base leading-tight"
                              : len > 10
                                ? "text-sm sm:text-base md:text-lg leading-tight"
                                : "text-base sm:text-lg md:text-xl",
                          )}
                        >
                          {m.value}
                        </span>
                      </div>
                    );
                  })}
                </div>

                <div
                  aria-hidden="true"
                  className={cn(
                    "w-10 h-10 sm:w-12 sm:h-12 rounded-full flex flex-shrink-0 items-center justify-center transition-all transform group-hover:scale-110 shadow-lg shadow-black/5 shrink-0 self-end ml-4",
                    feat.bg,
                    feat.color,
                    feat.hoverBg,
                    "group-hover:text-white",
                  )}
                >
                  <ChevronRight className="w-5 h-5 sm:w-6 sm:h-6" />
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
});
