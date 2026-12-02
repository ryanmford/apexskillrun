import { useEffect, useId, useRef, type RefObject } from "react";

/**
 * Global LIFO modal stack so only the top-most open modal responds to Escape
 * and document.body scroll lock is cleanly reference-counted.
 */
interface ModalEntry {
  id: string;
  allowGlobalSearch: boolean;
}

const modalStack: ModalEntry[] = [];
let savedBodyOverflow: string | null = null;

function pushModal(id: string, allowGlobalSearch: boolean) {
  const existingIdx = modalStack.findIndex((m) => m.id === id);
  if (existingIdx !== -1) modalStack.splice(existingIdx, 1);
  if (modalStack.length === 0 && typeof document !== "undefined") {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  modalStack.push({ id, allowGlobalSearch });
}

function popModal(id: string) {
  const idx = modalStack.findIndex((m) => m.id === id);
  if (idx !== -1) modalStack.splice(idx, 1);
  if (modalStack.length === 0 && typeof document !== "undefined") {
    document.body.style.overflow = savedBodyOverflow ?? "";
    savedBodyOverflow = null;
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

export function useModalBehavior(
  isOpen: boolean,
  onClose: () => void,
  containerRef?: RefObject<HTMLElement | null>,
  options?: { allowGlobalSearch?: boolean },
) {
  const id = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const allowGlobalSearch = Boolean(options?.allowGlobalSearch);

  useEffect(() => {
    if (!isOpen) return;

    const previouslyFocused =
      typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;

    pushModal(id, allowGlobalSearch);

    const focusTimer = window.setTimeout(() => {
      const container = containerRef?.current;
      if (!container) return;
      if (!container.contains(document.activeElement)) {
        const firstFocusable = container.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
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
        const focusables = (
          Array.from(
            containerRef.current.querySelectorAll(FOCUSABLE_SELECTOR),
          ) as HTMLElement[]
        ).filter((el) => el.offsetParent !== null);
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
      popModal(id);
      if (previouslyFocused && typeof previouslyFocused.focus === "function") {
        if (previouslyFocused.isConnected) {
          previouslyFocused.focus({ preventScroll: true });
        }
      }
    };
  }, [isOpen, id, containerRef, allowGlobalSearch]);
}
