import { createPortal } from "react-dom";
import { AlertCircle, CheckCircle2, Loader2, Maximize2, Upload } from "lucide-react";
import { cn } from "../../../lib/asr-utils";

export type MinimizedPillStatus =
  | "uploading"
  | "finalizing"
  | "submitting"
  | "submitted"
  | "error";

interface MinimizedUploadPillProps {
  visible: boolean;
  status: MinimizedPillStatus;
  progress: number;
  autoSubmitQueued: boolean;
  challengeLabel?: string;
  theme: "light" | "dark";
  onRestore: () => void;
}

export function MinimizedUploadPill({
  visible,
  status,
  progress,
  autoSubmitQueued,
  challengeLabel,
  theme,
  onRestore,
}: MinimizedUploadPillProps) {
  if (!visible || typeof document === "undefined") return null;

  const isDark = theme === "dark";
  const clampedPct = Math.max(0, Math.min(100, Math.round(progress)));

  const statusText = (() => {
    if (status === "error") return "Upload Paused · Tap to Retry";
    if (status === "submitted") return "Submitted · View Receipt";
    if (status === "submitting") return "Submitting Send...";
    if (status === "finalizing") {
      return autoSubmitQueued ? "Finishing · Auto-Submit" : "Finishing Video...";
    }
    return autoSubmitQueued
      ? `Uploading ${clampedPct}% · Auto-Submit`
      : `Uploading ${clampedPct}%`;
  })();

  const pillNode = (
    <div
      className={cn(
        "fixed right-3 sm:right-5 z-[190] pointer-events-auto",
        "bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] sm:bottom-5",
      )}
    >
      <button
        type="button"
        onClick={onRestore}
        aria-label={`${statusText}. Tap to reopen submission modal.`}
        className={cn(
          "group relative overflow-hidden min-h-[48px] max-w-[calc(100vw-1.5rem)] rounded-2xl border px-3.5 py-2 shadow-2xl flex items-center gap-2.5 text-left transition-transform active:scale-[0.98] cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
          status === "error"
            ? isDark
              ? "bg-[#12090c] border-rose-500/45 text-rose-100"
              : "bg-rose-50 border-rose-500/40 text-rose-950"
            : status === "submitted"
              ? isDark
                ? "bg-[#07130e] border-emerald-500/45 text-emerald-100"
                : "bg-emerald-50 border-emerald-500/40 text-emerald-950"
              : isDark
                ? "bg-[#080b12] border-blue-500/40 text-zinc-100"
                : "bg-white border-blue-500/35 text-zinc-900",
        )}
      >
        {/* Bottom progress rail while uploading/finalizing */}
        {(status === "uploading" || status === "finalizing") && (
          <div
            aria-hidden="true"
            className={cn(
              "absolute inset-x-0 bottom-0 h-1",
              isDark ? "bg-white/[0.08]" : "bg-black/[0.06]",
            )}
          >
            <div
              className="h-full bg-blue-500 transition-[width] duration-200"
              style={{ width: `${Math.max(4, clampedPct)}%` }}
            />
          </div>
        )}

        <div
          className={cn(
            "w-8 h-8 rounded-xl flex items-center justify-center shrink-0",
            status === "error"
              ? "bg-rose-500/15 text-rose-500"
              : status === "submitted"
                ? "bg-emerald-500/15 text-emerald-500"
                : "bg-blue-500/15 text-blue-500",
          )}
        >
          {status === "error" ? (
            <AlertCircle size={16} />
          ) : status === "submitted" ? (
            <CheckCircle2 size={16} />
          ) : status === "submitting" || status === "finalizing" ? (
            <Loader2 size={16} className="animate-spin" />
          ) : (
            <Upload size={15} />
          )}
        </div>

        <div className="min-w-0 pr-1">
          <div className="font-mono text-xs font-black uppercase tracking-wider tabular-nums truncate">
            {statusText}
          </div>
          {challengeLabel ? (
            <div
              className={cn(
                "text-[11px] font-semibold truncate",
                isDark ? "text-zinc-400" : "text-zinc-500",
              )}
            >
              {challengeLabel}
            </div>
          ) : null}
        </div>

        <Maximize2
          size={14}
          className={cn(
            "shrink-0 transition-opacity",
            isDark ? "text-zinc-400 group-hover:text-white" : "text-zinc-500 group-hover:text-zinc-900",
          )}
        />
      </button>
    </div>
  );

  return createPortal(pillNode, document.body);
}
