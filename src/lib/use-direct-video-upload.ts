import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createTimeoutSignal,
  getSubmitApiUrl,
  type UploadedClipMeta,
} from "./submission-utils";
import {
  extractVideoFileMetadata,
  isLikelyVideoFile,
  sniffVideoContainer,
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
const RELAY_GDRIVE_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB relay chunks (safe for reverse proxies)
const XHR_CHUNK_TIMEOUT_MS = 90_000;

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
}): Promise<string> {
  const { fileId, uploadToken } = params;
  const maxAttempts = 3;
  let lastError = "Connection hiccup while finishing upload. Tap Retry below.";

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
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
  const nextRunIdRef = useRef(1);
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

      const validMagic = await sniffVideoContainer(file);
      if (!validMagic) {
        updateDirectSlotState(slot, () => ({
          ...INITIAL_SLOT_UPLOAD_STATE,
          phase: "error",
          fileName: file.name,
          sizeBytes: file.size,
          error: "File header is not a recognized video container. Pick the original camera-roll video.",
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
        const session = await requestUploadSession({
          file,
          challengeHint: opts.challengeHint,
          playerHint: opts.playerHint,
        });
        if (task.aborted) return;

        if (session.provider === "r2") {
          const putRes = await putBlobWithProgress({
            url: session.uploadUrl,
            blob: file,
            headers: { "Content-Type": session.contentType },
            timeoutMs: 5 * 60_000,
            task,
            onProgress: (loaded) => {
              const pct = Math.min(99, Math.max(2, Math.round((loaded / file.size) * 100)));
              updateTaskSlotState(task, (prev) =>
                prev.progress === pct ? prev : { ...prev, progress: pct },
              );
            },
          });

          if (putRes.status < 200 || putRes.status >= 300) {
            throw new Error(`Upload failed (${putRes.status}). Tap Retry to try again.`);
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

        // Google Drive resumable upload (direct 8MB chunks first when preferDirectFirst, 0ms CORS failover to 4MB relay)
        const hasRelay = Boolean(session.chunkRelayUrl && session.chunkRelayToken);
        let useRelay = Boolean(hasRelay && !session.preferDirectFirst);
        let offset = 0;
        let driveFileId = "";

        while (offset < file.size) {
          if (task.aborted) return;

          const chunkSize = useRelay ? RELAY_GDRIVE_CHUNK_BYTES : DIRECT_GDRIVE_CHUNK_BYTES;
          const endExclusive = Math.min(offset + chunkSize, file.size);
          const chunkBlob = file.slice(offset, endExclusive);
          const contentRange = `bytes ${offset}-${endExclusive - 1}/${file.size}`;
          const targetUrl = useRelay && session.chunkRelayUrl ? session.chunkRelayUrl : session.uploadUrl;
          const headers: Record<string, string> = {
            "Content-Type": session.contentType,
            "Content-Range": contentRange,
          };
          if (useRelay && session.chunkRelayToken) {
            headers["X-Upload-Relay-Token"] = session.chunkRelayToken;
          }

          let chunkResp: {
            status: number;
            responseText: string;
            rangeHeader: string | null;
          } | null = null;

          let switchedToRelayMidChunk = false;

          for (let attempt = 1; attempt <= 3; attempt++) {
            try {
              chunkResp = await putBlobWithProgress({
                url: targetUrl,
                blob: chunkBlob,
                headers,
                timeoutMs: XHR_CHUNK_TIMEOUT_MS,
                task,
                onProgress: (chunkLoaded) => {
                  const overall = Math.min(file.size, offset + chunkLoaded);
                  const pct = Math.min(96, Math.max(2, Math.round((overall / file.size) * 96)));
                  updateTaskSlotState(task, (prev) =>
                    prev.progress === pct ? prev : { ...prev, progress: pct },
                  );
                },
              });
            } catch (err) {
              if (err instanceof ChunkPutError && err.code === "ABORTED") {
                return;
              }
              // 0ms immediate failover on chunk 0 when direct Google Drive PUT is blocked by browser CORS / Shields
              if (
                !useRelay &&
                hasRelay &&
                offset === 0 &&
                err instanceof ChunkPutError &&
                err.code === "NETWORK_ERROR"
              ) {
                useRelay = true;
                switchedToRelayMidChunk = true;
                break;
              }

              if (attempt < 3) {
                await new Promise((r) => setTimeout(r, 1200 * attempt));
                // Query Drive session for committed bytes before resending chunk
                try {
                  const probeUrl =
                    useRelay && session.chunkRelayUrl ? session.chunkRelayUrl : session.uploadUrl;
                  const probeHeaders: Record<string, string> = {
                    "Content-Range": `bytes */${file.size}`,
                  };
                  if (useRelay && session.chunkRelayToken) {
                    probeHeaders["X-Upload-Relay-Token"] = session.chunkRelayToken;
                  }
                  const probe = await putBlobWithProgress({
                    url: probeUrl,
                    blob: new Blob([]),
                    headers: probeHeaders,
                    timeoutMs: 20_000,
                    task,
                  });
                  if (probe.status === 308) {
                    const committed = parseCommittedOffsetFromRange(probe.rangeHeader);
                    if (committed !== null && committed > offset) {
                      offset = committed;
                      switchedToRelayMidChunk = true;
                      break;
                    }
                  } else if (probe.status === 200 || probe.status === 201) {
                    chunkResp = probe;
                    break;
                  }
                } catch {
                  // ignore probe failure and retry chunk directly
                }
                continue;
              }
              throw err;
            }

            if (chunkResp.status === 200 || chunkResp.status === 201 || chunkResp.status === 308) {
              break;
            }
            const retryableHttp =
              chunkResp.status >= 500 || chunkResp.status === 408 || chunkResp.status === 429;
            if (attempt < 3 && retryableHttp) {
              await new Promise((r) => setTimeout(r, 1200 * attempt));
              continue;
            }
            throw new ChunkPutError(
              "HTTP_ERROR",
              `Upload interrupted (${chunkResp.status}). Tap Retry to try again.`,
              chunkResp.status,
            );
          }

          if (switchedToRelayMidChunk) {
            continue;
          }
          if (!chunkResp) {
            throw new Error("Upload connection dropped. Tap Retry to resume.");
          }

          if (chunkResp.status === 308) {
            const committed = parseCommittedOffsetFromRange(chunkResp.rangeHeader);
            offset = committed !== null && committed > offset ? committed : endExclusive;
            const pct = Math.min(96, Math.max(2, Math.round((offset / file.size) * 96)));
            updateTaskSlotState(task, (prev) => ({ ...prev, progress: pct }));
            continue;
          }

          // Final chunk returned 200 / 201 with Google Drive file JSON
          offset = file.size;
          try {
            const parsed = JSON.parse(chunkResp.responseText) as { id?: unknown };
            if (typeof parsed?.id === "string" && parsed.id.trim()) {
              driveFileId = parsed.id.trim();
            }
          } catch {
            // handled below
          }
        }

        if (task.aborted) return;
        if (!driveFileId || !session.uploadToken) {
          throw new Error("Upload finished without a Drive file handle. Tap Retry.");
        }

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
    [updateTaskSlotState],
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

      const movingTask = slotTasksRef.current[fromSlot];
      if (movingTask) {
        if (nextCallbacks?.onUploaded) movingTask.onUploaded = nextCallbacks.onUploaded;
        if (nextCallbacks?.onMetaDetected) movingTask.onMetaDetected = nextCallbacks.onMetaDetected;
        slotTasksRef.current[toSlot] = movingTask;
        slotTasksRef.current[fromSlot] = null;
        taskOwnerSlotRef.current.set(movingTask, toSlot);
      }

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
