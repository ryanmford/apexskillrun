import fsSync from "fs";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { describe, it, expect } from "vitest";
import {
  haversineKm,
  formatDistanceKm,
  normalizeHeading,
  shortestAngleDelta,
  buildChallengesGeoJson,
  buildSelectedFootprintGeoJson,
  buildSessionQueueGeoJson,
  buildUserAccuracyGeoJson,
  computeClusterExtent,
  resolveClusterClickCamera,
  DEFAULT_WORLD_CENTER,
  DEFAULT_WORLD_ZOOM,
  SINGLE_PIN_ZOOM,
  parseObstacleLengthMeters,
  parseObstacleElevationMeters,
  formatObstacleMicroSpecs,
  buildClusterRingIconExpression,
  parseClusterRingSpriteId,
  renderClusterRingSprite,
  computeCircuitTerrainStats,
  classifyCoordsToWorldRegion,
  classifyTimeZoneToWorldRegion,
  classifyLanguagesToWorldRegion,
  resolveRegionalWorldView,
  saveCoarseHomeAnchor,
  loadCoarseHomeAnchor,
  getSoftProximityAnchor,
  COARSE_HOME_ANCHOR_STORAGE_KEY,
} from "../../components/views/map/map-utils";
import { buildStreetViewPanoUrl } from "../geo-utils";
import {
  injectMetaTags,
  injectHomeHeroPreload,
  buildEntityBackdropLookup,
  buildPlayerSocialCard,
  buildChallengeSocialCard,
  buildSetterSocialCard,
  buildTeamSocialCard,
  buildRegionSocialCard,
  computeTieAwareTeamRanks,
  buildWebAppJsonLd,
  buildPersonJsonLd,
  buildChallengeJsonLd,
  buildRobotsTxt,
  buildSitemapXml,
} from "../asr-seo";
import {
  STAT_DEFINITIONS,
  isEmojiOnlyStatLabel,
  resolveStatDefinition,
} from "../stat-definitions";
import {
  OG_IMAGE_CACHE_BUST,
  OG_SAFE_ZONE_MAX_Y,
  OG_WIDTH,
  OG_HEIGHT,
  formatOgStatValue,
  resolveChallengeOgAccent,
  buildOgSvgNode,
  toCodePoint,
  isSafeSvgMarkup,
  fetchTwemojiSvgDataUri,
  resetEmojiCache,
  getOgCardCacheFilename,
  pruneUnusedOgCardCacheFiles,
  renderOgPngBufferWithMeta,
} from "../asr-og";
import { toggleCommaSeparatedToken } from "../submission-utils";
import { buildLiveTickerEntries } from "../../components/common/ASRLiveTicker";
import { resolveInitialEntityTarget } from "../route-preload";
import { isKnownAppRoute, getPageMeta } from "../../meta-injector";
import { hasMapboxAccessToken, getMapboxStaticImageUrl } from "../mapbox";
import { copyTextWithFallback, matchesRegionTarget } from "../asr-utils";
import { detectIOSBrowserState } from "../../hooks/usePWAInstall";
import { filterChallengesByLocationAndSetter } from "../asr-snapshot";
import {
  extractInlineScriptHashes,
  buildCspPolicy,
  injectStaticCspMetaTag,
} from "../server-utils";
import type { SkillData } from "../../types";

const makeSkill = (overrides: Partial<SkillData>): SkillData =>
  ({
    name: "TEST LINE",
    points: 50,
    totalAllTimeRuns: 5,
    parsedCoords: [40.015, -105.2705],
    ...overrides,
  }) as SkillData;

