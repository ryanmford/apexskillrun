import express from "express";
import path from "path";
import fsSync from "fs";
import fs from "fs/promises";
import crypto from "crypto";
import {
  brotliAsync,
  gzipAsync,
  sendCompressedPayload,
} from "./server/compression.ts";
import { requestQueryToSearchParams } from "./server/rate-limit.ts";
import {
  getUpstreamSubmitCapabilities,
  resolveUpstreamSubmitOrigin,
} from "./server/upstream-relay.ts";
import { registerDataRoutes } from "./server/routes/data-routes.ts";
import { registerSubmitRoutes } from "./server/routes/submit-routes.ts";
import { registerOgRoutes } from "./server/routes/og-routes.ts";
import {
  getPageMeta,
  getServerSnapshot,
  getSnapshotHealth,
  getWarmServerSnapshot,
} from "./src/meta-injector.ts";
import { OG_IMAGE_CACHE_BUST } from "./src/lib/asr-og.ts";
import {
  injectMetaTags,
  buildWebAppJsonLd,
  buildPersonJsonLd,
  buildChallengeJsonLd,
  buildRobotsTxt,
  buildSitemapXml,
} from "./src/lib/asr-seo.ts";
import {
  createSlug,
  isPlaceholderPlayer,
  normalizeName,
} from "./src/lib/asr-utils.ts";
import {
  buildCspPolicy,
  extractInlineScriptHashes,
  resolveTrustedRequestOrigin,
  shouldIncludeFrameAncestorsForHost,
} from "./src/lib/server-utils.ts";
import {
  getConfiguredUploadPublicOrigin,
  getDirectUploadCapabilities,
} from "./src/lib/direct-upload.ts";
import type { TeamsAggregatedMap } from "./src/types.ts";

const SAFE_SLUG_REGEX = /^[a-z0-9][a-z0-9-]{0,99}$/i;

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

export interface CreateAppOptions {
  isProd?: boolean;
  skipViteDevMiddleware?: boolean;
}

