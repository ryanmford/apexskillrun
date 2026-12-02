import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import fs from "fs/promises";
import zlib from "zlib";
import crypto from "crypto";
import {
  getPageMeta,
  getServerSnapshot,
  getSnapshotHealth,
} from "./src/meta-injector.ts";
import { OgImageCache, renderOgPngBuffer } from "./src/lib/asr-og.ts";
import {
  injectMetaTags,
  buildWebAppJsonLd,
  buildPersonJsonLd,
  buildChallengeJsonLd,
  buildRobotsTxt,
  buildSitemapXml,
  normalizeOrigin,
} from "./src/lib/asr-seo.ts";
import { CONFIG, createSlug, isPlaceholderPlayer, normalizeName } from "./src/lib/asr-utils.ts";
import {
  buildPlayerDetailPayload,
  buildChallengeDetailPayload,
} from "./src/lib/asr-snapshot.ts";
import {
  getSafeHostFromHeaders,
  isValidSheetGid,
} from "./src/lib/server-utils.ts";
import type { TeamsAggregatedMap } from "./src/types.ts";

function requestQueryToSearchParams(query: express.Request["query"]): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, val] of Object.entries(query || {})) {
    if (typeof val === "string") {
      params.set(key, val);
    } else if (Array.isArray(val) && typeof val[0] === "string") {
      params.set(key, val[0]);
    }
  }
  return params;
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
const detailApiStats = {
  playersHits: 0,
  playersMisses: 0,
  challengesHits: 0,
  challengesMisses: 0,
};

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
  precompressed?: { gzip?: Buffer; brotli?: Buffer },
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

  const acceptEncoding = String(req.headers["accept-encoding"] || "").toLowerCase();
  res.setHeader("Content-Type", contentType);

  if (acceptEncoding.includes("br") && precompressed?.brotli) {
    res.setHeader("Content-Encoding", "br");
    res.status(200).send(precompressed.brotli);
    return;
  }
  if (acceptEncoding.includes("gzip") && precompressed?.gzip) {
    res.setHeader("Content-Encoding", "gzip");
    res.status(200).send(precompressed.gzip);
    return;
  }

  const rawBuf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, "utf-8");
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
      detailApi: { ...detailApiStats },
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

      const variantEtag = wantFull ? bundle.fullEtag : bundle.directoryEtag;
      sendCompressedPayload(
        req,
        res,
        wantFull ? bundle.fullJson : bundle.directoryJson,
        "application/json; charset=utf-8",
        variantEtag,
        "public, max-age=60, stale-while-revalidate=300",
        {
          gzip: wantFull ? bundle.fullGzipBuffer : bundle.directoryGzipBuffer,
          brotli: wantFull
            ? bundle.fullBrotliBuffer
            : bundle.directoryBrotliBuffer,
        },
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
        detailApiStats.playersMisses++;
        return res.status(404).json({ error: "Player not found" });
      }
      detailApiStats.playersHits++;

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
        detailApiStats.challengesMisses++;
        return res.status(404).json({ error: "Challenge not found" });
      }
      detailApiStats.challengesHits++;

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
    if (!isValidSheetGid(gid) || !ALLOWED_SHEET_GIDS.has(gid)) {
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

      let stats: { value: string; label: string }[] | undefined;
      let mapCoords: [number, number] | null = null;

      if (reqPath) {
        const searchParams = new URLSearchParams(reqQuery);
        const meta = await getPageMeta(reqPath, searchParams, false);
        title = meta.title?.toUpperCase() || title;
        desc = meta.description || desc;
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

      const pngBuffer = await renderOgPngBuffer({
        title,
        desc,
        stats,
        coords: mapCoords,
      });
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
    const safeHost = getSafeHostFromHeaders(
      req.headers["x-forwarded-host"],
      req.headers.host,
      "apexskillrun.com",
    );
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

  app.get("/robots.txt", (req, res) => {
    const baseUrl = resolveBaseUrl(req);
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.send(buildRobotsTxt(baseUrl));
  });

  app.get("/home", (req, res) => {
    const qIdx = req.originalUrl.indexOf("?");
    const qs = qIdx >= 0 ? req.originalUrl.slice(qIdx) : "";
    res.redirect(301, `/${qs}`);
  });

  app.get("/sitemap.xml", async (req, res) => {
    try {
      const baseUrl = resolveBaseUrl(req);
      const urls: string[] = [
        `${baseUrl}/`,
        `${baseUrl}/challenges`,
        `${baseUrl}/rankings`,
        `${baseUrl}/hof`,
      ];

      const bundle = await getServerSnapshot().catch(() => null);
      if (bundle?.full) {
        for (const player of [
          ...(bundle.full.data || []),
          ...Object.values(bundle.full.atMet || {}),
        ]) {
          if (!player?.name || isPlaceholderPlayer(player.name)) continue;
          const slug = createSlug(player.name) || normalizeName(player.name);
          if (slug) urls.push(`${baseUrl}/players/${encodeURIComponent(slug)}`);
        }
        for (const skill of bundle.full.masterSkillList || []) {
          const slug = createSlug(skill?.name || "") || normalizeName(skill?.name || "");
          if (slug) urls.push(`${baseUrl}/challenges/${encodeURIComponent(slug)}`);
        }
        for (const setter of bundle.full.settersWithImpact || []) {
          if (!setter?.name || isPlaceholderPlayer(setter.name)) continue;
          const slug = createSlug(setter.name) || normalizeName(setter.name);
          if (slug) urls.push(`${baseUrl}/setters/${encodeURIComponent(slug)}`);
        }
        const agg = bundle.full.teamsAggregated;
        const aggMap = agg && !Array.isArray(agg) ? (agg as TeamsAggregatedMap) : undefined;
        for (const cat of ["gyms", "teams"] as const) {
          for (const entity of aggMap?.[cat]?.allTime || []) {
            const slug = createSlug(entity?.name || "") || normalizeName(entity?.name || "");
            if (slug) urls.push(`${baseUrl}/${cat}/${encodeURIComponent(slug)}`);
          }
        }
      }

      const xml = buildSitemapXml(urls);
      const rawTag = (bundle?.etag || "base").replace(/"/g, "");
      sendCompressedPayload(
        req,
        res,
        xml,
        "application/xml; charset=utf-8",
        `"${rawTag}-sitemap"`,
        "public, max-age=3600, stale-while-revalidate=86400",
      );
    } catch (error) {
      console.error("Sitemap XML Error:", error);
      res.status(500).send("Failed to generate sitemap");
    }
  });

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

        const searchParams = requestQueryToSearchParams(req.query);
        const meta = await getPageMeta(req.path, searchParams, false);
        template = applySsrMeta(template, req, searchParams, meta);

        const statusCode = meta.notFound ? 404 : 200;
        res
          .status(statusCode)
          .set({ "Content-Type": "text/html; charset=utf-8" })
          .end(template);
      } catch (e: unknown) {
        if (e instanceof Error) vite.ssrFixStacktrace(e);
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

        // Serve pre-compressed .br/.gz sidecar files directly when available
        const acceptEncoding = String(
          req.headers["accept-encoding"] || "",
        ).toLowerCase();
        const sidecars: Array<{ suffix: string; encoding: string }> = [];
        if (acceptEncoding.includes("br")) {
          sidecars.push({ suffix: ".br", encoding: "br" });
        }
        if (acceptEncoding.includes("gzip")) {
          sidecars.push({ suffix: ".gz", encoding: "gzip" });
        }
        for (const sidecar of sidecars) {
          const encodedPath = `${resolved}${sidecar.suffix}`;
          if (!encodedPath.startsWith(distPath + path.sep)) continue;
          try {
            const sidecarStat = await fs.stat(encodedPath);
            if (sidecarStat.isFile()) {
              res.setHeader("Vary", "Accept-Encoding");
              res.setHeader("Content-Encoding", sidecar.encoding);
              res.setHeader("Content-Type", mime);
              res.setHeader("Cache-Control", cacheControl);
              return res.sendFile(encodedPath);
            }
          } catch {
            // sidecar not present, fall through
          }
        }

        const stat = await fs.stat(resolved);
        if (!stat.isFile()) return next();
        const fileBuf = await fs.readFile(resolved);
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
        const searchParams = requestQueryToSearchParams(req.query);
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
