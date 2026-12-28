import crypto from "crypto";
import type express from "express";
import {
  brotliAsync,
  CompressedEntityCache,
  gzipAsync,
  sendCompressedPayload,
} from "../compression.ts";
import {
  constantTimeTokenMatch,
  getClientIp,
  SlidingWindowRateLimiter,
} from "../rate-limit.ts";
import { getServerSnapshot, getSnapshotHealth } from "../../src/meta-injector.ts";
import { CONFIG } from "../../src/lib/asr-utils.ts";
import { validateSheetCsvPayload } from "../../src/lib/asr-data.ts";
import {
  buildChallengeDetailPayload,
  buildPlayerDetailPayload,
} from "../../src/lib/asr-snapshot.ts";
import { isValidSheetGid } from "../../src/lib/server-utils.ts";

const SPREADSHEET_ID =
  process.env.ASR_SKILL_SPREADSHEET_ID || CONFIG.SPREADSHEET_ID;
const ALLOWED_SHEET_GIDS = new Set<string>(Object.values(CONFIG.SHEET_GIDS));
const SAFE_SLUG_REGEX = /^[a-z0-9][a-z0-9-]{0,99}$/i;
const DIGITS_ONLY_REGEX = /^\d{1,20}$/;
const SHEET_PROXY_TTL_MS = 20_000;

interface RegisterDataRoutesDeps {
  getOgCacheStats: () => Record<string, unknown>;
}

/**
 * Registers core read-only data & health API routes:
 * - GET /api/health
 * - GET /api/snapshot
 * - GET /api/players/:slug
 * - GET /api/challenges/:slug
 * - GET /api/proxy-sheet
 */
