import React, { useMemo, useRef, useState } from "react";
import { Play, ArrowUpRight } from "lucide-react";
import { useDataStore } from "../../../store/useDataStore";
import { useAppStore, type VideoQueueItem } from "../../../store/useAppStore";
import { useAppNavigation } from "../../../hooks/useDerivedData";
import {
  prefetchPlayerDetail,
  cancelPrefetchPlayerDetail,
  prefetchChallengeDetail,
  cancelPrefetchChallengeDetail,
} from "../../../hooks/useASRData";
import {
  cn,
  formatLocation,
  getCombinedFlags,
  getSkillTierConfig,
  isPlaceholderPlayer,
  recordDriveVideoAspect,
  resolveVideoThumbnailUrl,
} from "../../../lib/asr-utils";
import { InspectorSegmentedControl } from "../../common/ASRPrimitives";
import { PlayerProfile, SkillData } from "../../../types";
import { FEATURED_DATE_OVERRIDES } from "./featuredOverrides";

type SendTuple = [string, number, string?, string?, string?];
type SpotlightTab = "send" | "player" | "challenge";

interface BestPlayerSend {
  videoUrl: string;
  challengeName: string;
  lvl: number;
}

interface FeaturedPlayer extends PlayerProfile {
  _gRank?: number | string;
  _bestSend?: BestPlayerSend | null;
}

interface FeaturedSend {
  athleteName: string;
  playerObj: PlayerProfile | { name: string; pKey: string };
  lvl: number;
  videoUrl: string;
  skillName: string;
  challenge: SkillData;
}

const SPOTLIGHT_TABS: ReadonlyArray<{ value: SpotlightTab; label: string }> = [
  { value: "send", label: "SEND" },
  { value: "player", label: "PLAYER" },
  { value: "challenge", label: "CHALLENGE" },
];

const VideoPreviewStage = React.memo(
  ({
    videoUrl,
    ariaLabel,
    onPlay,
  }: {
    videoUrl: string;
    ariaLabel: string;
    onPlay: () => void;
  }) => {
    const posterUrl = resolveVideoThumbnailUrl(videoUrl, "lg");
    const [failedUrl, setFailedUrl] = useState<string | null>(null);
    const imgFailed = failedUrl === posterUrl;

    return (
      <button
        type="button"
        onClick={onPlay}
        aria-label={ariaLabel}
        className="group/vid relative w-full aspect-video rounded-xl overflow-hidden bg-zinc-950 border border-white/[0.08] flex items-center justify-center cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        {posterUrl && !imgFailed ? (
          <img
            src={posterUrl}
            alt={ariaLabel}
            referrerPolicy="no-referrer"
            loading="lazy"
            onLoad={(e) => {
              recordDriveVideoAspect(
                videoUrl,
                e.currentTarget.naturalWidth,
                e.currentTarget.naturalHeight,
              );
            }}
            onError={() => setFailedUrl(posterUrl)}
            className="absolute inset-0 w-full h-full object-cover transition-transform duration-300 group-hover/vid:scale-[1.02]"
          />
        ) : (
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(59,130,246,0.22),rgba(9,9,11,0.96))]"
          />
        )}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-black/25 group-hover/vid:bg-black/15 transition-colors"
        />
        {/* Strictly centered play button only — zero text overlays over the video frame */}
        <span
          aria-hidden="true"
          className="relative z-10 w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-black/70 group-hover/vid:bg-blue-600 border border-white/25 flex items-center justify-center text-white shadow-2xl transition-all duration-150 group-hover/vid:scale-105 group-active/vid:scale-95"
        >
          <Play size={24} className="fill-current ml-0.5" />
        </span>
      </button>
    );
  },
);

