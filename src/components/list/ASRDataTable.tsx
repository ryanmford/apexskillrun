import React, { useContext } from "react";
import { cn, getCombinedFlags } from "../../lib/asr-utils";
import { ThemeContext } from "../../theme-context";
import { ASRListItem } from "../ASRListItems";
import { ASREmptyState } from "../common/ASREmptyState";
import { useVirtualizer, useWindowVirtualizer } from "@tanstack/react-virtual";
import { useDataStore } from "../../store/useDataStore";
import { useAppStore } from "../../store/useAppStore";
import { useAppNavigation } from "../../hooks/useDerivedData";
import {
  ASRListDividerRow,
  LIST_QUEUE_ACTION_GUTTER_CLS,
  LIST_VIDEO_ICON_GUTTER_CLS,
  LIST_VIDEO_THUMB_GUTTER_CLS,
  getListFrameClass,
  getListStatColumnWidthClass,
  triggerEntityRowPrefetch,
} from "./list-shared";

interface ColumnDef<T> {
  key: keyof T | string;
  label: React.ReactNode;
  type?: string;
  isRank?: boolean;
  color?: string;
  width?: string;
  onHeaderClick?: () => void;
  isActiveSort?: boolean;
  headerControl?: React.ReactNode;
  getValue?: (item: T) => React.ReactNode;
  getSubValue?: (item: T) => React.ReactNode;
  getValueClassName?: (item: T) => string;
}

interface ASRDataTableProps<T = Record<string, unknown>> {
  data: T[];
  columns: ColumnDef<T>[];
  viewType?: "hairline" | "table" | "card";
  isCompact?: boolean;
  onItemClick?: (item: T) => void;
  emptyMessage?: string;
  isLoading?: boolean;
  visibleCount?: number;
  observerTarget?: React.RefObject<HTMLDivElement> | null;
  scrollElementRef?: React.RefObject<HTMLElement | null>;
  showRankings?: boolean;
  hideRankColumn?: boolean;
  hideSubtitle?: boolean;
  middleLabel?: React.ReactNode;
  headerRightControl?: React.ReactNode;
  showVideoColumn?: boolean;
  videoVariant?: "thumb" | "icon";
  videoAccent?: "blue" | "emerald";
  enableHoverSync?: boolean;
  highlightItemKey?: string | null;
  queuedItemKeys?: Set<string> | null;
  onToggleQueueItem?: (item: T) => void;
}

interface VirtualTableRowItem extends Record<string, unknown> {
  isDivider?: boolean;
  label?: string;
  rank?: number | string;
  currentRank?: number | string;
  name?: string;
  displayName?: string;
  subtitle?: React.ReactNode;
  pKey?: string;
  id?: string;
  flag?: string;
  country?: string;
  firstRunVideoUrl?: string;
  videoUrl?: string;
  demoVideo?: string;
  mapUrl?: string;
  shouldFade?: boolean;
  badgeContent?: React.ReactNode;
}

interface MemoizedVirtualRowProps<T> {
  virtualRow: import("@tanstack/react-virtual").VirtualItem;
  item: T & VirtualTableRowItem;
  isLast: boolean;
  theme: "light" | "dark";
  isCompact?: boolean;
  hideRankColumn?: boolean;
  hideSubtitle?: boolean;
  statColumns: ColumnDef<T>[];
  columns: ColumnDef<T>[];
  showVideoColumn: boolean;
  videoVariant: "thumb" | "icon";
  videoAccent: "blue" | "emerald";
  onItemClick?: (item: T) => void;
  onItemHover?: (item: T, isHovering: boolean) => void;
  activeSkillId?: string | null;
  highlightItemKey?: string | null;
  isQueued?: boolean;
  onToggleQueueItem?: (item: T) => void;
  measureElement: (node: Element | null) => void;
  scrollMargin?: number;
}

