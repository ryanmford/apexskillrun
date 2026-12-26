import type { SkillData } from "../types.ts";
import {
  INAUGURAL_SEASON_YEAR,
  normalizeName,
  parseMediaTimestampSeconds,
  resolveActiveSeasonYear,
} from "./asr-utils.ts";

export type VideoPlatform = "youtube" | "vimeo" | "instagram" | "gdrive" | "upload";

export interface NormalizedVideoProof {
  ok: true;
  platform: VideoPlatform;
  tier: "recommended" | "supported" | "drive";
  normalizedUrl: string;
  youtubeId?: string;
  startSeconds?: number;
  notice?: string;
  needsCanonicalExpand?: boolean;
}

export interface VideoProofError {
  ok: false;
  error: string;
}

export type VideoProofValidationResult = NormalizedVideoProof | VideoProofError;

/**
 * Resolves the configured API origin for submission endpoints so static GitHub Pages
 * builds can relay cleanly to a Node/Cloud Run API host via VITE_API_ORIGIN.
 */
export function getSubmitApiOrigin(): string {
  try {
    // Direct static dot-access is required for Vite's compile-time env replacement
    const raw = String(import.meta.env.VITE_API_ORIGIN || "").trim();
    if (!raw) return "";
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
    return parsed.origin;
  } catch {
    return "";
  }
}

export function getSubmitApiUrl(apiPath: string): string {
  const cleanPath = apiPath.startsWith("/") ? apiPath : `/${apiPath}`;
  const origin = getSubmitApiOrigin();
  return origin ? `${origin}${cleanPath}` : cleanPath;
}

/**
 * External submission relays (e.g. Render free-tier instances) can take 25–45s to wake
 * from idle sleep, whereas same-origin Express routes respond immediately.
 */
export function getSubmitRequestTimeoutMs(
  sameOriginMs = 25_000,
  externalOriginMs = 55_000,
): number {
  return getSubmitApiOrigin() ? externalOriginMs : sameOriginMs;
}


/**
 * Returns true on static GitHub Pages builds where no external Express API origin
 * (`VITE_API_ORIGIN`) has been configured, so the UI avoids doomed `/api/*` requests.
 */
export function isStaticDeployWithoutApi(): boolean {
  try {
    return String(import.meta.env.VITE_STATIC_DEPLOY || "").toLowerCase() === "true" && !getSubmitApiOrigin();
  } catch {
    return false;
  }
}

/**
 * Strictly allowlists Google Apps Script Web App URLs (`https://script.google.com/...`
 * or `https://script.googleusercontent.com/...`).
 */
export function isAllowedAppsScriptWebhookUrl(raw: string): boolean {
  try {
    const parsed = new URL(String(raw || "").trim());
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host === "script.google.com" || host === "script.googleusercontent.com";
  } catch {
    return false;
  }
}

/**
 * Resolves the optional direct-to-Google-Apps-Script Web App URL for zero-server
 * GitHub Pages deployments (links-only intake without Cloud Run).
 */
export function getDirectAppsScriptUrl(): string {
  try {
    const raw = String(import.meta.env.VITE_APPS_SCRIPT_WEBHOOK_URL || "").trim();
    if (!raw || !isAllowedAppsScriptWebhookUrl(raw)) return "";
    return raw;
  } catch {
    return "";
  }
}

/**
 * True when running on a static deploy without an Express API (`VITE_API_ORIGIN`),
 * but with a direct Google Apps Script webhook (`VITE_APPS_SCRIPT_WEBHOOK_URL`) configured.
 */
export function isDirectWebhookMode(): boolean {
  return Boolean(isStaticDeployWithoutApi() && getDirectAppsScriptUrl());
}

/**
 * Quick check for whether a pasted/shared URL or string points to Google Maps
 * (or raw lat, lng coordinates) rather than a video platform.
 */
export function isLikelyGoogleMapsLink(raw: string): boolean {
  const s = String(raw || "").trim();
  if (!s) return false;
  if (parseAndFormatCoordinates(s)) return true;
  const extracted = extractFirstUrlFromText(s) || s;
  return /maps\.app\.goo\.gl|goo\.gl\/maps|google\.com\/maps|maps\.google\.com/i.test(extracted);
}

