import {
  ACTIVE_SEASON_YEAR,
  CONFIG,
  formatLocation,
  getCombinedFlags,
  getSetterLevel,
  getSkillRating,
  normalizeName,
  resolvePlayerCountries,
  splitPersonList,
} from "./asr-utils.ts";
import type {
  ASRDataContext,
  PlayerLeaderboardEntry,
  PlayerProfile,
  SetterProfile,
  SkillData,
  TeamProfile,
} from "../types.ts";

export interface OgStat {
  value: string;
  label: string;
}

export function escapeHtml(str: string): string {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function resolveChallengeOgAccent(level: number): {
  tierName: string;
  accentHex: string;
  accentLightHex: string;
} {
  const n = Number(level) || 0;
  if (n >= 80) {
    return { tierName: "APEX", accentHex: "#a855f7", accentLightHex: "#c084fc" };
  }
  if (n >= 60) {
    return { tierName: "HARD", accentHex: "#f43f5e", accentLightHex: "#fb7185" };
  }
  if (n >= 40) {
    return { tierName: "SOLID", accentHex: "#f59e0b", accentLightHex: "#fbbf24" };
  }
  if (n >= 20) {
    return { tierName: "CORE", accentHex: "#0ea5e9", accentLightHex: "#38bdf8" };
  }
  if (n >= 1) {
    return { tierName: "ENTRY", accentHex: "#10b981", accentLightHex: "#34d399" };
  }
  return { tierName: "UNRATED", accentHex: "#71717a", accentLightHex: "#a1a1aa" };
}

export interface SeoInjectionOptions {
  title: string;
  ogTitle?: string;
  description: string;
  ogDescription?: string;
  canonicalUrl?: string | null;
  ogImageUrl: string;
  ogImageAlt?: string;
  ogType?: string;
  noIndex?: boolean;
  jsonLd?: Record<string, unknown> | Record<string, unknown>[] | null;
  extraHeadTags?: string[];
}

export interface EntitySocialCardPayload {
  title: string;
  ogTitle: string;
  description: string;
  ogHeadline: string;
  ogSubline: string;
  ogEyebrow: string;
  ogAccentHex?: string;
  ogAccentLightHex?: string;
  ogStats: OgStat[];
}

export function computeSetterCertLevel(impact: number, sets: number): 0 | 1 | 2 | 3 {
  return Number(getSetterLevel(impact, sets) || 0) as 0 | 1 | 2 | 3;
}

export function computeTieAwareTeamRanks(list: TeamProfile[]): number[] {
  const ranks: number[] = [];
  let tieRank = 1;
  for (let i = 0; i < list.length; i++) {
    if (
      i > 0 &&
      Math.round((list[i].pts || 0) * 100) !==
        Math.round((list[i - 1].pts || 0) * 100)
    ) {
      tieRank = i + 1;
    }
    ranks.push(tieRank);
  }
  return ranks;
}

function hasValidPairCoords(coords: unknown): coords is [number, number] {
  return (
    Array.isArray(coords) &&
    coords.length === 2 &&
    Number.isFinite(coords[0]) &&
    Number.isFinite(coords[1])
  );
}

export interface EntityBackdropLookup {
  getPlayerCoords: (pKeyOrName: string) => [number, number] | null;
  getSetterCoords: (slugOrName: string) => [number, number] | null;
  getTeamCoords: (team: TeamProfile) => [number, number] | null;
  getCountryCoords: (countryUpper: string) => [number, number] | null;
}

export function buildEntityBackdropLookup(
  activeData: ASRDataContext,
): EntityBackdropLookup {
  const playerTopByKey = new Map<
    string,
    { points: number; runs: number; coords: [number, number] }
  >();
  const setterCoordsByKey = new Map<string, [number, number]>();
  const countryCoordsByUpper = new Map<string, [number, number]>();

  const skillsWithCoords = (activeData.masterSkillList || []).filter((s) =>
    hasValidPairCoords(s?.parsedCoords),
  );

  // 1. Highest-LVL sent Challenge per player (tie-broken by community sends)
  const byPointsDesc = [...skillsWithCoords].sort((a, b) => {
    const pDiff = (Number(b.points) || 0) - (Number(a.points) || 0);
    if (pDiff !== 0) return pDiff;
    return (Number(b.totalAllTimeRuns) || 0) - (Number(a.totalAllTimeRuns) || 0);
  });

  const lbBuckets = [
    activeData?.lbAT?.M,
    activeData?.lbAT?.F,
    activeData?.lbSeason26?.M,
    activeData?.lbSeason26?.F,
  ];

  for (const skill of byPointsDesc) {
    const upperName = String(skill.name || "").toUpperCase();
    if (!upperName || !hasValidPairCoords(skill.parsedCoords)) continue;
    const pts = Number(skill.points) || 0;
    const runs = Number(skill.totalAllTimeRuns) || 0;
    for (const bucket of lbBuckets) {
      const senders = bucket?.[upperName];
      if (!senders || typeof senders !== "object") continue;
      for (const pKey of Object.keys(senders)) {
        if (!playerTopByKey.has(pKey)) {
          playerTopByKey.set(pKey, {
            points: pts,
            runs,
            coords: skill.parsedCoords,
          });
        }
      }
    }
  }

  // 2. Most-sent authored Challenge per setter and per country
  const bySendsDesc = [...skillsWithCoords].sort((a, b) => {
    const rDiff =
      (Number(b.totalAllTimeRuns) || 0) - (Number(a.totalAllTimeRuns) || 0);
    if (rDiff !== 0) return rDiff;
    return (Number(b.points) || 0) - (Number(a.points) || 0);
  });

  for (const skill of bySendsDesc) {
    if (!hasValidPairCoords(skill.parsedCoords)) continue;
    const countryUpper = String(skill.country || "").trim().toUpperCase();
    if (countryUpper && !countryCoordsByUpper.has(countryUpper)) {
      countryCoordsByUpper.set(countryUpper, skill.parsedCoords);
    }

    const rawLeads = splitPersonList(skill.leadSetters);
    const rawAssists = splitPersonList(skill.assistantsetters);
    for (const rawSetter of [...rawLeads, ...rawAssists]) {
      const norm = normalizeName(String(rawSetter || ""));
      if (norm && !setterCoordsByKey.has(norm)) {
        setterCoordsByKey.set(norm, skill.parsedCoords);
      }
    }
  }

  return {
    getPlayerCoords: (pKeyOrName: string) => {
      const norm = normalizeName(pKeyOrName);
      return (
        playerTopByKey.get(pKeyOrName)?.coords ||
        (norm ? playerTopByKey.get(norm)?.coords : undefined) ||
        null
      );
    },
    getSetterCoords: (slugOrName: string) => {
      const norm = normalizeName(slugOrName);
      return (
        (norm ? setterCoordsByKey.get(norm) : undefined) ||
        (norm ? playerTopByKey.get(norm)?.coords : undefined) ||
        null
      );
    },
    getTeamCoords: (team: TeamProfile) => {
      const roster = [
        ...(Array.isArray(team?.bestPlayers) ? team.bestPlayers : []),
        ...(Array.isArray(team?.players) ? team.players : []),
      ];
      let best: { points: number; runs: number; coords: [number, number] } | null =
        null;
      for (const member of roster) {
        const key = member?.pKey || normalizeName(member?.name || "");
        const hit = key ? playerTopByKey.get(key) : undefined;
        if (!hit) continue;
        if (
          !best ||
          hit.points > best.points ||
          (hit.points === best.points && hit.runs > best.runs)
        ) {
          best = hit;
        }
      }
      return best ? best.coords : null;
    },
    getCountryCoords: (countryUpper: string) =>
      countryCoordsByUpper.get(String(countryUpper || "").trim().toUpperCase()) ||
      null,
  };
}

export function buildPlayerSocialCard(opts: {
  player: PlayerProfile;
  lbEntry?: PlayerLeaderboardEntry;
  setsCount?: number;
  eventType?: "all-time" | "2026";
  seasonYear?: number;
  isAllTimeFallback?: boolean;
}): EntitySocialCardPayload {
  const {
    player,
    lbEntry,
    setsCount = 0,
    eventType = "all-time",
    seasonYear,
    isAllTimeFallback = false,
  } = opts;
  const isAllTime = eventType === "all-time";
  const zeroSeasonalFallback = !isAllTime && !lbEntry && isAllTimeFallback;
  const seasonLabel = String(seasonYear || ACTIVE_SEASON_YEAR || 2026);
  const flags = getCombinedFlags(player).trim();
  const flagPrefix = flags && flags !== "🏳️" ? `${flags} ` : "";
  const upperName = String(player.name || "").trim().toUpperCase();
  const pureName = `${flagPrefix}${upperName}`;

  const rawRank = zeroSeasonalFallback ? "UR" : lbEntry?.rank || "UR";
  const rankDisplay = rawRank === "UR" ? "UR" : `#${rawRank}`;
  const rating = Number(
    zeroSeasonalFallback ? 0 : (lbEntry?.rating ?? player.rating ?? 0),
  ).toFixed(2);
  const challenges = Math.round(
    Number(
      zeroSeasonalFallback ? 0 : (lbEntry?.challenges ?? player.challenges ?? 0),
    ),
  );
  const sends = Math.round(
    Number(zeroSeasonalFallback ? 0 : (lbEntry?.sends ?? player.sends ?? 0)),
  );
  const firstSends = Math.round(
    Number(
      zeroSeasonalFallback
        ? 0
        : (lbEntry?.firstSends ?? player.firstSends ?? 0),
    ),
  );

  const affilRaw =
    player.homeGym && player.homeGym !== CONFIG.FALLBACKS.UNAFFILIATED
      ? player.homeGym
      : player.location && player.location !== CONFIG.FALLBACKS.UNKNOWN_LOCATION
        ? player.location
        : player.countryName &&
            player.countryName !== CONFIG.FALLBACKS.UNKNOWN_LOCATION
          ? player.countryName
          : "";
  const affilUpper = affilRaw.trim().toUpperCase();

  const sublineParts: string[] = [];
  if (firstSends > 0) {
    sublineParts.push(
      `${challenges} ${challenges === 1 ? "CHALLENGE" : "CHALLENGES"}`,
    );
  }
  if (affilUpper) {
    sublineParts.push(affilUpper);
  }
  const roundedSets = Math.round(setsCount);
  if (roundedSets > 0 && sublineParts.length < 3) {
    sublineParts.push(`${roundedSets} ${roundedSets === 1 ? "SET" : "SETS"}`);
  }
  if (sublineParts.length === 0) {
    sublineParts.push(
      isAllTime ? "ALL-TIME LEADERBOARD" : `${seasonLabel} SEASON LEADERBOARD`,
    );
  }

  const ogStats: OgStat[] =
    firstSends > 0
      ? [
          { value: rating, label: "RATING" },
          { value: rankDisplay, label: "RANK" },
          { value: String(firstSends), label: "1ST SENDS" },
          { value: String(sends), label: "SENDS" },
        ]
      : [
          { value: rating, label: "RATING" },
          { value: rankDisplay, label: "RANK" },
          { value: String(challenges), label: "CHALLENGES" },
          { value: String(sends), label: "SENDS" },
        ];

  const genderLabel = (player.gender || "M") === "F" ? "WOMEN" : "MEN";
  const ogEyebrow = isAllTime
    ? `PLAYER / ${genderLabel}`
    : `PLAYER / ${genderLabel} / ${seasonLabel}`;

  const description = isAllTime
    ? `Rating: ${rating} / Rank: ${rankDisplay} / Challenges: ${challenges} / Sends: ${sends}${firstSends > 0 ? ` / 1st Sends: ${firstSends}` : ""}`
    : `${seasonLabel} Rating: ${rating} / ${seasonLabel} Rank: ${rankDisplay} / Challenges: ${challenges} / Sends: ${sends}${firstSends > 0 ? ` / 1st Sends: ${firstSends}` : ""}`;

  return {
    title: `${pureName} — APEX SKILL RUN`,
    ogTitle: pureName,
    description,
    ogHeadline: pureName,
    ogSubline: sublineParts.join(" / "),
    ogEyebrow,
    ogStats,
  };
}

export function buildChallengeSocialCard(
  skillInfo: Partial<SkillData>,
  fallbackName?: string,
): EntitySocialCardPayload {
  const upperSkill = String(skillInfo.name || fallbackName || "")
    .trim()
    .toUpperCase();
  const flags = getCombinedFlags(skillInfo).trim();
  const flagPrefix = flags && flags !== "🏳️" ? `${flags} ` : "";
  const pureName = `${flagPrefix}${upperSkill}`;

  const level = Math.round(getSkillRating(skillInfo));
  const tier = resolveChallengeOgAccent(level);
  const sends = Math.round(
    Number(skillInfo.totalAllTimeRuns ?? skillInfo.totalRuns ?? 0),
  );

  const locFormatted = formatLocation(skillInfo);
  const hasKnownLoc =
    Boolean(locFormatted) && locFormatted !== CONFIG.FALLBACKS.UNKNOWN_LOCATION;
  const leadRaw = splitPersonList(skillInfo.leadSetters)[0];
  const leadUpper = String(leadRaw || "").trim().toUpperCase();

  const sublineParts = [
    hasKnownLoc ? `📍 ${locFormatted.toUpperCase()}` : "📍 SECRET LOCATION",
    leadUpper ? `SET BY ${leadUpper}` : "",
  ].filter(Boolean);

  const ogStats: OgStat[] = [
    { value: level > 0 ? String(level) : "--", label: "LEVEL" },
    { value: String(sends), label: "SENDS" },
  ];

  const lenMeters = Math.round(Number(skillInfo.length || 0));
  if (Number.isFinite(lenMeters) && lenMeters > 0) {
    ogStats.push({ value: `${lenMeters}M`, label: "LENGTH" });
  }
  const rawElev = skillInfo.elevation;
  if (
    rawElev !== undefined &&
    rawElev !== null &&
    String(rawElev).trim() !== "" &&
    Number.isFinite(Number(rawElev))
  ) {
    const elevMeters = Math.round(Number(rawElev));
    if (elevMeters !== 0) {
      ogStats.push({
        value: `${elevMeters > 0 ? "+" : ""}${elevMeters}M`,
        label: "ELEVATION",
      });
    }
  }

  const levelSuffix = level > 0 ? `LVL ${level}` : "UNRATED";
  const description = `${hasKnownLoc ? `${locFormatted} / ` : ""}${levelSuffix} (${tier.tierName}) / Sends: ${sends}`;

  return {
    title: `${pureName} — ${levelSuffix} CHALLENGE — APEX SKILL RUN`,
    ogTitle: pureName,
    description,
    ogHeadline: pureName,
    ogSubline: sublineParts.join(" / "),
    ogEyebrow: level > 0 ? `CHALLENGE / ${tier.tierName}` : "CHALLENGE",
    ogAccentHex: level > 0 ? tier.accentHex : undefined,
    ogAccentLightHex: level > 0 ? tier.accentLightHex : undefined,
    ogStats,
  };
}

export function buildSetterSocialCard(opts: {
  setter?: SetterProfile;
  athleteMeta?: PlayerProfile;
  fallbackName?: string;
}): EntitySocialCardPayload {
  const { setter, athleteMeta, fallbackName = "" } = opts;
  const displayName = setter?.name || athleteMeta?.name || fallbackName;
  const flags = getCombinedFlags(setter || athleteMeta).trim();
  const flagPrefix = flags && flags !== "🏳️" ? `${flags} ` : "";
  const pureName = `${flagPrefix}${String(displayName).trim().toUpperCase()}`;

  const impact = Math.round(Number(setter?.impact || 0));
  const sets = Math.round(Number(setter?.sets || 0));
  const leads = Math.round(Number(setter?.leads || 0));
  const assists = Math.round(Number(setter?.assists || 0));
  const coins = Number(
    athleteMeta?.contributionScore ??
      setter?.contributionScore ??
      setter?.contribution ??
      0,
  );
  const certLevel = computeSetterCertLevel(impact, sets);

  const affilRaw =
    setter?.homeGym && setter.homeGym !== CONFIG.FALLBACKS.UNAFFILIATED
      ? setter.homeGym
      : athleteMeta?.homeGym &&
          athleteMeta.homeGym !== CONFIG.FALLBACKS.UNAFFILIATED
        ? athleteMeta.homeGym
        : setter?.location &&
            setter.location !== CONFIG.FALLBACKS.UNKNOWN_LOCATION
          ? setter.location
          : setter?.countryName &&
              setter.countryName !== CONFIG.FALLBACKS.UNKNOWN_LOCATION
            ? setter.countryName
            : "";

  const sublineParts = [
    certLevel > 0 ? `CERTIFIED LEVEL ${certLevel} SETTER` : "COURSE CREATOR",
    affilRaw ? affilRaw.trim().toUpperCase() : "",
  ].filter(Boolean);

  const ogStats: OgStat[] = [
    { value: String(impact), label: "IMPACT" },
    { value: String(sets), label: "SETS" },
    { value: String(leads), label: "LEADS" },
  ];
  if (coins > 0) {
    ogStats.push({ value: coins.toFixed(2), label: "COINS" });
  } else if (assists > 0) {
    ogStats.push({ value: String(assists), label: "ASSISTS" });
  }

  return {
    title: `${pureName} — CHALLENGE SETTER — APEX SKILL RUN`,
    ogTitle: pureName,
    description: `Impact: ${impact} / Sets: ${sets} / Leads: ${leads}${assists > 0 ? ` / Assists: ${assists}` : ""}`,
    ogHeadline: pureName,
    ogSubline: sublineParts.join(" / "),
    ogEyebrow: certLevel > 0 ? `SETTER / LVL ${certLevel}` : "CHALLENGE SETTER",
    ogStats,
  };
}

export function buildTeamSocialCard(opts: {
  entity: TeamProfile;
  rank: number | "UR";
  category: "gyms" | "teams";
  eventType?: "all-time" | "2026";
  seasonYear?: number;
}): EntitySocialCardPayload {
  const {
    entity,
    rank,
    category,
    eventType = "all-time",
    seasonYear,
  } = opts;
  const isAllTime = eventType === "all-time";
  const seasonLabel = String(seasonYear || ACTIVE_SEASON_YEAR || 2026);
  const flags = getCombinedFlags(entity).trim();
  const flagPrefix = flags && flags !== "🏳️" ? `${flags} ` : "";
  const pureName = `${flagPrefix}${String(entity.name || "").trim().toUpperCase()}`;

  const labelType = category === "gyms" ? "HOME GYM" : "TEAM";
  const shortType = category === "gyms" ? "GYM" : "TEAM";
  const ptsStr = Number(entity.pts || 0).toFixed(2);
  const playersCount = Math.round(
    Number(entity.playersCount || entity.players?.length || 0),
  );
  const sendsCount = Math.round(
    Number(
      entity.runsCount ||
        (entity as unknown as { sends?: number }).sends ||
        0,
    ),
  );
  const rankDisplay =
    rank === "UR" || playersCount < 3 ? "UR" : `#${rank}`;

  const locClean =
    entity.location && entity.location !== CONFIG.FALLBACKS.UNKNOWN_LOCATION
      ? entity.location.trim().toUpperCase()
      : "";
  const sublineParts = [
    locClean,
    isAllTime
      ? `ALL-TIME ${shortType} STANDINGS`
      : `${seasonLabel} ${shortType} STANDINGS`,
  ].filter(Boolean);

  return {
    title: `${pureName} — ${shortType} — APEX SKILL RUN`,
    ogTitle: pureName,
    description: `${labelType} / Rank: ${rankDisplay} / Points: ${ptsStr} / Players: ${playersCount} / Sends: ${sendsCount}`,
    ogHeadline: pureName,
    ogSubline: sublineParts.join(" / "),
    ogEyebrow: isAllTime ? labelType : `${labelType} / ${seasonLabel}`,
    ogStats: [
      { value: ptsStr, label: "POINTS" },
      { value: rankDisplay, label: "RANK" },
      { value: String(playersCount), label: "PLAYERS" },
      { value: String(sendsCount), label: "SENDS" },
    ],
  };
}

export function buildRegionSocialCard(opts: {
  regionUpper: string;
  flag?: string;
  challengesCount: number;
  sendsCount: number;
}): EntitySocialCardPayload {
  const flagClean = String(opts.flag || "").trim();
  const flagPrefix = flagClean && flagClean !== "🏳️" ? `${flagClean} ` : "";
  const pureName = `${flagPrefix}${String(opts.regionUpper || "").trim().toUpperCase()}`;
  const challenges = Math.round(opts.challengesCount);
  const sends = Math.round(opts.sendsCount);

  return {
    title: `${pureName} — APEX SKILL RUN`,
    ogTitle: pureName,
    description: `Challenges: ${challenges} / Sends: ${sends} / Regional Leaderboard on Apex Skill Run.`,
    ogHeadline: pureName,
    ogSubline: "REGIONAL CHALLENGE DIRECTORY & LEADERBOARD",
    ogEyebrow: "REGION",
    ogStats: [
      { value: String(challenges), label: "CHALLENGES" },
      { value: String(sends), label: "SENDS" },
    ],
  };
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
  const socialTitleRaw = opts.ogTitle?.trim() || opts.title;
  const safeSocialTitle = escapeHtml(socialTitleRaw);
  const safeDesc = escapeHtml(opts.description);
  const socialDescRaw = opts.ogDescription?.trim() || opts.description;
  const safeSocialDesc = escapeHtml(socialDescRaw);
  const hasCanonical = Boolean(opts.canonicalUrl && opts.canonicalUrl.trim());
  const safeCanonical = hasCanonical ? escapeHtml(opts.canonicalUrl!.trim()) : "";
  const safeOgImage = escapeHtml(opts.ogImageUrl);
  const defaultAlt = /apex skill run/i.test(socialTitleRaw)
    ? socialTitleRaw
    : `${socialTitleRaw} — Apex Skill Run`;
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
    `<meta property="og:title" content="${safeSocialTitle}">`,
  );
  out = replaceOrInjectHeadTag(
    out,
    /<meta\s+property="og:description"[^>]*>/i,
    `<meta property="og:description" content="${safeSocialDesc}">`,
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
    `<meta name="twitter:title" content="${safeSocialTitle}">`,
  );
  out = replaceOrInjectHeadTag(
    out,
    /<meta\s+(?:name|property)="twitter:description"[^>]*>/i,
    `<meta name="twitter:description" content="${safeSocialDesc}">`,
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
  } else if (opts.jsonLd === null || opts.noIndex) {
    out = stripHeadTag(
      out,
      /\s*<script\s+type="application\/ld\+json"[^>]*data-asr-jsonld="true"[^>]*>[\s\S]*?<\/script>/i,
    );
  }

  if (opts.extraHeadTags && opts.extraHeadTags.length > 0) {
    const block = opts.extraHeadTags.map((tag) => `    ${tag}`).join("\n");
    out = out.replace(/<\/head>/i, () => `${block}\n  </head>`);
  }

  return out;
}

