import React, { useContext } from "react";
import { Activity, Calendar } from "lucide-react";
import {
  cn,
  isPlaceholderPlayer,
  isSafeHttpUrl,
  cleanNumeric,
  getCombinedFlags,
  getSkillTierConfig,
  formatYYYYMMDD,
  parseCalendarDate,
} from "../../lib/asr-utils";
import { ThemeContext } from "../../theme-context";
import { ModalScrollContext } from "../common/ASRBaseModal";
import { ASRSectionHeading } from "../common/ASRSectionHeading";
import { ASRListItem } from "../ASRListItems";
import {
  ASRListDividerRow,
  getListFrameClass,
  triggerEntityRowPrefetch,
} from "./list-shared";
import { ASRDataContext } from "../../types";
import { useAppStore, type VideoQueueItem } from "../../store/useAppStore";

interface RankListSkillRef {
  firstRunVideoUrl?: string;
  demoVideo?: string;
  videoUrl?: string;
  coordinates?: string;
  mapUrl?: string;
}

interface RankListRowObject extends Record<string, unknown> {
  pKey?: string;
  label?: string;
  id?: string;
  name?: string;
  pts?: number;
  points?: number;
  time?: number | string;
  value?: number | string;
  num?: number;
  impact?: number;
  sets?: number;
  leads?: number;
  sends?: number;
  firstSends?: number;
  rank?: number | string;
  currentRank?: number | string;
  firstRunVideoUrl?: string;
  videoUrl?: string;
  demoVideo?: string;
  mapUrl?: string;
  coordinates?: string;
  city?: string;
  location?: string;
  countryName?: string;
  subtitle?: React.ReactNode;
  date?: string | null;
  firstDate?: string | null;
  latestDate?: string | null;
  dateSet?: string | null;
  sendCount?: number;
  isUnclaimed?: boolean;
  isInterim?: boolean;
  isDivider?: boolean;
  dividerValue?: string;
  dividerMeta?: string;
  dividerAriaLabel?: string;
  accentRail?: boolean;
  accentRailTitle?: string;
  mutePrimaryStat?: boolean;
  shouldFade?: boolean;
  skillMeta?: RankListSkillRef;
  rawSkill?: RankListSkillRef;
}

type RankListTuple = [string, number | string | undefined, string | undefined, (number | string)?];
type RankListItem = RankListRowObject | RankListTuple;

export function resolveRankListObjectMetric(
  obj: RankListRowObject,
  valueLabel: string | undefined,
): number | string | undefined {
  if (!obj || typeof obj !== "object") return undefined;
  const normalizedValueLabel = String(valueLabel || "").toUpperCase();
  const points = obj.pts ?? obj.points;
  if (normalizedValueLabel === "SENDS") {
    return obj.sends ?? obj.value ?? obj.num ?? obj.pts ?? obj.points;
  }
  if (normalizedValueLabel === "1ST SENDS") {
    return obj.firstSends ?? obj.value ?? obj.sends ?? obj.num;
  }
  if (normalizedValueLabel === "IMPACT") {
    return obj.impact ?? obj.value ?? obj.sends ?? obj.num;
  }
  if (normalizedValueLabel === "SETS") {
    return obj.sets ?? obj.value ?? obj.num;
  }
  if (normalizedValueLabel === "LEADS") {
    return obj.leads ?? obj.value ?? obj.num;
  }
  if (normalizedValueLabel === "LVL" || normalizedValueLabel === "LEVEL") {
    return obj.points ?? obj.pts ?? obj.value ?? obj.num;
  }
  if (normalizedValueLabel === "PTS" || normalizedValueLabel === "POINTS") {
    return obj.pts ?? obj.points ?? obj.value ?? obj.impact ?? obj.sends ?? obj.num;
  }
  if (obj.time !== undefined && points !== undefined) {
    return cleanNumeric(points) || 0;
  }
  return obj.value ?? obj.pts ?? obj.points ?? obj.impact ?? obj.sends ?? obj.num;
}

