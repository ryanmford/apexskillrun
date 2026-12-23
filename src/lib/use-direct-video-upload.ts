import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createTimeoutSignal,
  getSubmitApiUrl,
  type UploadedClipMeta,
} from "./submission-utils";
import {
  extractVideoFileMetadata,
  isLikelyVideoFile,
  sniffVideoContainerDetailed,
  type ExtractedVideoMetadata,
} from "./video-metadata";

export type UploadSlotKey = "send" | "challenge";
export type UploadPhase = "idle" | "uploading" | "finalizing" | "done" | "error";

export interface SlotUploadState {
  phase: UploadPhase;
  progress: number;
  file: File | null;
  localPreviewUrl: string | null;
  fileName: string;
  sizeBytes: number;
  durationSec?: number;
  detectedMeta: ExtractedVideoMetadata | null;
  uploadedUrl: string;
  uploadToken?: string;
  pendingDriveFileId?: string;
  error: string | null;
}

export interface StartSlotUploadOptions {
  maxBytes: number;
  maxMb: number;
  challengeHint?: string;
  playerHint?: string;
  onUploaded?: (meta: UploadedClipMeta) => void;
  onMetaDetected?: (meta: ExtractedVideoMetadata & { durationSec?: number }) => void;
}

export interface SlotUploadController {
  slot: UploadSlotKey;
  state: SlotUploadState;
  isBusy: boolean;
  startUpload: (file: File, opts: StartSlotUploadOptions) => Promise<void>;
  retryUpload: (opts: StartSlotUploadOptions) => Promise<void>;
  retryFinalize: (opts?: Pick<StartSlotUploadOptions, "onUploaded">) => Promise<void>;
  cancelAndClear: () => void;
  hydrateExternalMeta: (meta: UploadedClipMeta | null) => void;
}

interface UploadInitSuccessPayload {
  ok: true;
  provider: "r2" | "gdrive";
  uploadUrl: string;
  publicUrl?: string;
  contentType: string;
  uploadToken?: string;
  chunkRelayUrl?: string;
  chunkRelayToken?: string;
  preferDirectFirst?: boolean;
}

interface ActiveSlotTask {
  runId: number;
  aborted: boolean;
  xhr: XMLHttpRequest | null;
  onUploaded?: (meta: UploadedClipMeta) => void;
  onMetaDetected?: (meta: ExtractedVideoMetadata & { durationSec?: number }) => void;
}

const DIRECT_GDRIVE_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MB direct PUT chunks (multiple of 256 KB)
const RELAY_GDRIVE_CHUNK_BYTES = 2 * 1024 * 1024; // 2 MB relay chunks (multiple of 256 KB, safely under 4 MB gateway limits)
const XHR_CHUNK_TIMEOUT_MS = 120_000;
const RESUMABLE_SESSION_MAX_AGE_MS = 45 * 60_000;
const FOREGROUND_RESUME_MAX_WAIT_MS = 5 * 60_000;
const FOREGROUND_RADIO_WAKE_GRACE_MS = 1_100;

function isDocumentHiddenOrOffline(): boolean {
  const hidden =
    typeof document !== "undefined" && document.visibilityState === "hidden";
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  return hidden || offline;
}

/**
 * Waits for an iOS/Android backgrounded tab or locked screen (or dropped cellular link)
 * to return to foreground + online before consuming upload retry attempts.
 * Resolves immediately (`false`) when already visible and online, or on task abort.
 */
export function waitForForegroundAndOnline(
  task?: { aborted: boolean },
  maxWaitMs = FOREGROUND_RESUME_MAX_WAIT_MS,
  wakeGraceMs = FOREGROUND_RADIO_WAKE_GRACE_MS,
): Promise<boolean> {
  if (task?.aborted || !isDocumentHiddenOrOffline()) {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    let settled = false;
    let wakeTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (wakeTimer !== null) {
        clearTimeout(wakeTimer);
        wakeTimer = null;
      }
      clearInterval(abortPoll);
      clearTimeout(capTimer);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", checkReady);
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("online", checkReady);
        window.removeEventListener("pageshow", checkReady);
        window.removeEventListener("focus", checkReady);
      }
    };

    const finish = (didWait: boolean) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(didWait);
    };

    const checkReady = () => {
      if (settled) return;
      if (task?.aborted) {
        finish(false);
        return;
      }
      if (!isDocumentHiddenOrOffline()) {
        if (wakeGraceMs <= 0) {
          finish(true);
          return;
        }
        if (wakeTimer === null) {
          wakeTimer = setTimeout(() => {
            wakeTimer = null;
            if (task?.aborted) {
              finish(false);
              return;
            }
            if (!isDocumentHiddenOrOffline()) {
              finish(true);
            }
          }, wakeGraceMs);
        }
      } else if (wakeTimer !== null) {
        clearTimeout(wakeTimer);
        wakeTimer = null;
      }
    };

    const abortPoll = setInterval(() => {
      if (task?.aborted) {
        finish(false);
      } else if (!isDocumentHiddenOrOffline()) {
        checkReady();
      }
    }, 500);
    const capTimer = setTimeout(() => finish(true), maxWaitMs);

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", checkReady);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("online", checkReady);
      window.addEventListener("pageshow", checkReady);
      window.addEventListener("focus", checkReady);
    }
  });
}

export const INITIAL_SLOT_UPLOAD_STATE: SlotUploadState = {
  phase: "idle",
  progress: 0,
  file: null,
  localPreviewUrl: null,
  fileName: "",
  sizeBytes: 0,
  durationSec: undefined,
  detectedMeta: null,
  uploadedUrl: "",
  uploadToken: undefined,
  pendingDriveFileId: undefined,
  error: null,
};

function probeLocalVideoDuration(blobUrl: string): Promise<number | undefined> {
  if (typeof document === "undefined" || !blobUrl) {
    return Promise.resolve(undefined);
  }
  return new Promise((resolve) => {
    let settled = false;
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;

    const finish = (dur?: number) => {
      if (settled) return;
      settled = true;
      try {
        video.removeAttribute("src");
        video.load();
      } catch {
        // ignore cleanup errors
      }
      resolve(dur && Number.isFinite(dur) && dur > 0 ? dur : undefined);
    };

    const timer = window.setTimeout(() => finish(undefined), 4500);
    video.onloadedmetadata = () => {
      window.clearTimeout(timer);
      finish(video.duration);
    };
    video.onerror = () => {
      window.clearTimeout(timer);
      finish(undefined);
    };
    video.src = blobUrl;
  });
}

