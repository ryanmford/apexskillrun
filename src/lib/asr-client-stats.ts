import type {
  PlayerProfile,
  SetterProfile,
  SkillData,
} from "../types.ts";
import {
  QUALIFICATION_CHALLENGES_REQUIRED,
  RATING_SCORECARD_SLOTS,
  computePlayerRatingFromScores,
  computeRatingUpgradeMetrics,
  getNormalizedNameList,
  getSkillRating,
  isPlaceholderPlayer,
  isSafeHttpUrl,
  matchesPlayerIdentity,
  normalizeCountryKey,
  normalizeForSearch,
  normalizeName,
  parseCalendarDate,
  parseCanonicalDayMs,
  sanitizeFeltLvl,
} from "./asr-utils.ts";
import { computeDistanceKm, isValidCoordPair } from "./geo-utils.ts";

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
  const aMs = parseCanonicalDayMs(a.date);
  const bMs = parseCanonicalDayMs(b.date);
  if (aMs !== bMs) return aMs - bMs;
  const aOrder = typeof a.feedOrder === "number" ? a.feedOrder : -1;
  const bOrder = typeof b.feedOrder === "number" ? b.feedOrder : -1;
  if (aOrder !== bOrder) return bOrder - aOrder;
  const aLabel = String(a.name || a.pKey || "").toUpperCase();
  const bLabel = String(b.name || b.pKey || "").toUpperCase();
  return aLabel.localeCompare(bLabel);
};

export function extractChallengeSetterKeys(
  meta?: {
    leadSettersNormalized?: string[];
    assistantSettersNormalized?: string[];
    leadSetters?: string | string[];
    assistantsetters?: string | string[];
    setter?: string;
  } | null,
): Set<string> {
  const keys = new Set<string>();
  if (!meta) return keys;
  const addRaw = (raw: unknown) => {
    if (!raw) return;
    if (Array.isArray(raw)) {
      raw.forEach(addRaw);
      return;
    }
    getNormalizedNameList(String(raw)).forEach((k) => {
      if (k) keys.add(k);
    });
  };
  (meta.leadSettersNormalized || []).forEach((k) => {
    if (k) keys.add(normalizeName(k));
  });
  (meta.assistantSettersNormalized || []).forEach((k) => {
    if (k) keys.add(normalizeName(k));
  });
  addRaw(meta.leadSetters);
  addRaw(meta.assistantsetters);
  if (keys.size === 0 && meta.setter) {
    addRaw(meta.setter);
  }
  return keys;
}

/**
 * Extracts deduplicated repeater `feltLvl` votes (`1` vote per unique verified player)
 * excluding credited Lead & Assistant Setters of the Challenge, ordered oldest -> newest
 * so a player's most recent repeat-send vote wins regardless of newest-top `LIVE FEED` row order.
 */
export function collectChallengeConsensusVotes(
  runs: ReadonlyArray<{
    pKey?: string;
    name?: string;
    date?: string | null;
    feedOrder?: number;
    isInterim?: boolean;
    feltLvl?: unknown;
  }>,
  meta?: {
    leadSettersNormalized?: string[];
    assistantSettersNormalized?: string[];
    leadSetters?: string | string[];
    assistantsetters?: string | string[];
    setter?: string;
  } | null,
): number[] {
  const setterKeys = extractChallengeSetterKeys(meta);
  const ordered = [...(runs || [])].sort((a, b) => {
    const aMs = parseCanonicalDayMs(a?.date);
    const bMs = parseCanonicalDayMs(b?.date);
    const aDated = Number.isFinite(aMs);
    const bDated = Number.isFinite(bMs);
    if (aDated !== bDated) {
      // Undated legacy runs precede dated runs so a dated repeat-send vote always supersedes an undated vote
      return aDated ? 1 : -1;
    }
    if (aDated && bDated && aMs !== bMs) {
      return aMs - bMs;
    }
    const aOrder = typeof a?.feedOrder === "number" ? a.feedOrder : -1;
    const bOrder = typeof b?.feedOrder === "number" ? b.feedOrder : -1;
    return bOrder - aOrder;
  });

  const voteByPlayer = new Map<string, number>();
  for (const r of ordered) {
    if (!r || r.isInterim) continue;
    const playerKey = normalizeName(String(r.pKey || r.name || ""));
    if (!playerKey || isPlaceholderPlayer(String(r.name || playerKey))) continue;
    if (setterKeys.has(playerKey)) continue;
    const vote = sanitizeFeltLvl(r.feltLvl);
    if (vote !== null) {
      voteByPlayer.set(playerKey, vote);
    }
  }
  return Array.from(voteByPlayer.values());
}

export const calculateWofStats = (
  data: PlayerProfile[],
  atPerfs: Record<
    string,
    { city?: string; country?: string; label?: string; [key: string]: unknown }[]
  >,
  _lbAT: { M: Record<string, unknown>; F: Record<string, unknown> },
  _atMet: Record<string, PlayerProfile>,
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
          const skillKey = String(
            run.label || run.name || run.challenge || "",
          ).toUpperCase();
          const skillMeta = ((cMet && skillKey && cMet[skillKey]) || {}) as Record<
            string,
            unknown
          >;
          const city = String(run.city || skillMeta.city || "")
            .trim()
            .toUpperCase();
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
            return (
              parseCanonicalDayMs(a.latestRunDate) -
              parseCanonicalDayMs(b.latestRunDate)
            );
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
          .sort(
            (a, b) =>
              (b.firstSends || 0) - (a.firstSends || 0) || b.sends - a.sends,
          )
          .slice(0, 20),
        cities: [...qualifiedAthletes]
          .filter((a) => (a.cities || 0) > 0)
          .sort(
            (a, b) =>
              (b.cities || 0) - (a.cities || 0) ||
              (b.challenges || 0) - (a.challenges || 0) ||
              b.sends - a.sends,
          )
          .slice(0, 20),
        countries: [...qualifiedAthletes]
          .filter((a) => (a.countries || 0) > 0)
          .sort(
            (a, b) =>
              (b.countries || 0) - (a.countries || 0) ||
              (b.challenges || 0) - (a.challenges || 0) ||
              b.sends - a.sends,
          )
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
          .sort(
            (a, b) => (b.contributionScore || 0) - (a.contributionScore || 0),
          )
          .slice(0, 20),
      },
    };
  } catch (e) {
    console.error("HOF stats calculation failed", e);
    return null;
  }
};

