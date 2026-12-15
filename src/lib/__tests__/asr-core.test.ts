import fs from "fs";
import path from "path";
import { describe, it, expect } from "vitest";
import {
  CONFIG,
  QUALIFICATION_CHALLENGES_REQUIRED,
  RATING_SCORECARD_SLOTS,
  UNRANKED_DIVIDER_LABEL,
  computeConsensusChallengeLvl,
  computePlayerRatingFromScores,
  computeRatingUpgradeMetrics,
  sanitizeFeltLvl,
  resolveVideoEmbed,
  resolveVideoPosterUrl,
  resolveVideoThumbnailUrl,
  extractYouTubeId,
  extractGoogleDriveFileId,
  extractInstagramShortcode,
  isInstagramUrl,
  shouldBypassVideoIframe,
  buildTimestampedVideoUrl,
  isSafeHttpUrl,
  buildSisterAppUrl,
  getSetterLevel,
  getSkillTierConfig,
  toggleRatingTierParam,
  isQualifiedAthlete,
  buildAuditPostTemplate,
  prefersReducedMotion,
  buildApwEntityPath,
  buildSpeedRunEntityPath,
  computeActivityStreaks,
  foldSpecialLatin,
  createSlug,
  normalizeName,
  parseCalendarDate,
  normalizeCalendarDateString,
  formatIsoCalendarDate,
  normalizeSocialUrl,
  pruneOrphanedDividers,
  matchesPlayerIdentity,
  matchesRegionTarget,
  normalizeCountryKey,
  resolveCountryEntities,
  resolvePlayerCountries,
  hasExplicitStoredTheme,
  persistExplicitTheme,
  readExplicitStoredTheme,
  extractUtmParams,
  captureSessionUtms,
  isUtmForwardHost,
  appendStoredUtms,
} from "../asr-utils";
import { parseSafeDate, validateMinimumFeedIntegrity, calculateWofStats } from "../asr-data";
import { computeAllState } from "../asr-data-compute";
import { getInspectorDataForPath } from "../../hooks/useDerivedData";
import { resolveInitialRouteKeys } from "../route-preload";
import {
  buildPlayerStoryCardSummary,
  buildChallengeStoryCardSummary,
  computeTierBreakdownFromScores,
  resolveProtectedFirstSender,
} from "../asr-story-card";

describe("ASR Scoring, Top-10 Mean Rating, 10+ Qualification & Repeater Consensus Math", () => {
  it("computes normal mean rating when player has < 10 challenges without artificial 0-slot dilution", () => {
    expect(RATING_SCORECARD_SLOTS).toBe(10);
    expect(computePlayerRatingFromScores([])).toBe(0);
    expect(computePlayerRatingFromScores([60, 50, 40])).toBeCloseTo(50.0, 4);
    // Unrated (LVL 0) challenges do not dilute mean rating
    expect(computePlayerRatingFromScores([60, 50, 40, 0])).toBeCloseTo(50.0, 4);

    const emptyMetrics = computeRatingUpgradeMetrics([]);
    expect(emptyMetrics.currentRating).toBe(0);
    expect(emptyMetrics.minLvlToRaiseRating).toBe(1);
    expect(emptyMetrics.simulateNewSendDelta(70)).toBeCloseTo(70.0, 4);

    const metrics = computeRatingUpgradeMetrics([60, 50, 40]);
    expect(metrics.currentRating).toBeCloseTo(50.0, 4);
    expect(metrics.slotsRemainingInTop10).toBe(7);
    expect(metrics.lowestTop10Score).toBe(0);
    // Must beat current 50.00 average -> LVL 51+ raises rating
    expect(metrics.minLvlToRaiseRating).toBe(51);
    expect(metrics.simulateNewSendDelta(70)).toBeCloseTo(5.0, 4); // (60+50+40+70)/4 = 55.0 => +5.0
    expect(metrics.simulateNewSendDelta(50)).toBeCloseTo(0.0, 4);
    expect(metrics.simulateNewSendDelta(30)).toBeCloseTo(-5.0, 4); // (150+30)/4 = 45.0 => -5.0
  });

  it("computes Top-10 replacement threshold when player has >= 10 challenges", () => {
    const scores = [90, 85, 80, 75, 70, 65, 60, 55, 50, 45, 30, 20];
    const metrics = computeRatingUpgradeMetrics(scores);
    // Top 10: 90..45, mean = 67.5
    expect(metrics.currentRating).toBeCloseTo(67.5, 4);
    expect(metrics.slotsRemainingInTop10).toBe(0);
    expect(metrics.lowestTop10Score).toBe(45);
    expect(metrics.minLvlToRaiseRating).toBe(46);
    // Replacing 45 with 55 adds +10 across 10 slots = +1.00 Rating
    expect(metrics.simulateNewSendDelta(55)).toBeCloseTo(1.0, 4);
    // Sending a 40 does not enter Top 10 (delta = 0, never negative)
    expect(metrics.simulateNewSendDelta(40)).toBe(0);
  });

  it("enforces 10-challenge qualification gate", () => {
    expect(QUALIFICATION_CHALLENGES_REQUIRED).toBe(10);
    expect(UNRANKED_DIVIDER_LABEL).toBe("SEND 10+ CHALLENGES TO GET RANKED");
    expect(isQualifiedAthlete({ challenges: 2 })).toBe(false);
    expect(isQualifiedAthlete({ challenges: 9 })).toBe(false);
    expect(isQualifiedAthlete({ challenges: 10 })).toBe(true);
    expect(isQualifiedAthlete({ challenges: 14 })).toBe(true);

    // Unranked Player Story Card summary & canvas copy reflect 10+ qualification gate
    const urStory = buildPlayerStoryCardSummary({
      name: "Grassroots Rookie",
      slug: "grassroots-rookie",
      division: "all-time",
      rank: "UR",
      rating: 42.5,
      pts: 425,
      sends: 9,
      challenges: 9,
      firstSends: 0,
      tierCounts: { apex: 0, hard: 2, solid: 7, core: 0, entry: 0 },
    });
    expect(urStory.badge).toBe("UNRANKED");
    expect(urStory.heroSecondaryValue).toBe("UR");
    const storySource = fs.readFileSync(
      path.join(process.cwd(), "src", "lib", "asr-story-card.ts"),
      "utf-8",
    );
    expect(storySource).toContain("10+ TO QUALIFY");
  });

  it("sanitizes repeater feltLvl votes strictly to 1..100 and computes ±15 clamped Bayesian consensus", () => {
    expect(sanitizeFeltLvl(65)).toBe(65);
    expect(sanitizeFeltLvl("72")).toBe(72);
    expect(sanitizeFeltLvl("72.6")).toBe(73);
    expect(sanitizeFeltLvl(0)).toBeNull();
    expect(sanitizeFeltLvl(101)).toBeNull();
    expect(sanitizeFeltLvl(-5)).toBeNull();
    expect(sanitizeFeltLvl("")).toBeNull();
    expect(sanitizeFeltLvl(null)).toBeNull();

    // No valid votes -> null consensusLvl
    expect(computeConsensusChallengeLvl(60, [])).toEqual({
      consensusLvl: null,
      gradeVotesCount: 0,
    });

    // Extreme brigading votes (LVL 1 and LVL 100 on a LVL 60 challenge) are clamped to [45, 75]
    // Prior weight = 2 * 60 = 120; clamped votes = 45 + 75 = 120 -> (120 + 120) / 4 = 60
    expect(computeConsensusChallengeLvl(60, [1, 100])).toEqual({
      consensusLvl: 60,
      gradeVotesCount: 2,
    });

    // Consistent +6 repeater consensus: 4 players vote 66 on a LVL 60 challenge
    // (2*60 + 4*66) / 6 = (120 + 264) / 6 = 64
    expect(computeConsensusChallengeLvl(60, [66, 66, 66, 66])).toEqual({
      consensusLvl: 64,
      gradeVotesCount: 4,
    });
  });

  it("maps 5-tier Challenge LVL scale accurately at exact boundaries", () => {
    expect(getSkillTierConfig(0).tierName).toBe("UNRATED");
    expect(getSkillTierConfig(1).id).toBe("1-19");
    expect(getSkillTierConfig(19).tierName).toBe("ENTRY");
    expect(getSkillTierConfig(20).id).toBe("20-39");
    expect(getSkillTierConfig(20).tierName).toBe("CORE");
    expect(getSkillTierConfig(39).tierName).toBe("CORE");
    expect(getSkillTierConfig(40).id).toBe("40-59");
    expect(getSkillTierConfig(40).tierName).toBe("SOLID");
    expect(getSkillTierConfig(59).tierName).toBe("SOLID");
    expect(getSkillTierConfig(60).id).toBe("60-79");
    expect(getSkillTierConfig(60).tierName).toBe("HARD");
    expect(getSkillTierConfig(79).tierName).toBe("HARD");
    expect(getSkillTierConfig(80).id).toBe("80-100");
    expect(getSkillTierConfig(80).tierName).toBe("APEX");
    expect(getSkillTierConfig(100).tierName).toBe("APEX");

    // Multi-select toggling & legacy URL param normalization
    expect(toggleRatingTierParam("all", "80-100")).toBe("80-100");
    expect(toggleRatingTierParam("81-100", "80-100")).toBe("all");
    expect(toggleRatingTierParam("1-20,61-80", "20-39")).toBe("1-19,20-39,60-79");
  });

  it("enforces Setter Certification Level thresholds", () => {
    expect(getSetterLevel(9, 3)).toBeNull();
    expect(getSetterLevel(10, 2)).toBeNull();
    expect(getSetterLevel(10, 3)).toBe("1");
    expect(getSetterLevel(100, 10)).toBe("2");
    expect(getSetterLevel(1000, 100)).toBe("3");
  });
});

