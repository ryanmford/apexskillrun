import {
  createSlug,
  isPlaceholderPlayer,
  isSafeHttpUrl,
  normalizeName,
  splitPersonList,
} from "./asr-utils.ts";
import { isIsoDateArtifactOceanCoords } from "./submission-utils.ts";
import type {
  ASRDataContext,
  PlayerProfile,
  SetterProfile,
  SkillData,
} from "../types.ts";

export interface SnapshotIntegrityStats {
  players: number;
  challenges: number;
  setters: number;
  checkedUrls: number;
  orphanSetterRefs: number;
}

export interface SnapshotIntegrityReport {
  ok: boolean;
  errors: string[];
  warnings: string[];
  stats: SnapshotIntegrityStats;
}

const BENIGN_EMPTY_CELL_RE = /^(-|—|n\/a|na|none|null|tbd|pending)$/i;
const SAFE_MAILTO_RE = /^mailto:[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/i;
const CONTROL_CHAR_RE = /\p{Cc}/u;

function isPathSafeSlug(slug: string): boolean {
  if (!slug || slug.length > 160) return false;
  if (CONTROL_CHAR_RE.test(slug)) return false;
  if (
    slug.includes("/") ||
    slug.includes("\\") ||
    slug.includes("..") ||
    /%2f|%5c|%00/i.test(slug)
  ) {
    return false;
  }
  return true;
}

function isIgnorableSetterToken(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || BENIGN_EMPTY_CELL_RE.test(trimmed)) return true;
  const upper = trimmed.toUpperCase();
  if (upper === "UNAFFILIATED" || upper === "UNKNOWN") return true;
  return isPlaceholderPlayer(trimmed);
}

/**
 * Build-time & server-side structural integrity audit for computed ASR snapshots.
 * Returns fatal `errors` (which abort static prerendering before writing corrupt
 * routes/OG assets) and non-fatal `warnings` (such as orphan setter attributions).
 */
