import type {
  PlayerProfile,
  SkillData,
  TeamProfile,
  PerfRecord,
  RawBestEntry,
  RunHistoryEntry,
  FeedItem,
  SkillRecordMap,
} from "../types.ts";
import {
  ACTIVE_SEASON_YEAR,
  computePlayerRatingFromScores,
  normalizeName,
  fixCountryEntity,
  cleanNumeric,
  isPlaceholderPlayer,
  csvToObjects,
  CONFIG,
  getNormalizedNameList,
  parseSkillDifficulty,
  normalizeForSearch,
  resolveActiveSeasonYear,
  resolveCountryEntities,
  sanitizeFeltLvl,
  normalizeCalendarDateString,
  parseCanonicalDayMs,
} from "./asr-utils.ts";

import {
  calculateWofStats,
  compareChronologicalSends,
  isHtmlErrorPayload,
  parseSafeDate,
  validateMinimumFeedIntegrity,
  validateSheetCsvPayload,
  type FeedIntegrityResult,
  type SheetCsvValidationResult,
} from "./asr-client-stats.ts";

export {
  calculateWofStats,
  compareChronologicalSends,
  parseSafeDate,
  validateMinimumFeedIntegrity,
  validateSheetCsvPayload,
  type FeedIntegrityResult,
  type SheetCsvValidationResult,
};

const isChronologicallyEarlierSend = (
  nextDate: string | null,
  nextFeedOrder: number,
  existDate: string | null | undefined,
  existFeedOrder: number | undefined,
  nextNum: number,
  existNum: number,
): boolean => {
  const existMs = parseCanonicalDayMs(existDate);
  const nextMs = parseCanonicalDayMs(nextDate);
  if (nextMs !== existMs) return nextMs < existMs;
  if (Number.isFinite(nextMs)) {
    return nextFeedOrder > (existFeedOrder ?? -1);
  }
  return nextNum < existNum || nextFeedOrder > (existFeedOrder ?? -1);
};

const isChronologicallyLaterSend = (
  nextDate: string | null,
  nextFeedOrder: number,
  existDate: string | null | undefined,
  existFeedOrder: number | undefined,
): boolean => {
  const existMs = parseCanonicalDayMs(existDate);
  const nextMs = parseCanonicalDayMs(nextDate);
  const nextDated = Number.isFinite(nextMs);
  const existDated = Number.isFinite(existMs);
  if (nextDated && !existDated) return true;
  if (!nextDated && existDated) return false;
  if (nextDated && existDated) {
    if (nextMs !== existMs) return nextMs > existMs;
    return nextFeedOrder < (existFeedOrder ?? Number.MAX_SAFE_INTEGER);
  }
  return nextFeedOrder < (existFeedOrder ?? Number.MAX_SAFE_INTEGER);
};

const upsertChallengeSendEntry = (
  targetByPlayer: Record<string, Record<string, RawBestEntry>>,
  pKey: string,
  normC: string,
  rawSkill: string,
  rawResult: string,
  numericValue: number,
  proofUrl: string,
  isoDate: string | null,
  feedOrder: number,
  isDistinctDaySend: boolean,
): void => {
  if (!targetByPlayer[pKey]) targetByPlayer[pKey] = {};
  const prev = targetByPlayer[pKey][normC];
  if (!prev) {
    targetByPlayer[pKey][normC] = {
      label: rawSkill,
      value: rawResult,
      num: numericValue,
      videoUrl: proofUrl || "",
      date: isoDate,
      feedOrder,
      firstDate: isoDate,
      firstFeedOrder: feedOrder,
      latestDate: isoDate,
      latestFeedOrder: feedOrder,
      latestVideoUrl: proofUrl || "",
      sendCount: 1,
    };
    return;
  }

  const nextCount = (prev.sendCount || 1) + (isDistinctDaySend ? 1 : 0);
  const nextIsEarlier = isChronologicallyEarlierSend(
    isoDate,
    feedOrder,
    prev.firstDate ?? prev.date,
    prev.firstFeedOrder ?? prev.feedOrder,
    numericValue,
    prev.num,
  );
  const nextIsLater = isChronologicallyLaterSend(
    isoDate,
    feedOrder,
    prev.latestDate ?? prev.date,
    prev.latestFeedOrder ?? prev.feedOrder,
  );

  const firstDate = nextIsEarlier ? isoDate : (prev.firstDate ?? prev.date);
  const firstFeedOrder = nextIsEarlier
    ? feedOrder
    : (prev.firstFeedOrder ?? prev.feedOrder);
  const firstVideoUrl = nextIsEarlier
    ? proofUrl || prev.videoUrl || ""
    : prev.videoUrl || proofUrl || "";

  const latestDate = nextIsLater ? isoDate : (prev.latestDate ?? prev.date);
  const latestFeedOrder = nextIsLater
    ? feedOrder
    : (prev.latestFeedOrder ?? prev.feedOrder);
  const latestVideoUrl = nextIsLater
    ? proofUrl || prev.latestVideoUrl || firstVideoUrl
    : prev.latestVideoUrl || proofUrl || firstVideoUrl;

  targetByPlayer[pKey][normC] = {
    ...prev,
    num: Math.min(prev.num, numericValue),
    videoUrl: firstVideoUrl,
    // Keep canonicalupdated date on `date` so repeat sends on later days update the player's send date
    date: latestDate,
    feedOrder: firstFeedOrder,
    firstDate,
    firstFeedOrder,
    latestDate,
    latestFeedOrder,
    latestVideoUrl,
    sendCount: nextCount,
  };
};

const computeLatestRunDate = (
  perfs: Array<{ date?: string | null }>,
): Date | undefined => {
  let latestMs = -Infinity;
  for (const p of perfs) {
    const ms = parseCanonicalDayMs(p.date);
    if (Number.isFinite(ms) && ms > latestMs) {
      latestMs = ms;
    }
  }
  return latestMs > 0 ? new Date(latestMs) : undefined;
};

const isFootwearTeam = (tName: string, shoeField?: string): boolean => {
  if (!tName) return false;
  const nLow = tName.toLowerCase().trim();
  const shoeKeywords = [
    "vans", "salomon", "feiyue", "adidas", "puma", "nike", 
    "strike mvmnt", "strike movement", "new balance", "inov-8", 
    "merrell", "asics", "reebok", "saucony", "hoka", "on running", 
    "trail running", "ultrarange", "speedcross", "haze", "trainer",
    "shoes", "footwear", "equipment"
  ];
  if (shoeKeywords.some(kw => nLow === kw || nLow.includes(kw))) {
    return true;
  }
  if (shoeField) {
    const sLow = shoeField.toLowerCase().trim();
    if (sLow && sLow !== "-" && (nLow.includes(sLow) || sLow.includes(nLow))) {
      return true;
    }
  }
  return false;
};

