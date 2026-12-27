import type { PlayerProfile, SkillData, SetterProfile, TeamProfile, SkillSendRecord } from "../types.ts";
import {
  CONFIG,
  TEAM_SQUAD_SCORING_LIMIT,
  computeConsensusChallengeLvl,
  fixCountryEntity,
  getContinentData,
  isPlaceholderPlayer,
  normalizeName,
  isQualifiedAthlete,
  normalizeCountryKey,
  normalizeForSearch,
  parseCanonicalDayMs,
  resolveActiveSeasonYear,
  splitPersonList,
} from "./asr-utils.ts";
import {
  isSkillEligibleForSeason,
  processRankingData,
  processLiveFeedData,
  processSetListData,
  processSettersData,
  compareChronologicalSends,
  shouldPromoteDisplayName,
} from "./asr-data.ts";
import { parseAndFormatCoordinates } from "./submission-utils.ts";
import { collectChallengeConsensusVotes } from "./asr-client-stats.ts";
import {
  sortAthletesWithTiebreakers,
  sortTeamsWithTiebreakers,
  buildTieAwareRankMap,
  buildPlayerLeaderboardMap,
  buildPlayerList,
  buildSearchLocations,
  buildTeamList,
  buildSkillLists,
  buildSettersList,
  buildSetterMet,
} from "./asr-snapshot.ts";