export const HomeSpotlights = React.memo(
  ({ theme = "dark" }: { theme?: "light" | "dark" }) => {
    const isDark = theme === "dark";
    const playerList_M_AT = useDataStore((s) => s.playerList_M_AT);
    const playerList_F_AT = useDataStore((s) => s.playerList_F_AT);
    const skillList_AT = useDataStore((s) => s.skillList_AT);
    const dnMap = useDataStore((s) => s.dnMap);
    const openVideo = useAppStore((s) => s.openVideo);
    const { navigateToEntity } = useAppNavigation();

    const [activeTab, setActiveTab] = useState<SpotlightTab>("send");
    const touchStartXRef = useRef<number | null>(null);

    const {
      topPlayer,
      topSkill,
      topSkillVideoUrl,
      topSkillVideoLabel,
      dailyRecord,
    } = useMemo(() => {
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
      ].filter(
        (p) => p && !p.isDivider && (p.isQualified || p.currentRank !== "UR"),
      );

      const uniquePlayersMap = new Map<string, PlayerProfile>();
      combinedP.forEach((p) => {
        if (p && p.pKey && !uniquePlayersMap.has(p.pKey)) {
          uniquePlayersMap.set(p.pKey, p);
        }
      });

      const sortedSkills = [...(skillList_AT || [])].sort(
        (a, b) =>
          (b.totalAllTimeRuns || b.totalRuns || 0) -
          (a.totalAllTimeRuns || a.totalRuns || 0),
      );

      // Index each player's highest-LVL verified send with video proof
      const bestVideoByPlayer = new Map<string, BestPlayerSend>();
      const allValidRuns: Array<{
        send: SendTuple;
        challenge: SkillData;
        gender: "M" | "F";
      }> = [];

      sortedSkills.forEach((c) => {
        const lvl = Math.round(Number(c.points || c.difficulty || 0));
        const atM = (c.allTimeAthletesM || []) as SendTuple[];
        const atF = (c.allTimeAthletesF || []) as SendTuple[];

        const inspectSend = (send: SendTuple, gender: "M" | "F") => {
          if (!send || !send[0] || !send[2]) return;
          const pKey = send[0];
          const videoUrl = String(send[2]).trim();
          if (!videoUrl) return;
          if (uniquePlayersMap.has(pKey)) {
            allValidRuns.push({ send, challenge: c, gender });
          }
          const prev = bestVideoByPlayer.get(pKey);
          if (!prev || lvl > prev.lvl) {
            bestVideoByPlayer.set(pKey, {
              videoUrl,
              challengeName: String(c.name || ""),
              lvl,
            });
          }
        };

        atM.forEach((send) => inspectSend(send, "M"));
        atF.forEach((send) => inspectSend(send, "F"));
      });

      const allQualifiedPlayers = Array.from(uniquePlayersMap.values());
      const videoBackedPlayers = allQualifiedPlayers.filter((p) =>
        bestVideoByPlayer.has(p.pKey),
      );
      const playerPool =
        videoBackedPlayers.length > 0 ? videoBackedPlayers : allQualifiedPlayers;

      let pOfDay: FeaturedPlayer | null = null;
      if (playerPool.length > 0) {
        let chosenPlayer: PlayerProfile;
        if (dateOverride?.playerMatch) {
          const needle = dateOverride.playerMatch.toLowerCase();
          const forcedPlayer = playerPool.find((p) =>
            p.name?.toLowerCase().includes(needle),
          );
          chosenPlayer =
            forcedPlayer ||
            playerPool[sRandom(seedStr + "feature_player", playerPool.length)];
        } else {
          chosenPlayer =
            playerPool[sRandom(seedStr + "feature_player", playerPool.length)];
        }
        const atPool =
          chosenPlayer.gender === "F" ? playerList_F_AT : playerList_M_AT;
        const atMatch = atPool?.find(
          (p) => !p.isDivider && p.pKey === chosenPlayer.pKey,
        );
        pOfDay = {
          ...chosenPlayer,
          _gRank:
            (atMatch && atMatch.currentRank !== "UR"
              ? atMatch.currentRank
              : undefined) ??
            chosenPlayer.currentRank ??
            "UR",
          _bestSend: bestVideoByPlayer.get(chosenPlayer.pKey) || null,
        };
      }

      let cOfDay: SkillData | null = null;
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
        if (
          dateOverride?.challengeTerms &&
          dateOverride.challengeTerms.length > 0
        ) {
          const forcedSkill = sortedSkills.find((c) => {
            const lower = (c.name || "").toLowerCase();
            return dateOverride.challengeTerms!.every((t) =>
              lower.includes(t.toLowerCase()),
            );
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

      let cVideoUrl = "";
      let cVideoLabel = "Demo";
      if (cOfDay) {
        const cSends = [
          ...((cOfDay.allTimeAthletesM || []) as SendTuple[]),
          ...((cOfDay.allTimeAthletesF || []) as SendTuple[]),
        ];
        const firstSendTuple = cSends.find((s) => s && s[2]);
        const sendVid = firstSendTuple?.[2];
        const sendAthleteKey = firstSendTuple?.[0] || "";
        const sendAthleteName = sendAthleteKey
          ? (dnMap && dnMap[sendAthleteKey]) || sendAthleteKey
          : "";
        if (cOfDay.firstRunVideoUrl) {
          cVideoUrl = String(cOfDay.firstRunVideoUrl).trim();
          const matchedSender = cSends.find(
            (s) => s && String(s[2] || "").trim() === cVideoUrl,
          );
          const matchedName = matchedSender?.[0]
            ? (dnMap && dnMap[matchedSender[0]]) || matchedSender[0]
            : "";
          cVideoLabel = matchedName ? `1st Send (${matchedName})` : "1st Send";
        } else if (sendVid) {
          cVideoUrl = String(sendVid).trim();
          cVideoLabel = sendAthleteName ? `Send (${sendAthleteName})` : "Send";
        } else {
          cVideoUrl = String(cOfDay.demoVideo || cOfDay.videoUrl || "").trim();
          cVideoLabel = "Demo";
        }
      }

      let rOfDay: FeaturedSend | null = null;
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
          lvl,
          videoUrl: String(bestRun[2] || ""),
          skillName: `${cFlagFmt}${targetSkill.name}`,
          challenge: targetSkill,
        };
      }

      return {
        topPlayer: pOfDay,
        topSkill: cOfDay,
        topSkillVideoUrl: cVideoUrl,
        topSkillVideoLabel: cVideoLabel,
        dailyRecord: rOfDay,
      };
    }, [playerList_M_AT, playerList_F_AT, skillList_AT, dnMap]);

    const availableTabs = useMemo(
      () =>
        SPOTLIGHT_TABS.filter(
          (t) =>
            (t.value === "send" && Boolean(dailyRecord)) ||
            (t.value === "player" && Boolean(topPlayer)) ||
            (t.value === "challenge" && Boolean(topSkill)),
        ),
      [dailyRecord, topPlayer, topSkill],
    );

    const { spotlightQueue, queueIndexByTab } = useMemo(() => {
      const queue: VideoQueueItem[] = [];
      const idxMap: Partial<Record<SpotlightTab, number>> = {};

      if (dailyRecord?.videoUrl) {
        idxMap.send = queue.length;
        queue.push({
          url: dailyRecord.videoUrl,
          title: `${dailyRecord.playerObj.name} — ${dailyRecord.challenge.name || dailyRecord.skillName}`,
          subtitle: "Send of the Day",
        });
      }
      if (topPlayer?._bestSend?.videoUrl) {
        idxMap.player = queue.length;
        queue.push({
          url: topPlayer._bestSend.videoUrl,
          title: `${topPlayer.name} — ${topPlayer._bestSend.challengeName}`,
          subtitle: "Player of the Day",
        });
      }
      if (topSkill && topSkillVideoUrl) {
        idxMap.challenge = queue.length;
        queue.push({
          url: topSkillVideoUrl,
          title: `${topSkill.name} — ${topSkillVideoLabel}`,
          subtitle: "Challenge of the Day",
        });
      }

      return { spotlightQueue: queue, queueIndexByTab: idxMap };
    }, [dailyRecord, topPlayer, topSkill, topSkillVideoUrl, topSkillVideoLabel]);

    if (availableTabs.length === 0) return null;

    const currentTab: SpotlightTab = availableTabs.some(
      (t) => t.value === activeTab,
    )
      ? activeTab
      : availableTabs[0].value;

    const handleTouchStart = (e: React.TouchEvent) => {
      touchStartXRef.current = e.touches[0]?.clientX ?? null;
    };

    const handleTouchEnd = (e: React.TouchEvent) => {
      if (touchStartXRef.current === null || availableTabs.length <= 1) return;
      const endX = e.changedTouches[0]?.clientX ?? touchStartXRef.current;
      const dx = endX - touchStartXRef.current;
      touchStartXRef.current = null;
      if (Math.abs(dx) < 48) return;
      const idx = availableTabs.findIndex((t) => t.value === currentTab);
      if (idx === -1) return;
      const nextIdx =
        dx < 0
          ? (idx + 1) % availableTabs.length
          : (idx - 1 + availableTabs.length) % availableTabs.length;
      setActiveTab(availableTabs[nextIdx].value);
    };

    const kickerLabel =
      currentTab === "send"
        ? "Send of the Day"
        : currentTab === "player"
          ? "Player of the Day"
          : "Challenge of the Day";

    return (
      <section
        aria-label="Daily Spotlight"
        className="w-full max-w-4xl mx-auto px-2"
      >
        <div
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          className={cn(
            "rounded-2xl border p-3.5 sm:p-4 flex flex-col gap-3 transition-colors",
            isDark
              ? "bg-zinc-950/70 border-white/[0.08]"
              : "bg-white border-black/[0.08]",
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-1.5 h-4 rounded-full bg-blue-500 shrink-0" aria-hidden="true" />
              <span className="text-[11px] font-display font-black uppercase tracking-widest leading-snug text-zinc-900 dark:text-white">
                {kickerLabel}
              </span>
            </div>

            {availableTabs.length > 1 && (
              <InspectorSegmentedControl
                options={availableTabs}
                value={currentTab}
                onChange={setActiveTab}
                theme={theme}
                ariaLabel="Daily spotlight category"
                size="sm"
              />
            )}
          </div>

          {currentTab === "send" && dailyRecord && (
            <div className="flex flex-col gap-3">
              {dailyRecord.videoUrl && (
                <VideoPreviewStage
                  key={dailyRecord.videoUrl}
                  videoUrl={dailyRecord.videoUrl}
                  ariaLabel={`Play Send of the Day: ${dailyRecord.playerObj.name} on ${dailyRecord.challenge.name}`}
                  onPlay={() =>
                    openVideo(
                      dailyRecord.videoUrl,
                      `${dailyRecord.playerObj.name} — ${dailyRecord.challenge.name || dailyRecord.skillName}`,
                      spotlightQueue.length > 1 ? spotlightQueue : undefined,
                      queueIndexByTab.send,
                    )
                  }
                />
              )}

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0">
                  <button
                    type="button"
                    onMouseEnter={() => {
                      if (dailyRecord.playerObj.pKey) {
                        prefetchPlayerDetail(dailyRecord.playerObj.pKey);
                      }
                    }}
                    onMouseLeave={() => cancelPrefetchPlayerDetail()}
                    onClick={() =>
                      navigateToEntity(
                        "player",
                        dailyRecord.playerObj as unknown as Record<string, unknown>,
                      )
                    }
                    className={cn(
                      "font-display text-lg sm:text-xl font-black uppercase tracking-tight text-left hover:text-blue-500 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded",
                      isDark ? "text-white" : "text-zinc-900",
                    )}
                  >
                    {dailyRecord.athleteName}
                  </button>

                  <div
                    className={cn(
                      "mt-0.5 flex flex-wrap items-center gap-1.5 text-xs font-mono tabular-nums",
                      isDark ? "text-zinc-400" : "text-zinc-600",
                    )}
                  >
                    <button
                      type="button"
                      onMouseEnter={() => {
                        if (dailyRecord.challenge.name) {
                          prefetchChallengeDetail(dailyRecord.challenge.name);
                        }
                      }}
                      onMouseLeave={() => cancelPrefetchChallengeDetail()}
                      onClick={() =>
                        navigateToEntity(
                          "challenge",
                          dailyRecord.challenge as unknown as Record<string, unknown>,
                        )
                      }
                      className="font-bold uppercase hover:text-blue-500 hover:underline cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
                    >
                      {dailyRecord.skillName}
                    </button>
                    <span aria-hidden="true" className="opacity-45">
                      /
                    </span>
                    <span
                      className={cn(
                        "font-bold",
                        isDark
                          ? getSkillTierConfig(dailyRecord.lvl).textDarkCls
                          : getSkillTierConfig(dailyRecord.lvl).textLightCls,
                      )}
                    >
                      {dailyRecord.lvl > 0
                        ? `LVL ${dailyRecord.lvl} ${getSkillTierConfig(dailyRecord.lvl).tierName}`
                        : "UNRATED"}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    navigateToEntity(
                      "challenge",
                      dailyRecord.challenge as unknown as Record<string, unknown>,
                    )
                  }
                  className={cn(
                    "min-h-[44px] sm:min-h-[36px] px-3 rounded-xl border text-[11px] font-display font-black uppercase tracking-wider inline-flex items-center justify-center gap-1 shrink-0 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap",
                    isDark
                      ? "border-white/10 text-zinc-200 hover:bg-white/[0.06]"
                      : "border-black/10 text-zinc-800 hover:bg-black/[0.04]",
                  )}
                >
                  <span>Challenge</span>
                  <ArrowUpRight size={13} />
                </button>
              </div>
            </div>
          )}

          {currentTab === "player" && topPlayer && (
            <div className="flex flex-col gap-3">
              {topPlayer._bestSend?.videoUrl && (
                <VideoPreviewStage
                  key={topPlayer._bestSend.videoUrl}
                  videoUrl={topPlayer._bestSend.videoUrl}
                  ariaLabel={`Play ${topPlayer.name} send on ${topPlayer._bestSend.challengeName}`}
                  onPlay={() =>
                    openVideo(
                      topPlayer._bestSend!.videoUrl,
                      `${topPlayer.name} — ${topPlayer._bestSend!.challengeName}`,
                      spotlightQueue.length > 1 ? spotlightQueue : undefined,
                      queueIndexByTab.player,
                    )
                  }
                />
              )}

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0">
                  <button
                    type="button"
                    onMouseEnter={() =>
                      prefetchPlayerDetail(
                        String(topPlayer.pKey || topPlayer.name || ""),
                      )
                    }
                    onMouseLeave={() => cancelPrefetchPlayerDetail()}
                    onClick={() =>
                      navigateToEntity(
                        "player",
                        topPlayer as unknown as Record<string, unknown>,
                      )
                    }
                    className={cn(
                      "font-display text-lg sm:text-xl font-black uppercase tracking-tight text-left hover:text-blue-500 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded",
                      isDark ? "text-white" : "text-zinc-900",
                    )}
                  >
                    {getCombinedFlags(topPlayer).trim()}{" "}
                    {topPlayer.name}
                  </button>

                  <div
                    className={cn(
                      "mt-0.5 flex flex-wrap items-center gap-1.5 text-xs font-mono tabular-nums",
                      isDark ? "text-zinc-400" : "text-zinc-600",
                    )}
                  >
                    <span>
                      {topPlayer._gRank && topPlayer._gRank !== "UR"
                        ? `#${topPlayer._gRank}`
                        : "UR"}
                    </span>
                    <span aria-hidden="true" className="opacity-45">
                      /
                    </span>
                    <span
                      className={cn(
                        "font-bold",
                        isDark ? "text-blue-400" : "text-blue-700",
                      )}
                    >
                      {Number(topPlayer.rating || 0).toFixed(2)} RTG
                    </span>
                    <span aria-hidden="true" className="opacity-45">
                      /
                    </span>
                    <span>{Number(topPlayer.pts || 0).toFixed(2)} PTS</span>
                    <span aria-hidden="true" className="opacity-45">
                      /
                    </span>
                    <span>{Math.round(Number(topPlayer.sends || 0))} SENDS</span>
                  </div>

                  {topPlayer._bestSend?.challengeName && (
                    <div
                      className={cn(
                        "mt-1 flex flex-wrap items-center gap-1.5 text-[11px] font-mono tabular-nums",
                        isDark ? "text-zinc-400" : "text-zinc-600",
                      )}
                    >
                      <span className="uppercase opacity-70">Featured send:</span>
                      <button
                        type="button"
                        onMouseEnter={() =>
                          prefetchChallengeDetail(
                            topPlayer._bestSend!.challengeName,
                          )
                        }
                        onMouseLeave={() =>
                          cancelPrefetchChallengeDetail(
                            topPlayer._bestSend!.challengeName,
                          )
                        }
                        onFocus={() =>
                          prefetchChallengeDetail(
                            topPlayer._bestSend!.challengeName,
                          )
                        }
                        onClick={() =>
                          navigateToEntity("challenge", {
                            name: topPlayer._bestSend!.challengeName,
                          })
                        }
                        className={cn(
                          "relative font-bold uppercase hover:text-blue-500 hover:underline underline-offset-4 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded after:content-[''] after:absolute after:-inset-y-2.5 after:-inset-x-1",
                          isDark ? "text-zinc-200" : "text-zinc-800",
                        )}
                      >
                        {topPlayer._bestSend.challengeName}
                      </button>
                      {topPlayer._bestSend.lvl > 0 && (
                        <>
                          <span aria-hidden="true" className="opacity-45">
                            /
                          </span>
                          <span
                            className={cn(
                              "font-bold",
                              isDark
                                ? getSkillTierConfig(topPlayer._bestSend.lvl)
                                    .textDarkCls
                                : getSkillTierConfig(topPlayer._bestSend.lvl)
                                    .textLightCls,
                            )}
                          >
                            LVL {topPlayer._bestSend.lvl}
                          </span>
                        </>
                      )}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() =>
                    navigateToEntity(
                      "player",
                      topPlayer as unknown as Record<string, unknown>,
                    )
                  }
                  className={cn(
                    "min-h-[44px] sm:min-h-[36px] px-3 rounded-xl border text-[11px] font-display font-black uppercase tracking-wider inline-flex items-center justify-center gap-1 shrink-0 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap",
                    isDark
                      ? "border-white/10 text-zinc-200 hover:bg-white/[0.06]"
                      : "border-black/10 text-zinc-800 hover:bg-black/[0.04]",
                  )}
                >
                  <span>Profile</span>
                  <ArrowUpRight size={13} />
                </button>
              </div>
            </div>
          )}

          {currentTab === "challenge" && topSkill && (
            <div className="flex flex-col gap-3">
              {topSkillVideoUrl && (
                <VideoPreviewStage
                  key={topSkillVideoUrl}
                  videoUrl={topSkillVideoUrl}
                  ariaLabel={`Play ${topSkillVideoLabel.toLowerCase()} for ${topSkill.name}`}
                  onPlay={() =>
                    openVideo(
                      topSkillVideoUrl,
                      `${topSkill.name} — ${topSkillVideoLabel}`,
                      spotlightQueue.length > 1 ? spotlightQueue : undefined,
                      queueIndexByTab.challenge,
                    )
                  }
                />
              )}

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0">
                  <button
                    type="button"
                    onMouseEnter={() =>
                      prefetchChallengeDetail(String(topSkill.name || ""))
                    }
                    onMouseLeave={() => cancelPrefetchChallengeDetail()}
                    onClick={() =>
                      navigateToEntity(
                        "challenge",
                        topSkill as unknown as Record<string, unknown>,
                      )
                    }
                    className={cn(
                      "font-display text-lg sm:text-xl font-black uppercase tracking-tight text-left hover:text-blue-500 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded",
                      isDark ? "text-white" : "text-zinc-900",
                    )}
                  >
                    {getCombinedFlags(topSkill).trim()} {topSkill.name}
                  </button>

                  <div
                    className={cn(
                      "mt-0.5 flex flex-wrap items-center gap-1.5 text-xs font-mono tabular-nums",
                      isDark ? "text-zinc-400" : "text-zinc-600",
                    )}
                  >
                    {(() => {
                      const lvl = Math.round(
                        Number(topSkill.points || topSkill.difficulty || 0),
                      );
                      const tier = getSkillTierConfig(lvl);
                      const loc = formatLocation({
                        city: topSkill.city,
                        stateProv: topSkill.stateProv,
                        country: topSkill.country,
                      });
                      const sendsCount = Math.round(
                        Number(topSkill.totalAllTimeRuns || topSkill.totalRuns || 0),
                      );
                      return (
                        <>
                          <span
                            className={cn(
                              "font-bold",
                              isDark ? tier.textDarkCls : tier.textLightCls,
                            )}
                          >
                            {lvl > 0 ? `LVL ${lvl} ${tier.tierName}` : "UNRATED"}
                          </span>
                          <span aria-hidden="true" className="opacity-45">
                            /
                          </span>
                          <span>{sendsCount} SENDS</span>
                          {loc && (
                            <>
                              <span aria-hidden="true" className="opacity-45">
                                /
                              </span>
                              <span className="uppercase">{loc}</span>
                            </>
                          )}
                        </>
                      );
                    })()}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    navigateToEntity(
                      "challenge",
                      topSkill as unknown as Record<string, unknown>,
                    )
                  }
                  className={cn(
                    "min-h-[44px] sm:min-h-[36px] px-3 rounded-xl border text-[11px] font-display font-black uppercase tracking-wider inline-flex items-center justify-center gap-1 shrink-0 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap",
                    isDark
                      ? "border-white/10 text-zinc-200 hover:bg-white/[0.06]"
                      : "border-black/10 text-zinc-800 hover:bg-black/[0.04]",
                  )}
                >
                  <span>Inspect</span>
                  <ArrowUpRight size={13} />
                </button>
              </div>
            </div>
          )}
        </div>
      </section>
    );
  },
);
