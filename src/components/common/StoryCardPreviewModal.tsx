import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, Download, Share } from "lucide-react";
import { ASRModalShell } from "./ASRModalShell";
import { useAppStore } from "../../store/useAppStore";
import {
  blobToDataUrl,
  canCopyStoryCardToClipboard,
  canNativeShareStoryCard,
  copyStoryCardBlobToClipboard,
  downloadStoryCardBlob,
  isEmbeddedInAppWebView,
  nativeShareStoryCardBlob,
} from "../../lib/asr-story-card";
import { cn } from "../../lib/asr-utils";

interface StoryCardPreviewModalProps {
  theme: "light" | "dark";
}

export const StoryCardPreviewModal: React.FC<StoryCardPreviewModalProps> = ({
  theme,
}) => {
  const preview = useAppStore((s) => s.storyCardPreview);
  const closePreview = useAppStore((s) => s.closeStoryCardPreview);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const [downloadDone, setDownloadDone] = useState(false);
  const [isSharing, setIsSharing] = useState(false);
  const feedbackTimerRef = useRef<number | null>(null);
  const inEmbeddedWebView = useMemo(() => isEmbeddedInAppWebView(), []);

  useEffect(() => {
    if (!preview?.blob) {
      setObjectUrl(null);
      setDataUrl(null);
      return;
    }
    let cancelled = false;
    const url = URL.createObjectURL(preview.blob);
    setObjectUrl(url);
    setDataUrl(null);
    setCopyState("idle");
    setDownloadDone(false);
    setIsSharing(false);
    if (inEmbeddedWebView) {
      void blobToDataUrl(preview.blob).then((encoded) => {
        if (!cancelled && encoded) {
          setDataUrl(encoded);
        }
      });
    }
    return () => {
      cancelled = true;
      URL.revokeObjectURL(url);
    };
  }, [preview, inEmbeddedWebView]);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  const canShare = useMemo(
    () => (preview ? canNativeShareStoryCard(preview.blob, preview.filename) : false),
    [preview],
  );
  const canCopy = useMemo(() => canCopyStoryCardToClipboard(), []);

  if (!preview) return null;

  const scheduleFeedbackReset = () => {
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      setCopyState("idle");
      setDownloadDone(false);
    }, 2000);
  };

  const handleShare = async () => {
    if (isSharing) return;
    setIsSharing(true);
    try {
      const outcome = await nativeShareStoryCardBlob(
        preview.blob,
        preview.filename,
        preview.shareTitle,
        dataUrl,
      );
      if (outcome === "shared") {
        closePreview();
      } else if (outcome === "downloaded") {
        setDownloadDone(true);
        scheduleFeedbackReset();
      }
    } finally {
      setIsSharing(false);
    }
  };

  const handleDownload = () => {
    const outcome = downloadStoryCardBlob(
      preview.blob,
      preview.filename,
      dataUrl,
    );
    if (outcome === "downloaded") {
      setDownloadDone(true);
      scheduleFeedbackReset();
    }
  };

  const handleCopy = async () => {
    const ok = await copyStoryCardBlobToClipboard(preview.blob);
    setCopyState(ok ? "copied" : "failed");
    scheduleFeedbackReset();
  };

  const secondaryBtnClass = cn(
    "min-h-[44px] px-3.5 rounded-xl border font-display font-black text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
    theme === "dark"
      ? "bg-white/[0.04] hover:bg-white/[0.09] text-zinc-100 border-white/[0.08]"
      : "bg-black/[0.03] hover:bg-black/[0.07] text-zinc-900 border-black/[0.08]",
  );

  const primaryBtnClass =
    "min-h-[44px] flex-1 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white font-display font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 whitespace-nowrap transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 shadow-sm";

  return (
    <ASRModalShell
      isOpen={Boolean(preview)}
      onClose={closePreview}
      title="9:16 Story Card"
      subtitle={preview.shareTitle}
      theme={theme}
      maxWidthClass="max-w-sm"
      zLayer="z-[240]"
      historyKind="lightbox"
      mobileSheet
      footer={
        <div className="flex items-center gap-2">
          {canShare ? (
            <>
              <button
                type="button"
                onClick={handleShare}
                disabled={isSharing}
                className={primaryBtnClass}
              >
                <Share size={15} strokeWidth={2.5} />
                <span>{isSharing ? "Sharing..." : "Share Story"}</span>
              </button>
              {canCopy && (
                <button
                  type="button"
                  onClick={handleCopy}
                  aria-label="Copy Story Card image"
                  title="Copy image to clipboard"
                  className={cn(
                    secondaryBtnClass,
                    copyState === "failed" &&
                      "bg-rose-500/15 border-rose-500/40 text-rose-500",
                  )}
                >
                  {copyState === "copied" ? (
                    <Check size={15} strokeWidth={2.5} className="text-emerald-500" />
                  ) : (
                    <Copy size={15} strokeWidth={2} />
                  )}
                  <span>
                    {copyState === "copied"
                      ? "Copied"
                      : copyState === "failed"
                        ? "Retry"
                        : "Copy"}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={handleDownload}
                aria-label="Download Story Card PNG"
                title="Download 1080×1920 PNG"
                className={secondaryBtnClass}
              >
                {downloadDone ? (
                  <Check size={15} strokeWidth={2.5} className="text-emerald-500" />
                ) : (
                  <Download size={15} strokeWidth={2} />
                )}
                <span className="sr-only sm:not-sr-only">
                  {downloadDone ? "Saved" : "PNG"}
                </span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={handleDownload}
                className={primaryBtnClass}
              >
                {downloadDone ? (
                  <Check size={15} strokeWidth={2.5} />
                ) : (
                  <Download size={15} strokeWidth={2.5} />
                )}
                <span>{downloadDone ? "Saved PNG" : "Download PNG"}</span>
              </button>
              {canCopy && (
                <button
                  type="button"
                  onClick={handleCopy}
                  className={cn(
                    secondaryBtnClass,
                    copyState === "failed" &&
                      "bg-rose-500/15 border-rose-500/40 text-rose-500",
                  )}
                >
                  {copyState === "copied" ? (
                    <Check size={15} strokeWidth={2.5} className="text-emerald-500" />
                  ) : (
                    <Copy size={15} strokeWidth={2} />
                  )}
                  <span>
                    {copyState === "copied"
                      ? "Copied"
                      : copyState === "failed"
                        ? "Retry"
                        : "Copy Image"}
                  </span>
                </button>
              )}
            </>
          )}
        </div>
      }
    >
      <div
        className={cn(
          "px-4 py-4 flex flex-col items-center justify-center",
          theme === "dark" ? "bg-black/30" : "bg-zinc-100/70",
        )}
      >
        {(dataUrl || objectUrl) && (
          <img
            src={dataUrl || objectUrl || undefined}
            alt={preview.shareTitle}
            referrerPolicy="no-referrer"
            className={cn(
              "aspect-[9/16] max-h-[56dvh] sm:max-h-[62dvh] w-auto rounded-xl border shadow-2xl select-none object-contain",
              theme === "dark" ? "border-white/10 bg-[#030303]" : "border-black/10 bg-[#030303]",
            )}
          />
        )}
        <p
          className={cn(
            "mt-2.5 font-mono tabular-nums text-[11px] uppercase tracking-wider text-center",
            theme === "dark" ? "text-zinc-500" : "text-zinc-500",
          )}
        >
          {inEmbeddedWebView
            ? "1080 × 1920 PNG / Long-press image or tap Save"
            : "1080 × 1920 PNG / Ready for Stories"}
        </p>
      </div>
    </ASRModalShell>
  );
};