function revokeBlobUrlSafely(url: string | null | undefined): void {
  if (!url || !url.startsWith("blob:")) return;
  try {
    URL.revokeObjectURL(url);
  } catch {
    // ignore revoke errors
  }
}

function parseCommittedOffsetFromRange(rangeHeader: string | null): number | null {
  if (!rangeHeader) return null;
  const match = rangeHeader.match(/bytes\s*=\s*0-(\d+)/i) || rangeHeader.match(/bytes\s+0-(\d+)/i);
  if (!match?.[1]) return null;
  const endByte = Number(match[1]);
  if (!Number.isFinite(endByte) || endByte < 0) return null;
  return endByte + 1;
}

export interface ParsedDriveChunkResponse {
  driveStatus: number;
  rangeHeader: string | null;
  fileId: string;
}

/**
 * Unwraps either a direct Google Drive PUT response (raw 308/200/201 + Range header)
 * or our relay's HTTP-200 JSON envelope (`?envelope=1`), which avoids raw HTTP 308
 * proxy/browser quirks and header-stripping.
 */
export function parseDriveChunkResponse(raw: {
  status: number;
  responseText: string;
  rangeHeader: string | null;
}): ParsedDriveChunkResponse {
  let driveStatus = raw.status;
  let rangeHeader = raw.rangeHeader;
  let fileId = "";

  if (raw.status === 200 && raw.responseText) {
    try {
      const parsed = JSON.parse(raw.responseText) as {
        driveStatus?: unknown;
        rangeHeader?: unknown;
        fileId?: unknown;
        id?: unknown;
        body?: unknown;
      };
      if (typeof parsed?.driveStatus === "number" && Number.isFinite(parsed.driveStatus)) {
        driveStatus = parsed.driveStatus;
        rangeHeader =
          typeof parsed.rangeHeader === "string" && parsed.rangeHeader.trim()
            ? parsed.rangeHeader
            : null;
        if (typeof parsed.fileId === "string" && parsed.fileId.trim()) {
          fileId = parsed.fileId.trim();
        } else if (typeof parsed.body === "string" && parsed.body.trim()) {
          try {
            const inner = JSON.parse(parsed.body) as { id?: unknown };
            if (typeof inner?.id === "string" && inner.id.trim()) {
              fileId = inner.id.trim();
            }
          } catch {
            // non-JSON inner body
          }
        }
        return { driveStatus, rangeHeader, fileId };
      }
      if (typeof parsed?.id === "string" && parsed.id.trim()) {
        fileId = parsed.id.trim();
      }
    } catch {
      // non-JSON response
    }
  } else if (raw.status === 201 && raw.responseText) {
    try {
      const parsed = JSON.parse(raw.responseText) as { id?: unknown };
      if (typeof parsed?.id === "string" && parsed.id.trim()) {
        fileId = parsed.id.trim();
      }
    } catch {
      // non-JSON response
    }
  }

  return { driveStatus, rangeHeader, fileId };
}

class ChunkPutError extends Error {
  readonly code: "ABORTED" | "NETWORK_ERROR" | "TIMEOUT" | "HTTP_ERROR";
  readonly status: number;

  constructor(
    code: "ABORTED" | "NETWORK_ERROR" | "TIMEOUT" | "HTTP_ERROR",
    message: string,
    status = 0,
  ) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function putBlobWithProgress(params: {
  url: string;
  blob: Blob;
  headers: Record<string, string>;
  timeoutMs: number;
  task: ActiveSlotTask;
  onProgress?: (loadedBytes: number) => void;
}): Promise<{ status: number; responseText: string; rangeHeader: string | null }> {
  const { url, blob, headers, timeoutMs, task, onProgress } = params;
  return new Promise((resolve, reject) => {
    if (task.aborted) {
      reject(new ChunkPutError("ABORTED", "Upload cancelled."));
      return;
    }

    const xhr = new XMLHttpRequest();
    task.xhr = xhr;
    xhr.open("PUT", url, true);
    xhr.timeout = timeoutMs;

    for (const [k, v] of Object.entries(headers)) {
      if (v) xhr.setRequestHeader(k, v);
    }

    if (onProgress && xhr.upload) {
      xhr.upload.onprogress = (evt) => {
        if (evt.lengthComputable && !task.aborted) {
          onProgress(evt.loaded);
        }
      };
    }

    xhr.onload = () => {
      if (task.xhr === xhr) task.xhr = null;
      let rangeHeader: string | null;
      try {
        rangeHeader = xhr.getResponseHeader("Range");
      } catch {
        rangeHeader = null;
      }
      resolve({
        status: xhr.status,
        responseText: xhr.responseText || "",
        rangeHeader,
      });
    };

    xhr.onerror = () => {
      if (task.xhr === xhr) task.xhr = null;
      if (task.aborted) {
        reject(new ChunkPutError("ABORTED", "Upload cancelled."));
        return;
      }
      reject(new ChunkPutError("NETWORK_ERROR", "Network connection interrupted during upload."));
    };

    xhr.ontimeout = () => {
      if (task.xhr === xhr) task.xhr = null;
      reject(new ChunkPutError("TIMEOUT", "Upload timed out on slow connection."));
    };

    xhr.onabort = () => {
      if (task.xhr === xhr) task.xhr = null;
      reject(new ChunkPutError("ABORTED", "Upload cancelled."));
    };

    try {
      xhr.send(blob);
    } catch {
      if (task.xhr === xhr) task.xhr = null;
      reject(new ChunkPutError("NETWORK_ERROR", "Could not send video chunk."));
    }
  });
}

async function requestUploadSession(params: {
  file: File;
  challengeHint?: string;
  playerHint?: string;
}): Promise<UploadInitSuccessPayload> {
  const { file, challengeHint, playerHint } = params;
  const maxAttempts = 2;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const resp = await fetch(getSubmitApiUrl("/api/submit/upload-init"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contentType: file.type || "",
          fileName: file.name || "clip.mp4",
          sizeBytes: file.size,
          challenge: challengeHint || "",
          player: playerHint || "",
        }),
        signal: createTimeoutSignal(65_000),
      });

      const json = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
      if (!resp.ok || json.ok !== true || typeof json.uploadUrl !== "string") {
        const isTransient =
          resp.status === 502 || resp.status === 503 || resp.status === 504 || resp.status === 408;
        if (attempt < maxAttempts && isTransient) {
          await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
        const msg =
          typeof json.error === "string" && json.error.trim()
            ? json.error
            : "Could not start raw video upload. Try again or paste a video link.";
        throw new Error(msg);
      }

      const provider = json.provider === "r2" ? "r2" : "gdrive";
      return {
        ok: true,
        provider,
        uploadUrl: json.uploadUrl,
        publicUrl: typeof json.publicUrl === "string" ? json.publicUrl : undefined,
        contentType:
          typeof json.contentType === "string" && json.contentType
            ? json.contentType
            : file.type || "video/mp4",
        uploadToken: typeof json.uploadToken === "string" ? json.uploadToken : undefined,
        chunkRelayUrl:
          typeof json.chunkRelayUrl === "string" && json.chunkRelayUrl
            ? getSubmitApiUrl(json.chunkRelayUrl)
            : undefined,
        chunkRelayToken:
          typeof json.chunkRelayToken === "string" ? json.chunkRelayToken : undefined,
        preferDirectFirst: Boolean(json.preferDirectFirst),
      };
    } catch (err) {
      if (attempt < maxAttempts && err instanceof TypeError) {
        await new Promise((r) => setTimeout(r, 1500));
        continue;
      }
      throw err instanceof Error
        ? err
        : new Error("Could not connect to upload server. Check your signal and retry.");
    }
  }

  throw new Error("Could not start video upload right now.");
}