const MemoizedVirtualRow = React.memo(
  ({
    virtualRow,
    item,
    isLast,
    theme,
    isCompact,
    hideRankColumn,
    hideSubtitle,
    statColumns,
    columns,
    showVideoColumn,
    videoVariant,
    videoAccent,
    onItemClick,
    onItemHover,
    activeSkillId,
    highlightItemKey,
    isQueued,
    onToggleQueueItem,
    measureElement,
    scrollMargin = 0,
  }: MemoizedVirtualRowProps<Record<string, unknown>>) => {
    const absoluteTransform = `translateY(${virtualRow.start - scrollMargin}px)`;
    const isDark = theme === "dark";

    const itemRef = React.useRef(item);
    itemRef.current = item;
    const onItemClickRef = React.useRef(onItemClick);
    onItemClickRef.current = onItemClick;
    const onItemHoverRef = React.useRef(onItemHover);
    onItemHoverRef.current = onItemHover;
    const onToggleQueueRef = React.useRef(onToggleQueueItem);
    onToggleQueueRef.current = onToggleQueueItem;

    const stats = React.useMemo(() => {
      if (!item) return [];
      return statColumns.map((c) => ({
        value: (typeof c.getValue === "function"
          ? c.getValue(item)
          : item[c.key as keyof typeof item]) as React.ReactNode,
        subValue:
          typeof c.getSubValue === "function" ? c.getSubValue(item) : undefined,
        valueClassName:
          typeof c.getValueClassName === "function"
            ? c.getValueClassName(item)
            : undefined,
        color: c.color,
        label: c.label,
      }));
    }, [statColumns, item]);

    const handleClick = React.useCallback(() => {
      if (onItemClickRef.current && itemRef.current) {
        onItemClickRef.current(itemRef.current);
      }
    }, []);

    const handleHover = React.useCallback((isHovering: boolean) => {
      if (onItemHoverRef.current && itemRef.current) {
        onItemHoverRef.current(itemRef.current, isHovering);
      }
    }, []);

    const handleToggleQueue = React.useCallback(() => {
      if (onToggleQueueRef.current && itemRef.current) {
        onToggleQueueRef.current(itemRef.current);
      }
    }, []);

    if (!item) return null;

    if (item.isDivider) {
      return (
        <ASRListDividerRow
          isDark={isDark}
          variant="subtle"
          dataIndex={virtualRow.index}
          measureRef={measureElement}
          label={String(item.label || "")}
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            width: "100%",
            transform: absoluteTransform,
          }}
        />
      );
    }

    const rowTitle = item.displayName || item.name || "";

    return (
      <div
        data-index={virtualRow.index}
        ref={measureElement}
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width: "100%",
          transform: absoluteTransform,
        }}
        className={cn(
          "w-full",
          !isLast &&
            (isDark
              ? "border-b border-white/[0.06]"
              : "border-b border-black/[0.06]"),
        )}
      >
        <ASRListItem
          variant="hairline"
          isCompact={isCompact}
          rank={hideRankColumn ? null : (item.currentRank ?? item.rank ?? null)}
          hideMapPin={hideRankColumn}
          title={rowTitle}
          subtitle={hideSubtitle ? null : item.subtitle || null}
          flag={getCombinedFlags(item)}
          stats={stats}
          videoUrl={item.firstRunVideoUrl || item.videoUrl || item.demoVideo || null}
          videoTitle={String(rowTitle).trim() || undefined}
          videoVariant={videoVariant}
          videoAccent={videoAccent}
          mapUrl={item.mapUrl || null}
          columns={columns}
          shouldFade={Boolean(item.shouldFade)}
          badgeContent={item.badgeContent}
          onClick={handleClick}
          onHover={handleHover}
          isHighlighted={Boolean(
            (activeSkillId &&
              (item.id === activeSkillId ||
                item.pKey === activeSkillId ||
                item.name === activeSkillId)) ||
              (highlightItemKey &&
                (item.id === highlightItemKey ||
                  item.pKey === highlightItemKey ||
                  item.name === highlightItemKey)),
          )}
          showVideoIcon={showVideoColumn}
          isQueued={Boolean(isQueued)}
          onToggleQueue={onToggleQueueItem ? handleToggleQueue : undefined}
        />
      </div>
    );
  },
);