export function injectHomeHeroPreload(
  html: string,
  posterHref = "/posters/hero-clip-0060.webp?v=4",
): string {
  const safeHref = escapeHtml(posterHref);
  const preloadTag = `<link rel="preload" href="${safeHref}" as="image" type="image/webp" fetchpriority="high" data-asr-hero-preload="1">`;
  if (/<link\b[^>]*\bdata-asr-hero-preload\b[^>]*>/i.test(html)) {
    return html.replace(
      /<link\b[^>]*\bdata-asr-hero-preload\b[^>]*>/i,
      () => preloadTag,
    );
  }
  const commentMarker = /(\n[ \t]*<!--\s*Route-scoped\b)/i;
  if (commentMarker.test(html)) {
    return html.replace(commentMarker, `\n    ${preloadTag}$1`);
  }
  const scriptMarker =
    /(\n[ \t]*<script>\s*\(function\s*\(\)\s*\{[\s\S]*?asr_skill_hero_video_index)/i;
  if (scriptMarker.test(html)) {
    return html.replace(scriptMarker, `\n    ${preloadTag}$1`);
  }
  return html.replace(/<\/head>/i, () => `    ${preloadTag}\n  </head>`);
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

export interface SitemapEntry {
  loc: string;
  lastmod?: string | null;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function buildSitemapXml(
  urls: ReadonlyArray<string | SitemapEntry>,
): string {
  const seen = new Map<string, string | null>();
  for (const item of urls) {
    const loc = typeof item === "string" ? item : item?.loc;
    if (!loc) continue;
    const rawMod = typeof item === "string" ? null : item?.lastmod ?? null;
    const validMod = rawMod && ISO_DATE_RE.test(rawMod) ? rawMod : null;
    const existing = seen.get(loc);
    if (!seen.has(loc) || (validMod && (!existing || validMod > existing))) {
      seen.set(loc, validMod);
    }
  }
  const entries = Array.from(seen.entries())
    .map(([loc, lastmod]) =>
      lastmod
        ? `  <url><loc>${escapeHtml(loc)}</loc><lastmod>${escapeHtml(lastmod)}</lastmod></url>`
        : `  <url><loc>${escapeHtml(loc)}</loc></url>`,
    )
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
    image: `${base}/asr.png`,
    applicationCategory: "SportsApplication",
    operatingSystem: "Any",
    description:
      "Open-source global skill parkour leaderboard, verified challenge directory, and GPS challenge map.",
    publisher: {
      "@type": "SportsOrganization",
      name: "Apex Skill Run",
      sport: "Parkour",
      url: `${base}/`,
      logo: `${base}/asr.png`,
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
  if (
    challenge.length !== undefined &&
    challenge.length !== null &&
    Number.isFinite(challenge.length) &&
    challenge.length > 0
  ) {
    additionalProperty.push({
      "@type": "PropertyValue",
      name: "Length",
      value: Math.round(challenge.length),
      unitCode: "MTR",
    });
  }
  if (
    challenge.elevation !== undefined &&
    challenge.elevation !== null &&
    Number.isFinite(challenge.elevation)
  ) {
    additionalProperty.push({
      "@type": "PropertyValue",
      name: "Elevation",
      value: Math.round(challenge.elevation),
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

function extractJsonLdPathname(rawUrl: unknown): string | null {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return null;
  try {
    return (
      new URL(rawUrl, "https://apexskillrun.com").pathname.replace(/\/+$/, "") ||
      "/"
    );
  } catch {
    return null;
  }
}

export function syncClientJsonLdTag(
  doc: Pick<Document, "head" | "querySelector" | "querySelectorAll" | "createElement"> | null | undefined,
  jsonLd: Record<string, unknown> | null,
  options?: { preservePrerendered?: boolean },
): void {
  if (!doc || !doc.head) return;
  const existingNodes = Array.from(
    doc.querySelectorAll('script[data-asr-jsonld="true"]'),
  );
  if (!jsonLd) {
    for (const node of existingNodes) {
      node.remove();
    }
    return;
  }
  let target = existingNodes[0] as HTMLScriptElement | undefined;
  if (existingNodes.length > 1) {
    for (let i = 1; i < existingNodes.length; i++) {
      existingNodes[i].remove();
    }
  }
  const isClientAuthored =
    Boolean(target) &&
    typeof target?.getAttribute === "function" &&
    target.getAttribute("data-asr-jsonld-client") === "true";

  if (options?.preservePrerendered && target?.textContent && !isClientAuthored) {
    try {
      const parsed = JSON.parse(target.textContent) as Record<string, unknown> | null;
      if (
        parsed &&
        typeof parsed === "object" &&
        parsed["@type"] === jsonLd["@type"]
      ) {
        const expectedPath = extractJsonLdPathname(jsonLd.url);
        const existingPath = extractJsonLdPathname(parsed.url);
        if (
          jsonLd["@type"] === "WebApplication" ||
          !expectedPath ||
          expectedPath === existingPath
        ) {
          return;
        }
      }
    } catch {
      // Malformed pre-existing JSON-LD; fall through and overwrite cleanly
    }
  }

  const serialized = JSON.stringify(jsonLd);
  if (!target) {
    target = doc.createElement("script");
    target.setAttribute("type", "application/ld+json");
    target.setAttribute("id", "asr-jsonld");
    target.setAttribute("data-asr-jsonld", "true");
    doc.head.appendChild(target);
  }
  target.setAttribute("data-asr-jsonld-client", "true");
  if (target.textContent !== serialized) {
    target.textContent = serialized;
  }
}