export function auditSnapshotIntegrity(
  computed: ASRDataContext,
): SnapshotIntegrityReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  let checkedUrls = 0;
  let orphanSetterRefs = 0;

  // 1. Deduplicate real players by canonical pKey across `data` + `atMet`
  const realPlayersByPKey = new Map<string, PlayerProfile>();
  const rawPlayers: PlayerProfile[] = [
    ...((computed?.data || []) as PlayerProfile[]),
    ...(Object.values(computed?.atMet || {}) as PlayerProfile[]),
  ];

  for (const player of rawPlayers) {
    if (!player || player.isDivider) continue;
    const rawName = String(player.name || "").trim();
    if (!rawName || isPlaceholderPlayer(rawName)) continue;
    const pKey = normalizeName(player.pKey || rawName);
    if (!pKey) {
      errors.push(`Player "${rawName}" normalized to an empty pKey.`);
      continue;
    }
    if (!realPlayersByPKey.has(pKey)) {
      realPlayersByPKey.set(pKey, player);
    }
  }

  const challenges = (computed?.masterSkillList || []) as SkillData[];
  const setters = ((computed?.settersWithImpact || []) as SetterProfile[]).filter(
    (s) => s?.name && !isPlaceholderPlayer(s.name),
  );

  if (realPlayersByPKey.size === 0) {
    errors.push("Snapshot contains 0 real players.");
  }
  if (challenges.length === 0) {
    errors.push("Snapshot contains 0 challenges in masterSkillList.");
  }

  // KPI sanity check when kpiStats is populated
  if (computed?.kpiStats) {
    const kpi = computed.kpiStats as {
      players?: number;
      challenges?: number;
      sends?: number;
      countries?: number;
      totalAthletes?: number;
      totalSkills?: number;
      totalRuns?: number;
      totalCountries?: number;
    };
    const totalPlayers = Number(kpi.players ?? kpi.totalAthletes ?? 0);
    const totalChallenges = Number(kpi.challenges ?? kpi.totalSkills ?? 0);
    const totalSends = Number(kpi.sends ?? kpi.totalRuns ?? 0);
    const totalCountries = Number(kpi.countries ?? kpi.totalCountries ?? 0);
    if (!Number.isFinite(totalPlayers) || totalPlayers <= 0) {
      errors.push(`Invalid kpiStats player count: ${String(totalPlayers)}.`);
    }
    if (!Number.isFinite(totalChallenges) || totalChallenges <= 0) {
      errors.push(`Invalid kpiStats challenge count: ${String(totalChallenges)}.`);
    }
    if (!Number.isFinite(totalSends) || totalSends <= 0) {
      errors.push(`Invalid kpiStats send count: ${String(totalSends)}.`);
    }
    if (!Number.isFinite(totalCountries) || totalCountries <= 0) {
      errors.push(`Invalid kpiStats country count: ${String(totalCountries)}.`);
    }
  }

  // 2. Player slug safety & collision detection across distinct pKeys
  const playerSlugOwners = new Map<string, { pKey: string; name: string }>();
  for (const [pKey, player] of realPlayersByPKey.entries()) {
    const slug = createSlug(player.name) || normalizeName(player.name);
    if (!isPathSafeSlug(slug)) {
      errors.push(`Player "${player.name}" produced unsafe or empty slug "${slug}".`);
      continue;
    }
    const existing = playerSlugOwners.get(slug);
    if (existing && existing.pKey !== pKey) {
      errors.push(
        `Duplicate player slug "${slug}" shared by distinct players "${existing.name}" (${existing.pKey}) and "${player.name}" (${pKey}).`,
      );
    } else if (!existing) {
      playerSlugOwners.set(slug, { pKey, name: player.name });
    }
  }

  // Known person index for soft setter referential warnings
  const knownPersonNorms = new Set<string>(realPlayersByPKey.keys());
  for (const key of Object.keys(computed?.setterMet || {})) {
    const norm = normalizeName(key);
    if (norm) knownPersonNorms.add(norm);
  }
  for (const setter of setters) {
    const norm = normalizeName(setter.name);
    if (norm) knownPersonNorms.add(norm);
  }

  const checkUrlField = (
    rawUrl: unknown,
    contextLabel: string,
    opts?: { allowMailto?: boolean },
  ) => {
    if (typeof rawUrl !== "string") return;
    const trimmed = rawUrl.trim();
    if (!trimmed || BENIGN_EMPTY_CELL_RE.test(trimmed)) return;
    checkedUrls++;
    if (opts?.allowMailto && SAFE_MAILTO_RE.test(trimmed)) return;
    if (!isSafeHttpUrl(trimmed)) {
      errors.push(`Unsafe or invalid URL in ${contextLabel}: "${trimmed.slice(0, 120)}".`);
    }
  };

  // 3. Challenge slug uniqueness, LVL bounds (0..100), coordinates, URLs & setter attribution
  const seenChallengeNames = new Set<string>();
  const challengeSlugOwners = new Map<string, string>();
  const warnedOrphanSetters = new Set<string>();

  for (const skill of challenges) {
    const rawName = String(skill?.name || "").trim();
    const upper = rawName.toUpperCase();
    if (!upper) {
      errors.push("Encountered challenge with empty name in masterSkillList.");
      continue;
    }
    if (seenChallengeNames.has(upper)) {
      errors.push(`Duplicate challenge entry "${upper}" in masterSkillList.`);
    }
    seenChallengeNames.add(upper);

    const slug = createSlug(upper) || normalizeName(upper);
    if (!isPathSafeSlug(slug)) {
      errors.push(`Challenge "${upper}" produced unsafe or empty slug "${slug}".`);
    } else {
      const existingOwner = challengeSlugOwners.get(slug);
      if (existingOwner && existingOwner !== upper) {
        errors.push(
          `Duplicate challenge slug "${slug}" shared by "${existingOwner}" and "${upper}".`,
        );
      } else {
        challengeSlugOwners.set(slug, upper);
      }
    }

    const lvl = Number(skill.points ?? 0);
    if (!Number.isFinite(lvl) || lvl < 0 || lvl > 100) {
      errors.push(`Challenge "${upper}" has out-of-range LVL points: ${String(skill.points)}.`);
    }

    const totalRuns = Number(skill.totalAllTimeRuns ?? 0);
    if (!Number.isFinite(totalRuns) || totalRuns < 0) {
      errors.push(
        `Challenge "${upper}" has negative or non-finite totalAllTimeRuns: ${String(skill.totalAllTimeRuns)}.`,
      );
    }

    if (skill.parsedCoords !== null && skill.parsedCoords !== undefined) {
      const coords = skill.parsedCoords;
      if (
        !Array.isArray(coords) ||
        coords.length !== 2 ||
        !Number.isFinite(coords[0]) ||
        !Number.isFinite(coords[1])
      ) {
        errors.push(`Challenge "${upper}" has malformed parsedCoords.`);
      } else {
        const [lat, lng] = coords;
        if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
          errors.push(
            `Challenge "${upper}" has out-of-bounds coordinates [${lat}, ${lng}].`,
          );
        } else if (Math.abs(lat) < 1e-6 && Math.abs(lng) < 1e-6) {
          errors.push(`Challenge "${upper}" points to Null Island [0, 0].`);
        } else if (isIsoDateArtifactOceanCoords(lat, lng)) {
          errors.push(
            `Challenge "${upper}" has ISO-date ocean artifact coordinates [${lat}, ${lng}].`,
          );
        }
      }
    }

    checkUrlField(skill.demoVideo, `challenge "${upper}" demoVideo`);
    checkUrlField(skill.firstRunVideoUrl, `challenge "${upper}" firstRunVideoUrl`);
    checkUrlField(skill.sponsorLink, `challenge "${upper}" sponsorLink`, {
      allowMailto: true,
    });

    const rawLeadList = Array.isArray(skill.leadSettersNormalized)
      ? skill.leadSettersNormalized
      : splitPersonList(skill.leadSetters);
    const rawAssistList = Array.isArray(skill.assistantSettersNormalized)
      ? skill.assistantSettersNormalized
      : splitPersonList(skill.assistantsetters);

    for (const rawSetter of [...rawLeadList, ...rawAssistList]) {
      const token = String(rawSetter || "").trim();
      if (isIgnorableSetterToken(token)) continue;
      const norm = normalizeName(token);
      if (!norm) continue;
      if (!knownPersonNorms.has(norm)) {
        orphanSetterRefs++;
        const warnKey = `${upper}::${norm}`;
        if (!warnedOrphanSetters.has(warnKey)) {
          warnedOrphanSetters.add(warnKey);
          warnings.push(
            `Challenge "${upper}" credits setter "${token}" not present in setter/player directories.`,
          );
        }
      }
    }
  }

  // 4. Audit verified send proof URLs in skillRunsHistory & recentFeed
  const runsByChallenge = computed?.skillRunsHistory || {};
  for (const [challengeUpper, runs] of Object.entries(runsByChallenge)) {
    if (!Array.isArray(runs)) continue;
    for (const run of runs) {
      checkUrlField(
        run?.videoUrl,
        `skillRunsHistory["${challengeUpper}"] (${String(run?.name || run?.pKey || "unknown")})`,
      );
    }
  }

  for (const item of computed?.recentFeed || []) {
    checkUrlField(
      item?.videoUrl,
      `recentFeed (${String(item?.athlete || "unknown")} · ${String(item?.challenge || "unknown")})`,
    );
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    stats: {
      players: realPlayersByPKey.size,
      challenges: challenges.length,
      setters: setters.length,
      checkedUrls,
      orphanSetterRefs,
    },
  };
}