describe("Mapbox GL v3 Spatial Utilities", () => {
  it("calculates haversine distance and formats to 2 decimal places", () => {
    // Boulder to Denver ~39-44 km
    const km = haversineKm(40.015, -105.2705, 39.7392, -104.9903);
    expect(km).toBeGreaterThan(35);
    expect(km).toBeLessThan(45);
    expect(formatDistanceKm(km)).toMatch(/^\d+\.\d{2} KM$/);
    expect(formatDistanceKm(-5)).toBe("0.00 KM");
  });

  it("normalizes headings and calculates shortest angle delta across 0/360", () => {
    expect(normalizeHeading(-30)).toBe(330);
    expect(normalizeHeading(390)).toBe(30);
    expect(shortestAngleDelta(350, 10)).toBe(20);
    expect(shortestAngleDelta(10, 350)).toBe(-20);
  });

  it("stacks exact co-located challenges (~1m), separates 5–10m spots, and emits cluster aggregation properties", () => {
    const s1 = makeSkill({ name: "SPOT A", points: 45, parsedCoords: [40.015, -105.2705] });
    const s2 = makeSkill({ name: "SPOT B", points: 82, parsedCoords: [40.015, -105.2705] });
    // ~7m north of SPOT A/B — previously merged under toFixed(4), now cleanly separated
    const sNear = makeSkill({ name: "SPOT NEAR", points: 25, parsedCoords: [40.01506, -105.2705] });
    const s3 = makeSkill({ name: "SPOT C", points: 30, parsedCoords: [39.7392, -104.9903] });

    const { geojson, stacksByCoordKey } = buildChallengesGeoJson([s1, s2, sNear, s3], {
      clearedSet: new Set(["SPOT A", "SPOT C"]),
      upgradeDeltaMap: new Map([["SPOT B", 2.45]]),
    });

    expect(geojson.features.length).toBe(3);
    expect(stacksByCoordKey.size).toBe(3);
    expect(DEFAULT_WORLD_CENTER).toEqual([-104.9903, 39.7392]);
    expect(DEFAULT_WORLD_ZOOM).toBe(2.2);
    expect(SINGLE_PIN_ZOOM).toBe(17.5);

    const stackedFeature = geojson.features.find((f) => f.properties.stackCount === 2);
    expect(stackedFeature).toBeDefined();
    // SPOT B has positive upgrade delta so it renders on top of the stack
    expect(stackedFeature?.properties.name).toBe("SPOT B");
    expect(stackedFeature?.properties.spotLabel).toBe("SPOT B +1");
    expect(stackedFeature?.properties.minRating).toBe(45);
    expect(stackedFeature?.properties.maxRating).toBe(82);
    expect(stackedFeature?.properties.clearedCount).toBe(1);
    expect(stackedFeature?.properties.cleared).toBe(false);
    expect(stackedFeature?.properties.raisesRating).toBe(true);
    expect(stackedFeature?.properties.ratingDelta).toBe(2.45);

    const nearFeature = geojson.features.find((f) => f.properties.name === "SPOT NEAR");
    expect(nearFeature).toBeDefined();
    expect(nearFeature?.properties.stackCount).toBe(1);
    expect(nearFeature?.properties.spotLabel).toBe("SPOT NEAR · 25");

    const clearedFeature = geojson.features.find((f) => f.properties.name === "SPOT C");
    expect(clearedFeature?.properties.cleared).toBe(true);
    expect(clearedFeature?.properties.clearedCount).toBe(1);
  });

  it("generates a closed geodesic accuracy polygon and handles invalid inputs", () => {
    expect(buildUserAccuracyGeoJson(null, -105, 25).features.length).toBe(0);
    expect(buildUserAccuracyGeoJson(40, -105, 0).features.length).toBe(0);

    const fc = buildUserAccuracyGeoJson(40.015, -105.2705, 50, 32);
    expect(fc.features.length).toBe(1);
    const ring = fc.features[0].geometry.coordinates[0];
    expect(ring.length).toBe(33);
    expect(ring[0][0]).toBeCloseTo(ring[ring.length - 1][0], 5);
    expect(ring[0][1]).toBeCloseTo(ring[ring.length - 1][1], 5);
  });

  it("computes antimeridian-safe cluster extents and decisive cluster camera zoom", () => {
    // Two spots straddling the Pacific antimeridian: 179°E and 179°W (-179)
    const pacificExtent = computeClusterExtent([
      [179, 10],
      [-179, 12],
    ]);
    expect(pacificExtent).not.toBeNull();
    expect(pacificExtent!.spanLng).toBeCloseTo(2, 2);
    expect(Math.abs(pacificExtent!.center[0])).toBeCloseTo(180, 1);

    const coLocatedExtent = computeClusterExtent([
      [-105.2705, 40.015],
      [-105.2705, 40.015],
    ]);
    const cam = resolveClusterClickCamera(6, 7, [-105.2705, 40.015], coLocatedExtent);
    expect(cam.zoom).toBeGreaterThanOrEqual(SINGLE_PIN_ZOOM);
  });

  it("builds ordered Session Queue route LineString and 1..N stop badges on the map", () => {
    const spot1 = makeSkill({ name: "PEARL ST", parsedCoords: [40.0176, -105.2797] });
    const spot2 = makeSkill({ name: "CU CAMPUS", parsedCoords: [40.0076, -105.2659] });
    const spotNoCoords = makeSkill({ name: "UNMAPPED", parsedCoords: undefined });

    const single = buildSessionQueueGeoJson(["PEARL ST"], [spot1, spot2]);
    expect(single.stopsGeoJson.features).toHaveLength(1);
    expect(single.stopsGeoJson.features[0].properties.stopNumber).toBe(1);
    expect(single.lineGeoJson.features).toHaveLength(0);

    const multi = buildSessionQueueGeoJson(
      ["CU CAMPUS", "UNMAPPED", "PEARL ST"],
      [spot1, spot2, spotNoCoords],
    );
    expect(multi.stopsGeoJson.features.map((f) => [f.properties.name, f.properties.label])).toEqual([
      ["CU CAMPUS", "1"],
      ["PEARL ST", "2"],
    ]);
    expect(multi.lineGeoJson.features).toHaveLength(1);
    expect(multi.lineGeoJson.features[0].geometry.coordinates).toEqual([
      [-105.2659, 40.0076],
      [-105.2797, 40.0176],
    ]);
  });

  it("emits 5-tier difficulty counts and +RATING upgrade counts for GPU cluster donut aggregations", () => {
    const spots = [
      makeSkill({ name: "S-ENTRY", points: 12, parsedCoords: [40.01, -105.27] }),
      makeSkill({ name: "S-CORE", points: 28, parsedCoords: [40.01, -105.27] }),
      makeSkill({ name: "S-SOLID", points: 50, parsedCoords: [40.02, -105.28] }),
      makeSkill({ name: "S-HARD", points: 72, parsedCoords: [40.02, -105.28] }),
      makeSkill({ name: "S-APEX", points: 91, parsedCoords: [40.02, -105.28] }),
    ];

    const { geojson } = buildChallengesGeoJson(spots, {
      clearedSet: new Set(["S-ENTRY", "S-SOLID"]),
      upgradeDeltaMap: new Map([
        ["S-HARD", 1.2],
        ["S-APEX", 3.1],
      ]),
    });

    expect(geojson.features).toHaveLength(2);
    const stackA = geojson.features.find((f) => f.properties.stackCount === 2)!;
    const stackB = geojson.features.find((f) => f.properties.stackCount === 3)!;

    expect(stackA.properties.tierEntryCount).toBe(1);
    expect(stackA.properties.tierCoreCount).toBe(1);
    expect(stackA.properties.tierSolidCount).toBe(0);
    expect(stackA.properties.upgradeCount).toBe(0);

    expect(stackB.properties.tierSolidCount).toBe(1);
    expect(stackB.properties.tierHardCount).toBe(1);
    expect(stackB.properties.tierApexCount).toBe(1);
    expect(stackB.properties.upgradeCount).toBe(2);
    expect(stackB.properties.raisesRating).toBe(true);
  });

  it("formats micro-obstacle specs, builds meter-accurate geodesic length footprint rings, and generates 360° Street View URLs", () => {
    expect(parseObstacleLengthMeters("14.2")).toBe(14);
    expect(parseObstacleLengthMeters("")).toBe(0);
    expect(parseObstacleLengthMeters("-3")).toBe(0);

    expect(parseObstacleElevationMeters("-2.6")).toBe(-3);
    expect(parseObstacleElevationMeters("0")).toBe(0);
    expect(parseObstacleElevationMeters("")).toBeNull();

    expect(
      formatObstacleMicroSpecs({
        lengthMeters: 14,
        elevationMeters: -3,
        spotType: "Precision",
        textures: "Concrete, Rail, Brick",
      }),
    ).toEqual(["14M", "-3M", "CONCRETE", "RAIL"]);

    expect(
      formatObstacleMicroSpecs({
        lengthMeters: 6,
        elevationMeters: 2,
        spotType: "Wall Climb",
        textures: "",
      }),
    ).toEqual(["6M", "+2M", "WALL CLIMB"]);

    // Geodesic footprint ring diameter must match lengthMeters (20m challenge -> ~20m full diameter)
    expect(buildSelectedFootprintGeoJson(null).features).toHaveLength(0);
    expect(
      buildSelectedFootprintGeoJson(makeSkill({ length: "" })).features,
    ).toHaveLength(0);

    const twentyMeterSkill = makeSkill({
      name: "RAIL LINE",
      points: 68,
      length: "20",
      elevation: "-2",
      textures: "Rail, Concrete",
      firstRunVideoUrl: "https://youtu.be/5jzrloWmMWg",
      parsedCoords: [40.015, -105.2705],
    });
    const footprint = buildSelectedFootprintGeoJson(twentyMeterSkill, 48);
    expect(footprint.features).toHaveLength(1);
    expect(footprint.features[0].properties.lengthMeters).toBe(20);
    const ring = footprint.features[0].geometry.coordinates[0];
    expect(ring).toHaveLength(49);
    // Opposite antipodal vertices on the ring (idx 0 = North, idx 24 = South) must span ~20m
    const northPt = ring[0]; // [lng, lat]
    const southPt = ring[24];
    const diameterMeters =
      haversineKm(northPt[1], northPt[0], southPt[1], southPt[0]) * 1000;
    expect(diameterMeters).toBeGreaterThan(19.6);
    expect(diameterMeters).toBeLessThan(20.4);

    // East-West span at 40°N must also equal ~20m (validating cos(lat) longitude compensation)
    const eastPt = ring[12];
    const westPt = ring[36];
    const ewDiameterMeters =
      haversineKm(eastPt[1], eastPt[0], westPt[1], westPt[0]) * 1000;
    expect(ewDiameterMeters).toBeGreaterThan(19.6);
    expect(ewDiameterMeters).toBeLessThan(20.4);

    // GeoJSON pin properties carry videoUrl & micro-specs for instant zero-lookup hover cards
    const { geojson } = buildChallengesGeoJson([twentyMeterSkill]);
    expect(geojson.features[0].properties.videoUrl).toBe(
      "https://youtu.be/5jzrloWmMWg",
    );
    expect(geojson.features[0].properties.lengthMeters).toBe(20);
    expect(geojson.features[0].properties.elevationMeters).toBe(-2);
    expect(geojson.features[0].properties.hasElevation).toBe(true);
    expect(geojson.features[0].properties.textures).toBe("Rail, Concrete");

    // 1-tap Curb-Level 360° Street View panorama URL
    expect(buildStreetViewPanoUrl(null)).toBeNull();
    expect(buildStreetViewPanoUrl([NaN, -105])).toBeNull();
    expect(buildStreetViewPanoUrl([40.015, -105.2705])).toBe(
      "https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=40.015000,-105.270500",
    );
  });

  it("synthesizes deterministic @2x RGBA GPU cluster donut sprites for 5-tier mix and pinned progress + upgrade pip", () => {
    const unpinnedExpr = buildClusterRingIconExpression(false, true);
    const pinnedExpr = buildClusterRingIconExpression(true, false);
    expect(unpinnedExpr[0]).toBe("concat");
    expect(pinnedExpr[0]).toBe("concat");

    expect(parseClusterRingSpriteId("invalid-sprite")).toBeNull();
    expect(renderClusterRingSprite("asr-cl-p:d:9:10:1")).toBeNull();

    const parsedTiers = parseClusterRingSpriteId("asr-cl-t:d:1:4:6:4:4:2");
    expect(parsedTiers).toEqual({
      mode: "tiers",
      isDarkSurface: true,
      sizeBucket: 1,
      tierWeights: [4, 6, 4, 4, 2],
    });

    const tierSprite = renderClusterRingSprite("asr-cl-t:d:1:4:6:4:4:2")!;
    expect(tierSprite).not.toBeNull();
    // Bucket 1 logicalSize = 44 -> @2x = 88x88
    expect(tierSprite.width).toBe(88);
    expect(tierSprite.height).toBe(88);
    expect(tierSprite.data.length).toBe(88 * 88 * 4);
    // Center pixel must remain transparent so backing disc + count show cleanly underneath/above
    const centerIdx = (44 * 88 + 44) * 4;
    expect(tierSprite.data[centerIdx + 3]).toBe(0);

    // Pinned mode with 50% emerald completion arc + top-right Electric Blue (#3b82f6) upgrade beacon pip
    const pinnedWithPip = renderClusterRingSprite("asr-cl-p:d:2:10:1")!;
    const pinnedNoPip = renderClusterRingSprite("asr-cl-p:d:2:10:0")!;
    expect(pinnedWithPip.width).toBe(100); // Bucket 2 logicalSize = 50 -> @2x = 100

    // Sample 45° NE beacon pip center (cx=50, cy=50, rMid=36 -> pipOrbit=37 -> ~[76, 24])
    const pipX = Math.round(50 + Math.SQRT1_2 * 37);
    const pipY = Math.round(50 - Math.SQRT1_2 * 37);
    const pipIdx = (pipY * 100 + pipX) * 4;
    expect(pinnedWithPip.data[pipIdx]).toBe(59);
    expect(pinnedWithPip.data[pipIdx + 1]).toBe(130);
    expect(pinnedWithPip.data[pipIdx + 2]).toBe(246);
    expect(pinnedWithPip.data[pipIdx + 3]).toBe(255);
    // Without upgrade flag, that outer 45° NE pip core is not Electric Blue
    expect(pinnedNoPip.data[pipIdx + 2]).not.toBe(246);
  });

  it("samples DEM terrain climb and descent across Session Circuit legs with 1.5m deadband and integer meters", () => {
    expect(computeCircuitTerrainStats([[40.0, -105.0]], () => 1600)).toBeNull();

    // Flat route with +-0.8m DEM sub-meter jitter -> filtered out to 0M climb / 0M descent
    const noisyFlat = computeCircuitTerrainStats(
      [
        [40.0, -105.0],
        [40.01, -105.01],
      ],
      ([lng]) => 1620 + Math.sin(lng * 1000) * 0.6,
      8,
    );
    expect(noisyFlat).not.toBeNull();
    expect(noisyFlat!.gainMeters).toBe(0);
    expect(noisyFlat!.lossMeters).toBe(0);
    expect(noisyFlat!.sampledStops).toBe(2);

    // Stop A (1600m) -> intermediate ridge peak at midpoint (1645m) -> Stop B (1615m)
    // True climb = +45m, true descent = -30m (even though endpoints only differ by +15m)
    const ridgeRoute = computeCircuitTerrainStats(
      [
        [40.0, -105.0],
        [40.01, -105.0],
      ],
      ([, lat]) => {
        const t = (lat - 40.0) / 0.01; // 0..1
        if (t <= 0.5) return 1600 + (t / 0.5) * 45;
        return 1645 - ((t - 0.5) / 0.5) * 30;
      },
      10,
    );
    expect(ridgeRoute).toEqual({
      gainMeters: 45,
      lossMeters: 30,
      minMeters: 1600,
      maxMeters: 1645,
      sampledStops: 2,
    });
  });

  it("wires metric ScaleControl, geodesic obstacle footprint ring, silent DEM circuit climb, and @2x GPU cluster donut rings in ASRMap", () => {
    const asrMapSrc = fsSync.readFileSync(
      path.join(process.cwd(), "src", "components", "ASRMap.tsx"),
      "utf8",
    );
    expect(asrMapSrc).toContain("ScaleControl");
    expect(asrMapSrc).toContain("asr-selected-footprint");
    expect(asrMapSrc).toContain("mapbox://mapbox.mapbox-terrain-dem-v1");
    expect(asrMapSrc).toContain("styleimagemissing");
    expect(asrMapSrc).toContain("asr-cluster-ring");
    expect(asrMapSrc).toContain("queryTerrainElevation");
    expect(asrMapSrc).toContain("resolveVideoThumbnailUrl");
    expect(asrMapSrc).not.toContain("asr-3d-buildings");
    expect(asrMapSrc).not.toContain("fill-extrusion");

    const sessionQueueSrc = fsSync.readFileSync(
      path.join(process.cwd(), "src", "components", "views", "map", "SessionQueuePanel.tsx"),
      "utf8",
    );
    expect(sessionQueueSrc).toContain("circuitElevation");
    expect(sessionQueueSrc).toContain("gainMeters");
    expect(sessionQueueSrc).toContain("lossMeters");
  });
});

