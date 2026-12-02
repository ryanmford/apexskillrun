import { useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  UploadCloud,
  Eye,
  Network,
  ExternalLink,
  Copy,
  Check,
  Search,
  X,
} from "lucide-react";
import { useAppStore } from "../../store/useAppStore";
import { useDataStore } from "../../store/useDataStore";
import { ThemeContext } from "../../theme-context";
import { ASRModalShell } from "./ASRModalShell";
import {
  buildAuditPostTemplate,
  cn,
  CONFIG,
  copyTextWithFallback,
  getSkillRating,
  normalizeForSearch,
} from "../../lib/asr-utils";
import type { SkillData } from "../../types";

function rankChallengeMatch(rawLabel: string, normQuery: string): number {
  const norm = normalizeForSearch(rawLabel);
  if (!norm || !normQuery) return 3;
  if (norm === normQuery) return 0;
  if (norm.startsWith(normQuery)) return 1;
  if (norm.includes(` ${normQuery}`)) return 2;
  return 3;
}

export function ASRSubmitModal() {
  const isOpen = useAppStore((s) => s.isSubmitModalOpen);
  const setIsOpen = useAppStore((s) => s.setIsSubmitModalOpen);
  const context = useAppStore((s) => s.submitModalContext);
  const pinnedPlayerKey = useAppStore((s) => s.pinnedPlayerKey);
  const atMet = useDataStore((s) => s.atMet);
  const masterSkillList = useDataStore((s) => s.masterSkillList);
  const theme = useContext(ThemeContext);

  const [copiedTemplate, setCopiedTemplate] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  const [selectedChallenge, setSelectedChallenge] = useState<{
    name: string;
    lvl?: number;
    location?: string;
  } | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setPickerQuery("");
      setCopiedTemplate(false);
      return;
    }
    if (context?.challengeName) {
      setSelectedChallenge({
        name: context.challengeName,
        lvl: context.challengeLvl,
        location: context.location,
      });
    } else {
      setSelectedChallenge(null);
    }
  }, [isOpen, context?.challengeName, context?.challengeLvl, context?.location]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const isDark = theme === "dark";
  const bodyTextCls = isDark ? "text-zinc-400" : "text-zinc-600";

  const pinnedPlayerName = useMemo(() => {
    if (!pinnedPlayerKey) return undefined;
    return atMet?.[pinnedPlayerKey]?.name || pinnedPlayerKey;
  }, [pinnedPlayerKey, atMet]);

  const matchedChallenges = useMemo<SkillData[]>(() => {
    const q = normalizeForSearch(pickerQuery.trim());
    if (!q) return [];
    const terms = q.split(/[\s,]+/).filter(Boolean);
    return (masterSkillList || [])
      .filter((c) => {
        if (!c || c.isDivider) return false;
        const key =
          c.searchKey ||
          normalizeForSearch(`${c.name} ${c.city} ${c.stateProv} ${c.country}`);
        return terms.every((t) => key.includes(t));
      })
      .sort((a, b) => {
        const rel = rankChallengeMatch(a.name || "", q) - rankChallengeMatch(b.name || "", q);
        if (rel !== 0) return rel;
        return (b.totalAllTimeRuns || 0) - (a.totalAllTimeRuns || 0);
      })
      .slice(0, 6);
  }, [pickerQuery, masterSkillList]);

  const auditTemplate = useMemo(
    () =>
      buildAuditPostTemplate({
        playerName: pinnedPlayerName,
        challengeName: selectedChallenge?.name,
        challengeLvl: selectedChallenge?.lvl,
        location: selectedChallenge?.location,
      }),
    [pinnedPlayerName, selectedChallenge?.name, selectedChallenge?.lvl, selectedChallenge?.location],
  );

  const handleCopyTemplate = async () => {
    const ok = await copyTextWithFallback(auditTemplate);
    if (ok) {
      setCopiedTemplate(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedTemplate(false);
        copyTimerRef.current = null;
      }, 2000);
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
        {/* Selected Challenge Banner OR Inline Challenge Picker */}
        {selectedChallenge ? (
          <div
            className={cn(
              "rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-2",
              isDark
                ? "bg-purple-500/10 border-purple-500/25 text-purple-200"
                : "bg-purple-50 border-purple-500/25 text-purple-900",
            )}
          >
            <div className="min-w-0">
              <div className="text-[9px] font-black uppercase tracking-widest opacity-70">
                SUBMITTING CHALLENGE
              </div>
              <div className="font-display text-xs font-black uppercase truncate">
                {selectedChallenge.name}
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {typeof selectedChallenge.lvl === "number" && selectedChallenge.lvl > 0 && (
                <span className="px-2 py-0.5 rounded-md bg-purple-600 text-white font-mono text-[10px] font-black tabular-nums">
                  LVL {Math.round(selectedChallenge.lvl)}
                </span>
              )}
              <button
                type="button"
                onClick={() => {
                  setSelectedChallenge(null);
                  setPickerQuery("");
                }}
                aria-label="Change selected challenge"
                className={cn(
                  "min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                  isDark
                    ? "text-purple-300 hover:bg-purple-500/20"
                    : "text-purple-700 hover:bg-purple-500/15",
                )}
              >
                <X size={15} />
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-1.5">
            <div
              className={cn(
                "flex items-center gap-2 rounded-xl border px-3 min-h-[44px]",
                isDark
                  ? "bg-white/[0.02] border-white/[0.08]"
                  : "bg-black/[0.02] border-black/[0.08]",
              )}
            >
              <Search size={15} className="text-zinc-500 shrink-0" />
              <input
                type="text"
                value={pickerQuery}
                onChange={(e) => setPickerQuery(e.target.value)}
                placeholder="Pick a challenge (optional)..."
                aria-label="Search challenge for audit template"
                className={cn(
                  "flex-1 bg-transparent outline-none text-[16px] sm:text-sm font-medium placeholder:opacity-50",
                  isDark ? "text-white" : "text-zinc-900",
                )}
              />
              {pickerQuery && (
                <button
                  type="button"
                  onClick={() => setPickerQuery("")}
                  aria-label="Clear challenge search"
                  className={cn(
                    "min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-xl transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                    isDark ? "text-zinc-400 hover:text-white" : "text-zinc-500 hover:text-black",
                  )}
                >
                  <X size={15} />
                </button>
              )}
            </div>
            {matchedChallenges.length > 0 && (
              <div
                className={cn(
                  "rounded-xl border divide-y overflow-hidden",
                  isDark
                    ? "bg-[#09090d] border-white/[0.08] divide-white/[0.06]"
                    : "bg-white border-black/[0.08] divide-black/[0.06]",
                )}
              >
                {matchedChallenges.map((c) => {
                  const lvl = Math.round(getSkillRating(c));
                  const loc = [c.city, c.country].filter(Boolean).join(", ");
                  return (
                    <button
                      key={c.name}
                      type="button"
                      onClick={() => {
                        setSelectedChallenge({
                          name: c.name,
                          lvl: lvl > 0 ? lvl : undefined,
                          location: loc || undefined,
                        });
                        setPickerQuery("");
                      }}
                      className={cn(
                        "w-full min-h-[44px] px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-purple-500",
                        isDark ? "hover:bg-white/[0.04]" : "hover:bg-black/[0.03]",
                      )}
                    >
                      <div className="min-w-0">
                        <div className="font-display text-xs font-black uppercase truncate">
                          {c.name}
                        </div>
                        {loc && (
                          <div className="text-[11px] opacity-60 truncate">{loc}</div>
                        )}
                      </div>
                      {lvl > 0 && (
                        <span className="shrink-0 font-mono text-[10px] font-black tabular-nums opacity-70">
                          LVL {lvl}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <div className="space-y-3.5">
          {/* Step 1 */}
          <div className="flex gap-3 items-start">
            <div
              className={cn(
                "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full",
                isDark
                  ? "bg-purple-500/15 text-purple-400"
                  : "bg-purple-500/10 text-purple-600",
              )}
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
              className={cn(
                "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full",
                isDark
                  ? "bg-amber-500/15 text-amber-400"
                  : "bg-amber-500/10 text-amber-600",
              )}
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
                  href={CONFIG.LINKS.DRIVE_UPLOAD}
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
              className={cn(
                "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full",
                isDark
                  ? "bg-emerald-500/15 text-emerald-400"
                  : "bg-emerald-500/10 text-emerald-600",
              )}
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
            isDark
              ? "bg-white/[0.02] border-white/[0.08]"
              : "bg-black/[0.02] border-black/[0.08]",
          )}
        >
          <pre
            className={cn(
              "font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words select-all",
              isDark ? "text-zinc-300" : "text-zinc-700",
            )}
          >
            {auditTemplate}
          </pre>
          <button
            type="button"
            onClick={handleCopyTemplate}
            className={cn(
              "w-full min-h-[44px] rounded-lg border px-3 py-2 font-mono text-[11px] font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-all active:scale-[0.98] cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
              copiedTemplate
                ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-500"
                : isDark
                  ? "bg-zinc-950 border-white/[0.1] text-zinc-100 hover:border-purple-400/50"
                  : "bg-white border-black/[0.1] text-zinc-900 hover:border-purple-500/40",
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
          className={cn(
            "flex w-full min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 py-3 font-mono text-xs font-black uppercase tracking-wider transition-transform active:scale-[0.98] outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
            isDark
              ? "bg-white text-black hover:bg-zinc-200"
              : "bg-zinc-900 text-white hover:bg-zinc-800",
          )}
        >
          VERIFY SEND ON APEX SKOOL
          <ExternalLink size={14} />
        </a>
      </div>
    </ASRModalShell>
  );
}
