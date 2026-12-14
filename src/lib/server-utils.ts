import crypto from "crypto";

export function escapeHtml(str: string): string {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function getSafeHostFromHeaders(
  forwardedHost?: string | string[],
  host?: string | string[],
  fallback = "apexskillrun.com",
): string {
  const rawHeader = forwardedHost || host || fallback;
  const first = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  const cleaned = String(first || fallback)
    .split(",")[0]
    .trim();
  return /^[a-z0-9.-]+(?::\d{1,5})?$/i.test(cleaned) ? cleaned : fallback;
}

const TRUSTED_EXACT_HOSTNAMES = new Set([
  "apexskillrun.com",
  "www.apexskillrun.com",
  "ryanmford.github.io",
  "localhost",
  "127.0.0.1",
]);

const TRUSTED_HOST_SUFFIXES = [".run.app", ".onrender.com"];

export function isTrustedRequestHost(
  hostWithOptionalPort: string,
  configuredOrigin?: string | null,
): boolean {
  const cleaned = String(hostWithOptionalPort || "").trim().toLowerCase();
  if (!/^[a-z0-9.-]+(?::\d{1,5})?$/.test(cleaned)) return false;
  const hostname = cleaned.split(":")[0];
  if (!hostname) return false;
  if (TRUSTED_EXACT_HOSTNAMES.has(hostname)) return true;
  if (
    TRUSTED_HOST_SUFFIXES.some(
      (suffix) => hostname.length > suffix.length && hostname.endsWith(suffix),
    )
  ) {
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

  const toTrustedOrigin = (rawHeader?: string | string[]): string | null => {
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
    return `${scheme}://${candidate}`;
  };

  return (
    toTrustedOrigin(opts.forwardedHost) ||
    toTrustedOrigin(opts.host) ||
    fallback
  );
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
      "https://cdnjs.cloudflare.com",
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
    "frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com https://www.instagram.com https://drive.google.com https://player.vimeo.com",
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


