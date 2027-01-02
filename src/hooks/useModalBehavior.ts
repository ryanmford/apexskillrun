import {
  useEffect,
  useId,
  useRef,
  useSyncExternalStore,
  type RefObject,
} from "react";

/**
 * Global LIFO modal stack so only the top-most open modal responds to Escape
 * and document.body scroll lock + scrollbar compensation are reference-counted.
 */
export type ModalTopChrome = "dark" | "inspector" | "scrim";

interface ModalEntry {
  id: string;
  allowGlobalSearch: boolean;
  kind: ModalHistoryKind;
  topChrome: ModalTopChrome;
}

const modalStack: ModalEntry[] = [];
const modalStackListeners = new Set<() => void>();

function notifyModalStackListeners() {
  modalStackListeners.forEach((listener) => listener());
}

function subscribeModalStack(listener: () => void): () => void {
  modalStackListeners.add(listener);
  return () => {
    modalStackListeners.delete(listener);
  };
}

function getHasOpenModalSnapshot(): boolean {
  return modalStack.length > 0;
}

function getServerHasOpenModalSnapshot(): boolean {
  return false;
}

function getTopOpenModalKindSnapshot(): ModalHistoryKind | null {
  return modalStack.length > 0 ? modalStack[modalStack.length - 1].kind : null;
}

function getServerTopOpenModalKindSnapshot(): ModalHistoryKind | null {
  return null;
}

function getTopOpenModalChromeSnapshot(): ModalTopChrome | null {
  return modalStack.length > 0
    ? modalStack[modalStack.length - 1].topChrome
    : null;
}

function getServerTopOpenModalChromeSnapshot(): ModalTopChrome | null {
  return null;
}

export function useHasOpenModal(): boolean {
  return useSyncExternalStore(
    subscribeModalStack,
    getHasOpenModalSnapshot,
    getServerHasOpenModalSnapshot,
  );
}

export function useTopOpenModalKind(): ModalHistoryKind | null {
  return useSyncExternalStore(
    subscribeModalStack,
    getTopOpenModalKindSnapshot,
    getServerTopOpenModalKindSnapshot,
  );
}

export function useTopOpenModalChrome(): ModalTopChrome | null {
  return useSyncExternalStore(
    subscribeModalStack,
    getTopOpenModalChromeSnapshot,
    getServerTopOpenModalChromeSnapshot,
  );
}
let savedBodyOverflow: string | null = null;
let savedBodyPaddingRight: string | null = null;
let savedBodyPosition: string | null = null;
let savedBodyTop: string | null = null;
let savedBodyLeft: string | null = null;
let savedBodyRight: string | null = null;
let savedBodyWidth: string | null = null;
let savedScrollY = 0;
let usedFixedScrollLock = false;
let savedRootAriaHidden: string | null = null;
let savedRootInert = false;

