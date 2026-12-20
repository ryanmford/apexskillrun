import React, { useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "../../lib/asr-utils";

interface InspectorDisclosureProps {
  title: string;
  summary?: string;
  theme: "light" | "dark";
  defaultOpen?: boolean;
  children: React.ReactNode;
  className?: string;
}

/**
 * Compact dual-theme collapsible disclosure used in entity inspectors to keep
 * secondary analytics (e.g. 52-week activity charts) out of the primary mobile
 * scroll path until explicitly opened.
 */
export const InspectorDisclosure = React.memo(
  ({
    title,
    summary,
    theme,
    defaultOpen = false,
    children,
    className,
  }: InspectorDisclosureProps) => {
    const [isOpen, setIsOpen] = useState(defaultOpen);
    const contentId = useId();
    const isDark = theme === "dark";

    return (
      <div
        className={cn(
          "rounded-2xl border overflow-hidden transition-colors",
          isDark
            ? "bg-zinc-950/60 border-white/[0.08]"
            : "bg-zinc-50/70 border-black/[0.08]",
          className,
        )}
      >
        <button
          type="button"
          onClick={() => setIsOpen((prev) => !prev)}
          aria-expanded={isOpen}
          aria-controls={contentId}
          className={cn(
            "w-full min-h-[44px] px-3.5 py-2.5 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500",
            isDark ? "hover:bg-white/[0.04]" : "hover:bg-black/[0.03]",
          )}
        >
          <span className="font-display text-[11px] font-black uppercase tracking-widest truncate">
            {title}
          </span>
          <span className="inline-flex items-center gap-2 shrink-0">
            {summary && (
              <span
                className={cn(
                  "font-mono text-[11px] font-bold tabular-nums",
                  isDark ? "text-zinc-400" : "text-zinc-500",
                )}
              >
                {summary}
              </span>
            )}
            <ChevronDown
              size={15}
              strokeWidth={2.5}
              className={cn(
                "text-blue-500 transition-transform duration-150",
                isOpen && "rotate-180",
              )}
            />
          </span>
        </button>

        {isOpen && (
          <div
            id={contentId}
            className={cn(
              "px-3 pb-3 pt-1 border-t",
              isDark ? "border-white/[0.06]" : "border-black/[0.06]",
            )}
          >
            {children}
          </div>
        )}
      </div>
    );
  },
);
