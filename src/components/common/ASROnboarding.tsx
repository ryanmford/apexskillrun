import React, { useState, useEffect, useMemo, useContext, useRef } from "react";
import { useNavigate } from "react-router-dom";
import {
  Compass,
  MapPin,
  Video,
  ShieldCheck,
  ChevronLeft,
  ChevronRight,
  Plus,
} from "lucide-react";
import { ThemeContext } from "../../theme-context";
import { appendStoredUtms, CONFIG, trackEvent, cn } from "../../lib/asr-utils";
import { useAppStore } from "../../store/useAppStore";
import { ASRModalShell } from "./ASRModalShell";

interface ASROnboardingProps {
  isOpen: boolean;
  onClose: () => void;
}

export const ASROnboarding = ({ isOpen, onClose }: ASROnboardingProps) => {
  const theme = useContext(ThemeContext);
  const navigate = useNavigate();
  const openSubmitModal = useAppStore((s) => s.openSubmitModal);
  const [step, setStep] = useState(0);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (isOpen) {
      setStep(0);
      trackEvent("view_item", {
        item_name: "onboarding_modal",
        item_category: "modal",
      });
    }
  }, [isOpen]);

  const skoolHref = appendStoredUtms(CONFIG.SKOOL_LINK);

  const steps = useMemo(
    () => [
      {
        tabLabel: "Overview",
        title: "HOW TO START",
        desc: "Open-source skill parkour. Challenges live outdoors on permanent urban geometry. No tape. No paint. Everybody owns the map. Anyone can start anytime.",
        Icon: Compass,
      },
      {
        tabLabel: "1. Map",
        title: "1. Find or set",
        desc: "Open the ASR map to locate a challenge near you. Read the textures and interfaces. Empty map in your city? Set the 1st permanent outdoor challenge.",
        Icon: MapPin,
      },
      {
        tabLabel: "2. Film",
        title: "2. Film & score",
        desc: "Pass or fail. Complete the challenge cleanly on raw, uncut video (4K, 24–60fps preferred) or it doesn't count. Every challenge is LVL 1–100. Your Rating averages your Top 10 hardest sends—easier sends never lower your score.",
        Icon: Video,
      },
      {
        tabLabel: "3. Submit",
        title: "3. Submit & rank",
        desc: (
          <>
            Tap <strong className="font-black">+ Submit</strong> anywhere in the
            app. Upload your clip or paste a video link. Send 10+ unique
            challenges to earn an official global rank. Community verification
            and discussion live in{" "}
            <a
              href={skoolHref}
              target="_blank"
              rel="noopener noreferrer"
              className="underline text-inherit hover:text-blue-500 transition-colors"
              onClick={() =>
                trackEvent("outbound_click", {
                  link_url: skoolHref,
                  link_type: "onboarding_skool",
                })
              }
            >
              Apex Skool
            </a>
            .
          </>
        ),
        Icon: ShieldCheck,
        isFinalStep: true,
      },
    ],
    [skoolHref],
  );

  const isDark = theme === "dark";
  const current = steps[step];

  const goToStep = (next: number) => {
    const clamped = Math.max(0, Math.min(steps.length - 1, next));
    setStep(clamped);
    trackEvent("tutorial_next", { step: clamped });
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    let nextIdx = -1;
    if (e.key === "ArrowRight") {
      nextIdx = (step + 1) % steps.length;
    } else if (e.key === "ArrowLeft") {
      nextIdx = (step - 1 + steps.length) % steps.length;
    } else if (e.key === "Home") {
      nextIdx = 0;
    } else if (e.key === "End") {
      nextIdx = steps.length - 1;
    }
    if (nextIdx !== -1) {
      e.preventDefault();
      goToStep(nextIdx);
      tabRefs.current[nextIdx]?.focus();
    }
  };

  return (
    <ASRModalShell
      isOpen={isOpen}
      onClose={onClose}
      title="Apex Skill Run"
      subtitle={`Step ${step + 1} of ${steps.length}`}
      theme={theme}
      maxWidthClass="max-w-md"
    >
      <div className="p-4 sm:p-5 flex flex-col gap-5">
        {/* Clickable 44px roving-tabindex step indicators */}
        <div
          role="tablist"
          aria-label="Onboarding steps"
          onKeyDown={handleTabKeyDown}
          className={cn(
            "grid grid-cols-4 gap-1 p-1 rounded-xl border",
            isDark
              ? "bg-white/[0.02] border-white/[0.08]"
              : "bg-black/[0.02] border-black/[0.08]",
          )}
        >
          {steps.map((s, i) => {
            const active = i === step;
            return (
              <button
                key={s.tabLabel}
                ref={(el) => {
                  tabRefs.current[i] = el;
                }}
                type="button"
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                onClick={() => goToStep(i)}
                className={cn(
                  "min-h-[44px] rounded-lg px-1 text-[9.5px] sm:text-[10px] font-black uppercase tracking-wide sm:tracking-wider whitespace-nowrap transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                  active
                    ? isDark
                      ? "bg-white text-black"
                      : "bg-zinc-900 text-white"
                    : isDark
                      ? "text-zinc-400 hover:text-white"
                      : "text-zinc-500 hover:text-zinc-900",
                )}
              >
                {s.tabLabel}
              </button>
            );
          })}
        </div>

        {/* Step Body */}
        <div
          role="tabpanel"
          className={cn(
            "rounded-2xl border p-5 sm:p-6 flex flex-col gap-4 min-h-[240px] justify-center",
            isDark
              ? "bg-white/[0.02] border-white/[0.08]"
              : "bg-black/[0.015] border-black/[0.08]",
          )}
        >
          <div
            className={cn(
              "w-12 h-12 rounded-xl flex items-center justify-center shrink-0 border",
              isDark
                ? "bg-blue-500/15 border-blue-500/25 text-blue-400"
                : "bg-blue-500/10 border-blue-500/20 text-blue-600",
            )}
          >
            <current.Icon className="w-6 h-6" strokeWidth={2} />
          </div>

          <div className="space-y-2">
            <h3 className="font-display text-xl sm:text-2xl font-black uppercase tracking-tight leading-none">
              {current.title}
            </h3>
            <p
              className={cn(
                "text-sm sm:text-[15px] leading-relaxed",
                isDark ? "text-zinc-300" : "text-zinc-700",
              )}
            >
              {current.desc}
            </p>
          </div>
        </div>

        {/* Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {step > 0 && (
            <button
              type="button"
              onClick={() => goToStep(step - 1)}
              className={cn(
                "min-h-[44px] px-3.5 rounded-xl border font-mono text-[11px] font-black uppercase tracking-wider inline-flex items-center justify-center gap-1 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 active:scale-[0.98]",
                isDark
                  ? "border-white/[0.1] bg-white/[0.03] text-zinc-200 hover:bg-white/[0.08]"
                  : "border-black/[0.1] bg-black/[0.03] text-zinc-800 hover:bg-black/[0.07]",
              )}
            >
              <ChevronLeft size={15} />
              Back
            </button>
          )}

          {current.isFinalStep ? (
            <>
              <button
                type="button"
                onClick={() => {
                  trackEvent("select_content", {
                    content_type: "onboarding_explore_map_cta",
                  });
                  onClose();
                  navigate("/challenges");
                }}
                className={cn(
                  "flex-1 min-h-[44px] px-3.5 rounded-xl border font-mono text-xs font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-transform active:scale-[0.98] cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap",
                  isDark
                    ? "border-white/[0.14] bg-white/[0.05] text-white hover:bg-white/[0.1]"
                    : "border-black/[0.14] bg-zinc-900 text-white hover:bg-zinc-800",
                )}
              >
                <MapPin size={14} strokeWidth={2.5} />
                <span>EXPLORE MAP</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  trackEvent("select_content", {
                    content_type: "onboarding_submit_cta",
                  });
                  onClose();
                  openSubmitModal({ mode: "send" });
                }}
                className={cn(
                  "flex-1 min-h-[44px] px-3.5 rounded-xl font-mono text-xs font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-transform active:scale-[0.98] cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 bg-blue-600 hover:bg-blue-500 text-white whitespace-nowrap",
                )}
              >
                <Plus size={15} strokeWidth={2.5} />
                <span>SUBMIT</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => goToStep(step + 1)}
              className={cn(
                "flex-1 min-h-[44px] px-4 rounded-xl font-mono text-xs font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-transform active:scale-[0.98] cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                isDark
                  ? "bg-white text-black hover:bg-zinc-200"
                  : "bg-zinc-900 text-white hover:bg-zinc-800",
              )}
            >
              <span>Next</span>
              <ChevronRight size={15} />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            trackEvent("tutorial_skip", { step });
            onClose();
          }}
          className={cn(
            "self-center min-h-[44px] px-4 text-[10px] font-black uppercase tracking-[0.25em] transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-lg",
            isDark
              ? "text-zinc-500 hover:text-zinc-200"
              : "text-zinc-500 hover:text-zinc-900",
          )}
        >
          Skip
        </button>
      </div>
    </ASRModalShell>
  );
};
