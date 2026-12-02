import React, { useMemo } from "react";
import { MapPin, Waypoints, Play, ChevronDown, Activity } from "lucide-react";
import { useDataStore } from "../../../store/useDataStore";
import { useAppStore } from "../../../store/useAppStore";
import { useAppNavigation } from "../../../hooks/useDerivedData";
import {
  prefetchChallengeDetail,
  cancelPrefetchChallengeDetail,
  prefetchPlayerDetail,
  cancelPrefetchPlayerDetail,
} from "../../../hooks/useASRData";
import {
  fixCountryEntity,
  getCombinedFlags,
  getSkillRating,
  parseCalendarDate,
} from "../../../lib/asr-utils";
import { PlayerProfile, SkillData } from "../../../types";
import { ASRWeeklyActivityChart } from "../../inspector/ASRWeeklyActivityChart";
import { ASREmptyState } from "../../common/ASREmptyState";
import { ThemeContext } from "../../../theme-context";

interface RecentSetItem extends SkillData {
  timestamp: number;
  region?: string;
}

interface RecentFeedEntry {
  id?: string | number;
  name?: string;
  skillName?: string;
  timeString?: string;
  videoUrl?: string;
  demoVideo?: string;
  athlete?: PlayerProfile;
  challenge?: SkillData;
}

interface HistoryRunEntry {
  date?: string;
  isInterim?: boolean;
}

