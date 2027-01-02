import crypto from "crypto";

export function escapeHtml(str: string): string {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const TRUSTED_CUSTOM_HOSTNAMES = new Set([
  "apexskillrun.com",
  "www.apexskillrun.com",
  "ryanmford.github.io",
]);

const TRUSTED_EXACT_HOSTNAMES = new Set([
  ...TRUSTED_CUSTOM_HOSTNAMES,
  "localhost",
  "127.0.0.1",
]);

function isTrustedManagedPlatformHostname(hostname: string): boolean {
  if (hostname.length > ".run.app".length && hostname.endsWith(".run.app")) {
    const firstLabel = hostname.split(".")[0] || "";
    return (
      /^(?:ais-(?:dev|pre)-|asr-)/.test(firstLabel) ||
      firstLabel.includes("apexskillrun")
    );
  }
  if (
    hostname.length > ".onrender.com".length &&
    hostname.endsWith(".onrender.com")
  ) {
    const sub = hostname.slice(0, -".onrender.com".length);
    return (
      Boolean(sub) &&
      !sub.includes(".") &&
      (sub.startsWith("asr-") || sub.includes("apexskillrun"))
    );
  }
  return false;
}

export function isTrustedRequestHost(
  hostWithOptionalPort: string,
  configuredOrigin?: string | null,
): boolean {
  const cleaned = String(hostWithOptionalPort || "").trim().toLowerCase();
  if (!/^[a-z0-9.-]+(?::\d{1,5})?$/.test(cleaned)) return false;
  const hostname = cleaned.split(":")[0];
  if (!hostname || hostname.startsWith(".") || hostname.endsWith(".")) {
    return false;
  }
  if (TRUSTED_EXACT_HOSTNAMES.has(hostname)) return true;
  if (isTrustedManagedPlatformHostname(hostname)) {
    return true;
  }
  if (configuredOrigin) {
    try {
      const parsed = new URL(configuredOrigin);
      if (parsed.hostname.toLowerCase() === hostname) return true;
    } catch {
      // Ignore malformed configured origin
    }
  }
  return false;
}

export function resolveTrustedRequestOrigin(opts: {
  forwardedHost?: string | string[];
  host?: string | string[];
  envOrigin?: string | null;
  fallbackOrigin?: string;
}): string {
  const fallback =
    String(opts.fallbackOrigin || "https://apexskillrun.com")
      .trim()
      .replace(/\/+$/, "") || "https://apexskillrun.com";

  const cleanEnv = String(opts.envOrigin || "")
    .trim()
    .replace(/\/+$/, "");
  let validEnvOrigin = "";
  if (cleanEnv) {
    try {
      const parsed = new URL(cleanEnv);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        validEnvOrigin = parsed.origin;
      }
    } catch {
      validEnvOrigin = "";
    }
  }
  if (validEnvOrigin) {
    return validEnvOrigin;
  }

  const parseTrustedHeader = (
    rawHeader?: string | string[],
  ): { origin: string; hostname: string } | null => {
    const first = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
    const candidate = String(first || "")
      .split(",")[0]
      .trim()
      .toLowerCase();
    if (!candidate || !isTrustedRequestHost(candidate, fallback)) {
      return null;
    }
    const hostname = candidate.split(":")[0];
    const scheme =
      hostname === "localhost" || hostname === "127.0.0.1" ? "http" : "https";
    return { origin: `${scheme}://${candidate}`, hostname };
  };

  const rawForwarded = Array.isArray(opts.forwardedHost)
    ? opts.forwardedHost[0]
    : opts.forwardedHost;
  const hasForwardedHeader = Boolean(String(rawForwarded || "").trim());

  const hostEntry = parseTrustedHeader(opts.host);
  const forwardedEntry = parseTrustedHeader(opts.forwardedHost);

  // If the direct Host header is already an explicit custom production domain,
  // never let a conflicting X-Forwarded-Host downgrade canonical/OG URLs to a preview host.
  if (
    hostEntry &&
    TRUSTED_CUSTOM_HOSTNAMES.has(hostEntry.hostname) &&
    forwardedEntry &&
    forwardedEntry.origin !== hostEntry.origin
  ) {
    return hostEntry.origin;
  }

  // If X-Forwarded-Host was supplied by a reverse proxy (or spoofed) and rejected as untrusted,
  // do not leak the container's internal loopback Host (e.g. 127.0.0.1:8080) as public canonical origin.
  if (
    hasForwardedHeader &&
    !forwardedEntry &&
    hostEntry &&
    (hostEntry.hostname === "localhost" || hostEntry.hostname === "127.0.0.1")
  ) {
    return fallback;
  }

  return forwardedEntry?.origin || hostEntry?.origin || fallback;
}

export function isValidSheetGid(gid: unknown): gid is string {
  return typeof gid === "string" && /^\d{1,20}$/.test(gid);
}

export function extractInlineScriptHashes(html: string): string[] {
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

export function normalizeCspConnectOrigin(raw?: string | null): string | null {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:") return parsed.origin;
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return parsed.origin;
    }
    return null;
  } catch {
    return null;
  }
}

