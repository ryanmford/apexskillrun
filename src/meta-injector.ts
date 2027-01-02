import crypto from "crypto";
import { brotliAsync, gzipAsync } from "../server/compression.ts";
import {
  ACTIVE_SEASON_YEAR,
  normalizeDivisionParam,
  normalizeName,
  createSlug,
  CONFIG,
  getCombinedFlags,
  fixCountryEntity,
  matchesRegionTarget,
} from "./lib/asr-utils.ts";
import { safeDecodeSegment } from "./lib/core-utils.ts";
import { computeAllState } from "./lib/asr-data-compute.ts";
import { validateMinimumFeedIntegrity } from "./lib/asr-data.ts";
import {
  dehydrateSnapshot,
  serializeDirectorySnapshot,
  isDegradedSnapshotUpdate,
  filterChallengesByLocationAndSetter,
  type DirectorySnapshot,
} from "./lib/asr-snapshot.ts";
import {
  buildEntityBackdropLookup,
  buildPlayerSocialCard,
  buildChallengeSocialCard,
  buildSetterSocialCard,
  buildTeamSocialCard,
  buildRegionSocialCard,
  computeTieAwareTeamRanks,
  type EntityBackdropLookup,
} from "./lib/asr-seo.ts";
import type {
  ASRDataContext,
  KpiStats,
  PlayerLeaderboardEntry,
  PlayerProfile,
  SetterProfile,
  SkillData,
  TeamProfile,
  TeamsAggregatedMap,
} from "./types.ts";

const SNAPSHOT_TTL_MS = 5 * 60 * 1000;

export interface MetaData {
  title: string;
  ogTitle?: string;
  description: string;
  ogHeadline?: string;
  ogSubline?: string;
  ogEyebrow?: string;
  ogAccentHex?: string;
  ogAccentLightHex?: string;
  initialData?: ASRDataContext;
  notFound?: boolean;
  ogType?:
    | "player"
    | "skill"
    | "challenge"
    | "team"
    | "gym"
    | "setter"
    | "region"
    | "directory";
  ogStats?: { value: string; label: string }[];
  ogMapCoords?: [number, number] | null;
}

export interface ServerSnapshotBundle {
  full: ASRDataContext;
  directory: DirectorySnapshot;
  backdropLookup: EntityBackdropLookup;
  etag: string;
  fullEtag: string;
  directoryEtag: string;
  fullJson: string;
  fullGzipBuffer: Buffer;
  fullBrotliBuffer: Buffer;
  directoryJson: string;
  directoryGzipBuffer: Buffer;
  directoryBrotliBuffer: Buffer;
  fetchedAt: number;
}

let cachedBundle: ServerSnapshotBundle | null = null;
let cachedData: ASRDataContext | null = null;
let cachedEtag = "";
let lastRawPayloadHash = "";
let lastFetchTime = 0;
let degradedFallbacks = 0;
let inflightFetch: Promise<ServerSnapshotBundle | null> | null = null;

async function buildSnapshotBundle(
  fullState: ASRDataContext,
  rawHash: string,
  fetchedAt: number,
): Promise<ServerSnapshotBundle> {
  const directoryState = serializeDirectorySnapshot(fullState);
  const fullJson = JSON.stringify(dehydrateSnapshot(fullState));
  const fullBuf = Buffer.from(fullJson, "utf8");

  const directoryJson = JSON.stringify(directoryState);
  const dirBuf = Buffer.from(directoryJson, "utf8");

  const [
    fullGzipBuffer,
    fullBrotliBuffer,
    directoryGzipBuffer,
    directoryBrotliBuffer,
  ] = await Promise.all([
    gzipAsync(fullBuf, 6),
    brotliAsync(fullBuf, 4),
    gzipAsync(dirBuf, 6),
    brotliAsync(dirBuf, 4),
  ]);

  const tagCore = rawHash.slice(0, 16);
  const etag = `"${tagCore}"`;
  return {
    full: fullState,
    directory: directoryState,
    backdropLookup: buildEntityBackdropLookup(fullState),
    etag,
    fullEtag: `"${tagCore}-full"`,
    directoryEtag: `"${tagCore}-dir"`,
    fullJson,
    fullGzipBuffer,
    fullBrotliBuffer,
    directoryJson,
    directoryGzipBuffer,
    directoryBrotliBuffer,
    fetchedAt,
  };
}

const lastGoodCsvs: {
  mens: string;
  womens: string;
  live: string;
  sets: string;
} = {
  mens: "",
  womens: "",
  live: "",
  sets: "",
};

const SPREADSHEET_ID =
  (typeof process !== "undefined" && process.env?.ASR_SKILL_SPREADSHEET_ID) ||
  CONFIG.SPREADSHEET_ID;