export function computeAllState(payload: {
  rM: string;
  rF: string;
  rLive: string;
  rSet: string;
  hasTotalError: boolean;
  hasPartialError: boolean;
  seasonYear?: number;
}) {
  const { rM, rF, rLive, rSet, hasTotalError, hasPartialError, seasonYear } =
    payload;
  const activeSeasonYear =
    typeof seasonYear === "number" && Number.isFinite(seasonYear)
      ? Math.round(seasonYear)
      : resolveActiveSeasonYear();

  const pM = processRankingData(rM || "", "M");
  const pF = processRankingData(rF || "", "F");
  const initialMetadata: Record<
    string,
    PlayerProfile & { allTimeRank?: number | "UR"; season26Rank?: number | "UR" }
  > = {};

  pM.forEach((p) => (initialMetadata[p.pKey] = { ...p, gender: "M" }));
  pF.forEach((p) => (initialMetadata[p.pKey] = { ...p, gender: "F" }));

  const processed = processLiveFeedData(
    rLive || "",
    initialMetadata,
    processSetListData(rSet || ""),
    { seasonYear: activeSeasonYear },
  );

  const assignRanks = (
    arr: PlayerProfile[],
    _gender: string,
    isAllTime: boolean | string = true,
  ) => {
    const qualified = arr
      .filter((p) => isQualifiedAthlete(p, isAllTime))
      .sort(sortAthletesWithTiebreakers);

    const rankMap = buildTieAwareRankMap(qualified);

    arr.forEach((p) => {
      const rankVal = rankMap.has(p.pKey) ? rankMap.get(p.pKey)! : "UR";
      if (isAllTime === true || isAllTime === "all-time") {
        p.allTimeRank = rankVal;
        initialMetadata[p.pKey].allTimeRank = rankVal;
      } else if (isAllTime === "2026") {
        p.season26Rank = rankVal;
        initialMetadata[p.pKey].season26Rank = rankVal;
      }
    });
  };

  const s26M = processed.season26Rankings.filter(
    (p: PlayerProfile) => p.gender === "M",
  );
  const s26F = processed.season26Rankings.filter(
    (p: PlayerProfile) => p.gender === "F",
  );
  assignRanks(s26M, "M", "2026");
  assignRanks(s26F, "F", "2026");

  // Calculate All Time Ranks dynamically
  const atM = processed.allTimeRankings.filter(
    (p: PlayerProfile) => p.gender === "M",
  );
  const atF = processed.allTimeRankings.filter(
    (p: PlayerProfile) => p.gender === "F",
  );
  assignRanks(atM, "M", true);
  assignRanks(atF, "F", true);

  const promoteAthleteDisplayName = (pKey: string, candidateName: string): boolean => {
    const cleanCandidate = String(candidateName || "").trim();
    if (!pKey || !cleanCandidate) return false;
    const meta = processed.athleteMetadata[pKey];
    if (!meta || !shouldPromoteDisplayName(meta.name, cleanCandidate)) {
      return false;
    }
    meta.name = cleanCandidate;
    meta.searchKey = normalizeForSearch(
      [
        meta.name,
        meta.igHandle,
        meta.location,
        meta.homeGym,
        meta.teamLocation,
        meta.countryName,
      ]
        .filter(Boolean)
        .join(" "),
    );
    processed.athleteDisplayNameMap[pKey] = cleanCandidate;
    for (const r of processed.allTimeRankings) {
      if (r.pKey === pKey) {
        r.name = cleanCandidate;
        r.searchKey = meta.searchKey;
      }
    }
    for (const r of processed.season26Rankings) {
      if (r.pKey === pKey) {
        r.name = cleanCandidate;
        r.searchKey = meta.searchKey;
      }
    }
    for (const historyMap of [
      processed.skillRunsHistory,
      processed.season26RunsHistory,
    ]) {
      if (!historyMap) continue;
      for (const entries of Object.values(historyMap)) {
        for (const entry of entries) {
          if (entry.pKey === pKey) entry.name = cleanCandidate;
        }
      }
    }
    for (const item of processed.recentFeed) {
      if (
        item.athlete?.pKey === pKey ||
        normalizeName(item.name) === pKey
      ) {
        item.name = cleanCandidate;
      }
    }
    return true;
  };

  const allSetters = [
    ...processSettersData(rM || ""),
    ...processSettersData(rF || ""),
  ];

  Object.values(processed.skillMetadata || {}).forEach((skillMeta) => {
    const setterCandidates = [
      ...splitPersonList(String(skillMeta.leadSetters || "")),
      ...splitPersonList(String(skillMeta.assistantsetters || "")),
    ];
    for (const rawSetter of setterCandidates) {
      const pKey = normalizeName(rawSetter);
      if (!pKey) continue;
      promoteAthleteDisplayName(pKey, rawSetter);
      for (const s of allSetters) {
        if (s && s.pKey === pKey && shouldPromoteDisplayName(s.name, rawSetter)) {
          s.name = rawSetter;
        }
      }
    }
  });

  allSetters.forEach((s) => {
    if (!s) return;
    if (!promoteAthleteDisplayName(s.pKey, s.name)) {
      const meta = processed.athleteMetadata[s.pKey];
      if (meta && shouldPromoteDisplayName(s.name, meta.name)) {
        s.name = meta.name;
      }
    }
  });

  const nextState = {
    activeSeasonYear,
    data: processed.allTimeRankings,
    season26Data: processed.season26Rankings,
    atPerfs: processed.allTimePerformances,
    season26Perfs: processed.season26Performances,
    lbAT: processed.allTimeLeaderboards,
    lbSeason26: processed.season26Leaderboards,
    atMet: processed.athleteMetadata,
    dnMap: processed.athleteDisplayNameMap,
    cMet: processed.skillMetadata,
    settersData: allSetters,
    atRawBest: processed.atRawBest,
    season26RawBest: processed.season26RawBest,
    recentFeed: processed.recentFeed,
    skillRunsHistory: processed.skillRunsHistory,
    submissionStatuses: processed.submissionStatuses || {},
    hasError: hasTotalError,
    hasPartialError: hasPartialError,
    lastUpdated: Date.now(),
  };

  const { 
      cMet, lbAT, lbSeason26, atRawBest, season26RawBest, dnMap, 
      data, 
      settersData, atMet, 
      season26Data, atPerfs,
      skillRunsHistory
  } = nextState;
  
  // CHALLENGE STATS
  const skillNames = Array.from(
    new Set([
      ...Object.keys(cMet || {}),
      ...Object.keys(lbAT?.M || {}),
      ...Object.keys(lbAT?.F || {}),
    ]),
  ).filter(Boolean);
  
  const masterSkillList: SkillData[] = skillNames.map((name): SkillData => {
    const athletesMAll = Object.entries((lbAT?.M || {})[name as string] || {})
      .map(([pKey, time]: [string, unknown]) => [
        pKey,
        time,
        (atRawBest || {})[pKey]?.[name as string]?.videoUrl,
      ] as [string, number, string?])
      .sort((a, b) => a[1] - b[1]);
    const athletesFAll = Object.entries((lbAT?.F || {})[name as string] || {})
      .map(([pKey, time]: [string, unknown]) => [
        pKey,
        time,
        (atRawBest || {})[pKey]?.[name as string]?.videoUrl,
      ] as [string, number, string?])
      .sort((a, b) => a[1] - b[1]);
    const meta: Partial<SkillData> = (cMet || {})[name as string] || {};
    const contData = getContinentData(meta.country || "UNKNOWN");
    const mRecs = athletesMAll.map((a) => a[1] as number);
    const fRecs = athletesFAll.map((a) => a[1] as number);
    const validCoords = parseAndFormatCoordinates(meta.coordinates);
    const filteredM = athletesMAll.filter(
      (a) => !isPlaceholderPlayer(dnMap[a[0] as string] || a[0]),
    );
    const filteredF = athletesFAll.filter(
      (a) => !isPlaceholderPlayer(dnMap[a[0] as string] || a[0]),
    );
    const normName = String(name).toUpperCase();
    const runsForSkill = (skillRunsHistory?.[normName] || []) as Array<{
      videoUrl?: string;
      date?: string | null;
      feedOrder?: number;
      isInterim?: boolean;
      pKey?: string;
      name?: string;
      feltLvl?: number | null;
    }>;
    const datedRunsWithVideo = runsForSkill
      .filter(
        (r) =>
          r &&
          r.videoUrl &&
          r.date &&
          !r.isInterim &&
          !isPlaceholderPlayer(String(r.name || r.pKey || "")),
      )
      .sort(compareChronologicalSends);
    const firstRunVideoUrl = datedRunsWithVideo[0]?.videoUrl || null;

    const uniqueSeason26Senders =
      Object.keys(lbSeason26?.M?.[normName] || {}).length +
      Object.keys(lbSeason26?.F?.[normName] || {}).length;
    const season26Runs = Math.max(
      (processed.season26RunsHistory?.[normName] || []).length,
      uniqueSeason26Senders,
    );

    const totalUniquePlayers = filteredM.length + filteredF.length;
    const isActiveSeasonEligible = isSkillEligibleForSeason(
      meta as SkillData | undefined,
      activeSeasonYear,
    );

    // Deduplicate repeater grade votes (1 latest vote per verified non-setter player; 2+ votes required for consensus)
    const repeaterVotes = collectChallengeConsensusVotes(runsForSkill, meta);
    const { consensusLvl, gradeVotesCount } = computeConsensusChallengeLvl(
      Number(meta.points) || 0,
      repeaterVotes,
    );

    if (cMet && cMet[name as string]) {
      cMet[name as string].consensusLvl = consensusLvl;
      cMet[name as string].gradeVotesCount = gradeVotesCount;
      cMet[name as string].is2026Skill = isActiveSeasonEligible;
    }

    return {
      ...meta,
      is2026Skill: isActiveSeasonEligible,
      name,
      firstRunVideoUrl,
      videoUrl: firstRunVideoUrl || meta.demoVideo || meta.videoUrl,
      city: meta.city || "UNKNOWN",
      country: meta.country || "UNKNOWN",
      flag: meta.flag || "🏳️",
      continent: contData.name,
      continentFlag: contData.flag,
      mRecord: mRecs.length ? Math.min(...mRecs) : null,
      fRecord: fRecs.length ? Math.min(...fRecs) : null,
      totalAthletes: totalUniquePlayers,
      totalRuns: (skillRunsHistory?.[normName] || []).length || totalUniquePlayers,
      allTimeMRecord: mRecs.length ? Math.min(...mRecs) : null,
      allTimeFRecord: fRecs.length ? Math.min(...fRecs) : null,
      allTimeAthletesM: athletesMAll,
      allTimeAthletesF: athletesFAll,
      athletesMAll,
      athletesFAll,
      totalAllTimeAthletes: totalUniquePlayers,
      totalAllTimeRuns: (skillRunsHistory?.[normName] || []).length || totalUniquePlayers,
      season26Runs,
      consensusLvl,
      gradeVotesCount,
      parsedCoords: validCoords
        ? ([validCoords.lat, validCoords.lng] as [number, number])
        : null,
    };
  });

  // KPI STATS
  const kpiStats = {
      players: (data || []).filter((p: PlayerProfile) => !isPlaceholderPlayer(p.name) && (p.sends || 0) > 0).length,
      challenges: masterSkillList.length,
      cities: new Set(
        masterSkillList.map((c: SkillData) => c.city).filter((v: string | undefined) => v && v !== "UNKNOWN"),
      ).size,
      countries: new Set(
        masterSkillList
          .map((c: SkillData) => normalizeCountryKey(c.country))
          .filter(Boolean),
      ).size,
      sends: masterSkillList.reduce(
        (acc: number, c: SkillData) => acc + (c.totalAllTimeRuns || 0),
        0,
      ),
  };

  // KPI TRENDS (Sparklines)
  interface RawRunRecord {
    pKey?: string;
    challenge?: string;
    date?: string | null;
    time?: number;
    videoUrl?: string;
    isInterim?: boolean;
    name?: string;
  }
  let allRuns: RawRunRecord[] = [];
  Object.values(skillRunsHistory || {}).forEach((runsArray) => {
    allRuns = allRuns.concat(runsArray as RawRunRecord[]);
  });

  const parsedRuns = allRuns.map((r) => {
    const ms = parseCanonicalDayMs(r.date);
    return {
      ...r,
      timeMs: Number.isFinite(ms) ? ms : NaN,
    };
  });

  const undatedRuns = parsedRuns.filter(r => isNaN(r.timeMs));
  const datedRuns = parsedRuns.filter(r => !isNaN(r.timeMs)).sort((a,b) => a.timeMs - b.timeMs);

  const uniquePlayersAtStart = new Set(undatedRuns.map(r => r.pKey).filter(Boolean));
  const uniqueSkillsAtStart = new Set(undatedRuns.map(r => String(r.challenge).toUpperCase()).filter(Boolean));
  const uniqueCountriesAtStart = new Set(
    undatedRuns
      .map((r) => {
        const c = cMet?.[String(r.challenge).toUpperCase()];
        return normalizeCountryKey(c?.country);
      })
      .filter(Boolean),
  );

  let currentRunsCount = undatedRuns.length;
  const currentUniquePlayers = new Set(uniquePlayersAtStart);
  const currentUniqueSkills = new Set(uniqueSkillsAtStart);
  const currentUniqueCountries = new Set(uniqueCountriesAtStart);

  const runsTrend = [{ value: currentRunsCount }];
  const playersTrend = [{ value: currentUniquePlayers.size }];
  const skillsTrend = [{ value: currentUniqueSkills.size }];
  const countriesTrend = [{ value: currentUniqueCountries.size }];

  // Sample points to make it ~40 data points
  const numDataPoints = 40;
  
  if (datedRuns.length === 0) {
    for (let i = 0; i < numDataPoints - 1; i++) {
       runsTrend.push({ value: currentRunsCount });
       playersTrend.push({ value: currentUniquePlayers.size });
       skillsTrend.push({ value: currentUniqueSkills.size });
       countriesTrend.push({ value: currentUniqueCountries.size });
    }
  } else {
    const minTime = datedRuns[0].timeMs;
    const maxTime = datedRuns[datedRuns.length - 1].timeMs;
    const timeSpan = Math.max(maxTime - minTime, 1);
    const chunkMs = timeSpan / (numDataPoints - 1);
    
    let runIdx = 0;
    for (let step = 1; step < numDataPoints; step++) {
      const bucketEndTime = minTime + (step * chunkMs);
      
      while (runIdx < datedRuns.length && datedRuns[runIdx].timeMs <= bucketEndTime) {
        const r = datedRuns[runIdx];
        currentRunsCount++;
        if (r.pKey) currentUniquePlayers.add(r.pKey);
        const skillKey = String(r.challenge).toUpperCase();
        if (skillKey) {
          currentUniqueSkills.add(skillKey);
          const countryStr = normalizeCountryKey(cMet?.[skillKey]?.country);
          if (countryStr) {
             currentUniqueCountries.add(countryStr);
          }
        }
        runIdx++;
      }
      
      runsTrend.push({ value: currentRunsCount });
      playersTrend.push({ value: currentUniquePlayers.size });
      skillsTrend.push({ value: currentUniqueSkills.size });
      countriesTrend.push({ value: currentUniqueCountries.size });
    }
    
    // Ensure any remaining sends exactly equal to maxTime are accounted for
    while (runIdx < datedRuns.length) {
        const r = datedRuns[runIdx];
        currentRunsCount++;
        if (r.pKey) currentUniquePlayers.add(r.pKey);
        const skillKey = String(r.challenge).toUpperCase();
        if (skillKey) {
          currentUniqueSkills.add(skillKey);
          const countryStr = normalizeCountryKey(cMet?.[skillKey]?.country);
          if (countryStr) {
             currentUniqueCountries.add(countryStr);
          }
        }
        runIdx++;
    }
    
    runsTrend[runsTrend.length - 1].value = currentRunsCount;
    playersTrend[playersTrend.length - 1].value = currentUniquePlayers.size;
    skillsTrend[skillsTrend.length - 1].value = currentUniqueSkills.size;
    countriesTrend[countriesTrend.length - 1].value = currentUniqueCountries.size;
  }

  const kpiTrends = {
    sends: runsTrend,
    players: playersTrend,
    challenges: skillsTrend,
    countries: countriesTrend,
  };

  // SETTER STATS
  const leadMap: Record<string, SkillData[]> = {};
  const assistMap: Record<string, SkillData[]> = {};

  masterSkillList.forEach((c: SkillData) => {
    const leads = c.leadSettersNormalized || (Array.isArray(c.leadSetters) ? c.leadSetters : [c.leadSetters]);
    leads?.forEach((name: string) => {
      if (!name) return;
      const norm = normalizeName(name);
      if (!leadMap[norm]) leadMap[norm] = [];
      leadMap[norm].push(c);
    });

    const assists = c.assistantSettersNormalized || (Array.isArray(c.assistantsetters) ? c.assistantsetters : [c.assistantsetters]);
    assists?.forEach((name: string) => {
      if (!name) return;
      const norm = normalizeName(name);
      if (!assistMap[norm]) assistMap[norm] = [];
      assistMap[norm].push(c);
    });
  });

  const settersWithImpact = (settersData || [])
    .map((s) => {
      const sName = s.name ? String(s.name).trim() : "";
      if (!sName) return null;

      const sNameNorm = normalizeName(sName);
      const leadSkills = leadMap[sNameNorm] || [];
      const assistSkills = assistMap[sNameNorm] || [];
      
      const allSetSkills = Array.from(
        new Set([...leadSkills, ...assistSkills]),
      );
      const athleteMeta = atMet?.[sNameNorm];
      const totalSkills = allSetSkills.length;
      if (totalSkills === 0) return null;

      // Count unique verified senders per authored challenge so self/repeat resends never farm certification badges
      const uniqueCommunitySenders = allSetSkills.reduce(
        (sum, c) => sum + (c.totalAllTimeAthletes || 0),
        0,
      );

      return {
        ...s,
        leads: leadSkills.length,
        assists: assistSkills.length,
        sets: totalSkills,
        impact: uniqueCommunitySenders,
        films: athleteMeta?.films || 0,
        isAthlete: !!athleteMeta,
      };
    })
    .filter((s): s is NonNullable<typeof s> => s !== null);

  const setterMet: Record<string, SetterProfile> = buildSetterMet(settersWithImpact);

  // PRECOMPUTE UNIQUE CITIES & COUNTRIES PER PLAYER (survives directory snapshot stripping)
  const playerGeoCounts = new Map<string, { cities: number; countries: number }>();
  Object.entries(atPerfs || {}).forEach(([pKey, perfs]) => {
    const uniqueCities = new Set<string>();
    const uniqueCountries = new Set<string>();
    (perfs || []).forEach((run: Record<string, unknown>) => {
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
    playerGeoCounts.set(pKey, {
      cities: uniqueCities.size,
      countries: uniqueCountries.size,
    });
  });

  // RECALCULATE COIN STAT IN REAL TIME
  // Cap send coins to 1x per unique challenge sent so different-day repeat sends never mint endless perks
  const atDataMap = new Map<string, PlayerProfile>();
  data.forEach((p: PlayerProfile) => atDataMap.set(p.pKey, p));

  const allKeys = new Set([
    ...Object.keys(atMet || {}),
    ...Object.keys(setterMet || {}),
  ]);

  allKeys.forEach((pKey) => {
    const atPlayer = atDataMap.get(pKey);
    const uniqueChallengesSent =
      atPlayer?.challenges ??
      atPlayer?.sends ??
      atMet[pKey]?.challenges ??
      atMet[pKey]?.sends ??
      0;

    const setter = setterMet[pKey];
    const leads = setter?.leads || 0;
    const assists = setter?.assists || 0;

    const newCoins =
      uniqueChallengesSent * 0.1 + leads * 0.2 + assists * 0.1;
    const geo = playerGeoCounts.get(pKey);

    if (atMet[pKey]) {
      atMet[pKey].contributionScore = newCoins;
      if (geo) {
        atMet[pKey].cities = geo.cities;
        atMet[pKey].countries = geo.countries;
      }
    }
    if (setterMet[pKey]) setterMet[pKey].contributionScore = newCoins;

    if (atMet[pKey] && setter) {
      atMet[pKey].sets = setter.sets || 0;
    }
  });

  const hydratePlayerDerivedFields = (p: PlayerProfile) => {
    p.contributionScore = atMet[p.pKey]?.contributionScore || 0;
    p.sets = atMet[p.pKey]?.sets || setterMet[p.pKey]?.sets || 0;
    const geo = playerGeoCounts.get(p.pKey);
    p.cities = geo?.cities ?? atMet[p.pKey]?.cities ?? 0;
    p.countries = geo?.countries ?? atMet[p.pKey]?.countries ?? 0;
  };

  data.forEach(hydratePlayerDerivedFields);
  season26Data.forEach(hydratePlayerDerivedFields);

  settersWithImpact.forEach((s) => {
    const pKey = s.pKey || normalizeName(s.name);
    s.contributionScore = atMet[pKey]?.contributionScore || setterMet[pKey]?.contributionScore || 0;
  });

  // TEAM STATS (Gyms and Countries)
  const computeTeamStats = (teamCategory: string, mode: boolean | string) => {
    const aggregated: Record<string, TeamProfile & { pts: number; players: (PlayerProfile & { contribution: number })[], playersCount: number }> = {};
    const isAllTime = mode === true || mode === "all-time";
    const sourcePlayers = isAllTime ? processed.allTimeRankings : season26Data;

    (sourcePlayers || []).forEach((p: PlayerProfile) => {
      const pKey = p.pKey || normalizeName(p.name);
      if (!pKey) return;

      const playerRuns = Object.keys(p).includes("sends")
        ? p.sends
        : ((isAllTime ? processed.allTimePerformances?.[pKey] : processed.season26Performances?.[pKey])?.length || 0);
      if (playerRuns === 0) return;

      const itemsToProcess: {
        name: string;
        flag: string;
        location?: string;
      }[] = [];
      
      if (teamCategory === "gyms") {
        if (p.homeGym && p.homeGym !== CONFIG.FALLBACKS.UNAFFILIATED) {
          itemsToProcess.push({
            name: p.homeGym,
            flag: p.gymFlag || p.townFlag || "🏳️",
            location: p.teamLocation || "UNKNOWN"
          });
        }
      } else {
        if (p.teams && p.teams.length > 0) {
          p.teams.forEach((t: { name: string, location?: string, flag?: string }) => {
            if (t && t.name) {
              itemsToProcess.push({
                name: t.name,
                flag:
                  t.flag ||
                  (String(t.name).toUpperCase().includes("BLACK TEAM")
                    ? "🇲🇽"
                    : "🏳️"),
                location: t.location || "UNKNOWN"
              });
            }
          });
        }
      }

      itemsToProcess.forEach((item) => {
        const rawName = String(item.name || "").trim();
        const normName = normalizeName(rawName);
        const locText = item.location && item.location !== "UNKNOWN" ? item.location : "";
        const countryEntity = fixCountryEntity(locText, item.flag || "");
        const countrySearch =
          countryEntity.name && countryEntity.name !== CONFIG.FALLBACKS.UNKNOWN_LOCATION
            ? countryEntity.name
            : "";
        if (!aggregated[normName]) {
          aggregated[normName] = {
            name: rawName,
            flag: item.flag,
            location: item.location || "UNKNOWN",
            pts: 0,
            players: [],
            playersCount: 0,
            bestPlayers: [],
            runsCount: 0,
            searchKey: normalizeForSearch(`${rawName} ${locText} ${countrySearch} ${item.flag}`),
          };
        }
        if (
          (aggregated[normName].location === "UNKNOWN" ||
            !aggregated[normName].location) &&
          item.location &&
          item.location !== "UNKNOWN"
        ) {
          aggregated[normName].location = item.location;
          aggregated[normName].searchKey = normalizeForSearch(
            `${rawName} ${item.location} ${countrySearch} ${aggregated[normName].flag || item.flag}`,
          );
        }
        let playerPts = p.pts || 0;
        if (!playerPts || playerPts === 0) {
          const perfs = isAllTime ? processed.allTimePerformances?.[pKey] : processed.season26Performances?.[pKey];
          if (perfs) {
            playerPts = perfs.reduce((sum: number, perf: { skillPoints?: number; points?: number }) => sum + (perf.skillPoints || 0), 0);
          }
        }
        
        aggregated[normName].pts += playerPts;
        aggregated[normName].players.push({
          ...p,
          contribution: playerPts,
        });
        aggregated[normName].runsCount += playerRuns;
      });
    });

    Object.values(aggregated).forEach((t: TeamProfile & { players: (PlayerProfile & { contribution: number })[], playersCount: number, bestPlayers: PlayerProfile[] }) => {
      t.playersCount = t.players.length;
      t.players.sort(
        (a, b) =>
          (b.contribution || 0) - (a.contribution || 0) ||
          (b.rating || 0) - (a.rating || 0) ||
          (b.sends || 0) - (a.sends || 0) ||
          parseCanonicalDayMs(a.latestRunDate) -
            parseCanonicalDayMs(b.latestRunDate),
      );
      t.bestPlayers = t.players.slice(0, TEAM_SQUAD_SCORING_LIMIT);
      const fullRosterPts = t.players.reduce(
        (sum, p) => sum + (p.contribution || 0),
        0,
      );
      const topSquadPts = t.bestPlayers.reduce(
        (sum, p) => sum + (p.contribution || 0),
        0,
      );
      const squadRating =
        t.bestPlayers.length > 0
          ? t.bestPlayers.reduce((sum, p) => sum + (p.rating || 0), 0) /
            t.bestPlayers.length
          : 0;
      t.totalRosterPts = fullRosterPts;
      t.pts = topSquadPts;
      t.squadRating = squadRating;
      if (t.playersCount > 0) {
        let majorityFlag = t.players[0].gymFlag || t.players[0].townFlag;
        for (const p of t.players) {
          if (p.gymFlag && p.gymFlag !== "🏳️") {
            majorityFlag = p.gymFlag;
            break;
          }
        }
        if (!t.flag || t.flag === "🏳️") {
          t.flag = majorityFlag || "🏳️";
        }
      }
    });

    return Object.values(aggregated).sort(sortTeamsWithTiebreakers);
  };

  const teamsAggregated = {
    gyms: {
      allTime: computeTeamStats('gyms', true),
      season26: computeTeamStats('gyms', "2026")
    },
    teams: {
      allTime: computeTeamStats('teams', true),
      season26: computeTeamStats('teams', "2026")
    }
  };

  // LEADERBOARDS & PRECOMPUTED UI LISTS (shared canonical builders with asr-snapshot.ts)
  const playerLB_AT = buildPlayerLeaderboardMap(data, true);
  const playerLB_2026 = buildPlayerLeaderboardMap(season26Data, "2026");

  const computePlayerList = (mode: boolean | string, gen: "M" | "F") =>
    buildPlayerList(data, season26Data, mode, gen);

  const computeTeamList = (cat: "gyms" | "teams", mode: boolean | string) =>
    buildTeamList(teamsAggregated, cat, mode);

  const {
    skillList_AT: cListAT,
    skillList_2026: cList2026,
  } = buildSkillLists(masterSkillList, lbSeason26);

  const sList = buildSettersList(settersWithImpact);

  const skillRecords_M_AT: Record<string, SkillSendRecord[]> = {};
  const skillRecords_F_AT: Record<string, SkillSendRecord[]> = {};
  const skillRecords_M_2026: Record<string, SkillSendRecord[]> = {};
  const skillRecords_F_2026: Record<string, SkillSendRecord[]> = {};

  const computeRecords = (sourceSector: Record<string, unknown> | undefined, rawBestSector: Record<string, unknown> | undefined, cName: string): SkillSendRecord[] => {
    const normC = String(cName).toUpperCase();
    const source = (sourceSector?.[cName] || sourceSector?.[normC] || {}) as Record<string, unknown>;
    const runsForSkill = (skillRunsHistory?.[normC] || skillRunsHistory?.[cName] || []) as Record<string, unknown>[];
    const skillMetaObj = (cMet?.[normC] || cMet?.[cName]) as { points?: number } | undefined;
    const skillPoints = Number(skillMetaObj?.points) || 0;

    const sorted = Object.entries(source)
      .map(([pKey, time]: [string, unknown]) => {
        const num = typeof time === "number" ? time : parseFloat(time as string) || 0;
        const isInterim = isPlaceholderPlayer(pKey);

        const rawEntry =
          (
            rawBestSector?.[pKey] as Record<
              string,
              {
                videoUrl?: string;
                date?: string | null;
                feedOrder?: number;
                firstDate?: string | null;
                firstFeedOrder?: number;
                latestDate?: string | null;
                latestVideoUrl?: string;
                sendCount?: number;
              }
            >
          )?.[normC] ||
          (
            rawBestSector?.[pKey] as Record<
              string,
              {
                videoUrl?: string;
                date?: string | null;
                feedOrder?: number;
                firstDate?: string | null;
                firstFeedOrder?: number;
                latestDate?: string | null;
                latestVideoUrl?: string;
                sendCount?: number;
              }
            >
          )?.[cName];

        const matchingRuns = runsForSkill.filter((r) => r.pKey === pKey);
        matchingRuns.sort((a, b) =>
          compareChronologicalSends(
            {
              date: (a.date as string | null) ?? null,
              feedOrder: a.feedOrder as number | undefined,
              pKey,
            },
            {
              date: (b.date as string | null) ?? null,
              feedOrder: b.feedOrder as number | undefined,
              pKey,
            },
          ),
        );
        const send =
          matchingRuns.find(
            (r) => Math.abs(Number(r.time ?? 0) - num) < 0.001,
          ) || matchingRuns[0];

        const inauguralFeedOrder = rawEntry?.firstFeedOrder ?? rawEntry?.feedOrder;
        const resolvedFeedOrder =
          typeof inauguralFeedOrder === "number"
            ? inauguralFeedOrder
            : typeof send?.feedOrder === "number"
              ? (send.feedOrder as number)
              : undefined;
        const inauguralDate =
          rawEntry?.firstDate !== undefined
            ? rawEntry.firstDate
            : (rawEntry?.date ?? (send?.date as string | null | undefined) ?? null);
        const resolvedSendCount =
          rawEntry?.sendCount || (rawBestSector === atRawBest ? matchingRuns.length : 0) || 1;
        const latestDate =
          rawEntry?.latestDate ?? rawEntry?.date ?? inauguralDate ?? null;

        return {
          pKey,
          time: num,
          pts: skillPoints,
          videoUrl:
            rawEntry?.latestVideoUrl ||
            rawEntry?.videoUrl ||
            (send?.videoUrl as string | undefined),
          date: inauguralDate,
          latestDate,
          sendCount: resolvedSendCount,
          ...(typeof resolvedFeedOrder === "number"
            ? { feedOrder: resolvedFeedOrder }
            : {}),
          isInterim,
          name: isInterim ? "INTERIM TOP TIME" : undefined,
        };
      })
      .sort((a, b) =>
        compareChronologicalSends(
          {
            ...a,
            name: String(
              atMet?.[a.pKey]?.name || dnMap?.[a.pKey] || a.pKey || "",
            ).toUpperCase(),
          },
          {
            ...b,
            name: String(
              atMet?.[b.pKey]?.name || dnMap?.[b.pKey] || b.pKey || "",
            ).toUpperCase(),
          },
        ),
      );

    return sorted.map((r, i) => ({ ...r, rank: i + 1 }));
  };

  masterSkillList.forEach((c) => {
    const name = c.name;
    skillRecords_M_AT[name] = computeRecords(lbAT?.M, atRawBest, name);
    skillRecords_F_AT[name] = computeRecords(lbAT?.F, atRawBest, name);
    skillRecords_M_2026[name] = computeRecords(lbSeason26?.M, season26RawBest, name);
    skillRecords_F_2026[name] = computeRecords(lbSeason26?.F, season26RawBest, name);
  });

  const searchLocations = buildSearchLocations(masterSkillList);

  return {
    ...nextState,
    masterSkillList, 
    searchLocations,
    kpiStats, 
    kpiTrends,
    settersWithImpact, 
    setterMet,
    teamsAggregated,
    playerLB_AT, 
    playerLB_2026,
    skillRunsHistory: nextState.skillRunsHistory || {},

    // PRECOMPUTED FLAT UI ARRAYS
    playerList_M_AT: computePlayerList(true, "M"),
    playerList_F_AT: computePlayerList(true, "F"),
    playerList_M_2026: computePlayerList("2026", "M"),
    playerList_F_2026: computePlayerList("2026", "F"),
    skillList_AT: cListAT,
    skillList_2026: cList2026,
    settersList: sList,
    teamList_gyms_AT: computeTeamList("gyms", true),
    teamList_teams_AT: computeTeamList("teams", true),
    teamList_gyms_2026: computeTeamList("gyms", "2026"),
    teamList_teams_2026: computeTeamList("teams", "2026"),
    
    skillRecords_M_AT,
    skillRecords_F_AT,
    skillRecords_M_2026,
    skillRecords_F_2026,
  };
}
