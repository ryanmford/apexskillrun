import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import type satori from "satori";
import { getMapboxStaticImageUrl, getMapboxServerToken } from "./mapbox.ts";

let satoriLoader: Promise<typeof import("satori").default> | null = null;
let resvgLoader: Promise<typeof import("@resvg/resvg-js").Resvg> | null = null;

function loadSatori() {
  if (!satoriLoader) {
    satoriLoader = import("satori").then((m) => m.default);
  }
  return satoriLoader;
}

function loadResvg() {
  if (!resvgLoader) {
    resvgLoader = import("@resvg/resvg-js").then((m) => m.Resvg);
  }
  return resvgLoader;
}

export class OgImageCache {
  private cache = new Map<string, Buffer>();
  private totalBytes = 0;
  private readonly maxKeys: number;
  private readonly maxBytes: number;

  constructor(maxKeys = 400, maxBytes = 25 * 1024 * 1024) {
    this.maxKeys = maxKeys;
    this.maxBytes = maxBytes;
  }

  get(title: string, desc: string): Buffer | null {
    const key = this.hash(title, desc);
    const buffer = this.cache.get(key);
    if (buffer) {
      this.cache.delete(key);
      this.cache.set(key, buffer);
      return buffer;
    }
    return null;
  }

  set(title: string, desc: string, buffer: Buffer): void {
    const size = buffer.byteLength;
    if (size > this.maxBytes) return;

    const key = this.hash(title, desc);
    const existing = this.cache.get(key);
    if (existing) {
      this.totalBytes -= existing.byteLength;
      this.cache.delete(key);
    }

    while (
      this.cache.size >= this.maxKeys ||
      this.totalBytes + size > this.maxBytes
    ) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldestBuf = this.cache.get(oldestKey);
      if (oldestBuf) this.totalBytes -= oldestBuf.byteLength;
      this.cache.delete(oldestKey);
    }

    this.cache.set(key, buffer);
    this.totalBytes += size;
  }

  stats() {
    return {
      keys: this.cache.size,
      bytes: this.totalBytes,
      maxKeys: this.maxKeys,
      maxBytes: this.maxBytes,
    };
  }

  private hash(title: string, desc: string): string {
    return crypto
      .createHash("sha256")
      .update(`${title}||${desc}`)
      .digest("hex");
  }
}

export interface OgStat {
  value: string;
  label: string;
}

export interface OgCardVisualOptions {
  eyebrow?: string | null;
  accentHex?: string | null;
  accentLightHex?: string | null;
}

export interface RenderOgOptions extends OgCardVisualOptions {
  title: string;
  desc: string;
  stats?: OgStat[];
  coords?: [number, number] | null;
  skipMapbox?: boolean;
  backdropCacheDir?: string | null;
  flagCacheDir?: string | null;
  cardCacheDir?: string | null;
}

export interface BackdropFetchMeta {
  dataUri: string | null;
  cacheFilename: string | null;
  source: "memory" | "disk" | "network" | "none";
  authBlocked?: boolean;
}

export interface FlagFetchMeta {
  diskHits: number;
  memoryHits: number;
  fetched: number;
}

export interface OgCardCacheMeta {
  cacheFilename: string;
  source: "disk" | "rendered";
}

export interface TwemojiFetchResult {
  dataUri: string;
  source: "memory" | "disk" | "network" | "none";
}

const MAX_MAP_IMAGE_CACHE_KEYS = 400;
const mapImageCache = new Map<string, string | null>();
const inFlightBackdropFetches = new Map<string, Promise<BackdropFetchMeta>>();

const AUTH_BLOCK_TTL_MS = 10 * 60 * 1000;
let mapboxAuthBlockedUntil = 0;

const MAX_EMOJI_CACHE_KEYS = 200;
const MAX_SVG_BYTES = 256 * 1024;
const emojiCache = new Map<string, string>();
const emojiInflight = new Map<string, Promise<TwemojiFetchResult>>();

const SAFE_CODEPOINT_REGEX = /^[0-9a-f]+(?:-[0-9a-f]+)*$/i;
export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;
export const OG_SAFE_ZONE_MAX_Y = 474;
export const OG_SAFE_ZONE_PADDING_X = 84;
export const OG_CARD_TEMPLATE_VERSION = "v5-safezone-borderbox-blue";
export const OG_IMAGE_CACHE_BUST = "v5";

