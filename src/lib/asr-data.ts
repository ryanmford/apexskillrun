import type {
  PlayerProfile,
  SkillData,
  SetterProfile,
  TeamProfile,
  PerfRecord,
  RawBestEntry,
  RunHistoryEntry,
  FeedItem,
  SkillRecordMap,
} from "../types.ts";
import {
  QUALIFICATION_CHALLENGES_REQUIRED,
  computePlayerRatingFromScores,
  normalizeName,
  fixCountryEntity,
  cleanNumeric,
  isPlaceholderPlayer,
  csvToObjects,
  CONFIG,
  getNormalizedNameList,
  parseSkillDifficulty,
  normalizeCountryKey,
  normalizeForSearch,
  resolveCountryEntities,
  sanitizeFeltLvl,
  parseCalendarDate,
  normalizeCalendarDateString,
} from "./asr-utils.ts";

export const parseSafeDate = (dStr: string | null | undefined): Date | null =>
  parseCalendarDate(dStr);

/**
 * Chronological comparator for Challenge sends.
 * `LIVE FEED` inserts new submissions at the top below the header row, so for
 * sends sharing the same calendar date (`aMs === bMs`), a larger `feedOrder`
 * (further down the sheet) occurred chronologically earlier in the session.
 */
export const compareChronologicalSends = (
  a: {
    date?: string | null;
    feedOrder?: number;
    name?: string;
    pKey?: string;
    isInterim?: boolean;
  },
  b: {
    date?: string | null;
    feedOrder?: number;
    name?: string;
    pKey?: string;
    isInterim?: boolean;
  },
): number => {
  if (a.isInterim && !b.isInterim) return -1;
  if (!a.isInterim && b.isInterim) return 1;
  const aMs = a.date ? (parseSafeDate(a.date)?.getTime() ?? Infinity) : Infinity;
  const bMs = b.date ? (parseSafeDate(b.date)?.getTime() ?? Infinity) : Infinity;
  if (aMs !== bMs) return aMs - bMs;
  const aOrder = typeof a.feedOrder === "number" ? a.feedOrder : -1;
  const bOrder = typeof b.feedOrder === "number" ? b.feedOrder : -1;
  if (aOrder !== bOrder) return bOrder - aOrder;
  const aLabel = String(a.name || a.pKey || "").toUpperCase();
  const bLabel = String(b.name || b.pKey || "").toUpperCase();
  return aLabel.localeCompare(bLabel);
};

const shouldSelectCanonicalSend = (
  existing: RawBestEntry | undefined,
  nextNum: number,
  nextDate: string | null,
  nextFeedOrder: number,
): boolean => {
  if (!existing) return true;
  const existMs = existing.date
    ? (parseSafeDate(existing.date)?.getTime() ?? Infinity)
    : Infinity;
  const nextMs = nextDate
    ? (parseSafeDate(nextDate)?.getTime() ?? Infinity)
    : Infinity;
  if (nextMs !== existMs) return nextMs < existMs;
  if (Number.isFinite(nextMs)) {
    return nextFeedOrder > (existing.feedOrder ?? -1);
  }
  return nextNum < existing.num || nextFeedOrder > (existing.feedOrder ?? -1);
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
  is2026: ["2026?"],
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

      const isOpenSkill = isOpenRaw === "YES" || isOpenRaw === "TRUE" || isOpenRaw.includes("OPEN");
      const is2026Skill = is2026Raw === "YES" || is2026Raw === "TRUE" || is2026Raw.includes("2026");
      const isAllTimeSkill = isAllTimeRaw === "YES" || isAllTimeRaw === "TRUE" || isAllTimeRaw.includes("ALL");

      // Gate unapproved / pending Setter submissions when division gate columns exist
      const hasDivisionCols =
        Array.isArray(vals.__headers) &&
        vals.__headers.some((h) => h.includes("all-time?") || h.includes("2026?"));
      if (hasDivisionCols && !isAllTimeSkill && !is2026Skill) {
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

      const teamNamesStr = pTeams.map((t) => t.name).join(" ");
      const countryTerms = resolveCountryEntities(vals.country, vals.flag)
        .map((c) => `${c.key} ${c.name}`)
        .join(" ");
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
        igHandle: (vals.ig || "").replace(/@/g, "").trim(),
        sets: cleanNumeric(vals.sets) || 0,
        leads: cleanNumeric(vals.leads) || 0,
        assists: cleanNumeric(vals.assists) || 0,
        contributionScore: cleanNumeric(vals.contribution) || 0,
        certLevel: (vals.cert || "").trim().toUpperCase() || "NONE",
        searchKey: normalizeForSearch(
          `${name} ${fixed.name} ${countryTerms} ${pLocation} ${pHomeGym} ${teamNamesStr}`
        ),
      };
    })
    .filter(Boolean);
};

