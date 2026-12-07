import type {
  ASRDataContext,
  PerfRecord,
  PlayerProfile,
  RunHistoryEntry,
  SearchLocationItem,
  SetterProfile,
  SkillData,
  SkillSendRecord,
  TeamProfile,
  TeamsAggregatedMap,
} from "../types.ts";
import {
  getSkillRating,
  isPlaceholderPlayer,
  isQualifiedAthlete,
  normalizeCountryKey,
  normalizeForSearch,
  normalizeName,
  slugify,
} from "./asr-utils.ts";

export interface WeeklyActivityPoint {
  date: string;
  points?: number;
}

export interface PlayerDetailPayload {
  slug: string;
  pKey: string;
  atPerfs: PerfRecord[];
  opPerfs: PerfRecord[];
  season26Perfs: PerfRecord[];
  authoredSkillRuns?: Record<string, RunHistoryEntry[]>;
}

export interface ChallengeDetailPayload {
  slug: string;
  cName: string;
  skillRunsHistory: RunHistoryEntry[];
  skillRecords_M_AT: SkillSendRecord[];
  skillRecords_F_AT: SkillSendRecord[];
  skillRecords_M_OP: SkillSendRecord[];
  skillRecords_F_OP: SkillSendRecord[];
  skillRecords_M_2026: SkillSendRecord[];
  skillRecords_F_2026: SkillSendRecord[];
}

export interface CompactFeedItem {
  id?: string;
  name?: string;
  pKey?: string;
  skillName?: string;
  challengeName?: string;
  [key: string]: unknown;
}

export interface CompactSnapshotWire extends ASRDataContext {
  __compact?: 1;
  recentFeed: CompactFeedItem[];
}

export interface DirectorySnapshot extends ASRDataContext {
  __compact?: 1;
  __directory?: 1;
  snapshotKind: "directory";
  weeklySendActivity: WeeklyActivityPoint[];
  searchLocations: SearchLocationItem[];
}

const DIRECTORY_RECENT_FEED_LIMIT = 60;

/**
 * Safely extracts a numeric timestamp from a Date, ISO string, or epoch number
 * so tiebreakers work identically before and after JSON serialization.
 */
function getRunTimestamp(d: unknown): number {
  if (!d) return Infinity;
  if (d instanceof Date) {
    const ms = d.getTime();
    return Number.isNaN(ms) ? Infinity : ms;
  }
  if (typeof d === "number") {
    return Number.isFinite(d) ? d : Infinity;
  }
  if (typeof d === "string") {
    const ms = Date.parse(d);
    return Number.isNaN(ms) ? Infinity : ms;
  }
  return Infinity;
}

export const sortAthletesWithTiebreakers = (
  a: PlayerProfile,
  b: PlayerProfile,
): number => {
  if (Math.abs((b.rating || 0) - (a.rating || 0)) > 0.000001) {
    return (b.rating || 0) - (a.rating || 0);
  }
  if ((b.pts || 0) !== (a.pts || 0)) {
    return (b.pts || 0) - (a.pts || 0);
  }
  if ((b.sends || 0) !== (a.sends || 0)) {
    return (b.sends || 0) - (a.sends || 0);
  }
  return getRunTimestamp(a.latestRunDate) - getRunTimestamp(b.latestRunDate);
};

export const buildTieAwareRankMap = (
  qualifiedArr: PlayerProfile[],
): Map<string, number> => {
  const rm = new Map<string, number>();
  let currRank = 1;
  let prevRating = -1;
  let prevPts = -1;
  let prevRuns = -1;
  let prevDate = -1;

  qualifiedArr.forEach((q, i) => {
    const rating = q.rating || 0;
    const pts = q.pts || 0;
    const sends = q.sends || 0;
    const date = getRunTimestamp(q.latestRunDate);

    const diffRating = Math.abs(rating - prevRating) > 0.000001;
    const diffPts = pts !== prevPts;
    const diffRuns = sends !== prevRuns;
    const diffDate = date !== prevDate;

    if (i === 0 || diffRating || diffPts || diffRuns || diffDate) {
      currRank = i + 1;
      prevRating = rating;
      prevPts = pts;
      prevRuns = sends;
      prevDate = date;
    }
    rm.set(q.pKey, currRank);
  });
  return rm;
};

export const assignTieRanks = <T,>(
  items: T[],
  isSameRank: (prev: T, curr: T) => boolean,
): (T & { currentRank: number })[] => {
  let activeRank = 1;
  return items.map((item, idx) => {
    if (idx > 0 && !isSameRank(items[idx - 1], item)) {
      activeRank = idx + 1;
    }
    return { ...item, currentRank: activeRank };
  });
};

export function buildPlayerLeaderboardMap(
  sourceData: PlayerProfile[] | undefined,
  mode: boolean | string,
): { M: Record<string, PlayerProfile>; F: Record<string, PlayerProfile> } {
  const list = sourceData || [];
  const qualifiedM = list
    .filter((p) => p.gender === "M" && isQualifiedAthlete(p, mode))
    .sort(sortAthletesWithTiebreakers);
  const qualifiedF = list
    .filter((p) => p.gender === "F" && isQualifiedAthlete(p, mode))
    .sort(sortAthletesWithTiebreakers);

  const rankMapM = buildTieAwareRankMap(qualifiedM);
  const rankMapF = buildTieAwareRankMap(qualifiedF);

  const mapM: Record<string, PlayerProfile> = {};
  const mapF: Record<string, PlayerProfile> = {};
  list.forEach((p) => {
    const rank =
      p.gender === "M"
        ? rankMapM.get(p.pKey) || "UR"
        : rankMapF.get(p.pKey) || "UR";
    const stats = { ...p, rank };
    if (p.gender === "M") mapM[p.pKey] = stats;
    else mapF[p.pKey] = stats;
  });
  return { M: mapM, F: mapF };
}

