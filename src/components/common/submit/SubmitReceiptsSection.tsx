import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Clock,
  Copy,
  ExternalLink,
  RotateCcw,
  X,
} from "lucide-react";
import { cn, copyTextWithFallback, normalizeName } from "../../../lib/asr-utils";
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
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyCode = async (sendId: string) => {
    const ok = await copyTextWithFallback(sendId);
    if (ok) {
      setCopiedId(sendId);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedId((prev) => (prev === sendId ? null : prev));
        copyTimerRef.current = null;
      }, 1800);
    }
  };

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
          const preStatus = resolveReceiptStatus(r, submissionStatuses, false);
          const displayChallengeName = preStatus.challengeName || r.challengeName;
          const upperC = displayChallengeName.toUpperCase();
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
              className={cn("rounded-xl border px-3.5 py-3 space-y-2.5 text-xs", surfaceCls)}
            >
              <div className="flex items-start justify-between gap-2.5">
                <div className="min-w-0">
                  <div className="font-display text-sm font-black uppercase truncate">
                    {displayChallengeName}
                  </div>
                  <div className="text-xs opacity-75 truncate mt-0.5">
                    {r.playerName} · {r.date}
                  </div>
                  {status.state === "rejected" && (
                    <div className="text-[13px] text-rose-500 mt-1.5 font-medium">
                      {status.note
                        ? `Note: ${status.note}`
                        : "Clip didn't pass review. Film a clean angle and re-submit."}
                    </div>
                  )}
                </div>
                <span
                  className={cn(
                    "shrink-0 font-mono text-xs font-black uppercase px-2 py-1 rounded-md",
                    status.state === "approved"
                      ? isDark
                        ? "bg-emerald-500/15 text-emerald-400"
                        : "bg-emerald-50 text-emerald-700"
                      : status.state === "rejected"
                        ? isDark
                          ? "bg-rose-500/15 text-rose-400"
                          : "bg-rose-50 text-rose-700"
                        : isDark
                          ? "bg-amber-500/15 text-amber-300"
                          : "bg-amber-50 text-amber-800",
                  )}
                >
                  {status.state === "approved"
                    ? "APPROVED"
                    : status.state === "rejected"
                      ? "NEEDS RE-SUBMIT"
                      : "PENDING"}
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => void handleCopyCode(r.sendId)}
                  aria-label={`Copy tracking code ${r.sendId}`}
                  className={cn(
                    "min-h-[44px] -ml-2 px-2 rounded-lg font-mono text-xs opacity-75 hover:opacity-100 tabular-nums inline-flex items-center gap-1.5 cursor-pointer transition-colors",
                    isDark ? "hover:bg-white/[0.06]" : "hover:bg-black/[0.05]",
                  )}
                >
                  <span>Tracking Code: {r.sendId}</span>
                  {copiedId === r.sendId ? (
                    <span className="inline-flex items-center gap-1 text-emerald-500 font-bold">
                      <Check size={12} />
                      COPIED
                    </span>
                  ) : (
                    <Copy size={12} className="opacity-70" />
                  )}
                </button>
                <div className="flex items-center gap-1.5">
                  {status.state === "rejected" && onResubmitReceipt ? (
                    <button
                      type="button"
                      onClick={() => onResubmitReceipt(r)}
                      className="min-h-[44px] px-3.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-mono text-xs font-black uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw size={13} />
                      <span>FIX &amp; RE-SUBMIT</span>
                    </button>
                  ) : status.state === "approved" && onViewApprovedChallenge ? (
                    <button
                      type="button"
                      onClick={() => onViewApprovedChallenge(displayChallengeName)}
                      className={cn(
                        "min-h-[44px] px-3.5 rounded-lg border font-mono text-xs font-black uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer transition-colors",
                        isDark
                          ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                          : "border-emerald-500/35 bg-emerald-50 text-emerald-800 hover:bg-emerald-100",
                      )}
                    >
                      <span>VIEW ON BOARD</span>
                      <ExternalLink size={12} />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => onRemoveReceipt(r.sendId)}
                    aria-label={`Remove ${displayChallengeName} from list`}
                    className={cn(
                      "min-w-[44px] min-h-[44px] px-2 rounded-lg flex items-center justify-center gap-1 text-xs font-mono uppercase opacity-60 hover:opacity-100 cursor-pointer",
                      isDark ? "hover:bg-white/[0.06]" : "hover:bg-black/[0.05]",
                    )}
                  >
                    <X size={15} />
                  </button>
                </div>
              </div>
            </div>
          );
        })
      )}

      {!standalone && !showAll && receipts.length > 6 && (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="w-full min-h-[44px] rounded-xl border border-dashed border-purple-500/35 text-xs font-mono font-bold uppercase text-purple-500 hover:bg-purple-500/[0.06] cursor-pointer"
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
            className="w-full min-h-[48px] rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-display text-xs font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 cursor-pointer"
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
        className="w-full min-h-[44px] flex items-center justify-between text-xs font-mono font-bold uppercase tracking-wider opacity-85 hover:opacity-100 cursor-pointer"
      >
        <span className="inline-flex items-center gap-1.5">
          <Clock size={14} />
          <span>YOUR SUBMISSIONS ({receipts.length})</span>
        </span>
        <ChevronDown
          size={16}
          className={cn("transition-transform", showReceipts && "rotate-180")}
        />
      </button>

      {showReceipts && <div className="mt-2">{renderCards()}</div>}
    </div>
  );
}
