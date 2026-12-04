import { useState } from "react";
import {
  ArrowLeft,
  ChevronDown,
  Clock,
  ExternalLink,
  RotateCcw,
  X,
} from "lucide-react";
import { cn, normalizeName } from "../../../lib/asr-utils";
import {
  resolveReceiptStatus,
  type LocalSubmissionReceipt,
  type SubmissionStatusEntry,
} from "../../../lib/submission-utils";

interface SubmitReceiptsSectionProps {
  receipts: LocalSubmissionReceipt[];
  showReceipts: boolean;
  standalone?: boolean;
  onToggleShow: () => void;
  onBackToForm?: () => void;
  onRemoveReceipt: (sendId: string) => void;
  onResubmitReceipt?: (receipt: LocalSubmissionReceipt) => void;
  onViewApprovedChallenge?: (challengeName: string) => void;
  submissionStatuses?: Record<string, SubmissionStatusEntry>;
  skillRunsHistory?: Record<string, Array<{ pKey?: string }>>;
  lbAT?: {
    M?: Record<string, Record<string, unknown>>;
    F?: Record<string, Record<string, unknown>>;
  };
  isDark: boolean;
  surfaceCls: string;
}

export function SubmitReceiptsSection({
  receipts,
  showReceipts,
  standalone = false,
  onToggleShow,
  onBackToForm,
  onRemoveReceipt,
  onResubmitReceipt,
  onViewApprovedChallenge,
  submissionStatuses,
  skillRunsHistory,
  lbAT,
  isDark,
  surfaceCls,
}: SubmitReceiptsSectionProps) {
  const [showAll, setShowAll] = useState(false);

  if (receipts.length === 0 && !standalone) return null;

  const visibleReceipts = showAll || standalone ? receipts : receipts.slice(0, 6);

  const renderCards = () => (
    <div className="space-y-2">
      {receipts.length === 0 ? (
        <div className={cn("rounded-xl border p-4 text-center text-xs opacity-70", surfaceCls)}>
          No recent submissions saved on this device yet.
        </div>
      ) : (
        visibleReceipts.map((r) => {
          const upperC = r.challengeName.toUpperCase();
          const pKey = normalizeName(r.playerName);
          const history = skillRunsHistory?.[upperC] || [];
          const lbM = lbAT?.M?.[upperC];
          const lbF = lbAT?.F?.[upperC];
          const verifiedByHistory =
            history.some((h) => h.pKey === pKey) ||
            Boolean(lbM && lbM[pKey] !== undefined) ||
            Boolean(lbF && lbF[pKey] !== undefined);
          const status = resolveReceiptStatus(r, submissionStatuses, verifiedByHistory);

          return (
            <div
              key={r.sendId}
              className={cn("rounded-xl border px-3 py-2.5 space-y-2 text-xs", surfaceCls)}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-display text-xs font-black uppercase truncate">
                    {r.challengeName}
                  </div>
                  <div className="text-[11px] opacity-70 truncate">
                    {r.playerName} · {r.date}
                  </div>
                  {status.state === "rejected" && (
                    <div className="text-xs text-rose-500 mt-1 font-medium">
                      {status.note
                        ? `Note: ${status.note}`
                        : "Clip didn't pass review. Film a clean angle and re-submit."}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <span
                    className={cn(
                      "font-mono text-[10px] font-black uppercase",
                      status.state === "approved"
                        ? "text-emerald-500"
                        : status.state === "rejected"
                          ? "text-rose-500"
                          : "text-amber-500",
                    )}
                  >
                    {status.state === "approved"
                      ? "APPROVED"
                      : status.state === "rejected"
                        ? "NEEDS RE-SUBMIT"
                        : "PENDING"}
                  </span>
                  <button
                    type="button"
                    onClick={() => onRemoveReceipt(r.sendId)}
                    aria-label={`Dismiss ${r.challengeName}`}
                    className="min-w-[32px] min-h-[32px] flex items-center justify-center opacity-50 hover:opacity-100 cursor-pointer"
                  >
                    <X size={13} />
                  </button>
                </div>
              </div>

              {(status.state === "rejected" && onResubmitReceipt) ||
              (status.state === "approved" && onViewApprovedChallenge) ? (
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="font-mono text-[10px] opacity-45 tabular-nums">
                    Ref {r.sendId}
                  </span>
                  {status.state === "rejected" && onResubmitReceipt ? (
                    <button
                      type="button"
                      onClick={() => onResubmitReceipt(r)}
                      className="min-h-[36px] px-3 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-mono text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw size={11} />
                      <span>FIX &amp; RE-SUBMIT</span>
                    </button>
                  ) : status.state === "approved" && onViewApprovedChallenge ? (
                    <button
                      type="button"
                      onClick={() => onViewApprovedChallenge(r.challengeName)}
                      className={cn(
                        "min-h-[36px] px-3 rounded-lg border font-mono text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer transition-colors",
                        isDark
                          ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                          : "border-emerald-500/35 bg-emerald-50 text-emerald-800 hover:bg-emerald-100",
                      )}
                    >
                      <span>VIEW ON BOARD</span>
                      <ExternalLink size={11} />
                    </button>
                  ) : null}
                </div>
              ) : (
                <div className="font-mono text-[10px] opacity-40 tabular-nums">
                  Ref {r.sendId}
                </div>
              )}
            </div>
          );
        })
      )}

      {!standalone && !showAll && receipts.length > 6 && (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="w-full min-h-[36px] rounded-xl border border-dashed border-purple-500/30 text-[11px] font-mono font-bold uppercase text-purple-500 hover:bg-purple-500/[0.06] cursor-pointer"
        >
          Show all ({receipts.length})
        </button>
      )}
    </div>
  );

  if (standalone) {
    return (
      <div className="space-y-3.5">
        {renderCards()}
        {onBackToForm && (
          <button
            type="button"
            onClick={onBackToForm}
            className="w-full min-h-[46px] rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-display text-xs font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft size={14} />
            <span>SUBMIT A SEND</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div className={cn("pt-3 border-t", isDark ? "border-white/[0.08]" : "border-black/[0.08]")}>
      <button
        type="button"
        onClick={onToggleShow}
        className="w-full min-h-[38px] flex items-center justify-between text-[11px] font-mono font-bold uppercase tracking-wider opacity-80 hover:opacity-100 cursor-pointer"
      >
        <span className="inline-flex items-center gap-1.5">
          <Clock size={12} />
          <span>YOUR SUBMISSIONS ({receipts.length})</span>
        </span>
        <ChevronDown
          size={14}
          className={cn("transition-transform", showReceipts && "rotate-180")}
        />
      </button>

      {showReceipts && <div className="mt-2">{renderCards()}</div>}
    </div>
  );
}