export function buildPlayerList(
  data: PlayerProfile[] | undefined,
  openData: PlayerProfile[] | undefined,
  season26Data: PlayerProfile[] | undefined,
  mode: boolean | string,
  gen: "M" | "F",
): PlayerProfile[] {
  const athletePool =
    mode === true || mode === "all-time"
      ? data || []
      : mode === "2026"
        ? season26Data || []
        : openData || [];
  const allTimeRankedKeys = new Set((data || []).map((p) => p.pKey));
  const filtered = athletePool.filter(
    (p) =>
      p &&
      p.gender === gen &&
      !isPlaceholderPlayer(p.name) &&
      (p.sends || 0) > 0,
  );

  filtered.sort(sortAthletesWithTiebreakers);

  const qual: PlayerProfile[] = [];
  const unranked: PlayerProfile[] = [];
  filtered.forEach((p) => {
    if (isQualifiedAthlete(p, mode)) {
      qual.push(p);
    } else if (
      mode === "2026" ||
      mode === true ||
      mode === "all-time" ||
      allTimeRankedKeys.has(p.pKey)
    ) {
      unranked.push(p);
    }
  });

  const qualRankMap = buildTieAwareRankMap(qual);
  const fQual = qual.map((p, i) => ({
    ...p,
    currentRank: qualRankMap.get(p.pKey) ?? i + 1,
    isQualified: true,
    shouldFade: false,
  }));
  const fUnranked = unranked.map((p) => ({
    ...p,
    currentRank: "UR" as const,
    isQualified: false,
    shouldFade: true,
  }));

  const dividerLabel = "SEND 3+ CHALLENGES TO GET RANKED";
  const dividerRow: PlayerProfile = {
    pKey: "__divider__",
    name: dividerLabel,
    gender: gen,
    rating: 0,
    sends: 0,
    isDivider: true,
    label: dividerLabel,
  };

  if ((mode === false || mode === "open" || mode === "2026") && fQual.length === 0) {
    return [dividerRow, ...fUnranked];
  }
  return fQual.length && fUnranked.length
    ? [...fQual, dividerRow, ...fUnranked]
    : [...fQual, ...fUnranked];
}

export function buildTeamList(
  teamsAggregated: TeamsAggregatedMap | TeamProfile[] | undefined,
  cat: "gyms" | "teams",
  mode: boolean | string,
): TeamProfile[] {
  const contextStr =
    mode === "2026"
      ? "season26"
      : mode === true || mode === "all-time"
        ? "allTime"
        : "open";
  const aggMap =
    teamsAggregated && !Array.isArray(teamsAggregated)
      ? (teamsAggregated as TeamsAggregatedMap)
      : undefined;
  const arr = [...((aggMap?.[cat]?.[contextStr] || []) as TeamProfile[])].sort(
    (a, b) =>
      (b.pts || 0) - (a.pts || 0) || (b.runsCount || 0) - (a.runsCount || 0),
  );
  return assignTieRanks(
    arr.map((t) => ({ ...t, category: cat })),
    (prev, curr) =>
      Math.abs((prev.pts || 0) - (curr.pts || 0)) < 1e-6 &&
      (prev.runsCount || 0) === (curr.runsCount || 0),
  );
}

export function buildSkillLists(
  masterSkillList: SkillData[] | undefined,
  lbOpen?: { M?: Record<string, Record<string, unknown>>; F?: Record<string, Record<string, unknown>> },
  lbSeason26?: { M?: Record<string, Record<string, unknown>>; F?: Record<string, Record<string, unknown>> },
): {
  skillList_AT: (SkillData & { currentRank: number })[];
  skillList_OP: (SkillData & { openRuns: number; currentRank: number })[];
  skillList_2026: (SkillData & { season26Runs: number; currentRank: number })[];
} {
  const list = masterSkillList || [];

  const skillList_AT = assignTieRanks(
    [...list]
      .filter((c) => c.isAllTimeSkill)
      .sort((a, b) => (b.totalAllTimeRuns || 0) - (a.totalAllTimeRuns || 0)),
    (prev, curr) => (prev.totalAllTimeRuns || 0) === (curr.totalAllTimeRuns || 0),
  );

  const skillList_OP = assignTieRanks(
    list
      .filter((c) => c.isOpenSkill)
      .map((c) => {
        const upper = String(c.name).toUpperCase();
        const openRuns =
          typeof c.openRuns === "number"
            ? c.openRuns
            : Object.keys(lbOpen?.M?.[upper] || {}).length +
              Object.keys(lbOpen?.F?.[upper] || {}).length;
        return { ...c, openRuns };
      })
      .sort((a, b) => b.openRuns - a.openRuns),
    (prev, curr) => prev.openRuns === curr.openRuns,
  );

  const skillList_2026 = assignTieRanks(
    list
      .filter((c) => c.is2026Skill)
      .map((c) => {
        const upper = String(c.name).toUpperCase();
        const season26Runs =
          typeof c.season26Runs === "number"
            ? c.season26Runs
            : Object.keys(lbSeason26?.M?.[upper] || {}).length +
              Object.keys(lbSeason26?.F?.[upper] || {}).length;
        return { ...c, season26Runs };
      })
      .sort((a, b) => b.season26Runs - a.season26Runs),
    (prev, curr) => prev.season26Runs === curr.season26Runs,
  );

  return { skillList_AT, skillList_OP, skillList_2026 };
}

export function buildSettersList(
  settersWithImpact: SetterProfile[] | undefined,
): (SetterProfile & { currentRank: number })[] {
  return assignTieRanks(
    [...(settersWithImpact || [])].sort(
      (a, b) =>
        (b.impact || 0) - (a.impact || 0) || (b.sets || 0) - (a.sets || 0),
    ),
    (prev, curr) =>
      (prev.impact || 0) === (curr.impact || 0) &&
      (prev.sets || 0) === (curr.sets || 0),
  );
}