export async function createApp(options?: CreateAppOptions) {
  const app = express();
  const isProd = options?.isProd ?? process.env.NODE_ENV === "production";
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

  const applyProductionIndexHtml = (html: string): string => {
    prodIndexHtml = html;
    const hashes = extractInlineScriptHashes(html);
    prodPreviewCspHeader = buildProductionCsp(hashes, false);
    prodFrameLockedCspHeader = buildProductionCsp(hashes, true);
    return html;
  };

  if (isProd) {
    try {
      const initialHtml = fsSync.readFileSync(
        path.join(distPath, "index.html"),
        "utf-8",
      );
      if (initialHtml) {
        applyProductionIndexHtml(initialHtml);
      }
    } catch {
      // dist/index.html not present yet (e.g. test harness); async loader will populate on demand
    }
  }

  const ensureProductionIndexHtml = async (): Promise<string | null> => {
    if (prodIndexHtml) return prodIndexHtml;
    if (prodIndexLoadPromise) return prodIndexLoadPromise;
    const p = fs
      .readFile(path.join(distPath, "index.html"), "utf-8")
      .then((html) => applyProductionIndexHtml(html))
      .catch(() => null)
      .finally(() => {
        prodIndexLoadPromise = null;
      });
    prodIndexLoadPromise = p;
    return p;
  };

  if (isProd && !prodIndexHtml) {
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

  // Register modular API route groups
  const { getOgCacheStats } = registerOgRoutes(app);
  registerDataRoutes(app, { getOgCacheStats });
  registerSubmitRoutes(app, { isProd });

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
    const warmFull = getWarmServerSnapshot()?.full || null;

    if ((parts[0] === "players" || parts[0] === "setters") && parts[1]) {
      let slug = parts[1];
      try {
        slug = decodeURIComponent(parts[1]);
      } catch {
        // keep raw
      }
      const normKey = normalizeName(slug);
      const rawSlug = createSlug(slug);
      const playerEntity = warmFull
        ? (warmFull.data || []).find(
            (p) =>
              normalizeName(p.name || "") === normKey ||
              (rawSlug && createSlug(p.name || "") === rawSlug),
          ) || warmFull.atMet?.[normKey]
        : undefined;
      const setterEntity = warmFull
        ? (warmFull.settersWithImpact || []).find(
            (s) =>
              normalizeName(s.name || "") === normKey ||
              (rawSlug && createSlug(s.name || "") === rawSlug),
          ) || warmFull.setterMet?.[normKey]
        : undefined;
      const countryName =
        playerEntity?.countryName ||
        playerEntity?.country ||
        setterEntity?.countryName ||
        setterEntity?.country;
      const homeGym = playerEntity?.homeGym;
      const ig =
        (playerEntity as { igHandle?: string; ig?: string } | undefined)?.igHandle ||
        playerEntity?.ig ||
        setterEntity?.ig;

      return buildPersonJsonLd(baseUrl, {
        name: playerEntity?.name || setterEntity?.name || entityName,
        slug,
        role: parts[0] === "setters" ? "setter" : "player",
        countryName: typeof countryName === "string" ? countryName : undefined,
        homeGym: typeof homeGym === "string" ? homeGym : undefined,
        ig: typeof ig === "string" ? ig : undefined,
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
      const normKey = normalizeName(slug);
      const rawSlug = createSlug(slug);
      const matchedSkill = warmFull
        ? (warmFull.masterSkillList || []).find(
            (c) =>
              normalizeName(c.name || "") === normKey ||
              (rawSlug && createSlug(c.name || "") === rawSlug),
          )
        : undefined;
      const fallbackName =
        !matchedSkill && warmFull
          ? Object.keys(warmFull.cMet || {}).find(
              (k) =>
                normalizeName(k) === normKey ||
                (rawSlug && createSlug(k) === rawSlug),
            )
          : undefined;
      const skillInfo =
        matchedSkill ||
        (fallbackName && warmFull?.cMet?.[fallbackName]) ||
        undefined;
      const pts = Math.round(Number(skillInfo?.points || 0));
      const rawLen = Number(skillInfo?.length);
      const rawElev =
        skillInfo?.elevation !== undefined &&
        skillInfo?.elevation !== null &&
        String(skillInfo.elevation).trim() !== ""
          ? Number(skillInfo.elevation)
          : NaN;

      return buildChallengeJsonLd(baseUrl, {
        name: skillInfo?.name || fallbackName || entityName,
        slug,
        city: skillInfo?.city || undefined,
        stateProv: skillInfo?.stateProv || undefined,
        country: skillInfo?.country || undefined,
        points: pts > 0 ? pts : undefined,
        length: Number.isFinite(rawLen) && rawLen > 0 ? rawLen : undefined,
        elevation: Number.isFinite(rawElev) ? rawElev : undefined,
        parsedCoords:
          (Array.isArray(skillInfo?.parsedCoords) &&
          skillInfo.parsedCoords.length === 2
            ? skillInfo.parsedCoords
            : meta.ogMapCoords) || null,
        notes: meta.description,
      });
    }
    const health = getSnapshotHealth();
    return buildWebAppJsonLd(baseUrl, {
      totalAthletes: health.players,
      totalSkills: health.challenges,
      sends: health.sends,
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
    return withMeta;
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
    if (!rawId || !SAFE_SLUG_REGEX.test(rawId)) {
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
          const slug =
            createSlug(skill?.name || "") || normalizeName(skill?.name || "");
          if (slug)
            urls.push(`${baseUrl}/challenges/${encodeURIComponent(slug)}`);
          const country = String(skill?.country || "").trim();
          if (country && country.toUpperCase() !== "UNKNOWN") {
            const regionSlug =
              createSlug(country.toUpperCase()) ||
              normalizeName(country.toUpperCase());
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
        const aggMap =
          agg && !Array.isArray(agg) ? (agg as TeamsAggregatedMap) : undefined;
        for (const cat of ["gyms", "teams"] as const) {
          for (const entity of aggMap?.[cat]?.allTime || []) {
            const slug =
              createSlug(entity?.name || "") ||
              normalizeName(entity?.name || "");
            if (slug) urls.push(`${baseUrl}/${cat}/${encodeURIComponent(slug)}`);
          }
        }
      }

      const xml = buildSitemapXml(urls);
      const rawTag = (bundle?.etag || "base").replace(/"/g, "");
      await sendCompressedPayload(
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

  if (!isProd && options?.skipViteDevMiddleware) {
    app.get("*", (_req, res) => {
      res.status(404).end();
    });
  } else if (!isProd) {
    const vitePromise = import("vite").then(
      ({ createServer: createViteServer }) =>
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
    const MAX_DYNAMIC_STATIC_CACHE = 48;
    const MAX_DYNAMIC_STATIC_FILE_BYTES = 2 * 1024 * 1024;
    interface CachedDynamicStaticAsset {
      mtimeMs: number;
      size: number;
      etag: string;
      raw: Buffer;
      gzip: Buffer;
      brotli: Buffer;
    }
    const dynamicStaticCache = new Map<string, CachedDynamicStaticAsset>();
    const dynamicStaticInflight = new Map<
      string,
      Promise<CachedDynamicStaticAsset>
    >();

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
        const isImmutableAsset =
          req.path.startsWith("/assets/") || req.path.startsWith("/fonts/");
        const isNoStore =
          req.path.endsWith("sw.js") ||
          req.path.endsWith("service-worker.js") ||
          req.path.endsWith("manifest.json");
        const cacheControl = isNoStore
          ? "no-store"
          : isImmutableAsset
            ? "public, max-age=31536000, immutable"
            : "public, max-age=300";

        // Fast-path: content-hashed immutable assets never mutate in-place during a process lifetime,
        // so warm memory hits bypass per-request sidecar + file fs.stat() syscalls altogether.
        if (isImmutableAsset) {
          const immutableHit = dynamicStaticCache.get(resolved);
          if (immutableHit) {
            dynamicStaticCache.delete(resolved);
            dynamicStaticCache.set(resolved, immutableHit);
            await sendCompressedPayload(
              req,
              res,
              immutableHit.raw,
              mime,
              immutableHit.etag,
              cacheControl,
              { gzip: immutableHit.gzip, brotli: immutableHit.brotli },
            );
            return;
          }
        }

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
        const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;

        if (stat.size <= MAX_DYNAMIC_STATIC_FILE_BYTES) {
          const hit = dynamicStaticCache.get(resolved);
          if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) {
            dynamicStaticCache.delete(resolved);
            dynamicStaticCache.set(resolved, hit);
            await sendCompressedPayload(
              req,
              res,
              hit.raw,
              mime,
              hit.etag,
              cacheControl,
              { gzip: hit.gzip, brotli: hit.brotli },
            );
            return;
          }

          const inflightKey = `${resolved}:${stat.mtimeMs}:${stat.size}`;
          let pending = dynamicStaticInflight.get(inflightKey);
          if (!pending) {
            pending = (async () => {
              const fileBuf = await fs.readFile(resolved);
              const [gzip, brotli] = await Promise.all([
                gzipAsync(fileBuf, 6),
                brotliAsync(fileBuf, 4),
              ]);
              const entry: CachedDynamicStaticAsset = {
                mtimeMs: stat.mtimeMs,
                size: stat.size,
                etag,
                raw: fileBuf,
                gzip,
                brotli,
              };
              dynamicStaticCache.delete(resolved);
              while (dynamicStaticCache.size >= MAX_DYNAMIC_STATIC_CACHE) {
                const oldestKey = dynamicStaticCache.keys().next().value;
                if (oldestKey === undefined) break;
                dynamicStaticCache.delete(oldestKey);
              }
              dynamicStaticCache.set(resolved, entry);
              return entry;
            })().finally(() => {
              dynamicStaticInflight.delete(inflightKey);
            });
            dynamicStaticInflight.set(inflightKey, pending);
          }

          const entry = await pending;
          await sendCompressedPayload(
            req,
            res,
            entry.raw,
            mime,
            entry.etag,
            cacheControl,
            { gzip: entry.gzip, brotli: entry.brotli },
          );
          return;
        }

        const fileBuf = await fs.readFile(resolved);
        await sendCompressedPayload(req, res, fileBuf, mime, etag, cacheControl);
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
            res.setHeader(
              "Cache-Control",
              "public, max-age=31536000, immutable",
            );
          }
        },
      }),
    );

    const MAX_SSR_HTML_CACHE = 256;
    const MAX_SSR_HTML_BYTES = 32 * 1024 * 1024;
    interface CachedSsrHtmlEntry {
      statusCode: number;
      etag: string;
      raw: Buffer;
      gzip: Buffer;
      brotli: Buffer;
      bytes: number;
    }
    const ssrHtmlCache = new Map<string, CachedSsrHtmlEntry>();
    let ssrHtmlBytes = 0;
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
          ssrHtmlBytes = 0;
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
          const [gzip, brotli] = await Promise.all([
            gzipAsync(raw, 6),
            brotliAsync(raw, 4),
          ]);

          const postHealth = getSnapshotHealth();
          const postTag = postHealth.etag || "";
          if (postTag && postTag !== ssrHtmlSnapshotTag) {
            ssrHtmlCache.clear();
            ssrHtmlBytes = 0;
            ssrHtmlSnapshotTag = postTag;
          }

          const entryBytes =
            raw.byteLength + gzip.byteLength + brotli.byteLength;
          cached = { statusCode, etag, raw, gzip, brotli, bytes: entryBytes };
          if (statusCode === 200 && postTag && entryBytes <= MAX_SSR_HTML_BYTES) {
            const existing = ssrHtmlCache.get(cacheKey);
            if (existing) {
              ssrHtmlBytes = Math.max(0, ssrHtmlBytes - existing.bytes);
              ssrHtmlCache.delete(cacheKey);
            }
            while (
              ssrHtmlCache.size > 0 &&
              (ssrHtmlCache.size >= MAX_SSR_HTML_CACHE ||
                ssrHtmlBytes + entryBytes > MAX_SSR_HTML_BYTES)
            ) {
              const oldest = ssrHtmlCache.keys().next().value;
              if (oldest === undefined) break;
              const oldestEntry = ssrHtmlCache.get(oldest);
              ssrHtmlCache.delete(oldest);
              if (oldestEntry) {
                ssrHtmlBytes = Math.max(0, ssrHtmlBytes - oldestEntry.bytes);
              }
            }
            ssrHtmlCache.set(cacheKey, cached);
            ssrHtmlBytes += entryBytes;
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

        await sendCompressedPayload(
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

  return { app, isProd, PORT, ensureProductionIndexHtml };
}

async function startServer() {
  const { app, PORT } = await createApp();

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
  // Keep sockets alive longer than Cloud Run / Render / CDN 60s idle timeouts so sequential chunk PUTs never hit mid-flight TCP resets
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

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

if (!process.env.VITEST) {
  void startServer();
}
