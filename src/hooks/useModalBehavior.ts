import { useEffect, useId, useRef, type RefObject } from "react";

/**
 * Global LIFO modal stack so only the top-most open modal responds to Escape
 * and document.body scroll lock + scrollbar compensation are reference-counted.
 */
interface ModalEntry {
  id: string;
  allowGlobalSearch: boolean;
}

const modalStack: ModalEntry[] = [];
let savedBodyOverflow: string | null = null;
let savedBodyPaddingRight: string | null = null;

function isElementVisible(el: HTMLElement): boolean {
  return el.offsetParent !== null || el.getClientRects().length > 0;
}

function pushModal(id: string, allowGlobalSearch: boolean) {
  const existingIdx = modalStack.findIndex((m) => m.id === id);
  if (existingIdx !== -1) modalStack.splice(existingIdx, 1);
  if (modalStack.length === 0 && typeof document !== "undefined") {
    savedBodyOverflow = document.body.style.overflow;
    savedBodyPaddingRight = document.body.style.paddingRight;

    const scrollbarWidth =
      typeof window !== "undefined"
        ? Math.max(0, window.innerWidth - document.documentElement.clientWidth)
        : 0;
    if (scrollbarWidth > 0 && typeof window !== "undefined") {
      const computedPadding =
        parseFloat(window.getComputedStyle(document.body).paddingRight) || 0;
      document.body.style.paddingRight = `${computedPadding + scrollbarWidth}px`;
      document.documentElement.style.setProperty(
        "--asr-scrollbar-comp",
        `${scrollbarWidth}px`,
      );
    }

    document.body.style.overflow = "hidden";
  }
  modalStack.push({ id, allowGlobalSearch });
}

function popModal(id: string) {
  const idx = modalStack.findIndex((m) => m.id === id);
  if (idx !== -1) modalStack.splice(idx, 1);
  if (modalStack.length === 0 && typeof document !== "undefined") {
    document.body.style.overflow = savedBodyOverflow ?? "";
    document.body.style.paddingRight = savedBodyPaddingRight ?? "";
    document.documentElement.style.removeProperty("--asr-scrollbar-comp");
    savedBodyOverflow = null;
    savedBodyPaddingRight = null;
  }
}

function isTopModal(id: string): boolean {
  return modalStack.length > 0 && modalStack[modalStack.length - 1].id === id;
}

export function hasOpenModal(): boolean {
  return modalStack.length > 0;
}

export function hasBlockingModalForSearch(): boolean {
  return modalStack.some((m) => !m.allowGlobalSearch);
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

let modalTokenSeq = 0;

export function useModalBehavior(
  isOpen: boolean,
  onClose: () => void,
  containerRef?: RefObject<HTMLElement | null>,
  options?: {
    allowGlobalSearch?: boolean;
    enableBackClose?: boolean;
    preventDismiss?: boolean;
  },
) {
  const id = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const preventDismissRef = useRef(Boolean(options?.preventDismiss));
  preventDismissRef.current = Boolean(options?.preventDismiss);

  const allowGlobalSearch = Boolean(options?.allowGlobalSearch);
  const enableBackClose = Boolean(options?.enableBackClose);

  useEffect(() => {
    if (!isOpen) return;

    const previouslyFocused =
      typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;

    pushModal(id, allowGlobalSearch);

    let stateToken: string | null = null;
    let closedViaPopState = false;

    if (
      enableBackClose &&
      typeof window !== "undefined" &&
      typeof window.history?.pushState === "function"
    ) {
      stateToken = `asr-modal-${++modalTokenSeq}`;
      try {
        const currentState =
          window.history.state && typeof window.history.state === "object"
            ? (window.history.state as Record<string, unknown>)
            : {};
        window.history.pushState(
          { ...currentState, __asrModalToken: stateToken },
          "",
        );
      } catch {
        stateToken = null;
      }
    }

    const handlePopState = () => {
      if (!stateToken) return;
      const activeToken = (
        window.history.state as { __asrModalToken?: string } | null
      )?.__asrModalToken;
      if (activeToken !== stateToken && isTopModal(id)) {
        if (preventDismissRef.current) {
          try {
            const currentState =
              window.history.state && typeof window.history.state === "object"
                ? (window.history.state as Record<string, unknown>)
                : {};
            window.history.pushState(
              { ...currentState, __asrModalToken: stateToken },
              "",
            );
          } catch {
            // ignore pushState errors
          }
          onCloseRef.current();
          return;
        }
        closedViaPopState = true;
        onCloseRef.current();
      }
    };

    if (stateToken) {
      window.addEventListener("popstate", handlePopState);
    }

    const focusTimer = window.setTimeout(() => {
      const container = containerRef?.current;
      if (!container) return;
      if (!container.contains(document.activeElement)) {
        const firstFocusable = Array.from<HTMLElement>(
          container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        ).find(isElementVisible);
        if (firstFocusable) {
          firstFocusable.focus({ preventScroll: true });
        } else {
          container.focus({ preventScroll: true });
        }
      }
    }, 0);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isTopModal(id)) return;
      if (e.key === "Escape") {
        if (e.defaultPrevented) return;
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key === "Tab" && containerRef?.current) {
        const focusables = Array.from<HTMLElement>(
          containerRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        ).filter(isElementVisible);
        if (focusables.length === 0) {
          e.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (e.shiftKey) {
          if (!active || active === first || !containerRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (!active || active === last || !containerRef.current.contains(active)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", handleKeyDown);
      if (stateToken) {
        window.removeEventListener("popstate", handlePopState);
      }
      popModal(id);
      if (stateToken && !closedViaPopState && typeof window !== "undefined") {
        const tokenToClean = stateToken;
        window.setTimeout(() => {
          const activeToken = (
            window.history.state as { __asrModalToken?: string } | null
          )?.__asrModalToken;
          if (!hasOpenModal() && activeToken === tokenToClean) {
            window.history.back();
          }
        }, 60);
      }
      if (previouslyFocused && typeof previouslyFocused.focus === "function") {
        if (previouslyFocused.isConnected) {
          previouslyFocused.focus({ preventScroll: true });
        }
      }
    };
  }, [isOpen, id, containerRef, allowGlobalSearch, enableBackClose]);
}