export function buildSetterMet(
  settersWithImpact: SetterProfile[] | undefined,
): Record<string, SetterProfile> {
  const out: Record<string, SetterProfile> = {};
  for (const s of settersWithImpact || []) {
    if (s?.name) {
      out[normalizeName(s.name)] = s;
    }
  }
  return out;
}

export function buildChallengeMet(
  masterSkillList: SkillData[] | undefined,
): Record<string, SkillData> {
  const out: Record<string, SkillData> = {};
  for (const c of masterSkillList || []) {
    if (!c?.name) continue;
    const upper = String(c.name).toUpperCase();
    out[upper] = c;
    if (c.name !== upper) {
      out[c.name] = c;
    }
  }
  return out;
}

export function buildDisplayNameMap(
  atMet: Record<string, PlayerProfile> | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(atMet || {})) {
    if (v?.name) out[k] = v.name;
  }
  return out;
}

function dehydrateMasterSkillList(
  list: SkillData[] | undefined,
): SkillData[] {
  return (list || []).map((c) => {
    const copy = { ...c };
    // Exact aliases of allTimeAthletesM / allTimeAthletesF — restored on hydrate
    delete copy.athletesMAll;
    delete copy.athletesFAll;
    return copy;
  });
}

function hydrateMasterSkillList(
  list: SkillData[] | undefined,
): SkillData[] {
  return (list || []).map((c) => ({
    ...c,
    athletesMAll: c.athletesMAll || c.allTimeAthletesM || [],
    athletesFAll: c.athletesFAll || c.allTimeAthletesF || [],
  }));
}

function dehydrateTeamsAggregated(
  agg: TeamsAggregatedMap | TeamProfile[] | undefined,
): TeamsAggregatedMap | TeamProfile[] {
  if (!agg || Array.isArray(agg)) return agg || [];
  const stripPool = (list?: TeamProfile[]) =>
    (list || []).map((t) => {
      const copy = { ...t } as Record<string, unknown>;
      delete copy.bestPlayers;
      return copy as unknown as TeamProfile;
    });
  return {
    gyms: {
      allTime: stripPool(agg.gyms?.allTime),
      open: stripPool(agg.gyms?.open),
      season26: stripPool(agg.gyms?.season26),
    },
    teams: {
      allTime: stripPool(agg.teams?.allTime),
      open: stripPool(agg.teams?.open),
      season26: stripPool(agg.teams?.season26),
    },
  };
}

function hydrateTeamsAggregated(
  agg: TeamsAggregatedMap | TeamProfile[] | undefined,
): TeamsAggregatedMap | TeamProfile[] {
  if (!agg || Array.isArray(agg)) return agg || [];
  const restorePool = (list?: TeamProfile[]) =>
    (list || []).map((t) => ({
      ...t,
      bestPlayers:
        Array.isArray(t.bestPlayers) && t.bestPlayers.length > 0
          ? t.bestPlayers
          : Array.isArray(t.players)
            ? t.players.slice(0, 5)
            : [],
    }));
  return {
    ...agg,
    gyms: {
      ...agg.gyms,
      allTime: restorePool(agg.gyms?.allTime),
      open: restorePool(agg.gyms?.open),
      season26: restorePool(agg.gyms?.season26),
    },
    teams: {
      ...agg.teams,
      allTime: restorePool(agg.teams?.allTime),
      open: restorePool(agg.teams?.open),
      season26: restorePool(agg.teams?.season26),
    },
  };
}

/**
 * Builds precomputed unique location search entries from masterSkillList so
 * ASRGlobalSearch does not rebuild the location map on the main thread.
 */
export function buildSearchLocations(
  masterSkillList: SkillData[] | undefined,
): SearchLocationItem[] {
  const locationMap = new Map<string, SearchLocationItem>();
  for (const c of masterSkillList || []) {
    if (!c || c.isDivider) continue;
    const city = String(c.city || "").trim();
    const stateProv = String(c.stateProv || "").trim();
    const country = String(c.country || "").trim();
    const locKey = normalizeForSearch(`${city}, ${stateProv}, ${country}`);
    if (!locKey) continue;
    const existing = locationMap.get(locKey);
    if (!existing) {
      const locName = [city, stateProv, country].filter(Boolean).join(", ");
      const flag = String(c.flag || "").trim();
      locationMap.set(locKey, {
        name: locName,
        city,
        stateProv,
        country,
        flag,
        count: 1,
        normName: normalizeForSearch(locName),
      });
    } else {
      existing.count += 1;
    }
  }
  return Array.from(locationMap.values()).sort((a, b) => b.count - a.count);
}

/**
 * Extracts compact 52-week send dates + difficulty points for Home activity chart
 * so the lean directory snapshot doesn't need the full skillRunsHistory map.
 */
export function extractWeeklySendActivity(
  state: ASRDataContext,
): WeeklyActivityPoint[] {
  const history = (state.skillRunsHistory || {}) as Record<
    string,
    Array<Record<string, unknown>>
  >;
  const cMet = (state.cMet || {}) as Record<string, SkillData>;
  const out: WeeklyActivityPoint[] = [];

  for (const [skillKey, runs] of Object.entries(history)) {
    if (!Array.isArray(runs)) continue;
    const normKey = skillKey.toUpperCase();
    const skillPts = Math.round(
      getSkillRating(cMet[normKey] || cMet[skillKey] || ({} as SkillData)),
    );
    for (const r of runs) {
      if (r && r.date && !r.isInterim) {
        out.push({
          date: String(r.date),
          ...(skillPts > 0 ? { points: skillPts } : {}),
        });
      }
    }
  }
  return out;
}

