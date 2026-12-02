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
        <div className="mb-4 sm:sticky sm:top-[var(--asr-header-h,64px)] z-[50]">
          <div
            className={cn(
              "flex flex-col gap-2 border-y transition-colors px-4 py-3 sm:px-6 sm:py-3 sm:backdrop-blur-sm",
              theme === "dark"
                ? "border-white/[0.08] bg-[#030303]/95 sm:bg-zinc-950/90"
                : "border-black/[0.08] bg-[#FAFAFA]/95 sm:bg-white/90",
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
