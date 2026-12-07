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

export interface BuildCspPolicyOptions {
  scriptHashes: string[];
  uploadPublicOrigin?: string | null;
  /** Only valid in HTTP Content-Security-Policy headers; omit from <meta http-equiv>. */
  includeFrameAncestors?: boolean;
}

export function buildCspPolicy({
  scriptHashes,
  uploadPublicOrigin,
  includeFrameAncestors = false,
}: BuildCspPolicyOptions): string {
  const scriptSrc = [
    "'self'",
    "'wasm-unsafe-eval'",
    ...scriptHashes,
    "https://www.googletagmanager.com",
  ].join(" ");

  const connectSources = [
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
    ...(uploadPublicOrigin ? [uploadPublicOrigin] : []),
  ].join(" ");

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

export function injectStaticCspMetaTag(
  html: string,
  uploadPublicOrigin?: string | null,
): string {
  const stripped = html.replace(
    /<meta\s+http-equiv=["']Content-Security-Policy["'][^>]*>\s*/gi,
    "",
  );
  const hashes = extractInlineScriptHashes(stripped);
  const policy = buildCspPolicy({
    scriptHashes: hashes,
    uploadPublicOrigin,
    includeFrameAncestors: false,
  });
  const metaTag = `<meta http-equiv="Content-Security-Policy" content="${escapeHtml(policy)}">`;
  return stripped.replace(/<\/head>/i, () => `    ${metaTag}\n  </head>`);
}