async function completeDriveUploadWithRetries(params: {
  fileId: string;
  uploadToken: string;
  task?: { aborted: boolean };
}): Promise<string> {
  const { fileId, uploadToken, task } = params;
  const maxAttempts = 3;
  let backgroundSuspensions = 0;
  let lastError = "Connection hiccup while finishing upload. Tap Retry below.";

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (task?.aborted) throw new ChunkPutError("ABORTED", "Upload cancelled.");
    await waitForForegroundAndOnline(task);
    if (task?.aborted) throw new ChunkPutError("ABORTED", "Upload cancelled.");
    try {
      const resp = await fetch(getSubmitApiUrl("/api/submit/upload-complete"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileId, uploadToken }),
        signal: createTimeoutSignal(45_000),
      });
      const json = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
      if (resp.ok && json.ok === true && typeof json.publicUrl === "string") {
        return json.publicUrl;
      }
      if (typeof json.error === "string" && json.error.trim()) {
        lastError = json.error;
      }
      if (resp.status >= 400 && resp.status < 500 && resp.status !== 408 && resp.status !== 429) {
        break;
      }
    } catch {
      if (isDocumentHiddenOrOffline() && backgroundSuspensions < 6) {
        backgroundSuspensions++;
        await waitForForegroundAndOnline(task);
        attempt--;
        continue;
      }
      // transient network hiccup; retry below
    }
    if (attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }

  throw new Error(lastError);
}

/**
 * Hoisted modal-root upload controller with independent "send" and "challenge" slots,
 * Screen Wake Lock re-acquisition across tab switches, 0ms chunk-0 Drive CORS failover,
 * and zero-abort slot promotion when converting a clip into a new Challenge.
 */
