import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ClipboardPaste,
  Clock,
  ExternalLink,
  Link2,
  Loader2,
  Play,
  UploadCloud,
  Video,
  X,
} from "lucide-react";
import { cn, CONFIG } from "../../../lib/asr-utils";
import {
  extractFirstUrlFromText,
  getSubmitApiUrl,
  isStaticDeployWithoutApi,
  type VideoProofValidationResult,
} from "../../../lib/submission-utils";
import {
  extractVideoFileMetadata,
  formatFileSizeMb,
  formatVideoDuration,
  isLikelyVideoFile,
} from "../../../lib/video-metadata";
import type { UploadCapabilities, VideoMetaDetected } from "./types";

const GDRIVE_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MB (multiple of Google Drive's required 256 KB granularity)
const MAX_CHUNK_RETRIES = 3;

interface WakeLockSentinelLike {
  release: () => Promise<void>;
}

interface VideoProofFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
  startAtText: string;
  onStartAtChange: (next: string) => void;
  validation: VideoProofValidationResult | null;
  previewTitle: string;
  onOpenVideo: (url: string, title: string) => void;
  capabilities: UploadCapabilities;
  challengeContext?: string;
  playerContext?: string;
  isDark: boolean;
  inputCls: string;
  bodyTextCls: string;
  surfaceCls: string;
  onUploadingChange?: (uploading: boolean) => void;
  onUploadProgressChange?: (progress: number | null) => void;
  onVideoMetaDetected?: (meta: VideoMetaDetected) => void;
}

