import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App.tsx";
import {
  primeInitialEntityDetailFetch,
  primeInitialSnapshotFetch,
} from "./hooks/useASRData.ts";
import {
  preloadRouteChunk,
  resolveInitialEntityTarget,
  resolveInitialRouteKeys,
} from "./lib/route-preload.ts";
import {
  canAttemptChunkErrorReload,
  flushPendingSwUpdateReload,
  requestSafeSwUpdateReload,
} from "./lib/pwa-reload-guard.ts";
import "./index.css";
import { registerSW } from 'virtual:pwa-register';

// Tag iOS standalone Home Screen PWAs before first paint to clear the OS top-edge blur zone
if (typeof window !== "undefined") {
  try {
    const isIOS =
      /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const isStandalone =
      (navigator as Navigator & { standalone?: boolean }).standalone === true ||
      window.matchMedia?.("(display-mode: standalone)").matches;
    if (isIOS && isStandalone) {
      document.documentElement.dataset.iosPwa = "true";
    }
  } catch {
    // ignore environment access errors
  }
}

// Register Service Worker for PWA (deferring auto-reload while uploads, forms, or modals are active)
if ("serviceWorker" in navigator) {
  try {
    if (import.meta.env.PROD) {
      registerSW({
        immediate: true,
        onNeedReload() {
          requestSafeSwUpdateReload();
        },
      });
    } else {
      navigator.serviceWorker
        .getRegistrations()
        .then((registrations) => {
          for (const registration of registrations) {
            registration.unregister().catch(() => {});
          }
        })
        .catch(() => {});
    }
  } catch {
    // ignore SW registration failures
  }
}

// Recover automatically from Vite preload errors (stale chunks after deploy) without reloading offline or mid-upload
if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    flushPendingSwUpdateReload();
  });

  window.addEventListener("vite:preloadError", (event) => {
    try {
      if (!navigator.onLine) {
        event.preventDefault();
        return;
      }
      if (canAttemptChunkErrorReload()) {
        event.preventDefault();
        window.location.reload();
      }
    } catch {
      // ignore storage errors
    }
  });

  // Un-waterfall initial lazy route chunks + snapshot + deep-link entity detail JSON before React mounts
  try {
    for (const key of resolveInitialRouteKeys(
      window.location.pathname,
      import.meta.env.BASE_URL,
    )) {
      preloadRouteChunk(key, { force: true });
    }
    primeInitialSnapshotFetch();
    primeInitialEntityDetailFetch(
      resolveInitialEntityTarget(window.location.pathname, import.meta.env.BASE_URL),
    );
  } catch {
    // non-fatal pre-mount optimization
  }
}

const rootEl = document.getElementById("root")!;
rootEl.removeAttribute("data-asr-boot-fallback");
createRoot(rootEl).render(
  <StrictMode>
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
if (typeof window !== "undefined") {
  const win = window as Window & { __asrMarkMounted?: () => void };
  win.__asrMarkMounted?.();
}

