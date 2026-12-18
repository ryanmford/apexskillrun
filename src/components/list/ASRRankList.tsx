import React, { useContext } from "react";
import { Activity, Calendar } from "lucide-react";
import {
  cn,
  isPlaceholderPlayer,
  cleanNumeric,
  getCombinedFlags,
  formatYYYYMMDD,
  parseCalendarDate,
} from "../../lib/asr-utils";
import { ThemeContext } from "../../theme-context";
import { ModalScrollContext } from "../common/ASRBaseModal";
import { ASRSectionHeading } from "../common/ASRSectionHeading";
import { ASRListItem } from "../ASRListItems";
import {
  prefetchPlayerDetail,
  cancelPrefetchPlayerDetail,
  prefetchChallengeDetail,
  cancelPrefetchChallengeDetail,
} from "../../hooks/useASRData";
import { ASRDataContext } from "../../types";

interface RankListSkillRef {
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
  sends?: number;
  rank?: number | string;
  currentRank?: number | string;
  videoUrl?: string;
  demoVideo?: string;
  mapUrl?: string;
  coordinates?: string;
  city?: string;
  location?: string;
  countryName?: string;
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
  hideMapPin = false,
  rowVariant = "hairline",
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

  // Auto-hide dead 44px video gutter when no row in this list has a video link
  const anyRowHasVideo = React.useMemo(() => {
    for (const rawItem of finalAthletes) {
      const item = rawItem as RankListItem;
      const isArray = Array.isArray(item);
      if (isArray) {
        if (item[2]) return true;
        const pKey = String(item[0] ?? "");
        const sk = cMet[pKey.toUpperCase()] as RankListSkillRef | undefined;
        if (sk?.demoVideo || sk?.videoUrl) return true;
      } else if (item && !item.isDivider) {
        const pKey = String(item.pKey || item.label || item.id || "");
        const sk =
          (cMet[pKey.toUpperCase()] as RankListSkillRef | undefined) ||
          item.skillMeta ||
          item.rawSkill;
        if (item.videoUrl || item.demoVideo || sk?.demoVideo || sk?.videoUrl) {
          return true;
        }
      }
    }
    return false;
  }, [finalAthletes, cMet]);

  const [visibleCount, setVisibleCount] = React.useState(20);
  const loaderRef = React.useRef<HTMLDivElement>(null);
  const isBusyRef = React.useRef(false);

  React.useEffect(() => {
    setVisibleCount(20);
    isBusyRef.current = false;
  }, [finalAthletes]);