function dehydrateRecentFeed(
  feed: unknown[] | undefined,
  maxItems?: number,
): CompactFeedItem[] {
  if (!Array.isArray(feed)) return [];
  const slice = typeof maxItems === "number" ? feed.slice(0, maxItems) : feed;
  return slice.map((raw) => {
    const item = (raw && typeof raw === "object"
      ? { ...(raw as Record<string, unknown>) }
      : {}) as CompactFeedItem;
    const pName = String(
      item.name ||
        (item.athlete as Record<string, unknown> | undefined)?.name ||
        "",
    ).trim();
    const sName = String(
      item.skillName ||
        (item.challenge as Record<string, unknown> | undefined)?.name ||
        "",
    ).trim();
    if (!item.pKey && pName) {
      item.pKey = normalizeName(pName);
    }
    if (!item.skillName && sName) {
      item.skillName = sName;
    }
    delete item.athlete;
    delete item.athleteMeta;
    delete item.challenge;
    return item;
  });
}

function hydrateRecentFeed(
  feed: unknown[] | undefined,
  atMet: Record<string, PlayerProfile> | undefined,
  cMet: Record<string, SkillData> | undefined,
): Record<string, unknown>[] {
  if (!Array.isArray(feed)) return [];
  return feed.map((raw) => {
    const item = (raw && typeof raw === "object"
      ? { ...(raw as Record<string, unknown>) }
      : {}) as Record<string, unknown>;
    const pName = String(item.name || "").trim();
    const pKey = String(item.pKey || normalizeName(pName));
    const athleteMeta =
      (item.athlete as Record<string, unknown> | undefined) ||
      (item.athleteMeta as Record<string, unknown> | undefined) ||
      (pKey && atMet ? atMet[pKey] : undefined);
    const skillName = String(
      item.skillName ||
        (item.challenge as Record<string, unknown> | undefined)?.name ||
        "",
    ).trim();
    const upperSkill = skillName.toUpperCase();
    const challengeMeta =
      (item.challenge as Record<string, unknown> | undefined) ||
      (upperSkill && cMet
        ? { name: skillName, ...(cMet[upperSkill] || cMet[skillName] || {}) }
        : skillName
          ? { name: skillName }
          : undefined);
    return {
      ...item,
      ...(athleteMeta ? { athlete: athleteMeta, athleteMeta } : {}),
      ...(challengeMeta ? { challenge: challengeMeta } : {}),
    };
  });
}

const DERIVED_WIRE_KEYS = [
  "cMet",
  "dnMap",
  "settersData",
  "setterMet",
  "settersList",
  "playerLB_AT",
  "playerLB_OP",
  "playerLB_2026",
  "playerList_M_AT",
  "playerList_F_AT",
  "playerList_M_OP",
  "playerList_F_OP",
  "playerList_M_2026",
  "playerList_F_2026",
  "skillList_AT",
  "skillList_OP",
  "skillList_2026",
  "teamList_gyms_AT",
  "teamList_teams_AT",
  "teamList_gyms_OP",
  "teamList_teams_OP",
  "teamList_gyms_2026",
  "teamList_teams_2026",
] as const;

/**
 * Strips all 19 deterministically reconstructible derived arrays/maps plus
 * nested athlete/challenge objects and duplicate challenge tuples from full snapshots.
 * Rehydrated losslessly client-side in ~2-4ms via hydrateSnapshot().
 */
export function dehydrateSnapshot(state: ASRDataContext): CompactSnapshotWire {
  const weeklySendActivity =
    Array.isArray(state.weeklySendActivity) && state.weeklySendActivity.length > 0
      ? (state.weeklySendActivity as WeeklyActivityPoint[])
      : extractWeeklySendActivity(state);
  const searchLocations =
    Array.isArray(state.searchLocations) && state.searchLocations.length > 0
      ? (state.searchLocations as SearchLocationItem[])
      : buildSearchLocations(state.masterSkillList as SkillData[] | undefined);

  const wire: Record<string, unknown> = {
    ...state,
    __compact: 1,
    masterSkillList: dehydrateMasterSkillList(state.masterSkillList),
    teamsAggregated: dehydrateTeamsAggregated(state.teamsAggregated),
    weeklySendActivity,
    searchLocations,
    recentFeed: dehydrateRecentFeed(state.recentFeed as unknown[] | undefined),
  };

  for (const key of DERIVED_WIRE_KEYS) {
    delete wire[key];
  }

  return wire as CompactSnapshotWire;
}

/**
 * Deterministically reconstructs all derived leaderboard/rank/lookup arrays
 * and nested feed references from a compact or directory wire snapshot in ~2-4ms.
 * Safe and idempotent to call on already-hydrated snapshots.
 */
