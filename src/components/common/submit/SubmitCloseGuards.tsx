import React from "react";
import { AlertCircle, Loader2 } from "lucide-react";
import { cn } from "../../../lib/core-utils";

interface SubmitCloseGuardsProps {
  showUploadCloseGuard: boolean;
  showUnsavedCloseGuard: boolean;
  dismissNotice: string | null;
  hasUnsubmittedVideo: boolean;
  isDark: boolean;
  onStayUpload: () => void;
  onMinimizeUpload: () => void;
  onCancelUploadAndClose: () => void;
  onStayUnsaved: () => void;
  onCloseSaved: () => void;
}

export const SubmitCloseGuards: React.FC<SubmitCloseGuardsProps> = ({
  showUploadCloseGuard,
  showUnsavedCloseGuard,
  dismissNotice,
  hasUnsubmittedVideo,
  isDark,
  onStayUpload,
  onMinimizeUpload,
  onCancelUploadAndClose,
  onStayUnsaved,
  onCloseSaved,
}) => {
  if (!showUploadCloseGuard && !showUnsavedCloseGuard && !dismissNotice) {
    return null;
  }

  return (
    <div className="absolute inset-0 z-50 p-3 flex items-start justify-center bg-black/50">
      {showUploadCloseGuard ? (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-label="Upload in progress"
          className={cn(
            "w-full rounded-2xl border p-3.5 space-y-2.5 text-xs shadow-2xl",
            isDark
              ? "bg-[#09090d] border-blue-500/40 text-zinc-100"
              : "bg-white border-blue-500/40 text-zinc-900",
          )}
        >
          <div className="flex items-start gap-2">
            <Loader2
              size={15}
              className="shrink-0 mt-0.5 text-blue-500 animate-spin"
            />
            <div className="leading-snug">
              <strong>Video still uploading.</strong> Minimize to keep browsing
              ASR while your upload finishes.
            </div>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={onStayUpload}
              className="min-h-[42px] rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-mono text-[11px] font-black uppercase tracking-wider cursor-pointer"
            >
              STAY
            </button>
            <button
              type="button"
              onClick={onMinimizeUpload}
              className={cn(
                "min-h-[42px] rounded-lg border font-mono text-[11px] font-black uppercase tracking-wider cursor-pointer",
                isDark
                  ? "border-blue-500/40 bg-blue-500/15 text-blue-200 hover:bg-blue-500/25"
                  : "border-blue-500/40 bg-blue-50 text-blue-800 hover:bg-blue-100",
              )}
            >
              MINIMIZE
            </button>
            <button
              type="button"
              onClick={onCancelUploadAndClose}
              className={cn(
                "min-h-[42px] rounded-lg border font-mono text-[11px] font-black uppercase tracking-wider cursor-pointer",
                isDark
                  ? "border-rose-500/35 text-rose-300 hover:bg-rose-500/15"
                  : "border-rose-500/35 text-rose-700 hover:bg-rose-50",
              )}
            >
              CANCEL
            </button>
          </div>
        </div>
      ) : showUnsavedCloseGuard ? (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-label="Unsubmitted clip warning"
          className={cn(
            "w-full rounded-2xl border p-3.5 space-y-2.5 text-xs shadow-2xl",
            isDark
              ? "bg-[#09090d] border-amber-500/40 text-zinc-100"
              : "bg-white border-amber-500/40 text-zinc-900",
          )}
        >
          <div className="flex items-start gap-2">
            <AlertCircle
              size={15}
              className="shrink-0 mt-0.5 text-amber-500"
            />
            <div className="leading-snug">
              <strong>Not submitted yet.</strong>{" "}
              {hasUnsubmittedVideo
                ? "Your clip is attached, but hasn't been sent for review."
                : "Your challenge draft is saved on this device."}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onStayUnsaved}
              className="min-h-[42px] rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-mono text-xs font-black uppercase tracking-wider cursor-pointer"
            >
              STAY
            </button>
            <button
              type="button"
              onClick={onCloseSaved}
              className={cn(
                "min-h-[42px] rounded-lg border font-mono text-xs font-black uppercase tracking-wider cursor-pointer",
                isDark
                  ? "border-white/15 text-zinc-200 hover:bg-white/[0.06]"
                  : "border-black/15 text-zinc-800 hover:bg-black/[0.05]",
              )}
            >
              CLOSE (SAVED)
            </button>
          </div>
        </div>
      ) : dismissNotice ? (
        <div
          role="status"
          className={cn(
            "w-full rounded-xl border border-amber-500/40 px-3 py-2.5 text-xs text-amber-500 flex items-center gap-2 shadow-xl",
            isDark ? "bg-[#09090d]" : "bg-white",
          )}
        >
          <AlertCircle size={14} className="shrink-0" />
          <span>{dismissNotice}</span>
        </div>
      ) : null}
    </div>
  );
};
