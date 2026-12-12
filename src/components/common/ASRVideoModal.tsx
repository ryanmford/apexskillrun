import React, { useEffect, useState, useCallback, useRef, useId } from "react";
import { createPortal } from "react-dom";
import {
  X,
  ExternalLink,
  Loader2,
  AlertTriangle,
  RotateCcw,
  Copy,
  Play,
  Check,
} from "lucide-react";
import { useAppStore } from "../../store/useAppStore";
import {
  cn,
  copyTextWithFallback,
  formatMediaTimestamp,
  isSafeHttpUrl,
  resolveVideoEmbed,
  resolveVideoThumbnailUrl,
  shouldBypassVideoIframe,
} from "../../lib/asr-utils";
import { useModalBehavior } from "../../hooks/useModalBehavior";
import { useSwipeSheet } from "../../hooks/useSwipeSheet";

const IFRAME_LOAD_TIMEOUT_MS = 7000;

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
  const [copiedSourceLink, setCopiedSourceLink] = useState(false);
  const [failedPosterUrl, setFailedPosterUrl] = useState<string | null>(null);

  const titleId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const copySourceTimerRef = useRef<number | null>(null);

  const isOpen = Boolean(playingVideoUrl);
  const safeExternalUrl = isSafeHttpUrl(playingVideoUrl) ? playingVideoUrl! : null;
  const embedSpec = resolveVideoEmbed(safeExternalUrl);
  const fallbackPosterUrl = resolveVideoThumbnailUrl(safeExternalUrl, "lg");
  const bypassIframe = shouldBypassVideoIframe(embedSpec);
  const isYouTubeEmbed =
    !bypassIframe &&
    embedSpec?.kind === "iframe" &&
    embedSpec.provider === "youtube";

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

  useEffect(() => {
    return () => {
      if (copySourceTimerRef.current !== null) {
        window.clearTimeout(copySourceTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (playingVideoUrl) {
      setIsLoading(true);
      setHasMediaError(false);
      setTimedOut(false);
      setReplayNonce(0);
      setCopiedSourceLink(false);
    }
  }, [playingVideoUrl]);

  const handleReplayFromTimestamp = useCallback(() => {
    if (!embedSpec || embedSpec.startSeconds === undefined) return;
    const startAt = embedSpec.startSeconds;
    if (embedSpec.kind === "video" && videoRef.current) {
      try {
        videoRef.current.currentTime = startAt;
        videoRef.current.play()?.catch(() => {});
        return;
      } catch {
        // fallback to remount
      }
    }
    if (isYouTubeEmbed && !isLoading) {
      sendYouTubeCommand("seekTo", [startAt, true]);
      sendYouTubeCommand("playVideo");
      return;
    }
    setIsLoading(true);
    setTimedOut(false);
    setReplayNonce((n) => n + 1);
  }, [embedSpec, isYouTubeEmbed, isLoading, sendYouTubeCommand]);

  const handleCopySourceLink = useCallback(async () => {
    if (!safeExternalUrl) return;
    const ok = await copyTextWithFallback(safeExternalUrl);
    if (ok) {
      setCopiedSourceLink(true);
      if (copySourceTimerRef.current !== null) {
        window.clearTimeout(copySourceTimerRef.current);
      }
      copySourceTimerRef.current = window.setTimeout(() => {
        setCopiedSourceLink(false);
        copySourceTimerRef.current = null;
      }, 2000);
    }
  }, [safeExternalUrl]);

  // 7-second iframe timeout recovery (prevents stuck black spinner if host blocks framing)
  useEffect(() => {
    if (
      !isOpen ||
      !embedSpec ||
      bypassIframe ||
      embedSpec.kind !== "iframe" ||
      !isLoading ||
      hasMediaError
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      setTimedOut(true);
    }, IFRAME_LOAD_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [isOpen, embedSpec, bypassIframe, isLoading, hasMediaError, replayNonce]);

  const handleClose = useCallback(() => {
    closeVideo();
  }, [closeVideo]);

  useModalBehavior(isOpen, handleClose, containerRef, {
    enableBackClose: true,
    kind: "video",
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

  const frameSizeClass =
    !showEmbed
      ? "w-full max-w-md min-h-[320px]"
      : layout === "portrait"
        ? "w-full max-w-[420px] h-[82dvh] max-h-[820px]"
        : layout === "card"
          ? "w-full max-w-[520px] h-[80dvh] max-h-[760px]"
          : "w-full max-w-4xl";

  const modalNode = (
    <div
      className="fixed inset-0 z-[260] flex items-end sm:items-center justify-center pointer-events-auto p-0 sm:p-6 lg:p-10"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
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
              <div
                id={titleId}
                className="font-display text-xs sm:text-sm font-black uppercase tracking-wider truncate text-white"
              >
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
                  className="hidden sm:inline-flex min-h-[44px] px-3 rounded-xl border border-blue-500/35 bg-blue-500/15 hover:bg-blue-500/25 text-blue-200 hover:text-white text-[11px] font-mono font-black uppercase tracking-wider items-center justify-center gap-1.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer whitespace-nowrap"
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
                  className="min-w-[44px] min-h-[44px] px-3 rounded-xl border border-white/15 bg-white/5 hover:bg-white/15 text-zinc-200 hover:text-white text-[11px] font-bold uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap"
                >
                  <span className="hidden sm:inline">Open source</span>
                  <ExternalLink size={14} />
                </a>
              )}
              <button
                type="button"
                onClick={handleClose}
                aria-label="Close video"
                className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center bg-white/5 text-zinc-200 hover:bg-white/15 hover:text-white transition-colors border border-white/10 outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer"
              >
                <X size={18} strokeWidth={2.5} />
              </button>
            </div>
          </div>
        </div>

        {/* Media Viewport */}
        {showEmbed && embedSpec ? (
          <div
            className={cn(
              "relative w-full bg-black flex items-center justify-center overflow-hidden",
              layout === "landscape" ? "aspect-video" : "flex-1 min-h-0",
            )}
          >
            {isLoading && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 p-6 text-center bg-black/80">
                <Loader2 className="w-7 h-7 animate-spin text-blue-400" />
                <span className="text-xs font-bold uppercase tracking-widest text-zinc-300">
                  {timedOut ? "Taking longer than expected" : "Loading video"}
                </span>
                {(timedOut ||
                  embedSpec.provider === "gdrive-file" ||
                  embedSpec.provider === "gdrive-folder") &&
                  safeExternalUrl && (
                    <a
                      href={safeExternalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1 min-h-[44px] px-4 py-2 rounded-xl bg-white text-black text-xs font-black uppercase tracking-wider hover:bg-zinc-200 transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                    >
                      <span>
                        {embedSpec.provider === "gdrive-file" ||
                        embedSpec.provider === "gdrive-folder"
                          ? "Open in Drive"
                          : "Open source directly"}
                      </span>
                      <ExternalLink size={13} />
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
                onLoadedData={() => setIsLoading(false)}
                onCanPlay={() => setIsLoading(false)}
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
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-6 sm:p-8 bg-zinc-950">
            {safeExternalUrl &&
            fallbackPosterUrl &&
            failedPosterUrl !== fallbackPosterUrl ? (
              <a
                href={safeExternalUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={handleClose}
                aria-label={
                  providerLabel
                    ? `Open video on ${providerLabel}`
                    : "Open video in browser"
                }
                className="group/ext relative w-full aspect-video rounded-xl overflow-hidden bg-black border border-white/[0.1] mb-5 flex items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                <img
                  src={fallbackPosterUrl}
                  alt={playingVideoTitle || "Video preview"}
                  referrerPolicy="no-referrer"
                  onError={() => setFailedPosterUrl(fallbackPosterUrl)}
                  className="absolute inset-0 w-full h-full object-cover transition-transform duration-300 group-hover/ext:scale-[1.02]"
                />
                <span
                  aria-hidden="true"
                  className="absolute inset-0 bg-black/30 group-hover/ext:bg-black/20 transition-colors"
                />
                <span
                  aria-hidden="true"
                  className="relative z-10 w-14 h-14 rounded-full bg-black/75 group-hover/ext:bg-blue-600 border border-white/25 flex items-center justify-center text-white shadow-2xl transition-all duration-150 group-hover/ext:scale-105"
                >
                  <Play size={22} className="fill-current ml-0.5" />
                </span>
              </a>
            ) : (
              <div className="w-14 h-14 rounded-2xl bg-blue-500/15 border border-blue-500/30 flex items-center justify-center text-blue-300 mb-5">
                {safeExternalUrl ? <ExternalLink size={24} /> : <AlertTriangle size={24} />}
              </div>
            )}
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
              <div className="flex flex-wrap items-center justify-center gap-2.5 w-full">
                <a
                  href={safeExternalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={handleClose}
                  className="min-h-[44px] px-5 py-3 bg-blue-600 hover:bg-blue-500 text-white font-display font-black uppercase tracking-wider text-xs rounded-xl transition-colors inline-flex items-center justify-center gap-2 shadow-lg"
                >
                  <span>
                    {providerLabel ? `Open on ${providerLabel}` : "Open in Browser"}
                  </span>
                  <ExternalLink size={14} />
                </a>
                <button
                  type="button"
                  onClick={() => void handleCopySourceLink()}
                  className={cn(
                    "min-h-[44px] px-4 py-3 rounded-xl border font-mono text-xs font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                    copiedSourceLink
                      ? "bg-emerald-500/20 border-emerald-500/40 text-emerald-300"
                      : "bg-white/[0.06] hover:bg-white/[0.12] border-white/15 text-zinc-200",
                  )}
                >
                  {copiedSourceLink ? <Check size={14} /> : <Copy size={14} />}
                  <span>{copiedSourceLink ? "Copied" : "Copy Link"}</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Mobile Thumb-Zone Action Bar */}
        <div className="sm:hidden flex items-center gap-2 px-4 py-3 border-t border-white/[0.08] bg-[#050507] shrink-0">
          {hasStartTimestamp && embedSpec?.startSeconds !== undefined && (
            <button
              type="button"
              onClick={handleReplayFromTimestamp}
              className="flex-1 min-h-[44px] px-3 rounded-xl border border-blue-500/35 bg-blue-500/15 active:bg-blue-500/25 text-blue-200 text-xs font-mono font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer whitespace-nowrap"
            >
              <RotateCcw size={14} />
              <span>Replay {formatMediaTimestamp(embedSpec.startSeconds)}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleClose}
            className={cn(
              "min-h-[44px] px-4 rounded-xl bg-white/10 active:bg-white/20 text-white text-xs font-display font-black uppercase tracking-wider inline-flex items-center justify-center transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer whitespace-nowrap",
              hasStartTimestamp ? "w-auto min-w-[88px]" : "flex-1",
            )}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined"
    ? createPortal(modalNode, document.body)
    : modalNode;
};
