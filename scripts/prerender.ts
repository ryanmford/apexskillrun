import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import {
  ACTIVE_SEASON_YEAR,
  CONFIG,
  createSlug,
  formatYYYYMMDD,
  isPlaceholderPlayer,
  normalizeName,
  parseCalendarDate,
  slugify,
  fixCountryEntity,
} from "../src/lib/asr-utils.ts";
import {
  fetchGoogleSheetCSV,
  validatePrerenderSnapshot,
  validateSheetCsvPayload,
} from "../src/lib/asr-data.ts";
import { computeAllState } from "../src/lib/asr-data-compute.ts";
import {
  dehydrateSnapshot,
  hydrateSnapshot,
  serializeDirectorySnapshot,
  buildPlayerDetailPayload,
  buildChallengeDetailPayload,
  type CompactSnapshotWire,
} from "../src/lib/asr-snapshot.ts";
import {
  OG_IMAGE_CACHE_BUST,
  renderOgPngBufferWithMeta,
  pruneUnusedBackdropCacheFiles,
  pruneUnusedOgCardCacheFiles,
  type BackdropFetchMeta,
  type FlagFetchMeta,
  type OgCardCacheMeta,
  type OgCardVisualOptions,
} from "../src/lib/asr-og.ts";
import {
  injectMetaTags,
  buildEntityBackdropLookup,
  buildPlayerSocialCard,
  buildChallengeSocialCard,
  buildSetterSocialCard,
  buildTeamSocialCard,
  buildRegionSocialCard,
  computeTieAwareTeamRanks,
  buildWebAppJsonLd,
  buildPersonJsonLd,
  buildChallengeJsonLd,
  buildRobotsTxt,
  buildSitemapXml,
  normalizeOrigin,
} from "../src/lib/asr-seo.ts";
import { injectStaticCspMetaTag } from "../src/lib/server-utils.ts";
import { getConfiguredUploadPublicOrigin } from "../src/lib/direct-upload.ts";
import { auditSnapshotIntegrity } from "../src/lib/snapshot-integrity.ts";
import type {
  ASRDataContext,
  PlayerProfile,
  SetterProfile,
  SkillData,
  TeamProfile,
} from "../src/types.ts";

const DIST_DIR = path.join(process.cwd(), "dist");
const BACKDROP_CACHE_DIR =
  process.env.OG_BACKDROP_CACHE_DIR ||
  path.join(process.cwd(), ".cache", "og-backdrops");
const BACKDROP_DIRTY_MARKER = path.join(
  path.dirname(BACKDROP_CACHE_DIR),
  "og-backdrops.dirty",
);
const FLAG_CACHE_DIR =
  process.env.OG_FLAG_CACHE_DIR ||
  path.join(process.cwd(), ".cache", "og-flags");
const FLAG_DIRTY_MARKER = path.join(
  path.dirname(FLAG_CACHE_DIR),
  "og-flags.dirty",
);
const CARD_CACHE_DIR =
  process.env.OG_CARD_CACHE_DIR ||
  path.join(process.cwd(), ".cache", "og-cards");
const CARD_DIRTY_MARKER = path.join(
  path.dirname(CARD_CACHE_DIR),
  "og-cards.dirty",
);
const SNAPSHOT_DIRTY_MARKER = path.join(
  path.dirname(CARD_CACHE_DIR),
  "healthy-snapshot.dirty",
);
const SITE_ORIGIN = normalizeOrigin(
  process.env.SITE_ORIGIN || "https://apexskillrun.com",
);
const SKIP_MAPBOX_OG = process.env.SKIP_MAPBOX_OG === "1";
const OG_CONCURRENCY = 4;

