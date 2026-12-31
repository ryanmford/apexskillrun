import { useEffect, useMemo, useRef, useState } from "react";
import { LocalVideoLightbox } from "../LocalVideoLightbox";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  MapPin,
  Play,
  Send,
  Share,
  TrendingUp,
} from "lucide-react";
import {
  appendStoredUtms,
  cn,
  CONFIG,
  copyTextWithFallback,
  createSlug,
  getSkillTierConfig,
  QUALIFICATION_CHALLENGES_REQUIRED,
} from "../../../lib/asr-utils";
import {
  buildChallengeCalloutCopy,
  buildChallengeCalloutUrl,
} from "../../../lib/callout-link";
import type { ConfirmationPayload } from "./types";

interface SubmitConfirmationProps {
  confirmation: ConfirmationPayload;
  localVideoFile?: File | null;
  onOpenVideo: (url: string, title: string) => void;
  onViewChallenge?: () => void;
  onSubmitAnother: () => void;
  onDone: () => void;
  isDark: boolean;
  bodyTextCls: string;
  surfaceCls: string;
}

export function SubmitConfirmation({
  confirmation,
  localVideoFile = null,
  onOpenVideo,
  onViewChallenge,
  onSubmitAnother,
  onDone,
  isDark,
  bodyTextCls,
  surfaceCls,
}: SubmitConfirmationProps) {
  const [copyCodeState, setCopyCodeState] = useState<"idle" | "copied" | "failed">("idle");
  const [shareCopyState, setShareCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const [calloutCopyState, setCalloutCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const [localBlobUrl, setLocalBlobUrl] = useState<string | null>(null);
  const [showLocalPlayer, setShowLocalPlayer] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const shareTimerRef = useRef<number | null>(null);
  const calloutTimerRef = useRef<number | null>(null);
  const blueTextCls = isDark ? "text-blue-400" : "text-blue-700";

  // Create revocable 0ms local Blob URL so athletes can replay their raw 4K send immediately
  // without waiting for Google Drive's server-side video transcoding delay.
  useEffect(() => {
    if (
      !localVideoFile ||
      typeof URL === "undefined" ||
      typeof URL.createObjectURL !== "function"
    ) {
      setLocalBlobUrl(null);
      return;
    }
    const url = URL.createObjectURL(localVideoFile);
    setLocalBlobUrl(url);
    return () => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore revoke errors
      }
    };
  }, [localVideoFile]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (shareTimerRef.current !== null) window.clearTimeout(shareTimerRef.current);
      if (calloutTimerRef.current !== null) window.clearTimeout(calloutTimerRef.current);
    };
  }, []);

  const tierCfg = useMemo(
    () => (confirmation.lvl && confirmation.lvl > 0 ? getSkillTierConfig(confirmation.lvl) : null),
    [confirmation.lvl],
  );

  const shareUrl = useMemo(() => {
    const base =
      typeof window !== "undefined" && window.location?.origin
        ? window.location.origin
        : "https://apexskillrun.com";
    if (confirmation.canOpenChallenge && confirmation.challengeName) {
      return `${base}/challenges/${createSlug(confirmation.challengeName)}`;
    }
    const params = new URLSearchParams();
    if (confirmation.city) params.set("city", confirmation.city);
    if (confirmation.country) params.set("country", confirmation.country);
    const qs = params.toString();
    return qs ? `${base}/challenges?${qs}` : `${base}/challenges`;
  }, [
    confirmation.canOpenChallenge,
    confirmation.challengeName,
    confirmation.city,
    confirmation.country,
  ]);

  const handleCopyCode = async () => {
    const ok = await copyTextWithFallback(confirmation.sendId);
    setCopyCodeState(ok ? "copied" : "failed");
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      setCopyCodeState("idle");
      copyTimerRef.current = null;
    }, 1800);
  };

  const handlePreviewClip = () => {
    if (localBlobUrl) {
      setShowLocalPlayer(true);
      return;
    }
    if (confirmation.videoUrl) {
      onOpenVideo(
        confirmation.videoUrl,
        `${confirmation.challengeName} / ${confirmation.playerName}`,
      );
    }
  };

  const handleShareReceipt = async () => {
    const lvlPart =
      confirmation.lvl && confirmation.lvl > 0 ? ` (LVL ${Math.round(confirmation.lvl)})` : "";
    const shareTitle =
      confirmation.kind === "challenge"
        ? `${confirmation.challengeName}${lvlPart} / New Challenge on APEX SKILL RUN`
        : `${confirmation.playerName} sent ${confirmation.challengeName}${lvlPart} / APEX SKILL RUN`;

    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: shareTitle,
          text: shareTitle,
          url: shareUrl,
        });
        return;
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          return;
        }
      }
    }

    const copied = await copyTextWithFallback(`${shareTitle}\n${shareUrl}`);
    setShareCopyState(copied ? "copied" : "failed");
    if (shareTimerRef.current !== null) window.clearTimeout(shareTimerRef.current);
    shareTimerRef.current = window.setTimeout(() => {
      setShareCopyState("idle");
      shareTimerRef.current = null;
    }, 2200);
  };

  const handleCalloutFriend = async () => {
    if (!confirmation.challengeName) return;
    const calloutUrl = buildChallengeCalloutUrl({
      challengeName: confirmation.challengeName,
      callerName: confirmation.playerName,
      lvl: confirmation.lvl,
    });
    const calloutText = buildChallengeCalloutCopy({
      challengeName: confirmation.challengeName,
      callerName: confirmation.playerName,
      lvl: confirmation.lvl,
    });

    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: `${confirmation.challengeName} / APEX SKILL RUN`,
          text: calloutText,
          url: calloutUrl,
        });
        return;
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          return;
        }
      }
    }

    const copied = await copyTextWithFallback(`${calloutText}\n${calloutUrl}`);
    setCalloutCopyState(copied ? "copied" : "failed");
    if (calloutTimerRef.current !== null) window.clearTimeout(calloutTimerRef.current);
    calloutTimerRef.current = window.setTimeout(() => {
      setCalloutCopyState("idle");
      calloutTimerRef.current = null;
    }, 2200);
  };

  const skoolHref = useMemo(() => {
    const raw = CONFIG.LINKS.SKOOL_AUDIT;
    const withSource = `${raw}${raw.includes("?") ? "&" : "?"}utm_source=apexskillrun&utm_medium=submit_receipt`;
    return appendStoredUtms(withSource);
  }, []);

  const impact = confirmation.projectedImpact;
  const coinGain = confirmation.kind === "challenge" ? 0.3 : 0.1;

  return (
    <div className="space-y-4">
      {/* Performance Ticket Card */}
      <div
        className={cn(
          "rounded-2xl border overflow-hidden",
          isDark
            ? "bg-emerald-500/[0.07] border-emerald-500/30"
            : "bg-emerald-50/75 border-emerald-500/30",
        )}
      >
        {/* Top Ticket Header */}
        <div
          className={cn(
            "px-4 py-2.5 border-b flex items-center justify-between gap-2",
            isDark ? "border-emerald-500/20" : "border-emerald-500/20",
          )}
        >
          <div className="flex items-center gap-2 text-emerald-500 min-w-0">
            <CheckCircle2 size={18} className="shrink-0" />
            <span className="font-display text-xs font-black uppercase tracking-wider truncate">
              {confirmation.kind === "challenge"
                ? "CHALLENGE QUEUED FOR VERIFICATION"
                : "SEND QUEUED FOR VERIFICATION"}
            </span>
          </div>

          <button
            type="button"
            onClick={() => void handleCopyCode()}
            aria-label={`Copy submission ID ${confirmation.sendId}`}
            className={cn(
              "min-h-[36px] px-2 -mr-1 rounded-lg font-mono text-[11px] font-bold tabular-nums inline-flex items-center gap-1.5 cursor-pointer transition-colors shrink-0",
              copyCodeState === "failed"
                ? "text-rose-500 bg-rose-500/10"
                : isDark
                  ? "text-zinc-300 hover:bg-white/[0.08]"
                  : "text-zinc-700 hover:bg-black/[0.06]",
            )}
          >
            <span>
              {copyCodeState === "failed" ? "COPY FAILED" : confirmation.sendId}
            </span>
            {copyCodeState === "copied" ? (
              <Check size={12} className="text-emerald-500" />
            ) : (
              <Copy size={11} className="opacity-70" />
            )}
          </button>
        </div>

        {/* Ticket Body */}
        <div className="p-4 space-y-3">
          <div className="flex items-baseline justify-between gap-3">
            <h3 className="font-display text-xl font-black uppercase tracking-tight leading-tight">
              {confirmation.challengeName}
            </h3>
            {confirmation.lvl && confirmation.lvl > 0 ? (
              <div className="shrink-0 text-right font-mono tabular-nums">
                <span className={cn("text-sm font-black", blueTextCls)}>
                  LVL {Math.round(confirmation.lvl)}
                </span>
                {tierCfg ? (
                  <span className={cn("ml-1.5 text-xs font-bold uppercase", bodyTextCls)}>
                    {tierCfg.tierName}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Clean slash-separated athlete & context metadata (zero pill-slop) */}
          <div className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 text-xs", bodyTextCls)}>
            <strong className={isDark ? "text-zinc-100 font-semibold" : "text-zinc-900 font-semibold"}>
              {confirmation.playerName}
            </strong>
            <span aria-hidden="true" className="opacity-45">/</span>
            <span className="font-mono font-bold uppercase">
              {confirmation.division === "F" ? "WOMEN" : "MEN"}
            </span>
            <span aria-hidden="true" className="opacity-45">/</span>
            <span className="font-mono tabular-nums">{confirmation.date}</span>
            {confirmation.location ? (
              <>
                <span aria-hidden="true" className="opacity-45">/</span>
                <span>{confirmation.location}</span>
              </>
            ) : null}
            {typeof confirmation.feltLvl === "number" && confirmation.feltLvl >= 1 ? (
              <>
                <span aria-hidden="true" className="opacity-45">/</span>
                <span className={cn("font-mono tabular-nums font-bold", blueTextCls)}>
                  Felt LVL {Math.round(confirmation.feltLvl)}
                </span>
              </>
            ) : null}
          </div>

          {/* Challenge-specific Surface Literacy & Setter summary */}
          {confirmation.kind === "challenge" && (
            <div
              className={cn(
                "pt-2 border-t space-y-1.5 text-xs",
                isDark ? "border-white/[0.08]" : "border-black/[0.08]",
              )}
            >
              <div className={cn("flex flex-wrap items-center gap-x-2 gap-y-1", bodyTextCls)}>
                {confirmation.leadSetters ? (
                  <span>
                    Setter:{" "}
                    <strong className={isDark ? "text-zinc-200" : "text-zinc-800"}>
                      {confirmation.leadSetters}
                    </strong>
                  </span>
                ) : null}
                {confirmation.challengeType ? (
                  <>
                    <span aria-hidden="true" className="opacity-45">/</span>
                    <span>{confirmation.challengeType}</span>
                  </>
                ) : null}
                {confirmation.textures ? (
                  <>
                    <span aria-hidden="true" className="opacity-45">/</span>
                    <span>{confirmation.textures}</span>
                  </>
                ) : null}
                <span aria-hidden="true" className="opacity-45">/</span>
                <span className={cn("font-mono tabular-nums font-bold", blueTextCls)}>
                  +{coinGain.toFixed(2)} 🪙
                </span>
              </div>
              {confirmation.description ? (
                <p className={cn("text-xs leading-relaxed line-clamp-2", bodyTextCls)}>
                  {confirmation.description}
                </p>
              ) : null}
            </div>
          )}

          {/* Projected Leaderboard Impact Summary (Send mode) */}
          {confirmation.kind === "send" && (
            <div
              className={cn(
                "pt-2.5 border-t flex flex-wrap items-center justify-between gap-2 text-xs",
                isDark ? "border-white/[0.08]" : "border-black/[0.08]",
              )}
            >
              {impact ? (
                <div className="flex items-center gap-1.5 min-w-0">
                  <TrendingUp size={13} strokeWidth={2.5} className="text-blue-500 shrink-0" />
                  <span className="font-mono font-bold tabular-nums">
                    {impact.unlocksOfficialRank
                      ? `Unlocks Official Rank (${QUALIFICATION_CHALLENGES_REQUIRED} of ${QUALIFICATION_CHALLENGES_REQUIRED}) / Top-10 ${impact.nextRating.toFixed(2)}`
                      : !impact.wasQualified
                        ? `Challenge ${impact.nextChallenges} of ${QUALIFICATION_CHALLENGES_REQUIRED} Toward Ranked / +${impact.ptsGain.toFixed(2)} PTS`
                        : impact.hasExactScorecard &&
                            impact.entersTop10 &&
                            impact.ratingDelta > 0.0005
                          ? `Top-10 Rating ${impact.priorRating.toFixed(2)} → ${impact.nextRating.toFixed(2)} (+${impact.ratingDelta.toFixed(2)})`
                          : `+${impact.ptsGain.toFixed(2)} PTS (${impact.nextPts.toFixed(2)} Total)`}
                  </span>
                </div>
              ) : (
                <span className={bodyTextCls}>Verified on video / Reviewed within 24–48h</span>
              )}
              <span className={cn("font-mono text-xs font-bold tabular-nums shrink-0", blueTextCls)}>
                +{coinGain.toFixed(2)} 🪙
              </span>
            </div>
          )}

          {/* Quick Utility Row: Instant 0ms Local Clip Preview + Share + View Challenge */}
          <div className="pt-1 flex flex-wrap items-center gap-2">
            {(localBlobUrl || confirmation.videoUrl) && (
              <button
                type="button"
                onClick={handlePreviewClip}
                className={cn(
                  "min-h-[44px] px-3.5 rounded-xl border font-mono text-xs font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                  isDark
                    ? "bg-white/[0.07] border-white/[0.14] text-zinc-100 hover:bg-white/[0.13]"
                    : "bg-white border-black/[0.14] text-zinc-900 hover:bg-black/[0.05]",
                )}
              >
                <Play size={13} className="text-blue-500" />
                <span>PREVIEW CLIP</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleShareReceipt()}
              className={cn(
                "min-h-[44px] px-3.5 rounded-xl border font-mono text-xs font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                shareCopyState === "copied"
                  ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-500"
                  : shareCopyState === "failed"
                    ? "bg-rose-500/15 border-rose-500/40 text-rose-500"
                    : isDark
                      ? "bg-white/[0.07] border-white/[0.14] text-zinc-100 hover:bg-white/[0.13]"
                      : "bg-white border-black/[0.14] text-zinc-900 hover:bg-black/[0.05]",
              )}
            >
              {shareCopyState === "copied" ? <Check size={13} /> : <Share size={13} />}
              <span>
                {shareCopyState === "copied"
                  ? "LINK COPIED"
                  : shareCopyState === "failed"
                    ? "COPY FAILED"
                    : "SHARE"}
              </span>
            </button>

            {confirmation.kind === "send" &&
              confirmation.canOpenChallenge &&
              confirmation.challengeName && (
                <button
                  type="button"
                  onClick={() => void handleCalloutFriend()}
                  className={cn(
                    "min-h-[44px] px-3.5 rounded-xl border font-mono text-xs font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                    calloutCopyState === "copied"
                      ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-500"
                      : calloutCopyState === "failed"
                        ? "bg-rose-500/15 border-rose-500/40 text-rose-500"
                        : isDark
                          ? "bg-blue-500/15 border-blue-500/35 text-blue-300 hover:bg-blue-500/25"
                          : "bg-blue-50 border-blue-500/35 text-blue-800 hover:bg-blue-100",
                  )}
                >
                  {calloutCopyState === "copied" ? <Check size={13} /> : <Send size={13} />}
                  <span>
                    {calloutCopyState === "copied"
                      ? "CALLOUT COPIED"
                      : calloutCopyState === "failed"
                        ? "COPY FAILED"
                        : "CALLOUT A FRIEND"}
                  </span>
                </button>
              )}

            {onViewChallenge && confirmation.canOpenChallenge && (
              <button
                type="button"
                onClick={onViewChallenge}
                className={cn(
                  "min-h-[44px] px-3.5 rounded-xl border font-mono text-xs font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                  isDark
                    ? "border-blue-500/35 text-blue-300 hover:bg-blue-500/15"
                    : "border-blue-500/35 text-blue-800 hover:bg-blue-50",
                )}
              >
                <MapPin size={13} />
                <span>OPEN CHALLENGE</span>
                <ArrowRight size={13} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Primary Finish Actions */}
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

      {/* Slim Single-Link Community Footer (no double-entry copy-paste homework) */}
      <a
        href={skoolHref}
        target="_blank"
        rel="noopener noreferrer"
        className={cn(
          "min-h-[52px] rounded-2xl border px-4 py-3 flex items-center justify-between gap-3 transition-colors",
          surfaceCls,
          isDark ? "hover:border-blue-500/40" : "hover:border-blue-500/40",
        )}
      >
        <div className="min-w-0">
          <div className="font-display text-xs font-black uppercase tracking-wider">
            Apex Parkour Skool
          </div>
          <div className={cn("text-xs truncate", bodyTextCls)}>
            Follow live video audits, Level consensus, and local setters.
          </div>
        </div>
        <span
          className={cn(
            "shrink-0 font-mono text-xs font-black uppercase inline-flex items-center gap-1",
            blueTextCls,
          )}
        >
          <span>JOIN</span>
          <ArrowUpRight size={12} />
        </span>
      </a>

      <LocalVideoLightbox
        isOpen={showLocalPlayer}
        src={localBlobUrl}
        title={`${confirmation.challengeName} / ${confirmation.playerName}`}
        ariaLabel="Submitted video preview"
        onClose={() => setShowLocalPlayer(false)}
      />
    </div>
  );
}