export function resolveChallengeOgAccent(level: number): {
  tierName: string;
  accentHex: string;
  accentLightHex: string;
} {
  const n = Number(level) || 0;
  if (n >= 80) {
    return { tierName: "APEX", accentHex: "#a855f7", accentLightHex: "#c084fc" };
  }
  if (n >= 60) {
    return { tierName: "HARD", accentHex: "#f43f5e", accentLightHex: "#fb7185" };
  }
  if (n >= 40) {
    return { tierName: "SOLID", accentHex: "#f59e0b", accentLightHex: "#fbbf24" };
  }
  if (n >= 20) {
    return { tierName: "CORE", accentHex: "#0ea5e9", accentLightHex: "#38bdf8" };
  }
  if (n >= 1) {
    return { tierName: "ENTRY", accentHex: "#10b981", accentLightHex: "#34d399" };
  }
  return { tierName: "UNRATED", accentHex: "#71717a", accentLightHex: "#a1a1aa" };
}

let cachedInterFontData: Buffer | null = null;
let cachedDisplayFontData: Buffer | null = null;
let cachedMonoFontData: Buffer | null = null;

export function resetMapboxBackdropCircuitBreaker(): void {
  mapboxAuthBlockedUntil = 0;
  mapImageCache.clear();
  inFlightBackdropFetches.clear();
}

export function resetEmojiCache(): void {
  emojiCache.clear();
  emojiInflight.clear();
}

export function isSafeSvgMarkup(svg: string): boolean {
  if (typeof svg !== "string") return false;
  const trimmed = svg.trim();
  if (!trimmed || Buffer.byteLength(trimmed, "utf8") > MAX_SVG_BYTES) {
    return false;
  }
  if (!/<svg\b/i.test(trimmed) || !/<\/svg>/i.test(trimmed)) {
    return false;
  }
  if (
    /<script\b/i.test(trimmed) ||
    /<foreignObject\b/i.test(trimmed) ||
    /<iframe\b/i.test(trimmed) ||
    /<object\b/i.test(trimmed) ||
    /<embed\b/i.test(trimmed) ||
    /javascript\s*:/i.test(trimmed) ||
    /\bon[a-z]+\s*=/i.test(trimmed)
  ) {
    return false;
  }
  return true;
}

export function detectValidImageMime(
  buf: Buffer,
): "image/png" | "image/jpeg" | "image/webp" | null {
  if (!buf || buf.length < 12) return null;
  // PNG signature: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return "image/png";
  }
  // JPEG signature: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  // WebP signature: RIFF....WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

export function resolveSafeCacheFilePath(
  cacheDir: string,
  filename: string,
): string | null {
  if (!cacheDir || !filename || filename.includes("\0") || filename.includes("/") || filename.includes("\\")) {
    return null;
  }
  const baseDir = path.resolve(cacheDir);
  const resolved = path.resolve(baseDir, filename);
  if (resolved !== baseDir && resolved.startsWith(baseDir + path.sep)) {
    return resolved;
  }
  return null;
}

export function getMapboxBackdropCacheFilename(
  lat: number,
  lon: number,
  zoom = 13,
): string {
  const hash = crypto
    .createHash("sha256")
    .update(`v1|${lat.toFixed(4)},${lon.toFixed(4)},${zoom}|1200x630|sat`)
    .digest("hex")
    .slice(0, 20);
  return `mb-${hash}.img`;
}

export async function pruneUnusedBackdropCacheFiles(
  cacheDir: string,
  activeFilenames: Set<string>,
): Promise<number> {
  try {
    const entries = await fs.readdir(cacheDir);
    let pruned = 0;
    for (const entry of entries) {
      if (!entry.startsWith("mb-") || !entry.endsWith(".img")) continue;
      if (!activeFilenames.has(entry)) {
        const safePath = resolveSafeCacheFilePath(cacheDir, entry);
        if (safePath) {
          await fs.unlink(safePath).catch(() => {});
          pruned++;
        }
      }
    }
    return pruned;
  } catch {
    return 0;
  }
}

export function getOgCardCacheFilename(
  title: string,
  desc: string,
  stats?: OgStat[],
  backdropKey?: string | null,
  visualOpts?: OgCardVisualOptions,
): string {
  const hasVisual = Boolean(
    visualOpts &&
      (visualOpts.eyebrow || visualOpts.accentHex || visualOpts.accentLightHex),
  );
  const payload = hasVisual
    ? [
        OG_CARD_TEMPLATE_VERSION,
        title,
        desc,
        stats || [],
        backdropKey || "none",
        visualOpts?.eyebrow || "",
        visualOpts?.accentHex || "",
        visualOpts?.accentLightHex || "",
      ]
    : [
        OG_CARD_TEMPLATE_VERSION,
        title,
        desc,
        stats || [],
        backdropKey || "none",
      ];
  const hash = crypto
    .createHash("sha256")
    .update(JSON.stringify(payload))
    .digest("hex")
    .slice(0, 24);
  return `og-${hash}.png`;
}