const RANKING_MAPPING = {
  name: ["athlete", "name", "player"],
  country: ["country"],
  flag: ["flag"],
  rating: ["ovr", "overall", "rating"],
  pts: ["pts", "points", "asr"],
  sends: ["sends", "total sends", "total runs", "totalruns", "runs"],
  sets: ["sets", "total sets"],
  contribution: ["🪙", "contribution"],
  fire: ["🔥", "fire"],
  ig: ["ig", "instagram", "social"],
  avg: ["avg time", "average", "avg"],
  cert: ["cert", "level", "certification"],
  location: ["hometown", "home town", "town", "city", "location"],
  townFlag: ["town flag", "hometown flag", "city flag"],
  homeGym: ["home gym", "homegym", "gym"],
  teamLocation: ["gym location", "home gym location", "team location"],
  gymFlag: ["gym flag", "home gym flag"],
  shoe: ["shoe", "shoes", "footwear"],
  shoeSize: ["shoe size", "size"],
};

const SET_LIST_MAPPING = {
  challenge: ["challenge", "track", "level", "course"],
  length: ["length", "dist"],
  elev: ["elev", "gain", "elevation"],
  rating: ["rating", "diff", "difficulty", "points"],
  type: ["type", "style"],
  textures: ["textures", "texture", "surface"],
  city: ["city", "town", "location"],
  country: ["country", "nation"],
  flag: ["flag", "emoji"],
  dateSet: ["set on", "updated", "date set"],
  demo: ["demo", "rules", "video", "url"],
  coverImage: ["coverimage", "cover", "img", "pic", "photo", "image"],
  coords: ["coordinates", "coord", "gps", "pin"],
  state: ["state", "prov", "region"],
  leads: ["lead setter", "leadsetters", "leads", "lead"],
  assists: ["assistant setter", "assistantsetters", "assistants", "assistant"],
  isOpen: ["open?"],
  is2026: ["2026?", "season?", "active season?"],
  isAllTime: ["all-time?"],
  sponsorName: ["sponsor name", "challenge sponsor sponsor"],
  sponsorLink: ["sponsor link"],
  notes: ["notes", "note", "desc", "description"],
};

const SETTER_MAPPING = {
  name: ["setter", "athlete", "name"],
  leads: ["leads"],
  assists: ["assist", "assists", "assistant"],
  sets: ["sets", "total sets"],
  country: ["country", "nation"],
  flag: ["flag", "emoji"],
  ig: ["ig", "instagram"],
  contribution: ["🪙", "contribution"],
  cert: ["cert", "level", "certification"],
  location: ["hometown", "home town", "town", "city", "location"],
  townFlag: ["town flag", "hometown flag", "city flag"],
  homeGym: ["home gym", "homegym", "gym"],
  gymFlag: ["gym flag", "home gym flag"],
};


const extractTeamsFromRow = (
  vals: { __raw?: string[]; __headers?: string[] },
  shoeField?: string,
): TeamProfile[] => {
  const pTeams: TeamProfile[] = [];
  const raw = vals.__raw;
  const headers = vals.__headers;
  if (!raw) return pTeams;

  // Prefer header-located team columns ("team 1", "team 2", "team 3") if present, else fallback to indices 23, 26, 29
  const teamStartIndices: number[] = [];
  if (headers && headers.length > 0) {
    headers.forEach((h, idx) => {
      if (/^team\s*[1-9]\b|^team$/i.test(h) && !h.includes("location") && !h.includes("flag")) {
        teamStartIndices.push(idx);
      }
    });
  }
  const slots = teamStartIndices.length > 0 ? teamStartIndices : [23, 26, 29];
  for (const j of slots) {
    if (j >= raw.length) continue;
    const tName = (raw[j] || "").trim();
    if (tName && tName.toUpperCase() !== "UNAFFILIATED" && !isFootwearTeam(tName, shoeField)) {
      pTeams.push({
        name: tName,
        location: (raw[j + 1] || "").trim(),
        flag: (raw[j + 2] || "").trim(),
      } as TeamProfile);
    }
  }
  return pTeams;
};

const LIVE_FEED_MAPPING = {
  athlete: ["athlete", "name", "player"],
  challenge: ["challenge", "track", "level", "course"],
  result: ["result", "time", "pb", "✅"],
  gender: ["div", "gender", "sex"],
  date: ["date", "day", "timestamp"],
  tag: ["tag", "event", "category", "season"],
  proof: ["proof", "link", "video", "url"],
  fire: ["🔥"],
  filmer: ["filmer", "videographer", "filmed by"],
  sendId: ["send id", "submission id"],
  country: ["country"],
  flag: ["🏴", "flag"],
  reviewNote: ["review note", "admin note", "rejection note"],
  feltLvl: ["felt lvl", "felt level", "grade vote", "lvl vote"],
};

