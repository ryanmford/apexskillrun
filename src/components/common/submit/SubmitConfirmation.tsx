import { useEffect, useRef, useState } from "react";
import { Check, CheckCircle2, Copy, ExternalLink, MessageSquare } from "lucide-react";
import { appendStoredUtms, cn, CONFIG, copyTextWithFallback } from "../../../lib/asr-utils";
import type { ConfirmationPayload } from "./types";

interface SubmitConfirmationProps {
  confirmation: ConfirmationPayload;
  copiedAction: "open" | "copy" | null;
  onCopySkoolPost: (action: "open" | "copy") => void;
  onSubmitAnother: () => void;
  onDone: () => void;
  isDark: boolean;
  bodyTextCls: string;
  surfaceCls: string;
}

export function SubmitConfirmation({
  confirmation,
  copiedAction,
  onCopySkoolPost,
  onSubmitAnother,
  onDone,
  isDark,
  bodyTextCls,
  surfaceCls,
}: SubmitConfirmationProps) {
  const [copiedCode, setCopiedCode] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyCode = async () => {
    const ok = await copyTextWithFallback(confirmation.sendId);
    if (ok) {
      setCopiedCode(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedCode(false);
        copyTimerRef.current = null;
      }, 1800);
    }
  };

  return (
    <div className="space-y-4">
      {/* Unmistakable Closure Card (only emerald green screen in the entire submit flow) */}
      <div
        className={cn(
          "rounded-2xl border p-4 space-y-2.5",
          isDark
            ? "bg-emerald-500/10 border-emerald-500/25"
            : "bg-emerald-50 border-emerald-500/30",
        )}
      >
        <div className="flex items-center gap-2 text-emerald-500">
          <CheckCircle2 size={20} />
          <span className="font-display text-xs font-black uppercase tracking-wider">
            YOU&apos;RE DONE · SENT FOR APPROVAL
          </span>
        </div>

        <div className="font-display text-lg font-black uppercase tracking-tight">
          {confirmation.challengeName}
        </div>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs opacity-85">
          <span className="font-semibold">{confirmation.playerName}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">{confirmation.date}</span>
          {confirmation.lvl ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono font-bold tabular-nums">
                LVL {Math.round(confirmation.lvl)}
              </span>
            </>
          ) : null}
        </div>

        <p className={cn("text-[13px] leading-relaxed pt-1", bodyTextCls)}>
          {confirmation.kind === "challenge" ? (
            <>
              Your challenge and 1st send are in the queue. An admin reviews new submissions—usually
              within <strong className={isDark ? "text-zinc-100" : "text-zinc-900"}>24–48 hours</strong>.
              Once approved, it goes live on the map and board automatically. No other steps needed.
            </>
          ) : (
            <>
              Your send is in the queue. An admin reviews new clips—usually within{" "}
              <strong className={isDark ? "text-zinc-100" : "text-zinc-900"}>24–48 hours</strong>.
              Once approved, it goes live on the board automatically. No other steps needed.
            </>
          )}
        </p>

        <button
          type="button"
          onClick={() => void handleCopyCode()}
          aria-label={`Copy tracking code ${confirmation.sendId}`}
          className={cn(
            "min-h-[44px] -mx-2 px-2 rounded-lg font-mono text-xs tabular-nums inline-flex items-center gap-1.5 cursor-pointer transition-colors",
            bodyTextCls,
            isDark ? "hover:bg-white/[0.06]" : "hover:bg-black/[0.05]",
          )}
        >
          <span>Tracking Code: {confirmation.sendId}</span>
          {copiedCode ? (
            <span className="inline-flex items-center gap-1 text-emerald-500 font-bold">
              <Check size={13} />
              COPIED
            </span>
          ) : (
            <Copy size={12} className="opacity-70" />
          )}
        </button>
      </div>

      {/* Primary Visual Finish Line */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={onSubmitAnother}
          className={cn(
            "min-h-[48px] rounded-xl border px-3 font-mono text-xs font-black uppercase tracking-wider cursor-pointer transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
            isDark
              ? "border-white/[0.14] text-zinc-200 hover:bg-white/[0.06]"
              : "border-black/[0.14] text-zinc-800 hover:bg-black/[0.04]",
          )}
        >
          SUBMIT ANOTHER
        </button>
        <button
          type="button"
          onClick={onDone}
          className="min-h-[48px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white px-3 font-display text-xs font-black uppercase tracking-wider cursor-pointer transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          DONE
        </button>
      </div>

      {/* Optional Community Share Card */}
      <div className={cn("rounded-2xl border p-3.5 space-y-3", surfaceCls)}>
        <div className="flex items-start gap-2.5">
          <MessageSquare size={16} className="text-blue-500 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="text-xs font-display font-black uppercase tracking-wider">
              Optional · Share in Apex Skool
            </div>
            <p className={cn("text-[13px] leading-snug", bodyTextCls)}>
              {confirmation.kind === "challenge"
                ? "Want community input on the Level rating or to invite local players to try your spot? Tap below — your details copy automatically."
                : "Want faster eyes on your clip, line feedback, or local training partners? Tap below — your details copy automatically."}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={appendStoredUtms(CONFIG.LINKS.SKOOL_AUDIT)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => onCopySkoolPost("open")}
            className={cn(
              "flex-1 min-h-[44px] rounded-xl border px-3 font-mono text-xs font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-colors",
              isDark
                ? "border-blue-500/35 bg-blue-500/10 text-blue-200 hover:bg-blue-500/20"
                : "border-blue-500/35 bg-blue-50 text-blue-800 hover:bg-blue-100",
            )}
          >
            {copiedAction === "open" ? <Check size={14} /> : <Copy size={14} />}
            <span>
              {copiedAction === "open" ? "COPIED · OPENING SKOOL" : "COPY & SHARE IN SKOOL"}
            </span>
            <ExternalLink size={12} />
          </a>

          <button
            type="button"
            onClick={() => onCopySkoolPost("copy")}
            className={cn(
              "min-h-[44px] px-3.5 rounded-xl border font-mono text-xs font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer",
              copiedAction === "copy"
                ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-500"
                : isDark
                  ? "border-white/[0.12] text-zinc-200 hover:bg-white/[0.06]"
                  : "border-black/[0.12] text-zinc-700 hover:bg-black/[0.04]",
            )}
          >
            {copiedAction === "copy" ? <Check size={14} /> : <Copy size={14} />}
            <span>{copiedAction === "copy" ? "COPIED" : "COPY"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
