import { useMemo } from "react";
import {
  TEAM_SQUAD_SCORING_LIMIT,
  expandPerfActivityItems,
  formatIsoCalendarDate,
  normalizeName,
  splitPersonList,
} from "../lib/asr-utils";
import { compareChronologicalSends, parseSafeDate } from "../lib/asr-client-stats";
import { STAT_DEFINITIONS } from "../lib/stat-definitions";
import { Zap, Waypoints } from "lucide-react";
import { PlayerProfile, TeamProfile, ASRDataContext, SetterProfile, SkillData, RunHistoryEntry, PerfRecord } from "../types";

const EMPTY_OBJ = {};
const EMPTY_ARR: unknown[] = [];
const EMPTY_LB = { M: {}, F: {} };

export const usePlayerDetailsData = (
  player: PlayerProfile,
  activeMode: "all-time" | "2026",
  dataContext: ASRDataContext,
  includeVault = false,
) => {
  const playerLB_AT = dataContext.playerLB_AT || EMPTY_LB;
  const playerLB_2026 = dataContext.playerLB_2026 || EMPTY_LB;
  const atMet = dataContext.atMet || EMPTY_OBJ;
  const cMet = dataContext.cMet || EMPTY_OBJ;
  const pRaw = dataContext.pRaw || EMPTY_OBJ;
  const setterMet = dataContext.setterMet || EMPTY_OBJ;
  const lbAT_Skills = dataContext.lbAT_Skills || dataContext.lbAT || EMPTY_LB;
  const skillRunsHistory = dataContext.skillRunsHistory || EMPTY_OBJ;
  const masterSkillList = dataContext.masterSkillList || EMPTY_ARR;

  const pKey = player.pKey || normalizeName(player.name);
  const meta = atMet[pKey] || player;

  const stats = useMemo(() => {
    const lb =
      (activeMode === "2026" ? playerLB_2026 : playerLB_AT) || EMPTY_LB;
    const allStats = { ...(lb.M || {}), ...(lb.F || {}) } as Record<string, PlayerProfile>;
    const pData = allStats[pKey] || ({} as Partial<PlayerProfile>);

    return {
      rank: pData.rank || "UR",
      rating: Number(pData.rating || 0),
      pts: Number(pData.pts || 0),
      challenges: Number(pData.challenges || 0),
      sends: Number(pData.sends || 0),
      firstSends:
        pData.firstSends !== undefined
          ? Number(pData.firstSends)
          : activeMode === "all-time"
            ? Number(meta.firstSends || 0)
            : 0,
    };
  }, [playerLB_AT, playerLB_2026, activeMode, pKey, meta]);

  const sends = useMemo(() => {
    const sourceData = pRaw || {};
    const raw = sourceData[activeMode]?.[pKey] || [];
    return raw
      .map((r: Record<string, unknown>) => ({
        ...r, pts: r.skillPoints,
        skillMeta: cMet[((r.label as string) || "").toUpperCase()],
      }))
      .sort(
        (a: Record<string, unknown>, b: Record<string, unknown>) => {
          const aPts = (a.pts ?? a.points ?? 0) as number;
          const bPts = (b.pts ?? b.points ?? 0) as number;
          if (bPts !== aPts) {
            return bPts - aPts;
          }
          const aTime = (a.num ?? a.time ?? Infinity) as number;
          const bTime = (b.num ?? b.time ?? Infinity) as number;
          return aTime - bTime;
        }
      );
  }, [pRaw, pKey, activeMode, cMet]);

  const allRuns = useMemo(() => {
    const sourceData = pRaw || {};
    return sourceData["all-time"]?.[pKey] || [];
  }, [pRaw, pKey]);

  const allActivityRuns = useMemo(
    () =>
      expandPerfActivityItems(allRuns, {
        pKey,
        skillRunsHistory: skillRunsHistory as Record<
          string,
          ReadonlyArray<{
            pKey?: string;
            name?: string;
            date?: string | null;
            isInterim?: boolean;
          }>
        >,
      }),
    [allRuns, pKey, skillRunsHistory],
  );

  const allTimeSends = useMemo(() => {
    const atStats = {
      ...(playerLB_AT?.M || {}),
      ...(playerLB_AT?.F || {}),
    } as Record<string, PlayerProfile>;
    const lbSends = Number(atStats[pKey]?.sends ?? meta.sends ?? 0);
    const runsSendSum = allRuns.reduce(
      (acc: number, r: { sendCount?: number }) =>
        acc + Math.max(1, Math.round(Number(r?.sendCount || 1))),
      0,
    );
    return Math.max(lbSends, runsSendSum);
  }, [playerLB_AT, pKey, meta.sends, allRuns]);

  const setterInfo = setterMet?.[pKey];

  const skillsSet = useMemo(() => {
    const splitNames = (val?: string | string[]) =>
      splitPersonList(val).map((s) => normalizeName(s)).filter(Boolean);
    return Object.entries(cMet)
      .filter((entry): entry is [string, SkillData] => {
        const c = entry[1] as SkillData;
        const leads = splitNames(c.leadSetters);
        const assists = splitNames(c.assistantsetters);
        return leads.includes(pKey) || assists.includes(pKey);
      })
      .map(([name, c]) => {
        const isLead = splitNames(c.leadSetters).includes(pKey);
        const normName = String(name).toUpperCase();
        const mc = (masterSkillList as SkillData[]).find(
          (challenge) => String(challenge.name).toUpperCase() === normName,
        );
        const historyRuns = (skillRunsHistory[normName] || []) as RunHistoryEntry[];
        const skillRuns =
          mc?.totalAllTimeRuns ||
          historyRuns.length ||
          Object.keys(lbAT_Skills.M?.[name] || {}).length +
            Object.keys(lbAT_Skills.F?.[name] || {}).length;

        const datedRuns = historyRuns
          .filter((r) => !r?.isInterim && r?.date && parseSafeDate(String(r.date)))
          .sort(compareChronologicalSends);

        const datedRunsWithVideo = datedRuns.filter((r) => Boolean(r.videoUrl));
        const anyRunWithVideo = historyRuns.find((r) => !r?.isInterim && Boolean(r?.videoUrl));
        const resolvedVideoUrl =
          datedRunsWithVideo[0]?.videoUrl ||
          c.demoVideo ||
          c.videoUrl ||
          mc?.videoUrl ||
          anyRunWithVideo?.videoUrl ||
          "";

        const parsedDateSet =
          c.dateSet && parseSafeDate(String(c.dateSet))
            ? formatIsoCalendarDate(String(c.dateSet))
            : null;
        const resolvedDate =
          parsedDateSet ||
          (datedRuns[0]?.date ? formatIsoCalendarDate(String(datedRuns[0].date)) : null);
        const ptsVal = Number(c.points ?? 0);

        return {
          name,
          ...c,
          pts: ptsVal,
          points: ptsVal,
          videoUrl: resolvedVideoUrl,
          date: resolvedDate,
          role: isLead ? "LEAD" : "ASSIST",
          sends: skillRuns,
          impact: skillRuns,
        };
      })
      .sort((a: { pts: number; date?: string | null; sends: number }, b: { pts: number; date?: string | null; sends: number }) => {
        if (b.pts !== a.pts) return b.pts - a.pts;
        const aTime = a.date ? (parseSafeDate(a.date)?.getTime() || 0) : 0;
        const bTime = b.date ? (parseSafeDate(b.date)?.getTime() || 0) : 0;
        if (bTime !== aTime) return bTime - aTime;
        return b.sends - a.sends;
      });
  }, [cMet, pKey, lbAT_Skills, skillRunsHistory, masterSkillList]);

  const rankListSets = useMemo(() => {
    let currentRank = 1;
    return skillsSet.map(
      (
        s: {
          length?: string | number;
          dateSet?: string;
          date?: string | null;
          name?: string;
          rating?: number;
          pts?: number;
          videoUrl?: string;
          sends: number;
        },
        i: number,
      ) => {
        if (i > 0 && s.pts !== skillsSet[i - 1].pts) {
          currentRank = i + 1;
        }
        return {
          ...s,
          rank: currentRank,
          athleteSlug: s.name,
          pKey: s.name,
        };
      },
    );
  }, [skillsSet]);

  const mappedSetsChartData = useMemo(() => {
    return skillsSet.map((s: { length?: string | number; dateSet?: string; date?: string | null; name?: string; rating?: number }) => ({
      ...s,
      date: s.date || s.dateSet,
    }));
  }, [skillsSet]);

  const calculatedAvgLength = useMemo(() => {
    const lengths = skillsSet
      .filter(
        (c: { length?: string | number }) => !isNaN(parseFloat(String(c.length))) && parseFloat(String(c.length)) > 0,
      )
      .map((c: { length?: string | number }) => parseFloat(String(c.length)));
    if (!lengths.length) return 0;
    return (
      lengths.reduce((sum: number, l: number) => sum + l, 0) / lengths.length
    );
  }, [skillsSet]);

  const vitals = useMemo(() => {
    return {
      height: meta.height || meta.vitals?.height || "-",
      weight: meta.weight || meta.vitals?.weight || "-",
      wingspan: meta.wingspan || meta.vitals?.wingspan || "-",
      apeIndex:
        meta.apeIndex ||
        (meta.vitals?.wingspan && meta.vitals?.height
          ? (
              parseFloat(meta.vitals.wingspan) - parseFloat(meta.vitals.height)
            ).toFixed(2)
          : "-"),
      shoe: meta.shoe || "-",
      shoeSize: meta.shoeSize || "-",
    };
  }, [meta]);

  const rankListRuns = useMemo(() => {
    return sends.map((r: PerfRecord & { skillMeta?: SkillData }) => ({
      ...r, pts: r.skillPoints,
      pKey: r.pKey || r.label,
    }));
  }, [sends]);

  const vaultItems = useMemo(() => {
    if (!includeVault) {
      return {
        podium: { gold: 0, silver: 0, bronze: 0 },
        tokens: [],
        trophies: [],
        cards: [],
      };
    }
    const allTimeStats = { ...(playerLB_AT?.M || {}), ...(playerLB_AT?.F || {}) } as Record<string, PlayerProfile>;
    const vaultAtData = allTimeStats[pKey] || ({} as Partial<PlayerProfile>);

    const golds = allRuns.filter((r: { rank?: number }) => r.rank === 1).length;
    const silvers = allRuns.filter((r: { rank?: number }) => r.rank === 2).length;
    const bronzes = allRuns.filter((r: { rank?: number }) => r.rank === 3).length;
    const impact = Number(setterInfo?.impact || 0);
    const rating = Number(vaultAtData.rating || 0);

    const podium = { gold: golds, silver: silvers, bronze: bronzes };

    const tokens = [
      {
        id: "t5",
        title: "🪙",
        count: (meta.contributionScore || 0).toFixed(2),
        icon: "🪙",
        date: "Contribution",
        hintTitle: STAT_DEFINITIONS.coins.title,
        hint: STAT_DEFINITIONS.coins.description,
      },
    ];

    const trophies: { id: string; tier: number; title: string; metric: string | number; metricLabel?: string; date?: string }[] = [];

    const cards = [
      {
        id: "c1",
        title: "Apex Specialist",
        metric: rating.toFixed(2),
        metricLabel: "TOP-10 MEAN RATING",
        tier: rating >= 90 ? 3 : rating >= 80 ? 2 : 1,
        maxTier: 3,
        progress: Math.min(100, rating),
        nextGoal: rating >= 90 ? 100 : rating >= 80 ? 90 : 80,
        rarity: rating >= 95 ? "mythic" : rating >= 85 ? "epic" : "rare",
        locked: false,
        icon: <Zap size={24} />,
        date: "Current Standing",
        telemetry: [
          { label: "TOP RANK", value: vaultAtData.rank || "UR" },
        ],
      },
    ];

    if (impact > 0) {
      cards.push({
        id: "c3",
        title: "Architect",
        metric: String(impact),
        metricLabel: "SETTER IMPACT",
        tier: impact >= 1000 ? 3 : impact >= 500 ? 2 : 1,
        maxTier: 3,
        progress: impact,
        nextGoal: impact >= 1000 ? 1000 : impact >= 500 ? 1000 : 500,
        rarity: impact >= 1000 ? "mythic" : impact >= 500 ? "epic" : "rare",
        locked: false,
        icon: <Waypoints size={24} />,
        date: "Global Design",
        telemetry: [
          { label: "LEAD SETS", value: setterInfo?.leads || 0 },
          { label: "ASSISTS", value: setterInfo?.assists || 0 },
        ],
      });
    }

    return { podium, tokens, trophies, cards };
  }, [includeVault, meta, allRuns, setterInfo, pKey, playerLB_AT]);

  return {
    meta,
    pKey,
    stats,
    sends,
    allRuns,
    allActivityRuns,
    allTimeSends,
    setterInfo,
    skillsSet,
    rankListSets,
    mappedSetsChartData,
    calculatedAvgLength,
    vitals,
    rankListRuns,
    vaultItems,
  };
};

