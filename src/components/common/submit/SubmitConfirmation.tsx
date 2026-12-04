import { Check, CheckCircle2, Copy, ExternalLink, MessageSquare } from "lucide-react";
import { cn, CONFIG } from "../../../lib/asr-utils";
import type { ConfirmationPayload } from "./types";

interface SubmitConfirmationProps {
  confirmation: ConfirmationPayload;
  copiedSkool: boolean;
  onCopySkoolPost: () => void;
  onSubmitAnother: () => void;
  onDone: () => void;
  isDark: boolean;
  bodyTextCls: string;
  surfaceCls: string;
}

export function SubmitConfirmation({
  confirmation,
  copiedSkool,
  onCopySkoolPost,
  onSubmitAnother,
  onDone,
  isDark,
  bodyTextCls,
  surfaceCls,
}: SubmitConfirmationProps) {
  return (
    <div className="space-y-4">
      {/* Unmistakable Closure Card */}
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

        <p className={cn("text-xs leading-relaxed pt-1", bodyTextCls)}>
          Your video is saved for review. An admin checks new clips—usually within{" "}
          <strong className={isDark ? "text-zinc-200" : "text-zinc-900"}>24–48 hours</strong>.
          Once approved, it goes live on the board automatically. No other steps needed.
        </p>

        <div className="font-mono text-[10px] opacity-45 tabular-nums">
          Ref {confirmation.sendId}
        </div>
      </div>

      {/* Primary Visual Finish Line */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={onSubmitAnother}
          className={cn(
            "min-h-[46px] rounded-xl border px-3 font-mono text-[11px] font-black uppercase tracking-wider cursor-pointer transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
            isDark
              ? "border-white/[0.12] text-zinc-200 hover:bg-white/[0.05]"
              : "border-black/[0.12] text-zinc-800 hover:bg-black/[0.04]",
          )}
        >
          SUBMIT ANOTHER
        </button>
        <button
          type="button"
          onClick={onDone}
          className="min-h-[46px] rounded-xl bg-purple-600 hover:bg-purple-500 text-white px-3 font-display text-xs font-black uppercase tracking-wider cursor-pointer transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
        >
          DONE
        </button>
      </div>

      {/* Optional Community Share Card */}
      <div className={cn("rounded-2xl border p-3.5 space-y-2.5", surfaceCls)}>
        <div className="flex items-start gap-2.5">
          <MessageSquare size={15} className="text-purple-500 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <div className="text-[11px] font-display font-black uppercase tracking-wider">
              Optional · Share in Apex Skool
            </div>
            <p className={cn("text-xs leading-snug", bodyTextCls)}>
              {confirmation.kind === "challenge"
                ? "Want community input on the Level rating or to invite local players to try your spot? Tap below — your clip details copy automatically."
                : "Want faster eyes on your clip, line feedback, or local training partners? Tap below — your clip details copy automatically."}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={CONFIG.LINKS.SKOOL_AUDIT}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onCopySkoolPost}
            className={cn(
              "flex-1 min-h-[40px] rounded-xl border px-3 font-mono text-[10px] font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-colors",
              isDark
                ? "border-purple-500/35 bg-purple-500/10 text-purple-200 hover:bg-purple-500/20"
                : "border-purple-500/35 bg-purple-50 text-purple-800 hover:bg-purple-100",
            )}
          >
            {copiedSkool ? <Check size={12} /> : <Copy size={12} />}
            <span>{copiedSkool ? "COPIED · OPENING SKOOL" : "COPY & SHARE IN SKOOL"}</span>
            <ExternalLink size={11} />
          </a>

          <button
            type="button"
            onClick={onCopySkoolPost}
            className={cn(
              "min-h-[40px] rounded-xl border px-3 font-mono text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1.5 transition-colors cursor-pointer",
              copiedSkool
                ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-500"
                : isDark
                  ? "border-white/[0.1] text-zinc-300 hover:bg-white/[0.05]"
                  : "border-black/[0.1] text-zinc-700 hover:bg-black/[0.04]",
            )}
          >
            {copiedSkool ? <Check size={12} /> : <Copy size={12} />}
            <span>{copiedSkool ? "COPIED" : "COPY"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
