import React, { useEffect, useState, useCallback, useRef } from "react";
import {
  X,
  ExternalLink,
  Loader2,
  AlertTriangle,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal,
  Repeat,
  Link2,
  Check,
} from "lucide-react";
import { useAppStore } from "../../store/useAppStore";
import {
  buildTimestampedVideoUrl,
  cn,
  copyTextWithFallback,
  formatMediaTimestamp,
  isSafeHttpUrl,
  resolveVideoEmbed,
  shouldBypassVideoIframe,
} from "../../lib/asr-utils";
import { useModalBehavior } from "../../hooks/useModalBehavior";
import { useSwipeSheet } from "../../hooks/useSwipeSheet";

const IFRAME_LOAD_TIMEOUT_MS = 7000;
const FRAME_STEP_SECONDS = 1 / 30;
const PLAYBACK_RATES = [0.25, 0.5, 1] as const;
const YOUTUBE_POSTMESSAGE_ORIGINS = new Set([
  "https://www.youtube-nocookie.com",
  "https://www.youtube.com",
]);

const PROVIDER_LABELS: Record<string, string> = {
  youtube: "YouTube",
  instagram: "Instagram",
  "gdrive-file": "Google Drive",
  "gdrive-folder": "Google Drive",
  vimeo: "Vimeo",
  tiktok: "TikTok",
  direct: "Direct Video",
};