export interface ProcessedLiveFeedResult {
  allTimePerformances: Record<string, PerfRecord[]>;
  openPerformances: Record<string, PerfRecord[]>;
  season26Performances: Record<string, PerfRecord[]>;
  allTimeRankings: PlayerProfile[];
  openRankings: PlayerProfile[];
  season26Rankings: PlayerProfile[];
  allTimeLeaderboards: { M: SkillRecordMap; F: SkillRecordMap };
  openLeaderboards: { M: SkillRecordMap; F: SkillRecordMap };
  season26Leaderboards: { M: SkillRecordMap; F: SkillRecordMap };
  athleteMetadata: Record<string, PlayerProfile>;
  athleteDisplayNameMap: Record<string, string>;
  skillMetadata: Record<string, SkillData>;
  atRawBest: Record<string, Record<string, RawBestEntry>>;
  opRawBest: Record<string, Record<string, RawBestEntry>>;
  s26RawBest: Record<string, Record<string, RawBestEntry>>;
  season26RawBest?: Record<string, Record<string, RawBestEntry>>;
  filmerCredits: Record<string, number>;
  recentFeed: FeedItem[];
  skillRunsHistory?: Record<string, RunHistoryEntry[]>;
  submissionStatuses?: Record<
    string,
    { status: "approved" | "pending" | "rejected"; note?: string; challenge?: string }
  >;
}

