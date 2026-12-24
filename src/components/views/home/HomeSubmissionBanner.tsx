import React, { useMemo, useState } from "react";
import { CheckCircle2, ChevronRight, Clock, X, XCircle } from "lucide-react";
import { useAppStore } from "../../../store/useAppStore";
import { useLocalReceiptsSummary } from "../../../hooks/useLocalReceiptsSummary";
import { cn } from "../../../lib/asr-utils";

const DISMISSED_SIGNATURE_KEY = "asr_home_receipt_banner_dismissed_v1";

function loadDismissedSignature(): string {
  if (typeof window === "undefined") return "";
  try {
    return window.sessionStorage.getItem(DISMISSED_SIGNATURE_KEY) || "";
  } catch {
    return "";
  }
}

export const HomeSubmissionBanner = React.memo(
  ({ theme }: { theme: "light" | "dark" }) => {
    const isDark = theme === "dark";
    const openSubmitModal = useAppStore((s) => s.openSubmitModal);
    const { receipts, summary, indicatorTone } = useLocalReceiptsSummary();
    const [dismissedSig, setDismissedSig] = useState<string>(loadDismissedSignature);

    // Re-appears automatically if any receipt changes state (e.g. Pending -> Approved)
    const signature = useMemo(() => {
      if (summary.total === 0) return "";
      const latestId = receipts[0]?.sendId || "";
      return `${latestId}:${summary.pending}:${summary.approved}:${summary.rejected}`;
    }, [receipts, summary]);

    if (summary.total === 0 || !indicatorTone || dismissedSig === signature) {
      return null;
    }

    const latestApproved =
      summary.latestApprovedName || summary.latestDisplayName || receipts[0]?.challengeName || "Submission";
    const latestPending =
      summary.latestPendingName || summary.latestDisplayName || receipts[0]?.challengeName || "Submission";

    const headline =
      summary.rejected > 0
        ? summary.rejected === 1
          ? "1 submission needs attention"
          : `${summary.rejected} submissions need attention`
        : summary.approved > 0 && summary.pending === 0
          ? summary.approved === 1
            ? `${latestApproved} approved`
            : `${summary.approved} sends approved`
          : summary.pending === 1
            ? `${latestPending} pending approval`
            : `${summary.pending} submissions pending approval`;

    const subline =
      summary.rejected > 0
        ? "Tap to read the reviewer note and re-submit."
        : summary.approved > 0 && summary.pending === 0
          ? "Live on the leaderboard. Tap to see your submissions."
          : summary.approved > 0
            ? `${summary.approved} approved · ${summary.pending} pending review`
            : "Most clips are verified within 24–48 hours.";

    const Icon =
      indicatorTone === "rose"
        ? XCircle
        : indicatorTone === "emerald"
          ? CheckCircle2
          : Clock;

    const iconToneClass =
      indicatorTone === "rose"
        ? isDark
          ? "bg-rose-500/15 text-rose-400 border-rose-500/25"
          : "bg-rose-50 text-rose-600 border-rose-200"
        : indicatorTone === "emerald"
          ? isDark
            ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/25"
            : "bg-emerald-50 text-emerald-600 border-emerald-200"
          : isDark
            ? "bg-amber-500/15 text-amber-400 border-amber-500/25"
            : "bg-amber-50 text-amber-700 border-amber-200";

    const handleDismiss = () => {
      setDismissedSig(signature);
      try {
        window.sessionStorage.setItem(DISMISSED_SIGNATURE_KEY, signature);
      } catch {
        // ignore storage errors
      }
    };

    return (
      <div className="w-full max-w-4xl mx-auto px-2">
        <div
          className={cn(
            "relative flex items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 transition-colors",
            isDark
              ? "bg-[#09090b] border-white/[0.08] hover:border-white/[0.15]"
              : "bg-white border-black/[0.08] hover:border-black/[0.15]",
          )}
        >
          <button
            type="button"
            onClick={() => openSubmitModal({ showReceipts: true })}
            className="flex-1 min-w-0 min-h-[44px] flex items-center gap-3 text-left cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-xl"
          >
            <div
              className={cn(
                "w-9 h-9 rounded-xl border flex items-center justify-center shrink-0",
                iconToneClass,
              )}
            >
              <Icon size={17} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="font-display text-xs sm:text-sm font-black uppercase tracking-tight leading-snug break-words">
                  {headline}
                </span>
              </div>
              <p
                className={cn(
                  "text-[11px] sm:text-xs truncate",
                  isDark ? "text-zinc-400" : "text-zinc-600",
                )}
              >
                {subline}
              </p>
            </div>
            <ChevronRight
              size={16}
              className={cn(
                "shrink-0",
                isDark ? "text-zinc-500" : "text-zinc-400",
              )}
            />
          </button>

          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dismiss submission status banner"
            className={cn(
              "w-11 h-11 -mr-1.5 rounded-xl flex items-center justify-center shrink-0 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
              isDark
                ? "text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.05]"
                : "text-zinc-400 hover:text-zinc-800 hover:bg-black/[0.05]",
            )}
          >
            <X size={15} />
          </button>
        </div>
      </div>
    );
  },
);
