import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import fs from "fs/promises";
import zlib from "zlib";
import crypto from "crypto";
import satori from "satori";
import { Resvg } from "@resvg/resvg-js";
import {
  getPageMeta,
  getServerSnapshot,
  getSnapshotHealth,
} from "./src/meta-injector.ts";
import { getMapboxStaticImageUrl } from "./src/lib/mapbox.ts";
import {
  injectMetaTags,
  buildWebAppJsonLd,
  buildPersonJsonLd,
  buildChallengeJsonLd,
  normalizeOrigin,
} from "./src/lib/asr-seo.ts";
import { CONFIG } from "./src/lib/asr-utils.ts";
import {
  buildPlayerDetailPayload,
  buildChallengeDetailPayload,
} from "./src/lib/asr-snapshot.ts";

class OgImageCache {
  private cache = new Map<string, Buffer>();
  private totalBytes = 0;
  private readonly maxKeys = 400;
  private readonly maxBytes = 25 * 1024 * 1024; // 25 MB hard cap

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
    };
  }

  private hash(title: string, desc: string): string {
    return crypto
      .createHash("sha256")
      .update(`${title}||${desc}`)
      .digest("hex");
  }
}

class SlidingWindowRateLimiter {
  private hits = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly maxKeys = 5000;

  constructor(maxRequests: number, windowMs: number) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  allow(ip: string): { allowed: boolean; retryAfterSec: number } {
    const now = Date.now();
    const cutoff = now - this.windowMs;
    const key = ip || "unknown";

    const existing = this.hits.get(key);
    const recent = existing ? existing.filter((t) => t > cutoff) : [];

    if (recent.length >= this.maxRequests) {
      this.hits.set(key, recent);
      const oldest = recent[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      return { allowed: false, retryAfterSec };
    }

    recent.push(now);
    if (this.hits.has(key)) {
      this.hits.delete(key);
    } else if (this.hits.size >= this.maxKeys) {
      const oldestKey = this.hits.keys().next().value;
      if (oldestKey !== undefined) this.hits.delete(oldestKey);
    }
    this.hits.set(key, recent);
    return { allowed: true, retryAfterSec: 0 };
  }
}

const ogCache = new OgImageCache();
const ogRateLimiter = new SlidingWindowRateLimiter(30, 60_000);
const refreshRateLimiter = new SlidingWindowRateLimiter(3, 60_000);
const proxyRateLimiter = new SlidingWindowRateLimiter(60, 60_000);

const SPREADSHEET_ID =
  process.env.ASR_SKILL_SPREADSHEET_ID || CONFIG.SPREADSHEET_ID;
const ALLOWED_SHEET_GIDS = new Set<string>(Object.values(CONFIG.SHEET_GIDS));
const SAFE_SLUG_REGEX = /^[a-z0-9][a-z0-9-]{0,99}$/i;
const DIGITS_ONLY_REGEX = /^\d{1,20}$/;

function constantTimeTokenMatch(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const h1 = crypto.createHash("sha256").update(provided).digest();
  const h2 = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(h1, h2);
}

function getClientIp(req: express.Request): string {
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim()) {
    return xff.split(",")[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || "unknown";
}

function etagMatches(ifNoneMatch: string | undefined, etag: string): boolean {
  if (!ifNoneMatch || !etag) return false;
  const stripWeak = (v: string) => v.trim().replace(/^W\//i, "");
  const target = stripWeak(etag);
  return ifNoneMatch
    .split(",")
    .map(stripWeak)
    .some((candidate) => candidate === "*" || candidate === target);
}

function sendCompressedPayload(
  req: express.Request,
  res: express.Response,
  payload: string | Buffer,
  contentType: string,
  etag: string,
  cacheControl: string,
): void {
  res.setHeader("Vary", "Accept-Encoding");
  res.setHeader("Cache-Control", cacheControl);
  if (etag) {
    res.setHeader("ETag", etag);
    if (etagMatches(req.headers["if-none-match"], etag)) {
      res.status(304).end();
      return;
    }
  }

  const rawBuf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, "utf-8");
  const acceptEncoding = String(req.headers["accept-encoding"] || "").toLowerCase();

  res.setHeader("Content-Type", contentType);
  if (rawBuf.byteLength >= 1024) {
    if (acceptEncoding.includes("br")) {
      const compressed = zlib.brotliCompressSync(rawBuf, {
        params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 },
      });
      res.setHeader("Content-Encoding", "br");
      res.status(200).send(compressed);
      return;
    }
    if (acceptEncoding.includes("gzip")) {
      const compressed = zlib.gzipSync(rawBuf, { level: 6 });
      res.setHeader("Content-Encoding", "gzip");
      res.status(200).send(compressed);
      return;
    }
  }

  res.status(200).send(rawBuf);
}

function extractInlineScriptHashes(html: string): string[] {
  const hashes: string[] = [];
  const scriptRegex = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = scriptRegex.exec(html)) !== null) {
    const attrs = match[1] || "";
    const body = match[2] || "";
    if (/\bsrc\s*=/i.test(attrs)) continue;
    if (/type\s*=\s*["']application\/ld\+json["']/i.test(attrs)) continue;
    if (!body.trim()) continue;
    const digest = crypto.createHash("sha256").update(body, "utf8").digest("base64");
    hashes.push(`'sha256-${digest}'`);
  }
  return hashes;
}

function buildProductionCsp(scriptHashes: string[]): string {
  const scriptSrc = [
    "'self'",
    "'wasm-unsafe-eval'",
    ...scriptHashes,
    "https://www.googletagmanager.com",
  ].join(" ");

  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "worker-src 'self' blob:",
    "child-src 'self' blob:",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://api.mapbox.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https: http:",
    "media-src 'self' blob: https:",
    "connect-src 'self' https://api.mapbox.com https://events.mapbox.com https://*.tiles.mapbox.com https://docs.google.com https://raw.githubusercontent.com https://cdnjs.cloudflare.com https://www.google-analytics.com https://*.google-analytics.com",
    "frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com https://www.instagram.com https://drive.google.com https://player.vimeo.com https://www.tiktok.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}

function toCodePoint(unicodeSurrogates: string) {
  const r: string[] = [];
  let c = 0;
  let p = 0;
  let i = 0;
  while (i < unicodeSurrogates.length) {
    c = unicodeSurrogates.charCodeAt(i++);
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

const MAX_MAP_IMAGE_CACHE_KEYS = 400;
const mapImageCache = new Map<string, string>();

const MAX_EMOJI_CACHE_KEYS = 200;
const emojiCache = new Map<string, string>();

let cachedFontData: Buffer | null = null;
async function getInterFontData(): Promise<Buffer> {
  if (cachedFontData) return cachedFontData;
  cachedFontData = await fs.readFile(
    path.join(
      process.cwd(),
      "node_modules",
      "@fontsource",
      "inter",
      "files",
      "inter-latin-700-normal.woff",
    ),
  );
  return cachedFontData;
}

async function getMapboxStaticImage(
  coords: [number, number] | null,
): Promise<string | null> {
  if (!coords || coords.length !== 2) return null;
  const [lat, lon] = coords;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  const zoom = 13;
  const cacheKey = `${lat.toFixed(5)},${lon.toFixed(5)},${zoom}`;
  if (mapImageCache.has(cacheKey)) {
    const existing = mapImageCache.get(cacheKey)!;
    mapImageCache.delete(cacheKey);
    mapImageCache.set(cacheKey, existing);
    return existing;
  }

  try {
    const url = getMapboxStaticImageUrl(lat, lon, zoom, 1200, 630, true);
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const arrayBuffer = await res.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const dataUri = `data:image/png;base64,${buffer.toString("base64")}`;
    if (mapImageCache.size >= MAX_MAP_IMAGE_CACHE_KEYS) {
      const oldestKey = mapImageCache.keys().next().value;
      if (oldestKey !== undefined) {
        mapImageCache.delete(oldestKey);
      }
    }
    mapImageCache.set(cacheKey, dataUri);
    return dataUri;
  } catch {
    return null;
  }
}

function getOgImageSvg(
  title: string,
  desc: string,
  _type?: string,
  stats?: { value: string; label: string }[],
  mapImageDataUri?: string | null,
) {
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
                      "linear-gradient(to right, rgba(9, 9, 11, 0.82) 0%, rgba(9, 9, 11, 0.45) 45%, rgba(9, 9, 11, 0.18) 100%)",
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
                    color: "rgba(255, 255, 255, 0.42)",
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
                          fontSize: 36,
                          fontWeight: 700,
                          color: "#ffffff",
                          letterSpacing: "0.05em",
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
                                    ? 58
                                    : title.length > 20
                                      ? 64
                                      : 72
                                  : 96,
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
                                display: "flex",
                                alignItems: "center",
                              },
                              children: [
                                {
                                  type: "div",
                                  props: {
                                    style: {
                                      fontSize: hasStats ? 34 : 40,
                                      color: "#f4f4f5",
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
                              gap: isGridStats ? "0px" : "36px",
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
                                  marginBottom: isGridStats && i < 2 ? "32px" : "0px",
                                },
                                children: [
                                  {
                                    type: "div",
                                    props: {
                                      style: {
                                        fontSize: isGridStats
                                          ? 64
                                          : isSingleStat
                                            ? 128
                                            : 100,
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
                                        color: "#e4e4e7",
                                        textTransform: "uppercase",
                                        letterSpacing: "0.06em",
                                        marginTop: isGridStats ? "8px" : "14px",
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
  } as any;
}

const COMPRESSIBLE_EXT_MIME: Record<string, string> = {
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
};

async function startServer() {
  const app = express();
  const isProd = process.env.NODE_ENV === "production";
  const PORT = Number(process.env.PORT) || 3000;

  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  // Preload production template & compute CSP hashes once
  const distPath = path.resolve(process.cwd(), "dist");
  let prodIndexHtml = "";
  let prodCspHeader = "";
  if (isProd) {
    try {
      prodIndexHtml = await fs.readFile(path.join(distPath, "index.html"), "utf-8");
      const hashes = extractInlineScriptHashes(prodIndexHtml);
      prodCspHeader = buildProductionCsp(hashes);
    } catch {
      prodCspHeader = buildProductionCsp([]);
    }
  }

  // Global security & service worker headers
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader(
      "Permissions-Policy",
      "camera=(), microphone=(), geolocation=(self)",
    );

    if (isProd) {
      if (prodCspHeader) {
        res.setHeader("Content-Security-Policy", prodCspHeader);
      }
      if (req.secure || req.headers["x-forwarded-proto"] === "https") {
        res.setHeader(
          "Strict-Transport-Security",
          "max-age=31536000; includeSubDomains",
        );
      }
    }

    if (req.path.endsWith("service-worker.js") || req.path.endsWith("sw.js")) {
      res.setHeader("Service-Worker-Allowed", "/");
      res.setHeader("Cache-Control", "no-store");
    } else if (req.path.endsWith("manifest.json")) {
      res.setHeader("Cache-Control", "no-store");
    }
    next();
  });

  // Health endpoint
  app.get("/api/health", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({
      ok: true,
      uptimeSec: Math.round(process.uptime()),
      snapshot: getSnapshotHealth(),
      ogCache: ogCache.stats(),
    });
  });

  // Open JSON API: Directory Snapshot (default) or Full Snapshot (?full=1)
  app.get("/api/snapshot", async (req, res) => {
    try {
      const wantFull = req.query.full === "1" || req.query.full === "true";
      const wantRefresh =
        req.query.refresh === "1" || req.query.refresh === "true";

      if (wantRefresh) {
        const expectedToken = process.env.ADMIN_REFRESH_TOKEN;
        if (expectedToken) {
          const authHeader = String(req.headers.authorization || "");
          const bearer = authHeader.toLowerCase().startsWith("bearer ")
            ? authHeader.slice(7).trim()
            : "";
          const providedToken =
            String(req.headers["x-admin-token"] || "").trim() || bearer;
          if (!constantTimeTokenMatch(providedToken, expectedToken)) {
            return res.status(403).json({ error: "Forbidden" });
          }
        }
        const rl = refreshRateLimiter.allow(getClientIp(req));
        if (!rl.allowed) {
          res.setHeader("Retry-After", String(rl.retryAfterSec));
          return res.status(429).json({ error: "Rate limit exceeded" });
        }
      }

      const bundle = await getServerSnapshot({ forceRefresh: wantRefresh });
      if (!bundle) {
        return res.status(503).json({ error: "Snapshot temporarily unavailable" });
      }

      const rawTag = bundle.etag.replace(/"/g, "");
      const variantEtag = `"${rawTag}-${wantFull ? "full" : "dir"}"`;
      const payload = JSON.stringify(wantFull ? bundle.full : bundle.directory);
      sendCompressedPayload(
        req,
        res,
        payload,
        "application/json; charset=utf-8",
        variantEtag,
        "public, max-age=60, stale-while-revalidate=300",
      );
    } catch (error) {
      console.error("Snapshot API Error:", error);
      res.status(500).json({ error: "Failed to build snapshot" });
    }
  });

  // Open JSON API: Per-Player Detail
  app.get("/api/players/:slug", async (req, res) => {
    try {
      let slug: string;
      try {
        slug = decodeURIComponent(req.params.slug || "").trim();
      } catch {
        return res.status(400).json({ error: "Malformed player slug" });
      }
      if (!SAFE_SLUG_REGEX.test(slug)) {
        return res.status(400).json({ error: "Invalid player slug" });
      }

      const bundle = await getServerSnapshot();
      if (!bundle) {
        return res.status(503).json({ error: "Snapshot temporarily unavailable" });
      }

      const detail = buildPlayerDetailPayload(bundle.full, slug);
      if (!detail) {
        return res.status(404).json({ error: "Player not found" });
      }

      const rawTag = bundle.etag.replace(/"/g, "");
      const etag = `"${rawTag}-p-${detail.pKey}"`;
      sendCompressedPayload(
        req,
        res,
        JSON.stringify(detail),
        "application/json; charset=utf-8",
        etag,
        "public, max-age=120, stale-while-revalidate=600",
      );
    } catch (error) {
      console.error("Player Detail API Error:", error);
      res.status(500).json({ error: "Failed to load player detail" });
    }
  });

  // Open JSON API: Per-Challenge Detail
  app.get("/api/challenges/:slug", async (req, res) => {
    try {
      let slug: string;
      try {
        slug = decodeURIComponent(req.params.slug || "").trim();
      } catch {
        return res.status(400).json({ error: "Malformed challenge slug" });
      }
      if (!SAFE_SLUG_REGEX.test(slug)) {
        return res.status(400).json({ error: "Invalid challenge slug" });
      }

      const bundle = await getServerSnapshot();
      if (!bundle) {
        return res.status(503).json({ error: "Snapshot temporarily unavailable" });
      }

      const detail = buildChallengeDetailPayload(bundle.full, slug);
      if (!detail) {
        return res.status(404).json({ error: "Challenge not found" });
      }

      const rawTag = bundle.etag.replace(/"/g, "");
      const etag = `"${rawTag}-c-${detail.slug}"`;
      sendCompressedPayload(
        req,
        res,
        JSON.stringify(detail),
        "application/json; charset=utf-8",
        etag,
        "public, max-age=120, stale-while-revalidate=600",
      );
    } catch (error) {
      console.error("Challenge Detail API Error:", error);
      res.status(500).json({ error: "Failed to load challenge detail" });
    }
  });

  // Hardened Google Sheets CSV proxy (strict gid allowlist + rate limit)
  app.get("/api/proxy-sheet", async (req, res) => {
    const rl = proxyRateLimiter.allow(getClientIp(req));
    if (!rl.allowed) {
      res.setHeader("Retry-After", String(rl.retryAfterSec));
      return res.status(429).send("Rate limit exceeded");
    }

    const gid = typeof req.query.gid === "string" ? req.query.gid.trim() : "";
    if (!gid || !ALLOWED_SHEET_GIDS.has(gid)) {
      return res.status(400).send("Invalid gid");
    }

    const rawCb = typeof req.query.cb === "string" ? req.query.cb.trim() : "";
    const safeCb = DIGITS_ONLY_REGEX.test(rawCb) ? rawCb : String(Date.now());

    try {
      const url = `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}/gviz/tq?tqx=out:csv&gid=${encodeURIComponent(gid)}&cb=${safeCb}`;

      let response: Response | undefined;
      let retries = 3;
      while (retries > 0) {
        response = await fetch(url, {
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          },
          signal: AbortSignal.timeout(12000),
        });
        if (response.ok) break;
        retries--;
        if (retries > 0) await new Promise((r) => setTimeout(r, 800));
      }

      if (!response || !response.ok) {
        const status = response ? response.status : "Unknown";
        console.error(`Google Sheets final response: ${status}`);
        throw new Error(`Google Sheets responded with ${status}`);
      }

      const data = await response.text();
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Cache-Control", "public, max-age=60");
      res.send(data);
    } catch (error) {
      console.error("Proxy Fetch Error:", error);
      res.status(500).send("Failed to fetch sheet data");
    }
  });

  // Dynamic OG Images (rate-limited, byte-bounded LRU, snapshot-ETag keyed)
  app.get("/api/og.png", async (req, res) => {
    const rl = ogRateLimiter.allow(getClientIp(req));
    if (!rl.allowed) {
      res.setHeader("Retry-After", String(rl.retryAfterSec));
      return res.status(429).send("Rate limit exceeded");
    }

    try {
      let title =
        (typeof req.query.title === "string" && req.query.title.slice(0, 120)) ||
        "Apex Skill Run";
      let desc =
        (typeof req.query.desc === "string" && req.query.desc.slice(0, 220)) ||
        "Global Parkour Leaderboards and Challenge Directory";

      const reqPath =
        typeof req.query.path === "string" ? req.query.path.slice(0, 200) : "";
      const reqQuery =
        typeof req.query.query === "string" ? req.query.query.slice(0, 200) : "";

      let type: any;
      let stats: { value: string; label: string }[] | undefined;
      let mapCoords: [number, number] | null = null;

      if (reqPath) {
        const searchParams = new URLSearchParams(reqQuery);
        const meta = await getPageMeta(reqPath, searchParams, false);
        title = meta.title?.toUpperCase() || title;
        desc = meta.description || desc;
        type = meta.ogType;
        stats = meta.ogStats?.map((s) => ({
          value: s.value?.toUpperCase(),
          label: s.label?.toUpperCase(),
        }));
        mapCoords = meta.ogMapCoords || null;
      }

      const snapTag = getSnapshotHealth().etag || "v3";
      const cacheDescKey = `${snapTag}||${desc}||${JSON.stringify(stats || null)}||${JSON.stringify(mapCoords)}`;
      const cachedBuffer = ogCache.get(title, cacheDescKey);
      if (cachedBuffer) {
        res.setHeader("Content-Type", "image/png");
        res.setHeader("Cache-Control", "public, max-age=86400");
        return res.send(cachedBuffer);
      }

      const [fontData, mapImageDataUri] = await Promise.all([
        getInterFontData(),
        mapCoords ? getMapboxStaticImage(mapCoords) : Promise.resolve(null),
      ]);

      const svg = await satori(
        getOgImageSvg(title, desc, type, stats, mapImageDataUri),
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
            if (code === "emoji") {
              const cp = toCodePoint(segment);
              if (emojiCache.has(cp)) {
                return emojiCache.get(cp)!;
              }
              const url = `https://cdnjs.cloudflare.com/ajax/libs/twemoji/14.0.2/svg/${cp}.svg`;
              try {
                const emojiRes = await fetch(url, {
                  signal: AbortSignal.timeout(3000),
                });
                if (emojiRes.ok) {
                  const text = await emojiRes.text();
                  const dataUri = `data:image/svg+xml;base64,${Buffer.from(text).toString("base64")}`;
                  if (emojiCache.size >= MAX_EMOJI_CACHE_KEYS) {
                    const oldestKey = emojiCache.keys().next().value;
                    if (oldestKey !== undefined) {
                      emojiCache.delete(oldestKey);
                    }
                  }
                  emojiCache.set(cp, dataUri);
                  return dataUri;
                }
              } catch {
                // ignore
              }
            }
            return "";
          },
        },
      );

      const resvg = new Resvg(svg, {
        background: "#09090b",
        fitTo: { mode: "width", value: 1200 },
      });

      const pngBuffer = resvg.render().asPng();
      ogCache.set(title, cacheDescKey, pngBuffer);

      res.setHeader("Content-Type", "image/png");
      res.setHeader("Cache-Control", "public, max-age=86400");
      res.send(pngBuffer);
    } catch (error) {
      console.error("OG Image Error:", error);
      res.status(500).send("Failed to generate OG image");
    }
  });

  const STATIC_ASSET_REGEX =
    /\.(png|jpe?g|gif|webp|avif|svg|ico|css|js|mjs|map|woff2?|ttf|eot|mp4|webm|mov|m4v|mp3|wav|pdf|txt|xml|json|webmanifest)$/i;

  const resolveBaseUrl = (req: express.Request): string => {
    if (process.env.SITE_ORIGIN) {
      return normalizeOrigin(process.env.SITE_ORIGIN);
    }
    const rawHost = String(
      req.headers["x-forwarded-host"] || req.headers.host || "apexskillrun.com",
    )
      .split(",")[0]
      .trim();
    const safeHost = /^[a-z0-9.-]+(:\d{1,5})?$/i.test(rawHost)
      ? rawHost
      : "apexskillrun.com";
    if (safeHost.startsWith("localhost") || safeHost.startsWith("127.0.0.1")) {
      return `http://${safeHost}`;
    }
    return `https://${safeHost}`;
  };

  const buildRouteJsonLd = (
    reqPath: string,
    baseUrl: string,
    meta: Awaited<ReturnType<typeof getPageMeta>>,
  ) => {
    const parts = reqPath.replace(/^\//, "").split("/").filter(Boolean);
    if ((parts[0] === "players" || parts[0] === "setters") && parts[1]) {
      let slug = parts[1];
      try {
        slug = decodeURIComponent(parts[1]);
      } catch {
        // keep raw
      }
      return buildPersonJsonLd(baseUrl, {
        name: meta.title,
        slug,
        role: parts[0] === "setters" ? "setter" : "player",
        description: meta.description,
      });
    }
    if ((parts[0] === "challenges" || parts[0] === "map") && parts[1]) {
      let slug = parts[1];
      try {
        slug = decodeURIComponent(parts[1]);
      } catch {
        // keep raw
      }
      return buildChallengeJsonLd(baseUrl, {
        name: meta.title,
        slug,
        parsedCoords: meta.ogMapCoords || null,
        notes: meta.description,
      });
    }
    const health = getSnapshotHealth();
    return buildWebAppJsonLd(baseUrl, {
      totalAthletes: health.players,
      totalSkills: health.challenges,
    });
  };

  const applySsrMeta = (
    html: string,
    req: express.Request,
    searchParams: URLSearchParams,
    meta: Awaited<ReturnType<typeof getPageMeta>>,
  ): string => {
    const baseUrl = resolveBaseUrl(req);
    const canonicalUrl = `${baseUrl}${req.path === "/" ? "/" : req.path}`;
    const ogImageUrl = `${baseUrl}/api/og.png?path=${encodeURIComponent(req.path)}&query=${encodeURIComponent(searchParams.toString())}`;
    const ogType =
      meta.ogType === "player" || meta.ogType === "setter"
        ? "profile"
        : "website";

    return injectMetaTags(html, {
      title: meta.title,
      description: meta.description,
      canonicalUrl,
      ogImageUrl,
      ogType,
      noIndex: Boolean(meta.notFound),
      jsonLd: meta.notFound ? null : buildRouteJsonLd(req.path, baseUrl, meta),
    });
  };

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "custom",
    });
    app.use(vite.middlewares);

    app.get("*", async (req, res, next) => {
      if (STATIC_ASSET_REGEX.test(req.path)) {
        return res.status(404).end();
      }
      try {
        const url = req.originalUrl;
        let template = await fs.readFile(
          path.join(process.cwd(), "index.html"),
          "utf-8",
        );
        template = await vite.transformIndexHtml(url, template);

        const searchParams = new URLSearchParams(req.query as any);
        const meta = await getPageMeta(req.path, searchParams, false);
        template = applySsrMeta(template, req, searchParams, meta);

        const statusCode = meta.notFound ? 404 : 200;
        res
          .status(statusCode)
          .set({ "Content-Type": "text/html; charset=utf-8" })
          .end(template);
      } catch (e: any) {
        vite.ssrFixStacktrace(e);
        next(e);
      }
    });
  } else {
    // Compressed static file middleware for compressible assets with strict path confinement
    app.use(async (req, res, next) => {
      if (req.method !== "GET" && req.method !== "HEAD") return next();
      const ext = path.extname(req.path).toLowerCase();
      const mime = COMPRESSIBLE_EXT_MIME[ext];
      if (!mime) return next();

      let decodedRel: string;
      try {
        decodedRel = decodeURIComponent(req.path).replace(/^\/+/, "");
      } catch {
        return res.status(400).end();
      }
      if (!decodedRel || decodedRel.includes("\0")) return next();

      const resolved = path.resolve(distPath, decodedRel);
      if (resolved !== distPath && !resolved.startsWith(distPath + path.sep)) {
        return res.status(403).end();
      }

      try {
        const stat = await fs.stat(resolved);
        if (!stat.isFile()) return next();
        const fileBuf = await fs.readFile(resolved);
        const isImmutableAsset = req.path.startsWith("/assets/");
        const isNoStore =
          req.path.endsWith("sw.js") ||
          req.path.endsWith("service-worker.js") ||
          req.path.endsWith("manifest.json");
        const cacheControl = isNoStore
          ? "no-store"
          : isImmutableAsset
            ? "public, max-age=31536000, immutable"
            : "public, max-age=300";
        const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
        sendCompressedPayload(req, res, fileBuf, mime, etag, cacheControl);
      } catch {
        next();
      }
    });

    app.use(
      express.static(distPath, {
        index: false,
        maxAge: "1d",
        setHeaders(res, filePath) {
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          }
        },
      }),
    );

    app.get("*", async (req, res, next) => {
      if (STATIC_ASSET_REGEX.test(req.path)) {
        return res.status(404).end();
      }
      try {
        const templateBase =
          prodIndexHtml ||
          (await fs.readFile(path.join(distPath, "index.html"), "utf-8"));
        const searchParams = new URLSearchParams(req.query as any);
        const meta = await getPageMeta(req.path, searchParams, false);
        const html = applySsrMeta(templateBase, req, searchParams, meta);

        const statusCode = meta.notFound ? 404 : 200;
        res
          .status(statusCode)
          .set({
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
          })
          .end(html);
      } catch (e) {
        next(e);
      }
    });
  }

  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
    // Warm snapshot cache in the background without blocking startup
    getServerSnapshot().catch(() => {});
  });

  const gracefulShutdown = (signal: string) => {
    console.log(`[server] Received ${signal}, shutting down cleanly...`);
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 8000).unref();
  };

  process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
  process.on("SIGINT", () => gracefulShutdown("SIGINT"));
}

startServer();
