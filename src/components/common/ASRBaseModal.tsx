import React, { useState, useEffect, useRef, useLayoutEffect } from "react";
import { Share, CornerUpLeft, CornerUpRight, X, Check } from "lucide-react";
import { cn, copyTextWithFallback } from "../../lib/asr-utils";
import { useModalBehavior } from "../../hooks/useModalBehavior";

interface ModalHistoryItem {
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
}

export const ModalScrollContext = React.createContext<
  React.RefObject<HTMLDivElement | null>
>({ current: null });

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
  }: ASRBaseModalProps) => {
    const modalRef = useRef<HTMLDivElement>(null);
    const scrollContainerRef = useRef<HTMLDivElement>(null);
    const historyScrollPositions = useRef<Record<number, number>>({});
    const prevIndexRef = useRef(-1);
    const [copied, setCopied] = useState(false);

    // Touch-velocity vertical swipe-to-dismiss on the mobile header grab bar
    const swipeStartRef = useRef<{ y: number; time: number } | null>(null);
    const [swipeOffsetY, setSwipeOffsetY] = useState(0);

    useModalBehavior(isOpen, onClose, modalRef, { allowGlobalSearch: true });

    useEffect(() => {
      if (copied) {
        const t = setTimeout(() => setCopied(false), 2000);
        return () => clearTimeout(t);
      }
    }, [copied]);

    useEffect(() => {
      if (!isOpen) setSwipeOffsetY(0);
    }, [isOpen]);

    // Handle scroll restoration within modal history
    useLayoutEffect(() => {
      if (!isOpen) {
        historyScrollPositions.current = {};
        prevIndexRef.current = -1;
        return;
      }

      if (prevIndexRef.current !== -1 && scrollContainerRef.current) {
        historyScrollPositions.current[prevIndexRef.current] =
          scrollContainerRef.current.scrollTop;
      }

      let rafId: number | null = null;
      let timerId: ReturnType<typeof setTimeout> | null = null;

      if (scrollContainerRef.current) {
        const savedPos = historyScrollPositions.current[historyIndex];
        const targetY = savedPos !== undefined ? savedPos : 0;

        const attemptScroll = () => {
          if (scrollContainerRef.current) {
            scrollContainerRef.current.scrollTo({
              top: targetY,
              behavior: "instant",
            });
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

        prevIndexRef.current = historyIndex;

        return () => {
          cancelPendingScroll();
          el.removeEventListener("wheel", cancelPendingScroll);
          el.removeEventListener("touchmove", cancelPendingScroll);
        };
      }

      prevIndexRef.current = historyIndex;
    }, [historyIndex, isOpen]);

    const handleShare = async () => {
      const url = window.location.href;
      if (typeof navigator !== "undefined" && navigator.share) {
        try {
          await navigator.share({ title: title ? `${title} | Apex Skill Run` : "Apex Skill Run", url });
          return;
        } catch {
          // User cancelled or share failed; fall through to clipboard
        }
      }
      const ok = await copyTextWithFallback(url);
      if (ok) setCopied(true);
    };

    const handleTouchStart = (e: React.TouchEvent) => {
      if (window.innerWidth >= 640) return;
      const touch = e.touches[0];
      if (!touch) return;
      swipeStartRef.current = { y: touch.clientY, time: Date.now() };
    };

    const handleTouchMove = (e: React.TouchEvent) => {
      if (!swipeStartRef.current) return;
      const touch = e.touches[0];
      if (!touch) return;
      const deltaY = touch.clientY - swipeStartRef.current.y;
      if (deltaY > 0) {
        setSwipeOffsetY(Math.min(deltaY, 260));
      }
    };

    const handleTouchEnd = () => {
      if (!swipeStartRef.current) return;
      const elapsed = Math.max(1, Date.now() - swipeStartRef.current.time);
      const velocity = swipeOffsetY / elapsed; // px/ms
      swipeStartRef.current = null;
      if (swipeOffsetY > 110 || velocity > 0.6) {
        setSwipeOffsetY(0);
        onClose();
      } else {
        setSwipeOffsetY(0);
      }
    };

    if (!isOpen) return null;

    return (
      <div
        className="fixed inset-0 z-[110] flex items-end sm:items-center justify-center pointer-events-auto p-0 sm:p-6 lg:p-10 overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-label={title || "Inspector"}
      >
        <div
          className="absolute inset-0 bg-black/65 sm:backdrop-blur-sm asr-backdrop-in"
          onClick={onClose}
          aria-hidden="true"
        />

        <div
          ref={modalRef}
          tabIndex={-1}
          style={
            swipeOffsetY > 0
              ? { transform: `translateY(${swipeOffsetY}px)`, transition: "none" }
              : undefined
          }
          className={cn(
            "relative flex-1 sm:flex-none flex flex-col w-full h-[100dvh] sm:h-[88dvh] sm:max-h-[860px] sm:max-w-[440px] mx-auto sm:rounded-[32px] overflow-hidden shadow-2xl sm:ring-1 outline-none asr-sheet-in transition-transform duration-200",
            theme === "dark"
              ? "bg-[#030303] sm:bg-zinc-950/95 sm:backdrop-blur-3xl sm:ring-white/10"
              : "bg-white sm:bg-white/95 sm:backdrop-blur-3xl sm:ring-zinc-200",
          )}
        >
          {/* Mobile Swipe Handle + Sticky Modal Header */}
          <div
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            className={cn(
              "sticky top-0 z-50 px-3 sm:px-5 pb-3 flex flex-col border-b sm:backdrop-blur-xl pt-[calc(0.5rem+var(--safe-top))] sm:pt-3.5 shrink-0",
              theme === "dark"
                ? "bg-[#030303]/95 sm:bg-zinc-950/85 border-white/10"
                : "bg-white/95 sm:bg-white/85 border-zinc-200",
            )}
          >
            {/* Mobile grab bar */}
            <div className="sm:hidden flex justify-center pb-2">
              <div
                className={cn(
                  "w-10 h-1 rounded-full",
                  theme === "dark" ? "bg-white/20" : "bg-black/15",
                )}
              />
            </div>

            <div className="flex items-center justify-between gap-1 min-h-[44px]">
              {/* Back / Forward */}
              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    if (onBack) {
                      onBack();
                    } else if (historyIndex > 0) {
                      onBack?.();
                    } else {
                      onClose();
                    }
                  }}
                  className={cn(
                    "p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl active:scale-95 transition-all outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                    theme === "dark"
                      ? "text-zinc-400 hover:text-white hover:bg-zinc-800/40"
                      : "text-slate-500 hover:text-black hover:bg-slate-100",
                  )}
                  title="Back"
                  aria-label="Back"
                >
                  <CornerUpLeft size={19} strokeWidth={2.5} />
                </button>
                {canForward && (
                  <button
                    type="button"
                    onClick={() => onForward?.()}
                    className={cn(
                      "p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl active:scale-95 transition-all outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                      theme === "dark"
                        ? "text-zinc-400 hover:text-white hover:bg-zinc-800/40"
                        : "text-slate-500 hover:text-black hover:bg-slate-100",
                    )}
                    title="Forward"
                    aria-label="Forward"
                  >
                    <CornerUpRight size={19} strokeWidth={2.5} />
                  </button>
                )}
              </div>

              {/* Breadcrumbs */}
              <div className="flex-1 flex items-center justify-center px-1 overflow-hidden mask-fade-edges min-w-0">
                <div className="flex items-center gap-1 overflow-x-auto no-scrollbar whitespace-nowrap px-1">
                  {history &&
                    history.length > 0 &&
                    history.map((item, idx) => {
                      const isLast = idx === historyIndex;
                      const isFuture = idx > historyIndex;

                      if (isFuture) return null;

                      return (
                        <React.Fragment key={idx}>
                          {idx > 0 && (
                            <span className="text-[8px] font-black opacity-25">/</span>
                          )}
                          <button
                            type="button"
                            onClick={() => onJump?.(idx)}
                            disabled={isLast}
                            className={cn(
                              "text-[10px] min-h-[36px] px-1.5 flex items-center justify-center font-black uppercase tracking-widest transition-all outline-none focus-visible:ring-2 focus-visible:ring-purple-500 rounded-lg",
                              isLast
                                ? theme === "dark"
                                  ? "text-white"
                                  : "text-zinc-900"
                                : theme === "dark"
                                  ? "text-zinc-500 hover:text-zinc-300"
                                  : "text-slate-400 hover:text-slate-600",
                            )}
                          >
                            {item.data?.name ||
                              item.data?.skillName ||
                              item.data?.level ||
                              item.data?.athleteName ||
                              "DETAIL"}
                          </button>
                        </React.Fragment>
                      );
                    })}
                </div>
              </div>

              {/* Custom Actions + Share + Close */}
              <div className="flex items-center gap-0.5 shrink-0 relative">
                {copied && (
                  <div className="absolute -bottom-9 right-2 px-2.5 py-1 bg-purple-600 text-white text-[10px] font-black uppercase tracking-widest rounded-lg shadow-xl pointer-events-none whitespace-nowrap">
                    Link Copied
                  </div>
                )}
                {headerActions}
                <button
                  type="button"
                  onClick={handleShare}
                  className={cn(
                    "p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl active:scale-95 transition-all outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                    theme === "dark"
                      ? "text-zinc-400 hover:text-white hover:bg-zinc-800/40"
                      : "text-zinc-500 hover:text-black hover:bg-slate-100",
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
                    "p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl active:scale-95 transition-all outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                    theme === "dark"
                      ? "text-zinc-400 hover:text-white hover:bg-zinc-800/40"
                      : "text-zinc-500 hover:text-black hover:bg-slate-100",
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
            <div key={historyIndex} className="flex-1 shrink-0 w-full flex flex-col h-fit">
              <ModalScrollContext.Provider value={scrollContainerRef}>
                {children}
              </ModalScrollContext.Provider>
            </div>
          </div>

          {/* Footer */}
          {footer && (
            <div
              className={cn(
                "p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] border-t shrink-0",
                theme === "dark"
                  ? "bg-zinc-900/20 border-zinc-800"
                  : "bg-white border-slate-100",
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
