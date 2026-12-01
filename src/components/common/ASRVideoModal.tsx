import React, { useEffect, useState, useCallback, useRef } from "react";
import { X, ExternalLink, Loader2, AlertTriangle } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAppStore } from "../../store/useAppStore";
import { cn, formatMediaTimestamp, isSafeHttpUrl, resolveVideoEmbed } from "../../lib/asr-utils";
import { useModalBehavior } from "../../hooks/useModalBehavior";
import { useSwipeSheet } from "../../hooks/useSwipeSheet";

const IFRAME_LOAD_TIMEOUT_MS = 7000;

export const ASRVideoModal = () => {
  const playingVideoUrl = useAppStore((s) => s.playingVideoUrl);
  const playingVideoTitle = useAppStore((s) => s.playingVideoTitle);
  const closeVideo = useAppStore((s) => s.closeVideo);

  const [isLoading, setIsLoading] = useState(true);
  const [hasMediaError, setHasMediaError] = useState(false);
  const [timedOut, setTimedOut] = useState(false);

  const location = useLocation();
  const navigate = useNavigate();
  const containerRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const closingExplicitlyRef = useRef(false);
  const lastState = useRef(
    Boolean((location.state as Record<string, unknown>)?.videoModal),
  );

  const isOpen = Boolean(playingVideoUrl);
  const safeExternalUrl = isSafeHttpUrl(playingVideoUrl) ? playingVideoUrl! : null;
  const embedSpec = resolveVideoEmbed(safeExternalUrl);

  useEffect(() => {
    if (playingVideoUrl) {
      setIsLoading(true);
      setHasMediaError(false);
      setTimedOut(false);
    }
  }, [playingVideoUrl]);

  // 7-second iframe timeout recovery (prevents stuck black spinner if host blocks framing)
  useEffect(() => {
    if (!isOpen || !embedSpec || embedSpec.kind !== "iframe" || !isLoading) return;
    const timer = window.setTimeout(() => {
      setTimedOut(true);
    }, IFRAME_LOAD_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [isOpen, embedSpec, isLoading]);

  useEffect(() => {
    if (!isOpen) {
      closingExplicitlyRef.current = false;
    }
  }, [isOpen]);

  useEffect(() => {
    const isVideoModalInHistory = Boolean(
      (location.state as Record<string, unknown>)?.videoModal,
    );

    if (isOpen && !isVideoModalInHistory && !closingExplicitlyRef.current) {
      if (lastState.current) {
        closeVideo();
      } else {
        navigate(location.pathname + location.search, {
          state: {
            ...((location.state as Record<string, unknown>) || {}),
            videoModal: true,
          },
          replace: false,
        });
      }
    }

    lastState.current = isVideoModalInHistory;
  }, [
    isOpen,
    location.state,
    location.pathname,
    location.search,
    navigate,
    closeVideo,
  ]);

  const handleClose = useCallback(() => {
    closingExplicitlyRef.current = true;
    closeVideo();

    const stateObj = (location.state as Record<string, unknown>) || {};
    if (stateObj.videoModal) {
      const restState = { ...stateObj };
      delete restState.videoModal;
      navigate(location.pathname + location.search, {
        state: restState,
        replace: true,
      });
    }
  }, [location.pathname, location.search, location.state, navigate, closeVideo]);

  useModalBehavior(isOpen, handleClose, containerRef);

  const { handleProps } = useSwipeSheet({
    sheetRef: containerRef,
    backdropRef,
    onClose: handleClose,
    enabled: isOpen,
    mobileOnly: true,
  });

  if (!isOpen) return null;

  const showEmbed = Boolean(embedSpec) && !hasMediaError;
  const layout = embedSpec?.layout || "landscape";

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
      className="fixed inset-0 z-[130] flex items-center justify-center pointer-events-auto p-3 sm:p-6 lg:p-10"
      role="dialog"
      aria-modal="true"
      aria-label={playingVideoTitle || "Video Proof Player"}
    >
      <div
        ref={backdropRef}
        className="absolute inset-0 bg-black/88 backdrop-blur-md asr-backdrop-in"
        onClick={handleClose}
        aria-hidden="true"
      />

      <div
        ref={containerRef}
        tabIndex={-1}
        className={cn(
          "relative mx-auto overflow-hidden flex flex-col pointer-events-auto bg-zinc-950 text-white rounded-2xl sm:rounded-3xl border border-white/10 shadow-[0_25px_80px_rgba(0,0,0,0.75)] outline-none asr-dialog-in",
          frameSizeClass,
        )}
      >
        {/* Top Controls Bar */}
        <div
          {...handleProps}
          className="flex flex-col px-4 pt-2 sm:pt-3 pb-3 border-b border-white/10 bg-zinc-950/95 shrink-0 touch-none sm:touch-auto"
        >
          <div className="sm:hidden flex justify-center pb-2">
            <div className="w-10 h-1 rounded-full bg-white/20" />
          </div>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-display text-xs sm:text-sm font-black uppercase tracking-wider truncate text-white">
                {playingVideoTitle || "Video Proof"}
              </div>
              {embedSpec && (
                <div className="text-[10px] font-mono uppercase tracking-widest text-zinc-400">
                  {embedSpec.provider}
                  {embedSpec.startSeconds !== undefined
                    ? embedSpec.endSeconds !== undefined
                      ? ` · ${formatMediaTimestamp(embedSpec.startSeconds)}–${formatMediaTimestamp(embedSpec.endSeconds)}`
                      : ` · STARTS AT ${formatMediaTimestamp(embedSpec.startSeconds)}`
                    : ""}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {safeExternalUrl && (
                <a
                  href={safeExternalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-w-[44px] min-h-[44px] px-3 rounded-xl border border-white/15 bg-white/5 hover:bg-white/15 text-zinc-200 hover:text-white text-[11px] font-bold uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                >
                  <span className="hidden sm:inline">Open source</span>
                  <ExternalLink size={14} />
                </a>
              )}
              <button
                type="button"
                onClick={handleClose}
                aria-label="Close video"
                className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center bg-white/5 text-zinc-200 hover:bg-white/15 hover:text-white transition-colors border border-white/10 outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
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
                <Loader2 className="w-7 h-7 animate-spin text-purple-400" />
                <span className="text-xs font-bold uppercase tracking-widest text-zinc-300">
                  {timedOut ? "Taking longer than expected" : "Loading video"}
                </span>
                {timedOut && safeExternalUrl && (
                  <a
                    href={safeExternalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 px-4 py-2 rounded-xl bg-white text-black text-xs font-black uppercase tracking-wider hover:bg-zinc-200 transition-colors inline-flex items-center gap-1.5"
                  >
                    Open source directly <ExternalLink size={13} />
                  </a>
                )}
              </div>
            )}

            {embedSpec.kind === "video" ? (
              <video
                key={embedSpec.src}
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
                key={embedSpec.src}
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
                title={playingVideoTitle || `${embedSpec.provider} video player`}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
                referrerPolicy="strict-origin-when-cross-origin"
              />
            )}
          </div>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-8 sm:p-10 bg-zinc-950">
            <div className="w-14 h-14 rounded-2xl bg-zinc-900 border border-white/10 flex items-center justify-center text-zinc-300 mb-5">
              {safeExternalUrl ? <ExternalLink size={24} /> : <AlertTriangle size={24} />}
            </div>
            <h3 className="font-display text-lg font-black uppercase tracking-wide text-white mb-2">
              {safeExternalUrl ? "Open Video Externally" : "Invalid Video Link"}
            </h3>
            <p className="text-sm text-zinc-400 mb-6 max-w-xs leading-relaxed">
              {safeExternalUrl
                ? "This host cannot be embedded inline. Open the original clip in a new tab."
                : "This video URL is malformed or uses an unsupported protocol."}
            </p>
            {safeExternalUrl && (
              <a
                href={safeExternalUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={handleClose}
                className="px-6 py-3 bg-white text-black font-black uppercase tracking-wider text-xs rounded-xl hover:bg-zinc-200 transition-colors inline-flex items-center gap-2"
              >
                Open in Browser <ExternalLink size={14} />
              </a>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
