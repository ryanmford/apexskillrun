import React, { useMemo, useState } from "react";
import { MapPin, Waypoints, ChevronDown, Activity } from "lucide-react";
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
  cn,
  fixCountryEntity,
  getCombinedFlags,
  getSkillRating,
  getSkillTierConfig,
  isSafeHttpUrl,
  parseCalendarDate,
  splitPersonList,
} from "../../../lib/asr-utils";
import { PlayerProfile, SkillData } from "../../../types";
import { ASRWeeklyActivityChart } from "../../inspector/ASRWeeklyActivityChart";
import { InspectorSegmentedControl } from "../../common/ASRPrimitives";
import { ASREmptyState } from "../../common/ASREmptyState";
import { ASRVideoThumb } from "../../common/ASRVideoThumb";
import { getListFrameClass } from "../../list/list-shared";
import { ThemeContext } from "../../../theme-context";

type ActivityTab = "sends" | "sets";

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

const ACTIVITY_TABS: ReadonlyArray<{ value: ActivityTab; label: string }> = [
  { value: "sends", label: "SENDS" },
  { value: "sets", label: "SETS" },
];

export const HomeRecentFeeds = React.memo(() => {
  const theme = React.useContext(ThemeContext);
  const isDark = theme === "dark";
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

  const [tab, setTab] = useState<ActivityTab>("sends");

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
        getSkillRating(
          cMet?.[skillKey.toUpperCase()] || cMet?.[skillKey] || {},
        ),
      );
      return (sends as HistoryRunEntry[])
        .filter((r): r is HistoryRunEntry & { date: string } =>
          Boolean(r && r.date && !r.isInterim),
        )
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

  const listFrameCls = getListFrameClass(isDark, { divide: true });

  const renderSkeletonRows = () => (
    <div className={listFrameCls}>
      {Array.from({ length: 4 }).map((_, idx) => (
        <div
          key={idx}
          className="flex items-center justify-between gap-3 px-3.5 py-3"
        >
          <div className="w-10 h-8 rounded-md bg-black/5 dark:bg-white/5 animate-pulse shrink-0" />
          <div className="flex-1 space-y-1.5">
            <div className="h-4 w-36 rounded bg-black/5 dark:bg-white/5 animate-pulse" />
            <div className="h-3 w-48 rounded bg-black/5 dark:bg-white/5 animate-pulse" />
          </div>
          <div className="w-16 h-11 rounded-lg bg-black/5 dark:bg-white/5 animate-pulse shrink-0" />
        </div>
      ))}
    </div>
  );

  const renderSendsFeed = () => {
    if (!isLoading && (!recentFeed || recentFeed.length === 0)) {
      return (
        <ASREmptyState
          theme={theme}
          title="NO RECENT SENDS"
          message="Verified sends will appear here once logged."
        />
      );
    }

    if (isLoading) return renderSkeletonRows();

    const visibleSends = (recentFeed as RecentFeedEntry[]).slice(
      0,
      homeVisibleRuns,
    );
    const seenSendVideoUrls = new Set<string>();
    const sendsVideoQueue = visibleSends
      .map((entry) => {
        const url = String(entry.videoUrl || "").trim();
        if (!url || !isSafeHttpUrl(url) || seenSendVideoUrls.has(url)) return null;
        seenSendVideoUrls.add(url);
        const pName = String(entry.name || "").trim();
        const sName = String(
          entry.skillName || entry.challenge?.name || "UNKNOWN CHALLENGE",
        ).trim();
        return {
          url,
          title: `${pName} — ${sName}`,
          subtitle: entry.timeString && entry.timeString !== "LATEST" ? entry.timeString : null,
        };
      })
      .filter((q): q is { url: string; title: string; subtitle: string | null } => q !== null);

    return (
      <div className="flex flex-col gap-3 w-full">
        <div className={listFrameCls}>
          {visibleSends.map((item, idx) => {
              const playerName = String(item.name || "").trim();
              const skillName = String(
                item.skillName || item.challenge?.name || "UNKNOWN CHALLENGE",
              ).trim();

              const athleteFlag = getCombinedFlags(item.athlete).trim();
              const dateObj =
                item.timeString && item.timeString !== "LATEST"
                  ? parseCalendarDate(item.timeString)
                  : null;
              const dayStr = dateObj
                ? String(dateObj.getDate()).padStart(2, "0")
                : "";
              const monthStr =
                dateObj && !isNaN(dateObj.getTime())
                  ? dateObj
                      .toLocaleString("en-US", { month: "short" })
                      .toUpperCase()
                  : "";

              const lvl = Math.round(
                getSkillRating(
                  item.challenge ||
                    cMet?.[skillName.toUpperCase()] ||
                    cMet?.[skillName] ||
                    {},
                ),
              );
              const tier = getSkillTierConfig(lvl);

              // Strictly gate on send's own verified safe HTTP videoUrl (never challenge demoVideo)
              const rawSendVideoUrl = String(item.videoUrl || "").trim();
              const sendVideoUrl = isSafeHttpUrl(rawSendVideoUrl) ? rawSendVideoUrl : "";

              return (
                <div
                  key={`${item.id}-${idx}`}
                  className={cn(
                    "group/card px-3 sm:px-4 py-2.5 sm:py-3 flex items-center justify-between gap-3 transition-colors cursor-pointer",
                    isDark ? "hover:bg-white/[0.04]" : "hover:bg-black/[0.03]",
                  )}
                  onMouseEnter={() => {
                    if (item.athlete?.pKey || item.name) {
                      prefetchPlayerDetail(
                        String(item.athlete?.pKey || item.name),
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
                >
                  <div className="w-10 shrink-0 flex flex-col items-center justify-center text-center leading-none">
                    {dayStr && monthStr ? (
                      <>
                        <span className="text-[9px] font-mono font-bold uppercase tracking-wider text-zinc-500">
                          {monthStr}
                        </span>
                        <span className="mt-0.5 text-xs sm:text-[13px] font-mono font-black tabular-nums text-zinc-900 dark:text-zinc-100">
                          {dayStr}
                        </span>
                      </>
                    ) : (
                      <Activity className="w-3.5 h-3.5 text-blue-500/70" />
                    )}
                  </div>

                  <div className="flex flex-col items-start text-left gap-0.5 flex-1 min-w-0">
                    <span className="text-sm sm:text-[15px] font-display font-black text-zinc-900 dark:text-white uppercase transition-colors flex items-center gap-1.5 min-w-0 max-w-full group-hover/card:text-blue-500 group-has-[.challenge-target:hover]/card:!text-zinc-900 dark:group-has-[.challenge-target:hover]/card:!text-white">
                      {athleteFlag && (
                        <span className="text-[12px] opacity-90 shrink-0">
                          {athleteFlag}
                        </span>
                      )}
                      <span className="truncate">{playerName}</span>
                    </span>

                    <div className="challenge-target flex items-center gap-1.5 min-w-0 max-w-full text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                      {lvl > 0 && (
                        <span
                          className={cn(
                            "font-mono text-[10px] font-black tabular-nums uppercase shrink-0",
                            isDark ? tier.textDarkCls : tier.textLightCls,
                          )}
                        >
                          LVL {lvl}
                        </span>
                      )}
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 min-w-0 uppercase tracking-wider text-[10px] sm:text-[11px] hover:!text-blue-500 transition-colors cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                        onMouseEnter={() => prefetchChallengeDetail(skillName)}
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
                        <MapPin className="w-3 h-3 shrink-0" />
                        <span className="truncate">{skillName}</span>
                      </button>
                    </div>
                  </div>

                  {sendVideoUrl && (
                    <ASRVideoThumb
                      videoUrl={sendVideoUrl}
                      size="md"
                      ariaLabel={`Play send video for ${playerName} on ${skillName}`}
                      accent="blue"
                      onPlay={() => {
                        const title = `${playerName} — ${skillName}`;
                        const qIdx = sendsVideoQueue.findIndex(
                          (q) => q.url === sendVideoUrl,
                        );
                        openVideo(
                          sendVideoUrl,
                          title,
                          sendsVideoQueue,
                          qIdx >= 0 ? qIdx : undefined,
                        );
                      }}
                    />
                  )}
                </div>
              );
            })}
        </div>

        {recentFeed && recentFeed.length > homeVisibleRuns && (
          <div className="flex justify-center mt-1">
            <button
              type="button"
              className="min-h-[44px] group inline-flex items-center gap-1.5 px-5 py-2 bg-transparent hover:bg-black/5 dark:hover:bg-white/5 text-[10px] font-black tracking-widest uppercase text-zinc-400 hover:text-blue-500 transition-colors rounded-xl cursor-pointer"
              onClick={() =>
                setHomeVisibleRuns(
                  Math.min(homeVisibleRuns + 10, 100, recentFeed.length),
                )
              }
            >
              <ChevronDown className="w-4 h-4 group-hover:translate-y-0.5 transition-transform" />
              <span>Load More Sends</span>
            </button>
          </div>
        )}
      </div>
    );
  };

  const renderSetsFeed = () => {
    if (!isLoading && (!recentSets || recentSets.length === 0)) {
      return (
        <ASREmptyState
          theme={theme}
          title="NO RECENT SETS"
          message="New challenges will appear here once logged."
        />
      );
    }

    if (isLoading) return renderSkeletonRows();

    return (
      <div className="flex flex-col gap-3 w-full">
        <div className={listFrameCls}>
          {recentSets
            .slice(0, homeVisibleSets)
            .map((item: RecentSetItem, idx: number) => {
              const dateObj = new Date(item.timestamp);
              const dayStr = String(dateObj.getDate()).padStart(2, "0");
              const monthStr = dateObj
                .toLocaleString("en-US", { month: "short" })
                .toUpperCase();
              const skillFlag = fixCountryEntity(
                item.country || "",
                item.flag || item.region || "",
              ).flag;
              const lvl = Math.round(getSkillRating(item));
              const tier = getSkillTierConfig(lvl);
              const rawDemoVid = String(
                item.firstRunVideoUrl ||
                  item.videoUrl ||
                  item.demoVideo ||
                  "",
              ).trim();
              const demoVid = isSafeHttpUrl(rawDemoVid) ? rawDemoVid : "";

              return (
                <div
                  key={`set-${item.name}-${idx}`}
                  className={cn(
                    "group/card px-3 sm:px-4 py-2.5 sm:py-3 flex items-center justify-between gap-3 transition-colors cursor-pointer",
                    isDark ? "hover:bg-white/[0.04]" : "hover:bg-black/[0.03]",
                  )}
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
                >
                  <div className="w-10 shrink-0 flex flex-col items-center justify-center text-center leading-none">
                    <span className="text-[9px] font-mono font-bold uppercase tracking-wider text-zinc-500">
                      {monthStr}
                    </span>
                    <span className="mt-0.5 text-xs sm:text-[13px] font-mono font-black tabular-nums text-zinc-900 dark:text-zinc-100">
                      {dayStr}
                    </span>
                  </div>

                  <div className="flex flex-col items-start text-left gap-0.5 flex-1 min-w-0">
                    <span className="text-sm sm:text-[15px] font-display font-black text-zinc-900 dark:text-white uppercase transition-colors flex items-center gap-1.5 min-w-0 max-w-full group-hover/card:text-emerald-500 group-has-[.setter-target:hover]/card:!text-zinc-900 dark:group-has-[.setter-target:hover]/card:!text-white group-has-[.location-target:hover]/card:!text-zinc-900 dark:group-has-[.location-target:hover]/card:!text-white">
                      {skillFlag && (
                        <span className="text-[12px] opacity-90 shrink-0">
                          {skillFlag}
                        </span>
                      )}
                      <span className="truncate">{item.name}</span>
                    </span>

                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] sm:text-[11px] font-medium text-zinc-500 dark:text-zinc-400 max-w-full min-w-0">
                      {lvl > 0 && (
                        <span
                          className={cn(
                            "font-mono text-[10px] font-black tabular-nums uppercase shrink-0",
                            isDark ? tier.textDarkCls : tier.textLightCls,
                          )}
                        >
                          LVL {lvl}
                        </span>
                      )}
                      <span
                        role="button"
                        tabIndex={0}
                        className="location-target inline-flex items-center gap-1 min-w-0 hover:text-emerald-500 transition-colors cursor-pointer uppercase tracking-wider rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                        onClick={(e) => {
                          e.stopPropagation();
                          const locArr = [
                            item.city,
                            item.stateProv,
                            item.country,
                          ]
                            .filter(
                              (v) => v && v.toUpperCase() !== "UNKNOWN",
                            )
                            .join(", ");
                          if (locArr) {
                            navigateToEntity("region", {
                              name: locArr,
                              city: item.city,
                              country: item.country,
                            });
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            e.stopPropagation();
                            const locArr = [
                              item.city,
                              item.stateProv,
                              item.country,
                            ]
                              .filter(
                                (v) => v && v.toUpperCase() !== "UNKNOWN",
                              )
                              .join(", ");
                            if (locArr) {
                              navigateToEntity("region", {
                                name: locArr,
                                city: item.city,
                                country: item.country,
                              });
                            }
                          }
                        }}
                      >
                        <MapPin className="w-3 h-3 shrink-0" />
                        <span className="truncate">
                          {[item.city, item.stateProv, item.country]
                            .filter((v) => v && v.toUpperCase() !== "UNKNOWN")
                            .join(", ")}
                        </span>
                      </span>

                      <span aria-hidden="true" className="opacity-45">
                        /
                      </span>

                      <span className="inline-flex flex-wrap items-center gap-1 min-w-0 max-w-full">
                        <Waypoints className="w-3 h-3 shrink-0" />
                        <span className="inline-flex flex-wrap items-center gap-x-1 gap-y-0.5 min-w-0 uppercase tracking-wider text-zinc-800 dark:text-zinc-200">
                          {splitPersonList(
                            item.leadSetters || item.setter || "Local Community",
                          ).map((s: string, idxSetter: number) => {
                            const trimmed = s.trim();
                            if (trimmed.toUpperCase() === "LOCAL COMMUNITY") {
                              return (
                                <span
                                  key={idxSetter}
                                  className="text-zinc-500 dark:text-zinc-400"
                                >
                                  LOCAL COMMUNITY
                                </span>
                              );
                            }
                            return (
                              <React.Fragment key={idxSetter}>
                                {idxSetter > 0 && (
                                  <span className="text-zinc-500" aria-hidden="true">
                                    ,
                                  </span>
                                )}
                                <button
                                  type="button"
                                  className="setter-target inline-flex items-center min-w-0 max-w-full hover:text-emerald-500 transition-colors cursor-pointer uppercase tracking-wider rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                                  onMouseEnter={() =>
                                    prefetchPlayerDetail(trimmed)
                                  }
                                  onMouseLeave={() =>
                                    cancelPrefetchPlayerDetail(trimmed)
                                  }
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    navigateToEntity("setter", {
                                      name: trimmed,
                                    });
                                  }}
                                >
                                  <span className="truncate">
                                    {trimmed.toUpperCase()}
                                  </span>
                                </button>
                              </React.Fragment>
                            );
                          })}
                        </span>
                      </span>
                    </div>
                  </div>

                  {demoVid && (
                    <ASRVideoThumb
                      videoUrl={demoVid}
                      size="md"
                      ariaLabel={`Play video for ${item.name}`}
                      accent="emerald"
                      onPlay={() => {
                        const seenSetVideoUrls = new Set<string>();
                        const setsQueue = (recentSets || [])
                          .slice(0, homeVisibleSets)
                          .map((s) => {
                            const vid = String(
                              s.firstRunVideoUrl || s.demoVideo || s.videoUrl || "",
                            ).trim();
                            if (!vid || !isSafeHttpUrl(vid) || seenSetVideoUrls.has(vid)) {
                              return null;
                            }
                            seenSetVideoUrls.add(vid);
                            return {
                              url: vid,
                              title: `${s.name} — ${s.firstRunVideoUrl ? "1st Send" : "Demo"}`,
                              subtitle: s.dateSet || null,
                            };
                          })
                          .filter(
                            (q): q is { url: string; title: string; subtitle: string | null } =>
                              q !== null,
                          );
                        const title = `${item.name} — ${item.firstRunVideoUrl ? "1st Send" : "Demo"}`;
                        const qIdx = setsQueue.findIndex(
                          (q) => q.url === demoVid,
                        );
                        openVideo(demoVid, title, setsQueue, qIdx >= 0 ? qIdx : undefined);
                      }}
                    />
                  )}
                </div>
              );
            })}
        </div>

        {recentSets && recentSets.length > homeVisibleSets && (
          <div className="flex justify-center mt-1">
            <button
              type="button"
              className="min-h-[44px] group inline-flex items-center gap-1.5 px-5 py-2 bg-transparent hover:bg-black/5 dark:hover:bg-white/5 text-[10px] font-black tracking-widest uppercase text-zinc-400 hover:text-emerald-500 transition-colors rounded-xl cursor-pointer"
              onClick={() =>
                setHomeVisibleSets(
                  Math.min(homeVisibleSets + 10, 100, recentSets.length),
                )
              }
            >
              <ChevronDown className="w-4 h-4 group-hover:translate-y-0.5 transition-transform" />
              <span>Load More Sets</span>
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <section
      aria-label="Recent Activity"
      className="w-full max-w-4xl mx-auto px-2"
    >
      <div
        className={cn(
          "rounded-2xl border p-3.5 sm:p-4 flex flex-col gap-3.5 transition-colors",
          isDark
            ? "bg-zinc-950/70 border-white/[0.08]"
            : "bg-white border-black/[0.08]",
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {tab === "sends" ? (
              <Activity className="w-4 h-4 text-blue-500 shrink-0" />
            ) : (
              <MapPin className="w-4 h-4 text-emerald-500 shrink-0" />
            )}
            <div className="flex flex-col min-w-0">
              <h3 className="text-[11px] font-display font-black uppercase tracking-widest text-zinc-900 dark:text-white leading-tight">
                Recent Activity
              </h3>
              <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-500 truncate">
                {tab === "sends"
                  ? "Latest verified sends"
                  : "Latest challenges set"}
              </span>
            </div>
          </div>

          <InspectorSegmentedControl
            options={ACTIVITY_TABS}
            value={tab}
            onChange={setTab}
            theme={theme}
            ariaLabel="Recent activity feed"
            size="sm"
          />
        </div>

        {/* Feed Rows First (above weekly trend chart for instant visibility) */}
        {tab === "sends" ? renderSendsFeed() : renderSetsFeed()}

        {/* Weekly Trend Chart Below */}
        <div
          className={cn(
            "w-full pt-3.5 border-t",
            isDark ? "border-white/[0.06]" : "border-black/[0.06]",
          )}
        >
          <ASRWeeklyActivityChart
            sends={tab === "sends" ? allRunsWithDates : allSetsWithDates}
            type={tab === "sends" ? "send" : "set"}
            themeColor={tab === "sends" ? "blue" : "emerald"}
            isLoading={isLoading}
          />
        </div>
      </div>
    </section>
  );
});