export function isConfiguredAppsScriptWebhook(raw?: string | null): boolean {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host === "script.google.com" || host === "script.googleusercontent.com";
  } catch {
    return false;
  }
}

const PREVIEW_IFRAME_HOST_SUFFIXES = [".run.app", ".googleusercontent.com"];

function isLocalOrPreviewHostHeader(
  rawHeader?: string | string[] | null,
): boolean {
  const first = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  const candidate = String(first || "")
    .split(",")[0]
    .trim()
    .toLowerCase();
  if (!candidate) return false;
  const hostname = candidate.split(":")[0];
  if (!hostname) return false;
  if (hostname === "localhost" || hostname === "127.0.0.1") return true;
  return PREVIEW_IFRAME_HOST_SUFFIXES.some(
    (suffix) => hostname.length > suffix.length && hostname.endsWith(suffix),
  );
}

/**
 * Emits `frame-ancestors 'self'` on production custom-domain origins (e.g. apexskillrun.com)
 * while omitting it on local dev and Cloud Run / preview iframe hosts (`.run.app`).
 * Requires every present host header (`host` and `forwardedHost`) to be a local/preview host
 * so a forged `X-Forwarded-Host: fake.run.app` sent to a custom domain cannot strip `frame-ancestors`.
 */
interface FrameAncestorsHostOptions {
  host?: string | string[] | null;
  forwardedHost?: string | string[] | null;
}

function isHostOptionsObj(val: unknown): val is FrameAncestorsHostOptions {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

export function shouldIncludeFrameAncestorsForHost(
  hostOrOpts?: string | string[] | null | FrameAncestorsHostOptions,
  forwardedHostArg?: string | string[] | null,
): boolean {
  const hostVal: string | string[] | null | undefined = isHostOptionsObj(
    hostOrOpts,
  )
    ? hostOrOpts.host
    : hostOrOpts;
  const forwardedVal: string | string[] | null | undefined = isHostOptionsObj(
    hostOrOpts,
  )
    ? hostOrOpts.forwardedHost
    : forwardedHostArg;

  const hasHost = Boolean(
    Array.isArray(hostVal) ? hostVal[0]?.trim() : String(hostVal || "").trim(),
  );
  const hasForwarded = Boolean(
    Array.isArray(forwardedVal)
      ? forwardedVal[0]?.trim()
      : String(forwardedVal || "").trim(),
  );

  if (!hasHost && !hasForwarded) return true;
  if (hasHost && !isLocalOrPreviewHostHeader(hostVal)) return true;
  if (hasForwarded && !isLocalOrPreviewHostHeader(forwardedVal)) return true;
  return false;
}

export function isPrivateOrLoopbackHost(hostname: string): boolean {
  const raw = String(hostname || "")
    .trim()
    .toLowerCase()
    .replace(/\.+$/, "");
  const unwrapped =
    raw.startsWith("[") && raw.endsWith("]") ? raw.slice(1, -1) : raw;
  const h = unwrapped.replace(/\.+$/, "");
  if (
    !h ||
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h.endsWith(".internal") ||
    h.endsWith(".local") ||
    h === "0.0.0.0" ||
    h === "::" ||
    h === "::1"
  ) {
    return true;
  }
  // Block single-label decimal/octal/hex integer IPv4 literals (e.g. 2130706433 or 0x7f000001 = 127.0.0.1)
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(h)) {
    return true;
  }
  // Canonicalize shorthand or hex/octal dotted numeric IPv4 literals (e.g. 127.1, 0177.0.0.1, 0x7f.0.0.1)
  if (
    !h.includes(":") &&
    /^(?:0x[0-9a-f]+|\d+)(?:\.(?:0x[0-9a-f]+|\d+))+$/i.test(h) &&
    (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(h) || /(?:^|\.)0\d/.test(h))
  ) {
    try {
      const canonical = new URL(`http://${h}`).hostname.toLowerCase();
      if (canonical && canonical !== h) {
        return isPrivateOrLoopbackHost(canonical);
      }
    } catch {
      // Malformed/overflow numeric IPv4 literal — reject conservatively
    }
    return true;
  }
  if (
    /^0\./.test(h) ||
    /^127\./.test(h) ||
    /^10\./.test(h) ||
    /^192\.168\./.test(h) ||
    /^169\.254\./.test(h) ||
    /^198\.1[89]\./.test(h)
  ) {
    return true;
  }
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(h)) {
    const octets = h.split(".").map(Number);
    if (octets.some((o) => !Number.isFinite(o) || o > 255)) return true;
    if (octets[0] >= 224) return true;
  }
  const m172 = h.match(/^172\.(\d{1,3})\./);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  const m100 = h.match(/^100\.(\d{1,3})\./);
  if (m100) {
    const second = Number(m100[1]);
    if (second >= 64 && second <= 127) return true;
  }
  if (h.includes(":")) {
    if (
      /^(?:fc|fd)[0-9a-f]{0,2}:/i.test(h) ||
      /^fe[89ab][0-9a-f]:/i.test(h) ||
      /^ff[0-9a-f]{2}:/i.test(h) ||
      /^64:ff9b:/i.test(h) ||
      /^2002:/i.test(h)
    ) {
      return true;
    }
    if (h.startsWith("::ffff:")) {
      const rawTail = h.slice(7);
      const tail = rawTail.startsWith("0:") ? rawTail.slice(2) : rawTail;
      if (tail.includes(".")) return isPrivateOrLoopbackHost(tail);
      const hexParts = tail.split(":");
      if (hexParts.length === 2) {
        const hi = parseInt(hexParts[0] || "", 16);
        const lo = parseInt(hexParts[1] || "", 16);
        if (Number.isFinite(hi) && Number.isFinite(lo)) {
          const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
          return isPrivateOrLoopbackHost(ipv4);
        }
      }
      return true;
    }
  }
  return false;
}

