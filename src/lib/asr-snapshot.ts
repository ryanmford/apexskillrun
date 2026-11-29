import type {
  ASRDataContext,
  PlayerProfile,
  SearchLocationItem,
  SetterProfile,
  SkillData,
} from "../types";
import {
  fixCountryEntity,
  getSkillRating,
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
  atPerfs: Record<string, unknown>[];
  opPerfs: Record<string, unknown>[];
  season26Perfs: Record<string, unknown>[];
  authoredSkillRuns?: Record<string, Record<string, unknown>[]>;
}

export interface ChallengeDetailPayload {
  slug: string;
  cName: string;
  skillRunsHistory: Record<string, unknown>[];
  skillRecords_M_AT: unknown[];
  skillRecords_F_AT: unknown[];
  skillRecords_M_OP: unknown[];
  skillRecords_F_OP: unknown[];
  skillRecords_M_2026: unknown[];
  skillRecords_F_2026: unknown[];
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
  snapshotKind: "directory";
  weeklySendActivity: WeeklyActivityPoint[];
  searchLocations: SearchLocationItem[];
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
): CompactFeedItem[] {
  if (!Array.isArray(feed)) return [];
  return feed.map((raw) => {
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

/**
 * Strips duplicated nested athlete/challenge objects from full snapshots for compact wire transfer
 * and smaller static snapshot.json payloads. Rehydrated client-side in ~2ms via hydrateSnapshot().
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

  return {
    ...state,
    __compact: 1,
    weeklySendActivity,
    searchLocations,
    recentFeed: dehydrateRecentFeed(state.recentFeed as unknown[] | undefined),
  };
}

/**
 * Restores nested athlete/challenge references on compact wire snapshots in ~2ms.
 * Safe and idempotent to call on already-hydrated or directory payloads.
 */
export function hydrateSnapshot<T extends ASRDataContext>(raw: T): T {
  if (!raw || typeof raw !== "object") return raw;
  const atMet = (raw.atMet || {}) as Record<string, PlayerProfile>;
  const cMet = (raw.cMet || {}) as Record<string, SkillData>;
  const masterSkillList = (raw.masterSkillList || []) as SkillData[];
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
    recentFeed: hydratedFeed,
    searchLocations,
  };
  delete out.__compact;
  return out as T;
}

/**
 * Builds a lean directory snapshot for fast initial hydration (~60-75% smaller than full state).
 * Preserves all precomputed leaderboard/map lists, KPIs, lookup maps, searchLocations, and Home activity summary,
 * while omitting heavy per-run histories and per-challenge record arrays that lazy-load on inspect.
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
    snapshotKind: "directory",
    data: state.data || [],
    openData: state.openData || [],
    season26Data: state.season26Data || [],
    atPerfs: {},
    opPerfs: {},
    season26Perfs: {},
    lbAT: state.lbAT || { M: {}, F: {} },
    lbOpen: state.lbOpen || { M: {}, F: {} },
    lbSeason26: state.lbSeason26 || { M: {}, F: {} },
    atMet: state.atMet || {},
    dnMap: state.dnMap || {},
    cMet: state.cMet || {},
    settersData: state.settersData || [],
    atRawBest: {},
    opRawBest: {},
    season26RawBest: {},
    recentFeed: dehydrateRecentFeed(state.recentFeed as unknown[] | undefined),
    skillRunsHistory: {},
    weeklySendActivity,
    searchLocations,

    masterSkillList: state.masterSkillList || [],
    kpiStats: state.kpiStats || null,
    kpiTrends: state.kpiTrends || null,
    settersWithImpact: state.settersWithImpact || [],
    setterMet: state.setterMet || {},
    teamsAggregated: state.teamsAggregated || [],
    playerLB_AT: state.playerLB_AT || { M: {}, F: {} },
    playerLB_OP: state.playerLB_OP || { M: {}, F: {} },
    playerLB_2026: state.playerLB_2026 || { M: {}, F: {} },

    skillRecords_M_AT: {},
    skillRecords_F_AT: {},
    skillRecords_M_OP: {},
    skillRecords_F_OP: {},
    skillRecords_M_2026: {},
    skillRecords_F_2026: {},

    playerList_M_AT: state.playerList_M_AT || [],
    playerList_F_AT: state.playerList_F_AT || [],
    playerList_M_OP: state.playerList_M_OP || [],
    playerList_F_OP: state.playerList_F_OP || [],
    playerList_M_2026: state.playerList_M_2026 || [],
    playerList_F_2026: state.playerList_F_2026 || [],
    skillList_AT: state.skillList_AT || [],
    skillList_OP: state.skillList_OP || [],
    skillList_2026: state.skillList_2026 || [],
    settersList: state.settersList || [],
    teamList_gyms_AT: state.teamList_gyms_AT || [],
    teamList_teams_AT: state.teamList_teams_AT || [],
    teamList_gyms_OP: state.teamList_gyms_OP || [],
    teamList_teams_OP: state.teamList_teams_OP || [],
    teamList_gyms_2026: state.teamList_gyms_2026 || [],
    teamList_teams_2026: state.teamList_teams_2026 || [],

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

  const atPerfsMap = (state.atPerfs || {}) as Record<
    string,
    Record<string, unknown>[]
  >;
  const opPerfsMap = (state.opPerfs || {}) as Record<
    string,
    Record<string, unknown>[]
  >;
  const s26PerfsMap = (state.season26Perfs || {}) as Record<
    string,
    Record<string, unknown>[]
  >;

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
    skillRunsHistory: lookup<Record<string, unknown>>(
      state.skillRunsHistory as Record<string, Record<string, unknown>[]> | undefined,
    ),
    skillRecords_M_AT: lookup(state.skillRecords_M_AT as Record<string, unknown[]> | undefined),
    skillRecords_F_AT: lookup(state.skillRecords_F_AT as Record<string, unknown[]> | undefined),
    skillRecords_M_OP: lookup(state.skillRecords_M_OP as Record<string, unknown[]> | undefined),
    skillRecords_F_OP: lookup(state.skillRecords_F_OP as Record<string, unknown[]> | undefined),
    skillRecords_M_2026: lookup(state.skillRecords_M_2026 as Record<string, unknown[]> | undefined),
    skillRecords_F_2026: lookup(state.skillRecords_F_2026 as Record<string, unknown[]> | undefined),
  };
}

/**
 * Rejects degraded upstream refreshes where core entity counts suddenly drop by >50%
 * relative to a healthy previous snapshot (protects against truncated Google Sheets CSV exports).
 */
export function isDegradedSnapshotUpdate(
  prev: ASRDataContext | null | undefined,
  next: ASRDataContext | null | undefined,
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
 * Extracts the set of uppercase challenge names sent by a player and their corresponding
 * LVL scores, working seamlessly with both full `atPerfs` arrays and lean directory `lbAT` maps.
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
  const cleared = new Set<string>();
  const scoreBySkill = new Map<string, number>();

  const perfs = atPerfs?.[pKey];
  if (Array.isArray(perfs) && perfs.length > 0) {
    for (const rawRun of perfs) {
      const run = rawRun as Record<string, unknown> | null | undefined;
      const label = String(run?.label || run?.challenge || "").toUpperCase();
      if (!label) continue;
      cleared.add(label);
      const lvl = Math.round(
        getSkillRating(
          cMet?.[label] ||
            ({
              points: Number(run?.skillPoints ?? run?.points ?? 0),
            } as SkillData),
        ),
      );
      if (lvl > 0) scoreBySkill.set(label, lvl);
    }
  } else if (perfs && typeof perfs === "object") {
    for (const [skillName, rawVal] of Object.entries(
      perfs as Record<string, unknown>,
    )) {
      const val = rawVal as Record<string, unknown> | null | undefined;
      const upper = skillName.toUpperCase();
      cleared.add(upper);
      const lvl = Math.round(
        getSkillRating(
          cMet?.[upper] ||
            ({
              points: Number(val?.pts ?? val?.points ?? 0),
            } as SkillData),
        ),
      );
      if (lvl > 0) scoreBySkill.set(upper, lvl);
    }
  }

  // Fallback / supplement from lbAT (always present in lean directory snapshots)
  if (cleared.size === 0 && lbAT) {
    for (const genderMap of [lbAT.M, lbAT.F]) {
      if (!genderMap) continue;
      for (const [skillName, athleteMap] of Object.entries(genderMap)) {
        if (
          athleteMap &&
          Object.prototype.hasOwnProperty.call(athleteMap, pKey)
        ) {
          const upper = skillName.toUpperCase();
          cleared.add(upper);
          const lvl = Math.round(
            getSkillRating(cMet?.[upper] || ({} as SkillData)),
          );
          if (lvl > 0) scoreBySkill.set(upper, lvl);
        }
      }
    }
  }

  return {
    cleared,
    scores: Array.from(scoreBySkill.values()),
  };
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
  const normCountry = filters.country ? filters.country.trim().toUpperCase() : "";
  const normCity = filters.city ? filters.city.trim().toUpperCase() : "";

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
      const targetCanonical = fixCountryEntity(normCountry, "").name.toUpperCase();
      const rawItemCountry = String(item.country || "").trim().toUpperCase();
      const canonicalItemCountry = fixCountryEntity(
        String(item.country || ""),
        String(item.flag || ""),
      ).name.toUpperCase();
      if (
        rawItemCountry !== normCountry &&
        canonicalItemCountry !== targetCanonical &&
        canonicalItemCountry !== normCountry
      ) {
        return false;
      }
    }

    if (normCity) {
      const itemCity = String(item.city || "").trim().toUpperCase();
      if (itemCity !== normCity) return false;
    }

    return true;
  });
}
