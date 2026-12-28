// @vitest-environment happy-dom
import React, { useRef, useState } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  useHasOpenModal,
  useModalBehavior,
} from "../../hooks/useModalBehavior";
import { useSwipeSheet } from "../../hooks/useSwipeSheet";
import { lazyWithRetry } from "../../App";
import { GlobalErrorBoundary } from "../../components/common/GlobalErrorBoundary";
import { ModalChunkErrorBoundary } from "../../components/common/ModalChunkBoundary";
import {
  CHUNK_RELOAD_STORAGE_KEY,
  __resetPwaReloadGuardForTests,
  canAttemptChunkErrorReload,
  flushPendingSwUpdateReload,
  hasPendingSwUpdateReload,
  registerAutoReloadBusyCheck,
  requestSafeSwUpdateReload,
  setSubmitSessionReloadLock,
} from "../pwa-reload-guard";
import {
  shouldPreventNativePageZoom,
  useTouchZoomPolicy,
} from "../../hooks/useTouchZoomPolicy";
import {
  VideoPinchZoomStage,
  clampVideoZoomPan,
  computeFocalPinchTransform,
} from "../../components/common/VideoPinchZoomStage";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe("DOM behavioral hook suite (happy-dom)", () => {
  let mountEl: HTMLDivElement;
  let appRootEl: HTMLDivElement;
  let reactRoot: Root | null = null;

  beforeEach(() => {
    document.body.innerHTML = "";
    document.documentElement.removeAttribute("data-modal-lock");
    document.body.style.cssText = "";

    appRootEl = document.createElement("div");
    appRootEl.id = "root";
    document.body.appendChild(appRootEl);

    mountEl = document.createElement("div");
    mountEl.id = "portal-mount";
    document.body.appendChild(mountEl);
    reactRoot = createRoot(mountEl);
  });

  afterEach(() => {
    if (reactRoot) {
      act(() => {
        reactRoot?.unmount();
      });
      reactRoot = null;
    }
    vi.useRealTimers();
    document.body.innerHTML = "";
    document.documentElement.removeAttribute("data-modal-lock");
    document.documentElement.removeAttribute("data-map-route");
    document.body.style.cssText = "";
  });

  describe("useModalBehavior & useHasOpenModal", () => {
    it("locks body scroll, marks #root inert, routes Escape LIFO across stacked modals, and restores focus on close", () => {
      const triggerBtn = document.createElement("button");
      triggerBtn.textContent = "Open Trigger";
      appRootEl.appendChild(triggerBtn);
      triggerBtn.focus();
      expect(document.activeElement).toBe(triggerBtn);

      const onLowerClose = vi.fn();
      const onUpperClose = vi.fn();
      let observedHasOpen = false;

      function ModalStackHarness({
        lowerOpen,
        upperOpen,
      }: {
        lowerOpen: boolean;
        upperOpen: boolean;
      }) {
        const lowerRef = useRef<HTMLDivElement>(null);
        const upperRef = useRef<HTMLDivElement>(null);
        observedHasOpen = useHasOpenModal();
        useModalBehavior(lowerOpen, onLowerClose, lowerRef);
        useModalBehavior(upperOpen, onUpperClose, upperRef);
        return (
          <>
            {lowerOpen && (
              <div ref={lowerRef} role="dialog" aria-label="Lower Modal">
                <button type="button">Lower Action</button>
              </div>
            )}
            {upperOpen && (
              <div ref={upperRef} role="dialog" aria-label="Upper Modal">
                <button type="button">Upper Action</button>
              </div>
            )}
          </>
        );
      }

      act(() => {
        reactRoot!.render(<ModalStackHarness lowerOpen={false} upperOpen={false} />);
      });
      expect(observedHasOpen).toBe(false);
      expect(document.documentElement.hasAttribute("data-modal-lock")).toBe(false);

      // Open lower + upper stacked modals
      act(() => {
        reactRoot!.render(<ModalStackHarness lowerOpen={true} upperOpen={true} />);
      });
      expect(observedHasOpen).toBe(true);
      expect(document.documentElement.getAttribute("data-modal-lock")).toBe("true");
      expect(document.body.style.overflow).toBe("hidden");
      expect(appRootEl.getAttribute("aria-hidden")).toBe("true");

      // First Escape dismisses ONLY the top-most (upper) modal
      act(() => {
        window.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
        );
      });
      expect(onUpperClose).toHaveBeenCalledTimes(1);
      expect(onLowerClose).toHaveBeenCalledTimes(0);

      // Re-render with upper closed and lower still open: lock & useHasOpenModal stay active
      act(() => {
        reactRoot!.render(<ModalStackHarness lowerOpen={true} upperOpen={false} />);
      });
      expect(observedHasOpen).toBe(true);
      expect(document.documentElement.getAttribute("data-modal-lock")).toBe("true");
      expect(document.body.style.overflow).toBe("hidden");

      // Second Escape dismisses the lower modal
      act(() => {
        window.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
        );
      });
      expect(onLowerClose).toHaveBeenCalledTimes(1);

      // Re-render with all modals closed: body lock, #root aria-hidden, and trigger focus restore cleanly
      act(() => {
        reactRoot!.render(<ModalStackHarness lowerOpen={false} upperOpen={false} />);
      });
      expect(observedHasOpen).toBe(false);
      expect(document.documentElement.hasAttribute("data-modal-lock")).toBe(false);
      expect(document.body.style.overflow).toBe("");
      expect(appRootEl.hasAttribute("aria-hidden")).toBe(false);
      expect(document.activeElement).toBe(triggerBtn);
    });

    it("isolates stacked lightbox history token (__asrLightboxModal) from underlying modal shell (__asrModalShell) and cleans up cold-reload popstate listeners", () => {
      const onShellClose = vi.fn();
      const onLightboxClose = vi.fn();

      function StackedHistoryHarness({
        shellOpen,
        lightboxOpen,
      }: {
        shellOpen: boolean;
        lightboxOpen: boolean;
      }) {
        const shellRef = useRef<HTMLDivElement>(null);
        const lbRef = useRef<HTMLDivElement>(null);
        useModalBehavior(shellOpen, onShellClose, shellRef, {
          enableBackClose: true,
          kind: "shell",
        });
        useModalBehavior(lightboxOpen, onLightboxClose, lbRef, {
          enableBackClose: true,
          kind: "lightbox",
        });
        return (
          <>
            {shellOpen && <div ref={shellRef} role="dialog" />}
            {lightboxOpen && <div ref={lbRef} role="dialog" />}
          </>
        );
      }

      act(() => {
        reactRoot!.render(<StackedHistoryHarness shellOpen={true} lightboxOpen={false} />);
      });
      const shellToken = (window.history.state as Record<string, unknown>)?.__asrModalShell;
      expect(typeof shellToken).toBe("string");

      // Opening a stacked lightbox preserves the underlying __asrModalShell token in history.state
      act(() => {
        reactRoot!.render(<StackedHistoryHarness shellOpen={true} lightboxOpen={true} />);
      });
      const stackedState = window.history.state as Record<string, unknown>;
      expect(stackedState.__asrModalShell).toBe(shellToken);
      expect(typeof stackedState.__asrLightboxModal).toBe("string");

      // Verify cold-reload inspector (`__asrColdChild: true`) removes its popstate listener on unmount
      act(() => {
        reactRoot!.render(<StackedHistoryHarness shellOpen={false} lightboxOpen={false} />);
      });
      const removeSpy = vi.spyOn(window, "removeEventListener");
      window.history.replaceState({ __asrColdChild: true, idx: 1 }, "", "/challenges/denver-1");

      function ColdInspectorHarness({ open }: { open: boolean }) {
        const ref = useRef<HTMLDivElement>(null);
        useModalBehavior(open, vi.fn(), ref, {
          enableBackClose: true,
          kind: "inspector",
          coldEntryBaseUrl: "/challenges",
        });
        return open ? <div ref={ref} role="dialog" /> : null;
      }

      act(() => {
        reactRoot!.render(<ColdInspectorHarness open={true} />);
      });
      act(() => {
        reactRoot!.render(<ColdInspectorHarness open={false} />);
      });
      expect(
        removeSpy.mock.calls.some(([eventName]) => eventName === "popstate"),
      ).toBe(true);
      removeSpy.mockRestore();
    });
  });

  describe("useSwipeSheet", () => {
    function SwipeSheetHarness({
      onClose,
      mobileOnly = true,
      preventDismiss = false,
    }: {
      onClose: () => void;
      mobileOnly?: boolean;
      preventDismiss?: boolean;
    }) {
      const sheetRef = useRef<HTMLDivElement>(null);
      const backdropRef = useRef<HTMLDivElement>(null);
      const scrollRef = useRef<HTMLDivElement>(null);
      const [open] = useState(true);
      const { handleProps } = useSwipeSheet({
        sheetRef,
        backdropRef,
        scrollRef,
        onClose,
        enabled: open,
        mobileOnly,
        preventDismiss,
      });

      return (
        <div>
          <div ref={backdropRef} data-testid="backdrop" />
          <div ref={sheetRef} data-testid="sheet">
            <div data-testid="handle" {...handleProps}>
              <span>Drag Bar</span>
              <button type="button" data-testid="handle-btn">
                Close
              </button>
            </div>
            <div ref={scrollRef} data-testid="scroll-body">
              <div data-testid="body-content">Content</div>
              <div data-testid="guarded-zone" data-no-swipe="true">
                Map Canvas
              </div>
              <div className="asr-mapbox-map" data-testid="mapbox-wrapper">
                <canvas data-testid="map-canvas" />
              </div>
            </div>
          </div>
        </div>
      );
    }

    function setViewportWidth(width: number) {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: width,
      });
    }

    function dispatchHandlePointer(
      target: Element,
      type: "pointerdown" | "pointermove" | "pointerup",
      init: {
        pointerId?: number;
        pointerType?: string;
        clientX: number;
        clientY: number;
        isPrimary?: boolean;
        button?: number;
      },
    ) {
      const ev = new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: init.pointerId ?? 1,
        pointerType: init.pointerType ?? "touch",
        clientX: init.clientX,
        clientY: init.clientY,
        isPrimary: init.isPrimary ?? true,
        button: init.button ?? 0,
      });
      target.dispatchEvent(ev);
    }

    it("ignores handle swipe on desktop viewports (>= 640px), mouse pointers, and interactive buttons inside the handle", () => {
      vi.useFakeTimers();
      const onClose = vi.fn();
      setViewportWidth(1024);

      act(() => {
        reactRoot!.render(<SwipeSheetHarness onClose={onClose} />);
      });

      const sheet = mountEl.querySelector('[data-testid="sheet"]') as HTMLDivElement;
      const handle = mountEl.querySelector('[data-testid="handle"]') as HTMLDivElement;
      const handleBtn = mountEl.querySelector(
        '[data-testid="handle-btn"]',
      ) as HTMLButtonElement;

      // Desktop (>= 640px): touch drag is ignored
      act(() => {
        dispatchHandlePointer(handle, "pointerdown", { clientX: 180, clientY: 100 });
        dispatchHandlePointer(handle, "pointermove", { clientX: 180, clientY: 260 });
        dispatchHandlePointer(handle, "pointerup", { clientX: 180, clientY: 260 });
      });
      expect(sheet.style.transform).toBe("");

      // Switch to mobile (< 640px): mouse pointer is ignored
      setViewportWidth(390);
      act(() => {
        dispatchHandlePointer(handle, "pointerdown", {
          pointerType: "mouse",
          clientX: 180,
          clientY: 100,
        });
        dispatchHandlePointer(handle, "pointermove", {
          pointerType: "mouse",
          clientX: 180,
          clientY: 260,
        });
        dispatchHandlePointer(handle, "pointerup", {
          pointerType: "mouse",
          clientX: 180,
          clientY: 260,
        });
      });
      expect(sheet.style.transform).toBe("");

      // Touching an interactive <button> inside the handle is ignored
      act(() => {
        dispatchHandlePointer(handleBtn, "pointerdown", { clientX: 180, clientY: 100 });
        dispatchHandlePointer(handleBtn, "pointermove", { clientX: 180, clientY: 260 });
        dispatchHandlePointer(handleBtn, "pointerup", { clientX: 180, clientY: 260 });
      });
      expect(sheet.style.transform).toBe("");
      expect(onClose).not.toHaveBeenCalled();
    });

    it("translates sheet & fades backdrop during mobile handle touch drag, snaps back below threshold, and dismisses above threshold", () => {
      vi.useFakeTimers();
      const onClose = vi.fn();
      setViewportWidth(390);

      act(() => {
        reactRoot!.render(<SwipeSheetHarness onClose={onClose} />);
      });

      const sheet = mountEl.querySelector('[data-testid="sheet"]') as HTMLDivElement;
      const backdrop = mountEl.querySelector(
        '[data-testid="backdrop"]',
      ) as HTMLDivElement;
      const handle = mountEl.querySelector('[data-testid="handle"]') as HTMLDivElement;

      // 1) Short pull below 110px threshold (slow so velocity < 0.55 px/ms) -> snaps back cleanly
      act(() => {
        dispatchHandlePointer(handle, "pointerdown", { clientX: 160, clientY: 100 });
        vi.advanceTimersByTime(40);
        dispatchHandlePointer(handle, "pointermove", { clientX: 160, clientY: 112 }); // crosses 6px slop and locks at y=112
        vi.advanceTimersByTime(240);
        dispatchHandlePointer(handle, "pointermove", { clientX: 160, clientY: 172 }); // offsetY = 60px (< 110px)
      });
      expect(sheet.style.transform).toBe("translate3d(0, 60px, 0)");
      expect(Number(backdrop.style.opacity)).toBeLessThan(1);

      act(() => {
        dispatchHandlePointer(handle, "pointerup", { clientX: 160, clientY: 172 });
      });
      expect(sheet.style.transform).toBe("translate3d(0, 0, 0)");
      act(() => {
        vi.advanceTimersByTime(260);
      });
      expect(sheet.style.transform).toBe("");
      expect(onClose).not.toHaveBeenCalled();

      // 2) Full pull >= 110px -> animates exit and invokes onClose
      act(() => {
        dispatchHandlePointer(handle, "pointerdown", { clientX: 160, clientY: 80 });
        vi.advanceTimersByTime(16);
        dispatchHandlePointer(handle, "pointermove", { clientX: 160, clientY: 92 }); // locks at y=92
        vi.advanceTimersByTime(120);
        dispatchHandlePointer(handle, "pointermove", { clientX: 160, clientY: 230 }); // offsetY = 138px (>= 110px)
        dispatchHandlePointer(handle, "pointerup", { clientX: 160, clientY: 230 });
      });
      expect(backdrop.style.opacity).toBe("0");
      act(() => {
        vi.advanceTimersByTime(180);
      });
      expect(onClose).toHaveBeenCalledTimes(1);

      // Defensive recovery: if caller's onClose vetoed unmounting/disabling, sheet snaps back on next macrotask
      act(() => {
        vi.advanceTimersByTime(40);
      });
      expect(sheet.style.transform).toBe("translate3d(0, 0, 0)");
    });

    it("snaps sheet back visibly instead of stranding off-screen when preventDismiss is true", () => {
      vi.useFakeTimers();
      const onBlockedClose = vi.fn();
      setViewportWidth(390);

      act(() => {
        reactRoot!.render(
          <SwipeSheetHarness onClose={onBlockedClose} preventDismiss={true} />,
        );
      });

      const sheet = mountEl.querySelector('[data-testid="sheet"]') as HTMLDivElement;
      const backdrop = mountEl.querySelector(
        '[data-testid="backdrop"]',
      ) as HTMLDivElement;
      const handle = mountEl.querySelector('[data-testid="handle"]') as HTMLDivElement;

      act(() => {
        dispatchHandlePointer(handle, "pointerdown", { clientX: 160, clientY: 80 });
        vi.advanceTimersByTime(16);
        dispatchHandlePointer(handle, "pointermove", { clientX: 160, clientY: 92 });
        vi.advanceTimersByTime(100);
        dispatchHandlePointer(handle, "pointermove", { clientX: 160, clientY: 245 }); // >= 110px
        dispatchHandlePointer(handle, "pointerup", { clientX: 160, clientY: 245 });
      });

      // Immediately fires onBlockedClose AND snaps back to 0px (never off-screen exitY, never opacity 0)
      expect(onBlockedClose).toHaveBeenCalledTimes(1);
      expect(sheet.style.transform).toBe("translate3d(0, 0, 0)");
      expect(backdrop.style.opacity).toBe("");

      act(() => {
        vi.advanceTimersByTime(260);
      });
      expect(sheet.style.transform).toBe("");
    });

    it("guards body touch pull-to-dismiss when scrollTop > 0, inside [data-no-swipe], or on <canvas> / .asr-mapbox-map", () => {
      vi.useFakeTimers();
      const onClose = vi.fn();
      setViewportWidth(390);

      act(() => {
        reactRoot!.render(<SwipeSheetHarness onClose={onClose} />);
      });

      const sheet = mountEl.querySelector('[data-testid="sheet"]') as HTMLDivElement;
      const scrollBody = mountEl.querySelector(
        '[data-testid="scroll-body"]',
      ) as HTMLDivElement;
      const bodyContent = mountEl.querySelector(
        '[data-testid="body-content"]',
      ) as HTMLDivElement;
      const guardedZone = mountEl.querySelector(
        '[data-testid="guarded-zone"]',
      ) as HTMLDivElement;
      const mapCanvas = mountEl.querySelector(
        '[data-testid="map-canvas"]',
      ) as HTMLCanvasElement;

      const dispatchTouch = (
        target: Element,
        type: "touchstart" | "touchmove" | "touchend",
        clientY: number,
      ) => {
        const touchObj = { clientX: 150, clientY } as Touch;
        const ev = new Event(type, { bubbles: true, cancelable: true }) as TouchEvent;
        Object.defineProperty(ev, "touches", {
          value: type === "touchend" ? [] : [touchObj],
        });
        target.dispatchEvent(ev);
      };

      // Guard 1: scrollTop > 0 blocks pull-to-dismiss
      scrollBody.scrollTop = 48;
      act(() => {
        dispatchTouch(bodyContent, "touchstart", 100);
        dispatchTouch(bodyContent, "touchmove", 115);
        dispatchTouch(bodyContent, "touchmove", 260);
        dispatchTouch(bodyContent, "touchend", 260);
      });
      expect(sheet.style.transform).toBe("");

      // Guard 2: scrollTop === 0 inside [data-no-swipe] blocks pull-to-dismiss
      scrollBody.scrollTop = 0;
      act(() => {
        dispatchTouch(guardedZone, "touchstart", 100);
        dispatchTouch(guardedZone, "touchmove", 115);
        dispatchTouch(guardedZone, "touchmove", 260);
        dispatchTouch(guardedZone, "touchend", 260);
      });
      expect(sheet.style.transform).toBe("");

      // Guard 3: scrollTop === 0 on <canvas> inside .asr-mapbox-map blocks pull-to-dismiss even without data-no-swipe
      act(() => {
        dispatchTouch(mapCanvas, "touchstart", 100);
        dispatchTouch(mapCanvas, "touchmove", 115);
        dispatchTouch(mapCanvas, "touchmove", 260);
        dispatchTouch(mapCanvas, "touchend", 260);
      });
      expect(sheet.style.transform).toBe("");
      expect(onClose).not.toHaveBeenCalled();
    });
  });

  describe("pwa-reload-guard & resettable lazy modal recovery", () => {
    afterEach(() => {
      __resetPwaReloadGuardForTests();
      sessionStorage.removeItem(CHUNK_RELOAD_STORAGE_KEY);
      Object.defineProperty(window.navigator, "onLine", {
        configurable: true,
        value: true,
      });
    });

    it("defers Service Worker autoUpdate reloads while uploads, drafts, or modals are active and flushes once idle", () => {
      __resetPwaReloadGuardForTests();
      const reloadSpy = vi.fn();

      // 1. Lock via active video upload / unsaved draft
      setSubmitSessionReloadLock(true);
      let modalOpen = true;
      const unregister = registerAutoReloadBusyCheck(() => modalOpen);

      expect(requestSafeSwUpdateReload(reloadSpy)).toBe(false);
      expect(hasPendingSwUpdateReload()).toBe(true);
      expect(reloadSpy).not.toHaveBeenCalled();

      // Upload finishes, but modal is still open -> stays deferred
      setSubmitSessionReloadLock(false);
      expect(reloadSpy).not.toHaveBeenCalled();
      expect(hasPendingSwUpdateReload()).toBe(true);

      // Modal closes -> flushes deferred SW reload immediately
      modalOpen = false;
      expect(flushPendingSwUpdateReload()).toBe(true);
      expect(reloadSpy).toHaveBeenCalledTimes(1);
      expect(hasPendingSwUpdateReload()).toBe(false);
      unregister();
    });

    it("blocks chunk-error window reloads while offline or mid-upload", () => {
      __resetPwaReloadGuardForTests();
      sessionStorage.removeItem(CHUNK_RELOAD_STORAGE_KEY);

      Object.defineProperty(window.navigator, "onLine", {
        configurable: true,
        value: false,
      });
      expect(canAttemptChunkErrorReload(100_000)).toBe(false);

      Object.defineProperty(window.navigator, "onLine", {
        configurable: true,
        value: true,
      });
      setSubmitSessionReloadLock(true);
      expect(canAttemptChunkErrorReload(100_000)).toBe(false);

      setSubmitSessionReloadLock(false);
      expect(canAttemptChunkErrorReload(100_000)).toBe(true);
      // Cooldown blocks immediate second reload within 15s
      expect(canAttemptChunkErrorReload(105_000)).toBe(false);
      expect(canAttemptChunkErrorReload(120_000)).toBe(true);
    });

    it("isolates offline lazy modal chunk failures inside ModalChunkErrorBoundary and recovers cleanly on Retry", async () => {
      __resetPwaReloadGuardForTests();
      const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      Object.defineProperty(window.navigator, "onLine", {
        configurable: true,
        value: false,
      });

      let shouldFail = true;
      let importCalls = 0;
      const FlakyLazyModal = lazyWithRetry(async () => {
        importCalls += 1;
        if (shouldFail) {
          throw new Error("Failed to fetch dynamically imported module: /assets/ASRSubmitModal.js");
        }
        return {
          default: () => <div data-testid="recovered-modal">SUBMIT READY</div>,
        };
      }, 1);

      const onDismiss = vi.fn();
      await act(async () => {
        reactRoot!.render(
          <div>
            <div data-testid="app-shell">APP ALIVE</div>
            <ModalChunkErrorBoundary theme="dark" title="Submit" onDismiss={onDismiss}>
              <React.Suspense fallback={<div>LOADING</div>}>
                <FlakyLazyModal />
              </React.Suspense>
            </ModalChunkErrorBoundary>
          </div>,
        );
      });

      // Surrounding app shell remains mounted (never crashes GlobalErrorBoundary)
      expect(mountEl.querySelector('[data-testid="app-shell"]')?.textContent).toBe("APP ALIVE");
      expect(document.body.textContent).toContain("Offline — Not Cached Yet");
      expect(importCalls).toBe(1);

      // Network returns -> tapping Retry re-invokes importer() instead of re-throwing cached React.lazy error
      shouldFail = false;
      Object.defineProperty(window.navigator, "onLine", {
        configurable: true,
        value: true,
      });
      const retryBtn = Array.from(document.body.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Retry"),
      );
      expect(retryBtn).toBeTruthy();

      await act(async () => {
        retryBtn!.click();
      });

      expect(importCalls).toBe(2);
      expect(mountEl.querySelector('[data-testid="recovered-modal"]')?.textContent).toBe(
        "SUBMIT READY",
      );
      consoleErrorSpy.mockRestore();
    });
  });

  describe("4-Zone Touch & Zoom Policy (useTouchZoomPolicy & VideoPinchZoomStage)", () => {
    it("blocks WebKit page-zoom gestures on locked chrome, lightboxes, and the active /challenges map route while keeping reading/stat views zoomable", () => {
      function ZoomPolicyHarness() {
        useTouchZoomPolicy();
        return (
          <div>
            <header data-testid="header" data-asr-no-page-zoom="true">
              <button data-testid="header-btn" type="button">
                APEX SKILL RUN
              </button>
            </header>
            <main data-testid="rankings-table">
              <span>RANK 1 · 88.50 RTG</span>
            </main>
            <div data-testid="sheet-list">
              <span>CHALLENGE ROW</span>
            </div>
          </div>
        );
      }

      act(() => {
        reactRoot!.render(<ZoomPolicyHarness />);
      });

      const headerBtn = mountEl.querySelector('[data-testid="header-btn"]')!;
      const rankingsTable = mountEl.querySelector('[data-testid="rankings-table"]')!;
      const sheetList = mountEl.querySelector('[data-testid="sheet-list"]')!;

      // Zone 1: Locked chrome prevents native page-zoom on any route
      const chromeGesture = new Event("gesturestart", { bubbles: true, cancelable: true });
      headerBtn.dispatchEvent(chromeGesture);
      expect(chromeGesture.defaultPrevented).toBe(true);
      expect(shouldPreventNativePageZoom(headerBtn, document)).toBe(true);

      // Zone 3: Reading / Rankings stat table allows native accessibility pinch-zoom
      const tableGesture = new Event("gesturestart", { bubbles: true, cancelable: true });
      rankingsTable.dispatchEvent(tableGesture);
      expect(tableGesture.defaultPrevented).toBe(false);
      expect(shouldPreventNativePageZoom(rankingsTable, document)).toBe(false);

      // Zone 2: Active `/challenges` map route blocks page-level visualViewport zoom even on sheet/overlay elements
      document.documentElement.setAttribute("data-map-route", "true");
      const mapRouteGesture = new Event("gesturechange", { bubbles: true, cancelable: true });
      sheetList.dispatchEvent(mapRouteGesture);
      expect(mapRouteGesture.defaultPrevented).toBe(true);

      // Opening an inspector reading modal (`data-modal-lock="true"`) over `/challenges` restores Zone 3 reading zoom inside modal bodies
      document.documentElement.setAttribute("data-modal-lock", "true");
      const inspectorBodyGesture = new Event("gesturestart", {
        bubbles: true,
        cancelable: true,
      });
      rankingsTable.dispatchEvent(inspectorBodyGesture);
      expect(inspectorBodyGesture.defaultPrevented).toBe(false);
    });

    it("preserves exact focal-point coordinates and clamps pan bounds in computeFocalPinchTransform & clampVideoZoomPan", () => {
      // Pinching 2.5x at (+80, -50) relative to a 400x300 stage keeps (+80, -50) stationary under fingers
      const zoomed = computeFocalPinchTransform({
        startTransform: { scale: 1, tx: 0, ty: 0 },
        startDistance: 100,
        currentDistance: 250,
        startMidOffsetX: 80,
        startMidOffsetY: -50,
        currentMidOffsetX: 80,
        currentMidOffsetY: -50,
        stageWidth: 400,
        stageHeight: 300,
      });
      expect(zoomed.scale).toBeCloseTo(2.5, 5);
      // Local point (80, -50) * 2.5 + tx === 80 => tx = 80 - 200 = -120 (within maxTx = (1.5 * 400)/2 = 300)
      expect(zoomed.tx).toBeCloseTo(-120, 5);
      // Local point (-50) * 2.5 + ty === -50 => ty = -50 - (-125) = +75 (within maxTy = (1.5 * 300)/2 = 225)
      expect(zoomed.ty).toBeCloseTo(75, 5);

      // Clamps scale to [1, 4] and pan to ±((scale - 1) * dim) / 2
      const clamped = clampVideoZoomPan(6, 999, -999, 400, 200);
      expect(clamped.scale).toBe(4);
      expect(clamped.tx).toBe(600);
      expect(clamped.ty).toBe(-300);

      expect(clampVideoZoomPan(1, 50, -30, 400, 200)).toEqual({
        scale: 1,
        tx: 0,
        ty: 0,
      });
    });

    it("supports sticky 2-finger touch pinch + 1-finger pan, trackpad pinch, 1-tap Nx reset pill, keyboard 0 reset, and clip-step resetKey in VideoPinchZoomStage", () => {
      function dispatchTouch(
        target: Element,
        type: "touchstart" | "touchmove" | "touchend",
        points: Array<{ clientX: number; clientY: number }>,
      ): Event {
        const ev = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(ev, "touches", {
          value: points.map((p, idx) => ({
            identifier: idx,
            clientX: p.clientX,
            clientY: p.clientY,
            target,
          })),
        });
        target.dispatchEvent(ev);
        return ev;
      }

      function VideoStageHarness({ clipKey }: { clipKey: string }) {
        return (
          <VideoPinchZoomStage resetKey={clipKey}>
            <video data-testid="proof-video" src={`https://cdn.example.com/${clipKey}.mp4`} />
          </VideoPinchZoomStage>
        );
      }

      act(() => {
        reactRoot!.render(<VideoStageHarness clipKey="send-1" />);
      });

      const stage = mountEl.querySelector('[data-video-zoom-stage="true"]') as HTMLDivElement;
      const content = mountEl.querySelector('[data-video-zoom-content="true"]') as HTMLDivElement;
      expect(stage).toBeTruthy();
      expect(content).toBeTruthy();

      vi.spyOn(stage, "getBoundingClientRect").mockReturnValue({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 400,
        bottom: 300,
        width: 400,
        height: 300,
        toJSON: () => ({}),
      });

      // Unzoomed at 1x: transform is empty and 1-finger touches pass straight through to native <video controls>
      expect(content.style.transform).toBe("");
      expect(mountEl.querySelector('[data-no-video-zoom="true"]')).toBeNull();
      const singleTapAt1x = dispatchTouch(stage, "touchstart", [{ clientX: 200, clientY: 150 }]);
      expect(singleTapAt1x.defaultPrevented).toBe(false);
      dispatchTouch(stage, "touchend", []);

      // 2-finger pinch from 100px spread -> 240px spread zooms to 2.4x and stays sticky after lifting fingers
      act(() => {
        const startEv = dispatchTouch(stage, "touchstart", [
          { clientX: 150, clientY: 150 },
          { clientX: 250, clientY: 150 },
        ]);
        expect(startEv.defaultPrevented).toBe(true);

        const moveEv = dispatchTouch(stage, "touchmove", [
          { clientX: 80, clientY: 150 },
          { clientX: 320, clientY: 150 },
        ]);
        expect(moveEv.defaultPrevented).toBe(true);

        dispatchTouch(stage, "touchend", []);
      });

      expect(content.style.transform).toContain("scale(2.4000)");
      const resetPill = mountEl.querySelector(
        '[data-no-video-zoom="true"]',
      ) as HTMLButtonElement | null;
      expect(resetPill).toBeTruthy();
      expect(resetPill?.textContent).toContain("2.4x");

      // 1-finger drag while zoomed (> 5px slop) pans the zoomed video frame smoothly
      act(() => {
        dispatchTouch(stage, "touchstart", [{ clientX: 200, clientY: 150 }]);
        const panMove = dispatchTouch(stage, "touchmove", [{ clientX: 245, clientY: 120 }]);
        expect(panMove.defaultPrevented).toBe(true);
        dispatchTouch(stage, "touchend", []);
      });
      expect(content.style.transform).toContain("translate3d(45.00px, -30.00px, 0)");

      // Stepping to the next clip (`resetKey` change) resets zoom immediately to 1x
      act(() => {
        reactRoot!.render(<VideoStageHarness clipKey="send-2" />);
      });
      expect(content.style.transform).toBe("");
      expect(mountEl.querySelector('[data-no-video-zoom="true"]')).toBeNull();

      // Trackpad ctrlKey wheel pinch zooms in, and 1-tap reset pill snaps back to 1x
      act(() => {
        const pinchWheel = new WheelEvent("wheel", {
          deltaY: -75,
          bubbles: true,
          cancelable: true,
        });
        Object.defineProperty(pinchWheel, "ctrlKey", { value: true });
        Object.defineProperty(pinchWheel, "clientX", { value: 200 });
        Object.defineProperty(pinchWheel, "clientY", { value: 150 });
        stage.dispatchEvent(pinchWheel);
        expect(pinchWheel.defaultPrevented).toBe(true);
      });
      const pillAfterWheel = mountEl.querySelector(
        '[data-no-video-zoom="true"]',
      ) as HTMLButtonElement;
      expect(pillAfterWheel).toBeTruthy();
      expect(pillAfterWheel.textContent).toContain("2.1x");

      vi.useFakeTimers();
      act(() => {
        pillAfterWheel.click();
        vi.advanceTimersByTime(200);
      });
      expect(content.style.transform).toBe("");
      expect(mountEl.querySelector('[data-no-video-zoom="true"]')).toBeNull();
    });
  });

  describe("SKILL-114 Stacked Portal Focus Containment & Root Error Recovery", () => {
    it("snaps focus escaping into an underlying [role='dialog'] back into the top modal while exempting [role='tooltip'] and surviving non-Element focusin targets", () => {
      function StackedDialogsHarness() {
        const lowerRef = useRef<HTMLDivElement>(null);
        const topRef = useRef<HTMLDivElement>(null);
        useModalBehavior(true, () => {}, lowerRef);
        useModalBehavior(true, () => {}, topRef, { kind: "lightbox" });

        return (
          <div>
            <div ref={lowerRef} role="dialog" tabIndex={-1}>
              <button data-testid="lower-btn" type="button">
                LOWER MODAL ACTION
              </button>
            </div>
            <div ref={topRef} role="dialog" tabIndex={-1}>
              <button data-testid="top-btn" type="button">
                TOP LIGHTBOX ACTION
              </button>
            </div>
            <div role="tooltip">
              <button data-testid="tooltip-btn" type="button">
                STAT POPOUT LINK
              </button>
            </div>
          </div>
        );
      }

      act(() => {
        reactRoot!.render(<StackedDialogsHarness />);
      });

      const lowerBtn = mountEl.querySelector('[data-testid="lower-btn"]') as HTMLButtonElement;
      const topBtn = mountEl.querySelector('[data-testid="top-btn"]') as HTMLButtonElement;
      const tooltipBtn = mountEl.querySelector('[data-testid="tooltip-btn"]') as HTMLButtonElement;

      // Focus escaping into underlying [role="dialog"] is pulled back to the top modal's first focusable
      act(() => {
        lowerBtn.focus();
        lowerBtn.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      });
      expect(document.activeElement).toBe(topBtn);

      // Portaled [role="tooltip"] (StatHintPopout) remains focus-exempt
      act(() => {
        tooltipBtn.focus();
        tooltipBtn.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      });
      expect(document.activeElement).toBe(tooltipBtn);

      // Non-Element focusin targets (e.g. document) never throw TypeError on .closest()
      expect(() => {
        document.dispatchEvent(new FocusEvent("focusin", { bubbles: false }));
      }).not.toThrow();
    });

    it("supports backdrop click-to-dismiss on ModalChunkErrorBoundary and in-place lazy Retry on GlobalErrorBoundary", async () => {
      __resetPwaReloadGuardForTests();
      const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      Object.defineProperty(window.navigator, "onLine", {
        configurable: true,
        value: false,
      });

      // 1. ModalChunkErrorBoundary backdrop dismiss
      const AlwaysFailLazy = lazyWithRetry(async () => {
        throw new Error("Failed to fetch dynamically imported module: /assets/Panel.js");
      }, 1);
      const onDismiss = vi.fn();

      await act(async () => {
        reactRoot!.render(
          <ModalChunkErrorBoundary theme="light" title="Search" onDismiss={onDismiss}>
            <React.Suspense fallback={<div>LOADING</div>}>
              <AlwaysFailLazy />
            </React.Suspense>
          </ModalChunkErrorBoundary>,
        );
      });

      const backdrop = document.body.querySelector('[role="alertdialog"]') as HTMLDivElement;
      expect(backdrop).toBeTruthy();
      expect(backdrop.className).toContain("bg-black/45");
      expect(backdrop.className).toContain("touch-none");
      act(() => {
        backdrop.click();
      });
      expect(onDismiss).toHaveBeenCalledTimes(1);
      await act(async () => {
        reactRoot!.render(null);
      });

      // 2. GlobalErrorBoundary in-place Retry evicts rejected lazy promise without hard reload
      let shouldFailRoot = true;
      let rootImportCalls = 0;
      const FlakyRootRoute = lazyWithRetry(async () => {
        rootImportCalls += 1;
        if (shouldFailRoot) {
          throw new Error("Failed to fetch dynamically imported module: /assets/HomeView.js");
        }
        return {
          default: () => <div data-testid="root-recovered">HOME READY</div>,
        };
      }, 1);

      await act(async () => {
        reactRoot!.render(
          <GlobalErrorBoundary theme="light">
            <React.Suspense fallback={<div>BOOTING</div>}>
              <FlakyRootRoute />
            </React.Suspense>
          </GlobalErrorBoundary>,
        );
      });

      expect(mountEl.textContent).toContain("VIEW FAILED TO LOAD");
      expect(rootImportCalls).toBe(1);

      shouldFailRoot = false;
      Object.defineProperty(window.navigator, "onLine", {
        configurable: true,
        value: true,
      });
      const retryBtn = Array.from(mountEl.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Retry"),
      );
      expect(retryBtn).toBeTruthy();

      await act(async () => {
        retryBtn!.click();
      });

      expect(rootImportCalls).toBe(2);
      expect(mountEl.querySelector('[data-testid="root-recovered"]')?.textContent).toBe(
        "HOME READY",
      );
      consoleErrorSpy.mockRestore();
    });
  });
});

