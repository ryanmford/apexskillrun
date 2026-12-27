import { useEffect, useState } from "react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

export function detectIOSBrowserState(
  rawUserAgent: string,
  isStandalone = false,
  platform?: string,
  maxTouchPoints?: number,
): { isIOS: boolean; isIOSNonSafari: boolean } {
  const ua = (rawUserAgent || "").toLowerCase();
  const resolvedPlatform =
    platform ?? (typeof navigator !== "undefined" ? navigator.platform : "");
  const resolvedTouchPoints =
    typeof maxTouchPoints === "number"
      ? maxTouchPoints
      : typeof navigator !== "undefined"
        ? Number(navigator.maxTouchPoints || 0)
        : 0;
  const isIPadDesktopMode =
    resolvedPlatform === "MacIntel" && resolvedTouchPoints > 1;
  const isIOS = /iphone|ipad|ipod/.test(ua) || isIPadDesktopMode;
  if (!isIOS || isStandalone) {
    return { isIOS, isIOSNonSafari: false };
  }
  const isEmbeddedOrAltBrowser =
    /crios|fxios|edgios|opios|fban|fbav|instagram|line\/|twitter|micromessenger|tiktok|skool|gsa\/|duckduckgo|wv\)/.test(
      ua,
    ) || !/safari/.test(ua);
  return { isIOS, isIOSNonSafari: isEmbeddedOrAltBrowser };
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [isIOSNonSafari, setIsIOSNonSafari] = useState(false);

  useEffect(() => {
    const standaloneMql =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(display-mode: standalone)")
        : null;
    const iosStandalone =
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    if (iosStandalone && typeof document !== "undefined") {
      document.documentElement.dataset.iosPwa = "true";
    }
    const isStandalone = Boolean(standaloneMql?.matches) || iosStandalone;
    setIsInstalled(isStandalone);

    const detected = detectIOSBrowserState(
      window.navigator.userAgent,
      isStandalone,
      window.navigator.platform,
      window.navigator.maxTouchPoints,
    );
    setIsIOS(detected.isIOS);
    setIsIOSNonSafari(detected.isIOSNonSafari);

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    const handleDisplayModeChange = (e: MediaQueryListEvent) => {
      if (e.matches) {
        setIsInstalled(true);
        setDeferredPrompt(null);
      }
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);
    if (standaloneMql) {
      if (typeof standaloneMql.addEventListener === "function") {
        standaloneMql.addEventListener("change", handleDisplayModeChange);
      } else if (typeof standaloneMql.addListener === "function") {
        standaloneMql.addListener(handleDisplayModeChange);
      }
    }
    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      window.removeEventListener("appinstalled", handleAppInstalled);
      if (standaloneMql) {
        if (typeof standaloneMql.removeEventListener === "function") {
          standaloneMql.removeEventListener("change", handleDisplayModeChange);
        } else if (typeof standaloneMql.removeListener === "function") {
          standaloneMql.removeListener(handleDisplayModeChange);
        }
      }
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === "accepted") {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    isIOSNonSafari,
    install,
  };
}
