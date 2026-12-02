import React, { useContext } from "react";
import { ThemeContext } from "../../theme-context";
import { cn } from "../../lib/asr-utils";

export const DetailsSkeleton = () => {
  const theme = useContext(ThemeContext);
  const isDark = theme === "dark";
  const bgClass = isDark ? "bg-white/[0.04]" : "bg-black/[0.04]";
  const borderClass = isDark ? "border-white/[0.08]" : "border-black/[0.08]";

  return (
    <div
      className={cn(
        "flex flex-col w-full min-h-[70vh] asr-fade-in",
        isDark ? "bg-[#030303]" : "bg-white",
      )}
    >
      {/* Profile Header Skeleton */}
      <div className={cn("px-4 py-6 flex flex-col gap-4 border-b", borderClass)}>
        <div className="flex items-center gap-3.5 w-full">
          <div className={cn("w-[52px] h-[52px] rounded-full shrink-0 animate-pulse", bgClass)} />
          <div className="flex flex-col gap-2.5 flex-1 min-w-0">
            <div className={cn("h-5 w-44 rounded-full animate-pulse", bgClass)} />
            <div className={cn("h-3 w-28 rounded-full animate-pulse", bgClass)} />
          </div>
        </div>
      </div>

      {/* KPI Strip Skeleton */}
      <div className="px-4 pt-4">
        <div
          className={cn(
            "grid grid-cols-3 rounded-2xl border divide-x",
            borderClass,
            isDark ? "divide-white/[0.08]" : "divide-black/[0.08]",
          )}
        >
          {[1, 2, 3].map((i) => (
            <div key={i} className="p-3 flex flex-col gap-1.5 items-center animate-pulse">
              <div className={cn("h-5 w-12 rounded-md", bgClass)} />
              <div className={cn("h-2.5 w-14 rounded-full", bgClass)} />
            </div>
          ))}
        </div>
      </div>

      {/* Tabs Skeleton */}
      <div className="flex gap-2 px-4 pt-4">
        <div className={cn("flex-1 h-9 rounded-xl animate-pulse", bgClass)} />
        <div className={cn("flex-1 h-9 rounded-xl animate-pulse", bgClass)} />
      </div>

      {/* Hairline List Skeleton */}
      <div className="p-4 flex flex-col gap-3">
        <div
          className={cn(
            "rounded-2xl border overflow-hidden divide-y",
            borderClass,
            isDark ? "divide-white/[0.08]" : "divide-black/[0.08]",
          )}
        >
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="h-[58px] px-3.5 flex items-center gap-3 animate-pulse">
              <div className={cn("w-6 h-4 rounded-md shrink-0", bgClass)} />
              <div className="flex flex-col gap-1.5 flex-1">
                <div className={cn("h-3.5 w-36 rounded-full", bgClass)} />
                <div className={cn("h-2.5 w-20 rounded-full", bgClass)} />
              </div>
              <div className={cn("h-5 w-14 rounded-md shrink-0", bgClass)} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export const WallOfFameSkeleton = () => {
  const theme = useContext(ThemeContext);
  const isDark = theme === "dark";
  const bgClass = isDark ? "bg-white/[0.04]" : "bg-black/[0.04]";
  const borderClass = isDark ? "border-white/[0.08]" : "border-black/[0.08]";

  return (
    <div className="flex flex-col gap-8 pb-32 asr-fade-in w-full max-w-6xl mx-auto">
      <div className="px-4 sm:px-6 w-full flex flex-col gap-3 pt-2">
        <div className={cn("h-3 w-40 rounded-full animate-pulse", bgClass)} />
        <div className={cn("p-2.5 rounded-2xl border", bgClass, borderClass)}>
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div
                key={i}
                className={cn(
                  "h-9 sm:w-28 rounded-xl animate-pulse",
                  isDark ? "bg-white/[0.06]" : "bg-black/[0.06]",
                )}
              />
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6 px-4 sm:px-6">
        {[1, 2, 3, 4].map((cardIdx) => (
          <div key={cardIdx} className="flex flex-col gap-2.5">
            <div className="flex flex-col gap-1.5 pt-1">
              <div className={cn("h-4 w-36 rounded-full animate-pulse", bgClass)} />
              <div className={cn("h-2.5 w-52 rounded-full animate-pulse", bgClass)} />
            </div>
            <div
              className={cn(
                "rounded-2xl border overflow-hidden divide-y",
                borderClass,
                isDark ? "bg-[#050507] divide-white/[0.08]" : "bg-white divide-black/[0.08]",
              )}
            >
              {[1, 2, 3, 4, 5].map((rowIdx) => (
                <div
                  key={rowIdx}
                  className="flex items-center justify-between py-3.5 px-4 animate-pulse"
                >
                  <div className="flex items-center gap-3 flex-1">
                    <div
                      className={cn(
                        "w-6 h-6 rounded-full shrink-0",
                        isDark ? "bg-white/[0.08]" : "bg-black/[0.08]",
                      )}
                    />
                    <div
                      className={cn(
                        "h-3.5 w-36 rounded-full",
                        isDark ? "bg-white/[0.08]" : "bg-black/[0.08]",
                      )}
                    />
                  </div>
                  <div
                    className={cn(
                      "h-4 w-14 rounded-md",
                      isDark ? "bg-white/[0.1]" : "bg-black/[0.1]",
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
};

export const ListSkeleton = ({ count = 5 }: { count?: number }) => {
  const theme = useContext(ThemeContext);
  const isDark = theme === "dark";
  const bgClass = isDark ? "bg-white/[0.04]" : "bg-black/[0.04]";
  const borderClass = isDark ? "border-white/[0.08]" : "border-black/[0.08]";

  return (
    <div
      className={cn(
        "rounded-2xl border overflow-hidden divide-y asr-fade-in",
        borderClass,
        isDark ? "bg-[#050507] divide-white/[0.08]" : "bg-white divide-black/[0.08]",
      )}
    >
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="h-[56px] px-3.5 flex items-center gap-3 animate-pulse">
          <div className={cn("w-6 h-4 rounded-md shrink-0", bgClass)} />
          <div className="flex flex-col gap-1.5 flex-1">
            <div className={cn("h-3.5 w-36 rounded-full", bgClass)} />
            <div className={cn("h-2.5 w-20 rounded-full", bgClass)} />
          </div>
          <div className={cn("h-5 w-14 rounded-md shrink-0", bgClass)} />
        </div>
      ))}
    </div>
  );
};

export const HOFSkeleton = WallOfFameSkeleton;
