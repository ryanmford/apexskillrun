import React from "react";
import { cn } from "../../lib/asr-utils";

interface PageHeaderProps {
  title?: React.ReactNode;
  theme: "light" | "dark";
  children?: React.ReactNode;
}

export const PageHeader = ({ title, theme, children }: PageHeaderProps) => {
  return (
    <>
      {title && (
        <div className="px-4 mb-4 flex items-center gap-3">
          <h1 className="text-3xl sm:text-5xl font-black uppercase tracking-tighter italic leading-none whitespace-nowrap text-zinc-900 dark:text-white pr-2">
            {title}
          </h1>
        </div>
      )}
      {children && (
        <div className="mb-3 sm:mb-4 sm:-mt-px sm:sticky sm:top-[calc(var(--asr-header-h,60px)-1px)] z-[50]">
          <div
            className={cn(
              "flex flex-col gap-2 transition-colors px-4 py-3 sm:px-6 sm:pt-[calc(0.75rem+1px)] sm:pb-3",
              title ? "border-y" : "border-b",
              theme === "dark"
                ? "border-white/[0.08] bg-[#030303] sm:bg-zinc-950"
                : "border-black/[0.08] bg-[#FAFAFA] sm:bg-white",
            )}
          >
            <div className="w-full max-w-5xl mx-auto flex flex-col gap-2">
              {children}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
