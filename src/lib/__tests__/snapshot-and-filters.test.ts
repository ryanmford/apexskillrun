import { describe, it, expect } from "vitest";
import {
  serializeDirectorySnapshot,
  buildPlayerDetailPayload,
  buildChallengeDetailPayload,
  isDegradedSnapshotUpdate,
  extractPlayerChallengeScores,
  extractPlayerClearedSkills,
  filterChallengesByLocationAndSetter,
  buildSearchLocations,
  dehydrateSnapshot,
  hydrateSnapshot,
} from "../asr-snapshot";
import { computeAllState } from "../asr-data-compute";
import {
  computeCircuitDistanceKm,
  optimizeNearestNeighborCircuit,
  buildMultiStopWalkingUrl,
} from "../geo-utils";
import { sortPlayersWithQualificationGate } from "../../components/views/RankingsView";
import {
  useSessionQueueStore,
  MAX_SESSION_QUEUE_ITEMS,
} from "../../store/useSessionQueueStore";
import type { ASRDataContext, PlayerProfile, SkillData } from "../../types";

function makeFullState(): ASRDataContext {
  const skills: SkillData[] = [
    {
      name: "BOULDER WALL",
      points: 72,
      city: "Boulder",
      country: "USA",
      isAllTimeSkill: true,
      leadSetters: "Ryan Ford",
      assistantsetters: "Jason Bergeron",
      leadSettersNormalized: ["ryanford"],
      assistantSettersNormalized: ["jasonbergeron"],
    },
    {
      name: "DENVER RAIL",
      points: 45,
      city: "Denver",
      country: "USA",
      isAllTimeSkill: true,
      leadSetters: "Jason Bergeron",
      assistantsetters: "",
      leadSettersNormalized: ["jasonbergeron"],
      assistantSettersNormalized: [],
    },
    {
      name: "LONDON GAP",
      points: 88,
      city: "London",
      country: "United Kingdom",
      isAllTimeSkill: true,
      leadSetters: "Ryan Ford",
      assistantsetters: "",
      leadSettersNormalized: ["ryanford"],
      assistantSettersNormalized: [],
    },
  ];

  const ryan: PlayerProfile = { pKey: "ryanford", name: "Ryan Ford", gender: "M", rating: 80, sends: 2 };
  const jason: PlayerProfile = { pKey: "jasonbergeron", name: "Jason Bergeron", gender: "M", rating: 45, sends: 1 };

  return {
    data: [ryan, jason],
    season26Data: [],
    atPerfs: {
      ryanford: [
        { label: "BOULDER WALL", skillPoints: 72, date: "2026-04-01" },
        { label: "LONDON GAP", skillPoints: 88, date: "2026-04-05" },
      ],
    },
    season26Perfs: { ryanford: [] },
    lbAT: {
      M: {
        "BOULDER WALL": { ryanford: 10.5 },
        "DENVER RAIL": { jasonbergeron: 12.1 },
      },
      F: {},
    },
    lbSeason26: { M: {}, F: {} },
    atMet: {
      ryanford: ryan,
      jasonbergeron: jason,
    },
    dnMap: { ryanford: "Ryan Ford", jasonbergeron: "Jason Bergeron" },
    cMet: {
      "BOULDER WALL": skills[0],
      "DENVER RAIL": skills[1],
      "LONDON GAP": skills[2],
    },
    settersData: [],
    atRawBest: { ryanford: {} },
    season26RawBest: {},
    recentFeed: [],
    skillRunsHistory: {
      "BOULDER WALL": [
        { pKey: "ryanford", date: "2026-04-01", isInterim: false },
        { pKey: "interim", date: "2026-04-02", isInterim: true },
      ],
      "LONDON GAP": [{ pKey: "ryanford", date: "2026-04-05", isInterim: false }],
    },
    masterSkillList: skills,
    kpiStats: { players: 20, challenges: 15, sends: 100 },
    kpiTrends: null,
    settersWithImpact: [
      { name: "Ryan Ford", impact: 20, sets: 2, leads: 2, assists: 0, films: 0, isAthlete: true },
      { name: "Jason Bergeron", impact: 10, sets: 2, leads: 1, assists: 1, films: 0, isAthlete: true },
    ],
    setterMet: {
      ryanford: { name: "Ryan Ford", leads: 2, assists: 0, sets: 2, films: 0, isAthlete: true },
    },
    teamsAggregated: [],
    playerLB_AT: { M: {}, F: {} },
    playerLB_2026: { M: {}, F: {} },
    skillRecords_M_AT: {
      "BOULDER WALL": [{ pKey: "ryanford", rank: 1 }],
    },
    skillRecords_F_AT: {},
    skillRecords_M_2026: {},
    skillRecords_F_2026: {},
    playerList_M_AT: [],
    playerList_F_AT: [],
    playerList_M_2026: [],
    playerList_F_2026: [],
    skillList_AT: skills,
    skillList_2026: [],
    settersList: [],
    teamList_gyms_AT: [],
    teamList_teams_AT: [],
    teamList_gyms_2026: [],
    teamList_teams_2026: [],
    hasError: false,
    hasPartialError: false,
    lastUpdated: 1700000000000,
  };
}

