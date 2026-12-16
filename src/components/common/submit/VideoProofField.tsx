import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  ArrowRight,
  Check,
  ChevronDown,
  ClipboardPaste,
  Clock,
  ExternalLink,
  Link2,
  Loader2,
  Play,
  RotateCcw,
  UploadCloud,
  X,
} from "lucide-react";
import { cn, CONFIG, resolveVideoThumbnailUrl } from "../../../lib/asr-utils";
import {
  createTimeoutSignal,
  extractFirstUrlFromText,
  getSubmitApiUrl,
  getSubmitRequestTimeoutMs,
  isStaticDeployWithoutApi,
  type UploadedClipMeta,
  type VideoProofValidationResult,
} from "../../../lib/submission-utils";
import type { SlotUploadController } from "../../../lib/use-direct-video-upload";
import { formatFileSizeMb, formatVideoDuration } from "../../../lib/video-metadata";
import type { UploadCapabilities, VideoMetaDetected } from "./types";

interface VideoProofFieldProps {
  id: string;
  label: string;
  hideLabel?: boolean;
  value: string;
  onChange: (next: string) => void;
  startAtText: string;
  onStartAtChange: (next: string) => void;
  validation: VideoProofValidationResult | null;
  previewTitle: string;
  onOpenVideo: (url: string, title: string) => void;
  capabilities: UploadCapabilities;
  capabilitiesLoading?: boolean;
  uploadController: SlotUploadController;
  uploadedClipMeta?: UploadedClipMeta | null;
  onUploadedClipMetaChange?: (meta: UploadedClipMeta | null) => void;
  isQueuedAutoSubmit?: boolean;
  onMinimize?: () => void;
  challengeContext?: string;
  playerContext?: string;
  isDark: boolean;
  inputCls: string;
  bodyTextCls: string;
  surfaceCls: string;
  onVideoMetaDetected?: (meta: VideoMetaDetected) => void;
}

