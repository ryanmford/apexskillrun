import { resolvePlayerCountries } from "./asr-utils.ts";

export interface SeoInjectionOptions {
  title: string;
  description: string;
  canonicalUrl?: string | null;
  ogImageUrl: string;
  ogImageAlt?: string;
  ogType?: string;
  noIndex?: boolean;
  jsonLd?: Record<string, unknown> | Record<string, unknown>[] | null;
  extraHeadTags?: string[];
}

export function escapeHtml(value: string): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function escapeJsonLd(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function replaceOrInjectHeadTag(
  html: string,
  pattern: RegExp,
  tagHtml: string,
): string {
  if (pattern.test(html)) {
    return html.replace(pattern, () => tagHtml);
  }
  return html.replace(/<\/head>/i, () => `    ${tagHtml}\n  </head>`);
}

function stripHeadTag(html: string, pattern: RegExp): string {
  return html.replace(pattern, "");
}

export function injectMetaTags(
  html: string,
  opts: SeoInjectionOptions,
): string {
  const safeTitle = escapeHtml(opts.title);
  const safeDesc = escapeHtml(opts.description);
  const hasCanonical = Boolean(opts.canonicalUrl && opts.canonicalUrl.trim());
  const safeCanonical = hasCanonical ? escapeHtml(opts.canonicalUrl!.trim()) : "";
  const safeOgImage = escapeHtml(opts.ogImageUrl);
  const defaultAlt = /apex skill run/i.test(opts.title)
    ? opts.title
    : `${opts.title} — Apex Skill Run`;
  const safeOgImageAlt = escapeHtml(opts.ogImageAlt || defaultAlt);
  const safeOgType = escapeHtml(opts.ogType || "website");

  let out = html;

  out = replaceOrInjectHeadTag(
    out,
    /<title>[\s\S]*?<\/title>/i,
    `<title>${safeTitle}</title>`,
  );
  if (hasCanonical) {
    out = replaceOrInjectHeadTag(
      out,
      /<link\s+rel="canonical"[^>]*>/i,
      `<link rel="canonical" href="${safeCanonical}">`,
    );
  } else {
    out = stripHeadTag(out, /\s*<link\s+rel="canonical"[^>]*>/i);
  }
  out = replaceOrInjectHeadTag(
    out,
    /<meta\s+name="title"[^>]*>/i,
    `<meta name="title" content="${safeTitle}">`,
  );
  out = replaceOrInjectHeadTag(
    out,
    /<meta\s+name="description"[^>]*>/i,
    `<meta name="description" content="${safeDesc}">`,
  );
  out = replaceOrInjectHeadTag(
    out,
    /<meta\s+property="og:type"[^>]*>/i,
    `<meta property="og:type" content="${safeOgType}">`,
  );
  out = replaceOrInjectHeadTag(
    out,
    /<meta\s+property="og:title"[^>]*>/i,
    `<meta property="og:title" content="${safeTitle}">`,
  );
  out = replaceOrInjectHeadTag(
    out,
    /<meta\s+property="og:description"[^>]*>/i,
    `<meta property="og:description" content="${safeDesc}">`,
  );
  if (hasCanonical) {
    out = replaceOrInjectHeadTag(
      out,
      /<meta\s+property="og:url"[^>]*>/i,
      `<meta property="og:url" content="${safeCanonical}">`,
    );
  } else {
    out = stripHeadTag(out, /\s*<meta\s+property="og:url"[^>]*>/i);
  }
  out = replaceOrInjectHeadTag(
    out,
    /<meta\s+property="og:image"[^>]*>/i,
    `<meta property="og:image" content="${safeOgImage}">`,
  );
  out = replaceOrInjectHeadTag(
    out,
    /<meta\s+property="og:image:alt"[^>]*>/i,
    `<meta property="og:image:alt" content="${safeOgImageAlt}">`,
  );
  if (hasCanonical) {
    out = replaceOrInjectHeadTag(
      out,
      /<meta\s+(?:name|property)="twitter:url"[^>]*>/i,
      `<meta name="twitter:url" content="${safeCanonical}">`,
    );
  } else {
    out = stripHeadTag(out, /\s*<meta\s+(?:name|property)="twitter:url"[^>]*>/i);
  }
  out = replaceOrInjectHeadTag(
    out,
    /<meta\s+(?:name|property)="twitter:title"[^>]*>/i,
    `<meta name="twitter:title" content="${safeTitle}">`,
  );
  out = replaceOrInjectHeadTag(
    out,
    /<meta\s+(?:name|property)="twitter:description"[^>]*>/i,
    `<meta name="twitter:description" content="${safeDesc}">`,
  );
  out = replaceOrInjectHeadTag(
    out,
    /<meta\s+(?:name|property)="twitter:image"[^>]*>/i,
    `<meta name="twitter:image" content="${safeOgImage}">`,
  );
  out = replaceOrInjectHeadTag(
    out,
    /<meta\s+(?:name|property)="twitter:image:alt"[^>]*>/i,
    `<meta name="twitter:image:alt" content="${safeOgImageAlt}">`,
  );

  if (opts.noIndex) {
    out = replaceOrInjectHeadTag(
      out,
      /<meta\s+name="robots"[^>]*>/i,
      `<meta name="robots" content="noindex, nofollow">`,
    );
  }

  if (opts.jsonLd) {
    const jsonLdTag = `<script type="application/ld+json" data-asr-jsonld="true">${escapeJsonLd(opts.jsonLd)}</script>`;
    out = replaceOrInjectHeadTag(
      out,
      /<script\s+type="application\/ld\+json"[^>]*data-asr-jsonld="true"[^>]*>[\s\S]*?<\/script>/i,
      jsonLdTag,
    );
  }

  if (opts.extraHeadTags && opts.extraHeadTags.length > 0) {
    const block = opts.extraHeadTags.map((tag) => `    ${tag}`).join("\n");
    out = out.replace(/<\/head>/i, () => `${block}\n  </head>`);
  }

  return out;
}

export function normalizeOrigin(origin: string): string {
  return String(origin || "https://apexskillrun.com").replace(/\/+$/, "");
}

export function buildRobotsTxt(origin: string): string {
  const base = normalizeOrigin(origin);
  return [
    "User-agent: *",
    "Allow: /",
    "Disallow: /api/",
    `Sitemap: ${base}/sitemap.xml`,
    "",
  ].join("\n");
}

export function buildSitemapXml(urls: string[]): string {
  const uniqueUrls = Array.from(new Set(urls.filter(Boolean)));
  const entries = uniqueUrls
    .map((u) => `  <url><loc>${escapeHtml(u)}</loc></url>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`;
}

export function buildWebAppJsonLd(
  origin: string,
  kpi?: {
    players?: number;
    challenges?: number;
    sends?: number;
    countries?: number;
    totalAthletes?: number;
    totalSkills?: number;
    totalRuns?: number;
    totalCountries?: number;
  },
): Record<string, unknown> {
  const base = normalizeOrigin(origin);
  const playersCount = Number(kpi?.players ?? kpi?.totalAthletes ?? 0);
  const sendsCount = Number(kpi?.sends ?? kpi?.totalRuns ?? 0);
  return {
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: "Apex Skill Run",
    alternateName: "ASR",
    url: `${base}/`,
    applicationCategory: "SportsApplication",
    operatingSystem: "Any",
    description:
      "Open-source global skill parkour leaderboard, verified challenge directory, and GPS challenge map.",
    publisher: {
      "@type": "SportsOrganization",
      name: "Apex Skill Run",
      sport: "Parkour",
      url: `${base}/`,
    },
    ...(playersCount > 0 || sendsCount > 0
      ? {
          interactionStatistic: [
            ...(playersCount > 0
              ? [
                  {
                    "@type": "InteractionCounter",
                    interactionType: "https://schema.org/JoinAction",
                    userInteractionCount: Math.round(playersCount),
                  },
                ]
              : []),
            ...(sendsCount > 0
              ? [
                  {
                    "@type": "InteractionCounter",
                    interactionType: "https://schema.org/AchieveAction",
                    userInteractionCount: Math.round(sendsCount),
                  },
                ]
              : []),
          ],
        }
      : {}),
  };
}

export function buildPersonJsonLd(
  origin: string,
  person: {
    name: string;
    slug: string;
    role?: "player" | "setter";
    countryName?: string;
    homeGym?: string;
    ig?: string;
    description?: string;
  },
): Record<string, unknown> {
  const base = normalizeOrigin(origin);
  const section = person.role === "setter" ? "setters" : "players";
  const url = `${base}/${section}/${encodeURIComponent(person.slug)}`;
  const sameAs: string[] = [];
  if (person.ig) {
    const cleanIg = person.ig.replace(/^@/, "").trim();
    if (/^[A-Za-z0-9._]+$/.test(cleanIg)) {
      sameAs.push(`https://instagram.com/${cleanIg}`);
    }
  }

  const countries = resolvePlayerCountries({ countryName: person.countryName });
  const nationality =
    countries.length === 1
      ? { "@type": "Country", name: countries[0].name }
      : countries.length > 1
        ? countries.map((c) => ({ "@type": "Country", name: c.name }))
        : undefined;

  return {
    "@context": "https://schema.org",
    "@type": "Person",
    name: person.name,
    url,
    description:
      person.description ||
      `${person.name} on Apex Skill Run global parkour leaderboards.`,
    ...(nationality ? { nationality } : {}),
    ...(person.homeGym && person.homeGym !== "UNAFFILIATED"
      ? {
          affiliation: {
            "@type": "SportsTeam",
            name: person.homeGym,
          },
        }
      : {}),
    ...(sameAs.length > 0 ? { sameAs } : {}),
  };
}

export function buildChallengeJsonLd(
  origin: string,
  challenge: {
    name: string;
    slug: string;
    city?: string;
    stateProv?: string;
    country?: string;
    points?: number;
    length?: number;
    elevation?: number;
    parsedCoords?: [number, number] | null;
    notes?: string;
  },
): Record<string, unknown> {
  const base = normalizeOrigin(origin);
  const url = `${base}/challenges/${encodeURIComponent(challenge.slug)}`;
  const hasCoords =
    Array.isArray(challenge.parsedCoords) &&
    challenge.parsedCoords.length === 2 &&
    Number.isFinite(challenge.parsedCoords[0]) &&
    Number.isFinite(challenge.parsedCoords[1]);

  const addressParts: Record<string, string> = {};
  if (challenge.city) addressParts.addressLocality = challenge.city;
  if (challenge.stateProv) addressParts.addressRegion = challenge.stateProv;
  if (challenge.country) addressParts.addressCountry = challenge.country;

  const additionalProperty: Record<string, unknown>[] = [];
  if (challenge.points && challenge.points > 0) {
    additionalProperty.push({
      "@type": "PropertyValue",
      name: "Challenge Level",
      value: Math.round(challenge.points),
      maxValue: 100,
      minValue: 1,
    });
  }
  if (challenge.length && Number.isFinite(challenge.length) && challenge.length > 0) {
    additionalProperty.push({
      "@type": "PropertyValue",
      name: "Length",
      value: Number(challenge.length).toFixed(2),
      unitCode: "MTR",
    });
  }
  if (challenge.elevation && Number.isFinite(challenge.elevation)) {
    additionalProperty.push({
      "@type": "PropertyValue",
      name: "Elevation",
      value: Number(challenge.elevation).toFixed(2),
      unitCode: "MTR",
    });
  }

  return {
    "@context": "https://schema.org",
    "@type": "SportsActivityLocation",
    name: challenge.name,
    url,
    sport: "Parkour",
    description:
      challenge.notes ||
      `Verified Apex Skill Run parkour challenge${challenge.points ? ` (LVL ${Math.round(challenge.points)})` : ""}.`,
    ...(Object.keys(addressParts).length > 0
      ? {
          address: {
            "@type": "PostalAddress",
            ...addressParts,
          },
        }
      : {}),
    ...(hasCoords
      ? {
          geo: {
            "@type": "GeoCoordinates",
            latitude: challenge.parsedCoords![0],
            longitude: challenge.parsedCoords![1],
          },
        }
      : {}),
    ...(additionalProperty.length > 0 ? { additionalProperty } : {}),
  };
}