describe("Split-Snapshot Serialization & Lazy Payloads", () => {
  it("strips heavy run maps in directory snapshot while preserving weeklySendActivity", () => {
    const full = makeFullState();
    const dir = serializeDirectorySnapshot(full);

    expect(dir.snapshotKind).toBe("directory");
    expect(dir.__compact).toBe(1);
    expect(dir.__directory).toBe(1);
    expect(dir.atPerfs).toBeUndefined();
    expect(dir.skillRunsHistory).toBeUndefined();
    expect(dir.skillRecords_M_AT).toBeUndefined();
    expect(dir.masterSkillList.length).toBe(3);
    expect(dir.data.length).toBe(2);
    // Interim run must be excluded; 2 real dated sends preserved with challenge LVL points
    expect(dir.weeklySendActivity).toEqual([
      { date: "2026-04-01", points: 72 },
      { date: "2026-04-05", points: 88 },
    ]);

    // Hydrated directory snapshot restores derived lookup maps and lists cleanly
    const hydratedDir = hydrateSnapshot(JSON.parse(JSON.stringify(dir)));
    expect(hydratedDir.snapshotKind).toBe("directory");
    expect(hydratedDir.atPerfs).toEqual({});
    expect(hydratedDir.skillRunsHistory).toEqual({});
    expect(hydratedDir.skillRecords_M_AT).toEqual({});
    expect(hydratedDir.cMet["BOULDER WALL"]?.points).toBe(72);
    expect(hydratedDir.skillList_AT.length).toBeGreaterThan(0);
    expect(hydratedDir.playerList_M_AT.length).toBeGreaterThan(0);
  });

  it("strips all 19 redundant derived arrays on wire and losslessly hydrates after JSON round-trip", () => {
    const setsCsv = [
      "Challenge,Rating,Length,Elev,City,Country,Coordinates,Lead Setter,Assistant Setter,All-Time?,2026?,Open?",
      'ALPHA LINE,80,15,2,Boulder,USA,"40.0150, -105.2705",Ryan Ford,Alex Pro,TRUE,TRUE,TRUE',
      'BETA LINE,60,12,1,Boulder,USA,"40.0150, -105.2705",Ryan Ford,,TRUE,TRUE,FALSE',
      'GAMMA LINE,40,10,0,Denver,USA,"39.7392, -104.9903",Alex Pro,,TRUE,FALSE,TRUE',
    ].join("\n");
    const mensCsv = [
      "Athlete,Country,Home Gym,Team,Shoe,Sets",
      "Alice Fast,USA,Apex School of Movement,Apex Squad,Strike MVMNT,0",
      "Bob Runner,USA,Apex School of Movement,Apex Squad,Strike MVMNT,0",
      "Ryan Ford,USA,Apex School of Movement,Apex Squad,Strike MVMNT,2",
      "Alex Pro,USA,Apex School of Movement,Apex Squad,Strike MVMNT,2",
    ].join("\n");
    const liveCsv = [
      "Athlete,Gender,Challenge,Result,Date,Video,Filmer",
      "Alice Fast,M,ALPHA LINE,80,2026-01-01,https://youtu.be/dQw4w9WgXcQ,Ryan Ford",
      "Alice Fast,M,BETA LINE,60,2026-01-02,https://youtu.be/dQw4w9WgXcQ,Ryan Ford",
      "Alice Fast,M,GAMMA LINE,40,2026-01-03,https://youtu.be/dQw4w9WgXcQ,Ryan Ford",
      "Bob Runner,M,ALPHA LINE,80,2026-02-01,https://youtu.be/dQw4w9WgXcQ,Ryan Ford",
      "Bob Runner,M,BETA LINE,60,2026-02-02,https://youtu.be/dQw4w9WgXcQ,Ryan Ford",
      "Bob Runner,M,GAMMA LINE,40,2026-02-03,https://youtu.be/dQw4w9WgXcQ,Ryan Ford",
    ].join("\n");

    const computed = computeAllState({
      rM: mensCsv,
      rF: "",
      rLive: liveCsv,
      rSet: setsCsv,
      hasTotalError: false,
      hasPartialError: false,
    }) as unknown as ASRDataContext;

    // Add > 60 recentFeed items to verify directory snapshot caps recentFeed at 60
    computed.recentFeed = Array.from({ length: 85 }, (_, i) => ({
      id: `f-${i}`,
      name: "Alice Fast",
      skillName: "ALPHA LINE",
      timeString: "2026-01-01",
      athlete: computed.data[0],
      challenge: computed.masterSkillList[0],
    }));

    const wire = dehydrateSnapshot(computed) as unknown as Record<string, unknown>;
    expect(wire.__compact).toBe(1);
    expect(wire.playerList_M_AT).toBeUndefined();
    expect(wire.skillList_AT).toBeUndefined();
    expect(wire.teamList_gyms_AT).toBeUndefined();
    expect(wire.cMet).toBeUndefined();
    expect(wire.dnMap).toBeUndefined();
    expect(wire.settersList).toBeUndefined();

    // Simulate network JSON.stringify -> JSON.parse (latestRunDate becomes ISO string)
    const parsedWire = JSON.parse(JSON.stringify(wire));
    const hydrated = hydrateSnapshot(parsedWire);

    expect(hydrated.cMet["ALPHA LINE"]?.points).toBe(80);
    expect(hydrated.dnMap["alicefast"]).toBe("Alice Fast");
    // Exact tiebreaker preserved: Alice Fast sent earlier than Bob Runner -> Rank 1
    const hydratedAlice = hydrated.playerList_M_AT.find((p) => p.name === "Alice Fast");
    const hydratedBob = hydrated.playerList_M_AT.find((p) => p.name === "Bob Runner");
    expect(hydratedAlice?.currentRank).toBe(1);
    expect(hydratedBob?.currentRank).toBe(2);
    expect(hydrated.skillList_AT.length).toBe(3);
    expect(hydrated.skillList_2026.length).toBe(2);
    expect(hydrated.teamList_gyms_AT.length).toBe(1);
    expect(hydrated.teamList_teams_AT.length).toBe(1);
    expect(hydrated.settersList.length).toBe(2);
    expect(hydrated.settersList[0].name).toBe("Ryan Ford");

    const dirWire = serializeDirectorySnapshot(computed);
    expect(dirWire.recentFeed.length).toBe(60);
  });

  it("builds per-player and per-challenge detail payloads and returns null on unknown slugs", () => {
    const full = makeFullState();

    const playerPayload = buildPlayerDetailPayload(full, "ryan-ford");
    expect(playerPayload).not.toBeNull();
    expect(playerPayload!.pKey).toBe("ryanford");
    expect(playerPayload!.atPerfs.length).toBe(2);
    expect(playerPayload!.authoredSkillRuns?.["BOULDER WALL"]?.length).toBe(2);
    expect(buildPlayerDetailPayload(full, "does-not-exist")).toBeNull();

    const challengePayload = buildChallengeDetailPayload(full, "boulder-wall");
    expect(challengePayload).not.toBeNull();
    expect(challengePayload!.cName).toBe("BOULDER WALL");
    expect(challengePayload!.skillRunsHistory.length).toBe(2);
    expect(challengePayload!.skillRecords_M_AT.length).toBe(1);
    expect(buildChallengeDetailPayload(full, "phantom-line")).toBeNull();
  });

  it("blocks degraded snapshot updates when datasets empty or drop >50%", () => {
    const healthyPrev = makeFullState();
    healthyPrev.data = Array.from({ length: 20 }, (_, i) => ({
      pKey: `p${i}`,
      name: `P${i}`,
      gender: "M" as const,
      rating: 50,
      sends: 5,
    }));
    healthyPrev.masterSkillList = Array.from({ length: 20 }, (_, i) => ({
      name: `C${i}`,
    }));

    expect(isDegradedSnapshotUpdate(healthyPrev, null).degraded).toBe(true);

    const emptyNext = { ...healthyPrev, data: [] };
    expect(isDegradedSnapshotUpdate(healthyPrev, emptyNext).degraded).toBe(true);

    const droppedPlayersNext = {
      ...healthyPrev,
      data: healthyPrev.data.slice(0, 5),
    };
    expect(
      isDegradedSnapshotUpdate(healthyPrev, droppedPlayersNext).degraded,
    ).toBe(true);

    const droppedSendsNext = {
      ...healthyPrev,
      kpiStats: { players: 20, challenges: 20, sends: 10 },
    };
    expect(
      isDegradedSnapshotUpdate(healthyPrev, droppedSendsNext).degraded,
    ).toBe(true);

    const validNext = {
      ...healthyPrev,
      kpiStats: { players: 21, challenges: 20, sends: 105 },
    };
    expect(isDegradedSnapshotUpdate(healthyPrev, validNext).degraded).toBe(false);
  });
});

