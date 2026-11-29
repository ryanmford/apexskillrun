/* eslint-disable @typescript-eslint/no-explicit-any */
import React, { useMemo } from "react";
import { Activity, User, MapPin, ChevronRight } from "lucide-react";
import { motion } from "motion/react";
import { useDataStore } from "../../../store/useDataStore";
import { useAppStore } from "../../../store/useAppStore";
import { useAppNavigation } from "../../../hooks/useDerivedData";
import {
  prefetchPlayerDetail,
  prefetchChallengeDetail,
} from "../../../hooks/useASRData";
import {
  cn,
  getCombinedFlags,
  isPlaceholderPlayer,
} from "../../../lib/asr-utils";

interface HomeSpotlightsProps {
  itemVariants: any;
}

export const HomeSpotlights = React.memo(({ itemVariants }: HomeSpotlightsProps) => {
  const playerList_M_AT = useDataStore((s) => s.playerList_M_AT);
  const playerList_F_AT = useDataStore((s) => s.playerList_F_AT);
  const playerList_M_OP = useDataStore((s) => s.playerList_M_OP);
  const playerList_F_OP = useDataStore((s) => s.playerList_F_OP);
  const skillList_AT = useDataStore((s) => s.skillList_AT);
  const dnMap = useDataStore((s) => s.dnMap);
  const setPlayingVideoUrl = useAppStore((s) => s.setPlayingVideoUrl);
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
      (p: any) => p && !p.isDivider && (p.isQualified || p.currentRank !== "UR"),
    );

    const uniquePlayersMap = new Map();
    combinedP.forEach((p: any) => {
      if (p && p.pKey && !uniquePlayersMap.has(p.pKey)) {
        uniquePlayersMap.set(p.pKey, p);
      }
    });
    const uniquePlayers = Array.from(uniquePlayersMap.values());

    let pOfDay: Record<string, unknown> | null = null;
    if (uniquePlayers.length > 0) {
      let chosenPlayer;
      if (seedStr === "5/26/2026") {
        const forcedPlayer = uniquePlayers.find((p: any) =>
          p.name?.toLowerCase().includes("matt jang"),
        );
        chosenPlayer =
          forcedPlayer ||
          uniquePlayers[sRandom(seedStr + "feature_player", uniquePlayers.length)];
      } else {
        chosenPlayer =
          uniquePlayers[sRandom(seedStr + "feature_player", uniquePlayers.length)] as any;
      }
      pOfDay = { ...chosenPlayer };

      if (pOfDay) {
        const atPool = pOfDay.gender === "F" ? playerList_F_AT : playerList_M_AT;
        const opPool = pOfDay.gender === "F" ? playerList_F_OP : playerList_M_OP;
        const atMatch = atPool?.find((p: any) => !p.isDivider && p.pKey === pOfDay?.pKey);
        const opMatch = opPool?.find((p: any) => !p.isDivider && p.pKey === pOfDay?.pKey);
        pOfDay._gRank =
          (atMatch && atMatch.currentRank !== "UR" ? atMatch.currentRank : undefined) ??
          (opMatch && opMatch.currentRank !== "UR" ? opMatch.currentRank : undefined) ??
          pOfDay.currentRank ??
          "UR";
      }
    }

    let cOfDay: Record<string, unknown> | null = null;
    const sortedSkills = [...(skillList_AT || [])].sort(
      (a: any, b: any) =>
        (b.totalAllTimeRuns || b.totalRuns || 0) -
        (a.totalAllTimeRuns || a.totalRuns || 0),
    );

    const validSkillsForDay = sortedSkills.filter((c: any) => {
      const atM = c.allTimeAthletesM || [];
      const atF = c.allTimeAthletesF || [];
      const hasRealM = atM.some((send: any) => {
        if (!send || !send[0]) return false;
        const pKey = send[0];
        const name = (dnMap && dnMap[pKey]) || pKey;
        return !isPlaceholderPlayer(name);
      });
      const hasRealF = atF.some((send: any) => {
        if (!send || !send[0]) return false;
        const pKey = send[0];
        const name = (dnMap && dnMap[pKey]) || pKey;
        return !isPlaceholderPlayer(name);
      });
      return hasRealM && hasRealF;
    });

    if (validSkillsForDay.length > 0) {
      if (seedStr === "5/26/2026") {
        const forcedSkill = sortedSkills.find(
          (c: any) =>
            c.name?.toLowerCase().includes("funda") &&
            c.name?.toLowerCase().includes("mexico"),
        );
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

    let rOfDay: Record<string, unknown> | null = null;
    const allValidRuns: any[] = [];

    sortedSkills.forEach((c: any) => {
      const atM = c.allTimeAthletesM || [];
      const atF = c.allTimeAthletesF || [];

      atM.forEach((send: any) => {
        if (send && send[2] && uniquePlayersMap.has(send[0])) {
          allValidRuns.push({ send, challenge: c, gender: "M" });
        }
      });
      atF.forEach((send: any) => {
        if (send && send[2] && uniquePlayersMap.has(send[0])) {
          allValidRuns.push({ send, challenge: c, gender: "F" });
        }
      });
    });

    if (allValidRuns.length > 0) {
      let selected;
      if (seedStr === "5/26/2026") {
        const forcedRun = allValidRuns.find((item: any) => {
          const playerName =
            uniquePlayersMap.get(item.send[0])?.name || item.send[0];
          return Boolean(
            item.challenge?.name?.toLowerCase().includes("confluence") &&
              playerName.toLowerCase().includes("joey"),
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
        time: bestRun[1].toFixed(2),
        lvl,
        pts: Number(lvl).toFixed(2),
        videoUrl: bestRun[2],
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

  const cards = [
    dailyRecord && {
      type: "video",
      data: {
        name: (dailyRecord.challenge as any)?.name || dailyRecord.skillName,
        fallbackType: "challenge",
        videoUrl: dailyRecord.videoUrl,
      },
      displayName: dailyRecord.athleteName,
      onTitleClick: dailyRecord.playerObj
        ? () =>
            navigateToEntity(
              "player",
              dailyRecord.playerObj as Record<string, unknown>,
            )
        : undefined,
      onPrefetch: () => {
        const cName = (dailyRecord.challenge as any)?.name;
        if (cName) prefetchChallengeDetail(String(cName));
        const pKey = (dailyRecord.playerObj as any)?.pKey;
        if (pKey) prefetchPlayerDetail(String(pKey));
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
              onClick={(e) => {
                e.stopPropagation();
                navigateToEntity(
                  "challenge",
                  (dailyRecord.challenge as Record<string, unknown>) || {
                    name: dailyRecord.skillName,
                  },
                );
              }}
              className="hover:underline text-left uppercase cursor-pointer"
            >
              {String(dailyRecord.skillName)}
            </button>
          ),
        },
        {
          label: "LEVEL",
          value:
            Number(dailyRecord.lvl || 0) > 0
              ? `LVL ${Math.round(Number(dailyRecord.lvl))}`
              : "UNRATED",
        },
      ],
    },
    topPlayer && {
      type: "player",
      data: topPlayer,
      displayName: getCombinedFlags(topPlayer)
        ? `${getCombinedFlags(topPlayer).trim()} ${topPlayer.name}`
        : topPlayer.name,
      onPrefetch: () =>
        prefetchPlayerDetail(String(topPlayer.pKey || topPlayer.name || "")),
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
    },
    topSkill && {
      type: "challenge",
      data: topSkill,
      displayName: getCombinedFlags(topSkill)
        ? `${getCombinedFlags(topSkill).trim()} ${topSkill.name}`
        : topSkill.name,
      onPrefetch: () => prefetchChallengeDetail(String(topSkill.name || "")),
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
    },
  ].filter(Boolean);

  return (
    <motion.div
      variants={itemVariants}
      className="flex flex-col gap-3 mt-4 sm:mt-8 mb-4 sm:mb-8 w-full max-w-4xl mx-auto"
    >
      <div className="flex flex-col gap-4 px-2">
        {cards.map((feat: any, idx: number) => {
          const hasVideo = feat.type === "video" && !!feat.data.videoUrl;
          return (
            <div
              key={idx}
              role="button"
              tabIndex={0}
              style={{ containerType: "inline-size" }}
              onMouseEnter={() => feat.onPrefetch?.()}
              onClick={() => {
                if (hasVideo) {
                  setPlayingVideoUrl(feat.data.videoUrl);
                } else {
                  navigateToEntity(
                    feat.data.fallbackType || feat.type,
                    feat.data,
                  );
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  if (hasVideo) {
                    setPlayingVideoUrl(feat.data.videoUrl);
                  } else {
                    navigateToEntity(
                      feat.data.fallbackType || feat.type,
                      feat.data,
                    );
                  }
                }
              }}
              className={cn(
                "relative text-left w-full flex flex-col items-start justify-between rounded-[2rem] p-6 sm:p-8 cursor-pointer group overflow-hidden transition-all hover:-translate-y-1 active:-translate-y-1 active:scale-[0.98] focus:outline-none appearance-none border border-transparent",
                "min-h-[160px] bg-black/5 dark:bg-white/5",
              )}
            >
              <div className="w-full relative z-30 flex flex-col gap-2">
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
                      onClick={(e) => {
                        e.stopPropagation();
                        feat.onTitleClick();
                      }}
                      className="text-left uppercase hover:underline cursor-pointer"
                    >
                      {feat.displayName}
                    </button>
                  ) : (
                    feat.displayName
                  )}
                </div>
              </div>

              <div className="w-full relative z-30 flex items-end justify-between mt-6 sm:mt-8">
                <div className="flex items-center flex-wrap gap-4 sm:gap-6 shrink-0">
                  {feat.metrics.map(
                    (m: { label: string; value: React.ReactNode }, i: number) => {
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
                              "font-black font-mono tabular-nums flex flex-wrap items-center mt-0.5 leading-none break-words w-full max-w-[120px] sm:max-w-[180px] text-zinc-900 dark:text-white",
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
                    },
                  )}
                </div>

                <div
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
    </motion.div>
  );
});