export const HomeRecentFeeds = React.memo(() => {
    const theme = React.useContext(ThemeContext);
    const masterSkillList = useDataStore((s) => s.masterSkillList);
    const recentFeed = useDataStore((s) => s.recentFeed);
    const weeklySendActivity = useDataStore((s) => s.weeklySendActivity);
    const skillRunsHistory = useDataStore((s) => s.skillRunsHistory);
    const cMet = useDataStore((s) => s.cMet);
    const isLoading = useDataStore((s) => s.isLoading);

    const homeVisibleSets = useAppStore((s) => s.homeVisibleSets);
    const setHomeVisibleSets = useAppStore((s) => s.setHomeVisibleSets);
    const homeVisibleRuns = useAppStore((s) => s.homeVisibleRuns);
    const setHomeVisibleRuns = useAppStore((s) => s.setHomeVisibleRuns);
    const openVideo = useAppStore((s) => s.openVideo);
    const { navigateToEntity } = useAppNavigation();

    // Prefer precomputed weeklySendActivity (always present in lean directory snapshots)
    // and fall back to flattening skillRunsHistory when full state is loaded.
    const allRunsWithDates = useMemo(() => {
      if (Array.isArray(weeklySendActivity) && weeklySendActivity.length > 0) {
        return weeklySendActivity;
      }
      if (!skillRunsHistory) return [];
      return Object.entries(skillRunsHistory).flatMap(([skillKey, sends]) => {
        if (!Array.isArray(sends)) return [];
        const pts = Math.round(
          getSkillRating(cMet?.[skillKey.toUpperCase()] || cMet?.[skillKey] || {}),
        );
        return (sends as HistoryRunEntry[])
          .filter((r): r is HistoryRunEntry & { date: string } => Boolean(r && r.date && !r.isInterim))
          .map((r) => ({
            date: r.date,
            ...(pts > 0 ? { points: pts } : {}),
          }));
      });
    }, [weeklySendActivity, skillRunsHistory, cMet]);

    const allSetsWithDates = useMemo(() => {
      if (!masterSkillList) return [];
      return (masterSkillList as SkillData[])
        .filter((c): c is SkillData & { dateSet: string } => Boolean(c.dateSet))
        .map((c) => {
          const pts = Math.round(getSkillRating(c));
          return {
            date: c.dateSet,
            ...(pts > 0 ? { points: pts } : {}),
          };
        });
    }, [masterSkillList]);

    const recentSets = useMemo(() => {
      if (!masterSkillList || !masterSkillList.length) return [];

      return (masterSkillList as SkillData[])
        .reduce<RecentSetItem[]>((acc, c) => {
          if (c.dateSet) {
            const parsed = parseCalendarDate(c.dateSet);
            if (parsed) {
              acc.push({ ...c, timestamp: parsed.getTime() });
            }
          }
          return acc;
        }, [])
        .sort((a, b) => b.timestamp - a.timestamp)
        .slice(0, 100);
    }, [masterSkillList]);

    return (
      <>
        {/* Unified Sets Section */}
        <div className="mt-6 sm:mt-10 mb-6 sm:mb-10 w-full max-w-4xl mx-auto px-2">
          <div className="flex flex-col bg-white dark:bg-zinc-950/70 border border-black/[0.08] dark:border-white/[0.08] rounded-2xl p-4 sm:p-7 relative overflow-hidden">
            <div className="flex items-center gap-3 mb-6 px-2 sm:px-0">
              <div className="p-2 bg-emerald-500/10 rounded-xl">
                <MapPin className="w-5 h-5 sm:w-6 sm:h-6 text-emerald-500" />
              </div>
              <div className="flex flex-col">
                <h3 className="text-lg sm:text-xl font-display font-black uppercase tracking-tight text-zinc-900 dark:text-white leading-none">
                  Recent Sets
                </h3>
              </div>
            </div>

            <div className="w-full pb-8 mb-6 border-b border-black/5 dark:border-white/5 px-2 sm:px-0">
              <ASRWeeklyActivityChart
                sends={allSetsWithDates}
                type="set"
                themeColor="emerald"
                isLoading={isLoading}
              />
            </div>

            {(isLoading || (recentSets && recentSets.length > 0)) && (
              <div className="flex flex-col gap-3 w-full">
                <div className="relative pl-4 sm:pl-6 sm:pr-2">
                  <div className="absolute top-4 bottom-4 left-[27.5px] sm:left-[39.5px] w-px bg-gradient-to-b from-emerald-500/50 via-emerald-500/20 to-transparent" />

                  <div className="flex flex-col gap-4 relative z-10">
                    {isLoading
                      ? Array.from({ length: 4 }).map((_, idx) => (
                          <div
                            key={idx}
                            className="relative flex items-start gap-4 sm:gap-6 mt-2"
                          >
                            <div className="relative mt-1.5 flex-shrink-0 z-20">
                              <div className="w-6 h-6 sm:w-8 sm:h-8 rounded-full bg-black/5 dark:bg-white/5 border-2 border-black/10 dark:border-white/10 animate-pulse" />
                            </div>
                            <div className="flex-1 bg-black/5 dark:bg-white/5 rounded-2xl p-4 sm:p-5 h-[100px] animate-pulse" />
                          </div>
                        ))
                      : (() => {
                          let currentMonth = "";
                          return recentSets
                            .slice(0, homeVisibleSets)
                            .map((item: RecentSetItem, idx: number) => {
                              const dateObj = new Date(item.timestamp);
                              const dayStr = dateObj.getDate().toString();
                              const monthStr = dateObj.toLocaleString("default", {
                                month: "short",
                              });
                              const isNewMonth =
                                monthStr && monthStr !== currentMonth;
                              if (isNewMonth) {
                                currentMonth = monthStr;
                              }
                              const skillFlag = fixCountryEntity(
                                item.country || "",
                                item.flag || item.region || "",
                              ).flag;

                              return (
                                <React.Fragment key={`set-${item.name}-${idx}`}>
                                  {isNewMonth && (
                                    <div className="relative flex items-center justify-start gap-4 sm:gap-6 mt-1 mb-1">
                                      <div className="relative z-20 flex-shrink-0 flex justify-center w-6 sm:w-8">
                                        <div className="bg-white text-zinc-900 border-zinc-200 dark:border-zinc-800 dark:bg-zinc-800 dark:text-zinc-100 px-3 py-1 rounded-full text-[10px] sm:text-[11px] font-black uppercase tracking-widest shadow-sm border z-30">
                                          {monthStr}
                                        </div>
                                      </div>
                                    </div>
                                  )}
                                  <div className="relative flex items-start gap-4 sm:gap-6 group">
                                    <div className="relative mt-1.5 flex-shrink-0 z-20">
                                      <div className="w-6 h-6 sm:w-8 sm:h-8 rounded-full bg-white dark:bg-zinc-900 border-2 border-zinc-300 dark:border-zinc-700 flex items-center justify-center shadow-[0_0_10px_rgba(0,0,0,0.05)] dark:shadow-[0_0_10px_rgba(255,255,255,0.05)] group-hover:scale-110 transition-all duration-300">
                                        <span className="text-[10px] sm:text-xs font-mono font-black tabular-nums text-zinc-900 dark:text-white">
                                          {dayStr}
                                        </span>
                                      </div>
                                    </div>

                                    <div
                                      className="group/card flex-1 bg-black/[0.02] dark:bg-white/[0.02] rounded-2xl p-4 sm:p-5 hover:bg-black/5 dark:hover:bg-white/5 active:scale-[0.98] active:bg-black/5 dark:active:bg-white/5 transition-all duration-300 cursor-pointer flex flex-row items-center justify-between min-w-0"
                                      onMouseEnter={() => {
                                        if (item.name) {
                                          prefetchChallengeDetail(String(item.name));
                                        }
                                      }}
                                      onMouseLeave={() => {
                                        if (item.name) {
                                          cancelPrefetchChallengeDetail(String(item.name));
                                        }
                                      }}
                                      onClick={() =>
                                        navigateToEntity("challenge", {
                                          name: item.name,
                                          ...item,
                                        })
                                      }
                                      onTouchStart={() => {}}
                                    >
                                      <div className="flex flex-col items-start text-left gap-1 sm:gap-1.5 flex-1 min-w-0 pr-4">
                                        <div className="flex items-center gap-2 max-w-full w-full">
                                          <span className="text-sm sm:text-base font-black text-zinc-900 dark:text-white uppercase transition-colors flex items-center gap-1.5 min-w-0 max-w-full shrink group-hover/card:text-emerald-500 group-has-[.setter-target:hover]/card:!text-zinc-900 dark:group-has-[.setter-target:hover]/card:!text-white group-has-[.location-target:hover]/card:!text-zinc-900 dark:group-has-[.location-target:hover]/card:!text-white">
                                            {skillFlag && (
                                              <span className="text-[12px] opacity-90 shrink-0">
                                                {skillFlag}
                                              </span>
                                            )}
                                            <span className="truncate">
                                              {item.name}
                                            </span>
                                          </span>
                                        </div>
                                        <div className="flex flex-col items-start gap-1 text-[11px] sm:text-xs font-medium text-zinc-500 dark:text-zinc-400 mt-1 max-w-full w-full min-w-0 pr-2">
                                          <div
                                            className="location-target flex items-center gap-1.5 max-w-full min-w-0 hover:text-emerald-500 transition-colors cursor-pointer"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              const locArr = [
                                                item.city,
                                                item.stateProv,
                                                item.country,
                                              ]
                                                .filter(
                                                  (v) =>
                                                    v &&
                                                    v.toUpperCase() !== "UNKNOWN",
                                                )
                                                .join(", ");
                                              if (locArr) {
                                                navigateToEntity("region", {
                                                  name: locArr,
                                                });
                                              }
                                            }}
                                          >
                                            <MapPin className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                                            <span className="truncate uppercase tracking-wider text-[10px] sm:text-[11px]">
                                              {[
                                                item.city,
                                                item.stateProv,
                                                item.country,
                                              ]
                                                .filter(
                                                  (v) =>
                                                    v &&
                                                    v.toUpperCase() !== "UNKNOWN",
                                                )
                                                .join(", ")}
                                            </span>
                                          </div>
                                          <div className="flex items-center gap-1.5 max-w-full min-w-0">
                                            <Waypoints className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                                            <div className="truncate max-w-full text-[10px] sm:text-[11px] uppercase tracking-wider text-zinc-900 dark:text-white">
                                              {(
                                                (Array.isArray(item.leadSetters)
                                                  ? item.leadSetters
                                                  : (
                                                      item.leadSetters ||
                                                      item.setter ||
                                                      "Local Community"
                                                    ).split(",")) as string[]
                                              ).map(
                                                (
                                                  s: string,
                                                  idxSetter: number,
                                                ) => {
                                                  const trimmed = s.trim();
                                                  if (
                                                    trimmed.toUpperCase() ===
                                                    "LOCAL COMMUNITY"
                                                  ) {
                                                    return (
                                                      <span
                                                        key={idxSetter}
                                                        className="uppercase tracking-wider text-[10px] sm:text-[11px] text-zinc-500 dark:text-zinc-400"
                                                      >
                                                        LOCAL COMMUNITY
                                                      </span>
                                                    );
                                                  }
                                                  return (
                                                    <React.Fragment
                                                      key={idxSetter}
                                                    >
                                                      {idxSetter > 0 && (
                                                        <span className="text-zinc-500 dark:text-zinc-400 mr-1">
                                                          ,
                                                        </span>
                                                      )}
                                                      <span
                                                        className="setter-target hover:text-emerald-500 transition-colors cursor-pointer uppercase tracking-wider text-[10px] sm:text-[11px]"
                                                        onMouseEnter={() =>
                                                          prefetchPlayerDetail(
                                                            trimmed,
                                                          )
                                                        }
                                                        onMouseLeave={() =>
                                                          cancelPrefetchPlayerDetail(trimmed)
                                                        }
                                                        onClick={(e) => {
                                                          e.stopPropagation();
                                                          navigateToEntity(
                                                            "setter",
                                                            { name: trimmed },
                                                          );
                                                        }}
                                                      >
                                                        {trimmed.toUpperCase()}
                                                      </span>
                                                    </React.Fragment>
                                                  );
                                                },
                                              )}
                                            </div>
                                          </div>
                                        </div>
                                      </div>

                                      <div className="flex flex-col justify-center items-end shrink-0 pl-2">
                                        <div className="flex items-center justify-center w-[36px] sm:w-[48px] shrink-0">
                                          {(item.videoUrl || item.demoVideo) && (
                                            <button
                                              type="button"
                                              aria-label={`Play demo for ${item.name}`}
                                              className="p-2 sm:p-3 transition-all active:scale-90 text-zinc-500 group-hover/card:text-emerald-500 hover:!text-emerald-500 flex items-center justify-center cursor-pointer"
                                              onClick={(e) => {
                                                e.preventDefault();
                                                e.stopPropagation();
                                                const vid = item.videoUrl || item.demoVideo;
                                                if (vid) openVideo(vid, `${item.name} — Demo`);
                                              }}
                                            >
                                              <Play
                                                className="w-[20px] h-[20px] sm:w-[24px] sm:h-[24px]"
                                                strokeWidth={3}
                                              />
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                    </div>
                                  </div>
                                </React.Fragment>
                              );
                            });
                        })()}
                  </div>

                  {!isLoading &&
                    recentSets &&
                    recentSets.length > homeVisibleSets && (
                      <div className="flex justify-center mt-8">
                        <button
                          type="button"
                          className="group flex flex-col items-center gap-1 px-8 py-3 bg-transparent hover:bg-black/5 dark:hover:bg-white/5 active:bg-black/10 dark:active:bg-white/10 active:scale-[0.98] text-[10px] font-black tracking-widest uppercase text-zinc-400 hover:text-emerald-500 active:text-emerald-500 transition-all duration-300 rounded-2xl"
                          onClick={() =>
                            setHomeVisibleSets(
                              Math.min(
                                homeVisibleSets + 10,
                                100,
                                recentSets.length,
                              ),
                            )
                          }
                          onTouchStart={() => {}}
                        >
                          <ChevronDown className="w-5 h-5 group-hover:translate-y-1 transition-transform" />
                          Load More
                        </button>
                      </div>
                  )}
                </div>
              </div>
            )}
            {!isLoading && (!recentSets || recentSets.length === 0) && (
              <ASREmptyState
                theme={theme}
                title="NO RECENT SETS"
                message="New challenges will appear here once logged."
              />
            )}
          </div>
        </div>

        {/* Unified Sends Section */}
        <div className="mt-6 sm:mt-10 mb-6 sm:mb-10 w-full max-w-4xl mx-auto px-2">
          <div className="flex flex-col bg-white dark:bg-zinc-950/70 border border-black/[0.08] dark:border-white/[0.08] rounded-2xl p-4 sm:p-7 relative overflow-hidden">
            <div className="flex items-center gap-3 mb-6 px-2 sm:px-0">
              <div className="p-2 bg-pink-500/10 rounded-xl">
                <Activity className="w-5 h-5 sm:w-6 sm:h-6 text-pink-500" />
              </div>
              <div className="flex flex-col">
                <h3 className="text-lg sm:text-xl font-display font-black uppercase tracking-tight text-zinc-900 dark:text-white leading-none">
                  Recent Sends
                </h3>
              </div>
            </div>

            <div className="w-full pb-8 mb-6 border-b border-black/5 dark:border-white/5 px-2 sm:px-0">
              <ASRWeeklyActivityChart
                sends={allRunsWithDates}
                type="send"
                themeColor="pink"
                isLoading={isLoading}
              />
            </div>

            {(isLoading || (recentFeed && recentFeed.length > 0)) && (
              <div className="flex flex-col gap-3 w-full">
                <div className="relative pl-4 sm:pl-6 sm:pr-2">
                  <div className="absolute top-4 bottom-4 left-[27.5px] sm:left-[39.5px] w-px bg-gradient-to-b from-pink-500/50 via-pink-500/20 to-transparent" />

                  <div className="flex flex-col gap-4 relative z-10">
                    {isLoading
                      ? Array.from({ length: 4 }).map((_, idx) => (
                          <div
                            key={idx}
                            className="relative flex items-start gap-4 sm:gap-6 mt-2"
                          >
                            <div className="relative mt-1.5 flex-shrink-0 z-20">
                              <div className="w-6 h-6 sm:w-8 sm:h-8 rounded-full bg-black/5 dark:bg-white/5 border-2 border-black/10 dark:border-white/10 animate-pulse" />
                            </div>
                            <div className="flex-1 bg-black/5 dark:bg-white/5 rounded-2xl p-4 sm:p-5 h-[100px] animate-pulse" />
                          </div>
                        ))
                      : (() => {
                          let currentMonth = "";
                          return (recentFeed as RecentFeedEntry[])
                            .slice(0, homeVisibleRuns)
                            .map((item, idx) => {
                              const playerName = String(item.name || "").trim();
                              const skillName = String(
                                item.skillName ||
                                  item.challenge?.name ||
                                  "UNKNOWN CHALLENGE",
                              ).trim();

                              const athleteFlag = getCombinedFlags(
                                item.athlete,
                              ).trim();

                              const dateObj =
                                item.timeString && item.timeString !== "LATEST"
                                  ? parseCalendarDate(item.timeString)
                                  : null;
                              const dayStr =
                                dateObj
                                  ? dateObj.getDate().toString()
                                  : "";
                              const monthStr =
                                dateObj && !isNaN(dateObj.getTime())
                                  ? dateObj.toLocaleString("default", {
                                      month: "short",
                                    })
                                  : "";

                              const isNewMonth =
                                monthStr && monthStr !== currentMonth;
                              if (isNewMonth) {
                                currentMonth = monthStr;
                              }

                              return (
                                <React.Fragment key={`${item.id}-${idx}`}>
                                  {isNewMonth && (
                                    <div className="relative flex items-center justify-start gap-4 sm:gap-6 mt-1 mb-1">
                                      <div className="relative z-20 flex-shrink-0 flex justify-center w-6 sm:w-8">
                                        <div className="bg-white text-zinc-900 border-zinc-200 dark:border-zinc-800 dark:bg-zinc-800 dark:text-zinc-100 px-3 py-1 rounded-full text-[10px] sm:text-[11px] font-black uppercase tracking-widest shadow-sm border z-30">
                                          {monthStr}
                                        </div>
                                      </div>
                                    </div>
                                  )}
                                  <div className="relative flex items-start gap-4 sm:gap-6 group">
                                    <div className="relative mt-1.5 flex-shrink-0 z-20">
                                      <div className="w-6 h-6 sm:w-8 sm:h-8 rounded-full bg-white dark:bg-zinc-900 border-2 border-zinc-300 dark:border-zinc-700 flex items-center justify-center shadow-[0_0_10px_rgba(244,63,94,0.05)] group-hover:scale-110 transition-all duration-300">
                                        {dayStr ? (
                                          <span className="text-[10px] sm:text-xs font-mono font-black tabular-nums text-zinc-900 dark:text-white">
                                            {dayStr}
                                          </span>
                                        ) : (
                                          <Activity className="w-3 h-3 sm:w-4 sm:h-4 text-pink-500/50" />
                                        )}
                                      </div>
                                    </div>

                                    <div
                                      className="group/card flex-1 bg-black/[0.02] dark:bg-white/[0.02] rounded-2xl p-4 sm:p-5 hover:bg-black/5 dark:hover:bg-white/5 active:scale-[0.98] active:bg-black/5 dark:active:bg-white/5 transition-all duration-300 cursor-pointer flex flex-row items-center justify-between min-w-0"
                                      onMouseEnter={() => {
                                        if (item.athlete?.pKey || item.name) {
                                          prefetchPlayerDetail(
                                            String(
                                              item.athlete?.pKey || item.name,
                                            ),
                                          );
                                        }
                                      }}
                                      onMouseLeave={() => {
                                        if (item.athlete?.pKey || item.name) {
                                          cancelPrefetchPlayerDetail(
                                            String(item.athlete?.pKey || item.name),
                                          );
                                        }
                                      }}
                                      onClick={() =>
                                        navigateToEntity(
                                          "player",
                                          item.athlete || { name: item.name },
                                        )
                                      }
                                      onTouchStart={() => {}}
                                    >
                                      <div className="flex flex-col items-start text-left gap-1 sm:gap-1.5 flex-1 min-w-0 pr-4">
                                        <div className="flex items-center gap-2 max-w-full w-full">
                                          <span className="text-sm sm:text-base font-black text-zinc-900 dark:text-white uppercase transition-colors flex items-center gap-1.5 min-w-0 max-w-full shrink group-hover/card:text-pink-500 group-has-[.challenge-target:hover]/card:!text-zinc-900 dark:group-has-[.challenge-target:hover]/card:!text-white">
                                            {athleteFlag && (
                                              <span className="text-[12px] opacity-90 shrink-0">
                                                {athleteFlag}
                                              </span>
                                            )}
                                            <span className="truncate">
                                              {playerName}
                                            </span>
                                          </span>
                                        </div>

                                        <div className="flex flex-col items-start gap-1 text-[11px] sm:text-xs font-medium text-zinc-500 dark:text-zinc-400 mt-1 max-w-full w-full min-w-0 pr-2">
                                          <div className="flex items-center max-w-full min-w-0 -mx-1 px-1 rounded-md">
                                            <div className="challenge-target flex items-baseline min-w-0 max-w-full">
                                              <MapPin className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0 mr-1.5 self-center" />
                                              <span
                                                className="truncate uppercase tracking-wider text-[10px] sm:text-[11px] hover:!text-pink-500 transition-colors cursor-pointer"
                                                onMouseEnter={() =>
                                                  prefetchChallengeDetail(
                                                    skillName,
                                                  )
                                                }
                                                onMouseLeave={() =>
                                                  cancelPrefetchChallengeDetail(skillName)
                                                }
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  navigateToEntity(
                                                    "challenge",
                                                    item.challenge || {
                                                      name: item.skillName,
                                                    },
                                                  );
                                                }}
                                              >
                                                {skillName}
                                              </span>
                                              {item.challenge?.city && (
                                                <span
                                                  className="truncate uppercase tracking-wider text-[10px] sm:text-[11px] text-zinc-500 hover:!text-pink-500 transition-colors cursor-pointer"
                                                  onClick={(e) => {
                                                    e.stopPropagation();
                                                    const locStr = [
                                                      item.challenge?.city,
                                                      item.challenge?.stateProv,
                                                      item.challenge?.country,
                                                    ]
                                                      .filter(
                                                        (v) =>
                                                          v &&
                                                          v.toUpperCase() !== "UNKNOWN",
                                                      )
                                                      .join(", ");
                                                    navigateToEntity("region", {
                                                      name: locStr || item.challenge?.city,
                                                      city: item.challenge?.city,
                                                      country: item.challenge?.country,
                                                    });
                                                  }}
                                                >
                                                  {`, ${item.challenge.city}`}
                                                </span>
                                              )}
                                            </div>
                                          </div>
                                        </div>
                                      </div>

                                      <div className="flex flex-col justify-center items-end shrink-0 pl-2">
                                        <div className="flex items-center justify-center w-[36px] sm:w-[48px] shrink-0">
                                          {(item.videoUrl || item.demoVideo) && (
                                            <button
                                              type="button"
                                              aria-label={`Play send video for ${playerName}`}
                                              className="p-2 sm:p-3 transition-all active:scale-90 text-zinc-500 group-hover/card:text-pink-500 hover:!text-pink-500 flex items-center justify-center cursor-pointer"
                                              onClick={(e) => {
                                                e.preventDefault();
                                                e.stopPropagation();
                                                const vid = item.videoUrl || item.demoVideo;
                                                if (vid) openVideo(vid, `${playerName} — ${skillName}`);
                                              }}
                                            >
                                              <Play
                                                className="w-[20px] h-[20px] sm:w-[24px] sm:h-[24px]"
                                                strokeWidth={3}
                                              />
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                    </div>
                                  </div>
                                </React.Fragment>
                              );
                            });
                        })()}
                  </div>

                  {!isLoading &&
                    recentFeed &&
                    recentFeed.length > homeVisibleRuns && (
                      <div className="flex justify-center mt-8">
                        <button
                          type="button"
                          className="group flex flex-col items-center gap-1 px-8 py-3 bg-transparent hover:bg-black/5 dark:hover:bg-white/5 active:bg-black/10 dark:active:bg-white/10 active:scale-[0.98] text-[10px] font-black tracking-widest uppercase text-zinc-400 hover:text-pink-500 active:text-pink-500 transition-all duration-300 rounded-2xl"
                          onClick={() =>
                            setHomeVisibleRuns(
                              Math.min(
                                homeVisibleRuns + 10,
                                100,
                                recentFeed.length,
                              ),
                            )
                          }
                          onTouchStart={() => {}}
                        >
                          <ChevronDown className="w-5 h-5 group-hover:translate-y-1 transition-transform" />
                          Load More
                        </button>
                      </div>
                  )}
                </div>
              </div>
            )}
            {!isLoading && (!recentFeed || recentFeed.length === 0) && (
              <ASREmptyState
                theme={theme}
                title="NO RECENT SENDS"
                message="Verified sends will appear here once logged."
              />
            )}
          </div>
        </div>
      </>
    );
  });
