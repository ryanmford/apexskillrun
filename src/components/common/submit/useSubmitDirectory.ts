import { useCallback, useMemo } from "react";
import { normalizeForSearch, normalizeName } from "../../../lib/core-utils";
import { findClosestPlayerMatch } from "../../../lib/submission-utils";
import type { PlayerProfile, SetterProfile, SkillData } from "../../../types";
import {
  computeDistanceKm,
  DEFAULT_CHALLENGE_TYPES,
  rankTextMatch,
  type NearbyPinMarker,
  type PersonSuggestion,
} from "./types";

interface UseSubmitDirectoryParams {
  isOpen: boolean;
  atMet: Record<string, PlayerProfile> | undefined;
  setterMet: Record<string, SetterProfile> | undefined;
  masterSkillList: SkillData[] | undefined;
  pinnedPlayerKey: string | null;
  userLocation: [number, number] | null;
  parsedCoords: { lat: number; lng: number; formatted: string } | null;
  challengeQuery: string;
  playerName: string;
}

/**
 * Lazy directory indexing & suggestion lookups for ASRSubmitModal.
 * Computes nothing while the modal is closed.
 */
export function useSubmitDirectory({
  isOpen,
  atMet,
  setterMet,
  masterSkillList,
  pinnedPlayerKey,
  userLocation,
  parsedCoords,
  challengeQuery,
  playerName,
}: UseSubmitDirectoryParams) {
  const allPlayers = useMemo<PlayerProfile[]>(() => {
    if (!isOpen) return [];
    const list = Object.values(atMet || {}).filter(
      (p): p is PlayerProfile => Boolean(p && p.name && p.name.trim().length > 1),
    );
    return list.sort((a, b) => (b.sends || 0) - (a.sends || 0));
  }, [isOpen, atMet]);

  const allPeople = useMemo<PersonSuggestion[]>(() => {
    if (!isOpen) return [];
    const byKey = new Map<string, PersonSuggestion>();
    for (const p of allPlayers) {
      const key = p.pKey || normalizeName(p.name);
      if (!key) continue;
      byKey.set(key, {
        key,
        name: p.name,
        gender: p.gender === "F" ? "F" : "M",
        region: p.region,
        countryName: p.countryName,
        shoe: p.shoe,
        subtitle: `${p.gender === "F" ? "WOMEN" : "MEN"} · ${p.sends || 0} SENDS`,
        weight: (p.sends || 0) + 1,
        searchKey:
          p.searchKey || normalizeForSearch(`${p.name} ${p.countryName || ""}`),
      });
    }
    for (const s of Object.values(setterMet || {}) as SetterProfile[]) {
      if (!s?.name || s.name.trim().length < 2) continue;
      const key = normalizeName(s.name);
      if (!key || byKey.has(key)) continue;
      byKey.set(key, {
        key,
        name: s.name,
        region: s.flag,
        countryName: s.country,
        subtitle: `SETTER · ${s.sets || 0} SETS`,
        weight: (s.sets || 0) + (s.impact || 0) * 0.1,
        searchKey: normalizeForSearch(`${s.name} ${s.country || ""}`),
      });
    }
    return Array.from(byKey.values()).sort((a, b) => b.weight - a.weight);
  }, [isOpen, allPlayers, setterMet]);

  const pinnedPlayer = useMemo<PlayerProfile | null>(() => {
    if (!pinnedPlayerKey) return null;
    return atMet?.[pinnedPlayerKey] || null;
  }, [pinnedPlayerKey, atMet]);

  const challengeTypeOptions = useMemo<string[]>(() => {
    const blocked = new Set(["plaza", "urban", "nature"]);
    const seen = new Set<string>();
    const result: string[] = [];
    const addUnique = (raw: string) => {
      const clean = raw.trim();
      const lower = clean.toLowerCase();
      if (!clean || clean.length > 24 || blocked.has(lower) || seen.has(lower)) {
        return;
      }
      seen.add(lower);
      result.push(clean);
    };
    for (const def of DEFAULT_CHALLENGE_TYPES) addUnique(def);
    for (const s of masterSkillList || []) {
      if (s?.type) addUnique(String(s.type));
    }
    return result.slice(0, 8);
  }, [masterSkillList]);

  const nearestChallenges = useMemo<
    Array<{ skill: SkillData; distKm: number }>
  >(() => {
    if (!isOpen || !userLocation) return [];
    const list: Array<{ skill: SkillData; distKm: number }> = [];
    for (const c of masterSkillList || []) {
      if (!c || c.isDivider || !c.parsedCoords) continue;
      const distKm = computeDistanceKm(userLocation, c.parsedCoords);
      if (Number.isFinite(distKm) && distKm <= 120) {
        list.push({ skill: c, distKm });
      }
    }
    return list.sort((a, b) => a.distKm - b.distKm).slice(0, 3);
  }, [isOpen, userLocation, masterSkillList]);

  const matchedChallenges = useMemo<SkillData[]>(() => {
    if (!isOpen) return [];
    const q = normalizeForSearch(challengeQuery.trim());
    if (!q) return [];
    const terms = q.split(/[\s,]+/).filter(Boolean);
    return (masterSkillList || [])
      .filter((c) => {
        if (!c || c.isDivider) return false;
        const key =
          c.searchKey ||
          normalizeForSearch(`${c.name} ${c.city} ${c.stateProv} ${c.country}`);
        return terms.every((t) => key.includes(t));
      })
      .sort((a, b) => {
        const rel = rankTextMatch(a.name || "", q) - rankTextMatch(b.name || "", q);
        if (rel !== 0) return rel;
        return (b.totalAllTimeRuns || 0) - (a.totalAllTimeRuns || 0);
      })
      .slice(0, 6);
  }, [isOpen, challengeQuery, masterSkillList]);

  const findExactChallengeByQuery = useCallback(
    (rawQuery: string): SkillData | null => {
      const qNorm = normalizeName(rawQuery.trim());
      if (!qNorm) return null;
      for (const c of masterSkillList || []) {
        if (!c || c.isDivider || !c.name) continue;
        if (normalizeName(c.name) === qNorm) return c;
      }
      return null;
    },
    [masterSkillList],
  );

  const exactMatchedPlayer = useMemo<PlayerProfile | null>(() => {
    const norm = normalizeName(playerName.trim());
    if (!norm) return null;
    return atMet?.[norm] || null;
  }, [playerName, atMet]);

  const fuzzyPlayerSuggestion = useMemo<PlayerProfile | null>(() => {
    if (exactMatchedPlayer || playerName.trim().length < 4) return null;
    return findClosestPlayerMatch(playerName, allPlayers);
  }, [exactMatchedPlayer, playerName, allPlayers]);

  const matchedPlayers = useMemo<PlayerProfile[]>(() => {
    const q = normalizeForSearch(playerName.trim());
    if (!q || exactMatchedPlayer) return [];
    return allPlayers
      .filter((p) => {
        const key =
          p.searchKey || normalizeForSearch(`${p.name} ${p.countryName || ""}`);
        return key.includes(q);
      })
      .sort((a, b) => {
        const rel = rankTextMatch(a.name, q) - rankTextMatch(b.name, q);
        if (rel !== 0) return rel;
        return (b.sends || 0) - (a.sends || 0);
      })
      .slice(0, 5);
  }, [playerName, allPlayers, exactMatchedPlayer]);

  const nearbyPinMarkers = useMemo<NearbyPinMarker[]>(() => {
    if (!isOpen) return [];
    const anchor: [number, number] | null = parsedCoords
      ? [parsedCoords.lat, parsedCoords.lng]
      : userLocation;
    if (!anchor) return [];
    const results: Array<{ marker: NearbyPinMarker; distKm: number }> = [];
    for (const c of masterSkillList || []) {
      if (!c || c.isDivider || !c.parsedCoords || !c.name) continue;
      const distKm = computeDistanceKm(anchor, c.parsedCoords);
      if (Number.isFinite(distKm) && distKm <= 25) {
        results.push({
          distKm,
          marker: {
            name: c.name,
            lat: c.parsedCoords[0],
            lng: c.parsedCoords[1],
            lvl: c.points,
          },
        });
      }
    }
    return results
      .sort((a, b) => a.distKm - b.distKm)
      .slice(0, 20)
      .map((item) => item.marker);
  }, [isOpen, parsedCoords, userLocation, masterSkillList]);

  return {
    allPlayers,
    allPeople,
    pinnedPlayer,
    challengeTypeOptions,
    nearestChallenges,
    matchedChallenges,
    findExactChallengeByQuery,
    exactMatchedPlayer,
    fuzzyPlayerSuggestion,
    matchedPlayers,
    nearbyPinMarkers,
  };
}
