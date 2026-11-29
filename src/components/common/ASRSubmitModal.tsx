import { useContext, useMemo, useState } from "react";
import { UploadCloud, Eye, Network, ExternalLink, Copy, Check } from "lucide-react";
import { useAppStore } from "../../store/useAppStore";
import { useDataStore } from "../../store/useDataStore";
import { ThemeContext } from "../../theme-context";
import { ASRModalShell } from "./ASRModalShell";
import {
  buildAuditPostTemplate,
  cn,
  CONFIG,
  copyTextWithFallback,
} from "../../lib/asr-utils";

export function ASRSubmitModal() {
  const isOpen = useAppStore((s) => s.isSubmitModalOpen);
  const setIsOpen = useAppStore((s) => s.setIsSubmitModalOpen);
  const context = useAppStore((s) => s.submitModalContext);
  const pinnedPlayerKey = useAppStore((s) => s.pinnedPlayerKey);
  const atMet = useDataStore((s) => s.atMet);
  const theme = useContext(ThemeContext) as "light" | "dark";
  const [copiedTemplate, setCopiedTemplate] = useState(false);

  const bodyTextCls = theme === "dark" ? "text-zinc-400" : "text-zinc-600";

  const pinnedPlayerName = useMemo(() => {
    if (!pinnedPlayerKey) return undefined;
    return atMet?.[pinnedPlayerKey]?.name || pinnedPlayerKey;
  }, [pinnedPlayerKey, atMet]);

  const auditTemplate = useMemo(
    () =>
      buildAuditPostTemplate({
        playerName: pinnedPlayerName,
        challengeName: context?.challengeName,
        challengeLvl: context?.challengeLvl,
        location: context?.location,
      }),
    [pinnedPlayerName, context?.challengeName, context?.challengeLvl, context?.location],
  );

  const handleCopyTemplate = async () => {
    const ok = await copyTextWithFallback(auditTemplate);
    if (ok) {
      setCopiedTemplate(true);
      window.setTimeout(() => setCopiedTemplate(false), 2000);
    }
  };

  return (
    <ASRModalShell
      isOpen={isOpen}
      onClose={() => setIsOpen(false)}
      title="Verify Your Send"
      subtitle="Pass or fail. Raw video audited in public."
      theme={theme}
      maxWidthClass="max-w-md"
    >
      <div className="p-4 sm:p-5 space-y-4">
        {context?.challengeName && (
          <div
            className={cn(
              "rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-2",
              theme === "dark"
                ? "bg-purple-500/10 border-purple-500/30 text-purple-200"
                : "bg-purple-50 border-purple-500/25 text-purple-900",
            )}
          >
            <div className="min-w-0">
              <div className="text-[9px] font-black uppercase tracking-widest opacity-70">
                SUBMITTING CHALLENGE
              </div>
              <div className="font-display text-xs font-black uppercase truncate">
                {context.challengeName}
              </div>
            </div>
            {typeof context.challengeLvl === "number" && context.challengeLvl > 0 && (
              <span className="shrink-0 px-2 py-0.5 rounded-md bg-purple-600 text-white font-mono text-[10px] font-black tabular-nums">
                LVL {Math.round(context.challengeLvl)}
              </span>
            )}
          </div>
        )}

        <div className="space-y-3.5">
          {/* Step 1 */}
          <div className="flex gap-3 items-start">
            <div
              className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                theme === "dark"
                  ? "bg-purple-500/15 text-purple-400"
                  : "bg-purple-500/10 text-purple-600"
              }`}
            >
              <Eye size={15} />
            </div>
            <div className="min-w-0">
              <h3 className="font-display text-xs font-black uppercase tracking-wide">
                1. Film Clean Proof
              </h3>
              <p className={`mt-0.5 text-[13px] leading-snug ${bodyTextCls}`}>
                Raw, uncut video (4K, 24–60fps preferred). Keep start/stop touches and every checkpoint clearly in frame.
              </p>
            </div>
          </div>

          {/* Step 2 */}
          <div className="flex gap-3 items-start">
            <div
              className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                theme === "dark"
                  ? "bg-amber-500/15 text-amber-400"
                  : "bg-amber-500/10 text-amber-600"
              }`}
            >
              <UploadCloud size={15} />
            </div>
            <div className="min-w-0">
              <h3 className="font-display text-xs font-black uppercase tracking-wide">
                2. Upload Raw Video
              </h3>
              <p className={`mt-0.5 text-[13px] leading-snug ${bodyTextCls}`}>
                Drop your uncut clip in the public{" "}
                <a
                  href="https://drive.google.com/drive/folders/1EPR8ZK09w8PtZ9XrC7N7lW7P8nPJ-anN?usp=sharing"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-purple-500 hover:text-purple-400 hover:underline focus-visible:underline outline-none"
                >
                  Apex Skill Run Google Drive
                </a>
                .
              </p>
            </div>
          </div>

          {/* Step 3 */}
          <div className="flex gap-3 items-start">
            <div
              className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                theme === "dark"
                  ? "bg-emerald-500/15 text-emerald-400"
                  : "bg-emerald-500/10 text-emerald-600"
              }`}
            >
              <Network size={15} />
            </div>
            <div className="min-w-0">
              <h3 className="font-display text-xs font-black uppercase tracking-wide">
                3. Post For Audit
              </h3>
              <p className={`mt-0.5 text-[13px] leading-snug ${bodyTextCls}`}>
                Copy the template below and paste it with your Drive link in the{" "}
                <a
                  href={CONFIG.SKOOL_LINK}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-purple-500 hover:text-purple-400 hover:underline focus-visible:underline outline-none"
                >
                  Apex Skool
                </a>{" "}
                audit thread.
              </p>
            </div>
          </div>
        </div>

        {/* 1-Tap Audit Post Template */}
        <div
          className={cn(
            "rounded-xl border p-3 space-y-2",
            theme === "dark"
              ? "bg-zinc-900/70 border-white/10"
              : "bg-zinc-50 border-black/10",
          )}
        >
          <pre
            className={cn(
              "font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words select-all",
              theme === "dark" ? "text-zinc-300" : "text-zinc-700",
            )}
          >
            {auditTemplate}
          </pre>
          <button
            type="button"
            onClick={handleCopyTemplate}
            className={cn(
              "w-full min-h-[40px] rounded-lg border px-3 py-2 font-mono text-[11px] font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-all active:scale-[0.98] cursor-pointer",
              copiedTemplate
                ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-500"
                : theme === "dark"
                  ? "bg-zinc-950 border-white/12 text-zinc-100 hover:border-purple-400/50"
                  : "bg-white border-black/12 text-zinc-900 hover:border-purple-500/40",
            )}
          >
            {copiedTemplate ? <Check size={14} /> : <Copy size={14} />}
            <span>{copiedTemplate ? "AUDIT TEMPLATE COPIED" : "COPY AUDIT POST TEMPLATE"}</span>
          </button>
        </div>

        <a
          href={CONFIG.SKOOL_LINK}
          target="_blank"
          rel="noopener noreferrer"
          className="block outline-none focus-visible:ring-2 focus-visible:ring-purple-500 rounded-xl"
        >
          <div
            className={`flex w-full min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 py-3 font-mono text-xs font-black uppercase tracking-wider transition-transform active:scale-95 ${
              theme === "dark"
                ? "bg-white text-black hover:bg-zinc-200"
                : "bg-zinc-900 text-white hover:bg-zinc-800"
            }`}
          >
            VERIFY SEND ON APEX SKOOL
            <ExternalLink size={14} />
          </div>
        </a>
      </div>
    </ASRModalShell>
  );
}