export async function pruneUnusedOgCardCacheFiles(
  cacheDir: string,
  activeFilenames: Set<string>,
): Promise<number> {
  try {
    const entries = await fs.readdir(cacheDir);
    let pruned = 0;
    for (const entry of entries) {
      if (!entry.startsWith("og-") || !entry.endsWith(".png")) continue;
      if (!activeFilenames.has(entry)) {
        const safePath = resolveSafeCacheFilePath(cacheDir, entry);
        if (safePath) {
          await fs.unlink(safePath).catch(() => {});
          pruned++;
        }
      }
    }
    return pruned;
  } catch {
    return 0;
  }
}

export function toCodePoint(unicodeSurrogates: string): string {
  const r: string[] = [];
  let p = 0;
  let i = 0;
  while (i < unicodeSurrogates.length) {
    const c = unicodeSurrogates.charCodeAt(i++);
    if (p) {
      r.push((65536 + ((p - 55296) << 10) + (c - 56320)).toString(16));
      p = 0;
    } else if (55296 <= c && c <= 56319) {
      p = c;
    } else {
      r.push(c.toString(16));
    }
  }
  return r.filter((cp) => cp !== "fe0f").join("-");
}

export async function getInterFontData(): Promise<Buffer> {
  if (cachedInterFontData) return cachedInterFontData;
  cachedInterFontData = await fs.readFile(
    path.join(
      process.cwd(),
      "node_modules",
      "@fontsource",
      "inter",
      "files",
      "inter-latin-700-normal.woff",
    ),
  );
  return cachedInterFontData;
}

export async function getSpaceGroteskFontData(): Promise<Buffer> {
  if (cachedDisplayFontData) return cachedDisplayFontData;
  try {
    cachedDisplayFontData = await fs.readFile(
      path.join(
        process.cwd(),
        "node_modules",
        "@fontsource",
        "space-grotesk",
        "files",
        "space-grotesk-latin-700-normal.woff",
      ),
    );
  } catch {
    cachedDisplayFontData = await getInterFontData();
  }
  return cachedDisplayFontData;
}

export async function getJetBrainsMonoFontData(): Promise<Buffer> {
  if (cachedMonoFontData) return cachedMonoFontData;
  try {
    cachedMonoFontData = await fs.readFile(
      path.join(
        process.cwd(),
        "node_modules",
        "@fontsource",
        "jetbrains-mono",
        "files",
        "jetbrains-mono-latin-700-normal.woff",
      ),
    );
  } catch {
    cachedMonoFontData = await getInterFontData();
  }
  return cachedMonoFontData;
}

function setBounded<T>(map: Map<string, T>, maxKeys: number, key: string, value: T): void {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= maxKeys) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

export async function fetchMapboxBackdropWithMeta(
  coords: [number, number] | null | undefined,
  opts: { skipMapbox?: boolean; cacheDir?: string | null } = {},
): Promise<BackdropFetchMeta> {
  const { skipMapbox = false, cacheDir = null } = opts;
  if (skipMapbox || !coords || coords.length !== 2) {
    return { dataUri: null, cacheFilename: null, source: "none" };
  }
  const [lat, lon] = coords;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return { dataUri: null, cacheFilename: null, source: "none" };
  }

  const zoom = 13;
  const cacheKey = `${lat.toFixed(4)},${lon.toFixed(4)},${zoom}`;
  const cacheFilename = getMapboxBackdropCacheFilename(lat, lon, zoom);

  if (mapImageCache.has(cacheKey)) {
    const existing = mapImageCache.get(cacheKey) ?? null;
    mapImageCache.delete(cacheKey);
    mapImageCache.set(cacheKey, existing);
    return {
      dataUri: existing,
      cacheFilename,
      source: existing ? "memory" : "none",
    };
  }

  const existingInFlight = inFlightBackdropFetches.get(cacheKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  const task = (async (): Promise<BackdropFetchMeta> => {
    // 1. Check persistent binary disk cache first (zero Mapbox API calls on hit)
    if (cacheDir) {
      try {
        const diskPath = resolveSafeCacheFilePath(cacheDir, cacheFilename);
        if (diskPath) {
          const diskBuf = await fs.readFile(diskPath);
          const mime = detectValidImageMime(diskBuf);
          if (mime) {
            const dataUri = `data:${mime};base64,${diskBuf.toString("base64")}`;
            setBounded(mapImageCache, MAX_MAP_IMAGE_CACHE_KEYS, cacheKey, dataUri);
            return { dataUri, cacheFilename, source: "disk" };
          }
        }
      } catch {
        // Disk miss or unreadable; proceed to network fetch
      }
    }

    if (!getMapboxServerToken()) {
      return { dataUri: null, cacheFilename, source: "none" };
    }

    if (Date.now() < mapboxAuthBlockedUntil) {
      return { dataUri: null, cacheFilename, source: "none", authBlocked: true };
    }

    try {
      const url = getMapboxStaticImageUrl(lat, lon, zoom, 1200, 630, true);
      const res = await fetch(url, { signal: AbortSignal.timeout(4500) });
      if (res.status === 401 || res.status === 403) {
        mapboxAuthBlockedUntil = Date.now() + AUTH_BLOCK_TTL_MS;
        return { dataUri: null, cacheFilename, source: "none", authBlocked: true };
      }
      if (!res.ok) {
        setBounded(mapImageCache, MAX_MAP_IMAGE_CACHE_KEYS, cacheKey, null);
        return { dataUri: null, cacheFilename, source: "none" };
      }
      const buf = Buffer.from(await res.arrayBuffer());
      const mime = detectValidImageMime(buf);
      if (!mime) {
        setBounded(mapImageCache, MAX_MAP_IMAGE_CACHE_KEYS, cacheKey, null);
        return { dataUri: null, cacheFilename, source: "none" };
      }

      if (cacheDir) {
        try {
          const diskPath = resolveSafeCacheFilePath(cacheDir, cacheFilename);
          if (diskPath) {
            await fs.mkdir(cacheDir, { recursive: true });
            await fs.writeFile(diskPath, buf);
          }
        } catch {
          // Non-fatal disk cache write failure
        }
      }

      const dataUri = `data:${mime};base64,${buf.toString("base64")}`;
      setBounded(mapImageCache, MAX_MAP_IMAGE_CACHE_KEYS, cacheKey, dataUri);
      return { dataUri, cacheFilename, source: "network" };
    } catch {
      setBounded(mapImageCache, MAX_MAP_IMAGE_CACHE_KEYS, cacheKey, null);
      return { dataUri: null, cacheFilename, source: "none" };
    }
  })();

  inFlightBackdropFetches.set(cacheKey, task);
  try {
    return await task;
  } finally {
    inFlightBackdropFetches.delete(cacheKey);
  }
}