export function useModalVideoUploads() {
  const [slots, setSlots] = useState<Record<UploadSlotKey, SlotUploadState>>({
    send: INITIAL_SLOT_UPLOAD_STATE,
    challenge: INITIAL_SLOT_UPLOAD_STATE,
  });

  const slotsRef = useRef(slots);
  slotsRef.current = slots;

  // Map a task reference to whichever logical slot currently owns it (supports live slot promotion!)
  const taskOwnerSlotRef = useRef<Map<ActiveSlotTask, UploadSlotKey>>(new Map());
  const slotTasksRef = useRef<Record<UploadSlotKey, ActiveSlotTask | null>>({
    send: null,
    challenge: null,
  });
  const resumableSessionsRef = useRef<
    Record<
      UploadSlotKey,
      {
        file: File;
        session: UploadInitSuccessPayload;
        useRelay: boolean;
        createdAt: number;
      } | null
    >
  >({
    send: null,
    challenge: null,
  });
  const nextRunIdRef = useRef(1);
  const slotStartSeqRef = useRef<Record<UploadSlotKey, number>>({
    send: 0,
    challenge: 0,
  });
  const wakeLockRef = useRef<{ release?: () => Promise<void> } | null>(null);

  const updateTaskSlotState = useCallback(
    (task: ActiveSlotTask, updater: (prev: SlotUploadState) => SlotUploadState) => {
      if (task.aborted) return;
      const targetSlot = taskOwnerSlotRef.current.get(task);
      if (!targetSlot) return;
      if (slotTasksRef.current[targetSlot] !== task) return;
      setSlots((prev) => ({
        ...prev,
        [targetSlot]: updater(prev[targetSlot]),
      }));
    },
    [],
  );

  const updateDirectSlotState = useCallback(
    (slot: UploadSlotKey, updater: (prev: SlotUploadState) => SlotUploadState) => {
      setSlots((prev) => ({
        ...prev,
        [slot]: updater(prev[slot]),
      }));
    },
    [],
  );

  const anySlotBusy =
    slots.send.phase === "uploading" ||
    slots.send.phase === "finalizing" ||
    slots.challenge.phase === "uploading" ||
    slots.challenge.phase === "finalizing";

  // Keep mobile screen awake during large outdoor 4K uploads & re-acquire after tab switches
  useEffect(() => {
    let cancelled = false;

    const releaseWakeLock = () => {
      const current = wakeLockRef.current;
      wakeLockRef.current = null;
      if (current && typeof current.release === "function") {
        void current.release().catch(() => {});
      }
    };

    const acquireWakeLock = async () => {
      if (cancelled || !anySlotBusy || typeof navigator === "undefined") return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      if (wakeLockRef.current) return;
      const navWithWake = navigator as Navigator & {
        wakeLock?: { request?: (type: "screen") => Promise<{ release?: () => Promise<void> }> };
      };
      if (!navWithWake.wakeLock?.request) return;
      try {
        const sentinel = await navWithWake.wakeLock.request("screen");
        if (cancelled || !anySlotBusy) {
          void sentinel?.release?.().catch(() => {});
          return;
        }
        wakeLockRef.current = sentinel;
      } catch {
        // battery saver / unsupported browser; ignore silently
      }
    };

    if (!anySlotBusy) {
      releaseWakeLock();
      return;
    }

    void acquireWakeLock();

    const handleVisibility = () => {
      if (document.visibilityState === "visible" && anySlotBusy) {
        wakeLockRef.current = null;
        void acquireWakeLock();
      }
    };

    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", handleVisibility);
      if (!anySlotBusy) {
        releaseWakeLock();
      }
    };
  }, [anySlotBusy]);

  const abortSlotTask = useCallback((slot: UploadSlotKey, revokePreview = true) => {
    slotStartSeqRef.current[slot] += 1;
    const existingTask = slotTasksRef.current[slot];
    if (existingTask) {
      existingTask.aborted = true;
      if (existingTask.xhr) {
        try {
          existingTask.xhr.abort();
        } catch {
          // ignore abort errors
        }
        existingTask.xhr = null;
      }
      taskOwnerSlotRef.current.delete(existingTask);
      slotTasksRef.current[slot] = null;
    }
    if (revokePreview) {
      revokeBlobUrlSafely(slotsRef.current[slot].localPreviewUrl);
    }
  }, []);

  // Unmount cleanup
  useEffect(() => {
    return () => {
      abortSlotTask("send", true);
      abortSlotTask("challenge", true);
      if (wakeLockRef.current?.release) {
        void wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
    };
  }, [abortSlotTask]);

  const cancelAndClearSlot = useCallback(
    (slot: UploadSlotKey) => {
      abortSlotTask(slot, true);
      resumableSessionsRef.current[slot] = null;
      updateDirectSlotState(slot, () => INITIAL_SLOT_UPLOAD_STATE);
    },
    [abortSlotTask, updateDirectSlotState],
  );

  const hydrateSlotExternalMeta = useCallback(
    (slot: UploadSlotKey, meta: UploadedClipMeta | null) => {
      if (slotTasksRef.current[slot] && !slotTasksRef.current[slot]?.aborted) {
        return;
      }
      if (!meta?.url) {
        return;
      }
      updateDirectSlotState(slot, (prev) => {
        if (prev.phase === "uploading" || prev.phase === "finalizing") return prev;
        if (prev.uploadedUrl === meta.url && prev.phase === "done") return prev;
        return {
          ...prev,
          phase: "done",
          progress: 100,
          uploadedUrl: meta.url,
          fileName: meta.fileName || prev.fileName || "Uploaded raw clip",
          sizeBytes: meta.sizeBytes ?? prev.sizeBytes,
          durationSec: meta.durationSec ?? prev.durationSec,
          detectedMeta: meta.fps
            ? { ...(prev.detectedMeta || {}), fps: meta.fps }
            : prev.detectedMeta,
          uploadToken: meta.uploadToken ?? prev.uploadToken,
          error: null,
        };
      });
    },
    [updateDirectSlotState],
  );

  const startSlotUpload = useCallback(
    async (slot: UploadSlotKey, file: File, opts: StartSlotUploadOptions) => {
      const prevPreview = slotsRef.current[slot].localPreviewUrl;
      const keepSameFilePreview =
        slotsRef.current[slot].file === file && Boolean(prevPreview);
      abortSlotTask(slot, !keepSameFilePreview);
      const startSeq = ++slotStartSeqRef.current[slot];

      if (!file || file.size <= 0) {
        updateDirectSlotState(slot, () => ({
          ...INITIAL_SLOT_UPLOAD_STATE,
          phase: "error",
          error: "Selected video file is empty. Pick another clip.",
        }));
        return;
      }

      if (!isLikelyVideoFile(file)) {
        updateDirectSlotState(slot, () => ({
          ...INITIAL_SLOT_UPLOAD_STATE,
          phase: "error",
          error: "Choose a valid video file (MP4, MOV, WebM, or M4V).",
        }));
        return;
      }

      if (file.size > opts.maxBytes) {
        updateDirectSlotState(slot, () => ({
          ...INITIAL_SLOT_UPLOAD_STATE,
          phase: "error",
          fileName: file.name,
          sizeBytes: file.size,
          error: `Clip exceeds the ${opts.maxMb}MB raw upload limit. Trim the dead time before/after your send or paste a YouTube/Drive link.`,
        }));
        return;
      }

      const sniffResult = await sniffVideoContainerDetailed(file);
      if (slotStartSeqRef.current[slot] !== startSeq) {
        return;
      }
      if (sniffResult !== "valid") {
        updateDirectSlotState(slot, () => ({
          ...INITIAL_SLOT_UPLOAD_STATE,
          phase: "error",
          fileName: file.name,
          sizeBytes: file.size,
          error:
            sniffResult === "unreadable"
              ? "Could not read this video from your picker. If it is cloud-only in Google Photos ('Backed up'), download it to your device first and re-select it."
              : "File header is not a recognized video container. Pick the original camera-roll video.",
        }));
        return;
      }

      const previewUrl =
        keepSameFilePreview && prevPreview
          ? prevPreview
          : typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
            ? URL.createObjectURL(file)
            : null;

      const task: ActiveSlotTask = {
        runId: nextRunIdRef.current++,
        aborted: false,
        xhr: null,
        onUploaded: opts.onUploaded,
        onMetaDetected: opts.onMetaDetected,
      };
      slotTasksRef.current[slot] = task;
      taskOwnerSlotRef.current.set(task, slot);

      updateTaskSlotState(task, () => ({
        phase: "uploading",
        progress: 1,
        file,
        localPreviewUrl: previewUrl,
        fileName: file.name || "clip.mp4",
        sizeBytes: file.size,
        durationSec: undefined,
        detectedMeta: null,
        uploadedUrl: "",
        uploadToken: undefined,
        pendingDriveFileId: undefined,
        error: null,
      }));

      // Kick off local metadata & duration probing immediately in parallel with upload-init
      let resolvedDurationSec: number | undefined;
      let resolvedFps: number | undefined;
      void Promise.all([
        extractVideoFileMetadata(file),
        previewUrl ? probeLocalVideoDuration(previewUrl) : Promise.resolve(undefined),
      ]).then(([meta, durationSec]) => {
        if (task.aborted) return;
        resolvedDurationSec = durationSec;
        resolvedFps = meta.fps;
        updateTaskSlotState(task, (prev) => ({
          ...prev,
          durationSec: durationSec ?? prev.durationSec,
          detectedMeta: meta,
        }));
        if (meta.recordedDate || meta.coords || meta.fps || durationSec) {
          task.onMetaDetected?.({ ...meta, durationSec });
        }
      });

      try {
        // Reuse an in-flight resumable Google Drive session on Retry for the same File
        const cachedSlotSession = resumableSessionsRef.current[slot];
        let session: UploadInitSuccessPayload | null = null;
        let initialOffset = 0;
        let initialDriveFileId = "";
        let initialUseRelay = false;

        const probeDriveSession = async (
          targetSession: UploadInitSuccessPayload,
          preferRelay: boolean,
        ): Promise<
          | { kind: "done"; fileId: string; usedRelay: boolean }
          | { kind: "resume"; committedBytes: number; usedRelay: boolean }
          | { kind: "expired" }
          | { kind: "unknown" }
        > => {
          const canRelay = Boolean(targetSession.chunkRelayUrl && targetSession.chunkRelayToken);
          const modesToTry: boolean[] = canRelay
            ? preferRelay
              ? [true]
              : [false, true]
            : [false];

          for (const viaRelay of modesToTry) {
            if (task.aborted) return { kind: "unknown" };
            const probeUrl =
              viaRelay && targetSession.chunkRelayUrl
                ? targetSession.chunkRelayUrl
                : targetSession.uploadUrl;
            const probeHeaders: Record<string, string> = {
              "Content-Range": `bytes */${file.size}`,
            };
            if (viaRelay && targetSession.chunkRelayToken) {
              probeHeaders["X-Upload-Relay-Token"] = targetSession.chunkRelayToken;
            }
            try {
              const rawProbe = await putBlobWithProgress({
                url: probeUrl,
                blob: new Blob([]),
                headers: probeHeaders,
                timeoutMs: 25_000,
                task,
              });
              const parsed = parseDriveChunkResponse(rawProbe);
              if (parsed.driveStatus === 200 || parsed.driveStatus === 201) {
                if (parsed.fileId) {
                  return { kind: "done", fileId: parsed.fileId, usedRelay: viaRelay };
                }
                return { kind: "unknown" };
              }
              if (parsed.driveStatus === 308) {
                const committed = parseCommittedOffsetFromRange(parsed.rangeHeader);
                return {
                  kind: "resume",
                  committedBytes: committed ?? 0,
                  usedRelay: viaRelay,
                };
              }
              if (parsed.driveStatus === 404 || parsed.driveStatus === 410) {
                return { kind: "expired" };
              }
            } catch (probeErr) {
              if (probeErr instanceof ChunkPutError && probeErr.code === "ABORTED") {
                return { kind: "unknown" };
              }
              // try next transport mode (e.g. relay fallback)
            }
          }
          return { kind: "unknown" };
        };

        if (
          cachedSlotSession &&
          cachedSlotSession.file === file &&
          cachedSlotSession.session.provider === "gdrive" &&
          Date.now() - cachedSlotSession.createdAt < RESUMABLE_SESSION_MAX_AGE_MS
        ) {
          const probeRes = await probeDriveSession(
            cachedSlotSession.session,
            cachedSlotSession.useRelay ||
              Boolean(
                cachedSlotSession.session.chunkRelayUrl &&
                  cachedSlotSession.session.chunkRelayToken,
              ),
          );
          if (task.aborted) return;
          if (probeRes.kind === "done") {
            session = cachedSlotSession.session;
            initialOffset = file.size;
            initialDriveFileId = probeRes.fileId;
            initialUseRelay = probeRes.usedRelay;
          } else if (probeRes.kind === "resume" && probeRes.committedBytes < file.size) {
            session = cachedSlotSession.session;
            initialOffset = probeRes.committedBytes;
            initialUseRelay = probeRes.usedRelay;
            if (initialOffset > 0) {
              const resumePct = Math.min(
                95,
                Math.max(2, Math.round((initialOffset / file.size) * 95)),
              );
              updateTaskSlotState(task, (prev) => ({ ...prev, progress: resumePct }));
            }
          } else {
            resumableSessionsRef.current[slot] = null;
          }
        }

        if (!session) {
          session = await requestUploadSession({
            file,
            challengeHint: opts.challengeHint,
            playerHint: opts.playerHint,
          });
          if (task.aborted) return;
        }

        if (session.provider === "r2") {
          // Scale single-PUT timeout for large 150–250 MB clips on ~1.5–2 Mbps outdoor cellular uplinks (5 min floor, 20 min cap)
          const r2TimeoutMs = Math.min(
            20 * 60_000,
            Math.max(5 * 60_000, Math.ceil((file.size / (192 * 1024)) * 1000)),
          );
          let putRes: { status: number; responseText: string; rangeHeader: string | null } | null =
            null;
          for (let r2Attempt = 1; r2Attempt <= 2; r2Attempt++) {
            await waitForForegroundAndOnline(task);
            if (task.aborted) return;
            try {
              putRes = await putBlobWithProgress({
                url: session.uploadUrl,
                blob: file,
                headers: { "Content-Type": session.contentType },
                timeoutMs: r2TimeoutMs,
                task,
                onProgress: (loaded) => {
                  const pct = Math.min(99, Math.max(2, Math.round((loaded / file.size) * 100)));
                  updateTaskSlotState(task, (prev) =>
                    prev.progress === pct ? prev : { ...prev, progress: pct },
                  );
                },
              });
              break;
            } catch (r2Err) {
              if (r2Err instanceof ChunkPutError && r2Err.code === "ABORTED") return;
              if (r2Attempt < 2) {
                await waitForForegroundAndOnline(task);
                await new Promise((r) => setTimeout(r, 1200));
                continue;
              }
              throw r2Err;
            }
          }

          if (!putRes || putRes.status < 200 || putRes.status >= 300) {
            throw new Error(`Upload failed (${putRes?.status ?? 0}). Tap Retry to try again.`);
          }
          if (!session.publicUrl) {
            throw new Error("Upload completed without a public video URL.");
          }

          const currentSlot = taskOwnerSlotRef.current.get(task);
          const latestSlot = currentSlot ? slotsRef.current[currentSlot] : null;
          const finalMeta: UploadedClipMeta = {
            url: session.publicUrl,
            fileName: file.name,
            sizeBytes: file.size,
            durationSec: resolvedDurationSec ?? latestSlot?.durationSec,
            fps: resolvedFps ?? latestSlot?.detectedMeta?.fps,
          };

          updateTaskSlotState(task, (prev) => ({
            ...prev,
            phase: "done",
            progress: 100,
            uploadedUrl: session.publicUrl!,
            error: null,
          }));
          task.onUploaded?.(finalMeta);
          return;
        }

        // Google Drive resumable upload (direct 8MB chunks when origin matches, automatic failover to 2MB JSON-enveloped relay at ANY offset)
        const hasRelay = Boolean(session.chunkRelayUrl && session.chunkRelayToken);
        let useRelay = initialUseRelay || Boolean(hasRelay && !session.preferDirectFirst);
        let offset = initialOffset;
        let driveFileId = initialDriveFileId;

        const saveResumableSession = () => {
          const ownerSlot = taskOwnerSlotRef.current.get(task);
          if (!ownerSlot || !session) return;
          resumableSessionsRef.current[ownerSlot] = {
            file,
            session,
            useRelay,
            createdAt:
              cachedSlotSession?.session === session
                ? cachedSlotSession.createdAt
                : Date.now(),
          };
        };
        const clearResumableSession = () => {
          const ownerSlot = taskOwnerSlotRef.current.get(task);
          if (ownerSlot) {
            resumableSessionsRef.current[ownerSlot] = null;
          }
        };
        saveResumableSession();

        let backgroundSuspensions = 0;

        while (offset < file.size) {
          if (task.aborted) return;
          await waitForForegroundAndOnline(task);
          if (task.aborted) return;

          const chunkSize = useRelay ? RELAY_GDRIVE_CHUNK_BYTES : DIRECT_GDRIVE_CHUNK_BYTES;
          const endExclusive = Math.min(offset + chunkSize, file.size);
          const chunkBlob = file.slice(offset, endExclusive);
          const contentRange = `bytes ${offset}-${endExclusive - 1}/${file.size}`;
          const targetUrl =
            useRelay && session.chunkRelayUrl ? session.chunkRelayUrl : session.uploadUrl;
          const headers: Record<string, string> = {
            "Content-Type": session.contentType,
            "Content-Range": contentRange,
          };
          if (useRelay && session.chunkRelayToken) {
            headers["X-Upload-Relay-Token"] = session.chunkRelayToken;
          }

          let parsedChunkResp: ParsedDriveChunkResponse | null = null;
          let restartLoopWithUpdatedState = false;

          for (let attempt = 1; attempt <= 3; attempt++) {
            try {
              const rawChunkResp = await putBlobWithProgress({
                url: targetUrl,
                blob: chunkBlob,
                headers,
                timeoutMs: XHR_CHUNK_TIMEOUT_MS,
                task,
                onProgress: (chunkLoaded) => {
                  // Weight in-flight socket buffer bytes at 85% of the active chunk so progress never falsely snaps to 96% before Drive confirms receipt
                  const weightedChunk = Math.min(chunkBlob.size, chunkLoaded) * 0.85;
                  const overall = Math.min(file.size, offset + weightedChunk);
                  const pct = Math.min(95, Math.max(2, Math.round((overall / file.size) * 96)));
                  updateTaskSlotState(task, (prev) =>
                    prev.progress >= pct ? prev : { ...prev, progress: pct },
                  );
                },
              });
              parsedChunkResp = parseDriveChunkResponse(rawChunkResp);
            } catch (err) {
              if (err instanceof ChunkPutError && err.code === "ABORTED") {
                return;
              }

              // iOS screen-lock / app-switch / transient offline suspension:
              // Do NOT downgrade direct 8MB chunks to 2MB relay or burn retry attempts while hidden/offline!
              if (isDocumentHiddenOrOffline() && backgroundSuspensions < 12) {
                backgroundSuspensions++;
                await waitForForegroundAndOnline(task);
                if (task.aborted) return;
                const wakeProbe = await probeDriveSession(session, useRelay);
                if (task.aborted) return;
                if (wakeProbe.kind === "expired") {
                  clearResumableSession();
                  throw new ChunkPutError(
                    "HTTP_ERROR",
                    "Upload session expired. Tap Retry to start fresh.",
                    410,
                  );
                }
                if (wakeProbe.kind === "done") {
                  parsedChunkResp = {
                    driveStatus: 200,
                    rangeHeader: null,
                    fileId: wakeProbe.fileId,
                  };
                  break;
                }
                if (
                  wakeProbe.kind === "resume" &&
                  wakeProbe.committedBytes > offset &&
                  wakeProbe.committedBytes < file.size
                ) {
                  offset = wakeProbe.committedBytes;
                }
                restartLoopWithUpdatedState = true;
                break;
              }

              // Immediate failover from direct Google Drive PUT -> server chunk relay at ANY offset (including the final chunk!)
              if (
                !useRelay &&
                hasRelay &&
                err instanceof ChunkPutError &&
                (err.code === "NETWORK_ERROR" || err.code === "TIMEOUT")
              ) {
                useRelay = true;
                saveResumableSession();
                if (offset > 0 || endExclusive >= file.size) {
                  const probe = await probeDriveSession(session, true);
                  if (task.aborted) return;
                  if (probe.kind === "expired") {
                    clearResumableSession();
                    throw new ChunkPutError(
                      "HTTP_ERROR",
                      "Upload session expired. Tap Retry to start fresh.",
                      410,
                    );
                  }
                  if (probe.kind === "done") {
                    parsedChunkResp = {
                      driveStatus: 200,
                      rangeHeader: null,
                      fileId: probe.fileId,
                    };
                    break;
                  }
                  if (probe.kind === "resume" && probe.committedBytes > offset && probe.committedBytes < file.size) {
                    offset = probe.committedBytes;
                  }
                }
                restartLoopWithUpdatedState = true;
                break;
              }

              // Always probe Drive before retrying or failing so an already-committed final chunk never throws a false error at 96%
              await new Promise((r) => setTimeout(r, 900 * attempt));
              if (task.aborted) return;
              await waitForForegroundAndOnline(task);
              if (task.aborted) return;
              const probe = await probeDriveSession(session, useRelay);
              if (task.aborted) return;
              if (probe.kind === "expired") {
                clearResumableSession();
                throw new ChunkPutError(
                  "HTTP_ERROR",
                  "Upload session expired. Tap Retry to start fresh.",
                  410,
                );
              }
              if (probe.kind === "done") {
                parsedChunkResp = {
                  driveStatus: 200,
                  rangeHeader: null,
                  fileId: probe.fileId,
                };
                break;
              }
              if (
                probe.kind === "resume" &&
                probe.committedBytes > offset &&
                probe.committedBytes < file.size
              ) {
                offset = probe.committedBytes;
                restartLoopWithUpdatedState = true;
                break;
              }
              if (attempt < 3) {
                continue;
              }
              throw err;
            }

            if (
              parsedChunkResp.driveStatus === 200 ||
              parsedChunkResp.driveStatus === 201 ||
              parsedChunkResp.driveStatus === 308
            ) {
              break;
            }

            if (
              parsedChunkResp.driveStatus === 404 ||
              parsedChunkResp.driveStatus === 410
            ) {
              clearResumableSession();
              throw new ChunkPutError(
                "HTTP_ERROR",
                "Upload session expired. Tap Retry to start fresh.",
                parsedChunkResp.driveStatus,
              );
            }

            const retryableHttp =
              parsedChunkResp.driveStatus >= 500 ||
              parsedChunkResp.driveStatus === 408 ||
              parsedChunkResp.driveStatus === 429;
            if (retryableHttp) {
              await new Promise((r) => setTimeout(r, 1100 * attempt));
              if (task.aborted) return;
              const probe = await probeDriveSession(session, useRelay);
              if (task.aborted) return;
              if (probe.kind === "expired") {
                clearResumableSession();
                throw new ChunkPutError(
                  "HTTP_ERROR",
                  "Upload session expired. Tap Retry to start fresh.",
                  410,
                );
              }
              if (probe.kind === "done") {
                parsedChunkResp = {
                  driveStatus: 200,
                  rangeHeader: null,
                  fileId: probe.fileId,
                };
                break;
              }
              if (
                probe.kind === "resume" &&
                probe.committedBytes > offset &&
                probe.committedBytes < file.size
              ) {
                offset = probe.committedBytes;
                restartLoopWithUpdatedState = true;
                break;
              }
              if (attempt < 3) {
                continue;
              }
            }

            throw new ChunkPutError(
              "HTTP_ERROR",
              `Upload interrupted (${parsedChunkResp.driveStatus}). Tap Retry to resume.`,
              parsedChunkResp.driveStatus,
            );
          }

          if (restartLoopWithUpdatedState) {
            continue;
          }
          if (!parsedChunkResp) {
            throw new Error("Upload connection dropped. Tap Retry to resume.");
          }

          if (parsedChunkResp.driveStatus === 308) {
            const committed = parseCommittedOffsetFromRange(parsedChunkResp.rangeHeader);
            if (committed !== null && committed >= file.size) {
              // Drive has all bytes; probe once for the finalized 200 JSON fileId
              const finalProbe = await probeDriveSession(session, useRelay);
              if (finalProbe.kind === "expired") {
                clearResumableSession();
                throw new ChunkPutError(
                  "HTTP_ERROR",
                  "Upload session expired. Tap Retry to start fresh.",
                  410,
                );
              }
              if (finalProbe.kind === "done") {
                offset = file.size;
                driveFileId = finalProbe.fileId;
                break;
              }
            }
            offset =
              committed !== null && committed > offset && committed < file.size
                ? committed
                : endExclusive;
            const pct = Math.min(96, Math.max(2, Math.round((offset / file.size) * 96)));
            updateTaskSlotState(task, (prev) => ({
              ...prev,
              progress: Math.max(prev.progress, pct),
            }));
            continue;
          }

          // Final chunk returned 200 / 201 with Google Drive file ID
          offset = file.size;
          if (parsedChunkResp.fileId) {
            driveFileId = parsedChunkResp.fileId;
          }
        }

        if (task.aborted) return;
        if (!driveFileId || !session.uploadToken) {
          throw new Error("Upload finished without a Drive file handle. Tap Retry.");
        }
        clearResumableSession();

        updateTaskSlotState(task, (prev) => ({
          ...prev,
          phase: "finalizing",
          progress: 98,
          uploadToken: session.uploadToken,
          pendingDriveFileId: driveFileId,
          error: null,
        }));

        try {
          const publicUrl = await completeDriveUploadWithRetries({
            fileId: driveFileId,
            uploadToken: session.uploadToken,
            task,
          });
          if (task.aborted) return;

          const currentSlot = taskOwnerSlotRef.current.get(task);
          const latestSlot = currentSlot ? slotsRef.current[currentSlot] : null;
          const finalMeta: UploadedClipMeta = {
            url: publicUrl,
            fileName: file.name,
            sizeBytes: file.size,
            durationSec: resolvedDurationSec ?? latestSlot?.durationSec,
            fps: resolvedFps ?? latestSlot?.detectedMeta?.fps,
            uploadToken: session.uploadToken,
          };

          updateTaskSlotState(task, (prev) => ({
            ...prev,
            phase: "done",
            progress: 100,
            uploadedUrl: publicUrl,
            pendingDriveFileId: undefined,
            error: null,
          }));
          task.onUploaded?.(finalMeta);
        } catch (finalizeErr) {
          if (task.aborted) return;
          const msg =
            finalizeErr instanceof Error
              ? finalizeErr.message
              : "Video bytes uploaded, but permission sync hiccuped. Tap Retry to finish.";
          updateTaskSlotState(task, (prev) => ({
            ...prev,
            phase: "error",
            progress: 98,
            pendingDriveFileId: driveFileId,
            uploadToken: session.uploadToken,
            error: msg,
          }));
        }
      } catch (err) {
        if (task.aborted) return;
        if (err instanceof ChunkPutError && err.code === "ABORTED") return;
        const msg =
          err instanceof Error && err.message
            ? err.message
            : "Upload interrupted. Check your connection and tap Retry.";
        updateTaskSlotState(task, (prev) => ({
          ...prev,
          phase: "error",
          error: msg,
        }));
      }
    },
    [abortSlotTask, updateDirectSlotState, updateTaskSlotState],
  );

  const retrySlotUpload = useCallback(
    async (slot: UploadSlotKey, opts: StartSlotUploadOptions) => {
      const existingFile = slotsRef.current[slot].file;
      if (!existingFile) return;
      await startSlotUpload(slot, existingFile, opts);
    },
    [startSlotUpload],
  );

  const retrySlotFinalize = useCallback(
    async (slot: UploadSlotKey, opts?: Pick<StartSlotUploadOptions, "onUploaded">) => {
      const snapshot = slotsRef.current[slot];
      if (!snapshot.pendingDriveFileId || !snapshot.uploadToken) return;
      abortSlotTask(slot, false);

      const task: ActiveSlotTask = {
        runId: nextRunIdRef.current++,
        aborted: false,
        xhr: null,
        onUploaded: opts?.onUploaded,
      };
      slotTasksRef.current[slot] = task;
      taskOwnerSlotRef.current.set(task, slot);

      updateTaskSlotState(task, (prev) => ({
        ...prev,
        phase: "finalizing",
        progress: 98,
        error: null,
      }));

      try {
        const publicUrl = await completeDriveUploadWithRetries({
          fileId: snapshot.pendingDriveFileId,
          uploadToken: snapshot.uploadToken,
          task,
        });
        if (task.aborted) return;

        const currentSlot = taskOwnerSlotRef.current.get(task);
        const latest = currentSlot ? slotsRef.current[currentSlot] : snapshot;
        const finalMeta: UploadedClipMeta = {
          url: publicUrl,
          fileName: latest.fileName,
          sizeBytes: latest.sizeBytes,
          durationSec: latest.durationSec,
          fps: latest.detectedMeta?.fps,
          uploadToken: latest.uploadToken,
        };

        updateTaskSlotState(task, (prev) => ({
          ...prev,
          phase: "done",
          progress: 100,
          uploadedUrl: publicUrl,
          pendingDriveFileId: undefined,
          error: null,
        }));
        task.onUploaded?.(finalMeta);
      } catch (err) {
        if (task.aborted) return;
        updateTaskSlotState(task, (prev) => ({
          ...prev,
          phase: "error",
          error:
            err instanceof Error
              ? err.message
              : "Still finishing video permissions. Tap Retry in a moment.",
        }));
      }
    },
    [abortSlotTask, updateTaskSlotState],
  );

  /**
   * Atomically transfers an active or completed video upload from one slot to another
   * (e.g. promoting an unmatched GPS send clip into Set a Challenge) without aborting XHR!
   */
  const promoteSlot = useCallback(
    (
      fromSlot: UploadSlotKey,
      toSlot: UploadSlotKey,
      nextCallbacks?: {
        onUploaded?: (meta: UploadedClipMeta) => void;
        onMetaDetected?: (meta: ExtractedVideoMetadata & { durationSec?: number }) => void;
      },
    ) => {
      if (fromSlot === toSlot) return;
      // Clean up destination slot first if it had a separate upload
      abortSlotTask(toSlot, true);
      slotStartSeqRef.current[fromSlot] += 1;

      const movingTask = slotTasksRef.current[fromSlot];
      if (movingTask) {
        if (nextCallbacks?.onUploaded) movingTask.onUploaded = nextCallbacks.onUploaded;
        if (nextCallbacks?.onMetaDetected) movingTask.onMetaDetected = nextCallbacks.onMetaDetected;
        slotTasksRef.current[toSlot] = movingTask;
        slotTasksRef.current[fromSlot] = null;
        taskOwnerSlotRef.current.set(movingTask, toSlot);
      }
      resumableSessionsRef.current[toSlot] = resumableSessionsRef.current[fromSlot];
      resumableSessionsRef.current[fromSlot] = null;

      setSlots((prev) => ({
        ...prev,
        [toSlot]: { ...prev[fromSlot] },
        [fromSlot]: INITIAL_SLOT_UPLOAD_STATE,
      }));
    },
    [abortSlotTask],
  );

  const sendController: SlotUploadController = useMemo(
    () => ({
      slot: "send",
      state: slots.send,
      isBusy: slots.send.phase === "uploading" || slots.send.phase === "finalizing",
      startUpload: (file, opts) => startSlotUpload("send", file, opts),
      retryUpload: (opts) => retrySlotUpload("send", opts),
      retryFinalize: (opts) => retrySlotFinalize("send", opts),
      cancelAndClear: () => cancelAndClearSlot("send"),
      hydrateExternalMeta: (meta) => hydrateSlotExternalMeta("send", meta),
    }),
    [
      slots.send,
      startSlotUpload,
      retrySlotUpload,
      retrySlotFinalize,
      cancelAndClearSlot,
      hydrateSlotExternalMeta,
    ],
  );

  const challengeController: SlotUploadController = useMemo(
    () => ({
      slot: "challenge",
      state: slots.challenge,
      isBusy:
        slots.challenge.phase === "uploading" || slots.challenge.phase === "finalizing",
      startUpload: (file, opts) => startSlotUpload("challenge", file, opts),
      retryUpload: (opts) => retrySlotUpload("challenge", opts),
      retryFinalize: (opts) => retrySlotFinalize("challenge", opts),
      cancelAndClear: () => cancelAndClearSlot("challenge"),
      hydrateExternalMeta: (meta) => hydrateSlotExternalMeta("challenge", meta),
    }),
    [
      slots.challenge,
      startSlotUpload,
      retrySlotUpload,
      retrySlotFinalize,
      cancelAndClearSlot,
      hydrateSlotExternalMeta,
    ],
  );

  const resetAllSlots = useCallback(() => {
    cancelAndClearSlot("send");
    cancelAndClearSlot("challenge");
  }, [cancelAndClearSlot]);

  return {
    sendController,
    challengeController,
    anySlotBusy,
    promoteSlot,
    resetAllSlots,
  };
}