export const isHtmlErrorPayload = (contentType: string, text: string): boolean => {
  const ct = (contentType || "").toLowerCase();
  const head = text.trimStart().slice(0, 48).toLowerCase();
  return (
    ct.includes("text/html") ||
    head.startsWith("<!doctype") ||
    head.startsWith("<html")
  );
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
  raw: {
    rM?: string | null;
    rF?: string | null;
    rLive?: string | null;
    rSet?: string | null;
  },
  computed: {
    data?: unknown[];
    masterSkillList?: unknown[];
    kpiStats?: {
      sends?: number;
      totalRuns?: number;
      totalSkills?: number;
      totalAthletes?: number;
    } | null;
  },
  previous?: {
    data?: unknown[];
    masterSkillList?: unknown[];
    kpiStats?: {
      sends?: number;
      totalRuns?: number;
      totalSkills?: number;
      totalAthletes?: number;
    } | null;
  } | null,
): FeedIntegrityResult => {
  const liveText = String(raw.rLive || "");
  const setText = String(raw.rSet || "");
  if (!liveText.trim() && !setText.trim()) {
    return { ok: false, reason: "Core LIVE and SETS feeds are both empty" };
  }
  if (isHtmlErrorPayload("", liveText) || isHtmlErrorPayload("", setText)) {
    return {
      ok: false,
      reason: "Upstream returned an HTML error page instead of CSV",
    };
  }

  const nextPlayers = Array.isArray(computed.data) ? computed.data.length : 0;
  const nextSkills = Array.isArray(computed.masterSkillList)
    ? computed.masterSkillList.length
    : 0;
  const nextRuns = Number(
    computed.kpiStats?.sends ?? computed.kpiStats?.totalRuns ?? 0,
  );

  if (nextPlayers === 0 && nextSkills === 0) {
    return {
      ok: false,
      reason: "Computed state produced 0 players and 0 challenges",
    };
  }

  if (previous) {
    const prevPlayers = Array.isArray(previous.data) ? previous.data.length : 0;
    const prevSkills = Array.isArray(previous.masterSkillList)
      ? previous.masterSkillList.length
      : 0;
    const prevRuns = Number(
      previous.kpiStats?.sends ?? previous.kpiStats?.totalRuns ?? 0,
    );

    if (prevPlayers >= 10 && nextPlayers < Math.floor(prevPlayers * 0.5)) {
      return {
        ok: false,
        reason: `Player count dropped sharply (${prevPlayers} -> ${nextPlayers})`,
      };
    }
    if (prevSkills >= 20 && nextSkills < Math.floor(prevSkills * 0.5)) {
      return {
        ok: false,
        reason: `Challenge count dropped sharply (${prevSkills} -> ${nextSkills})`,
      };
    }
    if (prevRuns >= 50 && nextRuns < Math.floor(prevRuns * 0.5)) {
      return {
        ok: false,
        reason: `Send count dropped sharply (${prevRuns} -> ${nextRuns})`,
      };
    }
  }

  return { ok: true };
};

export interface ProjectedSendImpact {
  scope?: "career" | "season";
  seasonLabel?: string;
  challengeLvl: number;
  isNewPlayer: boolean;
  priorChallenges: number;
  nextChallenges: number;
  priorPts: number;
  nextPts: number;
  ptsGain: number;
  hasExactScorecard: boolean;
  priorRating: number;
  nextRating: number;
  ratingDelta: number;
  wasQualified: boolean;
  willQualify: boolean;
  unlocksOfficialRank: boolean;
  entersTop10: boolean;
  top10FloorBefore: number | null;
}

/**
 * Pure Skill-Run Top-10 Rating, Points, and Qualification preview calculator
 * for a first send in Career or an Annual Season renewal on a rated Challenge (`LVL 1–100`).
 */
export function computeProjectedSendImpact(params: {
  challengeLvl?: number | null;
  alreadySent?: boolean;
  scope?: "career" | "season";
  seasonLabel?: string;
  playerStats?: {
    challenges?: number;
    sends?: number;
    pts?: number;
    rating?: number;
  } | null;
  existingChallengeScores?: ReadonlyArray<number> | null;
}): ProjectedSendImpact | null {
  const rawLvl = Number(params.challengeLvl ?? 0);
  if (!Number.isFinite(rawLvl) || rawLvl <= 0 || params.alreadySent) {
    return null;
  }
  const challengeLvl = Math.max(1, Math.min(100, Math.round(rawLvl)));
  const cleanScores = (params.existingChallengeScores || [])
    .map((n) => Number(n))
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => b - a);

  const isNewPlayer = !params.playerStats && cleanScores.length === 0;
  const priorChallenges = isNewPlayer
    ? 0
    : Math.max(
        Math.round(Number(params.playerStats?.challenges ?? 0)),
        cleanScores.length,
      );
  const nextChallenges = priorChallenges + 1;

  const priorPtsFromScores = cleanScores.reduce((acc, v) => acc + v, 0);
  const priorPts = isNewPlayer
    ? 0
    : Math.max(Number(params.playerStats?.pts ?? 0), priorPtsFromScores);
  const ptsGain = challengeLvl;
  const nextPts = priorPts + ptsGain;

  const wasQualified = priorChallenges >= QUALIFICATION_CHALLENGES_REQUIRED;
  const willQualify = nextChallenges >= QUALIFICATION_CHALLENGES_REQUIRED;
  const unlocksOfficialRank = !wasQualified && willQualify;

  const hasExactScorecard =
    isNewPlayer || priorChallenges === 0 || cleanScores.length > 0;

  let priorRating = isNewPlayer ? 0 : Number(params.playerStats?.rating ?? 0);
  let nextRating = priorRating;
  let entersTop10 = false;
  let top10FloorBefore: number | null = null;

  if (hasExactScorecard) {
    priorRating =
      cleanScores.length > 0 ? computePlayerRatingFromScores(cleanScores) : 0;
    nextRating = computePlayerRatingFromScores([...cleanScores, challengeLvl]);
    if (cleanScores.length < RATING_SCORECARD_SLOTS) {
      entersTop10 = true;
    } else {
      top10FloorBefore = cleanScores[RATING_SCORECARD_SLOTS - 1] ?? null;
      entersTop10 =
        top10FloorBefore !== null ? challengeLvl > top10FloorBefore : false;
    }
  } else if (!wasQualified && priorChallenges > 0 && priorPts > 0) {
    // Directory-snapshot fallback for <10 challenge unranked players before per-challenge detail finishes hydrating
    nextRating = (priorPts + challengeLvl) / nextChallenges;
    entersTop10 = true;
  }

  const ratingDelta = nextRating - priorRating;

  return {
    scope: params.scope ?? "career",
    ...(params.seasonLabel ? { seasonLabel: params.seasonLabel } : {}),
    challengeLvl,
    isNewPlayer,
    priorChallenges,
    nextChallenges,
    priorPts,
    nextPts,
    ptsGain,
    hasExactScorecard,
    priorRating,
    nextRating,
    ratingDelta,
    wasQualified,
    willQualify,
    unlocksOfficialRank,
    entersTop10,
    top10FloorBefore,
  };
}