export async function fetchMapboxBackdrop(
  coords: [number, number] | null | undefined,
  skipMapbox = false,
  cacheDir: string | null = null,
): Promise<string | null> {
  const res = await fetchMapboxBackdropWithMeta(coords, { skipMapbox, cacheDir });
  return res.dataUri;
}

function estimateVisualCharLength(raw: string): number {
  const str = String(raw || "").trim();
  if (!str) return 0;
  // Count regional-indicator flag pairs (4 UTF-16 code units) and pictographic emojis as ~2 visual chars
  const withoutFlags = str.replace(
    /(?:[\uD83C][\uDDE6-\uDDFF]){2}/g,
    "@@",
  );
  const withoutEmoji = withoutFlags.replace(
    /\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*/gu,
    "@@",
  );
  return withoutEmoji.length;
}

function clampOgText(raw: string, maxVisualChars: number): string {
  const trimmed = String(raw || "").replace(/\s+/g, " ").trim();
  if (estimateVisualCharLength(trimmed) <= maxVisualChars) return trimmed;
  const tokens = Array.from(trimmed);
  let out = "";
  let count = 0;
  for (const ch of tokens) {
    const step = /\p{Extended_Pictographic}|[\uD83C][\uDDE6-\uDDFF]/u.test(ch)
      ? 1
      : 1;
    if (count + step > maxVisualChars - 1) break;
    out += ch;
    count += step;
  }
  const wordBoundary = out.lastIndexOf(" ");
  if (wordBoundary >= Math.floor(out.length * 0.65)) {
    out = out.slice(0, wordBoundary);
  }
  return `${out.replace(/[\s·|—–-]+$/g, "")}…`;
}

export function formatOgStatValue(raw: string, label?: string): string {
  const trimmed = String(raw || "").trim();
  if (/^\d{4,}$/.test(trimmed) && !/YEAR|SEASON|DATE/i.test(String(label || ""))) {
    return Number(trimmed).toLocaleString("en-US");
  }
  return trimmed;
}