export function VideoProofField({
  id,
  label,
  hideLabel = false,
  value,
  onChange,
  startAtText,
  onStartAtChange,
  validation,
  previewTitle,
  onOpenVideo,
  capabilities,
  capabilitiesLoading = false,
  uploadController,
  uploadedClipMeta = null,
  onUploadedClipMetaChange,
  isQueuedAutoSubmit = false,
  challengeContext,
  playerContext,
  isDark,
  inputCls,
  bodyTextCls,
  surfaceCls,
  onVideoMetaDetected,
}: VideoProofFieldProps) {
  const [pasteHint, setPasteHint] = useState<string | null>(null);
  const [editingTimestamp, setEditingTimestamp] = useState(false);
  const [showPhoneHelper, setShowPhoneHelper] = useState(false);
  const [isExpandingPreview, setIsExpandingPreview] = useState(false);
  const [showLightboxPreview, setShowLightboxPreview] = useState(false);
  const [failedThumbUrl, setFailedThumbUrl] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const linkInputRef = useRef<HTMLInputElement | null>(null);
  const pasteTimerRef = useRef<number | null>(null);

  const { state: slotState, isBusy } = uploadController;

  useEffect(() => {
    return () => {
      if (pasteTimerRef.current !== null) {
        window.clearTimeout(pasteTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (uploadedClipMeta && value && uploadedClipMeta.url === value) {
      uploadController.hydrateExternalMeta(uploadedClipMeta);
    }
  }, [uploadedClipMeta, value, uploadController]);

  const buildUploadOptions = () => ({
    maxBytes: capabilities.maxBytes,
    maxMb: capabilities.maxMb,
    challengeHint: challengeContext,
    playerHint: playerContext,
    onUploaded: (meta: UploadedClipMeta) => {
      onUploadedClipMetaChange?.(meta);
      onChange(meta.url);
    },
    onMetaDetected: (meta: {
      recordedDate?: string;
      coords?: { lat: number; lng: number };
      fps?: number;
      durationSec?: number;
    }) => {
      onVideoMetaDetected?.({
        recordedDate: meta.recordedDate,
        coords: meta.coords,
        fps: meta.fps,
        durationSec: meta.durationSec,
        sizeBytes: slotState.sizeBytes || undefined,
      });
    },
  });

  const handleFileSelected = (file: File | undefined) => {
    if (!file) return;
    setShowLightboxPreview(false);
    setEditingTimestamp(false);
    if (value && (!uploadedClipMeta || uploadedClipMeta.url !== value)) {
      onUploadedClipMetaChange?.(null);
      onChange("");
    }
    void uploadController.startUpload(file, buildUploadOptions());
  };

  const handleRetryUpload = () => {
    if (slotState.pendingDriveFileId && slotState.uploadToken) {
      void uploadController.retryFinalize({
        onUploaded: (meta) => {
          onUploadedClipMetaChange?.(meta);
          onChange(meta.url);
        },
      });
      return;
    }
    if (slotState.file) {
      void uploadController.retryUpload(buildUploadOptions());
      return;
    }
    fileInputRef.current?.click();
  };

  const handleCancelOrClearUpload = () => {
    setShowLightboxPreview(false);
    setEditingTimestamp(false);
    uploadController.cancelAndClear();
    onUploadedClipMetaChange?.(null);
    onStartAtChange("");
    onChange("");
  };

  const setCleanLinkValue = (raw: string) => {
    const trimmed = raw.trim();
    const extracted = extractFirstUrlFromText(trimmed);
    if (slotState.phase !== "idle") {
      uploadController.cancelAndClear();
    }
    onUploadedClipMetaChange?.(null);
    onChange(extracted || raw);
  };

  const handlePaste = async () => {
    setPasteHint(null);
    if (typeof navigator === "undefined" || !navigator.clipboard?.readText) {
      linkInputRef.current?.focus();
      setPasteHint("Tap inside the link box and paste directly.");
      return;
    }
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (text) {
        setCleanLinkValue(text);
        setPasteHint(null);
      } else {
        linkInputRef.current?.focus();
        setPasteHint("Clipboard is empty.");
      }
    } catch {
      linkInputRef.current?.focus();
      setPasteHint("Tap inside the link box and hold to paste.");
    }
    if (pasteTimerRef.current !== null) window.clearTimeout(pasteTimerRef.current);
    pasteTimerRef.current = window.setTimeout(() => {
      setPasteHint(null);
      pasteTimerRef.current = null;
    }, 2800);
  };

  const handleTestPreview = async () => {
    if (!validation || !validation.ok) return;
    if (!validation.needsCanonicalExpand || isStaticDeployWithoutApi()) {
      onOpenVideo(validation.normalizedUrl, previewTitle);
      return;
    }

    setIsExpandingPreview(true);
    try {
      const resp = await fetch(getSubmitApiUrl("/api/submit/expand-video"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: validation.normalizedUrl }),
        signal: createTimeoutSignal(getSubmitRequestTimeoutMs(8_000, 35_000)),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        normalizedUrl?: string;
      };
      if (
        resp.ok &&
        json.ok &&
        json.normalizedUrl &&
        json.normalizedUrl !== validation.normalizedUrl
      ) {
        onChange(json.normalizedUrl);
        onOpenVideo(json.normalizedUrl, previewTitle);
        return;
      }
    } catch {
      // Fall back to direct modal open
    } finally {
      setIsExpandingPreview(false);
    }

    onOpenVideo(validation.normalizedUrl, previewTitle);
  };

  const previewThumbUrl = validation?.ok
    ? resolveVideoThumbnailUrl(validation.normalizedUrl || value, "sm")
    : null;

  const isRestoredDirectUpload = Boolean(
    uploadedClipMeta && value && uploadedClipMeta.url === value,
  );
  const isUploadedReady = Boolean(
    !isBusy &&
      validation?.ok &&
      (slotState.phase === "done" ||
        isRestoredDirectUpload ||
        validation.platform === "upload"),
  );
  const hasValidLink = Boolean(validation?.ok && !isUploadedReady);

  const resolvedDuration = slotState.durationSec ?? uploadedClipMeta?.durationSec;
  const resolvedSize = slotState.sizeBytes || uploadedClipMeta?.sizeBytes || 0;
  const resolvedFps = slotState.detectedMeta?.fps ?? uploadedClipMeta?.fps;

  const clipMetaSummary = [
    resolvedDuration ? formatVideoDuration(resolvedDuration) : null,
    resolvedSize > 0 ? formatFileSizeMb(resolvedSize) : null,
    resolvedFps ? `${resolvedFps}fps` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const progressHeadline =
    slotState.phase === "finalizing"
      ? "Finalizing permissions..."
      : isQueuedAutoSubmit
        ? "Uploading · auto-submits at 100%"
        : resolvedSize > 0
          ? `Uploading ${formatFileSizeMb((resolvedSize * slotState.progress) / 100)} / ${formatFileSizeMb(resolvedSize)}`
          : "Uploading raw clip...";

  return (
    <div className="space-y-1.5">
      {!hideLabel && (
        <div className="flex items-center justify-between gap-2 min-h-[20px]">
          <label
            htmlFor={id}
            className={cn(
              "text-xs font-display font-black uppercase tracking-[0.12em]",
              isDark ? "text-zinc-300" : "text-zinc-700",
            )}
          >
            {label}
          </label>
          <span className={cn("text-[11px]", bodyTextCls)}>
            {capabilities.directUpload || capabilitiesLoading
              ? "Uncut · 1 take"
              : "YouTube · IG · Vimeo · Drive"}
          </span>
        </div>
      )}

      {capabilities.directUpload && (
        <input
          ref={fileInputRef}
          type="file"
          accept="video/*"
          onChange={(e) => {
            const f = e.target.files?.[0];
            handleFileSelected(f);
            e.target.value = "";
          }}
          className="hidden"
        />
      )}

      {/* 1. Active Upload Bar */}
      {isBusy ? (
        <div
          className={cn(
            "rounded-xl border px-3 py-2 space-y-1.5",
            isDark
              ? "bg-blue-500/[0.08] border-blue-500/35"
              : "bg-blue-50/85 border-blue-500/35",
          )}
        >
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="min-w-0 flex items-center gap-2">
              <Loader2 size={14} className="animate-spin text-blue-500 shrink-0" />
              <span className="font-semibold truncate">{progressHeadline}</span>
              {clipMetaSummary ? (
                <span className={cn("hidden sm:inline font-mono text-[11px] tabular-nums shrink-0", bodyTextCls)}>
                  · {clipMetaSummary}
                </span>
              ) : null}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <span className="font-mono text-xs font-black tabular-nums text-blue-500 mr-1">
                {`${Math.max(1, Math.round(slotState.progress))}%`}
              </span>
              {slotState.localPreviewUrl && (
                <button
                  type="button"
                  onClick={() => setShowLightboxPreview(true)}
                  aria-label="Preview uploading clip"
                  className={cn(
                    "min-h-[36px] px-2 rounded-lg font-mono text-[11px] font-black uppercase inline-flex items-center gap-1 cursor-pointer transition-colors",
                    isDark
                      ? "bg-white/[0.08] hover:bg-white/[0.14] text-zinc-100"
                      : "bg-black/[0.06] hover:bg-black/[0.11] text-zinc-800",
                  )}
                >
                  <Play size={11} />
                  <span>PLAY</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleCancelOrClearUpload}
                className="min-h-[36px] px-2 rounded-lg font-mono text-[11px] font-black uppercase text-rose-500 hover:underline cursor-pointer"
              >
                CANCEL
              </button>
            </div>
          </div>

          <div
            className={cn(
              "h-1.5 w-full rounded-full overflow-hidden",
              isDark ? "bg-white/[0.1]" : "bg-black/[0.08]",
            )}
          >
            <div
              className="h-full bg-blue-600 transition-[width] duration-150"
              style={{ width: `${Math.max(3, slotState.progress)}%` }}
            />
          </div>
        </div>
      ) : isUploadedReady ? (
        /* 2. Completed Raw Video Bar */
        <div
          className={cn(
            "min-h-[48px] rounded-xl border px-3 py-1.5 flex items-center justify-between gap-2",
            isDark
              ? "bg-blue-500/[0.08] border-blue-500/35 text-blue-100"
              : "bg-blue-50/85 border-blue-500/35 text-blue-950",
          )}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={cn(
                "w-8 h-8 rounded-lg flex items-center justify-center shrink-0",
                isDark ? "bg-blue-500/20 text-blue-300" : "bg-blue-600/15 text-blue-700",
              )}
            >
              <Check size={16} strokeWidth={2.8} />
            </div>
            <div className="min-w-0">
              <div className="font-display text-xs font-black uppercase tracking-wider truncate">
                Raw Video Ready
              </div>
              {clipMetaSummary ? (
                <div className="font-mono text-[11px] opacity-80 tabular-nums truncate">
                  {clipMetaSummary}
                </div>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (slotState.localPreviewUrl) {
                  setShowLightboxPreview(true);
                } else if (validation?.ok) {
                  onOpenVideo(validation.normalizedUrl, previewTitle);
                }
              }}
              className={cn(
                "min-h-[38px] px-2.5 rounded-lg font-mono text-[11px] font-black uppercase inline-flex items-center gap-1 cursor-pointer transition-colors",
                isDark
                  ? "bg-white/[0.1] hover:bg-white/[0.16] text-zinc-100"
                  : "bg-black/[0.07] hover:bg-black/[0.12] text-zinc-800",
              )}
            >
              <Play size={11} />
              <span>PLAY</span>
            </button>
            <button
              type="button"
              onClick={handleCancelOrClearUpload}
              aria-label="Clear uploaded video"
              className="min-w-[38px] min-h-[38px] rounded-lg flex items-center justify-center opacity-75 hover:opacity-100 cursor-pointer"
            >
              <X size={15} />
            </button>
          </div>
        </div>
      ) : hasValidLink && validation?.ok ? (
        /* 3. Valid External Link Single-Line Bar (with in-place @Start timestamp editor) */
        editingTimestamp ? (
          <div
            className={cn(
              "min-h-[48px] rounded-xl border px-3 py-1.5 flex items-center justify-between gap-2",
              surfaceCls,
            )}
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <Clock size={14} className="text-blue-500 shrink-0" />
              <label
                htmlFor={`${id}-start`}
                className="text-xs font-mono font-bold uppercase whitespace-nowrap"
              >
                Start:
              </label>
              <input
                id={`${id}-start`}
                type="text"
                value={startAtText}
                onChange={(e) => onStartAtChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === "Escape") {
                    e.preventDefault();
                    setEditingTimestamp(false);
                  }
                }}
                placeholder="1:24"
                autoFocus
                className={cn(inputCls, "min-h-[36px] py-1 px-2.5 w-24 font-mono")}
              />
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {startAtText.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    onStartAtChange("");
                    setEditingTimestamp(false);
                  }}
                  className="min-h-[36px] px-2 rounded-lg font-mono text-[11px] font-black uppercase opacity-70 hover:opacity-100 cursor-pointer"
                >
                  CLEAR
                </button>
              )}
              <button
                type="button"
                onClick={() => setEditingTimestamp(false)}
                className="min-h-[36px] px-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-mono text-[11px] font-black uppercase cursor-pointer"
              >
                DONE
              </button>
            </div>
          </div>
        ) : (
          <div
            className={cn(
              "min-h-[48px] rounded-xl border px-3 py-1.5 flex items-center justify-between gap-2",
              validation.tier === "recommended"
                ? isDark
                  ? "bg-blue-500/[0.08] border-blue-500/35 text-blue-100"
                  : "bg-blue-50/85 border-blue-500/35 text-blue-950"
                : isDark
                  ? "bg-amber-500/10 border-amber-500/30 text-amber-200"
                  : "bg-amber-50 border-amber-500/35 text-amber-900",
            )}
          >
            <div className="flex items-center gap-2 min-w-0">
              {previewThumbUrl && failedThumbUrl !== previewThumbUrl ? (
                <img
                  src={previewThumbUrl}
                  alt="Video proof thumbnail"
                  referrerPolicy="no-referrer"
                  onError={() => setFailedThumbUrl(previewThumbUrl)}
                  className="w-11 h-8 rounded-md object-cover shrink-0 border border-black/20"
                />
              ) : (
                <Check size={15} className="shrink-0 text-blue-500" />
              )}
              <div className="min-w-0">
                <div className="font-mono text-xs font-black uppercase tracking-wider truncate">
                  {validation.platform === "youtube"
                    ? "YouTube Ready"
                    : validation.platform === "vimeo"
                      ? "Vimeo Ready"
                      : validation.platform === "instagram"
                        ? "Instagram · Public"
                        : "Drive · Link Ready"}
                  {startAtText.trim() ? ` · @${startAtText.trim()}` : ""}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => void handleTestPreview()}
                disabled={isExpandingPreview}
                className={cn(
                  "min-h-[38px] px-2.5 rounded-lg font-mono text-[11px] font-black uppercase inline-flex items-center gap-1 cursor-pointer transition-colors",
                  isDark
                    ? "bg-white/[0.1] hover:bg-white/[0.16] text-zinc-100"
                    : "bg-black/[0.07] hover:bg-black/[0.12] text-zinc-800",
                )}
              >
                {isExpandingPreview ? (
                  <Loader2 size={11} className="animate-spin" />
                ) : (
                  <Play size={11} />
                )}
                <span>PLAY</span>
              </button>
              {(validation.platform === "youtube" || validation.platform === "vimeo") && (
                <button
                  type="button"
                  onClick={() => setEditingTimestamp(true)}
                  aria-label="Set video start timestamp"
                  className={cn(
                    "min-h-[38px] px-2 rounded-lg font-mono text-[11px] font-black uppercase inline-flex items-center gap-1 cursor-pointer transition-colors",
                    isDark
                      ? "bg-white/[0.07] hover:bg-white/[0.13] text-zinc-200"
                      : "bg-black/[0.05] hover:bg-black/[0.1] text-zinc-800",
                  )}
                >
                  <Clock size={11} />
                  <span>{startAtText.trim() ? `@${startAtText.trim()}` : "START"}</span>
                </button>
              )}
              {capabilities.directUpload && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  title="Replace link with uncompressed raw video"
                  className="min-h-[38px] px-2 rounded-lg font-mono text-[11px] font-black uppercase text-blue-500 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <UploadCloud size={12} />
                  <span className="hidden sm:inline">RAW</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleCancelOrClearUpload}
                aria-label="Clear video link"
                className="min-w-[38px] min-h-[38px] rounded-lg flex items-center justify-center opacity-75 hover:opacity-100 cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>
          </div>
        )
      ) : (
        /* 4. Idle State: Compact Dashed Raw Upload CTA + Non-Overlapping Sibling Link Row */
        <div className="space-y-1.5">
          {capabilities.directUpload && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className={cn(
                "w-full min-h-[56px] rounded-xl border-2 border-dashed px-3 py-2 flex items-center justify-between gap-2.5 text-left transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                isDark
                  ? "border-blue-500/50 bg-blue-500/[0.09] hover:bg-blue-500/[0.15] text-white"
                  : "border-blue-500/45 bg-blue-50/90 hover:bg-blue-100/80 text-zinc-900",
              )}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
                  <UploadCloud size={18} />
                </div>
                <div className="min-w-0">
                  <div className="font-display text-xs font-black uppercase tracking-wider leading-tight truncate">
                    Upload Raw Video · Best
                  </div>
                  <div className={cn("text-[11px] leading-tight mt-0.5 truncate", bodyTextCls)}>
                    Camera roll MP4/MOV · 4K 24–60fps · {capabilities.maxMb}MB
                  </div>
                </div>
              </div>

              <span className="shrink-0 font-mono text-xs font-black uppercase text-blue-500 inline-flex items-center gap-1 whitespace-nowrap">
                <span>CHOOSE</span>
                <ArrowRight size={13} />
              </span>
            </button>
          )}

          <div className="flex items-center gap-1.5">
            <div className="relative flex-1 min-w-0">
              <Link2
                size={15}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 opacity-55"
              />
              <input
                ref={linkInputRef}
                id={id}
                type="text"
                inputMode="url"
                value={value}
                onChange={(e) => {
                  if (slotState.phase !== "idle") {
                    uploadController.cancelAndClear();
                  }
                  onUploadedClipMetaChange?.(null);
                  onChange(e.target.value);
                }}
                onPaste={(e) => {
                  const pasted = e.clipboardData?.getData("text");
                  if (pasted) {
                    const extracted = extractFirstUrlFromText(pasted);
                    if (extracted && extracted !== pasted.trim()) {
                      e.preventDefault();
                      setCleanLinkValue(extracted);
                    }
                  }
                }}
                placeholder={
                  capabilities.directUpload
                    ? "or paste YouTube, IG, etc..."
                    : "paste YouTube, IG, Vimeo, or Drive link..."
                }
                className={cn(inputCls, "min-h-[42px] pl-9", value ? "pr-10" : "pr-3")}
              />
              {value ? (
                <button
                  type="button"
                  onClick={handleCancelOrClearUpload}
                  aria-label="Clear video link"
                  className="absolute right-0 top-1/2 -translate-y-1/2 min-w-[42px] min-h-[42px] flex items-center justify-center opacity-65 hover:opacity-100 cursor-pointer"
                >
                  <X size={15} />
                </button>
              ) : null}
            </div>

            {!value && (
              <button
                type="button"
                onClick={() => void handlePaste()}
                className={cn(
                  "shrink-0 min-h-[42px] px-3 rounded-xl border font-mono text-xs font-black uppercase inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap",
                  isDark
                    ? "bg-white/[0.05] border-white/[0.1] text-zinc-100 hover:bg-white/[0.12]"
                    : "bg-black/[0.04] border-black/[0.1] text-zinc-800 hover:bg-black/[0.09]",
                )}
              >
                <ClipboardPaste size={12} />
                <span>PASTE</span>
              </button>
            )}
          </div>

          {pasteHint && <p className={cn("text-xs", bodyTextCls)}>{pasteHint}</p>}

          {validation && validation.ok === false && (
            <div className="text-xs text-rose-500 flex items-center gap-1.5 font-medium">
              <AlertCircle size={14} className="shrink-0" />
              <span>{validation.error}</span>
            </div>
          )}

          {!capabilities.directUpload && !capabilitiesLoading && !validation?.ok && (
            <div>
              <button
                type="button"
                onClick={() => setShowPhoneHelper((v) => !v)}
                className="min-h-[38px] text-xs font-semibold text-blue-500 hover:underline inline-flex items-center gap-1.5 cursor-pointer"
              >
                <UploadCloud size={13} />
                <span>Only have the video on your phone?</span>
                <ChevronDown
                  size={13}
                  className={cn("transition-transform", showPhoneHelper && "rotate-180")}
                />
              </button>

              {showPhoneHelper && (
                <div className={cn("mt-1 rounded-xl border p-3 space-y-2 text-xs", surfaceCls)}>
                  <div className="grid grid-cols-2 gap-2">
                    <a
                      href="https://www.youtube.com/upload"
                      target="_blank"
                      rel="noopener noreferrer"
                      className={cn(
                        "min-h-[44px] rounded-lg border px-2.5 py-1.5 flex items-center justify-between gap-1.5 transition-colors",
                        isDark
                          ? "border-white/[0.12] hover:bg-white/[0.06]"
                          : "border-black/[0.12] hover:bg-black/[0.04]",
                      )}
                    >
                      <span className="font-display text-xs font-black uppercase truncate">
                        YouTube Unlisted
                      </span>
                      <ExternalLink size={13} className="shrink-0 opacity-65" />
                    </a>
                    <a
                      href={CONFIG.LINKS.DRIVE_UPLOAD}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={cn(
                        "min-h-[44px] rounded-lg border px-2.5 py-1.5 flex items-center justify-between gap-1.5 transition-colors",
                        isDark
                          ? "border-white/[0.12] hover:bg-white/[0.06]"
                          : "border-black/[0.12] hover:bg-black/[0.04]",
                      )}
                    >
                      <span className="font-display text-xs font-black uppercase truncate">
                        ASR Drive
                      </span>
                      <ExternalLink size={13} className="shrink-0 opacity-65" />
                    </a>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Upload / Finalize Error with 1-tap in-place Retry */}
      {slotState.phase === "error" && slotState.error && (
        <div
          className={cn(
            "rounded-xl border px-3 py-2 text-xs flex items-center justify-between gap-2",
            isDark
              ? "bg-rose-500/10 border-rose-500/35 text-rose-200"
              : "bg-rose-50 border-rose-500/35 text-rose-800",
          )}
        >
          <div className="flex items-start gap-1.5 min-w-0">
            <AlertCircle size={14} className="shrink-0 mt-0.5 text-rose-500" />
            <span>{slotState.error}</span>
          </div>
          {(slotState.file || slotState.pendingDriveFileId) && (
            <button
              type="button"
              onClick={handleRetryUpload}
              className="shrink-0 min-h-[38px] px-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-mono text-[11px] font-black uppercase inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw size={12} />
              <span>RETRY</span>
            </button>
          )}
        </div>
      )}

      {/* Portaled Local Video Lightbox */}
      {showLightboxPreview &&
        slotState.localPreviewUrl &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={previewTitle}
            className="fixed inset-0 z-[260] bg-black/90 flex items-center justify-center p-4"
            onClick={() => setShowLightboxPreview(false)}
          >
            <div
              className="relative w-full max-w-2xl rounded-2xl overflow-hidden bg-black border border-white/15 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-white/10 text-white">
                <div className="min-w-0">
                  <div className="font-display text-xs font-black uppercase tracking-wider truncate">
                    {previewTitle}
                  </div>
                  {clipMetaSummary ? (
                    <div className="font-mono text-[11px] text-zinc-400 tabular-nums">
                      {clipMetaSummary}
                    </div>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => setShowLightboxPreview(false)}
                  aria-label="Close video preview"
                  className="min-w-[44px] min-h-[44px] -mr-2 rounded-xl flex items-center justify-center text-zinc-300 hover:text-white hover:bg-white/10 cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>
              <video
                src={slotState.localPreviewUrl}
                controls
                autoPlay
                playsInline
                className="w-full max-h-[75dvh] bg-black object-contain"
              />
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
