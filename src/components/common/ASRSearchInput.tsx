import React from "react";
import { Search, X } from "lucide-react";
import { cn } from "../../lib/asr-utils";
import { hasBlockingModalForSearch } from "../../hooks/useModalBehavior";

interface ASRSearchInputProps {
  value: string;
  onChange: (
    e: React.ChangeEvent<HTMLInputElement> | { target: { value: string } },
  ) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  onFocus?: React.FocusEventHandler<HTMLInputElement>;
  onBlur?: React.FocusEventHandler<HTMLInputElement>;
  theme: "light" | "dark";
  placeholder?: string;
  className?: string;
  variant?: "default" | "pill" | "docked";
  rightElement?: React.ReactNode;
  enableFocusShortcut?: "cmd-k" | "slash";
}

export const ASRSearchInput = React.memo(
  ({
    value,
    onChange,
    onKeyDown,
    onFocus,
    onBlur,
    theme,
    placeholder = "",
    className,
    variant = "default",
    rightElement,
    enableFocusShortcut,
  }: ASRSearchInputProps) => {
    const [isFocused, setIsFocused] = React.useState(false);
    const inputRef = React.useRef<HTMLInputElement>(null);
    const isDark = theme === "dark";

    const radiusClass =
      variant === "docked"
        ? "rounded-none"
        : variant === "pill"
          ? "rounded-full"
          : "rounded-2xl";

    React.useEffect(() => {
      if (!enableFocusShortcut) return;
      const handleKeyDown = (e: KeyboardEvent) => {
        if (hasBlockingModalForSearch()) return;
        const el = inputRef.current;
        if (
          !el ||
          !el.isConnected ||
          el.getClientRects().length === 0 ||
          el.closest('[inert], [aria-hidden="true"]')
        ) {
          return;
        }
        if (
          enableFocusShortcut === "cmd-k" &&
          (e.metaKey || e.ctrlKey) &&
          e.key.toLowerCase() === "k"
        ) {
          e.preventDefault();
          el.focus();
        } else if (
          enableFocusShortcut === "slash" &&
          e.key === "/" &&
          !e.metaKey &&
          !e.ctrlKey &&
          !e.altKey &&
          document.activeElement?.tagName !== "INPUT" &&
          document.activeElement?.tagName !== "TEXTAREA" &&
          document.activeElement?.tagName !== "SELECT" &&
          !(document.activeElement as HTMLElement | null)?.isContentEditable
        ) {
          e.preventDefault();
          el.focus();
          setTimeout(() => el.select(), 0);
        }
      };
      window.addEventListener("keydown", handleKeyDown);
      return () => window.removeEventListener("keydown", handleKeyDown);
    }, [enableFocusShortcut]);

    return (
      <div className={cn("relative group", className)}>
        <div
          className={cn(
            `relative flex items-center h-12 ${radiusClass} border transition-colors overflow-hidden`,
            isDark
              ? "bg-zinc-950/90 border-white/[0.08] focus-within:border-blue-500/50 focus-within:bg-zinc-950"
              : "bg-white border-black/[0.08] focus-within:border-blue-500/50",
            variant === "docked" &&
              "border-x-0 border-t-0 bg-transparent dark:bg-transparent",
          )}
        >
          <div
            aria-hidden="true"
            className={cn(
              "absolute left-3.5 opacity-45 group-focus-within:opacity-100 transition-opacity z-20 pointer-events-none",
              isDark
                ? "group-focus-within:text-white"
                : "group-focus-within:text-zinc-950",
            )}
          >
            <Search size={16} strokeWidth={2.5} />
          </div>

          <input
            ref={inputRef}
            data-asr-slash-search={enableFocusShortcut === "slash" ? "true" : undefined}
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            value={value}
            onChange={onChange}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                if (value) {
                  onChange({ target: { value: "" } });
                } else {
                  inputRef.current?.blur();
                }
              }
              if (onKeyDown) onKeyDown(e);
            }}
            onFocus={(e) => {
              setIsFocused(true);
              if (onFocus) onFocus(e);
            }}
            onBlur={(e) => {
              setIsFocused(false);
              if (onBlur) onBlur(e);
            }}
            style={{ scrollMarginBottom: "120px" }}
            placeholder={isFocused ? "" : placeholder}
            aria-label={placeholder || "Search"}
            className={cn(
              "w-full h-full pl-10 bg-transparent outline-none text-[16px] placeholder:text-[16px] font-bold uppercase tracking-wider placeholder:opacity-45 placeholder:normal-case placeholder:font-medium placeholder:tracking-normal z-20 relative appearance-none [&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-decoration]:appearance-none",
              isDark
                ? "text-white placeholder:text-zinc-400"
                : "text-zinc-950 placeholder:text-zinc-500",
              rightElement
                ? "pr-24"
                : value
                  ? "pr-12"
                  : enableFocusShortcut
                    ? "pr-4 sm:pr-12"
                    : "pr-4",
            )}
          />

          <div className="absolute right-0.5 flex items-center gap-0.5 z-20">
            {value && (
              <button
                type="button"
                onClick={() => {
                  onChange({ target: { value: "" } });
                  inputRef.current?.focus();
                }}
                aria-label="Clear search"
                className={cn(
                  "min-w-[44px] min-h-[44px] flex flex-shrink-0 items-center justify-center rounded-xl opacity-55 hover:opacity-100 transition-opacity cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                  isDark
                    ? "text-white hover:bg-white/10"
                    : "text-zinc-900 hover:bg-black/5",
                )}
              >
                <X size={15} strokeWidth={2.5} />
              </button>
            )}
            {enableFocusShortcut && !value && !isFocused && (
              <div className="hidden sm:flex items-center justify-center px-1.5 h-6 rounded bg-zinc-100 dark:bg-zinc-800 text-[10px] font-bold text-zinc-500 dark:text-zinc-400 mr-2 border border-black/[0.08] dark:border-white/[0.08] pointer-events-none">
                {enableFocusShortcut === "cmd-k" ? "⌘K" : "/"}
              </div>
            )}
            {rightElement}
          </div>
        </div>
      </div>
    );
  },
);
