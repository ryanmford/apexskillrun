import type express from "express";
import { getClientIp, SlidingWindowRateLimiter } from "../rate-limit.ts";
import {
  getPageMeta,
  getServerSnapshot,
  getSnapshotHealth,
  isKnownAppRoute,
} from "../../src/meta-injector.ts";
import {
  OG_IMAGE_CACHE_BUST,
  OgImageCache,
  renderOgPngBuffer,
} from "../../src/lib/asr-og.ts";

const ALLOWED_OG_QUERY_KEYS = new Set(["path", "query", "v"]);

/**
 * Registers the dynamic OpenGraph card route (`GET /api/og.png`) with strict
 * canonical route & query allowlisting, cold-snapshot 503 guards, 404 neutral
 * fallback caching, sliding-window rate limits, and byte-bounded LRU caching.
 */
export function registerOgRoutes(app: express.Express): {
  getOgCacheStats: () => ReturnType<OgImageCache["stats"]>;
} {
  const ogCache = new OgImageCache();
  const ogRateLimiter = new SlidingWindowRateLimiter(30, 60_000);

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
        canonicalPath
          .replace(/^\/+|\/+$/g, "")
          .split("/")
          .filter(Boolean).length >= 2;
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

  return {
    getOgCacheStats: () => ogCache.stats(),
  };
}