function safeRouteSegment(raw: string): string {
  return raw
    .trim()
    .replace(/[<>:"/\\|?*\p{Cc}]/gu, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

async function renderOgPng(
  outPath: string,
  title: string,
  desc: string,
  stats?: { value: string; label: string }[],
  coords?: [number, number] | null,
  visualOpts?: OgCardVisualOptions,
): Promise<{
  backdropMeta: BackdropFetchMeta;
  flagMeta: FlagFetchMeta;
  cardMeta: OgCardCacheMeta;
}> {
  const { png, backdropMeta, flagMeta, cardMeta } =
    await renderOgPngBufferWithMeta({
      title,
      desc,
      stats,
      coords,
      eyebrow: visualOpts?.eyebrow,
      accentHex: visualOpts?.accentHex,
      accentLightHex: visualOpts?.accentLightHex,
      skipMapbox: SKIP_MAPBOX_OG,
      backdropCacheDir: BACKDROP_CACHE_DIR,
      flagCacheDir: FLAG_CACHE_DIR,
      cardCacheDir: CARD_CACHE_DIR,
    });
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, png);
  return { backdropMeta, flagMeta, cardMeta };
}

function buildEntityAliasPaths(
  prefix: string,
  canonicalSlug: string,
  rawName: string,
): string[] {
  const aliases = new Set<string>();
  const legacyNorm = normalizeName(rawName);
  const altSlug = slugify(rawName);
  if (legacyNorm && legacyNorm !== canonicalSlug) {
    aliases.add(`/${prefix}/${encodeURIComponent(legacyNorm)}`);
  }
  if (altSlug && altSlug !== canonicalSlug) {
    aliases.add(`/${prefix}/${encodeURIComponent(altSlug)}`);
  }
  return Array.from(aliases);
}

interface RouteJob {
  routePath: string;
  aliasPaths?: string[];
  canonicalUrl?: string;
  ogFileName: string;
  title: string;
  ogTitle?: string;
  description: string;
  ogHeadline?: string;
  ogSubline?: string;
  ogEyebrow?: string;
  ogAccentHex?: string;
  ogAccentLightHex?: string;
  ogType?: string;
  stats?: { value: string; label: string }[];
  coords?: [number, number] | null;
  jsonLd?: Record<string, unknown> | null;
  lastmod?: string | null;
  preloadChunk?: string | null;
  preloadChunks?: Array<string | null | undefined>;
}

function toIsoDateOnly(raw: unknown): string | null {
  if (!raw) return null;
  const parsed = parseCalendarDate(String(raw));
  if (!parsed) return null;
  const iso = formatYYYYMMDD(parsed);
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : null;
}

function pickLatestIsoDate(...dates: Array<string | null | undefined>): string | null {
  let latest: string | null = null;
  for (const d of dates) {
    if (!d) continue;
    if (!latest || d > latest) latest = d;
  }
  return latest;
}

async function resolveLazyRouteChunks(distDir: string): Promise<{
  home: string | null;
  challenges: string | null;
  rankings: string | null;
  inspector: string | null;
}> {
  try {
    const files = await fs.readdir(path.join(distDir, "assets"));
    const findPrefix = (prefix: string) => {
      const match = files.find((f) => f.startsWith(prefix) && f.endsWith(".js"));
      return match ? `/assets/${match}` : null;
    };
    return {
      home: findPrefix("HomeView-"),
      challenges: findPrefix("MapSkillsView-"),
      rankings: findPrefix("RankingsView-"),
      inspector: findPrefix("InspectorBody-"),
    };
  } catch {
    return { home: null, challenges: null, rankings: null, inspector: null };
  }
}

async function runPool<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let idx = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const current = items[idx++];
      await worker(current);
    }
  });
  await Promise.all(runners);
}