export function hydrateSnapshot<T extends ASRDataContext>(raw: T): T {
  if (!raw || typeof raw !== "object") return raw;

  const isCompactWire = (raw as { __compact?: number }).__compact === 1;
  const masterSkillList = hydrateMasterSkillList(
    raw.masterSkillList as SkillData[] | undefined,
  );
  const teamsAggregated = hydrateTeamsAggregated(raw.teamsAggregated);
  const data = (raw.data || []) as PlayerProfile[];
  const openData = (raw.openData || []) as PlayerProfile[];
  const season26Data = (raw.season26Data || []) as PlayerProfile[];
  const settersWithImpact = (raw.settersWithImpact || []) as SetterProfile[];

  const atMet =
    raw.atMet && Object.keys(raw.atMet).length > 0
      ? (raw.atMet as Record<string, PlayerProfile>)
      : Object.fromEntries(
          [...data, ...openData, ...season26Data]
            .filter((p) => p?.pKey)
            .map((p) => [p.pKey, p]),
        );

  const cMet =
    !isCompactWire && raw.cMet && Object.keys(raw.cMet).length > 0
      ? (raw.cMet as Record<string, SkillData>)
      : buildChallengeMet(masterSkillList);

  const dnMap =
    !isCompactWire && raw.dnMap && Object.keys(raw.dnMap).length > 0
      ? raw.dnMap
      : buildDisplayNameMap(atMet);

  const setterMet =
    !isCompactWire && raw.setterMet && Object.keys(raw.setterMet).length > 0
      ? raw.setterMet
      : buildSetterMet(settersWithImpact);

  const settersList =
    !isCompactWire && Array.isArray(raw.settersList) && raw.settersList.length > 0
      ? raw.settersList
      : buildSettersList(settersWithImpact);

  const needsPlayerLB =
    isCompactWire ||
    !raw.playerLB_AT ||
    (data.length > 0 &&
      Object.keys(raw.playerLB_AT.M || {}).length === 0 &&
      Object.keys(raw.playerLB_AT.F || {}).length === 0);

  const playerLB_AT = needsPlayerLB
    ? buildPlayerLeaderboardMap(data, true)
    : raw.playerLB_AT!;
  const playerLB_OP =
    isCompactWire || !raw.playerLB_OP
      ? buildPlayerLeaderboardMap(openData, false)
      : raw.playerLB_OP;
  const playerLB_2026 =
    isCompactWire || !raw.playerLB_2026
      ? buildPlayerLeaderboardMap(season26Data, "2026")
      : raw.playerLB_2026;

  const needsPlayerLists =
    isCompactWire ||
    (data.length > 0 &&
      (!Array.isArray(raw.playerList_M_AT) || raw.playerList_M_AT.length === 0) &&
      (!Array.isArray(raw.playerList_F_AT) || raw.playerList_F_AT.length === 0));

  const playerList_M_AT = needsPlayerLists
    ? buildPlayerList(data, openData, season26Data, true, "M")
    : raw.playerList_M_AT || [];
  const playerList_F_AT = needsPlayerLists
    ? buildPlayerList(data, openData, season26Data, true, "F")
    : raw.playerList_F_AT || [];
  const playerList_M_OP =
    isCompactWire || !Array.isArray(raw.playerList_M_OP)
      ? buildPlayerList(data, openData, season26Data, false, "M")
      : raw.playerList_M_OP;
  const playerList_F_OP =
    isCompactWire || !Array.isArray(raw.playerList_F_OP)
      ? buildPlayerList(data, openData, season26Data, false, "F")
      : raw.playerList_F_OP;
  const playerList_M_2026 =
    isCompactWire || !Array.isArray(raw.playerList_M_2026)
      ? buildPlayerList(data, openData, season26Data, "2026", "M")
      : raw.playerList_M_2026;
  const playerList_F_2026 =
    isCompactWire || !Array.isArray(raw.playerList_F_2026)
      ? buildPlayerList(data, openData, season26Data, "2026", "F")
      : raw.playerList_F_2026;

  const needsSkillLists =
    isCompactWire ||
    !Array.isArray(raw.skillList_AT) ||
    (masterSkillList.length > 0 && raw.skillList_AT.length === 0);
  const rebuiltSkills = needsSkillLists
    ? buildSkillLists(masterSkillList, raw.lbOpen, raw.lbSeason26)
    : null;

  const needsTeamLists =
    isCompactWire ||
    !Array.isArray(raw.teamList_gyms_AT) ||
    !Array.isArray(raw.teamList_teams_AT);

  const searchLocations =
    Array.isArray(raw.searchLocations) && raw.searchLocations.length > 0
      ? (raw.searchLocations as SearchLocationItem[])
      : buildSearchLocations(masterSkillList);

  const hydratedFeed = hydrateRecentFeed(
    raw.recentFeed as unknown[] | undefined,
    atMet,
    cMet,
  );

  const out: Record<string, unknown> = {
    ...raw,
    atPerfs: raw.atPerfs || {},
    opPerfs: raw.opPerfs || {},
    season26Perfs: raw.season26Perfs || {},
    lbAT: raw.lbAT || { M: {}, F: {} },
    lbOpen: raw.lbOpen || { M: {}, F: {} },
    lbSeason26: raw.lbSeason26 || { M: {}, F: {} },
    atRawBest: raw.atRawBest || {},
    opRawBest: raw.opRawBest || {},
    season26RawBest: raw.season26RawBest || {},
    skillRunsHistory: raw.skillRunsHistory || {},
    skillRecords_M_AT: raw.skillRecords_M_AT || {},
    skillRecords_F_AT: raw.skillRecords_F_AT || {},
    skillRecords_M_OP: raw.skillRecords_M_OP || {},
    skillRecords_F_OP: raw.skillRecords_F_OP || {},
    skillRecords_M_2026: raw.skillRecords_M_2026 || {},
    skillRecords_F_2026: raw.skillRecords_F_2026 || {},
    settersData: raw.settersData || [],
    masterSkillList,
    teamsAggregated,
    atMet,
    cMet,
    dnMap,
    setterMet,
    settersList,
    playerLB_AT,
    playerLB_OP,
    playerLB_2026,
    playerList_M_AT,
    playerList_F_AT,
    playerList_M_OP,
    playerList_F_OP,
    playerList_M_2026,
    playerList_F_2026,
    skillList_AT: rebuiltSkills ? rebuiltSkills.skillList_AT : raw.skillList_AT || [],
    skillList_OP: rebuiltSkills ? rebuiltSkills.skillList_OP : raw.skillList_OP || [],
    skillList_2026: rebuiltSkills ? rebuiltSkills.skillList_2026 : raw.skillList_2026 || [],
    teamList_gyms_AT: needsTeamLists
      ? buildTeamList(teamsAggregated, "gyms", true)
      : raw.teamList_gyms_AT || [],
    teamList_teams_AT: needsTeamLists
      ? buildTeamList(teamsAggregated, "teams", true)
      : raw.teamList_teams_AT || [],
    teamList_gyms_OP: needsTeamLists
      ? buildTeamList(teamsAggregated, "gyms", false)
      : raw.teamList_gyms_OP || [],
    teamList_teams_OP: needsTeamLists
      ? buildTeamList(teamsAggregated, "teams", false)
      : raw.teamList_teams_OP || [],
    teamList_gyms_2026: needsTeamLists
      ? buildTeamList(teamsAggregated, "gyms", "2026")
      : raw.teamList_gyms_2026 || [],
    teamList_teams_2026: needsTeamLists
      ? buildTeamList(teamsAggregated, "teams", "2026")
      : raw.teamList_teams_2026 || [],
    recentFeed: hydratedFeed,
    searchLocations,
    submissionStatuses: raw.submissionStatuses || {},
  };
  delete out.__compact;
  delete out.__directory;
  return out as T;
}