export const processLiveFeedData = (
  csv: string,
  athleteMetadata: Record<string, PlayerProfile> = {},
  skillSetMap: Record<string, SkillData> = {},
): ProcessedLiveFeedResult => {
  const result: ProcessedLiveFeedResult = {
    allTimePerformances: {},
    openPerformances: {},
    season26Performances: {},
    allTimeRankings: [],
    openRankings: [],
    season26Rankings: [],
    allTimeLeaderboards: { M: {}, F: {} },
    openLeaderboards: { M: {}, F: {} },
    season26Leaderboards: { M: {}, F: {} },
    athleteMetadata,
    athleteDisplayNameMap: {},
    skillMetadata: skillSetMap,
    atRawBest: {},
    opRawBest: {},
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
  const OPEN_START = new Date(CONFIG.DATES.OPEN_START);
  const OPEN_END = new Date(CONFIG.DATES.OPEN_END);
  const allTimeAthleteBestTimes: Record<string, Record<string, RawBestEntry>> = {};
  const allTimeAthleteLeaderboards: { M: SkillRecordMap; F: SkillRecordMap } = { M: {}, F: {} };
  const allTimeAthleteTotalSubmissions: Record<string, number> = {};
  const openAthleteBestTimes: Record<string, Record<string, RawBestEntry>> = {};
  const openAthleteLeaderboards: { M: SkillRecordMap; F: SkillRecordMap } = { M: {}, F: {} };
  const openAthleteTotalSubmissions: Record<string, number> = {};
  const season26AthleteBestTimes: Record<string, Record<string, RawBestEntry>> = {};
  const season26AthleteLeaderboards: { M: SkillRecordMap; F: SkillRecordMap } = { M: {}, F: {} };
  const season26AthleteTotalSubmissions: Record<string, number> = {};
  const athleteDisplayNameMap: Record<string, string> = {};
  const filmerCreditsCount: Record<string, number> = {};
  const skillRunsHistory: Record<string, RunHistoryEntry[]> = {};
  const openRunsHistory: Record<string, RunHistoryEntry[]> = {};
  const season26RunsHistory: Record<string, RunHistoryEntry[]> = {};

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
    const isUnpublishedChallenge =
      hasPublishedSkillCatalog &&
      Boolean(normSkillUpper) &&
      !skillSetMap[normSkillUpper] &&
      (isNewChallengeSubmission || isProvisionalSkillName);

    // Track private status by generated Send ID (SND-*/CHL-*) for submitter's local receipt
    if (/^(?:SND|CHL)-[A-Z0-9]{4,12}$/.test(rawSendId)) {
      const reviewNote = String(vals.reviewNote || "").trim().slice(0, 140);
      const challengeField =
        isNewChallengeSubmission && normSkillUpper && !isProvisionalSkillName
          ? { challenge: normSkillUpper }
          : {};
      if (numericValue !== null && !isUnpublishedChallenge) {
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

    // Never spawn an UNKNOWN / LVL 0 ghost challenge for a half-approved CHL-* or (PENDING) send
    if (!pName || !rawSkill || numericValue === null || isUnpublishedChallenge) return;

    const rawGenderValue = (vals.gender || "").toUpperCase().trim();
    const baseKey = normalizeName(pName);
    const pGender =
      athleteMetadata[baseKey]?.gender ||
      (rawGenderValue.startsWith("W") || rawGenderValue.startsWith("F")
        ? "F"
        : "M");

    let pKey = baseKey;
    if (isPlaceholderPlayer(pName))
      pKey = `${baseKey}-${pGender.toLowerCase()}`;

    const normC = rawSkill.toUpperCase();
    const isSkillOpen = skillSetMap[normC]?.isOpenSkill;
    const isSkill2026 = skillSetMap[normC] ? Boolean(skillSetMap[normC].is2026Skill) : true;

    const isPlaceholder = isPlaceholderPlayer(pName);

    const isoDate = vals.date
      ? parseSafeDate(vals.date)?.toISOString() || null
      : null;
    const proofUrl = vals.proof || (vals.__raw && vals.__raw[7]) || "";

    if (!isPlaceholder) {
      if (!skillRunsHistory[normC]) skillRunsHistory[normC] = [];
      const parsedFeltLvl = sanitizeFeltLvl(vals.feltLvl);
      skillRunsHistory[normC].push({
        pKey,
        name: pName,
        gender: pGender,
        challenge: rawSkill,
        num: numericValue,
        time: numericValue,
        videoUrl: proofUrl,
        date: isoDate,
        feedOrder,
        ...(parsedFeltLvl !== null ? { feltLvl: parsedFeltLvl } : {}),
      });

      if (!athleteDisplayNameMap[pKey]) athleteDisplayNameMap[pKey] = pName;

      allTimeAthleteTotalSubmissions[pKey] = (allTimeAthleteTotalSubmissions[pKey] || 0) + 1;

      const rawFilmer = (
        vals.filmer ||
        (vals.__raw && vals.__raw[8]) ||
        ""
      ).trim();
      if (rawFilmer) {
        const filmerKey = normalizeName(rawFilmer);
        filmerCreditsCount[filmerKey] = (filmerCreditsCount[filmerKey] || 0) + 1;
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
          name: pName,
          gender: pGender,
          region: feedGeo?.flag || "🏳️",
          location: "",
          homeGym: "",
          teamLocation: "",
          countryName: feedGeo?.name && feedGeo.name !== "Unknown" ? feedGeo.name : "",
          searchKey: normalizeForSearch(
            `${pName} ${feedGeo?.name && feedGeo.name !== "Unknown" ? feedGeo.name : ""}`,
          ),
        };
      } else {
        if (pName.length > (athleteMetadata[pKey].name || "").length) {
          athleteMetadata[pKey].name = pName;
          athleteDisplayNameMap[pKey] = pName;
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
        }
      }

      if (!allTimeAthleteBestTimes[pKey]) allTimeAthleteBestTimes[pKey] = {};
      const prevAtEntry = allTimeAthleteBestTimes[pKey][normC];
      if (shouldSelectCanonicalSend(prevAtEntry, numericValue, isoDate, feedOrder)) {
        allTimeAthleteBestTimes[pKey][normC] = {
          label: rawSkill,
          value: vals.result,
          num: numericValue,
          videoUrl: proofUrl || prevAtEntry?.videoUrl || "",
          date: isoDate,
          feedOrder,
        };
      }
    }
    if (!allTimeAthleteLeaderboards[pGender][normC])
      allTimeAthleteLeaderboards[pGender][normC] = {};
    if (
      !allTimeAthleteLeaderboards[pGender][normC][pKey] ||
      numericValue < allTimeAthleteLeaderboards[pGender][normC][pKey]
    ) {
      allTimeAthleteLeaderboards[pGender][normC][pKey] = numericValue;
    }
    const runDate = vals.date ? parseSafeDate(vals.date) : null;
    const isASROpenTag = (vals.tag || "").toUpperCase().includes("OPEN");
    const isInOpenWindow =
      runDate &&
      !isNaN(runDate.getTime()) &&
      runDate >= OPEN_START &&
      runDate <= OPEN_END;

    if ((isASROpenTag || isInOpenWindow) && isSkillOpen) {
      if (!isPlaceholder) {
        if (!openRunsHistory[normC]) openRunsHistory[normC] = [];
        openRunsHistory[normC].push({
          pKey,
          date: isoDate,
          feedOrder,
        });
        if (!openAthleteBestTimes[pKey]) openAthleteBestTimes[pKey] = {};
        const prevOpenEntry = openAthleteBestTimes[pKey][normC];
        if (shouldSelectCanonicalSend(prevOpenEntry, numericValue, isoDate, feedOrder)) {
          openAthleteBestTimes[pKey][normC] = {
            label: rawSkill,
            value: vals.result,
            num: numericValue,
            videoUrl: proofUrl || prevOpenEntry?.videoUrl || "",
            date: isoDate,
            feedOrder,
          };
        }
        openAthleteTotalSubmissions[pKey] =
          (openAthleteTotalSubmissions[pKey] || 0) + 1;
      }
      if (!openAthleteLeaderboards[pGender][normC])
        openAthleteLeaderboards[pGender][normC] = {};
      if (
        !openAthleteLeaderboards[pGender][normC][pKey] ||
        numericValue < openAthleteLeaderboards[pGender][normC][pKey]
      ) {
        openAthleteLeaderboards[pGender][normC][pKey] = numericValue;
      }
    }
    const tagString = (vals.tag || "").toUpperCase();
    let is2026 = false;
    if (tagString.includes("2026")) {
        is2026 = true;
    } else if (vals.date) {
        const dateStr = String(vals.date).trim();
        if (dateStr.includes("2026") || /\/(?:20)?26(?:\s|$)/.test(dateStr) || dateStr.endsWith("/26")) {
            is2026 = true;
        } else {
            const d = parseSafeDate(dateStr);
            if (d && d.getFullYear() === 2026) is2026 = true;
        }
    }

    if (is2026 && isSkill2026) {
      if (!isPlaceholder) {
        if (!season26RunsHistory[normC]) season26RunsHistory[normC] = [];
        season26RunsHistory[normC].push({
          pKey,
          date: isoDate,
          feedOrder,
        });
        if (!season26AthleteBestTimes[pKey]) season26AthleteBestTimes[pKey] = {};
        const prevS26Entry = season26AthleteBestTimes[pKey][normC];
        if (shouldSelectCanonicalSend(prevS26Entry, numericValue, isoDate, feedOrder)) {
          season26AthleteBestTimes[pKey][normC] = {
            label: rawSkill,
            value: vals.result,
            num: numericValue,
            videoUrl: proofUrl || prevS26Entry?.videoUrl || "",
            date: isoDate,
            feedOrder,
          };
        }
        season26AthleteTotalSubmissions[pKey] = (season26AthleteTotalSubmissions[pKey] || 0) + 1;
      }
      if (!season26AthleteLeaderboards[pGender][normC])
        season26AthleteLeaderboards[pGender][normC] = {};
      if (
        !season26AthleteLeaderboards[pGender][normC][pKey] ||
        numericValue < season26AthleteLeaderboards[pGender][normC][pKey]
      ) {
        season26AthleteLeaderboards[pGender][normC][pKey] = numericValue;
      }
    }
  });

  const buildPerfs = (
    source: Record<string, Record<string, RawBestEntry>>,
    mode: "all-time" | "open" | "2026" = "all-time",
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
            const contextBoard = mode === "2026"
              ? (season26AthleteLeaderboards[pGender] || {})[normL] || {}
              : mode === "open"
              ? (openAthleteLeaderboards[pGender] || {})[normL] || {}
              : allTimeBoard;
            const resolveEntryMeta = (athleteKey: string) => {
              const entry =
                source[athleteKey]?.[normL] ||
                allTimeAthleteBestTimes[athleteKey]?.[normL];
              return {
                pKey: athleteKey,
                name: athleteMetadata[athleteKey]?.name || athleteKey,
                isInterim: isPlaceholderPlayer(athleteKey),
                date: entry?.date ?? null,
                feedOrder: entry?.feedOrder,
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
            videoUrl: data.videoUrl,
            date: data.date,
            feedOrder: data.feedOrder,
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
    result.openPerformances = buildPerfs(openAthleteBestTimes, "open");
  result.allTimeLeaderboards = allTimeAthleteLeaderboards;
  result.openLeaderboards = openAthleteLeaderboards;
  result.season26Leaderboards = season26AthleteLeaderboards;
  result.season26RawBest = season26AthleteBestTimes;
      result.athleteDisplayNameMap = athleteDisplayNameMap;
  result.skillRunsHistory = skillRunsHistory;
  result.skillMetadata = skillSetMap;
  result.atRawBest = allTimeAthleteBestTimes;
  result.opRawBest = openAthleteBestTimes;
  result.filmerCredits = filmerCreditsCount;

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
      const rawSendId = String(send.sendId || "").trim().toUpperCase();
      const isUnpublishedChallenge =
        hasPublishedSkillCatalog &&
        !skillSetMap[normSkillUpper] &&
        (rawSendId.startsWith("CHL-") || /\(PENDING\)$/i.test(normSkillUpper));
      if (isUnpublishedChallenge) return false;
      return cleanNumeric(send.result as string | number) !== null;
    })
    .sort((a: Record<string, unknown>, b: Record<string, unknown>) => {
      const dateA = a.date ? parseSafeDate(a.date as string)?.getTime() || 0 : 0;
      const dateB = b.date ? parseSafeDate(b.date as string)?.getTime() || 0 : 0;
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
    const perfMatch = (result.allTimePerformances[pKey] || []).find(
      (p) => String(p.label || "").toUpperCase() === normC,
    );
    const runRank = perfMatch?.rank || 1;
    const rawProof = send.proof || ((send.__raw as string[] | undefined)?.[7]) || "";

    return {
      id: `feed-${i}`,
      name: pName,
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

  const buildFirstSendsMap = (historyMap: Record<string, RunHistoryEntry[]>) => {
    const map: Record<string, number> = {};
    Object.keys(historyMap).forEach((normC) => {
      const allRunsForSkill = historyMap[normC] || [];
      if (allRunsForSkill.length === 0) return;
      // If a challenge has undated legacy sends, do not let a later dated send steal "First Send"
      const hasUndated = allRunsForSkill.some((r) => !parseSafeDate(r.date));
      if (hasUndated) return;
      const runs = allRunsForSkill.filter((r) => parseSafeDate(r.date) && r.pKey);
      if (runs.length > 0) {
        runs.sort(compareChronologicalSends);
        const openerKey = runs[0]?.pKey;
        if (openerKey) {
          map[openerKey] = (map[openerKey] || 0) + 1;
        }
      }
    });
    return map;
  };

  const athleteFirstSendsMap = buildFirstSendsMap(skillRunsHistory);
  const season26FirstSendsMap = buildFirstSendsMap(season26RunsHistory);
  const openFirstSendsMap = buildFirstSendsMap(openRunsHistory);

  Object.keys(athleteMetadata).forEach((pKey) => {
    athleteMetadata[pKey].firstSends = athleteFirstSendsMap[pKey] || 0;
  });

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
      const totalskillPoints = perfs.reduce((sum: number, p: { skillPoints?: number }) => sum + (p.skillPoints || 0), 0);
      const latestRunDate = perfs.reduce((latest: Date, p: { date?: string | null }) => {
        if (!p.date) return latest;
        const runDate = parseSafeDate(p.date);
        if (!runDate) return latest;
        return runDate > latest ? runDate : latest;
      }, new Date(0));
      return {
        ...meta,
        id: `season26-${pKey}`,
        rating,
        athletes: perfs.length,
        challenges: perfs.length,
        sends: Math.max(season26AthleteTotalSubmissions[pKey] || 0, perfs.length),
        firstSends: season26FirstSendsMap[pKey] || 0,
        latestRunDate,
        pts: totalskillPoints,
        sets: meta.sets || 0,
      };
    })
    .sort((a: PlayerProfile, b: PlayerProfile) => {
      if (Math.abs((b.rating || 0) - (a.rating || 0)) > 0.000001) {
        return (b.rating || 0) - (a.rating || 0);
      }
      if ((b.pts || 0) !== (a.pts || 0)) {
        return (b.pts || 0) - (a.pts || 0);
      }
      if ((b.sends || 0) !== (a.sends || 0)) {
        return (b.sends || 0) - (a.sends || 0);
      }
      return (a.latestRunDate?.getTime() || Infinity) - (b.latestRunDate?.getTime() || Infinity);
    });


  result.openRankings = Object.keys(athleteMetadata)
    .filter((k) => {
      const meta = athleteMetadata[k];
      const perfs = result.openPerformances[k] || [];
      return !isPlaceholderPlayer(meta.name) && perfs.length > 0;
    })
    .map((pKey) => {
      const meta = athleteMetadata[pKey];
      const perfs = result.openPerformances[pKey] || [];
      const rating = computePlayerRatingFromScores(
        perfs.map((p: { skillPoints?: number }) => p.skillPoints || 0),
      );
      const totalskillPoints = perfs.reduce((sum: number, p: { skillPoints?: number }) => sum + (p.skillPoints || 0), 0);
      const latestRunDate = perfs.reduce((latest: Date, p: { date?: string | null }) => {
        if (!p.date) return latest;
        const runDate = parseSafeDate(p.date);
        if (!runDate) return latest;
        return runDate > latest ? runDate : latest;
      }, new Date(0));
      return {
        ...meta,
        id: `open-${pKey}`,
        rating,
        athletes: perfs.length,
        challenges: perfs.length,
        sends: Math.max(openAthleteTotalSubmissions[pKey] || 0, perfs.length),
        firstSends: openFirstSendsMap[pKey] || 0,
        latestRunDate,
        pts: totalskillPoints,
        sets: meta.sets || 0,
      };
    })
    .sort((a: PlayerProfile, b: PlayerProfile) => {
      if (Math.abs((b.rating || 0) - (a.rating || 0)) > 0.000001) {
        return (b.rating || 0) - (a.rating || 0);
      }
      if ((b.pts || 0) !== (a.pts || 0)) {
        return (b.pts || 0) - (a.pts || 0);
      }
      if ((b.sends || 0) !== (a.sends || 0)) {
        return (b.sends || 0) - (a.sends || 0);
      }
      return (a.latestRunDate?.getTime() || Infinity) - (b.latestRunDate?.getTime() || Infinity);
    });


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
      const totalskillPoints = perfs.reduce((sum: number, p: { skillPoints?: number }) => sum + (p.skillPoints || 0), 0);
      const latestRunDate = perfs.reduce((latest: Date, p: { date?: string | null }) => {
        if (!p.date) return latest;
        const runDate = parseSafeDate(p.date);
        if (!runDate) return latest;
        return runDate > latest ? runDate : latest;
      }, new Date(0));
      return {
        ...meta,
        id: `at-${pKey}`,
        rating,
        athletes: perfs.length,
        challenges: perfs.length,
        sends: Math.max(allTimeAthleteTotalSubmissions[pKey] || 0, perfs.length),
        firstSends: athleteFirstSendsMap[pKey] || 0,
        latestRunDate,
        pts: totalskillPoints,
        // Using their sets from metadata (which came from CSV columns)
        sets: meta.sets || 0,
      };
    })
    .sort((a: PlayerProfile, b: PlayerProfile) => {
      if (Math.abs((b.rating || 0) - (a.rating || 0)) > 0.000001) {
        return (b.rating || 0) - (a.rating || 0);
      }
      if ((b.pts || 0) !== (a.pts || 0)) {
        return (b.pts || 0) - (a.pts || 0);
      }
      if ((b.sends || 0) !== (a.sends || 0)) {
        return (b.sends || 0) - (a.sends || 0);
      }
      return (a.latestRunDate?.getTime() || Infinity) - (b.latestRunDate?.getTime() || Infinity);
    });

  result.submissionStatuses = submissionStatuses;
  return result;
};

