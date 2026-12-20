import type {
  PlayerProfile,
  SetterProfile,
  SkillData,
} from "../types.ts";
import {
  QUALIFICATION_CHALLENGES_REQUIRED,
  RATING_SCORECARD_SLOTS,
  computePlayerRatingFromScores,
  getNormalizedNameList,
  isPlaceholderPlayer,
  normalizeCountryKey,
  normalizeName,
  parseCalendarDate,
  parseCanonicalDayMs,
  sanitizeFeltLvl,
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

  const realisticMaxLvl = Math.min(
    100,
    Math.max(playerMaxSentLvl + 15, lowestTop10Score + 10),
  );
  const clearsRivalInOneSend =
    minLvlToOvertake <= 100 && minLvlToOvertake <= realisticMaxLvl;

  const targetLvl = clearsRivalInOneSend
    ? minLvlToOvertake
    : Math.min(
        100,
        Math.max(
          lowestTop10Score + 1,
          Math.min(playerMaxSentLvl + 10, minLvlToOvertake),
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

