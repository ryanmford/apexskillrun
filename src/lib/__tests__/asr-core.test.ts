import fs from "fs";
import path from "path";
import { describe, it, expect } from "vitest";
import {
  CONFIG,
  computeRatingUpgradeMetrics,
  resolveVideoEmbed,
  resolveVideoPosterUrl,
  extractYouTubeId,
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
  normalizeSocialUrl,
  pruneOrphanedDividers,
  matchesPlayerIdentity,
  matchesRegionTarget,
  normalizeCountryKey,
  resolveCountryEntities,
  resolvePlayerCountries,
  extractUtmParams,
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

describe("ASR Scoring, Rating & Upgrade Threshold Math", () => {
  it("computes Top-10 rating mean and upgrade threshold when player has < 10 challenges", () => {
    const metrics = computeRatingUpgradeMetrics([60, 50, 40]);
    expect(metrics.currentRating).toBeCloseTo(50, 4);
    expect(metrics.slotsRemainingInTop10).toBe(7);
    expect(metrics.lowestTop10Score).toBe(0);
    expect(metrics.minLvlToRaiseRating).toBe(51);
    expect(metrics.simulateNewSendDelta(70)).toBeCloseTo(5, 4); // (60+50+40+70)/4 = 55 => +5
    expect(metrics.simulateNewSendDelta(40)).toBeLessThan(0);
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
    // Sending a 40 does not enter Top 10
    expect(metrics.simulateNewSendDelta(40)).toBe(0);
  });

  it("enforces 3-challenge qualification gate", () => {
    expect(isQualifiedAthlete({ challenges: 2 })).toBe(false);
    expect(isQualifiedAthlete({ challenges: 3 })).toBe(true);
    expect(isQualifiedAthlete({ challenges: 12 })).toBe(true);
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
    'ALPHA LINE,80,15,2,Boulder,USA,"40.0150, -105.2705",Ryan Ford,Alex Pro,TRUE,TRUE,TRUE',
    'BETA LINE,60,12,1,Boulder,USA,"40.0150, -105.2705",Ryan Ford,,TRUE,TRUE,TRUE',
    'GAMMA LINE,40,10,0,Denver,USA,"39.7392, -104.9903",Alex Pro,,TRUE,TRUE,TRUE',
    'DELTA LINE,90,20,3,London,UK,"51.5072, -0.1276",Ryan Ford,,TRUE,TRUE,TRUE',
  ].join("\n");

  const mensCsv = [
    "Athlete,Country,Home Gym,Team,Shoe",
    "Alice Fast,USA,Apex School of Movement,Vans,Vans Ultrarange",
    "Bob Runner,USA,Apex School of Movement,Apex Squad,Strike MVMNT",
    "Carl Rookie,USA,Apex School of Movement,Strike MVMNT,Strike MVMNT",
  ].join("\n");

  const liveCsv = [
    "Athlete,Gender,Challenge,Result,Date,Video,Filmer",
    // Alice Fast: 3 challenges (80, 60, 40) -> Rating 60.00, Pts 180, earlier latestRunDate
    "Alice Fast,M,ALPHA LINE,80,2026-01-01,https://youtu.be/dQw4w9WgXcQ,Ryan Ford",
    "Alice Fast,M,BETA LINE,60,2026-01-02,https://youtu.be/dQw4w9WgXcQ,Ryan Ford",
    "Alice Fast,M,GAMMA LINE,40,2026-01-03,https://youtu.be/dQw4w9WgXcQ,Ryan Ford",
    // Bob Runner: exact same 3 challenges (80, 60, 40) + DELTA LINE (90)
    "Bob Runner,M,ALPHA LINE,80,2026-02-01,https://youtu.be/dQw4w9WgXcQ,Ryan Ford",
    "Bob Runner,M,BETA LINE,60,2026-02-02,https://youtu.be/dQw4w9WgXcQ,Ryan Ford",
    "Bob Runner,M,GAMMA LINE,40,2026-02-03,https://youtu.be/dQw4w9WgXcQ,Ryan Ford",
    // Carl Rookie: only 2 challenges (90, 80) -> Unranked (UR)
    "Carl Rookie,M,DELTA LINE,90,,https://youtu.be/dQw4w9WgXcQ,Ryan Ford",
    "Carl Rookie,M,ALPHA LINE,80,2026-02-10,https://youtu.be/dQw4w9WgXcQ,Ryan Ford",
    // Later dated send on DELTA LINE must NOT claim 1st Send because Carl Rookie has an undated legacy send
    "Bob Runner,M,DELTA LINE,90,2026-03-01,https://youtu.be/dQw4w9WgXcQ,Ryan Ford",
  ].join("\n");

  it("computes tiebreakers, qualification gate, legacy 1st-send protection, and footwear team exclusion", () => {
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
    const mensList = state.playerList_M_AT.filter(
      (p): p is RankedPlayerEntry => !("isDivider" in p),
    );
    const bob = mensList.find((p) => p.name === "Bob Runner");
    const alice = mensList.find((p) => p.name === "Alice Fast");
    const carl = mensList.find((p) => p.name === "Carl Rookie");

    expect(bob).toBeDefined();
    expect(alice).toBeDefined();
    expect(carl).toBeDefined();

    // Bob has 4 challenges (90, 80, 60, 40) -> Rating 67.50 -> Rank 1
    expect(bob!.currentRank).toBe(1);
    expect(bob!.rating).toBeCloseTo(67.5, 2);
    // Alice has 3 challenges (80, 60, 40) -> Rating 60.00 -> Rank 2
    expect(alice!.currentRank).toBe(2);
    expect(alice!.rating).toBeCloseTo(60, 2);
    // Carl has only 2 challenges -> Unranked
    expect(carl!.currentRank).toBe("UR");

    // First-send protection: Bob sent DELTA LINE on 2026-03-01, but Carl has an undated legacy send on DELTA LINE
    // so Bob should have 0 first sends (Alice has 3 on ALPHA, BETA, GAMMA).
    expect(alice!.firstSends).toBe(3);
    expect(bob!.firstSends).toBe(0);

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
    expect(bob!.cities).toBe(3); // Boulder, Denver, London
    expect(bob!.countries).toBe(2); // USA, UK

    const wofDirectory = calculateWofStats(
      state.data,
      {}, // empty atPerfs simulates lean directory snapshot
      state.lbAT,
      state.atMet,
      state.settersWithImpact,
      state.cMet,
    );
    expect(wofDirectory?.topStats.cities[0]?.name).toBe("Bob Runner");
    expect(wofDirectory?.topStats.cities[0]?.cities).toBe(3);
    expect(wofDirectory?.topStats.countries[0]?.name).toBe("Bob Runner");
    expect(wofDirectory?.topStats.countries[0]?.countries).toBe(2);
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

    const gd = resolveVideoEmbed("https://drive.google.com/file/d/1AbCdEfGhIj/view");
    expect(gd?.provider).toBe("gdrive-file");
    expect(gd?.src).toBe("https://drive.google.com/file/d/1AbCdEfGhIj/preview");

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
    expect(parseCalendarDate("invalid")).toBeNull();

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
});