export const useTeamDetailsData = (
  team: TeamProfile,
  mode: "all-time" | "2026",
  dataContext: ASRDataContext,
  includeVault = false,
) => {
  const atMet = dataContext?.atMet || EMPTY_OBJ;
  const settersWithImpact = (dataContext?.settersWithImpact || EMPTY_ARR) as SetterProfile[];
  const pRaw = dataContext?.pRaw || EMPTY_OBJ;
  const teamsAggregated = (dataContext?.teamsAggregated || EMPTY_OBJ) as Record<
    string,
    Record<string, TeamProfile[] | undefined>
  >;

  const contextStr = mode === "2026" ? "season26" : "allTime";
  const targetUpper = (team?.name || "").toUpperCase();

  const resolvedCategory = useMemo(() => {
    if (team?.category === "gyms" || team?.category === "teams") {
      return team.category;
    }
    const inTeams = (teamsAggregated?.["teams"]?.[contextStr] || []).some(
      (t: { name?: string }) => (t.name || "").toUpperCase() === targetUpper,
    );
    if (inTeams) return "teams";
    return "gyms";
  }, [team?.category, teamsAggregated, contextStr, targetUpper]);

  const teamsAggregatedMap =
    teamsAggregated?.[resolvedCategory] || teamsAggregated?.["gyms"];
  const teamsAgg = teamsAggregatedMap?.[contextStr] || [];
  const allTimeTeamsAgg = teamsAggregatedMap?.["allTime"] || [];

  const tMeta = Array.isArray(teamsAgg)
    ? teamsAgg.find(
        (t: { name?: string }) =>
          (t.name || "").toUpperCase() === targetUpper,
      ) || team
    : team;

  const allTimeTMeta = Array.isArray(allTimeTeamsAgg)
    ? allTimeTeamsAgg.find(
        (t: { name?: string }) =>
          (t.name || "").toUpperCase() === targetUpper,
      ) || team
    : team;

  const players = useMemo<Array<PlayerProfile & { contribution?: number }>>(() => {
    if (tMeta?.players) {
      return [...tMeta.players].sort(
        (a: PlayerProfile & { contribution?: number }, b: PlayerProfile & { contribution?: number }) => (b.contribution || 0) - (a.contribution || 0),
      );
    }
    const season26Data = dataContext.season26Data;
    const allTimeData = (dataContext.data && dataContext.data.length > 0 ? dataContext.data : Object.values(atMet)) as PlayerProfile[];
    const source = mode === "2026" ? (season26Data || []) : allTimeData;
    return source
      .filter((p: PlayerProfile) => {
        if (!targetUpper) return false;
        const gymMatch =
          p.homeGym && p.homeGym.toUpperCase() === targetUpper;
        const teamsMatch =
          p.teams &&
          p.teams.some(
            (t: { name?: string } | string) => (typeof t === "string" ? t : (t?.name || "")).toUpperCase() === targetUpper,
          );
        return gymMatch || teamsMatch;
      })
      .map((p: PlayerProfile & { pts?: number }) => ({ ...p, contribution: p.pts || 0 }))
      .sort((a: PlayerProfile & { contribution?: number }, b: PlayerProfile & { contribution?: number }) => (b.contribution || 0) - (a.contribution || 0));
  }, [atMet, dataContext.data, dataContext.season26Data, mode, targetUpper, tMeta]);

  const allTimePlayers = useMemo<Array<PlayerProfile & { contribution?: number }>>(() => {
    if (allTimeTMeta?.players) {
      return [...allTimeTMeta.players].sort(
        (a: PlayerProfile & { contribution?: number }, b: PlayerProfile & { contribution?: number }) => (b.contribution || 0) - (a.contribution || 0),
      );
    }
    const allTimeData = (dataContext.data && dataContext.data.length > 0 ? dataContext.data : Object.values(atMet)) as PlayerProfile[];
    return allTimeData
      .filter((p: PlayerProfile) => {
        if (!targetUpper) return false;
        const gymMatch =
          p.homeGym && p.homeGym.toUpperCase() === targetUpper;
        const teamsMatch =
          p.teams &&
          p.teams.some(
            (t: { name?: string } | string) => (typeof t === "string" ? t : (t?.name || "")).toUpperCase() === targetUpper,
          );
        return gymMatch || teamsMatch;
      })
      .map((p: PlayerProfile & { pts?: number }) => ({ ...p, contribution: p.pts || 0 }))
      .sort((a: PlayerProfile & { contribution?: number }, b: PlayerProfile & { contribution?: number }) => (b.contribution || 0) - (a.contribution || 0));
  }, [allTimeTMeta, atMet, dataContext.data, targetUpper]);

  const setters = useMemo(() => {
    return settersWithImpact
      .filter((s: SetterProfile) => {
        const normalizedTarget = (team?.name || "").toUpperCase();
        if (!normalizedTarget) return false;
        const gymMatch =
          s.homeGym && s.homeGym.toUpperCase() === normalizedTarget;
        const teamsMatch =
          s.teams &&
          s.teams.some(
            (t: { name?: string } | string) => (typeof t === "string" ? t : (t?.name || "")).toUpperCase() === normalizedTarget,
          );
        return gymMatch || teamsMatch;
      })
      .sort((a: SetterProfile, b: SetterProfile) => (b.impact || 0) - (a.impact || 0));
  }, [settersWithImpact, team.name]);

  const playerStats = useMemo(() => {
    const squadSum = players
      .slice(0, TEAM_SQUAD_SCORING_LIMIT)
      .reduce(
        (sum: number, p: PlayerProfile & { contribution?: number }) =>
          sum + (p.contribution || 0),
        0,
      );
    const fullRosterSum = players.reduce(
      (sum: number, p: PlayerProfile & { contribution?: number }) =>
        sum + (p.contribution || 0),
      0,
    );
    const sendsSum = players.reduce(
      (sum: number, p: PlayerProfile & { totalAllTimeRuns?: number }) =>
        sum + (p.sends || p.totalAllTimeRuns || 0),
      0,
    );
    return {
      points:
        typeof tMeta?.pts === "number" && tMeta.pts > 0 ? tMeta.pts : squadSum,
      totalRosterPts:
        typeof tMeta?.totalRosterPts === "number" && tMeta.totalRosterPts > 0
          ? tMeta.totalRosterPts
          : fullRosterSum,
      sends:
        typeof tMeta?.runsCount === "number" && tMeta.runsCount > 0
          ? tMeta.runsCount
          : sendsSum,
    };
  }, [players, tMeta?.pts, tMeta?.totalRosterPts, tMeta?.runsCount]);

  const allTimeTotalRosterPts = useMemo(() => {
    if (
      typeof allTimeTMeta?.totalRosterPts === "number" &&
      allTimeTMeta.totalRosterPts > 0
    ) {
      return allTimeTMeta.totalRosterPts;
    }
    return allTimePlayers.reduce(
      (sum: number, p: PlayerProfile & { contribution?: number }) =>
        sum + (p.contribution || 0),
      0,
    );
  }, [allTimePlayers, allTimeTMeta?.totalRosterPts]);

  const setterStats = useMemo(
    () => ({
      impact: setters.reduce((sum: number, s: SetterProfile) => sum + (s.impact || 0), 0),
      sets: setters.reduce((sum: number, s: SetterProfile) => sum + (s.sets || 0), 0),
    }),
    [setters],
  );

  const playerTuples = useMemo(() => {
    let currentRank = 1;
    return players.map((p: PlayerProfile & { contribution?: number }, i: number) => {
      const val = Math.round((p.contribution || 0) * 100);
      const prevVal =
        i > 0 ? Math.round((players[i - 1].contribution || 0) * 100) : val;
      if (i > 0 && val !== prevVal) {
        currentRank = i + 1;
      }
      return [
        p.pKey || normalizeName(p.name),
        p.contribution,
        undefined,
        currentRank,
      ];
    });
  }, [players]);

  const setterTuples = useMemo(() => {
    let currentRank = 1;
    return setters.map((s: SetterProfile, i: number) => {
      const val = s.impact || 0;
      const prevVal = i > 0 ? setters[i - 1].impact || 0 : val;
      if (i > 0 && val !== prevVal) {
        currentRank = i + 1;
      }
      return [
        s.pKey || normalizeName(s.name),
        s.impact,
        undefined,
        currentRank,
      ];
    });
  }, [setters]);

  const vaultItems = useMemo(() => {
    if (!includeVault) {
      return {
        podium: { gold: 0, silver: 0, bronze: 0 },
        tokens: [],
      };
    }
    let golds = 0,
      silvers = 0,
      bronzes = 0,
      coins = 0;
    const uniqueMembers = new Map<string, Record<string, unknown>>();

    allTimePlayers.forEach((p: PlayerProfile) => {
      const pKey = p.pKey || normalizeName(p.name);
      uniqueMembers.set(pKey, {
        ...uniqueMembers.get(pKey),
        ...p,
        isPlayer: true,
      });
    });

    setters.forEach((s: SetterProfile) => {
      const pKey = s.pKey || normalizeName(s.name);
      uniqueMembers.set(pKey, {
        ...uniqueMembers.get(pKey),
        ...s,
        isSetter: true,
      });
    });

    uniqueMembers.forEach((member, pKey) => {
      const sourceData = pRaw || {};
      const allRuns = sourceData["all-time"]?.[pKey] || [];

      golds += allRuns.filter((r: { rank?: number }) => r.rank === 1).length;
      silvers += allRuns.filter((r: { rank?: number }) => r.rank === 2).length;
      bronzes += allRuns.filter((r: { rank?: number }) => r.rank === 3).length;

      const meta = (atMet?.[pKey] || member) as { contributionScore?: number };

      coins += Number(meta.contributionScore || 0);
    });

    return {
      podium: { gold: golds, silver: silvers, bronze: bronzes },
      tokens: [
        {
          id: "t5",
          title: "🪙",
          count: coins.toFixed(2),
          icon: "🪙",
          date: "Total Earned",
          hintTitle: STAT_DEFINITIONS.coins.title,
          hint: "Combined contribution coins ((Sends × 0.10) + (Lead Sets × 0.20) + (Assist Sets × 0.10)) earned across affiliated all-time roster members.",
        },
      ],
    };
  }, [includeVault, allTimePlayers, setters, pRaw, atMet]);

  return {
    tMeta,
    resolvedCategory,
    players,
    allTimePlayers,
    allTimeTotalRosterPts,
    setters,
    playerStats,
    setterStats,
    playerTuples,
    setterTuples,
    vaultItems,
  };
};
