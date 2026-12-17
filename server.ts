import express from "express";
import path from "path";
import fs from "fs/promises";
import zlib from "zlib";
import crypto from "crypto";
import {
  getPageMeta,
  getServerSnapshot,
  getSnapshotHealth,
  isKnownAppRoute,
} from "./src/meta-injector.ts";
import {
  OG_IMAGE_CACHE_BUST,
  OgImageCache,
  renderOgPngBuffer,
} from "./src/lib/asr-og.ts";
import {
  injectMetaTags,
  injectHomeHeroPreload,
  buildWebAppJsonLd,
  buildPersonJsonLd,
  buildChallengeJsonLd,
  buildRobotsTxt,
  buildSitemapXml,
  normalizeOrigin,
} from "./src/lib/asr-seo.ts";
import {
  CONFIG,
  createSlug,
  fixCountryEntity,
  isPlaceholderPlayer,
  normalizeName,
  sanitizeFeltLvl,
} from "./src/lib/asr-utils.ts";
import { validateSheetCsvPayload } from "./src/lib/asr-data.ts";
import {
  buildPlayerDetailPayload,
  buildChallengeDetailPayload,
} from "./src/lib/asr-snapshot.ts";
import {
  buildCspPolicy,
  extractInlineScriptHashes,
  isPrivateOrLoopbackHost,
  isValidSheetGid,
  resolveTrustedRequestOrigin,
  shouldIncludeFrameAncestorsForHost,
} from "./src/lib/server-utils.ts";
import {
  createSubmissionId,
  extractCoordsFromMapsUrl,
  extractGoogleDriveFileId,
  isAllowedGoogleMapsUrl,
  isAllowedSocialRedirectUrl,
  isValidSubmissionDate,
  normalizeLocationFields,
  parseAndFormatCoordinates,
  sanitizeSheetCell,
  validateAndNormalizeVideoUrl,
} from "./src/lib/submission-utils.ts";
import {
  finalizeGoogleDriveUpload,
  getConfiguredUploadPublicOrigin,
  getDirectUploadCapabilities,
  initiateDirectVideoUpload,
  renameGoogleDriveUploadedFile,
} from "./src/lib/direct-upload.ts";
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
const adminRefreshRateLimiter = new SlidingWindowRateLimiter(25, 60_000);
const proxyRateLimiter = new SlidingWindowRateLimiter(60, 60_000);
// Jam/gym Wi-Fi friendly burst (30 per IP / 10 min) + per-player throttle (6 / 10 min)
const submitIpRateLimiter = new SlidingWindowRateLimiter(30, 10 * 60_000);
const submitActorRateLimiter = new SlidingWindowRateLimiter(6, 10 * 60_000);
const uploadInitRateLimiter = new SlidingWindowRateLimiter(15, 10 * 60_000);
const uploadInvalidRelayIpLimiter = new SlidingWindowRateLimiter(40, 10 * 60_000);
const uploadChunkRateLimiter = new SlidingWindowRateLimiter(360, 10 * 60_000);
const uploadCompleteRateLimiter = new SlidingWindowRateLimiter(45, 10 * 60_000);
const mapResolveRateLimiter = new SlidingWindowRateLimiter(25, 60_000);
const videoExpandRateLimiter = new SlidingWindowRateLimiter(25, 60_000);

const DEFAULT_UPSTREAM_SUBMIT_ORIGIN = "https://apexskillrun.onrender.com";
const UPSTREAM_PRIMARY_SITE_ORIGIN = "https://apexskillrun.com";
const CHUNK_RELAY_SEED = String(
  process.env.APPS_SCRIPT_SECRET ||
    process.env.R2_SECRET_ACCESS_KEY ||
    process.env.GDRIVE_CLIENT_SECRET ||
    "",
).trim();
const CHUNK_RELAY_SECRET = CHUNK_RELAY_SEED
  ? crypto.createHmac("sha256", CHUNK_RELAY_SEED).update("asr-chunk-relay-v1").digest()
  : crypto.randomBytes(32);
const CHUNK_RELAY_TTL_MS = 60 * 60_000;
const UPSTREAM_CAPABILITIES_TTL_MS = 5 * 60_000;

interface UpstreamCapabilitiesSnapshot {
  origin: string;
  fetchedAt: number;
  data: {
    webhookConfigured: boolean;
    directUpload: boolean;
    provider: "r2" | "gdrive" | null;
    publicOrigin: string | null;
    maxBytes: number;
    maxMb: number;
  };
}

let upstreamCapabilitiesCache: UpstreamCapabilitiesSnapshot | null = null;
let upstreamCapabilitiesInFlight: Promise<UpstreamCapabilitiesSnapshot["data"] | null> | null =
  null;

async function parseUpstreamRelayPayload(
  upstreamResp: Response,
  fallbackError: string,
): Promise<Record<string, unknown>> {
  const text = await upstreamResp.text().catch(() => "");
  if (text.trim()) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const record = parsed as Record<string, unknown>;
        if (!upstreamResp.ok && typeof record.error !== "string") {
          return { ...record, ok: false, error: fallbackError };
        }
        return record;
      }
    } catch {
      // Non-JSON upstream HTML error page (e.g. cold-starting gateway 502/503)
    }
  }
  return upstreamResp.ok ? { ok: true } : { ok: false, error: fallbackError };
}

function resolveUpstreamSubmitOrigin(req?: express.Request): string | null {
  if (
    process.env.DISABLE_UPSTREAM_SUBMIT_RELAY === "1" ||
    Boolean(process.env.RENDER) ||
    Boolean(process.env.VITEST)
  ) {
    return null;
  }
  const candidate = normalizeOrigin(
    String(process.env.UPSTREAM_SUBMIT_ORIGIN || DEFAULT_UPSTREAM_SUBMIT_ORIGIN).trim(),
  );
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:") return null;
    if (isPrivateOrLoopbackHost(parsed.hostname)) return null;
    const upstreamHost = parsed.host.toLowerCase();

    if (req) {
      const reqOrigin = resolveTrustedRequestOrigin({
        forwardedHost: req.headers["x-forwarded-host"],
        host: req.headers.host,
        envOrigin: process.env.SITE_ORIGIN || null,
        fallbackOrigin: UPSTREAM_PRIMARY_SITE_ORIGIN,
      });
      if (new URL(reqOrigin).host.toLowerCase() === upstreamHost) return null;
    }

    const appUrlOrigin = normalizeOrigin(String(process.env.APP_URL || "").trim());
    if (appUrlOrigin && new URL(appUrlOrigin).host.toLowerCase() === upstreamHost) {
      return null;
    }

    return parsed.origin;
  } catch {
    return null;
  }
}

function isValidGoogleDriveUploadSessionUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") return false;
    if (parsed.hostname.toLowerCase() !== "www.googleapis.com") return false;
    if (!parsed.pathname.startsWith("/upload/drive/v3/files")) return false;
    return Boolean(parsed.searchParams.get("upload_id"));
  } catch {
    return false;
  }
}

function signChunkRelayToken(uploadUrl: string): string {
  const payloadB64 = Buffer.from(
    JSON.stringify({ u: uploadUrl, exp: Date.now() + CHUNK_RELAY_TTL_MS }),
    "utf-8",
  ).toString("base64url");
  const sigB64 = crypto
    .createHmac("sha256", CHUNK_RELAY_SECRET)
    .update(payloadB64)
    .digest("base64url");
  return `${payloadB64}.${sigB64}`;
}

function verifyChunkRelayToken(token: string): string | null {
  const trimmed = token.trim();
  const dotIdx = trimmed.indexOf(".");
  if (dotIdx <= 0 || dotIdx >= trimmed.length - 1) return null;
  const payloadB64 = trimmed.slice(0, dotIdx);
  const providedSig = trimmed.slice(dotIdx + 1);
  const expectedSig = crypto
    .createHmac("sha256", CHUNK_RELAY_SECRET)
    .update(payloadB64)
    .digest("base64url");
  if (!constantTimeTokenMatch(providedSig, expectedSig)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf-8")) as {
      u?: unknown;
      exp?: unknown;
    };
    if (typeof decoded.u !== "string" || typeof decoded.exp !== "number") return null;
    if (Date.now() > decoded.exp) return null;
    if (!isValidGoogleDriveUploadSessionUrl(decoded.u)) return null;
    return decoded.u;
  } catch {
    return null;
  }
}

