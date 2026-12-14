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
import {
  extractVideoFileMetadata,
  formatFileSizeMb,
  formatVideoDuration,
  isLikelyVideoFile,
  sniffVideoContainer,
} from "../../../lib/video-metadata";
import type { UploadCapabilities, VideoMetaDetected } from "./types";

const GDRIVE_SMALL_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB (multiple of 256 KB)
const GDRIVE_LARGE_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MB for >= 25 MB clips (cuts HTTP round-trips in half)
const GDRIVE_LARGE_FILE_THRESHOLD = 25 * 1024 * 1024;
const MAX_CHUNK_RETRIES = 5;
const CHUNK_RETRY_DELAYS_MS = [1000, 2000, 4000, 6000, 8000];
const CHUNK_TIMEOUT_MS = 45_000;
const R2_STALL_TIMEOUT_MS = 45_000;
const R2_MAX_CEILING_MS = 10 * 60_000;
const R2_MAX_RETRIES = 2;
const R2_RETRY_DELAYS_MS = [1200, 2800];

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
  const [showLinkInput, setShowLinkInput] = useState(() => Boolean(value.trim()));
  const [isExpandingPreview, setIsExpandingPreview] = useState(false);
  const [showInlinePreview, setShowInlinePreview] = useState(false);
  const linkInputRef = useRef<HTMLInputElement | null>(null);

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

  // Auto-expand link input whenever a non-upload link is populated (e.g. share target or draft restore)
  useEffect(() => {
    if (value.trim() && !uploadedFileName && !(uploadedClipMeta && uploadedClipMeta.url === value)) {
      setShowLinkInput(true);
    }
  }, [value, uploadedFileName, uploadedClipMeta]);

  const clearLocalClipState = () => {
    setUploadedFileName(null);
    setUploadedFileSize(null);
    setVideoDurationSec(null);
    setShowInlinePreview(false);
    if (localPreviewUrlRef.current) {
      URL.revokeObjectURL(localPreviewUrlRef.current);
      setLocalPreviewUrl(null);
    }
  };

  const setCleanValue = (raw: string) => {
    const trimmed = raw.trim();
    const extracted = extractFirstUrlFromText(trimmed);
    clearLocalClipState();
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
    relayToken?: string;
    timeoutMs?: number;
    stallTimeoutMs?: number;
    onChunkProgress?: (loadedBytes: number) => void;
  }): Promise<{ status: number; responseText: string; rangeHeader: string | null }> => {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      activeXhrRef.current = xhr;
      let stallTimer: number | null = null;
      let timedOutByStall = false;

      const clearStallTimer = () => {
        if (stallTimer !== null) {
          window.clearTimeout(stallTimer);
          stallTimer = null;
        }
      };

      const resetStallTimer = () => {
        if (!params.stallTimeoutMs) return;
        clearStallTimer();
        stallTimer = window.setTimeout(() => {
          timedOutByStall = true;
          xhr.abort();
        }, params.stallTimeoutMs);
      };

      xhr.open("PUT", params.url, true);
      xhr.timeout = params.timeoutMs ?? CHUNK_TIMEOUT_MS;
      if (params.contentType) {
        xhr.setRequestHeader("Content-Type", params.contentType);
      }
      if (params.contentRange) {
        xhr.setRequestHeader("Content-Range", params.contentRange);
      }
      if (params.relayToken) {
        xhr.setRequestHeader("X-Upload-Relay-Token", params.relayToken);
      }
      xhr.upload.onprogress = (evt) => {
        resetStallTimer();
        if (evt.lengthComputable && params.onChunkProgress) {
          params.onChunkProgress(evt.loaded);
        }
      };
      xhr.onload = () => {
        clearStallTimer();
        activeXhrRef.current = null;
        resolve({
          status: xhr.status,
          responseText: xhr.responseText || "",
          rangeHeader: xhr.getResponseHeader("Range"),
        });
      };
      xhr.onerror = () => {
        clearStallTimer();
        activeXhrRef.current = null;
        reject(new Error("NETWORK_ERROR"));
      };
      xhr.ontimeout = () => {
        clearStallTimer();
        activeXhrRef.current = null;
        reject(new Error("TIMEOUT"));
      };
      xhr.onabort = () => {
        clearStallTimer();
        activeXhrRef.current = null;
        reject(new Error(timedOutByStall && !abortedRef.current ? "TIMEOUT" : "ABORTED"));
      };
      resetStallTimer();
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
    relayToken?: string,
  ): Promise<{ offset?: number; completedText?: string } | null> => {
    try {
      const probe = await sendXhrPut({
        url: uploadUrl,
        body: null,
        contentRange: `bytes */${total}`,
        relayToken,
        timeoutMs: 12_000,
      });
      if (probe.status >= 200 && probe.status < 300) {
        return { completedText: probe.responseText };
      }
      if (probe.status === 308) {
        const rangeMatch = probe.rangeHeader?.match(/bytes=0-(\d+)/i);
        return { offset: rangeMatch?.[1] ? Number(rangeMatch[1]) + 1 : undefined };
      }
      return null;
    } catch {
      return null;
    }
  };

  /**
   * Resumable chunked Google Drive uploader (adaptive 4 MB / 8 MB chunks, 5 retries/chunk with
   * backoff + forward-only Drive offset probing + 45s per-chunk stall timeout) so spotty outdoor
   * 4G/5G signals recover cleanly instead of hanging or restarting from 0%.
   */
  const uploadGoogleDriveResumable = async (
    uploadUrl: string,
    file: File,
    contentType: string,
    relayToken?: string,
  ): Promise<string> => {
    const total = file.size;
    const chunkSize =
      total >= GDRIVE_LARGE_FILE_THRESHOLD ? GDRIVE_LARGE_CHUNK_BYTES : GDRIVE_SMALL_CHUNK_BYTES;
    let offset = 0;

    while (offset < total) {
      if (abortedRef.current) throw new Error("ABORTED");
      const end = Math.min(offset + chunkSize, total);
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
            relayToken,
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

          throw new Error(
            "Upload couldn't finish. Check your connection and try again, or paste a link instead.",
          );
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

          // Ask Drive where the session actually landed (only advance forward, never rewind)
          const probed = await queryGoogleDriveResumeOffset(uploadUrl, total, relayToken);
          if (probed?.completedText) {
            setUploadedBytes(total);
            setUploadStatusNote(null);
            return probed.completedText;
          }
          if (typeof probed?.offset === "number" && probed.offset > offset) {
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
          signal: createTimeoutSignal(getSubmitRequestTimeoutMs(25_000, 45_000)),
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
            uploadToken,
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
    const validContainer = await sniffVideoContainer(file);
    if (!validContainer) {
      setUploadErrorSynced(
        "This file doesn't look like a playable video clip. Pick an MP4, MOV, or WebM from your camera roll.",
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
      probeVideo.removeAttribute("src");
      probeVideo.load();
    };
    probeVideo.onerror = () => {
      probeVideo.removeAttribute("src");
      probeVideo.load();
    };
    probeVideo.src = objUrl;

    await requestWakeLock();

    try {
      type UploadInitResponse = {
        ok?: boolean;
        provider?: "r2" | "gdrive";
        uploadUrl?: string;
        publicUrl?: string;
        uploadToken?: string;
        chunkRelayUrl?: string;
        chunkRelayToken?: string;
        contentType?: string;
        error?: string;
      };

      const initPayload = JSON.stringify({
        contentType: file.type || "",
        fileName: file.name || "",
        sizeBytes: file.size,
        challenge: challengeContext || "",
        player: playerContext || "",
      });

      let initResp: Response | null = null;
      let initJson: UploadInitResponse = {};
      const initTimeoutMs = getSubmitRequestTimeoutMs(30_000, 65_000);

      for (let initAttempt = 1; initAttempt <= 2; initAttempt++) {
        if (abortedRef.current) return;
        try {
          if (initAttempt > 1) {
            setUploadStatusNote("Waking upload server...");
          }
          initResp = await fetch(getSubmitApiUrl("/api/submit/upload-init"), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: initPayload,
            signal: createTimeoutSignal(initTimeoutMs),
          });
          initJson = (await initResp.json().catch(() => ({}))) as UploadInitResponse;
          const isTransientGateway =
            initResp.status === 502 ||
            initResp.status === 503 ||
            initResp.status === 504 ||
            initResp.status === 408;
          const isExplicitUnavailable =
            typeof initJson.error === "string" &&
            /not available|not configured/i.test(initJson.error);
          if (!initResp.ok && isTransientGateway && !isExplicitUnavailable && initAttempt < 2) {
            await new Promise((r) => window.setTimeout(r, 1500));
            continue;
          }
          break;
        } catch (initErr) {
          if (abortedRef.current) return;
          if (initAttempt < 2) {
            setUploadStatusNote("Waking upload server...");
            await new Promise((r) => window.setTimeout(r, 1500));
            continue;
          }
          throw initErr;
        }
      }

      if (abortedRef.current) return;

      if (!initResp || !initResp.ok || !initJson.ok || !initJson.uploadUrl) {
        clearLocalClipState();
        setUploadProgress(null);
        setUploadPhase(null);
        setUploadStatusNote(null);
        setShowLinkInput(true);
        setUploadErrorSynced(initJson.error || "Could not start upload. Paste a video link instead.");
        return;
      }

      const resolvedContentType = initJson.contentType || file.type || "video/mp4";
      setUploadPhase("uploading");
      setUploadStatusNote(null);
      setUploadProgress(1);

      if (initJson.provider === "gdrive" && initJson.uploadToken) {
        const useServerChunkRelay = Boolean(initJson.chunkRelayUrl && initJson.chunkRelayToken);
        const targetUploadUrl = useServerChunkRelay
          ? getSubmitApiUrl(initJson.chunkRelayUrl!)
          : initJson.uploadUrl;
        const uploadedResponseText = await uploadGoogleDriveResumable(
          targetUploadUrl,
          file,
          resolvedContentType,
          useServerChunkRelay ? initJson.chunkRelayToken : undefined,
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
          clearLocalClipState();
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
        let r2Success = false;
        for (let attempt = 0; attempt <= R2_MAX_RETRIES; attempt++) {
          if (abortedRef.current) return;
          try {
            if (attempt > 0) {
              setUploadStatusNote(`Reconnecting (${attempt}/${R2_MAX_RETRIES})...`);
            }
            const res = await sendXhrPut({
              url: initJson.uploadUrl,
              body: file,
              contentType: resolvedContentType,
              timeoutMs: R2_MAX_CEILING_MS,
              stallTimeoutMs: R2_STALL_TIMEOUT_MS,
              onChunkProgress: (loaded) => {
                setUploadStatusNote(null);
                setUploadedBytes(loaded);
                if (file.size > 0) {
                  setUploadProgress(
                    Math.max(1, Math.min(98, Math.round((loaded / file.size) * 100))),
                  );
                }
              },
            });
            if (abortedRef.current) return;
            if (res.status >= 200 && res.status < 300) {
              r2Success = true;
              break;
            }
            if (res.status >= 500 || res.status === 429 || res.status === 408) {
              throw new Error(`HTTP_${res.status}`);
            }
            throw new Error(
              "Upload couldn't finish. Check your connection and try again, or paste a link instead.",
            );
          } catch (err) {
            if (err instanceof Error && err.message === "ABORTED") throw err;
            const isRetryable =
              err instanceof Error &&
              (err.message === "NETWORK_ERROR" ||
                err.message === "TIMEOUT" ||
                err.message.startsWith("HTTP_"));
            if (!isRetryable || attempt >= R2_MAX_RETRIES) {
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
            const delayMs = R2_RETRY_DELAYS_MS[attempt] ?? 2800;
            await new Promise((r) => window.setTimeout(r, delayMs));
          }
        }
        if (!r2Success) return;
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
      clearLocalClipState();
      setShowLinkInput(true);
      setUploadErrorSynced(
        err instanceof Error
          ? err.message
          : "Upload couldn't finish. Try again or paste a link instead.",
      );
    } finally {
      void releaseWakeLock();
    }
  };

  const [failedThumbUrl, setFailedThumbUrl] = useState<string | null>(null);
  const previewThumbUrl = validation?.ok
    ? resolveVideoThumbnailUrl(validation.normalizedUrl || value, "sm")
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

  const shouldShowLinkBox =
    showLinkInput || Boolean(value.trim()) || (!capabilities.directUpload && !capabilitiesLoading);

  return (
    <div className="space-y-2.5">
      {!hideLabel && (
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor={id}
            className={cn(
              "text-xs font-display font-black uppercase tracking-[0.12em]",
              isDark ? "text-zinc-300" : "text-zinc-700",
            )}
          >
            {label}
          </label>
          <span className={cn("text-xs", bodyTextCls)}>
            {capabilities.directUpload || capabilitiesLoading
              ? "Phone video or link"
              : "YouTube · IG · Vimeo · Drive"}
          </span>
        </div>
      )}

      {/* Hidden native file input — video/* opens Camera Roll / Gallery directly on iOS & Android */}
      {capabilities.directUpload && (
        <input
          ref={fileInputRef}
          type="file"
          accept="video/*"
          onChange={(e) => {
            const f = e.target.files?.[0];
            void handleFileSelected(f);
            e.target.value = "";
          }}
          className="hidden"
        />
      )}

      {/* 1. Active Upload Progress Card with instant local thumbnail */}
      {uploadProgress !== null ? (
        <div
          className={cn(
            "rounded-xl border p-3.5 space-y-3",
            isDark
              ? "bg-blue-500/[0.07] border-blue-500/30"
              : "bg-blue-50/80 border-blue-500/30",
          )}
        >
          <div className="flex items-center gap-3">
            {localPreviewUrl && (
              <video
                src={localPreviewUrl}
                muted
                playsInline
                preload="metadata"
                className="w-14 h-14 rounded-lg object-cover bg-black shrink-0 border border-black/20"
              />
            )}
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold truncate inline-flex items-center gap-1.5">
                  <Loader2 size={14} className="animate-spin text-blue-500 shrink-0" />
                  <span className="truncate">{progressHeadline}</span>
                </span>
                <span className="font-mono text-xs font-black tabular-nums shrink-0">
                  {uploadPhase === "init" ? "…" : `${uploadProgress}%`}
                </span>
              </div>
              <div
                className={cn(
                  "h-2.5 w-full rounded-full overflow-hidden",
                  isDark ? "bg-white/[0.08]" : "bg-black/[0.08]",
                )}
              >
                <div
                  className={cn(
                    "h-full bg-blue-600 transition-[width] duration-150",
                    uploadPhase === "init" && "animate-pulse",
                  )}
                  style={{ width: `${Math.max(uploadPhase === "init" ? 8 : 2, uploadProgress)}%` }}
                />
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 text-xs">
            <span
              className={cn(
                "font-medium leading-snug",
                isQueuedAutoSubmit
                  ? "text-blue-500 font-semibold"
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
              className="min-h-[44px] px-2.5 font-mono text-xs font-bold uppercase text-rose-500 hover:underline cursor-pointer shrink-0"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : isUploadedReady ? (
        /* 2. Video Attached Card (non-green so users never confuse upload completion with final submission!) */
        <div
          className={cn(
            "rounded-xl border p-3.5 space-y-3",
            isDark
              ? "bg-blue-500/[0.08] border-blue-500/35 text-blue-100"
              : "bg-blue-50/85 border-blue-500/35 text-blue-950",
          )}
        >
          <div className="flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              {localPreviewUrl ? (
                <video
                  src={localPreviewUrl}
                  muted
                  playsInline
                  preload="metadata"
                  className="w-12 h-12 rounded-lg object-cover bg-black shrink-0 border border-black/20"
                />
              ) : (
                <div
                  className={cn(
                    "w-11 h-11 rounded-lg flex items-center justify-center shrink-0",
                    isDark ? "bg-blue-500/20 text-blue-300" : "bg-blue-500/15 text-blue-700",
                  )}
                >
                  <Video size={18} />
                </div>
              )}
              <div className="min-w-0">
                <div className="text-sm font-bold truncate">Video uploaded</div>
                <div className="font-mono text-xs opacity-85 tabular-nums truncate">
                  {clipMetaSummary ? `${clipMetaSummary} · ` : ""}
                  Tap Submit below to finish
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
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
                  "min-h-[44px] px-3 rounded-lg font-mono text-xs font-black uppercase inline-flex items-center gap-1.5 cursor-pointer transition-colors",
                  isDark
                    ? "bg-white/[0.1] hover:bg-white/[0.16] text-zinc-100"
                    : "bg-black/[0.07] hover:bg-black/[0.12] text-zinc-800",
                )}
              >
                <Play size={12} />
                <span>{showInlinePreview ? "HIDE" : "PLAY"}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onUploadedClipMetaChange?.(null);
                  onChange("");
                  clearLocalClipState();
                  setShowLinkInput(false);
                }}
                className="min-h-[44px] px-2.5 rounded-lg text-xs font-mono font-black uppercase opacity-80 hover:opacity-100 cursor-pointer shrink-0"
              >
                CHANGE
              </button>
            </div>
          </div>
          {showInlinePreview && localPreviewUrl && (
            <video
              src={localPreviewUrl}
              controls
              playsInline
              className="w-full max-h-52 rounded-lg bg-black object-contain"
            />
          )}
        </div>
      ) : (
        /* 3. Single-Focus Picker: One Big Camera Roll Button + Clean 1-Tap Link Toggle */
        <div className="space-y-2.5">
          {!hasValidLink && capabilitiesLoading && !capabilities.directUpload ? (
            <div
              className={cn(
                "w-full min-h-[104px] rounded-xl border-2 border-dashed p-4 flex flex-col items-center justify-center gap-1.5 text-center",
                isDark
                  ? "border-white/[0.14] bg-white/[0.02] text-zinc-300"
                  : "border-black/[0.14] bg-black/[0.02] text-zinc-600",
              )}
            >
              <Loader2 size={20} className="animate-spin text-blue-500" />
              <span className="font-display text-sm font-black uppercase tracking-wider">
                GETTING UPLOAD READY...
              </span>
              <span className="text-xs opacity-80">Or paste a video link below</span>
            </div>
          ) : (
            capabilities.directUpload &&
            !hasValidLink && (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className={cn(
                  "w-full min-h-[104px] rounded-xl border-2 border-dashed p-4 flex flex-col items-center justify-center gap-1.5 text-center transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                  isDark
                    ? "border-blue-500/50 bg-blue-500/[0.1] hover:bg-blue-500/[0.16] text-white"
                    : "border-blue-500/50 bg-blue-50/90 hover:bg-blue-100/80 text-zinc-900",
                )}
              >
                <Video size={24} className="text-blue-500" />
                <span className="font-display text-sm font-black uppercase tracking-wider">
                  PICK VIDEO FROM PHONE
                </span>
                <span className={cn("text-xs", bodyTextCls)}>
                  Camera roll or file · Up to {capabilities.maxMb} MB
                </span>
              </button>
            )
          )}

          {/* 1-tap toggle to reveal link input when direct upload is the primary path */}
          {capabilities.directUpload && !shouldShowLinkBox && !hasValidLink && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => {
                  setShowLinkInput(true);
                  window.setTimeout(() => linkInputRef.current?.focus(), 40);
                }}
                className={cn(
                  "min-h-[44px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer",
                  isDark
                    ? "text-zinc-300 hover:text-white hover:bg-white/[0.06]"
                    : "text-zinc-700 hover:text-black hover:bg-black/[0.05]",
                )}
              >
                <Link2 size={14} className="text-blue-500" />
                <span>Have a YouTube or Instagram link instead?</span>
              </button>
            </div>
          )}

          {/* Paste Link Input */}
          {shouldShowLinkBox && (
            <div className="space-y-2">
              {(capabilities.directUpload || capabilitiesLoading) && !hasValidLink && (
                <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider opacity-60">
                  <div className={cn("h-px flex-1", isDark ? "bg-white/15" : "bg-black/15")} />
                  <span>or paste a link</span>
                  <div className={cn("h-px flex-1", isDark ? "bg-white/15" : "bg-black/15")} />
                </div>
              )}

              <div className="relative">
                <Link2
                  size={16}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 opacity-55"
                />
                <input
                  ref={linkInputRef}
                  id={id}
                  type="text"
                  inputMode="url"
                  value={value}
                  onChange={(e) => {
                    if (uploadError) setUploadErrorSynced(null);
                    clearLocalClipState();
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
                        clearLocalClipState();
                        onUploadedClipMetaChange?.(null);
                        onChange(extracted);
                      }
                    }
                  }}
                  placeholder="paste video link..."
                  className={cn(inputCls, "pl-9", value ? "pr-28" : "pr-22")}
                />
                <div className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                  {value && (
                    <button
                      type="button"
                      onClick={() => {
                        clearLocalClipState();
                        onUploadedClipMetaChange?.(null);
                        onChange("");
                      }}
                      aria-label="Clear video link"
                      className="min-w-[44px] min-h-[44px] flex items-center justify-center opacity-65 hover:opacity-100 cursor-pointer"
                    >
                      <X size={16} />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handlePaste()}
                    className={cn(
                      "min-h-[44px] px-3 rounded-lg font-mono text-xs font-black uppercase inline-flex items-center gap-1 cursor-pointer transition-colors",
                      isDark
                        ? "bg-white/[0.1] text-zinc-100 hover:bg-white/[0.16]"
                        : "bg-black/[0.07] text-zinc-800 hover:bg-black/[0.12]",
                    )}
                  >
                    <ClipboardPaste size={12} />
                    <span>PASTE</span>
                  </button>
                </div>
              </div>

              {pasteHint && <p className={cn("text-xs", bodyTextCls)}>{pasteHint}</p>}
            </div>
          )}

          {/* Validation + Thumbnail + Smart PREVIEW */}
          {validation &&
            (validation.ok === false ? (
              <div className="text-[13px] text-rose-500 flex items-center gap-1.5 font-medium">
                <AlertCircle size={15} className="shrink-0" />
                <span>{validation.error}</span>
              </div>
            ) : (
              <div
                className={cn(
                  "rounded-xl border px-3 py-2.5 flex items-center justify-between gap-2.5 text-xs",
                  validation.tier === "recommended"
                    ? isDark
                      ? "bg-blue-500/[0.08] border-blue-500/35 text-blue-100"
                      : "bg-blue-50/85 border-blue-500/35 text-blue-950"
                    : isDark
                      ? "bg-amber-500/10 border-amber-500/30 text-amber-200"
                      : "bg-amber-50 border-amber-500/35 text-amber-900",
                )}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {previewThumbUrl && failedThumbUrl !== previewThumbUrl && (
                    <img
                      src={previewThumbUrl}
                      alt="Video proof thumbnail"
                      referrerPolicy="no-referrer"
                      onError={() => setFailedThumbUrl(previewThumbUrl)}
                      className="w-16 h-10 rounded-lg object-cover shrink-0 border border-black/20"
                    />
                  )}
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-mono text-xs font-black uppercase tracking-wider">
                      {validation.platform === "youtube"
                        ? "YouTube · Ready"
                        : validation.platform === "vimeo"
                          ? "Vimeo · Ready"
                          : validation.platform === "upload"
                            ? "Video · Ready"
                            : validation.platform === "instagram"
                              ? "Instagram · Must be Public"
                              : "Google Drive · Anyone with Link"}
                    </div>
                    {validation.notice && (
                      <div className="text-xs opacity-90 leading-snug">{validation.notice}</div>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleTestPreview()}
                  disabled={isExpandingPreview}
                  className={cn(
                    "shrink-0 min-h-[44px] px-3 rounded-lg font-mono text-xs font-black uppercase inline-flex items-center gap-1.5 cursor-pointer transition-colors",
                    isDark
                      ? "bg-white/[0.1] hover:bg-white/[0.16] text-zinc-100"
                      : "bg-black/[0.07] hover:bg-black/[0.12] text-zinc-800",
                  )}
                >
                  {isExpandingPreview ? (
                    <Loader2 size={12} className="animate-spin" />
                  ) : (
                    <Play size={12} />
                  )}
                  <span>PLAY</span>
                </button>
              </div>
            ))}

          {/* Switch to camera roll shortcut if link is currently filled */}
          {capabilities.directUpload && hasValidLink && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[44px] text-xs font-semibold text-blue-500 hover:underline inline-flex items-center gap-1.5 cursor-pointer"
            >
              <UploadCloud size={14} />
              <span>Pick a video from your phone instead</span>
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
                      "min-h-[44px] text-xs font-medium inline-flex items-center gap-1.5 opacity-80 hover:opacity-100 cursor-pointer",
                      bodyTextCls,
                    )}
                  >
                    <Clock size={14} />
                    <span>Part of a longer video? Add start time</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <label
                      htmlFor={`${id}-start`}
                      className="text-xs font-medium opacity-80 whitespace-nowrap"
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
                      className="min-w-[44px] min-h-[44px] flex items-center justify-center opacity-65 hover:opacity-100 cursor-pointer"
                    >
                      <X size={16} />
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
                className="min-h-[44px] text-xs font-semibold text-blue-500 hover:underline inline-flex items-center gap-1.5 cursor-pointer"
              >
                <UploadCloud size={14} />
                <span>Only have the video on your phone?</span>
                <ChevronDown
                  size={14}
                  className={cn("transition-transform", showPhoneHelper && "rotate-180")}
                />
              </button>

              {showPhoneHelper && (
                <div className={cn("mt-1.5 rounded-xl border p-3.5 space-y-2.5 text-xs", surfaceCls)}>
                  <p className={cn("text-[13px] leading-relaxed", bodyTextCls)}>
                    Upload your uncut video first, then paste the link above:
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <a
                      href="https://www.youtube.com/upload"
                      target="_blank"
                      rel="noopener noreferrer"
                      className={cn(
                        "min-h-[48px] rounded-lg border px-3 py-2 flex items-center justify-between gap-2 transition-colors",
                        isDark
                          ? "border-white/[0.12] hover:bg-white/[0.06]"
                          : "border-black/[0.12] hover:bg-black/[0.04]",
                      )}
                    >
                      <div className="min-w-0">
                        <div className="font-display text-xs font-black uppercase">
                          YouTube Unlisted
                        </div>
                        <div className="text-xs opacity-75">
                          Choose Unlisted (not Private)
                        </div>
                      </div>
                      <ExternalLink size={14} className="shrink-0 opacity-65" />
                    </a>
                    <a
                      href={CONFIG.LINKS.DRIVE_UPLOAD}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={cn(
                        "min-h-[48px] rounded-lg border px-3 py-2 flex items-center justify-between gap-2 transition-colors",
                        isDark
                          ? "border-white/[0.12] hover:bg-white/[0.06]"
                          : "border-black/[0.12] hover:bg-black/[0.04]",
                      )}
                    >
                      <div className="min-w-0">
                        <div className="font-display text-xs font-black uppercase">
                          ASR Google Drive
                        </div>
                        <div className="text-xs opacity-75">
                          Upload file → Copy link
                        </div>
                      </div>
                      <ExternalLink size={14} className="shrink-0 opacity-65" />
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
            "rounded-xl border px-3.5 py-2.5 text-[13px] flex items-center justify-between gap-2.5",
            isDark
              ? "bg-rose-500/10 border-rose-500/35 text-rose-200"
              : "bg-rose-50 border-rose-500/35 text-rose-800",
          )}
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertCircle size={15} className="shrink-0 mt-0.5 text-rose-500" />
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
              className="shrink-0 min-h-[44px] px-3 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-mono text-xs font-black uppercase inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw size={13} />
              <span>RETRY</span>
            </button>
          )}
        </div>
      )}

      {/* Plain-English filming reminder */}
      <p className={cn("text-[13px] leading-snug", bodyTextCls)}>
        Film the whole move in one take — show the start and clean landing (no slow-mo).
      </p>
    </div>
  );
}