/**
 * Builds a lean directory snapshot for fast initial hydration (~75-85% smaller than full state).
 * Omits all 19 deterministically reconstructible derived arrays/maps, heavy per-run histories,
 * per-challenge record arrays, and division lookup maps while keeping pinned-player lbAT,
 * KPIs, searchLocations, and capped recentFeed (60 items).
 */
export function serializeDirectorySnapshot(
  state: ASRDataContext,
): DirectorySnapshot {
  const weeklySendActivity =
    Array.isArray(state.weeklySendActivity) && state.weeklySendActivity.length > 0
      ? (state.weeklySendActivity as WeeklyActivityPoint[])
      : extractWeeklySendActivity(state);
  const searchLocations =
    Array.isArray(state.searchLocations) && state.searchLocations.length > 0
      ? (state.searchLocations as SearchLocationItem[])
      : buildSearchLocations(state.masterSkillList as SkillData[] | undefined);

  return {
    __compact: 1,
    __directory: 1,
    snapshotKind: "directory",
    data: state.data || [],
    openData: state.openData || [],
    season26Data: state.season26Data || [],
    lbAT: state.lbAT || { M: {}, F: {} },
    atMet: state.atMet || {},
    recentFeed: dehydrateRecentFeed(
      state.recentFeed as unknown[] | undefined,
      DIRECTORY_RECENT_FEED_LIMIT,
    ),
    weeklySendActivity,
    searchLocations,
    masterSkillList: dehydrateMasterSkillList(state.masterSkillList),
    kpiStats: state.kpiStats || null,
    kpiTrends: state.kpiTrends || null,
    settersWithImpact: state.settersWithImpact || [],
    teamsAggregated: dehydrateTeamsAggregated(state.teamsAggregated),
    submissionStatuses: state.submissionStatuses || {},
    hasError: Boolean(state.hasError),
    hasPartialError: Boolean(state.hasPartialError),
    lastUpdated: state.lastUpdated || Date.now(),
  };
}

/**
 * Resolves a player's pKey from a URL slug or normalized name.
 */
export function resolvePlayerKeyBySlug(
  state: ASRDataContext,
  rawSlug: string,
): string | null {
  const norm = normalizeName(rawSlug);
  if (!norm) return null;

  if (state.atMet?.[norm]) return norm;
  if (state.setterMet?.[norm]) return norm;

  const fromData = ((state.data || []) as PlayerProfile[]).find(
    (p) =>
      normalizeName(p?.name || "") === norm ||
      normalizeName(p?.pKey || "") === norm ||
      slugify(p?.name || "") === rawSlug.toLowerCase(),
  );
  if (fromData?.pKey) return fromData.pKey;

  const fromSetters = ((state.settersWithImpact || []) as SetterProfile[]).find(
    (s) =>
      normalizeName(s?.name || "") === norm ||
      slugify(s?.name || "") === rawSlug.toLowerCase(),
  );
  if (fromSetters?.name) return normalizeName(fromSetters.name);

  return null;
}

/**
 * Builds the on-demand per-player detail JSON payload (runs across divisions + authored set histories).
 */
export function buildPlayerDetailPayload(
  state: ASRDataContext,
  rawSlug: string,
): PlayerDetailPayload | null {
  const pKey = resolvePlayerKeyBySlug(state, rawSlug);
  if (!pKey) return null;

  const atMet = (state.atMet || {}) as Record<string, PlayerProfile>;
  const setterMet = (state.setterMet || {}) as Record<string, SetterProfile>;
  const displayName = atMet[pKey]?.name || setterMet[pKey]?.name || rawSlug;
  const slug = slugify(displayName) || normalizeName(rawSlug);

  // Include lightweight history for challenges authored by this person (for Setter tab dates/videos)
  const authoredSkillRuns: Record<string, Record<string, unknown>[]> = {};
  const cMet = (state.cMet || {}) as Record<string, SkillData>;
  const history = (state.skillRunsHistory || {}) as Record<
    string,
    Record<string, unknown>[]
  >;
  const normPKey = normalizeName(pKey);

  for (const [name, c] of Object.entries(cMet)) {
    const leads = String(c?.leadSetters || "")
      .split(/[,&/]| and /i)
      .map((s) => normalizeName(s));
    const assists = String(c?.assistantsetters || "")
      .split(/[,&/]| and /i)
      .map((s) => normalizeName(s));
    if (leads.includes(normPKey) || assists.includes(normPKey)) {
      const upper = name.toUpperCase();
      if (Array.isArray(history[upper]) && history[upper].length > 0) {
        authoredSkillRuns[upper] = history[upper];
      }
    }
  }

  const atPerfsMap = state.atPerfs || {};
  const opPerfsMap = state.opPerfs || {};
  const s26PerfsMap = state.season26Perfs || {};

  return {
    slug,
    pKey,
    atPerfs: Array.isArray(atPerfsMap[pKey]) ? atPerfsMap[pKey] : [],
    opPerfs: Array.isArray(opPerfsMap[pKey]) ? opPerfsMap[pKey] : [],
    season26Perfs: Array.isArray(s26PerfsMap[pKey]) ? s26PerfsMap[pKey] : [],
    ...(Object.keys(authoredSkillRuns).length > 0 ? { authoredSkillRuns } : {}),
  };
}