export function buildOgSvgNode(
  title: string,
  desc: string,
  stats?: OgStat[],
  mapImageDataUri?: string | null,
  visualOpts?: OgCardVisualOptions,
): Parameters<typeof satori>[0] {
  const cleanStats = (stats || [])
    .filter(
      (s) => s && String(s.value || "").trim() && String(s.label || "").trim(),
    )
    .slice(0, 4)
    .map((s) => {
      const label = String(s.label || "").trim();
      return {
        value: formatOgStatValue(String(s.value || ""), label),
        label,
      };
    });
  const hasStats = cleanStats.length > 0;
  const statCount = cleanStats.length;

  const accentHex = visualOpts?.accentHex || "#3b82f6";
  const accentLightHex = visualOpts?.accentLightHex || "#60a5fa";
  const eyebrowText = String(visualOpts?.eyebrow || "").trim();

  const rawDesc = String(desc || "").trim();
  const hasLocationPin = rawDesc.startsWith("📍");
  const normalizedDesc = rawDesc
    .replace(/^📍\s*/u, "")
    .replace(/\s*\|\s*/g, " · ");

  const safeTitle = clampOgText(title, 48);
  const safeDesc = clampOgText(normalizedDesc, 68);
  const titleVisLen = estimateVisualCharLength(safeTitle);
  const descVisLen = estimateVisualCharLength(safeDesc);

  const headlineFontSize = hasStats
    ? titleVisLen <= 16
      ? 80
      : titleVisLen <= 22
        ? 68
        : titleVisLen <= 30
          ? 56
          : titleVisLen <= 40
            ? 48
            : 42
    : titleVisLen <= 18
      ? 86
      : titleVisLen <= 28
        ? 70
        : 56;

  const maxStatValLen = cleanStats.reduce(
    (max, s) => Math.max(max, String(s.value || "").length),
    0,
  );
  const statValueFontSize =
    statCount <= 2
      ? maxStatValLen >= 9
        ? 54
        : maxStatValLen >= 7
          ? 62
          : 68
      : statCount === 3
        ? maxStatValLen >= 8
          ? 48
          : maxStatValLen >= 6
            ? 56
            : 62
        : maxStatValLen >= 8
          ? 42
          : maxStatValLen >= 6
            ? 48
            : 56;
  const statLabelFontSize = statCount <= 2 ? 22 : 20;

  return {
    type: "div",
    props: {
      style: {
        display: "flex",
        width: OG_WIDTH,
        height: OG_HEIGHT,
        flexDirection: "column",
        backgroundColor: "#09090b",
        color: "#ffffff",
        fontFamily: "Inter",
        position: "relative",
        overflow: "hidden",
        boxSizing: "border-box",
      },
      children: [
        ...(mapImageDataUri
          ? [
              {
                type: "img",
                props: {
                  src: mapImageDataUri,
                  width: OG_WIDTH,
                  height: OG_HEIGHT,
                  style: {
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: OG_WIDTH,
                    height: OG_HEIGHT,
                    objectFit: "cover",
                    opacity: 0.68,
                  },
                },
              },
              {
                type: "div",
                props: {
                  style: {
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: OG_WIDTH,
                    height: OG_HEIGHT,
                    backgroundImage:
                      "linear-gradient(90deg, rgba(9, 9, 11, 0.94) 0%, rgba(9, 9, 11, 0.70) 52%, rgba(9, 9, 11, 0.42) 100%)",
                  },
                },
              },
              {
                type: "div",
                props: {
                  style: {
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: OG_WIDTH,
                    height: OG_HEIGHT,
                    backgroundImage:
                      "linear-gradient(180deg, rgba(9, 9, 11, 0.72) 0%, rgba(9, 9, 11, 0.22) 45%, rgba(9, 9, 11, 0.92) 100%)",
                  },
                },
              },
            ]
          : [
              {
                type: "div",
                props: {
                  style: {
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: OG_WIDTH,
                    height: OG_HEIGHT,
                    backgroundImage:
                      "radial-gradient(circle at 86% 18%, rgba(59, 130, 246, 0.24) 0%, rgba(9, 9, 11, 0) 54%)",
                  },
                },
              },
              {
                type: "div",
                props: {
                  style: {
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: OG_WIDTH,
                    height: OG_HEIGHT,
                    backgroundImage:
                      "radial-gradient(circle at 12% 88%, rgba(96, 165, 250, 0.12) 0%, rgba(9, 9, 11, 0) 48%)",
                  },
                },
              },
            ]),
        {
          type: "div",
          props: {
            style: {
              position: "absolute",
              top: 0,
              left: 0,
              width: OG_WIDTH,
              height: 5,
              backgroundImage: `linear-gradient(90deg, ${accentHex} 0%, ${accentLightHex} 100%)`,
            },
          },
        },
        {
          type: "div",
          props: {
            style: {
              position: "relative",
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              width: OG_WIDTH,
              height: OG_SAFE_ZONE_MAX_Y,
              padding: `44px ${OG_SAFE_ZONE_PADDING_X}px 0px ${OG_SAFE_ZONE_PADDING_X}px`,
              boxSizing: "border-box",
            },
            children: [
              {
                type: "div",
                props: {
                  style: {
                    display: "flex",
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    width: "100%",
                    boxSizing: "border-box",
                  },
                  children: [
                    {
                      type: "div",
                      props: {
                        style: {
                          display: "flex",
                          alignItems: "center",
                          gap: "14px",
                        },
                        children: [
                          {
                            type: "div",
                            props: {
                              style: {
                                width: 10,
                                height: 26,
                                borderRadius: 3,
                                backgroundColor: accentHex,
                              },
                            },
                          },
                          {
                            type: "div",
                            props: {
                              style: {
                                fontFamily: "Space Grotesk",
                                fontSize: 25,
                                fontWeight: 700,
                                color: "#ffffff",
                                letterSpacing: "0.10em",
                                textTransform: "uppercase",
                              },
                              children: "APEX SKILL RUN",
                            },
                          },
                        ],
                      },
                    },
                    ...(eyebrowText
                      ? [
                          {
                            type: "div",
                            props: {
                              style: {
                                display: "flex",
                                alignItems: "center",
                                gap: "10px",
                                padding: "8px 18px",
                                borderRadius: 999,
                                backgroundColor: "rgba(9, 9, 11, 0.84)",
                                border: "1.5px solid rgba(255, 255, 255, 0.16)",
                                boxSizing: "border-box",
                              },
                              children: [
                                {
                                  type: "div",
                                  props: {
                                    style: {
                                      width: 8,
                                      height: 8,
                                      borderRadius: 999,
                                      backgroundColor: accentHex,
                                    },
                                  },
                                },
                                {
                                  type: "div",
                                  props: {
                                    style: {
                                      fontFamily: "Space Grotesk",
                                      fontSize: 17,
                                      fontWeight: 700,
                                      color: "#ffffff",
                                      letterSpacing: "0.10em",
                                      textTransform: "uppercase",
                                    },
                                    children: eyebrowText,
                                  },
                                },
                              ],
                            },
                          },
                        ]
                      : []),
                  ],
                },
              },
              {
                type: "div",
                props: {
                  style: {
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "center",
                    flex: 1,
                    width: "100%",
                    paddingTop: "10px",
                    paddingBottom: "14px",
                    boxSizing: "border-box",
                  },
                  children: [
                    {
                      type: "div",
                      props: {
                        style: {
                          fontFamily: "Space Grotesk",
                          fontSize: headlineFontSize,
                          fontWeight: 700,
                          lineHeight: 1.04,
                          color: "#ffffff",
                          letterSpacing: "-0.03em",
                          textTransform: "uppercase",
                        },
                        children: safeTitle,
                      },
                    },
                    ...(safeDesc
                      ? [
                          {
                            type: "div",
                            props: {
                              style: {
                                display: "flex",
                                alignItems: "center",
                                gap: "10px",
                                marginTop: "14px",
                              },
                              children: [
                                ...(hasLocationPin
                                  ? [
                                      {
                                        type: "svg",
                                        props: {
                                          width: 22,
                                          height: 22,
                                          viewBox: "0 0 24 24",
                                          fill: "none",
                                          stroke: accentHex,
                                          strokeWidth: 2.6,
                                          strokeLinecap: "round",
                                          strokeLinejoin: "round",
                                          style: {
                                            flexShrink: 0,
                                          },
                                          children: [
                                            {
                                              type: "path",
                                              props: {
                                                d: "M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z",
                                              },
                                            },
                                            {
                                              type: "circle",
                                              props: {
                                                cx: 12,
                                                cy: 10,
                                                r: 3,
                                              },
                                            },
                                          ],
                                        },
                                      },
                                    ]
                                  : []),
                                {
                                  type: "div",
                                  props: {
                                    style: {
                                      fontSize: hasStats
                                        ? descVisLen > 52
                                          ? 23
                                          : 26
                                        : 32,
                                      color: "#e4e4e7",
                                      lineHeight: 1.24,
                                      letterSpacing: "0.03em",
                                      fontWeight: 700,
                                      textTransform: "uppercase",
                                    },
                                    children: safeDesc,
                                  },
                                },
                              ],
                            },
                          },
                        ]
                      : []),
                  ],
                },
              },
              ...(hasStats
                ? [
                    {
                      type: "div",
                      props: {
                        style: {
                          display: "flex",
                          flexDirection: "row",
                          alignItems: "stretch",
                          width: "100%",
                          borderRadius: 18,
                          backgroundColor: "rgba(12, 12, 16, 0.88)",
                          border: "1.5px solid rgba(255, 255, 255, 0.16)",
                          overflow: "hidden",
                          boxSizing: "border-box",
                        },
                        children: cleanStats.map((stat, idx) => ({
                          type: "div",
                          props: {
                            style: {
                              display: "flex",
                              flexDirection: "column",
                              justifyContent: "center",
                              flex: 1,
                              padding:
                                statCount <= 2
                                  ? "20px 30px"
                                  : statCount === 3
                                    ? "18px 26px"
                                    : "18px 24px",
                              borderLeft:
                                idx > 0
                                  ? "1px solid rgba(255, 255, 255, 0.14)"
                                  : "none",
                              boxSizing: "border-box",
                            },
                            children: [
                              {
                                type: "div",
                                props: {
                                  style: {
                                    fontFamily: "JetBrains Mono",
                                    fontSize: statValueFontSize,
                                    fontWeight: 700,
                                    color:
                                      stat.value === "--"
                                        ? "rgba(255, 255, 255, 0.36)"
                                        : "#ffffff",
                                    lineHeight: 1.0,
                                    letterSpacing: "-0.04em",
                                  },
                                  children: stat.value,
                                },
                              },
                              {
                                type: "div",
                                props: {
                                  style: {
                                    fontFamily: "Space Grotesk",
                                    fontSize: statLabelFontSize,
                                    fontWeight: 700,
                                    color: "#ffffff",
                                    textTransform: "uppercase",
                                    letterSpacing: "0.08em",
                                    lineHeight: 1.0,
                                    marginTop: "10px",
                                  },
                                  children: stat.label,
                                },
                              },
                            ],
                          },
                        })),
                      },
                    },
                  ]
                : []),
            ],
          },
        },
        {
          type: "div",
          props: {
            style: {
              position: "absolute",
              left: OG_SAFE_ZONE_PADDING_X,
              right: OG_SAFE_ZONE_PADDING_X,
              bottom: 28,
              width: OG_WIDTH - OG_SAFE_ZONE_PADDING_X * 2,
              display: "flex",
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingTop: "14px",
              borderTop: "1px solid rgba(255, 255, 255, 0.08)",
              boxSizing: "border-box",
            },
            children: [
              {
                type: "div",
                props: {
                  style: {
                    fontFamily: "JetBrains Mono",
                    fontSize: 15,
                    fontWeight: 700,
                    color: "rgba(255, 255, 255, 0.44)",
                    letterSpacing: "0.14em",
                    textTransform: "uppercase",
                  },
                  children: "APEXSKILLRUN.COM",
                },
              },
              ...(mapImageDataUri
                ? [
                    {
                      type: "div",
                      props: {
                        style: {
                          fontSize: 13,
                          fontWeight: 700,
                          color: "rgba(255, 255, 255, 0.38)",
                          letterSpacing: "0.02em",
                        },
                        children: "© Mapbox © OpenStreetMap",
                      },
                    },
                  ]
                : []),
            ],
          },
        },
      ],
    },
  } as unknown as Parameters<typeof satori>[0];
}