export const processRankingData = (csv: string, gender: string) => {
  const dataRows = csvToObjects(csv, RANKING_MAPPING);
  return dataRows
    .map((vals, i) => {
      const pName = (vals.name || "").trim() || "UNKNOWN";
      if (pName.length < 2 || isPlaceholderPlayer(pName)) return null;

      const fixed = fixCountryEntity(vals.country, vals.flag);
      const rawIg = (vals.ig || "")
        .replace(/(https?:\/\/)?(www\.)?instagram\.com\//i, "")
        .replace(/\?.*/, "")
        .replace(/@/g, "")
        .replace(/\/$/, "")
        .trim();

      const pLocation =
        (vals.location ?? (vals.__raw ? vals.__raw[18] : "") ?? "").trim() ||
        CONFIG.FALLBACKS.UNKNOWN_LOCATION;
      const pHomeGym =
        (vals.homeGym ?? (vals.__raw ? vals.__raw[20] : "") ?? "").trim() ||
        CONFIG.FALLBACKS.UNAFFILIATED;
      const pTeamLocation = (
        vals.teamLocation ?? (vals.__raw ? vals.__raw[21] : "") ?? ""
      ).trim();

      const shoeField = (vals.shoe || "").trim();
      const pTeams: TeamProfile[] = extractTeamsFromRow(vals, shoeField);

      const townFlagRaw = (
        vals.townFlag ?? (vals.__raw ? vals.__raw[19] : "") ?? ""
      ).trim();
      const gymFlagRaw = (
        vals.gymFlag ?? (vals.__raw ? vals.__raw[22] : "") ?? ""
      ).trim();
      const townEntity = fixCountryEntity("", townFlagRaw);
      const gymEntity = fixCountryEntity("", gymFlagRaw);

      const teamNamesStr = pTeams.map((t) => t.name).join(" ");
      const countryTerms = resolveCountryEntities(vals.country, vals.flag)
        .map((c) => `${c.key} ${c.name}`)
        .join(" ");
      const searchKey = normalizeForSearch(
        `${pName} ${fixed.name} ${countryTerms} ${rawIg} ${pLocation} ${pHomeGym} ${teamNamesStr}`
      );
      return {
        id: `${gender}-${normalizeName(pName)}-${i}`,
        name: pName,
        pKey: normalizeName(pName),
        gender,
        countryName: fixed.name,
        region: fixed.flag,
        location: pLocation,
        homeGym: pHomeGym,
        teams: pTeams,
        teamLocation: pTeamLocation,
        townFlag: townEntity.flag,
        gymFlag: gymEntity.flag,
        igHandle: rawIg,
        rating: cleanNumeric(vals.rating) || 0,
        sends: Math.floor(cleanNumeric(vals.sends) || 0),
        pts: cleanNumeric(vals.pts) || 0,
        sets: Math.floor(cleanNumeric(vals.sets) || 0),
        contributionScore: cleanNumeric(vals.contribution) || 0,
        allTimeFireCount: Math.floor(cleanNumeric(vals.fire) || 0),
        avgTime: cleanNumeric(vals.avg) || 0,
        certLevel: (vals.cert || "").trim().toUpperCase() || "NONE",
        shoe: (vals.shoe || "").trim(),
        shoeSize: (vals.shoeSize || "").trim(),
        searchKey,
      };
    })
    .filter(Boolean);
};

export const isSkillEligibleForSeason = (
  skillMeta: SkillData | undefined,
  activeSeasonYear: number = ACTIVE_SEASON_YEAR,
): boolean => {
  if (!skillMeta) return true;
  const yearKey = String(activeSeasonYear);
  if (
    skillMeta.seasonFlags &&
    Object.prototype.hasOwnProperty.call(skillMeta.seasonFlags, yearKey)
  ) {
    return Boolean(skillMeta.seasonFlags[yearKey]);
  }
  if (
    skillMeta.seasonFlags &&
    Object.prototype.hasOwnProperty.call(skillMeta.seasonFlags, "season")
  ) {
    return Boolean(skillMeta.seasonFlags.season);
  }
  if (activeSeasonYear <= 2026) {
    return Boolean(skillMeta.is2026Skill);
  }
  // In 2027+ annual seasons, all approved All-Time challenges are automatically eligible
  // without requiring a manual "2027?" spreadsheet column migration.
  return Boolean(skillMeta.isAllTimeSkill || skillMeta.is2026Skill);
};

export const processSetListData = (csv: string) => {
  const dataRows = csvToObjects(csv, SET_LIST_MAPPING);
  const map: Record<string, SkillData> = {};
  dataRows.forEach((vals) => {
    const challenge = (vals.challenge || "").trim().toUpperCase();
    if (challenge) {
      const fixed = fixCountryEntity(vals.country, vals.flag);
      const isOpenRaw = vals.isOpen ? String(vals.isOpen).toUpperCase().trim() : "YES";
      const is2026Raw = vals.is2026 ? String(vals.is2026).toUpperCase().trim() : "";
      const isAllTimeRaw = vals.isAllTime ? String(vals.isAllTime).toUpperCase().trim() : "";
      const rulesVideoFromCol = (vals.demo || "").trim();
      const sponsorName = (vals.sponsorName || "").trim();
      const sponsorLink = (vals.sponsorLink || "").trim();

      const seasonFlags: Record<string, boolean> = {};
      if (Array.isArray(vals.__headers) && Array.isArray(vals.__raw)) {
        vals.__headers.forEach((h, idx) => {
          const cleanH = String(h || "").trim().toLowerCase();
          const yearMatch = /^(20\d{2})\?$/.exec(cleanH);
          const isGenericSeasonCol =
            cleanH === "season?" || cleanH === "active season?";
          if (!yearMatch && !isGenericSeasonCol) return;
          const cellVal = String(vals.__raw[idx] || "").toUpperCase().trim();
          if (!cellVal || cellVal === "PENDING") return;
          const key = yearMatch ? yearMatch[1] : "season";
          seasonFlags[key] =
            cellVal === "YES" ||
            cellVal === "TRUE" ||
            (yearMatch
              ? cellVal.includes(yearMatch[1])
              : cellVal.includes("SEASON"));
        });
      }

      const isOpenSkill = isOpenRaw === "YES" || isOpenRaw === "TRUE" || isOpenRaw.includes("OPEN");
      const is2026Skill =
        is2026Raw === "YES" ||
        is2026Raw === "TRUE" ||
        is2026Raw.includes("2026") ||
        is2026Raw.includes("SEASON");
      const isAllTimeSkill = isAllTimeRaw === "YES" || isAllTimeRaw === "TRUE" || isAllTimeRaw.includes("ALL");

      // Gate unapproved / pending Setter submissions when division gate columns exist
      const hasDivisionCols =
        Array.isArray(vals.__headers) &&
        vals.__headers.some((h) => {
          const cleanH = String(h || "").trim().toLowerCase();
          return (
            cleanH.includes("all-time?") ||
            cleanH.includes("2026?") ||
            cleanH.includes("season?") ||
            /^20\d{2}\?$/.test(cleanH)
          );
        });
      const hasApprovedSeasonOverride = Object.values(seasonFlags).some(Boolean);
      if (
        hasDivisionCols &&
        !isAllTimeSkill &&
        !is2026Skill &&
        !hasApprovedSeasonOverride
      ) {
        return;
      }

      const leadsRaw = (vals.leads || "").trim();
      const assistsRaw = (vals.assists || "").trim();

      const parsedDiff = parseSkillDifficulty(String(vals.rating || "").trim());
      const parsedPts = parseFloat(String(vals.rating || "").trim());

      map[challenge] = {
        name: challenge,
        isOpenSkill,
        is2026Skill,
        isAllTimeSkill,
        ...(Object.keys(seasonFlags).length > 0 ? { seasonFlags } : {}),
        flag: fixed.flag || "🏳️",
        city: (vals.city || "").trim().toUpperCase() || "UNKNOWN",
        stateProv: (vals.state || "").trim().toUpperCase(),
        country: fixed.name.toUpperCase() || "UNKNOWN",
        difficulty: parsedDiff,
        points: !isNaN(parsedPts) && parsedPts > 0 ? parsedPts : (parseFloat(parsedDiff) || 0),
        length: String(vals.length || "").trim(),
        elevation: (vals.elev || "").trim(),
        type: (vals.type || "").trim(),
        textures: (vals.textures || "").trim(),
        dateSet: (vals.dateSet || "").trim(),
        setter: leadsRaw + (assistsRaw ? `, ${assistsRaw}` : ""),
        leadSetters: leadsRaw,
        leadSettersNormalized: getNormalizedNameList(leadsRaw),
        assistantsetters: assistsRaw,
        assistantSettersNormalized: getNormalizedNameList(assistsRaw),
        demoVideo: rulesVideoFromCol || (vals.demo || "").trim(),
        coverImage: (vals.coverImage || "").trim(),
        coordinates: (vals.coords || "").trim(),
        sponsorName,
        sponsorLink,
        notes: (vals.notes || "").trim(),
        searchKey: normalizeForSearch(
          `${challenge} ${vals.city} ${vals.state || ""} ${fixed.name} ${(vals.city || "").replace(/ /g, "")}`
        ),
      };
    }
  });
  return map;
};

export const processSettersData = (csv: string) => {
  const dataRows = csvToObjects(csv, SETTER_MAPPING);
  return dataRows
    .map((vals, i) => {
      const name = (vals.name || "").trim();
      if (!name || isPlaceholderPlayer(name)) return null;
      const fixed = fixCountryEntity(vals.country, vals.flag);

      const pLocation =
        (vals.location ?? (vals.__raw ? vals.__raw[18] : "") ?? "").trim() ||
        CONFIG.FALLBACKS.UNKNOWN_LOCATION;
      const pHomeGym =
        (vals.homeGym ?? (vals.__raw ? vals.__raw[20] : "") ?? "").trim() ||
        CONFIG.FALLBACKS.UNAFFILIATED;

      const townFlagRaw = (
        vals.townFlag ?? (vals.__raw ? vals.__raw[19] : "") ?? ""
      ).trim();
      const gymFlagRaw = (
        vals.gymFlag ?? (vals.__raw ? vals.__raw[22] : "") ?? ""
      ).trim();
      const townEntity = fixCountryEntity("", townFlagRaw);
      const gymEntity = fixCountryEntity("", gymFlagRaw);

      const pTeams: TeamProfile[] = extractTeamsFromRow(vals);

      const countryTerms = resolveCountryEntities(vals.country, vals.flag)
        .map((c) => `${c.key} ${c.name}`)
        .join(" ");
      const igHandle = (vals.ig || "").replace(/@/g, "").trim();
      return {
        id: `setter-${normalizeName(name)}-${i}`,
        name,
        pKey: normalizeName(name),
        region: fixed.flag || "🏳️",
        location: pLocation,
        homeGym: pHomeGym,
        teams: pTeams,
        townFlag: townEntity.flag,
        gymFlag: gymEntity.flag,
        countryName: fixed.name,
        igHandle,
        sets: cleanNumeric(vals.sets) || 0,
        leads: cleanNumeric(vals.leads) || 0,
        assists: cleanNumeric(vals.assists) || 0,
        contributionScore: cleanNumeric(vals.contribution) || 0,
        certLevel: (vals.cert || "").trim().toUpperCase() || "NONE",
        searchKey: buildSetterSearchKey({
          name,
          igHandle,
          countryName: fixed.name,
          countryTerms,
          location: pLocation,
          homeGym: pHomeGym,
          teams: pTeams,
        }),
      };
    })
    .filter(Boolean);
};

export function buildSetterSearchKey(s: {
  name?: string;
  igHandle?: string;
  countryName?: string;
  countryTerms?: string;
  location?: string;
  homeGym?: string;
  teams?: Array<{ name?: string } | string>;
}): string {
  const teamNamesStr = Array.isArray(s.teams)
    ? s.teams
        .map((t) => (typeof t === "string" ? t : t?.name || ""))
        .join(" ")
    : "";
  return normalizeForSearch(
    [
      s.name,
      s.igHandle,
      s.countryName,
      s.countryTerms,
      s.location,
      s.homeGym,
      teamNamesStr,
    ]
      .filter(Boolean)
      .join(" "),
  );
}

export interface ProcessedLiveFeedResult {
  activeSeasonYear: number;
  allTimePerformances: Record<string, PerfRecord[]>;
  season26Performances: Record<string, PerfRecord[]>;
  allTimeRankings: PlayerProfile[];
  season26Rankings: PlayerProfile[];
  allTimeLeaderboards: { M: SkillRecordMap; F: SkillRecordMap };
  season26Leaderboards: { M: SkillRecordMap; F: SkillRecordMap };
  athleteMetadata: Record<string, PlayerProfile>;
  athleteDisplayNameMap: Record<string, string>;
  skillMetadata: Record<string, SkillData>;
  atRawBest: Record<string, Record<string, RawBestEntry>>;
  s26RawBest: Record<string, Record<string, RawBestEntry>>;
  season26RawBest?: Record<string, Record<string, RawBestEntry>>;
  filmerCredits: Record<string, number>;
  recentFeed: FeedItem[];
  skillRunsHistory?: Record<string, RunHistoryEntry[]>;
  season26RunsHistory?: Record<string, RunHistoryEntry[]>;
  submissionStatuses?: Record<
    string,
    { status: "approved" | "pending" | "rejected"; note?: string; challenge?: string }
  >;
}

export function shouldPromoteDisplayName(
  currentName: string | undefined | null,
  candidateName: string | undefined | null,
): boolean {
  const next = String(candidateName || "").trim();
  if (!next) return false;
  const curr = String(currentName || "").trim();
  if (!curr) return true;
  const currHasSpace = /\s/.test(curr);
  const nextHasSpace = /\s/.test(next);
  if (!currHasSpace && nextHasSpace) return true;
  if (currHasSpace && !nextHasSpace) return false;
  return next.length > curr.length;
}

export const processLiveFeedData = (
  csv: string,
  athleteMetadata: Record<string, PlayerProfile> = {},
  skillSetMap: Record<string, SkillData> = {},
  options?: { seasonYear?: number; displayNameHints?: Record<string, string> },
): ProcessedLiveFeedResult => {
  const activeSeasonYear =
    typeof options?.seasonYear === "number" && Number.isFinite(options.seasonYear)
      ? Math.round(options.seasonYear)
      : resolveActiveSeasonYear();
  const activeSeasonPrefix = `${activeSeasonYear}-`;
  const activeSeasonStr = String(activeSeasonYear);

  const result: ProcessedLiveFeedResult = {
    activeSeasonYear,
    allTimePerformances: {},
    season26Performances: {},
    allTimeRankings: [],
    season26Rankings: [],
    allTimeLeaderboards: { M: {}, F: {} },
    season26Leaderboards: { M: {}, F: {} },
    athleteMetadata,
    athleteDisplayNameMap: {},
    skillMetadata: skillSetMap,
    atRawBest: {},
    s26RawBest: {},
    filmerCredits: {},
    recentFeed: [],
    submissionStatuses: {},
  };
  if (!csv) return result;
  const lines = csv
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((l) => l.trim());
  let hIdx = -1;
  for (let i = 0; i < Math.min(10, lines.length); i++) {
    if (/athlete|name|player|challenge|track|course|pb|result|time|name|challenge|track|pb|result/i.test(lines[i])) {
      hIdx = i;
      break;
    }
  }
  if (hIdx === -1) return result;

  const dataRows = csvToObjects(csv, LIVE_FEED_MAPPING, hIdx);
  const allTimeAthleteBestTimes: Record<string, Record<string, RawBestEntry>> = {};
  const allTimeAthleteLeaderboards: { M: SkillRecordMap; F: SkillRecordMap } = { M: {}, F: {} };
  const allTimeAthleteTotalSubmissions: Record<string, number> = {};
  const season26AthleteBestTimes: Record<string, Record<string, RawBestEntry>> = {};
  const season26AthleteLeaderboards: { M: SkillRecordMap; F: SkillRecordMap } = { M: {}, F: {} };
  const season26AthleteTotalSubmissions: Record<string, number> = {};
  const athleteDisplayNameMap: Record<string, string> = {};
  const filmerCreditsCount: Record<string, number> = {};
  const skillRunsHistory: Record<string, RunHistoryEntry[]> = {};
  const season26RunsHistory: Record<string, RunHistoryEntry[]> = {};
  const allKnownRunsBySkill: Record<string, RunHistoryEntry[]> = {};

  // Deduplicate same-day duplicate rows for (player, challenge, calendarDay) while allowing
  // repeat sends on different calendar days to increment total Sends and update latest date.
  const seenAtSendDay = new Map<string, RunHistoryEntry>();
  const seenS26SendDay = new Map<string, RunHistoryEntry>();
  const seenKnownSendDay = new Map<string, RunHistoryEntry>();

  const submissionStatuses: Record<
    string,
    { status: "approved" | "pending" | "rejected"; note?: string; challenge?: string }
  > = {};
  const hasPublishedSkillCatalog = Object.keys(skillSetMap).length > 0;

  dataRows.forEach((vals, feedOrder) => {
    const pName = (vals.athlete || "").trim();
    const rawSkill = (vals.challenge || "").trim();
    const normSkillUpper = rawSkill.toUpperCase();
    const rawResultStr = String(vals.result || "").trim();
    const rawSendId = String(vals.sendId || "").trim().toUpperCase();
    const numericValue = cleanNumeric(vals.result);
    const isNewChallengeSubmission = rawSendId.startsWith("CHL-");
    const isProvisionalSkillName = /\(PENDING\)$/i.test(normSkillUpper);
    // Strict SETS foreign-key gate: any LIVE FEED row referencing a challenge absent from SETS
    // (typos, retired drafts, half-approved CHL-* rows) is quarantined when SETS catalog is present.
    const isMissingFromCatalog =
      hasPublishedSkillCatalog &&
      Boolean(normSkillUpper) &&
      !skillSetMap[normSkillUpper];

    // Track private status by generated Send ID (SND-*/CHL-*) for submitter's local receipt
    if (/^(?:SND|CHL)-[A-Z0-9]{4,12}$/.test(rawSendId)) {
      const reviewNote = String(vals.reviewNote || "").trim().slice(0, 140);
      const challengeField =
        isNewChallengeSubmission && normSkillUpper && !isProvisionalSkillName
          ? { challenge: normSkillUpper }
          : {};
      if (numericValue !== null && !isMissingFromCatalog) {
        submissionStatuses[rawSendId] = { status: "approved", ...challengeField };
      } else if (rawResultStr.includes("❌") || rawResultStr.toUpperCase() === "REJECTED") {
        submissionStatuses[rawSendId] = {
          status: "rejected",
          ...(reviewNote ? { note: reviewNote } : {}),
          ...challengeField,
        };
      } else {
        submissionStatuses[rawSendId] = { status: "pending", ...challengeField };
      }
    }

    if (!pName || !rawSkill || numericValue === null || isMissingFromCatalog) return;

    const rawGenderValue = (vals.gender || "").toUpperCase().trim();
    const baseKey = normalizeName(pName);
    const pGender =
      athleteMetadata[baseKey]?.gender ||
      (rawGenderValue.startsWith("W") || rawGenderValue.startsWith("F")
        ? "F"
        : "M");

    let pKey = baseKey;
    const isPlaceholder = isPlaceholderPlayer(pName);
    if (isPlaceholder) {
      pKey = `${baseKey}-${pGender.toLowerCase()}`;
    }

    const normC = normSkillUpper;
    const isSkillAllTime = skillSetMap[normC]
      ? Boolean(skillSetMap[normC].isAllTimeSkill)
      : true;
    const isSkillActiveSeason = isSkillEligibleForSeason(
      skillSetMap[normC],
      activeSeasonYear,
    );

    // Store canonical timezone-invariant YYYY-MM-DD (never local-midnight .toISOString() which shifts in UTC+ zones)
    const isoDate = vals.date
      ? normalizeCalendarDateString(vals.date) || null
      : null;
    const dayKey = isoDate || "UNDATED";
    const dedupKey = `${pKey}::${normC}::${dayKey}`;
    const proofUrl = String(vals.proof || (vals.__raw && vals.__raw[7]) || "").trim();
    const parsedFeltLvl = sanitizeFeltLvl(vals.feltLvl);

    const hintedName = !isPlaceholder ? options?.displayNameHints?.[pKey] : undefined;
    const effectiveName =
      !isPlaceholder && shouldPromoteDisplayName(pName, hintedName)
        ? String(hintedName).trim()
        : pName;

    if (!isPlaceholder) {
      if (
        !athleteDisplayNameMap[pKey] ||
        shouldPromoteDisplayName(athleteDisplayNameMap[pKey], effectiveName)
      ) {
        athleteDisplayNameMap[pKey] = effectiveName;
      }

      const feedCountryRaw = String(vals.country || "").trim();
      const feedFlagRaw = String(vals.flag || "").trim();
      const feedGeo =
        feedCountryRaw || feedFlagRaw
          ? fixCountryEntity(feedCountryRaw, feedFlagRaw)
          : null;

      if (!athleteMetadata[pKey]) {
        athleteMetadata[pKey] = {
          sends: 0,
          rating: 0,
          pKey,
          name: effectiveName,
          gender: pGender,
          region: feedGeo?.flag || "🏳️",
          location: "",
          homeGym: "",
          teamLocation: "",
          countryName: feedGeo?.name && feedGeo.name !== "Unknown" ? feedGeo.name : "",
          searchKey: normalizeForSearch(
            `${effectiveName} ${feedGeo?.name && feedGeo.name !== "Unknown" ? feedGeo.name : ""}`,
          ),
        };
      } else {
        let shouldRefreshSearchKey = false;
        if (shouldPromoteDisplayName(athleteMetadata[pKey].name, effectiveName)) {
          athleteMetadata[pKey].name = effectiveName;
          athleteDisplayNameMap[pKey] = effectiveName;
          shouldRefreshSearchKey = true;
        }
        if (
          feedGeo &&
          (!athleteMetadata[pKey].region || athleteMetadata[pKey].region === "🏳️")
        ) {
          athleteMetadata[pKey].region = feedGeo.flag;
        }
        if (
          feedGeo &&
          feedGeo.name !== "Unknown" &&
          !athleteMetadata[pKey].countryName
        ) {
          athleteMetadata[pKey].countryName = feedGeo.name;
          shouldRefreshSearchKey = true;
        }
        if (shouldRefreshSearchKey) {
          const m = athleteMetadata[pKey];
          m.searchKey = normalizeForSearch(
            [m.name, m.igHandle, m.location, m.homeGym, m.teamLocation, m.countryName]
              .filter(Boolean)
              .join(" "),
          );
        }
      }

      const existingKnown = seenKnownSendDay.get(dedupKey);
      if (!existingKnown) {
        if (!allKnownRunsBySkill[normC]) allKnownRunsBySkill[normC] = [];
        const knownEntry: RunHistoryEntry = {
          pKey,
          name: athleteMetadata[pKey]?.name || effectiveName,
          gender: pGender,
          challenge: rawSkill,
          num: numericValue,
          time: numericValue,
          videoUrl: proofUrl,
          date: isoDate,
          feedOrder,
          ...(parsedFeltLvl !== null ? { feltLvl: parsedFeltLvl } : {}),
        };
        allKnownRunsBySkill[normC].push(knownEntry);
        seenKnownSendDay.set(dedupKey, knownEntry);

        const rawFilmer = (
          vals.filmer ||
          (vals.__raw && vals.__raw[8]) ||
          ""
        ).trim();
        if (rawFilmer) {
          const filmerKey = normalizeName(rawFilmer);
          filmerCreditsCount[filmerKey] = (filmerCreditsCount[filmerKey] || 0) + 1;
        }
      } else {
        // Merge duplicate same-day row metadata without inflating sends or filmer counts
        existingKnown.feedOrder = Math.max(existingKnown.feedOrder ?? -1, feedOrder);
        if (!existingKnown.videoUrl && proofUrl) existingKnown.videoUrl = proofUrl;
        if (existingKnown.feltLvl === undefined && parsedFeltLvl !== null) {
          existingKnown.feltLvl = parsedFeltLvl;
        }
      }
    }

    if (isSkillAllTime) {
      if (!isPlaceholder) {
        const existingAtDay = seenAtSendDay.get(dedupKey);
        const isDistinctAtDay = !existingAtDay;
        if (isDistinctAtDay) {
          if (!skillRunsHistory[normC]) skillRunsHistory[normC] = [];
          const historyEntry: RunHistoryEntry = {
            pKey,
            name: athleteMetadata[pKey]?.name || effectiveName,
            gender: pGender,
            challenge: rawSkill,
            num: numericValue,
            time: numericValue,
            videoUrl: proofUrl,
            date: isoDate,
            feedOrder,
            ...(parsedFeltLvl !== null ? { feltLvl: parsedFeltLvl } : {}),
          };
          skillRunsHistory[normC].push(historyEntry);
          seenAtSendDay.set(dedupKey, historyEntry);
          allTimeAthleteTotalSubmissions[pKey] =
            (allTimeAthleteTotalSubmissions[pKey] || 0) + 1;
        } else {
          existingAtDay.feedOrder = Math.max(existingAtDay.feedOrder ?? -1, feedOrder);
          if (!existingAtDay.videoUrl && proofUrl) existingAtDay.videoUrl = proofUrl;
          if (existingAtDay.feltLvl === undefined && parsedFeltLvl !== null) {
            existingAtDay.feltLvl = parsedFeltLvl;
          }
        }

        upsertChallengeSendEntry(
          allTimeAthleteBestTimes,
          pKey,
          normC,
          rawSkill,
          String(vals.result ?? ""),
          numericValue,
          proofUrl,
          isoDate,
          feedOrder,
          isDistinctAtDay,
        );
      }

      if (!allTimeAthleteLeaderboards[pGender][normC]) {
        allTimeAthleteLeaderboards[pGender][normC] = {};
      }
      if (
        !allTimeAthleteLeaderboards[pGender][normC][pKey] ||
        numericValue < allTimeAthleteLeaderboards[pGender][normC][pKey]
      ) {
        allTimeAthleteLeaderboards[pGender][normC][pKey] = numericValue;
      }
    }

    const tagString = (vals.tag || "").toUpperCase();
    // Explicit calendar date governs year membership (so an earlier-year send never leaks into the active season via tags);
    // tag fallback applies only when no valid calendar date was supplied.
    const isActiveSeason = isoDate
      ? isoDate.startsWith(activeSeasonPrefix)
      : tagString.includes(activeSeasonStr);

    if (isActiveSeason && isSkillActiveSeason) {
      if (!isPlaceholder) {
        const existingS26Day = seenS26SendDay.get(dedupKey);
        const isDistinctS26Day = !existingS26Day;
        if (isDistinctS26Day) {
          if (!season26RunsHistory[normC]) season26RunsHistory[normC] = [];
          const s26Entry: RunHistoryEntry = {
            pKey,
            name: athleteMetadata[pKey]?.name || effectiveName,
            date: isoDate,
            feedOrder,
          };
          season26RunsHistory[normC].push(s26Entry);
          seenS26SendDay.set(dedupKey, s26Entry);
          season26AthleteTotalSubmissions[pKey] =
            (season26AthleteTotalSubmissions[pKey] || 0) + 1;
        } else {
          existingS26Day.feedOrder = Math.max(
            existingS26Day.feedOrder ?? -1,
            feedOrder,
          );
        }

        upsertChallengeSendEntry(
          season26AthleteBestTimes,
          pKey,
          normC,
          rawSkill,
          String(vals.result ?? ""),
          numericValue,
          proofUrl,
          isoDate,
          feedOrder,
          isDistinctS26Day,
        );
      }
      if (!season26AthleteLeaderboards[pGender][normC]) {
        season26AthleteLeaderboards[pGender][normC] = {};
      }
      if (
        !season26AthleteLeaderboards[pGender][normC][pKey] ||
        numericValue < season26AthleteLeaderboards[pGender][normC][pKey]
      ) {
        season26AthleteLeaderboards[pGender][normC][pKey] = numericValue;
      }
    }
  });

  // Propagate canonical promoted display names onto all earlier run entries & display name map
  Object.keys(athleteMetadata).forEach((pKey) => {
    const canonical = athleteMetadata[pKey]?.name;
    if (canonical && !isPlaceholderPlayer(canonical)) {
      athleteDisplayNameMap[pKey] = canonical;
    }
  });
  for (const historyMap of [
    allKnownRunsBySkill,
    skillRunsHistory,
    season26RunsHistory,
  ]) {
    Object.values(historyMap).forEach((entries) => {
      entries.forEach((entry) => {
        const canonical = entry.pKey ? athleteMetadata[entry.pKey]?.name : undefined;
        if (canonical && !isPlaceholderPlayer(canonical)) {
          entry.name = canonical;
        }
      });
    });
  }

  const buildPerfs = (
    source: Record<string, Record<string, RawBestEntry>>,
    mode: "all-time" | "2026" = "all-time",
  ): Record<string, PerfRecord[]> => {
    const res: Record<string, PerfRecord[]> = {};
    const memoizedBoards: Record<
      string,
      { rankMap: Map<string, number> }
    > = {};

    Object.keys(source).forEach((pKey) => {
      const pGender = athleteMetadata[pKey]?.gender || "M";
      res[pKey] = Object.entries(source[pKey]).map(
        ([normL, data]: [string, RawBestEntry]) => {
          const boardKey = `${pGender}-${normL}-${mode}`;
          if (!memoizedBoards[boardKey]) {
            const allTimeBoard =
              (allTimeAthleteLeaderboards[pGender] || {})[normL] || {};
            const contextBoard =
              mode === "2026"
                ? (season26AthleteLeaderboards[pGender] || {})[normL] || {}
                : allTimeBoard;
            const resolveEntryMeta = (athleteKey: string) => {
              const entry =
                source[athleteKey]?.[normL] ||
                allTimeAthleteBestTimes[athleteKey]?.[normL];
              return {
                pKey: athleteKey,
                name: athleteMetadata[athleteKey]?.name || athleteKey,
                isInterim: isPlaceholderPlayer(athleteKey),
                // Preserve inaugural send date/order for Challenge chronological rank so a later resend never demotes a pioneer
                date: entry?.firstDate ?? entry?.date ?? null,
                feedOrder: entry?.firstFeedOrder ?? entry?.feedOrder,
              };
            };
            const sorted = Object.entries(contextBoard).sort(
              (a: [string, number], b: [string, number]) =>
                compareChronologicalSends(
                  resolveEntryMeta(a[0]),
                  resolveEntryMeta(b[0]),
                ),
            );
            const rankMap = new Map<string, number>();
            sorted.forEach((e, idx) => {
              rankMap.set(e[0], idx + 1);
            });

            memoizedBoards[boardKey] = { rankMap };
          }

          const { rankMap } = memoizedBoards[boardKey];
          const rank = rankMap.get(pKey) || 0;
          const skillMeta: Partial<SkillData> = skillSetMap[normL] || {};
          return {
            label: data.label,
            value: data.value,
            num: data.num,
            rank,
            points: skillMeta.points || 0,
            skillPoints: skillMeta.points || 0,
            videoUrl: data.latestVideoUrl || data.videoUrl,
            date: data.latestDate ?? data.date,
            firstDate: data.firstDate ?? data.date,
            sendCount: data.sendCount || 1,
            feedOrder: data.firstFeedOrder ?? data.feedOrder,
            city: skillMeta.city,
            country: skillMeta.country,
            location: skillMeta.city || skillMeta.country,
          };
        },
      );

      if (athleteMetadata[pKey]) {
        athleteMetadata[pKey].films = filmerCreditsCount[pKey] || 0;
      }
    });
    return res;
  };

  result.allTimePerformances = buildPerfs(allTimeAthleteBestTimes, "all-time");
  result.season26Performances = buildPerfs(season26AthleteBestTimes, "2026");
  result.allTimeLeaderboards = allTimeAthleteLeaderboards;
  result.season26Leaderboards = season26AthleteLeaderboards;
  result.season26RawBest = season26AthleteBestTimes;
  result.s26RawBest = season26AthleteBestTimes;
  result.athleteDisplayNameMap = athleteDisplayNameMap;
  result.skillRunsHistory = skillRunsHistory;
  result.season26RunsHistory = season26RunsHistory;
  result.skillMetadata = skillSetMap;
  result.atRawBest = allTimeAthleteBestTimes;
  result.filmerCredits = filmerCreditsCount;

  const seenFeedDay = new Set<string>();
  const chronologicalRuns: Record<string, unknown>[] = dataRows
    .map(
      (row, feedOrder): Record<string, unknown> => ({
        ...(row as Record<string, unknown>),
        __feedOrder: feedOrder,
      }),
    )
    .filter((send: Record<string, unknown>) => {
      const pName = String(send.athlete || "").trim();
      const cName = String(send.challenge || "").trim();
      if (!pName || !cName || isPlaceholderPlayer(pName)) return false;
      const normSkillUpper = cName.toUpperCase();
      if (hasPublishedSkillCatalog && !skillSetMap[normSkillUpper]) return false;
      if (cleanNumeric(send.result as string | number) === null) return false;
      const pKey = normalizeName(pName);
      const normDate = send.date
        ? normalizeCalendarDateString(send.date as string) || "UNDATED"
        : "UNDATED";
      const feedDedupKey = `${pKey}::${normSkillUpper}::${normDate}`;
      if (seenFeedDay.has(feedDedupKey)) return false;
      seenFeedDay.add(feedDedupKey);
      return true;
    })
    .sort((a: Record<string, unknown>, b: Record<string, unknown>) => {
      const msA = parseCanonicalDayMs(a.date);
      const msB = parseCanonicalDayMs(b.date);
      const dateA = Number.isFinite(msA) ? msA : 0;
      const dateB = Number.isFinite(msB) ? msB : 0;
      if (dateB !== dateA) return dateB - dateA;
      return ((a.__feedOrder as number) ?? 0) - ((b.__feedOrder as number) ?? 0);
    })
    .slice(0, 100);

  result.recentFeed = chronologicalRuns.map((send, i) => {
    const pName = String(send.athlete || "").trim();
    const challengeRaw = String(send.challenge || "").trim();
    const normC = challengeRaw.toUpperCase();
    const numericValue = cleanNumeric(send.result as string | number);
    const pKey = normalizeName(pName);
    const athleteMeta = athleteMetadata[pKey];
    const perfMatch = (
      result.allTimePerformances[pKey] ||
      result.season26Performances[pKey] ||
      []
    ).find((p) => String(p.label || "").toUpperCase() === normC);
    const runRank = perfMatch?.rank || 1;
    const rawProof = send.proof || ((send.__raw as string[] | undefined)?.[7]) || "";

    return {
      id: `feed-${i}`,
      name: athleteMeta?.name || pName,
      athlete: athleteMeta,
      athleteMeta: athleteMeta,
      skillName: challengeRaw,
      challenge: { name: challengeRaw, ...(skillSetMap[normC] || {}) },
      result: String(send.result ?? ""),
      time: numericValue,
      videoUrl: String(rawProof),
      isCR: runRank === 1 && !isPlaceholderPlayer(pName),
      rank: runRank,
      timeString: send.date
        ? normalizeCalendarDateString(send.date as string) || String(send.date)
        : "LATEST",
    };
  });

  // True Pioneer / First Send Attribution:
  // 1. Undated legacy sends block later dated sends from claiming "1st Send".
  // 2. Same-day co-openers without feedOrder disambiguation share 1st Send credit (never broken alphabetically).
  // 3. Active-season 1st Sends require that the Challenge's true All-Time 1st Send occurred inside that calendar year.
  const athleteFirstSendsMap: Record<string, number> = {};
  const season26FirstSendsMap: Record<string, number> = {};

  Object.keys(allKnownRunsBySkill).forEach((normC) => {
    const allRunsForSkill = allKnownRunsBySkill[normC] || [];
    if (allRunsForSkill.length === 0) return;
    const hasUndated = allRunsForSkill.some(
      (r) => !Number.isFinite(parseCanonicalDayMs(r.date)),
    );
    if (hasUndated) return;

    const datedRuns = allRunsForSkill
      .map((r) => ({
        pKey: r.pKey || "",
        ts: parseCanonicalDayMs(r.date),
        feedOrder: typeof r.feedOrder === "number" ? r.feedOrder : null,
      }))
      .filter((x) => Boolean(x.pKey) && Number.isFinite(x.ts));

    if (datedRuns.length === 0) return;

    let earliestTs = Infinity;
    for (const r of datedRuns) {
      if (r.ts < earliestTs) earliestTs = r.ts;
    }
    const sameDay = datedRuns.filter((r) => r.ts === earliestTs);
    let openerKeys: string[];
    if (sameDay.every((r) => r.feedOrder !== null)) {
      let maxOrder = -Infinity;
      for (const r of sameDay) {
        if ((r.feedOrder as number) > maxOrder) {
          maxOrder = r.feedOrder as number;
        }
      }
      openerKeys = Array.from(
        new Set(
          sameDay
            .filter((r) => r.feedOrder === maxOrder)
            .map((r) => r.pKey),
        ),
      );
    } else {
      openerKeys = Array.from(new Set(sameDay.map((r) => r.pKey)));
    }

    const skillMeta = skillSetMap[normC];
    if (hasPublishedSkillCatalog && (!skillMeta || !(Number(skillMeta.points) > 0))) {
      return;
    }
    const isSkillAT = skillMeta ? Boolean(skillMeta.isAllTimeSkill) : true;
    const isSkillSeason = isSkillEligibleForSeason(skillMeta, activeSeasonYear);
    const earliestYear = new Date(earliestTs).getUTCFullYear();
    const openedInActiveSeason = earliestYear === activeSeasonYear;

    for (const openerKey of openerKeys) {
      if (isSkillAT) {
        athleteFirstSendsMap[openerKey] =
          (athleteFirstSendsMap[openerKey] || 0) + 1;
      }
      if (isSkillSeason && openedInActiveSeason) {
        season26FirstSendsMap[openerKey] =
          (season26FirstSendsMap[openerKey] || 0) + 1;
      }
    }
  });

  Object.keys(athleteMetadata).forEach((pKey) => {
    athleteMetadata[pKey].firstSends = athleteFirstSendsMap[pKey] || 0;
  });

  const compareRankedProfiles = (a: PlayerProfile, b: PlayerProfile): number => {
    if (Math.abs((b.rating || 0) - (a.rating || 0)) > 0.000001) {
      return (b.rating || 0) - (a.rating || 0);
    }
    if ((b.pts || 0) !== (a.pts || 0)) {
      return (b.pts || 0) - (a.pts || 0);
    }
    if ((b.sends || 0) !== (a.sends || 0)) {
      return (b.sends || 0) - (a.sends || 0);
    }
    return (
      parseCanonicalDayMs(a.latestRunDate) -
      parseCanonicalDayMs(b.latestRunDate)
    );
  };

  const countQualifiedChallenges = (perfs: PerfRecord[]): number =>
    hasPublishedSkillCatalog
      ? perfs.filter((p) => (p.skillPoints || 0) > 0).length
      : perfs.length;

  result.season26Rankings = Object.keys(athleteMetadata)
    .filter((k) => {
      const meta = athleteMetadata[k];
      const perfs = result.season26Performances[k] || [];
      return !isPlaceholderPlayer(meta.name) && perfs.length > 0;
    })
    .map((pKey) => {
      const meta = athleteMetadata[pKey];
      const perfs = result.season26Performances[pKey] || [];
      const rating = computePlayerRatingFromScores(
        perfs.map((p: { skillPoints?: number }) => p.skillPoints || 0),
      );
      const totalskillPoints = perfs.reduce(
        (sum: number, p: { skillPoints?: number }) => sum + (p.skillPoints || 0),
        0,
      );
      const latestRunDate = computeLatestRunDate(perfs);
      const uniqueChallenges = countQualifiedChallenges(perfs);
      return {
        ...meta,
        id: `season26-${pKey}`,
        rating,
        athletes: uniqueChallenges,
        challenges: uniqueChallenges,
        sends: Math.max(season26AthleteTotalSubmissions[pKey] || 0, perfs.length),
        firstSends: season26FirstSendsMap[pKey] || 0,
        ...(latestRunDate ? { latestRunDate } : {}),
        pts: totalskillPoints,
        sets: meta.sets || 0,
      };
    })
    .sort(compareRankedProfiles);

  result.allTimeRankings = Object.keys(athleteMetadata)
    .filter((k) => {
      const meta = athleteMetadata[k];
      const perfs = result.allTimePerformances[k] || [];
      return !isPlaceholderPlayer(meta.name) && perfs.length > 0;
    })
    .map((pKey) => {
      const meta = athleteMetadata[pKey];
      const perfs = result.allTimePerformances[pKey] || [];
      const rating = computePlayerRatingFromScores(
        perfs.map((p: { skillPoints?: number }) => p.skillPoints || 0),
      );
      const totalskillPoints = perfs.reduce(
        (sum: number, p: { skillPoints?: number }) => sum + (p.skillPoints || 0),
        0,
      );
      const latestRunDate = computeLatestRunDate(perfs);
      const uniqueChallenges = countQualifiedChallenges(perfs);
      return {
        ...meta,
        id: `at-${pKey}`,
        rating,
        athletes: uniqueChallenges,
        challenges: uniqueChallenges,
        sends: Math.max(allTimeAthleteTotalSubmissions[pKey] || 0, perfs.length),
        firstSends: athleteFirstSendsMap[pKey] || 0,
        ...(latestRunDate ? { latestRunDate } : {}),
        pts: totalskillPoints,
        sets: meta.sets || 0,
      };
    })
    .sort(compareRankedProfiles);

  result.submissionStatuses = submissionStatuses;
  return result;
};



async function fetchCsvAttempt(url: string, timeoutMs: number): Promise<{ ok: boolean; status: number; text: string }> {
  try {
    const init: RequestInit = {};
    if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
      init.signal = AbortSignal.timeout(timeoutMs);
    }
    const response = await fetch(url, init);
    if (!response.ok) {
      return { ok: false, status: response.status, text: "" };
    }
    const contentType = response.headers.get("content-type") || "";
    const text = await response.text();
    if (!text.trim() || isHtmlErrorPayload(contentType, text)) {
      return { ok: false, status: 502, text: "" };
    }
    return { ok: true, status: response.status, text };
  } catch {
    return { ok: false, status: 0, text: "" };
  }
}

