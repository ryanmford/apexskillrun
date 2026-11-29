import React, { useContext } from "react";
import { cn, getCombinedFlags } from "../../lib/asr-utils";
import { ThemeContext } from "../../theme-context";
import { ASRListItem } from "../ASRListItems";
import { ASREmptyState } from "../common/ASREmptyState";
import { useVirtualizer, useWindowVirtualizer } from '@tanstack/react-virtual';
import { useDataStore } from "../../store/useDataStore";
import { useAppStore } from "../../store/useAppStore";
import { useAppNavigation } from "../../hooks/useDerivedData";
import {
  prefetchChallengeDetail,
  cancelPrefetchChallengeDetail,
  prefetchPlayerDetail,
  cancelPrefetchPlayerDetail,
} from "../../hooks/useASRData";

interface ColumnDef<T> {
  key: keyof T | string;
  label: React.ReactNode;
  type?: string;
  isRank?: boolean;
  color?: string;
  width?: string;
  onHeaderClick?: () => void;
  isActiveSort?: boolean;
  getValue?: (item: T) => React.ReactNode;
  getSubValue?: (item: T) => React.ReactNode;
  getValueClassName?: (item: T) => string;
}

interface ASRDataTableProps<T = Record<string, unknown>> {
 data: T[];
 columns: ColumnDef<T>[];
 viewType?: "table" | "card";
 isCompact?: boolean;
 onItemClick?: (item: T) => void;
 emptyMessage?: string;
 isLoading?: boolean;
 visibleCount?: number;
 observerTarget?: React.RefObject<HTMLDivElement> | null;
 scrollElementRef?: React.RefObject<HTMLElement | null>;
 showRankings?: boolean;
 hideSubtitle?: boolean;
 middleLabel?: React.ReactNode;
 showVideoColumn?: boolean;
 enableHoverSync?: boolean;
}

interface MemoizedVirtualRowProps<T> {
  virtualRow: import("@tanstack/react-virtual").VirtualItem;
  item: T & { isDivider?: boolean; rank?: number; name?: string; pKey?: string; id?: string };
  viewType: "table" | "card";
  isCompact?: boolean;
  statColumns: ColumnDef<T>[];
  columns: ColumnDef<T>[];
  showVideoColumn: boolean;
  onItemClick?: (item: T) => void;
  onItemHover?: (item: T, isHovering: boolean) => void;
  activeSkillId?: string | null;
  measureElement: (node: Element | null) => void;
}

