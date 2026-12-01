import React, { useContext } from "react";
import { Activity, Calendar } from "lucide-react";
import {
  cn,
  isPlaceholderPlayer,
  cleanNumeric,
  getCombinedFlags,
  formatYYYYMMDD,
} from "../../lib/asr-utils";
import { parseSafeDate } from "../../lib/asr-data";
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
  dateSet?: string | null;
  isUnclaimed?: boolean;
  isInterim?: boolean;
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
  scrollElementRef,
}: ASRRankListProps) => {
  const shouldHideRank = hideRank ?? entityType === "challenge";
  const theme = useContext(ThemeContext);
  const modalScrollRef = useContext(ModalScrollContext);
  const { atMet = {}, cMet = {} } = dataContext;

  const { finalAthletes, listRenderKey } = React.useMemo(() => {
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

    const _finalAthletes = limit
      ? displayAthletes.slice(0, limit)
      : displayAthletes;

    let _listRenderKey = "empty";
    if (displayAthletes && displayAthletes.length > 0) {
      const firstItem = displayAthletes[0] as
        Record<string, unknown> | unknown[];
      const topKey = Array.isArray(firstItem)
        ? firstItem[0]
        : (firstItem as Record<string, unknown>).pKey ||
          (firstItem as Record<string, unknown>).label ||
          "unknown";
      _listRenderKey = `${topKey}`;
    }

    return { finalAthletes: _finalAthletes, listRenderKey: _listRenderKey };
  }, [athletes, limit, padTo]);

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

    // Dynamically resolve the scroll container from refs or DOM hierarchy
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

    // 1. Setup IntersectionObserver
    let observer: IntersectionObserver | null = null;
    try {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries[0]?.isIntersecting) {
            loadMore();
          }
        },
        {
          root: isElement ? (container as HTMLElement) : null,
          rootMargin: "350px 0px 350px 0px",
          threshold: 0,
        },
      );
      if (loaderRef.current) {
        observer.observe(loaderRef.current);
      }
    } catch {
      // Fallback to scroll/timer if IntersectionObserver fails
    }

    // 2. Setup scroll & touch event listeners for immediate responsiveness during rapid scrolling
    let rafId: number | null = null;
    const onScrollOrTouch = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        checkVisibility();
      });
    };

    container.addEventListener("scroll", onScrollOrTouch, { passive: true });
    if (isElement) {
      window.addEventListener("scroll", onScrollOrTouch, { passive: true });
    }
    window.addEventListener("resize", onScrollOrTouch, { passive: true });
    container.addEventListener("touchmove", onScrollOrTouch, { passive: true });
    container.addEventListener("touchend", onScrollOrTouch, { passive: true });

    // 3. Initial check right after mount / visibleCount increment
    checkVisibility();

    return () => {
      if (observer) observer.disconnect();
      if (rafId !== null) cancelAnimationFrame(rafId);
      container.removeEventListener("scroll", onScrollOrTouch);
      if (isElement) {
        window.removeEventListener("scroll", onScrollOrTouch);
      }
      window.removeEventListener("resize", onScrollOrTouch);
      container.removeEventListener("touchmove", onScrollOrTouch);
      container.removeEventListener("touchend", onScrollOrTouch);
    };
  }, [
    finalAthletes.length,
    visibleCount,
    loadMore,
    modalScrollRef,
    scrollElementRef,
  ]);

  return (
    <div className={cn("space-y-6 text-left overflow-visible", className)}>
      {title && (
        <ASRSectionHeading title={title} theme={theme as "dark" | "light"} />
      )}
      <div
        key={listRenderKey}
        className="flex flex-col gap-3 overflow-visible"
      >
        {finalAthletes && finalAthletes.length > 0 ? (
          <div className="flex flex-col">
            {finalAthletes.slice(0, visibleCount).map((rawItem, i) => {
              const item = rawItem as RankListItem;
              const isArray = Array.isArray(item);
              const obj: RankListRowObject = isArray ? {} : item;
              const pKey = isArray
                ? String(item[0] ?? "")
                : String(obj.pKey || obj.label || obj.id || "");
              const points = isArray ? undefined : (obj.pts ?? obj.points);
              const time = isArray
                ? item[1]
                : (obj.time ?? obj.value ?? obj.num);
              const explicitVideoUrl = isArray ? item[2] : obj.videoUrl;

              const meta: RankListRowObject =
                (atMet[pKey] as RankListRowObject | undefined) ||
                (cMet[String(pKey).toUpperCase()] as RankListRowObject | undefined) ||
                (isArray ? { name: pKey } : obj);
              if (
                isPlaceholderPlayer(meta.name) &&
                pKey !== "UNCLAIMED RANK" &&
                !obj.isInterim
              )
                return null;

              const stats = [];
              const isUnclaimedItem = Boolean(obj.isUnclaimed);

              if (!hideStats) {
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

                if (isUnclaimedItem) {
                  stats.push({ value: "---", label: valueLabel });
                } else if (
                  !isArray &&
                  points !== undefined &&
                  time !== undefined
                ) {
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
                  ? "INTERIM TOP TIME"
                  : String(
                      isArray
                        ? meta.name || pKey
                        : obj.label ||
                            obj.name ||
                            meta.name ||
                            pKey ||
                            "UNKNOWN",
                    ).toUpperCase();

              return (
                <div
                  key={`${pKey}-${i}`}
                  data-index={i}
                  className={
                    obj.isInterim
                      ? "opacity-60 grayscale pointer-events-none"
                      : ""
                  }
                >
                  <div className="pb-3">
                    <ASRListItem
                      variant="card"
                      isCompact={isCompact}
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
                      isUnclaimed={isUnclaimedItem || Boolean(obj.isInterim)}
                      shouldFade={isUnclaimedItem || Boolean(obj.shouldFade)}
                      subtitle={
                        isUnclaimedItem ? (
                          "--"
                        ) : hideSubtitle ? null : showDateSubtitle ? (
                          (() => {
                            const rawDate = obj.date || obj.dateSet;
                            const parsedDate = rawDate ? parseSafeDate(String(rawDate)) : null;
                            if (!parsedDate) return null;
                            return (
                              <span className="inline-flex items-center gap-1.5 tabular-nums leading-none">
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
                                className="hover:underline active:opacity-50 transition-all text-left truncate"
                              >
                                {locText}
                              </button>
                            );
                          })()
                        )
                      }
                      flag={getCombinedFlags(isArray ? undefined : obj, meta)}
                      stats={stats}
                      videoUrl={
                        explicitVideoUrl ||
                        obj.videoUrl ||
                        obj.demoVideo ||
                        skillMeta.demoVideo ||
                        skillMeta.videoUrl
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
                          (!entityType && !isArray && (Boolean(obj.label) || (Boolean(obj.name) && valueLabel === "IMPACT")));
                        const isPlayerOrSetterRow =
                          entityType === "player" ||
                          entityType === "setter" ||
                          (!entityType && !isChallengeRow);

                        if (isChallengeRow) {
                          const name = String(obj.label || obj.name || meta.name || pKey || "");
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
                        else if (
                          !isArray &&
                          obj.name &&
                          valueLabel === "IMPACT"
                        )
                          onEntityClick("challenge", { name: obj.name });
                        else if (onPlayerClick) onPlayerClick(meta);
                        else onEntityClick("player", meta);
                      }}
                      showVideoIcon={true}
                    />
                  </div>
                </div>
              );
            })}
            {visibleCount < finalAthletes.length && (
              <div
                ref={loaderRef}
                onClick={loadMore}
                className="h-20 w-full flex flex-col items-center justify-center cursor-pointer select-none py-4 group active:scale-95 transition-transform"
                role="button"
                tabIndex={0}
                aria-label="Load more records"
                title="Tap to load more records"
              >
                <div className="w-8 h-8 rounded-full border-2 border-zinc-600/30 border-t-zinc-400 dark:border-zinc-700/40 dark:border-t-zinc-200 animate-spin" />
              </div>
            )}
          </div>
        ) : (
          <div
            className={cn(
              "p-8 sm:p-12 w-full max-w-sm mx-auto mt-4 rounded-[2rem] border border-dashed flex flex-col items-center justify-center text-center gap-4 transition-colors",
              "theme-panel",
            )}
          >
            <div
              className={cn(
                "w-14 h-14 rounded-full flex items-center justify-center mb-1",
                "bg-black/5 dark:bg-white/5",
              )}
            >
              <Activity size={24} className={"theme-text-faint"} />
            </div>
            <h2
              className={cn(
                "text-sm sm:text-base font-black uppercase tracking-widest",
                "theme-text-base",
              )}
            >
              NO ENTRIES FOUND
            </h2>
          </div>
        )}
      </div>
    </div>
  );
};