export interface ASRDataTableRef {
  scrollToIndex: (
    index: number,
    align?: "start" | "center" | "end" | "auto",
  ) => void;
}

const ASRDataTableInner = React.forwardRef<ASRDataTableRef, ASRDataTableProps<Record<string, unknown>>>(
    (
      {
        data,
        columns = [],
        isCompact = false,
        onItemClick,
        isLoading = false,
        showRankings = true,
        hideRankColumn = false,
        hideSubtitle = false,
        middleLabel = "PLAYER / DATA",
        headerRightControl,
        showVideoColumn = false,
        videoVariant = "thumb",
        videoAccent = "blue",
        scrollElementRef,
        enableHoverSync = false,
        highlightItemKey = null,
        queuedItemKeys = null,
        onToggleQueueItem,
      },
      ref,
    ) => {
      const theme = useContext(ThemeContext);
      const isDark = theme === "dark";
      const hasError = useDataStore((s) => s.hasError);
      const { prefetchEntity } = useAppNavigation();
      const activeSkillId = useAppStore((s) =>
        enableHoverSync ? s.hoveredSkillId || s.activeSkillId : null,
      );
      const setHoveredSkillId = useAppStore((s) => s.setHoveredSkillId);

      const handleItemHover = React.useCallback(
        (item: Record<string, unknown>, isHovering: boolean) => {
          const itemName = (item?.name as string) || "";
          const itemPKey = (item?.pKey as string) || "";
          const itemId = itemName || (item?.id as string) || itemPKey || null;
          const isChallengeRow =
            enableHoverSync ||
            Array.isArray(item?.parsedCoords) ||
            typeof item?.totalAllTimeRuns === "number" ||
            typeof item?.points === "number";
          const isPlayerOrSetterRow =
            !isChallengeRow &&
            (Boolean(itemPKey) ||
              typeof item?.rating === "number" ||
              typeof item?.impact === "number" ||
              typeof item?.sets === "number");

          triggerEntityRowPrefetch({
            isHovering,
            isChallenge: isChallengeRow,
            isPlayerOrSetter: isPlayerOrSetterRow,
            challengeName: itemName,
            playerKey: itemPKey || itemName,
          });
          if (isHovering) {
            prefetchEntity();
            if (enableHoverSync) {
              setHoveredSkillId(itemId);
            }
          } else if (enableHoverSync) {
            if (!itemId || useAppStore.getState().hoveredSkillId === itemId) {
              setHoveredSkillId(null);
            }
          }
        },
        [prefetchEntity, setHoveredSkillId, enableHoverSync],
      );

      const estimateSize = React.useCallback(() => {
        return isCompact ? 60 : 66;
      }, [isCompact]);

      const itemKeys = React.useMemo(() => {
        if (!data || data.length === 0) return [];
        const seen = new Set<string>();
        return data.map(
          (row: Record<string, unknown> | null | undefined, idx: number) => {
            if (!row || row.isDivider) return `divider_${idx}`;
            const baseKey = String(
              row.id || row.pKey || row.name || `item_${idx}`,
            );
            if (!seen.has(baseKey)) {
              seen.add(baseKey);
              return baseKey;
            }
            const dedupKey = `${baseKey}_${idx}`;
            seen.add(dedupKey);
            return dedupKey;
          },
        );
      }, [data]);

      const getItemKey = React.useCallback(
        (index: number) => itemKeys[index] ?? `item_${index}`,
        [itemKeys],
      );

      const listContainerRef = React.useRef<HTMLDivElement | null>(null);
      const [scrollMargin, setScrollMargin] = React.useState(0);

      React.useLayoutEffect(() => {
        if (scrollElementRef || typeof window === "undefined") return;
        const measureMargin = () => {
          const el = listContainerRef.current;
          if (!el) return;
          const next = Math.max(
            0,
            Math.round(el.getBoundingClientRect().top + window.scrollY),
          );
          setScrollMargin((prev) => (Math.abs(prev - next) > 1 ? next : prev));
        };
        measureMargin();

        let ro: ResizeObserver | null = null;
        if (typeof ResizeObserver !== "undefined") {
          ro = new ResizeObserver(measureMargin);
          if (listContainerRef.current) ro.observe(listContainerRef.current);
          if (document.body) ro.observe(document.body);
        }
        window.addEventListener("resize", measureMargin, { passive: true });
        return () => {
          window.removeEventListener("resize", measureMargin);
          ro?.disconnect();
        };
      }, [scrollElementRef, data?.length, showRankings, isCompact]);

      const windowVirtualizer = useWindowVirtualizer({
        count: !scrollElementRef ? data?.length || 0 : 0,
        estimateSize,
        overscan: 6,
        scrollMargin,
        initialRect: { width: 400, height: 640 },
        getItemKey,
      });

      const [isElementReady, setIsElementReady] = React.useState(() =>
        Boolean(scrollElementRef?.current),
      );
      React.useLayoutEffect(() => {
        if (!scrollElementRef) return;
        const ready = Boolean(scrollElementRef.current);
        if (ready !== isElementReady) {
          setIsElementReady(ready);
        }
      }, [scrollElementRef, isElementReady, data?.length]);

      const elementVirtualizer = useVirtualizer({
        count:
          scrollElementRef && (isElementReady || Boolean(scrollElementRef.current))
            ? data?.length || 0
            : 0,
        getScrollElement: () => scrollElementRef?.current || null,
        estimateSize,
        overscan: 6,
        initialRect: { width: 400, height: 640 },
        getItemKey,
      });

      const virtualizer = scrollElementRef
        ? elementVirtualizer
        : windowVirtualizer;
      const activeScrollMargin = scrollElementRef
        ? 0
        : (windowVirtualizer.options.scrollMargin ?? scrollMargin);

      React.useImperativeHandle(
        ref,
        () => ({
          scrollToIndex: (
            index: number,
            align: "start" | "center" | "end" | "auto" = "center",
          ) => {
            if (!data || index < 0 || index >= data.length) return;
            if (!scrollElementRef && typeof window !== "undefined") {
              const containerEl = listContainerRef.current;
              const liveMargin = containerEl
                ? Math.max(
                    0,
                    Math.round(
                      containerEl.getBoundingClientRect().top + window.scrollY,
                    ),
                  )
                : activeScrollMargin;

              const headerEl = document.querySelector("header");
              const baseHeaderBottom = headerEl
                ? Math.max(0, headerEl.getBoundingClientRect().bottom)
                : 0;
              const topObstruction =
                baseHeaderBottom + (showRankings ? 38 : 0);
              const mobileNavEl = document.querySelector(
                'nav[aria-label="Mobile navigation"]',
              );
              const navRect = mobileNavEl?.getBoundingClientRect();
              const bottomObstruction =
                navRect && navRect.height > 0 && navRect.top < window.innerHeight
                  ? Math.max(0, window.innerHeight - navRect.top)
                  : 0;
              const visibleTop = topObstruction;
              const visibleBottom = Math.max(
                visibleTop + 120,
                window.innerHeight - bottomObstruction,
              );
              const visibleCenterY = (visibleTop + visibleBottom) / 2;

              virtualizer.scrollToIndex(index, { align });

              window.requestAnimationFrame(() => {
                const renderedRow = listContainerRef.current?.querySelector(
                  `[data-index="${index}"]`,
                ) as HTMLElement | null;
                if (renderedRow) {
                  const rect = renderedRow.getBoundingClientRect();
                  const desiredViewportY =
                    align === "start"
                      ? visibleTop + 12
                      : align === "end"
                        ? visibleBottom - rect.height - 12
                        : visibleCenterY - rect.height / 2;
                  const delta = rect.top - desiredViewportY;
                  if (Math.abs(delta) > 2) {
                    window.scrollTo({
                      top: Math.max(0, window.scrollY + delta),
                    });
                  }
                } else if (align === "center") {
                  const estRow = estimateSize();
                  const approxDocY = liveMargin + index * estRow + estRow / 2;
                  window.scrollTo({
                    top: Math.max(0, approxDocY - visibleCenterY),
                  });
                }
              });
              return;
            }
            virtualizer.scrollToIndex(index, { align });
          },
        }),
        [virtualizer, data, scrollElementRef, activeScrollMargin, estimateSize, showRankings],
      );

      const statColumns = React.useMemo(
        () => columns.filter((c) => !c.isRank && c.type !== "profile"),
        [columns],
      );
      const hasHeaderControl = React.useMemo(
        () => statColumns.some((c) => Boolean(c.headerControl)),
        [statColumns],
      );

      if (isLoading) {
        return (
          <div className="flex flex-col w-full px-3 sm:px-4 pt-2 pb-28 asr-fade-in">
            <div
              className={cn(
                "rounded-2xl border overflow-hidden divide-y",
                isDark
                  ? "bg-[#050507] border-white/[0.08] divide-white/[0.06]"
                  : "bg-white border-black/[0.08] divide-black/[0.06]",
              )}
            >
              {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
                <div
                  key={i}
                  className="h-[60px] px-4 flex items-center justify-between gap-4 animate-pulse"
                >
                  <div className="flex items-center gap-3 flex-1 min-w-0">
                    <div
                      className={cn(
                        "w-7 h-5 rounded-md shrink-0",
                        isDark ? "bg-white/[0.06]" : "bg-black/[0.06]",
                      )}
                    />
                    <div className="flex flex-col gap-1.5 flex-1">
                      <div
                        className={cn(
                          "h-3.5 w-36 rounded-full",
                          isDark ? "bg-white/[0.08]" : "bg-black/[0.08]",
                        )}
                      />
                      <div
                        className={cn(
                          "h-2.5 w-20 rounded-full",
                          isDark ? "bg-white/[0.04]" : "bg-black/[0.04]",
                        )}
                      />
                    </div>
                  </div>
                  <div
                    className={cn(
                      "h-4 w-14 rounded-md shrink-0",
                      isDark ? "bg-white/[0.08]" : "bg-black/[0.08]",
                    )}
                  />
                </div>
              ))}
            </div>
          </div>
        );
      }

      if (!data || data.length === 0) {
        if (hasError) {
          return (
            <div className="flex flex-col items-center justify-center p-6 sm:p-10 text-center min-h-[45vh]">
              <ASREmptyState
                theme={theme}
                title="NETWORK ERROR"
                message="WE COULDN'T CONNECT TO THE DATA SERVER."
              />
            </div>
          );
        }
        return (
          <div className="flex flex-col items-center justify-center p-6 sm:p-10 text-center min-h-[45vh]">
            <ASREmptyState
              theme={theme}
              title="NO RECORDS FOUND"
              message="TRY ADJUSTING YOUR FILTERS OR SEARCH TERM."
            />
          </div>
        );
      }

      return (
        <div
          className="flex flex-col w-full px-3 sm:px-4 pb-[calc(var(--asr-dock-clearance)+1.5rem)] md:pb-12"
          onPointerLeave={(e) => {
            if (enableHoverSync && e.pointerType === "mouse") {
              setHoveredSkillId(null);
            }
          }}
        >
          <div
            className={getListFrameClass(isDark, {
              overflowVisible:
                hasHeaderControl || (!scrollElementRef && showRankings),
            })}
          >
            {showRankings && (
              <div
                className={cn(
                  "flex items-center justify-between gap-2.5 text-[10px] font-black uppercase tracking-widest select-none border-b rounded-t-2xl",
                  !scrollElementRef && "sticky top-[var(--asr-header-h,56px)] z-20",
                  hasHeaderControl
                    ? "px-3 sm:px-4 py-1 sm:py-1.5"
                    : isCompact
                      ? "px-3 py-2"
                      : "px-3 sm:px-4 py-2.5",
                  !scrollElementRef
                    ? isDark
                      ? "text-zinc-400 border-white/[0.08] bg-[#08080b]"
                      : "text-zinc-500 border-black/[0.08] bg-[#F8F8FA]"
                    : isDark
                      ? "text-zinc-500 border-white/[0.08] bg-white/[0.02]"
                      : "text-zinc-500 border-black/[0.08] bg-black/[0.02]",
                )}
              >
                <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
                  {!hideRankColumn && (
                    <div
                      className={cn(
                        "shrink-0 text-center",
                        isCompact ? "w-7" : "w-7 sm:w-9",
                      )}
                    >
                      RANK
                    </div>
                  )}
                  <div className="flex-1 min-w-0 text-left truncate">
                    {middleLabel}
                  </div>
                </div>
                {headerRightControl ? (
                  <div className="flex items-center shrink-0">
                    {headerRightControl}
                  </div>
                ) : (
                  <div
                    className={cn(
                      "flex items-center shrink-0",
                      isCompact ? "gap-2" : "gap-2 sm:gap-4",
                    )}
                  >
                    {statColumns.map((c, i: number) => {
                      const colWidthCls = getListStatColumnWidthClass(
                        c.width,
                        isCompact,
                      );

                      if (c.headerControl) {
                        return (
                          <div
                            key={i}
                            className={cn("flex justify-end text-right shrink-0", colWidthCls)}
                          >
                            {c.headerControl}
                          </div>
                        );
                      }

                      if (c.onHeaderClick) {
                        return (
                          <button
                            key={i}
                            type="button"
                            onClick={c.onHeaderClick}
                            className={cn(
                              "flex items-center justify-end text-right shrink-0 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded px-1 -mx-1 py-0.5 active:scale-95",
                              colWidthCls,
                              c.isActiveSort
                                ? isDark
                                  ? "text-white"
                                  : "text-zinc-950"
                                : isDark
                                  ? "text-zinc-500 hover:text-zinc-200"
                                  : "text-zinc-500 hover:text-zinc-900",
                            )}
                          >
                            {c.label}
                          </button>
                        );
                      }

                      return (
                        <div
                          key={i}
                          className={cn("flex justify-end text-right shrink-0", colWidthCls)}
                        >
                          {c.label}
                        </div>
                      );
                    })}
                    {showVideoColumn && (
                      <div
                        className={
                          videoVariant === "thumb"
                            ? LIST_VIDEO_THUMB_GUTTER_CLS
                            : LIST_VIDEO_ICON_GUTTER_CLS
                        }
                      />
                    )}
                    {onToggleQueueItem && (
                      <div className={LIST_QUEUE_ACTION_GUTTER_CLS} />
                    )}
                  </div>
                )}
              </div>
            )}

            <div
              ref={listContainerRef}
              className="overflow-hidden rounded-b-2xl"
              style={{
                width: "100%",
                position: "relative",
                height: virtualizer.getTotalSize(),
              }}
            >
              {virtualizer.getVirtualItems().map((virtualRow) => {
                const item = data[virtualRow.index] as Record<string, unknown> &
                  VirtualTableRowItem;
                const upperKey = item?.name ? String(item.name).toUpperCase() : "";
                return (
                  <MemoizedVirtualRow
                    key={virtualRow.key}
                    virtualRow={virtualRow}
                    item={item}
                    isLast={virtualRow.index === data.length - 1}
                    theme={theme}
                    isCompact={isCompact}
                    hideRankColumn={hideRankColumn}
                    hideSubtitle={hideSubtitle}
                    statColumns={statColumns}
                    columns={columns}
                    showVideoColumn={showVideoColumn}
                    videoVariant={videoVariant}
                    videoAccent={videoAccent}
                    onItemClick={onItemClick}
                    onItemHover={handleItemHover}
                    activeSkillId={activeSkillId}
                    highlightItemKey={highlightItemKey}
                    isQueued={Boolean(upperKey && queuedItemKeys?.has(upperKey))}
                    onToggleQueueItem={onToggleQueueItem}
                    measureElement={virtualizer.measureElement}
                    scrollMargin={activeScrollMargin}
                  />
                );
              })}
            </div>
          </div>
        </div>
      );
    },
);

export const ASRDataTable = React.memo(ASRDataTableInner) as unknown as <
  T = Record<string, unknown>,
>(
  props: ASRDataTableProps<T> & { ref?: React.Ref<ASRDataTableRef> },
) => React.ReactElement | null;
