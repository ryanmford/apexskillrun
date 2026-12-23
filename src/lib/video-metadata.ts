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

function isPlausibleFourCCAt(view: DataView, offset: number): boolean {
  if (offset + 4 > view.byteLength) return false;
  for (let i = 0; i < 4; i++) {
    const b = view.getUint8(offset + i);
    const printableAscii = b >= 0x20 && b <= 0x7e;
    if (!printableAscii && b !== 0xa9) {
      return false;
    }
  }
  return true;
}

function isValidChildBoxHeaderAt(
  view: DataView,
  offset: number,
  parentEnd: number,
): boolean {
  if (offset + 8 > parentEnd || !isPlausibleFourCCAt(view, offset + 4)) {
    return false;
  }
  const size32 = view.getUint32(offset, false);
  if (size32 === 1) {
    if (offset + 16 > parentEnd) return false;
    const high = view.getUint32(offset + 8, false);
    const low = view.getUint32(offset + 12, false);
    const size64 = high * 0x100000000 + low;
    return size64 >= 16 && offset + size64 <= parentEnd;
  }
  if (size32 === 0) {
    return parentEnd - offset >= 8;
  }
  return size32 >= 8 && offset + size32 <= parentEnd;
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

function decodeUtf16Slice(
  view: DataView,
  start: number,
  end: number,
  littleEndian: boolean,
): string {
  let cursor = Math.max(0, start);
  const clampedEnd = Math.min(view.byteLength, end);
  if (cursor + 2 <= clampedEnd) {
    const bom = view.getUint16(cursor, littleEndian);
    if (bom === 0xfeff) {
      cursor += 2;
    }
  }
  let out = "";
  let prevSpace = false;
  for (; cursor + 2 <= clampedEnd; cursor += 2) {
    const code = view.getUint16(cursor, littleEndian);
    if (code >= 0x20 && code <= 0x7e) {
      out += String.fromCharCode(code);
      prevSpace = code === 0x20;
    } else if (!prevSpace) {
      out += " ";
      prevSpace = true;
    }
  }
  return out;
}

/**
 * Extracts ISO-6709 coordinates from a QuickTime `data` or `©xyz` payload,
 * transparently handling UTF-8 (`typeIndicator === 1`), UTF-16BE (`typeIndicator === 2`),
 * UTF-16LE (`typeIndicator === 3` or `0xFF 0xFE` BOM), and 4-byte QuickTime text prefixes.
 */
function parseQuickTimeLocationPayload(
  view: DataView,
  bytes: Uint8Array,
  bodyStart: number,
  bodyEnd: number,
  atomType: string,
): { lat: number; lng: number } | null {
  const maxEnd = Math.min(bodyEnd, bodyStart + 320);

  if (atomType === "data" && bodyStart + 8 <= maxEnd) {
    const typeIndicator = view.getUint32(bodyStart, false);
    const payloadStart = bodyStart + 8;
    if (
      typeIndicator === 2 ||
      (payloadStart + 2 <= maxEnd &&
        bytes[payloadStart] === 0xfe &&
        bytes[payloadStart + 1] === 0xff)
    ) {
      const utf16Be = decodeUtf16Slice(view, payloadStart, maxEnd, false);
      const parsed = parseIso6709Coords(utf16Be);
      if (parsed) return parsed;
    }
    if (
      typeIndicator === 3 ||
      (payloadStart + 2 <= maxEnd &&
        bytes[payloadStart] === 0xff &&
        bytes[payloadStart + 1] === 0xfe)
    ) {
      const utf16Le = decodeUtf16Slice(view, payloadStart, maxEnd, true);
      const parsed = parseIso6709Coords(utf16Le);
      if (parsed) return parsed;
    }
    const utf8 = decodeAsciiSlice(bytes, payloadStart, maxEnd);
    const parsedUtf8 = parseIso6709Coords(utf8);
    if (parsedUtf8) return parsedUtf8;
  }

  const ascii = decodeAsciiSlice(bytes, bodyStart, maxEnd);
  const parsedAscii = parseIso6709Coords(ascii);
  if (parsedAscii) return parsedAscii;

  // QuickTime `©xyz` international text sometimes stores UTF-16 after `[uint16 len][uint16 lang]` (4B) or at offset 0
  for (const offset of [bodyStart + 4, bodyStart]) {
    if (offset + 16 <= maxEnd) {
      const be = parseIso6709Coords(decodeUtf16Slice(view, offset, maxEnd, false));
      if (be) return be;
      const le = parseIso6709Coords(decodeUtf16Slice(view, offset, maxEnd, true));
      if (le) return le;
    }
  }

  return null;
}

/**
 * Parses a binary 3GPP TS 26.244 §8.4.5 `LocationInformationBox` (`loci` FullBox):
 * `[4B version/flags][2B language][null-terminated name][1B role][int32 lng 16.16][int32 lat 16.16][int32 alt 16.16]`.
 * Note: 3GPP `loci` stores signed 16.16 fixed-point **longitude first, then latitude**.
 */
function parse3gppLociCoords(
  view: DataView,
  bytes: Uint8Array,
  bodyStart: number,
  bodyEnd: number,
): { lat: number; lng: number } | null {
  if (bodyStart + 20 > bodyEnd) return null;
  const version = view.getUint8(bodyStart);
  if (version !== 0) return null;

  let cursor = bodyStart + 6; // Skip 4B version/flags + 2B pad/language
  const hasUtf16Bom =
    cursor + 2 <= bodyEnd &&
    ((bytes[cursor] === 0xfe && bytes[cursor + 1] === 0xff) ||
      (bytes[cursor] === 0xff && bytes[cursor + 1] === 0xfe));

  if (hasUtf16Bom) {
    cursor += 2;
    let foundNull = false;
    while (cursor + 2 <= bodyEnd && cursor - bodyStart < 256) {
      if (bytes[cursor] === 0 && bytes[cursor + 1] === 0) {
        cursor += 2;
        foundNull = true;
        break;
      }
      cursor += 2;
    }
    if (!foundNull) return null;
  } else {
    let foundNull = false;
    while (cursor < bodyEnd && cursor - bodyStart < 256) {
      if (bytes[cursor] === 0) {
        cursor += 1;
        foundNull = true;
        break;
      }
      cursor += 1;
    }
    if (!foundNull) return null;
  }

  // Need 1B role + 4B longitude + 4B latitude + 4B altitude = 13 bytes minimum
  if (cursor + 13 > bodyEnd) return null;
  const role = view.getUint8(cursor);
  if (role > 2) return null;

  const rawLngFixed = view.getInt32(cursor + 1, false);
  const rawLatFixed = view.getInt32(cursor + 5, false);
  const lng = Math.round((rawLngFixed / 65536) * 1e6) / 1e6;
  const lat = Math.round((rawLatFixed / 65536) * 1e6) / 1e6;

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
  if (entryCount < 1 || entryCount > 2048) return map;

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

/**
 * Determines where child boxes begin inside a `meta` box (classic QuickTime `Box` at `bodyStart`
 * vs ISO/IEC 14496-12 `FullBox` at `bodyStart + 4`, regardless of whether the first child is
 * `hdlr`, `free`, `pitm`, `dinf`, `iinf`, `keys`, or `ilst`), and pre-scans direct children
 * for `keys` so `ilst` always has the key directory even if `ilst` precedes `keys`.
 */
function resolveMetaChildrenAndKeys(
  view: DataView,
  bytes: Uint8Array,
  bodyStart: number,
  bodyEnd: number,
): { childrenStart: number; keysMap: Map<number, string> } {
  let childrenStart = bodyStart;
  if (
    bodyStart + 12 <= bodyEnd &&
    !isValidChildBoxHeaderAt(view, bodyStart, bodyEnd) &&
    isValidChildBoxHeaderAt(view, bodyStart + 4, bodyEnd)
  ) {
    childrenStart = bodyStart + 4;
  }

  let keysMap = new Map<number, string>();
  let pos = childrenStart;
  let guard = 0;
  while (pos + 8 <= bodyEnd && guard < 64) {
    guard++;
    let size = view.getUint32(pos, false);
    const type = readFourCC(view, pos + 4);
    let headerLen = 8;
    if (size === 1) {
      if (pos + 16 > bodyEnd) break;
      size = view.getUint32(pos + 8, false) * 0x100000000 + view.getUint32(pos + 12, false);
      headerLen = 16;
    } else if (size === 0) {
      size = bodyEnd - pos;
    }
    if (size < headerLen || pos + size > bodyEnd) break;
    if (type === "keys") {
      const parsed = parseQuickTimeKeysBox(view, bytes, pos + headerLen, pos + size);
      if (parsed.size > 0) {
        keysMap = parsed;
        break;
      }
    }
    pos += size;
  }

  return { childrenStart, keysMap };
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

const MAX_SCANNED_ATOMS = 4096;

interface TrackScanContext {
  timescale: number;
  mdhdDuration: number;
  stszSampleCount: number;
  isVideo: boolean;
  totalSamples: number;
  totalDelta: number;
}

/**
 * Safely scans a bounded MP4/MOV buffer for:
 * - `mvhd` creation_time -> local YYYY-MM-DD recordedDate
 * - QuickTime `©xyz` / 3GPP `loci` / `meta -> keys -> ilst` (UTF-8 & UTF-16) -> GPS coords
 * - Video `trak` (`mdhd` duration/timescale + `stsz` sample_count, with `stts` fallback) -> native FPS
 *
 * Strictly bounded by atom count & recursion depth so corrupt/huge files never hang.
 */
export function parseMp4MoovMetadata(buffer: ArrayBufferLike): ExtractedVideoMetadata {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const result: ExtractedVideoMetadata = {};
  const maxAllowedMs = Date.now() + 24 * 60 * 60 * 1000;
  let scannedAtoms = 0;
  let bestVideoSampleCount = 0;

  const walk = (
    start: number,
    end: number,
    depth: number,
    trackCtx?: TrackScanContext,
    parentType?: string,
    metaKeys?: Map<number, string>,
  ) => {
    if (depth > 9 || scannedAtoms > MAX_SCANNED_ATOMS) return;
    let pos = start;
    let activeMetaKeys = metaKeys;

    while (pos + 8 <= end && scannedAtoms < MAX_SCANNED_ATOMS) {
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
        const coords =
          parseQuickTimeLocationPayload(view, bytes, bodyStart, bodyEnd, type) ??
          (type === "loci"
            ? parse3gppLociCoords(view, bytes, bodyStart, bodyEnd)
            : null);
        if (coords) {
          result.coords = coords;
        }
      } else if (type === "mdhd" && trackCtx) {
        const version = bodyStart < bodyEnd ? view.getUint8(bodyStart) : 0;
        if (version === 0 && bodyStart + 16 <= bodyEnd) {
          trackCtx.timescale = view.getUint32(bodyStart + 12, false);
          if (bodyStart + 20 <= bodyEnd) {
            const dur = view.getUint32(bodyStart + 16, false);
            if (dur > 0 && dur !== 0xffffffff) {
              trackCtx.mdhdDuration = dur;
            }
          }
        } else if (version === 1 && bodyStart + 24 <= bodyEnd) {
          trackCtx.timescale = view.getUint32(bodyStart + 20, false);
          if (bodyStart + 32 <= bodyEnd) {
            const durHigh = view.getUint32(bodyStart + 24, false);
            const durLow = view.getUint32(bodyStart + 28, false);
            if (!(durHigh === 0xffffffff && durLow === 0xffffffff)) {
              const dur64 = durHigh * 0x100000000 + durLow;
              if (dur64 > 0 && Number.isFinite(dur64)) {
                trackCtx.mdhdDuration = dur64;
              }
            }
          }
        }
      } else if (type === "hdlr" && trackCtx && bodyStart + 12 <= bodyEnd) {
        const handlerType = readFourCC(view, bodyStart + 8);
        if (handlerType === "vide") {
          trackCtx.isVideo = true;
        }
      } else if (type === "stsz" && trackCtx && bodyStart + 12 <= bodyEnd) {
        const sampleCount = view.getUint32(bodyStart + 8, false);
        if (sampleCount > 0) {
          trackCtx.stszSampleCount = sampleCount;
        }
      } else if (type === "stts" && trackCtx && bodyStart + 8 <= bodyEnd) {
        const entryCount = Math.min(view.getUint32(bodyStart + 4, false), 4096);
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
        (parentType === "ilst" && rawTypeUint >= 1 && rawTypeUint <= 2048)
      ) {
        const isIndexedIlstItem =
          parentType === "ilst" && rawTypeUint >= 1 && rawTypeUint <= 2048;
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
            mdhdDuration: 0,
            stszSampleCount: 0,
            isVideo: false,
            totalSamples: 0,
            totalDelta: 0,
          };
          walk(bodyStart, bodyEnd, depth + 1, nextTrack, nextParent, activeMetaKeys);
          if (nextTrack.isVideo && nextTrack.timescale > 0) {
            const effectiveSamples =
              nextTrack.stszSampleCount > 0
                ? nextTrack.stszSampleCount
                : nextTrack.totalSamples;
            // Full-track mdhd + stsz accurately captures VFR & Slo-Mo (30fps ramp -> 120/240fps) clips;
            // fall back to stts delta sums when mdhd duration or stsz is absent.
            let rawFps = 0;
            if (nextTrack.stszSampleCount > 1 && nextTrack.mdhdDuration > 0) {
              rawFps =
                (nextTrack.stszSampleCount * nextTrack.timescale) /
                nextTrack.mdhdDuration;
            } else if (nextTrack.totalSamples > 0 && nextTrack.totalDelta > 0) {
              rawFps =
                (nextTrack.totalSamples * nextTrack.timescale) /
                nextTrack.totalDelta;
            }
            const snapped = rawFps > 0 ? snapDetectedVideoFps(rawFps) : undefined;
            if (snapped && effectiveSamples >= bestVideoSampleCount) {
              bestVideoSampleCount = effectiveSamples;
              result.fps = snapped;
            }
          }
        } else if (type === "meta") {
          const { childrenStart, keysMap } = resolveMetaChildrenAndKeys(
            view,
            bytes,
            bodyStart,
            bodyEnd,
          );
          walk(childrenStart, bodyEnd, depth + 1, trackCtx, nextParent, keysMap);
        } else {
          walk(bodyStart, bodyEnd, depth + 1, trackCtx, nextParent, activeMetaKeys);
        }
      }

      pos = bodyEnd;
    }
  };

  walk(0, view.byteLength, 0);

  // Bounded fallback scan for non-QuickTime-keys vendor tags (direct `©xyz` atoms and strict trailing-slash ISO-6709 boxes).
  // Deliberately avoids loose post-`location.ISO6709` key-table scanning so arbitrary non-GPS `ilst` floats never false-match.
  if (!result.coords) {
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
    if (!result.coords) {
      const ascii = decodeAsciiSlice(bytes, 0, bytes.byteLength);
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

const MAX_MOOV_READ_BYTES = 16 * 1024 * 1024; // 16 MB ceiling covers multi-minute 4K60/120/240fps Pro moov boxes
const MAX_TOP_LEVEL_BOX_HOPS = 64;

/**
 * Walks top-level ISO-BMFF / QuickTime box headers from offset 0 using 16-byte `Blob.slice`
 * hops (`ftyp` -> `wide`/`free` -> `mdat` -> `moov`) so we locate `moov` in ~4 tiny 16B reads
 * even when `moov` is >1–8 MB at the end of a 250 MB iPhone 4K60 / Slo-Mo recording.
 */
async function locateTopLevelMoovSlice(
  file: Blob,
): Promise<{ start: number; end: number } | null> {
  let pos = 0;
  for (let hop = 0; hop < MAX_TOP_LEVEL_BOX_HOPS && pos + 8 <= file.size; hop++) {
    const headerEnd = Math.min(file.size, pos + 16);
    const headerBuf = await file.slice(pos, headerEnd).arrayBuffer();
    const view = new DataView(headerBuf);
    if (view.byteLength < 8 || !isPlausibleFourCCAt(view, 4)) {
      return null;
    }

    const size32 = view.getUint32(0, false);
    const type = readFourCC(view, 4);
    let boxSize: number;
    let headerLen = 8;

    if (size32 === 1) {
      if (view.byteLength < 16) return null;
      const high = view.getUint32(8, false);
      const low = view.getUint32(12, false);
      boxSize = high * 0x100000000 + low;
      headerLen = 16;
    } else if (size32 === 0) {
      boxSize = file.size - pos;
    } else {
      boxSize = size32;
    }

    if (!Number.isFinite(boxSize) || boxSize < headerLen || pos + boxSize > file.size) {
      return null;
    }

    if (type === "moov") {
      return {
        start: pos,
        end: Math.min(pos + boxSize, pos + MAX_MOOV_READ_BYTES, file.size),
      };
    }

    pos += boxSize;
  }
  return null;
}

function findMoovAtomOffsetInSlice(buf: ArrayBuffer): number {
  const tailBytes = new Uint8Array(buf);
  const tailView = new DataView(buf);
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
        return boxStart;
      }
    }
  }
  return -1;
}

