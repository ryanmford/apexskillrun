import React, { useRef } from "react";
import { cn } from "../../lib/asr-utils";

interface ASRNeonToggleProps {
  options: (string | { label: React.ReactNode; value: string })[];
  activeOption: string;
  onChange: (value: string) => void;
  layoutId?: string;
  theme: "light" | "dark";
  className?: string;
  roleVariant?: "group" | "tablist";
  ariaLabel?: string;
}

export const ASRNeonToggle = ({
  options,
  activeOption,
  onChange,
  theme,
  className,
  roleVariant = "group",
  ariaLabel,
}: ASRNeonToggleProps) => {
  const isDark = theme === "dark";
  const isTablist = roleVariant === "tablist";
  const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const normalizedOptions = options.map((opt) =>
    typeof opt === "string" ? { label: opt, value: opt } : opt,
  );

  const handleKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (!isTablist || normalizedOptions.length < 2) return;
    let nextIdx = -1;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % normalizedOptions.length;
    else if (e.key === "ArrowLeft")
      nextIdx = (idx - 1 + normalizedOptions.length) % normalizedOptions.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = normalizedOptions.length - 1;

    if (nextIdx !== -1) {
      e.preventDefault();
      onChange(normalizedOptions[nextIdx].value);
      btnRefs.current[nextIdx]?.focus();
    }
  };

  return (
    <div
      role={isTablist ? "tablist" : "group"}
      aria-label={ariaLabel}
      className={cn(
        "relative flex rounded-full p-0.5 border transition-colors",
        isDark
          ? "bg-zinc-900 border-white/[0.08]"
          : "bg-zinc-100 border-black/[0.08]",
        className,
      )}
    >
      {normalizedOptions.map((opt, idx) => {
        const isActive =
          String(activeOption || "").toLowerCase() ===
          String(opt.value || "").toLowerCase();

        return (
          <button
            key={opt.value}
            ref={(el) => {
              btnRefs.current[idx] = el;
            }}
            type="button"
            role={isTablist ? "tab" : undefined}
            aria-selected={isTablist ? isActive : undefined}
            aria-pressed={!isTablist ? isActive : undefined}
            tabIndex={isTablist ? (isActive ? 0 : -1) : undefined}
            onClick={() => onChange(opt.value)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={cn(
              "relative flex-1 font-black uppercase tracking-[0.1em] transition-colors z-10 flex items-center justify-center basis-0 min-w-0 rounded-full cursor-pointer",
              "min-h-[36px] sm:min-h-[32px] px-2.5 text-[10px] outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
              isActive
                ? isDark
                  ? "bg-white text-black shadow-xs"
                  : "bg-zinc-900 text-white shadow-xs"
                : isDark
                  ? "text-zinc-400 hover:text-white"
                  : "text-zinc-600 hover:text-zinc-950",
            )}
          >
            <span className="relative z-10 whitespace-nowrap truncate">
              {typeof opt.label === "string" ? opt.label.toUpperCase() : opt.label}
            </span>
          </button>
        );
      })}
    </div>
  );
};
