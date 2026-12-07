import React, { useState, useEffect, useRef, useLayoutEffect } from "react";
import { Share, CornerUpLeft, CornerUpRight, X, Check } from "lucide-react";
import { cn, copyTextWithFallback } from "../../lib/asr-utils";
import { useModalBehavior } from "../../hooks/useModalBehavior";
import { useSwipeSheet } from "../../hooks/useSwipeSheet";

interface ModalHistoryItem {
  type?: string;
  requestedId?: string;
  data?: {
    name?: string;
    skillName?: string;
    level?: string | number;
    athleteName?: string;
  } | null;
}

interface ASRBaseModalProps {
  isOpen: boolean;
  onClose: () => void;
  history: ReadonlyArray<ModalHistoryItem>;
  historyIndex: number;
  onJump?: (index: number) => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  headerActions?: React.ReactNode;
  title?: string;
  theme: "light" | "dark";
  onBack?: () => void;
  onForward?: () => void;
  canForward?: boolean;
  scrollKey?: string;
}

export const ModalScrollContext = React.createContext<
  React.RefObject<HTMLDivElement | null>
>({ current: null });

export const ModalHeaderActionsContext =
  React.createContext<HTMLDivElement | null>(null);

export const ASRBaseModal = React.memo(
  ({
    isOpen,
    onClose,
    history,
    historyIndex,
    onJump,
    children,
    footer,
    headerActions,
    title,
    theme,
    onBack,
    onForward,
    canForward,
    scrollKey,
  }: ASRBaseModalProps) => {
    const modalRef = useRef<HTMLDivElement>(null);
    const backdropRef = useRef<HTMLDivElement>(null);
    const scrollContainerRef = useRef<HTMLDivElement>(null);
    const crumbsRef = useRef<HTMLDivElement>(null);
    const historyScrollPositions = useRef<Record<string, number>>({});
    const prevKeyRef = useRef<string | null>(null);
    const [copied, setCopied] = useState(false);
    const [isScrolled, setIsScrolled] = useState(false);
    const [headerActionsNode, setHeaderActionsNode] =
      useState<HTMLDivElement | null>(null);

    const activeItem = history?.[historyIndex];
    const currentEntityId =
      scrollKey ||
      `${historyIndex}:${activeItem?.type || ""}:${activeItem?.requestedId || activeItem?.data?.name || ""}`;

    useModalBehavior(isOpen, onClose, modalRef, { allowGlobalSearch: true });

    const { handleProps } = useSwipeSheet({
      sheetRef: modalRef,
      backdropRef,
      scrollRef: scrollContainerRef,
      onClose,
      enabled: isOpen,
      mobileOnly: true,
    });

    useEffect(() => {
      if (copied) {
        const t = setTimeout(() => setCopied(false), 2000);
        return () => clearTimeout(t);
      }
    }, [copied]);

    // Auto-scroll overflowing breadcrumbs to the latest ancestor
    useEffect(() => {
      const el = crumbsRef.current;
      if (el) {
        el.scrollLeft = el.scrollWidth;
      }
    }, [historyIndex, history.length, isScrolled]);

    // Track scroll state for header shadow & sticky title reveal
    useEffect(() => {
      const el = scrollContainerRef.current;
      if (!el || !isOpen) return;
      const onScroll = () => {
        setIsScrolled(el.scrollTop > 48);
      };
      onScroll();
      el.addEventListener("scroll", onScroll, { passive: true });
      return () => el.removeEventListener("scroll", onScroll);
    }, [isOpen, currentEntityId]);

    // Handle scroll restoration keyed on historyIndex:entity
    useLayoutEffect(() => {
      if (!isOpen) {
        historyScrollPositions.current = {};
        prevKeyRef.current = null;
        setIsScrolled(false);
        return;
      }

      if (prevKeyRef.current !== null && scrollContainerRef.current) {
        historyScrollPositions.current[prevKeyRef.current] =
          scrollContainerRef.current.scrollTop;
      }

      let rafId: number | null = null;
      let timerId: ReturnType<typeof setTimeout> | null = null;

      if (scrollContainerRef.current) {
        const savedPos = historyScrollPositions.current[currentEntityId];
        const targetY = savedPos !== undefined ? savedPos : 0;

        const attemptScroll = () => {
          if (scrollContainerRef.current) {
            scrollContainerRef.current.scrollTo({
              top: targetY,
              behavior: "instant",
            });
            setIsScrolled(targetY > 48);
          }
        };

        const cancelPendingScroll = () => {
          if (rafId !== null) cancelAnimationFrame(rafId);
          if (timerId !== null) clearTimeout(timerId);
        };

        const el = scrollContainerRef.current;
        el.addEventListener("wheel", cancelPendingScroll, { once: true, passive: true });
        el.addEventListener("touchmove", cancelPendingScroll, { once: true, passive: true });

        attemptScroll();
        rafId = requestAnimationFrame(() => {
          attemptScroll();
          timerId = setTimeout(attemptScroll, 80);
        });

        prevKeyRef.current = currentEntityId;

        return () => {
          cancelPendingScroll();
          el.removeEventListener("wheel", cancelPendingScroll);
          el.removeEventListener("touchmove", cancelPendingScroll);
        };
      }

      prevKeyRef.current = currentEntityId;
    }, [currentEntityId, isOpen]);

    const handleShare = async () => {
      const url = window.location.href;
      if (typeof navigator !== "undefined" && navigator.share) {
        try {
          await navigator.share({
            title: title ? `${title} | Apex Skill Run` : "Apex Skill Run",
            url,
          });
          return;
        } catch (err) {
          // Do not copy or flash toast if the user intentionally dismissed the native share sheet
          if (err instanceof Error && err.name === "AbortError") {
            return;
          }
        }
      }
      const ok = await copyTextWithFallback(url);
      if (ok) setCopied(true);
    };

    if (!isOpen) return null;

    const isDark = theme === "dark";
    const showBackButton = historyIndex > 0;
    const ancestorItems = historyIndex > 0 ? history.slice(0, historyIndex) : [];
    const currentLabel =
      activeItem?.data?.name ||
      activeItem?.data?.skillName ||
      activeItem?.data?.level ||
      activeItem?.data?.athleteName ||
      title ||
      "DETAIL";

    return (
      <div
        className="fixed inset-0 z-[110] flex items-end sm:items-center justify-center pointer-events-auto p-0 sm:p-6 lg:p-10 overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-label={title || "Inspector"}
      >
        <div
          ref={backdropRef}
          className="absolute inset-0 bg-black/65 sm:backdrop-blur-sm asr-backdrop-in"
          onClick={onClose}
          aria-hidden="true"
        />

        <div
          ref={modalRef}
          tabIndex={-1}
          className={cn(
            "relative flex-1 sm:flex-none flex flex-col w-full h-[100dvh] sm:h-[88dvh] sm:max-h-[860px] sm:max-w-[520px] mx-auto sm:rounded-3xl overflow-hidden shadow-2xl sm:ring-1 outline-none asr-sheet-in",
            isDark
              ? "bg-[#030303] sm:ring-white/[0.10]"
              : "bg-white sm:ring-black/[0.10]",
          )}
        >
          {/* Mobile Swipe Handle + Sticky Modal Header */}
          <div
            {...handleProps}
            className={cn(
              "sticky top-0 z-50 px-3 sm:px-4 pb-2 flex flex-col border-b pt-[calc(0.5rem+var(--safe-top))] sm:pt-3 shrink-0 touch-none sm:touch-auto transition-shadow",
              isDark
                ? "bg-[#030303] border-white/[0.08]"
                : "bg-white border-black/[0.08]",
              isScrolled &&
                (isDark
                  ? "shadow-[0_4px_20px_rgba(0,0,0,0.65)]"
                  : "shadow-[0_4px_16px_rgba(0,0,0,0.06)]"),
            )}
          >
            {/* Mobile grab bar */}
            <div className="sm:hidden flex justify-center pb-1.5">
              <div
                className={cn(
                  "w-10 h-1 rounded-full",
                  isDark ? "bg-white/20" : "bg-black/15",
                )}
              />
            </div>

            <div className="flex items-center justify-between gap-1 min-h-[44px]">
              {/* Back / Forward (hidden at root when no back/forward) */}
              {(showBackButton || canForward) && (
                <div className="flex items-center gap-0.5 shrink-0">
                  {showBackButton && (
                    <button
                      type="button"
                      onClick={() => {
                        if (onBack) onBack();
                        else onClose();
                      }}
                      className={cn(
                        "p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl active:scale-95 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                        isDark
                          ? "text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                          : "text-zinc-500 hover:text-zinc-950 hover:bg-black/[0.05]",
                      )}
                      title="Back"
                      aria-label="Back"
                    >
                      <CornerUpLeft size={18} strokeWidth={2.5} />
                    </button>
                  )}
                  {canForward && (
                    <button
                      type="button"
                      onClick={() => onForward?.()}
                      className={cn(
                        "p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl active:scale-95 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                        isDark
                          ? "text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                          : "text-zinc-500 hover:text-zinc-950 hover:bg-black/[0.05]",
                      )}
                      title="Forward"
                      aria-label="Forward"
                    >
                      <CornerUpRight size={18} strokeWidth={2.5} />
                    </button>
                  )}
                </div>
              )}

              {/* Breadcrumbs / Scrolled Sticky Title */}
              <div className="flex-1 flex items-center justify-start px-1 overflow-hidden min-w-0">
                <div
                  ref={crumbsRef}
                  className="flex items-center gap-1 overflow-x-auto no-scrollbar whitespace-nowrap px-0.5 min-w-0"
                >
                  {ancestorItems.map((item, idx) => (
                    <React.Fragment key={idx}>
                      {idx > 0 && (
                        <span className="text-[10px] font-black opacity-25 shrink-0">
                          /
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => onJump?.(idx)}
                        className={cn(
                          "text-[10px] min-h-[36px] px-1.5 flex items-center font-black uppercase tracking-widest transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500 rounded-lg shrink-0",
                          isDark
                            ? "text-zinc-500 hover:text-zinc-200"
                            : "text-zinc-400 hover:text-zinc-800",
                        )}
                      >
                        {item.data?.name ||
                          item.data?.skillName ||
                          item.data?.level ||
                          item.data?.athleteName ||
                          "DETAIL"}
                      </button>
                    </React.Fragment>
                  ))}
                  {ancestorItems.length > 0 && (
                    <span className="text-[10px] font-black opacity-25 shrink-0">
                      /
                    </span>
                  )}
                  {isScrolled && (
                    <span
                      className={cn(
                        "text-[11px] font-black uppercase tracking-wider truncate px-1",
                        isDark ? "text-white" : "text-zinc-950",
                      )}
                    >
                      {currentLabel}
                    </span>
                  )}
                </div>
              </div>

              {/* Custom Actions + Share + Close */}
              <div className="flex items-center gap-0.5 shrink-0 relative">
                {copied && (
                  <div className="absolute -bottom-9 right-2 px-2.5 py-1 bg-purple-600 text-white text-[10px] font-black uppercase tracking-widest rounded-lg shadow-xl pointer-events-none whitespace-nowrap">
                    Link Copied
                  </div>
                )}
                <div ref={setHeaderActionsNode} className="contents" />
                {headerActions}
                <button
                  type="button"
                  onClick={handleShare}
                  className={cn(
                    "p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl active:scale-95 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                    isDark
                      ? "text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                      : "text-zinc-500 hover:text-zinc-950 hover:bg-black/[0.05]",
                  )}
                  title="Share link"
                  aria-label="Share link"
                >
                  {copied ? (
                    <Check size={18} strokeWidth={2.5} className="text-emerald-500" />
                  ) : (
                    <Share size={18} strokeWidth={2.5} />
                  )}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className={cn(
                    "p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl active:scale-95 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                    isDark
                      ? "text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                      : "text-zinc-500 hover:text-zinc-950 hover:bg-black/[0.05]",
                  )}
                  title="Close"
                  aria-label="Close modal"
                >
                  <X size={19} strokeWidth={2.5} />
                </button>
              </div>
            </div>
          </div>

          {/* Content */}
          <div
            ref={scrollContainerRef}
            className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain [-webkit-overflow-scrolling:touch] touch-pan-y flex flex-col relative pb-[env(safe-area-inset-bottom)]"
          >
            <div key={currentEntityId} className="flex-1 shrink-0 w-full flex flex-col h-fit">
              <ModalScrollContext.Provider value={scrollContainerRef}>
                <ModalHeaderActionsContext.Provider value={headerActionsNode}>
                  {children}
                </ModalHeaderActionsContext.Provider>
              </ModalScrollContext.Provider>
            </div>
          </div>

          {/* Footer */}
          {footer && (
            <div
              className={cn(
                "p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] border-t shrink-0",
                isDark
                  ? "bg-zinc-950 border-white/[0.08]"
                  : "bg-white border-black/[0.08]",
              )}
            >
              {footer}
            </div>
          )}
        </div>
      </div>
    );
  },
);
