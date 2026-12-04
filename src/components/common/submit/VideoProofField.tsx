import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ChevronDown,
  ClipboardPaste,
  Clock,
  ExternalLink,
  Link2,
  Loader2,
  Play,
  RotateCcw,
  UploadCloud,
  Video,
  X,
} from "lucide-react";
import { cn, CONFIG } from "../../../lib/asr-utils";
import {
  extractFirstUrlFromText,
  getSubmitApiUrl,
  isStaticDeployWithoutApi,
  type UploadedClipMeta,
  type VideoProofValidationResult,
} from "../../../lib/submission-utils";
import {
  extractVideoFileMetadata,
  formatFileSizeMb,
  formatVideoDuration,
  isLikelyVideoFile,
} from "../../../lib/video-metadata";
import type { UploadCapabilities, VideoMetaDetected } from "./types";

const GDRIVE_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB (multiple of Google Drive's required 256 KB granularity)
const MAX_CHUNK_RETRIES = 5;
const CHUNK_RETRY_DELAYS_MS = [1000, 2000, 4000, 6000, 8000];
const CHUNK_TIMEOUT_MS = 45_000;

interface WakeLockSentinelLike {
  release: () => Promise<void>;
}

interface PendingFinalizeState {
  fileId: string;
  uploadToken: string;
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
  capabilitiesLoading?: boolean;
  uploadedClipMeta?: UploadedClipMeta | null;
  onUploadedClipMetaChange?: (meta: UploadedClipMeta | null) => void;
  isQueuedAutoSubmit?: boolean;
  challengeContext?: string;
  playerContext?: string;
  isDark: boolean;
  inputCls: string;
  bodyTextCls: string;
  surfaceCls: string;
  onUploadingChange?: (uploading: boolean) => void;
  onUploadProgressChange?: (progress: number | null) => void;
  onUploadErrorChange?: (err: string | null) => void;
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
  capabilitiesLoading = false,
  uploadedClipMeta = null,
  onUploadedClipMetaChange,
  isQueuedAutoSubmit = false,
  challengeContext,
  playerContext,
  isDark,
  inputCls,
  bodyTextCls,
  surfaceCls,
  onUploadingChange,
  onUploadProgressChange,
  onUploadErrorChange,
  onVideoMetaDetected,
}: VideoProofFieldProps) {
  const [pasteHint, setPasteHint] = useState<string | null>(null);
  const [showTimestamp, setShowTimestamp] = useState(() => Boolean(startAtText.trim()));
  const [showPhoneHelper, setShowPhoneHelper] = useState(false);
  const [isExpandingPreview, setIsExpandingPreview] = useState(false);
  const [showInlinePreview, setShowInlinePreview] = useState(false);

  // Direct camera-roll upload state
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadPhase, setUploadPhase] = useState<"init" | "uploading" | "finalizing" | null>(null);
  const [uploadedBytes, setUploadedBytes] = useState<number>(0);
  const [uploadStatusNote, setUploadStatusNote] = useState<string | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(
    () => uploadedClipMeta?.fileName || null,
  );
  const [uploadedFileSize, setUploadedFileSize] = useState<number | null>(
    () => uploadedClipMeta?.sizeBytes ?? null,
  );
  const [videoDurationSec, setVideoDurationSec] = useState<number | null>(
    () => uploadedClipMeta?.durationSec ?? null,
  );
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [pendingFinalize, setPendingFinalize] = useState<PendingFinalizeState | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeXhrRef = useRef<XMLHttpRequest | null>(null);
  const abortedRef = useRef(false);
  const pasteTimerRef = useRef<number | null>(null);
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);
  const localPreviewUrlRef = useRef<string | null>(null);
  localPreviewUrlRef.current = localPreviewUrl;
  const uploadProgressRef = useRef<number | null>(null);
  uploadProgressRef.current = uploadProgress;
  const durationRef = useRef<number | null>(videoDurationSec);
  durationRef.current = videoDurationSec;

  const setUploadErrorSynced = (msg: string | null) => {
    setUploadError(msg);
    onUploadErrorChange?.(msg);
  };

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
      if (nav?.wakeLock?.request && document.visibilityState === "visible") {
        wakeLockRef.current = await nav.wakeLock.request("screen");
      }
    } catch {
      // Wake lock is optional progressive enhancement
    }
  };

  // Re-acquire screen wake lock if the user briefly switches apps and returns mid-upload
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === "visible" && uploadProgressRef.current !== null) {
        void requestWakeLock();
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  // Unmount-only cleanup (never tied to localPreviewUrl so setting a preview never aborts an active upload)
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

  // Keep local display synced if parent restores draft uploadedClipMeta or explicitly clears the URL
  useEffect(() => {
    if (!value && uploadProgress === null) {
      if (uploadedFileName || uploadedFileSize || videoDurationSec || showInlinePreview) {
        setUploadedFileName(null);
        setUploadedFileSize(null);
        setVideoDurationSec(null);
        setShowInlinePreview(false);
        setPendingFinalize(null);
      }
      if (localPreviewUrlRef.current) {
        URL.revokeObjectURL(localPreviewUrlRef.current);
        setLocalPreviewUrl(null);
      }
      return;
    }

    if (uploadedClipMeta && value && uploadedClipMeta.url === value) {
      if (!uploadedFileName && uploadedClipMeta.fileName) {
        setUploadedFileName(uploadedClipMeta.fileName);
      }
      if (uploadedFileSize === null && typeof uploadedClipMeta.sizeBytes === "number") {
        setUploadedFileSize(uploadedClipMeta.sizeBytes);
      }
      if (videoDurationSec === null && typeof uploadedClipMeta.durationSec === "number") {
        setVideoDurationSec(uploadedClipMeta.durationSec);
      }
    }
  }, [
    value,
    uploadProgress,
    uploadedClipMeta,
    uploadedFileName,
    uploadedFileSize,
    videoDurationSec,
    showInlinePreview,
  ]);

  const setCleanValue = (raw: string) => {
    const trimmed = raw.trim();
    const extracted = extractFirstUrlFromText(trimmed);
    onUploadedClipMetaChange?.(null);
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
        signal: AbortSignal.timeout(8000),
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

  const cancelUpload = () => {
    abortedRef.current = true;
    if (activeXhrRef.current) {
      activeXhrRef.current.abort();
      activeXhrRef.current = null;
    }
    void releaseWakeLock();
    setUploadProgress(null);
    setUploadPhase(null);
    setUploadedBytes(0);
    setUploadStatusNote(null);
    setUploadErrorSynced(null);
    setPendingFinalize(null);
    setUploadedFileName(null);
    setUploadedFileSize(null);
    setVideoDurationSec(null);
    setShowInlinePreview(false);
    if (localPreviewUrlRef.current) {
      URL.revokeObjectURL(localPreviewUrlRef.current);
      setLocalPreviewUrl(null);
    }
  };

  const sendXhrPut = (params: {
    url: string;
    body: Blob | null;
    contentType?: string;
    contentRange?: string;
    timeoutMs?: number;
    onChunkProgress?: (loadedBytes: number) => void;
  }): Promise<{ status: number; responseText: string; rangeHeader: string | null }> => {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      activeXhrRef.current = xhr;
      xhr.open("PUT", params.url, true);
      xhr.timeout = params.timeoutMs ?? CHUNK_TIMEOUT_MS;
      if (params.contentType) {
        xhr.setRequestHeader("Content-Type", params.contentType);
      }
      if (params.contentRange) {
        xhr.setRequestHeader("Content-Range", params.contentRange);
      }
      if (params.onChunkProgress) {
        xhr.upload.onprogress = (evt) => {
          if (evt.lengthComputable) {
            params.onChunkProgress?.(evt.loaded);
          }
        };
      }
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
      xhr.ontimeout = () => {
        activeXhrRef.current = null;
        reject(new Error("TIMEOUT"));
      };
      xhr.onabort = () => {
        activeXhrRef.current = null;
        reject(new Error("ABORTED"));
      };
      xhr.send(params.body);
    });
  };

  /**
   * Queries Google Drive's resumable upload session for the exact byte offset already committed,
   * avoiding wasted re-uploads after a cellular hiccup or timeout.
   */
  const queryGoogleDriveResumeOffset = async (
    uploadUrl: string,
    total: number,
  ): Promise<{ offset?: number; completedText?: string } | null> => {
    try {
      const probe = await sendXhrPut({
        url: uploadUrl,
        body: null,
        contentRange: `bytes */${total}`,
        timeoutMs: 12_000,
      });
      if (probe.status >= 200 && probe.status < 300) {
        return { completedText: probe.responseText };
      }
      if (probe.status === 308) {
        const rangeMatch = probe.rangeHeader?.match(/bytes=0-(\d+)/i);
        return { offset: rangeMatch?.[1] ? Number(rangeMatch[1]) + 1 : 0 };
      }
      return null;
    } catch {
      return null;
    }
  };

  /**
   * Resumable chunked Google Drive uploader (4 MB chunks, 5 retries/chunk with backoff +
   * Drive offset probing + 45s per-chunk stall timeout) so spotty outdoor 4G/5G signals
   * recover cleanly instead of hanging or restarting from 0%.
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
              setUploadedBytes(overall);
              setUploadProgress(Math.max(1, Math.min(97, Math.round((overall / total) * 100))));
            },
          });

          if (res.status >= 200 && res.status < 300) {
            setUploadedBytes(total);
            setUploadStatusNote(null);
            return res.responseText;
          }

          if (res.status === 308) {
            setUploadStatusNote(null);
            const rangeMatch = res.rangeHeader?.match(/bytes=0-(\d+)/i);
            offset = rangeMatch?.[1] ? Number(rangeMatch[1]) + 1 : end;
            setUploadedBytes(offset);
            setUploadProgress(Math.max(1, Math.min(97, Math.round((offset / total) * 100))));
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
            (err.message === "NETWORK_ERROR" ||
              err.message === "TIMEOUT" ||
              err.message.startsWith("HTTP_"));
          if (!isRetryable || attempt > MAX_CHUNK_RETRIES) {
            throw new Error(
              err instanceof Error &&
                !err.message.startsWith("HTTP_") &&
                err.message !== "NETWORK_ERROR" &&
                err.message !== "TIMEOUT"
                ? err.message
                : "Connection dropped while uploading. Check your signal and try again.",
              { cause: err },
            );
          }

          const delayMs = CHUNK_RETRY_DELAYS_MS[attempt - 1] ?? 6000;
          setUploadStatusNote(`Reconnecting (${attempt}/${MAX_CHUNK_RETRIES})...`);
          await new Promise((r) => window.setTimeout(r, delayMs));
          if (abortedRef.current) throw new Error("ABORTED", { cause: err });

          // Ask Drive where the session actually landed so we don't re-send committed bytes
          const probed = await queryGoogleDriveResumeOffset(uploadUrl, total);
          if (probed?.completedText) {
            setUploadedBytes(total);
            setUploadStatusNote(null);
            return probed.completedText;
          }
          if (typeof probed?.offset === "number" && probed.offset !== offset) {
            offset = probed.offset;
            setUploadedBytes(offset);
            setUploadProgress(Math.max(1, Math.min(97, Math.round((offset / total) * 100))));
            chunkDone = true;
          }
        }
      }
    }

    throw new Error("Upload ended without confirmation. Please try again.");
  };

  /**
   * Finalizes a completed Google Drive upload with automatic retries so a brief blip at 99%
   * never throws away a finished multi-hundred-MB upload.
   */
  const finalizeDriveUploadWithRetry = async (
    fileId: string,
    uploadToken: string,
    metaSeed: { fileName?: string; sizeBytes?: number },
  ): Promise<boolean> => {
    setUploadPhase("finalizing");
    setUploadProgress(99);
    setUploadStatusNote("Finishing up...");
    setUploadErrorSynced(null);

    let lastError = "Could not finalize uploaded clip. Tap Retry below.";
    for (let attempt = 1; attempt <= 3; attempt++) {
      if (abortedRef.current) return false;
      try {
        if (attempt > 1) {
          setUploadStatusNote(`Finishing up (retry ${attempt}/3)...`);
        }
        const doneResp = await fetch(getSubmitApiUrl("/api/submit/upload-complete"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fileId, uploadToken }),
          signal: AbortSignal.timeout(25_000),
        });
        const doneJson = (await doneResp.json().catch(() => ({}))) as {
          ok?: boolean;
          publicUrl?: string;
          error?: string;
        };
        if (doneResp.ok && doneJson.ok && doneJson.publicUrl) {
          setPendingFinalize(null);
          onUploadedClipMetaChange?.({
            url: doneJson.publicUrl,
            fileName: metaSeed.fileName,
            sizeBytes: metaSeed.sizeBytes,
            durationSec: durationRef.current ?? undefined,
          });
          onChange(doneJson.publicUrl);
          setUploadProgress(null);
          setUploadPhase(null);
          setUploadStatusNote(null);
          setUploadErrorSynced(null);
          return true;
        }
        lastError = doneJson.error || lastError;
        // Non-retryable 4xx (except 408/429)
        if (doneResp.status >= 400 && doneResp.status < 500 && doneResp.status !== 408 && doneResp.status !== 429) {
          break;
        }
      } catch {
        lastError = "Connection hiccup while finishing upload. Tap Retry below.";
      }
      if (attempt < 3) {
        await new Promise((r) => window.setTimeout(r, attempt * 1500));
      }
    }

    setPendingFinalize({ fileId, uploadToken });
    setUploadProgress(null);
    setUploadPhase(null);
    setUploadStatusNote(null);
    setUploadErrorSynced(lastError);
    return false;
  };

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setUploadErrorSynced(null);
    setUploadStatusNote(null);
    setPendingFinalize(null);
    setShowInlinePreview(false);

    if (!isLikelyVideoFile(file)) {
      setUploadErrorSynced("Please choose a video file (MP4, MOV, or WebM).");
      return;
    }
    if (file.size > capabilities.maxBytes) {
      setUploadErrorSynced(
        `This clip is ${formatFileSizeMb(file.size)} (limit ${capabilities.maxMb} MB). Trim the walk-up in Photos — 10–25 sec clips upload fast.`,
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
    setUploadedBytes(0);
    setVideoDurationSec(null);
    setUploadPhase("init");
    setUploadProgress(0);
    setUploadStatusNote("Starting upload...");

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

    // Probe local clip duration via detached <video> metadata load (iOS-safe muted + playsInline)
    const probeVideo = document.createElement("video");
    probeVideo.preload = "metadata";
    probeVideo.muted = true;
    probeVideo.playsInline = true;
    probeVideo.onloadedmetadata = () => {
      if (!abortedRef.current && Number.isFinite(probeVideo.duration) && probeVideo.duration > 0) {
        setVideoDurationSec(probeVideo.duration);
        onVideoMetaDetected?.({ durationSec: probeVideo.duration, sizeBytes: file.size });
      }
      probeVideo.src = "";
    };
    probeVideo.onerror = () => {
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
        signal: AbortSignal.timeout(45_000),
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
        setUploadPhase(null);
        setUploadStatusNote(null);
        setUploadErrorSynced(initJson.error || "Could not start upload. Paste a link instead.");
        return;
      }

      const resolvedContentType = initJson.contentType || file.type || "video/mp4";
      setUploadPhase("uploading");
      setUploadStatusNote(null);
      setUploadProgress(1);

      if (initJson.provider === "gdrive" && initJson.uploadToken) {
        const uploadedResponseText = await uploadGoogleDriveResumable(
          initJson.uploadUrl,
          file,
          resolvedContentType,
        );
        if (abortedRef.current) return;

        let fileId = "";
        try {
          const driveResp = JSON.parse(uploadedResponseText) as { id?: string };
          fileId = driveResp.id || "";
        } catch {
          // ignore parse errors
        }
        if (!fileId) {
          setUploadProgress(null);
          setUploadPhase(null);
          setUploadStatusNote(null);
          setUploadErrorSynced("Upload finished but could not verify the file. Please try again.");
          return;
        }
        await finalizeDriveUploadWithRetry(fileId, initJson.uploadToken, {
          fileName: file.name,
          sizeBytes: file.size,
        });
        return;
      }

      if (initJson.provider === "r2" && initJson.publicUrl) {
        const res = await sendXhrPut({
          url: initJson.uploadUrl,
          body: file,
          contentType: resolvedContentType,
          timeoutMs: 120_000,
          onChunkProgress: (loaded) => {
            setUploadedBytes(loaded);
            if (file.size > 0) {
              setUploadProgress(Math.max(1, Math.min(98, Math.round((loaded / file.size) * 100))));
            }
          },
        });
        if (abortedRef.current) return;
        if (res.status < 200 || res.status >= 300) {
          throw new Error(`Upload failed (HTTP ${res.status}).`);
        }
        onUploadedClipMetaChange?.({
          url: initJson.publicUrl,
          fileName: file.name,
          sizeBytes: file.size,
          durationSec: durationRef.current ?? undefined,
        });
        onChange(initJson.publicUrl);
        setUploadProgress(null);
        setUploadPhase(null);
        setUploadStatusNote(null);
        setUploadErrorSynced(null);
      }
    } catch (err) {
      setUploadProgress(null);
      setUploadPhase(null);
      setUploadStatusNote(null);
      if (err instanceof Error && err.message === "ABORTED") return;
      setUploadErrorSynced(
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

  const isRestoredDirectUpload = Boolean(
    uploadedClipMeta && value && uploadedClipMeta.url === value,
  );
  const isUploadedReady = Boolean(
    uploadProgress === null &&
      validation?.ok &&
      (uploadedFileName || isRestoredDirectUpload || validation.platform === "upload"),
  );
  const hasValidLink = Boolean(validation?.ok && !isUploadedReady);

  const clipMetaSummary = [
    videoDurationSec ? formatVideoDuration(videoDurationSec) : null,
    uploadedFileSize ? formatFileSizeMb(uploadedFileSize) : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const progressHeadline =
    uploadStatusNote ||
    (uploadPhase === "uploading" && uploadedFileSize
      ? `Uploading clip · ${formatFileSizeMb(uploadedBytes)} / ${formatFileSizeMb(uploadedFileSize)}`
      : "Uploading clip...");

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
          {capabilities.directUpload || capabilitiesLoading
            ? "Upload or link"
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
        <div
          className={cn(
            "rounded-xl border p-3.5 space-y-2.5",
            isDark
              ? "bg-purple-500/[0.06] border-purple-500/25"
              : "bg-purple-50/70 border-purple-500/25",
          )}
        >
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold truncate inline-flex items-center gap-1.5">
              <Loader2 size={14} className="animate-spin text-purple-500 shrink-0" />
              <span className="truncate">{progressHeadline}</span>
            </span>
            <span className="font-mono text-[11px] font-black tabular-nums shrink-0">
              {uploadPhase === "init" ? "…" : `${uploadProgress}%`}
            </span>
          </div>
          <div
            className={cn(
              "h-2 w-full rounded-full overflow-hidden",
              isDark ? "bg-white/[0.08]" : "bg-black/[0.08]",
            )}
          >
            <div
              className={cn(
                "h-full bg-purple-600 transition-[width] duration-150",
                uploadPhase === "init" && "animate-pulse",
              )}
              style={{ width: `${Math.max(uploadPhase === "init" ? 8 : 2, uploadProgress)}%` }}
            />
          </div>
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span
              className={cn(
                "font-medium leading-snug",
                isQueuedAutoSubmit
                  ? "text-purple-500 font-semibold"
                  : isDark
                    ? "text-zinc-300"
                    : "text-zinc-700",
              )}
            >
              {isQueuedAutoSubmit
                ? "Auto-submitting when done · Keep screen open"
                : "Keep this screen open until it finishes"}
            </span>
            <button
              type="button"
              onClick={cancelUpload}
              className="min-h-[32px] px-1 font-mono font-bold uppercase text-rose-500 hover:underline cursor-pointer shrink-0"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : isUploadedReady ? (
        /* 2. Video Attached Card (non-green so users never confuse upload completion with final submission!) */
        <div
          className={cn(
            "rounded-xl border p-3 space-y-2.5",
            isDark
              ? "bg-purple-500/[0.08] border-purple-500/30 text-purple-100"
              : "bg-purple-50/80 border-purple-500/30 text-purple-950",
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className={cn(
                  "w-8 h-8 rounded-lg flex items-center justify-center shrink-0",
                  isDark ? "bg-purple-500/20 text-purple-300" : "bg-purple-500/15 text-purple-700",
                )}
              >
                <Video size={16} />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold truncate">Clip attached</div>
                <div className="font-mono text-[10px] opacity-80 tabular-nums truncate">
                  {clipMetaSummary ? `${clipMetaSummary} · ` : ""}
                  Not submitted yet
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (localPreviewUrl) {
                    setShowInlinePreview((v) => !v);
                  } else if (validation?.ok) {
                    onOpenVideo(validation.normalizedUrl, previewTitle);
                  }
                }}
                className={cn(
                  "min-h-[34px] px-2.5 rounded-lg font-mono text-[10px] font-black uppercase inline-flex items-center gap-1 cursor-pointer transition-colors",
                  isDark
                    ? "bg-white/[0.08] hover:bg-white/[0.14] text-zinc-100"
                    : "bg-black/[0.06] hover:bg-black/[0.11] text-zinc-800",
                )}
              >
                <Play size={10} />
                <span>{showInlinePreview ? "HIDE" : "PREVIEW"}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onUploadedClipMetaChange?.(null);
                  onChange("");
                  setUploadedFileName(null);
                  setUploadedFileSize(null);
                  setVideoDurationSec(null);
                  setShowInlinePreview(false);
                  if (localPreviewUrlRef.current) {
                    URL.revokeObjectURL(localPreviewUrlRef.current);
                    setLocalPreviewUrl(null);
                  }
                }}
                className="min-h-[34px] px-2 rounded-lg text-[10px] font-mono font-black uppercase opacity-75 hover:opacity-100 cursor-pointer shrink-0"
              >
                REPLACE
              </button>
            </div>
          </div>
          {showInlinePreview && localPreviewUrl && (
            <video
              src={localPreviewUrl}
              controls
              playsInline
              className="w-full max-h-44 rounded-lg bg-black object-contain"
            />
          )}
        </div>
      ) : (
        /* 3. Video-First Single Surface: Primary Upload Button + Inline Link Input */
        <div className="space-y-2.5">
          {!hasValidLink && capabilitiesLoading && !capabilities.directUpload ? (
            /* Zero-layout-shift placeholder while cold-boot capabilities resolve */
            <div
              className={cn(
                "w-full min-h-[96px] rounded-xl border-2 border-dashed p-4 flex flex-col items-center justify-center gap-1.5 text-center",
                isDark
                  ? "border-white/[0.12] bg-white/[0.02] text-zinc-400"
                  : "border-black/[0.12] bg-black/[0.02] text-zinc-500",
              )}
            >
              <Loader2 size={18} className="animate-spin text-purple-500" />
              <span className="font-display text-xs font-black uppercase tracking-wider">
                PREPARING VIDEO UPLOAD
              </span>
              <span className="text-[11px] opacity-75">Or paste a link below</span>
            </div>
          ) : (
            capabilities.directUpload &&
            !hasValidLink && (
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
                  UPLOAD VIDEO
                </span>
                <span className={cn("text-[11px]", bodyTextCls)}>
                  Camera roll or file · Up to {capabilities.maxMb} MB
                </span>
              </button>
            )
          )}

          {(capabilities.directUpload || capabilitiesLoading) && !hasValidLink && (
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
                if (uploadError) setUploadErrorSynced(null);
                onUploadedClipMetaChange?.(null);
                onChange(e.target.value);
              }}
              onPaste={(e) => {
                if (uploadError) setUploadErrorSynced(null);
                const pasted = e.clipboardData?.getData("text");
                if (pasted) {
                  const extracted = extractFirstUrlFromText(pasted);
                  if (extracted && extracted !== pasted.trim()) {
                    e.preventDefault();
                    onUploadedClipMetaChange?.(null);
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
                  onClick={() => {
                    onUploadedClipMetaChange?.(null);
                    onChange("");
                  }}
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
          {validation &&
            (validation.ok === false ? (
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
                      ? "bg-purple-500/[0.08] border-purple-500/30 text-purple-100"
                      : "bg-purple-50/80 border-purple-500/30 text-purple-950"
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
                        ? "YouTube · Attached"
                        : validation.platform === "vimeo"
                          ? "Vimeo · Attached"
                          : validation.platform === "upload"
                            ? "Direct Video · Attached"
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
            ))}

          {/* Switch to camera roll shortcut if link is currently filled */}
          {capabilities.directUpload && hasValidLink && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[32px] text-[11px] font-medium text-purple-500 hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              <UploadCloud size={12} />
              <span>Upload a video file instead</span>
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

          {/* Manual phone upload helper ONLY when direct upload is confirmed unavailable */}
          {!capabilities.directUpload && !capabilitiesLoading && !validation?.ok && (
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
        <div
          className={cn(
            "rounded-xl border px-3 py-2 text-xs flex items-center justify-between gap-2",
            isDark
              ? "bg-rose-500/10 border-rose-500/30 text-rose-200"
              : "bg-rose-50 border-rose-500/30 text-rose-800",
          )}
        >
          <div className="flex items-start gap-1.5 min-w-0">
            <AlertCircle size={13} className="shrink-0 mt-0.5 text-rose-500" />
            <span>{uploadError}</span>
          </div>
          {pendingFinalize && (
            <button
              type="button"
              onClick={() =>
                void finalizeDriveUploadWithRetry(
                  pendingFinalize.fileId,
                  pendingFinalize.uploadToken,
                  {
                    fileName: uploadedFileName || undefined,
                    sizeBytes: uploadedFileSize ?? undefined,
                  },
                )
              }
              className="shrink-0 min-h-[32px] px-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-mono text-[10px] font-black uppercase inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw size={11} />
              <span>RETRY</span>
            </button>
          )}
        </div>
      )}

      {/* Compact 1-line filming reminder (prevents avoidable rejections) */}
      <p className={cn("text-[11px] leading-snug opacity-70", bodyTextCls)}>
        Uncut clip · Full body &amp; landing visible · No slow-mo edits
      </p>
    </div>
  );
}
