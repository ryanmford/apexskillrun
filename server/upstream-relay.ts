import crypto from "crypto";
import type express from "express";
import { normalizeOrigin } from "../src/lib/asr-seo.ts";
import {
  isPrivateOrLoopbackHost,
  resolveTrustedRequestOrigin,
} from "../src/lib/server-utils.ts";
import {
  isAllowedSocialRedirectUrl,
  validateAndNormalizeVideoUrl,
} from "../src/lib/submission-utils.ts";
import { getDirectUploadCapabilities } from "../src/lib/direct-upload.ts";
import { constantTimeTokenMatch } from "./rate-limit.ts";

export const DEFAULT_UPSTREAM_SUBMIT_ORIGIN = "https://apexskillrun.onrender.com";
export const UPSTREAM_PRIMARY_SITE_ORIGIN = "https://apexskillrun.com";

const CHUNK_RELAY_SEED = String(
  process.env.APPS_SCRIPT_SECRET ||
    process.env.R2_SECRET_ACCESS_KEY ||
    process.env.GDRIVE_CLIENT_SECRET ||
    "",
).trim();
const CHUNK_RELAY_SECRET = CHUNK_RELAY_SEED
  ? crypto
      .createHmac("sha256", CHUNK_RELAY_SEED)
      .update("asr-chunk-relay-v1")
      .digest()
  : crypto.randomBytes(32);
const CHUNK_RELAY_TTL_MS = 60 * 60_000;
const UPSTREAM_CAPABILITIES_TTL_MS = 5 * 60_000;

export interface UpstreamCapabilitiesSnapshot {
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
let upstreamCapabilitiesInFlight: Promise<
  UpstreamCapabilitiesSnapshot["data"] | null
> | null = null;

export async function parseUpstreamRelayPayload(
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

export function resolveUpstreamSubmitOrigin(
  req?: express.Request,
): string | null {
  if (
    process.env.DISABLE_UPSTREAM_SUBMIT_RELAY === "1" ||
    Boolean(process.env.RENDER) ||
    Boolean(process.env.VITEST)
  ) {
    return null;
  }
  const candidate = normalizeOrigin(
    String(
      process.env.UPSTREAM_SUBMIT_ORIGIN || DEFAULT_UPSTREAM_SUBMIT_ORIGIN,
    ).trim(),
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

    const appUrlOrigin = normalizeOrigin(
      String(process.env.APP_URL || "").trim(),
    );
    if (
      appUrlOrigin &&
      new URL(appUrlOrigin).host.toLowerCase() === upstreamHost
    ) {
      return null;
    }

    return parsed.origin;
  } catch {
    return null;
  }
}

export function isValidGoogleDriveUploadSessionUrl(rawUrl: string): boolean {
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

export function signChunkRelayToken(uploadUrl: string): string {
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

export function verifyChunkRelayToken(token: string): string | null {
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
    const decoded = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf-8"),
    ) as {
      u?: unknown;
      exp?: unknown;
    };
    if (typeof decoded.u !== "string" || typeof decoded.exp !== "number") {
      return null;
    }
    if (Date.now() > decoded.exp) return null;
    if (!isValidGoogleDriveUploadSessionUrl(decoded.u)) return null;
    return decoded.u;
  } catch {
    return null;
  }
}

export async function getUpstreamSubmitCapabilities(
  upstreamOrigin: string,
): Promise<UpstreamCapabilitiesSnapshot["data"] | null> {
  if (
    upstreamCapabilitiesCache &&
    upstreamCapabilitiesCache.origin === upstreamOrigin &&
    Date.now() - upstreamCapabilitiesCache.fetchedAt <
      UPSTREAM_CAPABILITIES_TTL_MS
  ) {
    return upstreamCapabilitiesCache.data;
  }
  if (upstreamCapabilitiesInFlight) {
    return upstreamCapabilitiesInFlight;
  }

  const run = (async (): Promise<
    UpstreamCapabilitiesSnapshot["data"] | null
  > => {
    try {
      const resp = await fetch(`${upstreamOrigin}/api/submit/capabilities`, {
        method: "GET",
        headers: { Origin: UPSTREAM_PRIMARY_SITE_ORIGIN },
        signal: AbortSignal.timeout(60_000),
      });
      if (!resp.ok) return upstreamCapabilitiesCache?.data ?? null;
      const json = (await resp.json().catch(() => null)) as Record<
        string,
        unknown
      > | null;
      if (!json || typeof json.directUpload !== "boolean") {
        return upstreamCapabilitiesCache?.data ?? null;
      }
      const fallbackCaps = getDirectUploadCapabilities();
      const data: UpstreamCapabilitiesSnapshot["data"] = {
        webhookConfigured: Boolean(json.webhookConfigured),
        directUpload: json.directUpload,
        provider:
          json.provider === "gdrive" || json.provider === "r2"
            ? json.provider
            : null,
        publicOrigin:
          typeof json.publicOrigin === "string" ? json.publicOrigin : null,
        maxBytes:
          typeof json.maxBytes === "number"
            ? json.maxBytes
            : fallbackCaps.maxBytes,
        maxMb:
          typeof json.maxMb === "number" ? json.maxMb : fallbackCaps.maxMb,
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

export function isAllowedAppsScriptUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    return (
      host === "script.google.com" || host === "script.googleusercontent.com"
    );
  } catch {
    return false;
  }
}

export async function verifyYouTubeReachable(
  youtubeId: string,
): Promise<{ ok: boolean; error?: string }> {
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
}

// Best-effort SSRF-safe canonicalization for mobile Instagram /share/ links
export async function tryCanonicalizeSocialVideoUrl(
  rawUrl: string,
): Promise<string> {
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
}

export async function forwardToAppsScript(
  payload: Record<string, unknown>,
): Promise<
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; status: number; code?: string; error: string }
> {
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
      error:
        "Submission service is temporarily unavailable. Please try again shortly.",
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
      if (
        rawParsed &&
        typeof rawParsed === "object" &&
        !Array.isArray(rawParsed)
      ) {
        parsed = rawParsed as Record<string, unknown>;
      }
    } catch {
      parsed = null;
    }
    if (!parsed) {
      // Apps Script frequently returns HTTP 200 HTML pages on auth/quota/deployment faults
      console.error(
        "Apps Script returned non-JSON response:",
        resp.status,
        text.slice(0, 240),
      );
      return {
        ok: false,
        status: 502,
        error:
          "Couldn't save right now. Try again in a moment or share it in Apex Skool.",
      };
    }
    if (!resp.ok || parsed.status !== "ok") {
      const msg =
        typeof parsed.message === "string" && parsed.message.trim()
          ? parsed.message.trim().slice(0, 180)
          : "Could not save your submission right now. Try again shortly.";
      return {
        ok: false,
        status: resp.ok && parsed.status === "error" ? 400 : 502,
        error: msg,
      };
    }
    return { ok: true, data: parsed };
  } catch (err) {
    console.error("Apps Script Relay Error:", err);
    return {
      ok: false,
      status: 504,
      error:
        "Timed out while saving your submission. Try again or share it in Apex Skool.",
    };
  }
}
