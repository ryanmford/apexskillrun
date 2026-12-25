import React, { useMemo, startTransition } from "react";
import { useSearchParams, useLocation } from "react-router-dom";
import { useDebounce } from "../../hooks/useDataHooks";
import { PageHeader } from "../common/PageHeader";
import { ASRSearchInput } from "./ASRSearchInput";
import { ASRDataTable, type ASRDataTableRef } from "../list/ASRDataTable";
import { ErrorBoundary } from "./ErrorBoundary";
import { normalizeForSearch, pruneOrphanedDividers } from "../../lib/asr-utils";

export interface AnimatedListViewHandle<T> {
  scrollToMatch: (
    predicate: (item: T) => boolean,
    align?: "start" | "center" | "end" | "auto",
  ) => boolean;
}

interface ListItemBase {
  isDivider?: boolean;
  searchKey?: string;
}

interface AnimatedListColumn<T> {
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

interface AnimatedListViewProps<T extends ListItemBase> {
  _categoryName?: string;
  title: string;
  theme: "light" | "dark";
  data: T[];
  searchPlaceholder?: string;
  searchSubtext?:
    | React.ReactNode
    | ((props: {
        searchedData: T[];
        search: string;
        clearSearch: () => void;
      }) => React.ReactNode);
  headerControls?: React.ReactNode;
  topControls?: React.ReactNode;
  footer?: React.ReactNode;
  isLoading: boolean;
  onItemClick?: (item: T) => void;
  middleLabel?: string;
  columns?: AnimatedListColumn<T>[];
  viewType?: "hairline" | "card" | "table";
  hideSubtitle?: boolean;
  hideTitle?: boolean;
  categoryName?: "Players" | "Teams" | "Challenges" | "Setters";
  showVideoColumn?: boolean;
  highlightItemKey?: string | null;
  listRef?: React.Ref<AnimatedListViewHandle<T>>;
  children?: React.ReactNode | ((props: { searchedData: T[] }) => React.ReactNode);
}

function AnimatedListViewInner<T extends ListItemBase>({
  title,
  theme,
  data,
  searchPlaceholder,
  searchSubtext,
  headerControls,
  topControls,
  footer,
  isLoading,
  onItemClick,
  middleLabel,
  columns = [],
  viewType = "hairline",
  hideSubtitle = false,
  hideTitle = false,
  showVideoColumn = false,
  highlightItemKey = null,
  listRef,
  children,
}: AnimatedListViewProps<T>) {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const legacyKey = `q_${title}`;
  const isSearchEnabled = Boolean(searchPlaceholder);
  const urlSearch = isSearchEnabled
    ? searchParams.get("q") ?? searchParams.get(legacyKey) ?? ""
    : "";

  const [search, setSearchState] = React.useState(urlSearch);
  const lastSyncedUrlSearchRef = React.useRef(urlSearch);
  const locationStateRef = React.useRef(location.state);
  locationStateRef.current = location.state;

  React.useEffect(() => {
    if (urlSearch !== lastSyncedUrlSearchRef.current) {
      lastSyncedUrlSearchRef.current = urlSearch;
      setSearchState(urlSearch);
    }
  }, [urlSearch]);

  const commitUrlSearch = React.useCallback(
    (val: string) => {
      lastSyncedUrlSearchRef.current = val;
      startTransition(() => {
        setSearchParams(
          (prev) => {
            const currentQ = prev.get("q") ?? prev.get(legacyKey) ?? "";
            if (currentQ === val && !prev.has(legacyKey)) return prev;
            const next = new URLSearchParams(prev);
            next.delete(legacyKey);
            if (val) {
              next.set("q", val);
            } else {
              next.delete("q");
            }
            return next;
          },
          { replace: true, preventScrollReset: true, state: locationStateRef.current },
        );
      });
    },
    [setSearchParams, legacyKey],
  );

  const setSearch = React.useCallback(
    (val: string) => {
      setSearchState(val);
      if (!val) {
        commitUrlSearch("");
      }
    },
    [commitUrlSearch],
  );

  const debouncedUrlSearch = useDebounce(search, 180);
  React.useEffect(() => {
    if (!isSearchEnabled) return;
    if (debouncedUrlSearch !== lastSyncedUrlSearchRef.current) {
      commitUrlSearch(debouncedUrlSearch);
    }
  }, [debouncedUrlSearch, isSearchEnabled, commitUrlSearch]);

  const deferredSearch = React.useDeferredValue(search);
  // Bypass deferral when clearing so clearing the search box is instant
  const effectiveSearch = isSearchEnabled && search.trim() ? deferredSearch : "";

  const searchedData = useMemo<T[]>(() => {
    const term = normalizeForSearch(String(effectiveSearch || ""));
    if (!term) return pruneOrphanedDividers(data);
    const searchTerms = term.split(/[\s,]+/).filter(Boolean);
    const rawMatches = data.filter((item) => {
      if (item?.isDivider) return true;
      const key = item?.searchKey || "";
      return searchTerms.every((t: string) => key.includes(t));
    });
    return pruneOrphanedDividers(rawMatches);
  }, [effectiveSearch, data]);

  const tableRef = React.useRef<ASRDataTableRef>(null);
  const searchedDataRef = React.useRef<T[]>(searchedData);
  searchedDataRef.current = searchedData;

  React.useImperativeHandle(
    listRef,
    () => ({
      scrollToMatch: (predicate, align = "center") => {
        const idx = searchedDataRef.current.findIndex(
          (row) => row && !row.isDivider && predicate(row),
        );
        if (idx < 0) return false;
        tableRef.current?.scrollToIndex(idx, align);
        return true;
      },
    }),
    [],
  );

  return (
    <div className="flex flex-col flex-1 w-full max-w-5xl mx-auto">
      <PageHeader title={hideTitle ? undefined : title} theme={theme}>
        <div className="flex flex-col gap-2 w-full">
          {(topControls || headerControls) && (
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2 w-full">
              {topControls && (
                <div className="flex justify-center md:justify-start shrink-0">
                  {topControls}
                </div>
              )}
              {headerControls && (
                <div className="flex items-center justify-between md:justify-end w-full md:w-auto shrink-0">
                  {headerControls}
                </div>
              )}
            </div>
          )}
          {(() => {
            const resolvedSubtext =
              typeof searchSubtext === "function"
                ? searchSubtext({
                    searchedData,
                    search,
                    clearSearch: () => setSearch(""),
                  })
                : searchSubtext;
            return resolvedSubtext ? <div>{resolvedSubtext}</div> : null;
          })()}
          {searchPlaceholder && (
            <ASRSearchInput
              value={search}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearch(e.target.value)}
              placeholder={searchPlaceholder}
              theme={theme}
              className="w-full"
              enableFocusShortcut="slash"
            />
          )}
        </div>
      </PageHeader>

      {children ? (
        typeof children === "function" ? children({ searchedData }) : children
      ) : (
        <ErrorBoundary fallbackMessage="Failed to render the data list.">
          <ASRDataTable
            ref={tableRef}
            data={searchedData}
            isLoading={isLoading}
            viewType={viewType}
            onItemClick={onItemClick}
            middleLabel={middleLabel}
            columns={columns}
            hideSubtitle={hideSubtitle}
            showVideoColumn={showVideoColumn}
            highlightItemKey={highlightItemKey}
          />
        </ErrorBoundary>
      )}

      {footer && <div className="px-3 sm:px-4 pb-8">{footer}</div>}
    </div>
  );
}

export const AnimatedListView = React.memo(
  AnimatedListViewInner,
) as typeof AnimatedListViewInner;