export interface Top10ScorecardSummary {
  hasCutoff: boolean;
  top10Keys: Set<string>;
  top10Average: number;
  ceilingLvl: number | null;
  floorLvl: number | null;
  ratedCount: number;
}

export function resolveRunScorecardKey(item: Record<string, unknown>): string {
  return String(item?.pKey || item?.label || item?.challenge || item?.name || "")
    .trim()
    .toUpperCase();
}

/**
 * Deterministic comparator matching PlayerDetails default `LEVEL ↓` ordering:
 * higher Challenge LVL first, then dated before undated, then newer date first,
 * then canonical challenge key ascending so ties at slot #10 never split inconsistently.
 */
export function comparePlayerSendsByLevelDesc(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): number {
  const aPts = Number(a?.pts ?? a?.skillPoints ?? a?.points ?? 0);
  const bPts = Number(b?.pts ?? b?.skillPoints ?? b?.points ?? 0);
  if (bPts !== aPts) return bPts - aPts;

  const aParsed = a?.date ? parseCalendarDate(String(a.date))?.getTime() : undefined;
  const bParsed = b?.date ? parseCalendarDate(String(b.date))?.getTime() : undefined;
  const aHasDate = typeof aParsed === "number" && !Number.isNaN(aParsed) && aParsed > 0;
  const bHasDate = typeof bParsed === "number" && !Number.isNaN(bParsed) && bParsed > 0;

  if (aHasDate && !bHasDate) return -1;
  if (!aHasDate && bHasDate) return 1;
  if (aHasDate && bHasDate && bParsed !== aParsed) {
    return bParsed - aParsed;
  }
  return resolveRunScorecardKey(a).localeCompare(resolveRunScorecardKey(b));
}

/**
 * Computes which unique rated Challenges (`LVL > 0`) form a player's Top-10 Rating
 * scorecard for a division (`ALL-TIME` or active season), independent of view sort
 * or location filters. `hasCutoff` activates only when the player has a full 10-slot
 * rated scorecard AND additional sends sitting outside the Top 10.
 */
export function computeTop10ScorecardSummary(
  runs: ReadonlyArray<Record<string, unknown>>,
): Top10ScorecardSummary {
  if (!Array.isArray(runs) || runs.length === 0) {
    return {
      hasCutoff: false,
      top10Keys: new Set<string>(),
      top10Average: 0,
      ceilingLvl: null,
      floorLvl: null,
      ratedCount: 0,
    };
  }

  const ordered = [...runs].sort(comparePlayerSendsByLevelDesc);
  const seenKeys = new Set<string>();
  const uniqueRuns: Record<string, unknown>[] = [];
  for (const run of ordered) {
    const key = resolveRunScorecardKey(run);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    uniqueRuns.push(run);
  }

  const ratedRuns = uniqueRuns.filter((r) => {
    const pts = Number(r?.pts ?? r?.skillPoints ?? r?.points ?? 0);
    return Number.isFinite(pts) && pts > 0;
  });

  const ratedCount = ratedRuns.length;
  const top10 = ratedRuns.slice(0, RATING_SCORECARD_SLOTS);
  const top10Scores = top10.map((r) =>
    Number(r?.pts ?? r?.skillPoints ?? r?.points ?? 0),
  );
  const top10Average =
    top10Scores.length > 0
      ? top10Scores.reduce((sum, v) => sum + v, 0) / top10Scores.length
      : 0;
  const ceilingLvl =
    top10Scores.length > 0 ? Math.round(top10Scores[0]) : null;
  const floorLvl =
    top10Scores.length >= RATING_SCORECARD_SLOTS
      ? Math.round(top10Scores[RATING_SCORECARD_SLOTS - 1])
      : null;

  const hasCutoff =
    ratedCount >= RATING_SCORECARD_SLOTS &&
    uniqueRuns.length > RATING_SCORECARD_SLOTS;

  const top10Keys = new Set<string>();
  if (hasCutoff) {
    for (const run of top10) {
      top10Keys.add(resolveRunScorecardKey(run));
    }
  }

  return {
    hasCutoff,
    top10Keys,
    top10Average,
    ceilingLvl,
    floorLvl,
    ratedCount,
  };
}

export interface NextRankUpPlan {
  rivalName: string;
  rivalPKey: string;
  rivalRank: number;
  rivalRating: number;
  playerRank: number;
  playerRating: number;
  ratingGap: number;
  lowestTop10Score: number;
  minLvlToOvertake: number;
  targetLvl: number;
  clearsRivalInOneSend: boolean;
  projectedRatingAfterTarget: number;
  projectedRatingGain: number;
  remainingGapAfterTarget: number;
}

/**
 * Computes the Skill-Run-native "Next Rank Up" target for a qualified player (`10+`
 * unique challenges, ranked `#2+` in their division). Uses exact Top-10 mean math and
 * guards against unrealistic single-send leaps (`> max(playerMax + 15, floor + 10)` or `> 100`)
 * by falling back to a realistic first-step LVL target.
 */