async function getUpstreamSubmitCapabilities(
  upstreamOrigin: string,
): Promise<UpstreamCapabilitiesSnapshot["data"] | null> {
  if (
    upstreamCapabilitiesCache &&
    upstreamCapabilitiesCache.origin === upstreamOrigin &&
    Date.now() - upstreamCapabilitiesCache.fetchedAt < UPSTREAM_CAPABILITIES_TTL_MS
  ) {
    return upstreamCapabilitiesCache.data;
  }
  if (upstreamCapabilitiesInFlight) {
    return upstreamCapabilitiesInFlight;
  }

  const run = (async (): Promise<UpstreamCapabilitiesSnapshot["data"] | null> => {
    try {
      const resp = await fetch(`${upstreamOrigin}/api/submit/capabilities`, {
        method: "GET",
        headers: { Origin: UPSTREAM_PRIMARY_SITE_ORIGIN },
        signal: AbortSignal.timeout(60_000),
      });
      if (!resp.ok) return upstreamCapabilitiesCache?.data ?? null;
      const json = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
      if (!json || typeof json.directUpload !== "boolean") {
        return upstreamCapabilitiesCache?.data ?? null;
      }
      const fallbackCaps = getDirectUploadCapabilities();
      const data: UpstreamCapabilitiesSnapshot["data"] = {
        webhookConfigured: Boolean(json.webhookConfigured),
        directUpload: json.directUpload,
        provider:
          json.provider === "gdrive" || json.provider === "r2" ? json.provider : null,
        publicOrigin: typeof json.publicOrigin === "string" ? json.publicOrigin : null,
        maxBytes: typeof json.maxBytes === "number" ? json.maxBytes : fallbackCaps.maxBytes,
        maxMb: typeof json.maxMb === "number" ? json.maxMb : fallbackCaps.maxMb,
      };
      upstreamCapabilitiesCache = {
        origin: upstreamOrigin,
        fetchedAt: Date.now(),
        data,
      };
      return data;
    } catch {
      return upstreamCapabilitiesCache?.data ?? null;
    } finally {
      upstreamCapabilitiesInFlight = null;
    }
  })();

  upstreamCapabilitiesInFlight = run;
  return run;
}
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
  // Rely on Express's trust-proxy-resolved req.ip instead of raw spoofable X-Forwarded-For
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

