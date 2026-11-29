import { describe, it, expect } from "vitest";
import {
  serializeDirectorySnapshot,
  buildPlayerDetailPayload,
  buildChallengeDetailPayload,
  isDegradedSnapshotUpdate,
  extractPlayerClearedSkills,
  filterChallengesByLocationAndSetter,
  buildSearchLocations,
  dehydrateSnapshot,
  hydrateSnapshot,
} from "../asr-snapshot";
import type { ASRDataContext, PlayerProfile, SkillData } from "../../types";

function makeFullState(): ASRDataContext {
  const skills: SkillData[] = [
    {
      name: "BOULDER WALL",
      points: 72,
      city: "Boulder",
      country: "USA",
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
    openData: [],
    season26Data: [],
    atPerfs: {
      ryanford: [
        { label: "BOULDER WALL", skillPoints: 72, date: "2026-04-01" },
        { label: "LONDON GAP", skillPoints: 88, date: "2026-04-05" },
      ],
    },
    opPerfs: { ryanford: [] },
    season26Perfs: { ryanford: [] },
    lbAT: {
      M: {
        "BOULDER WALL": { ryanford: 10.5 },
        "DENVER RAIL": { jasonbergeron: 12.1 },
      },
      F: {},
    },
    lbOpen: { M: {}, F: {} },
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
    opRawBest: {},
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
    playerLB_OP: { M: {}, F: {} },
    playerLB_2026: { M: {}, F: {} },
    skillRecords_M_AT: {
      "BOULDER WALL": [{ pKey: "ryanford", rank: 1 }],
    },
    skillRecords_F_AT: {},
    skillRecords_M_OP: {},
    skillRecords_F_OP: {},
    skillRecords_M_2026: {},
    skillRecords_F_2026: {},
    playerList_M_AT: [],
    playerList_F_AT: [],
    playerList_M_OP: [],
    playerList_F_OP: [],
    playerList_M_2026: [],
    playerList_F_2026: [],
    skillList_AT: skills,
    skillList_OP: [],
    skillList_2026: [],
    settersList: [],
    teamList_gyms_AT: [],
    teamList_teams_AT: [],
    teamList_gyms_OP: [],
    teamList_teams_OP: [],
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
    expect(dir.atPerfs).toEqual({});
    expect(dir.skillRunsHistory).toEqual({});
    expect(dir.skillRecords_M_AT).toEqual({});
    expect(dir.masterSkillList.length).toBe(3);
    expect(dir.data.length).toBe(2);
    // Interim run must be excluded; 2 real dated sends preserved with challenge LVL points
    expect(dir.weeklySendActivity).toEqual([
      { date: "2026-04-01", points: 72 },
      { date: "2026-04-05", points: 88 },
    ]);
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

    const locs = buildSearchLocations(full.masterSkillList);
    expect(locs.length).toBe(3);
    expect(locs.some((l) => l.city === "Boulder" && l.count === 1)).toBe(true);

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
});
