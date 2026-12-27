import React, { useState } from "react";
import { Compass, Download, Share, PlusSquare } from "lucide-react";
import { cn } from "../../lib/core-utils";
import { usePWAInstall } from "../../hooks/usePWAInstall";
import { ASRModalShell } from "./ASRModalShell";

interface PWAInstallButtonProps {
  theme: "light" | "dark";
  surfaceTheme?: "light" | "dark";
  overDarkHero?: boolean;
  overLightHero?: boolean;
  compact?: boolean;
}

export const PWAInstallButton = React.memo(
  ({
    theme,
    surfaceTheme,
    overDarkHero = false,
    overLightHero = false,
    compact = false,
  }: PWAInstallButtonProps) => {
    const btnTheme = surfaceTheme || theme;
    const { isInstallable, isInstalled, isIOS, isIOSNonSafari, install } = usePWAInstall();
    const [showIOSGuide, setShowIOSGuide] = useState(false);

    if (isInstalled || (!isInstallable && !isIOS)) return null;

    const handleClick = async () => {
      if (isInstallable) {
        await install();
      } else if (isIOS) {
        setShowIOSGuide(true);
      }
    };

    const modalNode = showIOSGuide ? (
      <ASRModalShell
        isOpen={showIOSGuide}
        onClose={() => setShowIOSGuide(false)}
        title="Install Apex Skill Run"
        subtitle="Add Apex Skill Run to your iPhone or iPad Home Screen"
        theme={theme}
        maxWidthClass="max-w-sm"
      >
        <div className="p-6 space-y-5 text-sm">
          <p className={theme === "dark" ? "text-zinc-300" : "text-zinc-600"}>
            Install Apex Skill Run for full-screen challenge maps, instant cold loads, and offline leaderboard access.
          </p>
          {isIOSNonSafari && (
            <div
              className={cn(
                "rounded-xl border p-3 flex items-start gap-2.5 text-xs leading-relaxed",
                theme === "dark"
                  ? "bg-blue-500/12 border-blue-500/35 text-blue-200"
                  : "bg-blue-50 border-blue-500/30 text-blue-900",
              )}
            >
              <Compass size={16} className="text-blue-500 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold uppercase tracking-wider text-[11px]">
                  Open in Safari first
                </div>
                <p className="mt-0.5 opacity-90">
                  Opening from Skool or another app? Tap the Safari compass or{" "}
                  <strong>•••</strong> menu to open in Safari—iOS only installs Home Screen apps from Safari.
                </p>
              </div>
            </div>
          )}
          <ol className="space-y-4">
            <li className="flex items-start gap-3">
              <span className="w-7 h-7 rounded-lg bg-blue-500/15 text-blue-500 flex items-center justify-center shrink-0 mt-0.5">
                <Share size={15} />
              </span>
              <div>
                <div className="font-bold">1. Tap Share in Safari</div>
                <p className={cn("text-xs mt-0.5", theme === "dark" ? "text-zinc-400" : "text-zinc-500")}>
                  Open the Safari share sheet at the bottom of your screen.
                </p>
              </div>
            </li>
            <li className="flex items-start gap-3">
              <span className="w-7 h-7 rounded-lg bg-blue-500/15 text-blue-500 flex items-center justify-center shrink-0 mt-0.5">
                <PlusSquare size={15} />
              </span>
              <div>
                <div className="font-bold">2. Select &ldquo;Add to Home Screen&rdquo;</div>
                <p className={cn("text-xs mt-0.5", theme === "dark" ? "text-zinc-400" : "text-zinc-500")}>
                  Scroll down the share sheet and tap Add to Home Screen, then confirm Add.
                </p>
              </div>
            </li>
          </ol>
        </div>
      </ASRModalShell>
    ) : null;

    return (
      <>
        <button
          type="button"
          onClick={handleClick}
          aria-label="Install Apex Skill Run app"
          title="Install Apex Skill Run"
          className={cn(
            "min-h-[44px] flex items-center justify-center gap-1.5 rounded-xl border text-[11px] font-black uppercase tracking-wider transition-[background-color,border-color,color,transform] duration-150 transform-gpu backface-hidden active:scale-95 outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer whitespace-nowrap shrink-0",
            compact ? "w-11 h-11 px-0" : "min-w-[44px] px-3.5",
            overDarkHero
              ? cn(
                  "bg-black/40 border-white/20 text-white hover:bg-black/60",
                  !compact && "hover:border-blue-400/70",
                )
              : overLightHero
                ? cn(
                    "bg-white/75 border-black/[0.12] text-zinc-800 hover:bg-white/95 hover:text-zinc-950 shadow-none",
                    !compact && "hover:border-blue-500/40",
                  )
                : btnTheme === "dark"
                  ? compact
                    ? "bg-zinc-900/85 border-white/[0.12] text-zinc-300 hover:bg-zinc-800 hover:text-white"
                    : "bg-zinc-900/85 border-white/[0.12] text-zinc-200 hover:bg-zinc-800 hover:border-blue-400/40 hover:text-white"
                  : compact
                    ? "bg-white border-black/[0.12] text-zinc-700 hover:bg-zinc-50 hover:text-zinc-950 shadow-xs"
                    : "bg-white border-black/[0.12] text-zinc-700 hover:bg-zinc-50 hover:border-blue-500/40 hover:text-zinc-950 shadow-xs",
          )}
        >
          <Download
            size={16}
            strokeWidth={compact ? 2 : 2.5}
            className={cn(
              "shrink-0",
              !compact &&
                (btnTheme === "dark" ? "text-blue-400" : "text-blue-600"),
            )}
          />
          {!compact && <span className="hidden lg:inline">Install</span>}
        </button>

        {modalNode}
      </>
    );
  },
);