export function registerDataRoutes(
  app: express.Express,
  deps: RegisterDataRoutesDeps,
): void {
  const adminRefreshRateLimiter = new SlidingWindowRateLimiter(25, 60_000);
  const proxyRateLimiter = new SlidingWindowRateLimiter(60, 60_000);
  const entityDetailCache = new CompressedEntityCache(200);
  interface CachedSheetEntry {
    raw: Buffer;
    gzip: Buffer;
    brotli: Buffer;
    etag: string;
    expiresAt: number;
  }
  const sheetProxyCache = new Map<string, CachedSheetEntry>();
  const sheetProxyInflight = new Map<string, Promise<CachedSheetEntry>>();

  const detailApiStats = {
    playersHits: 0,
    playersMisses: 0,
    playersNotFound: 0,
    challengesHits: 0,
    challengesMisses: 0,
    challengesNotFound: 0,
  };

  // Health endpoint
  app.get("/api/health", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({
      ok: true,
      uptimeSec: Math.round(process.uptime()),
      snapshot: getSnapshotHealth(),
      detailApi: { ...detailApiStats },
      entityCache: entityDetailCache.getStats(),
      ogCache: deps.getOgCacheStats(),
    });
  });

  // Open JSON API: Directory Snapshot (default) or Full Snapshot (?full=1)
  app.get("/api/snapshot", async (req, res) => {
    try {
      const wantFull = req.query.full === "1" || req.query.full === "true";
      const wantRefresh =
        req.query.refresh === "1" || req.query.refresh === "true";

      if (wantRefresh) {
        const expectedToken = String(
          process.env.ADMIN_REFRESH_TOKEN || "",
        ).trim();
        if (!expectedToken) {
          return res.status(403).json({ error: "Forbidden" });
        }
        const authHeader = String(req.headers.authorization || "");
        const bearer = authHeader.toLowerCase().startsWith("bearer ")
          ? authHeader.slice(7).trim()
          : "";
        const providedToken =
          String(req.headers["x-admin-token"] || "").trim() || bearer;
        if (!constantTimeTokenMatch(providedToken, expectedToken)) {
          return res.status(403).json({ error: "Forbidden" });
        }
        const rl = adminRefreshRateLimiter.allow(getClientIp(req));
        if (!rl.allowed) {
          res.setHeader("Retry-After", String(rl.retryAfterSec));
          return res.status(429).json({ error: "Rate limit exceeded" });
        }
      }

      const bundle = await getServerSnapshot({ forceRefresh: wantRefresh });
      if (!bundle) {
        return res
          .status(503)
          .json({ error: "Snapshot temporarily unavailable" });
      }

      const variantEtag = wantFull ? bundle.fullEtag : bundle.directoryEtag;
      await sendCompressedPayload(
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

  // Open JSON API: Per-Player Detail (LRU-cached per snapshot ETag)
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
        return res
          .status(503)
          .json({ error: "Snapshot temporarily unavailable" });
      }

      const cacheKey = `p:${slug.toLowerCase()}`;
      let cached = entityDetailCache.get(bundle.etag, cacheKey);
      if (!cached) {
        const detail = buildPlayerDetailPayload(bundle.full, slug);
        if (!detail) {
          detailApiStats.playersNotFound++;
          return res.status(404).json({ error: "Player not found" });
        }
        detailApiStats.playersMisses++;
        const rawTag = bundle.etag.replace(/"/g, "");
        const etag = `"${rawTag}-p-${detail.pKey}"`;
        cached = await entityDetailCache.set(
          bundle.etag,
          cacheKey,
          etag,
          JSON.stringify(detail),
        );
      } else {
        detailApiStats.playersHits++;
      }

      await sendCompressedPayload(
        req,
        res,
        cached.raw,
        "application/json; charset=utf-8",
        cached.etag,
        "public, max-age=120, stale-while-revalidate=600",
        { gzip: cached.gzip, brotli: cached.brotli },
      );
    } catch (error) {
      console.error("Player Detail API Error:", error);
      res.status(500).json({ error: "Failed to load player detail" });
    }
  });

  // Open JSON API: Per-Challenge Detail (LRU-cached per snapshot ETag)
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
        return res
          .status(503)
          .json({ error: "Snapshot temporarily unavailable" });
      }

      const cacheKey = `c:${slug.toLowerCase()}`;
      let cached = entityDetailCache.get(bundle.etag, cacheKey);
      if (!cached) {
        const detail = buildChallengeDetailPayload(bundle.full, slug);
        if (!detail) {
          detailApiStats.challengesNotFound++;
          return res.status(404).json({ error: "Challenge not found" });
        }
        detailApiStats.challengesMisses++;
        const rawTag = bundle.etag.replace(/"/g, "");
        const etag = `"${rawTag}-c-${detail.slug}"`;
        cached = await entityDetailCache.set(
          bundle.etag,
          cacheKey,
          etag,
          JSON.stringify(detail),
        );
      } else {
        detailApiStats.challengesHits++;
      }

      await sendCompressedPayload(
        req,
        res,
        cached.raw,
        "application/json; charset=utf-8",
        cached.etag,
        "public, max-age=120, stale-while-revalidate=600",
        { gzip: cached.gzip, brotli: cached.brotli },
      );
    } catch (error) {
      console.error("Challenge Detail API Error:", error);
      res.status(500).json({ error: "Failed to load challenge detail" });
    }
  });

  // Hardened Google Sheets CSV proxy (strict gid allowlist + rate limit + 20s coalesced cache)
  app.get("/api/proxy-sheet", async (req, res) => {
    const gid = typeof req.query.gid === "string" ? req.query.gid.trim() : "";
    if (!isValidSheetGid(gid) || !ALLOWED_SHEET_GIDS.has(gid)) {
      return res.status(400).send("Invalid gid");
    }

    const now = Date.now();
    const cached = sheetProxyCache.get(gid);
    if (cached && cached.expiresAt > now) {
      await sendCompressedPayload(
        req,
        res,
        cached.raw,
        "text/csv; charset=utf-8",
        cached.etag,
        "public, max-age=60, stale-while-revalidate=120",
        { gzip: cached.gzip, brotli: cached.brotli },
      );
      return;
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
            throw new Error(
              check.reason || `Invalid CSV payload for gid=${gid}`,
            );
          }
          const rawBuf = Buffer.from(csvText, "utf8");
          const hash = crypto
            .createHash("sha256")
            .update(rawBuf)
            .digest("hex")
            .slice(0, 16);
          const [gzipBuf, brotliBuf] = await Promise.all([
            gzipAsync(rawBuf, 6),
            brotliAsync(rawBuf, 4),
          ]);
          const entry: CachedSheetEntry = {
            raw: rawBuf,
            gzip: gzipBuf,
            brotli: brotliBuf,
            etag: `"sheet-${gid}-${hash}"`,
            expiresAt: Date.now() + SHEET_PROXY_TTL_MS,
          };
          sheetProxyCache.set(gid, entry);
          return entry;
        })().finally(() => {
          sheetProxyInflight.delete(gid);
        });
        sheetProxyInflight.set(gid, pending);
      }

      const entry = await pending;
      await sendCompressedPayload(
        req,
        res,
        entry.raw,
        "text/csv; charset=utf-8",
        entry.etag,
        "public, max-age=60, stale-while-revalidate=120",
        { gzip: entry.gzip, brotli: entry.brotli },
      );
    } catch (error) {
      console.error("Proxy Fetch Error:", error);
      res.status(500).send("Failed to fetch sheet data");
    }
  });
}
