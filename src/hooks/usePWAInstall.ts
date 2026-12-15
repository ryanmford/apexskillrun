import { useEffect, useState } from "react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

export function detectIOSBrowserState(
  rawUserAgent: string,
  isStandalone = false,
): { isIOS: boolean; isIOSNonSafari: boolean } {
  const ua = (rawUserAgent || "").toLowerCase();
  const isIOS = /iphone|ipad|ipod/.test(ua);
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
    const isStandalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const detected = detectIOSBrowserState(window.navigator.userAgent, isStandalone);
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

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      window.removeEventListener("appinstalled", handleAppInstalled);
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
