/* eslint-disable @typescript-eslint/no-explicit-any */

import React, { useState, useEffect, useMemo, useContext, useRef } from "react";
import {
  Compass,
  MapPin,
  Video,
  ShieldCheck,
  X,
  CornerUpLeft,
  CornerUpRight,
  ChevronRight,
} from "lucide-react";
import { ThemeContext } from "../../theme-context";
import { CONFIG, trackEvent, cn } from "../../lib/asr-utils";
import { useModalBehavior } from "../../hooks/useModalBehavior";
import { ASRStandardButton } from "./ASRStandardButton";

interface ASROnboardingProps {
  isOpen: boolean;
  onClose: () => void;
}

export const ASROnboarding = ({ isOpen, onClose }: ASROnboardingProps) => {
  const theme = useContext(ThemeContext);
  const [step, setStep] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);

  useModalBehavior(isOpen, onClose, containerRef);

  useEffect(() => {
    if (isOpen) {
      setStep(0);
      trackEvent("view_item", {
        item_name: "onboarding_modal",
        item_category: "modal",
      });
    }
  }, [isOpen]);

  const steps = useMemo(
    () => [
      {
        title: "HOW TO START",
        desc: "Open-source skill parkour. Challenges live outdoors on permanent urban geometry. No tape. No paint. Everybody owns the map. Anyone can start anytime.",
        icon: <Compass />,
      },
      {
        title: "1. Find a challenge",
        desc: (
          <>
            Use the ASR map to locate a challenge near you. Read the textures
            and interfaces. Join{" "}
            <a
              href={CONFIG.SKOOL_LINK}
              target="_blank"
              rel="noopener noreferrer"
              className="underline text-inherit hover:text-purple-500 transition-colors"
              onClick={() =>
                trackEvent("outbound_click", {
                  link_url: CONFIG.SKOOL_LINK,
                  link_type: "onboarding_skool",
                })
              }
            >
              Apex Skool
            </a>{" "}
            to access the global player network.
          </>
        ),
        icon: <MapPin />,
      },
      {
        title: "2. Film your send",
        desc: (
          <>
            Pass or fail. You versus the challenge. Complete it cleanly on raw,
            uncut video (4K, 24–60fps preferred) or it doesn&apos;t count. Check{" "}
            <a
              href={CONFIG.SKOOL_LINK}
              target="_blank"
              rel="noopener noreferrer"
              className="underline text-inherit hover:text-purple-500 transition-colors"
              onClick={() =>
                trackEvent("outbound_click", {
                  link_url: CONFIG.SKOOL_LINK,
                  link_type: "onboarding_skool",
                })
              }
            >
              Apex Skool
            </a>{" "}
            for official rules.
          </>
        ),
        icon: <Video />,
      },
      {
        title: "3. Get verified",
        desc: (
          <>
            Post your raw video proof in{" "}
            <a
              href={CONFIG.SKOOL_LINK}
              target="_blank"
              rel="noopener noreferrer"
              className="underline text-inherit hover:text-purple-500 transition-colors"
              onClick={() =>
                trackEvent("outbound_click", {
                  link_url: CONFIG.SKOOL_LINK,
                  link_type: "onboarding_skool",
                })
              }
            >
              Apex Skool
            </a>{" "}
            for community audit. Send 3+ unique challenges to earn your official
            global rank.
          </>
        ),
        icon: <ShieldCheck />,
        action: "JOIN",
      },
    ],
    [],
  );

  if (!isOpen) return null;

  const nextStep = () => {
    if (step < steps.length - 1) {
      setStep(step + 1);
      trackEvent("tutorial_next", { step: step + 1 });
    }
  };
  const prevStep = () => {
    if (step > 0) {
      setStep(step - 1);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="How to start Apex Skill Run"
      className={cn(
        "fixed inset-0 z-[200] flex items-center justify-center p-4 backdrop-blur-2xl transition-colors duration-300 asr-backdrop-in",
        theme === "dark" ? "bg-black/90" : "bg-white/90",
      )}
      onClick={onClose}
    >
      <div
        ref={containerRef}
        tabIndex={-1}
        className={cn(
          "w-full max-w-xl h-[560px] sm:h-[620px] flex flex-col justify-between rounded-[2.5rem] p-8 sm:p-12 border shadow-[0_20px_100px_rgba(0,0,0,0.4)] relative overflow-hidden mt-[var(--safe-top)] outline-none asr-dialog-in",
          theme === "dark"
            ? "bg-zinc-950/95 border-white/10 text-zinc-100"
            : "bg-white border-zinc-200 text-zinc-900",
        )}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="absolute top-0 left-0 w-80 h-80 bg-purple-500/10 blur-[100px] pointer-events-none -translate-x-1/2 -translate-y-1/2" />

        <button
          type="button"
          onClick={step > 0 ? prevStep : onClose}
          className={cn(
            "absolute top-6 left-6 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full transition-all z-20 outline-none focus-visible:ring-2 focus-visible:ring-purple-500 active:scale-95",
            theme === "dark"
              ? "hover:bg-white/10 text-zinc-400 hover:text-white"
              : "hover:bg-black/10 text-zinc-500 hover:text-black",
          )}
          title={step > 0 ? "Go Back" : "Close"}
          aria-label={step > 0 ? "Go Back" : "Close"}
        >
          <CornerUpLeft className="w-5 h-5" strokeWidth={2.5} />
        </button>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close onboarding"
          className={cn(
            "absolute top-6 right-6 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full transition-all z-20 outline-none focus-visible:ring-2 focus-visible:ring-purple-500 active:scale-95",
            theme === "dark"
              ? "hover:bg-white/10 text-zinc-400 hover:text-white"
              : "hover:bg-black/10 text-zinc-500 hover:text-black",
          )}
        >
          <X className="w-5 h-5" strokeWidth={2.5} />
        </button>

        <div className="flex flex-col items-start text-left relative z-10 pt-10 sm:pt-4 w-full h-full flex-1 justify-between gap-4 sm:gap-6">
          <div
            key={step}
            className={cn(
              "self-center w-20 h-20 sm:w-24 sm:h-24 rounded-[1.8rem] flex items-center justify-center shrink-0 shadow-lg relative overflow-hidden mt-2",
              theme === "dark" ? "bg-purple-500/20" : "bg-purple-500/10",
            )}
          >
            {React.cloneElement(steps[step].icon as React.ReactElement<any>, {
              className: "relative z-10 w-10 h-10 sm:w-12 sm:h-12 text-purple-500",
              strokeWidth: 2.5,
            })}
          </div>

          <div className="space-y-3 sm:space-y-4 w-full flex-1 flex flex-col justify-center">
            <h2 className="font-display text-2xl sm:text-3xl font-black uppercase tracking-tighter italic leading-none w-full text-center sm:text-left">
              {steps[step].title}
            </h2>
            <div className="text-base sm:text-lg font-medium opacity-85 leading-relaxed text-inherit whitespace-normal break-words w-full text-center sm:text-left">
              {steps[step].desc}
            </div>
          </div>

          <div className="flex gap-2.5 py-2 justify-start w-full">
            {steps.map((s, i) => (
              <div
                key={s.title}
                className={cn(
                  "h-2 rounded-full transition-all duration-300",
                  i === step
                    ? "w-14 bg-purple-500"
                    : "w-4 bg-current opacity-20",
                )}
              />
            ))}
          </div>

          <div className="w-full flex flex-col items-center gap-3">
            <div className="flex gap-4 w-full">
              {steps[step].action ? (
                <ASRStandardButton
                  href={CONFIG.SKOOL_LINK}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() =>
                    trackEvent("outbound_click", {
                      link_url: CONFIG.SKOOL_LINK,
                      link_type: "onboarding_action",
                    })
                  }
                  theme={theme as "light" | "dark"}
                  className="flex-1"
                  variant="solid"
                >
                  {steps[step].action}{" "}
                  <CornerUpRight className="w-5 h-5 flex-shrink-0" strokeWidth={2.5} />
                </ASRStandardButton>
              ) : (
                <ASRStandardButton
                  onClick={nextStep}
                  theme={theme as "light" | "dark"}
                  className="flex-1"
                  variant="solid"
                >
                  Next <ChevronRight className="w-5 h-5 flex-shrink-0" strokeWidth={2.5} />
                </ASRStandardButton>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                trackEvent("tutorial_skip", { step });
                onClose();
              }}
              className="text-[10px] font-black uppercase tracking-[0.3em] opacity-40 hover:opacity-100 transition-all p-2 outline-none focus-visible:ring-2 focus-visible:ring-purple-500 rounded-md active:scale-95"
            >
              Skip
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