describe("SEO Meta-Tag Injection & Schema.org JSON-LD", () => {
  const sampleHtml = `<!doctype html>
<html>
  <head>
    <title>Apex Skill Run</title>
    <link rel="canonical" href="https://apexskillrun.com/">
    <meta name="title" content="Apex Skill Run">
    <meta name="description" content="Default">
    <meta property="og:type" content="website">
    <meta property="og:title" content="Apex Skill Run">
    <meta property="og:description" content="Default">
    <meta property="og:url" content="https://apexskillrun.com/">
    <meta property="og:image" content="https://apexskillrun.com/asr.png">
    <meta name="twitter:url" content="https://apexskillrun.com/">
    <meta name="twitter:title" content="Apex Skill Run">
    <meta name="twitter:description" content="Default">
    <meta name="twitter:image" content="https://apexskillrun.com/asr.png">
  </head>
  <body></body>
</html>`;

  it("safely injects titles containing $&, $1, $$ without regex backreference corruption", () => {
    const out = injectMetaTags(sampleHtml, {
      title: "CASH $& $1 $$ CHALLENGE",
      description: 'Score > 90 & <script>alert("x")</script>',
      canonicalUrl: "https://apexskillrun.com/challenges/cash",
      ogImageUrl: "https://apexskillrun.com/og/challenges-cash.png",
      jsonLd: buildChallengeJsonLd("https://apexskillrun.com", {
        name: "CASH $& CHALLENGE",
        slug: "cash",
        city: "Boulder",
        country: "USA",
        points: 88,
        parsedCoords: [40.015, -105.2705],
        notes: "</script><script>alert(1)</script>",
      }),
    });

    expect(out).toContain("<title>CASH $&amp; $1 $$ CHALLENGE</title>");
    expect(out).toContain('href="https://apexskillrun.com/challenges/cash"');
    expect(out).toContain('content="https://apexskillrun.com/og/challenges-cash.png"');
    // Raw closing </script> must be unicode-escaped inside JSON-LD
    expect(out).not.toContain('</script><script>alert(1)</script>');
    expect(out).toContain("\\u003c/script\\u003e");
  });

  it("builds valid WebApplication, Person, and SportsActivityLocation JSON-LD objects", () => {
    const appLd = buildWebAppJsonLd("https://apexskillrun.com/", {
      totalAthletes: 120,
      totalRuns: 540,
    });
    expect(appLd["@type"]).toBe("WebApplication");
    expect(appLd.url).toBe("https://apexskillrun.com/");

    const personLd = buildPersonJsonLd("https://apexskillrun.com", {
      name: "Ryan Ford",
      slug: "ryan-ford",
      countryName: "USA",
      homeGym: "Apex School of Movement",
      ig: "@ryanmford",
    });
    expect(personLd["@type"]).toBe("Person");
    expect(personLd.sameAs).toEqual(["https://instagram.com/ryanmford"]);

    const challengeLd = buildChallengeJsonLd("https://apexskillrun.com", {
      name: "BOULDER WALL",
      slug: "boulder-wall",
      points: 72,
      parsedCoords: [40.015, -105.2705],
    });
    expect(challengeLd["@type"]).toBe("SportsActivityLocation");
    expect((challengeLd.geo as { latitude?: number } | undefined)?.latitude).toBe(40.015);
  });

  it("injects noindex robots meta tag only when noIndex is true", () => {
    const notFoundHtml = injectMetaTags(sampleHtml, {
      title: "Not Found | Apex Skill Run",
      description: "Unknown profile",
      canonicalUrl: "https://apexskillrun.com/players/missing",
      ogImageUrl: "https://apexskillrun.com/asr.png",
      noIndex: true,
    });
    expect(notFoundHtml).toContain(
      '<meta name="robots" content="noindex, nofollow">',
    );

    const strippedCanonical404 = injectMetaTags(sampleHtml, {
      title: "APEX SKILL RUN — Global Parkour Challenge Leaderboard & Map",
      description: "Fallback 404 shell",
      canonicalUrl: null,
      ogImageUrl: "https://apexskillrun.com/asr.png",
      noIndex: true,
    });
    expect(strippedCanonical404).toContain(
      '<meta name="robots" content="noindex, nofollow">',
    );
    expect(strippedCanonical404).not.toContain('rel="canonical"');
    expect(strippedCanonical404).not.toContain('property="og:url"');
    expect(strippedCanonical404).not.toContain('twitter:url"');

    const indexedHtml = injectMetaTags(sampleHtml, {
      title: "Valid | Apex Skill Run",
      description: "Valid profile",
      canonicalUrl: "https://apexskillrun.com/players/valid",
      ogImageUrl: "https://apexskillrun.com/asr.png",
    });
    expect(indexedHtml).not.toContain('content="noindex, nofollow"');
    expect(indexedHtml).toContain(
      '<meta property="og:image:alt" content="Valid | Apex Skill Run">',
    );
    expect(indexedHtml).toContain(
      '<meta name="twitter:image:alt" content="Valid | Apex Skill Run">',
    );
  });

  it("generates robots.txt, deduplicated escaped sitemap.xml, and Mapbox-attributed OG SVG nodes", () => {
    const robots = buildRobotsTxt("https://apexskillrun.com/");
    expect(robots).toContain("User-agent: *");
    expect(robots).toContain("Disallow: /api/");
    expect(robots).toContain("Sitemap: https://apexskillrun.com/sitemap.xml");

    const sitemap = buildSitemapXml([
      "https://apexskillrun.com/",
      "https://apexskillrun.com/",
      "https://apexskillrun.com/challenges/a&b",
    ]);
    expect(sitemap.match(/<url>/g)?.length).toBe(2);
    expect(sitemap).toContain("<loc>https://apexskillrun.com/challenges/a&amp;b</loc>");

    const nodeWithMap = buildOgSvgNode(
      "BOULDER WALL",
      "LVL 82",
      [{ value: "82", label: "LEVEL" }],
      "data:image/png;base64,AAAA",
    );
    const serialized = JSON.stringify(nodeWithMap);
    expect(serialized).toContain("APEX SKILL RUN");
    expect(serialized).toContain("#3b82f6");
    expect(serialized).toContain("#60a5fa");
    expect(serialized).toContain("Space Grotesk");
    expect(serialized).toContain("JetBrains Mono");
    expect(serialized).toContain("© Mapbox © OpenStreetMap");

    const nodeNoMap = buildOgSvgNode("APEX SKILL RUN", "GLOBAL");
    expect(JSON.stringify(nodeNoMap)).not.toContain("© Mapbox © OpenStreetMap");

    expect(toCodePoint("🇺🇸")).toBe("1f1fa-1f1f8");
  });

  it("validates known app routes and returns notFound=true for unknown routes", async () => {
    expect(isKnownAppRoute("/")).toBe(true);
    expect(isKnownAppRoute("/home")).toBe(true);
    expect(isKnownAppRoute("/challenges")).toBe(true);
    expect(isKnownAppRoute("/challenges/boulder-wall")).toBe(true);
    expect(isKnownAppRoute("/players/ryan-ford")).toBe(true);
    expect(isKnownAppRoute("/hof")).toBe(true);
    expect(isKnownAppRoute("/wof")).toBe(true);
    expect(isKnownAppRoute("/stats")).toBe(true);
    expect(isKnownAppRoute("/map")).toBe(true);
    expect(isKnownAppRoute("/map/boulder-wall")).toBe(true);

    expect(isKnownAppRoute("/admin/annotator")).toBe(false);
    expect(isKnownAppRoute("/courses/foo")).toBe(false);
    expect(isKnownAppRoute("/does-not-exist")).toBe(false);
    expect(isKnownAppRoute("/players/a/b/c")).toBe(false);

    const emptyParams = new URLSearchParams();
    const homeMeta = await getPageMeta("/", emptyParams, false, { nonBlocking: true });
    expect(homeMeta.ogSubline).toBe("LVL 1-100 PARKOUR SKILL CHALLENGES");
    const heroSrc = await fs.readFile(
      path.join(process.cwd(), "src", "components", "views", "home", "HomeHero.tsx"),
      "utf8",
    );
    expect(heroSrc).toContain('<span className="block whitespace-nowrap">LVL 1-100 PARKOUR</span>');
    expect(heroSrc).toContain('<span className="block whitespace-nowrap">SKILL CHALLENGES</span>');
    expect(heroSrc).not.toContain("OUTDOOR");
    expect((await getPageMeta("/stats", emptyParams)).notFound).toBeFalsy();
    expect((await getPageMeta("/map", emptyParams)).notFound).toBeFalsy();
    expect((await getPageMeta("/admin/annotator", emptyParams)).notFound).toBe(true);
    expect((await getPageMeta("/totally-unknown", emptyParams)).notFound).toBe(true);
    expect((await getPageMeta("/players/a/b/c", emptyParams)).notFound).toBe(true);
  });

  it("detects Mapbox access token availability and builds static image URLs", () => {
    expect(typeof hasMapboxAccessToken()).toBe("boolean");
    const url = getMapboxStaticImageUrl(40.015, -105.2705, 13, 1200, 630);
    expect(url).toContain("https://api.mapbox.com/styles/v1/");
    expect(url).toContain("-105.27050,40.01500,13");
  });

  it("validates SVG markup and serves disk-cached Twemoji flags with path confinement", async () => {
    expect(isSafeSvgMarkup('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h1v1H0z"/></svg>')).toBe(true);
    expect(isSafeSvgMarkup('<svg><script>alert(1)</script></svg>')).toBe(false);
    expect(isSafeSvgMarkup('<svg onload="alert(1)"></svg>')).toBe(false);
    expect(isSafeSvgMarkup('<svg><foreignObject><div>hi</div></foreignObject></svg>')).toBe(false);
    expect(isSafeSvgMarkup('<svg><a href="javascript:alert(1)"></a></svg>')).toBe(false);
    expect(isSafeSvgMarkup("<html><body>not svg</body></html>")).toBe(false);

    resetEmojiCache();
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "asr-og-flags-test-"));
    try {
      const validSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><rect width="36" height="36" fill="#a855f7"/></svg>';
      await fs.writeFile(path.join(tmpDir, "1f1fa-1f1f8.svg"), validSvg, "utf8");

      const diskHit = await fetchTwemojiSvgDataUri("1f1fa-1f1f8", { cacheDir: tmpDir });
      expect(diskHit.source).toBe("disk");
      expect(diskHit.dataUri).toMatch(/^data:image\/svg\+xml;base64,/);

      const memHit = await fetchTwemojiSvgDataUri("1f1fa-1f1f8", { cacheDir: tmpDir });
      expect(memHit.source).toBe("memory");
      expect(memHit.dataUri).toBe(diskHit.dataUri);

      // Path traversal / invalid codepoint must be rejected immediately
      const traversal = await fetchTwemojiSvgDataUri("../etc/passwd", { cacheDir: tmpDir });
      expect(traversal.source).toBe("none");
      expect(traversal.dataUri).toBe("");
    } finally {
      resetEmojiCache();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("folds diacritics in region matching and map city/country filters", () => {
    const evrySkill = makeSkill({
      name: "ÉVRY 1",
      city: "Évry",
      country: "France",
      flag: "🇫🇷",
    });
    const munichSkill = makeSkill({
      name: "MÜNCHEN GAP",
      city: "München",
      country: "Germany",
      flag: "🇩🇪",
    });

    expect(
      matchesRegionTarget(
        { name: "EVRY, FRANCE" },
        evrySkill as unknown as Record<string, unknown>,
      ),
    ).toBe(true);
    expect(
      matchesRegionTarget(
        { name: "MUNCHEN, GERMANY" },
        munichSkill as unknown as Record<string, unknown>,
      ),
    ).toBe(true);

    const byCity = filterChallengesByLocationAndSetter([evrySkill, munichSkill], {
      city: "evry",
    });
    expect(byCity.map((s) => s.name)).toEqual(["ÉVRY 1"]);

    const byAccentedCity = filterChallengesByLocationAndSetter([evrySkill, munichSkill], {
      city: "München",
    });
    expect(byAccentedCity.map((s) => s.name)).toEqual(["MÜNCHEN GAP"]);
  });

  it("handles malformed percent-encoding and legacy OPEN query params cleanly in getPageMeta", async () => {
    const emptyParams = new URLSearchParams();
    const malformed = await getPageMeta("/challenges/%E0%A4%A", emptyParams);
    expect(malformed.notFound).toBe(true);

    const legacyOpenParams = new URLSearchParams("eventType=open&mode=open");
    const homeMeta = await getPageMeta("/rankings", legacyOpenParams);
    expect(homeMeta.notFound).toBeFalsy();
    expect(homeMeta.description).not.toContain("OPEN STATS");
  });

  it("keeps prerender.ts and server.ts sitemap aligned on canonical hyphenated createSlug() routes", async () => {
    const [prerenderSrc, serverSrc] = await Promise.all([
      fs.readFile(path.join(process.cwd(), "scripts", "prerender.ts"), "utf8"),
      fs.readFile(path.join(process.cwd(), "server.ts"), "utf8"),
    ]);

    // Must use createSlug (hyphenated) matching navigateToEntity(), never bare normalizeName() for entity routes
    expect(prerenderSrc).toContain("createSlug(player.name)");
    expect(prerenderSrc).toContain("createSlug(skill.name");
    expect(prerenderSrc).toContain("createSlug(setter.name)");
    expect(prerenderSrc).toContain("createSlug(entity.name");
    expect(prerenderSrc).toContain("createSlug(upper)");
    expect(prerenderSrc).toContain("buildEntityAliasPaths");
    // 404.html must keep noIndex: true while avoiding "Page Not Found" OG title leakage for newly added players
    expect(prerenderSrc).toContain("noIndex: true");
    expect(prerenderSrc).not.toContain("Page Not Found — APEX SKILL RUN");

    expect(serverSrc).toContain("createSlug(player.name)");
    expect(serverSrc).toContain("createSlug(skill?.name");
    expect(serverSrc).toContain("createSlug(setter.name)");
    expect(serverSrc).toContain("createSlug(entity?.name");

    // /hof & /wof must be aliased under /rankings (not indexed as standalone sitemap routes)
    expect(prerenderSrc).not.toContain('routePath: "/hof"');
    expect(prerenderSrc).toContain('"/hof",');
    expect(prerenderSrc).toContain('"/wof",');
    expect(prerenderSrc).toContain("canonicalUrl: null");
    expect(serverSrc).not.toContain('`${baseUrl}/hof`');
    expect(serverSrc).toContain('`${baseUrl}/submit`');
    expect(serverSrc).toContain("`${baseUrl}/regions/${encodeURIComponent(regionSlug)}`");
    expect(serverSrc).toContain("res.redirect(301");
  });

  it("resolves cold-boot entity detail targets and content-hashed OG card cache filenames", async () => {
    expect(resolveInitialEntityTarget("/players/ryan-ford", "/")).toEqual({
      kind: "player",
      slug: "ryan-ford",
    });
    expect(resolveInitialEntityTarget("/setters/john-doe/", "/")).toEqual({
      kind: "player",
      slug: "john-doe",
    });
    expect(resolveInitialEntityTarget("/challenges/boulder-wall", "/")).toEqual({
      kind: "challenge",
      slug: "boulder-wall",
    });
    expect(resolveInitialEntityTarget("/map/ÉVRY%201", "/")).toEqual({
      kind: "challenge",
      slug: "ÉVRY 1",
    });
    expect(resolveInitialEntityTarget("/rankings", "/")).toBeNull();
    expect(resolveInitialEntityTarget("/regions/usa", "/")).toBeNull();
    expect(resolveInitialEntityTarget("/submit", "/")).toBeNull();

    const stats14 = [
      { value: "LVL 82", label: "LEVEL" },
      { value: "14", label: "SENDS" },
    ];
    const stats15 = [
      { value: "LVL 82", label: "LEVEL" },
      { value: "15", label: "SENDS" },
    ];
    const fileA = getOgCardCacheFilename(
      "BOULDER WALL",
      "Boulder, USA · APEX",
      stats14,
      "none",
    );
    const fileA2 = getOgCardCacheFilename(
      "BOULDER WALL",
      "Boulder, USA · APEX",
      stats14,
      "none",
    );
    const fileB = getOgCardCacheFilename(
      "BOULDER WALL",
      "Boulder, USA · APEX",
      stats15,
      "none",
    );
    expect(fileA).toMatch(/^og-[0-9a-f]{24}\.png$/);
    expect(fileA).toBe(fileA2);
    expect(fileB).not.toBe(fileA);

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "asr-og-cards-test-"));
    try {
      // Real Satori + Resvg render with bundled Space Grotesk + JetBrains Mono + Inter fonts
      const firstRender = await renderOgPngBufferWithMeta({
        title: "BOULDER WALL",
        desc: "Boulder, USA · APEX",
        stats: stats14,
        skipMapbox: true,
        cardCacheDir: tmpDir,
      });
      // PNG 8-byte magic header: 89 50 4E 47 0D 0A 1A 0A
      expect(firstRender.png.subarray(0, 8)).toEqual(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );
      expect(firstRender.cardMeta.source).toBe("rendered");

      // Second call with identical inputs must hit the disk cache without re-rendering
      const secondRender = await renderOgPngBufferWithMeta({
        title: "BOULDER WALL",
        desc: "Boulder, USA · APEX",
        stats: stats14,
        skipMapbox: true,
        cardCacheDir: tmpDir,
      });
      expect(secondRender.cardMeta.source).toBe("disk");
      expect(secondRender.png.equals(firstRender.png)).toBe(true);

      await fs.writeFile(path.join(tmpDir, fileB), Buffer.from([4, 5, 6]));
      const pruned = await pruneUnusedOgCardCacheFiles(
        tmpDir,
        new Set([firstRender.cardMeta.cacheFilename]),
      );
      expect(pruned).toBe(1);
      const remaining = await fs.readdir(tmpDir);
      expect(remaining).toEqual([firstRender.cardMeta.cacheFilename]);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("computes SHA-256 inline script hashes for both SSR CSP headers and static meta CSP without frame-ancestors", () => {
    const html = `<!doctype html><html><head><title>ASR</title><script>window.__BOOT = 1;</script><script type="application/ld+json">{"@type":"WebApplication"}</script></head><body></body></html>`;
    const hashes = extractInlineScriptHashes(html);
    expect(hashes).toHaveLength(1);
    expect(hashes[0]).toMatch(/^'sha256-[A-Za-z0-9+/=]+'$/);

    const headerPolicy = buildCspPolicy({
      scriptHashes: hashes,
      includeFrameAncestors: true,
    });
    expect(headerPolicy).toContain("frame-ancestors 'self'");
    expect(headerPolicy).toContain("font-src 'self' data:");
    expect(headerPolicy).not.toContain("fonts.googleapis.com");
    expect(headerPolicy).not.toContain("fonts.gstatic.com");
    expect(headerPolicy).not.toContain("https://www.instagram.com");
    expect(headerPolicy).toContain("https://www.tiktok.com");
    expect(headerPolicy).toContain("https://www.loom.com");
    expect(headerPolicy).toContain("https://streamable.com");

    const withMeta = injectStaticCspMetaTag(html);
    expect(withMeta).toContain('http-equiv="Content-Security-Policy"');
    expect(withMeta).toContain(hashes[0].slice(1, -1));
    expect(withMeta).not.toContain("frame-ancestors");
    expect(withMeta.indexOf('http-equiv="Content-Security-Policy"')).toBeLessThan(
      withMeta.indexOf("<title>"),
    );

    const htmlWithCharsetAndPreload = `<!doctype html><html><head><meta charset="UTF-8"><link rel="preload" href="/fonts/inter.woff2" as="font"><title>ASR</title></head><body></body></html>`;
    const withEarlyCsp = injectStaticCspMetaTag(htmlWithCharsetAndPreload);
    const charsetIdx = withEarlyCsp.indexOf('<meta charset="UTF-8">');
    const cspIdx = withEarlyCsp.indexOf('http-equiv="Content-Security-Policy"');
    const preloadIdx = withEarlyCsp.indexOf('<link rel="preload"');
    expect(cspIdx).toBeGreaterThan(charsetIdx);
    expect(cspIdx).toBeLessThan(preloadIdx);
  });

  it("allowlists configured VITE_API_ORIGIN and Apps Script webhook redirect origins in static CSP connect-src", () => {
    const html = `<!doctype html><html><head><title>ASR</title></head><body></body></html>`;
    const withStaticSubmitCsp = injectStaticCspMetaTag(
      html,
      "https://media.apexskillrun.com/clips/",
      {
        apiOrigin: "https://apexskillrun.onrender.com/api/submit",
        appsScriptWebhookUrl:
          "https://script.google.com/macros/s/AKfycbxExample/exec",
      },
    );

    expect(withStaticSubmitCsp).toContain("https://apexskillrun.onrender.com");
    expect(withStaticSubmitCsp).not.toContain("https://apexskillrun.onrender.com/api");
    expect(withStaticSubmitCsp).toContain("https://script.google.com");
    expect(withStaticSubmitCsp).toContain("https://script.googleusercontent.com");
    expect(withStaticSubmitCsp).toContain("https://media.apexskillrun.com");

    // Reject insecure non-localhost HTTP API origins
    const insecurePolicy = buildCspPolicy({
      scriptHashes: [],
      apiOrigin: "http://evil.example.com",
      appsScriptWebhookUrl: "https://evil.example.com/exec",
    });
    expect(insecurePolicy).not.toContain("evil.example.com");
    expect(insecurePolicy).not.toContain("script.google.com");
  });

  it("recognizes /submit across SSR meta, prerender jobs, PWA manifest shortcuts, and pre-paint UTM storage", async () => {
    expect(isKnownAppRoute("/submit")).toBe(true);
    const submitMeta = await getPageMeta("/submit", new URLSearchParams());
    expect(submitMeta.notFound).toBeFalsy();
    expect(submitMeta.title).toBe("SUBMIT A SEND — APEX SKILL RUN");

    const [prerenderSrc, manifestRaw, indexHtml] = await Promise.all([
      fs.readFile(path.join(process.cwd(), "scripts", "prerender.ts"), "utf8"),
      fs.readFile(path.join(process.cwd(), "public", "manifest.json"), "utf8"),
      fs.readFile(path.join(process.cwd(), "index.html"), "utf8"),
    ]);

    expect(prerenderSrc).toContain('routePath: "/submit"');
    const manifest = JSON.parse(manifestRaw) as {
      shortcuts?: Array<{ name: string; short_name: string; url: string }>;
    };
    const statsShortcut = manifest.shortcuts?.find((s) => s.url === "/rankings");
    expect(statsShortcut?.name).toBe("Global Stats");
    expect(statsShortcut?.short_name).toBe("Stats");

    // Pre-paint UTM script in index.html must write to the exact storage key read by captureSessionUtms / appendStoredUtms
    expect(indexHtml).toContain('"asr_session_utms_v1"');
    expect(indexHtml).toContain("#3b82f6");
    expect(extractInlineScriptHashes(indexHtml).length).toBeGreaterThanOrEqual(2);

    // Static directory index alias prerendering (/players, /setters, /teams, /gyms, /regions)
    for (const alias of ["/players", "/setters", "/teams", "/gyms", "/regions"]) {
      expect(prerenderSrc).toContain(`"${alias}"`);
    }

    // Single-lockfile repository hygiene (package-lock.json tracked; bun.lock/bun.lockb absent & gitignored)
    await expect(
      fs.access(path.join(process.cwd(), "package-lock.json")),
    ).resolves.toBeUndefined();
    expect(fsSync.existsSync(path.join(process.cwd(), "bun.lock"))).toBe(false);
    expect(fsSync.existsSync(path.join(process.cwd(), "bun.lockb"))).toBe(false);
    const gitignoreSrc = await fs.readFile(
      path.join(process.cwd(), ".gitignore"),
      "utf-8",
    );
    expect(gitignoreSrc).toContain("bun.lock");

    // Calibrated Flame Orange (#f4792f) across Speed Run cross-app references (zero legacy #fe732c)
    const [headerSrc, primitivesSrc, playerDetailsSrc] = await Promise.all([
      fs.readFile(path.join(process.cwd(), "src", "components", "common", "ASRHeader.tsx"), "utf8"),
      fs.readFile(path.join(process.cwd(), "src", "components", "common", "ASRPrimitives.tsx"), "utf8"),
      fs.readFile(path.join(process.cwd(), "src", "components", "inspector", "PlayerDetails.tsx"), "utf8"),
    ]);
    expect(headerSrc).toContain("#f4792f");
    expect(headerSrc).not.toContain("#fe732c");
    expect(primitivesSrc).toContain("#f4792f");
    expect(primitivesSrc).not.toContain("#fe732c");
    expect(playerDetailsSrc).toContain("#f4792f");
    expect(playerDetailsSrc).not.toContain("#fe732c");
  });

  it("enforces cross-platform OG safe zone (y <= 474px), pure-entity ogTitle, 1ST SENDS swap, 5-tier accents, and Mapbox backdrop parity", async () => {
    expect(OG_SAFE_ZONE_MAX_Y).toBeLessThanOrEqual(480);
    expect(OG_IMAGE_CACHE_BUST).toBe("v5");

    // 1. Pure entity name on og:title / twitter:title while keeping branded <title>
    const separatedHtml = injectMetaTags(sampleHtml, {
      title: "🇺🇸 JOEY JEPSEN — APEX SKILL RUN",
      ogTitle: "🇺🇸 JOEY JEPSEN",
      description: "Rating: 86.00 · Rank: #1 · Challenges: 32 · Sends: 32 · 1st Sends: 14",
      canonicalUrl: "https://apexskillrun.com/players/joey-jepsen",
      ogImageUrl: `https://apexskillrun.com/og/players-joey-jepsen.png?v=${OG_IMAGE_CACHE_BUST}`,
      ogType: "profile",
    });
    expect(separatedHtml).toContain("<title>🇺🇸 JOEY JEPSEN — APEX SKILL RUN</title>");
    expect(separatedHtml).toContain('<meta property="og:title" content="🇺🇸 JOEY JEPSEN">');
    expect(separatedHtml).toContain('<meta name="twitter:title" content="🇺🇸 JOEY JEPSEN">');
    expect(separatedHtml).toContain('<meta property="og:image:alt" content="🇺🇸 JOEY JEPSEN — Apex Skill Run">');
    expect(separatedHtml).toContain("?v=v5");

    // 2. Player card swaps CHALLENGES -> 1ST SENDS when firstSends > 0 and moves CHALLENGES into ogSubline
    const withFirstSends = buildPlayerSocialCard({
      player: {
        pKey: "joeyjepsen",
        name: "Joey Jepsen",
        gender: "M",
        rating: 86,
        sends: 32,
        challenges: 32,
        firstSends: 14,
        flag: "🇺🇸",
        homeGym: "Apex Denver",
      },
      lbEntry: {
        rank: 1,
        rating: 86,
        challenges: 32,
        sends: 32,
        firstSends: 14,
      },
      setsCount: 9,
    });
    expect(withFirstSends.title).toBe("🇺🇸 JOEY JEPSEN — APEX SKILL RUN");
    expect(withFirstSends.ogTitle).toBe("🇺🇸 JOEY JEPSEN");
    expect(withFirstSends.ogHeadline).toBe("🇺🇸 JOEY JEPSEN");
    expect(withFirstSends.ogEyebrow).toBe("PLAYER · MEN");
    expect(withFirstSends.ogStats).toEqual([
      { value: "86.00", label: "RATING" },
      { value: "#1", label: "RANK" },
      { value: "14", label: "1ST SENDS" },
      { value: "32", label: "SENDS" },
    ]);
    expect(withFirstSends.ogSubline).toBe("32 CHALLENGES · APEX DENVER · 9 SETS");

    // When firstSends === 0, keep CHALLENGES in the 3rd stat slot without duplicating it in ogSubline
    const withoutFirstSends = buildPlayerSocialCard({
      player: {
        pKey: "marquisjohnson",
        name: "Marquis Johnson",
        gender: "M",
        rating: 82,
        sends: 12,
        challenges: 12,
        firstSends: 0,
        flag: "🇺🇸",
        homeGym: "Apex Denver",
      },
      lbEntry: {
        rank: 2,
        rating: 82,
        challenges: 12,
        sends: 12,
        firstSends: 0,
      },
    });
    expect(withoutFirstSends.ogTitle).toBe("🇺🇸 MARQUIS JOHNSON");
    expect(withoutFirstSends.ogStats).toEqual([
      { value: "82.00", label: "RATING" },
      { value: "#2", label: "RANK" },
      { value: "12", label: "CHALLENGES" },
      { value: "12", label: "SENDS" },
    ]);
    expect(withoutFirstSends.ogSubline).toBe("APEX DENVER");
    expect(withoutFirstSends.ogSubline).not.toContain("CHALLENGES");

    // Unranked (< 10 challenges) stays "UR" without "#"
    const unrankedCard = buildPlayerSocialCard({
      player: {
        pKey: "rookie",
        name: "Rookie Runner",
        gender: "F",
        rating: 45,
        sends: 4,
        challenges: 4,
        firstSends: 0,
      },
      lbEntry: { rank: "UR", rating: 45, challenges: 4, sends: 4 },
    });
    expect(unrankedCard.ogEyebrow).toBe("PLAYER · WOMEN");
    expect(unrankedCard.ogStats.find((s) => s.label === "RANK")?.value).toBe("UR");

    // 3. Challenge 5-tier canonical accents + pure ogTitle + integer meters
    expect(resolveChallengeOgAccent(85).tierName).toBe("APEX");
    expect(resolveChallengeOgAccent(85).accentHex).toBe("#a855f7");
    expect(resolveChallengeOgAccent(68).tierName).toBe("HARD");
    expect(resolveChallengeOgAccent(48).tierName).toBe("SOLID");
    expect(resolveChallengeOgAccent(28).tierName).toBe("CORE");
    expect(resolveChallengeOgAccent(12).tierName).toBe("ENTRY");
    expect(resolveChallengeOgAccent(0).tierName).toBe("UNRATED");

    const challengeCard = buildChallengeSocialCard({
      name: "RED ROCKS TECH",
      points: 74,
      totalAllTimeRuns: 9,
      city: "Morrison",
      stateProv: "CO",
      country: "USA",
      flag: "🇺🇸",
      length: "24",
      elevation: "4",
      leadSetters: "Ryan Ford",
    });
    expect(challengeCard.ogTitle).toBe("🇺🇸 RED ROCKS TECH");
    expect(challengeCard.ogEyebrow).toBe("CHALLENGE · HARD");
    expect(challengeCard.ogAccentHex).toBe("#f43f5e");
    expect(challengeCard.ogStats).toEqual([
      { value: "74", label: "LEVEL" },
      { value: "9", label: "SENDS" },
      { value: "24M", label: "LENGTH" },
      { value: "+4M", label: "ELEVATION" },
    ]);

    // 4. Setter, Team tie-ranks, Region, and O(N) zero-cost Mapbox backdrop lookup
    const setterCard = buildSetterSocialCard({
      setter: {
        name: "Ryan Ford",
        leads: 18,
        assists: 4,
        sets: 22,
        impact: 145,
        contributionScore: 4.9,
        flag: "🇺🇸",
        homeGym: "Apex Denver",
      },
    });
    expect(setterCard.ogTitle).toBe("🇺🇸 RYAN FORD");
    expect(setterCard.ogEyebrow).toBe("SETTER · LVL 2");
    expect(setterCard.ogStats).toContainEqual({ value: "4.90", label: "COINS" });

    const teamA = {
      name: "Apex Denver",
      flag: "🇺🇸",
      pts: 420.5,
      players: [{ pKey: "joeyjepsen", name: "Joey Jepsen", gender: "M" as const, rating: 86, sends: 32 }],
      playersCount: 12,
      bestPlayers: [],
      runsCount: 98,
    };
    const teamB = { ...teamA, name: "Apex Boulder", pts: 420.5 };
    const teamC = { ...teamA, name: "PKGen", pts: 310.0 };
    expect(computeTieAwareTeamRanks([teamA, teamB, teamC])).toEqual([1, 1, 3]);

    const teamCard = buildTeamSocialCard({
      entity: teamC,
      rank: 3,
      category: "gyms",
    });
    expect(teamCard.ogTitle).toBe("🇺🇸 PKGEN");
    expect(teamCard.ogStats[1]).toEqual({ value: "#3", label: "RANK" });

    const regionCard = buildRegionSocialCard({
      regionUpper: "UNITED STATES",
      flag: "🇺🇸",
      challengesCount: 140,
      sendsCount: 890,
    });
    expect(regionCard.ogTitle).toBe("🇺🇸 UNITED STATES");

    const lookup = buildEntityBackdropLookup({
      masterSkillList: [
        makeSkill({
          name: "EASY LINE",
          points: 25,
          totalAllTimeRuns: 40,
          country: "USA",
          leadSetters: "Ryan Ford",
          parsedCoords: [39.7392, -104.9903],
        }),
        makeSkill({
          name: "APEX LINE",
          points: 88,
          totalAllTimeRuns: 6,
          country: "USA",
          leadSetters: "Joey Jepsen",
          parsedCoords: [40.015, -105.2705],
        }),
      ],
      lbAT: {
        M: {
          "EASY LINE": { joeyjepsen: { pKey: "joeyjepsen" } },
          "APEX LINE": { joeyjepsen: { pKey: "joeyjepsen" } },
        },
        F: {},
      },
    } as unknown as Parameters<typeof buildEntityBackdropLookup>[0]);

    // Player & Gym pick highest-LVL sent challenge ([40.015, -105.2705]); Setter & Country pick most-sent ([39.7392, -104.9903])
    expect(lookup.getPlayerCoords("joeyjepsen")).toEqual([40.015, -105.2705]);
    expect(lookup.getTeamCoords(teamA)).toEqual([40.015, -105.2705]);
    expect(lookup.getSetterCoords("Ryan Ford")).toEqual([39.7392, -104.9903]);
    expect(lookup.getCountryCoords("USA")).toEqual([39.7392, -104.9903]);

    // 5. Real Satori render of safe-zone 1x4 horizontal card + prerender/server alignment assertions
    const safeNode = buildOgSvgNode(
      withFirstSends.ogHeadline,
      withFirstSends.ogSubline,
      withFirstSends.ogStats,
      null,
      { eyebrow: withFirstSends.ogEyebrow },
    );
    const safeSerialized = JSON.stringify(safeNode);
    expect(safeSerialized).toContain(`"height":${OG_SAFE_ZONE_MAX_Y}`);
    expect(safeSerialized).toContain("PLAYER · MEN");
    expect(safeSerialized).toContain("1ST SENDS");

    const renderedPlayerPng = await renderOgPngBufferWithMeta({
      title: withFirstSends.ogHeadline,
      desc: withFirstSends.ogSubline,
      stats: withFirstSends.ogStats,
      eyebrow: withFirstSends.ogEyebrow,
      skipMapbox: true,
    });
    expect(renderedPlayerPng.png.subarray(0, 8)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );

    const [prerenderSrc, serverSrc] = await Promise.all([
      fs.readFile(path.join(process.cwd(), "scripts", "prerender.ts"), "utf8"),
      fs.readFile(path.join(process.cwd(), "server.ts"), "utf8"),
    ]);
    expect(prerenderSrc).toContain('ogFileName: "submit.png"');
    expect(prerenderSrc).toContain("backdropLookup.getPlayerCoords");
    expect(prerenderSrc).toContain("backdropLookup.getSetterCoords");
    expect(prerenderSrc).toContain("backdropLookup.getTeamCoords");
    expect(prerenderSrc).toContain("backdropLookup.getCountryCoords");
    expect(prerenderSrc).toContain("OG_IMAGE_CACHE_BUST");
    expect(serverSrc).toContain("OG_IMAGE_CACHE_BUST");
  });

  it("injects data-asr-hero-preload before the inline hero rotation script on Home HTML only ([SKILL-063])", async () => {
    const indexHtml = await fs.readFile(
      path.join(process.cwd(), "index.html"),
      "utf8",
    );
    expect(indexHtml).not.toContain('data-asr-hero-preload="1"');

    const withPreload = injectHomeHeroPreload(indexHtml);
    const preloadIdx = withPreload.indexOf('data-asr-hero-preload="1"');
    const rotationScriptIdx = withPreload.indexOf(
      "asr_skill_hero_video_index",
    );
    expect(preloadIdx).toBeGreaterThan(-1);
    expect(rotationScriptIdx).toBeGreaterThan(-1);
    expect(preloadIdx).toBeLessThan(rotationScriptIdx);
    // Idempotent when called twice
    expect(injectHomeHeroPreload(withPreload)).toBe(withPreload);
  });

  it("wires canonical Skill Run STAT_DEFINITIONS, StatHintPopout, pure 🪙 labels, mobile search X, and locked canonical /api/og.png ([SKILL-063])", async () => {
    expect(isEmojiOnlyStatLabel("🪙")).toBe(true);
    expect(isEmojiOnlyStatLabel("RATING")).toBe(false);

    expect(resolveStatDefinition("RATING")?.title).toBe("Top-10 Rating");
    expect(resolveStatDefinition("RATING")?.description).toContain("Top 10");
    expect(resolveStatDefinition("1st Sends")?.title).toBe("First Sends (1st)");
    expect(resolveStatDefinition("🪙")?.title).toBe(
      STAT_DEFINITIONS.coins.title,
    );
    expect(resolveStatDefinition("LEVEL", "setter")?.title).toBe(
      "Setter Certification Level",
    );
    expect(resolveStatDefinition("LEVEL", "challenge")?.title).toBe(
      "Challenge Level (LVL 1–100)",
    );
    expect(resolveStatDefinition("POINTS", "team")?.title).toBe(
      "Top-5 Squad Points",
    );

    const [
      primitivesSrc,
      vaultSrc,
      playerDetailsSrc,
      compareSrc,
      searchSrc,
      serverSrc,
      prerenderSrc,
    ] = await Promise.all([
      fs.readFile(
        path.join(
          process.cwd(),
          "src",
          "components",
          "common",
          "ASRPrimitives.tsx",
        ),
        "utf8",
      ),
      fs.readFile(
        path.join(
          process.cwd(),
          "src",
          "components",
          "inspector",
          "VaultComponents.tsx",
        ),
        "utf8",
      ),
      fs.readFile(
        path.join(
          process.cwd(),
          "src",
          "components",
          "inspector",
          "PlayerDetails.tsx",
        ),
        "utf8",
      ),
      fs.readFile(
        path.join(
          process.cwd(),
          "src",
          "components",
          "inspector",
          "ASRCompareDrawer.tsx",
        ),
        "utf8",
      ),
      fs.readFile(
        path.join(
          process.cwd(),
          "src",
          "components",
          "common",
          "ASRGlobalSearch.tsx",
        ),
        "utf8",
      ),
      fs.readFile(path.join(process.cwd(), "server.ts"), "utf8"),
      fs.readFile(
        path.join(process.cwd(), "scripts", "prerender.ts"),
        "utf8",
      ),
    ]);

    expect(primitivesSrc).toContain("export const StatHintPopout");
    expect(primitivesSrc).toContain("text-blue-400");
    expect(primitivesSrc).not.toContain("text-orange-500");
    expect(vaultSrc).toContain("<StatHintPopout");
    expect(compareSrc).toContain("<StatHintPopout");
    expect(playerDetailsSrc).not.toContain('"🪙 Score"');
    expect(playerDetailsSrc).toContain('label: "🪙"');

    // Global Search mobile/touch X button + Recent challenge MapPin & formatLocation
    expect(searchSrc).toContain("sm:[@media(pointer:fine)]:hidden");
    expect(searchSrc).toContain("hidden sm:[@media(pointer:fine)]:inline-flex");
    expect(searchSrc).toContain("formatLocation(recentChallenge)");

    // Server /api/og.png locked to canonical routes & prerender sw.js MD5 revision sync
    expect(serverSrc).toContain("resolveTrustedRequestOrigin");
    expect(serverSrc).not.toContain("req.query.title");
    expect(prerenderSrc).toContain("freshRevision");
  });

  it("verifies cold-viewer empty-city map bridge, collapsible Home pin prompt, Skool iOS WebView detection, sync-first clipboard, and neutral 404 OG fallback ([SKILL-064])", async () => {
    // 1. iOS Safari vs Skool/Embedded WKWebView vs Chrome iOS vs Standalone PWA detection
    expect(
      detectIOSBrowserState(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
        false,
      ),
    ).toEqual({ isIOS: true, isIOSNonSafari: false });

    expect(
      detectIOSBrowserState(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
        false,
      ),
    ).toEqual({ isIOS: true, isIOSNonSafari: true });

    expect(
      detectIOSBrowserState(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Skool/2.14",
        false,
      ),
    ).toEqual({ isIOS: true, isIOSNonSafari: true });

    expect(
      detectIOSBrowserState(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
        false,
      ),
    ).toEqual({ isIOS: true, isIOSNonSafari: true });

    expect(
      detectIOSBrowserState(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
        true,
      ),
    ).toEqual({ isIOS: true, isIOSNonSafari: false });

    expect(
      detectIOSBrowserState(
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
        false,
      ),
    ).toEqual({ isIOS: false, isIOSNonSafari: false });

    // 2. Empty copyTextWithFallback returns false safely in Node without DOM
    expect(await copyTextWithFallback("", { syncFirst: true })).toBe(false);

    // 3. Cold-viewer component & SSR 404 OG contracts
    const [
      mapSkillsSrc,
      pinPromptSrc,
      onboardingSrc,
      pwaBtnSrc,
      navDockSrc,
      submitModalSrc,
      serverSrc,
      ogRoutesSrc,
    ] = await Promise.all([
      fs.readFile(
        path.join(process.cwd(), "src", "components", "views", "MapSkillsView.tsx"),
        "utf8",
      ),
      fs.readFile(
        path.join(
          process.cwd(),
          "src",
          "components",
          "views",
          "home",
          "HomePinPromptCard.tsx",
        ),
        "utf8",
      ),
      fs.readFile(
        path.join(process.cwd(), "src", "components", "common", "ASROnboarding.tsx"),
        "utf8",
      ),
      fs.readFile(
        path.join(process.cwd(), "src", "components", "common", "PWAInstallButton.tsx"),
        "utf8",
      ),
      fs.readFile(
        path.join(process.cwd(), "src", "components", "common", "ASRNavDock.tsx"),
        "utf8",
      ),
      fs.readFile(
        path.join(process.cwd(), "src", "components", "common", "ASRSubmitModal.tsx"),
        "utf8",
      ),
      fs.readFile(path.join(process.cwd(), "server.ts"), "utf8"),
      fs.readFile(path.join(process.cwd(), "server", "routes", "og-routes.ts"), "utf8"),
    ]);

    expect(mapSkillsSrc).toContain("SET 1ST IN ${prefillCity}");
    expect(mapSkillsSrc).toContain("SET A CHALLENGE HERE");
    expect(pinPromptSrc).toContain("HOME_COLLAPSE_PIN_PROMPT_KEY");
    expect(pinPromptSrc).toContain("Minimize pin player card");

    // Onboarding deduplicates Apex Skool link to 1 anchor, explains Top 10 Rating, and offers EXPLORE MAP + SUBMIT
    expect(onboardingSrc.match(/link_type:\s*"onboarding_skool"/g)?.length).toBe(1);
    expect(onboardingSrc).toContain("Top 10 hardest sends");
    expect(onboardingSrc).toContain("EXPLORE MAP");

    expect(pwaBtnSrc).toContain("Open in Safari first");
    expect(navDockSrc).toContain('item.id === "submit"');
    expect(navDockSrc).toContain("bg-blue-600 text-white");
    expect(submitModalSrc).toContain('syncFirst: action === "open"');

    // SSR 404 routes fall back to neutral APEX SKILL RUN OG metadata & 300s cache TTL
    const combinedOgServerSrc = `${serverSrc}\n${ogRoutesSrc}`;
    expect(combinedOgServerSrc).toContain("isNotFoundFallback");
    expect(combinedOgServerSrc).toContain('"public, max-age=300"');
    expect(combinedOgServerSrc).toContain('ogTitle: isNotFound ? "APEX SKILL RUN" : meta.ogTitle');
  });

  it("verifies v5 border-box OG cards, 404 JSON-LD strip, broadcast ASRLiveTicker curation, portaled StatHintPopout, undated sort guard, and dirty-gated CI snapshot cache ([SKILL-071])", async () => {
    // 1. v5 OG border-box geometry, white stat labels, inline MapPin SVG, and year-safe stat comma formatting
    expect(formatOgStatValue("1312", "SENDS")).toBe("1,312");
    expect(formatOgStatValue("2026", "SEASON")).toBe("2026");

    const ogNode = buildOgSvgNode(
      "UMC RAIL LINE",
      "📍 BOULDER, UNITED STATES | RAIL",
      [
        { value: "72", label: "LEVEL" },
        { value: "1312", label: "SENDS" },
      ],
      null,
      { eyebrow: "CHALLENGE", accentHex: "#f43f5e", accentLightHex: "#fb7185" },
    ) as unknown as { props: { style: Record<string, unknown> } };
    expect(ogNode.props.style.width).toBe(OG_WIDTH);
    expect(ogNode.props.style.height).toBe(OG_HEIGHT);
    expect(ogNode.props.style.boxSizing).toBe("border-box");

    const serializedOg = JSON.stringify(ogNode);
    expect(serializedOg).toContain("M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z");
    expect(serializedOg).toContain("BOULDER, UNITED STATES · RAIL");
    expect(serializedOg).toContain("1,312");
    expect(serializedOg).toContain("APEXSKILLRUN.COM");

    // 2. injectMetaTags strips root WebApplication JSON-LD block on 404 / noIndex / jsonLd:null pages
    const htmlWithJsonLd = `${sampleHtml.replace(
      "</head>",
      '  <script type="application/ld+json" data-asr-jsonld="true">{"@type":"WebApplication"}</script>\n</head>',
    )}`;
    const notFoundHtml = injectMetaTags(htmlWithJsonLd, {
      title: "APEX SKILL RUN",
      description: "Not found",
      canonicalUrl: null,
      ogImageUrl: "https://apexskillrun.com/og/home.png?v=v5",
      noIndex: true,
    });
    expect(notFoundHtml).not.toContain("data-asr-jsonld");
    expect(notFoundHtml).toContain('content="noindex, nofollow"');

    // 3. 160-char Surface Textures multi-chip parity
    let textures = "";
    for (const chip of [
      "Concrete",
      "Painted Metal",
      "Brick",
      "Granite Stone",
      "Weathered Wood",
      "Stainless Rail",
      "Sandstone Ledge",
      "Brushed Steel",
      "Cobblestone",
    ]) {
      textures = toggleCommaSeparatedToken(textures, chip);
    }
    expect(textures.length).toBeGreaterThan(120);
    expect(textures.length).toBeLessThanOrEqual(160);

    // 4. Broadcast ASRLiveTicker curation, NEW CHALLENGE interleaving, 🏳️ stripping, and video proof gating
    const ticker = buildLiveTickerEntries({
      recentFeed: [
        {
          id: "f1",
          name: "Joey Jepsen",
          skillName: "UMC RAIL",
          timeString: "2026-05-10",
          videoUrl: "javascript:alert(1)",
          rank: 2,
        },
        {
          id: "f2",
          name: "Joey Jepsen",
          athlete: { pKey: "joeyjepsen", name: "Joey Jepsen", flag: "🏳️" } as never,
          skillName: "UMC RAIL",
          timeString: "2026-05-10",
          videoUrl: "https://youtu.be/dQw4w9WgXcQ",
          rank: 1,
          isCR: true,
        },
      ],
      masterSkillList: [
        makeSkill({
          name: "UMC RAIL",
          points: 84,
          flag: "🏳️",
          city: "Boulder",
          country: "United States",
          dateSet: "2026-05-10",
          leadSetters: ["Ryan Ford", "Olof Wood"],
          demoVideo: "https://youtu.be/demo1234567",
        }),
      ],
    });
    expect(ticker.singleEntries).toHaveLength(2);
    expect(ticker.singleEntries[0]?.kind).toBe("set");
    expect(ticker.singleEntries[0]?.badgeText).toBe("NEW CHALLENGE");
    expect(ticker.singleEntries[0]?.extraPersonCount).toBe(1);
    expect(ticker.singleEntries[0]?.challengeFlag).toBe("🇺🇸");
    expect(ticker.singleEntries[1]?.kind).toBe("send");
    expect(ticker.singleEntries[1]?.personFlag).toBe("");
    expect(ticker.singleEntries[1]?.badgeText).toBe("LVL 84");
    expect(ticker.singleEntries[1]?.videoUrl).toBe("https://youtu.be/dQw4w9WgXcQ");

    // 5. Portaled StatHintPopout, undated sort guard, SkillDetails video stage order, GlobalErrorBoundary, and dirty-gated CI cache
    const [
      primitivesSrc,
      playerDetailsSrc,
      skillDetailsSrc,
      errorBoundarySrc,
      serverSrc,
      ogRoutesSrc2,
      submitRoutesSrc,
      prerenderSrc,
      deployYmlSrc,
    ] = await Promise.all([
      fs.readFile(path.join(process.cwd(), "src", "components", "common", "ASRPrimitives.tsx"), "utf8"),
      fs.readFile(path.join(process.cwd(), "src", "components", "inspector", "PlayerDetails.tsx"), "utf8"),
      fs.readFile(path.join(process.cwd(), "src", "components", "inspector", "SkillDetails.tsx"), "utf8"),
      fs.readFile(path.join(process.cwd(), "src", "components", "common", "GlobalErrorBoundary.tsx"), "utf8"),
      fs.readFile(path.join(process.cwd(), "server.ts"), "utf8"),
      fs.readFile(path.join(process.cwd(), "server", "routes", "og-routes.ts"), "utf8"),
      fs.readFile(path.join(process.cwd(), "server", "routes", "submit-routes.ts"), "utf8"),
      fs.readFile(path.join(process.cwd(), "scripts", "prerender.ts"), "utf8"),
      fs.readFile(path.join(process.cwd(), ".github", "workflows", "deploy.yml"), "utf8"),
    ]);

    expect(primitivesSrc).toContain("createPortal(popoutNode, document.body)");
    expect(primitivesSrc).toContain('data-asr-stat-popout="true"');
    expect(primitivesSrc).toContain("isInsideStatPopout");
    expect(playerDetailsSrc).toContain("if (aHasDate && !bHasDate) return -1;");
    expect(
      skillDetailsSrc.indexOf("<ChallengeVideoStage"),
    ).toBeLessThan(skillDetailsSrc.indexOf('ariaLabel="Challenge video source"'));
    expect(skillDetailsSrc).toContain("<span>MAP</span>");
    expect(skillDetailsSrc).toContain("<span>360°</span>");
    expect(errorBoundarySrc).toContain("VIEW FAILED TO LOAD");
    expect(errorBoundarySrc).toContain("Return Home");
    const combinedServerRouteSrc = `${serverSrc}\n${ogRoutesSrc2}\n${submitRoutesSrc}`;
    expect(combinedServerRouteSrc).toContain("ALLOWED_OG_QUERY_KEYS");
    expect(combinedServerRouteSrc).toContain("sanitizeSheetCell(body.textures, 160)");
    expect(prerenderSrc).toContain("healthy-snapshot.dirty");
    expect(deployYmlSrc).toContain("hashFiles('.cache/healthy-snapshot.dirty')");
  });

  it("auto-centers the 3D globe by GPS > timezone > locale and persists 0.05° coarse home anchors with 30-day TTL", () => {
    expect(classifyTimeZoneToWorldRegion("America/Denver")).toBe("north_america");
    expect(classifyTimeZoneToWorldRegion("America/New_York")).toBe("north_america");
    expect(classifyTimeZoneToWorldRegion("Europe/Paris")).toBe("europe");
    expect(classifyTimeZoneToWorldRegion("Asia/Tokyo")).toBe("east_se_asia");
    expect(classifyTimeZoneToWorldRegion("Australia/Sydney")).toBe("oceania");
    expect(classifyTimeZoneToWorldRegion("America/Sao_Paulo")).toBe("south_america");
    expect(classifyTimeZoneToWorldRegion("Asia/Dubai")).toBe("middle_east");
    expect(classifyTimeZoneToWorldRegion("Asia/Kolkata")).toBe("south_asia");

    expect(classifyLanguagesToWorldRegion(["ja-JP"])).toBe("east_se_asia");
    expect(classifyLanguagesToWorldRegion(["fr-FR"])).toBe("europe");
    expect(classifyLanguagesToWorldRegion(["en-AU"])).toBe("oceania");
    expect(classifyLanguagesToWorldRegion(["pt-BR"])).toBe("south_america");

    expect(classifyCoordsToWorldRegion([48.8566, 2.3522])).toBe("europe");
    expect(classifyCoordsToWorldRegion([39.7392, -104.9903])).toBe("north_america");
    expect(classifyCoordsToWorldRegion([35.6762, 139.6503])).toBe("east_se_asia");

    // Priority: userLocation > timeZone > languages > fallback
    const fromGps = resolveRegionalWorldView({
      isMobile: true,
      userLocation: [35.6762, 139.6503],
      timeZone: "America/Denver",
      languages: ["en-US"],
    });
    expect(fromGps.regionId).toBe("east_se_asia");
    expect(fromGps.zoom).toBe(1.9);

    const fromTz = resolveRegionalWorldView({
      isMobile: false,
      userLocation: null,
      timeZone: "Europe/London",
      languages: ["en-US"],
    });
    expect(fromTz.regionId).toBe("europe");
    expect(fromTz.zoom).toBe(2.5);

    const fromLang = resolveRegionalWorldView({
      isMobile: true,
      userLocation: null,
      timeZone: "Etc/UTC",
      languages: ["ja-JP"],
    });
    expect(fromLang.regionId).toBe("east_se_asia");

    const fallback = resolveRegionalWorldView({
      isMobile: false,
      userLocation: null,
      timeZone: "Etc/UTC",
      languages: [],
    });
    expect(fallback.regionId).toBe("north_america");
    expect(fallback.center).toEqual(DEFAULT_WORLD_CENTER);
    expect(fallback.zoom).toBe(DEFAULT_WORLD_ZOOM);

    // Coarse 0.05° home anchor persistence + 30-day TTL + soft proximity hierarchy
    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    };
    const prevWindow = (globalThis as { window?: unknown }).window;
    const prevLS = (globalThis as { localStorage?: unknown }).localStorage;
    (globalThis as { window?: unknown }).window = { localStorage: mockStorage };
    (globalThis as { localStorage?: unknown }).localStorage = mockStorage;
    try {
      const now = Date.now();
      saveCoarseHomeAnchor([39.7392, -104.9903]);
      const loaded = loadCoarseHomeAnchor(now + 1000);
      expect(loaded).toEqual([39.75, -105]);

      // Live GPS beats coarse home anchor
      expect(getSoftProximityAnchor([48.8566, 2.3522])).toEqual({
        coords: [48.8566, 2.3522],
        source: "gps",
      });
      // Coarse home anchor beats timezone fallback when live GPS is absent
      expect(getSoftProximityAnchor(null)).toEqual({
        coords: [39.75, -105],
        source: "anchor",
      });

      // Expired anchor (> 30 days) returns null
      expect(store.has(COARSE_HOME_ANCHOR_STORAGE_KEY)).toBe(true);
      const expired = loadCoarseHomeAnchor(now + 31 * 24 * 60 * 60 * 1000);
      expect(expired).toBeNull();
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
      if (prevLS === undefined) {
        delete (globalThis as { localStorage?: unknown }).localStorage;
      } else {
        (globalThis as { localStorage?: unknown }).localStorage = prevLS;
      }
    }
  });
});