export const calculateWofStats = (
  data: PlayerProfile[],
  atPerfs: Record<string, { city?: string; country?: string; label?: string; [key: string]: unknown }[]>,
  lbAT: { M: Record<string, unknown>; F: Record<string, unknown> },
  atMet: Record<string, PlayerProfile>,
  settersWithImpact: SetterProfile[],
  cMet?: Record<string, SkillData>,
) => {
  try {
    if (!data || !data.length) return null;
    const qualifiedAthletes = data
      .filter(
        (p) =>
          !isPlaceholderPlayer(p.name) &&
          (p.challenges || 0) >= QUALIFICATION_CHALLENGES_REQUIRED,
      )
      .map((p) => {
        const performances = atPerfs[p.pKey] || [];
        const uniqueCities = new Set<string>();
        const uniqueCountries = new Set<string>();
        performances.forEach((run: Record<string, unknown>) => {
          const skillKey = String(run.label || run.name || run.challenge || "").toUpperCase();
          const skillMeta = ((cMet && skillKey && cMet[skillKey]) || {}) as Record<string, unknown>;
          const city = String(run.city || skillMeta.city || "").trim().toUpperCase();
          const country = normalizeCountryKey(
            String(run.country || skillMeta.country || ""),
          );
          if (city && city !== "UNKNOWN" && city !== "N/A" && city !== "NONE") {
            uniqueCities.add(city);
          }
          if (country) {
            uniqueCountries.add(country);
          }
        });

        return {
          ...p,
          cities: uniqueCities.size || p.cities || 0,
          countries: uniqueCountries.size || p.countries || 0,
        };
      });
    return {
      topStats: {
        rating: [...qualifiedAthletes]
          .filter((a) => (a.rating || 0) > 0)
          .sort((a, b) => {
            if (Math.abs((b.rating || 0) - (a.rating || 0)) > 0.000001) {
              return (b.rating || 0) - (a.rating || 0);
            }
            if ((b.pts || 0) !== (a.pts || 0)) {
              return (b.pts || 0) - (a.pts || 0);
            }
            if ((b.sends || 0) !== (a.sends || 0)) {
              return (b.sends || 0) - (a.sends || 0);
            }
            return (a.latestRunDate?.getTime() || Infinity) - (b.latestRunDate?.getTime() || Infinity);
          })
          .slice(0, 20),
        pts: [...qualifiedAthletes]
          .filter((a) => (a.pts || 0) > 0)
          .sort((a, b) => (b.pts || 0) - (a.pts || 0) || b.sends - a.sends)
          .slice(0, 20),
        sends: [...qualifiedAthletes]
          .filter((a) => (a.sends || 0) > 0)
          .sort((a, b) => b.sends - a.sends)
          .slice(0, 20),
        firstSends: [...qualifiedAthletes]
          .filter((a) => (a.firstSends || 0) > 0)
          .sort((a, b) => (b.firstSends || 0) - (a.firstSends || 0) || b.sends - a.sends)
          .slice(0, 20),
        cities: [...qualifiedAthletes]
          .filter((a) => (a.cities || 0) > 0)
          .sort((a, b) => (b.cities || 0) - (a.cities || 0) || (b.challenges || 0) - (a.challenges || 0) || b.sends - a.sends)
          .slice(0, 20),
        countries: [...qualifiedAthletes]
          .filter((a) => (a.countries || 0) > 0)
          .sort((a, b) => (b.countries || 0) - (a.countries || 0) || (b.challenges || 0) - (a.challenges || 0) || b.sends - a.sends)
          .slice(0, 20),
        impact: [...(settersWithImpact || [])]
          .filter((a) => (a.impact || 0) > 0)
          .sort((a, b) => b.impact - a.impact)
          .slice(0, 20),
        sets: [...(settersWithImpact || [])]
          .filter((a) => (a.sets || 0) > 0)
          .sort((a, b) => b.sets - a.sets)
          .slice(0, 20),
        contributionScore: [...qualifiedAthletes]
          .filter((a) => (a.contributionScore || 0) > 0)
          .sort((a, b) => (b.contributionScore || 0) - (a.contributionScore || 0))
          .slice(0, 20),
      },
    };
  } catch (e) {
    console.error("HOF stats calculation failed", e);
    return null;
  }
};