export function computeNextRankUpPlan(params: {
  player: PlayerProfile | null | undefined;
  divisionPlayers: ReadonlyArray<PlayerProfile | { isDivider?: boolean }> | null | undefined;
  uniqueScores: ReadonlyArray<number> | null | undefined;
}): NextRankUpPlan | null {
  const { player, divisionPlayers, uniqueScores } = params;
  if (!player || !divisionPlayers || divisionPlayers.length < 2) return null;

  const rawRank = Number(player.currentRank);
  if (!Number.isFinite(rawRank) || rawRank <= 1) return null;

  const cleanScores = (uniqueScores || [])
    .map((n) => Number(n))
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => b - a);

  if (cleanScores.length < RATING_SCORECARD_SLOTS) return null;

  const top10 = cleanScores.slice(0, RATING_SCORECARD_SLOTS);
  const top10Sum = top10.reduce((sum, v) => sum + v, 0);
  const lowestTop10Score = Math.round(top10[RATING_SCORECARD_SLOTS - 1]);
  const playerMaxSentLvl = Math.round(top10[0]);
  if (lowestTop10Score >= 100) return null;

  const realQualified = divisionPlayers.filter(
    (entry): entry is PlayerProfile =>
      Boolean(entry) &&
      !("isDivider" in entry && entry.isDivider) &&
      !isPlaceholderPlayer((entry as PlayerProfile).name) &&
      Number((entry as PlayerProfile).currentRank) >= 1,
  );

  const playerNormKey = normalizeName(player.pKey || player.name);
  const playerIdx = realQualified.findIndex(
    (entry) =>
      normalizeName(entry.pKey || entry.name) === playerNormKey ||
      (entry.pKey && player.pKey && entry.pKey === player.pKey),
  );
  if (playerIdx <= 0) return null;

  const rival = realQualified[playerIdx - 1];
  if (!rival) return null;

  const rivalRank = Number(rival.currentRank);
  if (!Number.isFinite(rivalRank) || rivalRank < 1) return null;

  const playerRating = top10Sum / RATING_SCORECARD_SLOTS;
  const rivalRating = Number(rival.rating ?? 0);
  if (!Number.isFinite(rivalRating) || rivalRating <= 0) return null;

  const ratingGap = Math.max(0, rivalRating - playerRating);
  // Replacing lowestTop10Score with integer L gives (top10Sum - lowestTop10Score + L) / 10.
  // Require strict rating overtake (+1e-5 margin in sum space) so rank-up is guaranteed regardless of tiebreakers.
  const exactSumDeltaNeeded = Math.max(0, rivalRating * RATING_SCORECARD_SLOTS - top10Sum);
  const minLvlToOvertake = Math.floor(lowestTop10Score + exactSumDeltaNeeded + 1e-5) + 1;

  const ratingAnchoredMaxLvl = Math.round(playerRating) + 15;
  const realisticMaxLvl = Math.min(
    100,
    ratingAnchoredMaxLvl,
    Math.max(playerMaxSentLvl + 15, lowestTop10Score + 10),
  );
  const clearsRivalInOneSend =
    minLvlToOvertake <= 100 && minLvlToOvertake <= realisticMaxLvl;

  const stepMaxLvl = Math.min(
    Math.round(playerRating) + 10,
    playerMaxSentLvl + 10,
  );
  const targetLvl = clearsRivalInOneSend
    ? minLvlToOvertake
    : Math.min(
        100,
        Math.max(
          lowestTop10Score + 1,
          Math.min(stepMaxLvl, minLvlToOvertake),
        ),
      );

  if (targetLvl <= lowestTop10Score || targetLvl > 100) return null;

  const projectedRatingAfterTarget =
    (top10Sum - lowestTop10Score + targetLvl) / RATING_SCORECARD_SLOTS;
  const projectedRatingGain = Math.max(0, projectedRatingAfterTarget - playerRating);
  const remainingGapAfterTarget = Math.max(
    0,
    rivalRating - projectedRatingAfterTarget,
  );

  return {
    rivalName: rival.name,
    rivalPKey: rival.pKey || rival.name,
    rivalRank,
    rivalRating,
    playerRank: rawRank,
    playerRating,
    ratingGap,
    lowestTop10Score,
    minLvlToOvertake,
    targetLvl,
    clearsRivalInOneSend,
    projectedRatingAfterTarget,
    projectedRatingGain,
    remainingGapAfterTarget,
  };
}

export interface InferredHomeTurf {
  cityKey: string | null;
  cityLabel: string | null;
  countryKey: string | null;
}