  const loadMore = React.useCallback(() => {
    if (isBusyRef.current) return;
    setVisibleCount((prev) => {
      if (prev >= finalAthletes.length) return prev;
      isBusyRef.current = true;
      requestAnimationFrame(() => {
        setTimeout(() => {
          isBusyRef.current = false;
        }, 50);
      });
      return Math.min(prev + 20, finalAthletes.length);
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
              loaderRect.top <= containerRect.bottom + 350 &&
              loaderRect.bottom >= containerRect.top - 100
            );
          })()
        : loaderRect.top <= window.innerHeight + 350 &&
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
            rootMargin: "400px 0px 400px 0px",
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
          className={cn(
            "overflow-hidden",
            rowVariant === "hairline"
              ? cn(
                  "rounded-2xl border divide-y",
                  isDark
                    ? "bg-[#050507] border-white/[0.08] divide-white/[0.06]"
                    : "bg-white border-black/[0.08] divide-black/[0.06]",
                )
              : cn(
                  "rounded-2xl border divide-y",
                  isDark
                    ? "bg-[#050507] border-white/[0.08] divide-white/[0.06]"
                    : "bg-white border-black/[0.08] divide-black/[0.06]",
                ),
          )}
        >
          {finalAthletes.slice(0, visibleCount).map((rawItem, i) => {
            const item = rawItem as RankListItem;
            const isArray = Array.isArray(item);
            const obj: RankListRowObject = isArray ? {} : item;

            if (!isArray && obj.isDivider) {
              return (
                <div
                  key={`divider-${obj.id || i}`}
                  data-index={i}
                  role="separator"
                  aria-label={String(
                    obj.dividerAriaLabel || obj.label || "Section divider",
                  )}
                  className={cn(
                    "flex items-center gap-3 px-4 py-2 select-none",
                    isDark ? "bg-white/[0.02]" : "bg-black/[0.02]",
                  )}
                >
                  <div
                    className={cn(
                      "h-[1px] flex-1 min-w-[16px]",
                      isDark ? "bg-blue-500/25" : "bg-blue-600/20",
                    )}
                  />
                  <div className="flex flex-col sm:flex-row items-center justify-center gap-y-0.5 sm:gap-x-2 text-[10px] font-mono font-black uppercase tracking-[0.13em] text-center">
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                      <span
                        className={cn(
                          isDark ? "text-blue-400/90" : "text-blue-700/90",
                        )}
                      >
                        {String(obj.label || "")}
                      </span>
                      {obj.dividerValue && (
                        <span
                          className={cn(
                            "tabular-nums",
                            isDark ? "text-zinc-100" : "text-zinc-900",
                          )}
                        >
                          {String(obj.dividerValue)}
                        </span>
                      )}
                    </span>
                    {obj.dividerMeta && (
                      <>
                        <span
                          aria-hidden="true"
                          className={cn(
                            "hidden sm:inline",
                            isDark ? "text-zinc-600" : "text-zinc-400",
                          )}
                        >
                          ·
                        </span>
                        <span
                          className={cn(
                            "tabular-nums whitespace-nowrap",
                            isDark ? "text-zinc-400" : "text-zinc-500",
                          )}
                        >
                          {String(obj.dividerMeta)}
                        </span>
                      </>
                    )}
                  </div>
                  <div
                    className={cn(
                      "h-[1px] flex-1 min-w-[16px]",
                      isDark ? "bg-blue-500/25" : "bg-blue-600/20",
                    )}
                  />
                </div>
              );
            }

            const pKey = isArray
              ? String(item[0] ?? "")
              : String(obj.pKey || obj.label || obj.id || "");
            const points = isArray ? undefined : (obj.pts ?? obj.points);
            const time = isArray ? item[1] : (obj.time ?? obj.value ?? obj.num);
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

            const stats = [];
            const isUnclaimedItem = Boolean(obj.isUnclaimed);

            if (!hideStats) {
              if (isUnclaimedItem) {
                stats.push({ value: "---", label: valueLabel });
              } else if (!isArray && points !== undefined && time !== undefined) {
                const numPts = cleanNumeric(points) || 0;
                stats.push({
                  value: isWholeNumber
                    ? Math.round(numPts).toLocaleString()
                    : numPts.toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      }),
                  label: valueLabel,
                });
              } else {
                const value = isArray
                  ? item[1]
                  : (obj.pts ??
                    obj.points ??
                    obj.value ??
                    obj.impact ??
                    obj.sends ??
                    obj.num);
                stats.push({
                  value:
                    typeof value === "number"
                      ? isWholeNumber
                        ? Math.round(value).toLocaleString()
                        : value.toLocaleString(undefined, {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })
                      : value || "--",
                  label: valueLabel,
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

            const resolvedVideoUrl =
              explicitVideoUrl ||
              obj.videoUrl ||
              obj.demoVideo ||
              skillMeta.demoVideo ||
              skillMeta.videoUrl;

            const repeatCount = !isArray
              ? Math.round(Number(obj.sendCount || 0))
              : 0;
            const repeatBadge =
              !isUnclaimedItem && !obj.isInterim && repeatCount > 1 ? (
                <span
                  title={`${repeatCount} verified sends across distinct days`}
                  className={cn(
                    "inline-flex items-center px-1.5 py-0.5 rounded-md border font-mono text-xs font-black tabular-nums leading-none tracking-tight",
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
                    ) : hideSubtitle ? null : showDateSubtitle ? (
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

                    if (isChallengeRow) {
                      const name = String(
                        obj.label || obj.name || meta.name || pKey || "",
                      );
                      if (name) {
                        if (isHovering) prefetchChallengeDetail(name);
                        else cancelPrefetchChallengeDetail(name);
                      }
                    } else if (isPlayerOrSetterRow) {
                      const key = String(meta.pKey || meta.name || pKey || "");
                      if (key) {
                        if (isHovering) prefetchPlayerDetail(key);
                        else cancelPrefetchPlayerDetail(key);
                      }
                    }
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
