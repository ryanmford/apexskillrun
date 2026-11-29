import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import satori from "satori";
import { Resvg } from "@resvg/resvg-js";
import { getMapboxStaticImageUrl, getMapboxAccessToken } from "./mapbox.ts";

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
}

const MAX_MAP_IMAGE_CACHE_KEYS = 400;
const mapImageCache = new Map<string, string | null>();

const MAX_EMOJI_CACHE_KEYS = 200;
const emojiCache = new Map<string, string>();

const SAFE_CODEPOINT_REGEX = /^[0-9a-f]+(?:-[0-9a-f]+)*$/i;

let cachedInterFontData: Buffer | null = null;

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

function setBounded<T>(map: Map<string, T>, maxKeys: number, key: string, value: T): void {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= maxKeys) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

export async function fetchMapboxBackdrop(
  coords: [number, number] | null | undefined,
  skipMapbox = false,
): Promise<string | null> {
  if (skipMapbox || !coords || coords.length !== 2) return null;
  if (!getMapboxAccessToken()) return null;
  const [lat, lon] = coords;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  const zoom = 13;
  const cacheKey = `${lat.toFixed(4)},${lon.toFixed(4)},${zoom}`;
  if (mapImageCache.has(cacheKey)) {
    const existing = mapImageCache.get(cacheKey) ?? null;
    mapImageCache.delete(cacheKey);
    mapImageCache.set(cacheKey, existing);
    return existing;
  }

  try {
    const url = getMapboxStaticImageUrl(lat, lon, zoom, 1200, 630, true);
    const res = await fetch(url, { signal: AbortSignal.timeout(4500) });
    if (!res.ok) {
      setBounded(mapImageCache, MAX_MAP_IMAGE_CACHE_KEYS, cacheKey, null);
      return null;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    const dataUri = `data:image/png;base64,${buf.toString("base64")}`;
    setBounded(mapImageCache, MAX_MAP_IMAGE_CACHE_KEYS, cacheKey, dataUri);
    return dataUri;
  } catch {
    setBounded(mapImageCache, MAX_MAP_IMAGE_CACHE_KEYS, cacheKey, null);
    return null;
  }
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
                          backgroundColor: "#a855f7",
                        },
                      },
                    },
                    {
                      type: "div",
                      props: {
                        style: {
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
                                        fontSize: isGridStats
                                          ? 62
                                          : isSingleStat
                                            ? 124
                                            : 96,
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
                                        fontSize: isGridStats
                                          ? 20
                                          : isSingleStat
                                            ? 26
                                            : 24,
                                        fontWeight: 700,
                                        color: "#c084fc",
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

export async function renderOgPngBuffer(opts: RenderOgOptions): Promise<Buffer> {
  const [fontData, mapDataUri] = await Promise.all([
    getInterFontData(),
    fetchMapboxBackdrop(opts.coords, Boolean(opts.skipMapbox)),
  ]);

  const svg = await satori(
    buildOgSvgNode(opts.title, opts.desc, opts.stats, mapDataUri),
    {
      width: 1200,
      height: 630,
      fonts: [
        {
          name: "Inter",
          data: fontData,
          weight: 700,
          style: "normal",
        },
      ],
      loadAdditionalAsset: async (code, segment) => {
        if (code !== "emoji") return "";
        const cp = toCodePoint(segment);
        if (!SAFE_CODEPOINT_REGEX.test(cp)) return "";
        if (emojiCache.has(cp)) return emojiCache.get(cp)!;
        try {
          const res = await fetch(
            `https://cdnjs.cloudflare.com/ajax/libs/twemoji/14.0.2/svg/${cp}.svg`,
            { signal: AbortSignal.timeout(2500) },
          );
          if (res.ok) {
            const text = await res.text();
            const uri = `data:image/svg+xml;base64,${Buffer.from(text).toString("base64")}`;
            setBounded(emojiCache, MAX_EMOJI_CACHE_KEYS, cp, uri);
            return uri;
          }
        } catch {
          // ignore missing emoji glyph
        }
        return "";
      },
    },
  );

  const resvg = new Resvg(svg, {
    background: "#09090b",
    fitTo: { mode: "width", value: 1200 },
  });
  return resvg.render().asPng();
}
