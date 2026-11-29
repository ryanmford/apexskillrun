import React, { useRef, useId } from "react";
import { X } from "lucide-react";
import { cn } from "../../lib/asr-utils";
import { useModalBehavior } from "../../hooks/useModalBehavior";

interface ASRModalShellProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  theme: "light" | "dark";
  maxWidthClass?: string;
  zLayer?: string;
  headerRight?: React.ReactNode;
  hideHeader?: boolean;
  allowGlobalSearch?: boolean;
  children: React.ReactNode;
}

export const ASRModalShell = ({
  isOpen,
  onClose,
  title,
  subtitle,
  theme,
  maxWidthClass = "max-w-lg",
  zLayer = "z-[200]",
  headerRight,
  hideHeader = false,
  allowGlobalSearch = false,
  children,
}: ASRModalShellProps) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useModalBehavior(isOpen, onClose, containerRef, { allowGlobalSearch });

  if (!isOpen) return null;

  return (
    <div
      className={cn(
        "fixed inset-0 flex items-center justify-center p-4 sm:p-6 overflow-hidden pointer-events-auto",
        zLayer,
      )}
      role="dialog"
      aria-modal="true"
      aria-labelledby={title ? titleId : undefined}
    >
      <div
        className="absolute inset-0 bg-black/65 backdrop-blur-sm asr-backdrop-in"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={containerRef}
        tabIndex={-1}
        className={cn(
          "relative w-full rounded-2xl sm:rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[92dvh] outline-none asr-dialog-in border",
          maxWidthClass,
          theme === "dark"
            ? "bg-zinc-950 text-zinc-100 border-white/10"
            : "bg-white text-zinc-900 border-black/10",
        )}
      >
        {!hideHeader && (
          <div
            className={cn(
              "flex items-center justify-between gap-3 px-4 sm:px-6 py-3 sm:py-3.5 border-b shrink-0",
              theme === "dark" ? "border-white/10" : "border-black/5",
            )}
          >
            <div className="min-w-0">
              {title && (
                <h2
                  id={titleId}
                  className="font-display text-base sm:text-lg font-black tracking-tight uppercase leading-tight"
                >
                  {title}
                </h2>
              )}
              {subtitle && (
                <p
                  className={cn(
                    "text-xs mt-0.5 leading-snug",
                    theme === "dark" ? "text-zinc-400" : "text-zinc-500",
                  )}
                >
                  {subtitle}
                </p>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {headerRight}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close modal"
                className={cn(
                  "min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                  theme === "dark"
                    ? "text-zinc-400 hover:text-white hover:bg-white/10"
                    : "text-zinc-500 hover:text-zinc-900 hover:bg-black/5",
                )}
              >
                <X size={18} strokeWidth={2.5} />
              </button>
            </div>
          </div>
        )}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
          {children}
        </div>
      </div>
    </div>
  );
};
