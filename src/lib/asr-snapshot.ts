/* eslint-disable @typescript-eslint/no-explicit-any */
import type { ASRDataContext, PlayerProfile, SkillData } from "../types";
import {
  fixCountryEntity,
  getSkillRating,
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
  atPerfs: any[];
  opPerfs: any[];
  season26Perfs: any[];
  authoredSkillRuns?: Record<string, any[]>;
}

export interface ChallengeDetailPayload {
  slug: string;
  cName: string;
  skillRunsHistory: any[];
  skillRecords_M_AT: any[];
  skillRecords_F_AT: any[];
  skillRecords_M_OP: any[];
  skillRecords_F_OP: any[];
  skillRecords_M_2026: any[];
  skillRecords_F_2026: any[];
}

export interface DirectorySnapshot extends ASRDataContext {
  snapshotKind: "directory";
  weeklySendActivity: WeeklyActivityPoint[];
}

/**
 * Extracts compact 52-week send dates + difficulty points for Home activity chart
 * so the lean directory snapshot doesn't need the full skillRunsHistory map.
 */
export function extractWeeklySendActivity(
  state: ASRDataContext,
): WeeklyActivityPoint[] {
  const history = state.skillRunsHistory || {};
  const cMet = state.cMet || {};
  const out: WeeklyActivityPoint[] = [];

  for (const [skillKey, runs] of Object.entries(history)) {
    if (!Array.isArray(runs)) continue;
    const normKey = skillKey.toUpperCase();
    const skillPts = Math.round(getSkillRating(cMet[normKey] || cMet[skillKey] || {}));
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

/**
 * Builds a lean directory snapshot for fast initial hydration (~60-75% smaller than full state).
 * Preserves all precomputed leaderboard/map lists, KPIs, lookup maps, and Home activity summary,
 * while omitting heavy per-run histories and per-challenge record arrays that lazy-load on inspect.
 */
export function serializeDirectorySnapshot(
  state: ASRDataContext,
): DirectorySnapshot {
  const weeklySendActivity =
    Array.isArray(state.weeklySendActivity) && state.weeklySendActivity.length > 0
      ? state.weeklySendActivity
      : extractWeeklySendActivity(state);

  return {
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
    recentFeed: state.recentFeed || [],
    skillRunsHistory: {},
    weeklySendActivity,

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

  const fromData = (state.data || []).find(
    (p: PlayerProfile) =>
      normalizeName(p?.name || "") === norm ||
      normalizeName(p?.pKey || "") === norm ||
      slugify(p?.name || "") === rawSlug.toLowerCase(),
  );
  if (fromData?.pKey) return fromData.pKey;

  const fromSetters = (state.settersWithImpact || []).find(
    (s: any) =>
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

  const displayName = state.atMet?.[pKey]?.name || state.setterMet?.[pKey]?.name || rawSlug;
  const slug = slugify(displayName) || normalizeName(rawSlug);

  // Include lightweight history for challenges authored by this person (for Setter tab dates/videos)
  const authoredSkillRuns: Record<string, any[]> = {};
  const cMet = state.cMet || {};
  const history = state.skillRunsHistory || {};
  const normPKey = normalizeName(pKey);

  for (const [name, c] of Object.entries(cMet)) {
    const leads = String((c as any)?.leadSetters || "")
      .split(/[,&/]| and /i)
      .map((s) => normalizeName(s));
    const assists = String((c as any)?.assistantsetters || "")
      .split(/[,&/]| and /i)
      .map((s) => normalizeName(s));
    if (leads.includes(normPKey) || assists.includes(normPKey)) {
      const upper = name.toUpperCase();
      if (Array.isArray(history[upper]) && history[upper].length > 0) {
        authoredSkillRuns[upper] = history[upper];
      }
    }
  }

  return {
    slug,
    pKey,
    atPerfs: Array.isArray(state.atPerfs?.[pKey]) ? state.atPerfs[pKey] : [],
    opPerfs: Array.isArray(state.opPerfs?.[pKey]) ? state.opPerfs[pKey] : [],
    season26Perfs: Array.isArray(state.season26Perfs?.[pKey])
      ? state.season26Perfs[pKey]
      : [],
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

  const master = (state.masterSkillList || []).find(
    (c: SkillData) =>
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

  const lookup = (map?: Record<string, any>) => {
    if (!map) return [];
    if (Array.isArray(map[cName])) return map[cName];
    const matchKey = Object.keys(map).find((k) => k.toUpperCase() === cName);
    return matchKey && Array.isArray(map[matchKey]) ? map[matchKey] : [];
  };

  return {
    slug: slugify(cName) || normalizeName(rawSlug),
    cName,
    skillRunsHistory: lookup(state.skillRunsHistory),
    skillRecords_M_AT: lookup(state.skillRecords_M_AT),
    skillRecords_F_AT: lookup(state.skillRecords_F_AT),
    skillRecords_M_OP: lookup(state.skillRecords_M_OP),
    skillRecords_F_OP: lookup(state.skillRecords_F_OP),
    skillRecords_M_2026: lookup(state.skillRecords_M_2026),
    skillRecords_F_2026: lookup(state.skillRecords_F_2026),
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
  const nextSends = Number(next.kpiStats?.sends ?? next.kpiStats?.totalRuns ?? 0);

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
  const prevSends = Number(prev.kpiStats?.sends ?? prev.kpiStats?.totalRuns ?? 0);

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
  atPerfs: Record<string, any> | undefined,
  lbAT: { M?: Record<string, any>; F?: Record<string, any> } | undefined,
  cMet: Record<string, any> | undefined,
): { cleared: Set<string>; scores: number[] } {
  const cleared = new Set<string>();
  const scoreBySkill = new Map<string, number>();

  const perfs = atPerfs?.[pKey];
  if (Array.isArray(perfs) && perfs.length > 0) {
    for (const run of perfs) {
      const label = String(run?.label || run?.challenge || "").toUpperCase();
      if (!label) continue;
      cleared.add(label);
      const lvl = Math.round(
        getSkillRating(cMet?.[label] || { points: run?.skillPoints ?? run?.points }),
      );
      if (lvl > 0) scoreBySkill.set(label, lvl);
    }
  } else if (perfs && typeof perfs === "object") {
    for (const [skillName, val] of Object.entries(perfs)) {
      const upper = skillName.toUpperCase();
      cleared.add(upper);
      const lvl = Math.round(
        getSkillRating(cMet?.[upper] || { points: (val as any)?.pts ?? (val as any)?.points }),
      );
      if (lvl > 0) scoreBySkill.set(upper, lvl);
    }
  }

  // Fallback / supplement from lbAT (always present in lean directory snapshots)
  if (cleared.size === 0 && lbAT) {
    for (const genderMap of [lbAT.M, lbAT.F]) {
      if (!genderMap) continue;
      for (const [skillName, athleteMap] of Object.entries(genderMap)) {
        if (athleteMap && Object.prototype.hasOwnProperty.call(athleteMap, pKey)) {
          const upper = skillName.toUpperCase();
          cleared.add(upper);
          const lvl = Math.round(getSkillRating(cMet?.[upper] || {}));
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
    if (!item || (item as any).isDivider) return false;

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