describe("ASR End-to-End Pipeline (computeAllState)", () => {
  const setsCsv = [
    "Challenge,Rating,Length,Elev,City,Country,Coordinates,Lead Setter,Assistant Setter,All-Time?,2026?,Open?",
    'LINE 01,80,15,2,Boulder,USA,"40.0150, -105.2705",Ryan Ford,Alex Pro,TRUE,TRUE,TRUE',
    'LINE 02,75,14,1,Boulder,USA,"40.0150, -105.2705",Ryan Ford,,TRUE,TRUE,TRUE',
    'LINE 03,70,12,1,Boulder,USA,"40.0150, -105.2705",Ryan Ford,,TRUE,TRUE,TRUE',
    'LINE 04,65,11,0,Boulder,USA,"40.0150, -105.2705",Ryan Ford,,TRUE,TRUE,TRUE',
    'LINE 05,60,10,0,Denver,USA,"39.7392, -104.9903",Alex Pro,,TRUE,TRUE,TRUE',
    'LINE 06,55,10,0,Denver,USA,"39.7392, -104.9903",Alex Pro,,TRUE,TRUE,TRUE',
    'LINE 07,50,10,0,Denver,USA,"39.7392, -104.9903",Alex Pro,,TRUE,TRUE,TRUE',
    'LINE 08,45,10,0,Denver,USA,"39.7392, -104.9903",Alex Pro,,TRUE,TRUE,TRUE',
    'LINE 09,40,10,0,Denver,USA,"39.7392, -104.9903",Alex Pro,,TRUE,TRUE,TRUE',
    'LINE 10 SOLO,35,10,0,Denver,USA,"39.7392, -104.9903",Alex Pro,,TRUE,TRUE,TRUE',
    'DELTA LINE,90,20,3,London,UK,"51.5072, -0.1276",Ryan Ford,,TRUE,TRUE,TRUE',
    'SOLO PROVISIONAL,85,16,2,Paris,France,"48.8566, 2.3522",Ryan Ford,,TRUE,TRUE,TRUE',
  ].join("\n");

  const mensCsv = [
    "Athlete,Country,Home Gym,Team,Shoe",
    "Alice Fast,USA,Apex School of Movement,Vans,Vans Ultrarange",
    "Bob Runner,USA,Apex School of Movement,Apex Squad,Strike MVMNT",
    "Carl Rookie,USA,Apex School of Movement,Strike MVMNT,Strike MVMNT",
  ].join("\n");

  const liveCsv = [
    "Athlete,Gender,Challenge,Result,Date,Video,Filmer,Felt LVL",
    // Alice Fast: 10 challenges (LINE 01..LINE 10 SOLO: 80..35, sum=575) -> Rating 57.50 -> Qualified (#2)
    "Alice Fast,M,LINE 01,80,2026-01-01,https://youtu.be/dQw4w9WgXcQ,Ryan Ford,84",
    // Duplicate send by Alice on LINE 01 with a different Felt LVL must deduplicate to 1 vote per unique player!
    "Alice Fast,M,LINE 01,80,2026-01-15,https://youtu.be/dQw4w9WgXcQ,Ryan Ford,86",
    "Alice Fast,M,LINE 02,75,2026-01-02,https://youtu.be/dQw4w9WgXcQ,Ryan Ford,",
    "Alice Fast,M,LINE 03,70,2026-01-03,https://youtu.be/dQw4w9WgXcQ,Ryan Ford,",
    "Alice Fast,M,LINE 04,65,2026-01-04,https://youtu.be/dQw4w9WgXcQ,Ryan Ford,",
    "Alice Fast,M,LINE 05,60,2026-01-05,https://youtu.be/dQw4w9WgXcQ,Ryan Ford,",
    "Alice Fast,M,LINE 06,55,2026-01-06,https://youtu.be/dQw4w9WgXcQ,Ryan Ford,",
    "Alice Fast,M,LINE 07,50,2026-01-07,https://youtu.be/dQw4w9WgXcQ,Ryan Ford,",
    "Alice Fast,M,LINE 08,45,2026-01-08,https://youtu.be/dQw4w9WgXcQ,Ryan Ford,",
    "Alice Fast,M,LINE 09,40,2026-01-09,https://youtu.be/dQw4w9WgXcQ,Ryan Ford,",
    "Alice Fast,M,LINE 10 SOLO,35,2026-01-10,https://youtu.be/dQw4w9WgXcQ,Ryan Ford,",
    // Bob Runner: 11 challenges (LINE 01..LINE 09 + DELTA LINE 90 + SOLO PROVISIONAL 85; Top-10 = 90,85,80,75,70,65,60,55,50,45 = 675 -> Rating 67.50 -> Rank #1)
    "Bob Runner,M,LINE 01,80,2026-02-01,https://youtu.be/dQw4w9WgXcQ,Ryan Ford,86",
    "Bob Runner,M,LINE 02,75,2026-02-02,https://youtu.be/dQw4w9WgXcQ,Ryan Ford,",
    "Bob Runner,M,LINE 03,70,2026-02-03,https://youtu.be/dQw4w9WgXcQ,Ryan Ford,",
    "Bob Runner,M,LINE 04,65,2026-02-04,https://youtu.be/dQw4w9WgXcQ,Ryan Ford,",
    "Bob Runner,M,LINE 05,60,2026-02-05,https://youtu.be/dQw4w9WgXcQ,Ryan Ford,",
    "Bob Runner,M,LINE 06,55,2026-02-06,https://youtu.be/dQw4w9WgXcQ,Ryan Ford,",
    "Bob Runner,M,LINE 07,50,2026-02-07,https://youtu.be/dQw4w9WgXcQ,Ryan Ford,",
    "Bob Runner,M,LINE 08,45,2026-02-08,https://youtu.be/dQw4w9WgXcQ,Ryan Ford,",
    "Bob Runner,M,LINE 09,40,2026-02-09,https://youtu.be/dQw4w9WgXcQ,Ryan Ford,",
    "Bob Runner,M,SOLO PROVISIONAL,85,2026-02-10,https://youtu.be/dQw4w9WgXcQ,Ryan Ford,",
    // Carl Rookie: only 2 challenges (DELTA LINE undated + LINE 01) -> < 10 challenges -> Unranked (UR)
    "Carl Rookie,M,DELTA LINE,90,,https://youtu.be/dQw4w9WgXcQ,Ryan Ford,",
    "Carl Rookie,M,LINE 01,80,2026-02-15,https://youtu.be/dQw4w9WgXcQ,Ryan Ford,86",
    // Later dated send on DELTA LINE must NOT claim 1st Send because Carl Rookie has an undated legacy send
    "Bob Runner,M,DELTA LINE,90,2026-03-01,https://youtu.be/dQw4w9WgXcQ,Ryan Ford,",
  ].join("\n");

  it("computes 10-slot ratings, 10+ qualification gate, firstSends protection, deduplicated feltLvl consensus, and footwear exclusion", () => {
    const state = computeAllState({
      rM: mensCsv,
      rF: "",
      rLive: liveCsv,
      rSet: setsCsv,
      hasTotalError: false,
      hasPartialError: false,
    });

    type RankedPlayerEntry = Exclude<
      (typeof state.playerList_M_AT)[number],
      { isDivider: boolean }
    >;
    const divider = state.playerList_M_AT.find((p) => "isDivider" in p && p.isDivider);
    expect(divider?.name).toBe("SEND 10+ CHALLENGES TO GET RANKED");

    const mensList = state.playerList_M_AT.filter(
      (p): p is RankedPlayerEntry => !("isDivider" in p),
    );
    const bob = mensList.find((p) => p.name === "Bob Runner");
    const alice = mensList.find((p) => p.name === "Alice Fast");
    const carl = mensList.find((p) => p.name === "Carl Rookie");

    expect(bob).toBeDefined();
    expect(alice).toBeDefined();
    expect(carl).toBeDefined();

    // Bob has 11 challenges (Top 10: 90,85,80,75,70,65,60,55,50,45) -> Rating 67.50 -> Rank 1
    expect(bob!.currentRank).toBe(1);
    expect(bob!.rating).toBeCloseTo(67.5, 2);
    // Alice has 10 challenges (80..35) -> Rating 57.50 -> Rank 2
    expect(alice!.currentRank).toBe(2);
    expect(alice!.rating).toBeCloseTo(57.5, 2);
    // Carl has only 2 challenges (< 10) -> Normal Mean Rating = (90 + 80) / 2 = 85.00, Rank "UR" below divider
    expect(carl!.currentRank).toBe("UR");
    expect(carl!.rating).toBeCloseTo(85.0, 2);
    const dividerIdx = state.playerList_M_AT.findIndex((p) => "isDivider" in p && p.isDivider);
    const carlIdx = state.playerList_M_AT.findIndex((p) => !("isDivider" in p) && p.name === "Carl Rookie");
    expect(dividerIdx).toBe(2); // Right after #1 Bob and #2 Alice
    expect(carlIdx).toBeGreaterThan(dividerIdx);

    // First-send attribution + legacy undated protection:
    // Alice opened LINE 01..LINE 10 SOLO (10 firstSends).
    // Bob opened SOLO PROVISIONAL (1 firstSend), NOT DELTA LINE (blocked by Carl's undated legacy send).
    expect(alice!.firstSends).toBe(10);
    expect(bob!.firstSends).toBe(1);

    // Repeater feltLvl consensus on LINE 01 (official LVL 80):
    // Alice sent twice (84, then 86 -> deduplicated to latest 86), Bob voted 86, Carl voted 86 -> 3 unique player votes of 86
    // Bayesian consensus: (2*80 + 3*86) / 5 = (160 + 258) / 5 = 83.6 -> LVL 84
    expect(state.cMet["LINE 01"]?.gradeVotesCount).toBe(3);
    expect(state.cMet["LINE 01"]?.consensusLvl).toBe(84);
    expect(state.cMet["LINE 02"]?.gradeVotesCount).toBe(0);
    expect(state.cMet["LINE 02"]?.consensusLvl).toBeNull();

    // Footwear exclusion: "Vans" and "Strike MVMNT" must not appear in Teams leaderboard
    const teamNames = (state.teamsAggregated.teams.allTime || []).map((t) =>
      String(t.name).toLowerCase(),
    );
    expect(teamNames).not.toContain("vans");
    expect(teamNames).not.toContain("strike mvmnt");
    expect(teamNames).toContain("apex squad");

    // Precomputed cities/countries survive directory snapshot stripping (empty atPerfs)
    expect(alice!.cities).toBe(2); // Boulder, Denver
    expect(alice!.countries).toBe(1); // USA
    expect(bob!.cities).toBe(4); // Boulder, Denver, London, Paris
    expect(bob!.countries).toBe(3); // USA, UK, France

    const wofDirectory = calculateWofStats(
      state.data,
      {}, // empty atPerfs simulates lean directory snapshot
      state.lbAT,
      state.atMet,
      state.settersWithImpact,
      state.cMet,
    );
    expect(wofDirectory?.topStats.cities[0]?.name).toBe("Bob Runner");
    expect(wofDirectory?.topStats.cities[0]?.cities).toBe(4);
    expect(wofDirectory?.topStats.countries[0]?.name).toBe("Bob Runner");
    expect(wofDirectory?.topStats.countries[0]?.countries).toBe(3);
    // Carl Rookie (< 10 challenges) is excluded from HOF player leaderboards
    expect(wofDirectory?.topStats.cities.some((p) => p.name === "Carl Rookie")).toBe(false);
  });

  it("orders same-day LIVE FEED sends sequentially by sheet log insertion order (no same-day ties) and strips ISO T00:00:00.000Z suffixes", () => {
    const goldenSetsCsv = [
      "Challenge,Rating,Length,Elev,City,Country,Coordinates,Lead Setter,Assistant Setter,All-Time?,2026?,Open?",
      'GOLDEN 4,80,,,Golden,USA,"39.7555, -105.2211",Joey Jepsen,,TRUE,TRUE,TRUE',
    ].join("\n");

    const goldenMensCsv = [
      "Athlete,Country,Flag",
      "Joey Jepsen,USA,🇺🇸",
      "Cosmo Palmer,Jamaica,🇯🇲",
    ].join("\n");

    // LIVE FEED inserts newest rows at the top (row 0 = Cosmo's follow-up send, row 1 = Joey's earlier opening send)
    const goldenLiveCsv = [
      "Date,Challenge,Player,✅,Gender,Video",
      "2026-11-16,GOLDEN 4,Cosmo Palmer,✅,M,https://www.instagram.com/p/Df0ouDbPsb9/",
      "2026-11-16,GOLDEN 4,Joey Jepsen,✅,M,https://youtube.com/shorts/aX-OSmkBz8E",
    ].join("\n");

    const state = computeAllState({
      rM: goldenMensCsv,
      rF: "",
      rLive: goldenLiveCsv,
      rSet: goldenSetsCsv,
      hasTotalError: false,
      hasPartialError: false,
    });

    const records = state.skillRecords_M_AT["GOLDEN 4"];
    expect(records).toHaveLength(2);
    expect(records[0].pKey).toBe("joeyjepsen");
    expect(records[0].rank).toBe(1);
    expect(records[1].pKey).toBe("cosmopalmer");
    expect(records[1].rank).toBe(2);

    // Per-player PerfRecord ranks match sequential send order
    expect(state.atPerfs["joeyjepsen"]?.[0]?.rank).toBe(1);
    expect(state.atPerfs["cosmopalmer"]?.[0]?.rank).toBe(2);

    // First send video, story card opener, and firstSends resolve to Joey (#1) ahead of Cosmo (#2)
    const goldenSkill = state.masterSkillList.find((s) => s.name === "GOLDEN 4");
    expect(goldenSkill?.firstRunVideoUrl).toBe("https://youtube.com/shorts/aX-OSmkBz8E");
    expect(resolveProtectedFirstSender(state.skillRunsHistory["GOLDEN 4"] || [])).toBe(
      "Joey Jepsen",
    );
    expect(state.atMet["joeyjepsen"]?.firstSends).toBe(1);
    expect(state.atMet["cosmopalmer"]?.firstSends).toBe(0);

    // Recent Feed (newest-first) keeps Cosmo (entered later, higher in sheet) at index 0
    expect(state.recentFeed[0]?.name).toBe("Cosmo Palmer");
    expect(state.recentFeed[0]?.rank).toBe(2);
    expect(state.recentFeed[0]?.isCR).toBe(false);
    expect(state.recentFeed[1]?.name).toBe("Joey Jepsen");
    expect(state.recentFeed[1]?.rank).toBe(1);
    expect(state.recentFeed[1]?.isCR).toBe(true);

    // Thumbnail caption date formatter strips UTC midnight ISO suffixes cleanly
    expect(formatIsoCalendarDate("2026-11-16T00:00:00.000Z")).toBe("2026-11-16");
    expect(formatIsoCalendarDate("2026-07-04")).toBe("2026-07-04");
    expect(formatIsoCalendarDate(null)).toBe("");
  });
});