async function fetchSheets(): Promise<ServerSnapshotBundle | null> {
  const getSheetUrl = (gid: string) =>
    `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}/gviz/tq?tqx=out:csv&gid=${gid}`;

  const fetchWithRetry = async (url: string): Promise<string> => {
    for (let i = 0; i < 3; i++) {
      try {
        const res = await fetch(url, {
          headers: { "User-Agent": "Mozilla/5.0" },
          signal: AbortSignal.timeout(12000),
        });
        if (res.ok) {
          const text = await res.text();
          if (text && !text.trim().startsWith("<!DOCTYPE")) return text;
        }
      } catch {
        // retry
      }
      if (i < 2) await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
    return "";
  };

  const [rawM, rawF, rawLive, rawSet] = await Promise.all([
    fetchWithRetry(getSheetUrl(CONFIG.SHEET_GIDS.MENS)),
    fetchWithRetry(getSheetUrl(CONFIG.SHEET_GIDS.WOMENS)),
    fetchWithRetry(getSheetUrl(CONFIG.SHEET_GIDS.LIVE)),
    fetchWithRetry(getSheetUrl(CONFIG.SHEET_GIDS.SETS)),
  ]);

  // Fall back per-feed to last known good CSV if one upstream tab fails transiently
  const mensCsv = rawM || lastGoodCsvs.mens;
  const womensCsv = rawF || lastGoodCsvs.womens;
  const liveCsv = rawLive || lastGoodCsvs.live;
  const setsCsv = rawSet || lastGoodCsvs.sets;

  const hasTotalError = !mensCsv && !womensCsv && !liveCsv;
  if (hasTotalError) {
    if (cachedBundle) degradedFallbacks++;
    return cachedBundle;
  }

  // Raw CSV byte-hash skip: avoid full recomputation when upstream sheets haven't changed
  const rawHash = crypto
    .createHash("sha256")
    .update(mensCsv)
    .update("\0")
    .update(womensCsv)
    .update("\0")
    .update(liveCsv)
    .update("\0")
    .update(setsCsv)
    .digest("hex");

  if (rawHash === lastRawPayloadHash && cachedBundle) {
    lastFetchTime = Date.now();
    cachedBundle = { ...cachedBundle, fetchedAt: lastFetchTime };
    return cachedBundle;
  }

  const hasPartialError = !mensCsv || !womensCsv || !liveCsv || !setsCsv;

  const parsedState = computeAllState({
    rM: mensCsv,
    rF: womensCsv,
    rLive: liveCsv,
    rSet: setsCsv,
    hasTotalError: false,
    hasPartialError,
  });

  const integrity = validateMinimumFeedIntegrity(
    { rM: mensCsv, rF: womensCsv, rLive: liveCsv, rSet: setsCsv },
    parsedState,
    cachedData,
  );
  const degradation = isDegradedSnapshotUpdate(cachedData, parsedState);

  if ((!integrity.ok || degradation.degraded) && cachedBundle) {
    degradedFallbacks++;
    console.warn(
      `[snapshot] Rejected degraded update: ${degradation.reason || integrity.reason}`,
    );
    lastFetchTime = Date.now();
    return cachedBundle;
  }

  if (rawM) lastGoodCsvs.mens = rawM;
  if (rawF) lastGoodCsvs.womens = rawF;
  if (rawLive) lastGoodCsvs.live = rawLive;
  if (rawSet) lastGoodCsvs.sets = rawSet;

  const now = Date.now();
  const fullState: ASRDataContext = {
    ...parsedState,
    lastUpdated: now,
  };
  const bundle = await buildSnapshotBundle(fullState, rawHash, now);

  cachedBundle = bundle;
  cachedData = fullState;
  cachedEtag = bundle.etag;
  lastRawPayloadHash = rawHash;
  lastFetchTime = now;

  return bundle;
}

export async function getServerSnapshot(options?: {
  forceRefresh?: boolean;
}): Promise<ServerSnapshotBundle | null> {
  const forceRefresh = Boolean(options?.forceRefresh);
  const ageMs = Date.now() - lastFetchTime;

  if (!forceRefresh && cachedBundle) {
    if (ageMs <= SNAPSHOT_TTL_MS) {
      return cachedBundle;
    }
    // Stale-while-revalidate: serve warm cache immediately and trigger background refresh
    if (!inflightFetch) {
      inflightFetch = fetchSheets().finally(() => {
        inflightFetch = null;
      });
    }
    return cachedBundle;
  }

  if (!inflightFetch) {
    inflightFetch = fetchSheets().finally(() => {
      inflightFetch = null;
    });
  }
  return inflightFetch;
}

export function getWarmServerSnapshot(): ServerSnapshotBundle | null {
  return cachedBundle;
}

export function getSnapshotHealth() {
  return {
    warmed: Boolean(cachedData),
    etag: cachedEtag || null,
    fetchedAt: lastFetchTime || null,
    degraded: Boolean(
      cachedData && (cachedData.hasError || cachedData.hasPartialError),
    ),
    degradedFallbacks,
    players: Array.isArray(cachedData?.data) ? cachedData.data.length : 0,
    challenges: Array.isArray(cachedData?.masterSkillList)
      ? cachedData.masterSkillList.length
      : 0,
    setters: Array.isArray(cachedData?.settersWithImpact)
      ? cachedData.settersWithImpact.length
      : 0,
    sends: Math.round(
      Number(cachedData?.kpiStats?.sends ?? cachedData?.kpiStats?.totalRuns ?? 0),
    ),
  };
}

const KNOWN_SINGLE_SEGMENT_ROUTES = new Set([
  "home",
  "rankings",
  "stats",
  "hof",
  "wof",
  "submit",
]);

const KNOWN_ENTITY_ROUTES = new Set([
  "players",
  "setters",
  "challenges",
  "map",
  "gyms",
  "teams",
  "regions",
]);

function hasAsciiControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export function isKnownAppRoute(urlPath: string): boolean {
  const clean = String(urlPath || "").split("?")[0].split("#")[0];
  const parts = clean.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
  if (parts.length === 0) return true;
  const root = parts[0].toLowerCase();
  if (parts.length === 1) {
    return KNOWN_SINGLE_SEGMENT_ROUTES.has(root) || KNOWN_ENTITY_ROUTES.has(root);
  }
  if (parts.length === 2) {
    if (!KNOWN_ENTITY_ROUTES.has(root)) return false;
    try {
      const decodedSlug = decodeURIComponent(parts[1]).trim();
      if (
        !decodedSlug ||
        decodedSlug.length > 160 ||
        hasAsciiControlChar(decodedSlug) ||
        decodedSlug === "." ||
        decodedSlug === ".." ||
        decodedSlug.includes("..") ||
        decodedSlug.includes("/") ||
        decodedSlug.includes("\\")
      ) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

function isStaticTopLevelPath(urlPath: string): boolean {
  const clean = String(urlPath || "").split("?")[0].split("#")[0];
  const parts = clean.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
  return parts.length <= 1;
}

export async function getPageMeta(
  urlPath: string,
  searchParams: URLSearchParams,
  includeInitialData: boolean = false,
  opts?: { nonBlocking?: boolean },
): Promise<MetaData> {
  if (!isKnownAppRoute(urlPath)) {
    return {
      title: "PAGE NOT FOUND — APEX SKILL RUN",
      ogTitle: "PAGE NOT FOUND",
      description: "The requested Apex Skill Run page could not be found.",
      ogHeadline: "PAGE NOT FOUND",
      ogSubline: "THE REQUESTED PAGE COULD NOT BE FOUND",
      ogEyebrow: "404",
      notFound: true,
    };
  }

  const baseTitle = "APEX SKILL RUN";
  const baseDesc = "Open-source global skill parkour leaderboards, verified outdoor challenges, and GPS map.";
  const hasFilterQuery = Boolean(
    searchParams.get("setter") ||
      searchParams.get("country") ||
      searchParams.get("city"),
  );

  if (
    !cachedBundle &&
    !cachedData &&
    !includeInitialData &&
    (opts?.nonBlocking || (isStaticTopLevelPath(urlPath) && !hasFilterQuery))
  ) {
    getServerSnapshot().catch(() => {});
    const parts = urlPath.replace(/^\//, "").split("/").filter(Boolean);
    const root = (parts[0] || "").toLowerCase();
    if (root === "rankings" || root === "stats") {
      return {
        title: "GLOBAL RANKINGS — APEX SKILL RUN",
        ogTitle: "GLOBAL RANKINGS",
        description: baseDesc,
        ogHeadline: "GLOBAL RANKINGS",
        ogSubline: `ALL-TIME & ${ACTIVE_SEASON_YEAR} SEASON LEADERBOARDS`,
        ogEyebrow: "LEADERBOARDS",
      };
    }
    if (root === "setters") {
      return {
        title: "CHALLENGE SETTERS — APEX SKILL RUN",
        ogTitle: "CHALLENGE SETTERS",
        description: baseDesc,
        ogHeadline: "CHALLENGE SETTERS",
        ogSubline: "COURSE CREATORS & COMMUNITY IMPACT",
        ogEyebrow: "SETTERS",
      };
    }
    if (root === "players") {
      return {
        title: "PLAYERS — APEX SKILL RUN",
        ogTitle: "PLAYERS",
        description: baseDesc,
        ogHeadline: "PLAYERS",
        ogSubline: "GLOBAL SKILL PARKOUR ATHLETE DIRECTORY",
        ogEyebrow: "PLAYERS",
      };
    }
    if (root === "gyms") {
      return {
        title: "PARKOUR GYMS — APEX SKILL RUN",
        ogTitle: "PARKOUR GYMS",
        description: baseDesc,
        ogHeadline: "PARKOUR GYMS",
        ogSubline: "GLOBAL GYM LEADERBOARDS & ROSTERS",
        ogEyebrow: "GYMS",
      };
    }
    if (root === "teams") {
      return {
        title: "PARKOUR TEAMS — APEX SKILL RUN",
        ogTitle: "PARKOUR TEAMS",
        description: baseDesc,
        ogHeadline: "PARKOUR TEAMS",
        ogSubline: "GLOBAL TEAM LEADERBOARDS & SQUADS",
        ogEyebrow: "TEAMS",
      };
    }
    if (root === "regions") {
      return {
        title: "GLOBAL REGIONS — APEX SKILL RUN",
        ogTitle: "GLOBAL REGIONS",
        description: baseDesc,
        ogHeadline: "GLOBAL REGIONS",
        ogSubline: "VERIFIED CHALLENGES ACROSS CITIES & COUNTRIES",
        ogEyebrow: "REGIONS",
      };
    }
    if (root === "hof" || root === "wof") {
      return {
        title: "HALL OF FAME — APEX SKILL RUN",
        ogTitle: "HALL OF FAME",
        description: baseDesc,
        ogHeadline: "HALL OF FAME",
        ogSubline: "ALL-TIME CHAMPIONS & COUNTRY MEDAL TABLE",
        ogEyebrow: "HALL OF FAME",
      };
    }
    if (root === "challenges" || root === "map") {
      return {
        title: "CHALLENGE MAP — APEX SKILL RUN",
        ogTitle: "CHALLENGE MAP",
        description: baseDesc,
        ogHeadline: "CHALLENGE MAP",
        ogSubline: "VERIFIED OUTDOOR CHALLENGES WORLDWIDE",
        ogEyebrow: "GLOBAL MAP",
      };
    }
    if (root === "submit") {
      return {
        title: "SUBMIT A SEND — APEX SKILL RUN",
        ogTitle: "SUBMIT A SEND",
        description:
          "Submit video proof of your verified send or propose a new outdoor challenge on Apex Skill Run.",
        ogHeadline: "SUBMIT A SEND",
        ogSubline: "SUBMIT VIDEO PROOF OR PROPOSE A NEW CHALLENGE",
        ogEyebrow: "SUBMISSIONS",
      };
    }
    return {
      title: baseTitle,
      ogTitle: baseTitle,
      description: baseDesc,
      ogHeadline: baseTitle,
      ogSubline: "LVL 1-100 PARKOUR SKILL CHALLENGES",
      ogEyebrow: "GLOBAL NETWORK",
    };
  }

  let snapshotBundle: ServerSnapshotBundle | null = null;
  try {
    snapshotBundle = await getServerSnapshot();
  } catch (e) {
    console.error("Meta fetch failed", e);
  }

  const activeData = snapshotBundle?.full || cachedData;
  if (!activeData) {
    return {
      title: baseTitle,
      ogTitle: baseTitle,
      description: baseDesc,
      ogHeadline: baseTitle,
      ogSubline: "LVL 1-100 PARKOUR SKILL CHALLENGES",
      ogEyebrow: "GLOBAL NETWORK",
    };
  }

  const backdropLookup =
    snapshotBundle?.backdropLookup || buildEntityBackdropLookup(activeData);

  let title = baseTitle;
  let ogTitle = baseTitle;
  let description = baseDesc;
  let ogHeadline = baseTitle;
  let ogSubline = "LVL 1-100 PARKOUR SKILL CHALLENGES";
  let ogEyebrow: string | undefined = "GLOBAL NETWORK";
  let ogAccentHex: string | undefined;
  let ogAccentLightHex: string | undefined;
  let notFound = false;
  let ogType: MetaData["ogType"];
  let ogStats: { value: string; label: string }[] | undefined;
  let ogMapCoords: [number, number] | null = null;

  try {
    const parts = urlPath.replace(/^\//, "").split("/").filter(Boolean);
    const activeSeasonYear =
      Number((activeData as { activeSeasonYear?: number })?.activeSeasonYear) ||
      ACTIVE_SEASON_YEAR ||
      2026;
    const rawEventType =
      searchParams.get("mode") || searchParams.get("eventType");
    const eventType = normalizeDivisionParam(rawEventType, activeSeasonYear);

    if (parts[0] === "players" && parts[1]) {
      const decoded = safeDecodeSegment(parts[1]);
      const slug = decoded ? normalizeName(decoded) : "";
      const rawSlug = decoded ? createSlug(decoded) : "";
      const isAllTime = eventType === "all-time";

      const rankData = isAllTime
        ? activeData.data || []
        : activeData.season26Data || [];
      const matchPlayer = (p: PlayerProfile) =>
        Boolean(slug) &&
        (normalizeName(p.name || "") === slug ||
          (rawSlug && createSlug(p.name || "") === rawSlug));
      const divisionMatch = rankData.find(matchPlayer);
      const player =
        divisionMatch ||
        (activeData.data || []).find(matchPlayer) ||
        (slug ? activeData.atMet?.[slug] : undefined);

      if (player) {
        const leaderboards = isAllTime
          ? activeData.playerLB_AT
          : activeData.playerLB_2026;
        const gender = player.gender || "M";
        const pKey = player.pKey || normalizeName(player.name || "");
        const lbBucket = leaderboards?.[gender];
        const lbEntry: PlayerLeaderboardEntry | undefined =
          lbBucket && !Array.isArray(lbBucket) ? lbBucket[pKey] : undefined;

        const setterData = (activeData.settersWithImpact || []).find(
          (s: SetterProfile) => normalizeName(s.name) === slug,
        );
        const card = buildPlayerSocialCard({
          player,
          lbEntry,
          setsCount: setterData?.sets || 0,
          eventType,
          seasonYear: activeSeasonYear,
          isAllTimeFallback: !isAllTime && !divisionMatch && !lbEntry,
        });

        title = card.title;
        ogTitle = card.ogTitle;
        description = card.description;
        ogHeadline = card.ogHeadline;
        ogSubline = card.ogSubline;
        ogEyebrow = card.ogEyebrow;
        ogStats = card.ogStats;
        ogType = "player";
        ogMapCoords = backdropLookup.getPlayerCoords(pKey);
      } else {
        notFound = true;
        title = "PLAYER NOT FOUND — APEX SKILL RUN";
        ogTitle = "PLAYER NOT FOUND";
        description = "The requested player profile could not be found.";
        ogHeadline = "PLAYER NOT FOUND";
        ogSubline = "THE REQUESTED PLAYER PROFILE COULD NOT BE FOUND";
        ogEyebrow = "404";
      }
    } else if (parts[0] === "setters" && parts[1]) {
      const decoded = safeDecodeSegment(parts[1]);
      const slug = decoded ? normalizeName(decoded) : "";
      const rawSlug = decoded ? createSlug(decoded) : "";
      const setter: SetterProfile | undefined = slug
        ? (activeData.settersWithImpact || []).find(
            (s: SetterProfile) =>
              normalizeName(s.name || "") === slug ||
              (rawSlug && createSlug(s.name || "") === rawSlug),
          ) || activeData.setterMet?.[slug]
        : undefined;
      const athleteMeta: PlayerProfile | undefined = slug
        ? activeData.atMet?.[slug]
        : undefined;

      if (setter || athleteMeta) {
        const card = buildSetterSocialCard({
          setter,
          athleteMeta,
          fallbackName: decoded || parts[1],
        });
        title = card.title;
        ogTitle = card.ogTitle;
        description = card.description;
        ogHeadline = card.ogHeadline;
        ogSubline = card.ogSubline;
        ogEyebrow = card.ogEyebrow;
        ogStats = card.ogStats;
        ogType = "setter";
        ogMapCoords = backdropLookup.getSetterCoords(
          slug || setter?.name || athleteMeta?.name || "",
        );
      } else {
        notFound = true;
        title = "SETTER NOT FOUND — APEX SKILL RUN";
        ogTitle = "SETTER NOT FOUND";
        description = "The requested setter profile could not be found.";
        ogHeadline = "SETTER NOT FOUND";
        ogSubline = "THE REQUESTED SETTER PROFILE COULD NOT BE FOUND";
        ogEyebrow = "404";
      }
    } else if ((parts[0] === "challenges" || parts[0] === "map") && parts[1]) {
      const decoded = safeDecodeSegment(parts[1]);
      const slug = decoded ? normalizeName(decoded) : "";
      const rawSlug = decoded ? createSlug(decoded) : "";
      const masterSkill: SkillData | undefined = slug
        ? (activeData.masterSkillList || []).find(
            (c: SkillData) =>
              normalizeName(c.name || "") === slug ||
              (rawSlug && createSlug(c.name || "") === rawSlug),
          )
        : undefined;
      const fallbackSkillStr =
        !masterSkill && slug
          ? Object.keys(activeData.cMet || {}).find(
              (c) =>
                normalizeName(c) === slug ||
                (rawSlug && createSlug(c) === rawSlug),
            )
          : undefined;
      const skillStr = masterSkill?.name || fallbackSkillStr;

      if (skillStr) {
        const upperSkill = String(skillStr).toUpperCase();
        const skillInfo: Partial<SkillData> =
          masterSkill ||
          activeData.cMet?.[upperSkill] ||
          activeData.cMet?.[skillStr] ||
          {};
        const card = buildChallengeSocialCard(skillInfo, upperSkill);
        title = card.title;
        ogTitle = card.ogTitle;
        description = card.description;
        ogHeadline = card.ogHeadline;
        ogSubline = card.ogSubline;
        ogEyebrow = card.ogEyebrow;
        ogAccentHex = card.ogAccentHex;
        ogAccentLightHex = card.ogAccentLightHex;
        ogStats = card.ogStats;
        ogType = "challenge";
        ogMapCoords =
          Array.isArray(skillInfo.parsedCoords) &&
          skillInfo.parsedCoords.length === 2
            ? skillInfo.parsedCoords
            : null;
      } else {
        notFound = true;
        title = "CHALLENGE NOT FOUND — APEX SKILL RUN";
        ogTitle = "CHALLENGE NOT FOUND";
        description = "The requested challenge could not be found.";
        ogHeadline = "CHALLENGE NOT FOUND";
        ogSubline = "THE REQUESTED CHALLENGE COULD NOT BE FOUND";
        ogEyebrow = "404";
      }
    } else if ((parts[0] === "gyms" || parts[0] === "teams") && parts[1]) {
      const decoded = safeDecodeSegment(parts[1]);
      const slug = decoded ? normalizeName(decoded) : "";
      const rawSlug = decoded ? createSlug(decoded) : "";
      const primaryCat = parts[0] === "gyms" ? "gyms" : "teams";
      const secondaryCat = primaryCat === "gyms" ? "teams" : "gyms";
      const contextKey = eventType === "2026" ? "season26" : "allTime";

      const findInPool = (cat: "gyms" | "teams", ctx: string) => {
        if (!slug) return null;
        const agg = activeData?.teamsAggregated;
        const aggMap =
          agg && !Array.isArray(agg) ? (agg as TeamsAggregatedMap) : undefined;
        const list: TeamProfile[] = aggMap?.[cat]?.[ctx] || [];
        const idx = list.findIndex(
          (t) =>
            normalizeName(t?.name || "") === slug ||
            (rawSlug && createSlug(t?.name || "") === rawSlug),
        );
        if (idx === -1) return null;
        const qualifiedPool = list.filter(
          (t) => Number(t?.playersCount || t?.players?.length || 0) >= 3,
        );
        const qualIdx = qualifiedPool.findIndex(
          (t) =>
            normalizeName(t?.name || "") === slug ||
            (rawSlug && createSlug(t?.name || "") === rawSlug),
        );
        const tieRanks = computeTieAwareTeamRanks(qualifiedPool);
        const resolvedRank: number | "UR" =
          qualIdx !== -1 ? tieRanks[qualIdx] || qualIdx + 1 : "UR";
        return { entity: list[idx], rank: resolvedRank, category: cat };
      };

      const resolved =
        findInPool(primaryCat, contextKey) ||
        findInPool(primaryCat, "allTime") ||
        findInPool(secondaryCat, contextKey) ||
        findInPool(secondaryCat, "allTime");

      if (resolved) {
        const { entity, rank, category } = resolved;
        const card = buildTeamSocialCard({
          entity,
          rank,
          category,
          eventType,
          seasonYear: activeSeasonYear,
        });
        title = card.title;
        ogTitle = card.ogTitle;
        description = card.description;
        ogHeadline = card.ogHeadline;
        ogSubline = card.ogSubline;
        ogEyebrow = card.ogEyebrow;
        ogStats = card.ogStats;
        ogType = category === "gyms" ? "gym" : "team";
        ogMapCoords = backdropLookup.getTeamCoords(entity);
      } else {
        notFound = true;
        const label = primaryCat === "gyms" ? "GYM" : "TEAM";
        title = `${label} NOT FOUND — APEX SKILL RUN`;
        ogTitle = `${label} NOT FOUND`;
        description = "The requested affiliation could not be found.";
        ogHeadline = `${label} NOT FOUND`;
        ogSubline = "THE REQUESTED AFFILIATION COULD NOT BE FOUND";
        ogEyebrow = "404";
      }
    } else if (parts[0] === "regions" && parts[1]) {
      const rawRegion = (safeDecodeSegment(parts[1]) || "").trim();
      const slugKey = createSlug(rawRegion);
      const searchKey = rawRegion.toLowerCase().replace(/-/g, " ");
      const masterSkills: SkillData[] = activeData.masterSkillList || [];
      const searchLocs =
        activeData.searchLocations && activeData.searchLocations.length > 0
          ? activeData.searchLocations
          : [];

      const exactLoc = searchLocs.find(
        (l) => l.slug === slugKey || createSlug(l.name) === slugKey,
      );
      const cityMatchedLoc = !exactLoc
        ? searchLocs.find((l) => l.citySlug === slugKey)
        : undefined;

      const resolvedTarget = exactLoc
        ? {
            name: exactLoc.name,
            city: exactLoc.city,
            country: exactLoc.country,
            flag: exactLoc.flag,
            type: exactLoc.city ? "city" : "country",
          }
        : cityMatchedLoc
          ? {
              name: cityMatchedLoc.name,
              city: cityMatchedLoc.city,
              country: cityMatchedLoc.country,
              flag: cityMatchedLoc.flag,
              type: "city",
            }
          : {
              name: rawRegion.includes(",") ? rawRegion : searchKey,
            };

      const matchingSkills = rawRegion
        ? masterSkills.filter((c: SkillData) =>
            matchesRegionTarget(
              resolvedTarget,
              c as unknown as Record<string, unknown>,
            ),
          )
        : [];

      const regionUpper = String(resolvedTarget.name || rawRegion)
        .toUpperCase()
        .replace(/[\uD83C][\uDDE6-\uDDFF]|\p{Extended_Pictographic}/gu, "")
        .trim();
      const targetTokens = regionUpper
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const singleTokenIsCountry =
        targetTokens.length === 1 &&
        fixCountryEntity(targetTokens[0], "").flag !== "🏳️";
      const potentialCountry =
        resolvedTarget.country ||
        (targetTokens.length > 1
          ? targetTokens[targetTokens.length - 1]
          : singleTokenIsCountry
            ? targetTokens[0]
            : matchingSkills[0]?.country || "");
      const flagInfo = fixCountryEntity(
        potentialCountry,
        resolvedTarget.flag || matchingSkills[0]?.flag || "",
      );
      const flag =
        flagInfo.flag && flagInfo.flag !== "🏳️"
          ? flagInfo.flag
          : getCombinedFlags(
              rawRegion,
              resolvedTarget.flag,
              matchingSkills[0]?.flag,
            ).trim();

      if (matchingSkills.length === 0) {
        notFound = true;
        title = "REGION NOT FOUND — APEX SKILL RUN";
        ogTitle = "REGION NOT FOUND";
        description = "The requested region could not be found.";
        ogHeadline = "REGION NOT FOUND";
        ogSubline = "THE REQUESTED REGION COULD NOT BE FOUND";
        ogEyebrow = "404";
      } else {
        matchingSkills.sort(
          (a: SkillData, b: SkillData) =>
            (Number(b.totalAllTimeRuns) || 0) -
            (Number(a.totalAllTimeRuns) || 0),
        );
        const totalRegionSends = matchingSkills.reduce(
          (sum: number, c: SkillData) =>
            sum + Number(c.totalAllTimeRuns || c.totalRuns || 0),
          0,
        );

        const card = buildRegionSocialCard({
          regionUpper,
          flag,
          challengesCount: matchingSkills.length,
          sendsCount: totalRegionSends,
        });
        title = card.title;
        ogTitle = card.ogTitle;
        description = card.description;
        ogHeadline = card.ogHeadline;
        ogSubline = card.ogSubline;
        ogEyebrow = card.ogEyebrow;
        ogStats = card.ogStats;
        ogType = "region";

        const topWithCoords = matchingSkills.find(
          (c: SkillData) =>
            Array.isArray(c.parsedCoords) && c.parsedCoords.length === 2,
        );
        ogMapCoords = topWithCoords?.parsedCoords ?? null;
      }
    } else if (
      parts.length === 0 ||
      parts[0] === "home" ||
      parts[0] === "rankings" ||
      parts[0] === "stats" ||
      parts[0] === "players" ||
      parts[0] === "setters" ||
      parts[0] === "gyms" ||
      parts[0] === "teams" ||
      parts[0] === "regions" ||
      parts[0] === "challenges" ||
      parts[0] === "map" ||
      parts[0] === "hof" ||
      parts[0] === "wof" ||
      parts[0] === "submit"
    ) {
      const kpi: KpiStats = activeData.kpiStats || {};
      const totalPlayers = Math.round(
        Number(
          kpi.totalAthletes || kpi.players || (activeData.data || []).length || 0,
        ),
      );
      const totalSkills = Math.round(
        Number(
          kpi.totalSkills ||
            kpi.challenges ||
            (activeData.masterSkillList || []).length ||
            0,
        ),
      );
      const totalRuns = Math.round(Number(kpi.totalRuns || kpi.sends || 0));
      const totalCountries = Math.round(
        Number(kpi.totalCountries || kpi.countries || 0),
      );

      const globalStats = [
        { value: String(totalSkills), label: "CHALLENGES" },
        { value: String(totalPlayers), label: "PLAYERS" },
        { value: String(totalRuns), label: "SENDS" },
        { value: String(totalCountries), label: "COUNTRIES" },
      ];

      const setterFilter = searchParams.get("setter");
      const countryFilter = searchParams.get("country");
      const cityFilter = searchParams.get("city");

      if (
        (parts[0] === "challenges" || parts[0] === "map") &&
        (setterFilter || countryFilter || cityFilter)
      ) {
        const filtered = filterChallengesByLocationAndSetter(
          activeData.masterSkillList || [],
          { setter: setterFilter, country: countryFilter, city: cityFilter },
        );
        const filteredSends = Math.round(
          filtered.reduce(
            (sum: number, c: SkillData) =>
              sum + Number(c.totalAllTimeRuns || c.totalRuns || 0),
            0,
          ),
        );
        const setterNorm = setterFilter ? normalizeName(setterFilter) : "";
        const setterDisplay =
          (setterNorm &&
            (activeData.setterMet?.[setterNorm]?.name ||
              activeData.atMet?.[setterNorm]?.name)) ||
          setterFilter;

        const scopeParts = [
          setterDisplay ? `SET BY ${String(setterDisplay).toUpperCase()}` : null,
          cityFilter ? cityFilter.toUpperCase() : null,
          countryFilter ? countryFilter.toUpperCase() : null,
        ].filter(Boolean);
        const scopeTitle = scopeParts.join(" / ");

        title = `CHALLENGES / ${scopeTitle} — APEX SKILL RUN`;
        ogTitle = scopeTitle || "CHALLENGES";
        description = `Challenges: ${filtered.length} / Sends: ${filteredSends} on Apex Skill Run.`;
        ogHeadline = scopeTitle || "CHALLENGES";
        ogSubline = "FILTERED CHALLENGE MAP & DIRECTORY";
        ogEyebrow = "CHALLENGE MAP";
        ogType = "directory";
        ogStats = [
          { value: String(filtered.length), label: "CHALLENGES" },
          { value: String(filteredSends), label: "SENDS" },
        ];
        const firstCoords = filtered.find(
          (c: SkillData) =>
            Array.isArray(c.parsedCoords) && c.parsedCoords.length === 2,
        );
        ogMapCoords = firstCoords?.parsedCoords ?? null;
      } else if (parts.length === 0 || parts[0] === "home") {
        title = baseTitle;
        ogTitle = baseTitle;
        description = `Global skill parkour leaderboards, ${totalSkills} verified challenges, ${totalPlayers} players, and ${totalRuns} sends across ${totalCountries} countries.`;
        ogHeadline = baseTitle;
        ogSubline = "LVL 1-100 PARKOUR SKILL CHALLENGES";
        ogEyebrow = "GLOBAL NETWORK";
        ogType = "directory";
        ogStats = globalStats;
      } else if (parts[0] === "setters") {
        const totalSetters = Math.round(
          Number((activeData.settersWithImpact || []).length || 0),
        );
        title = "CHALLENGE SETTERS — APEX SKILL RUN";
        ogTitle = "CHALLENGE SETTERS";
        description = `${totalSetters} challenge setters, ${totalSkills} verified challenges, and ${totalRuns} community sends across ${totalCountries} countries.`;
        ogHeadline = "CHALLENGE SETTERS";
        ogSubline = "COURSE CREATORS & COMMUNITY IMPACT";
        ogEyebrow = "SETTERS";
        ogType = "directory";
        ogStats = [
          { value: String(totalSetters), label: "SETTERS" },
          { value: String(totalSkills), label: "CHALLENGES" },
          { value: String(totalRuns), label: "IMPACT" },
          { value: String(totalCountries), label: "COUNTRIES" },
        ];
      } else if (parts[0] === "rankings" || parts[0] === "stats") {
        const activeSeasonLabel = String(
          Number(
            (activeData as { activeSeasonYear?: number })?.activeSeasonYear,
          ) || ACTIVE_SEASON_YEAR,
        );
        title = "GLOBAL RANKINGS — APEX SKILL RUN";
        ogTitle = "GLOBAL RANKINGS";
        description = `All-Time & ${activeSeasonLabel} leaderboards across ${totalPlayers} players, ${totalSkills} challenges, ${totalRuns} sends, and ${totalCountries} countries.`;
        ogHeadline = "GLOBAL RANKINGS";
        ogSubline = `ALL-TIME & ${activeSeasonLabel} SEASON LEADERBOARDS`;
        ogEyebrow = "LEADERBOARDS";
        ogType = "directory";
        ogStats = globalStats;
      } else if (parts[0] === "players") {
        title = "PLAYERS — APEX SKILL RUN";
        ogTitle = "PLAYERS";
        description = `Explore ${totalPlayers} ranked and unranked parkour players across ${totalSkills} verified challenges and ${totalRuns} sends in ${totalCountries} countries.`;
        ogHeadline = "PLAYERS";
        ogSubline = "GLOBAL SKILL PARKOUR ATHLETE DIRECTORY";
        ogEyebrow = "PLAYERS";
        ogType = "directory";
        ogStats = globalStats;
      } else if (parts[0] === "gyms") {
        const agg = activeData?.teamsAggregated;
        const aggMap =
          agg && !Array.isArray(agg) ? (agg as TeamsAggregatedMap) : undefined;
        const totalGyms = Math.round(
          Number((aggMap?.gyms?.allTime || []).length || 0),
        );
        title = "PARKOUR GYMS — APEX SKILL RUN";
        ogTitle = "PARKOUR GYMS";
        description = `${totalGyms} parkour gyms ranked across ${totalPlayers} players, ${totalRuns} sends, and ${totalCountries} countries on Apex Skill Run.`;
        ogHeadline = "PARKOUR GYMS";
        ogSubline = "GLOBAL GYM LEADERBOARDS & ROSTERS";
        ogEyebrow = "GYMS";
        ogType = "directory";
        ogStats = [
          { value: String(totalGyms), label: "GYMS" },
          { value: String(totalPlayers), label: "PLAYERS" },
          { value: String(totalRuns), label: "SENDS" },
          { value: String(totalCountries), label: "COUNTRIES" },
        ];
      } else if (parts[0] === "teams") {
        const agg = activeData?.teamsAggregated;
        const aggMap =
          agg && !Array.isArray(agg) ? (agg as TeamsAggregatedMap) : undefined;
        const totalTeams = Math.round(
          Number((aggMap?.teams?.allTime || []).length || 0),
        );
        title = "PARKOUR TEAMS — APEX SKILL RUN";
        ogTitle = "PARKOUR TEAMS";
        description = `${totalTeams} parkour teams ranked across ${totalPlayers} players, ${totalRuns} sends, and ${totalCountries} countries on Apex Skill Run.`;
        ogHeadline = "PARKOUR TEAMS";
        ogSubline = "GLOBAL TEAM LEADERBOARDS & SQUADS";
        ogEyebrow = "TEAMS";
        ogType = "directory";
        ogStats = [
          { value: String(totalTeams), label: "TEAMS" },
          { value: String(totalPlayers), label: "PLAYERS" },
          { value: String(totalRuns), label: "SENDS" },
          { value: String(totalCountries), label: "COUNTRIES" },
        ];
      } else if (parts[0] === "regions") {
        const totalCities = Math.round(
          Number(kpi.cities || 0),
        );
        title = "GLOBAL REGIONS — APEX SKILL RUN";
        ogTitle = "GLOBAL REGIONS";
        description = `Explore ${totalSkills} verified outdoor challenges across ${totalCities > 0 ? `${totalCities} cities and ` : ""}${totalCountries} countries (${totalRuns} sends).`;
        ogHeadline = "GLOBAL REGIONS";
        ogSubline = "VERIFIED CHALLENGES ACROSS CITIES & COUNTRIES";
        ogEyebrow = "REGIONS";
        ogType = "directory";
        ogStats =
          totalCities > 0
            ? [
                { value: String(totalSkills), label: "CHALLENGES" },
                { value: String(totalCities), label: "CITIES" },
                { value: String(totalCountries), label: "COUNTRIES" },
                { value: String(totalRuns), label: "SENDS" },
              ]
            : globalStats;
      } else if (parts[0] === "hof" || parts[0] === "wof") {
        title = "HALL OF FAME — APEX SKILL RUN";
        ogTitle = "HALL OF FAME";
        description = `All-Time champions & country medal standings across ${totalPlayers} players and ${totalRuns} sends.`;
        ogHeadline = "HALL OF FAME";
        ogSubline = "ALL-TIME CHAMPIONS & COUNTRY MEDAL TABLE";
        ogEyebrow = "HALL OF FAME";
        ogType = "directory";
        ogStats = globalStats;
      } else if (parts[0] === "submit") {
        title = "SUBMIT A SEND — APEX SKILL RUN";
        ogTitle = "SUBMIT A SEND";
        description = `Submit video proof of your send or propose a new outdoor challenge across ${totalSkills} challenges and ${totalCountries} countries.`;
        ogHeadline = "SUBMIT A SEND";
        ogSubline = "SUBMIT VIDEO PROOF OR PROPOSE A NEW CHALLENGE";
        ogEyebrow = "SUBMISSIONS";
        ogType = "directory";
        ogStats = globalStats;
      } else {
        title = "CHALLENGE MAP — APEX SKILL RUN";
        ogTitle = "CHALLENGE MAP";
        description = `Explore ${totalSkills} verified outdoor parkour challenges and ${totalRuns} sends across ${totalCountries} countries.`;
        ogHeadline = "CHALLENGE MAP";
        ogSubline = "VERIFIED OUTDOOR CHALLENGES WORLDWIDE";
        ogEyebrow = "GLOBAL MAP";
        ogType = "directory";
        ogStats = globalStats;
      }
    }
  } catch (e) {
    console.error("Meta evaluation error", e);
  }

  return {
    title,
    ogTitle,
    description,
    ogHeadline,
    ogSubline,
    ogEyebrow,
    ogAccentHex,
    ogAccentLightHex,
    notFound,
    initialData: includeInitialData
      ? snapshotBundle?.directory || activeData
      : undefined,
    ogType,
    ogStats,
    ogMapCoords,
  };
}
