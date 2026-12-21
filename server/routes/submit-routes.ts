import express from "express";
import crypto from "crypto";
import { getClientIp, SlidingWindowRateLimiter } from "../rate-limit.ts";
import {
  forwardToAppsScript,
  getUpstreamSubmitCapabilities,
  isValidGoogleDriveUploadSessionUrl,
  parseUpstreamRelayPayload,
  resolveUpstreamSubmitOrigin,
  signChunkRelayToken,
  tryCanonicalizeSocialVideoUrl,
  UPSTREAM_PRIMARY_SITE_ORIGIN,
  verifyChunkRelayToken,
  verifyYouTubeReachable,
} from "../upstream-relay.ts";
import { getServerSnapshot } from "../../src/meta-injector.ts";
import { normalizeOrigin } from "../../src/lib/asr-seo.ts";
import {
  fixCountryEntity,
  normalizeName,
  sanitizeFeltLvl,
} from "../../src/lib/asr-utils.ts";
import { resolveTrustedRequestOrigin } from "../../src/lib/server-utils.ts";
import {
  createSubmissionId,
  extractCoordsFromMapsUrl,
  extractGoogleDriveFileId,
  isAllowedGoogleMapsUrl,
  isValidSubmissionDate,
  normalizeLocationFields,
  parseAndFormatCoordinates,
  resolveSubmissionEventYear,
  sanitizeSheetCell,
  validateAndNormalizeVideoUrl,
} from "../../src/lib/submission-utils.ts";
import {
  finalizeGoogleDriveUpload,
  getConfiguredUploadPublicOrigin,
  getDirectUploadCapabilities,
  initiateDirectVideoUpload,
  renameGoogleDriveUploadedFile,
} from "../../src/lib/direct-upload.ts";

// Jam/gym Wi-Fi friendly burst (30 per IP / 10 min) + per-player throttle (6 / 10 min)
const submitIpRateLimiter = new SlidingWindowRateLimiter(30, 10 * 60_000);
const submitActorRateLimiter = new SlidingWindowRateLimiter(6, 10 * 60_000);
const uploadInitRateLimiter = new SlidingWindowRateLimiter(15, 10 * 60_000);
const uploadInvalidRelayIpLimiter = new SlidingWindowRateLimiter(40, 10 * 60_000);
const uploadChunkRateLimiter = new SlidingWindowRateLimiter(500, 10 * 60_000);
const uploadCompleteRateLimiter = new SlidingWindowRateLimiter(45, 10 * 60_000);
const mapResolveRateLimiter = new SlidingWindowRateLimiter(25, 60_000);
const videoExpandRateLimiter = new SlidingWindowRateLimiter(25, 60_000);

interface RegisterSubmitRoutesOptions {
  isProd: boolean;
}

/**
 * Registers all in-app submission relay, direct video upload, social URL expansion,
 * and Google Maps link resolution routes with strict CORS origin allowlisting,
 * HMAC chunk relay verification, SSRF host checks, and sliding-window rate limits.
 */