describe("URL Safety, Video Embed Resolver, Dates & Feed Integrity", () => {
  it("parses YYYY-MM-DD and UTC midnight ISO strings without off-by-one local drift", () => {
    const d1 = parseSafeDate("2026-07-04");
    const d2 = parseSafeDate("2026-07-04T00:00:00.000Z");
    expect(d1?.getFullYear()).toBe(2026);
    expect(d1?.getMonth()).toBe(6);
    expect(d1?.getDate()).toBe(4);
    expect(d2?.getDate()).toBe(4);
    expect(parseSafeDate("not-a-date")).toBeNull();
  });

  it("rejects unsafe protocols and resolves universal video embeds safely", () => {
    expect(isSafeHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeHttpUrl("data:text/html,<script>alert(1)</script>")).toBe(false);
    expect(isSafeHttpUrl("https://apexskillrun.com")).toBe(true);

    const yt = resolveVideoEmbed("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    expect(yt?.provider).toBe("youtube");
    expect(yt?.layout).toBe("landscape");
    expect(yt?.src).toContain("youtube-nocookie.com/embed/dQw4w9WgXcQ");
    expect(yt?.startSeconds).toBeUndefined();

    // Timestamped YouTube links (youtu.be?t=, watch&t=2m1s, #t=, start=&end=) + IFrame postMessage JS API enabled
    const ytBoulder28 = resolveVideoEmbed("https://youtu.be/5jzrloWmMWg?t=121");
    expect(ytBoulder28?.src).toBe(
      "https://www.youtube-nocookie.com/embed/5jzrloWmMWg?autoplay=1&rel=0&playsinline=1&enablejsapi=1&start=121",
    );
    expect(ytBoulder28?.startSeconds).toBe(121);
    expect(resolveVideoPosterUrl("https://youtu.be/5jzrloWmMWg?t=121")).toBe(
      "https://i.ytimg.com/vi/5jzrloWmMWg/hqdefault.jpg",
    );
    expect(resolveVideoPosterUrl("https://youtube.com/shorts/dQw4w9WgXcQ")).toBe(
      "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
    );
    expect(resolveVideoPosterUrl("https://vimeo.com/123456789")).toBeNull();

    const ytBoulder27 = resolveVideoEmbed("https://youtu.be/XeAgNQ2dV4g?t=73");
    expect(ytBoulder27?.src).toContain("&start=73");
    expect(ytBoulder27?.startSeconds).toBe(73);

    const ytBoulder26 = resolveVideoEmbed("https://youtu.be/XeAgNQ2dV4g?t=107");
    expect(ytBoulder26?.src).toContain("&start=107");
    expect(ytBoulder26?.startSeconds).toBe(107);

    const ytCompound = resolveVideoEmbed("https://www.youtube.com/watch?v=5jzrloWmMWg&t=2m1s&end=145");
    expect(ytCompound?.src).toContain("&start=121&end=145");
    expect(ytCompound?.startSeconds).toBe(121);
    expect(ytCompound?.endSeconds).toBe(145);

    const ytHash = resolveVideoEmbed("https://www.youtube.com/watch?v=XeAgNQ2dV4g#t=1m13s");
    expect(ytHash?.src).toContain("&start=73");
    expect(ytHash?.startSeconds).toBe(73);

    const vimeoTimed = resolveVideoEmbed("https://vimeo.com/123456789#t=1m30s");
    expect(vimeoTimed?.src).toBe("https://player.vimeo.com/video/123456789?autoplay=1&playsinline=1#t=90s");
    expect(vimeoTimed?.startSeconds).toBe(90);

    const ytShort = resolveVideoEmbed("https://youtube.com/shorts/dQw4w9WgXcQ");
    expect(ytShort?.layout).toBe("portrait");

    const ig = resolveVideoEmbed("https://www.instagram.com/reel/Cx12345AbCd/");
    expect(ig?.provider).toBe("instagram");
    expect(ig?.layout).toBe("card");
    expect(ig?.src).toBe("https://www.instagram.com/reel/Cx12345AbCd/embed/");
    expect(isInstagramUrl("https://www.instagram.com/reel/Cx12345AbCd/")).toBe(true);
    expect(isInstagramUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe(false);
    expect(extractInstagramShortcode("https://www.instagram.com/ryanmford/reels/Cx12345AbCd/?igsh=1")).toBe(
      "Cx12345AbCd",
    );
    expect(
      resolveVideoThumbnailUrl("https://www.instagram.com/reel/Cx12345AbCd/", "sm"),
    ).toBe("https://www.instagram.com/p/Cx12345AbCd/media/?size=m");
    expect(
      resolveVideoThumbnailUrl("https://www.instagram.com/tv/Cx12345AbCd/", "lg"),
    ).toBe("https://www.instagram.com/p/Cx12345AbCd/media/?size=l");

    const gd = resolveVideoEmbed("https://drive.google.com/file/d/1AbCdEfGhIj/view");
    expect(gd?.provider).toBe("gdrive-file");
    expect(gd?.src).toBe("https://drive.google.com/file/d/1AbCdEfGhIj/preview");
    expect(
      extractGoogleDriveFileId("https://drive.google.com/file/u/0/d/1AbCdEfGhIj/view?usp=sharing"),
    ).toBe("1AbCdEfGhIj");
    expect(extractGoogleDriveFileId("https://drive.google.com/uc?id=1AbCdEfGhIj&export=download")).toBe(
      "1AbCdEfGhIj",
    );
    expect(extractGoogleDriveFileId("https://docs.google.com/file/d/1AbCdEfGhIj/edit")).toBe(
      "1AbCdEfGhIj",
    );
    expect(
      resolveVideoEmbed("https://drive.google.com/file/u/0/d/1AbCdEfGhIj/view")?.src,
    ).toBe("https://drive.google.com/file/d/1AbCdEfGhIj/preview");
    expect(
      resolveVideoEmbed("https://drive.google.com/uc?id=1AbCdEfGhIj")?.src,
    ).toBe("https://drive.google.com/file/d/1AbCdEfGhIj/preview");
    expect(
      resolveVideoThumbnailUrl("https://drive.google.com/file/d/1AbCdEfGhIj/view", "sm"),
    ).toBe("https://lh3.googleusercontent.com/d/1AbCdEfGhIj=w400");
    expect(
      resolveVideoThumbnailUrl("https://drive.google.com/file/d/1AbCdEfGhIj/view", "lg"),
    ).toBe("https://lh3.googleusercontent.com/d/1AbCdEfGhIj=w800");
    expect(
      resolveVideoThumbnailUrl("https://youtu.be/5jzrloWmMWg?t=121", "sm"),
    ).toBe("https://i.ytimg.com/vi/5jzrloWmMWg/mqdefault.jpg");

    // Insecure HTTP direct mp4 is blocked to prevent mixed content
    expect(resolveVideoEmbed("http://example.com/clip.mp4")).toBeNull();
    const mp4 = resolveVideoEmbed("https://cdn.example.com/clip.mp4");
    expect(mp4?.kind).toBe("video");
    expect(mp4?.provider).toBe("direct");

    // YouTube thumbnail URLs (e.g. accidental ytimg paste in sheet) still extract 11-char video ID cleanly
    expect(extractYouTubeId("https://i.ytimg.com/vi/5jzrloWmMWg/hqdefault.jpg")).toBe(
      "5jzrloWmMWg",
    );
    expect(
      resolveVideoEmbed("https://i.ytimg.com/vi/5jzrloWmMWg/hqdefault.jpg")?.src,
    ).toContain("youtube-nocookie.com/embed/5jzrloWmMWg");

    // Provider iframe bypass policy: Instagram always bypasses dead login-walled embed;
    // Google Drive bypasses only inside cross-origin parent frames; YouTube/MP4 never bypass.
    expect(shouldBypassVideoIframe(ig, false)).toBe(true);
    expect(shouldBypassVideoIframe(ig, true)).toBe(true);
    expect(shouldBypassVideoIframe(gd, false)).toBe(false);
    expect(shouldBypassVideoIframe(gd, true)).toBe(true);
    expect(shouldBypassVideoIframe(yt, true)).toBe(false);
    expect(shouldBypassVideoIframe(mp4, true)).toBe(false);

    // Shareable timestamped audit links
    expect(
      buildTimestampedVideoUrl("https://www.youtube.com/watch?v=5jzrloWmMWg", 73.9),
    ).toBe("https://youtu.be/5jzrloWmMWg?t=73");
    expect(buildTimestampedVideoUrl("https://vimeo.com/123456789", 45)).toBe(
      "https://vimeo.com/123456789#t=45s",
    );
    expect(buildTimestampedVideoUrl("https://cdn.example.com/clip.mp4", 12)).toBe(
      "https://cdn.example.com/clip.mp4#t=12",
    );
  });

  it("builds sister-app URLs with theme handoff and canonical ecosystem origins", () => {
    expect(CONFIG.LINKS.HQ).toBe("https://apexmovement.co");
    expect(CONFIG.LINKS.APW).toBe(
      "https://ryanmford.github.io/apexparkourworld",
    );
    expect(CONFIG.LINKS.SPEED_RUN).toBe("https://apexspeedrun.com");

    expect(
      buildSisterAppUrl(CONFIG.LINKS.APW, {
        path: "players/ryan-ford",
        theme: "dark",
      }),
    ).toBe("https://ryanmford.github.io/apexparkourworld/players/ryan-ford?theme=dark");
    expect(buildSisterAppUrl(CONFIG.LINKS.SPEED_RUN, { theme: "light" })).toBe(
      "https://apexspeedrun.com?theme=light",
    );
    expect(buildSisterAppUrl(CONFIG.LINKS.HQ, { theme: "dark" })).toBe(
      "https://apexmovement.co?theme=dark",
    );
    expect(
      buildSisterAppUrl("https://apexmovement.co/coach#apply", { theme: "dark" }),
    ).toBe("https://apexmovement.co/coach?theme=dark#apply");
    expect(
      buildSisterAppUrl(CONFIG.LINKS.HQ, { path: "/coach#curriculum", theme: "light" }),
    ).toBe("https://apexmovement.co/coach?theme=light#curriculum");

    const extracted = extractUtmParams(
      "?utm_source=instagram&utm_medium=story&utm_campaign=spring26&ignored=1",
    );
    expect(extracted).toEqual({
      utm_source: "instagram",
      utm_medium: "story",
      utm_campaign: "spring26",
    });
    expect(
      appendStoredUtms("https://apexmovement.co/coach?theme=dark#apply", extracted),
    ).toBe(
      "https://apexmovement.co/coach?theme=dark&utm_source=instagram&utm_medium=story&utm_campaign=spring26#apply",
    );
    // Explicit UTM on link is never overwritten by stored session UTM
    expect(
      appendStoredUtms(
        "https://apexmovement.co/coach?utm_source=apexskillrun#apply",
        extracted,
      ),
    ).toBe(
      "https://apexmovement.co/coach?utm_source=apexskillrun&utm_medium=story&utm_campaign=spring26#apply",
    );
    // Allowlisted Skool community destination receives stored UTMs while preserving existing query params
    expect(
      appendStoredUtms(
        "https://www.skool.com/apexmovement/about?ref=6278b1f48f5a44ccad2f9c547b3f52fb",
        extracted,
      ),
    ).toBe(
      "https://www.skool.com/apexmovement/about?ref=6278b1f48f5a44ccad2f9c547b3f52fb&utm_source=instagram&utm_medium=story&utm_campaign=spring26",
    );
    // Non-allowlisted third-party links and orphan UTMs missing utm_source are never polluted
    expect(appendStoredUtms("https://www.youtube.com/watch?v=dQw4w9WgXcQ", extracted)).toBe(
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    );
    expect(appendStoredUtms("https://example.com/sponsor", extracted)).toBe(
      "https://example.com/sponsor",
    );
    expect(
      appendStoredUtms("https://apexmovement.co/coach", { utm_medium: "story" }),
    ).toBe("https://apexmovement.co/coach");

    // Substack allowlist + ryanmford.github.io path-scoping to /apexparkourworld
    expect(isUtmForwardHost("https://apexmovement.substack.com/p/surface-literacy")).toBe(true);
    expect(isUtmForwardHost("https://ryanmford.github.io/apexparkourworld")).toBe(true);
    expect(isUtmForwardHost("https://ryanmford.github.io/apexparkourworld/map")).toBe(true);
    expect(isUtmForwardHost("https://ryanmford.github.io/other-repo/index.html")).toBe(false);
    expect(
      appendStoredUtms("https://apexmovement.substack.com/p/surface-literacy", extracted),
    ).toBe(
      "https://apexmovement.substack.com/p/surface-literacy?utm_source=instagram&utm_medium=story&utm_campaign=spring26",
    );
    expect(
      appendStoredUtms("https://ryanmford.github.io/apexparkourworld/map", extracted),
    ).toBe(
      "https://ryanmford.github.io/apexparkourworld/map?utm_source=instagram&utm_medium=story&utm_campaign=spring26",
    );
    expect(
      appendStoredUtms("https://ryanmford.github.io/other-repo", extracted),
    ).toBe("https://ryanmford.github.io/other-repo");

    // Non-clobbering same-source session UTM merge vs cross-source replacement
    const prevStorage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
    const mem = new Map<string, string>();
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => mem.get(k) ?? null,
        setItem: (k: string, v: string) => {
          mem.set(k, v);
        },
        removeItem: (k: string) => {
          mem.delete(k);
        },
        clear: () => mem.clear(),
      },
    });
    try {
      // Orphan partial UTM without an established utm_source is ignored
      expect(captureSessionUtms("?utm_medium=orphan")).toEqual({});

      // Initial full campaign capture
      expect(
        captureSessionUtms("?utm_source=instagram&utm_medium=story&utm_campaign=spring26"),
      ).toEqual({
        utm_source: "instagram",
        utm_medium: "story",
        utm_campaign: "spring26",
      });

      // Repeat hop with same utm_source preserves prior utm_medium & utm_campaign
      expect(captureSessionUtms("?utm_source=instagram&utm_content=reel1")).toEqual({
        utm_source: "instagram",
        utm_medium: "story",
        utm_campaign: "spring26",
        utm_content: "reel1",
      });

      // New utm_source cleanly replaces the previous campaign context
      expect(captureSessionUtms("?utm_source=youtube")).toEqual({
        utm_source: "youtube",
      });
    } finally {
      if (prevStorage) {
        Object.defineProperty(globalThis, "sessionStorage", prevStorage);
      } else {
        delete (globalThis as { sessionStorage?: unknown }).sessionStorage;
      }
    }
  });

  it("enforces repository hygiene against leaked AI Studio scratch screenshots", () => {
    const repoRoot = process.cwd();
    const leakedDir = path.join(repoRoot, "public", "assets", "aistudio");
    expect(fs.existsSync(leakedDir)).toBe(false);

    const gitignore = fs.readFileSync(path.join(repoRoot, ".gitignore"), "utf-8");
    expect(gitignore).toContain("public/assets/aistudio/");

    const heroSource = fs.readFileSync(
      path.join(repoRoot, "src", "components", "views", "home", "HomeHero.tsx"),
      "utf-8",
    );
    for (const base of [
      "jason-bergeron-UMC-1",
      "olof-wood-tac-stride-plyo-stick",
    ]) {
      expect(
        fs.existsSync(path.join(repoRoot, "public", "posters", `${base}.webp`)),
      ).toBe(true);
      expect(heroSource).toContain(`/${base}.mp4`);
      expect(heroSource).toContain(
        `https://raw.githubusercontent.com/ryanmford/apexskillrun-old/main/public/${base}.mp4`,
      );
    }

    for (const base of ["hero-clip-0060", "hero-clip-2066", "hero-clip-7801"]) {
      expect(
        fs.existsSync(path.join(repoRoot, "public", "posters", `${base}.webp`)),
      ).toBe(true);
      expect(heroSource).toContain(`/${base}.mp4`);
      expect(heroSource).toContain(`/posters/${base}.webp`);
    }

    for (const iconFile of [
      "favicon-32x32.png",
      "apple-touch-icon.png",
      "pwa-192x192.png",
      "pwa-512x512.png",
      "pwa-maskable-512x512.png",
    ]) {
      expect(fs.existsSync(path.join(repoRoot, "public", iconFile))).toBe(true);
    }

    const indexHtml = fs.readFileSync(path.join(repoRoot, "index.html"), "utf-8");
    const viteConfig = fs.readFileSync(path.join(repoRoot, "vite.config.ts"), "utf-8");
    expect(heroSource).toContain('HERO_ASSET_REV = "?v=2"');
    expect(indexHtml).toContain('.webp?v=2"');
    expect(indexHtml).toContain("fonts/space-grotesk-latin-wght-normal.woff2");
    expect(viteConfig).toContain("allowedHosts: true");

    for (const mp4Base of [
      "hero-clip-0060",
      "hero-clip-2066",
      "hero-clip-7801",
      "jason-bergeron-UMC-1",
      "olof-wood-tac-stride-plyo-stick",
    ]) {
      const mp4Path = path.join(repoRoot, "public", `${mp4Base}.mp4`);
      expect(fs.existsSync(mp4Path)).toBe(true);
      const mp4Bytes = fs.statSync(mp4Path).size;
      // Guard against both over-compressed <1.2MB mush and bloated >3.5MB raw exports
      expect(mp4Bytes).toBeGreaterThan(1_200_000);
      expect(mp4Bytes).toBeLessThan(3_500_000);
    }

    for (const fontFile of [
      "inter-latin-wght-normal.woff2",
      "inter-latin-ext-wght-normal.woff2",
      "space-grotesk-latin-wght-normal.woff2",
      "space-grotesk-latin-ext-wght-normal.woff2",
      "jetbrains-mono-latin-wght-normal.woff2",
      "jetbrains-mono-latin-ext-wght-normal.woff2",
    ]) {
      expect(fs.existsSync(path.join(repoRoot, "public", "fonts", fontFile))).toBe(true);
    }
  });

  it("blocks degraded feeds and sharp count drops", () => {
    expect(
      validateMinimumFeedIntegrity({ rLive: "", rSet: "" }, { data: [], masterSkillList: [] }).ok,
    ).toBe(false);
    expect(
      validateMinimumFeedIntegrity(
        { rLive: "<!DOCTYPE html><html><body>502</body></html>", rSet: "a,b" },
        { data: [1], masterSkillList: [1] },
      ).ok,
    ).toBe(false);
    expect(
      validateMinimumFeedIntegrity(
        { rLive: "a,b", rSet: "a,b" },
        { data: new Array(10), masterSkillList: new Array(10), kpiStats: { totalRuns: 10 } },
        { data: new Array(100), masterSkillList: new Array(100), kpiStats: { totalRuns: 200 } },
      ).ok,
    ).toBe(false);
    expect(
      validateMinimumFeedIntegrity(
        { rLive: "a,b", rSet: "a,b" },
        { data: new Array(95), masterSkillList: new Array(95), kpiStats: { totalRuns: 195 } },
        { data: new Array(100), masterSkillList: new Array(100), kpiStats: { totalRuns: 200 } },
      ).ok,
    ).toBe(true);
  });

  it("formats Skool audit post templates with challenge context and handles Node prefersReducedMotion safely", () => {
    const filled = buildAuditPostTemplate({
      playerName: "Ryan Ford",
      challengeName: "boulder wall",
      challengeLvl: 82.4,
      location: "Boulder, USA",
      date: "2026-11-29",
    });
    expect(filled).toContain("PLAYER: RYAN FORD");
    expect(filled).toContain("CHALLENGE: BOULDER WALL — LVL 82 (Boulder, USA)");
    expect(filled).toContain("DATE: 2026-11-29");
    expect(filled).toContain("RAW VIDEO: [GOOGLE DRIVE LINK]");

    const fallback = buildAuditPostTemplate();
    expect(fallback).toContain("PLAYER: [YOUR NAME]");
    expect(fallback).toContain("CHALLENGE: [CHALLENGE NAME] — LVL [1-100]");
    expect(prefersReducedMotion()).toBe(false);
  });

  it("builds valid APW & Speed Run entity subpaths and avoids broken cross-app routes", () => {
    expect(buildApwEntityPath("player", "ryan-ford")).toBe("players/ryan-ford");
    expect(buildApwEntityPath("setter", "ryan-ford")).toBe("setters/ryan-ford");
    expect(buildApwEntityPath("challenge", "boulder-wall", { name: "BOULDER WALL" })).toBe(
      "map?q=BOULDER%20WALL&track=skill",
    );
    expect(buildApwEntityPath("challenge", "boulder-wall")).toBe("map/skill-boulder-wall");
    expect(buildApwEntityPath("region", "usa", { name: "USA" })).toBe("map?country=USA");
    expect(buildApwEntityPath("region", "boulder-usa", { name: "Boulder, USA" })).toBe(
      "map?city=Boulder",
    );
    expect(
      buildApwEntityPath("region", "boulder-usa", { country: "USA", city: "Boulder" }),
    ).toBe("map?country=USA&city=Boulder");
    expect(buildApwEntityPath("gym", "apex-school")).toBe("");
    expect(buildApwEntityPath("team", "apex-squad")).toBe("");
    expect(buildApwEntityPath("player", "")).toBe("");

    expect(buildSpeedRunEntityPath("player", "ryan-ford")).toBe("players/ryan-ford");
    expect(buildSpeedRunEntityPath("setter", "ryan-ford")).toBe("setters/ryan-ford");
    expect(buildSpeedRunEntityPath("challenge", "boulder-wall")).toBe("");
    expect(
      buildSpeedRunEntityPath("challenge", "boulder-wall", {
        country: "USA",
        city: "Boulder",
      }),
    ).toBe("courses?country=USA&city=Boulder");
    expect(
      buildSpeedRunEntityPath("region", "usa", { country: "USA" }),
    ).toBe("courses?country=USA");
    expect(buildSpeedRunEntityPath("player", "")).toBe("");
  });

  it("computes monthly activity streaks with 1-month grace window, best streak, and 30d/year counts", () => {
    const now = new Date(2026, 10, 29); // 2026-11-29

    // Active current-month streak: Sep, Oct, Nov 2026
    const active = computeActivityStreaks(
      [
        { date: "2026-09-12" },
        { date: "2026-10-20" },
        { date: "2026-11-15" },
        { date: "2026-11-25" },
      ],
      now,
    );
    expect(active.sends30d).toBe(2);
    expect(active.sendsYear).toBe(4);
    expect(active.activeMonths).toBe(3);
    expect(active.currentMonthStreak).toBe(3);
    expect(active.bestMonthStreak).toBe(3);

    // 1-month grace window: last send in Oct 2026 (prior month) keeps streak alive
    const grace = computeActivityStreaks(
      [{ date: "2026-09-05" }, { date: "2026-10-10" }],
      now,
    );
    expect(grace.currentMonthStreak).toBe(2);
    expect(grace.bestMonthStreak).toBe(2);

    // Broken streak: older 4-month streak in 2025, nothing in Oct/Nov 2026
    const broken = computeActivityStreaks(
      [
        { date: "2025-01-10" },
        { date: "2025-02-10" },
        { date: "2025-03-10" },
        { date: "2025-04-10" },
        { date: "2026-08-01" },
        { date: "invalid" },
        { date: null },
      ],
      now,
    );
    expect(broken.currentMonthStreak).toBe(0);
    expect(broken.bestMonthStreak).toBe(4);
    expect(broken.sendsYear).toBe(1);
    expect(broken.sends30d).toBe(0);
  });

  it("folds special Latin & diacritics cleanly and resolves /challenges/evry-1 -> ÉVRY 1", () => {
    expect(foldSpecialLatin("søren østergaard")).toBe("soren ostergaard");
    expect(foldSpecialLatin("łukasz straße")).toBe("lukasz strasse");
    expect(foldSpecialLatin("İsmail Çelik")).toBe("ismail Çelik");
    expect(normalizeName("İsmail Çelik")).toBe("ismailcelik");
    expect(createSlug("Guðmundur Þór")).toBe("gudmundur-thor");
    expect(createSlug("ÉVRY 1")).toBe("evry-1");
    expect(createSlug("Søren Østergaard")).toBe("soren-ostergaard");
    expect(createSlug("Łukasz Straße")).toBe("lukasz-strasse");
    expect(normalizeName("ÉVRY 1")).toBe(normalizeName("evry-1"));
    expect(
      matchesPlayerIdentity(
        { name: "Søren Østergaard", pKey: "soren ostergaard" },
        "soren-ostergaard",
      ),
    ).toBe(true);
    expect(
      matchesPlayerIdentity({ name: "İsmail Çelik", pKey: "ismailcelik" }, "İsmail Çelik"),
    ).toBe(true);

    const evryChallenge = { name: "ÉVRY 1", points: 55, city: "Évry", country: "France" };
    const sorenPlayer = { name: "Søren Østergaard", pKey: "soren ostergaard", country: "Denmark" };
    const lukaszSetter = { name: "Łukasz Kowalski", pKey: "lukasz kowalski" };

    const viaMaster = getInspectorDataForPath(
      "/challenges/evry-1",
      { "soren ostergaard": sorenPlayer as never },
      [evryChallenge as never],
      [lukaszSetter as never],
      {},
      {},
    );
    expect(viaMaster?.isNotFound).toBe(false);
    expect(viaMaster?.data?.name).toBe("ÉVRY 1");

    const viaEncoded = getInspectorDataForPath(
      "/challenges/%C3%89VRY%201",
      {},
      [evryChallenge as never],
      [],
      {},
      {},
    );
    expect(viaEncoded?.isNotFound).toBe(false);
    expect(viaEncoded?.data?.name).toBe("ÉVRY 1");

    const viaCMetFallback = getInspectorDataForPath(
      "/challenges/evry-1",
      {},
      [],
      [],
      {},
      { "ÉVRY 1": evryChallenge },
    );
    expect(viaCMetFallback?.isNotFound).toBe(false);
    expect(viaCMetFallback?.data?.name).toBe("ÉVRY 1");

    const playerHit = getInspectorDataForPath(
      "/players/soren-ostergaard",
      { "soren ostergaard": sorenPlayer as never },
      [],
      [],
      {},
      {},
    );
    expect(playerHit?.isNotFound).toBe(false);
    expect(playerHit?.data?.name).toBe("Søren Østergaard");

    const setterHit = getInspectorDataForPath(
      "/setters/lukasz-kowalski",
      {},
      [],
      [lukaszSetter as never],
      {},
      {},
    );
    expect(setterHit?.isNotFound).toBe(false);
    expect(setterHit?.data?.name).toBe("Łukasz Kowalski");

    // Malformed percent encoding must not throw
    expect(
      getInspectorDataForPath("/challenges/%E0%A4%A", {}, [evryChallenge as never], [], {}, {}),
    ).toBeNull();
  });

  it("parses calendar dates without UTC drift, normalizes social links, and prunes orphaned dividers", () => {
    const iso = parseCalendarDate("2026-07-04");
    expect(iso?.getFullYear()).toBe(2026);
    expect(iso?.getMonth()).toBe(6);
    expect(iso?.getDate()).toBe(4);

    const us = parseCalendarDate("7/4/2026");
    expect(us?.getFullYear()).toBe(2026);
    expect(us?.getMonth()).toBe(6);
    expect(us?.getDate()).toBe(4);

    // Midnight-UTC ISO dates stay anchored to local calendar day
    const utcMidnight = parseCalendarDate("2026-11-16T00:00:00.000Z");
    expect(utcMidnight?.getFullYear()).toBe(2026);
    expect(utcMidnight?.getMonth()).toBe(10);
    expect(utcMidnight?.getDate()).toBe(16);

    // Impossible rollover calendar dates must return null rather than rolling into next month
    expect(parseCalendarDate("2026-02-31")).toBeNull();
    expect(parseCalendarDate("2/30/2026")).toBeNull();
    expect(parseCalendarDate("2026-04-31")).toBeNull();
    expect(parseCalendarDate("2026-02-31T00:00:00Z")).toBeNull();
    expect(parseCalendarDate("2026-02-31T12:00:00Z")).toBeNull();
    expect(parseCalendarDate("invalid")).toBeNull();

    expect(normalizeCalendarDateString("7/4/2026")).toBe("2026-07-04");
    expect(normalizeCalendarDateString("2026-11-16T00:00:00.000Z")).toBe("2026-11-16");
    expect(normalizeCalendarDateString("2026-02-31")).toBe("");

    expect(normalizeSocialUrl("instagram", "@ryanford")).toBe("https://instagram.com/ryanford");
    expect(normalizeSocialUrl("instagram", "https://instagram.com/ryanford")).toBe(
      "https://instagram.com/ryanford",
    );
    expect(normalizeSocialUrl("instagram", "javascript:alert(1)")).toBeNull();

    const pruned = pruneOrphanedDividers([
      { isDivider: true, label: "EMPTY_FIRST" },
      { isDivider: true, label: "SECTION_A" },
      { name: "Alice" },
      { isDivider: true, label: "UNRANKED" },
      { isDivider: true, label: "TRAILING" },
    ]);
    expect(pruned).toEqual([{ isDivider: true, label: "SECTION_A" }, { name: "Alice" }]);

    const onlyTrailing = pruneOrphanedDividers([
      { name: "Alice" },
      { isDivider: true, label: "UNRANKED" },
    ]);
    expect(onlyTrailing).toEqual([{ name: "Alice" }]);

    const kept = pruneOrphanedDividers([
      { name: "Alice" },
      { isDivider: true, label: "UNRANKED" },
      { name: "Carl" },
    ]);
    expect(kept).toHaveLength(3);
  });

  it("preloads paired background + inspector chunks and formats 9:16 story cards cleanly", () => {
    expect(resolveInitialRouteKeys("/")).toEqual(["home"]);
    expect(resolveInitialRouteKeys("/submit")).toEqual(["home", "submit"]);
    expect(resolveInitialRouteKeys("/hof")).toEqual(["rankings"]);
    expect(resolveInitialRouteKeys("/challenges/evry-1")).toEqual([
      "challenges",
      "inspector",
    ]);
    expect(resolveInitialRouteKeys("/players/olof-wood")).toEqual([
      "rankings",
      "inspector",
    ]);

    const tiers = computeTierBreakdownFromScores([92, 80, 74, 55, 32, 12]);
    expect(tiers).toEqual({ apex: 2, hard: 1, solid: 1, core: 1, entry: 1 });

    const playerCard = buildPlayerStoryCardSummary({
      name: "Olof Wood",
      slug: "olof-wood",
      division: "all-time",
      rank: 1,
      rating: 84.5,
      pts: 620,
      sends: 14,
      challenges: 14,
      firstSends: 5,
      tierCounts: tiers,
    });
    expect(playerCard.heroPrimaryValue).toBe("84.50");
    expect(playerCard.heroSecondaryValue).toBe("#1");
    expect(playerCard.kpis.find((k) => k.label === "POINTS")?.value).toBe("620.00");
    expect(playerCard.kpis.find((k) => k.label === "CHALLENGES")?.value).toBe("14");
    expect(playerCard.isCommercialFree).toBe(true);
    expect(playerCard.canonicalUrl).toBe("apexskillrun.com/players/olof-wood");

    const challengeCard = buildChallengeStoryCardSummary({
      name: "UMC 1",
      slug: "umc-1",
      division: "all-time",
      lvl: 82,
      lengthM: 18.4,
      elevationM: 3,
      sends: 9,
      menSends: 7,
      womenSends: 2,
      medianSenderRating: 78.25,
    });
    expect(challengeCard.lvlLabel).toBe("LVL 82");
    expect(challengeCard.tierPalette.id).toBe("apex");
    expect(challengeCard.kpis.find((k) => k.label === "LENGTH")?.value).toBe("18m");
    expect(challengeCard.kpis.find((k) => k.label === "ELEVATION")?.value).toBe("+3m");
    expect(challengeCard.kpis.find((k) => k.label === "MEDIAN RATING")?.value).toBe("78.25");

    // First Send Protection: undated legacy send blocks later dated sends from claiming 1st Send
    expect(
      resolveProtectedFirstSender([
        { date: null, athlete: "Legacy" },
        { date: "2026-04-01", athlete: "Later Player" },
      ]),
    ).toBeNull();
    expect(
      resolveProtectedFirstSender([
        { date: "2026-05-10", athlete: "Second" },
        { date: "2026-03-15", athlete: "Pioneer" },
      ]),
    ).toBe("Pioneer");
  });

  it("splits multi-country strings cleanly, preserves compound country names, and isolates country flags from townFlag", () => {
    // Dual-nationality players split into 1 country per entry with exact country flags
    expect(resolveCountryEntities("Tunisia, France", "🇹🇳 🇫🇷")).toEqual([
      { key: "TUNISIA", name: "Tunisia", flag: "🇹🇳" },
      { key: "FRANCE", name: "France", flag: "🇫🇷" },
    ]);
    expect(resolveCountryEntities("Hong Kong, USA", "🇭🇰 🇺🇸")).toEqual([
      { key: "HONG KONG", name: "Hong Kong", flag: "🇭🇰" },
      { key: "USA", name: "USA", flag: "🇺🇸" },
    ]);
    expect(resolveCountryEntities("USA, Canada", "🇺🇸 🇨🇦")).toEqual([
      { key: "USA", name: "USA", flag: "🇺🇸" },
      { key: "CANADA", name: "Canada", flag: "🇨🇦" },
    ]);

    // Compound sovereign names containing "and" must NEVER be split in half
    expect(resolveCountryEntities("São Tomé and Príncipe, Portugal", "🇸🇹 🇵🇹")).toEqual([
      { key: "SAO TOME AND PRINCIPE", name: "São Tomé and Príncipe", flag: "🇸🇹" },
      { key: "PORTUGAL", name: "Portugal", flag: "🇵🇹" },
    ]);

    // Diacritics & UK/Netherlands aliases collapse to canonical keys
    expect(normalizeCountryKey("México")).toBe("MEXICO");
    expect(normalizeCountryKey("Mexico")).toBe("MEXICO");
    expect(normalizeCountryKey("United Kingdom")).toBe("UK");
    expect(normalizeCountryKey("Northern Ireland")).toBe("UK");
    expect(normalizeCountryKey("England")).toBe("UK");
    expect(resolveCountryEntities("México", "🇲🇽")).toEqual([
      { key: "MEXICO", name: "Mexico", flag: "🇲🇽" },
    ]);

    // townFlag (e.g. athlete living in USA or México) must NEVER override represented country flag
    expect(
      resolvePlayerCountries({
        countryName: "Jamaica",
        region: "🇯🇲",
        townFlag: "🇺🇸",
      } as never),
    ).toEqual([{ key: "JAMAICA", name: "Jamaica", flag: "🇯🇲" }]);
    expect(
      resolvePlayerCountries({
        countryName: "Netherlands",
        region: "🇳🇱",
        townFlag: "🇲🇽",
      } as never),
    ).toEqual([{ key: "NETHERLANDS", name: "Netherlands", flag: "🇳🇱" }]);
    expect(
      resolvePlayerCountries({
        countryName: "France",
        region: "🇫🇷",
        townFlag: "🏳️",
      } as never),
    ).toEqual([{ key: "FRANCE", name: "France", flag: "🇫🇷" }]);

    // Region matching matches both countries of a dual-country player even when hometown is UNKNOWN
    const dualAthlete = {
      countryName: "Tunisia, France",
      region: "🇹🇳 🇫🇷",
      location: "UNKNOWN",
    };
    expect(
      matchesRegionTarget({ name: "Tunisia", type: "country" }, dualAthlete),
    ).toBe(true);
    expect(
      matchesRegionTarget({ name: "France", type: "country" }, dualAthlete),
    ).toBe(true);
    expect(
      matchesRegionTarget({ name: "Canada", type: "country" }, dualAthlete),
    ).toBe(false);
  });

  it("computes live Send submission Top-10 Rating, Career PTS, and 10-Challenge qualification previews accurately", async () => {
    const { computeProjectedSendImpact } = await import("../asr-client-stats");

    // Unrated or already-sent challenges produce no preview
    expect(computeProjectedSendImpact({ challengeLvl: 0 })).toBeNull();
    expect(
      computeProjectedSendImpact({ challengeLvl: 55, alreadySent: true }),
    ).toBeNull();

    // Brand-new player's 1st verified send (LVL 55 -> 1/10 toward Ranked, 55.00 Rating, +55.00 PTS)
    const firstSend = computeProjectedSendImpact({ challengeLvl: 55 });
    expect(firstSend).toMatchObject({
      isNewPlayer: true,
      priorChallenges: 0,
      nextChallenges: 1,
      priorPts: 0,
      nextPts: 55,
      ptsGain: 55,
      priorRating: 0,
      nextRating: 55,
      wasQualified: false,
      willQualify: false,
      unlocksOfficialRank: false,
    });

    // 9 -> 10 unique challenges unlocks Official Rank
    const nineScores = [80, 75, 70, 65, 60, 55, 50, 45, 40]; // sum 540, avg 60.0
    const tenthSend = computeProjectedSendImpact({
      challengeLvl: 90,
      playerStats: { challenges: 9, pts: 540, rating: 60 },
      existingChallengeScores: nineScores,
    });
    expect(tenthSend).toMatchObject({
      isNewPlayer: false,
      priorChallenges: 9,
      nextChallenges: 10,
      priorPts: 540,
      nextPts: 630,
      wasQualified: false,
      willQualify: true,
      unlocksOfficialRank: true,
      entersTop10: true,
    });
    expect(tenthSend?.priorRating).toBeCloseTo(60.0, 4);
    expect(tenthSend?.nextRating).toBeCloseTo(63.0, 4);

    // Ranked player (10 challenges [80..35], avg 57.5): LVL 95 displaces 35 (+6.00 Top-10 Rating)
    const tenScores = [80, 75, 70, 65, 60, 55, 50, 45, 40, 35]; // sum 575, avg 57.5
    const top10Upgrade = computeProjectedSendImpact({
      challengeLvl: 95,
      playerStats: { challenges: 10, pts: 575, rating: 57.5 },
      existingChallengeScores: tenScores,
    });
    expect(top10Upgrade?.wasQualified).toBe(true);
    expect(top10Upgrade?.entersTop10).toBe(true);
    expect(top10Upgrade?.nextRating).toBeCloseTo(63.5, 4);
    expect(top10Upgrade?.ratingDelta).toBeCloseTo(6.0, 4);
    expect(top10Upgrade?.nextPts).toBe(670);

    // Ranked player sending an easier 11th challenge (LVL 25 <= floor 35): Career PTS grows while Top-10 Rating stays protected at 57.50
    const easierEleventh = computeProjectedSendImpact({
      challengeLvl: 25,
      playerStats: { challenges: 10, pts: 575, rating: 57.5 },
      existingChallengeScores: tenScores,
    });
    expect(easierEleventh?.entersTop10).toBe(false);
    expect(easierEleventh?.nextRating).toBeCloseTo(57.5, 4);
    expect(easierEleventh?.ratingDelta).toBeCloseTo(0, 6);
    expect(easierEleventh?.nextPts).toBe(600);
  });

  it("persists theme preferences only on explicit user choice and keeps asr-data.ts off cold-boot main-thread modules", () => {
    const prevLocal = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
        clear: () => store.clear(),
      },
    });
    try {
      const key = "asr_theme_test_prefs";
      expect(hasExplicitStoredTheme(key)).toBe(false);
      expect(readExplicitStoredTheme(key)).toBeNull();

      // Sibling preferences without an explicit theme must not count as a locked theme override
      store.set(key, JSON.stringify({ pinnedPlayer: "ryanford" }));
      expect(hasExplicitStoredTheme(key)).toBe(false);

      persistExplicitTheme("light", key);
      expect(hasExplicitStoredTheme(key)).toBe(true);
      expect(readExplicitStoredTheme(key)).toBe("light");
      expect(JSON.parse(store.get(key) || "{}")).toEqual({
        pinnedPlayer: "ryanford",
        theme: "light",
      });
    } finally {
      if (prevLocal) {
        Object.defineProperty(globalThis, "localStorage", prevLocal);
      } else {
        delete (globalThis as { localStorage?: unknown }).localStorage;
      }
    }

    // Architectural cold-boot guard: main-thread hooks/views must never statically import heavy asr-data.ts
    const rootDir = process.cwd();
    for (const relPath of [
      "src/hooks/useASRData.ts",
      "src/hooks/useInspectorFormatting.tsx",
      "src/components/views/ASRWallOfFame.tsx",
    ]) {
      const src = fs.readFileSync(path.join(rootDir, relPath), "utf-8");
      expect(src).not.toMatch(/^\s*import\s+.*from\s+["'](?:\.\.\/)+lib\/asr-data(?:\.ts)?["']/m);
    }

    // Workbox precache diet guard: lazy Stage-5 asr-data chunk & mapbox-vendor chunk must stay excluded from precache
    const viteCfg = fs.readFileSync(path.join(rootDir, "vite.config.ts"), "utf-8");
    expect(viteCfg).toContain("'**/mapbox-vendor-*.js'");
    expect(viteCfg).toContain("'**/asr-data-*.js'");
  });

  it("awards 1ST SEND credit via newest-top LIVE FEED feedOrder when two players send on the same calendar day across All-Time and 2026", () => {
    const rSet = [
      "Challenge,Rating,Length,Elev,City,Country,Coordinates,Lead Setter,Assistant Setter,All-Time?,2026?,Open?",
      'BOULDER RAIL PRECISION,55,10,0,Boulder,USA,"40.0150, -105.2705",Ryan Ford,,TRUE,TRUE,TRUE',
    ].join("\n");
    // Newest submissions appear at the top of LIVE FEED (lower feedOrder = later send; higher feedOrder = earlier pioneer)
    const rLive = [
      "Athlete,Gender,Challenge,Result,Date,Video,Filmer,Felt LVL",
      "Alex Repeater,M,BOULDER RAIL PRECISION,55,2026-06-14,https://youtu.be/dQw4w9WgXcQ,Ryan Ford,",
      "Zack Pioneer,M,BOULDER RAIL PRECISION,55,2026-06-14,https://youtu.be/9bZkp7q19f0,Ryan Ford,",
    ].join("\n");

    const computed = computeAllState({
      rM: "",
      rF: "",
      rLive,
      rSet,
      hasTotalError: false,
      hasPartialError: false,
    });

    const pioneerAT = computed.data.find((p) => p.pKey === "zackpioneer");
    const repeaterAT = computed.data.find((p) => p.pKey === "alexrepeater");
    expect(pioneerAT?.firstSends).toBe(1);
    expect(repeaterAT?.firstSends).toBe(0);

    const pioneer26 = computed.season26Data.find((p) => p.pKey === "zackpioneer");
    const repeater26 = computed.season26Data.find((p) => p.pKey === "alexrepeater");
    expect(pioneer26?.firstSends).toBe(1);
    expect(repeater26?.firstSends).toBe(0);

    // Challenge showcase video also credits Zack Pioneer's earlier send despite Alex sorting first alphabetically
    const skill = computed.masterSkillList.find(
      (c) => c.name === "BOULDER RAIL PRECISION",
    );
    expect(skill?.firstRunVideoUrl).toBe("https://youtu.be/9bZkp7q19f0");
  });
});