const normalizeCityToken = (raw: unknown): string => {
  const clean = normalizeForSearch(String(raw || ""))
    .replace(/[^a-z0-9\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
  if (
    !clean ||
    clean === "UNKNOWN" ||
    clean === "NONE" ||
    clean === "NA" ||
    clean === "N A" ||
    clean === "UNAFFILIATED"
  ) {
    return "";
  }
  return clean;
};

/**
 * Infers a player's primary home city and country from their verified send history
 * (`atPerfs` joined against `cMet`), falling back to profile country/location metadata
 * when GPS or a coarse home anchor is unavailable.
 */
export function inferPlayerHomeTurf(params: {
  player?: Pick<PlayerProfile, "countryName" | "location"> | null;
  playerPerfs?: ReadonlyArray<Record<string, unknown>> | null;
  cMet?: Record<string, SkillData> | null;
}): InferredHomeTurf {
  const { player, playerPerfs, cMet } = params;
  const cityCounts = new Map<string, { count: number; label: string }>();
  const countryCounts = new Map<string, number>();

  const perfs = Array.isArray(playerPerfs) ? playerPerfs : [];
  for (const run of perfs) {
    if (!run) continue;
    const skillKey = String(
      run.label || run.name || run.challenge || run.pKey || "",
    )
      .trim()
      .toUpperCase();
    const meta = (skillKey && cMet?.[skillKey]) || undefined;
    const rawCity = String(run.city || meta?.city || "").trim();
    const cityKey = normalizeCityToken(rawCity);
    if (cityKey) {
      const prev = cityCounts.get(cityKey);
      cityCounts.set(cityKey, {
        count: (prev?.count || 0) + 1,
        label: prev?.label || rawCity.toUpperCase(),
      });
    }
    const countryKey = normalizeCountryKey(
      String(run.country || meta?.country || ""),
    );
    if (countryKey) {
      countryCounts.set(countryKey, (countryCounts.get(countryKey) || 0) + 1);
    }
  }

  let bestCity: { key: string; label: string; count: number } | null = null;
  for (const [key, entry] of cityCounts.entries()) {
    if (
      !bestCity ||
      entry.count > bestCity.count ||
      (entry.count === bestCity.count && key.localeCompare(bestCity.key) < 0)
    ) {
      bestCity = { key, label: entry.label, count: entry.count };
    }
  }

  // Require >= 2 sends in a city when the player has multiple sends so a 1-off travel clip doesn't hijack home city
  const minCitySends = perfs.length >= 2 ? 2 : 1;
  let cityKey =
    bestCity && bestCity.count >= minCitySends ? bestCity.key : null;
  let cityLabel =
    bestCity && bestCity.count >= minCitySends ? bestCity.label : null;

  if (!cityKey && player?.location) {
    const locParts = String(player.location)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (locParts.length >= 2) {
      const candidateCity = normalizeCityToken(locParts[0]);
      if (candidateCity) {
        cityKey = candidateCity;
        cityLabel = locParts[0].toUpperCase();
      }
    }
  }

  let bestCountry: { key: string; count: number } | null = null;
  for (const [key, count] of countryCounts.entries()) {
    if (
      !bestCountry ||
      count > bestCountry.count ||
      (count === bestCountry.count && key.localeCompare(bestCountry.key) < 0)
    ) {
      bestCountry = { key, count };
    }
  }

  const fallbackCountry = normalizeCountryKey(
    String(player?.countryName || player?.location || ""),
  );
  const countryKey = bestCountry?.key || fallbackCountry || null;

  return { cityKey, cityLabel, countryKey };
}

export type OpportunityGeoSource =
  | "nearby"
  | "home_city"
  | "home_country"
  | "global";

export type OpportunityGoalKind =
  | "overtake"
  | "step"
  | "upgrade"
  | "qualify";

export interface OpportunityChallengePlan {
  skill: SkillData;
  lvl: number;
  ratingDelta: number;
  ptsGain: number;
  goalKind: OpportunityGoalKind;
  geoSource: OpportunityGeoSource;
  distanceKm: number | null;
  approximateDistance: boolean;
  locationBadge: string;
  videoUrl: string | null;
}

/**
 * Selects the single highest-leverage unsent Challenge for a pinned player using
 * Skill Run's discrete Pass/Fail Top-10 Rating & 10-Challenge Qualification math:
 * 1. Cascades across `nearby (<= 150 km GPS/anchor)` -> `inferred home city` ->
 *    `inferred home country` -> `global catalog`.
 * 2. Ranked `#2+` players prioritize unsent Challenges that clear `nextRankUp.targetLvl`
 *    with minimum overshoot (preferring proven, nearby lines), falling back to any
 *    Top-10 upgrade (`lvl > lowestTop10Score`) when no local target reaches `targetLvl`.
 * 3. Unranked (`< 10` unique Challenges) players prioritize sweet-spot achievable levels
 *    near their current median LVL to advance toward official rank qualification.
 */
export function selectBestOpportunityChallenge(params: {
  player: PlayerProfile | null | undefined;
  masterSkillList: ReadonlyArray<SkillData> | null | undefined;
  cleared: ReadonlySet<string>;
  uniqueScores: ReadonlyArray<number>;
  nextRankUp?: NextRankUpPlan | null;
  effectiveCoords?: [number, number] | null;
  isApproximateAnchor?: boolean;
  playerPerfs?: ReadonlyArray<Record<string, unknown>> | null;
  cMet?: Record<string, SkillData> | null;
  nearbyRadiusKm?: number;
}): OpportunityChallengePlan | null {
  const {
    player,
    masterSkillList,
    cleared,
    uniqueScores,
    nextRankUp,
    effectiveCoords,
    isApproximateAnchor = false,
    playerPerfs,
    cMet,
    nearbyRadiusKm = 150,
  } = params;

  if (!player || !Array.isArray(masterSkillList) || masterSkillList.length === 0) {
    return null;
  }

  const cleanScores = [...(uniqueScores || [])]
    .map((n) => Number(n))
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => b - a);

  const uniqueCount = Math.max(
    Number(player.challenges || 0),
    cleared.size,
    cleanScores.length,
  );
  const remainingToQualify = Math.max(
    0,
    QUALIFICATION_CHALLENGES_REQUIRED - uniqueCount,
  );
  const upgradeMetrics = computeRatingUpgradeMetrics(cleanScores);
  const achievableBand = computeAchievableUpgradeBand(cleanScores);
  const currentMean =
    cleanScores.length > 0 ? computePlayerRatingFromScores(cleanScores) : 0;

  const hasValidOrigin = isValidCoordPair(effectiveCoords);
  const turf = inferPlayerHomeTurf({ player, playerPerfs, cMet });

  interface EvaluatedCandidate {
    skill: SkillData;
    lvl: number;
    ratingDelta: number;
    distanceKm: number | null;
    communitySends: number;
    cityKey: string;
    cityDisplay: string;
    countryKey: string;
    countryDisplay: string;
    videoUrl: string | null;
  }

  const candidates: EvaluatedCandidate[] = [];
  for (const s of masterSkillList) {
    if (!s || s.isDivider || !s.name) continue;
    const upper = String(s.name).trim().toUpperCase();
    if (!upper || cleared.has(upper)) continue;
    const lvl = Math.round(getSkillRating(s));
    if (lvl < 1 || lvl > 100) continue;

    const distanceKm =
      hasValidOrigin && isValidCoordPair(s.parsedCoords)
        ? computeDistanceKm(effectiveCoords!, s.parsedCoords!)
        : null;

    const ratingDelta =
      cleanScores.length >= RATING_SCORECARD_SLOTS
        ? upgradeMetrics.simulateNewSendDelta(lvl)
        : Math.max(
            0,
            computePlayerRatingFromScores([...cleanScores, lvl]) - currentMean,
          );

    const rawCity = String(s.city || "").trim();
    const rawCountry = String(s.country || "").trim();
    const rawVideo = String(s.firstRunVideoUrl || s.demoVideo || "").trim();
    candidates.push({
      skill: s,
      lvl,
      ratingDelta,
      distanceKm:
        distanceKm !== null && Number.isFinite(distanceKm) ? distanceKm : null,
      communitySends: Math.max(
        0,
        Math.round(Number(s.totalAllTimeRuns ?? s.totalRuns ?? 0)),
      ),
      cityKey: normalizeCityToken(rawCity),
      cityDisplay: rawCity.toUpperCase(),
      countryKey: normalizeCountryKey(rawCountry),
      countryDisplay: rawCountry.toUpperCase(),
      videoUrl: isSafeHttpUrl(rawVideo) ? rawVideo : null,
    });
  }

  if (candidates.length === 0) return null;

  const bucketize = (
    pool: EvaluatedCandidate[],
  ): Array<{ source: OpportunityGeoSource; items: EvaluatedCandidate[] }> => {
    const nearby: EvaluatedCandidate[] = [];
    const homeCity: EvaluatedCandidate[] = [];
    const homeCountry: EvaluatedCandidate[] = [];

    for (const c of pool) {
      if (c.distanceKm !== null && c.distanceKm <= nearbyRadiusKm) {
        nearby.push(c);
      }
      if (turf.cityKey && c.cityKey === turf.cityKey) {
        homeCity.push(c);
      }
      if (turf.countryKey && c.countryKey === turf.countryKey) {
        homeCountry.push(c);
      }
    }

    const tiers: Array<{
      source: OpportunityGeoSource;
      items: EvaluatedCandidate[];
    }> = [];
    if (nearby.length > 0) tiers.push({ source: "nearby", items: nearby });
    if (homeCity.length > 0) tiers.push({ source: "home_city", items: homeCity });
    if (homeCountry.length > 0) {
      tiers.push({ source: "home_country", items: homeCountry });
    }
    tiers.push({ source: "global", items: pool });
    return tiers;
  };

  const formatBadge = (
    c: EvaluatedCandidate,
    source: OpportunityGeoSource,
  ): string => {
    if (c.distanceKm !== null && (source === "nearby" || c.distanceKm <= 500)) {
      return `${isApproximateAnchor ? "~" : ""}${c.distanceKm.toFixed(2)} KM`;
    }
    if (c.cityDisplay && c.cityDisplay !== "UNKNOWN") {
      return c.cityDisplay;
    }
    if (c.countryDisplay && c.countryDisplay !== "UNKNOWN") {
      return c.countryDisplay;
    }
    return "GLOBAL";
  };

  const toPlan = (
    chosen: EvaluatedCandidate,
    goalKind: OpportunityGoalKind,
    geoSource: OpportunityGeoSource,
  ): OpportunityChallengePlan => ({
    skill: chosen.skill,
    lvl: chosen.lvl,
    ratingDelta: chosen.ratingDelta,
    ptsGain: chosen.lvl,
    goalKind,
    geoSource,
    distanceKm: chosen.distanceKm,
    approximateDistance: isApproximateAnchor,
    locationBadge: formatBadge(chosen, geoSource),
    videoUrl: chosen.videoUrl,
  });

  // Case 1: Unranked player (< 10 unique Challenges) — guide toward qualification sweet spot
  if (remainingToQualify > 0) {
    const isZeroSendNewcomer = uniqueCount === 0 || cleanScores.length === 0;
    const idealLvl = achievableBand.sweetSpotLvl;

    const tiers = bucketize(candidates);
    const pickFromPool = (pool: EvaluatedCandidate[]): EvaluatedCandidate | null => {
      if (pool.length === 0) return null;
      const sorted = [...pool].sort((a, b) => {
        const scoreA =
          Math.abs(a.lvl - idealLvl) * 1.4 +
          (a.distanceKm !== null ? Math.min(a.distanceKm, 200) * 0.2 : 0) -
          Math.min(a.communitySends, 25) * 0.35;
        const scoreB =
          Math.abs(b.lvl - idealLvl) * 1.4 +
          (b.distanceKm !== null ? Math.min(b.distanceKm, 200) * 0.2 : 0) -
          Math.min(b.communitySends, 25) * 0.35;
        if (Math.abs(scoreA - scoreB) > 1e-6) return scoreA - scoreB;
        return String(a.skill.name).localeCompare(String(b.skill.name));
      });
      return sorted[0] || null;
    };

    // For 0-send newcomers, cascade outward across nearby -> city -> country -> global
    // looking for ENTRY/CORE/low-SOLID (<= LVL 49) starter lines first so a newcomer
    // in a city that only has HARD/APEX (LVL 60+) lines isn't told to start on LVL 80.
    if (isZeroSendNewcomer) {
      for (const tier of tiers) {
        const starterItems = tier.items.filter((c) => c.lvl <= 49);
        const chosen = pickFromPool(starterItems);
        if (chosen) {
          return toPlan(chosen, "qualify", tier.source);
        }
      }
    }

    for (const tier of tiers) {
      const withinBand = tier.items.filter(
        (c) =>
          c.lvl >= achievableBand.minUpgradeLvl &&
          c.lvl <= achievableBand.achievableMaxLvl,
      );
      const activeItems = withinBand.length > 0 ? withinBand : tier.items;
      const chosen = pickFromPool(activeItems);
      if (chosen) {
        return toPlan(chosen, "qualify", tier.source);
      }
    }
    return null;
  }

  // Cases 2 & 3: Ranked player (10+ unique Challenges).
  // Evaluate geographic tiers nearby -> home_city -> home_country -> global FIRST,
  // keeping recommendations inside the athlete's achievable LVL ceiling (`achievableMaxLvl`)
  // rather than suggesting unrealistic LVL 90 leaps to a 65-rated player or flying abroad
  // when a local achievable upgrade exists.
  const { achievableMaxLvl, sweetSpotLvl } = achievableBand;
  const allGeoTiers = bucketize(candidates);

  for (const tier of allGeoTiers) {
    // 1. Achievable rival overtake / calibrated step target in this geo tier
    if (nextRankUp && nextRankUp.targetLvl <= achievableMaxLvl) {
      const achievableRivalItems = tier.items.filter(
        (c) => c.lvl >= nextRankUp.targetLvl && c.lvl <= achievableMaxLvl,
      );
      if (achievableRivalItems.length > 0) {
        const overtakeItems =
          nextRankUp.clearsRivalInOneSend &&
          nextRankUp.minLvlToOvertake <= achievableMaxLvl
            ? achievableRivalItems.filter(
                (c) => c.lvl >= nextRankUp.minLvlToOvertake,
              )
            : [];
        const activeItems =
          overtakeItems.length > 0 ? overtakeItems : achievableRivalItems;
        const floorTarget =
          overtakeItems.length > 0
            ? nextRankUp.minLvlToOvertake
            : nextRankUp.targetLvl;

        const sorted = [...activeItems].sort((a, b) => {
          const overshootA = Math.max(0, a.lvl - floorTarget);
          const overshootB = Math.max(0, b.lvl - floorTarget);
          const scoreA =
            overshootA * 2.2 +
            (a.distanceKm !== null ? Math.min(a.distanceKm, 200) * 0.18 : 0) -
            Math.min(a.communitySends, 25) * 0.3;
          const scoreB =
            overshootB * 2.2 +
            (b.distanceKm !== null ? Math.min(b.distanceKm, 200) * 0.18 : 0) -
            Math.min(b.communitySends, 25) * 0.3;
          if (Math.abs(scoreA - scoreB) > 1e-6) return scoreA - scoreB;
          return String(a.skill.name).localeCompare(String(b.skill.name));
        });

        if (sorted[0]) {
          const chosen = sorted[0];
          const kind: OpportunityGoalKind =
            nextRankUp.clearsRivalInOneSend &&
            chosen.lvl >= nextRankUp.minLvlToOvertake
              ? "overtake"
              : "step";
          return toPlan(chosen, kind, tier.source);
        }
      }
    }

    // 2. Achievable rating upgrade in this geo tier (calibrated near athlete's level, NEVER sorted highest-LVL-first)
    const achievableUpgrades = tier.items.filter(
      (c) =>
        c.lvl >= upgradeMetrics.minLvlToRaiseRating &&
        c.lvl <= achievableMaxLvl &&
        c.ratingDelta > 1e-6,
    );
    if (achievableUpgrades.length > 0) {
      const sorted = [...achievableUpgrades].sort((a, b) => {
        const levelFitA = Math.abs(a.lvl - sweetSpotLvl);
        const levelFitB = Math.abs(b.lvl - sweetSpotLvl);
        const scoreA =
          levelFitA * 1.6 +
          (a.distanceKm !== null ? Math.min(a.distanceKm, 200) * 0.2 : 0) -
          Math.min(a.communitySends, 25) * 0.25;
        const scoreB =
          levelFitB * 1.6 +
          (b.distanceKm !== null ? Math.min(b.distanceKm, 200) * 0.2 : 0) -
          Math.min(b.communitySends, 25) * 0.25;
        if (Math.abs(scoreA - scoreB) > 1e-6) return scoreA - scoreB;
        if (a.distanceKm !== null && b.distanceKm !== null) {
          if (Math.abs(a.distanceKm - b.distanceKm) > 0.05) {
            return a.distanceKm - b.distanceKm;
          }
        }
        if (b.communitySends !== a.communitySends) {
          return b.communitySends - a.communitySends;
        }
        return String(a.skill.name).localeCompare(String(b.skill.name));
      });
      if (sorted[0]) {
        return toPlan(
          sorted[0],
          nextRankUp ? "step" : "upgrade",
          tier.source,
        );
      }
    }
  }

  // Last-resort fallback only when zero challenges <= achievableMaxLvl remain unsent anywhere:
  // choose the smallest overshoot above achievableMaxLvl (never highest LVL first).
  const stretchPool = candidates.filter(
    (c) =>
      c.lvl >= upgradeMetrics.minLvlToRaiseRating && c.ratingDelta > 1e-6,
  );
  if (stretchPool.length > 0) {
    for (const tier of bucketize(stretchPool)) {
      const sorted = [...tier.items].sort((a, b) => {
        if (a.lvl !== b.lvl) return a.lvl - b.lvl;
        if (a.distanceKm !== null && b.distanceKm !== null) {
          if (Math.abs(a.distanceKm - b.distanceKm) > 0.05) {
            return a.distanceKm - b.distanceKm;
          }
        }
        if (b.communitySends !== a.communitySends) {
          return b.communitySends - a.communitySends;
        }
        return String(a.skill.name).localeCompare(String(b.skill.name));
      });
      if (sorted[0]) {
        const chosen = sorted[0];
        const kind: OpportunityGoalKind =
          nextRankUp &&
          nextRankUp.clearsRivalInOneSend &&
          chosen.lvl >= nextRankUp.minLvlToOvertake
            ? "overtake"
            : nextRankUp
              ? "step"
              : "upgrade";
        return toPlan(chosen, kind, tier.source);
      }
    }
  }

  return null;
}

export interface AchievableUpgradeBand {
  minUpgradeLvl: number;
  sweetSpotLvl: number;
  achievableMaxLvl: number;
}

/**
 * Computes an athlete's realistic next-send LVL window from their sent challenge scores
 * so coach tips and nearby upgrade callouts recommend actionable challenges close to the
 * athlete's current level rather than extreme +25 LVL reaches (e.g. LVL 90 for a 65-rated player).
 */
export function computeAchievableUpgradeBand(
  uniqueScores: ReadonlyArray<number>,
): AchievableUpgradeBand {
  const clean = uniqueScores
    .map((n) => Number(n))
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => b - a);

  if (clean.length === 0) {
    return { minUpgradeLvl: 1, sweetSpotLvl: 25, achievableMaxLvl: 49 };
  }

  const currentMean = computePlayerRatingFromScores(clean);
  if (clean.length < RATING_SCORECARD_SLOTS) {
    const median = clean[Math.floor(clean.length / 2)];
    const sweetSpotLvl = Math.max(15, Math.min(72, Math.round(median)));
    return {
      minUpgradeLvl: Math.max(1, sweetSpotLvl - 18),
      sweetSpotLvl,
      achievableMaxLvl: Math.min(100, sweetSpotLvl + 12),
    };
  }

  const playerMaxSentLvl = Math.round(clean[0]);
  const lowestTop10Score = Math.round(clean[RATING_SCORECARD_SLOTS - 1]);
  const minUpgradeLvl = Math.min(100, Math.max(1, lowestTop10Score + 1));
  const sweetSpotLvl = Math.min(
    100,
    Math.max(minUpgradeLvl, Math.round(currentMean + 4)),
  );
  const achievableMaxLvl = Math.min(
    100,
    Math.max(
      minUpgradeLvl + 4,
      Math.round(currentMean) + 12,
      Math.min(playerMaxSentLvl + 4, Math.round(currentMean) + 15),
    ),
  );

  return { minUpgradeLvl, sweetSpotLvl, achievableMaxLvl };
}

