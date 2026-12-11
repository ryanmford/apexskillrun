import crypto from "crypto";
import zlib from "zlib";
import {
  normalizeName,
  createSlug,
  CONFIG,
  getCombinedFlags,
  fixCountryEntity,
  formatLocation,
  getSkillRating,
  matchesRegionTarget,
} from "./lib/asr-utils.ts";
import { computeAllState } from "./lib/asr-data-compute.ts";
import { validateMinimumFeedIntegrity } from "./lib/asr-data.ts";
import {
  dehydrateSnapshot,
  serializeDirectorySnapshot,
  isDegradedSnapshotUpdate,
  filterChallengesByLocationAndSetter,
  type DirectorySnapshot,
} from "./lib/asr-snapshot.ts";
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

const UPPERCASE_LOCATION_TOKENS = new Set(["USA", "UK", "UAE", "DC", "NYC", "CDMX"]);
const SNAPSHOT_TTL_MS = 5 * 60 * 1000;

function safeDecodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

function titleCaseLocationPart(part: string): string {
  return part
    .trim()
    .split(/\s+/)
    .map((word) => {
      if (!word) return "";
      const upper = word.toUpperCase();
      if (UPPERCASE_LOCATION_TOKENS.has(upper)) return upper;
      return word
        .split("-")
        .map((seg) =>
          seg
            ? seg.charAt(0).toUpperCase() + seg.slice(1).toLowerCase()
            : "",
        )
        .join("-");
    })
    .join(" ");
}

function formatLocationTitleCase(locObj: Record<string, unknown> | null | undefined): string {
  const formatted = formatLocation(locObj);
  if (!formatted || formatted === CONFIG.FALLBACKS.UNKNOWN_LOCATION) {
    return "Secret Location";
  }
  return formatted
    .split(",")
    .map((part) => titleCaseLocationPart(part))
    .filter(Boolean)
    .join(", ");
}

export interface MetaData {
  title: string;
  description: string;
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

function buildSnapshotBundle(
  fullState: ASRDataContext,
  rawHash: string,
  fetchedAt: number,
): ServerSnapshotBundle {
  const directoryState = serializeDirectorySnapshot(fullState);
  const fullJson = JSON.stringify(dehydrateSnapshot(fullState));
  const fullBuf = Buffer.from(fullJson, "utf8");
  const fullGzipBuffer = zlib.gzipSync(fullBuf, { level: 6 });
  const fullBrotliBuffer = zlib.brotliCompressSync(fullBuf, {
    params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 },
  });