function isIOSWebKit(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return (
    /iP(ad|hone|od)/i.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

function setBackgroundRootInert(isInert: boolean) {
  if (typeof document === "undefined") return;
  const rootEl = document.getElementById("root") as
    | (HTMLElement & { inert?: boolean })
    | null;
  if (!rootEl) return;

  if (isInert) {
    savedRootAriaHidden = rootEl.getAttribute("aria-hidden");
    savedRootInert = Boolean(rootEl.inert);
    rootEl.setAttribute("aria-hidden", "true");
    try {
      rootEl.inert = true;
    } catch {
      // ignore environments without inert setter support
    }
  } else {
    if (savedRootAriaHidden === null) {
      rootEl.removeAttribute("aria-hidden");
    } else {
      rootEl.setAttribute("aria-hidden", savedRootAriaHidden);
    }
    try {
      rootEl.inert = savedRootInert;
    } catch {
      // ignore environments without inert setter support
    }
    savedRootAriaHidden = null;
    savedRootInert = false;
  }
}

function isElementVisible(el: HTMLElement): boolean {
  return el.offsetParent !== null || el.getClientRects().length > 0;
}

function pushModal(
  id: string,
  allowGlobalSearch: boolean,
  kind: ModalHistoryKind,
  topChrome: ModalTopChrome,
) {
  const prevTopKind = getTopOpenModalKindSnapshot();
  const prevTopChrome = getTopOpenModalChromeSnapshot();
  const wasEmpty = modalStack.length === 0;
  const existingIdx = modalStack.findIndex((m) => m.id === id);
  if (existingIdx !== -1) modalStack.splice(existingIdx, 1);
  if (modalStack.length === 0 && typeof document !== "undefined") {
    savedBodyOverflow = document.body.style.overflow;
    savedBodyPaddingRight = document.body.style.paddingRight;
    document.documentElement.setAttribute("data-modal-lock", "true");

    if (isIOSWebKit() && typeof window !== "undefined") {
      usedFixedScrollLock = true;
      savedScrollY = window.scrollY || window.pageYOffset || 0;
      savedBodyPosition = document.body.style.position;
      savedBodyTop = document.body.style.top;
      savedBodyLeft = document.body.style.left;
      savedBodyRight = document.body.style.right;
      savedBodyWidth = document.body.style.width;

      document.body.style.position = "fixed";
      document.body.style.top = `-${savedScrollY}px`;
      document.body.style.left = "0";
      document.body.style.right = "0";
      document.body.style.width = "100%";
      document.body.style.overflow = "hidden";
    } else {
      usedFixedScrollLock = false;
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
    setBackgroundRootInert(true);
  }
  modalStack.push({ id, allowGlobalSearch, kind, topChrome });
  if (
    wasEmpty ||
    prevTopKind !== getTopOpenModalKindSnapshot() ||
    prevTopChrome !== getTopOpenModalChromeSnapshot()
  ) {
    notifyModalStackListeners();
  }
}

function popModal(id: string) {
  const prevTopKind = getTopOpenModalKindSnapshot();
  const prevTopChrome = getTopOpenModalChromeSnapshot();
  const idx = modalStack.findIndex((m) => m.id === id);
  if (idx !== -1) modalStack.splice(idx, 1);
  if (modalStack.length === 0 && typeof document !== "undefined") {
    document.documentElement.removeAttribute("data-modal-lock");
    document.body.style.overflow = savedBodyOverflow ?? "";
    document.body.style.paddingRight = savedBodyPaddingRight ?? "";
    document.documentElement.style.removeProperty("--asr-scrollbar-comp");
    if (usedFixedScrollLock) {
      document.body.style.position = savedBodyPosition ?? "";
      document.body.style.top = savedBodyTop ?? "";
      document.body.style.left = savedBodyLeft ?? "";
      document.body.style.right = savedBodyRight ?? "";
      document.body.style.width = savedBodyWidth ?? "";
      if (typeof window !== "undefined") {
        window.scrollTo({ top: savedScrollY, behavior: "auto" });
      }
      usedFixedScrollLock = false;
      savedBodyPosition = null;
      savedBodyTop = null;
      savedBodyLeft = null;
      savedBodyRight = null;
      savedBodyWidth = null;
      savedScrollY = 0;
    }
    setBackgroundRootInert(false);
    savedBodyOverflow = null;
    savedBodyPaddingRight = null;
  }
  if (
    idx !== -1 &&
    (modalStack.length === 0 ||
      prevTopKind !== getTopOpenModalKindSnapshot() ||
      prevTopChrome !== getTopOpenModalChromeSnapshot())
  ) {
    notifyModalStackListeners();
  }
}

function isTopModal(id: string): boolean {
  return modalStack.length > 0 && modalStack[modalStack.length - 1].id === id;
}

export function hasBlockingModalForSearch(): boolean {
  return modalStack.some((m) => !m.allowGlobalSearch);
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

let modalTokenSeq = 0;

export type ModalHistoryKind = "shell" | "video" | "inspector" | "lightbox";
type ModalHistoryKey =
  | "__asrModalShell"
  | "__asrVideoModal"
  | "__asrInspectorModal"
  | "__asrLightboxModal";

const pendingReleasedTokenByKind: Record<ModalHistoryKind, string | null> = {
  shell: null,
  video: null,
  inspector: null,
  lightbox: null,
};

function getHistoryStateKey(kind: ModalHistoryKind): ModalHistoryKey {
  if (kind === "video") return "__asrVideoModal";
  if (kind === "inspector") return "__asrInspectorModal";
  if (kind === "lightbox") return "__asrLightboxModal";
  return "__asrModalShell";
}

function readHistoryToken(key: ModalHistoryKey): string | undefined {
  if (typeof window === "undefined") return undefined;
  const st = window.history?.state;
  if (!st || typeof st !== "object") return undefined;
  const val = (st as Record<string, unknown>)[key];
  return typeof val === "string" ? val : undefined;
}

function buildModalHistoryState(
  rawState: unknown,
  stateKey: ModalHistoryKey,
  token: string,
): Record<string, unknown> {
  const next =
    rawState && typeof rawState === "object"
      ? { ...(rawState as Record<string, unknown>) }
      : {};
  // Strip React Router's location key so temporary modal entries never impersonate a router entry
  delete next.key;
  next[stateKey] = token;
  return next;
}

export function hasActiveModalHistorySlot(): boolean {
  if (typeof window === "undefined") return false;
  const st = window.history?.state;
  if (!st || typeof st !== "object") return false;
  const rec = st as Record<string, unknown>;
  return Boolean(
    rec.__asrModalShell ||
      rec.__asrVideoModal ||
      rec.__asrInspectorModal ||
      rec.__asrLightboxModal ||
      rec.__asrModalToken,
  );
}

export function useModalBehavior(
  isOpen: boolean,
  onClose: () => void,
  containerRef?: RefObject<HTMLElement | null>,
  options?: {
    allowGlobalSearch?: boolean;
    enableBackClose?: boolean;
    preventDismiss?: boolean;
    onPreventedDismiss?: () => void;
    kind?: ModalHistoryKind;
    topChrome?: ModalTopChrome;
    coldEntryBaseUrl?: string | null;
  },
) {
  const id = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const preventDismissRef = useRef(Boolean(options?.preventDismiss));
  preventDismissRef.current = Boolean(options?.preventDismiss);
  const onPreventedDismissRef = useRef(options?.onPreventedDismiss);
  onPreventedDismissRef.current = options?.onPreventedDismiss;

  const allowGlobalSearch = Boolean(options?.allowGlobalSearch);
  const enableBackClose = Boolean(options?.enableBackClose);
  const historyKind: ModalHistoryKind =
    options?.kind === "video"
      ? "video"
      : options?.kind === "inspector"
        ? "inspector"
        : options?.kind === "lightbox"
          ? "lightbox"
          : "shell";
  const topChrome: ModalTopChrome =
    options?.topChrome ??
    (historyKind === "video" || historyKind === "lightbox"
      ? "dark"
      : historyKind === "inspector"
        ? "inspector"
        : "scrim");
  const coldEntryBaseUrl = options?.coldEntryBaseUrl ?? null;

  useEffect(() => {
    if (!isOpen) return;

    const previouslyFocused =
      typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;

    pushModal(id, allowGlobalSearch, historyKind, topChrome);

    const stateKey = getHistoryStateKey(historyKind);
    let stateToken: string | null = null;
    let closedViaPopState = false;
    let listenColdReloadPopState = false;

    if (
      enableBackClose &&
      typeof window !== "undefined" &&
      typeof window.history?.pushState === "function"
    ) {
      if (historyKind === "inspector" && coldEntryBaseUrl) {
        const rawCurrent = window.history.state;
        const currentRec =
          rawCurrent && typeof rawCurrent === "object"
            ? (rawCurrent as Record<string, unknown>)
            : {};
        if (currentRec.__asrColdChild === true) {
          // Reloaded on an already-synthesized cold deep-link child entry:
          // Entry 0 (coldEntryBaseUrl) is already underneath in session history, so never double-push.
          listenColdReloadPopState = true;
        } else if (typeof window.history?.replaceState === "function") {
          stateToken = `asr-modal-${historyKind}-${++modalTokenSeq}`;
          try {
            const currentFullUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
            const origIdx = typeof currentRec.idx === "number" ? currentRec.idx : 0;
            // Replace Entry 0 in-place with the parent view URL so System Back or × close
            // always lands on the parent view (/challenges or /rankings) and never loops.
            window.history.replaceState(
              {
                usr: {},
                key: `cold-base-${modalTokenSeq}`,
                idx: origIdx,
                __asrColdEntryBase: true,
              },
              "",
              coldEntryBaseUrl,
            );
            const childState: Record<string, unknown> = {
              ...currentRec,
              idx: origIdx + 1,
              __asrColdChild: true,
              [stateKey]: stateToken,
            };
            delete childState.__asrColdEntryBase;
            pendingReleasedTokenByKind[historyKind] = null;
            window.history.pushState(childState, "", currentFullUrl);
          } catch {
            stateToken = null;
          }
        }
      } else {
        stateToken = `asr-modal-${historyKind}-${++modalTokenSeq}`;
        try {
          const nextState = buildModalHistoryState(
            window.history.state,
            stateKey,
            stateToken,
          );
          const releasedToken = pendingReleasedTokenByKind[historyKind];
          if (
            releasedToken &&
            readHistoryToken(stateKey) === releasedToken &&
            typeof window.history?.replaceState === "function"
          ) {
            // Same-tick modal-to-modal handoff (e.g. Onboarding -> Submit or Search -> Submit):
            // claim the released slot in-place instead of pushing a second entry or racing history.back()
            pendingReleasedTokenByKind[historyKind] = null;
            window.history.replaceState(nextState, "");
          } else {
            pendingReleasedTokenByKind[historyKind] = null;
            window.history.pushState(nextState, "");
          }
        } catch {
          stateToken = null;
        }
      }
    }

    const handlePopState = () => {
      if (listenColdReloadPopState) {
        const st = window.history?.state;
        const isBase =
          st &&
          typeof st === "object" &&
          (st as Record<string, unknown>).__asrColdEntryBase === true;
        if (isBase && isTopModal(id)) {
          closedViaPopState = true;
          onCloseRef.current();
        }
        return;
      }
      if (!stateToken) return;
      const activeToken = readHistoryToken(stateKey);
      if (activeToken !== stateToken && isTopModal(id)) {
        if (preventDismissRef.current) {
          try {
            window.history.pushState(
              buildModalHistoryState(window.history.state, stateKey, stateToken),
              "",
            );
          } catch {
            // ignore pushState errors
          }
          if (onPreventedDismissRef.current) {
            onPreventedDismissRef.current();
          } else {
            onCloseRef.current();
          }
          return;
        }
        closedViaPopState = true;
        onCloseRef.current();
      }
    };

    if (stateToken || listenColdReloadPopState) {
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
        if (preventDismissRef.current) {
          if (onPreventedDismissRef.current) {
            onPreventedDismissRef.current();
          } else {
            onCloseRef.current();
          }
          return;
        }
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

    const handleFocusIn = (e: FocusEvent) => {
      if (!isTopModal(id)) return;
      const container = containerRef?.current;
      if (!container) return;
      const target = e.target;
      if (!(target instanceof Node) || container.contains(target)) return;
      // Allow nested portaled alertdialogs / tooltips / stat popouts mounted outside containerRef
      if (
        target instanceof Element &&
        target.closest(
          '[role="alertdialog"], [role="tooltip"], [data-asr-stat-popout="true"]',
        )
      ) {
        return;
      }
      const firstFocusable = Array.from<HTMLElement>(
        container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ).find(isElementVisible);
      if (firstFocusable) {
        firstFocusable.focus({ preventScroll: true });
      } else {
        container.focus({ preventScroll: true });
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    document.addEventListener("focusin", handleFocusIn);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("focusin", handleFocusIn);
      if (stateToken || listenColdReloadPopState) {
        window.removeEventListener("popstate", handlePopState);
      }
      popModal(id);
      if (stateToken && !closedViaPopState && typeof window !== "undefined") {
        const tokenToClean = stateToken;
        if (readHistoryToken(stateKey) === tokenToClean) {
          pendingReleasedTokenByKind[historyKind] = tokenToClean;
          queueMicrotask(() => {
            if (pendingReleasedTokenByKind[historyKind] !== tokenToClean) return;
            pendingReleasedTokenByKind[historyKind] = null;
            if (readHistoryToken(stateKey) === tokenToClean) {
              window.history.back();
            }
          });
        }
      }
      if (previouslyFocused && typeof previouslyFocused.focus === "function") {
        if (previouslyFocused.isConnected) {
          previouslyFocused.focus({ preventScroll: true });
        }
      }
    };
  }, [
    isOpen,
    id,
    containerRef,
    allowGlobalSearch,
    enableBackClose,
    historyKind,
    topChrome,
    coldEntryBaseUrl,
  ]);
}