describe("extractPlayerClearedSkills & Location/Setter Filtering", () => {
  it("extracts cleared skills from array atPerfs, legacy object atPerfs, and directory lbAT fallback", () => {
    const full = makeFullState();

    // 1. Array atPerfs (standard full/hydrated shape)
    const fromArray = extractPlayerClearedSkills(
      "ryanford",
      full.atPerfs,
      full.lbAT,
      full.cMet,
    );
    expect(fromArray.cleared.has("BOULDER WALL")).toBe(true);
    expect(fromArray.cleared.has("LONDON GAP")).toBe(true);
    expect(fromArray.scores).toEqual([72, 88]);

    // 2. Legacy object atPerfs
    const fromObj = extractPlayerClearedSkills(
      "ryanford",
      { ryanford: { "DENVER RAIL": { pts: 45 } } },
      undefined,
      full.cMet,
    );
    expect(fromObj.cleared.has("DENVER RAIL")).toBe(true);
    expect(fromObj.scores).toEqual([45]);

    // 3. Lean directory mode (empty atPerfs -> falls back to lbAT)
    const fromLb = extractPlayerClearedSkills(
      "jasonbergeron",
      {},
      full.lbAT,
      full.cMet,
    );
    expect(fromLb.cleared.has("DENVER RAIL")).toBe(true);
    expect(fromLb.scores).toEqual([45]);
  });

  it("filters challenges by setter (lead or assist), country, city, and combinations", () => {
    const skills = makeFullState().masterSkillList;

    // Lead + assist match for Jason Bergeron (assist on BOULDER WALL, lead on DENVER RAIL)
    const byJason = filterChallengesByLocationAndSetter(skills, {
      setter: "jason-bergeron",
    });
    expect(byJason.map((s) => s.name)).toEqual(["BOULDER WALL", "DENVER RAIL"]);

    // Country filter
    const byUk = filterChallengesByLocationAndSetter(skills, {
      country: "United Kingdom",
    });
    expect(byUk.map((s) => s.name)).toEqual(["LONDON GAP"]);

    // Combined setter + city filter
    const combined = filterChallengesByLocationAndSetter(skills, {
      setter: "ryan-ford",
      country: "USA",
      city: "Boulder",
    });
    expect(combined.map((s) => s.name)).toEqual(["BOULDER WALL"]);
  });

  it("precomputes deduplicated searchLocations and round-trips dehydrateSnapshot/hydrateSnapshot", () => {
    const full = makeFullState();
    full.recentFeed = [
      {
        id: "feed-1",
        name: "Ryan Ford",
        skillName: "BOULDER WALL",
        timeString: "2026-04-01",
        videoUrl: "https://example.com/v1",
        athlete: full.data[0],
        challenge: full.masterSkillList[0],
      },
    ];

    const locs = buildSearchLocations([
      ...full.masterSkillList,
      {
        name: "LONDON ONTARIO RAIL",
        points: 50,
        city: "London",
        country: "Canada",
        isAllTimeSkill: true,
      },
    ]);
    expect(locs.length).toBe(4);
    expect(
      locs.some(
        (l) =>
          l.city === "Boulder" &&
          l.count === 1 &&
          l.slug === "boulder-usa" &&
          l.citySlug === "boulder",
      ),
    ).toBe(true);
    // Colliding city names across different countries receive disambiguated slugs
    const londonSlugs = locs.filter((l) => l.city === "London").map((l) => l.slug);
    expect(new Set(londonSlugs).size).toBe(2);
    expect(londonSlugs.every((s) => Boolean(s && s.startsWith("london-")))).toBe(true);

    const wire = dehydrateSnapshot(full);
    expect(wire.__compact).toBe(1);
    expect(wire.recentFeed[0].pKey).toBe("ryanford");
    expect((wire.recentFeed[0] as unknown as Record<string, unknown>).athlete).toBeUndefined();
    expect(wire.searchLocations?.length).toBe(3);

    const hydrated = hydrateSnapshot(wire);
    expect(hydrated.__compact).toBeUndefined();
    expect((hydrated.recentFeed[0].athlete as { name?: string } | undefined)?.name).toBe("Ryan Ford");
    expect((hydrated.recentFeed[0].challenge as { name?: string } | undefined)?.name).toBe("BOULDER WALL");
    expect(hydrated.searchLocations?.length).toBe(3);
  });

  it("extracts uppercase challenge -> LVL score maps from PerfRecord[] arrays, display names, and directory lbMaps", () => {
    const full = makeFullState();

    // PerfRecord[] array must map challenge labels ("BOULDER WALL", "LONDON GAP"), never array indices ("0", "1")
    const scores = extractPlayerChallengeScores(
      "Ryan Ford",
      full.atPerfs,
      full.lbAT,
      full.cMet,
    );
    expect(Array.from(scores.keys())).toEqual(["BOULDER WALL", "LONDON GAP"]);
    expect(scores.get("BOULDER WALL")).toBe(72);
    expect(scores.get("LONDON GAP")).toBe(88);
    expect(scores.has("0")).toBe(false);

    // Lean directory fallback when perfsMap is empty
    const dirScores = extractPlayerChallengeScores(
      "jasonbergeron",
      {},
      full.lbAT,
      full.cMet,
    );
    expect(Array.from(dirScores.entries())).toEqual([["DENVER RAIL", 45]]);
  });
});