export interface ChallengeSendImpact {
  playerName: string;
  isCleared: boolean;
  delta: number;
  ptsGain: number;
  uniqueBefore: number;
  uniqueAfter: number;
  currentRank: number | "UR";
  projectedRank: number | "UR";
  rankGain: number;
  qualifiesOnSend: boolean;
}

/**
 * Deterministic Pass/Fail projection for what sending a fixed-LVL Challenge
 * does to a pinned player's Top-10 Rating, Total Points, Qualification progress,
 * and numerical Rank in the active division (`AGENTS.md` §4 tiebreakers).
 */
export function computeChallengeSendImpact(params: {
  player: PlayerProfile | null | undefined;
  divisionPool: ReadonlyArray<PlayerProfile> | null | undefined;
  cleared: ReadonlySet<string>;
  uniqueScores: ReadonlyArray<number>;
  challengeName: string;
  challengeLvl: number;
}): ChallengeSendImpact | null {
  const {
    player,
    divisionPool,
    cleared,
    uniqueScores,
    challengeName,
    challengeLvl,
  } = params;

  if (!player || !player.name) return null;
  const upper = String(challengeName || "").trim().toUpperCase();
  const lvl = Math.max(0, Math.round(Number(challengeLvl || 0)));

  const cleanScores = [...(uniqueScores || [])]
    .map((n) => Number(n))
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => b - a);

  const uniqueBefore = Math.max(
    Number(player.challenges || 0),
    cleared.size,
    cleanScores.length,
  );
  const isCleared = Boolean(upper && cleared.has(upper));
  const playerKey = player.pKey || normalizeName(player.name);

  const qualifiedRivals: PlayerProfile[] = [];
  for (const r of divisionPool || []) {
    if (!r || r.isDivider || !r.name || isPlaceholderPlayer(r.name)) continue;
    if (matchesPlayerIdentity(r, playerKey)) continue;
    if (Number(r.challenges || 0) >= QUALIFICATION_CHALLENGES_REQUIRED) {
      qualifiedRivals.push(r);
    }
  }

  const countRivalsAhead = (
    rating: number,
    pts: number,
    sends: number,
    isNewSendToday: boolean,
    existingDateStr?: Date | string | null,
  ): number => {
    const playerDayMs = isNewSendToday
      ? Number.POSITIVE_INFINITY
      : parseCanonicalDayMs(existingDateStr);
    let ahead = 0;
    for (const r of qualifiedRivals) {
      const rRating = Number(r.rating || 0);
      if (Math.abs(rRating - rating) > 1e-6) {
        if (rRating > rating) ahead++;
        continue;
      }
      const rPts = Number(r.pts || 0);
      if (Math.abs(rPts - pts) > 1e-6) {
        if (rPts > pts) ahead++;
        continue;
      }
      const rSends = Number(r.sends || 0);
      if (rSends !== sends) {
        if (rSends > sends) ahead++;
        continue;
      }
      const rDayMs = parseCanonicalDayMs(r.latestRunDate);
      if (rDayMs < playerDayMs) {
        ahead++;
      }
    }
    return ahead;
  };

  const currentRating =
    cleanScores.length > 0
      ? computePlayerRatingFromScores(cleanScores)
      : Number(player.rating || 0);
  const currentPts = Number(player.pts || 0);
  const currentSends = Number(player.sends || 0);
  const explicitRank = Number(player.currentRank ?? player.rank);
  const currentRank: number | "UR" =
    uniqueBefore >= QUALIFICATION_CHALLENGES_REQUIRED
      ? Number.isFinite(explicitRank) && explicitRank >= 1
        ? explicitRank
        : 1 +
          countRivalsAhead(
            currentRating,
            currentPts,
            currentSends,
            false,
            player.latestRunDate,
          )
      : "UR";

  if (isCleared || lvl <= 0) {
    return {
      playerName: player.name,
      isCleared,
      delta: 0,
      ptsGain: 0,
      uniqueBefore,
      uniqueAfter: uniqueBefore,
      currentRank,
      projectedRank: currentRank,
      rankGain: 0,
      qualifiesOnSend: false,
    };
  }

  const uniqueAfter = uniqueBefore + 1;
  const upgrade = computeRatingUpgradeMetrics(cleanScores);
  const projectedRating =
    cleanScores.length >= RATING_SCORECARD_SLOTS
      ? currentRating + upgrade.simulateNewSendDelta(lvl)
      : computePlayerRatingFromScores([...cleanScores, lvl]);
  const delta =
    cleanScores.length >= RATING_SCORECARD_SLOTS
      ? upgrade.simulateNewSendDelta(lvl)
      : Math.max(0, projectedRating - currentRating);
  const projectedPts = currentPts + lvl;
  const projectedSends = currentSends + 1;

  const projectedRank: number | "UR" =
    uniqueAfter >= QUALIFICATION_CHALLENGES_REQUIRED
      ? 1 +
        countRivalsAhead(
          projectedRating,
          projectedPts,
          projectedSends,
          true,
          null,
        )
      : "UR";

  const qualifiesOnSend =
    currentRank === "UR" && typeof projectedRank === "number";
  const rankGain =
    typeof currentRank === "number" && typeof projectedRank === "number"
      ? Math.max(0, currentRank - projectedRank)
      : 0;

  return {
    playerName: player.name,
    isCleared: false,
    delta,
    ptsGain: lvl,
    uniqueBefore,
    uniqueAfter,
    currentRank,
    projectedRank,
    rankGain,
    qualifiesOnSend,
  };
}