async function main() {
  console.log(`[prerender] Starting ASR static prerender for ${SITE_ORIGIN}...`);

  const baseHtmlPath = path.join(DIST_DIR, "index.html");
  const baseHtml = await fs.readFile(baseHtmlPath, "utf-8");

  await fs.writeFile(path.join(DIST_DIR, ".nojekyll"), "", "utf-8");

  const cachedBaselinePath = path.join(
    process.cwd(),
    ".cache",
    "last-healthy-snapshot.json",
  );
  const { prevSnapshot, baselineSource } = await (async (): Promise<{
    prevSnapshot: ASRDataContext | null;
    baselineSource: "dist" | "live" | "cache" | "none";
  }> => {
    // Tier 1: local dist/snapshot.json (incremental local reruns)
    try {
      const prevRaw = await fs.readFile(path.join(DIST_DIR, "snapshot.json"), "utf-8");
      return {
        prevSnapshot: hydrateSnapshot(
          JSON.parse(prevRaw) as CompactSnapshotWire,
        ) as unknown as ASRDataContext,
        baselineSource: "dist",
      };
    } catch {
      // Fall through to Tier 2
    }

    // Tier 2: live deployed snapshot.json on clean CI runners
    try {
      const liveRes = await fetch(`${SITE_ORIGIN}/snapshot.json`, {
        signal: AbortSignal.timeout(6000),
      });
      if (liveRes.ok) {
        const liveJson = (await liveRes.json()) as CompactSnapshotWire;
        if (liveJson && typeof liveJson === "object") {
          return {
            prevSnapshot: hydrateSnapshot(liveJson) as unknown as ASRDataContext,
            baselineSource: "live",
          };
        }
      }
    } catch {
      // Fall through to Tier 3
    }

    // Tier 3: cached last-healthy-snapshot.json from GitHub Actions cache
    try {
      const cachedRaw = await fs.readFile(cachedBaselinePath, "utf-8");
      return {
        prevSnapshot: hydrateSnapshot(
          JSON.parse(cachedRaw) as CompactSnapshotWire,
        ) as unknown as ASRDataContext,
        baselineSource: "cache",
      };
    } catch {
      return { prevSnapshot: null, baselineSource: "none" };
    }
  })();

  if (baselineSource !== "none") {
    console.log(`[prerender] Loaded previous snapshot baseline from ${baselineSource}.`);
  }

  const fetchValidatedSheet = async (gid: string, label: string): Promise<string> => {
    const csv = await fetchGoogleSheetCSV(CONFIG.SPREADSHEET_ID, gid, {
      skipProxy: true,
      retries: 2,
      timeoutMs: 15000,
    });
    const check = validateSheetCsvPayload(csv, label);
    if (!check.valid) {
      throw new Error(check.reason || `Invalid CSV payload for ${label}`);
    }
    return csv;
  };

  const [rM, rF, rLive, rSet] = await Promise.all([
    fetchValidatedSheet(CONFIG.SHEET_GIDS.MENS, "MENS"),
    fetchValidatedSheet(CONFIG.SHEET_GIDS.WOMENS, "WOMENS"),
    fetchValidatedSheet(CONFIG.SHEET_GIDS.LIVE, "LIVE"),
    fetchValidatedSheet(CONFIG.SHEET_GIDS.SETS, "SETS"),
  ]);

  const computed: ASRDataContext = computeAllState({
    rM,
    rF,
    rLive,
    rSet,
    hasTotalError: false,
    hasPartialError: false,
  });

  const integrity = validatePrerenderSnapshot(
    { rM, rF, rLive, rSet },
    computed,
    prevSnapshot,
  );
  if (!integrity.ok) {
    console.error(`[prerender] Snapshot integrity check failed: ${integrity.reason}`);
    process.exit(1);
  }

  const structuralIntegrity = auditSnapshotIntegrity(computed);
  if (structuralIntegrity.warnings.length > 0) {
    console.warn(
      `[prerender] Snapshot integrity warnings (${structuralIntegrity.warnings.length}): ${structuralIntegrity.warnings.slice(0, 6).join(" | ")}`,
    );
  }
  if (!structuralIntegrity.ok) {
    console.error(
      `[prerender] Snapshot structural integrity audit failed (${structuralIntegrity.errors.length} errors):\n  - ${structuralIntegrity.errors.slice(0, 15).join("\n  - ")}`,
    );
    process.exit(1);
  }

  const snapshotPayload: ASRDataContext = {
    ...computed,
    snapshotKind: "full",
    lastUpdated: Date.now(),
  };
  const compactSnapshot = dehydrateSnapshot(snapshotPayload);
  const directoryPayload = serializeDirectorySnapshot(snapshotPayload);
  const compactSnapshotJson = JSON.stringify(compactSnapshot);

  const stripVolatileTimestamp = (rawJson: string): string =>
    rawJson.replace(/"lastUpdated":\d+,?/g, "");

  await fs.mkdir(path.dirname(cachedBaselinePath), { recursive: true });
  let baselineChanged: boolean;
  try {
    const existingBaselineRaw = await fs.readFile(cachedBaselinePath, "utf-8");
    baselineChanged =
      stripVolatileTimestamp(existingBaselineRaw) !==
      stripVolatileTimestamp(compactSnapshotJson);
  } catch {
    baselineChanged = true;
  }

  await Promise.all([
    fs.writeFile(path.join(DIST_DIR, "snapshot.json"), compactSnapshotJson, "utf-8"),
    fs.writeFile(
      path.join(DIST_DIR, "snapshot-directory.json"),
      JSON.stringify(directoryPayload),
      "utf-8",
    ),
    ...(baselineChanged
      ? [
          fs.writeFile(cachedBaselinePath, compactSnapshotJson, "utf-8"),
          fs.writeFile(
            SNAPSHOT_DIRTY_MARKER,
            JSON.stringify({
              baselineChanged: true,
              at: new Date().toISOString(),
            }),
            "utf-8",
          ),
        ]
      : [fs.unlink(SNAPSHOT_DIRTY_MARKER).catch(() => {})]),
  ]);

  // Write static per-entity detail JSONs so static hosting supports lazy detail hydration
  const playersDataDir = path.join(DIST_DIR, "data", "players");
  const challengesDataDir = path.join(DIST_DIR, "data", "challenges");
  await Promise.all([
    fs.mkdir(playersDataDir, { recursive: true }),
    fs.mkdir(challengesDataDir, { recursive: true }),
  ]);

  const playerDetailSlugs = new Set<string>();
  for (const player of [
    ...((computed.data || []) as PlayerProfile[]),
    ...(Object.values(computed.atMet || {}) as PlayerProfile[]),
  ]) {
    if (!player?.name || isPlaceholderPlayer(player.name)) continue;
    const slug = slugify(player.name) || normalizeName(player.name);
    if (slug) playerDetailSlugs.add(slug);
  }
  for (const setter of (computed.settersWithImpact || []) as SetterProfile[]) {
    if (!setter?.name || isPlaceholderPlayer(setter.name)) continue;
    const slug = slugify(setter.name) || normalizeName(setter.name);
    if (slug) playerDetailSlugs.add(slug);
  }

  let writtenPlayerDetails = 0;
  await runPool(Array.from(playerDetailSlugs), 16, async (slug) => {
    const detail = buildPlayerDetailPayload(snapshotPayload, slug);
    if (!detail) return;
    await fs.writeFile(
      path.join(playersDataDir, `${safeRouteSegment(slug)}.json`),
      JSON.stringify(detail),
      "utf-8",
    );
    writtenPlayerDetails++;
  });

  const challengeDetailSlugs = new Set<string>();
  for (const skill of (computed.masterSkillList || []) as SkillData[]) {
    const slug = slugify(skill?.name || "") || normalizeName(skill?.name || "");
    if (slug) challengeDetailSlugs.add(slug);
  }

  let writtenChallengeDetails = 0;
  await runPool(Array.from(challengeDetailSlugs), 16, async (slug) => {
    const detail = buildChallengeDetailPayload(snapshotPayload, slug);
    if (!detail) return;
    await fs.writeFile(
      path.join(challengesDataDir, `${safeRouteSegment(slug)}.json`),
      JSON.stringify(detail),
      "utf-8",
    );
    writtenChallengeDetails++;
  });

  const kpi = (computed.kpiStats || {}) as {
    players?: number;
    challenges?: number;
    sends?: number;
    countries?: number;
    totalAthletes?: number;
    totalSkills?: number;
    totalRuns?: number;
    totalCountries?: number;
  };
  const totalPlayers = Number(kpi.players ?? kpi.totalAthletes ?? computed.data.length ?? 0);
  const totalChallenges = Number(kpi.challenges ?? kpi.totalSkills ?? computed.masterSkillList.length ?? 0);
  const totalSends = Number(kpi.sends ?? kpi.totalRuns ?? 0);
  const totalCountries = Number(kpi.countries ?? kpi.totalCountries ?? 0);

  console.log(
    `[prerender] Wrote dist/snapshot.json, snapshot-directory.json, ${writtenPlayerDetails} player JSONs, ${writtenChallengeDetails} challenge JSONs (${totalPlayers} players, ${totalChallenges} challenges, ${totalSends} sends, ${totalCountries} countries)`,
  );

  const globalStats = [
    { value: String(totalChallenges), label: "CHALLENGES" },
    { value: String(totalPlayers), label: "PLAYERS" },
    { value: String(totalSends), label: "SENDS" },
    { value: String(totalCountries), label: "COUNTRIES" },
  ];

  const webAppJsonLd = buildWebAppJsonLd(SITE_ORIGIN, {
    totalAthletes: totalPlayers,
    totalSkills: totalChallenges,
    totalRuns: totalSends,
    totalCountries,
  });

  const backdropLookup = buildEntityBackdropLookup(computed);
  const lazyChunks = await resolveLazyRouteChunks(DIST_DIR);
  const setterSetsByNorm = new Map<string, number>();
  const setterLastModByNorm = new Map<string, string>();
  for (const s of (computed.settersWithImpact || []) as SetterProfile[]) {
    const norm = normalizeName(s?.name || "");
    if (norm) setterSetsByNorm.set(norm, Number(s.sets || 0));
  }

  // Precompute honest per-challenge & global latest verified send/set dates (YYYY-MM-DD)
  const challengeLastModByUpper = new Map<string, string>();
  let latestGlobalDate: string | null = null;
  for (const skill of (computed.masterSkillList || []) as SkillData[]) {
    const upper = String(skill?.name || "").toUpperCase();
    if (!upper) continue;
    let maxDate = toIsoDateOnly(skill.dateSet);
    const history = computed.skillRunsHistory?.[upper] || [];
    for (const run of history) {
      maxDate = pickLatestIsoDate(maxDate, toIsoDateOnly(run?.date));
    }
    if (maxDate) {
      challengeLastModByUpper.set(upper, maxDate);
      latestGlobalDate = pickLatestIsoDate(latestGlobalDate, maxDate);
    }
    const setDate = toIsoDateOnly(skill.dateSet);
    if (setDate) {
      const rawLeads = Array.isArray(skill.leadSetters)
        ? skill.leadSetters
        : String(skill.leadSetters || "").split(",");
      const rawAssists = Array.isArray(skill.assistantsetters)
        ? skill.assistantsetters
        : String(skill.assistantsetters || "").split(",");
      for (const rawSetter of [...rawLeads, ...rawAssists]) {
        const norm = normalizeName(String(rawSetter || ""));
        if (!norm) continue;
        const nextSetterDate = pickLatestIsoDate(setterLastModByNorm.get(norm), setDate);
        if (nextSetterDate) setterLastModByNorm.set(norm, nextSetterDate);
      }
    }
  }

  const jobs: RouteJob[] = [
    {
      routePath: "/home",
      canonicalUrl: `${SITE_ORIGIN}/`,
      ogFileName: "home.png",
      title: "APEX SKILL RUN",
      ogTitle: "APEX SKILL RUN",
      description: `Global skill parkour leaderboards, ${totalChallenges} verified challenges, ${totalPlayers} players, and ${totalSends} sends across ${totalCountries} countries.`,
      ogHeadline: "APEX SKILL RUN",
      ogSubline: "LVL 1-100 PARKOUR SKILL CHALLENGES",
      ogEyebrow: "GLOBAL NETWORK",
      stats: globalStats,
      jsonLd: webAppJsonLd,
      lastmod: latestGlobalDate,
      preloadChunk: lazyChunks.home,
    },
    {
      routePath: "/challenges",
      aliasPaths: ["/map"],
      ogFileName: "challenges.png",
      title: "CHALLENGE MAP — APEX SKILL RUN",
      ogTitle: "CHALLENGE MAP",
      description: `Explore ${totalChallenges} verified outdoor parkour challenges and ${totalSends} sends across ${totalCountries} countries.`,
      ogHeadline: "CHALLENGE MAP",
      ogSubline: "VERIFIED OUTDOOR CHALLENGES WORLDWIDE",
      ogEyebrow: "GLOBAL MAP",
      stats: globalStats,
      jsonLd: webAppJsonLd,
      lastmod: latestGlobalDate,
      preloadChunk: lazyChunks.challenges,
    },
    {
      routePath: "/rankings",
      aliasPaths: [
        "/stats",
        "/hof",
        "/wof",
        "/players",
        "/setters",
        "/teams",
        "/gyms",
        "/regions",
      ],
      ogFileName: "rankings.png",
      title: "GLOBAL RANKINGS — APEX SKILL RUN",
      ogTitle: "GLOBAL RANKINGS",
      description: `All-Time & ${String(computed.activeSeasonYear || ACTIVE_SEASON_YEAR)} leaderboards across ${totalPlayers} players, ${totalChallenges} challenges, ${totalSends} sends, and ${totalCountries} countries.`,
      ogHeadline: "GLOBAL RANKINGS",
      ogSubline: `ALL-TIME & ${String(computed.activeSeasonYear || ACTIVE_SEASON_YEAR)} SEASON LEADERBOARDS`,
      ogEyebrow: "LEADERBOARDS",
      stats: globalStats,
      jsonLd: webAppJsonLd,
      lastmod: latestGlobalDate,
      preloadChunk: lazyChunks.rankings,
    },
    {
      routePath: "/submit",
      canonicalUrl: `${SITE_ORIGIN}/submit`,
      ogFileName: "submit.png",
      title: "SUBMIT A SEND — APEX SKILL RUN",
      ogTitle: "SUBMIT A SEND",
      description: `Submit video proof of your send or propose a new outdoor challenge across ${totalChallenges} challenges and ${totalCountries} countries.`,
      ogHeadline: "SUBMIT A SEND",
      ogSubline: "SUBMIT VIDEO PROOF OR PROPOSE A NEW CHALLENGE",
      ogEyebrow: "SUBMISSIONS",
      stats: globalStats,
      jsonLd: webAppJsonLd,
      lastmod: latestGlobalDate,
      preloadChunks: [lazyChunks.home],
    },
  ];

  // Challenges first so their Mapbox backdrop tiles populate memory/disk cache before Players/Setters/Gyms/Regions reuse them
  const seenChallengeSlugs = new Set<string>();
  for (const skill of (computed.masterSkillList || []) as SkillData[]) {
    const slug = createSlug(skill.name || "") || normalizeName(skill.name || "");
    if (!slug || seenChallengeSlugs.has(slug)) continue;
    seenChallengeSlugs.add(slug);

    const card = buildChallengeSocialCard(skill);
    const level = Math.round(Number(skill.points || 0));

    jobs.push({
      routePath: `/challenges/${encodeURIComponent(slug)}`,
      aliasPaths: buildEntityAliasPaths("challenges", slug, skill.name || ""),
      ogFileName: `challenges-${safeRouteSegment(slug)}.png`,
      title: card.title,
      ogTitle: card.ogTitle,
      description: card.description,
      ogHeadline: card.ogHeadline,
      ogSubline: card.ogSubline,
      ogEyebrow: card.ogEyebrow,
      ogAccentHex: card.ogAccentHex,
      ogAccentLightHex: card.ogAccentLightHex,
      stats: card.ogStats,
      coords: Array.isArray(skill.parsedCoords) ? skill.parsedCoords : null,
      jsonLd: buildChallengeJsonLd(SITE_ORIGIN, {
        name: skill.name,
        slug,
        city: skill.city,
        stateProv: skill.stateProv,
        country: skill.country,
        points: level,
        length: Number(skill.length || 0) || undefined,
        elevation: Number(skill.elevation || 0) || undefined,
        parsedCoords: skill.parsedCoords || null,
        notes: skill.notes,
      }),
      lastmod: challengeLastModByUpper.get(String(skill.name || "").toUpperCase()) || null,
      preloadChunks: [lazyChunks.challenges, lazyChunks.inspector],
    });
  }

  // Players (computed rankings + any additional metadata-only players/setters in atMet)
  const seenPlayerSlugs = new Set<string>();
  const allPrerenderPlayers: PlayerProfile[] = [
    ...((computed.data || []) as PlayerProfile[]),
    ...(Object.values(computed.atMet || {}) as PlayerProfile[]),
  ];
  for (const player of allPrerenderPlayers) {
    if (!player?.name || isPlaceholderPlayer(player.name)) continue;
    const slug = createSlug(player.name) || normalizeName(player.name);
    if (!slug || seenPlayerSlugs.has(slug)) continue;
    seenPlayerSlugs.add(slug);

    const gender = player.gender || "M";
    const pKey = player.pKey || normalizeName(player.name);
    const lbEntry = computed.playerLB_AT?.[gender]?.[pKey];
    const setsCount = setterSetsByNorm.get(normalizeName(player.name)) || 0;
    const card = buildPlayerSocialCard({
      player,
      lbEntry,
      setsCount,
      eventType: "all-time",
    });

    jobs.push({
      routePath: `/players/${encodeURIComponent(slug)}`,
      aliasPaths: buildEntityAliasPaths("players", slug, player.name),
      ogFileName: `players-${safeRouteSegment(slug)}.png`,
      title: card.title,
      ogTitle: card.ogTitle,
      description: card.description,
      ogHeadline: card.ogHeadline,
      ogSubline: card.ogSubline,
      ogEyebrow: card.ogEyebrow,
      ogType: "profile",
      stats: card.ogStats,
      coords: backdropLookup.getPlayerCoords(pKey),
      jsonLd: buildPersonJsonLd(SITE_ORIGIN, {
        name: player.name,
        slug,
        role: "player",
        countryName: player.countryName,
        homeGym: player.homeGym,
        ig: player.ig,
        description: card.description,
      }),
      lastmod: toIsoDateOnly(player.latestRunDate),
      preloadChunks: [lazyChunks.rankings, lazyChunks.inspector],
    });
  }

  // Setters
  const seenSetterSlugs = new Set<string>();
  for (const setter of (computed.settersWithImpact || []) as SetterProfile[]) {
    if (!setter?.name || isPlaceholderPlayer(setter.name)) continue;
    const slug = createSlug(setter.name) || normalizeName(setter.name);
    if (!slug || seenSetterSlugs.has(slug)) continue;
    seenSetterSlugs.add(slug);

    const norm = normalizeName(setter.name);
    const athleteMeta = norm ? computed.atMet?.[norm] : undefined;
    const card = buildSetterSocialCard({ setter, athleteMeta });

    jobs.push({
      routePath: `/setters/${encodeURIComponent(slug)}`,
      aliasPaths: buildEntityAliasPaths("setters", slug, setter.name),
      ogFileName: `setters-${safeRouteSegment(slug)}.png`,
      title: card.title,
      ogTitle: card.ogTitle,
      description: card.description,
      ogHeadline: card.ogHeadline,
      ogSubline: card.ogSubline,
      ogEyebrow: card.ogEyebrow,
      ogType: "profile",
      stats: card.ogStats,
      coords: backdropLookup.getSetterCoords(norm || setter.name),
      jsonLd: buildPersonJsonLd(SITE_ORIGIN, {
        name: setter.name,
        slug,
        role: "setter",
        countryName: setter.countryName,
        homeGym: setter.homeGym,
        ig: setter.ig,
        description: card.description,
      }),
      lastmod: pickLatestIsoDate(
        norm ? setterLastModByNorm.get(norm) : null,
        toIsoDateOnly(athleteMeta?.latestRunDate),
      ),
      preloadChunks: [lazyChunks.rankings, lazyChunks.inspector],
    });
  }

  // Gyms & Teams (tie-aware ranks + zero-cost roster top-send Mapbox backdrop)
  for (const cat of ["gyms", "teams"] as const) {
    const teamsAgg = computed.teamsAggregated as
      | Record<string, { allTime?: TeamProfile[] }>
      | undefined;
    const list: TeamProfile[] = teamsAgg?.[cat]?.allTime || [];
    const qualifiedPool = list.filter(
      (t) => Number(t?.playersCount || t?.players?.length || 0) >= 3,
    );
    const tieRanks = computeTieAwareTeamRanks(qualifiedPool);
    const qualRankByName = new Map<string, number>();
    qualifiedPool.forEach((t, qIdx) => {
      qualRankByName.set(normalizeName(t.name || ""), tieRanks[qIdx] || qIdx + 1);
    });
    const seen = new Set<string>();
    list.forEach((entity) => {
      const slug = createSlug(entity.name || "") || normalizeName(entity.name || "");
      if (!slug || seen.has(slug)) return;
      seen.add(slug);

      const card = buildTeamSocialCard({
        entity,
        rank: qualRankByName.get(normalizeName(entity.name || "")) ?? "UR",
        category: cat,
        eventType: "all-time",
      });

      jobs.push({
        routePath: `/${cat}/${encodeURIComponent(slug)}`,
        aliasPaths: buildEntityAliasPaths(cat, slug, entity.name || ""),
        ogFileName: `${cat}-${safeRouteSegment(slug)}.png`,
        title: card.title,
        ogTitle: card.ogTitle,
        description: card.description,
        ogHeadline: card.ogHeadline,
        ogSubline: card.ogSubline,
        ogEyebrow: card.ogEyebrow,
        stats: card.ogStats,
        coords: backdropLookup.getTeamCoords(entity),
        jsonLd: webAppJsonLd,
        preloadChunks: [lazyChunks.rankings, lazyChunks.inspector],
      });
    });
  }

  // Regions (unique countries from masterSkillList)
  const seenRegions = new Set<string>();
  for (const skill of (computed.masterSkillList || []) as SkillData[]) {
    const country = String(skill.country || "").trim();
    if (!country || country === "UNKNOWN") continue;
    const upper = country.toUpperCase();
    const slug = createSlug(upper) || normalizeName(upper);
    if (!slug || seenRegions.has(slug)) continue;
    seenRegions.add(slug);

    const countrySkills = (computed.masterSkillList || []).filter(
      (s) => String(s.country || "").trim().toUpperCase() === upper,
    );
    const sends = countrySkills.reduce(
      (sum, s) => sum + Number(s.totalAllTimeRuns || 0),
      0,
    );
    const flagInfo = fixCountryEntity(upper, "");
    const card = buildRegionSocialCard({
      regionUpper: upper,
      flag: flagInfo.flag,
      challengesCount: countrySkills.length,
      sendsCount: sends,
    });

    const regionAliases = buildEntityAliasPaths("regions", slug, upper);
    const legacyUpperPath = `/regions/${encodeURIComponent(upper)}`;
    if (upper !== slug && !regionAliases.includes(legacyUpperPath)) {
      regionAliases.push(legacyUpperPath);
    }

    jobs.push({
      routePath: `/regions/${encodeURIComponent(slug)}`,
      aliasPaths: regionAliases,
      ogFileName: `regions-${safeRouteSegment(slug)}.png`,
      title: card.title,
      ogTitle: card.ogTitle,
      description: card.description,
      ogHeadline: card.ogHeadline,
      ogSubline: card.ogSubline,
      ogEyebrow: card.ogEyebrow,
      stats: card.ogStats,
      coords: backdropLookup.getCountryCoords(upper),
      jsonLd: webAppJsonLd,
      lastmod: countrySkills.reduce<string | null>(
        (acc, s) =>
          pickLatestIsoDate(
            acc,
            challengeLastModByUpper.get(String(s.name || "").toUpperCase()),
          ),
        null,
      ),
      preloadChunks: [lazyChunks.rankings, lazyChunks.inspector],
    });
  }

  const uploadPublicOrigin = getConfiguredUploadPublicOrigin();
  const staticCspOptions = {
    apiOrigin: process.env.VITE_API_ORIGIN || null,
    appsScriptWebhookUrl: process.env.VITE_APPS_SCRIPT_WEBHOOK_URL || null,
  };

  // Update root index.html with home metadata + pre-script LCP hero poster preload + WebApp JSON-LD + static CSP meta
  const homeOgUrl = `${SITE_ORIGIN}/og/home.png?v=${OG_IMAGE_CACHE_BUST}`;
  const homeDescription = `Global skill parkour leaderboards, ${totalChallenges} verified challenges, and ${totalPlayers} players across ${totalCountries} countries.`;
  const rootHtml = injectStaticCspMetaTag(
    injectMetaTags(baseHtml, {
      title: "Apex Skill Run",
      ogTitle: "APEX SKILL RUN",
      description: homeDescription,
      canonicalUrl: `${SITE_ORIGIN}/`,
      ogImageUrl: homeOgUrl,
      jsonLd: webAppJsonLd,
      extraHeadTags: lazyChunks.home
        ? [`<link rel="modulepreload" href="${lazyChunks.home}" crossorigin />`]
        : undefined,
    }),
    uploadPublicOrigin,
    staticCspOptions,
  );
  await fs.writeFile(baseHtmlPath, rootHtml, "utf-8");

  // GitHub Pages SPA 404 fallback: keep noindex for crawlers, omit home canonical/og:url so
  // unbuilt deep links never collapse onto `/`, and use neutral OG tags so brand-new players/challenges
  // shared before the next hourly rebuild never cache "Page Not Found".
  const notFoundHtml = injectStaticCspMetaTag(
    injectMetaTags(baseHtml, {
      title: "APEX SKILL RUN",
      ogTitle: "APEX SKILL RUN",
      description: homeDescription,
      canonicalUrl: null,
      ogImageUrl: homeOgUrl,
      noIndex: true,
    }),
    uploadPublicOrigin,
    staticCspOptions,
  );
  await fs.writeFile(path.join(DIST_DIR, "404.html"), notFoundHtml, "utf-8");

  // Render static OG cards & HTML files in a controlled pool
  let renderedOgCount = 0;
  let renderedHtmlCount = 0;
  const activeBackdropFilenames = new Set<string>();
  const activeCardFilenames = new Set<string>();
  const backdropStats = {
    diskHits: 0,
    memoryHits: 0,
    fetched: 0,
    failed: 0,
    authBlocked: 0,
  };
  const flagStats = {
    diskHits: 0,
    memoryHits: 0,
    fetched: 0,
  };
  const cardStats = {
    diskHits: 0,
    rendered: 0,
  };

  await runPool(jobs, OG_CONCURRENCY, async (job) => {
    const ogOutPath = path.join(DIST_DIR, "og", job.ogFileName);
    const ogUrl = `${SITE_ORIGIN}/og/${job.ogFileName}?v=${OG_IMAGE_CACHE_BUST}`;
    try {
      const { backdropMeta: meta, flagMeta, cardMeta } = await renderOgPng(
        ogOutPath,
        job.ogHeadline || job.ogTitle || job.title,
        job.ogSubline ?? job.description,
        job.stats,
        job.coords,
        {
          eyebrow: job.ogEyebrow,
          accentHex: job.ogAccentHex,
          accentLightHex: job.ogAccentLightHex,
        },
      );
      if (meta.cacheFilename) {
        activeBackdropFilenames.add(meta.cacheFilename);
      }
      if (cardMeta.cacheFilename) {
        activeCardFilenames.add(cardMeta.cacheFilename);
      }
      if (cardMeta.source === "disk") cardStats.diskHits++;
      else cardStats.rendered++;
      if (job.coords && !SKIP_MAPBOX_OG) {
        if (meta.source === "disk") backdropStats.diskHits++;
        else if (meta.source === "memory") backdropStats.memoryHits++;
        else if (meta.source === "network") backdropStats.fetched++;
        else if (meta.authBlocked) backdropStats.authBlocked++;
        else backdropStats.failed++;
      }
      flagStats.diskHits += flagMeta.diskHits;
      flagStats.memoryHits += flagMeta.memoryHits;
      flagStats.fetched += flagMeta.fetched;
      renderedOgCount++;
    } catch (err) {
      console.warn(`[prerender] OG render fallback for ${job.routePath}:`, err);
    }

    const jobPreloadChunks = Array.from(
      new Set(
        [job.preloadChunk, ...(job.preloadChunks || [])].filter(
          (chunk): chunk is string => Boolean(chunk),
        ),
      ),
    );

    const html = injectStaticCspMetaTag(
      injectMetaTags(baseHtml, {
        title: job.title,
        ogTitle: job.ogTitle,
        description: job.description,
        canonicalUrl: job.canonicalUrl || `${SITE_ORIGIN}${job.routePath}`,
        ogImageUrl: ogUrl,
        ogType: job.ogType || "website",
        jsonLd: job.jsonLd || webAppJsonLd,
        extraHeadTags:
          jobPreloadChunks.length > 0
            ? jobPreloadChunks.map(
                (chunk) =>
                  `<link rel="modulepreload" href="${chunk}" crossorigin />`,
              )
            : undefined,
      }),
      uploadPublicOrigin,
      staticCspOptions,
    );

    // Write canonical directory index (/players/franco-noviello/index.html)
    // plus any legacy alias paths (/players/franconoviello/index.html) sharing the same canonical URL & OG card
    const writePaths = [job.routePath, ...(job.aliasPaths || [])];
    for (const targetRoute of writePaths) {
      const relDir = targetRoute
        .replace(/^\/+/, "")
        .split("/")
        .map((seg) => decodeURIComponent(seg))
        .join(path.sep);
      const outHtmlPath = path.join(DIST_DIR, relDir, "index.html");
      await fs.mkdir(path.dirname(outHtmlPath), { recursive: true });
      await fs.writeFile(outHtmlPath, html, "utf-8");
      renderedHtmlCount++;
    }
  });

  // Prune stale Mapbox OG backdrop & rendered OG card cache files and write dirty markers if changed
  const [prunedBackdrops, prunedCards] = await Promise.all([
    pruneUnusedBackdropCacheFiles(BACKDROP_CACHE_DIR, activeBackdropFilenames),
    pruneUnusedOgCardCacheFiles(CARD_CACHE_DIR, activeCardFilenames),
  ]);
  if (backdropStats.fetched > 0 || prunedBackdrops > 0) {
    await fs.mkdir(path.dirname(BACKDROP_DIRTY_MARKER), { recursive: true });
    await fs.writeFile(
      BACKDROP_DIRTY_MARKER,
      JSON.stringify({
        fetched: backdropStats.fetched,
        pruned: prunedBackdrops,
        at: new Date().toISOString(),
      }),
      "utf-8",
    );
  } else {
    await fs.unlink(BACKDROP_DIRTY_MARKER).catch(() => {});
  }

  if (flagStats.fetched > 0) {
    await fs.mkdir(path.dirname(FLAG_DIRTY_MARKER), { recursive: true });
    await fs.writeFile(
      FLAG_DIRTY_MARKER,
      JSON.stringify({
        fetched: flagStats.fetched,
        at: new Date().toISOString(),
      }),
      "utf-8",
    );
  } else {
    await fs.unlink(FLAG_DIRTY_MARKER).catch(() => {});
  }

  if (cardStats.rendered > 0 || prunedCards > 0) {
    await fs.mkdir(path.dirname(CARD_DIRTY_MARKER), { recursive: true });
    await fs.writeFile(
      CARD_DIRTY_MARKER,
      JSON.stringify({
        rendered: cardStats.rendered,
        pruned: prunedCards,
        at: new Date().toISOString(),
      }),
      "utf-8",
    );
  } else {
    await fs.unlink(CARD_DIRTY_MARKER).catch(() => {});
  }

  // Write sitemap.xml & robots.txt (canonical `/` only, excluding `/home` alias, with honest per-route lastmod)
  const sitemapEntries = [
    { loc: `${SITE_ORIGIN}/`, lastmod: latestGlobalDate },
    ...jobs
      .filter((j) => j.routePath !== "/home")
      .map((j) => ({
        loc: `${SITE_ORIGIN}${j.routePath}`,
        lastmod: j.lastmod ?? null,
      })),
  ];
  await Promise.all([
    fs.writeFile(
      path.join(DIST_DIR, "sitemap.xml"),
      buildSitemapXml(sitemapEntries),
      "utf-8",
    ),
    fs.writeFile(
      path.join(DIST_DIR, "robots.txt"),
      buildRobotsTxt(SITE_ORIGIN),
      "utf-8",
    ),
  ]);

  // Sync post-prerender dist/index.html MD5 revision into Workbox dist/sw.js so installed PWAs
  // immediately detect hourly prerendered KPI/CSP/meta updates instead of keeping the pre-prerender hash.
  try {
    const swPath = path.join(DIST_DIR, "sw.js");
    const [finalIndexBuf, swContent] = await Promise.all([
      fs.readFile(baseHtmlPath),
      fs.readFile(swPath, "utf-8"),
    ]);
    const freshRevision = crypto
      .createHash("md5")
      .update(finalIndexBuf)
      .digest("hex");
    const updatedSw = swContent.replace(
      /(\{\s*url:\s*["']index\.html["']\s*,\s*revision:\s*["'])[a-f0-9]+(["']\s*\})/i,
      `$1${freshRevision}$2`,
    );
    if (updatedSw !== swContent) {
      await fs.writeFile(swPath, updatedSw, "utf-8");
    }
  } catch {
    // dist/sw.js may be absent in custom non-PWA invocations
  }

  // Prune non-production AI Studio helper assets if present
  await fs
    .rm(path.join(DIST_DIR, "assets", "aistudio"), {
      recursive: true,
      force: true,
    })
    .catch(() => {});

  console.log(
    `[prerender] OG cards: ${cardStats.diskHits} disk hits, ${cardStats.rendered} rendered, ${prunedCards} pruned.`,
  );
  console.log(
    `[prerender] Mapbox OG backdrops: ${backdropStats.diskHits} disk hits, ${backdropStats.memoryHits} mem hits, ${backdropStats.fetched} fetched, ${prunedBackdrops} pruned, ${backdropStats.failed} failed${backdropStats.authBlocked ? `, ${backdropStats.authBlocked} auth-blocked` : ""}.`,
  );
  console.log(
    `[prerender] Twemoji OG flags: ${flagStats.diskHits} disk hits, ${flagStats.memoryHits} mem hits, ${flagStats.fetched} fetched.`,
  );
  console.log(
    `[prerender] Done! Generated ${renderedHtmlCount} static HTML pages, ${renderedOgCount} OG PNG cards, snapshot.json, sitemap.xml, and robots.txt.`,
  );
}

main().catch((err) => {
  console.error("[prerender] Fatal error:", err);
  process.exit(1);
});