export async function fetchTwemojiSvgDataUri(
  codePoint: string,
  options: { cacheDir?: string | null } = {},
): Promise<TwemojiFetchResult> {
  const cp = String(codePoint || "").trim().toLowerCase();
  if (!SAFE_CODEPOINT_REGEX.test(cp)) {
    return { dataUri: "", source: "none" };
  }

  if (emojiCache.has(cp)) {
    const existing = emojiCache.get(cp)!;
    emojiCache.delete(cp);
    emojiCache.set(cp, existing);
    return { dataUri: existing, source: "memory" };
  }

  const inflightKey = `${cp}|${options.cacheDir || ""}`;
  const pending = emojiInflight.get(inflightKey);
  if (pending) return pending;

  const cacheDir = options.cacheDir || null;
  const filename = `${cp}.svg`;

  const fetchTask = (async (): Promise<TwemojiFetchResult> => {
    // 1. Check persistent SVG disk cache first (zero CDN requests on hit)
    if (cacheDir) {
      try {
        const diskPath = resolveSafeCacheFilePath(cacheDir, filename);
        if (diskPath) {
          const diskSvg = await fs.readFile(diskPath, "utf8");
          if (isSafeSvgMarkup(diskSvg)) {
            const uri = `data:image/svg+xml;base64,${Buffer.from(diskSvg, "utf8").toString("base64")}`;
            setBounded(emojiCache, MAX_EMOJI_CACHE_KEYS, cp, uri);
            return { dataUri: uri, source: "disk" };
          }
        }
      } catch {
        // Disk miss or unreadable; proceed to CDN fetch
      }
    }

    try {
      const res = await fetch(
        `https://cdnjs.cloudflare.com/ajax/libs/twemoji/14.0.2/svg/${cp}.svg`,
        { signal: AbortSignal.timeout(2500) },
      );
      if (res.ok) {
        const text = await res.text();
        if (!isSafeSvgMarkup(text)) {
          return { dataUri: "", source: "none" };
        }
        if (cacheDir) {
          try {
            const diskPath = resolveSafeCacheFilePath(cacheDir, filename);
            if (diskPath) {
              await fs.mkdir(cacheDir, { recursive: true });
              await fs.writeFile(diskPath, text, "utf8");
            }
          } catch {
            // Non-fatal disk cache write failure
          }
        }
        const uri = `data:image/svg+xml;base64,${Buffer.from(text, "utf8").toString("base64")}`;
        setBounded(emojiCache, MAX_EMOJI_CACHE_KEYS, cp, uri);
        return { dataUri: uri, source: "network" };
      }
    } catch {
      // ignore missing emoji glyph
    }
    return { dataUri: "", source: "none" };
  })();

  emojiInflight.set(inflightKey, fetchTask);
  try {
    return await fetchTask;
  } finally {
    emojiInflight.delete(inflightKey);
  }
}