function buildProductionCsp(
  scriptHashes: string[],
  includeFrameAncestors: boolean,
): string {
  return buildCspPolicy({
    scriptHashes,
    uploadPublicOrigin: getConfiguredUploadPublicOrigin(),
    includeFrameAncestors,
  });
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

  // Lazy, non-blocking production template & CSP hash loader so app.listen binds immediately
  const distPath = path.resolve(process.cwd(), "dist");
  let prodIndexHtml = "";
  let prodPreviewCspHeader = isProd ? buildProductionCsp([], false) : "";
  let prodFrameLockedCspHeader = isProd ? buildProductionCsp([], true) : "";
  const resolveRequestProductionCsp = (req: express.Request): string =>
    shouldIncludeFrameAncestorsForHost(
      req.headers["host"],
      req.headers["x-forwarded-host"],
    )
      ? prodFrameLockedCspHeader
      : prodPreviewCspHeader;
  let prodIndexLoadPromise: Promise<string | null> | null = null;

  const ensureProductionIndexHtml = async (): Promise<string | null> => {
    if (prodIndexHtml) return prodIndexHtml;
    if (prodIndexLoadPromise) return prodIndexLoadPromise;
    const p = fs
      .readFile(path.join(distPath, "index.html"), "utf-8")
      .then((html) => {
        prodIndexHtml = html;
        const hashes = extractInlineScriptHashes(html);
        prodPreviewCspHeader = buildProductionCsp(hashes, false);
        prodFrameLockedCspHeader = buildProductionCsp(hashes, true);
        return html;
      })
      .catch(() => null)
      .finally(() => {
        prodIndexLoadPromise = null;
      });
    prodIndexLoadPromise = p;
    return p;
  };

  if (isProd) {
    void ensureProductionIndexHtml();
  }

  // Global security & service worker headers
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader(
      "Permissions-Policy",
      "camera=(), microphone=(), geolocation=(self), payment=(), usb=()",
    );

    if (isProd) {
      const cspHeader = resolveRequestProductionCsp(req);
      if (cspHeader) {
        res.setHeader("Content-Security-Policy", cspHeader);
      }
      const forwardedProto = String(req.headers["x-forwarded-proto"] || "")
        .split(",")[0]
        .trim()
        .toLowerCase();
      if (req.secure || forwardedProto === "https") {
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
        let isAdminAuthed = false;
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
          isAdminAuthed = true;
        }
        const limiter = isAdminAuthed ? adminRefreshRateLimiter : refreshRateLimiter;
        const rl = limiter.allow(getClientIp(req));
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

  // Short-TTL per-GID response cache + in-flight request coalescing for Google Sheets CSV proxy
  const sheetProxyCache = new Map<string, { csv: string; expiresAt: number }>();
  const sheetProxyInflight = new Map<string, Promise<string>>();
  const SHEET_PROXY_TTL_MS = 20_000;

  // Hardened Google Sheets CSV proxy (strict gid allowlist + rate limit + 20s coalesced cache)
  app.get("/api/proxy-sheet", async (req, res) => {
    const gid = typeof req.query.gid === "string" ? req.query.gid.trim() : "";
    if (!isValidSheetGid(gid) || !ALLOWED_SHEET_GIDS.has(gid)) {
      return res.status(400).send("Invalid gid");
    }

    const now = Date.now();
    const cached = sheetProxyCache.get(gid);
    if (cached && cached.expiresAt > now) {
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Cache-Control", "public, max-age=60");
      return res.send(cached.csv);
    }

    const rl = proxyRateLimiter.allow(getClientIp(req));
    if (!rl.allowed) {
      res.setHeader("Retry-After", String(rl.retryAfterSec));
      return res.status(429).send("Rate limit exceeded");
    }

    const rawCb = typeof req.query.cb === "string" ? req.query.cb.trim() : "";
    const safeCb = DIGITS_ONLY_REGEX.test(rawCb) ? rawCb : String(now);

    try {
      let pending = sheetProxyInflight.get(gid);
      if (!pending) {
        pending = (async () => {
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

          const csvText = await response.text();
          const check = validateSheetCsvPayload(csvText, `gid=${gid}`);
          if (!check.valid) {
            throw new Error(check.reason || `Invalid CSV payload for gid=${gid}`);
          }
          sheetProxyCache.set(gid, {
            csv: csvText,
            expiresAt: Date.now() + SHEET_PROXY_TTL_MS,
          });
          return csvText;
        })().finally(() => {
          sheetProxyInflight.delete(gid);
        });
        sheetProxyInflight.set(gid, pending);
      }

      const data = await pending;
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Cache-Control", "public, max-age=60");
      res.send(data);
    } catch (error) {
      console.error("Proxy Fetch Error:", error);
      res.status(500).send("Failed to fetch sheet data");
    }
  });

  // ---------------------------------------------------------------------------
  // In-App Submission Relay, Direct Video Upload & Google Maps Link Resolver
  // ---------------------------------------------------------------------------
  const submitJsonParser = express.json({ limit: "32kb" });
  const uploadChunkRawParser = express.raw({ type: () => true, limit: "12mb" });

  // Strict origin allowlist so static apexskillrun.com can call our API relay cleanly
  const allowedCorsOrigins = new Set<string>([
    "https://apexskillrun.com",
    "https://www.apexskillrun.com",
  ]);
  const envSiteOrigin = normalizeOrigin(process.env.SITE_ORIGIN || "");
  if (envSiteOrigin) allowedCorsOrigins.add(envSiteOrigin);
  for (const rawOrig of String(process.env.CORS_ALLOWED_ORIGINS || "").split(",")) {
    const clean = normalizeOrigin(rawOrig.trim());
    if (clean) allowedCorsOrigins.add(clean);
  }

  const applySubmitCors: express.RequestHandler = (req, res, next) => {
    const reqOrigin = typeof req.headers.origin === "string" ? req.headers.origin.trim() : "";
    if (reqOrigin) {
      const isDevLocal =
        !isProd && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(reqOrigin);
      if (isDevLocal || allowedCorsOrigins.has(reqOrigin)) {
        res.setHeader("Access-Control-Allow-Origin", reqOrigin);
        res.setHeader("Vary", "Origin");
        res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS");
        res.setHeader(
          "Access-Control-Allow-Headers",
          "Content-Type, Content-Range, X-Upload-Relay-Token",
        );
        res.setHeader("Access-Control-Expose-Headers", "Range");
        res.setHeader("Access-Control-Max-Age", "600");
      }
    }
    if (req.method === "OPTIONS") {
      return res.status(204).end();
    }
    next();
  };

  app.use("/api/submit", applySubmitCors);
  app.use("/api/resolve-map-link", applySubmitCors);

  // Reports whether direct camera-roll video upload is configured on this server (or via upstream relay)
  app.get("/api/submit/capabilities", async (req, res) => {
    const localWebhook = Boolean(String(process.env.APPS_SCRIPT_WEBHOOK_URL || "").trim());
    const localCaps = getDirectUploadCapabilities();
    if (localCaps.directUpload && localWebhook) {
      res.setHeader("Cache-Control", "public, max-age=120");
      return res.json({
        ok: true,
        webhookConfigured: localWebhook,
        ...localCaps,
      });
    }

    const upstreamOrigin = resolveUpstreamSubmitOrigin(req);
    const upstreamCaps = upstreamOrigin
      ? await getUpstreamSubmitCapabilities(upstreamOrigin)
      : null;

    res.setHeader("Cache-Control", "public, max-age=60");
    return res.json({
      ok: true,
      webhookConfigured: localWebhook || Boolean(upstreamCaps?.webhookConfigured),
      directUpload: localCaps.directUpload || Boolean(upstreamCaps?.directUpload),
      provider: localCaps.provider || upstreamCaps?.provider || null,
      publicOrigin: localCaps.publicOrigin || upstreamCaps?.publicOrigin || null,
      maxBytes: localCaps.directUpload
        ? localCaps.maxBytes
        : (upstreamCaps?.maxBytes ?? localCaps.maxBytes),
      maxMb: localCaps.directUpload ? localCaps.maxMb : (upstreamCaps?.maxMb ?? localCaps.maxMb),
    });
  });

  // Pre-submit canonicalizer for mobile Instagram /share/ links so PREVIEW works
  app.post("/api/submit/expand-video", submitJsonParser, async (req, res) => {
    const rl = videoExpandRateLimiter.allow(getClientIp(req));
    if (!rl.allowed) {
      res.setHeader("Retry-After", String(rl.retryAfterSec));
      return res.status(429).json({ ok: false, error: "Too many preview checks. Wait a moment." });
    }
    const rawUrl = typeof req.body?.url === "string" ? req.body.url.trim() : "";
    if (!rawUrl || rawUrl.length > 1000) {
      return res.status(400).json({ ok: false, error: "Provide a video link to preview." });
    }
    const check = validateAndNormalizeVideoUrl(rawUrl, undefined, getConfiguredUploadPublicOrigin());
    if (check.ok === false) {
      return res.status(400).json({ ok: false, error: check.error });
    }
    const expandedUrl = check.needsCanonicalExpand
      ? await tryCanonicalizeSocialVideoUrl(check.normalizedUrl)
      : check.normalizedUrl;
    return res.json({ ok: true, normalizedUrl: expandedUrl });
  });

  const isAllowedUploadOrigin = (candidate: string): boolean => {
    const clean = normalizeOrigin(candidate);
    if (!clean) return false;
    if (allowedCorsOrigins.has(clean)) return true;
    return !isProd && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(clean);
  };

  const deriveUploadRequestOrigin = (req: express.Request): string | undefined => {
    const directOrigin = typeof req.headers.origin === "string" ? req.headers.origin.trim() : "";
    if (directOrigin && isAllowedUploadOrigin(directOrigin)) {
      return normalizeOrigin(directOrigin) || undefined;
    }
    const referer = typeof req.headers.referer === "string" ? req.headers.referer.trim() : "";
    if (referer) {
      try {
        const parsed = new URL(referer);
        if (isAllowedUploadOrigin(parsed.origin)) {
          return parsed.origin;
        }
      } catch {
        // ignore malformed referer
      }
    }
    return resolveTrustedRequestOrigin({
      forwardedHost: req.headers["x-forwarded-host"],
      host: req.headers.host,
      envOrigin: process.env.SITE_ORIGIN,
      fallbackOrigin: "https://apexskillrun.com",
    });
  };

  // Direct camera-roll video upload session init (Cloudflare R2 presigned PUT or Google Drive resumable)
  app.post("/api/submit/upload-init", submitJsonParser, async (req, res) => {
    const rl = uploadInitRateLimiter.allow(getClientIp(req));
    if (!rl.allowed) {
      res.setHeader("Retry-After", String(rl.retryAfterSec));
      return res.status(429).json({
        ok: false,
        error: "Too many video uploads from this connection. Wait a few minutes.",
      });
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const contentType = typeof body.contentType === "string" ? body.contentType : "";
    const fileName = typeof body.fileName === "string" ? body.fileName.slice(0, 140) : "";
    const sizeBytes = Number(body.sizeBytes);
    const challenge = typeof body.challenge === "string" ? body.challenge : "";
    const player = typeof body.player === "string" ? body.player : "";

    if (getDirectUploadCapabilities().directUpload) {
      const reqOrigin = deriveUploadRequestOrigin(req);
      const result = await initiateDirectVideoUpload({
        contentType,
        fileName,
        sizeBytes,
        challenge,
        player,
        requestOrigin: reqOrigin,
      });
      if (result.ok === false) {
        return res.status(result.status).json({ ok: false, error: result.error });
      }
      if (
        result.provider === "gdrive" &&
        isValidGoogleDriveUploadSessionUrl(result.uploadUrl)
      ) {
        return res.json({
          ...result,
          chunkRelayUrl: "/api/submit/upload-chunk",
          chunkRelayToken: signChunkRelayToken(result.uploadUrl),
          preferDirectFirst: true,
        });
      }
      return res.json(result);
    }

    const upstreamOrigin = resolveUpstreamSubmitOrigin(req);
    if (!upstreamOrigin) {
      return res.status(503).json({
        ok: false,
        error: "Direct video upload is not available right now. Paste a video link instead.",
      });
    }

    try {
      const upstreamResp = await fetch(`${upstreamOrigin}/api/submit/upload-init`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: UPSTREAM_PRIMARY_SITE_ORIGIN,
        },
        body: JSON.stringify({ contentType, fileName, sizeBytes, challenge, player }),
        signal: AbortSignal.timeout(60_000),
      });
      const upstreamJson = (await upstreamResp.json().catch(() => ({}))) as Record<
        string,
        unknown
      >;
      if (
        !upstreamResp.ok ||
        upstreamJson.ok !== true ||
        typeof upstreamJson.uploadUrl !== "string"
      ) {
        return res.status(upstreamResp.ok ? 502 : upstreamResp.status).json({
          ok: false,
          error:
            typeof upstreamJson.error === "string"
              ? upstreamJson.error
              : "Could not start upload right now. Paste a video link instead.",
        });
      }

      if (
        upstreamJson.provider === "gdrive" &&
        isValidGoogleDriveUploadSessionUrl(upstreamJson.uploadUrl)
      ) {
        return res.json({
          ...upstreamJson,
          chunkRelayUrl: "/api/submit/upload-chunk",
          chunkRelayToken: signChunkRelayToken(upstreamJson.uploadUrl),
        });
      }

      return res.json(upstreamJson);
    } catch {
      return res.status(504).json({
        ok: false,
        error: "Upload server is waking up. Please try picking your clip again in a moment.",
      });
    }
  });

  // HMAC-verified Google Drive resumable chunk relay (bypasses browser Origin/CORS blocks)
  app.put("/api/submit/upload-chunk", uploadChunkRawParser, async (req, res) => {
    const relayToken =
      typeof req.headers["x-upload-relay-token"] === "string"
        ? req.headers["x-upload-relay-token"].trim()
        : "";
    const targetDriveUrl = relayToken ? verifyChunkRelayToken(relayToken) : null;
    if (!targetDriveUrl) {
      const badRl = uploadInvalidRelayIpLimiter.allow(getClientIp(req));
      if (!badRl.allowed) {
        res.setHeader("Retry-After", String(badRl.retryAfterSec));
        return res.status(429).json({ ok: false, error: "Too many invalid upload attempts." });
      }
      return res.status(403).json({ ok: false, error: "Invalid or expired upload session." });
    }

    const sessionKey = crypto
      .createHash("sha256")
      .update(targetDriveUrl)
      .digest("hex")
      .slice(0, 24);
    const rl = uploadChunkRateLimiter.allow(sessionKey);
    if (!rl.allowed) {
      res.setHeader("Retry-After", String(rl.retryAfterSec));
      return res.status(429).json({ ok: false, error: "Too many upload chunks. Wait a moment." });
    }

    const contentRange =
      typeof req.headers["content-range"] === "string" ? req.headers["content-range"].trim() : "";
    if (!/^bytes (?:\d+-\d+|\*)\/\d+$/i.test(contentRange)) {
      return res.status(400).json({ ok: false, error: "Invalid Content-Range header." });
    }

    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const contentType =
      typeof req.headers["content-type"] === "string" ? req.headers["content-type"].trim() : "";

    const forwardHeaders: Record<string, string> = {
      Origin: UPSTREAM_PRIMARY_SITE_ORIGIN,
      "Content-Range": contentRange,
      "Content-Length": String(rawBody.length),
    };
    if (contentType && rawBody.length > 0) {
      forwardHeaders["Content-Type"] = contentType;
    }

    try {
      const upstreamResp = await fetch(targetDriveUrl, {
        method: "PUT",
        headers: forwardHeaders,
        body: rawBody.length > 0 ? new Uint8Array(rawBody) : undefined,
        signal: AbortSignal.timeout(50_000),
      });
      const rangeHeader = upstreamResp.headers.get("range");
      if (rangeHeader) {
        res.setHeader("Range", rangeHeader);
      }
      const respContentType = upstreamResp.headers.get("content-type");
      if (respContentType) {
        res.setHeader("Content-Type", respContentType);
      }
      const text = await upstreamResp.text();
      return res.status(upstreamResp.status).send(text);
    } catch {
      return res.status(502).json({ ok: false, error: "Chunk relay interrupted." });
    }
  });

  // Finalize Google Drive resumable upload (sets anyone-with-link viewer permission)
  app.post("/api/submit/upload-complete", submitJsonParser, async (req, res) => {
    const rl = uploadCompleteRateLimiter.allow(getClientIp(req));
    if (!rl.allowed) {
      res.setHeader("Retry-After", String(rl.retryAfterSec));
      return res.status(429).json({ ok: false, error: "Rate limit exceeded." });
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const fileId = typeof body.fileId === "string" ? body.fileId : "";
    const uploadToken = typeof body.uploadToken === "string" ? body.uploadToken : "";

    if (getDirectUploadCapabilities().provider === "gdrive") {
      const result = await finalizeGoogleDriveUpload({ fileId, uploadToken });
      if (result.ok === false) {
        return res.status(result.status).json({ ok: false, error: result.error });
      }
      return res.json(result);
    }

    const upstreamOrigin = resolveUpstreamSubmitOrigin(req);
    if (!upstreamOrigin) {
      return res.status(503).json({ ok: false, error: "Google Drive upload is not configured." });
    }

    try {
      const upstreamResp = await fetch(`${upstreamOrigin}/api/submit/upload-complete`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: UPSTREAM_PRIMARY_SITE_ORIGIN,
        },
        body: JSON.stringify({ fileId, uploadToken }),
        signal: AbortSignal.timeout(45_000),
      });
      const upstreamJson = await parseUpstreamRelayPayload(
        upstreamResp,
        "Upload server is waking up. Tap Retry below in a moment.",
      );
      return res.status(upstreamResp.status).json(upstreamJson);
    } catch {
      return res.status(502).json({
        ok: false,
        error: "Connection hiccup while finishing upload. Tap Retry below.",
      });
    }
  });

  const isAllowedAppsScriptUrl = (raw: string): boolean => {
    try {
      const u = new URL(raw.trim());
      if (u.protocol !== "https:") return false;
      const host = u.hostname.toLowerCase();
      return host === "script.google.com" || host === "script.googleusercontent.com";
    } catch {
      return false;
    }
  };

  const verifyYouTubeReachable = async (
    youtubeId: string,
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!/^[a-zA-Z0-9_-]{11}$/.test(youtubeId)) {
      return { ok: false, error: "Invalid YouTube video ID." };
    }
    try {
      const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(
        `https://www.youtube.com/watch?v=${youtubeId}`,
      )}&format=json`;
      const resp = await fetch(oembedUrl, {
        method: "GET",
        signal: AbortSignal.timeout(4500),
      });
      if (resp.status === 401 || resp.status === 403 || resp.status === 404) {
        return {
          ok: false,
          error:
            "This YouTube video is private, deleted, or unavailable. Set it to Public or Unlisted and try again.",
        };
      }
      return { ok: true };
    } catch {
      // Fail open on transient YouTube timeout so valid submissions aren't blocked
      return { ok: true };
    }
  };

  // Best-effort SSRF-safe canonicalization for mobile Instagram /share/ links
  const tryCanonicalizeSocialVideoUrl = async (rawUrl: string): Promise<string> => {
    if (!isAllowedSocialRedirectUrl(rawUrl)) return rawUrl;
    let current = rawUrl;
    try {
      for (let hop = 0; hop < 3; hop++) {
        if (!isAllowedSocialRedirectUrl(current)) break;
        const resp = await fetch(current, {
          method: "GET",
          redirect: "manual",
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          },
          signal: AbortSignal.timeout(3500),
        });
        const loc = resp.headers.get("location");
        if (!loc) break;
        const nextUrl = new URL(loc, current).toString();
        const rechecked = validateAndNormalizeVideoUrl(nextUrl);
        if (rechecked.ok && !rechecked.needsCanonicalExpand) {
          return rechecked.normalizedUrl;
        }
        current = nextUrl;
      }
    } catch {
      // Fail open: keep the valid mobile share URL
    }
    return rawUrl;
  };

  const forwardToAppsScript = async (
    payload: Record<string, unknown>,
  ): Promise<
    | { ok: true; data: Record<string, unknown> }
    | { ok: false; status: number; code?: string; error: string }
  > => {
    const webhookUrl = String(process.env.APPS_SCRIPT_WEBHOOK_URL || "").trim();
    if (!webhookUrl) {
      return {
        ok: false,
        status: 503,
        code: "WEBHOOK_NOT_CONFIGURED",
        error:
          "In-app submissions are temporarily paused. Copy your clip details and post directly in Apex Skool.",
      };
    }
    if (!isAllowedAppsScriptUrl(webhookUrl)) {
      console.error("Invalid APPS_SCRIPT_WEBHOOK_URL host configured.");
      return {
        ok: false,
        status: 500,
        error: "Submission service is temporarily unavailable. Please try again shortly.",
      };
    }

    const secret = String(process.env.APPS_SCRIPT_SECRET || "").trim();
    try {
      const resp = await fetch(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ ...payload, secret }),
        redirect: "follow",
        signal: AbortSignal.timeout(22000),
      });
      const text = await resp.text();
      let parsed: Record<string, unknown> | null = null;
      try {
        const rawParsed = JSON.parse(text);
        if (rawParsed && typeof rawParsed === "object" && !Array.isArray(rawParsed)) {
          parsed = rawParsed as Record<string, unknown>;
        }
      } catch {
        parsed = null;
      }
      if (!parsed) {
        // Apps Script frequently returns HTTP 200 HTML pages on auth/quota/deployment faults
        console.error("Apps Script returned non-JSON response:", resp.status, text.slice(0, 240));
        return {
          ok: false,
          status: 502,
          error: "Couldn't save right now. Try again in a moment or share it in Apex Skool.",
        };
      }
      if (!resp.ok || parsed.status !== "ok") {
        const msg =
          typeof parsed.message === "string" && parsed.message.trim()
            ? parsed.message.trim().slice(0, 180)
            : "Could not save your submission right now. Try again shortly.";
        return { ok: false, status: resp.ok && parsed.status === "error" ? 400 : 502, error: msg };
      }
      return { ok: true, data: parsed };
    } catch (err) {
      console.error("Apps Script Relay Error:", err);
      return {
        ok: false,
        status: 504,
        error: "Timed out while saving your submission. Try again or share it in Apex Skool.",
      };
    }
  };

  // Unshorten strictly allowlisted Google Maps links (maps.app.goo.gl -> lat, lng)
  app.post("/api/resolve-map-link", submitJsonParser, async (req, res) => {
    const rl = mapResolveRateLimiter.allow(getClientIp(req));
    if (!rl.allowed) {
      res.setHeader("Retry-After", String(rl.retryAfterSec));
      return res.status(429).json({ ok: false, error: "Too many map link checks. Wait a moment." });
    }

    const rawUrl = typeof req.body?.url === "string" ? req.body.url.trim() : "";
    if (!rawUrl || rawUrl.length > 1000) {
      return res.status(400).json({ ok: false, error: "Paste a Google Maps link or coordinates." });
    }

    const immediate = extractCoordsFromMapsUrl(rawUrl);
    if (immediate) {
      return res.json({ ok: true, ...immediate });
    }

    if (!isAllowedGoogleMapsUrl(rawUrl)) {
      return res.status(400).json({
        ok: false,
        error: "Only Google Maps links (maps.app.goo.gl or google.com/maps) are supported.",
      });
    }

    try {
      let currentUrl = rawUrl;
      for (let hop = 0; hop < 4; hop++) {
        if (!isAllowedGoogleMapsUrl(currentUrl)) {
          return res.status(400).json({ ok: false, error: "Redirect left Google Maps." });
        }
        const resp = await fetch(currentUrl, {
          method: "GET",
          redirect: "manual",
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          },
          signal: AbortSignal.timeout(6000),
        });
        const loc = resp.headers.get("location");
        if (!loc) break;
        const resolvedNext = new URL(loc, currentUrl).toString();
        const found = extractCoordsFromMapsUrl(resolvedNext);
        if (found) {
          return res.json({ ok: true, ...found });
        }
        currentUrl = resolvedNext;
      }
      return res.status(422).json({
        ok: false,
        error: "Could not read exact coordinates from that Maps link. Drop a pin or use GPS instead.",
      });
    } catch {
      return res.status(502).json({
        ok: false,
        error: "Could not expand that Google Maps link right now. Paste coordinates or tap Use GPS.",
      });
    }
  });

  // Player Send submission -> LIVE FEED (pending ⏳ in Col E)
  app.post("/api/submit/send", submitJsonParser, async (req, res) => {
    const clientIp = getClientIp(req);
    const ipRl = submitIpRateLimiter.allow(clientIp);
    if (!ipRl.allowed) {
      res.setHeader("Retry-After", String(ipRl.retryAfterSec));
      return res.status(429).json({
        ok: false,
        error: "Too many submissions from this connection. Please wait a few minutes.",
      });
    }

    const body = (req.body || {}) as Record<string, unknown>;

    // Silent honeypot trap for bots
    if (typeof body.website === "string" && body.website.trim().length > 0) {
      return res.json({ ok: true, sendId: createSubmissionId("send") });
    }

    const rawChallenge = sanitizeSheetCell(body.challenge, 100).toUpperCase();
    const rawPlayer = sanitizeSheetCell(body.player, 80);
    const actorRl = submitActorRateLimiter.allow(`${clientIp}:${normalizeName(rawPlayer) || "anon"}`);
    if (!actorRl.allowed) {
      res.setHeader("Retry-After", String(actorRl.retryAfterSec));
      return res.status(429).json({
        ok: false,
        error: "Too many submissions for this player in a short time. Wait a few minutes.",
      });
    }

    const division = String(body.division || "").trim().toUpperCase() === "F" ? "F" : "M";
    const date = typeof body.date === "string" ? body.date.trim() : "";
    const rawVideoUrl = typeof body.videoUrl === "string" ? body.videoUrl.trim() : "";
    const optionalStartSec =
      typeof body.startSeconds === "number" && Number.isFinite(body.startSeconds)
        ? Math.max(0, Math.floor(body.startSeconds))
        : undefined;

    if (!rawChallenge || rawChallenge.length < 2) {
      return res.status(400).json({ ok: false, error: "Select a Challenge." });
    }
    if (!rawPlayer || rawPlayer.length < 2) {
      return res.status(400).json({ ok: false, error: "Enter the Player name." });
    }
    if (!isValidSubmissionDate(date)) {
      return res.status(400).json({ ok: false, error: "Enter a valid send date (YYYY-MM-DD)." });
    }

    const videoCheck = validateAndNormalizeVideoUrl(
      rawVideoUrl,
      optionalStartSec,
      getConfiguredUploadPublicOrigin(),
    );
    if (videoCheck.ok === false) {
      return res.status(400).json({ ok: false, error: videoCheck.error });
    }

    const finalVideoUrl = videoCheck.needsCanonicalExpand
      ? await tryCanonicalizeSocialVideoUrl(videoCheck.normalizedUrl)
      : videoCheck.normalizedUrl;

    if (videoCheck.platform === "youtube" && videoCheck.youtubeId) {
      const ytReachable = await verifyYouTubeReachable(videoCheck.youtubeId);
      if (!ytReachable.ok) {
        return res.status(400).json({ ok: false, error: ytReachable.error });
      }
    }

    // Check against live snapshot for exact already-verified duplicate clip
    const bundle = await getServerSnapshot().catch(() => null);
    if (bundle?.full) {
      const pKey = normalizeName(rawPlayer);
      const existingHistory = bundle.full.skillRunsHistory?.[rawChallenge] || [];
      const exactDup = existingHistory.some(
        (r) =>
          r.pKey === pKey &&
          String(r.videoUrl || "").trim().toLowerCase() ===
            finalVideoUrl.toLowerCase(),
      );
      if (exactDup) {
        return res.status(409).json({
          ok: false,
          error: "This exact video is already verified on the live board for this player and challenge.",
        });
      }
    }

    const rawSendId =
      typeof body.sendId === "string" && /^SND-[A-Z0-9]{4,12}$/.test(body.sendId.trim().toUpperCase())
        ? body.sendId.trim().toUpperCase()
        : createSubmissionId("send");

    const countryRaw = sanitizeSheetCell(body.country, 60);
    const geo = countryRaw ? fixCountryEntity(countryRaw, "") : null;
    const resolvedCountry = geo && geo.name !== "Unknown" ? geo.name : countryRaw;
    const resolvedFlag = geo && geo.flag !== "🏳️" ? geo.flag : "";

    const validFeltLvl = sanitizeFeltLvl(body.feltLvl);

    if (!String(process.env.APPS_SCRIPT_WEBHOOK_URL || "").trim()) {
      const upstreamOrigin = resolveUpstreamSubmitOrigin(req);
      if (upstreamOrigin) {
        try {
          const upstreamResp = await fetch(`${upstreamOrigin}/api/submit/send`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Origin: UPSTREAM_PRIMARY_SITE_ORIGIN,
            },
            body: JSON.stringify({
              ...body,
              sendId: rawSendId,
              videoUrl: finalVideoUrl,
            }),
            signal: AbortSignal.timeout(55_000),
          });
          const upstreamJson = await parseUpstreamRelayPayload(
            upstreamResp,
            "Submission server is waking up. Tap Submit again in a few seconds.",
          );
          return res.status(upstreamResp.status).json(upstreamJson);
        } catch {
          return res.status(504).json({
            ok: false,
            error: "Timed out while saving your submission. Try again or share it in Apex Skool.",
          });
        }
      }
    }

    const relay = await forwardToAppsScript({
      submissionType: "send",
      sendId: rawSendId,
      date,
      challenge: rawChallenge,
      player: rawPlayer,
      division,
      event: sanitizeSheetCell(body.event, 40),
      videoUrl: finalVideoUrl,
      filmer: sanitizeSheetCell(body.filmer, 80),
      camera: sanitizeSheetCell(body.camera, 60),
      shoes: sanitizeSheetCell(body.shoes, 60),
      country: resolvedCountry,
      flag: resolvedFlag,
      feltLvl: validFeltLvl !== null ? String(validFeltLvl) : "",
    });

    if (relay.ok === false) {
      return res.status(relay.status).json({
        ok: false,
        code: relay.code,
        error: relay.error,
      });
    }

    const uploadToken = typeof body.uploadToken === "string" ? body.uploadToken.trim() : "";
    const driveFileId = extractGoogleDriveFileId(finalVideoUrl);
    if (driveFileId && uploadToken) {
      await Promise.race([
        renameGoogleDriveUploadedFile({
          fileId: driveFileId,
          uploadToken,
          challenge: rawChallenge,
          player: rawPlayer,
        }).catch(() => false),
        new Promise((resolve) => setTimeout(resolve, 800)),
      ]);
    }

    return res.json({
      ok: true,
      sendId: rawSendId,
      challenge: rawChallenge,
      player: rawPlayer,
      division,
      date,
      normalizedUrl: finalVideoUrl,
    });
  });

  // Setter New Challenge + Inaugural 1st Send submission
  app.post("/api/submit/challenge", submitJsonParser, async (req, res) => {
    const clientIp = getClientIp(req);
    const ipRl = submitIpRateLimiter.allow(clientIp);
    if (!ipRl.allowed) {
      res.setHeader("Retry-After", String(ipRl.retryAfterSec));
      return res.status(429).json({
        ok: false,
        error: "Too many submissions from this connection. Please wait a few minutes.",
      });
    }

    const body = (req.body || {}) as Record<string, unknown>;

    if (typeof body.website === "string" && body.website.trim().length > 0) {
      return res.json({ ok: true, sendId: createSubmissionId("challenge") });
    }

    const rawCity = sanitizeSheetCell(body.city, 60);
    const rawState = sanitizeSheetCell(body.state, 60);
    const rawCountryInput = sanitizeSheetCell(body.country, 60);
    const normLoc = normalizeLocationFields({
      city: rawCity,
      state: rawState,
      country: rawCountryInput,
    });
    const city = normLoc.city;
    const state = normLoc.state;
    const countryInput = normLoc.country;
    const coords = parseAndFormatCoordinates(
      typeof body.coordinates === "string" ? body.coordinates : "",
    );
    const description = sanitizeSheetCell(body.description, 260);
    const type = sanitizeSheetCell(body.type, 40) || "Street";
    const textures = sanitizeSheetCell(body.textures, 160);
    const leadSetters = sanitizeSheetCell(body.leadSetters, 120);
    const assistantSetters = sanitizeSheetCell(body.assistantSetters, 120);
    const firstSender = sanitizeSheetCell(body.firstSender, 80) || leadSetters.split(",")[0]?.trim() || "";
    const actorRl = submitActorRateLimiter.allow(`${clientIp}:${normalizeName(firstSender) || "anon"}`);
    if (!actorRl.allowed) {
      res.setHeader("Retry-After", String(actorRl.retryAfterSec));
      return res.status(429).json({
        ok: false,
        error: "Too many submissions in a short time. Please wait a few minutes.",
      });
    }

    const division = String(body.division || "").trim().toUpperCase() === "F" ? "F" : "M";
    const date = typeof body.date === "string" ? body.date.trim() : "";
    const rawVideoUrl = typeof body.videoUrl === "string" ? body.videoUrl.trim() : "";
    const optionalStartSec =
      typeof body.startSeconds === "number" && Number.isFinite(body.startSeconds)
        ? Math.max(0, Math.floor(body.startSeconds))
        : undefined;
    const rawLvl = Number(body.proposedLvl);
    const proposedLvl =
      Number.isFinite(rawLvl) && rawLvl >= 1 && rawLvl <= 100 ? Math.round(rawLvl) : 0;

    if (!city || city.length < 2) {
      return res.status(400).json({ ok: false, error: "Enter the Challenge city." });
    }
    if (!countryInput || countryInput.length < 2) {
      return res.status(400).json({ ok: false, error: "Enter the Challenge country." });
    }
    if (!coords) {
      return res.status(400).json({
        ok: false,
        error: "Drop a pin, tap Use GPS, or paste a Google Maps link.",
      });
    }
    if (!description || description.length < 6) {
      return res.status(400).json({
        ok: false,
        error: "Describe the movement sequence and start/finish landmarks.",
      });
    }
    if (!leadSetters) {
      return res.status(400).json({ ok: false, error: "Enter at least one Lead Setter." });
    }
    if (!isValidSubmissionDate(date)) {
      return res.status(400).json({ ok: false, error: "Enter a valid date (YYYY-MM-DD)." });
    }

    const videoCheck = validateAndNormalizeVideoUrl(
      rawVideoUrl,
      optionalStartSec,
      getConfiguredUploadPublicOrigin(),
    );
    if (videoCheck.ok === false) {
      return res.status(400).json({ ok: false, error: videoCheck.error });
    }

    const finalVideoUrl = videoCheck.needsCanonicalExpand
      ? await tryCanonicalizeSocialVideoUrl(videoCheck.normalizedUrl)
      : videoCheck.normalizedUrl;

    if (videoCheck.platform === "youtube" && videoCheck.youtubeId) {
      const ytReachable = await verifyYouTubeReachable(videoCheck.youtubeId);
      if (!ytReachable.ok) {
        return res.status(400).json({ ok: false, error: ytReachable.error });
      }
    }

    const geo = fixCountryEntity(countryInput, "");
    const resolvedCountry =
      geo.name !== "Unknown"
        ? normalizeLocationFields({ country: geo.name }).country
        : countryInput;
    const resolvedFlag = geo.flag !== "🏳️" ? geo.flag : "";

    const fallbackChallengeName = `${city.toUpperCase()} (PENDING)`;

    const rawSendId =
      typeof body.sendId === "string" && /^CHL-[A-Z0-9]{4,12}$/.test(body.sendId.trim().toUpperCase())
        ? body.sendId.trim().toUpperCase()
        : createSubmissionId("challenge");

    if (!String(process.env.APPS_SCRIPT_WEBHOOK_URL || "").trim()) {
      const upstreamOrigin = resolveUpstreamSubmitOrigin(req);
      if (upstreamOrigin) {
        try {
          const upstreamResp = await fetch(`${upstreamOrigin}/api/submit/challenge`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Origin: UPSTREAM_PRIMARY_SITE_ORIGIN,
            },
            body: JSON.stringify({
              ...body,
              sendId: rawSendId,
              videoUrl: finalVideoUrl,
            }),
            signal: AbortSignal.timeout(55_000),
          });
          const upstreamJson = await parseUpstreamRelayPayload(
            upstreamResp,
            "Submission server is waking up. Tap Submit again in a few seconds.",
          );
          return res.status(upstreamResp.status).json(upstreamJson);
        } catch {
          return res.status(504).json({
            ok: false,
            error: "Timed out while saving your submission. Try again or share it in Apex Skool.",
          });
        }
      }
    }

    const relay = await forwardToAppsScript({
      submissionType: "new_challenge",
      sendId: rawSendId,
      city,
      state,
      country: resolvedCountry,
      flag: resolvedFlag,
      coordinates: coords.formatted,
      googleMapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(coords.formatted)}`,
      fallbackChallengeName,
      description,
      proposedLvl: proposedLvl > 0 ? String(proposedLvl) : "",
      type,
      textures,
      leadSetters,
      assistantSetters,
      player: firstSender,
      division,
      date,
      videoUrl: finalVideoUrl,
      filmer: sanitizeSheetCell(body.filmer, 80),
      camera: sanitizeSheetCell(body.camera, 60),
      shoes: sanitizeSheetCell(body.shoes, 60),
    });

    if (relay.ok === false) {
      return res.status(relay.status).json({
        ok: false,
        code: relay.code,
        error: relay.error,
      });
    }

    const assignedName =
      typeof relay.data.challengeName === "string" && relay.data.challengeName.trim()
        ? relay.data.challengeName.trim().toUpperCase()
        : fallbackChallengeName;

    const uploadToken = typeof body.uploadToken === "string" ? body.uploadToken.trim() : "";
    const driveFileId = extractGoogleDriveFileId(finalVideoUrl);
    if (driveFileId && uploadToken) {
      await Promise.race([
        renameGoogleDriveUploadedFile({
          fileId: driveFileId,
          uploadToken,
          challenge: assignedName,
          player: firstSender,
        }).catch(() => false),
        new Promise((resolve) => setTimeout(resolve, 800)),
      ]);
    }

    return res.json({
      ok: true,
      sendId: rawSendId,
      challengeName: assignedName,
      player: firstSender,
      division,
      date,
      normalizedUrl: finalVideoUrl,
      coordinates: coords.formatted,
    });
  });

  const ALLOWED_OG_QUERY_KEYS = new Set(["path", "query", "v"]);

  // Dynamic OG Images (canonical-route-only, query-allowlisted, cold-guarded, rate-limited, byte-bounded LRU, snapshot-ETag keyed)
  app.get("/api/og.png", async (req, res) => {
    const rl = ogRateLimiter.allow(getClientIp(req));
    if (!rl.allowed) {
      res.setHeader("Retry-After", String(rl.retryAfterSec));
      return res.status(429).send("Rate limit exceeded");
    }

    try {
      for (const [key, val] of Object.entries(req.query)) {
        if (!ALLOWED_OG_QUERY_KEYS.has(key) || typeof val !== "string") {
          res.setHeader("Cache-Control", "no-store, max-age=0");
          res.setHeader("X-Robots-Tag", "noindex, nofollow");
          return res.status(404).send("Invalid OpenGraph query parameter");
        }
      }

      const rawPath =
        typeof req.query.path === "string" ? req.query.path.trim() : "/";
      const hasControlOrBackslash = Array.from(rawPath).some((ch) => {
        const code = ch.charCodeAt(0);
        return code <= 0x1f || code === 0x7f || code === 0x5c;
      });
      if (
        rawPath.length > 200 ||
        rawPath.includes("..") ||
        hasControlOrBackslash
      ) {
        res.setHeader("Cache-Control", "no-store, max-age=0");
        res.setHeader("X-Robots-Tag", "noindex, nofollow");
        return res.status(404).send("Invalid OpenGraph route path");
      }
      const canonicalPath = rawPath
        ? rawPath.startsWith("/")
          ? rawPath
          : `/${rawPath}`
        : "/";
      if (!isKnownAppRoute(canonicalPath)) {
        res.setHeader("Cache-Control", "no-store, max-age=0");
        res.setHeader("X-Robots-Tag", "noindex, nofollow");
        return res.status(404).send("Unknown OpenGraph route");
      }

      const reqQuery =
        typeof req.query.query === "string" ? req.query.query.slice(0, 200) : "";

      if (!getSnapshotHealth().warmed) {
        await Promise.race([
          getServerSnapshot().catch(() => null),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000)),
        ]);
      }

      const isSnapshotWarm = getSnapshotHealth().warmed;
      const isEntityRoute =
        canonicalPath.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean).length >= 2;
      if (!isSnapshotWarm && isEntityRoute) {
        res.setHeader("Cache-Control", "no-store, max-age=0");
        res.setHeader("Retry-After", "3");
        return res.status(503).send("Snapshot warming up");
      }

      const searchParams = new URLSearchParams(reqQuery);
      const rawMeta = await getPageMeta(canonicalPath, searchParams, false);
      const isNotFoundFallback = Boolean(rawMeta.notFound);
      const meta = isNotFoundFallback
        ? await getPageMeta("/", new URLSearchParams(), false)
        : rawMeta;
      const cacheControlHeader = !isSnapshotWarm
        ? "no-store, max-age=0"
        : isNotFoundFallback
          ? "public, max-age=300"
          : "public, max-age=86400";
      if (isNotFoundFallback) {
        res.setHeader("X-Robots-Tag", "noindex, nofollow");
      }

      const title =
        (meta.ogHeadline || meta.ogTitle || meta.title)?.toUpperCase() ||
        "APEX SKILL RUN";
      const desc =
        meta.ogSubline ??
        meta.description ??
        "LVL 1-100 PARKOUR SKILL CHALLENGES";
      const eyebrow = meta.ogEyebrow;
      const accentHex = meta.ogAccentHex;
      const accentLightHex = meta.ogAccentLightHex;
      const stats = meta.ogStats?.map((s) => ({
        value: s.value?.toUpperCase(),
        label: s.label?.toUpperCase(),
      }));
      const mapCoords = meta.ogMapCoords || null;

      const snapTag = getSnapshotHealth().etag || OG_IMAGE_CACHE_BUST;
      const cacheDescKey = `${OG_IMAGE_CACHE_BUST}||${snapTag}||${desc}||${eyebrow || ""}||${accentHex || ""}||${JSON.stringify(stats || null)}||${JSON.stringify(mapCoords)}`;
      if (isSnapshotWarm) {
        const cachedBuffer = ogCache.get(title, cacheDescKey);
        if (cachedBuffer) {
          res.setHeader("Content-Type", "image/png");
          res.setHeader("Cache-Control", cacheControlHeader);
          return res.send(cachedBuffer);
        }
      }

      const pngBuffer = await renderOgPngBuffer({
        title,
        desc,
        stats,
        coords: mapCoords,
        eyebrow,
        accentHex,
        accentLightHex,
      });
      if (isSnapshotWarm) {
        ogCache.set(title, cacheDescKey, pngBuffer);
      }

      res.setHeader("Content-Type", "image/png");
      res.setHeader("Cache-Control", cacheControlHeader);
      res.send(pngBuffer);
    } catch (error) {
      console.error("OG Image Error:", error);
      res.status(500).send("Failed to generate OG image");
    }
  });

  const STATIC_ASSET_REGEX =
    /\.(png|jpe?g|gif|webp|avif|svg|ico|css|js|mjs|map|woff2?|ttf|eot|mp4|webm|mov|m4v|mp3|wav|pdf|txt|xml|json|webmanifest)$/i;

  const resolveBaseUrl = (req: express.Request): string =>
    resolveTrustedRequestOrigin({
      forwardedHost: req.headers["x-forwarded-host"],
      host: req.headers.host,
      envOrigin: process.env.SITE_ORIGIN || null,
      fallbackOrigin: "https://apexskillrun.com",
    });

  const buildRouteJsonLd = (
    reqPath: string,
    baseUrl: string,
    meta: Awaited<ReturnType<typeof getPageMeta>>,
  ) => {
    const parts = reqPath.replace(/^\//, "").split("/").filter(Boolean);
    const entityName = meta.ogTitle || meta.title;
    if ((parts[0] === "players" || parts[0] === "setters") && parts[1]) {
      let slug = parts[1];
      try {
        slug = decodeURIComponent(parts[1]);
      } catch {
        // keep raw
      }
      return buildPersonJsonLd(baseUrl, {
        name: entityName,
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
        name: entityName,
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
    const canonicalPath =
      req.path === "/" || req.path === "/home"
        ? "/"
        : req.path === "/stats"
          ? "/rankings"
          : req.path === "/map"
            ? "/challenges"
            : req.path;
    const isNotFound = Boolean(meta.notFound);
    const canonicalUrl = isNotFound ? null : `${baseUrl}${canonicalPath}`;
    const ogParams = new URLSearchParams();
    for (const key of ["mode", "eventType", "setter", "country", "city"]) {
      const val = searchParams.get(key);
      if (val) ogParams.set(key, val);
    }
    const cleanOgQuery = ogParams.toString();
    const ogImageUrl = isNotFound
      ? `${baseUrl}/api/og.png?v=${OG_IMAGE_CACHE_BUST}&path=%2F`
      : `${baseUrl}/api/og.png?v=${OG_IMAGE_CACHE_BUST}&path=${encodeURIComponent(req.path)}${cleanOgQuery ? `&query=${encodeURIComponent(cleanOgQuery)}` : ""}`;
    const ogType =
      !isNotFound && (meta.ogType === "player" || meta.ogType === "setter")
        ? "profile"
        : "website";

    const withMeta = injectMetaTags(html, {
      title: meta.title,
      ogTitle: isNotFound ? "APEX SKILL RUN" : meta.ogTitle,
      description: isNotFound
        ? "LVL 1-100 outdoor parkour skill challenges, global player rankings, and interactive spot map."
        : meta.description,
      canonicalUrl,
      ogImageUrl,
      ogType,
      noIndex: isNotFound,
      jsonLd: isNotFound ? null : buildRouteJsonLd(req.path, baseUrl, meta),
    });
    return req.path === "/" || req.path === "/home"
      ? injectHomeHeroPreload(withMeta)
      : withMeta;
  };

  app.get("/robots.txt", (req, res) => {
    const baseUrl = resolveBaseUrl(req);
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.send(buildRobotsTxt(baseUrl));
  });

  // Canonicalize legacy /home, /stats, /hof, /wof, and /map(/:id) URLs with HTTP 301 redirects preserving query params
  app.get("/home", (req, res) => {
    const qIdx = req.originalUrl.indexOf("?");
    const qs = qIdx >= 0 ? req.originalUrl.slice(qIdx) : "";
    res.redirect(301, `/${qs}`);
  });

  app.get("/stats", (req, res) => {
    const qIdx = req.originalUrl.indexOf("?");
    const qs = qIdx >= 0 ? req.originalUrl.slice(qIdx) : "";
    res.redirect(301, `/rankings${qs}`);
  });

  app.get(["/hof", "/wof"], (req, res) => {
    const qIdx = req.originalUrl.indexOf("?");
    const params = new URLSearchParams(
      qIdx >= 0 ? req.originalUrl.slice(qIdx + 1) : "",
    );
    params.set("mode", "hof");
    const qs = params.toString();
    res.redirect(301, `/rankings${qs ? `?${qs}` : ""}`);
  });

  app.get(["/map", "/map/:id"], (req, res) => {
    const qIdx = req.originalUrl.indexOf("?");
    const qs = qIdx >= 0 ? req.originalUrl.slice(qIdx) : "";
    const rawId = typeof req.params.id === "string" ? req.params.id.trim() : "";
    if (!rawId) {
      return res.redirect(301, `/challenges${qs}`);
    }
    if (!SAFE_SLUG_REGEX.test(rawId)) {
      return res.redirect(301, `/challenges${qs}`);
    }
    return res.redirect(301, `/challenges/${encodeURIComponent(rawId)}${qs}`);
  });

  app.get("/sitemap.xml", async (req, res) => {
    try {
      const baseUrl = resolveBaseUrl(req);
      const urls: string[] = [
        `${baseUrl}/`,
        `${baseUrl}/challenges`,
        `${baseUrl}/rankings`,
        `${baseUrl}/submit`,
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
        const seenRegions = new Set<string>();
        for (const skill of bundle.full.masterSkillList || []) {
          const slug = createSlug(skill?.name || "") || normalizeName(skill?.name || "");
          if (slug) urls.push(`${baseUrl}/challenges/${encodeURIComponent(slug)}`);
          const country = String(skill?.country || "").trim();
          if (country && country.toUpperCase() !== "UNKNOWN") {
            const regionSlug =
              createSlug(country.toUpperCase()) || normalizeName(country.toUpperCase());
            if (regionSlug && !seenRegions.has(regionSlug)) {
              seenRegions.add(regionSlug);
              urls.push(`${baseUrl}/regions/${encodeURIComponent(regionSlug)}`);
            }
          }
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
    const vitePromise = import("vite").then(({ createServer: createViteServer }) =>
      createViteServer({
        server: { middlewareMode: true },
        appType: "custom",
      }),
    );

    app.use(async (req, res, next) => {
      try {
        const vite = await vitePromise;
        return vite.middlewares(req, res, next);
      } catch (err) {
        return next(err);
      }
    });

    app.get("*", async (req, res, next) => {
      if (STATIC_ASSET_REGEX.test(req.path)) {
        return res.status(404).end();
      }
      let vite: Awaited<typeof vitePromise> | null = null;
      try {
        vite = await vitePromise;
        const url = req.originalUrl;
        let template = await fs.readFile(
          path.join(process.cwd(), "index.html"),
          "utf-8",
        );
        template = await vite.transformIndexHtml(url, template);

        const searchParams = requestQueryToSearchParams(req.query);
        const meta = await getPageMeta(req.path, searchParams, false, {
          nonBlocking: true,
        });
        template = applySsrMeta(template, req, searchParams, meta);

        const statusCode = meta.notFound ? 404 : 200;
        res
          .status(statusCode)
          .set({ "Content-Type": "text/html; charset=utf-8" })
          .end(template);
      } catch (e: unknown) {
        if (vite && e instanceof Error) vite.ssrFixStacktrace(e);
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
          if (
            filePath.includes(`${path.sep}assets${path.sep}`) ||
            filePath.includes(`${path.sep}fonts${path.sep}`)
          ) {
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          }
        },
      }),
    );

    const MAX_SSR_HTML_CACHE = 256;
    interface CachedSsrHtmlEntry {
      statusCode: number;
      etag: string;
      raw: Buffer;
      gzip: Buffer;
      brotli: Buffer;
    }
    const ssrHtmlCache = new Map<string, CachedSsrHtmlEntry>();
    let ssrHtmlSnapshotTag = "";

    app.get("*", async (req, res, next) => {
      if (STATIC_ASSET_REGEX.test(req.path)) {
        return res.status(404).end();
      }
      try {
        const searchParams = requestQueryToSearchParams(req.query);
        const cacheQueryParts: string[] = [];
        for (const key of ["mode", "eventType", "setter", "country", "city"]) {
          const val = searchParams.get(key);
          if (val) cacheQueryParts.push(`${key}=${val}`);
        }
        const baseUrl = resolveBaseUrl(req);
        const cacheKey = `${baseUrl}|${req.path}|${cacheQueryParts.join("&")}`;

        const currentHealth = getSnapshotHealth();
        const activeSnapTag = currentHealth.etag || "";
        if (activeSnapTag && activeSnapTag !== ssrHtmlSnapshotTag) {
          ssrHtmlCache.clear();
          ssrHtmlSnapshotTag = activeSnapTag;
        }

        let cached = activeSnapTag ? ssrHtmlCache.get(cacheKey) : undefined;
        if (cached) {
          ssrHtmlCache.delete(cacheKey);
          ssrHtmlCache.set(cacheKey, cached);
        } else {
          const templateBase = await ensureProductionIndexHtml();
          if (!templateBase) {
            res
              .status(503)
              .set({
                "Content-Type": "text/plain; charset=utf-8",
                "Cache-Control": "no-store",
                "Retry-After": "3",
              })
              .send("Application bundle is warming up. Please refresh.");
            return;
          }
          const activeCsp = resolveRequestProductionCsp(req);
          if (activeCsp) {
            res.setHeader("Content-Security-Policy", activeCsp);
          }
          const meta = await getPageMeta(req.path, searchParams, false);
          const html = applySsrMeta(templateBase, req, searchParams, meta);
          const statusCode = meta.notFound ? 404 : 200;
          const raw = Buffer.from(html, "utf-8");
          const digest = crypto
            .createHash("sha1")
            .update(raw)
            .digest("hex")
            .slice(0, 16);
          const etag = `"ssr-${digest}"`;
          const gzip = zlib.gzipSync(raw, { level: 6 });
          const brotli = zlib.brotliCompressSync(raw, {
            params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 },
          });

          const postHealth = getSnapshotHealth();
          const postTag = postHealth.etag || "";
          if (postTag && postTag !== ssrHtmlSnapshotTag) {
            ssrHtmlCache.clear();
            ssrHtmlSnapshotTag = postTag;
          }

          cached = { statusCode, etag, raw, gzip, brotli };
          if (statusCode === 200 && postTag) {
            if (ssrHtmlCache.size >= MAX_SSR_HTML_CACHE) {
              const oldest = ssrHtmlCache.keys().next().value;
              if (oldest !== undefined) ssrHtmlCache.delete(oldest);
            }
            ssrHtmlCache.set(cacheKey, cached);
          }
        }

        if (cached.statusCode === 404) {
          res
            .status(404)
            .set({
              "Content-Type": "text/html; charset=utf-8",
              "Cache-Control": "no-store",
            })
            .end(cached.raw);
          return;
        }

        sendCompressedPayload(
          req,
          res,
          cached.raw,
          "text/html; charset=utf-8",
          cached.etag,
          "public, max-age=60, stale-while-revalidate=300",
          { gzip: cached.gzip, brotli: cached.brotli },
        );
      } catch (e) {
        next(e);
      }
    });
  }

  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
    // Warm snapshot cache in the background without blocking startup
    getServerSnapshot().catch(() => {});
    // Pre-warm upstream upload capabilities when local upload/webhook secrets are not set
    if (
      !getDirectUploadCapabilities().directUpload ||
      !String(process.env.APPS_SCRIPT_WEBHOOK_URL || "").trim()
    ) {
      const upstreamOrigin = resolveUpstreamSubmitOrigin();
      if (upstreamOrigin) {
        setTimeout(() => {
          void getUpstreamSubmitCapabilities(upstreamOrigin);
        }, 250).unref();
      }
    }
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