export function getClientUploadPublicOrigin(): string | null {
  try {
    const raw = String(import.meta.env.VITE_UPLOAD_PUBLIC_ORIGIN || "").trim();
    if (!raw) return null;
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Extracts the first usable URL from dirty mobile share strings such as
 * "Check out this clip! https://youtube.com/shorts/LS8PR7rTSxk #parkour".
 */
export function extractFirstUrlFromText(raw: string): string {
  const text = String(raw || "").trim();
  if (!text) return "";

  const stripTrailing = (candidate: string) =>
    candidate.replace(/[.,!?;:'")\]}>]+$/g, "").trim();

  const httpMatch = text.match(/https?:\/\/[^\s<>"']+/i);
  if (httpMatch?.[0]) {
    return stripTrailing(httpMatch[0]);
  }

  const bareMatch = text.match(
    /\b(?:(?:www|m)\.)?(?:youtu\.be|youtube\.com|vimeo\.com|instagram\.com|drive\.google\.com|maps\.app\.goo\.gl|goo\.gl|maps\.google\.com|google\.com\/maps)[^\s<>"']*/i,
  );
  if (bareMatch?.[0]) {
    return stripTrailing(bareMatch[0]);
  }

  return "";
}

export interface SubmitCapabilities {
  directUpload: boolean;
  provider: "r2" | "gdrive" | null;
  publicOrigin: string | null;
  webhookConfigured: boolean | null;
  maxBytes: number;
  maxMb: number;
}

export const DEFAULT_SUBMIT_CAPABILITIES: SubmitCapabilities = {
  directUpload: false,
  provider: null,
  maxBytes: 250 * 1024 * 1024,
  maxMb: 250,
  publicOrigin: null,
  webhookConfigured: null,
};

const SUBMIT_CAPABILITIES_STORAGE_KEY = "asr_submit_capabilities_v1";
const SUBMIT_CAPABILITIES_TTL_MS = 24 * 60 * 60 * 1000;

interface StoredCapabilitiesEntry {
  origin: string;
  savedAt: number;
  data: SubmitCapabilities;
}

let memoryCapabilities: SubmitCapabilities | null = null;
let capabilitiesInFlight: Promise<SubmitCapabilities | null> | null = null;

function getCapabilitiesScopeOrigin(): string {
  const apiOrigin = getSubmitApiOrigin();
  if (apiOrigin) return apiOrigin;
  if (typeof window !== "undefined" && window.location?.origin) {
    return window.location.origin;
  }
  return "default";
}

export function __resetSubmitCapabilitiesCacheForTests(): void {
  memoryCapabilities = null;
  capabilitiesInFlight = null;
}

export function getCachedSubmitCapabilities(): {
  capabilities: SubmitCapabilities;
  isHydrated: boolean;
} {
  if (isStaticDeployWithoutApi()) {
    const staticCaps: SubmitCapabilities = {
      ...DEFAULT_SUBMIT_CAPABILITIES,
      webhookConfigured: isDirectWebhookMode(),
    };
    memoryCapabilities = staticCaps;
    return { capabilities: staticCaps, isHydrated: true };
  }

  if (memoryCapabilities) {
    return { capabilities: memoryCapabilities, isHydrated: true };
  }

  if (typeof window !== "undefined") {
    try {
      const raw = window.localStorage.getItem(SUBMIT_CAPABILITIES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as StoredCapabilitiesEntry;
        if (
          parsed &&
          parsed.origin === getCapabilitiesScopeOrigin() &&
          parsed.data &&
          typeof parsed.data.directUpload === "boolean" &&
          (!parsed.savedAt || Date.now() - parsed.savedAt < SUBMIT_CAPABILITIES_TTL_MS)
        ) {
          return { capabilities: parsed.data, isHydrated: true };
        }
      }
    } catch {
      // ignore storage errors
    }
  }

  // On any non-static deployment (same-origin Express or external API relay),
  // render the native camera-roll upload button optimistically on frame 0 rather than
  // flashing a disabled or link-only state during cold-start hydration.
  return {
    capabilities: {
      ...DEFAULT_SUBMIT_CAPABILITIES,
      directUpload: true,
    },
    isHydrated: false,
  };
}

/**
 * Safari 15 / older mobile WebView safe fetch timeout signal.
 * Uses native AbortSignal.timeout when available and falls back cleanly to AbortController.
 */
export function createTimeoutSignal(timeoutMs: number): AbortSignal | undefined {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    return AbortSignal.timeout(timeoutMs);
  }
  if (typeof AbortController !== "undefined") {
    const controller = new AbortController();
    setTimeout(() => {
      try {
        controller.abort();
      } catch {
        // ignore abort errors
      }
    }, timeoutMs);
    return controller.signal;
  }
  return undefined;
}

export function prefetchSubmitCapabilities(forceRefresh = false): Promise<SubmitCapabilities | null> {
  if (isStaticDeployWithoutApi()) {
    const staticCaps: SubmitCapabilities = {
      ...DEFAULT_SUBMIT_CAPABILITIES,
      webhookConfigured: isDirectWebhookMode(),
    };
    memoryCapabilities = staticCaps;
    return Promise.resolve(staticCaps);
  }

  if (!forceRefresh && memoryCapabilities) {
    return Promise.resolve(memoryCapabilities);
  }
  if (capabilitiesInFlight) {
    return capabilitiesInFlight;
  }

  const run = (async (): Promise<SubmitCapabilities | null> => {
    try {
      // Same-origin Express or external hosts (e.g. Render free tier) may take 30-55s to wake
      // from sleep; allow 60s and automatically retry once on transient wake-up timeout / 502-504.
      const timeoutMs = 60_000;
      const maxAttempts = 2;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          const resp = await fetch(getSubmitApiUrl("/api/submit/capabilities"), {
            method: "GET",
            signal: createTimeoutSignal(timeoutMs),
          });
          if (!resp.ok) {
            if (
              attempt < maxAttempts &&
              (resp.status === 502 || resp.status === 503 || resp.status === 504 || resp.status === 408)
            ) {
              await new Promise((r) => setTimeout(r, 1500));
              continue;
            }
            return null;
          }
          const json = (await resp.json().catch(() => null)) as Partial<SubmitCapabilities> | null;
          if (!json || typeof json.directUpload !== "boolean") return null;

          const next: SubmitCapabilities = {
            directUpload: json.directUpload,
            provider: json.provider ?? null,
            maxBytes:
              typeof json.maxBytes === "number"
                ? json.maxBytes
                : DEFAULT_SUBMIT_CAPABILITIES.maxBytes,
            maxMb: typeof json.maxMb === "number" ? json.maxMb : DEFAULT_SUBMIT_CAPABILITIES.maxMb,
            publicOrigin: typeof json.publicOrigin === "string" ? json.publicOrigin : null,
            webhookConfigured:
              typeof json.webhookConfigured === "boolean" ? json.webhookConfigured : null,
          };
          memoryCapabilities = next;

          if (typeof window !== "undefined") {
            try {
              if (next.directUpload) {
                const entry: StoredCapabilitiesEntry = {
                  origin: getCapabilitiesScopeOrigin(),
                  savedAt: Date.now(),
                  data: next,
                };
                window.localStorage.setItem(SUBMIT_CAPABILITIES_STORAGE_KEY, JSON.stringify(entry));
              } else {
                window.localStorage.removeItem(SUBMIT_CAPABILITIES_STORAGE_KEY);
              }
            } catch {
              // ignore storage quota errors
            }
          }

          return next;
        } catch {
          if (attempt < maxAttempts) {
            await new Promise((r) => setTimeout(r, 1500));
            continue;
          }
          return null;
        }
      }
      return null;
    } finally {
      capabilitiesInFlight = null;
    }
  })();

  capabilitiesInFlight = run;
  return run;
}

/**
 * Extracts a Google Drive file ID from standard share/view URLs.
 */
export function extractGoogleDriveFileId(rawUrl: string): string | null {
  try {
    const parsed = new URL(String(rawUrl || "").trim());
    if (parsed.hostname.toLowerCase() !== "drive.google.com") return null;
    const fileMatch = parsed.pathname.match(/^\/file\/d\/([a-zA-Z0-9_-]{10,120})/i);
    if (fileMatch?.[1]) return fileMatch[1];
    const idParam = parsed.searchParams.get("id");
    if (idParam && /^[a-zA-Z0-9_-]{10,120}$/.test(idParam)) return idParam;
    return null;
  } catch {
    return null;
  }
}

export interface UploadedClipMeta {
  url: string;
  fileName?: string;
  sizeBytes?: number;
  durationSec?: number;
  fps?: number;
  uploadToken?: string;
}

export interface LocalSubmissionReceipt {
  sendId: string;
  kind: "send" | "challenge";
  challengeName: string;
  playerName: string;
  division: "M" | "F";
  date: string;
  videoUrl: string;
  submittedAt: number;
  provisional?: boolean;
  hadPriorSend?: boolean;
  city?: string;
  stateProv?: string;
  country?: string;
  coordinates?: string;
  challengeType?: string;
  textures?: string;
  description?: string;
  proposedLvl?: number;
  leadSetters?: string;
  assistantSetters?: string;
  filmer?: string;
  shoes?: string;
  camera?: string;
  feltLvl?: number | null;
}

export interface SubmissionStatusEntry {
  status: "approved" | "pending" | "rejected";
  note?: string;
  challenge?: string;
  player?: string;
}

export const PENDING_SUBMISSIONS_STORAGE_KEY = "asr_pending_submissions_v1";
export const LAST_SUBMITTER_STORAGE_KEY = "asr_last_submitter_v1";
export const SUBMIT_DRAFT_STORAGE_KEY = "asr_submit_draft_v1";

const YOUTUBE_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;
const SHORT_MAP_HOSTS = new Set(["maps.app.goo.gl", "goo.gl"]);
const FULL_MAP_HOSTS = new Set([
  "google.com",
  "www.google.com",
  "maps.google.com",
  "m.google.com",
]);
const SOCIAL_REDIRECT_HOSTS = new Set([
  "instagram.com",
  "www.instagram.com",
  "m.instagram.com",
]);

/**
 * Formats a Date object as local YYYY-MM-DD (never UTC ISO slice) so evening
 * submissions in Americas/Pacific timezones do not drift into tomorrow's date.
 */
export function formatLocalIsoDate(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Generates a short human-readable submission reference ID (e.g. SND-4K92F1 or CHL-8M2P7X).
 */
export function createSubmissionId(kind: "send" | "challenge"): string {
  const prefix = kind === "challenge" ? "CHL" : "SND";
  const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  let code = "";
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    for (let i = 0; i < bytes.length; i++) {
      code += alphabet[bytes[i] % alphabet.length];
    }
  } else {
    for (let i = 0; i < 6; i++) {
      code += alphabet[Math.floor(Math.random() * alphabet.length)];
    }
  }
  return `${prefix}-${code}`;
}

/**
 * Collapses newlines, trims, bounds length, and prefixes spreadsheet formula
 * triggers (=, +, -, @, tab) with a leading apostrophe to prevent CSV/Sheets
 * formula injection.
 */
export function sanitizeSheetCell(
  value: unknown,
  maxLength: number = 300,
): string {
  if (value === null || value === undefined) return "";
  const cleaned = String(value)
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, maxLength);
  if (!cleaned) return "";
  if (/^[=+\-@]/.test(cleaned)) {
    return `'${cleaned}`;
  }
  return cleaned;
}

/**
 * Detects exact integer South Atlantic Ocean coordinate pairs (`lat in -12..-1`, `lng in -31..-1`)
 * produced when an ISO-8601 date string (`YYYY-MM-DD`, e.g. `2026-12-22` -> `-12, -22`) was
 * mis-parsed as an ISO 6709 coordinate. Every integer degree pair in this box lies in open ocean
 * (east of Brazil `-34.8°W`, west of Africa `+8.7°E`, away from Ascension `-7.94, -14.36`).
 */
export function isIsoDateArtifactOceanCoords(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat - Math.round(lat)) < 1e-6 &&
    Math.abs(lng - Math.round(lng)) < 1e-6 &&
    Math.round(lat) >= -12 &&
    Math.round(lat) <= -1 &&
    Math.round(lng) >= -31 &&
    Math.round(lng) <= -1
  );
}

/**
 * Validates and normalizes a `lat, lng` coordinate string.
 * Rejects out-of-bounds values, Null Island `(0, 0)`, and ISO-date ocean artifacts.
 */
export function parseAndFormatCoordinates(
  raw: string | null | undefined,
): { lat: number; lng: number; formatted: string } | null {
  if (!raw) return null;
  const cleaned = String(raw).trim();
  const match = cleaned.match(
    /^(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)$/,
  );
  if (!match) return null;
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180 ||
    (Math.abs(lat) < 1e-6 && Math.abs(lng) < 1e-6) ||
    isIsoDateArtifactOceanCoords(lat, lng)
  ) {
    return null;
  }
  return {
    lat,
    lng,
    formatted: `${lat.toFixed(6)}, ${lng.toFixed(6)}`,
  };
}

