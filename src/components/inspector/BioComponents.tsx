import React from "react";
import { cn, normalizeSocialUrl } from "../../lib/asr-utils";

interface BioRowProps {
  icon: React.ReactNode;
  label: string;
  value: string;
  href?: string;
  onClick?: () => void;
  theme?: "light" | "dark";
}

export const BioRow = React.memo(
  ({ icon, label, value, href, onClick, theme = "dark" }: BioRowProps) => {
    const isDark = theme === "dark";
    const safeHref = href ? normalizeSocialUrl("website", href) : null;

    const content = (
      <div
        className={cn(
          "h-full group transition-colors overflow-hidden rounded-2xl border",
          isDark
            ? "bg-[#050507] border-white/[0.08] hover:border-white/[0.16]"
            : "bg-white border-black/[0.08] hover:border-black/[0.16]",
        )}
      >
        <div className="flex items-center gap-3 px-3.5 py-3 min-h-[54px] h-full">
          <div
            className={cn(
              "shrink-0 transition-colors group-hover:text-purple-500",
              isDark ? "text-zinc-300" : "text-zinc-700",
            )}
          >
            {icon}
          </div>
          <div className="flex flex-col min-w-0">
            {label && (
              <span className="text-[10px] font-black uppercase tracking-widest text-zinc-500 leading-none mb-1">
                {label}
              </span>
            )}
            <span className="font-display text-xs sm:text-[13px] font-black uppercase tracking-tight break-words group-hover:text-purple-500 transition-colors theme-text-base leading-tight">
              {value}
            </span>
          </div>
        </div>
      </div>
    );

    if (safeHref) {
      return (
        <a
          href={safeHref}
          target="_blank"
          rel="noopener noreferrer"
          className="block h-full transition-transform active:scale-[0.98] outline-none focus-visible:ring-2 focus-visible:ring-purple-500 rounded-2xl cursor-pointer"
        >
          {content}
        </a>
      );
    }

    if (onClick) {
      return (
        <button
          type="button"
          onClick={onClick}
          className="block w-full text-left h-full transition-transform active:scale-[0.98] outline-none focus-visible:ring-2 focus-visible:ring-purple-500 rounded-2xl cursor-pointer"
        >
          {content}
        </button>
      );
    }

    return content;
  },
);