const MemoizedVirtualRow = React.memo(({
  virtualRow,
  item,
  viewType,
  isCompact,
  statColumns,
  columns,
  showVideoColumn,
  onItemClick,
  onItemHover,
  activeSkillId,
  measureElement
}: MemoizedVirtualRowProps<Record<string, unknown>>) => {
  const absoluteTransform = `translateY(${virtualRow.start}px)`;

  const itemRef = React.useRef(item);
  itemRef.current = item;
  const onItemClickRef = React.useRef(onItemClick);
  onItemClickRef.current = onItemClick;
  const onItemHoverRef = React.useRef(onItemHover);
  onItemHoverRef.current = onItemHover;

  const stats = React.useMemo(() => {
    if (!item) return [];
    return statColumns.map((c) => ({
      value: typeof c.getValue === "function" ? c.getValue(item) : item[c.key as keyof typeof item],
      subValue: typeof c.getSubValue === "function" ? c.getSubValue(item) : undefined,
      valueClassName: typeof c.getValueClassName === "function" ? c.getValueClassName(item) : undefined,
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

  if (!item) return null;

  if (item.isDivider) {
    return (
      <div
        data-index={virtualRow.index}
        ref={measureElement}
        style={{
          position: "absolute",
          top: 0, left: 0, width: "100%", transform: absoluteTransform,
        }}
        className={cn(
          "flex items-center gap-4 py-8 px-4",
          viewType === "card" ? "col-span-full" : "",
        )}
      >
        <div className="h-[1px] flex-1 bg-zinc-800/20" />
        <span className="text-[10px] font-black uppercase tracking-[0.2em] theme-text-muted">
          {item.label}
        </span>
        <div className="h-[1px] flex-1 bg-zinc-800/20" />
      </div>
    );
  }

  return (
    <div
      data-index={virtualRow.index}
      ref={measureElement}
      style={{
        position: "absolute",
        top: 0, left: 0, width: "100%", transform: absoluteTransform,
      }}
      className={cn("w-full px-4", viewType === "card" && "pb-3")}
    >
      <ASRListItem
        variant={viewType}
        isCompact={isCompact}
        rank={item.currentRank}
        title={item.displayName || item.name}
        subtitle={(item.subtitle as React.ReactNode) || null}
        flag={getCombinedFlags(item)}
        stats={stats}
        videoUrl={item.videoUrl || item.demoVideo}
        mapUrl={item.mapUrl}
        columns={columns}
        shouldFade={item.shouldFade}
        badgeContent={item.badgeContent}
        onClick={handleClick}
        onHover={handleHover}
        isHighlighted={!!(activeSkillId && (item.id === activeSkillId || item.pKey === activeSkillId || item.name === activeSkillId))}
        showVideoIcon={showVideoColumn}
      />
    </div>
  );
});

export interface ASRDataTableRef {
  scrollToIndex: (index: number, align?: 'start' | 'center' | 'end' | 'auto') => void;
}

export const ASRDataTable = React.memo(
 React.forwardRef<ASRDataTableRef, ASRDataTableProps>(({
 data,
 columns = [],
 viewType = "table",
 isCompact = false,
 onItemClick,
 isLoading = false,
 showRankings = true,
 middleLabel = "PLAYER / DATA",
 showVideoColumn = false,
 scrollElementRef,
 enableHoverSync = false,
 }, ref) => {
 const theme = useContext(ThemeContext);
 const hasError = useDataStore(s => s.hasError);
 const { prefetchEntity } = useAppNavigation();
 const activeSkillId = useAppStore(s => enableHoverSync ? s.activeSkillId : null);
 const setActiveSkillId = useAppStore(s => s.setActiveSkillId);

 const handleItemHover = React.useCallback((item: Record<string, unknown>, isHovering: boolean) => {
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

   if (isHovering) {
     prefetchEntity();
     if (isChallengeRow && itemName) {
       prefetchChallengeDetail(itemName);
     } else if (isPlayerOrSetterRow && (itemPKey || itemName)) {
       prefetchPlayerDetail(itemPKey || itemName);
     }
     if (enableHoverSync) {
       setActiveSkillId(itemId);
     }
   } else {
     if (isChallengeRow && itemName) {
       cancelPrefetchChallengeDetail(itemName);
     } else if (isPlayerOrSetterRow && (itemPKey || itemName)) {
       cancelPrefetchPlayerDetail(itemPKey || itemName);
     }
     if (enableHoverSync) {
       if (!itemId || useAppStore.getState().activeSkillId === itemId) {
         setActiveSkillId(null);
       }
     }
   }
 }, [prefetchEntity, setActiveSkillId, enableHoverSync]);
 
 const estimateSize = React.useCallback(() => {
   return viewType === "card" 
     ? (isCompact ? 76 : window.innerWidth >= 1024 ? 120 : window.innerWidth >= 640 ? 100 : 100) 
     : (window.innerWidth >= 1024 ? 80 : 64);
 }, [viewType, isCompact]);

 const itemKeys = React.useMemo(() => {
   if (!data || data.length === 0) return [];
   const seen = new Set<string>();
   return data.map((row: Record<string, unknown> | null | undefined, idx: number) => {
     if (!row || row.isDivider) return `divider_${idx}`;
     const baseKey = String(row.id || row.pKey || row.name || `item_${idx}`);
     if (!seen.has(baseKey)) {
       seen.add(baseKey);
       return baseKey;
     }
     const dedupKey = `${baseKey}_${idx}`;
     seen.add(dedupKey);
     return dedupKey;
   });
 }, [data]);

 const getItemKey = React.useCallback(
   (index: number) => itemKeys[index] ?? `item_${index}`,
   [itemKeys]
 );

 const windowVirtualizer = useWindowVirtualizer({
 count: !scrollElementRef ? (data?.length || 0) : 0,
 estimateSize,
 overscan: 5,
 getItemKey,
 });

 const [isElementReady, setIsElementReady] = React.useState(() => Boolean(scrollElementRef?.current));
 React.useLayoutEffect(() => {
   const ready = Boolean(scrollElementRef?.current);
   setIsElementReady(prev => (prev === ready ? prev : ready));
 }, [scrollElementRef]);

 const elementVirtualizer = useVirtualizer({
   count: scrollElementRef && (isElementReady || Boolean(scrollElementRef.current)) ? (data?.length || 0) : 0,
   getScrollElement: () => scrollElementRef?.current || null,
   estimateSize,
   overscan: 5,
   getItemKey,
 });

 const virtualizer = scrollElementRef ? elementVirtualizer : windowVirtualizer;

 React.useImperativeHandle(ref, () => ({
   scrollToIndex: (index: number, align: 'start' | 'center' | 'end' | 'auto' = 'center') => {
     virtualizer.scrollToIndex(index, { align });
   }
 }), [virtualizer]);

 const statColumns = React.useMemo(() => columns.filter((c) => !c.isRank && c.type !== "profile"), [columns]);

 if (isLoading) {
  return (
    <div className="flex flex-col w-full px-4 pt-2 animate-in fade-in slide-in-from-bottom-2 duration-300 pb-32">
      <div className="flex flex-col gap-3 max-w-7xl mx-auto w-full">
        {[1, 2, 3, 4, 5, 6, 7].map((i) => (
          <div
            key={i}
            className={cn(
              "h-[76px] sm:h-[96px] lg:h-[116px] w-full rounded-[1.25rem] sm:rounded-[1.5rem] lg:rounded-[2rem] border flex items-center px-4 gap-5 relative overflow-hidden isolate",
              theme === "dark"
                ? "bg-white/[0.02] border-white/[0.04]"
                : "bg-black/[0.02] border-black/[0.04]"
            )}
          >
            {/* Shimmer effect */}
            <div 
              className={cn(
                "absolute inset-0 -translate-x-full animate-[shimmer_2s_infinite]",
                theme === "dark" 
                  ? "bg-gradient-to-r from-transparent via-white/[0.04] to-transparent" 
                  : "bg-gradient-to-r from-transparent via-black/[0.04] to-transparent"
              )}
            />
            
            {/* Avatar Skeleton */}
            <div className="flex items-center gap-4 w-[200px] shrink-0 opacity-80">
              <div
                className={cn(
                  "w-10 h-10 rounded-full shrink-0 relative overflow-hidden",
                  theme === "dark" ? "bg-white/[0.05]" : "bg-black/[0.05]"
                )}
              />
              
              <div className="flex flex-col gap-2 flex-1">
                <div
                  className={cn(
                    "h-3 w-28 rounded-full",
                    theme === "dark" ? "bg-white/[0.08]" : "bg-black/[0.08]"
                  )}
                />
                <div
                  className={cn(
                    "h-2 w-16 rounded-full",
                    theme === "dark" ? "bg-white/[0.04]" : "bg-black/[0.04]"
                  )}
                />
              </div>
            </div>

            {/* Data Columns Skeletons */}
            <div className="flex-1 flex justify-end gap-12 pr-6 hidden sm:flex opacity-60">
              {[1, 2, 3].map((col) => (
                <div key={col} className="flex flex-col gap-2 items-end">
                  <div
                    className={cn(
                      "h-3 rounded-full",
                      col === 1 ? "w-12" : col === 2 ? "w-16" : "w-10",
                      theme === "dark" ? "bg-white/[0.06]" : "bg-black/[0.06]"
                    )}
                  />
                  <div
                    className={cn(
                      "h-2 rounded-full",
                      col === 1 ? "w-8" : col === 2 ? "w-10" : "w-14",
                      theme === "dark" ? "bg-white/[0.03]" : "bg-black/[0.03]"
                    )}
                  />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
 }

  if (!data || data.length === 0) {
    if (hasError) {
      return (
        <div className="flex flex-col items-center justify-center p-6 sm:p-10 text-center animate-in fade-in duration-700 min-h-[50vh]">
          <ASREmptyState
            theme={theme as "light" | "dark"}
            title="NETWORK ERROR"
            message="WE COULDN'T CONNECT TO THE ASSETS SERVER."
          />
        </div>
      );
    }
    return (
      <div className="flex flex-col items-center justify-center p-6 sm:p-10 text-center animate-in fade-in duration-700 min-h-[50vh]">
        <ASREmptyState
          theme={theme as "light" | "dark"}
          title="NO RECORDS FOUND"
          message="TRY ADJUSTING YOUR FILTERS OR SEARCH TERM."
        />
      </div>
    );
  }

 return (
 <div
   className="flex flex-col w-full pb-32"
   onPointerLeave={(e) => {
     if (enableHoverSync && e.pointerType === "mouse") {
       setActiveSkillId(null);
     }
   }}
 >
 {showRankings && (
 <div
 className={cn(
 "flex items-center text-[8px] sm:text-[10px] lg:text-[13px] font-black uppercase tracking-widest pt-3 pb-2 select-none border-b mb-2",
 theme === "dark"
 ? "text-white/35 border-white/5"
 : "text-zinc-900/50 border-black/5",
 viewType === "card"
 ? isCompact
 ? cn("pl-3 mx-4", showVideoColumn ? "pr-3" : "pr-3.5")
 : cn("pl-3 sm:pl-6 lg:pl-8 mx-4", showVideoColumn ? "pr-3 sm:pr-5" : "pr-3.5 sm:pr-6")
 : "mx-4",
 )}
 >
 {viewType === "card" ? (
          <div className={cn("flex items-center min-w-0 pr-2 sm:pr-3 flex-1", isCompact ? "gap-2.5 sm:gap-3" : "gap-3 sm:gap-4 lg:gap-6")}>
            <div className={cn("shrink-0 flex items-center justify-center text-center", isCompact ? "w-8 sm:w-9" : "w-8 sm:w-10 lg:w-12")}>RANK</div>
            <div className="flex items-center min-w-0 flex-1 text-left">{middleLabel}</div>
          </div>
        ) : (
          <>
            <div className="w-16 sm:w-24 lg:w-32 pl-3 sm:pl-10 lg:pl-12 text-center shrink-0">RANK</div>
            <div className="flex-1 pl-2 sm:pl-8 lg:pl-10 pr-2 text-left">{middleLabel}</div>
          </>
        )}
 <div
 className={cn(
 "flex items-center",
 viewType === "card" ? (isCompact ? "gap-2" : "gap-2 sm:gap-4") : "gap-0",
 )}
 >
 {statColumns.map((c, i: number) => {
   const colWidthCls = c.width
     ? c.width
     : viewType === "card"
       ? isCompact
         ? "min-w-[54px]"
         : "min-w-[54px] sm:min-w-[80px] lg:min-w-[120px]"
       : "w-20 sm:w-24 lg:w-32 px-1 sm:px-4 lg:px-6";

   if (c.onHeaderClick) {
     return (
       <button
         key={i}
         type="button"
         onClick={c.onHeaderClick}
         className={cn(
           "flex items-center justify-end text-right shrink-0 transition-colors cursor-pointer outline-none active:scale-95",
           colWidthCls,
           c.isActiveSort
             ? theme === "dark"
               ? "text-white"
               : "text-zinc-950"
             : theme === "dark"
               ? "text-white/40 hover:text-white/80"
               : "text-zinc-900/50 hover:text-zinc-900"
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
 {showVideoColumn && <div className={cn("shrink-0", viewType === "card" ? (isCompact ? "w-8 sm:w-9 ml-2 sm:ml-2.5" : "w-10 sm:w-11 ml-2 sm:ml-3") : "w-9 sm:w-10 mr-4 sm:mr-6 lg:mr-8 ml-2")} />}
 </div>
 </div>
 )}

 <div
 style={{ width: "100%", position: "relative", height: virtualizer.getTotalSize() }}
 className="px-4"
 >
 {virtualizer.getVirtualItems().map((virtualRow) => {
 const item = data[virtualRow.index];
 return (
   <MemoizedVirtualRow
     key={virtualRow.key}
     virtualRow={virtualRow}
     item={item}
     viewType={viewType}
     isCompact={isCompact}
     statColumns={statColumns}
     columns={columns}
     showVideoColumn={showVideoColumn}
     onItemClick={onItemClick}
     onItemHover={handleItemHover}
     activeSkillId={activeSkillId}
     measureElement={virtualizer.measureElement}
   />
 );
 })}
 </div>
 </div>
 );
 }),
);
