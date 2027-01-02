import React, { useEffect, useState, useCallback, useRef, useId } from "react";
import { createPortal } from "react-dom";
import {
  X,
  ArrowUpRight,
  Loader2,
  AlertTriangle,
  RotateCcw,
  Copy,
  Play,
  Check,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { useAppStore } from "../../store/useAppStore";
import {
  cn,
  formatMediaTimestamp,
  getCachedDriveVideoAspect,
  isSafeHttpUrl,
  prefetchDriveVideoAspect,
  recordDriveVideoAspect,
  resolveVideoEmbed,
  resolveVideoThumbnailUrl,
  shouldBypassVideoIframe,
  type VideoEmbedProvider,
} from "../../lib/asr-utils";
import { Z_LAYER } from "../../lib/z-layers";
import { useModalBehavior } from "../../hooks/useModalBehavior";
import { useShareAction } from "../../hooks/useShareAction";
import { useSwipeSheet } from "../../hooks/useSwipeSheet";
import { VideoPinchZoomStage } from "./VideoPinchZoomStage";

const IFRAME_LOAD_TIMEOUT_MS = 7000;
const YT_HANDSHAKE_RETRY_MS = [150, 400, 900, 1800] as const;
const YT_TRUSTED_ORIGINS = new Set([
  "https://www.youtube-nocookie.com",
  "https://www.youtube.com",
]);

const PROVIDER_LABELS: Record<VideoEmbedProvider, string> = {
  youtube: "YouTube",
  instagram: "Instagram",
  "gdrive-file": "Google Drive",
  "gdrive-folder": "Google Drive",
  vimeo: "Vimeo",
  tiktok: "TikTok",
  loom: "Loom",
  streamable: "Streamable",
  skool: "Skool",
  icloud: "iCloud",
  "google-docs": "Google Docs",
  direct: "Direct Video",
};

export const ASRVideoModal = () => {
  const playingVideoUrl = useAppStore((s) => s.playingVideoUrl);
  const playingVideoTitle = useAppStore((s) => s.playingVideoTitle);
  const playingVideoQueue = useAppStore((s) => s.playingVideoQueue);
  const playingVideoQueueIndex = useAppStore((s) => s.playingVideoQueueIndex);
  const stepVideoQueue = useAppStore((s) => s.stepVideoQueue);
  const closeVideo = useAppStore((s) => s.closeVideo);

  const [isLoading, setIsLoading] = useState(true);
  const [hasMediaError, setHasMediaError] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [replayNonce, setReplayNonce] = useState(0);
  const sourceLinkShare = useShareAction(2000);
  const { reset: resetSourceLinkShare, triggerCopy: triggerCopySourceLink } =
    sourceLinkShare;
  const [failedPosterUrl, setFailedPosterUrl] = useState<string | null>(null);
  const [slowMo, setSlowMo] = useState(false);
  const [isVideoZoomed, setIsVideoZoomed] = useState(false);
  const [probedDriveLayout, setProbedDriveLayout] = useState<{
    url: string;
    layout: "portrait" | "landscape";
  } | null>(null);

  const titleId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const ytReadyRef = useRef(false);
  const ytHandshakeTimersRef = useRef<number[]>([]);
  const queueTouchStartXRef = useRef<number | null>(null);

  const isOpen = Boolean(playingVideoUrl);
  const hasQueue = playingVideoQueue.length > 1;
  const activeQueueItem = hasQueue ? playingVideoQueue[playingVideoQueueIndex] : null;
  const safeExternalUrl = isSafeHttpUrl(playingVideoUrl) ? playingVideoUrl! : null;
  const embedSpec = resolveVideoEmbed(safeExternalUrl);
  const fallbackPosterUrl = resolveVideoThumbnailUrl(safeExternalUrl, "lg");
  const driveProbePosterUrl =
    embedSpec?.provider === "gdrive-file"
      ? resolveVideoThumbnailUrl(safeExternalUrl, "sm")
      : null;
  const bypassIframe = shouldBypassVideoIframe(embedSpec);
  const isYouTubeEmbed =
    !bypassIframe &&
    embedSpec?.kind === "iframe" &&
    embedSpec.provider === "youtube";
  const isGoogleDriveEmbed =
    !bypassIframe &&
    embedSpec?.kind === "iframe" &&
    (embedSpec.provider === "gdrive-file" || embedSpec.provider === "gdrive-folder");
  const supportsSlowMo =
    Boolean(embedSpec) &&
    !hasMediaError &&
    !bypassIframe &&
    (embedSpec?.kind === "video" || isYouTubeEmbed);

  const clearYtHandshakeTimers = useCallback(() => {
    for (const id of ytHandshakeTimersRef.current) {
      window.clearTimeout(id);
    }
    ytHandshakeTimersRef.current = [];
  }, []);

  const sendYouTubeListeningHandshake = useCallback(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(
        JSON.stringify({
          event: "listening",
          id: 1,
          channel: "widget",
        }),
        "*",
      );
    } catch {
      // Ignore cross-origin postMessage errors
    }
  }, []);

  const scheduleYouTubeHandshake = useCallback(() => {
    clearYtHandshakeTimers();
    ytReadyRef.current = false;
    sendYouTubeListeningHandshake();
    ytHandshakeTimersRef.current = YT_HANDSHAKE_RETRY_MS.map((delay) =>
      window.setTimeout(() => {
        if (!ytReadyRef.current) {
          sendYouTubeListeningHandshake();
        }
      }, delay),
    );
  }, [clearYtHandshakeTimers, sendYouTubeListeningHandshake]);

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
      clearYtHandshakeTimers();
    };
  }, [clearYtHandshakeTimers]);

  useEffect(() => {
    if (playingVideoUrl) {
      setIsLoading(true);
      setHasMediaError(false);
      setTimedOut(false);
      setReplayNonce(0);
      resetSourceLinkShare();
      setFailedPosterUrl(null);
      setSlowMo(false);
      setIsVideoZoomed(false);
      ytReadyRef.current = false;
      clearYtHandshakeTimers();
    }
  }, [playingVideoUrl, clearYtHandshakeTimers, resetSourceLinkShare]);

  // Background-probe adjacent Google Drive queue clips so stepping has 0ms orientation shift
  useEffect(() => {
    if (!isOpen || !hasQueue) return;
    const len = playingVideoQueue.length;
    const prevItem = playingVideoQueue[(playingVideoQueueIndex - 1 + len) % len];
    const nextItem = playingVideoQueue[(playingVideoQueueIndex + 1) % len];
    prefetchDriveVideoAspect(nextItem?.url);
    prefetchDriveVideoAspect(prevItem?.url);
  }, [isOpen, hasQueue, playingVideoQueue, playingVideoQueueIndex]);

  // Listen for YouTube IFrame JS API readiness so handshake retries stop immediately once connected
  useEffect(() => {
    if (!isOpen || !isYouTubeEmbed) return;
    const onMessage = (event: MessageEvent) => {
      if (!YT_TRUSTED_ORIGINS.has(event.origin)) return;
      if (iframeRef.current?.contentWindow && event.source !== iframeRef.current.contentWindow) {
        return;
      }
      let payload: unknown = event.data;
      if (typeof payload === "string") {
        try {
          payload = JSON.parse(payload);
        } catch {
          return;
        }
      }
      if (!payload || typeof payload !== "object") return;
      const evt = (payload as { event?: string }).event;
      if (evt === "onReady" || evt === "infoDelivery" || evt === "initialDelivery") {
        ytReadyRef.current = true;
        clearYtHandshakeTimers();
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      clearYtHandshakeTimers();
    };
  }, [isOpen, isYouTubeEmbed, clearYtHandshakeTimers]);

  // Probe Google Drive lh3 thumbnail natural dimensions to auto-detect 9:16 portrait vs 16:9 landscape
  useEffect(() => {
    if (
      !isOpen ||
      !safeExternalUrl ||
      bypassIframe ||
      embedSpec?.provider !== "gdrive-file" ||
      !driveProbePosterUrl
    ) {
      return;
    }

    const cached = getCachedDriveVideoAspect(safeExternalUrl);
    if (cached) {
      setProbedDriveLayout({ url: safeExternalUrl, layout: cached });
      return;
    }

    let cancelled = false;
    const probe = new Image();
    probe.referrerPolicy = "no-referrer";
    probe.onload = () => {
      if (cancelled) return;
      const nextLayout = recordDriveVideoAspect(
        safeExternalUrl,
        probe.naturalWidth,
        probe.naturalHeight,
      );
      if (nextLayout) {
        setProbedDriveLayout({ url: safeExternalUrl, layout: nextLayout });
      }
    };
    probe.onerror = () => {
      // Fall back cleanly to chrome-safe landscape floor
    };
    probe.src = driveProbePosterUrl;

    return () => {
      cancelled = true;
      probe.onload = null;
      probe.onerror = null;
    };
  }, [isOpen, safeExternalUrl, bypassIframe, embedSpec?.provider, driveProbePosterUrl]);

  const handleToggleSlowMo = useCallback(() => {
    const nextSlow = !slowMo;
    const nextRate = nextSlow ? 0.5 : 1;
    setSlowMo(nextSlow);
    if (embedSpec?.kind === "video" && videoRef.current) {
      try {
        videoRef.current.playbackRate = nextRate;
      } catch {
        // ignore unsupported playback rate
      }
    } else if (isYouTubeEmbed) {
      sendYouTubeCommand("setPlaybackRate", [nextRate]);
    }
  }, [slowMo, embedSpec?.kind, isYouTubeEmbed, sendYouTubeCommand]);

  const handleRetryMedia = useCallback(() => {
    setHasMediaError(false);
    setTimedOut(false);
    setIsLoading(true);
    setSlowMo(false);
    setIsVideoZoomed(false);
    ytReadyRef.current = false;
    clearYtHandshakeTimers();
    setReplayNonce((n) => n + 1);
  }, [clearYtHandshakeTimers]);

  const handleReplayFromTimestamp = useCallback(() => {
    if (!embedSpec) return;
    const startAt = embedSpec.startSeconds ?? 0;
    if (embedSpec.kind === "video" && videoRef.current) {
      try {
        videoRef.current.currentTime = startAt;
        videoRef.current.play()?.catch(() => {});
        return;
      } catch {
        // fallback to remount
      }
    }
    if (isYouTubeEmbed && !isLoading && ytReadyRef.current) {
      sendYouTubeCommand("seekTo", [startAt, true]);
      sendYouTubeCommand("playVideo");
      return;
    }
    handleRetryMedia();
  }, [embedSpec, isYouTubeEmbed, isLoading, sendYouTubeCommand, handleRetryMedia]);

  const handleTogglePlayPause = useCallback(() => {
    if (embedSpec?.kind === "video" && videoRef.current) {
      if (videoRef.current.paused) {
        videoRef.current.play()?.catch(() => {});
      } else {
        videoRef.current.pause();
      }
    }
  }, [embedSpec?.kind]);

  // Keyboard shortcuts: queue stepping (Shift+←/→, P/N), slow-mo beta study (S), replay (R), and direct video play/pause (Space/K)
  useEffect(() => {
    if (!isOpen) return;
    const showInline = Boolean(embedSpec) && !hasMediaError && !bypassIframe;
    const onKeyDown = (e: KeyboardEvent) => {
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
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const lower = e.key.toLowerCase();

      if (hasQueue) {
        if ((e.shiftKey && e.key === "ArrowLeft") || (!e.shiftKey && lower === "p")) {
          e.preventDefault();
          stepVideoQueue(-1);
          return;
        }
        if ((e.shiftKey && e.key === "ArrowRight") || (!e.shiftKey && lower === "n")) {
          e.preventDefault();
          stepVideoQueue(1);
          return;
        }
      }

      if (e.shiftKey) return;

      if (supportsSlowMo && lower === "s") {
        e.preventDefault();
        handleToggleSlowMo();
        return;
      }

      if (showInline && lower === "r") {
        e.preventDefault();
        handleReplayFromTimestamp();
        return;
      }

      if (showInline && embedSpec?.kind === "video") {
        const isInteractiveControl =
          target === videoRef.current ||
          target?.tagName === "BUTTON" ||
          target?.tagName === "A";
        if (lower === "k" || (e.key === " " && !isInteractiveControl)) {
          e.preventDefault();
          handleTogglePlayPause();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    isOpen,
    hasQueue,
    stepVideoQueue,
    supportsSlowMo,
    handleToggleSlowMo,
    handleReplayFromTimestamp,
    handleTogglePlayPause,
    embedSpec,
    hasMediaError,
    bypassIframe,
  ]);

  const handleCopySourceLink = useCallback(async () => {
    if (!safeExternalUrl) return;
    await triggerCopySourceLink(safeExternalUrl);
  }, [safeExternalUrl, triggerCopySourceLink]);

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
    enabled: isOpen && !isVideoZoomed,
    mobileOnly: true,
  });

  if (!isOpen) return null;

  const showEmbed = Boolean(embedSpec) && !hasMediaError && !bypassIframe;
  const detectedDrive =
    safeExternalUrl && probedDriveLayout?.url === safeExternalUrl
      ? probedDriveLayout.layout
      : getCachedDriveVideoAspect(safeExternalUrl);
  const autoLayout: "landscape" | "portrait" | "card" =
    embedSpec?.provider === "gdrive-file" && detectedDrive
      ? detectedDrive
      : embedSpec?.layout || "landscape";

  const providerLabel = embedSpec
    ? PROVIDER_LABELS[embedSpec.provider] || embedSpec.provider
    : null;
  const isDocProvider = embedSpec?.provider === "google-docs";
  const hasStartTimestamp =
    showEmbed &&
    Boolean(embedSpec) &&
    embedSpec?.startSeconds !== undefined &&
    embedSpec.startSeconds > 0;
  const timestampLabel =
    hasStartTimestamp && embedSpec?.startSeconds !== undefined
      ? embedSpec.endSeconds !== undefined
        ? `${formatMediaTimestamp(embedSpec.startSeconds)}–${formatMediaTimestamp(embedSpec.endSeconds)}`
        : formatMediaTimestamp(embedSpec.startSeconds)
      : null;
  const activeLoaderPosterUrl =
    embedSpec?.provider === "gdrive-file"
      ? driveProbePosterUrl || fallbackPosterUrl
      : fallbackPosterUrl;

  const frameSizeClass = !showEmbed
    ? "w-full max-w-md max-h-[90dvh] rounded-t-3xl sm:rounded-2xl bg-[#09090b] border-t sm:border border-white/[0.1] pb-[var(--safe-bottom)] sm:pb-0"
    : cn(
        "w-full h-[100dvh] rounded-none sm:rounded-2xl bg-black border-0 sm:border sm:border-white/[0.08] pb-[var(--safe-bottom)] sm:pb-0",
        autoLayout === "portrait"
          ? "sm:max-w-[500px] sm:h-[92dvh] sm:max-h-[960px]"
          : autoLayout === "card"
            ? "sm:max-w-3xl sm:h-[88dvh] sm:max-h-[860px]"
            : "sm:max-w-6xl sm:h-[90dvh] sm:max-h-[900px]",
      );

  const externalLinkLabel = providerLabel ? `Open on ${providerLabel}` : "Open source";

  const modalNode = (
    <div
      data-asr-no-page-zoom="true"
      className={cn(
        "fixed inset-0 flex items-end sm:items-center justify-center pointer-events-auto p-0 sm:p-4 lg:p-5",
        Z_LAYER.LIGHTBOX,
      )}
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
          "relative mx-auto overflow-hidden flex flex-col pointer-events-auto text-white [color-scheme:dark] shadow-[0_25px_80px_rgba(0,0,0,0.85)] outline-none asr-sheet-in sm:asr-dialog-in",
          frameSizeClass,
        )}
      >
        {/* Compact Top Bar (Swipe Handle) */}
        <div
          {...handleProps}
          data-swipe-handle="true"
          className={cn(
            "flex flex-col shrink-0 touch-none",
            showEmbed
              ? "px-3 sm:px-4 pt-[max(0.625rem,calc(var(--safe-top)+0.375rem))] sm:pt-0 bg-black"
              : "px-4 pt-2.5 sm:pt-2 pb-1.5 border-b border-white/[0.08] bg-[#09090b]",
          )}
        >
          {!showEmbed && (
            <div className="sm:hidden flex justify-center pb-1.5">
              <div className="w-10 h-1 rounded-full bg-white/20" />
            </div>
          )}
          <div className="flex items-center justify-between gap-2 min-h-[44px]">
            <div
              id={titleId}
              className="min-w-0 font-display text-xs sm:text-sm font-black uppercase tracking-wider truncate text-white/95"
            >
              {playingVideoTitle || "Video Proof"}
            </div>

            <div className="flex items-center gap-0.5 shrink-0 -mr-1.5">
              {supportsSlowMo && (
                <button
                  type="button"
                  onClick={handleToggleSlowMo}
                  aria-pressed={slowMo}
                  title={slowMo ? "Return to 1x speed (S)" : "Study beta at 0.5x speed (S)"}
                  aria-label={slowMo ? "Return to 1x playback speed" : "Switch to 0.5x slow motion"}
                  className={cn(
                    "min-h-[44px] px-2.5 rounded-full text-[11px] font-mono font-black uppercase tracking-wider inline-flex items-center justify-center transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer whitespace-nowrap tabular-nums",
                    slowMo
                      ? "bg-blue-500/25 text-blue-300"
                      : "text-zinc-400 hover:text-white hover:bg-white/10",
                  )}
                >
                  {slowMo ? "0.5x" : "1x"}
                </button>
              )}
              {timestampLabel && embedSpec?.startSeconds !== undefined && (
                <button
                  type="button"
                  onClick={handleReplayFromTimestamp}
                  title={`Replay from ${formatMediaTimestamp(embedSpec.startSeconds)} (R)`}
                  aria-label={`Replay from ${formatMediaTimestamp(embedSpec.startSeconds)}`}
                  className="min-h-[44px] px-2.5 rounded-full text-blue-300 hover:text-white hover:bg-blue-500/20 text-[11px] font-mono font-black uppercase tracking-wider inline-flex items-center justify-center gap-1 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw size={13} strokeWidth={2.5} />
                  <span className="tabular-nums">{timestampLabel}</span>
                </button>
              )}
              {showEmbed && safeExternalUrl && (
                <a
                  href={safeExternalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={isGoogleDriveEmbed ? "Open in Google Drive" : externalLinkLabel}
                  aria-label={isGoogleDriveEmbed ? "Open in Google Drive" : externalLinkLabel}
                  className={cn(
                    "min-w-[44px] min-h-[44px] rounded-full inline-flex items-center justify-center gap-1 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap",
                    isGoogleDriveEmbed
                      ? "px-2.5 text-[11px] font-mono font-bold uppercase tracking-wider text-blue-400 hover:text-blue-200 hover:bg-white/10"
                      : "text-zinc-400 hover:text-white hover:bg-white/10",
                  )}
                >
                  {isGoogleDriveEmbed && <span>Drive</span>}
                  <ArrowUpRight size={17} strokeWidth={2.25} />
                </a>
              )}
              <button
                type="button"
                onClick={handleClose}
                aria-label="Close video"
                className="min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center text-zinc-300 hover:text-white hover:bg-white/10 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer"
              >
                <X size={19} strokeWidth={2.5} />
              </button>
            </div>
          </div>
        </div>

        {/* Media Viewport */}
        {showEmbed && embedSpec ? (
          <div className="relative flex-1 min-h-0 w-full bg-black flex items-center justify-center overflow-hidden touch-none">
            {isLoading && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 p-6 text-center bg-black/80">
                {activeLoaderPosterUrl && failedPosterUrl !== activeLoaderPosterUrl && (
                  <img
                    src={activeLoaderPosterUrl}
                    alt=""
                    aria-hidden="true"
                    referrerPolicy="no-referrer"
                    onError={() => setFailedPosterUrl(activeLoaderPosterUrl)}
                    className="absolute inset-0 w-full h-full object-contain opacity-30 pointer-events-none select-none"
                  />
                )}
                <Loader2 className="relative z-10 w-7 h-7 animate-spin text-blue-400" />
                <span className="relative z-10 text-xs font-bold uppercase tracking-widest text-zinc-200">
                  {timedOut ? "Taking longer than expected" : "Loading video"}
                </span>
                {(timedOut || isGoogleDriveEmbed) && safeExternalUrl && (
                  <a
                    href={safeExternalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="relative z-10 mt-1 min-h-[44px] px-4 py-2 rounded-xl bg-white text-black text-xs font-black uppercase tracking-wider hover:bg-zinc-200 transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <span>
                      {isGoogleDriveEmbed ? "Open in Drive" : "Open source directly"}
                    </span>
                    <ArrowUpRight size={13} />
                  </a>
                )}
              </div>
            )}

            {embedSpec.kind === "video" ? (
              <VideoPinchZoomStage
                resetKey={`${embedSpec.src}#${replayNonce}`}
                onZoomChange={setIsVideoZoomed}
              >
                <video
                  ref={videoRef}
                  key={`${embedSpec.src}#${replayNonce}`}
                  src={embedSpec.src}
                  controls
                  autoPlay
                  playsInline
                  preload="metadata"
                  onLoadedData={() => {
                    setIsLoading(false);
                    if (videoRef.current && slowMo) {
                      videoRef.current.playbackRate = 0.5;
                    }
                  }}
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
              </VideoPinchZoomStage>
            ) : (
              <iframe
                ref={iframeRef}
                key={`${embedSpec.src}#${replayNonce}`}
                {...(isGoogleDriveEmbed
                  ? ({
                      credentialless: true,
                    } as React.IframeHTMLAttributes<HTMLIFrameElement>)
                  : undefined)}
                onLoad={() => {
                  setIsLoading(false);
                  setTimedOut(false);
                  if (isYouTubeEmbed) {
                    scheduleYouTubeHandshake();
                  }
                }}
                onError={() => {
                  setIsLoading(false);
                  setHasMediaError(true);
                }}
                className={cn(
                  "w-full h-full border-0 bg-black [color-scheme:dark] transition-opacity duration-300",
                  isLoading ? "opacity-0" : "opacity-100",
                )}
                src={embedSpec.src}
                title={playingVideoTitle || `${providerLabel || embedSpec.provider} video player`}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                allowFullScreen
                referrerPolicy="strict-origin-when-cross-origin"
              />
            )}
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto flex flex-col items-center justify-center text-center p-5 sm:p-6 bg-[#09090b]">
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
                {embedSpec?.carouselSlide !== undefined && (
                  <span className="absolute top-2.5 right-2.5 z-10 px-2 py-0.5 rounded-md bg-black/80 border border-white/20 text-[10px] font-mono font-black uppercase tracking-wider text-white">
                    Slide {embedSpec.carouselSlide}
                  </span>
                )}
                <span
                  aria-hidden="true"
                  className="relative z-10 w-14 h-14 rounded-full bg-black/75 group-hover/ext:bg-blue-600 border border-white/25 flex items-center justify-center text-white shadow-2xl transition-all duration-150 group-hover/ext:scale-105"
                >
                  <Play size={22} className="fill-current ml-0.5" />
                </span>
              </a>
            ) : (
              <div className="w-14 h-14 rounded-2xl bg-blue-500/15 border border-blue-500/30 flex items-center justify-center text-blue-300 mb-5">
                {safeExternalUrl ? <ArrowUpRight size={24} /> : <AlertTriangle size={24} />}
              </div>
            )}
            <h3 className="font-display text-lg font-black uppercase tracking-wide text-white mb-2">
              {safeExternalUrl
                ? isDocProvider
                  ? "Open in Google Docs"
                  : providerLabel
                    ? `Watch on ${providerLabel}`
                    : "Open Video Externally"
                : "Invalid Video Link"}
            </h3>
            {embedSpec?.carouselSlide !== undefined && (
              <div className="mb-3 px-2.5 py-1 rounded-lg border border-blue-500/35 bg-blue-500/15 text-[11px] font-mono font-bold uppercase tracking-wider text-blue-200">
                Slide {embedSpec.carouselSlide} in carousel
              </div>
            )}
            <p className="text-sm text-zinc-400 mb-6 max-w-xs leading-relaxed">
              {safeExternalUrl
                ? hasMediaError
                  ? "Playback failed inside the frame. Retry or open the original source directly."
                  : isDocProvider
                    ? "Open this document directly in a new tab."
                    : bypassIframe && providerLabel
                      ? `${providerLabel} restricts inline playback here. Open the verified clip directly.`
                      : "This host cannot be embedded inline. Open the original clip in a new tab."
                : "This video URL is malformed or uses an unsupported protocol."}
            </p>
            {safeExternalUrl && (
              <div className="flex flex-wrap items-center justify-center gap-2.5 w-full">
                {hasMediaError && embedSpec && !bypassIframe && (
                  <button
                    type="button"
                    onClick={handleRetryMedia}
                    className="min-h-[44px] px-4 py-3 rounded-xl border border-blue-500/40 bg-blue-500/15 hover:bg-blue-500/25 text-blue-200 font-display font-black uppercase tracking-wider text-xs inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                  >
                    <RotateCcw size={14} />
                    <span>Retry</span>
                  </button>
                )}
                <a
                  href={safeExternalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={handleClose}
                  className="min-h-[44px] px-5 py-3 bg-blue-600 hover:bg-blue-500 text-white font-display font-black uppercase tracking-wider text-xs rounded-xl transition-colors inline-flex items-center justify-center gap-2 shadow-lg"
                >
                  <span>
                    {providerLabel
                      ? isDocProvider
                        ? "Open in Google Docs"
                        : `Open on ${providerLabel}`
                      : "Open in Browser"}
                  </span>
                  <ArrowUpRight size={14} />
                </a>
                <button
                  type="button"
                  onClick={() => void handleCopySourceLink()}
                  className={cn(
                    "min-h-[44px] px-4 py-3 rounded-xl border font-mono text-xs font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                    sourceLinkShare.status === "copied"
                      ? "bg-emerald-500/20 border-emerald-500/40 text-emerald-300"
                      : sourceLinkShare.status === "failed"
                        ? "bg-rose-500/20 border-rose-500/40 text-rose-300"
                        : "bg-white/[0.06] hover:bg-white/[0.12] border-white/15 text-zinc-200",
                  )}
                >
                  {sourceLinkShare.status === "copied" ? (
                    <Check size={14} />
                  ) : (
                    <Copy size={14} />
                  )}
                  <span>
                    {sourceLinkShare.status === "copied"
                      ? "Copied"
                      : sourceLinkShare.status === "failed"
                        ? "Copy Failed"
                        : "Copy Link"}
                  </span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Compact Bottom Clip Queue Bar (rendered only when stepping through multi-clip playlists) */}
        {hasQueue && (
          <div
            data-no-swipe="true"
            onTouchStart={(e) => {
              if (isVideoZoomed || e.touches.length !== 1) {
                queueTouchStartXRef.current = null;
                return;
              }
              queueTouchStartXRef.current = e.touches[0]?.clientX ?? null;
            }}
            onTouchEnd={(e) => {
              const startX = queueTouchStartXRef.current;
              queueTouchStartXRef.current = null;
              if (isVideoZoomed) return;
              const endX = e.changedTouches[0]?.clientX;
              if (startX === null || endX === undefined) return;
              const dx = endX - startX;
              if (Math.abs(dx) >= 48) {
                stepVideoQueue(dx < 0 ? 1 : -1);
              }
            }}
            className="shrink-0 flex items-center justify-between gap-2 px-2 sm:px-3 py-1 border-t border-white/[0.08] bg-[#060608] select-none touch-none"
          >
            <button
              type="button"
              onClick={() => stepVideoQueue(-1)}
              aria-label="Previous clip"
              title="Previous clip (P or Shift+←)"
              className="min-h-[44px] px-2.5 rounded-xl text-zinc-300 hover:text-white hover:bg-white/10 text-[11px] font-mono font-black uppercase tracking-wider inline-flex items-center gap-1 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 shrink-0"
            >
              <ChevronLeft size={16} strokeWidth={2.5} />
              <span className="hidden xs:inline">Prev</span>
            </button>

            <div className="min-w-0 flex-1 text-center px-1">
              <div className="text-[10px] font-mono font-black uppercase tracking-widest text-blue-400 tabular-nums">
                CLIP {playingVideoQueueIndex + 1} OF {playingVideoQueue.length}
              </div>
              {activeQueueItem?.subtitle && (
                <div className="text-[11px] font-mono text-zinc-400 truncate">
                  {activeQueueItem.subtitle}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => stepVideoQueue(1)}
              aria-label="Next clip"
              title="Next clip (N or Shift+→)"
              className="min-h-[44px] px-2.5 rounded-xl text-zinc-300 hover:text-white hover:bg-white/10 text-[11px] font-mono font-black uppercase tracking-wider inline-flex items-center gap-1 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 shrink-0"
            >
              <span className="hidden xs:inline">Next</span>
              <ChevronRight size={16} strokeWidth={2.5} />
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return typeof document !== "undefined" && document.body
    ? createPortal(modalNode, document.body)
    : modalNode;
};
