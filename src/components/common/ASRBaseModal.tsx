import React, { useState, useEffect, useRef, useLayoutEffect, useCallback, useId } from "react";
import { createPortal } from "react-dom";
import {
  Share,
  CornerUpLeft,
  CornerUpRight,
  X,
  Check,
  ImageDown,
  Link2,
} from "lucide-react";
import { cn, copyTextWithFallback } from "../../lib/core-utils";
import { useModalBehavior } from "../../hooks/useModalBehavior";
import { useSwipeSheet } from "../../hooks/useSwipeSheet";
import { useAppStore } from "../../store/useAppStore";
import {
  prefetchChallengeDetail,
  cancelPrefetchChallengeDetail,
  prefetchPlayerDetail,
  cancelPrefetchPlayerDetail,
} from "../../hooks/useASRData";

interface ModalHistoryItem {
  type?: string;
  requestedId?: string;
  titleFlags?: string;
  data?: {
    name?: string;
    pKey?: string;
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
  titleFlags?: string;
  theme: "light" | "dark";
  onBack?: () => void;
  onForward?: () => void;
  canForward?: boolean;
  scrollKey?: string;
  coldEntryBaseUrl?: string | null;
}

export interface ModalStoryAction {
  label?: string;
  onExportStory: () => Promise<void> | void;
  isBusy?: boolean;
}

export const ModalScrollContext = React.createContext<
  React.RefObject<HTMLDivElement | null>
>({ current: null });

export const ModalHeaderActionsContext =
  React.createContext<HTMLDivElement | null>(null);

export const ModalStoryActionContext = React.createContext<
  (action: ModalStoryAction | null) => void
>(() => {});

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
    titleFlags,
    theme,
    onBack,
    onForward,
    canForward,
    scrollKey,
    coldEntryBaseUrl,
  }: ASRBaseModalProps) => {
    const modalRef = useRef<HTMLDivElement>(null);
    const backdropRef = useRef<HTMLDivElement>(null);
    const scrollContainerRef = useRef<HTMLDivElement>(null);
    const crumbsRef = useRef<HTMLDivElement>(null);
    const shareMenuWrapperRef = useRef<HTMLDivElement>(null);
    const historyScrollPositions = useRef<Record<string, number>>({});
    const prevKeyRef = useRef<string | null>(null);
    const [shareStatus, setShareStatus] = useState<"idle" | "copied" | "failed">("idle");
    const [isScrolled, setIsScrolled] = useState(false);
    const [headerActionsNode, setHeaderActionsNode] =
      useState<HTMLDivElement | null>(null);
    const [storyAction, setStoryAction] = useState<ModalStoryAction | null>(null);
    const [isShareMenuOpen, setIsShareMenuOpen] = useState(false);
    const stickyTitleId = useId();

    const activeItem = history?.[historyIndex];
    const currentEntityId =
      scrollKey ||
      `${historyIndex}:${activeItem?.type || ""}:${activeItem?.requestedId || activeItem?.data?.name || ""}`;

    useModalBehavior(isOpen, onClose, modalRef, {
      allowGlobalSearch: true,
      enableBackClose: Boolean(coldEntryBaseUrl),
      kind: "inspector",
      coldEntryBaseUrl,
    });

    const { handleProps } = useSwipeSheet({
      sheetRef: modalRef,
      backdropRef,
      scrollRef: scrollContainerRef,
      onClose,
      enabled: isOpen,
      mobileOnly: true,
    });

    const registerStoryAction = useCallback((action: ModalStoryAction | null) => {
      setStoryAction(action);
    }, []);

    useEffect(() => {
      setIsShareMenuOpen(false);
    }, [currentEntityId, isOpen]);

    useEffect(() => {
      if (!isShareMenuOpen) return;
      const onPointerDown = (e: PointerEvent) => {
        if (
          shareMenuWrapperRef.current &&
          !shareMenuWrapperRef.current.contains(e.target as Node)
        ) {
          setIsShareMenuOpen(false);
        }
      };
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setIsShareMenuOpen(false);
        }
      };
      document.addEventListener("pointerdown", onPointerDown);
      window.addEventListener("keydown", onKeyDown, true);
      return () => {
        document.removeEventListener("pointerdown", onPointerDown);
        window.removeEventListener("keydown", onKeyDown, true);
      };
    }, [isShareMenuOpen]);

    useEffect(() => {
      if (shareStatus !== "idle") {
        const delayMs = shareStatus === "failed" ? 2600 : 2000;
        const t = setTimeout(() => setShareStatus("idle"), delayMs);
        return () => clearTimeout(t);
      }
    }, [shareStatus]);

    // Keyboard history stepping inside deep entity chains: Alt+ArrowLeft / Alt+ArrowRight
    useEffect(() => {
      if (!isOpen) return;
      const canStepBack = historyIndex > 0 && Boolean(onBack);
      const canStepForward = Boolean(canForward && onForward);
      if (!canStepBack && !canStepForward) return;

      const onKeyDown = (e: KeyboardEvent) => {
        if (!e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        const appState = useAppStore.getState();
        if (
          appState.playingVideoUrl ||
          appState.isSearchOpen ||
          (appState.isSubmitModalOpen && !appState.isSubmitMinimized) ||
          appState.storyCardPreview
        ) {
          return;
        }
        const target = e.target as HTMLElement | null;
        if (
          target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.tagName === "SELECT" ||
            target.isContentEditable)
        ) {
          return;
        }
        if (e.key === "ArrowLeft" && canStepBack) {
          e.preventDefault();
          onBack?.();
        } else if (e.key === "ArrowRight" && canStepForward) {
          e.preventDefault();
          onForward?.();
        }
      };

      window.addEventListener("keydown", onKeyDown);
      return () => window.removeEventListener("keydown", onKeyDown);
    }, [isOpen, historyIndex, onBack, canForward, onForward]);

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
              behavior: "auto",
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

    const handleShareLink = async () => {
      setIsShareMenuOpen(false);
      const url = window.location.href;
      if (typeof navigator !== "undefined" && navigator.share) {
        try {
          await navigator.share({
            title: title ? `${title} | Apex Skill Run` : "Apex Skill Run",
            url,
          });
          return;
        } catch (err) {
          if (err instanceof Error && err.name === "AbortError") {
            return;
          }
        }
      }
      const ok = await copyTextWithFallback(url);
      setShareStatus(ok ? "copied" : "failed");
    };

    const handleShareButtonClick = () => {
      if (storyAction) {
        setIsShareMenuOpen((o) => !o);
      } else {
        void handleShareLink();
      }
    };

    const handleStoryExportClick = async () => {
      if (!storyAction || storyAction.isBusy) return;
      setIsShareMenuOpen(false);
      await storyAction.onExportStory();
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
    const currentFlags = (activeItem?.titleFlags ?? titleFlags ?? "").trim();

    const modalNode = (
      <div
        className="fixed inset-0 z-[110] flex items-end sm:items-center justify-center pointer-events-auto p-0 sm:p-6 lg:p-10 overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-labelledby={isScrolled ? stickyTitleId : undefined}
        aria-label={isScrolled ? undefined : String(currentLabel || title || "Inspector")}
      >
        <div
          ref={backdropRef}
          data-asr-no-page-zoom="true"
          className="absolute inset-0 bg-black/65 sm:backdrop-blur-sm touch-none asr-backdrop-in"
          onClick={onClose}
          aria-hidden="true"
        />

        <div
          ref={modalRef}
          tabIndex={-1}
          className={cn(
            "relative flex-1 sm:flex-none flex flex-col w-full h-[100dvh] sm:h-[88dvh] sm:max-h-[860px] sm:max-w-[520px] mx-auto sm:rounded-3xl overflow-hidden shadow-2xl sm:ring-1 outline-none asr-sheet-in",
            isDark
              ? "bg-[#030303] text-zinc-100 sm:ring-white/[0.10]"
              : "bg-white text-zinc-900 sm:ring-black/[0.10]",
          )}
        >
          {/* Mobile Swipe Handle + Sticky Modal Header */}
          <div
            {...handleProps}
            data-asr-no-page-zoom="true"
            className={cn(
              "sticky top-0 z-50 px-3 sm:px-4 pb-2 flex flex-col border-b pt-[calc(0.5rem+var(--safe-top))] sm:pt-3 shrink-0 touch-none transition-shadow",
              isDark
                ? "bg-[#030303] text-zinc-100 border-white/[0.08]"
                : "bg-white text-zinc-900 border-black/[0.08]",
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
                        "p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl active:scale-95 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                        isDark
                          ? "text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                          : "text-zinc-500 hover:text-zinc-950 hover:bg-black/[0.05]",
                      )}
                      title="Back (Alt+←)"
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
                        "p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl active:scale-95 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                        isDark
                          ? "text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                          : "text-zinc-500 hover:text-zinc-950 hover:bg-black/[0.05]",
                      )}
                      title="Forward (Alt+→)"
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
                  className="flex items-center gap-1 overflow-x-auto overflow-y-hidden overscroll-x-contain no-scrollbar whitespace-nowrap px-0.5 min-w-0"
                >
                  {ancestorItems.map((item, idx) => {
                    const crumbName = String(
                      item.data?.name ||
                        item.data?.skillName ||
                        item.data?.athleteName ||
                        item.requestedId ||
                        "",
                    );
                    const crumbPlayerKey = String(
                      item.data?.pKey || crumbName || "",
                    );
                    const warmCrumb = () => {
                      if (item.type === "challenge" && crumbName) {
                        prefetchChallengeDetail(crumbName);
                      } else if (
                        (item.type === "player" || item.type === "setter") &&
                        crumbPlayerKey
                      ) {
                        prefetchPlayerDetail(crumbPlayerKey);
                      }
                    };
                    const cancelWarmCrumb = () => {
                      if (item.type === "challenge" && crumbName) {
                        cancelPrefetchChallengeDetail(crumbName);
                      } else if (
                        (item.type === "player" || item.type === "setter") &&
                        crumbPlayerKey
                      ) {
                        cancelPrefetchPlayerDetail(crumbPlayerKey);
                      }
                    };
                    return (
                    <React.Fragment key={idx}>
                      {idx > 0 && (
                        <span className="text-[10px] font-black opacity-25 shrink-0">
                          /
                        </span>
                      )}
                      <button
                        type="button"
                        onMouseEnter={warmCrumb}
                        onFocus={warmCrumb}
                        onMouseLeave={cancelWarmCrumb}
                        onClick={() => onJump?.(idx)}
                        className={cn(
                          "text-[10px] min-h-[44px] px-1.5 flex items-center gap-1 font-black uppercase tracking-widest transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-lg shrink-0",
                          isDark
                            ? "text-zinc-500 hover:text-zinc-200"
                            : "text-zinc-400 hover:text-zinc-800",
                        )}
                      >
                        {item.titleFlags && (
                          <span
                            className="shrink-0 leading-none tracking-normal"
                            aria-hidden="true"
                          >
                            {item.titleFlags}
                          </span>
                        )}
                        <span>
                          {item.data?.name ||
                            item.data?.skillName ||
                            item.data?.level ||
                            item.data?.athleteName ||
                            "DETAIL"}
                        </span>
                      </button>
                    </React.Fragment>
                    );
                  })}
                  {ancestorItems.length > 0 && (
                    <span className="text-[10px] font-black opacity-25 shrink-0">
                      /
                    </span>
                  )}
                  {isScrolled && (
                    <span
                      id={stickyTitleId}
                      className={cn(
                        "inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider min-w-0 px-1",
                        ancestorItems.length > 0 ? "shrink-0" : "max-w-full",
                        isDark ? "text-white" : "text-zinc-950",
                      )}
                    >
                      {currentFlags && (
                        <span
                          className="shrink-0 leading-none tracking-normal"
                          aria-hidden="true"
                        >
                          {currentFlags}
                        </span>
                      )}
                      <span className="truncate">{currentLabel}</span>
                    </span>
                  )}
                </div>
              </div>

              {/* Custom Actions + Unified Share/Story + Close */}
              <div className="flex items-center gap-0.5 shrink-0 relative">
                {shareStatus !== "idle" && (
                  <div
                    role="status"
                    aria-live="polite"
                    className={cn(
                      "absolute -bottom-9 right-2 px-2.5 py-1 text-white text-[10px] font-black uppercase tracking-widest rounded-lg shadow-xl pointer-events-none whitespace-nowrap",
                      shareStatus === "failed" ? "bg-rose-600" : "bg-blue-600",
                    )}
                  >
                    {shareStatus === "failed" ? "Copy Failed" : "Link Copied"}
                  </div>
                )}
                <div ref={setHeaderActionsNode} className="contents" />
                {headerActions}

                <div ref={shareMenuWrapperRef} className="relative">
                  <button
                    type="button"
                    onClick={handleShareButtonClick}
                    aria-haspopup={storyAction ? "menu" : undefined}
                    aria-expanded={storyAction ? isShareMenuOpen : undefined}
                    className={cn(
                      "p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl active:scale-95 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                      isShareMenuOpen
                        ? isDark
                          ? "bg-white/[0.1] text-white"
                          : "bg-black/[0.07] text-zinc-950"
                        : isDark
                          ? "text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                          : "text-zinc-500 hover:text-zinc-950 hover:bg-black/[0.05]",
                    )}
                    title={storyAction ? "Share or export Story card" : "Share link"}
                    aria-label={storyAction ? "Share or export Story card" : "Share link"}
                  >
                    {shareStatus === "copied" ? (
                      <Check size={18} strokeWidth={2.5} className="text-emerald-500" />
                    ) : (
                      <Share size={18} strokeWidth={2.5} />
                    )}
                  </button>

                  {isShareMenuOpen && storyAction && (
                    <div
                      role="menu"
                      aria-label="Share options"
                      className={cn(
                        "absolute right-0 top-full mt-1.5 w-56 rounded-2xl border p-1.5 shadow-2xl z-[120] asr-dialog-in",
                        isDark
                          ? "bg-zinc-950 border-white/15 text-zinc-100"
                          : "bg-white border-black/12 text-zinc-900",
                      )}
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => void handleShareLink()}
                        className={cn(
                          "w-full min-h-[44px] px-3 py-2 rounded-xl flex items-center gap-2.5 text-left text-xs font-display font-black uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                          isDark ? "hover:bg-white/[0.07]" : "hover:bg-black/[0.05]",
                        )}
                      >
                        <Link2 size={15} className="text-blue-500 shrink-0" />
                        <span>Share / Copy Link</span>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        disabled={storyAction.isBusy}
                        onClick={() => void handleStoryExportClick()}
                        className={cn(
                          "mt-0.5 w-full min-h-[44px] px-3 py-2 rounded-xl flex items-center gap-2.5 text-left text-xs font-display font-black uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50",
                          isDark ? "hover:bg-white/[0.07]" : "hover:bg-black/[0.05]",
                        )}
                      >
                        <ImageDown size={15} className="text-blue-500 shrink-0" />
                        <span>
                          {storyAction.isBusy
                            ? "Rendering Story..."
                            : storyAction.label || "Save 9:16 Story Card"}
                        </span>
                      </button>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={onClose}
                  className={cn(
                    "p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl active:scale-95 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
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
                  <ModalStoryActionContext.Provider value={registerStoryAction}>
                    {children}
                  </ModalStoryActionContext.Provider>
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
                  ? "bg-zinc-950 text-zinc-100 border-white/[0.08]"
                  : "bg-white text-zinc-900 border-black/[0.08]",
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
  },
);