const isHtmlErrorPayload = (contentType: string, text: string): boolean => {
  const ct = (contentType || "").toLowerCase();
  const head = text.trimStart().slice(0, 48).toLowerCase();
  return (
    ct.includes("text/html") ||
    head.startsWith("<!doctype") ||
    head.startsWith("<html")
  );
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

export interface SheetCsvValidationResult {
  valid: boolean;
  reason?: string;
}

export const validateSheetCsvPayload = (
  csvText: string | null | undefined,
  label = "Sheet",
): SheetCsvValidationResult => {
  const text = String(csvText || "");
  const trimmed = text.trim();
  if (!trimmed) {
    return { valid: false, reason: `${label} CSV payload is empty` };
  }
  if (isHtmlErrorPayload("", trimmed)) {
    return {
      valid: false,
      reason: `${label} returned an HTML/CAPTCHA interstitial instead of CSV`,
    };
  }
  const nonEmptyLines = trimmed
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0);
  if (nonEmptyLines.length < 2) {
    return {
      valid: false,
      reason: `${label} CSV has fewer than 2 non-empty rows (${nonEmptyLines.length})`,
    };
  }
  return { valid: true };
};

export interface FeedIntegrityResult {
  ok: boolean;
  reason?: string;
}

export const validateMinimumFeedIntegrity = (
  raw: { rM?: string | null; rF?: string | null; rLive?: string | null; rSet?: string | null },
  computed: {
    data?: unknown[];
    masterSkillList?: unknown[];
    kpiStats?: { sends?: number; totalRuns?: number; totalSkills?: number; totalAthletes?: number } | null;
  },
  previous?: {
    data?: unknown[];
    masterSkillList?: unknown[];
    kpiStats?: { sends?: number; totalRuns?: number; totalSkills?: number; totalAthletes?: number } | null;
  } | null,
): FeedIntegrityResult => {
  const liveText = String(raw.rLive || "");
  const setText = String(raw.rSet || "");
  if (!liveText.trim() && !setText.trim()) {
    return { ok: false, reason: "Core LIVE and SETS feeds are both empty" };
  }
  if (isHtmlErrorPayload("", liveText) || isHtmlErrorPayload("", setText)) {
    return { ok: false, reason: "Upstream returned an HTML error page instead of CSV" };
  }

  const nextPlayers = Array.isArray(computed.data) ? computed.data.length : 0;
  const nextSkills = Array.isArray(computed.masterSkillList) ? computed.masterSkillList.length : 0;
  const nextRuns = Number(computed.kpiStats?.sends ?? computed.kpiStats?.totalRuns ?? 0);

  if (nextPlayers === 0 && nextSkills === 0) {
    return { ok: false, reason: "Computed state produced 0 players and 0 challenges" };
  }

  if (previous) {
    const prevPlayers = Array.isArray(previous.data) ? previous.data.length : 0;
    const prevSkills = Array.isArray(previous.masterSkillList) ? previous.masterSkillList.length : 0;
    const prevRuns = Number(previous.kpiStats?.sends ?? previous.kpiStats?.totalRuns ?? 0);

    if (prevPlayers >= 10 && nextPlayers < Math.floor(prevPlayers * 0.5)) {
      return { ok: false, reason: `Player count dropped sharply (${prevPlayers} -> ${nextPlayers})` };
    }
    if (prevSkills >= 20 && nextSkills < Math.floor(prevSkills * 0.5)) {
      return { ok: false, reason: `Challenge count dropped sharply (${prevSkills} -> ${nextSkills})` };
    }
    if (prevRuns >= 50 && nextRuns < Math.floor(prevRuns * 0.5)) {
      return { ok: false, reason: `Send count dropped sharply (${prevRuns} -> ${nextRuns})` };
    }
  }

  return { ok: true };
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

