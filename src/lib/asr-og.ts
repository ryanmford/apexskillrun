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

export interface RenderOgOptions {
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
const OG_CARD_TEMPLATE_VERSION = "v2-sg-jbm-blue";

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
): string {
  const hash = crypto
    .createHash("sha256")
    .update(
      JSON.stringify([
        OG_CARD_TEMPLATE_VERSION,
        title,
        desc,
        stats || [],
        backdropKey || "none",
      ]),
    )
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

export function buildOgSvgNode(
  title: string,
  desc: string,
  stats?: OgStat[],
  mapImageDataUri?: string | null,
): Parameters<typeof satori>[0] {
  const hasStats = Boolean(stats && stats.length > 0);
  const statCount = stats ? stats.length : 0;
  const isSingleStat = statCount === 1;
  const isGridStats = statCount > 2;

  return {
    type: "div",
    props: {
      style: {
        display: "flex",
        height: "100%",
        width: "100%",
        flexDirection: "column",
        backgroundColor: "#09090b",
        color: "#ffffff",
        fontFamily: "Inter",
        padding: "60px 80px",
        position: "relative",
        overflow: "hidden",
      },
      children: [
        ...(mapImageDataUri
          ? [
              {
                type: "img",
                props: {
                  src: mapImageDataUri,
                  width: 1200,
                  height: 630,
                  style: {
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: 1200,
                    height: 630,
                    objectFit: "cover",
                    opacity: 0.55,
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
                    width: 1200,
                    height: 630,
                    backgroundImage:
                      "linear-gradient(to right, rgba(9, 9, 11, 0.84) 0%, rgba(9, 9, 11, 0.46) 45%, rgba(9, 9, 11, 0.2) 100%)",
                  },
                },
              },
              {
                type: "div",
                props: {
                  style: {
                    position: "absolute",
                    right: 22,
                    bottom: 14,
                    fontSize: 15,
                    fontWeight: 700,
                    color: "rgba(255, 255, 255, 0.45)",
                    letterSpacing: "0.01em",
                  },
                  children: "© Mapbox © OpenStreetMap",
                },
              },
            ]
          : []),
        {
          type: "div",
          props: {
            style: {
              position: "relative",
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              height: "100%",
              width: "100%",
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
                          width: 16,
                          height: 16,
                          borderRadius: 9999,
                          backgroundColor: "#3b82f6",
                        },
                      },
                    },
                    {
                      type: "div",
                      props: {
                        style: {
                          fontFamily: "Space Grotesk",
                          fontSize: 34,
                          fontWeight: 700,
                          color: "#ffffff",
                          letterSpacing: "0.06em",
                          textTransform: "uppercase",
                        },
                        children: "APEX SKILL RUN",
                      },
                    },
                  ],
                },
              },
              {
                type: "div",
                props: {
                  style: {
                    display: "flex",
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "flex-end",
                    width: "100%",
                  },
                  children: [
                    {
                      type: "div",
                      props: {
                        style: {
                          display: "flex",
                          flexDirection: "column",
                          maxWidth: hasStats
                            ? isSingleStat
                              ? "830px"
                              : "660px"
                            : "1040px",
                        },
                        children: [
                          {
                            type: "div",
                            props: {
                              style: {
                                fontFamily: "Space Grotesk",
                                fontSize: hasStats
                                  ? title.length > 26
                                    ? 56
                                    : title.length > 20
                                      ? 64
                                      : 72
                                  : 92,
                                fontWeight: 700,
                                marginBottom: "22px",
                                lineHeight: 1.08,
                                color: "#ffffff",
                                letterSpacing: "-0.04em",
                                textTransform: "uppercase",
                              },
                              children: title,
                            },
                          },
                          {
                            type: "div",
                            props: {
                              style: {
                                fontSize: hasStats ? 32 : 38,
                                color: "#e4e4e7",
                                lineHeight: 1.25,
                                letterSpacing: "-0.02em",
                                fontWeight: 700,
                              },
                              children: desc,
                            },
                          },
                        ],
                      },
                    },
                    hasStats && stats
                      ? {
                          type: "div",
                          props: {
                            style: {
                              display: "flex",
                              flexDirection: isGridStats ? "row" : "column",
                              flexWrap: isGridStats ? "wrap" : "nowrap",
                              alignItems: "flex-end",
                              justifyContent: "flex-end",
                              gap: isGridStats ? "0px" : "34px",
                              width: isGridStats ? "400px" : "auto",
                            },
                            children: stats.map((stat, i) => ({
                              type: "div",
                              props: {
                                style: {
                                  display: "flex",
                                  flexDirection: "column",
                                  alignItems: isGridStats ? "flex-start" : "flex-end",
                                  textAlign: isGridStats ? "left" : "right",
                                  width: isGridStats ? "50%" : "auto",
                                  marginBottom: isGridStats && i < 2 ? "28px" : "0px",
                                },
                                children: [
                                  {
                                    type: "div",
                                    props: {
                                      style: {
                                        fontFamily: "JetBrains Mono",
                                        fontSize: isGridStats
                                          ? 58
                                          : isSingleStat
                                            ? 116
                                            : 90,
                                        fontWeight: 700,
                                        color: "#ffffff",
                                        lineHeight: 0.95,
                                        letterSpacing: "-0.05em",
                                      },
                                      children: stat.value,
                                    },
                                  },
                                  {
                                    type: "div",
                                    props: {
                                      style: {
                                        fontFamily: "Space Grotesk",
                                        fontSize: isGridStats
                                          ? 20
                                          : isSingleStat
                                            ? 26
                                            : 24,
                                        fontWeight: 700,
                                        color: "#60a5fa",
                                        textTransform: "uppercase",
                                        letterSpacing: "0.06em",
                                        marginTop: isGridStats ? "8px" : "12px",
                                      },
                                      children: stat.label,
                                    },
                                  },
                                ],
                              },
                            })),
                          },
                        }
                      : null,
                  ].filter(Boolean),
                },
              },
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
  const cardCacheFilename = getOgCardCacheFilename(
    opts.title,
    opts.desc,
    opts.stats,
    backdropKey,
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
    buildOgSvgNode(opts.title, opts.desc, opts.stats, backdropMeta.dataUri),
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
