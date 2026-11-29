import { PlayerProfile, SkillData, SetterProfile, TeamProfile, SkillSendRecord } from "../types";
import { CONFIG, fixCountryEntity, getContinentData, isPlaceholderPlayer, normalizeName, isQualifiedAthlete, normalizeForSearch } from "./asr-utils.ts";
import {
  processRankingData,
  processLiveFeedData,
  processSetListData,
  processSettersData,
  parseSafeDate,
} from "./asr-data.ts";

const sortAthletesWithTiebreakers = (a: PlayerProfile, b: PlayerProfile) => {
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
};

const buildTieAwareRankMap = (qualifiedArr: PlayerProfile[]) => {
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
    const date = q.latestRunDate?.getTime() || Infinity;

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

export function computeAllState(payload: { rM: string; rF: string; rLive: string; rSet: string; hasTotalError: boolean; hasPartialError: boolean }) {
  const { rM, rF, rLive, rSet, hasTotalError, hasPartialError } = payload;

  const pM = processRankingData(rM || "", "M");
  const pF = processRankingData(rF || "", "F");
  const initialMetadata: Record<string, PlayerProfile & { allTimeRank?: number | "UR", openRank?: number | "UR" }> = {};

  pM.forEach(p => initialMetadata[p.pKey] = { ...p, gender: "M" });
  pF.forEach(p => initialMetadata[p.pKey] = { ...p, gender: "F" });

  const processed = processLiveFeedData(
    rLive || "",
    initialMetadata,
    processSetListData(rSet || ""),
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
      } else {
        p.openRank = rankVal;
        initialMetadata[p.pKey].openRank = rankVal;
      }
    });
  };

  // Calculate Open Ranks after processing live feed
  const openM = processed.openRankings.filter(
    (p: PlayerProfile) => p.gender === "M",
  );
  const openF = processed.openRankings.filter(
    (p: PlayerProfile) => p.gender === "F",
  );
  assignRanks(openM, "M", false);
  assignRanks(openF, "F", false);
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

  const allSetters = [
    ...processSettersData(rM || ""),
    ...processSettersData(rF || ""),
  ];

  const nextState = {
    data: processed.allTimeRankings,
    openData: processed.openRankings,
    season26Data: processed.season26Rankings,
    atPerfs: processed.allTimePerformances,
    opPerfs: processed.openPerformances,
    season26Perfs: processed.season26Performances,
    lbAT: processed.allTimeLeaderboards,
    lbOpen: processed.openLeaderboards,
    lbSeason26: processed.season26Leaderboards,
    atMet: processed.athleteMetadata,
    dnMap: processed.athleteDisplayNameMap,
    cMet: processed.skillMetadata,
    settersData: allSetters,
    atRawBest: processed.atRawBest,
    opRawBest: processed.opRawBest,
    season26RawBest: processed.season26RawBest,
    recentFeed: processed.recentFeed,
    skillRunsHistory: processed.skillRunsHistory,
    hasError: hasTotalError,
    hasPartialError: hasPartialError,
    lastUpdated: Date.now(),
  };

  const { 
      cMet, lbAT, lbOpen, lbSeason26, atRawBest, opRawBest, season26RawBest, dnMap, 
      data, 
      settersData, atMet, 
      openData, season26Data, atPerfs,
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
    const coordsMatch = String(meta.coordinates || "").match(
      /(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/,
    );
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
      isInterim?: boolean;
      pKey?: string;
      name?: string;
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
      .sort((a, b) => {
        const dA = parseSafeDate(a.date)?.getTime() ?? Infinity;
        const dB = parseSafeDate(b.date)?.getTime() ?? Infinity;
        return dA - dB;
      });
    const firstRunVideoUrl = datedRunsWithVideo[0]?.videoUrl || null;

    return {
      ...meta,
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
      totalAthletes: filteredM.length + filteredF.length,
      totalRuns: (skillRunsHistory?.[normName] || []).length || (filteredM.length + filteredF.length),
      allTimeMRecord: mRecs.length ? Math.min(...mRecs) : null,
      allTimeFRecord: fRecs.length ? Math.min(...fRecs) : null,
      allTimeAthletesM: athletesMAll,
      allTimeAthletesF: athletesFAll,
      athletesMAll,
      athletesFAll,
      totalAllTimeAthletes: filteredM.length + filteredF.length,
      totalAllTimeRuns: (skillRunsHistory?.[normName] || []).length || (filteredM.length + filteredF.length),
      parsedCoords: coordsMatch
        ? ([parseFloat(coordsMatch[1]), parseFloat(coordsMatch[2])] as [number, number])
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
          .map((c: SkillData) => c.country)
          .filter((v: string | undefined) => v && v !== "UNKNOWN"),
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

  const parsedRuns = allRuns.map((r) => ({
    ...r,
    timeMs: r.date ? (parseSafeDate(r.date)?.getTime() ?? NaN) : NaN
  }));

  const undatedRuns = parsedRuns.filter(r => isNaN(r.timeMs));
  const datedRuns = parsedRuns.filter(r => !isNaN(r.timeMs)).sort((a,b) => a.timeMs - b.timeMs);

  const uniquePlayersAtStart = new Set(undatedRuns.map(r => r.pKey).filter(Boolean));
  const uniqueSkillsAtStart = new Set(undatedRuns.map(r => String(r.challenge).toUpperCase()).filter(Boolean));
  const uniqueCountriesAtStart = new Set(
    undatedRuns.map(r => {
      const c = cMet?.[String(r.challenge).toUpperCase()];
      return c?.country;
    }).filter(v => v && v !== "UNKNOWN")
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
          const countryStr = cMet?.[skillKey]?.country;
          if (countryStr && countryStr !== "UNKNOWN") {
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
          const countryStr = cMet?.[skillKey]?.country;
          if (countryStr && countryStr !== "UNKNOWN") {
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

      const totalRuns = allSetSkills.reduce(
        (sum, c) => sum + (c.totalAllTimeRuns || 0),
        0,
      );

      return {
        ...s,
        leads: leadSkills.length,
        assists: assistSkills.length,
        sets: totalSkills,
        impact: totalRuns,
        films: athleteMeta?.films || 0,
        isAthlete: !!athleteMeta,
      };
    })
    .filter((s): s is NonNullable<typeof s> => s !== null);

  const setterMet: Record<string, SetterProfile> = {};
  settersWithImpact.forEach((s: SetterProfile) => {
    setterMet[normalizeName(s.name)] = s;
  });

  // PRECOMPUTE UNIQUE CITIES & COUNTRIES PER PLAYER (survives directory snapshot stripping)
  const playerGeoCounts = new Map<string, { cities: number; countries: number }>();
  Object.entries(atPerfs || {}).forEach(([pKey, perfs]) => {
    const uniqueCities = new Set<string>();
    const uniqueCountries = new Set<string>();
    (perfs || []).forEach((run: Record<string, unknown>) => {
      const skillKey = String(run.label || run.name || run.challenge || "").toUpperCase();
      const skillMeta = ((cMet && skillKey && cMet[skillKey]) || {}) as Record<string, unknown>;
      const city = String(run.city || skillMeta.city || "").trim().toUpperCase();
      const country = String(run.country || skillMeta.country || "").trim().toUpperCase();
      if (city && city !== "UNKNOWN" && city !== "N/A" && city !== "NONE") {
        uniqueCities.add(city);
      }
      if (country && country !== "UNKNOWN" && country !== "N/A" && country !== "NONE") {
        uniqueCountries.add(country);
      }
    });
    playerGeoCounts.set(pKey, {
      cities: uniqueCities.size,
      countries: uniqueCountries.size,
    });
  });

  // RECALCULATE COIN STAT IN REAL TIME
  // Formula: (sends * 0.1) + (leads * 0.2) + (assists * 0.1)
  const atDataMap = new Map<string, PlayerProfile>();
  data.forEach((p: PlayerProfile) => atDataMap.set(p.pKey, p));

  const allKeys = new Set([
    ...Object.keys(atMet || {}),
    ...Object.keys(setterMet || {}),
  ]);

  allKeys.forEach((pKey) => {
    const atPlayer = atDataMap.get(pKey);
    const sends = atPlayer?.sends || atMet[pKey]?.sends || 0;
    
    const setter = setterMet[pKey];
    const leads = setter?.leads || 0;
    const assists = setter?.assists || 0;

    const newCoins = (sends * 0.1) + (leads * 0.2) + (assists * 0.1);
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
  openData.forEach(hydratePlayerDerivedFields);
  season26Data.forEach(hydratePlayerDerivedFields);

  settersWithImpact.forEach((s) => {
    const pKey = s.pKey || normalizeName(s.name);
    s.contributionScore = atMet[pKey]?.contributionScore || setterMet[pKey]?.contributionScore || 0;
  });

  // TEAM STATS (Gyms and Countries)
  const computeTeamStats = (teamCategory: string, mode: boolean | string) => {
    const aggregated: Record<string, TeamProfile & { pts: number; players: (PlayerProfile & { contribution: number })[], playersCount: number }> = {};
    const isAllTime = mode === true || mode === "all-time";
    const sourcePlayers = isAllTime
      ? processed.allTimeRankings
      : (mode === "2026" ? season26Data : openData);

    (sourcePlayers || []).forEach((p: PlayerProfile) => {
      const pKey = p.pKey || normalizeName(p.name);
      if (!pKey) return;

      const playerRuns = Object.keys(p).includes("sends") ? p.sends : ((mode === "2026" ? processed.season26Performances?.[pKey] : (isAllTime ? processed.allTimePerformances?.[pKey] : processed.openPerformances?.[pKey]))?.length || 0);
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
          const perfs = mode === "2026" ? processed.season26Performances?.[pKey] : (isAllTime ? processed.allTimePerformances?.[pKey] : processed.openPerformances?.[pKey]);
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
      t.players.sort((a, b) => (b.contribution || 0) - (a.contribution || 0));
      t.bestPlayers = t.players.slice(0, 5);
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

    return Object.values(aggregated).sort((a: TeamProfile & { pts: number }, b: TeamProfile & { pts: number }) => b.pts - a.pts);
  };

  const teamsAggregated = {
    gyms: {
      open: computeTeamStats('gyms', false),
      allTime: computeTeamStats('gyms', true),
      season26: computeTeamStats('gyms', "2026")
    },
    teams: {
      open: computeTeamStats('teams', false),
      allTime: computeTeamStats('teams', true),
      season26: computeTeamStats('teams', "2026")
    }
  };

  // LEADERBOARDS
  const calculateLeaderboard = (sourceData: PlayerProfile[], mode: boolean | string) => {
    const qualifiedM = (sourceData || [])
      .filter((p: PlayerProfile) => p.gender === "M" && isQualifiedAthlete(p, mode))
      .sort(sortAthletesWithTiebreakers);
    const qualifiedF = (sourceData || [])
      .filter((p: PlayerProfile) => p.gender === "F" && isQualifiedAthlete(p, mode))
      .sort(sortAthletesWithTiebreakers);
      
    const rankMapM = buildTieAwareRankMap(qualifiedM);
    const rankMapF = buildTieAwareRankMap(qualifiedF);

    const mapM: Record<string, PlayerProfile> = {};
    const mapF: Record<string, PlayerProfile> = {};
    (sourceData || []).forEach((p: PlayerProfile) => {
      const rank = p.gender === "M" 
        ? rankMapM.get(p.pKey) || "UR" 
        : rankMapF.get(p.pKey) || "UR";
        
      const stats = { 
        ...p, 
        rank
      };
      if (p.gender === "M") mapM[p.pKey] = stats;
      else mapF[p.pKey] = stats;
    });
    return { M: mapM, F: mapF };
  };

  const playerLB_AT = calculateLeaderboard(data, true);
  const playerLB_2026 = calculateLeaderboard(season26Data, "2026");
  const playerLB_OP = calculateLeaderboard(openData, false);

  const computePlayerList = (mode: boolean | string, gen: string) => {
    const athletePool = mode === true || mode === "all-time" ? data : (mode === "2026" ? season26Data : openData);
    const allTimeRankedKeys = new Set((data || []).map((p: PlayerProfile) => p.pKey));
    const filtered = athletePool.filter((p: PlayerProfile) => p && p.gender === gen && !isPlaceholderPlayer(p.name) && (p.sends || 0) > 0);
    
    filtered.sort(sortAthletesWithTiebreakers);

    const qual: PlayerProfile[] = [];
    const unranked: PlayerProfile[] = [];
    filtered.forEach((p: PlayerProfile) => {
      if (isQualifiedAthlete(p, mode)) {
        qual.push(p);
      } else {
        if (mode === "2026" || mode === true || mode === "all-time" || allTimeRankedKeys.has(p.pKey)) {
          unranked.push(p);
        }
      }
    });

    const qualRankMap = buildTieAwareRankMap(qual);
    const fQual = qual.map((p, i) => ({
      ...p,
      currentRank: qualRankMap.get(p.pKey) ?? i + 1,
      isQualified: true,
      shouldFade: false,
    }));
    const fUnranked = unranked.map((p) => ({ ...p, currentRank: "UR", isQualified: false, shouldFade: true }));
    
    const dividerLabel = "SEND 3+ CHALLENGES TO GET RANKED";
    const dividerRow: PlayerProfile = {
      pKey: "__divider__",
      name: dividerLabel,
      gender: gen === "F" ? "F" : "M",
      rating: 0,
      sends: 0,
      isDivider: true,
      label: dividerLabel,
    };

    if ((mode === false || mode === "open" || mode === "2026") && fQual.length === 0) return [dividerRow, ...fUnranked];
    return fQual.length && fUnranked.length ? [...fQual, dividerRow, ...fUnranked] : [...fQual, ...fUnranked];
  };

  const assignTieRanks = <T,>(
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

  const computeTeamList = (cat: string, mode: boolean | string) => {
    const contextStr = mode === "2026" ? "season26" : (mode === true || mode === "all-time" ? "allTime" : "open");
    let arr = ((teamsAggregated as Record<string, Record<string, (TeamProfile & { pts: number; runsCount?: number })[]>>)?.[cat]?.[contextStr] || []) as (TeamProfile & { pts: number; runsCount?: number })[];
    arr = [...arr].sort((a, b) => (b.pts || 0) - (a.pts || 0) || (b.runsCount || 0) - (a.runsCount || 0));
    return assignTieRanks(
      arr.map((t) => ({ ...t, category: cat })),
      (prev, curr) =>
        Math.abs((prev.pts || 0) - (curr.pts || 0)) < 1e-6 &&
        (prev.runsCount || 0) === (curr.runsCount || 0),
    );
  };

  const cListAT = assignTieRanks(
    [...masterSkillList]
      .filter((c: SkillData) => c.isAllTimeSkill)
      .sort((a: SkillData, b: SkillData) => (b.totalAllTimeRuns || 0) - (a.totalAllTimeRuns || 0)),
    (prev, curr) => (prev.totalAllTimeRuns || 0) === (curr.totalAllTimeRuns || 0),
  );
    
  const cListOP = assignTieRanks(
    masterSkillList
      .filter((c: SkillData) => c.isOpenSkill)
      .map((c: SkillData) => {
        const mCount = Object.keys(lbOpen?.M?.[String(c.name).toUpperCase()] || {}).length;
        const fCount = Object.keys(lbOpen?.F?.[String(c.name).toUpperCase()] || {}).length;
        return { ...c, openRuns: mCount + fCount };
      })
      .sort((a, b) => b.openRuns - a.openRuns),
    (prev, curr) => prev.openRuns === curr.openRuns,
  );
    
  const cList2026 = assignTieRanks(
    masterSkillList
      .filter((c: SkillData) => c.is2026Skill)
      .map((c: SkillData) => {
        const mCount = Object.keys(lbSeason26?.M?.[String(c.name).toUpperCase()] || {}).length;
        const fCount = Object.keys(lbSeason26?.F?.[String(c.name).toUpperCase()] || {}).length;
        return { ...c, season26Runs: mCount + fCount };
      })
      .sort((a, b) => b.season26Runs - a.season26Runs),
    (prev, curr) => prev.season26Runs === curr.season26Runs,
  );
  const sList = assignTieRanks(
    [...settersWithImpact].sort(
      (a: SetterProfile, b: SetterProfile) =>
        (b.impact || 0) - (a.impact || 0) || (b.sets || 0) - (a.sets || 0),
    ),
    (prev, curr) =>
      (prev.impact || 0) === (curr.impact || 0) &&
      (prev.sets || 0) === (curr.sets || 0),
  );

  const skillRecords_M_AT: Record<string, SkillSendRecord[]> = {};
  const skillRecords_F_AT: Record<string, SkillSendRecord[]> = {};
  const skillRecords_M_OP: Record<string, SkillSendRecord[]> = {};
  const skillRecords_F_OP: Record<string, SkillSendRecord[]> = {};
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

        const rawEntry = (rawBestSector?.[pKey] as Record<string, { videoUrl?: string; date?: string | null }>)?.[normC] ||
          (rawBestSector?.[pKey] as Record<string, { videoUrl?: string; date?: string | null }>)?.[cName];
        const send = runsForSkill.find(r => r.pKey === pKey && Math.abs((r.time as number) - num) < 0.001) ||
          runsForSkill.find(r => r.pKey === pKey);

        return {
          pKey,
          time: num,
          pts: skillPoints,
          videoUrl: rawEntry?.videoUrl,
          date: (rawEntry?.date ?? send?.date ?? null) as string | null,
          isInterim,
          name: isInterim ? "INTERIM TOP TIME" : undefined
        };
      })
      .sort((a, b) => {
        if (a.isInterim && !b.isInterim) return -1;
        if (!a.isInterim && b.isInterim) return 1;
        const aDate = a.date ? (parseSafeDate(a.date as string)?.getTime() ?? Infinity) : Infinity;
        const bDate = b.date ? (parseSafeDate(b.date as string)?.getTime() ?? Infinity) : Infinity;
        if (aDate !== bDate) return aDate - bDate;
        const aName = String(atMet?.[a.pKey]?.name || dnMap?.[a.pKey] || a.pKey || "").toUpperCase();
        const bName = String(atMet?.[b.pKey]?.name || dnMap?.[b.pKey] || b.pKey || "").toUpperCase();
        return aName.localeCompare(bName);
      });

    let currentRank = 1;
    let prevDate = -1;
    return sorted.map((r, i) => {
      const rDate = r.date ? (parseSafeDate(r.date as string)?.getTime() ?? Infinity) : Infinity;
      if (i === 0 || rDate !== prevDate) {
        currentRank = i + 1;
        prevDate = rDate;
      }
      return { ...r, rank: currentRank };
    });
  };

  masterSkillList.forEach((c) => {
    const name = c.name;
    skillRecords_M_AT[name] = computeRecords(lbAT?.M, atRawBest, name);
    skillRecords_F_AT[name] = computeRecords(lbAT?.F, atRawBest, name);
    skillRecords_M_OP[name] = computeRecords(lbOpen?.M, opRawBest, name);
    skillRecords_F_OP[name] = computeRecords(lbOpen?.F, opRawBest, name);
    skillRecords_M_2026[name] = computeRecords(lbSeason26?.M, season26RawBest, name);
    skillRecords_F_2026[name] = computeRecords(lbSeason26?.F, season26RawBest, name);
  });

  const locationMap = new Map<
    string,
    {
      name: string;
      city: string;
      stateProv: string;
      country: string;
      flag: string;
      count: number;
      normName: string;
    }
  >();
  masterSkillList.forEach((c) => {
    if (!c) return;
    const city = String(c.city || "").trim();
    const stateProv = String(c.stateProv || "").trim();
    const country = String(c.country || "").trim();
    const locKey = normalizeForSearch(`${city}, ${stateProv}, ${country}`);
    if (!locKey) return;
    const existing = locationMap.get(locKey);
    if (!existing) {
      const locName = [city, stateProv, country].filter(Boolean).join(", ");
      locationMap.set(locKey, {
        name: locName,
        city,
        stateProv,
        country,
        flag: String(c.flag || "").trim(),
        count: 1,
        normName: normalizeForSearch(locName),
      });
    } else {
      existing.count += 1;
    }
  });
  const searchLocations = Array.from(locationMap.values()).sort(
    (a, b) => b.count - a.count,
  );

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
    playerLB_OP,
    playerLB_2026,
    skillRunsHistory: nextState.skillRunsHistory || {},

    // PRECOMPUTED FLAT UI ARRAYS
    playerList_M_AT: computePlayerList(true, "M"),
    playerList_F_AT: computePlayerList(true, "F"),
    playerList_M_OP: computePlayerList(false, "M"),
    playerList_F_OP: computePlayerList(false, "F"),
    playerList_M_2026: computePlayerList("2026", "M"),
    playerList_F_2026: computePlayerList("2026", "F"),
    skillList_AT: cListAT,
    skillList_OP: cListOP,
    skillList_2026: cList2026,
    settersList: sList,
    teamList_gyms_AT: computeTeamList("gyms", true),
    teamList_teams_AT: computeTeamList("teams", true),
    teamList_gyms_OP: computeTeamList("gyms", false),
    teamList_teams_OP: computeTeamList("teams", false),
    teamList_gyms_2026: computeTeamList("gyms", "2026"),
    teamList_teams_2026: computeTeamList("teams", "2026"),
    
    skillRecords_M_AT,
    skillRecords_F_AT,
    skillRecords_M_OP,
    skillRecords_F_OP,
    skillRecords_M_2026,
    skillRecords_F_2026,
  };
}

export function computeSimulatedPlacement(targetTime: number, records: Array<{ time: number, rank: number | string }>) {
  let rank = 1;
  for (let i = 0; i < records.length; i++) {
      if (targetTime < records[i].time) {
          break;
      }
      if (targetTime === records[i].time) {
          rank = Number(records[i].rank);
          break;
      }
      rank++;
  }
  return rank;
}

export function computeOriginalRanks(athletePool: PlayerProfile[]) {
  const ranks: Record<string, number> = {};
  const sorted = [...athletePool]
      .filter(a => a.currentRank !== "UR" && a.rating !== undefined)
      .sort(sortAthletesWithTiebreakers);
  sorted.forEach((a, idx) => ranks[a.pKey] = idx + 1);
  return ranks;
}

export function computeLiveLadderWindow(
  records: Array<{ pKey: string; time: number; pts: number; rank: number | string }>,
  myKey: string,
  myName: string,
  targetTime: number,
  simulatedPts: number,
  athletePool: PlayerProfile[]
) {
  const recordsWithMe = [...records];
  const myIndex = recordsWithMe.findIndex(r => r.pKey === myKey);
  
  if (myIndex !== -1) {
      recordsWithMe[myIndex] = { ...recordsWithMe[myIndex], time: targetTime, pts: simulatedPts };
  } else {
      recordsWithMe.push({ pKey: myKey, time: targetTime, pts: simulatedPts, rank: 0 });
  }

  const namedRecords = recordsWithMe.map(r => ({
      ...r,
      name: r.pKey === myKey ? myName : (athletePool.find(a => a.pKey === r.pKey)?.name || "Unknown"),
      isMe: r.pKey === myKey
  }));

  namedRecords.sort((a, b) => a.time - b.time);

  let curRank = 1;
  for (let i = 0; i < namedRecords.length; i++) {
      if (i > 0 && namedRecords[i].time > namedRecords[i - 1].time) {
          curRank = i + 1;
      }
      namedRecords[i].rank = curRank;
  }

  const myLiveRankIndex = namedRecords.findIndex(r => r.isMe);
  const startIdx = Math.max(0, myLiveRankIndex - 1);
  const endIdx = Math.min(namedRecords.length, startIdx + 3);
  
  let finalStart = startIdx;
  if (endIdx - startIdx < 3) {
      finalStart = Math.max(0, endIdx - 3);
  }

  return namedRecords.slice(finalStart, endIdx);
}

export function computeSimulatedGlobalImpact(
  selectedAthlete: PlayerProfile,
  targetTime: number,
  skillName: string,
  fullLeaderboards: Record<string, Record<string, number>>,
  athletePool: PlayerProfile[],
  skillRecord: number,
  originalRanks: Record<string, number>,
  cMet?: Record<string, SkillData>,
) {
  const existingTimesList = fullLeaderboards[skillName] || {};
  let minOtherTime = Infinity;
  for (const pKey in existingTimesList) {
      const t = existingTimesList[pKey];
      if (pKey !== selectedAthlete.pKey && typeof t === "number" && t > 0 && t < minOtherTime) {
          minOtherTime = t;
      }
  }
  
  const simulatedCR = Math.min(minOtherTime !== Infinity ? minOtherTime : skillRecord, targetTime > 0 ? targetTime : skillRecord);

  const simulatedRatings: Record<string, number> = {};
  const totalPointsDestroyed = 0;
  
  for (const pt of athletePool) {
      const earnedChallengePts: number[] = [];
      
      for (const cName in fullLeaderboards) {
          let time = fullLeaderboards[cName][pt.pKey];
          if (cName === skillName && pt.pKey === selectedAthlete.pKey) {
              time = targetTime;
          }
          if (typeof time === "number" && time > 0) {
              const normC = String(cName).toUpperCase();
              const lvlPts = Number(cMet?.[normC]?.points ?? cMet?.[cName]?.points ?? 0);
              earnedChallengePts.push(lvlPts);
          }
      }
      
      const top10 = earnedChallengePts.sort((a, b) => b - a).slice(0, 10);
      const top10Sum = top10.reduce((sum, v) => sum + v, 0);
      simulatedRatings[pt.pKey] = top10.length > 0 ? top10Sum / top10.length : 0;
  }

  const mySimRating = Math.round(simulatedRatings[selectedAthlete.pKey] * 1000000) / 1000000;
  let simulatedGlobalRank = 1;
  
  for (const pt of athletePool) {
      if (pt.pKey === selectedAthlete.pKey) continue;
      if (!pt.currentRank || pt.currentRank === "UR") continue;

      const theirSimRating = Math.round(simulatedRatings[pt.pKey] * 1000000) / 1000000;
      if (theirSimRating > mySimRating) {
          simulatedGlobalRank++;
      }
  }

  const currentRating = Math.round((selectedAthlete.rating || 0) * 1000000) / 1000000;
  
  const newRanks: Record<string, number> = {};
  const sortedNew = [...athletePool]
      .filter(a => a.currentRank !== "UR" && a.rating !== undefined)
      .sort((a, b) => simulatedRatings[b.pKey] - simulatedRatings[a.pKey]);
  sortedNew.forEach((a, idx) => newRanks[a.pKey] = idx + 1);

  let athletesDemoted = 0;
  for (const pKey of Object.keys(originalRanks)) {
      if (pKey === selectedAthlete.pKey) continue;
      if ((newRanks[pKey] || 0) > (originalRanks[pKey] || 0)) {
          athletesDemoted++;
      }
  }

  return {
      originalRating: selectedAthlete.rating || 0,
      newRating: mySimRating,
      originalRank: selectedAthlete.currentRank || "UR",
      newRank: simulatedGlobalRank,
      isImprovement: mySimRating > currentRating,
      pointsDestroyed: totalPointsDestroyed,
      athletesDemoted,
      beatsCR: targetTime < skillRecord,
      simulatedCR
  };
}