describe("Rankings Qualification Gate & Session Queue Route Optimizer", () => {
  it("preserves the 3+ unique Challenge qualification gate across pts, sends, and firstSends sorts", () => {
    const roster: PlayerProfile[] = [
      {
        pKey: "qualA",
        name: "Qual Alpha",
        gender: "M",
        challenges: 3,
        sends: 3,
        pts: 150,
        rating: 50,
        firstSends: 1,
        currentRank: 2,
      },
      {
        pKey: "qualB",
        name: "Qual Beta",
        gender: "M",
        challenges: 4,
        sends: 4,
        pts: 150,
        rating: 60,
        firstSends: 0,
        currentRank: 1,
      },
      {
        pKey: "qualC",
        name: "Qual Gamma",
        gender: "M",
        challenges: 3,
        sends: 3,
        pts: 120,
        rating: 40,
        firstSends: 2,
        currentRank: 3,
      },
      {
        id: "divider-unranked",
        pKey: "__divider__",
        name: "SEND 3+ CHALLENGES TO GET RANKED",
        gender: "M",
        isDivider: true,
        pts: 0,
        rating: 0,
        sends: 0,
      },
      {
        pKey: "unrankedHighPts",
        name: "UnrankedTwoApex",
        gender: "M",
        challenges: 2,
        sends: 2,
        pts: 190, // Higher raw pts than all qualified players, yet < 3 challenges!
        rating: 95,
        firstSends: 2,
        currentRank: "UR",
      },
      {
        pKey: "unrankedOne",
        name: "UnrankedOne",
        gender: "M",
        challenges: 1,
        sends: 1,
        pts: 80,
        rating: 80,
        firstSends: 0,
        currentRank: "UR",
      },
    ];

    const byPts = sortPlayersWithQualificationGate(roster, "pts");
    const divIdx = byPts.findIndex((p) => p.isDivider);
    expect(divIdx).toBe(3);

    // Qualified players stay above the divider with tie-aware ranks (#1, #1, #3)
    expect(byPts.slice(0, divIdx).map((p) => [p.pKey, p.currentRank])).toEqual([
      ["qualB", 1],
      ["qualA", 1],
      ["qualC", 3],
    ]);

    // Unranked (< 3 challenges) players stay below the divider sorted by pts with currentRank: "UR"
    expect(byPts.slice(divIdx + 1).map((p) => [p.pKey, p.currentRank])).toEqual([
      ["unrankedHighPts", "UR"],
      ["unrankedOne", "UR"],
    ]);

    const byFirstSends = sortPlayersWithQualificationGate(roster, "firstSends");
    const fsDivIdx = byFirstSends.findIndex((p) => p.isDivider);
    expect(byFirstSends[0].pKey).toBe("qualC");
    expect(byFirstSends[0].currentRank).toBe(1);
    expect(byFirstSends[fsDivIdx + 1].pKey).toBe("unrankedHighPts");
    expect(byFirstSends[fsDivIdx + 1].currentRank).toBe("UR");

    // Ascending sort flips qualified order with canonical descending rank badges while keeping UR below divider
    const byPtsAsc = sortPlayersWithQualificationGate(roster, "pts", "asc");
    const ascDivIdx = byPtsAsc.findIndex((p) => p.isDivider);
    expect(ascDivIdx).toBe(3);
    expect(byPtsAsc[0].pKey).toBe("qualC");
    expect(byPtsAsc[0].currentRank).toBe(3);
    expect(byPtsAsc.slice(ascDivIdx + 1).map((p) => [p.pKey, p.currentRank])).toEqual([
      ["unrankedOne", "UR"],
      ["unrankedHighPts", "UR"],
    ]);

    // Country-scoped Rating sort (`reRankRating = true`) re-numbers filtered qualified subset #1..#N while keeping UR below divider
    const countrySubset = [
      { ...roster[0], currentRank: 14 }, // global #14, rating 50
      { ...roster[2], currentRank: 29 }, // global #29, rating 40
      roster[3], // divider
      roster[4], // UR (< 3 challenges)
    ];
    const reRankedCountry = sortPlayersWithQualificationGate(
      countrySubset,
      "rating",
      "desc",
      true,
    );
    const countryDivIdx = reRankedCountry.findIndex((p) => p.isDivider);
    expect(
      reRankedCountry.slice(0, countryDivIdx).map((p) => [p.pKey, p.currentRank]),
    ).toEqual([
      ["qualA", 1],
      ["qualC", 2],
    ]);
    expect(reRankedCountry[countryDivIdx + 1].currentRank).toBe("UR");
  });

  it("enforces non-destructive 12/12 Session Queue cap rejection without evicting item #1", () => {
    const store = useSessionQueueStore.getState();
    store.clearQueue();

    for (let i = 1; i <= MAX_SESSION_QUEUE_ITEMS; i++) {
      expect(useSessionQueueStore.getState().toggleChallenge(`SPOT ${i}`)).toBe(true);
    }
    expect(useSessionQueueStore.getState().queuedNames).toHaveLength(MAX_SESSION_QUEUE_ITEMS);
    expect(useSessionQueueStore.getState().queuedNames[0]).toBe("SPOT 1");
    expect(useSessionQueueStore.getState().lastCapRejectedAt).toBe(0);

    // 13th distinct challenge must be rejected non-destructively (SPOT 1 stays at index 0)
    expect(useSessionQueueStore.getState().toggleChallenge("SPOT 13")).toBe(false);
    expect(useSessionQueueStore.getState().queuedNames).toHaveLength(MAX_SESSION_QUEUE_ITEMS);
    expect(useSessionQueueStore.getState().queuedNames[0]).toBe("SPOT 1");
    expect(useSessionQueueStore.getState().queuedNames).not.toContain("SPOT 13");
    expect(useSessionQueueStore.getState().lastCapRejectedAt).toBeGreaterThan(0);

    // Toggling an existing stop removes it and clears the cap rejection timestamp
    expect(useSessionQueueStore.getState().toggleChallenge("SPOT 1")).toBe(false);
    expect(useSessionQueueStore.getState().queuedNames).toHaveLength(MAX_SESSION_QUEUE_ITEMS - 1);
    expect(useSessionQueueStore.getState().lastCapRejectedAt).toBe(0);

    useSessionQueueStore.getState().clearQueue();
  });

  it("optimizes nearest-neighbor walking circuits and builds multi-stop Google Maps walking URLs", () => {
    const userBoulder: [number, number] = [40.015, -105.2705];
    const stops = [
      { key: "DENVER 1", coords: [39.7392, -104.9903] as [number, number] }, // ~39 km away
      { key: "NO GPS SPOT", coords: null },
      { key: "PEARL ST", coords: [40.0176, -105.2797] as [number, number] }, // ~0.8 km away
      { key: "CU CAMPUS", coords: [40.0076, -105.2659] as [number, number] }, // ~1.4 km from Pearl
    ];

    const unoptimizedKm = computeCircuitDistanceKm(
      userBoulder,
      stops.map((s) => s.coords),
    );
    const optimized = optimizeNearestNeighborCircuit(userBoulder, stops);

    expect(optimized.coordinatedCount).toBe(3);
    expect(optimized.orderedKeys).toEqual([
      "PEARL ST",
      "CU CAMPUS",
      "DENVER 1",
      "NO GPS SPOT",
    ]);
    expect(optimized.totalCircuitKm).toBeLessThan(unoptimizedKm);

    const urlWithOrigin = buildMultiStopWalkingUrl(userBoulder, [
      [40.0176, -105.2797],
      [40.0076, -105.2659],
      [39.7392, -104.9903],
    ]);
    expect(urlWithOrigin).not.toBeNull();
    expect(urlWithOrigin!).toContain("travelmode=walking");
    expect(urlWithOrigin!).toContain("origin=40.015000%2C-105.270500");
    expect(urlWithOrigin!).toContain("destination=39.739200%2C-104.990300");
    expect(urlWithOrigin!).toContain(
      "waypoints=40.017600%2C-105.279700%7C40.007600%2C-105.265900",
    );

    // Without GPS origin: omits origin, keeps destination + waypoints
    const urlNoOrigin = buildMultiStopWalkingUrl(null, [
      [40.0176, -105.2797],
      [40.0076, -105.2659],
    ]);
    expect(urlNoOrigin!).not.toContain("origin=");
    expect(urlNoOrigin!).toContain("waypoints=40.017600%2C-105.279700");
    expect(urlNoOrigin!).toContain("destination=40.007600%2C-105.265900");
    expect(buildMultiStopWalkingUrl(null, [null, undefined])).toBeNull();

    // GPS-free multi-start optimizer: if middle stop ("CU CAMPUS") is listed first between two endpoints
    // ("NORTH BOULDER" -> "CU CAMPUS" -> "DENVER 1"), evaluating all candidate start anchors finds a strictly shorter open walk
    // than starting in the middle and doubling back.
    const middleFirstStops = [
      { key: "CU CAMPUS", coords: [40.0076, -105.2659] as [number, number] },
      { key: "DENVER 1", coords: [39.7392, -104.9903] as [number, number] },
      { key: "NORTH BOULDER", coords: [40.05, -105.28] as [number, number] },
    ];
    const naiveMiddleStartKm = computeCircuitDistanceKm(null, [
      middleFirstStops[0].coords,
      middleFirstStops[2].coords,
      middleFirstStops[1].coords,
    ]);
    const gpsFreeOpt = optimizeNearestNeighborCircuit(null, middleFirstStops);
    expect(gpsFreeOpt.totalCircuitKm).toBeLessThan(naiveMiddleStartKm);
    expect(["NORTH BOULDER", "DENVER 1"]).toContain(gpsFreeOpt.orderedKeys[0]);

    // Session Queue URL hydration via setQueue deduplicates and caps cleanly
    useSessionQueueStore.getState().setQueue(["  boulder wall ", "BOULDER WALL", "DENVER RAIL"]);
    expect(useSessionQueueStore.getState().queuedNames).toEqual([
      "BOULDER WALL",
      "DENVER RAIL",
    ]);
    useSessionQueueStore.getState().clearQueue();
  });
});

