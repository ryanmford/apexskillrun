import React, { useMemo, startTransition } from "react";
import { useSearchParams, useLocation } from "react-router-dom";
import { useDebounce } from "../../hooks/useDataHooks";
import { PageHeader } from "../common/PageHeader";
import { ASRSearchInput } from "./ASRSearchInput";
import { ASRDataTable } from "../list/ASRDataTable";
import { ErrorBoundary } from "./ErrorBoundary";
import { normalizeForSearch } from "../../lib/asr-utils";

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
  searchSubtext?: React.ReactNode;
  headerControls?: React.ReactNode;
  topControls?: React.ReactNode;
  isLoading: boolean;
  onItemClick?: (item: T) => void;
  middleLabel?: string;
  columns?: AnimatedListColumn<T>[];
  viewType?: "card" | "table";
  hideSubtitle?: boolean;
  hideTitle?: boolean;
  categoryName?: "Players" | "Teams" | "Challenges";
  showVideoColumn?: boolean;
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
  isLoading,
  onItemClick,
  middleLabel,
  columns = [],
  viewType = "card",
  hideSubtitle = false,
  hideTitle = false,
  showVideoColumn = false,
  children,
}: AnimatedListViewProps<T>) {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const searchKey = `q_${title}`;
  const search = searchParams.get("q") || searchParams.get(searchKey) || "";

  const setSearch = (val: string) => {
    startTransition(() => {
      setSearchParams(
        (prev) => {
          if (val) {
            prev.set(searchKey, val);
            prev.delete("q");
          } else {
            prev.delete(searchKey);
            prev.delete("q");
          }
          return prev;
        },
        { replace: true, state: location.state },
      );
    });
  };

  const debouncedSearch = useDebounce(search, 300);

  const searchedData = useMemo<T[]>(() => {
    const term = normalizeForSearch(String(debouncedSearch || ""));
    if (!term) return data;
    const searchTerms = term.split(/[\s,]+/).filter(Boolean);
    const rawMatches = data.filter((item) => {
      if (item?.isDivider) return true;
      const key = item?.searchKey || "";
      return searchTerms.every((t: string) => key.includes(t));
    });

    // Remove leading, trailing, and consecutive dividers so empty or single-bucket searches never render orphan dividers
    const cleaned: T[] = [];
    for (const item of rawMatches) {
      if (item?.isDivider) {
        if (cleaned.length === 0 || cleaned[cleaned.length - 1]?.isDivider) {
          continue;
        }
      }
      cleaned.push(item);
    }
    while (cleaned.length > 0 && cleaned[cleaned.length - 1]?.isDivider) {
      cleaned.pop();
    }
    return cleaned;
  }, [debouncedSearch, data]);

  return (
    <div className="flex flex-col flex-1 w-full max-w-5xl mx-auto">
      <PageHeader title={hideTitle ? undefined : title} theme={theme}>
        {topControls && <div className="flex justify-center w-full">{topControls}</div>}
        <div className="flex flex-col w-full gap-1">
          <div className="flex w-full gap-2 items-center">
            {searchPlaceholder && (
              <ASRSearchInput
                value={search}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearch(e.target.value)}
                placeholder={searchPlaceholder}
                theme={theme}
                className="flex-1 w-full"
                enableFocusShortcut="slash"
              />
            )}
            {headerControls}
          </div>
          {searchSubtext && <div>{searchSubtext}</div>}
        </div>
      </PageHeader>

      {children ? (
        typeof children === "function" ? children({ searchedData }) : children
      ) : (
        <ErrorBoundary fallbackMessage="Failed to render the data list.">
          <ASRDataTable
            data={searchedData}
            isLoading={isLoading}
            viewType={viewType}
            onItemClick={onItemClick}
            middleLabel={middleLabel}
            columns={columns}
            hideSubtitle={hideSubtitle}
            showVideoColumn={showVideoColumn}
          />
        </ErrorBoundary>
      )}
    </div>
  );
}

export const AnimatedListView = React.memo(
  AnimatedListViewInner,
) as typeof AnimatedListViewInner;