export const ASRVideoModal = () => {
  const playingVideoUrl = useAppStore((s) => s.playingVideoUrl);
  const playingVideoTitle = useAppStore((s) => s.playingVideoTitle);
  const closeVideo = useAppStore((s) => s.closeVideo);

  const [isLoading, setIsLoading] = useState(true);
  const [hasMediaError, setHasMediaError] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [replayNonce, setReplayNonce] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [playheadSec, setPlayheadSec] = useState<number>(0);
  const [hasYtTelemetry, setHasYtTelemetry] = useState(false);
  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const [copiedTimestamp, setCopiedTimestamp] = useState(false);
  const [isAuditOpen, setIsAuditOpen] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth >= 640 : true,
  );

  const containerRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const ytTimeRef = useRef<number>(0);
  const ytDurationRef = useRef<number>(Infinity);
  const copyTimerRef = useRef<number | null>(null);

  const isOpen = Boolean(playingVideoUrl);
  const safeExternalUrl = isSafeHttpUrl(playingVideoUrl) ? playingVideoUrl! : null;
  const embedSpec = resolveVideoEmbed(safeExternalUrl);
  const bypassIframe = shouldBypassVideoIframe(embedSpec);
  const isYouTubeEmbed =
    !bypassIframe &&
    embedSpec?.kind === "iframe" &&
    embedSpec.provider === "youtube";
  const supportsFrameControls =
    !bypassIframe && (embedSpec?.kind === "video" || isYouTubeEmbed);

  const sendYouTubeCommand = useCallback((func: string, args: unknown[] = []) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(
        JSON.stringify({
          event: "command",
          func,
          args,
          id: 1,
          channel: "widget",
        }),
        "*",
      );
    } catch {
      // Ignore cross-origin postMessage errors
    }
  }, []);

  const initiateYouTubeHandshake = useCallback(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(
        JSON.stringify({ event: "listening", id: 1, channel: "widget" }),
        "*",
      );
      sendYouTubeCommand("addEventListener", ["onStateChange"]);
      sendYouTubeCommand("addEventListener", ["onPlaybackRateChange"]);
    } catch {
      // Ignore cross-origin postMessage errors
    }
  }, [sendYouTubeCommand]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (playingVideoUrl) {
      setIsLoading(true);
      setHasMediaError(false);
      setTimedOut(false);
      setReplayNonce(0);
      setPlaybackRate(1);
      setPlayheadSec(0);
      setHasYtTelemetry(false);
      setLoopA(null);
      setLoopB(null);
      setCopiedTimestamp(false);
      setIsAuditOpen(
        typeof window !== "undefined" ? window.innerWidth >= 640 : true,
      );
      ytTimeRef.current = 0;
      ytDurationRef.current = Infinity;
    }
  }, [playingVideoUrl]);

  // Listen for YouTube IFrame API infoDelivery telemetry & enforce A/B loop on YouTube
  useEffect(() => {
    if (!isOpen || !isYouTubeEmbed) return;
    const onMessage = (e: MessageEvent) => {
      if (!YOUTUBE_POSTMESSAGE_ORIGINS.has(e.origin)) return;
      if (
        iframeRef.current?.contentWindow &&
        e.source &&
        e.source !== iframeRef.current.contentWindow
      ) {
        return;
      }
      if (typeof e.data !== "string") return;
      try {
        const payload = JSON.parse(e.data) as {
          event?: string;
          info?: {
            currentTime?: number;
            duration?: number;
            playbackRate?: number;
          };
        };
        if (payload.event === "onReady") {
          setHasYtTelemetry(true);
        }
        if (payload.info && typeof payload.info === "object") {
          if (
            typeof payload.info.duration === "number" &&
            Number.isFinite(payload.info.duration) &&
            payload.info.duration > 0
          ) {
            ytDurationRef.current = payload.info.duration;
          }
          if (
            typeof payload.info.currentTime === "number" &&
            Number.isFinite(payload.info.currentTime)
          ) {
            const t = payload.info.currentTime;
            ytTimeRef.current = t;
            setPlayheadSec(t);
            setHasYtTelemetry(true);
            if (
              loopA !== null &&
              loopB !== null &&
              loopB > loopA + 0.08 &&
              t >= loopB
            ) {
              ytTimeRef.current = loopA;
              setPlayheadSec(loopA);
              sendYouTubeCommand("seekTo", [loopA, true]);
              sendYouTubeCommand("playVideo");
            }
          }
          if (
            typeof payload.info.playbackRate === "number" &&
            Number.isFinite(payload.info.playbackRate)
          ) {
            setPlaybackRate(payload.info.playbackRate);
          }
        }
      } catch {
        // Ignore non-JSON postMessage frames
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [isOpen, isYouTubeEmbed, loopA, loopB, sendYouTubeCommand]);

  const handleReplayFromTimestamp = useCallback(() => {
    if (!embedSpec || embedSpec.startSeconds === undefined) return;
    const startAt = embedSpec.startSeconds;
    if (embedSpec.kind === "video" && videoRef.current) {
      try {
        videoRef.current.currentTime = startAt;
        setPlayheadSec(startAt);
        videoRef.current.play()?.catch(() => {});
        return;
      } catch {
        // fallback to remount
      }
    }
    if (isYouTubeEmbed && !isLoading) {
      ytTimeRef.current = startAt;
      setPlayheadSec(startAt);
      sendYouTubeCommand("seekTo", [startAt, true]);
      sendYouTubeCommand("playVideo");
      return;
    }
    setIsLoading(true);
    setTimedOut(false);
    setReplayNonce((n) => n + 1);
  }, [embedSpec, isYouTubeEmbed, isLoading, sendYouTubeCommand]);

  const stepFrame = useCallback(
    (direction: -1 | 1) => {
      if (embedSpec?.kind === "video") {
        const v = videoRef.current;
        if (!v) return;
        v.pause();
        const duration = Number.isFinite(v.duration) ? v.duration : Infinity;
        const next = Math.max(
          0,
          Math.min(duration, v.currentTime + direction * FRAME_STEP_SECONDS),
        );
        v.currentTime = next;
        setPlayheadSec(next);
        return;
      }
      if (isYouTubeEmbed) {
        sendYouTubeCommand("pauseVideo");
        const next = Math.max(
          0,
          Math.min(
            ytDurationRef.current,
            ytTimeRef.current + direction * FRAME_STEP_SECONDS,
          ),
        );
        ytTimeRef.current = next;
        setPlayheadSec(next);
        sendYouTubeCommand("seekTo", [next, true]);
      }
    },
    [embedSpec?.kind, isYouTubeEmbed, sendYouTubeCommand],
  );

  const handleSelectRate = useCallback(
    (rate: number) => {
      setPlaybackRate(rate);
      if (videoRef.current) {
        videoRef.current.playbackRate = rate;
      } else if (isYouTubeEmbed) {
        sendYouTubeCommand("setPlaybackRate", [rate]);
      }
    },
    [isYouTubeEmbed, sendYouTubeCommand],
  );

  const handleCycleAbLoop = useCallback(() => {
    const current =
      embedSpec?.kind === "video"
        ? videoRef.current?.currentTime ?? playheadSec
        : ytTimeRef.current || playheadSec;

    if (loopA === null) {
      setLoopA(current);
      setLoopB(null);
      return;
    }
    if (loopB === null) {
      if (current > loopA + 0.1) {
        setLoopB(current);
        if (embedSpec?.kind === "video" && videoRef.current) {
          videoRef.current.currentTime = loopA;
          videoRef.current.play()?.catch(() => {});
        } else if (isYouTubeEmbed) {
          ytTimeRef.current = loopA;
          sendYouTubeCommand("seekTo", [loopA, true]);
          sendYouTubeCommand("playVideo");
        }
      } else {
        setLoopA(current);
      }
      return;
    }
    setLoopA(null);
    setLoopB(null);
  }, [embedSpec?.kind, isYouTubeEmbed, loopA, loopB, playheadSec, sendYouTubeCommand]);

  const handleCopyTimestampLink = useCallback(async () => {
    if (!safeExternalUrl) return;
    const current =
      embedSpec?.kind === "video"
        ? videoRef.current?.currentTime ?? playheadSec
        : hasYtTelemetry
          ? ytTimeRef.current || playheadSec
          : embedSpec?.startSeconds ?? 0;
    const targetUrl =
      buildTimestampedVideoUrl(safeExternalUrl, current) || safeExternalUrl;
    const ok = await copyTextWithFallback(targetUrl);
    if (ok) {
      setCopiedTimestamp(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedTimestamp(false);
        copyTimerRef.current = null;
      }, 2000);
    }
  }, [safeExternalUrl, embedSpec, playheadSec, hasYtTelemetry]);

  useEffect(() => {
    if (!isOpen || !supportsFrameControls) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === ",") {
        e.preventDefault();
        stepFrame(-1);
      } else if (e.key === ".") {
        e.preventDefault();
        stepFrame(1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, supportsFrameControls, stepFrame]);

  // 7-second iframe timeout recovery (prevents stuck black spinner if host blocks framing)
  useEffect(() => {
    if (
      !isOpen ||
      !embedSpec ||
      bypassIframe ||
      embedSpec.kind !== "iframe" ||
      !isLoading
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      setTimedOut(true);
    }, IFRAME_LOAD_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [isOpen, embedSpec, bypassIframe, isLoading, replayNonce]);

  const handleClose = useCallback(() => {
    closeVideo();
  }, [closeVideo]);

  useModalBehavior(isOpen, handleClose, containerRef, {
    enableBackClose: true,
  });

  const { handleProps } = useSwipeSheet({
    sheetRef: containerRef,
    backdropRef,
    onClose: handleClose,
    enabled: isOpen,
    mobileOnly: true,
  });

  if (!isOpen) return null;

  const showEmbed = Boolean(embedSpec) && !hasMediaError && !bypassIframe;
  const layout = embedSpec?.layout || "landscape";
  const providerLabel = embedSpec
    ? PROVIDER_LABELS[embedSpec.provider] || embedSpec.provider
    : null;
  const hasStartTimestamp =
    showEmbed &&
    Boolean(embedSpec) &&
    embedSpec?.startSeconds !== undefined &&
    embedSpec.startSeconds > 0;
  const canTrackTimestamp = embedSpec?.kind === "video" || hasYtTelemetry;

  const frameSizeClass =
    !showEmbed
      ? "w-full max-w-md min-h-[320px]"
      : layout === "portrait"
        ? "w-full max-w-[420px] h-[82dvh] max-h-[820px]"
        : layout === "card"
          ? "w-full max-w-[520px] h-[80dvh] max-h-[760px]"
          : "w-full max-w-4xl";

  return (
    <div
      className="fixed inset-0 z-[260] flex items-end sm:items-center justify-center pointer-events-auto p-0 sm:p-6 lg:p-10"
      role="dialog"
      aria-modal="true"
      aria-label={playingVideoTitle || "Video Proof Player"}
    >
      <div
        ref={backdropRef}
        className="absolute inset-0 bg-black/90 sm:backdrop-blur-md touch-none asr-backdrop-in"
        onClick={handleClose}
        aria-hidden="true"
      />

      <div
        ref={containerRef}
        tabIndex={-1}
        className={cn(
          "relative mx-auto overflow-hidden flex flex-col pointer-events-auto bg-[#050507] text-white rounded-t-3xl sm:rounded-2xl border-t sm:border border-white/[0.08] shadow-[0_25px_80px_rgba(0,0,0,0.75)] outline-none asr-sheet-in sm:asr-dialog-in pb-[env(safe-area-inset-bottom,0px)] sm:pb-0",
          frameSizeClass,
        )}
      >
        {/* Top Controls Bar */}
        <div
          {...handleProps}
          className="flex flex-col px-4 pt-2.5 sm:pt-3 pb-3 border-b border-white/[0.08] bg-[#050507] shrink-0 touch-none sm:touch-auto"
        >
          <div className="sm:hidden flex justify-center pb-2">
            <div className="w-10 h-1 rounded-full bg-white/20" />
          </div>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-display text-xs sm:text-sm font-black uppercase tracking-wider truncate text-white">
                {playingVideoTitle || "Video Proof"}
              </div>
              {providerLabel && embedSpec && (
                <div className="text-[10px] font-mono uppercase tracking-widest text-zinc-400">
                  {providerLabel}
                  {embedSpec.startSeconds !== undefined
                    ? embedSpec.endSeconds !== undefined
                      ? ` · ${formatMediaTimestamp(embedSpec.startSeconds)}–${formatMediaTimestamp(embedSpec.endSeconds)}`
                      : ` · STARTS AT ${formatMediaTimestamp(embedSpec.startSeconds)}`
                    : ""}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {hasStartTimestamp && embedSpec?.startSeconds !== undefined && (
                <button
                  type="button"
                  onClick={handleReplayFromTimestamp}
                  title={`Replay from ${formatMediaTimestamp(embedSpec.startSeconds)}`}
                  className="hidden sm:inline-flex min-h-[44px] px-3 rounded-xl border border-purple-500/35 bg-purple-500/15 hover:bg-purple-500/25 text-purple-200 hover:text-white text-[11px] font-mono font-black uppercase tracking-wider items-center justify-center gap-1.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500 cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw size={13} />
                  <span>{formatMediaTimestamp(embedSpec.startSeconds)}</span>
                </button>
              )}
              {safeExternalUrl && (
                <a
                  href={safeExternalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-w-[44px] min-h-[44px] px-3 rounded-xl border border-white/15 bg-white/5 hover:bg-white/15 text-zinc-200 hover:text-white text-[11px] font-bold uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500 whitespace-nowrap"
                >
                  <span className="hidden sm:inline">Open source</span>
                  <ExternalLink size={14} />
                </a>
              )}
              <button
                type="button"
                onClick={handleClose}
                aria-label="Close video"
                className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center bg-white/5 text-zinc-200 hover:bg-white/15 hover:text-white transition-colors border border-white/10 outline-none focus-visible:ring-2 focus-visible:ring-purple-500 cursor-pointer"
              >
                <X size={18} strokeWidth={2.5} />
              </button>
            </div>
          </div>
        </div>

        {/* Media Viewport */}
        {showEmbed && embedSpec ? (
          <>
            <div
              className={cn(
                "relative w-full bg-black flex items-center justify-center overflow-hidden",
                layout === "landscape" ? "aspect-video" : "flex-1 min-h-0",
              )}
            >
              {isLoading && (
                <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 p-6 text-center bg-black/80">
                  <Loader2 className="w-7 h-7 animate-spin text-purple-400" />
                  <span className="text-xs font-bold uppercase tracking-widest text-zinc-300">
                    {timedOut ? "Taking longer than expected" : "Loading video"}
                  </span>
                  {timedOut && safeExternalUrl && (
                    <a
                      href={safeExternalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1 px-4 py-2 rounded-xl bg-white text-black text-xs font-black uppercase tracking-wider hover:bg-zinc-200 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      Open source directly <ExternalLink size={13} />
                    </a>
                  )}
                </div>
              )}

              {embedSpec.kind === "video" ? (
                <video
                  ref={videoRef}
                  key={`${embedSpec.src}#${replayNonce}`}
                  src={embedSpec.src}
                  controls
                  autoPlay
                  playsInline
                  preload="metadata"
                  onLoadedData={(e) => {
                    setIsLoading(false);
                    e.currentTarget.playbackRate = playbackRate;
                  }}
                  onCanPlay={() => setIsLoading(false)}
                  onTimeUpdate={(e) => {
                    const t = e.currentTarget.currentTime;
                    if (
                      loopA !== null &&
                      loopB !== null &&
                      loopB > loopA + 0.08 &&
                      t >= loopB
                    ) {
                      e.currentTarget.currentTime = loopA;
                      setPlayheadSec(loopA);
                      return;
                    }
                    setPlayheadSec(t);
                  }}
                  onError={() => {
                    setIsLoading(false);
                    setHasMediaError(true);
                  }}
                  className={cn(
                    "w-full h-full object-contain bg-black transition-opacity duration-300",
                    isLoading ? "opacity-0" : "opacity-100",
                  )}
                />
              ) : (
                <iframe
                  ref={iframeRef}
                  key={`${embedSpec.src}#${replayNonce}`}
                  onLoad={() => {
                    setIsLoading(false);
                    setTimedOut(false);
                    if (isYouTubeEmbed) {
                      initiateYouTubeHandshake();
                      window.setTimeout(initiateYouTubeHandshake, 350);
                    }
                  }}
                  onError={() => {
                    setIsLoading(false);
                    setHasMediaError(true);
                  }}
                  className={cn(
                    "w-full h-full border-0 transition-opacity duration-300",
                    isLoading ? "opacity-0" : "opacity-100",
                  )}
                  src={embedSpec.src}
                  title={playingVideoTitle || `${providerLabel || embedSpec.provider} video player`}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                  allowFullScreen
                  referrerPolicy="strict-origin-when-cross-origin"
                />
              )}
            </div>

            {supportsFrameControls && isAuditOpen && (
              <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-t border-white/[0.08] bg-zinc-950/95">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => stepFrame(-1)}
                    title="Previous frame (,)"
                    aria-label="Step back 1 frame"
                    className="min-h-[44px] sm:min-h-[38px] px-2.5 rounded-lg border border-white/10 bg-white/5 hover:bg-white/15 text-zinc-200 text-[11px] font-mono font-bold inline-flex items-center gap-1 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500 cursor-pointer whitespace-nowrap"
                  >
                    <ChevronLeft size={14} />
                    <span>1F</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => stepFrame(1)}
                    title="Next frame (.)"
                    aria-label="Step forward 1 frame"
                    className="min-h-[44px] sm:min-h-[38px] px-2.5 rounded-lg border border-white/10 bg-white/5 hover:bg-white/15 text-zinc-200 text-[11px] font-mono font-bold inline-flex items-center gap-1 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500 cursor-pointer whitespace-nowrap"
                  >
                    <span>1F</span>
                    <ChevronRight size={14} />
                  </button>
                  {canTrackTimestamp && (
                    <>
                      <button
                        type="button"
                        onClick={handleCycleAbLoop}
                        title={
                          loopA === null
                            ? "Set A/B loop start point"
                            : loopB === null
                              ? "Set A/B loop end point"
                              : "Clear A/B loop"
                        }
                        className={cn(
                          "min-h-[44px] sm:min-h-[38px] px-2.5 rounded-lg border text-[11px] font-mono font-bold inline-flex items-center gap-1 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500 cursor-pointer whitespace-nowrap",
                          loopA !== null && loopB !== null
                            ? "bg-purple-600 text-white border-purple-500"
                            : loopA !== null
                              ? "bg-purple-500/20 text-purple-200 border-purple-500/45"
                              : "bg-white/5 hover:bg-white/15 text-zinc-200 border-white/10",
                        )}
                      >
                        <Repeat size={12} />
                        <span>
                          {loopA === null
                            ? "Set A"
                            : loopB === null
                              ? `A ${loopA.toFixed(1)}s → B`
                              : `${loopA.toFixed(1)}–${loopB.toFixed(1)}s`}
                        </span>
                      </button>
                      {safeExternalUrl && (
                        <button
                          type="button"
                          onClick={handleCopyTimestampLink}
                          title={`Copy video link at ${formatMediaTimestamp(playheadSec)}`}
                          className={cn(
                            "min-h-[44px] sm:min-h-[38px] px-2.5 rounded-lg border text-[11px] font-mono font-bold inline-flex items-center gap-1 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500 cursor-pointer whitespace-nowrap",
                            copiedTimestamp
                              ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                              : "bg-white/5 hover:bg-white/15 text-zinc-200 border-white/10",
                          )}
                        >
                          {copiedTimestamp ? (
                            <Check size={12} className="text-emerald-400" />
                          ) : (
                            <Link2 size={12} />
                          )}
                          <span>
                            {copiedTimestamp
                              ? "Copied"
                              : `@ ${formatMediaTimestamp(playheadSec)}`}
                          </span>
                        </button>
                      )}
                      <span className="ml-1 text-[11px] font-mono font-bold tabular-nums text-zinc-400 whitespace-nowrap">
                        {playheadSec.toFixed(2)}s
                      </span>
                    </>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  {PLAYBACK_RATES.map((rate) => {
                    const active = playbackRate === rate;
                    return (
                      <button
                        key={rate}
                        type="button"
                        onClick={() => handleSelectRate(rate)}
                        className={cn(
                          "min-h-[44px] sm:min-h-[38px] px-2.5 rounded-lg text-[11px] font-mono font-bold transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500 cursor-pointer border whitespace-nowrap",
                          active
                            ? "bg-purple-600 text-white border-purple-500"
                            : "bg-white/5 hover:bg-white/15 text-zinc-300 border-white/10",
                        )}
                      >
                        {rate}x
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-8 sm:p-10 bg-zinc-950">
            <div className="w-14 h-14 rounded-2xl bg-purple-500/15 border border-purple-500/30 flex items-center justify-center text-purple-300 mb-5">
              {safeExternalUrl ? <ExternalLink size={24} /> : <AlertTriangle size={24} />}
            </div>
            <h3 className="font-display text-lg font-black uppercase tracking-wide text-white mb-2">
              {safeExternalUrl
                ? providerLabel
                  ? `Watch on ${providerLabel}`
                  : "Open Video Externally"
                : "Invalid Video Link"}
            </h3>
            <p className="text-sm text-zinc-400 mb-6 max-w-xs leading-relaxed">
              {safeExternalUrl
                ? bypassIframe && providerLabel
                  ? `${providerLabel} restricts inline playback here. Open the verified clip directly.`
                  : "This host cannot be embedded inline. Open the original clip in a new tab."
                : "This video URL is malformed or uses an unsupported protocol."}
            </p>
            {safeExternalUrl && (
              <a
                href={safeExternalUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={handleClose}
                className="min-h-[44px] px-6 py-3 bg-purple-600 hover:bg-purple-500 text-white font-display font-black uppercase tracking-wider text-xs rounded-xl transition-colors inline-flex items-center gap-2 shadow-lg"
              >
                <span>
                  {providerLabel ? `Open on ${providerLabel}` : "Open in Browser"}
                </span>
                <ExternalLink size={14} />
              </a>
            )}
          </div>
        )}

        {/* Mobile Thumb-Zone Action Bar */}
        <div className="sm:hidden flex items-center gap-2 px-4 py-3 border-t border-white/[0.08] bg-[#050507] shrink-0">
          {showEmbed && supportsFrameControls && (
            <button
              type="button"
              onClick={() => setIsAuditOpen((v) => !v)}
              aria-expanded={isAuditOpen}
              className={cn(
                "min-h-[44px] px-3.5 rounded-xl border text-xs font-mono font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500 cursor-pointer whitespace-nowrap",
                isAuditOpen
                  ? "bg-purple-600/20 border-purple-500/45 text-purple-200"
                  : "bg-white/[0.05] border-white/12 text-zinc-200 active:bg-white/15",
              )}
            >
              <SlidersHorizontal size={13} className="text-purple-400 shrink-0" />
              <span>Audit</span>
            </button>
          )}
          {hasStartTimestamp && embedSpec?.startSeconds !== undefined && (
            <button
              type="button"
              onClick={handleReplayFromTimestamp}
              className="flex-1 min-h-[44px] px-3 rounded-xl border border-purple-500/35 bg-purple-500/15 active:bg-purple-500/25 text-purple-200 text-xs font-mono font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500 cursor-pointer whitespace-nowrap"
            >
              <RotateCcw size={14} />
              <span>Replay {formatMediaTimestamp(embedSpec.startSeconds)}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleClose}
            className={cn(
              "min-h-[44px] px-4 rounded-xl bg-white/10 active:bg-white/20 text-white text-xs font-display font-black uppercase tracking-wider inline-flex items-center justify-center transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500 cursor-pointer whitespace-nowrap",
              hasStartTimestamp ? "w-auto min-w-[88px]" : "flex-1",
            )}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