export interface BuildCspPolicyOptions {
  scriptHashes: string[];
  uploadPublicOrigin?: string | null;
  apiOrigin?: string | null;
  appsScriptWebhookUrl?: string | null;
  /** Only valid in HTTP Content-Security-Policy headers; omit from <meta http-equiv>. */
  includeFrameAncestors?: boolean;
}

export function buildCspPolicy({
  scriptHashes,
  uploadPublicOrigin,
  apiOrigin,
  appsScriptWebhookUrl,
  includeFrameAncestors = false,
}: BuildCspPolicyOptions): string {
  const scriptSrc = [
    "'self'",
    "'wasm-unsafe-eval'",
    ...scriptHashes,
    "https://www.googletagmanager.com",
  ].join(" ");

  const resolvedUploadOrigin = normalizeCspConnectOrigin(uploadPublicOrigin);
  const resolvedApiOrigin = normalizeCspConnectOrigin(
    apiOrigin !== undefined ? apiOrigin : process.env.VITE_API_ORIGIN,
  );
  const hasDirectAppsScript = isConfiguredAppsScriptWebhook(
    appsScriptWebhookUrl !== undefined
      ? appsScriptWebhookUrl
      : process.env.VITE_APPS_SCRIPT_WEBHOOK_URL,
  );

  const connectSources = Array.from(
    new Set([
      "'self'",
      "https://api.mapbox.com",
      "https://events.mapbox.com",
      "https://*.tiles.mapbox.com",
      "https://docs.google.com",
      "https://raw.githubusercontent.com",
      "https://www.google-analytics.com",
      "https://*.google-analytics.com",
      "https://*.r2.cloudflarestorage.com",
      "https://www.googleapis.com",
      ...(resolvedApiOrigin ? [resolvedApiOrigin] : []),
      ...(hasDirectAppsScript
        ? ["https://script.google.com", "https://script.googleusercontent.com"]
        : []),
      ...(resolvedUploadOrigin ? [resolvedUploadOrigin] : []),
    ]),
  ).join(" ");

  const directives = [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "worker-src 'self' blob:",
    "child-src 'self' blob:",
    "style-src 'self' 'unsafe-inline' https://api.mapbox.com",
    "font-src 'self' data:",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: https:",
    `connect-src ${connectSources}`,
    "frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com https://drive.google.com https://docs.google.com https://accounts.google.com https://player.vimeo.com https://www.tiktok.com https://www.loom.com https://streamable.com",
    ...(includeFrameAncestors ? ["frame-ancestors 'self'"] : []),
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ];

  return directives.join("; ");
}

export interface StaticCspExtraOptions {
  apiOrigin?: string | null;
  appsScriptWebhookUrl?: string | null;
}

export function injectStaticCspMetaTag(
  html: string,
  uploadPublicOrigin?: string | null,
  extraOptions?: StaticCspExtraOptions,
): string {
  const stripped = html.replace(
    /<meta\s+http-equiv=["']Content-Security-Policy["'][^>]*>\s*/gi,
    "",
  );
  const hashes = extractInlineScriptHashes(stripped);
  const policy = buildCspPolicy({
    scriptHashes: hashes,
    uploadPublicOrigin,
    apiOrigin: extraOptions?.apiOrigin,
    appsScriptWebhookUrl: extraOptions?.appsScriptWebhookUrl,
    includeFrameAncestors: false,
  });
  const metaTag = `<meta http-equiv="Content-Security-Policy" content="${escapeHtml(policy)}">`;
  if (/<meta\s+charset=["'][^"']+["']\s*\/?>/i.test(stripped)) {
    return stripped.replace(
      /<meta\s+charset=["'][^"']+["']\s*\/?>/i,
      (match) => `${match}\n    ${metaTag}`,
    );
  }
  if (/<head(?:\s[^>]*)?>/i.test(stripped)) {
    return stripped.replace(
      /<head(?:\s[^>]*)?>/i,
      (match) => `${match}\n    ${metaTag}`,
    );
  }
  return stripped.replace(/<\/head>/i, () => `    ${metaTag}\n  </head>`);
}