/**
 * Extracts recording date, GPS coordinates, and native FPS from a phone video file locally
 * in the browser without uploading or reading the full multi-hundred-MB media payload.
 */
export async function extractVideoFileMetadata(
  file: Blob,
): Promise<ExtractedVideoMetadata> {
  if (!file || file.size < 32) return {};

  const HEAD_SLICE = 512 * 1024; // 512 KB fast-path for small or fast-start clips
  const FALLBACK_TAIL_SLICE = 2 * 1024 * 1024; // 2 MB fallback if top-level box sizes are non-standard

  try {
    // 1. Exact top-level ISO-BMFF / QuickTime `moov` hop (handles 1–16 MB tail `moov` on 4K60/120/240fps iPhone Pro clips)
    const exactMoov = await locateTopLevelMoovSlice(file);
    if (exactMoov) {
      const moovBuf = await file.slice(exactMoov.start, exactMoov.end).arrayBuffer();
      const parsed = parseMp4MoovMetadata(moovBuf);
      if (parsed.recordedDate && parsed.coords && parsed.fps) {
        return parsed;
      }
      // Some vendor containers place an additional top-level `udta`/`meta` outside `moov`; merge head/tail if incomplete
      const merged: ExtractedVideoMetadata = { ...parsed };
      if (!merged.coords && file.size > exactMoov.end) {
        const postMoovBuf = await file
          .slice(exactMoov.end, Math.min(file.size, exactMoov.end + HEAD_SLICE))
          .arrayBuffer();
        const postMeta = parseMp4MoovMetadata(postMoovBuf);
        if (postMeta.coords) merged.coords = postMeta.coords;
      }
      return merged;
    }

    // 2. Fallback head + tail scan for truncated/streamed containers without clean top-level box chains
    const merged: ExtractedVideoMetadata = {};
    const headBuf = await file.slice(0, Math.min(file.size, HEAD_SLICE)).arrayBuffer();
    const headMeta = parseMp4MoovMetadata(headBuf);
    if (headMeta.recordedDate) merged.recordedDate = headMeta.recordedDate;
    if (headMeta.coords) merged.coords = headMeta.coords;
    if (headMeta.fps) merged.fps = headMeta.fps;

    if (file.size > HEAD_SLICE && (!merged.recordedDate || !merged.coords || !merged.fps)) {
      const tailStart = Math.max(0, file.size - FALLBACK_TAIL_SLICE);
      const tailBuf = await file.slice(tailStart, file.size).arrayBuffer();
      const moovOffset = findMoovAtomOffsetInSlice(tailBuf);
      if (moovOffset >= 0) {
        const tailMeta = parseMp4MoovMetadata(tailBuf.slice(moovOffset));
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
    }

    return merged;
  } catch {
    return {};
  }
}