export function VideoProofField({
  id,
  label,
  value,
  onChange,
  startAtText,
  onStartAtChange,
  validation,
  previewTitle,
  onOpenVideo,
  capabilities,
  challengeContext,
  playerContext,
  isDark,
  inputCls,
  bodyTextCls,
  surfaceCls,
  onUploadingChange,
  onUploadProgressChange,
  onVideoMetaDetected,
}: VideoProofFieldProps) {
  const [pasteHint, setPasteHint] = useState<string | null>(null);
  const [showTimestamp, setShowTimestamp] = useState(() => Boolean(startAtText.trim()));
  const [showPhoneHelper, setShowPhoneHelper] = useState(false);
  const [isExpandingPreview, setIsExpandingPreview] = useState(false);

  // Direct camera-roll upload state
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadStatusNote, setUploadStatusNote] = useState<string | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [uploadedFileSize, setUploadedFileSize] = useState<number | null>(null);
  const [videoDurationSec, setVideoDurationSec] = useState<number | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeXhrRef = useRef<XMLHttpRequest | null>(null);
  const abortedRef = useRef(false);
  const pasteTimerRef = useRef<number | null>(null);
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);
  const localPreviewUrlRef = useRef<string | null>(null);
  localPreviewUrlRef.current = localPreviewUrl;

  const releaseWakeLock = async () => {
    const lock = wakeLockRef.current;
    wakeLockRef.current = null;
    if (lock) {
      try {
        await lock.release();
      } catch {
        // ignore release errors
      }
    }
  };

  const requestWakeLock = async () => {
    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: "screen") => Promise<WakeLockSentinelLike> };
      };
      if (nav?.wakeLock?.request) {
        wakeLockRef.current = await nav.wakeLock.request("screen");
      }
    } catch {
      // Wake lock is optional progressive enhancement
    }
  };

  // Unmount-only cleanup (never tied to localPreviewUrl so setting a preview never aborts an active upload!)
  useEffect(() => {
    return () => {
      abortedRef.current = true;
      if (pasteTimerRef.current !== null) window.clearTimeout(pasteTimerRef.current);
      if (activeXhrRef.current) {
        activeXhrRef.current.abort();
        activeXhrRef.current = null;
      }
      void releaseWakeLock();
      if (localPreviewUrlRef.current) {
        URL.revokeObjectURL(localPreviewUrlRef.current);
        localPreviewUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    onUploadingChange?.(uploadProgress !== null);
    onUploadProgressChange?.(uploadProgress);
  }, [uploadProgress, onUploadingChange, onUploadProgressChange]);

  // Clear local uploaded-file display if parent explicitly cleared the video URL
  useEffect(() => {
    if (!value && uploadProgress === null && uploadedFileName) {
      setUploadedFileName(null);
      setUploadedFileSize(null);
      setVideoDurationSec(null);
      if (localPreviewUrlRef.current) {
        URL.revokeObjectURL(localPreviewUrlRef.current);
        setLocalPreviewUrl(null);
      }
    }
  }, [value, uploadProgress, uploadedFileName]);

  const setCleanValue = (raw: string) => {
    const trimmed = raw.trim();
    const extracted = extractFirstUrlFromText(trimmed);
    onChange(extracted || raw);
  };

  const handlePaste = async () => {
    setPasteHint(null);
    if (typeof navigator === "undefined" || !navigator.clipboard?.readText) {
      setPasteHint("Tap inside the box and paste directly.");
      return;
    }
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (text) {
        setCleanValue(text);
        setPasteHint(null);
      } else {
        setPasteHint("Nothing copied on your clipboard yet.");
      }
    } catch {
      setPasteHint("Tap inside the box and hold to paste.");
    }
    if (pasteTimerRef.current !== null) window.clearTimeout(pasteTimerRef.current);
    pasteTimerRef.current = window.setTimeout(() => {
      setPasteHint(null);
      pasteTimerRef.current = null;
    }, 3000);
  };

  // Smart PREVIEW: expands mobile Instagram /share/ links via API before opening player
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
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        normalizedUrl?: string;
      };
      if (resp.ok && json.ok && json.normalizedUrl && json.normalizedUrl !== validation.normalizedUrl) {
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

  const cancelUpload = () => {
    abortedRef.current = true;
    if (activeXhrRef.current) {
      activeXhrRef.current.abort();
      activeXhrRef.current = null;
    }
    void releaseWakeLock();
    setUploadProgress(null);
    setUploadStatusNote(null);
    setUploadError(null);
    setUploadedFileName(null);
    setUploadedFileSize(null);
    setVideoDurationSec(null);
    if (localPreviewUrlRef.current) {
      URL.revokeObjectURL(localPreviewUrlRef.current);
      setLocalPreviewUrl(null);
    }
  };

  const sendXhrPut = (params: {
    url: string;
    body: Blob;
    contentType: string;
    contentRange?: string;
    onChunkProgress: (loadedBytes: number) => void;
  }): Promise<{ status: number; responseText: string; rangeHeader: string | null }> => {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      activeXhrRef.current = xhr;
      xhr.open("PUT", params.url, true);
      xhr.setRequestHeader("Content-Type", params.contentType);
      if (params.contentRange) {
        xhr.setRequestHeader("Content-Range", params.contentRange);
      }
      xhr.upload.onprogress = (evt) => {
        if (evt.lengthComputable) {
          params.onChunkProgress(evt.loaded);
        }
      };
      xhr.onload = () => {
        activeXhrRef.current = null;
        resolve({
          status: xhr.status,
          responseText: xhr.responseText || "",
          rangeHeader: xhr.getResponseHeader("Range"),
        });
      };
      xhr.onerror = () => {
        activeXhrRef.current = null;
        reject(new Error("NETWORK_ERROR"));
      };
      xhr.onabort = () => {
        activeXhrRef.current = null;
        reject(new Error("ABORTED"));
      };
      xhr.send(params.body);
    });
  };

  /**
   * Resumable chunked Google Drive uploader (8 MB chunks, 3 retries/chunk with backoff)
   * so spotty outdoor 4G/5G signals don't kill a 100 MB video upload at 90%.
   */
  const uploadGoogleDriveResumable = async (
    uploadUrl: string,
    file: File,
    contentType: string,
  ): Promise<string> => {
    const total = file.size;
    let offset = 0;

    while (offset < total) {
      if (abortedRef.current) throw new Error("ABORTED");
      const end = Math.min(offset + GDRIVE_CHUNK_BYTES, total);
      const chunk = file.slice(offset, end);
      const contentRange = `bytes ${offset}-${end - 1}/${total}`;

      let attempt = 0;
      let chunkDone = false;

      while (!chunkDone) {
        if (abortedRef.current) throw new Error("ABORTED");
        try {
          const res = await sendXhrPut({
            url: uploadUrl,
            body: chunk,
            contentType,
            contentRange,
            onChunkProgress: (loaded) => {
              const overall = Math.min(total, offset + loaded);
              setUploadProgress(Math.max(2, Math.min(97, Math.round((overall / total) * 100))));
            },
          });

          if (res.status >= 200 && res.status < 300) {
            setUploadStatusNote(null);
            return res.responseText;
          }

          if (res.status === 308) {
            setUploadStatusNote(null);
            const rangeMatch = res.rangeHeader?.match(/bytes=0-(\d+)/i);
            offset = rangeMatch?.[1] ? Number(rangeMatch[1]) + 1 : end;
            setUploadProgress(Math.max(2, Math.min(97, Math.round((offset / total) * 100))));
            chunkDone = true;
            continue;
          }

          if (res.status >= 500 || res.status === 429 || res.status === 408) {
            throw new Error(`HTTP_${res.status}`);
          }

          throw new Error(`Upload rejected (HTTP ${res.status}). Try again or paste a link.`);
        } catch (err) {
          if (err instanceof Error && err.message === "ABORTED") throw err;
          attempt++;
          const isRetryable =
            err instanceof Error &&
            (err.message === "NETWORK_ERROR" || err.message.startsWith("HTTP_"));
          if (!isRetryable || attempt > MAX_CHUNK_RETRIES) {
            throw new Error(
              err instanceof Error && !err.message.startsWith("HTTP_") && err.message !== "NETWORK_ERROR"
                ? err.message
                : "Connection dropped while uploading. Check your signal and try again.",
              { cause: err },
            );
          }
          const delayMs = 1000 * Math.pow(2, attempt - 1);
          setUploadStatusNote(`Reconnecting (${attempt}/${MAX_CHUNK_RETRIES})...`);
          await new Promise((r) => window.setTimeout(r, delayMs));
        }
      }
    }

    throw new Error("Upload ended without confirmation. Please try again.");
  };

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setUploadError(null);
    setUploadStatusNote(null);

    if (!isLikelyVideoFile(file)) {
      setUploadError("Please choose a video file (MP4, MOV, or WebM) from your phone.");
      return;
    }
    if (file.size > capabilities.maxBytes) {
      setUploadError(
        `This clip is ${formatFileSizeMb(file.size)} (limit ${capabilities.maxMb} MB). Trim the walk-up in your Photos app — 10–25 sec clips upload fast.`,
      );
      return;
    }

    abortedRef.current = false;
    if (localPreviewUrlRef.current) {
      URL.revokeObjectURL(localPreviewUrlRef.current);
    }
    const objUrl = URL.createObjectURL(file);
    setLocalPreviewUrl(objUrl);
    setUploadedFileName(file.name);
    setUploadedFileSize(file.size);
    setVideoDurationSec(null);
    setUploadProgress(1);

    // Inspect local MP4/MOV header (date + GPS) in parallel with upload — zero delay
    void extractVideoFileMetadata(file).then((meta) => {
      if (abortedRef.current) return;
      if (meta.recordedDate || meta.coords) {
        onVideoMetaDetected?.({
          ...meta,
          sizeBytes: file.size,
        });
      }
    });

    // Probe local clip duration via detached <video> metadata load
    const probeVideo = document.createElement("video");
    probeVideo.preload = "metadata";
    probeVideo.onloadedmetadata = () => {
      if (!abortedRef.current && Number.isFinite(probeVideo.duration) && probeVideo.duration > 0) {
        setVideoDurationSec(probeVideo.duration);
        onVideoMetaDetected?.({ durationSec: probeVideo.duration, sizeBytes: file.size });
      }
      probeVideo.src = "";
    };
    probeVideo.src = objUrl;

    await requestWakeLock();

    try {
      const initResp = await fetch(getSubmitApiUrl("/api/submit/upload-init"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contentType: file.type || "",
          fileName: file.name || "",
          sizeBytes: file.size,
          challenge: challengeContext || "",
          player: playerContext || "",
        }),
      });
      const initJson = (await initResp.json().catch(() => ({}))) as {
        ok?: boolean;
        provider?: "r2" | "gdrive";
        uploadUrl?: string;
        publicUrl?: string;
        uploadToken?: string;
        contentType?: string;
        error?: string;
      };

      if (abortedRef.current) return;

      if (!initResp.ok || !initJson.ok || !initJson.uploadUrl) {
        setUploadProgress(null);
        setUploadError(initJson.error || "Could not start upload. Paste a link instead.");
        return;
      }

      const resolvedContentType = initJson.contentType || file.type || "video/mp4";

      if (initJson.provider === "gdrive" && initJson.uploadToken) {
        const uploadedResponseText = await uploadGoogleDriveResumable(
          initJson.uploadUrl,
          file,
          resolvedContentType,
        );
        if (abortedRef.current) return;

        setUploadProgress(99);
        setUploadStatusNote("Preparing shareable video link...");

        let fileId = "";
        try {
          const driveResp = JSON.parse(uploadedResponseText) as { id?: string };
          fileId = driveResp.id || "";
        } catch {
          // ignore parse errors
        }
        if (!fileId) {
          setUploadProgress(null);
          setUploadStatusNote(null);
          setUploadError("Upload finished but could not verify the file. Please try again.");
          return;
        }
        const doneResp = await fetch(getSubmitApiUrl("/api/submit/upload-complete"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fileId, uploadToken: initJson.uploadToken }),
        });
        const doneJson = (await doneResp.json().catch(() => ({}))) as {
          ok?: boolean;
          publicUrl?: string;
          error?: string;
        };
        if (!doneResp.ok || !doneJson.ok || !doneJson.publicUrl) {
          setUploadProgress(null);
          setUploadStatusNote(null);
          setUploadError(doneJson.error || "Could not finalize uploaded clip. Try again.");
          return;
        }
        onChange(doneJson.publicUrl);
        setUploadProgress(null);
        setUploadStatusNote(null);
        return;
      }

      if (initJson.provider === "r2" && initJson.publicUrl) {
        const res = await sendXhrPut({
          url: initJson.uploadUrl,
          body: file,
          contentType: resolvedContentType,
          onChunkProgress: (loaded) => {
            if (file.size > 0) {
              setUploadProgress(Math.max(2, Math.min(98, Math.round((loaded / file.size) * 100))));
            }
          },
        });
        if (abortedRef.current) return;
        if (res.status < 200 || res.status >= 300) {
          throw new Error(`Upload failed (HTTP ${res.status}).`);
        }
        onChange(initJson.publicUrl);
        setUploadProgress(null);
        setUploadStatusNote(null);
      }
    } catch (err) {
      setUploadProgress(null);
      setUploadStatusNote(null);
      if (err instanceof Error && err.message === "ABORTED") return;
      setUploadError(
        err instanceof Error ? err.message : "Upload failed. Try again or paste a link.",
      );
    } finally {
      void releaseWakeLock();
    }
  };

  const ytThumbUrl =
    validation?.ok && validation.platform === "youtube" && validation.youtubeId
      ? `https://i.ytimg.com/vi/${validation.youtubeId}/hqdefault.jpg`
      : null;

  const isUploadedReady = Boolean(
    uploadProgress === null &&
      validation?.ok &&
      (uploadedFileName || validation.platform === "upload"),
  );
  const hasValidLink = Boolean(validation?.ok && !isUploadedReady);

  const clipMetaSummary = [
    videoDurationSec ? formatVideoDuration(videoDurationSec) : null,
    uploadedFileSize ? formatFileSizeMb(uploadedFileSize) : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={id}
          className="text-[10px] font-display font-black uppercase tracking-[0.14em] opacity-65"
        >
          {label}
        </label>
        <span className="text-[10px] opacity-60">
          {capabilities.directUpload
            ? "Camera roll or link"
            : "YouTube · IG · Vimeo · Drive"}
        </span>
      </div>

      {/* Hidden native file input (always available when directUpload is live) */}
      {capabilities.directUpload && (
        <input
          ref={fileInputRef}
          type="file"
          accept="video/*,.mp4,.mov,.m4v,.webm"
          onChange={(e) => {
            const f = e.target.files?.[0];
            void handleFileSelected(f);
            e.target.value = "";
          }}
          className="hidden"
        />
      )}

      {/* 1. Active Upload Progress Card */}
      {uploadProgress !== null ? (
        <div className={cn("rounded-xl border p-3.5 space-y-2.5", surfaceCls)}>
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold truncate inline-flex items-center gap-1.5">
              <Loader2 size={14} className="animate-spin text-purple-500 shrink-0" />
              <span className="truncate">
                {uploadStatusNote || `Uploading ${uploadedFileName || "video"}...`}
              </span>
            </span>
            <span className="font-mono text-[11px] font-black tabular-nums shrink-0">
              {uploadProgress}%
            </span>
          </div>
          <div
            className={cn(
              "h-2 w-full rounded-full overflow-hidden",
              isDark ? "bg-white/[0.08]" : "bg-black/[0.08]",
            )}
          >
            <div
              className="h-full bg-purple-600 transition-[width] duration-150"
              style={{ width: `${uploadProgress}%` }}
            />
          </div>
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className={cn("font-mono opacity-65 tabular-nums", bodyTextCls)}>
              {clipMetaSummary ? `${clipMetaSummary} · Keep screen open` : "Keep this screen open"}
            </span>
            <button
              type="button"
              onClick={cancelUpload}
              className="min-h-[32px] px-1 font-mono font-bold uppercase text-rose-500 hover:underline cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : isUploadedReady ? (
        /* 2. Uploaded Video Ready Card */
        <div
          className={cn(
            "rounded-xl border p-3 space-y-2",
            isDark
              ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-200"
              : "bg-emerald-50 border-emerald-500/30 text-emerald-900",
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <CheckCircle2 size={16} className="text-emerald-500 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold truncate">
                  {uploadedFileName || "Video uploaded & ready"}
                </div>
                {clipMetaSummary && (
                  <div className="font-mono text-[10px] opacity-75 tabular-nums">
                    {clipMetaSummary} · Ready to submit
                  </div>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                onChange("");
                setUploadedFileName(null);
                setUploadedFileSize(null);
                setVideoDurationSec(null);
                if (localPreviewUrlRef.current) {
                  URL.revokeObjectURL(localPreviewUrlRef.current);
                  setLocalPreviewUrl(null);
                }
              }}
              className="min-h-[34px] px-2.5 rounded-lg text-[10px] font-mono font-black uppercase opacity-80 hover:opacity-100 cursor-pointer shrink-0"
            >
              REPLACE
            </button>
          </div>
          {localPreviewUrl && (
            <video
              src={localPreviewUrl}
              controls
              playsInline
              muted
              className="w-full max-h-44 rounded-lg bg-black object-contain"
            />
          )}
        </div>
      ) : (
        /* 3. Video-First Single Surface: Primary Camera Roll Button (when enabled) + Inline Link Input */
        <div className="space-y-2.5">
          {capabilities.directUpload && !hasValidLink && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className={cn(
                "w-full min-h-[96px] rounded-xl border-2 border-dashed p-4 flex flex-col items-center justify-center gap-1.5 text-center transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                isDark
                  ? "border-purple-500/45 bg-purple-500/[0.08] hover:bg-purple-500/[0.14] text-zinc-100"
                  : "border-purple-500/45 bg-purple-50/80 hover:bg-purple-50 text-zinc-900",
              )}
            >
              <Video size={22} className="text-purple-500" />
              <span className="font-display text-xs font-black uppercase tracking-wider">
                PICK VIDEO FROM PHONE
              </span>
              <span className={cn("text-[11px]", bodyTextCls)}>
                Raw clip from camera roll · Up to {capabilities.maxMb} MB
              </span>
            </button>
          )}

          {capabilities.directUpload && !hasValidLink && (
            <div className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-wider opacity-50">
              <div className={cn("h-px flex-1", isDark ? "bg-white/15" : "bg-black/15")} />
              <span>or paste a link</span>
              <div className={cn("h-px flex-1", isDark ? "bg-white/15" : "bg-black/15")} />
            </div>
          )}

          {/* Paste Link Input */}
          <div className="relative">
            <Link2
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 opacity-50"
            />
            <input
              id={id}
              type="text"
              inputMode="url"
              value={value}
              onChange={(e) => {
                if (uploadError) setUploadError(null);
                onChange(e.target.value);
              }}
              onPaste={(e) => {
                if (uploadError) setUploadError(null);
                const pasted = e.clipboardData?.getData("text");
                if (pasted) {
                  const extracted = extractFirstUrlFromText(pasted);
                  if (extracted && extracted !== pasted.trim()) {
                    e.preventDefault();
                    onChange(extracted);
                  }
                }
              }}
              placeholder="Paste YouTube, Instagram, Vimeo, or Drive link..."
              className={cn(inputCls, "pl-9", value ? "pr-24" : "pr-20")}
            />
            <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
              {value && (
                <button
                  type="button"
                  onClick={() => onChange("")}
                  aria-label="Clear video link"
                  className="min-w-[30px] min-h-[32px] flex items-center justify-center opacity-55 hover:opacity-100 cursor-pointer"
                >
                  <X size={14} />
                </button>
              )}
              <button
                type="button"
                onClick={() => void handlePaste()}
                className={cn(
                  "min-h-[32px] px-2.5 rounded-lg font-mono text-[10px] font-black uppercase inline-flex items-center gap-1 cursor-pointer transition-colors",
                  isDark
                    ? "bg-white/[0.08] text-zinc-200 hover:bg-white/[0.14]"
                    : "bg-black/[0.06] text-zinc-700 hover:bg-black/[0.11]",
                )}
              >
                <ClipboardPaste size={11} />
                <span>PASTE</span>
              </button>
            </div>
          </div>

          {pasteHint && <p className={cn("text-[11px]", bodyTextCls)}>{pasteHint}</p>}

          {/* Validation + Thumbnail + Smart PREVIEW */}
          {validation && (
            validation.ok === false ? (
              <div className="text-xs text-rose-500 flex items-center gap-1.5">
                <AlertCircle size={13} className="shrink-0" />
                <span>{validation.error}</span>
              </div>
            ) : (
              <div
                className={cn(
                  "rounded-xl border px-3 py-2 flex items-center justify-between gap-2.5 text-xs",
                  validation.tier === "recommended"
                    ? isDark
                      ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-300"
                      : "bg-emerald-50 border-emerald-500/30 text-emerald-800"
                    : isDark
                      ? "bg-amber-500/10 border-amber-500/25 text-amber-200"
                      : "bg-amber-50 border-amber-500/30 text-amber-900",
                )}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {ytThumbUrl && (
                    <img
                      src={ytThumbUrl}
                      alt="YouTube video thumbnail"
                      referrerPolicy="no-referrer"
                      className="w-16 h-10 rounded-lg object-cover shrink-0 border border-black/20"
                    />
                  )}
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-mono text-[10px] font-black uppercase tracking-wider">
                      {validation.platform === "youtube"
                        ? "YouTube · Ready"
                        : validation.platform === "vimeo"
                          ? "Vimeo · Ready"
                          : validation.platform === "upload"
                            ? "Direct Video · Ready"
                            : validation.platform === "instagram"
                              ? "Instagram · Must be Public"
                              : "Google Drive · Anyone with Link"}
                    </div>
                    {validation.notice && (
                      <div className="text-[11px] opacity-90 leading-snug">{validation.notice}</div>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleTestPreview()}
                  disabled={isExpandingPreview}
                  className="shrink-0 min-h-[36px] px-2.5 rounded-lg bg-black/15 hover:bg-black/25 font-mono text-[10px] font-black uppercase inline-flex items-center gap-1 cursor-pointer"
                >
                  {isExpandingPreview ? (
                    <Loader2 size={11} className="animate-spin" />
                  ) : (
                    <Play size={11} />
                  )}
                  <span>PREVIEW</span>
                </button>
              </div>
            )
          )}

          {/* Switch to camera roll shortcut if link is currently filled */}
          {capabilities.directUpload && hasValidLink && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[32px] text-[11px] font-medium text-purple-500 hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              <UploadCloud size={12} />
              <span>Upload from phone instead</span>
            </button>
          )}

          {/* Collapsed timestamp toggle (iOS-safe 16px input) */}
          {validation?.ok &&
            (validation.platform === "youtube" || validation.platform === "vimeo") && (
              <div>
                {!showTimestamp ? (
                  <button
                    type="button"
                    onClick={() => setShowTimestamp(true)}
                    className={cn(
                      "min-h-[34px] text-[11px] font-medium inline-flex items-center gap-1.5 opacity-70 hover:opacity-100 cursor-pointer",
                      bodyTextCls,
                    )}
                  >
                    <Clock size={12} />
                    <span>Part of a longer video? Add start time</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <label
                      htmlFor={`${id}-start`}
                      className="text-xs opacity-70 whitespace-nowrap"
                    >
                      Starts at:
                    </label>
                    <input
                      id={`${id}-start`}
                      type="text"
                      value={startAtText}
                      onChange={(e) => onStartAtChange(e.target.value)}
                      placeholder="e.g. 1:24"
                      className={cn(inputCls, "w-32 font-mono")}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        onStartAtChange("");
                        setShowTimestamp(false);
                      }}
                      aria-label="Remove start time"
                      className="min-w-[36px] min-h-[36px] flex items-center justify-center opacity-55 hover:opacity-100 cursor-pointer"
                    >
                      <X size={14} />
                    </button>
                  </div>
                )}
              </div>
            )}

          {/* Phone upload helper when direct upload is not configured */}
          {!capabilities.directUpload && !validation?.ok && (
            <div>
              <button
                type="button"
                onClick={() => setShowPhoneHelper((v) => !v)}
                className="min-h-[34px] text-[11px] font-semibold text-purple-500 hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <UploadCloud size={13} />
                <span>Only have the video on your phone?</span>
                <ChevronDown
                  size={13}
                  className={cn("transition-transform", showPhoneHelper && "rotate-180")}
                />
              </button>

              {showPhoneHelper && (
                <div className={cn("mt-1.5 rounded-xl border p-3 space-y-2 text-xs", surfaceCls)}>
                  <p className={cn("text-[11px] leading-relaxed", bodyTextCls)}>
                    Upload your raw uncut clip, then paste the link above:
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <a
                      href="https://www.youtube.com/upload"
                      target="_blank"
                      rel="noopener noreferrer"
                      className={cn(
                        "min-h-[44px] rounded-lg border px-3 py-2 flex items-center justify-between gap-2 transition-colors",
                        isDark
                          ? "border-white/[0.1] hover:bg-white/[0.05]"
                          : "border-black/[0.1] hover:bg-black/[0.04]",
                      )}
                    >
                      <div className="min-w-0">
                        <div className="font-display text-[11px] font-black uppercase">
                          YouTube Unlisted
                        </div>
                        <div className="text-[10px] opacity-70">
                          Choose Unlisted (not Private)
                        </div>
                      </div>
                      <ExternalLink size={12} className="shrink-0 opacity-60" />
                    </a>
                    <a
                      href={CONFIG.LINKS.DRIVE_UPLOAD}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={cn(
                        "min-h-[44px] rounded-lg border px-3 py-2 flex items-center justify-between gap-2 transition-colors",
                        isDark
                          ? "border-white/[0.1] hover:bg-white/[0.05]"
                          : "border-black/[0.1] hover:bg-black/[0.04]",
                      )}
                    >
                      <div className="min-w-0">
                        <div className="font-display text-[11px] font-black uppercase">
                          ASR Google Drive
                        </div>
                        <div className="text-[10px] opacity-70">
                          Upload file → Copy file link
                        </div>
                      </div>
                      <ExternalLink size={12} className="shrink-0 opacity-60" />
                    </a>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {uploadError && (
        <div className="text-xs text-rose-500 flex items-start gap-1.5">
          <AlertCircle size={13} className="shrink-0 mt-0.5" />
          <span>{uploadError}</span>
        </div>
      )}

      {/* Compact 1-line filming reminder (prevents avoidable rejections) */}
      <p className={cn("text-[11px] leading-snug opacity-70", bodyTextCls)}>
        Uncut clip · Full body &amp; landing clearly visible · No slow-mo edits
      </p>
    </div>
  );
}