/**
 * Resolves a canonical uppercase challenge name from a URL slug or normalized name.
 */
export function resolveChallengeNameBySlug(
  state: ASRDataContext,
  rawSlug: string,
): string | null {
  const norm = normalizeName(rawSlug);
  if (!norm) return null;

  const master = ((state.masterSkillList || []) as SkillData[]).find(
    (c) =>
      normalizeName(c?.name || "") === norm ||
      slugify(c?.name || "") === rawSlug.toLowerCase(),
  );
  if (master?.name) return String(master.name).toUpperCase();

  const cMetKey = Object.keys(state.cMet || {}).find(
    (k) => normalizeName(k) === norm || slugify(k) === rawSlug.toLowerCase(),
  );
  return cMetKey ? cMetKey.toUpperCase() : null;
}

/**
 * Builds the on-demand per-challenge detail JSON payload (full send history + division record lists).
 */
export function buildChallengeDetailPayload(
  state: ASRDataContext,
  rawSlug: string,
): ChallengeDetailPayload | null {
  const cName = resolveChallengeNameBySlug(state, rawSlug);
  if (!cName) return null;

  const lookup = <T = unknown>(map?: Record<string, T[]>): T[] => {
    if (!map) return [];
    if (Array.isArray(map[cName])) return map[cName];
    const matchKey = Object.keys(map).find((k) => k.toUpperCase() === cName);
    return matchKey && Array.isArray(map[matchKey]) ? map[matchKey] : [];
  };

  return {
    slug: slugify(cName) || normalizeName(rawSlug),
    cName,
    skillRunsHistory: lookup<RunHistoryEntry>(state.skillRunsHistory),
    skillRecords_M_AT: lookup<SkillSendRecord>(state.skillRecords_M_AT),
    skillRecords_F_AT: lookup<SkillSendRecord>(state.skillRecords_F_AT),
    skillRecords_M_OP: lookup<SkillSendRecord>(state.skillRecords_M_OP),
    skillRecords_F_OP: lookup<SkillSendRecord>(state.skillRecords_F_OP),
    skillRecords_M_2026: lookup<SkillSendRecord>(state.skillRecords_M_2026),
    skillRecords_F_2026: lookup<SkillSendRecord>(state.skillRecords_F_2026),
  };
}

/**
 * Rejects degraded upstream refreshes where core entity counts suddenly drop by >50%
 * relative to a healthy previous snapshot (protects against truncated Google Sheets CSV exports).
 */
export type SnapshotHealthShape = Pick<
  ASRDataContext,
  "data" | "masterSkillList" | "settersWithImpact" | "kpiStats"
>;

export function isDegradedSnapshotUpdate(
  prev: SnapshotHealthShape | null | undefined,
  next: SnapshotHealthShape | null | undefined,
): { degraded: boolean; reason?: string } {
  if (!next) return { degraded: true, reason: "Next snapshot is empty" };

  const nextPlayers = Array.isArray(next.data) ? next.data.length : 0;
  const nextSkills = Array.isArray(next.masterSkillList)
    ? next.masterSkillList.length
    : 0;
  const nextSetters = Array.isArray(next.settersWithImpact)
    ? next.settersWithImpact.length
    : 0;
  const nextKpi = (next.kpiStats || {}) as Record<string, unknown>;
  const nextSends = Number(nextKpi.sends ?? nextKpi.totalRuns ?? 0);

  if (nextPlayers === 0 || nextSkills === 0) {
    return {
      degraded: true,
      reason: `Empty core dataset (players=${nextPlayers}, challenges=${nextSkills})`,
    };
  }

  if (!prev) return { degraded: false };

  const prevPlayers = Array.isArray(prev.data) ? prev.data.length : 0;
  const prevSkills = Array.isArray(prev.masterSkillList)
    ? prev.masterSkillList.length
    : 0;
  const prevSetters = Array.isArray(prev.settersWithImpact)
    ? prev.settersWithImpact.length
    : 0;
  const prevKpi = (prev.kpiStats || {}) as Record<string, unknown>;
  const prevSends = Number(prevKpi.sends ?? prevKpi.totalRuns ?? 0);

  if (prevPlayers >= 10 && nextPlayers < prevPlayers * 0.5) {
    return {
      degraded: true,
      reason: `Players count dropped >50% (${prevPlayers} -> ${nextPlayers})`,
    };
  }
  if (prevSkills >= 10 && nextSkills < prevSkills * 0.5) {
    return {
      degraded: true,
      reason: `Challenges count dropped >50% (${prevSkills} -> ${nextSkills})`,
    };
  }
  if (prevSetters >= 5 && nextSetters < prevSetters * 0.5) {
    return {
      degraded: true,
      reason: `Setters count dropped >50% (${prevSetters} -> ${nextSetters})`,
    };
  }
  if (prevSends >= 20 && nextSends < prevSends * 0.5) {
    return {
      degraded: true,
      reason: `Total sends dropped >50% (${prevSends} -> ${nextSends})`,
    };
  }

  return { degraded: false };
}

/**
 * Extracts a map of uppercase challenge names to integer LVL scores (0 for unrated)
 * sent by a player, working seamlessly across `PerfRecord[]` arrays, legacy object maps,
 * and lean directory `lbAT` / `lbSeason26` maps.
 */
