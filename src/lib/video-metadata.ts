import { formatLocalIsoDate } from "./submission-utils";

export interface ExtractedVideoMetadata {
  recordedDate?: string;
  coords?: { lat: number; lng: number };
  fps?: number;
}

const STANDARD_CAMERA_FPS = [24, 25, 30, 48, 50, 60, 120, 240] as const;

/**
 * Snaps fractional NTSC/broadcast frame rates (e.g. 23.976 -> 24, 29.97 -> 30, 59.94 -> 60)
 * to clean integer FPS values for UI badges while preserving unusual integer rates.
 */
export function snapDetectedVideoFps(rawFps: number): number | undefined {
  if (!Number.isFinite(rawFps) || rawFps < 10 || rawFps > 300) return undefined;
  for (const std of STANDARD_CAMERA_FPS) {
    if (Math.abs(rawFps - std) <= 0.65) {
      return std;
    }
  }
  return Math.round(rawFps);
}

const MAC_EPOCH_OFFSET_SEC = 2082844800; // Seconds between 1904-01-01 and 1970-01-01
const MIN_VALID_UNIX_MS = Date.UTC(2015, 0, 1);
const VIDEO_EXT_REGEX = /\.(mp4|mov|webm|m4v|3gp|3g2|mpeg|mpg)$/i;

const ISO_BMFF_BRANDS = new Set([
  "ftyp",
  "moov",
  "mdat",
  "wide",
  "free",
  "skip",
  "pnot",
  "pict",
]);

/**
 * Checks whether a picked File looks like a video even on Android gallery pickers
 * that sometimes provide an empty or application/octet-stream MIME type.
 */
export function isLikelyVideoFile(file: { type?: string; name?: string }): boolean {
  const mime = String(file.type || "").split(";")[0].trim().toLowerCase();
  if (mime.startsWith("video/")) return true;
  if (!mime || mime === "application/octet-stream") {
    return VIDEO_EXT_REGEX.test(String(file.name || "").trim());
  }
  return false;
}

/**
 * Inspects the first 12–16 bytes of a buffer for valid video container magic headers:
 * - ISO-BMFF / MP4 / QuickTime MOV / M4V / 3GP (`ftyp`, `moov`, `mdat`, `wide`, `free`, `skip` at offset 4)
 * - WebM / Matroska EBML (`0x1A 0x45 0xDF 0xA3` at offset 0)
 * - AVI (`RIFF....AVI ` at offsets 0 & 8)
 * - Ogg (`OggS` at offset 0)
 * - MPEG-PS (`0x00 0x00 0x01 0xBA` or `0xB3`) / MPEG-TS (`0x47` sync byte)
 * - FLV (`FLV` at offset 0)
 */
export function hasValidVideoMagicBytes(bytes: Uint8Array): boolean {
  if (!bytes || bytes.byteLength < 12) return false;

  // ISO-BMFF / MP4 / MOV: 4-byte box size + 4-byte ASCII box type at bytes 4..7
  const boxType = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
  if (ISO_BMFF_BRANDS.has(boxType)) return true;

  // WebM / MKV (EBML header)
  if (
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  ) {
    return true;
  }

  // AVI: "RIFF" .... "AVI "
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x41 &&
    bytes[9] === 0x56 &&
    bytes[10] === 0x49 &&
    bytes[11] === 0x20
  ) {
    return true;
  }

  // Ogg Theora / Opus ("OggS")
  if (
    bytes[0] === 0x4f &&
    bytes[1] === 0x67 &&
    bytes[2] === 0x67 &&
    bytes[3] === 0x53
  ) {
    return true;
  }

  // MPEG Program Stream (00 00 01 BA or 00 00 01 B3)
  if (
    bytes[0] === 0x00 &&
    bytes[1] === 0x00 &&
    bytes[2] === 0x01 &&
    (bytes[3] === 0xba || bytes[3] === 0xb3)
  ) {
    return true;
  }

  // MPEG Transport Stream (0x47 sync byte; if >= 192 bytes, verify second 188-byte packet sync)
  if (bytes[0] === 0x47 && (bytes.byteLength < 192 || bytes[188] === 0x47)) {
    return true;
  }

  // FLV ("FLV\x01")
  if (bytes[0] === 0x46 && bytes[1] === 0x4c && bytes[2] === 0x56) {
    return true;
  }

  return false;
}

export type VideoContainerSniffResult = "valid" | "unreadable" | "invalid";