export function registerSubmitRoutes(
  app: express.Express,
  { isProd }: RegisterSubmitRoutesOptions,
): void {
  const submitJsonParser = express.json({ limit: "32kb" });
  const uploadChunkRawParser = express.raw({ type: () => true, limit: "4mb" });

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
    const reqOrigin =
      typeof req.headers.origin === "string" ? req.headers.origin.trim() : "";
    if (reqOrigin) {
      const isDevLocal =
        !isProd &&
        /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(reqOrigin);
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
    const localWebhook = Boolean(
      String(process.env.APPS_SCRIPT_WEBHOOK_URL || "").trim(),
    );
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
      webhookConfigured:
        localWebhook || Boolean(upstreamCaps?.webhookConfigured),
      directUpload: localCaps.directUpload || Boolean(upstreamCaps?.directUpload),
      provider: localCaps.provider || upstreamCaps?.provider || null,
      publicOrigin: localCaps.publicOrigin || upstreamCaps?.publicOrigin || null,
      maxBytes: localCaps.directUpload
        ? localCaps.maxBytes
        : (upstreamCaps?.maxBytes ?? localCaps.maxBytes),
      maxMb: localCaps.directUpload
        ? localCaps.maxMb
        : (upstreamCaps?.maxMb ?? localCaps.maxMb),
    });
  });

  // Pre-submit canonicalizer for mobile Instagram /share/ links so PREVIEW works
  app.post("/api/submit/expand-video", submitJsonParser, async (req, res) => {
    const rl = videoExpandRateLimiter.allow(getClientIp(req));
    if (!rl.allowed) {
      res.setHeader("Retry-After", String(rl.retryAfterSec));
      return res
        .status(429)
        .json({ ok: false, error: "Too many preview checks. Wait a moment." });
    }
    const rawUrl = typeof req.body?.url === "string" ? req.body.url.trim() : "";
    if (!rawUrl || rawUrl.length > 1000) {
      return res
        .status(400)
        .json({ ok: false, error: "Provide a video link to preview." });
    }
    const check = validateAndNormalizeVideoUrl(
      rawUrl,
      undefined,
      getConfiguredUploadPublicOrigin(),
    );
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
    return (
      !isProd && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(clean)
    );
  };

  const deriveUploadRequestOrigin = (
    req: express.Request,
  ): string | undefined => {
    const directOrigin =
      typeof req.headers.origin === "string" ? req.headers.origin.trim() : "";
    if (directOrigin && isAllowedUploadOrigin(directOrigin)) {
      return normalizeOrigin(directOrigin) || undefined;
    }
    const referer =
      typeof req.headers.referer === "string" ? req.headers.referer.trim() : "";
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
        error:
          "Too many video uploads from this connection. Wait a few minutes.",
      });
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const contentType =
      typeof body.contentType === "string" ? body.contentType : "";
    const fileName =
      typeof body.fileName === "string" ? body.fileName.slice(0, 140) : "";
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
        return res
          .status(result.status)
          .json({ ok: false, error: result.error });
      }
      if (
        result.provider === "gdrive" &&
        isValidGoogleDriveUploadSessionUrl(result.uploadUrl)
      ) {
        const browserOrigin = normalizeOrigin(
          typeof req.headers.origin === "string" ? req.headers.origin.trim() : "",
        );
        const canDirectPut = Boolean(
          reqOrigin && (!browserOrigin || browserOrigin === reqOrigin),
        );
        return res.json({
          ...result,
          chunkRelayUrl: "/api/submit/upload-chunk?envelope=1",
          chunkRelayToken: signChunkRelayToken(result.uploadUrl),
          preferDirectFirst: canDirectPut,
        });
      }
      return res.json(result);
    }

    const upstreamOrigin = resolveUpstreamSubmitOrigin(req);
    if (!upstreamOrigin) {
      return res.status(503).json({
        ok: false,
        error:
          "Direct video upload is not available right now. Paste a video link instead.",
      });
    }

    try {
      const upstreamResp = await fetch(
        `${upstreamOrigin}/api/submit/upload-init`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: UPSTREAM_PRIMARY_SITE_ORIGIN,
          },
          body: JSON.stringify({
            contentType,
            fileName,
            sizeBytes,
            challenge,
            player,
          }),
          signal: AbortSignal.timeout(60_000),
        },
      );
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
        const browserOrigin = normalizeOrigin(
          typeof req.headers.origin === "string" ? req.headers.origin.trim() : "",
        );
        // Upstream initialized Google Drive with UPSTREAM_PRIMARY_SITE_ORIGIN; only attempt direct PUT if browser origin matches it
        const canDirectPut = Boolean(
          browserOrigin && browserOrigin === UPSTREAM_PRIMARY_SITE_ORIGIN,
        );
        return res.json({
          ...upstreamJson,
          chunkRelayUrl: "/api/submit/upload-chunk?envelope=1",
          chunkRelayToken: signChunkRelayToken(upstreamJson.uploadUrl),
          preferDirectFirst: canDirectPut,
        });
      }

      return res.json(upstreamJson);
    } catch {
      return res.status(504).json({
        ok: false,
        error:
          "Upload server is waking up. Please try picking your clip again in a moment.",
      });
    }
  });

  // Pre-parser guard: verify HMAC upload session token, rate limit, and Content-Range
  // BEFORE express.raw buffers any chunk bytes into server memory.
  const verifyUploadChunkPreParser: express.RequestHandler = (
    req,
    res,
    next,
  ) => {
    const relayToken =
      typeof req.headers["x-upload-relay-token"] === "string"
        ? req.headers["x-upload-relay-token"].trim()
        : "";
    const targetDriveUrl = relayToken
      ? verifyChunkRelayToken(relayToken)
      : null;
    if (!targetDriveUrl) {
      const badRl = uploadInvalidRelayIpLimiter.allow(getClientIp(req));
      if (!badRl.allowed) {
        res.setHeader("Retry-After", String(badRl.retryAfterSec));
        return res
          .status(429)
          .json({ ok: false, error: "Too many invalid upload attempts." });
      }
      return res
        .status(403)
        .json({ ok: false, error: "Invalid or expired upload session." });
    }

    const sessionKey = crypto
      .createHash("sha256")
      .update(targetDriveUrl)
      .digest("hex")
      .slice(0, 24);
    const rl = uploadChunkRateLimiter.allow(sessionKey);
    if (!rl.allowed) {
      res.setHeader("Retry-After", String(rl.retryAfterSec));
      return res
        .status(429)
        .json({ ok: false, error: "Too many upload chunks. Wait a moment." });
    }

    const contentRange =
      typeof req.headers["content-range"] === "string"
        ? req.headers["content-range"].trim()
        : "";
    if (!/^bytes (?:\d+-\d+|\*)\/\d+$/i.test(contentRange)) {
      return res
        .status(400)
        .json({ ok: false, error: "Invalid Content-Range header." });
    }

    res.locals.targetDriveUrl = targetDriveUrl;
    res.locals.contentRange = contentRange;
    next();
  };

  // HMAC-verified Google Drive resumable chunk relay (bypasses browser Origin/CORS blocks)
  app.put(
    "/api/submit/upload-chunk",
    verifyUploadChunkPreParser,
    uploadChunkRawParser,
    async (req, res) => {
      const targetDriveUrl = String(res.locals.targetDriveUrl || "");
      const contentRange = String(res.locals.contentRange || "");
      const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const contentType =
        typeof req.headers["content-type"] === "string"
          ? req.headers["content-type"].trim()
          : "";

      const forwardHeaders: Record<string, string> = {
        "Content-Range": contentRange,
        "Content-Length": String(rawBody.length),
      };
      if (
        rawBody.length > 0 &&
        /^(?:video\/[a-z0-9.+-]+|application\/octet-stream)$/i.test(contentType)
      ) {
        forwardHeaders["Content-Type"] = contentType;
      }

      const useJsonEnvelope =
        req.query?.envelope === "1" || req.query?.envelope === "true";

      try {
        const upstreamResp = await fetch(targetDriveUrl, {
          method: "PUT",
          headers: forwardHeaders,
          body:
            rawBody.length > 0
              ? new Uint8Array(
                  rawBody.buffer,
                  rawBody.byteOffset,
                  rawBody.byteLength,
                )
              : undefined,
          redirect: "manual",
          signal: AbortSignal.timeout(90_000),
        });
        const rangeHeader = upstreamResp.headers.get("range");
        const text = await upstreamResp.text();

        if (useJsonEnvelope) {
          let fileId: string | undefined;
          if (upstreamResp.status === 200 || upstreamResp.status === 201) {
            try {
              const parsed = JSON.parse(text) as { id?: unknown };
              if (typeof parsed?.id === "string" && parsed.id.trim()) {
                fileId = parsed.id.trim();
              }
            } catch {
              // handled by client
            }
          }
          res.setHeader("Cache-Control", "no-store");
          return res.status(200).json({
            ok:
              upstreamResp.status === 200 ||
              upstreamResp.status === 201 ||
              upstreamResp.status === 308,
            driveStatus: upstreamResp.status,
            rangeHeader: rangeHeader || null,
            ...(fileId ? { fileId } : {}),
            ...((upstreamResp.status === 200 || upstreamResp.status === 201) &&
            !fileId &&
            text
              ? { body: text.slice(0, 1000) }
              : {}),
          });
        }

        res.setHeader("Cache-Control", "no-store");
        if (rangeHeader) {
          res.setHeader("Range", rangeHeader);
        }
        const respContentType = upstreamResp.headers.get("content-type") || "";
        res.setHeader(
          "Content-Type",
          /\bjson\b/i.test(respContentType)
            ? "application/json; charset=utf-8"
            : "text/plain; charset=utf-8",
        );
        return res.status(upstreamResp.status).send(text);
      } catch {
        return res
          .status(502)
          .json({ ok: false, error: "Chunk relay interrupted." });
      }
    },
  );

  // Finalize Google Drive resumable upload (sets anyone-with-link viewer permission)
  app.post(
    "/api/submit/upload-complete",
    submitJsonParser,
    async (req, res) => {
      const rl = uploadCompleteRateLimiter.allow(getClientIp(req));
      if (!rl.allowed) {
        res.setHeader("Retry-After", String(rl.retryAfterSec));
        return res
          .status(429)
          .json({ ok: false, error: "Rate limit exceeded." });
      }
      const body = (req.body || {}) as Record<string, unknown>;
      const fileId = typeof body.fileId === "string" ? body.fileId : "";
      const uploadToken =
        typeof body.uploadToken === "string" ? body.uploadToken : "";

      if (getDirectUploadCapabilities().provider === "gdrive") {
        const result = await finalizeGoogleDriveUpload({ fileId, uploadToken });
        if (result.ok === false) {
          return res
            .status(result.status)
            .json({ ok: false, error: result.error });
        }
        return res.json(result);
      }

      const upstreamOrigin = resolveUpstreamSubmitOrigin(req);
      if (!upstreamOrigin) {
        return res
          .status(503)
          .json({ ok: false, error: "Google Drive upload is not configured." });
      }

      try {
        const upstreamResp = await fetch(
          `${upstreamOrigin}/api/submit/upload-complete`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Origin: UPSTREAM_PRIMARY_SITE_ORIGIN,
            },
            body: JSON.stringify({ fileId, uploadToken }),
            signal: AbortSignal.timeout(45_000),
          },
        );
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
    },
  );

  // Unshorten strictly allowlisted Google Maps links (maps.app.goo.gl -> lat, lng)
  app.post("/api/resolve-map-link", submitJsonParser, async (req, res) => {
    const rl = mapResolveRateLimiter.allow(getClientIp(req));
    if (!rl.allowed) {
      res.setHeader("Retry-After", String(rl.retryAfterSec));
      return res
        .status(429)
        .json({ ok: false, error: "Too many map link checks. Wait a moment." });
    }

    const rawUrl = typeof req.body?.url === "string" ? req.body.url.trim() : "";
    if (!rawUrl || rawUrl.length > 1000) {
      return res
        .status(400)
        .json({ ok: false, error: "Paste a Google Maps link or coordinates." });
    }

    const immediate = extractCoordsFromMapsUrl(rawUrl);
    if (immediate) {
      return res.json({ ok: true, ...immediate });
    }

    if (!isAllowedGoogleMapsUrl(rawUrl)) {
      return res.status(400).json({
        ok: false,
        error:
          "Only Google Maps links (maps.app.goo.gl or google.com/maps) are supported.",
      });
    }

    try {
      let currentUrl = rawUrl;
      for (let hop = 0; hop < 4; hop++) {
        if (!isAllowedGoogleMapsUrl(currentUrl)) {
          return res
            .status(400)
            .json({ ok: false, error: "Redirect left Google Maps." });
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
        error:
          "Could not read exact coordinates from that Maps link. Drop a pin or use GPS instead.",
      });
    } catch {
      return res.status(502).json({
        ok: false,
        error:
          "Could not expand that Google Maps link right now. Paste coordinates or tap Use GPS.",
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
        error:
          "Too many submissions from this connection. Please wait a few minutes.",
      });
    }

    const body = (req.body || {}) as Record<string, unknown>;

    // Silent honeypot trap for bots
    if (typeof body.website === "string" && body.website.trim().length > 0) {
      return res.json({ ok: true, sendId: createSubmissionId("send") });
    }

    const rawChallenge = sanitizeSheetCell(body.challenge, 100).toUpperCase();
    const rawPlayer = sanitizeSheetCell(body.player, 80);
    const actorRl = submitActorRateLimiter.allow(
      `${clientIp}:${normalizeName(rawPlayer) || "anon"}`,
    );
    if (!actorRl.allowed) {
      res.setHeader("Retry-After", String(actorRl.retryAfterSec));
      return res.status(429).json({
        ok: false,
        error:
          "Too many submissions for this player in a short time. Wait a few minutes.",
      });
    }

    const rawDivision = String(body.division || "").trim().toUpperCase();
    const date = typeof body.date === "string" ? body.date.trim() : "";
    const rawVideoUrl =
      typeof body.videoUrl === "string" ? body.videoUrl.trim() : "";
    const optionalStartSec =
      typeof body.startSeconds === "number" && Number.isFinite(body.startSeconds)
        ? Math.max(0, Math.floor(body.startSeconds))
        : undefined;

    if (!rawChallenge || rawChallenge.length < 2) {
      return res.status(400).json({ ok: false, error: "Select a Challenge." });
    }
    if (!rawPlayer || rawPlayer.length < 2) {
      return res
        .status(400)
        .json({ ok: false, error: "Enter the Player name." });
    }
    if (rawDivision !== "M" && rawDivision !== "F") {
      return res
        .status(400)
        .json({ ok: false, error: "Select M or F division." });
    }
    const division: "M" | "F" = rawDivision;
    if (!isValidSubmissionDate(date)) {
      return res
        .status(400)
        .json({ ok: false, error: "Enter a valid send date (YYYY-MM-DD)." });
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
          error:
            "This exact video is already verified on the live board for this player and challenge.",
        });
      }
    }

    const rawSendId =
      typeof body.sendId === "string" &&
      /^SND-[A-Z0-9]{4,12}$/.test(body.sendId.trim().toUpperCase())
        ? body.sendId.trim().toUpperCase()
        : createSubmissionId("send");

    const countryRaw = sanitizeSheetCell(body.country, 60);
    const geo = countryRaw ? fixCountryEntity(countryRaw, "") : null;
    const resolvedCountry =
      geo && geo.name !== "Unknown" ? geo.name : countryRaw;
    const resolvedFlag = geo && geo.flag !== "🏳️" ? geo.flag : "";

    const validFeltLvl = sanitizeFeltLvl(body.feltLvl);
    const resolvedEvent =
      sanitizeSheetCell(body.event, 40) || resolveSubmissionEventYear(date);

    if (!String(process.env.APPS_SCRIPT_WEBHOOK_URL || "").trim()) {
      const upstreamOrigin = resolveUpstreamSubmitOrigin(req);
      if (upstreamOrigin) {
        try {
          const upstreamResp = await fetch(
            `${upstreamOrigin}/api/submit/send`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Origin: UPSTREAM_PRIMARY_SITE_ORIGIN,
              },
              body: JSON.stringify({
                sendId: rawSendId,
                challenge: rawChallenge,
                player: rawPlayer,
                division,
                date,
                event: resolvedEvent,
                videoUrl: finalVideoUrl,
                filmer: sanitizeSheetCell(body.filmer, 80),
                camera: sanitizeSheetCell(body.camera, 60),
                shoes: sanitizeSheetCell(body.shoes, 60),
                country: resolvedCountry,
                ...(validFeltLvl !== null ? { feltLvl: validFeltLvl } : {}),
                ...(typeof body.uploadToken === "string" && body.uploadToken.trim()
                  ? { uploadToken: body.uploadToken.trim().slice(0, 512) }
                  : {}),
              }),
              signal: AbortSignal.timeout(55_000),
            },
          );
          const upstreamJson = await parseUpstreamRelayPayload(
            upstreamResp,
            "Submission server is waking up. Tap Submit again in a few seconds.",
          );
          return res.status(upstreamResp.status).json(upstreamJson);
        } catch {
          return res.status(504).json({
            ok: false,
            error:
              "Timed out while saving your submission. Try again or share it in Apex Skool.",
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
      event: resolvedEvent,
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

    const uploadToken =
      typeof body.uploadToken === "string" ? body.uploadToken.trim() : "";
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
        error:
          "Too many submissions from this connection. Please wait a few minutes.",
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
    const leadSetters = sanitizeSheetCell(body.leadSetters, 200);
    const assistantSetters = sanitizeSheetCell(body.assistantSetters, 200);
    const firstSender =
      sanitizeSheetCell(body.firstSender, 80) ||
      leadSetters.split(",")[0]?.trim() ||
      "";
    const actorRl = submitActorRateLimiter.allow(
      `${clientIp}:${normalizeName(firstSender) || "anon"}`,
    );
    if (!actorRl.allowed) {
      res.setHeader("Retry-After", String(actorRl.retryAfterSec));
      return res.status(429).json({
        ok: false,
        error:
          "Too many submissions in a short time. Please wait a few minutes.",
      });
    }

    const rawDivision = String(body.division || "").trim().toUpperCase();
    const date = typeof body.date === "string" ? body.date.trim() : "";
    const rawVideoUrl =
      typeof body.videoUrl === "string" ? body.videoUrl.trim() : "";
    const optionalStartSec =
      typeof body.startSeconds === "number" && Number.isFinite(body.startSeconds)
        ? Math.max(0, Math.floor(body.startSeconds))
        : undefined;
    const rawLvl = Number(body.proposedLvl);
    const proposedLvl =
      Number.isFinite(rawLvl) && rawLvl >= 1 && rawLvl <= 100
        ? Math.round(rawLvl)
        : 0;

    if (!city || city.length < 2) {
      return res
        .status(400)
        .json({ ok: false, error: "Enter the Challenge city." });
    }
    if (!countryInput || countryInput.length < 2) {
      return res
        .status(400)
        .json({ ok: false, error: "Enter the Challenge country." });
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
      return res
        .status(400)
        .json({ ok: false, error: "Enter at least one Lead Setter." });
    }
    if (rawDivision !== "M" && rawDivision !== "F") {
      return res
        .status(400)
        .json({ ok: false, error: "Select M or F division." });
    }
    const division: "M" | "F" = rawDivision;
    if (!isValidSubmissionDate(date)) {
      return res
        .status(400)
        .json({ ok: false, error: "Enter a valid date (YYYY-MM-DD)." });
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
      typeof body.sendId === "string" &&
      /^CHL-[A-Z0-9]{4,12}$/.test(body.sendId.trim().toUpperCase())
        ? body.sendId.trim().toUpperCase()
        : createSubmissionId("challenge");

    const resolvedEvent =
      sanitizeSheetCell(body.event, 40) || resolveSubmissionEventYear(date);

    if (!String(process.env.APPS_SCRIPT_WEBHOOK_URL || "").trim()) {
      const upstreamOrigin = resolveUpstreamSubmitOrigin(req);
      if (upstreamOrigin) {
        try {
          const upstreamResp = await fetch(
            `${upstreamOrigin}/api/submit/challenge`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Origin: UPSTREAM_PRIMARY_SITE_ORIGIN,
              },
              body: JSON.stringify({
                sendId: rawSendId,
                city,
                state,
                country: resolvedCountry,
                coordinates: coords.formatted,
                description,
                ...(proposedLvl > 0 ? { proposedLvl } : {}),
                type,
                textures,
                leadSetters,
                assistantSetters,
                firstSender,
                division,
                date,
                event: resolvedEvent,
                videoUrl: finalVideoUrl,
                filmer: sanitizeSheetCell(body.filmer, 80),
                camera: sanitizeSheetCell(body.camera, 60),
                shoes: sanitizeSheetCell(body.shoes, 60),
                ...(typeof body.uploadToken === "string" && body.uploadToken.trim()
                  ? { uploadToken: body.uploadToken.trim().slice(0, 512) }
                  : {}),
              }),
              signal: AbortSignal.timeout(55_000),
            },
          );
          const upstreamJson = await parseUpstreamRelayPayload(
            upstreamResp,
            "Submission server is waking up. Tap Submit again in a few seconds.",
          );
          return res.status(upstreamResp.status).json(upstreamJson);
        } catch {
          return res.status(504).json({
            ok: false,
            error:
              "Timed out while saving your submission. Try again or share it in Apex Skool.",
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
      event: resolvedEvent,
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
      typeof relay.data.challengeName === "string" &&
      relay.data.challengeName.trim()
        ? relay.data.challengeName.trim().toUpperCase()
        : fallbackChallengeName;

    const uploadToken =
      typeof body.uploadToken === "string" ? body.uploadToken.trim() : "";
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
}