export const fetchGoogleSheetCSV = async (
  sheetId: string,
  gid: string,
  options?: { timeoutMs?: number; retries?: number; skipProxy?: boolean },
): Promise<string> => {
  const timeoutMs = options?.timeoutMs ?? 12000;
  const retries = options?.retries ?? 1;
  const cacheBucket = Math.floor(Date.now() / 300000); // 5 mins cache bucket for gviz
  const directUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&gid=${gid}&cb=${cacheBucket}`;
  const proxyUrl = `/api/proxy-sheet?gid=${gid}&cb=${cacheBucket}`;

  const isStaticDeploy = (() => {
    try {
      return String(import.meta.env.VITE_STATIC_DEPLOY || "").toLowerCase() === "true";
    } catch {
      return false;
    }
  })();

  for (let attempt = 0; attempt <= retries; attempt++) {
    const direct = await fetchCsvAttempt(directUrl, timeoutMs);
    if (direct.ok) return direct.text;

    if (!options?.skipProxy && !isStaticDeploy && typeof window !== "undefined") {
      const proxied = await fetchCsvAttempt(proxyUrl, timeoutMs);
      if (proxied.ok) return proxied.text;
    }

    if (attempt < retries) {
      await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
    }
  }

  throw new Error(`Failed to fetch valid CSV for sheet gid=${gid}`);
};



export const validatePrerenderSnapshot = (
  raw: { rM?: string | null; rF?: string | null; rLive?: string | null; rSet?: string | null },
  computed: {
    data?: Array<{ isDivider?: boolean }>;
    masterSkillList?: unknown[];
    kpiStats?: { sends?: number; totalRuns?: number; totalSkills?: number; totalAthletes?: number } | null;
  },
  previous?: {
    data?: unknown[];
    masterSkillList?: unknown[];
    kpiStats?: { sends?: number; totalRuns?: number; totalSkills?: number; totalAthletes?: number } | null;
  } | null,
): FeedIntegrityResult => {
  for (const [label, csv] of [
    ["MENS", raw.rM],
    ["WOMENS", raw.rF],
    ["LIVE", raw.rLive],
    ["SETS", raw.rSet],
  ] as const) {
    const check = validateSheetCsvPayload(csv, label);
    if (!check.valid) {
      return { ok: false, reason: check.reason };
    }
  }

  const baseCheck = validateMinimumFeedIntegrity(raw, computed, previous);
  if (!baseCheck.ok) return baseCheck;

  const realPlayers = Array.isArray(computed.data)
    ? computed.data.filter((p) => p && !p.isDivider).length
    : 0;
  const challenges = Array.isArray(computed.masterSkillList)
    ? computed.masterSkillList.length
    : 0;
  const sends = Number(computed.kpiStats?.sends ?? computed.kpiStats?.totalRuns ?? 0);

  if (realPlayers < 10 || challenges < 25 || sends < 50) {
    return {
      ok: false,
      reason: `Prerender snapshot below minimum production floor (players=${realPlayers}, challenges=${challenges}, sends=${sends})`,
    };
  }

  return { ok: true };
};