export async function renderOgPngBufferWithMeta(
  opts: RenderOgOptions,
): Promise<{
  png: Buffer;
  backdropMeta: BackdropFetchMeta;
  flagMeta: FlagFetchMeta;
  cardMeta: OgCardCacheMeta;
}> {
  const backdropMeta = await fetchMapboxBackdropWithMeta(opts.coords, {
    skipMapbox: Boolean(opts.skipMapbox),
    cacheDir: opts.backdropCacheDir ?? null,
  });

  const backdropKey =
    backdropMeta.dataUri && backdropMeta.cacheFilename
      ? `${backdropMeta.cacheFilename}:${backdropMeta.dataUri.length}`
      : backdropMeta.dataUri
        ? `inline:${backdropMeta.dataUri.length}`
        : "none";
  const visualOpts: OgCardVisualOptions = {
    eyebrow: opts.eyebrow,
    accentHex: opts.accentHex,
    accentLightHex: opts.accentLightHex,
  };
  const cardCacheFilename = getOgCardCacheFilename(
    opts.title,
    opts.desc,
    opts.stats,
    backdropKey,
    visualOpts,
  );
  const flagMeta: FlagFetchMeta = { diskHits: 0, memoryHits: 0, fetched: 0 };

  if (opts.cardCacheDir) {
    try {
      const diskPath = resolveSafeCacheFilePath(opts.cardCacheDir, cardCacheFilename);
      if (diskPath) {
        const diskBuf = await fs.readFile(diskPath);
        if (detectValidImageMime(diskBuf) === "image/png") {
          return {
            png: diskBuf,
            backdropMeta,
            flagMeta,
            cardMeta: { cacheFilename: cardCacheFilename, source: "disk" },
          };
        }
      }
    } catch {
      // Disk miss; proceed to Satori + Resvg render
    }
  }

  const [satoriFn, ResvgClass, interFont, displayFont, monoFont] =
    await Promise.all([
      loadSatori(),
      loadResvg(),
      getInterFontData(),
      getSpaceGroteskFontData(),
      getJetBrainsMonoFontData(),
    ]);

  const svg = await satoriFn(
    buildOgSvgNode(
      opts.title,
      opts.desc,
      opts.stats,
      backdropMeta.dataUri,
      visualOpts,
    ),
    {
      width: 1200,
      height: 630,
      fonts: [
        {
          name: "Inter",
          data: interFont,
          weight: 700,
          style: "normal",
        },
        {
          name: "Space Grotesk",
          data: displayFont,
          weight: 700,
          style: "normal",
        },
        {
          name: "JetBrains Mono",
          data: monoFont,
          weight: 700,
          style: "normal",
        },
      ],
      loadAdditionalAsset: async (code, segment) => {
        if (code !== "emoji") return "";
        const cp = toCodePoint(segment);
        const result = await fetchTwemojiSvgDataUri(cp, {
          cacheDir: opts.flagCacheDir ?? null,
        });
        if (result.source === "disk") flagMeta.diskHits++;
        else if (result.source === "memory") flagMeta.memoryHits++;
        else if (result.source === "network") flagMeta.fetched++;
        return result.dataUri;
      },
    },
  );

  const resvg = new ResvgClass(svg, {
    background: "#09090b",
    fitTo: { mode: "width", value: 1200 },
  });
  const png = resvg.render().asPng();

  if (opts.cardCacheDir) {
    try {
      const diskPath = resolveSafeCacheFilePath(opts.cardCacheDir, cardCacheFilename);
      if (diskPath) {
        await fs.mkdir(opts.cardCacheDir, { recursive: true });
        await fs.writeFile(diskPath, png);
      }
    } catch {
      // Non-fatal disk cache write failure
    }
  }

  return {
    png,
    backdropMeta,
    flagMeta,
    cardMeta: { cacheFilename: cardCacheFilename, source: "rendered" },
  };
}

export async function renderOgPngBuffer(opts: RenderOgOptions): Promise<Buffer> {
  const { png } = await renderOgPngBufferWithMeta(opts);
  return png;
}
