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
  mobileSheet?: boolean;
  preventDismiss?: boolean;
  onBlockedDismiss?: () => void;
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
  mobileSheet = false,
  preventDismiss = false,
  onBlockedDismiss,
  children,
}: ASRModalShellProps) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  const handleRequestClose = () => {
    if (preventDismiss) {
      onBlockedDismiss?.();
      return;
    }
    onClose();
  };

  useModalBehavior(isOpen, handleRequestClose, containerRef, { allowGlobalSearch });

  if (!isOpen) return null;

  return (
    <div
      className={cn(
        "fixed inset-0 flex justify-center overflow-hidden pointer-events-auto",
        mobileSheet
          ? "items-end p-0 sm:items-center sm:p-6"
          : "items-center p-4 sm:p-6",
        zLayer,
      )}
      role="dialog"
      aria-modal="true"
      aria-labelledby={title ? titleId : undefined}
    >
      <div
        className="absolute inset-0 bg-black/70 sm:backdrop-blur-sm asr-backdrop-in"
        onClick={handleRequestClose}
        aria-hidden="true"
      />
      <div
        ref={containerRef}
        tabIndex={-1}
        className={cn(
          "relative w-full shadow-2xl overflow-hidden flex flex-col outline-none asr-dialog-in border",
          mobileSheet
            ? "rounded-t-2xl rounded-b-none sm:rounded-2xl max-h-[94dvh] sm:max-h-[90dvh] pb-[env(safe-area-inset-bottom,0px)] sm:pb-0"
            : "rounded-2xl max-h-[92dvh]",
          maxWidthClass,
          theme === "dark"
            ? "bg-[#050507] text-zinc-100 border-white/[0.08]"
            : "bg-white text-zinc-900 border-black/[0.08]",
        )}
      >
        {mobileSheet && (
          <div className="sm:hidden flex justify-center pt-2 pb-0.5 shrink-0" aria-hidden="true">
            <div
              className={cn(
                "w-10 h-1 rounded-full",
                theme === "dark" ? "bg-white/20" : "bg-black/15",
              )}
            />
          </div>
        )}
        {!hideHeader && (
          <div
            className={cn(
              "flex items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b shrink-0",
              theme === "dark" ? "border-white/[0.08]" : "border-black/[0.08]",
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
                onClick={handleRequestClose}
                aria-label="Close modal"
                className={cn(
                  "min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500 cursor-pointer",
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
