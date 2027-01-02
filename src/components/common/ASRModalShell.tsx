import React, { useEffect, useRef, useId } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "../../lib/core-utils";
import { Z_LAYER } from "../../lib/z-layers";
import {
  useModalBehavior,
  type ModalHistoryKind,
} from "../../hooks/useModalBehavior";
import { useSwipeSheet } from "../../hooks/useSwipeSheet";
import { useVisualViewportHeight } from "../../hooks/useViewport";

interface ASRModalShellProps {
  isOpen: boolean;
  isMinimized?: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  hideSubtitleOnMobile?: boolean;
  theme: "light" | "dark";
  maxWidthClass?: string;
  heightClass?: string;
  zLayer?: string;
  headerLeft?: React.ReactNode;
  headerRight?: React.ReactNode;
  footer?: React.ReactNode;
  hideHeader?: boolean;
  hideCloseButton?: boolean;
  allowGlobalSearch?: boolean;
  mobileSheet?: boolean;
  preventDismiss?: boolean;
  onBlockedDismiss?: () => void;
  scrollResetKey?: string | number;
  historyKind?: ModalHistoryKind;
  children: React.ReactNode;
}

export const ASRModalShell = ({
  isOpen,
  isMinimized = false,
  onClose,
  title,
  subtitle,
  hideSubtitleOnMobile = false,
  theme,
  maxWidthClass = "max-w-lg",
  heightClass,
  zLayer = Z_LAYER.MODAL,
  headerLeft,
  headerRight,
  footer,
  hideHeader = false,
  hideCloseButton = false,
  allowGlobalSearch = false,
  mobileSheet = false,
  preventDismiss = false,
  onBlockedDismiss,
  scrollResetKey,
  historyKind = "shell",
  children,
}: ASRModalShellProps) => {
  const overlayRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const scrollBodyRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (!isOpen || isMinimized || scrollResetKey === undefined) return;
    if (scrollBodyRef.current) {
      scrollBodyRef.current.scrollTop = 0;
    }
  }, [isOpen, isMinimized, scrollResetKey]);

  const handleRequestClose = () => {
    if (preventDismiss) {
      onBlockedDismiss?.();
      return;
    }
    onClose();
  };

  useModalBehavior(isOpen && !isMinimized, handleRequestClose, containerRef, {
    allowGlobalSearch,
    enableBackClose: true,
    preventDismiss,
    onPreventedDismiss: onBlockedDismiss,
    kind: historyKind,
  });

  const { handleProps } = useSwipeSheet({
    sheetRef: containerRef,
    backdropRef,
    scrollRef: scrollBodyRef,
    onClose: handleRequestClose,
    enabled: isOpen && !isMinimized && mobileSheet,
    preventDismiss,
  });

  useVisualViewportHeight(isOpen && !isMinimized, containerRef, "--asr-modal-max-h", {
    minHeight: 260,
    verticalMargin: mobileSheet ? 12 : 24,
    overlayRef,
  });

  if (!isOpen) return null;

  const modalNode = (
    <div
      ref={overlayRef}
      className={cn(
        "group/modal fixed inset-0 flex justify-center overflow-hidden pointer-events-auto",
        mobileSheet
          ? "items-end px-0 pt-[max(0.75rem,calc(var(--safe-top)+0.375rem),var(--asr-vv-top,0px))] pb-[var(--asr-vv-bottom,0px)] sm:items-center sm:px-6 sm:pt-[max(1.5rem,var(--asr-vv-top,0px))] sm:pb-[max(1.5rem,var(--asr-vv-bottom,0px))]"
          : "items-center px-4 pt-[max(1rem,calc(var(--safe-top)+0.5rem),var(--asr-vv-top,0px))] pb-[max(1rem,var(--asr-vv-bottom,0px))] sm:px-6 sm:pt-[max(1.5rem,var(--asr-vv-top,0px))] sm:pb-[max(1.5rem,var(--asr-vv-bottom,0px))]",
        zLayer,
        isMinimized && "hidden pointer-events-none",
      )}
      role="dialog"
      aria-modal={!isMinimized}
      aria-hidden={isMinimized || undefined}
      aria-labelledby={!headerLeft && title ? titleId : undefined}
      aria-label={headerLeft && title ? title : undefined}
    >
      <div
        ref={backdropRef}
        data-asr-no-page-zoom="true"
        className="absolute inset-0 bg-black/70 sm:backdrop-blur-sm touch-none asr-backdrop-in"
        onClick={handleRequestClose}
        aria-hidden="true"
      />
      <div
        ref={containerRef}
        tabIndex={-1}
        className={cn(
          "relative w-full shadow-2xl overflow-hidden flex flex-col outline-none asr-dialog-in border",
          mobileSheet
            ? "rounded-t-2xl rounded-b-none sm:rounded-2xl max-h-[min(calc(100dvh-max(0.75rem,calc(var(--safe-top)+0.375rem))),var(--asr-modal-max-h,94dvh))] sm:max-h-[min(90dvh,var(--asr-modal-max-h,90dvh))]"
            : "rounded-2xl max-h-[min(calc(100dvh-max(2rem,calc(var(--safe-top)+1rem))),var(--asr-modal-max-h,92dvh))]",
          heightClass,
          mobileSheet &&
            !footer &&
            "pb-[env(safe-area-inset-bottom,0px)] group-data-[kb-open=true]/modal:pb-0 sm:pb-0",
          maxWidthClass,
          theme === "dark"
            ? "bg-[#050507] text-zinc-100 border-white/[0.08]"
            : "bg-white text-zinc-900 border-black/[0.08]",
        )}
      >
        {mobileSheet && (
          <div
            {...handleProps}
            data-asr-no-page-zoom="true"
            className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0 touch-none cursor-grab active:cursor-grabbing select-none"
            aria-hidden="true"
          >
            <div
              className={cn(
                "w-10 h-1 rounded-full",
                theme === "dark" ? "bg-white/25" : "bg-black/20",
              )}
            />
          </div>
        )}
        {!hideHeader && (
          <div
            data-asr-no-page-zoom="true"
            className={cn(
              "flex items-center justify-between gap-2.5 px-4 sm:px-5 py-2.5 border-b shrink-0 touch-none",
              theme === "dark" ? "border-white/[0.08]" : "border-black/[0.08]",
            )}
          >
            <div className="min-w-0 flex-1">
              {headerLeft ? (
                headerLeft
              ) : (
                <>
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
                        hideSubtitleOnMobile && "hidden sm:block",
                        theme === "dark" ? "text-zinc-400" : "text-zinc-500",
                      )}
                    >
                      {subtitle}
                    </p>
                  )}
                </>
              )}
            </div>
            {(headerRight || !hideCloseButton) && (
              <div className="flex items-center gap-1 shrink-0">
                {headerRight}
                {!hideCloseButton && (
                  <button
                    type="button"
                    onClick={handleRequestClose}
                    aria-label="Close modal"
                    className={cn(
                      "min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer",
                      theme === "dark"
                        ? "text-zinc-400 hover:text-white hover:bg-white/10"
                        : "text-zinc-500 hover:text-zinc-900 hover:bg-black/5",
                    )}
                  >
                    <X size={18} strokeWidth={2.5} />
                  </button>
                )}
              </div>
            )}
          </div>
        )}
        <div ref={scrollBodyRef} className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y">
          {children}
        </div>
        {footer && (
          <div
            data-asr-no-page-zoom="true"
            className={cn(
              "shrink-0 border-t px-4 sm:px-5 py-3 touch-none",
              mobileSheet &&
                "pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] group-data-[kb-open=true]/modal:pb-3 sm:pb-3",
              theme === "dark"
                ? "bg-[#050507] border-white/[0.08]"
                : "bg-white border-black/[0.08]",
            )}
          >
            {footer}
          </div>
        )}
      </div>
    </div>
  );

  return typeof document !== "undefined"
    ? createPortal(modalNode, document.body)
    : modalNode;
};