export async function sniffVideoContainerDetailed(
  file: Blob,
): Promise<VideoContainerSniffResult> {
  if (!file || file.size < 16) return "invalid";
  try {
    const headerBuf = await file.slice(0, Math.min(file.size, 256)).arrayBuffer();
    return hasValidVideoMagicBytes(new Uint8Array(headerBuf))
      ? "valid"
      : "invalid";
  } catch {
    return "unreadable";
  }
}

export async function sniffVideoContainer(file: Blob): Promise<boolean> {
  return (await sniffVideoContainerDetailed(file)) === "valid";
}

export function formatFileSizeMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  return mb >= 10 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`;
}

export function formatVideoDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  const rounded = Math.round(seconds);
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

/**
 * Detects exact integer South Atlantic Ocean coordinate pairs (`lat in -12..-1`, `lng in -31..-1`)
 * produced when an ISO-8601 date string (`YYYY-MM-DD`, e.g. `2026-12-22` -> `-12, -22`) was
 * mis-parsed as an ISO 6709 coordinate. Every integer degree pair in this box lies in open ocean
 * (east of Brazil `-34.8°W`, west of Africa `+8.7°E`, away from Ascension `-7.94, -14.36`).
 */
export function isIsoDateArtifactOceanCoords(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat - Math.round(lat)) < 1e-6 &&
    Math.abs(lng - Math.round(lng)) < 1e-6 &&
    Math.round(lat) >= -12 &&
    Math.round(lat) <= -1 &&
    Math.round(lng) >= -31 &&
    Math.round(lng) <= -1
  );
}

/**
 * Parses an ISO 6709 coordinate string embedded by iOS/Android cameras in QuickTime/MP4
 * atoms, e.g. `+39.7392-104.9903+1609.000/` or `+40.0072-105.2694/`.
 * Requires fractional decimal degrees on both latitude and longitude and a non-alphanumeric
 * leading boundary so ISO-8601 timestamps (e.g. `2026-12-22T11:01:05-0700`) never false-match.
 */
export function parseIso6709Coords(raw: string): { lat: number; lng: number } | null {
  const match = raw.match(
    /([+-]\d{1,2}\.\d{2,10})([+-]\d{1,3}\.\d{2,10})(?:[+-]\d+(?:\.\d+)?)?(?:\/|(?=$|[^0-9.]))/,
  );
  if (!match) return null;
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180 ||
    (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) ||
    isIsoDateArtifactOceanCoords(lat, lng)
  ) {
    return null;
  }
  return { lat, lng };
}

function readFourCC(view: DataView, offset: number): string {
  if (offset + 4 > view.byteLength) return "";
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  );
}

function decodeAsciiSlice(bytes: Uint8Array, start: number, end: number): string {
  const clampedStart = Math.max(0, start);
  const clampedEnd = Math.min(bytes.byteLength, end);
  let out = "";
  let prevSpace = false;
  for (let i = clampedStart; i < clampedEnd; i++) {
    const c = bytes[i];
    if (c >= 0x20 && c <= 0x7e) {
      out += String.fromCharCode(c);
      prevSpace = c === 0x20;
    } else if (!prevSpace) {
      out += " ";
      prevSpace = true;
    }
  }
  return out;
}

function isQuickTimeLocationKeyName(keyName: string): boolean {
  const lower = keyName.toLowerCase();
  return (
    lower.includes("location") ||
    lower.includes("iso6709") ||
    lower.includes("gps") ||
    lower.includes("xyz")
  );
}

/**
 * Parses a QuickTime `meta -> keys` FullBox (`1B version + 3B flags + 4B entry_count`,
 * followed by 1-based `{ uint32 key_size, char[4] key_namespace, char[key_size-8] key_value }`)
 * into a 1-based index -> key name lookup map. Returns an empty map if the box is non-standard.
 */
function parseQuickTimeKeysBox(
  view: DataView,
  bytes: Uint8Array,
  bodyStart: number,
  bodyEnd: number,
): Map<number, string> {
  const map = new Map<number, string>();
  if (bodyStart + 8 > bodyEnd) return map;
  const entryCount = view.getUint32(bodyStart + 4, false);
  if (entryCount < 1 || entryCount > 512) return map;

  let cursor = bodyStart + 8;
  for (let idx = 1; idx <= entryCount; idx++) {
    if (cursor + 8 > bodyEnd) {
      map.clear();
      return map;
    }
    const keySize = view.getUint32(cursor, false);
    if (keySize < 8 || cursor + keySize > bodyEnd) {
      map.clear();
      return map;
    }
    const keyName = decodeAsciiSlice(bytes, cursor + 8, cursor + keySize).trim();
    map.set(idx, keyName);
    cursor += keySize;
  }
  return map;
}

const CONTAINER_ATOMS = new Set([
  "moov",
  "udta",
  "meta",
  "ilst",
  "trak",
  "mdia",
  "minf",
  "stbl",
]);

interface TrackScanContext {
  timescale: number;
  isVideo: boolean;
  totalSamples: number;
  totalDelta: number;
}

/**
 * Safely scans a bounded MP4/MOV buffer for:
 * - `mvhd` creation_time -> local YYYY-MM-DD recordedDate
 * - QuickTime `©xyz` / `meta -> keys -> ilst` ISO 6709 location string -> GPS coords
 * - Video `trak` (`mdhd` timescale + `hdlr("vide")` + `stts` sample deltas) -> native FPS
 *
 * Strictly bounded by atom count & recursion depth so corrupt/huge files never hang.
 */
export function parseMp4MoovMetadata(buffer: ArrayBufferLike): ExtractedVideoMetadata {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const result: ExtractedVideoMetadata = {};
  const maxAllowedMs = Date.now() + 24 * 60 * 60 * 1000;
  let scannedAtoms = 0;

  const walk = (
    start: number,
    end: number,
    depth: number,
    trackCtx?: TrackScanContext,
    parentType?: string,
    metaKeys?: Map<number, string>,
  ) => {
    if (depth > 9 || scannedAtoms > 1400) return;
    let pos = start;
    let activeMetaKeys = metaKeys;

    while (pos + 8 <= end && scannedAtoms < 1400) {
      scannedAtoms++;
      let size = view.getUint32(pos, false);
      const rawTypeUint = view.getUint32(pos + 4, false);
      const type = readFourCC(view, pos + 4);
      let headerLen = 8;

      if (size === 1) {
        if (pos + 16 > end) break;
        const high = view.getUint32(pos + 8, false);
        const low = view.getUint32(pos + 12, false);
        size = high * 0x100000000 + low;
        headerLen = 16;
      } else if (size === 0) {
        size = end - pos;
      }

      if (size < headerLen || pos + size > end) {
        // If this is a truncated top-level `moov` inside a head/tail slice, still descend into what we have
        if (type === "moov" && pos + headerLen < end) {
          walk(pos + headerLen, end, depth + 1, trackCtx, type, activeMetaKeys);
        }
        break;
      }

      const bodyStart = pos + headerLen;
      const bodyEnd = pos + size;

      if (type === "mvhd" && !result.recordedDate) {
        const version = bodyStart < bodyEnd ? view.getUint8(bodyStart) : 0;
        let macSec = 0;
        if (version === 0 && bodyStart + 8 <= bodyEnd) {
          macSec = view.getUint32(bodyStart + 4, false);
        } else if (version === 1 && bodyStart + 12 <= bodyEnd) {
          const high = view.getUint32(bodyStart + 4, false);
          const low = view.getUint32(bodyStart + 8, false);
          macSec = high * 0x100000000 + low;
        }
        if (macSec > MAC_EPOCH_OFFSET_SEC) {
          const unixMs = (macSec - MAC_EPOCH_OFFSET_SEC) * 1000;
          if (unixMs >= MIN_VALID_UNIX_MS && unixMs <= maxAllowedMs) {
            result.recordedDate = formatLocalIsoDate(new Date(unixMs));
          }
        }
      } else if (type === "keys" && parentType === "meta") {
        const parsedKeys = parseQuickTimeKeysBox(view, bytes, bodyStart, bodyEnd);
        if (parsedKeys.size > 0) {
          activeMetaKeys = parsedKeys;
        }
      } else if (
        (type === "\u00a9xyz" ||
          type === "loci" ||
          (type === "data" && parentType === "ilst-location-item")) &&
        !result.coords
      ) {
        const text = decodeAsciiSlice(bytes, bodyStart, Math.min(bodyEnd, bodyStart + 160));
        const coords = parseIso6709Coords(text);
        if (coords) {
          result.coords = coords;
        }
      } else if (type === "mdhd" && trackCtx) {
        const version = bodyStart < bodyEnd ? view.getUint8(bodyStart) : 0;
        if (version === 0 && bodyStart + 16 <= bodyEnd) {
          trackCtx.timescale = view.getUint32(bodyStart + 12, false);
        } else if (version === 1 && bodyStart + 24 <= bodyEnd) {
          trackCtx.timescale = view.getUint32(bodyStart + 20, false);
        }
      } else if (type === "hdlr" && trackCtx && bodyStart + 12 <= bodyEnd) {
        const handlerType = readFourCC(view, bodyStart + 8);
        if (handlerType === "vide") {
          trackCtx.isVideo = true;
        }
      } else if (type === "stts" && trackCtx && bodyStart + 8 <= bodyEnd) {
        const entryCount = Math.min(view.getUint32(bodyStart + 4, false), 512);
        let cursor = bodyStart + 8;
        let samples = 0;
        let deltaSum = 0;
        for (let i = 0; i < entryCount && cursor + 8 <= bodyEnd; i++) {
          const sampleCount = view.getUint32(cursor, false);
          const sampleDelta = view.getUint32(cursor + 4, false);
          if (sampleCount > 0 && sampleDelta > 0) {
            samples += sampleCount;
            deltaSum += sampleCount * sampleDelta;
          }
          cursor += 8;
        }
        if (samples > 0 && deltaSum > 0) {
          trackCtx.totalSamples = samples;
          trackCtx.totalDelta = deltaSum;
        }
      } else if (
        CONTAINER_ATOMS.has(type) ||
        (parentType === "ilst" && rawTypeUint >= 1 && rawTypeUint <= 512)
      ) {
        const isIndexedIlstItem =
          parentType === "ilst" && rawTypeUint >= 1 && rawTypeUint <= 512;
        if (isIndexedIlstItem && activeMetaKeys && activeMetaKeys.size > 0) {
          const keyName = activeMetaKeys.get(rawTypeUint) || "";
          if (!isQuickTimeLocationKeyName(keyName)) {
            pos = bodyEnd;
            continue;
          }
        }
        const nextParent = isIndexedIlstItem ? "ilst-location-item" : type;
        if (type === "trak") {
          const nextTrack: TrackScanContext = {
            timescale: 0,
            isVideo: false,
            totalSamples: 0,
            totalDelta: 0,
          };
          walk(bodyStart, bodyEnd, depth + 1, nextTrack, nextParent, activeMetaKeys);
          if (
            !result.fps &&
            nextTrack.isVideo &&
            nextTrack.timescale > 0 &&
            nextTrack.totalSamples > 0 &&
            nextTrack.totalDelta > 0
          ) {
            const rawFps =
              (nextTrack.totalSamples * nextTrack.timescale) / nextTrack.totalDelta;
            const snapped = snapDetectedVideoFps(rawFps);
            if (snapped) {
              result.fps = snapped;
            }
          }
        } else if (type === "meta" && bodyStart + 12 <= bodyEnd) {
          // QuickTime `meta` boxes sometimes have a 4-byte full-box version/flags prefix
          // before child boxes (`hdlr`, `keys`, `ilst`); probe both offsets safely.
          const scopedMetaKeys = new Map<number, string>();
          const maybeChild = readFourCC(view, bodyStart + 8);
          if (maybeChild === "hdlr" || maybeChild === "keys" || maybeChild === "ilst") {
            walk(bodyStart + 4, bodyEnd, depth + 1, trackCtx, nextParent, scopedMetaKeys);
          } else {
            walk(bodyStart, bodyEnd, depth + 1, trackCtx, nextParent, scopedMetaKeys);
          }
        } else {
          walk(bodyStart, bodyEnd, depth + 1, trackCtx, nextParent, activeMetaKeys);
        }
      }

      pos = bodyEnd;
    }
  };

  walk(0, view.byteLength, 0);

  // Fallback linear scan inside this bounded slice for ISO 6709 QuickTime/Android location strings
  // (covers multi-key `meta`/`keys`/`ilst` tables >400B and Android/GoPro vendor tags)
  if (!result.coords) {
    const marker = "location.ISO6709";
    const ascii = decodeAsciiSlice(bytes, 0, bytes.byteLength);
    const markerIdx = ascii.indexOf(marker);
    if (markerIdx >= 0) {
      const snippet = ascii.slice(markerIdx, Math.min(ascii.length, markerIdx + 4096));
      const found = parseIso6709Coords(snippet);
      if (found) result.coords = found;
    }
    if (!result.coords) {
      // Also look for ©xyz tag directly (0xA9 0x78 0x79 0x7A)
      for (let i = 0; i + 12 < bytes.byteLength; i++) {
        if (
          bytes[i] === 0xa9 &&
          bytes[i + 1] === 0x78 &&
          bytes[i + 2] === 0x79 &&
          bytes[i + 3] === 0x7a
        ) {
          const snippet = decodeAsciiSlice(bytes, i + 4, Math.min(bytes.byteLength, i + 128));
          const found = parseIso6709Coords(snippet);
          if (found) {
            result.coords = found;
            break;
          }
        }
      }
    }
    if (!result.coords) {
      // Strict ISO-6709 trailing-slash coordinate scan (+DD.DDDD±DDD.DDDD/) for Android/camera boxes without Apple keys
      const strictIsoMatch = ascii.match(
        /([+-]\d{1,2}\.\d{3,8}[+-]\d{1,3}\.\d{3,8}(?:[+-]\d+(?:\.\d+)?)?\/)/,
      );
      if (strictIsoMatch) {
        const found = parseIso6709Coords(strictIsoMatch[1]);
        if (found) result.coords = found;
      }
    }
  }

  return result;
}

/**
 * Extracts recording date and optional GPS coordinates from a phone video file locally
 * in the browser without uploading or reading the full multi-hundred-MB payload.
 */
export async function extractVideoFileMetadata(
  file: Blob,
): Promise<ExtractedVideoMetadata> {
  if (!file || file.size < 32) return {};

  const HEAD_SLICE = 512 * 1024; // 512 KB (fast-start MP4/MOV moov at head)
  const TAIL_SLICE = 1024 * 1024; // 1 MB (iPhone/Android camera recordings place moov at tail)

  try {
    const merged: ExtractedVideoMetadata = {};

    // Read head first
    const headBuf = await file.slice(0, Math.min(file.size, HEAD_SLICE)).arrayBuffer();
    const headMeta = parseMp4MoovMetadata(headBuf);
    if (headMeta.recordedDate) merged.recordedDate = headMeta.recordedDate;
    if (headMeta.coords) merged.coords = headMeta.coords;
    if (headMeta.fps) merged.fps = headMeta.fps;

    // If file is larger than head slice and we're missing any field, scan the tail where phone moov usually lives
    if (file.size > HEAD_SLICE && (!merged.recordedDate || !merged.coords || !merged.fps)) {
      const tailStart = Math.max(0, file.size - TAIL_SLICE);
      const tailBuf = await file.slice(tailStart, file.size).arrayBuffer();
      const tailBytes = new Uint8Array(tailBuf);
      const tailView = new DataView(tailBuf);
      // Locate a valid `moov` atom boundary inside the tail slice (validating 4-byte atom size so random `mdat` bytes never false-match)
      let moovOffset = -1;
      for (let i = 4; i + 4 <= tailBytes.byteLength; i++) {
        if (
          tailBytes[i] === 0x6d && // m
          tailBytes[i + 1] === 0x6f && // o
          tailBytes[i + 2] === 0x6f && // o
          tailBytes[i + 3] === 0x76 // v
        ) {
          const boxStart = i - 4;
          const remaining = tailBytes.byteLength - boxStart;
          const boxSize = tailView.getUint32(boxStart, false);
          const validStandardSize = boxSize >= 16 && boxSize <= remaining;
          const validEofSize = boxSize === 0 && remaining >= 16;
          const validExtendedSize =
            boxSize === 1 &&
            boxStart + 16 <= tailBytes.byteLength &&
            tailView.getUint32(boxStart + 8, false) === 0 &&
            tailView.getUint32(boxStart + 12, false) >= 24 &&
            tailView.getUint32(boxStart + 12, false) <= remaining;
          if (validStandardSize || validEofSize || validExtendedSize) {
            moovOffset = boxStart;
            break;
          }
        }
      }
      const targetBuf =
        moovOffset >= 0 ? tailBuf.slice(moovOffset) : tailBuf;
      const tailMeta = parseMp4MoovMetadata(targetBuf);
      if (!merged.recordedDate && tailMeta.recordedDate) {
        merged.recordedDate = tailMeta.recordedDate;
      }
      if (!merged.coords && tailMeta.coords) {
        merged.coords = tailMeta.coords;
      }
      if (!merged.fps && tailMeta.fps) {
        merged.fps = tailMeta.fps;
      }
    }

    return merged;
  } catch {
    return {};
  }
}