interface ASRRankListProps {
  title?: string;
  athletes: unknown[];
  valueLabel?: string;
  dataContext?: ASRDataContext;
  onPlayerClick?: (meta: Record<string, unknown>) => void;
  onEntityClick: (
    type: string,
    data: Record<string, unknown> | string | { name?: string; pKey?: string },
  ) => void;
  limit?: number | null;
  className?: string;
  hideSubtitle?: boolean;
  showDateSubtitle?: boolean;
  entityType?: "player" | "setter" | "challenge" | "team" | "region";
  padTo?: number;
  isCompact?: boolean;
  hideStats?: boolean;
  hideRank?: boolean;
  hideMapPin?: boolean;
  strictSendVideo?: boolean;
  videoAccent?: "blue" | "emerald";
  rowVariant?: "hairline" | "card";
  scrollElementRef?: React.RefObject<HTMLElement | null>;
}

export const ASRRankList = ({
  title,
  athletes,
  valueLabel = "PTS",
  dataContext = {},
  onPlayerClick,
  onEntityClick,
  limit = 0,
  className,
  hideSubtitle,
  showDateSubtitle,
  entityType,
  padTo = 0,
  isCompact = true,
  hideStats = false,
  hideRank,
  hideMapPin = true,
  strictSendVideo = false,
  videoAccent = "blue",
  rowVariant: _rowVariant = "hairline",
  scrollElementRef,
}: ASRRankListProps) => {
  const shouldHideRank = hideRank ?? entityType === "challenge";
  const theme = useContext(ThemeContext);
  const isDark = theme === "dark";
  const modalScrollRef = useContext(ModalScrollContext);
  const { atMet = {}, cMet = {} } = dataContext;

  const finalAthletes = React.useMemo(() => {
    const displayAthletes = [...athletes];
    if (padTo > 0 && displayAthletes.length < padTo) {
      const padCount = padTo - displayAthletes.length;
      for (let i = 0; i < padCount; i++) {
        displayAthletes.push({
          pKey: "UNCLAIMED RANK",
          isUnclaimed: true,
        } as unknown);
      }
    }
    return limit ? displayAthletes.slice(0, limit) : displayAthletes;
  }, [athletes, limit, padTo]);

  const openVideo = useAppStore((s) => s.openVideo);

  // Auto-hide video thumbnail gutter when no row in this list has a video link,
  // and build a synchronized clip queue across all playable rows in this list.
  const { anyRowHasVideo, listVideoQueue, queueIndexByRow } = React.useMemo(() => {
    const queue: VideoQueueItem[] = [];
    const indexByRow = new Map<number, number>();
    const seenUrlToIndex = new Map<string, number>();

    for (let idx = 0; idx < finalAthletes.length; idx++) {
      const item = finalAthletes[idx] as RankListItem;
      const isArray = Array.isArray(item);
      const isObj = Boolean(item && typeof item === "object" && !isArray);
      if (!isArray && !isObj) {
        continue;
      }
      if (!isArray && (item.isDivider || item.isUnclaimed || item.isInterim)) {
        continue;
      }

      const obj: RankListRowObject = isArray ? {} : item;
      const pKey = isArray
        ? String(item[0] ?? "")
        : String(obj.pKey || obj.label || obj.id || "");
      const meta: RankListRowObject =
        (atMet[pKey] as RankListRowObject | undefined) ||
        (cMet[String(pKey).toUpperCase()] as RankListRowObject | undefined) ||
        (isArray ? { name: pKey } : obj);

      if (isPlaceholderPlayer(meta.name) && pKey !== "UNCLAIMED RANK") {
        continue;
      }

      const explicitVideoUrl = isArray ? item[2] : obj.videoUrl;
      const skillMeta: RankListSkillRef =
        (cMet[String(pKey).toUpperCase()] as RankListSkillRef | undefined) ||
        obj.skillMeta ||
        obj.rawSkill ||
        {};

      const rawResolvedUrl = strictSendVideo
        ? explicitVideoUrl || obj.videoUrl || undefined
        : explicitVideoUrl ||
          obj.firstRunVideoUrl ||
          obj.videoUrl ||
          obj.demoVideo ||
          skillMeta.firstRunVideoUrl ||
          skillMeta.demoVideo ||
          skillMeta.videoUrl;

      const resolvedUrl = rawResolvedUrl ? String(rawResolvedUrl).trim() : "";
      if (!resolvedUrl || !isSafeHttpUrl(resolvedUrl)) continue;

      const existingQueueIdx = seenUrlToIndex.get(resolvedUrl);
      if (existingQueueIdx !== undefined) {
        indexByRow.set(idx, existingQueueIdx);
        continue;
      }

      const rowTitle = String(
        isArray
          ? meta.name || pKey
          : obj.label || obj.name || meta.name || pKey || "UNKNOWN",
      ).toUpperCase();

      const rawDate = !isArray ? obj.date || obj.dateSet : undefined;
      const parsedDate = rawDate ? parseCalendarDate(String(rawDate)) : null;
      const locText = isArray
        ? meta.location || meta.countryName || null
        : obj.city || obj.location || meta.location || meta.city;
      const subtitle = parsedDate
        ? formatYYYYMMDD(parsedDate)
        : locText && locText !== "UNKNOWN"
          ? String(locText)
          : undefined;

      const nextIdx = queue.length;
      seenUrlToIndex.set(resolvedUrl, nextIdx);
      indexByRow.set(idx, nextIdx);
      queue.push({
        url: resolvedUrl,
        title: rowTitle,
        subtitle,
      });
    }

    return {
      anyRowHasVideo: queue.length > 0,
      listVideoQueue: queue,
      queueIndexByRow: indexByRow,
    };
  }, [finalAthletes, atMet, cMet, strictSendVideo]);

  const RANK_LIST_BATCH_SIZE = 36;
  const [visibleCount, setVisibleCount] = React.useState(RANK_LIST_BATCH_SIZE);
  const loaderRef = React.useRef<HTMLDivElement>(null);
  const isBusyRef = React.useRef(false);

  React.useEffect(() => {
    setVisibleCount(RANK_LIST_BATCH_SIZE);
    isBusyRef.current = false;
  }, [finalAthletes]);

  const loadMore = React.useCallback(() => {
    if (isBusyRef.current) return;
    setVisibleCount((prev) => {
      if (prev >= finalAthletes.length) return prev;
      isBusyRef.current = true;
      requestAnimationFrame(() => {
        isBusyRef.current = false;
      });
      return Math.min(prev + RANK_LIST_BATCH_SIZE, finalAthletes.length);
    });
  }, [finalAthletes.length]);

  React.useEffect(() => {
    if (visibleCount >= finalAthletes.length) return;

    const getScrollContainer = (): HTMLElement | Window => {
      if (scrollElementRef?.current) return scrollElementRef.current;
      if (modalScrollRef?.current) return modalScrollRef.current;
      let el: HTMLElement | null = loaderRef.current;
      while (
        el &&
        el.parentElement &&
        el !== document.body &&
        el !== document.documentElement
      ) {
        el = el.parentElement;
        const style = window.getComputedStyle(el);
        const overflowY = style.overflowY;
        if (
          overflowY === "auto" ||
          overflowY === "scroll" ||
          overflowY === "overlay"
        ) {
          return el;
        }
      }
      return window;
    };

    const container = getScrollContainer();
    const isElement = container instanceof HTMLElement;

    const checkVisibility = () => {
      if (!loaderRef.current || isBusyRef.current) return;
      const loaderRect = loaderRef.current.getBoundingClientRect();

      const isNear = isElement
        ? (() => {
            const containerRect = (container as HTMLElement).getBoundingClientRect();
            return (
              loaderRect.top <= containerRect.bottom + 600 &&
              loaderRect.bottom >= containerRect.top - 100
            );
          })()
        : loaderRect.top <= window.innerHeight + 600 &&
          loaderRect.bottom >= -100;

      if (isNear) {
        loadMore();
      }
    };

    if (typeof IntersectionObserver !== "undefined") {
      try {
        const observer = new IntersectionObserver(
          (entries) => {
            if (entries[0]?.isIntersecting) {
              loadMore();
            }
          },
          {
            root: isElement ? (container as HTMLElement) : null,
            rootMargin: "640px 0px 640px 0px",
            threshold: 0,
          },
        );
        if (loaderRef.current) {
          observer.observe(loaderRef.current);
        }
        checkVisibility();
        return () => observer.disconnect();
      } catch {
        // Fallback to passive scroll listener below
      }
    }

    let rafId: number | null = null;
    const onScrollFallback = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        checkVisibility();
      });
    };

    container.addEventListener("scroll", onScrollFallback, { passive: true });
    window.addEventListener("resize", onScrollFallback, { passive: true });
    checkVisibility();

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      container.removeEventListener("scroll", onScrollFallback);
      window.removeEventListener("resize", onScrollFallback);
    };
  }, [
    finalAthletes.length,
    visibleCount,
    loadMore,
    modalScrollRef,
    scrollElementRef,
  ]);

  const isWholeNumber = [
    "IMPACT",
    "SETS",
    "LEADS",
    "RANK",
    "SENDS",
    "1ST SENDS",
    "CHALLENGES",
    "FILMS",
    "LVL",
    "LEVEL",
  ].includes(String(valueLabel || "").toUpperCase());

  return (
    <div className={cn("space-y-3 text-left overflow-visible", className)}>
      {title && <ASRSectionHeading title={title} theme={theme} />}

      {finalAthletes && finalAthletes.length > 0 ? (
        <div
          className={getListFrameClass(isDark, {
            divide: true,
            overflowVisible: false,
          })}
        >
          {finalAthletes.slice(0, visibleCount).map((rawItem, i) => {
            const item = rawItem as RankListItem;
            const isArray = Array.isArray(item);
            const isObj = Boolean(item && typeof item === "object" && !isArray);
            if (!isArray && !isObj) return null;
            const obj: RankListRowObject = isArray ? {} : item;

            if (!isArray && obj.isDivider) {
              return (
                <ASRListDividerRow
                  key={`divider-${obj.id || i}`}
                  isDark={isDark}
                  variant="accent"
                  dataIndex={i}
                  label={String(obj.label || "")}
                  value={obj.dividerValue ? String(obj.dividerValue) : undefined}
                  meta={obj.dividerMeta ? String(obj.dividerMeta) : undefined}
                  ariaLabel={String(
                    obj.dividerAriaLabel || obj.label || "Section divider",
                  )}
                />
              );
            }

            const pKey = isArray
              ? String(item[0] ?? "")
              : String(obj.pKey || obj.label || obj.id || "");
            const explicitVideoUrl = isArray ? item[2] : obj.videoUrl;

            const meta: RankListRowObject =
              (atMet[pKey] as RankListRowObject | undefined) ||
              (cMet[String(pKey).toUpperCase()] as RankListRowObject | undefined) ||
              (isArray ? { name: pKey } : obj);
            if (
              isPlaceholderPlayer(meta.name) &&
              pKey !== "UNCLAIMED RANK" &&
              !obj.isInterim
            ) {
              return null;
            }

            const normalizedValueLabel = String(valueLabel || "").toUpperCase();
            const isLvlMetric =
              normalizedValueLabel === "LVL" || normalizedValueLabel === "LEVEL";
            const stats: Array<{
              value: React.ReactNode;
              subValue?: React.ReactNode;
              valueClassName?: string;
              label?: React.ReactNode;
              width?: string;
            }> = [];
            const isUnclaimedItem = Boolean(obj.isUnclaimed);

            if (!hideStats) {
              if (isUnclaimedItem) {
                stats.push({
                  value: "---",
                  subValue: valueLabel,
                  label: valueLabel,
                  width: "min-w-[44px]",
                });
              } else {
                const rawVal = isArray
                  ? item[1]
                  : resolveRankListObjectMetric(obj, normalizedValueLabel);
                const numericVal =
                  typeof rawVal === "number" ? rawVal : cleanNumeric(rawVal);

                let formattedValue: React.ReactNode;
                let valueClassName: string | undefined;

                if (isLvlMetric) {
                  const lvlInt = Math.round(numericVal || 0);
                  formattedValue = lvlInt > 0 ? String(lvlInt) : "--";
                  if (lvlInt > 0) {
                    const tier = getSkillTierConfig(lvlInt);
                    valueClassName = isDark
                      ? tier.textDarkCls
                      : tier.textLightCls;
                  } else {
                    valueClassName = "opacity-30";
                  }
                } else if (typeof rawVal === "number") {
                  formattedValue = isWholeNumber
                    ? Math.round(rawVal).toLocaleString()
                    : rawVal.toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      });
                } else {
                  formattedValue = rawVal || "--";
                }

                stats.push({
                  value: formattedValue,
                  subValue: valueLabel,
                  valueClassName,
                  label: valueLabel,
                  width: isLvlMetric ? "min-w-[38px]" : "min-w-[52px]",
                });
              }
            }

            const skillMeta: RankListSkillRef =
              (cMet[String(pKey).toUpperCase()] as RankListSkillRef | undefined) ||
              obj.skillMeta ||
              obj.rawSkill ||
              {};

            const titleStr = isUnclaimedItem
              ? "--"
              : obj.isInterim
                ? "INTERIM ENTRY"
                : String(
                    isArray
                      ? meta.name || pKey
                      : obj.label ||
                          obj.name ||
                          meta.name ||
                          pKey ||
                          "UNKNOWN",
                  ).toUpperCase();

            // Send lists (strictSendVideo) must strictly use that specific send's videoUrl
            // so unlinked sends never display another player's demo thumbnail.
            // Challenge catalogs prefer earliest verified send video (firstRunVideoUrl) -> demoVideo.
            const rawResolvedVideoUrl = strictSendVideo
              ? explicitVideoUrl || obj.videoUrl || undefined
              : explicitVideoUrl ||
                obj.firstRunVideoUrl ||
                obj.videoUrl ||
                obj.demoVideo ||
                skillMeta.firstRunVideoUrl ||
                skillMeta.demoVideo ||
                skillMeta.videoUrl;
            const candidateVideoUrl = rawResolvedVideoUrl
              ? String(rawResolvedVideoUrl).trim()
              : "";
            const resolvedVideoUrl =
              candidateVideoUrl && isSafeHttpUrl(candidateVideoUrl)
                ? candidateVideoUrl
                : undefined;

            const repeatCount = !isArray
              ? Math.round(Number(obj.sendCount || 0))
              : 0;
            const repeatBadge =
              !isUnclaimedItem && !obj.isInterim && repeatCount > 1 ? (
                <span
                  title={`${repeatCount} verified sends across distinct days`}
                  className={cn(
                    "inline-flex items-center px-1.5 py-0.5 rounded-md border font-mono text-[10px] font-black tabular-nums leading-none tracking-tight shrink-0",
                    isDark
                      ? "bg-blue-500/15 border-blue-500/35 text-blue-300"
                      : "bg-blue-50 border-blue-500/30 text-blue-700",
                  )}
                >
                  ×{repeatCount}
                </span>
              ) : undefined;

            return (
              <div
                key={`${pKey}-${i}`}
                data-index={i}
                className={
                  obj.isInterim ? "opacity-60 grayscale pointer-events-none" : ""
                }
              >
                <ASRListItem
                  variant="hairline"
                  isCompact={isCompact}
                  hideMapPin={hideMapPin}
                  rank={
                    shouldHideRank
                      ? null
                      : isArray
                        ? (item[3] ?? i + 1)
                        : obj.rank ||
                          obj.currentRank ||
                          (isUnclaimedItem ? i + 1 : "UR")
                  }
                  title={titleStr}
                  badgeContent={repeatBadge}
                  isUnclaimed={isUnclaimedItem || Boolean(obj.isInterim)}
                  shouldFade={isUnclaimedItem || Boolean(obj.shouldFade)}
                  accentRail={!isArray && Boolean(obj.accentRail)}
                  accentRailTitle={!isArray ? obj.accentRailTitle : undefined}
                  mutePrimaryStat={!isArray && Boolean(obj.mutePrimaryStat)}
                  subtitle={
                    isUnclaimedItem ? (
                      "--"
                    ) : hideSubtitle ? null : !isArray &&
                      obj.subtitle !== undefined &&
                      obj.subtitle !== null ? (
                      obj.subtitle
                    ) : showDateSubtitle ? (
                      (() => {
                        const rawDate = obj.date || obj.dateSet;
                        const parsedDate = rawDate
                          ? parseCalendarDate(String(rawDate))
                          : null;
                        if (!parsedDate) return null;
                        return (
                          <span className="inline-flex items-center gap-1.5 font-mono tabular-nums leading-none">
                            <Calendar size={11} className="opacity-70 shrink-0" />
                            <span>{formatYYYYMMDD(parsedDate)}</span>
                          </span>
                        );
                      })()
                    ) : (
                      (() => {
                        const locText = isArray
                          ? meta.location || meta.countryName || null
                          : obj.city ||
                            obj.location ||
                            meta.location ||
                            meta.city;
                        if (!locText || locText === "UNKNOWN") return null;
                        return (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onEntityClick("region", {
                                name: String(locText),
                              });
                            }}
                            className="relative pointer-events-auto inline-flex items-center max-w-full hover:underline active:opacity-50 transition-all text-left cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded after:content-[''] after:absolute after:-inset-y-3.5 after:-inset-x-1.5"
                          >
                            <span className="truncate">{String(locText)}</span>
                          </button>
                        );
                      })()
                    )
                  }
                  flag={getCombinedFlags(isArray ? undefined : obj, meta)}
                  stats={stats}
                  videoUrl={resolvedVideoUrl}
                  videoTitle={titleStr}
                  videoAccent={videoAccent}
                  onOpenVideo={
                    resolvedVideoUrl
                      ? (url, videoTitle) => {
                          const qIdx = queueIndexByRow.get(i);
                          if (listVideoQueue.length > 1 && qIdx !== undefined) {
                            openVideo(url, videoTitle, listVideoQueue, qIdx);
                          } else {
                            openVideo(url, videoTitle);
                          }
                        }
                      : undefined
                  }
                  mapUrl={
                    obj.mapUrl ||
                    obj.coordinates ||
                    meta.coordinates ||
                    meta.mapUrl ||
                    skillMeta.coordinates ||
                    skillMeta.mapUrl
                  }
                  onHover={(isHovering) => {
                    if (isUnclaimedItem || obj.isInterim) return;
                    const isChallengeRow =
                      entityType === "challenge" ||
                      (!entityType &&
                        !isArray &&
                        (Boolean(obj.label) ||
                          (Boolean(obj.name) && valueLabel === "IMPACT")));
                    const isPlayerOrSetterRow =
                      entityType === "player" ||
                      entityType === "setter" ||
                      (!entityType && !isChallengeRow);

                    triggerEntityRowPrefetch({
                      isHovering,
                      isChallenge: isChallengeRow,
                      isPlayerOrSetter: isPlayerOrSetterRow,
                      challengeName: String(
                        obj.label || obj.name || meta.name || pKey || "",
                      ),
                      playerKey: String(meta.pKey || meta.name || pKey || ""),
                    });
                  }}
                  onClick={() => {
                    if (entityType) onEntityClick(entityType, meta);
                    else if (!isArray && obj.label)
                      onEntityClick("challenge", { name: obj.label });
                    else if (!isArray && obj.name && valueLabel === "IMPACT")
                      onEntityClick("challenge", { name: obj.name });
                    else if (onPlayerClick) onPlayerClick(meta);
                    else onEntityClick("player", meta);
                  }}
                  showVideoIcon={anyRowHasVideo}
                />
              </div>
            );
          })}
          {visibleCount < finalAthletes.length && (
            <div
              ref={loaderRef}
              onClick={loadMore}
              className="h-16 w-full flex flex-col items-center justify-center cursor-pointer select-none py-3 active:scale-95 transition-transform"
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  loadMore();
                }
              }}
              aria-label="Load more records"
              title="Tap to load more records"
            >
              <div className="w-6 h-6 rounded-full border-2 border-zinc-600/30 border-t-zinc-400 dark:border-zinc-700/40 dark:border-t-zinc-200 animate-spin" />
            </div>
          )}
        </div>
      ) : (
        <div
          className={cn(
            "p-8 w-full max-w-sm mx-auto mt-2 rounded-2xl border border-dashed flex flex-col items-center justify-center text-center gap-3",
            isDark
              ? "bg-white/[0.02] border-white/[0.08]"
              : "bg-black/[0.02] border-black/[0.08]",
          )}
        >
          <div className="w-11 h-11 rounded-full flex items-center justify-center bg-black/5 dark:bg-white/5">
            <Activity size={20} className="text-zinc-500" />
          </div>
          <h2 className="font-display text-xs sm:text-sm font-black uppercase tracking-widest text-zinc-500">
            NO ENTRIES FOUND
          </h2>
        </div>
      )}
    </div>
  );
};