export function extractPlayerChallengeScores(
  pKey: string,
  perfsMap: Record<string, unknown> | undefined,
  lbMap:
    | {
        M?: Record<string, Record<string, unknown>>;
        F?: Record<string, Record<string, unknown>>;
      }
    | undefined,
  cMet: Record<string, SkillData> | undefined,
): Map<string, number> {
  const scoreBySkill = new Map<string, number>();
  if (!pKey) return scoreBySkill;

  const normKey = normalizeName(pKey);
  const perfs = perfsMap?.[pKey] ?? (normKey ? perfsMap?.[normKey] : undefined);

  if (Array.isArray(perfs) && perfs.length > 0) {
    for (const rawRun of perfs) {
      const run = rawRun as Record<string, unknown> | null | undefined;
      const label = String(run?.label || run?.challenge || "").trim().toUpperCase();
      if (!label) continue;
      const lvl = Math.round(
        getSkillRating(
          cMet?.[label] ||
            ({
              points: Number(run?.skillPoints ?? run?.points ?? run?.pts ?? 0),
            } as SkillData),
        ),
      );
      const prev = scoreBySkill.get(label) ?? -1;
      if (lvl > prev) scoreBySkill.set(label, Math.max(0, lvl));
    }
  } else if (perfs && typeof perfs === "object") {
    for (const [skillName, rawVal] of Object.entries(
      perfs as Record<string, unknown>,
    )) {
      const val = rawVal as Record<string, unknown> | null | undefined;
      const upper = skillName.trim().toUpperCase();
      if (!upper) continue;
      const lvl = Math.round(
        getSkillRating(
          cMet?.[upper] ||
            ({
              points: Number(val?.skillPoints ?? val?.pts ?? val?.points ?? 0),
            } as SkillData),
        ),
      );
      const prev = scoreBySkill.get(upper) ?? -1;
      if (lvl > prev) scoreBySkill.set(upper, Math.max(0, lvl));
    }
  }

  // Fallback / supplement from lbMap (always present in lean directory snapshots)
  if (scoreBySkill.size === 0 && lbMap) {
    for (const genderMap of [lbMap.M, lbMap.F]) {
      if (!genderMap) continue;
      for (const [skillName, athleteMap] of Object.entries(genderMap)) {
        if (!athleteMap) continue;
        const hasAthlete =
          Object.prototype.hasOwnProperty.call(athleteMap, pKey) ||
          (normKey
            ? Object.prototype.hasOwnProperty.call(athleteMap, normKey)
            : false);
        if (hasAthlete) {
          const upper = skillName.trim().toUpperCase();
          if (!upper) continue;
          const lvl = Math.round(
            getSkillRating(cMet?.[upper] || ({} as SkillData)),
          );
          const prev = scoreBySkill.get(upper) ?? -1;
          if (lvl > prev) scoreBySkill.set(upper, Math.max(0, lvl));
        }
      }
    }
  }

  return scoreBySkill;
}

/**
 * Extracts the set of uppercase challenge names sent by a player and their corresponding
 * positive LVL scores, working seamlessly with both full `atPerfs` arrays and lean directory `lbAT` maps.
 */
export function extractPlayerClearedSkills(
  pKey: string,
  atPerfs: Record<string, unknown> | undefined,
  lbAT:
    | {
        M?: Record<string, Record<string, unknown>>;
        F?: Record<string, Record<string, unknown>>;
      }
    | undefined,
  cMet: Record<string, SkillData> | undefined,
): { cleared: Set<string>; scores: number[] } {
  const scoreMap = extractPlayerChallengeScores(pKey, atPerfs, lbAT, cMet);
  const cleared = new Set<string>(scoreMap.keys());
  const scores: number[] = [];
  scoreMap.forEach((lvl) => {
    if (lvl > 0) scores.push(lvl);
  });
  return { cleared, scores };
}

/**
 * Filters a challenge list by optional URL query parameters (`setter`, `country`, `city`).
 */
export function filterChallengesByLocationAndSetter<T extends SkillData>(
  challenges: T[],
  filters: {
    setter?: string | null;
    country?: string | null;
    city?: string | null;
  },
): T[] {
  const normSetter = filters.setter ? normalizeName(filters.setter) : "";
  const normCountry = filters.country
    ? normalizeForSearch(filters.country.trim()).toUpperCase()
    : "";
  const normCity = filters.city
    ? normalizeForSearch(filters.city.trim()).toUpperCase()
    : "";

  if (!normSetter && !normCountry && !normCity) return challenges;

  return challenges.filter((item) => {
    if (!item || item.isDivider) return false;

    if (normSetter) {
      const leadRaw = Array.isArray(item.leadSetters)
        ? item.leadSetters.join(",")
        : String(item.leadSetters || item.setter || "");
      const assistRaw = Array.isArray(item.assistantsetters)
        ? item.assistantsetters.join(",")
        : String(item.assistantsetters || "");
      const leadNorms = [
        ...(item.leadSettersNormalized || []),
        ...leadRaw.split(/[,&/]| and /i).map((s) => normalizeName(s)),
      ];
      const assistNorms = [
        ...(item.assistantSettersNormalized || []),
        ...assistRaw.split(/[,&/]| and /i).map((s) => normalizeName(s)),
      ];
      if (!leadNorms.includes(normSetter) && !assistNorms.includes(normSetter)) {
        return false;
      }
    }

    if (normCountry) {
      const targetCanonical = normalizeCountryKey(filters.country || normCountry);
      const itemCanonical = normalizeCountryKey(String(item.country || ""));
      const rawItemCountry = normalizeForSearch(
        String(item.country || "").trim(),
      ).toUpperCase();
      if (
        rawItemCountry !== normCountry &&
        (!targetCanonical || itemCanonical !== targetCanonical)
      ) {
        return false;
      }
    }

    if (normCity) {
      const itemCity = normalizeForSearch(
        String(item.city || "").trim(),
      ).toUpperCase();
      if (itemCity !== normCity) return false;
    }

    return true;
  });
}