  const directoryJson = JSON.stringify(directoryState);
  const dirBuf = Buffer.from(directoryJson, "utf8");
  const directoryGzipBuffer = zlib.gzipSync(dirBuf, { level: 6 });
  const directoryBrotliBuffer = zlib.brotliCompressSync(dirBuf, {
    params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 },
  });

  const tagCore = rawHash.slice(0, 16);
  const etag = `"${tagCore}"`;
  return {
    full: fullState,
    directory: directoryState,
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
  const bundle = buildSnapshotBundle(fullState, rawHash, now);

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

export function getSnapshotHealth() {
  return {
    warmed: Boolean(cachedData),
    etag: cachedEtag || null,
    fetchedAt: lastFetchTime || null,
    degradedFallbacks,
    players: Array.isArray(cachedData?.data) ? cachedData.data.length : 0,
    challenges: Array.isArray(cachedData?.masterSkillList)
      ? cachedData.masterSkillList.length
      : 0,
    setters: Array.isArray(cachedData?.settersWithImpact)
      ? cachedData.settersWithImpact.length
      : 0,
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

export function isKnownAppRoute(urlPath: string): boolean {
  const clean = String(urlPath || "").split("?")[0].split("#")[0];
  const parts = clean.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
  if (parts.length === 0) return true;
  const root = parts[0].toLowerCase();
  if (parts.length === 1) {
    return KNOWN_SINGLE_SEGMENT_ROUTES.has(root) || KNOWN_ENTITY_ROUTES.has(root);
  }
  if (parts.length === 2) {
    return KNOWN_ENTITY_ROUTES.has(root);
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
      description: "THE REQUESTED APEX SKILL RUN PAGE COULD NOT BE FOUND.",
      notFound: true,
    };
  }

  const baseTitle = "APEX SKILL RUN";
  const baseDesc = "FINDING THE HIGHEST SKILLED HUMANS IRL 🌎 🌍 🌏";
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
      return { title: "GLOBAL RANKINGS — APEX SKILL RUN", description: baseDesc };
    }
    if (root === "setters") {
      return { title: "CHALLENGE SETTERS — APEX SKILL RUN", description: baseDesc };
    }
    if (root === "hof" || root === "wof") {
      return { title: "HALL OF FAME — APEX SKILL RUN", description: baseDesc };
    }
    if (root === "challenges" || root === "map") {
      return { title: "CHALLENGE MAP — APEX SKILL RUN", description: baseDesc };
    }
    if (root === "submit") {
      return {
        title: "SUBMIT A SEND — APEX SKILL RUN",
        description: "SUBMIT VIDEO PROOF OF YOUR SEND OR PROPOSE A NEW OUTDOOR CHALLENGE.",
      };
    }
    return { title: baseTitle, description: baseDesc };
  }

  let snapshotBundle: ServerSnapshotBundle | null = null;
  try {
    snapshotBundle = await getServerSnapshot();
  } catch (e) {
    console.error("Meta fetch failed", e);
  }

  const activeData = snapshotBundle?.full || cachedData;
  if (!activeData) return { title: baseTitle, description: baseDesc };

  let title = baseTitle;
  let description = baseDesc;
  let notFound = false;
  let ogType: MetaData["ogType"];
  let ogStats: { value: string; label: string }[] | undefined;
  let ogMapCoords: [number, number] | null = null;

  try {
    const parts = urlPath.replace(/^\//, "").split("/").filter(Boolean);
    const rawEventType = searchParams.get("mode") || searchParams.get("eventType");
    const eventType: "all-time" | "2026" =
      rawEventType === "2026" ? "2026" : "all-time";

    const masterSkillMap = new Map<string, SkillData>();
    (activeData.masterSkillList || []).forEach((s: SkillData) => {
      if (s?.name) masterSkillMap.set(String(s.name).toUpperCase(), s);
    });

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
      const player =
        rankData.find(matchPlayer) ||
        (activeData.data || []).find(matchPlayer) ||
        (slug ? activeData.atMet?.[slug] : undefined);

      if (player) {
        const flags = getCombinedFlags(player).trim();
        const titlePrefix = flags ? `${flags} ` : "";
        title = `${titlePrefix}${player.name.toUpperCase()}`;
        const leaderboards = isAllTime
          ? activeData.playerLB_AT
          : activeData.playerLB_2026;
        const gender = player.gender || "M";
        const pKey = player.pKey || normalizeName(player.name || "");
        const lbBucket = leaderboards?.[gender];
        const lbEntry: PlayerLeaderboardEntry | undefined =
          lbBucket && !Array.isArray(lbBucket) ? lbBucket[pKey] : undefined;
        const rank = lbEntry?.rank || "UR";
        const effectiveRating = lbEntry?.rating ?? player.rating ?? 0;
        const rating = Number(effectiveRating).toFixed(2);
        const gym =
          player.homeGym && player.homeGym !== CONFIG.FALLBACKS.UNAFFILIATED
            ? player.homeGym
            : player.location &&
                player.location !== CONFIG.FALLBACKS.UNKNOWN_LOCATION
              ? player.location
              : player.countryName &&
                  player.countryName !== CONFIG.FALLBACKS.UNKNOWN_LOCATION
                ? player.countryName
                : "UNAFFILIATED";

        const skillsCount = lbEntry?.challenges ?? player.challenges ?? 0;
        const runsCount = lbEntry?.sends ?? player.sends ?? 0;
        const firstSendsCount = lbEntry?.firstSends ?? player.firstSends ?? 0;

        let newDesc = `CHALLENGES: ${skillsCount} | SENDS: ${runsCount}`;
        if (firstSendsCount > 0) newDesc += ` | 1ST SENDS: ${firstSendsCount}`;

        if (isAllTime) {
          description = newDesc.toUpperCase();
        } else {
          description = `2026 SEASON STATS: ${rating} RATING | 2026 RANK: ${rank || "UR"} | GYM: ${gym}`.toUpperCase();
        }

        const setterData = (activeData.settersWithImpact || []).find(
          (s: SetterProfile) => normalizeName(s.name) === slug,
        );
        const setsCount = setterData?.sets || 0;
        const impactCount = setterData?.impact || 0;

        ogType = "player";
        ogStats = [
          { value: rating, label: "RATING" },
          { value: rank === "UR" ? "UR" : `${rank}`, label: "RANK" },
        ];

        if (setsCount > 0) {
          ogStats.push({ value: String(Math.round(setsCount)), label: "SETS" });
        }
        if (impactCount > 0) {
          ogStats.push({
            value: String(Math.round(impactCount)),
            label: "IMPACT",
          });
        }

        const completedWithCoords: SkillData[] = [];
        masterSkillMap.forEach((mSkill, upperName) => {
          const hasSent =
            activeData?.lbAT?.M?.[upperName]?.[pKey] ||
            activeData?.lbAT?.F?.[upperName]?.[pKey] ||
            activeData?.lbSeason26?.M?.[upperName]?.[pKey] ||
            activeData?.lbSeason26?.F?.[upperName]?.[pKey];
          if (
            hasSent &&
            Array.isArray(mSkill.parsedCoords) &&
            mSkill.parsedCoords.length === 2
          ) {
            completedWithCoords.push(mSkill);
          }
        });
        completedWithCoords.sort(
          (a, b) => (Number(b.points) || 0) - (Number(a.points) || 0),
        );
        ogMapCoords =
          completedWithCoords.length > 0
            ? completedWithCoords[0].parsedCoords ?? null
            : null;
      } else {
        notFound = true;
        title = "PLAYER NOT FOUND — APEX SKILL RUN";
        description = "THE REQUESTED PLAYER PROFILE COULD NOT BE FOUND.";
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
        const displayName = setter?.name || athleteMeta?.name || decoded || parts[1];
        const flags = getCombinedFlags(setter || athleteMeta).trim();
        const titlePrefix = flags ? `${flags} ` : "";
        title = `${titlePrefix}${String(displayName).toUpperCase()}`;

        const impactCount = Math.round(Number(setter?.impact || 0));
        const setsCount = Math.round(Number(setter?.sets || 0));
        const leadsCount = Math.round(Number(setter?.leads || 0));
        const coins = Number(
          athleteMeta?.contributionScore ?? setter?.contribution ?? 0,
        );

        description = `IMPACT: ${impactCount} | SETS: ${setsCount} | LEADS: ${leadsCount}`.toUpperCase();
        ogType = "setter";
        ogStats = [
          { value: String(impactCount), label: "IMPACT" },
          { value: String(setsCount), label: "SETS" },
        ];
        if (leadsCount > 0) {
          ogStats.push({ value: String(leadsCount), label: "LEADS" });
        }
        if (coins > 0) {
          ogStats.push({ value: coins.toFixed(2), label: "COIN" });
        }

        const authoredWithCoords = (activeData.masterSkillList || []).filter(
          (c: SkillData) => {
            if (!Array.isArray(c.parsedCoords) || c.parsedCoords.length !== 2)
              return false;
            const leads = String(c.leadSetters || "")
              .split(",")
              .map((n) => normalizeName(n));
            const assists = String(c.assistantsetters || "")
              .split(",")
              .map((n) => normalizeName(n));
            return leads.includes(slug) || assists.includes(slug);
          },
        );
        authoredWithCoords.sort(
          (a: SkillData, b: SkillData) =>
            (Number(b.totalAllTimeRuns) || 0) - (Number(a.totalAllTimeRuns) || 0),
        );
        ogMapCoords =
          authoredWithCoords.length > 0
            ? authoredWithCoords[0].parsedCoords ?? null
            : null;
      } else {
        notFound = true;
        title = "SETTER NOT FOUND — APEX SKILL RUN";
        description = "THE REQUESTED SETTER PROFILE COULD NOT BE FOUND.";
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
        const flags = getCombinedFlags(skillInfo).trim();
        const titlePrefix = flags ? `${flags} ` : "";
        const challengeTitle = upperSkill.endsWith("CHALLENGE")
          ? upperSkill
          : `${upperSkill} CHALLENGE`;
        title = `${titlePrefix}${challengeTitle}`;

        const locStr = formatLocationTitleCase(skillInfo);
        const levelNum = Math.round(getSkillRating(skillInfo));

        description = `📍 ${locStr}`;
        ogType = "challenge";
        ogStats = [
          { value: levelNum > 0 ? String(levelNum) : "--", label: "LEVEL" },
        ];
        ogMapCoords =
          Array.isArray(skillInfo.parsedCoords) && skillInfo.parsedCoords.length === 2
            ? skillInfo.parsedCoords
            : null;
      } else {
        notFound = true;
        title = "CHALLENGE NOT FOUND — APEX SKILL RUN";
        description = "THE REQUESTED CHALLENGE COULD NOT BE FOUND.";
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
        const aggMap = agg && !Array.isArray(agg) ? (agg as TeamsAggregatedMap) : undefined;
        const list: TeamProfile[] = aggMap?.[cat]?.[ctx] || [];
        const idx = list.findIndex(
          (t) =>
            normalizeName(t?.name || "") === slug ||
            (rawSlug && createSlug(t?.name || "") === rawSlug),
        );
        if (idx === -1) return null;
        let tieRank = 1;
        for (let i = 1; i <= idx; i++) {
          if (Math.round((list[i].pts || 0) * 100) !== Math.round((list[i - 1].pts || 0) * 100)) {
            tieRank = i + 1;
          }
        }
        return { entity: list[idx], rank: tieRank, category: cat };
      };

      const resolved =
        findInPool(primaryCat, contextKey) ||
        findInPool(primaryCat, "allTime") ||
        findInPool(secondaryCat, contextKey) ||
        findInPool(secondaryCat, "allTime");

      if (resolved) {
        const { entity, rank, category } = resolved;
        const flags = getCombinedFlags(entity).trim();
        const titlePrefix = flags && flags !== "🏳️" ? `${flags} ` : "";
        title = `${titlePrefix}${String(entity.name).toUpperCase()}`;

        const ptsStr = Number(entity.pts || 0).toFixed(2);
        const playersCount = Number(entity.playersCount || entity.players?.length || 0);
        const sendsCount = Number(entity.runsCount || 0);
        const labelType = category === "gyms" ? "GYM" : "TEAM";

        description = `${labelType} | POINTS: ${ptsStr} | PLAYERS: ${playersCount} | SENDS: ${sendsCount}`;
        ogType = category === "gyms" ? "gym" : "team";
        ogStats = [
          { value: ptsStr, label: "POINTS" },
          { value: String(rank), label: "RANK" },
          { value: String(playersCount), label: "PLAYERS" },
          { value: String(sendsCount), label: "SENDS" },
        ];
      } else {
        notFound = true;
        title = `${primaryCat === "gyms" ? "GYM" : "TEAM"} NOT FOUND — APEX SKILL RUN`;
        description = "THE REQUESTED AFFILIATION COULD NOT BE FOUND.";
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
        targetTokens.length === 1 && fixCountryEntity(targetTokens[0], "").flag !== "🏳️";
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
          : getCombinedFlags(rawRegion, resolvedTarget.flag, matchingSkills[0]?.flag).trim();
      const titlePrefix = flag && flag !== "🏳️" ? `${flag} ` : "";

      if (matchingSkills.length === 0) {
        notFound = true;
        title = "REGION NOT FOUND — APEX SKILL RUN";
        description = "THE REQUESTED REGION COULD NOT BE FOUND.";
      } else {
        matchingSkills.sort(
          (a: SkillData, b: SkillData) =>
            (Number(b.totalAllTimeRuns) || 0) - (Number(a.totalAllTimeRuns) || 0),
        );
        const totalRegionSends = matchingSkills.reduce(
          (sum: number, c: SkillData) => sum + Number(c.totalAllTimeRuns || c.totalRuns || 0),
          0,
        );

        title = `${titlePrefix}${regionUpper}`;
        description = `CHALLENGES: ${matchingSkills.length} | SENDS: ${totalRegionSends} | APEX SKILL RUN`;
        ogType = "region";
        ogStats = [
          { value: String(matchingSkills.length), label: "CHALLENGES" },
          { value: String(totalRegionSends), label: "SENDS" },
        ];
        const topWithCoords = matchingSkills.find(
          (c: SkillData) => Array.isArray(c.parsedCoords) && c.parsedCoords.length === 2,
        );
        ogMapCoords = topWithCoords?.parsedCoords ?? null;
      }
    } else if (
      parts.length === 0 ||
      parts[0] === "home" ||
      parts[0] === "rankings" ||
      parts[0] === "stats" ||
      parts[0] === "setters" ||
      parts[0] === "challenges" ||
      parts[0] === "map" ||
      parts[0] === "hof" ||
      parts[0] === "wof" ||
      parts[0] === "submit"
    ) {
      const kpi: KpiStats = activeData.kpiStats || {};
      const totalPlayers = Number(kpi.totalAthletes || kpi.players || (activeData.data || []).length || 0);
      const totalSkills = Number(
        kpi.totalSkills || kpi.challenges || (activeData.masterSkillList || []).length || 0,
      );
      const totalRuns = Number(kpi.totalRuns || kpi.sends || 0);
      const totalCountries = Number(kpi.totalCountries || kpi.countries || 0);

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
        const filteredSends = filtered.reduce(
          (sum: number, c: SkillData) => sum + Number(c.totalAllTimeRuns || c.totalRuns || 0),
          0,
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

        title = `CHALLENGES · ${scopeParts.join(" · ")} — APEX SKILL RUN`;
        description = `CHALLENGES: ${filtered.length} | SENDS: ${filteredSends} | APEX SKILL RUN`;
        ogType = "directory";
        ogStats = [
          { value: String(filtered.length), label: "CHALLENGES" },
          { value: String(filteredSends), label: "SENDS" },
        ];
        const firstCoords = filtered.find(
          (c: SkillData) => Array.isArray(c.parsedCoords) && c.parsedCoords.length === 2,
        );
        ogMapCoords = firstCoords?.parsedCoords ?? null;
      } else if (parts.length === 0 || parts[0] === "home") {
        title = baseTitle;
        description = `PLAYERS: ${totalPlayers} | CHALLENGES: ${totalSkills} | SENDS: ${totalRuns} | COUNTRIES: ${totalCountries}`;
        ogType = "directory";
        ogStats = [
          { value: String(totalSkills), label: "CHALLENGES" },
          { value: String(totalPlayers), label: "PLAYERS" },
          { value: String(totalRuns), label: "SENDS" },
          { value: String(totalCountries), label: "COUNTRIES" },
        ];
      } else if (parts[0] === "setters") {
        const totalSetters = Number((activeData.settersWithImpact || []).length || 0);
        title = "CHALLENGE SETTERS — APEX SKILL RUN";
        description = `SETTERS: ${totalSetters} | CHALLENGES: ${totalSkills} | SENDS: ${totalRuns}`;
        ogType = "directory";
        ogStats = [
          { value: String(totalSetters), label: "SETTERS" },
          { value: String(totalSkills), label: "CHALLENGES" },
          { value: String(totalRuns), label: "IMPACT" },
          { value: String(totalCountries), label: "COUNTRIES" },
        ];
      } else if (parts[0] === "rankings" || parts[0] === "stats") {
        title = "GLOBAL RANKINGS — APEX SKILL RUN";
        description = `PLAYERS: ${totalPlayers} | CHALLENGES: ${totalSkills} | SENDS: ${totalRuns} | COUNTRIES: ${totalCountries}`;
        ogType = "directory";
        ogStats = [
          { value: String(totalSkills), label: "CHALLENGES" },
          { value: String(totalPlayers), label: "PLAYERS" },
          { value: String(totalRuns), label: "SENDS" },
          { value: String(totalCountries), label: "COUNTRIES" },
        ];
      } else if (parts[0] === "hof" || parts[0] === "wof") {
        title = "HALL OF FAME — APEX SKILL RUN";
        description = `ALL-TIME CHAMPIONS & WORLD RECORDS | PLAYERS: ${totalPlayers} | SENDS: ${totalRuns}`;
        ogType = "directory";
        ogStats = [
          { value: String(totalSkills), label: "CHALLENGES" },
          { value: String(totalPlayers), label: "PLAYERS" },
          { value: String(totalRuns), label: "SENDS" },
          { value: String(totalCountries), label: "COUNTRIES" },
        ];
      } else if (parts[0] === "submit") {
        title = "SUBMIT A SEND — APEX SKILL RUN";
        description = `SUBMIT VIDEO PROOF OF YOUR SEND OR PROPOSE A NEW CHALLENGE | CHALLENGES: ${totalSkills} | SENDS: ${totalRuns}`;
        ogType = "directory";
        ogStats = [
          { value: String(totalSkills), label: "CHALLENGES" },
          { value: String(totalPlayers), label: "PLAYERS" },
          { value: String(totalRuns), label: "SENDS" },
          { value: String(totalCountries), label: "COUNTRIES" },
        ];
      } else {
        title = "CHALLENGE MAP — APEX SKILL RUN";
        description = `CHALLENGES: ${totalSkills} | SENDS: ${totalRuns} | COUNTRIES: ${totalCountries}`;
        ogType = "directory";
        ogStats = [
          { value: String(totalSkills), label: "CHALLENGES" },
          { value: String(totalPlayers), label: "PLAYERS" },
          { value: String(totalRuns), label: "SENDS" },
          { value: String(totalCountries), label: "COUNTRIES" },
        ];
      }
    }
  } catch (e) {
    console.error("Meta evaluation error", e);
  }

  return {
    title,
    description,
    notFound,
    initialData: includeInitialData ? (snapshotBundle?.directory || activeData) : undefined,
    ogType,
    ogStats,
    ogMapCoords,
  };
}