/**
 * Extracts coordinates from an expanded Google Maps URL (@lat,lng, !3d...!4d..., or q=lat,lng).
 */
export function extractCoordsFromMapsUrl(
  rawUrl: string,
): { lat: number; lng: number; formatted: string } | null {
  if (!rawUrl) return null;
  const s = String(rawUrl).trim();

  // Direct coordinate paste fallback
  const direct = parseAndFormatCoordinates(s);
  if (direct) return direct;

  // !3dLAT!4dLNG (exact place pin — multi-pin/directions URLs append the active place pin last)
  const bangMatches = Array.from(
    s.matchAll(/!3d(-?\d{1,2}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/g),
  );
  for (let i = bangMatches.length - 1; i >= 0; i--) {
    const bangMatch = bangMatches[i];
    const parsed = parseAndFormatCoordinates(`${bangMatch[1]}, ${bangMatch[2]}`);
    if (parsed) return parsed;
  }

  // Query parameters (?q=lat,lng or ?ll=lat,lng or ?query=lat,lng or destination=lat,lng)
  try {
    const parsedUrl = new URL(s);
    for (const key of ["q", "ll", "query", "destination", "center"]) {
      const val = parsedUrl.searchParams.get(key);
      if (val) {
        const parsed = parseAndFormatCoordinates(val);
        if (parsed) return parsed;
      }
    }
  } catch {
    // ignore URL parse error and fall through to regex
  }

  // Viewport @lat,lng,zoom
  const atMatch = s.match(/@(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)/);
  if (atMatch) {
    const parsed = parseAndFormatCoordinates(`${atMatch[1]}, ${atMatch[2]}`);
    if (parsed) return parsed;
  }

  return null;
}

/**
 * Checks whether a URL is a strictly allowlisted Google Maps link safe for server-side redirect expansion.
 */
export function isAllowedGoogleMapsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (SHORT_MAP_HOSTS.has(host)) return true;
    if (FULL_MAP_HOSTS.has(host)) {
      return (
        host === "maps.google.com" ||
        parsed.pathname.toLowerCase().startsWith("/maps")
      );
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Checks whether a URL is strictly on an allowlisted Instagram host safe
 * for bounded server-side redirect canonicalization.
 */
export function isAllowedSocialRedirectUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") return false;
    return SOCIAL_REDIRECT_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Validates and canonicalizes video proof URLs across our 4 allowlisted hosts
 * plus optional direct-upload public storage origin (R2):
 * YouTube (recommended), Vimeo (recommended), Instagram (supported),
 * Google Drive (raw upload fallback), and Direct Upload (R2).
 */
export function validateAndNormalizeVideoUrl(
  rawUrl: string,
  optionalStartSeconds?: number,
  allowedUploadOrigin?: string | null,
): VideoProofValidationResult {
  const extracted = extractFirstUrlFromText(rawUrl) || (rawUrl || "").trim();
  if (!extracted) {
    return { ok: false, error: "Paste a video link or upload a clip from your phone." };
  }

  if (/^(?:javascript|data|vbscript|file):/i.test(extracted)) {
    return {
      ok: false,
      error: "Only standard web links (https://) are allowed.",
    };
  }

  const withProtocol = /^https?:\/\//i.test(extracted)
    ? extracted
    : `https://${extracted}`;

  let parsed: URL;
  try {
    parsed = new URL(withProtocol);
  } catch {
    return {
      ok: false,
      error: "Paste a valid link from YouTube, Instagram, Vimeo, or Google Drive.",
    };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return {
      ok: false,
      error: "Only standard web links (https://) are allowed.",
    };
  }

  const host = parsed.hostname.toLowerCase().replace(/^m\./, "");
  const pathname = parsed.pathname.replace(/\/+$/, "");

  // 1. YouTube (Recommended)
  if (
    host === "youtu.be" ||
    host === "youtube.com" ||
    host === "www.youtube.com" ||
    host === "youtube-nocookie.com" ||
    host === "www.youtube-nocookie.com"
  ) {
    let ytId: string | null;
    let isShorts = false;

    if (host === "youtu.be") {
      ytId = pathname.split("/").filter(Boolean)[0] || null;
    } else if (pathname.startsWith("/shorts/")) {
      ytId = pathname.split("/")[2] || null;
      isShorts = true;
    } else if (pathname.startsWith("/embed/")) {
      ytId = pathname.split("/")[2] || null;
    } else if (pathname.startsWith("/live/")) {
      ytId = pathname.split("/")[2] || null;
    } else {
      ytId = parsed.searchParams.get("v");
    }

    if (!ytId || !YOUTUBE_ID_REGEX.test(ytId)) {
      return {
        ok: false,
        error: "Could not find a valid YouTube video ID in that link.",
      };
    }

    const urlStart =
      parseMediaTimestampSeconds(parsed.searchParams.get("t")) ??
      parseMediaTimestampSeconds(parsed.searchParams.get("start")) ??
      parseMediaTimestampSeconds(parsed.hash.replace(/^#/, ""));
    const startSec =
      typeof optionalStartSeconds === "number" &&
      Number.isFinite(optionalStartSeconds) &&
      optionalStartSeconds > 0
        ? Math.floor(optionalStartSeconds)
        : urlStart;

    const base = isShorts
      ? `https://youtube.com/shorts/${ytId}`
      : `https://www.youtube.com/watch?v=${ytId}`;
    const normalizedUrl =
      startSec && startSec > 0
        ? isShorts
          ? `https://www.youtube.com/watch?v=${ytId}&t=${startSec}s`
          : `${base}&t=${startSec}s`
        : base;

    return {
      ok: true,
      platform: "youtube",
      tier: "recommended",
      normalizedUrl,
      youtubeId: ytId,
      startSeconds: startSec,
    };
  }

  // 2. Vimeo (Recommended)
  if (
    host === "vimeo.com" ||
    host === "www.vimeo.com" ||
    host === "player.vimeo.com"
  ) {
    const match = pathname.match(/^\/(?:video\/)?(\d+)(?:\/|$)/i);
    if (!match?.[1]) {
      return { ok: false, error: "Could not find a valid Vimeo video ID." };
    }
    const startSec =
      typeof optionalStartSeconds === "number" && optionalStartSeconds > 0
        ? Math.floor(optionalStartSeconds)
        : parseMediaTimestampSeconds(parsed.hash.replace(/^#/, ""));
    const normalizedUrl =
      startSec && startSec > 0
        ? `https://vimeo.com/${match[1]}#t=${startSec}s`
        : `https://vimeo.com/${match[1]}`;
    return {
      ok: true,
      platform: "vimeo",
      tier: "recommended",
      normalizedUrl,
      startSeconds: startSec,
    };
  }

  // 3. Instagram (Supported — mobile /share/ links, direct /reel/, and /<user>/reel/)
  if (host === "instagram.com" || host === "www.instagram.com") {
    const igShareMatch = pathname.match(
      /^\/share\/(?:(reel|p|tv)\/)?([A-Za-z0-9_-]{4,})(?:\/|$)/i,
    );
    if (igShareMatch?.[2]) {
      const shareKind = igShareMatch[1] ? `${igShareMatch[1].toLowerCase()}/` : "";
      return {
        ok: true,
        platform: "instagram",
        tier: "supported",
        normalizedUrl: `https://www.instagram.com/share/${shareKind}${igShareMatch[2]}/`,
        notice:
          "Account must be Public. Instagram blocks in-app frame stepping — YouTube, Drive, or phone upload audits fastest.",
        needsCanonicalExpand: true,
      };
    }

    const igMatch = pathname.match(
      /^\/(?:[^/]+\/)?(reel|reels|p|tv)\/([A-Za-z0-9_-]+)(?:\/|$)/i,
    );
    if (igMatch?.[2]) {
      const kind = igMatch[1].toLowerCase() === "reels" ? "reel" : igMatch[1].toLowerCase();
      const shortcode = igMatch[2];
      return {
        ok: true,
        platform: "instagram",
        tier: "supported",
        normalizedUrl: `https://www.instagram.com/${kind}/${shortcode}/`,
        notice:
          "Account must be Public. Instagram blocks in-app frame stepping — YouTube, Drive, or phone upload audits fastest.",
      };
    }

    return {
      ok: false,
      error: "Paste a direct Instagram Reel, Post, or Share link (instagram.com/reel/... or /share/...).",
    };
  }

  // 4. Reject TikTok explicitly with clear athlete-friendly guidance
  if (
    host === "tiktok.com" ||
    host === "www.tiktok.com" ||
    host === "vm.tiktok.com" ||
    host === "vt.tiktok.com"
  ) {
    return {
      ok: false,
      error:
        "TikTok links aren't accepted. Upload the clip from your phone or use YouTube, Instagram, Vimeo, or Google Drive.",
    };
  }

  // 5. Google Drive (Raw Upload Fallback)
  if (host === "drive.google.com") {
    const fileMatch = pathname.match(/^\/file\/d\/([a-zA-Z0-9_-]+)/i);
    const idParam = parsed.searchParams.get("id");
    const fileId = fileMatch?.[1] || (idParam && /^[a-zA-Z0-9_-]{10,}$/.test(idParam) ? idParam : null);
    if (!fileId) {
      return {
        ok: false,
        error: "Paste a direct Google Drive file link (drive.google.com/file/d/...), not a folder.",
      };
    }
    return {
      ok: true,
      platform: "gdrive",
      tier: "drive",
      normalizedUrl: `https://drive.google.com/file/d/${fileId}/view`,
      notice: "Set sharing to 'Anyone with the link' (or upload into the ASR Drive folder).",
    };
  }

  // 6. Direct uploaded clip on our configured public upload origin (e.g. Cloudflare R2)
  const effectiveUploadOrigin = allowedUploadOrigin ?? getClientUploadPublicOrigin();
  if (
    effectiveUploadOrigin &&
    parsed.protocol === "https:" &&
    parsed.origin.toLowerCase() === effectiveUploadOrigin.toLowerCase() &&
    /\.(mp4|mov|webm|m4v)$/i.test(pathname)
  ) {
    return {
      ok: true,
      platform: "upload",
      tier: "recommended",
      normalizedUrl: `${parsed.origin}${pathname}`,
    };
  }

  return {
    ok: false,
    error: "Use a YouTube, Instagram, Vimeo, or Google Drive link.",
  };
}

/**
 * Predicts the next sequential `<CITY> <N>` challenge name from live `masterSkillList`
 * so setters see an immediate preview before admin confirmation.
 */
export function suggestNextCityChallengeName(
  city: string,
  masterSkillList: SkillData[] = [],
): string {
  const cleanCity = (city || "")
    .replace(/[\r\n\t]+/g, " ")
    .trim()
    .toUpperCase();
  if (!cleanCity) return "";

  let maxNum = 0;
  const escaped = cleanCity.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`^${escaped}\\s+(\\d+)$`, "i");

  for (const item of masterSkillList) {
    const name = String(item?.name || "").trim();
    const m = name.match(pattern);
    if (m?.[1]) {
      const n = parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `${cleanCity} ${maxNum + 1}`;
}

const US_CA_REGION_ABBREVS: Record<string, string> = {
  AL: "Alabama",
  AK: "Alaska",
  AZ: "Arizona",
  AR: "Arkansas",
  CA: "California",
  CO: "Colorado",
  CT: "Connecticut",
  DE: "Delaware",
  FL: "Florida",
  GA: "Georgia",
  HI: "Hawaii",
  ID: "Idaho",
  IL: "Illinois",
  IN: "Indiana",
  IA: "Iowa",
  KS: "Kansas",
  KY: "Kentucky",
  LA: "Louisiana",
  ME: "Maine",
  MD: "Maryland",
  MA: "Massachusetts",
  MI: "Michigan",
  MN: "Minnesota",
  MS: "Mississippi",
  MO: "Missouri",
  MT: "Montana",
  NE: "Nebraska",
  NV: "Nevada",
  NH: "New Hampshire",
  NJ: "New Jersey",
  NM: "New Mexico",
  NY: "New York",
  NC: "North Carolina",
  ND: "North Dakota",
  OH: "Ohio",
  OK: "Oklahoma",
  OR: "Oregon",
  PA: "Pennsylvania",
  RI: "Rhode Island",
  SC: "South Carolina",
  SD: "South Dakota",
  TN: "Tennessee",
  TX: "Texas",
  UT: "Utah",
  VT: "Vermont",
  VA: "Virginia",
  WA: "Washington",
  WV: "West Virginia",
  WI: "Wisconsin",
  WY: "Wyoming",
  DC: "District of Columbia",
  AB: "Alberta",
  BC: "British Columbia",
  MB: "Manitoba",
  NB: "New Brunswick",
  NL: "Newfoundland and Labrador",
  NS: "Nova Scotia",
  NT: "Northwest Territories",
  NU: "Nunavut",
  ON: "Ontario",
  PE: "Prince Edward Island",
  QC: "Quebec",
  SK: "Saskatchewan",
  YT: "Yukon",
};

function toSmartTitleCase(raw: string): string {
  const s = String(raw || "").trim();
  if (!s) return "";
  const hasLower = /\p{Ll}/u.test(s);
  const hasUpper = /\p{Lu}/u.test(s);
  // Preserve intentional mixed casing like "McLean", "Joinville-le-Pont", or "Évry-Courcouronnes"
  if (hasLower && hasUpper) return s;
  return s.toLowerCase().replace(/(^|[\s\-'/(])(\p{Ll})/gu, (_m, sep: string, ch: string) => {
    return `${sep}${ch.toUpperCase()}`;
  });
}

/**
 * Normalizes setter-submitted city, state/province, and country values so the sheet stays clean:
 * - Expands US/Canada 2-letter abbreviations ("CO" -> "Colorado", "BC" -> "British Columbia")
 * - Fixes all-lowercase / all-caps city & state names ("denver" -> "Denver")
 * - Normalizes country casing ("FRANCE" -> "France", keeping "USA" / "UK" / "UAE")
 */
export function normalizeLocationFields(input: {
  city?: string;
  state?: string;
  country?: string;
}): { city: string; state: string; country: string } {
  const cleanCity = toSmartTitleCase(String(input.city || "").trim());

  const rawState = String(input.state || "").trim();
  let cleanState = rawState;
  if (rawState) {
    const upperState = rawState.toUpperCase();
    cleanState = US_CA_REGION_ABBREVS[upperState] || toSmartTitleCase(rawState);
  }

  const rawCountry = String(input.country || "").trim();
  let cleanCountry = rawCountry;
  if (rawCountry) {
    const upperCountry = rawCountry.toUpperCase();
    if (
      upperCountry === "USA" ||
      upperCountry === "US" ||
      upperCountry === "UNITED STATES" ||
      upperCountry === "UNITED STATES OF AMERICA"
    ) {
      cleanCountry = "USA";
    } else if (upperCountry === "UK" || upperCountry === "UNITED KINGDOM") {
      cleanCountry = "UK";
    } else if (upperCountry === "UAE") {
      cleanCountry = "UAE";
    } else {
      cleanCountry = toSmartTitleCase(rawCountry);
    }
  }

  return { city: cleanCity, state: cleanState, country: cleanCountry };
}

function boundedLevenshtein(a: string, b: string, maxDist: number): number {
  const lenA = a.length;
  const lenB = b.length;
  if (Math.abs(lenA - lenB) > maxDist) return maxDist + 1;
  if (lenA === 0) return lenB;
  if (lenB === 0) return lenA;

  let prev = new Array<number>(lenB + 1);
  let curr = new Array<number>(lenB + 1);
  for (let j = 0; j <= lenB; j++) prev[j] = j;

  for (let i = 1; i <= lenA; i++) {
    curr[0] = i;
    let rowMin = i;
    const chA = a.charCodeAt(i - 1);
    for (let j = 1; j <= lenB; j++) {
      const cost = chA === b.charCodeAt(j - 1) ? 0 : 1;
      const val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[lenB];
}

/**
 * Detects likely spelling typos (within 1-2 edits) against the existing player roster
 * so athletes don't accidentally create fractured duplicate profiles.
 */
export function findClosestPlayerMatch<T extends { name: string; sends?: number }>(
  rawName: string,
  players: T[],
): T | null {
  const norm = normalizeName(rawName);
  if (!norm || norm.length < 4) return null;

  const maxDist = norm.length >= 7 ? 2 : 1;
  let best: T | null = null;
  let bestDist = maxDist + 1;
  let bestSends = -1;

  for (const p of players) {
    const pNorm = normalizeName(p.name);
    if (!pNorm) continue;
    if (pNorm === norm) return null; // Exact match already handled
    const dist = boundedLevenshtein(norm, pNorm, maxDist);
    if (dist <= maxDist) {
      const sends = p.sends || 0;
      if (dist < bestDist || (dist === bestDist && sends > bestSends)) {
        best = p;
        bestDist = dist;
        bestSends = sends;
      }
    }
  }

  return best;
}

/**
 * Validates ISO YYYY-MM-DD date strings within reasonable league bounds (2015 to tomorrow).
 */
export function isValidSubmissionDate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [y, m, d] = dateStr.split("-").map(Number);
  const parsed = new Date(Date.UTC(y, m - 1, d));
  if (
    parsed.getUTCFullYear() !== y ||
    parsed.getUTCMonth() !== m - 1 ||
    parsed.getUTCDate() !== d
  ) {
    return false;
  }
  const nowPlusTwoDays = Date.now() + 2 * 24 * 60 * 60 * 1000;
  const minTime = Date.UTC(2015, 0, 1);
  const ts = parsed.getTime();
  return ts >= minTime && ts <= nowPlusTwoDays;
}

/**
 * Derives the LIVE FEED `Event` year tag (e.g. "2026", "2027") from a validated
 * `YYYY-MM-DD` submission date, clamped to `[INAUGURAL_SEASON_YEAR, activeSeasonYear]`
 * so historical pre-2026 backfills do not invent pre-league season tags while
 * New Year rollovers tag 2027+ sends automatically.
 */
export function resolveSubmissionEventYear(
  dateStr: string,
  now: Date = new Date(),
): string {
  const maxYear = resolveActiveSeasonYear(now);
  const yearPrefix = Number(String(dateStr || "").slice(0, 4));
  if (
    Number.isFinite(yearPrefix) &&
    yearPrefix >= INAUGURAL_SEASON_YEAR &&
    yearPrefix <= maxYear + 1
  ) {
    return String(Math.min(yearPrefix, maxYear));
  }
  return String(maxYear);
}

/**
 * Builds the 1-tap Apex Skool post template after an in-app submission so players/setters
 * can share their clip for faster audit, LVL calibration, and community discussion.
 */
export function buildPostSubmitSkoolTemplate(params: {
  kind: "send" | "challenge";
  sendId: string;
  challengeName: string;
  playerName: string;
  videoUrl: string;
  date: string;
  lvl?: number;
  feltLvl?: number | null;
  location?: string;
  description?: string;
}): string {
  if (params.kind === "challenge") {
    const lines = [
      `NEW CHALLENGE SUBMITTED — ${params.challengeName}`,
      `Submission ID: ${params.sendId}`,
      params.location ? `Location: ${params.location}` : null,
      params.lvl ? `Proposed Level: LVL ${Math.round(params.lvl)}` : null,
      params.description ? `Line: ${params.description}` : null,
      `Setter / 1st Send: ${params.playerName} (${params.date})`,
      `Video Proof: ${params.videoUrl}`,
      `Open for audit & LVL feedback.`,
    ];
    return lines.filter(Boolean).join("\n");
  }

  const validFelt =
    typeof params.feltLvl === "number" &&
    Number.isFinite(params.feltLvl) &&
    params.feltLvl >= 1 &&
    params.feltLvl <= 100
      ? Math.round(params.feltLvl)
      : null;

  const lines = [
    `SEND SUBMITTED — ${params.challengeName}${params.lvl ? ` (LVL ${Math.round(params.lvl)})` : ""}`,
    `Submission ID: ${params.sendId}`,
    `Player: ${params.playerName}`,
    `Date: ${params.date}`,
    params.location ? `Location: ${params.location}` : null,
    validFelt !== null ? `Repeater LVL Vote: LVL ${validFelt}` : null,
    `Video Proof: ${params.videoUrl}`,
  ];
  return lines.filter(Boolean).join("\n");
}

/**
 * Reads local pending submission receipts stored on this browser.
 */
export function loadLocalReceipts(): LocalSubmissionReceipt[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(PENDING_SUBMISSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Keep receipts for up to 30 days
    const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
    return parsed
      .filter(
        (r): r is LocalSubmissionReceipt =>
          Boolean(r && typeof r.sendId === "string" && typeof r.challengeName === "string") &&
          (!r.submittedAt || r.submittedAt >= cutoff),
      )
      .slice(0, 20);
  } catch {
    return [];
  }
}

export function saveLocalReceipt(receipt: LocalSubmissionReceipt): LocalSubmissionReceipt[] {
  const existing = loadLocalReceipts().filter((r) => r.sendId !== receipt.sendId);
  const next = [receipt, ...existing].slice(0, 20);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(PENDING_SUBMISSIONS_STORAGE_KEY, JSON.stringify(next));
      window.dispatchEvent(new CustomEvent("asr:receipts-updated"));
    } catch {
      // ignore storage errors
    }
  }
  return next;
}

export function removeLocalReceipt(sendId: string): LocalSubmissionReceipt[] {
  const next = loadLocalReceipts().filter((r) => r.sendId !== sendId);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(PENDING_SUBMISSIONS_STORAGE_KEY, JSON.stringify(next));
      window.dispatchEvent(new CustomEvent("asr:receipts-updated"));
    } catch {
      // ignore storage errors
    }
  }
  return next;
}

export const SESSION_FILMER_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours (same-day training / jam buddy)

export interface LastSubmitterPrefs {
  playerName: string;
  division: "M" | "F";
  country?: string;
  shoes?: string;
  camera?: string;
  filmer?: string;
  filmerSavedAt?: number;
}

export function loadLastSubmitter(
  nowMs: number = Date.now(),
): LastSubmitterPrefs | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(LAST_SUBMITTER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.playerName === "string" && parsed.playerName.trim()) {
      const cleanShoes =
        typeof parsed.shoes === "string" && parsed.shoes.trim()
          ? parsed.shoes.trim()
          : undefined;
      const cleanCamera =
        typeof parsed.camera === "string" && parsed.camera.trim()
          ? parsed.camera.trim()
          : undefined;
      const rawFilmer =
        typeof parsed.filmer === "string" && parsed.filmer.trim()
          ? parsed.filmer.trim()
          : undefined;
      const filmerSavedAt =
        typeof parsed.filmerSavedAt === "number" &&
        Number.isFinite(parsed.filmerSavedAt)
          ? parsed.filmerSavedAt
          : undefined;
      const filmerFresh =
        Boolean(rawFilmer) &&
        typeof filmerSavedAt === "number" &&
        nowMs - filmerSavedAt >= 0 &&
        nowMs - filmerSavedAt <= SESSION_FILMER_TTL_MS;

      return {
        playerName: parsed.playerName.trim(),
        division: parsed.division === "F" ? "F" : "M",
        country: typeof parsed.country === "string" ? parsed.country : undefined,
        ...(cleanShoes ? { shoes: cleanShoes } : {}),
        ...(cleanCamera ? { camera: cleanCamera } : {}),
        ...(filmerFresh && rawFilmer ? { filmer: rawFilmer, filmerSavedAt } : {}),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveLastSubmitter(prefs: LastSubmitterPrefs): void {
  if (typeof window === "undefined") return;
  try {
    const prev = loadLastSubmitter();
    const shoes =
      prefs.shoes !== undefined
        ? prefs.shoes.trim() || undefined
        : prev?.shoes;
    const camera =
      prefs.camera !== undefined
        ? prefs.camera.trim() || undefined
        : prev?.camera;
    const nextFilmer =
      prefs.filmer !== undefined
        ? prefs.filmer.trim() || undefined
        : prev?.filmer;
    const nextFilmerSavedAt = nextFilmer
      ? prefs.filmer !== undefined
        ? (prefs.filmerSavedAt ?? Date.now())
        : prev?.filmerSavedAt
      : undefined;

    const merged: LastSubmitterPrefs = {
      playerName: prefs.playerName.trim(),
      division: prefs.division === "F" ? "F" : "M",
      ...(prefs.country ? { country: prefs.country } : {}),
      ...(shoes ? { shoes } : {}),
      ...(camera ? { camera } : {}),
      ...(nextFilmer && nextFilmerSavedAt
        ? { filmer: nextFilmer, filmerSavedAt: nextFilmerSavedAt }
        : {}),
    };
    window.localStorage.setItem(LAST_SUBMITTER_STORAGE_KEY, JSON.stringify(merged));
  } catch {
    // ignore storage errors
  }
}

/**
 * Strips any trailing `(PENDING)` marker from unverified challenge names so receipts
 * seamlessly link and match once the challenge goes live on its canonical slug.
 */
export function stripPendingChallengeSuffix(
  name: string | undefined | null,
): string {
  return String(name || "")
    .replace(/\s*\(PENDING\)\s*$/i, "")
    .trim();
}

/**
 * Checks if a local receipt has already been verified in live snapshot data
 * (either via matching `sendId` status map or matching `(playerName, challengeName)` in history).
 */
export function resolveReceiptStatus(
  receipt: LocalSubmissionReceipt,
  submissionStatuses?: Record<string, SubmissionStatusEntry>,
  isVerifiedInSkillRecords?: boolean,
): { state: "pending" | "approved" | "rejected"; note?: string; challengeName?: string } {
  const entry = submissionStatuses?.[receipt.sendId];
  const rawEntryChallenge = String(entry?.challenge || "").trim();
  const isStillProvisionalPending = /\(PENDING\)\s*$/i.test(rawEntryChallenge);
  const cleanedChallenge = isStillProvisionalPending
    ? ""
    : stripPendingChallengeSuffix(rawEntryChallenge);
  const resolvedChallenge =
    cleanedChallenge &&
    normalizeName(cleanedChallenge) !== normalizeName(receipt.challengeName)
      ? cleanedChallenge
      : undefined;
  if (entry?.status === "rejected") {
    return {
      state: "rejected",
      ...(entry.note !== undefined ? { note: entry.note } : {}),
      ...(resolvedChallenge ? { challengeName: resolvedChallenge } : {}),
    };
  }
  if (entry?.status === "approved") {
    return {
      state: "approved",
      ...(entry.note !== undefined ? { note: entry.note } : {}),
      ...(resolvedChallenge ? { challengeName: resolvedChallenge } : {}),
    };
  }
  if (entry?.status === "pending") {
    return {
      state: "pending",
      ...(entry.note !== undefined ? { note: entry.note } : {}),
      ...(resolvedChallenge ? { challengeName: resolvedChallenge } : {}),
    };
  }
  if (!receipt.hadPriorSend && isVerifiedInSkillRecords) {
    return { state: "approved" };
  }
  return { state: "pending" };
}

/**
 * Helper for matching a receipt against a specific challenge page name.
 */
export function matchesChallengeReceipt(
  receipt: LocalSubmissionReceipt,
  challengeName: string,
): boolean {
  return (
    normalizeName(stripPendingChallengeSuffix(receipt.challengeName)) ===
    normalizeName(stripPendingChallengeSuffix(challengeName))
  );
}

export interface ReceiptSummaryCounts {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
  latestDisplayName?: string;
  latestApprovedName?: string;
  latestPendingName?: string;
}

export function summarizeReceipts(
  receipts: LocalSubmissionReceipt[],
  submissionStatuses?: Record<string, SubmissionStatusEntry>,
  skillRunsHistory?: Record<string, Array<{ pKey?: string }>>,
  lbAT?: { M?: Record<string, Record<string, unknown>>; F?: Record<string, Record<string, unknown>> },
): ReceiptSummaryCounts {
  let pending = 0;
  let approved = 0;
  let rejected = 0;
  let latestDisplayName: string | undefined;
  let latestApprovedName: string | undefined;
  let latestPendingName: string | undefined;

  for (const r of receipts) {
    const preStatus = resolveReceiptStatus(r, submissionStatuses, false);
    const effectiveName =
      stripPendingChallengeSuffix(preStatus.challengeName || r.challengeName) ||
      r.challengeName;
    const upperC = effectiveName.toUpperCase();
    const pKey = normalizeName(r.playerName);
    const history = skillRunsHistory?.[upperC] || [];
    const lbM = lbAT?.M?.[upperC];
    const lbF = lbAT?.F?.[upperC];
    const verifiedByHistory =
      history.some((h) => h.pKey === pKey) ||
      Boolean(lbM && lbM[pKey] !== undefined) ||
      Boolean(lbF && lbF[pKey] !== undefined);
    const status = resolveReceiptStatus(r, submissionStatuses, verifiedByHistory);
    const displayName =
      stripPendingChallengeSuffix(status.challengeName || effectiveName) ||
      effectiveName;
    if (!latestDisplayName) latestDisplayName = displayName;
    if (status.state === "approved") {
      approved++;
      if (!latestApprovedName) latestApprovedName = displayName;
    } else if (status.state === "rejected") {
      rejected++;
    } else {
      pending++;
      if (!latestPendingName) latestPendingName = displayName;
    }
  }

  return {
    total: receipts.length,
    pending,
    approved,
    rejected,
    latestDisplayName,
    latestApprovedName,
    latestPendingName,
  };
}

export function parseCommaSeparatedTokens(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of String(raw || "").split(",")) {
    const clean = part.replace(/\s+/g, " ").trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

export function hasCommaSeparatedToken(raw: string, token: string): boolean {
  const target = String(token || "").replace(/\s+/g, " ").trim().toLowerCase();
  if (!target) return false;
  return parseCommaSeparatedTokens(raw).some((item) => item.toLowerCase() === target);
}

export function toggleCommaSeparatedToken(
  raw: string,
  token: string,
  maxLen = 160,
): string {
  const cleanToken = String(token || "").replace(/,/g, " ").replace(/\s+/g, " ").trim();
  if (!cleanToken) return parseCommaSeparatedTokens(raw).join(", ").slice(0, maxLen);
  const existing = parseCommaSeparatedTokens(raw);
  const targetKey = cleanToken.toLowerCase();
  const hasToken = existing.some((item) => item.toLowerCase() === targetKey);
  const nextTokens = hasToken
    ? existing.filter((item) => item.toLowerCase() !== targetKey)
    : [...existing, cleanToken];

  const fitted: string[] = [];
  for (const item of nextTokens) {
    const candidate = fitted.length > 0 ? `${fitted.join(", ")}, ${item}` : item;
    if (candidate.length <= maxLen) {
      fitted.push(item);
    }
  }
  return fitted.join(", ");
}

export interface SubmitFormDraft {
  savedAt: number;
  mode: "send" | "challenge";
  challengeStep?: 1 | 2 | 3;
  // Send fields
  selectedChallengeName?: string;
  selectedChallengeLvl?: number;
  selectedChallengeLocation?: string;
  playerName?: string;
  division?: "M" | "F" | "";
  playerCountry?: string;
  videoUrl?: string;
  sendUploadedMeta?: UploadedClipMeta | null;
  startAtText?: string;
  sendDate?: string;
  filmer?: string;
  shoes?: string;
  camera?: string;
  feltLvl?: number | null;
  // Challenge fields
  coordsInput?: string;
  city?: string;
  stateProv?: string;
  country?: string;
  challengeType?: string;
  textures?: string;
  description?: string;
  proposedLvl?: number | null;
  leadSetters?: string;
  assistantSetters?: string;
  firstSender?: string;
  firstSenderDivision?: "M" | "F" | "";
  challengeVideoUrl?: string;
  challengeUploadedMeta?: UploadedClipMeta | null;
  challengeStartAtText?: string;
  dateSet?: string;
  challengeFilmer?: string;
}

export function loadSubmitDraft(): SubmitFormDraft | null {
  if (typeof window === "undefined") return null;
  try {
    const raw =
      window.localStorage.getItem(SUBMIT_DRAFT_STORAGE_KEY) ||
      window.sessionStorage.getItem(SUBMIT_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SubmitFormDraft;
    if (!parsed || typeof parsed !== "object") return null;
    // Expire drafts after 6 hours
    if (parsed.savedAt && Date.now() - parsed.savedAt > 6 * 60 * 60 * 1000) {
      window.localStorage.removeItem(SUBMIT_DRAFT_STORAGE_KEY);
      window.sessionStorage.removeItem(SUBMIT_DRAFT_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveSubmitDraft(draft: SubmitFormDraft): void {
  if (typeof window === "undefined") return;
  try {
    const serialized = JSON.stringify(draft);
    window.localStorage.setItem(SUBMIT_DRAFT_STORAGE_KEY, serialized);
  } catch {
    try {
      window.sessionStorage.setItem(SUBMIT_DRAFT_STORAGE_KEY, JSON.stringify(draft));
    } catch {
      // ignore storage errors
    }
  }
}

export function clearSubmitDraft(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(SUBMIT_DRAFT_STORAGE_KEY);
    window.sessionStorage.removeItem(SUBMIT_DRAFT_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}
