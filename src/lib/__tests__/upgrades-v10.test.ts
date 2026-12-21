import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import zlib from "node:zlib";
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import {
  computeChallengeSendImpact,
  selectBestOpportunityChallenge,
} from "../asr-client-stats";
import { auditSnapshotIntegrity } from "../snapshot-integrity";
import { detectIOSBrowserState } from "../../hooks/usePWAInstall";
import {
  applyCrossTabAppStorageEvent,
  useAppStore,
} from "../../store/useAppStore";
import { CompressedEntityCache } from "../../../server/compression";
import { createApp } from "../../../server";
import type { ASRDataContext, PlayerProfile, SkillData } from "../../types";

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      walkFiles(full, out);
    } else if (/\.(ts|tsx|css|html)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function makePlayer(
  overrides: Partial<PlayerProfile> & { name: string },
): PlayerProfile {
  return {
    pKey: overrides.pKey || overrides.name.toLowerCase().replace(/[^a-z0-9]/g, ""),
    gender: "M",
    rating: 50,
    pts: 500,
    sends: 10,
    challenges: 10,
    currentRank: 1,
    latestRunDate: new Date("2026-03-01T00:00:00Z"),
    ...overrides,
  } as PlayerProfile;
}

describe("[SKILL-101] Ecosystem Convergence v10 — Base64 Integrity, Rank-Jump Readout, Beginner Guard, iPadOS PWA, Tab Sync, Snapshot Audit, Byte-Bounded Cache & Express HTTP Integration", () => {
  it("verifies every inline data:*;base64,... URI across src/ has valid RFC-4648 framing and intact PNG IHDR..IEND chunks (SPEED-135 guard)", () => {
    const srcRoot = path.resolve(process.cwd(), "src");
    const files = walkFiles(srcRoot);
    const dataUriRe = /data:([^;,"')\s]+);base64,([A-Za-z0-9+/=]+)/g;
    let totalFound = 0;

    for (const file of files) {
      if (file.includes("__tests__")) continue;
      const content = fs.readFileSync(file, "utf8");
      let match: RegExpExecArray | null;
      dataUriRe.lastIndex = 0;
      while ((match = dataUriRe.exec(content)) !== null) {
        totalFound++;
        const mime = match[1].toLowerCase();
        const b64 = match[2];
        const rel = path.relative(process.cwd(), file);

        expect(
          b64.length % 4,
          `${rel} (${mime}) base64 length ${b64.length} is not divisible by 4`,
        ).toBe(0);

        const buf = Buffer.from(b64, "base64");
        expect(buf.byteLength).toBeGreaterThan(0);

        if (mime === "image/png") {
          // 8-byte PNG signature
          expect(
            buf.subarray(0, 8).equals(
              Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
            ),
            `${rel} PNG missing 8-byte magic header`,
          ).toBe(true);

          // Walk all PNG chunks verifying CRC32 and terminal IEND
          let offset = 8;
          let sawIhdr = false;
          let sawIend = false;
          while (offset + 12 <= buf.byteLength) {
            const chunkLen = buf.readUInt32BE(offset);
            const chunkType = buf.subarray(offset + 4, offset + 8).toString("ascii");
            const dataEnd = offset + 8 + chunkLen;
            expect(
              dataEnd + 4 <= buf.byteLength,
              `${rel} PNG chunk ${chunkType} truncated`,
            ).toBe(true);
            const expectedCrc = buf.readUInt32BE(dataEnd);
            const actualCrc =
              zlib.crc32(buf.subarray(offset + 4, dataEnd)) >>> 0;
            expect(actualCrc, `${rel} PNG chunk ${chunkType} CRC mismatch`).toBe(
              expectedCrc,
            );
            if (offset === 8) expect(chunkType).toBe("IHDR");
            if (chunkType === "IHDR") sawIhdr = true;
            if (chunkType === "IEND") {
              sawIend = true;
              expect(dataEnd + 4).toBe(buf.byteLength);
              break;
            }
            offset = dataEnd + 4;
          }
          expect(sawIhdr && sawIend, `${rel} PNG missing IHDR or IEND`).toBe(true);
        }
      }
    }

    expect(totalFound).toBeGreaterThanOrEqual(1);
  });

  describe("computeChallengeSendImpact (SkillDetails Pass/Fail Rank-Jump Readout)", () => {
    it("projects exact ranked jumps, qualification breakthroughs (9/10 -> 10/10), chronological tiebreakers, and cleared idempotency", () => {
      const r1 = makePlayer({
        name: "Alpha Leader",
        currentRank: 1,
        rating: 60.0,
        pts: 600,
        sends: 12,
      });
      const r2 = makePlayer({
        name: "Bravo Two",
        currentRank: 2,
        rating: 54.0,
        pts: 540,
        sends: 11,
      });
      const r3 = makePlayer({
        name: "Charlie Three",
        currentRank: 3,
        rating: 52.0,
        pts: 520,
        sends: 11,
        latestRunDate: new Date("2026-01-10T00:00:00Z"),
      });
      const me = makePlayer({
        name: "Delta Four",
        currentRank: 4,
        rating: 50.0,
        pts: 500,
        sends: 10,
        latestRunDate: new Date("2026-02-15T00:00:00Z"),
      });

      const divisionPlayers = [r1, r2, r3, me];
      // Top-10 scores: nine 51s + one 41 = 500 -> rating 50.00, 10th floor = 41
      const uniqueScores = [51, 51, 51, 51, 51, 51, 51, 51, 51, 41];

      // Sending LVL 75 -> new Top-10 sum = 500 - 41 + 75 = 534 -> rating 53.40 (beats #3 Charlie 52.00, below #2 Bravo 54.00 -> #3)
      const jump = computeChallengeSendImpact({
        player: me,
        divisionPool: divisionPlayers,
        cleared: new Set(),
        uniqueScores,
        challengeName: "DENVER 75",
        challengeLvl: 75,
      });
      expect(jump).not.toBeNull();
      expect(jump!.currentRank).toBe(4);
      expect(jump!.projectedRank).toBe(3);
      expect(jump!.rankGain).toBe(1);
      expect(jump!.delta).toBeCloseTo(3.4, 4);
      expect(jump!.ptsGain).toBe(75);

      // Test exact tie on rating, pts, AND sends where rival has earlier latestRunDate ("2026-01-10")
      const tiedRival = makePlayer({
        name: "Early Tie Rival",
        currentRank: 3,
        rating: 52.0,
        pts: 561,
        sends: 11,
        latestRunDate: new Date("2026-01-10T00:00:00Z"),
      });
      const chronoCheck = computeChallengeSendImpact({
        player: me,
        divisionPool: [r1, r2, tiedRival, me],
        cleared: new Set(),
        uniqueScores,
        challengeName: "DENVER 61",
        challengeLvl: 61, // 500 - 41 + 61 = 520 -> rating 52.00, pts 561, sends 11, date = today > 2026-01-10
      });
      expect(chronoCheck).not.toBeNull();
      expect(chronoCheck!.delta).toBeCloseTo(2.0, 4);
      expect(chronoCheck!.projectedRank).toBe(4);
      expect(chronoCheck!.rankGain).toBe(0);

      // 9/10 UR player sending 10th challenge (LVL 55) qualifies directly into numerical rankings!
      const rookie9 = makePlayer({
        name: "Rookie Nine",
        currentRank: "UR",
        challenges: 9,
        sends: 9,
        pts: 495,
        rating: 55.0,
      });
      const qualImpact = computeChallengeSendImpact({
        player: rookie9,
        divisionPool: [r1, r2, r3, rookie9],
        cleared: new Set(),
        uniqueScores: Array(9).fill(55),
        challengeName: "QUALIFIER 55",
        challengeLvl: 55, // 10x 55 = 550 -> rating 55.00 -> #2 ahead of Bravo (54.00)!
      });
      expect(qualImpact).not.toBeNull();
      expect(qualImpact!.qualifiesOnSend).toBe(true);
      expect(qualImpact!.currentRank).toBe("UR");
      expect(qualImpact!.projectedRank).toBe(2);
      expect(qualImpact!.uniqueBefore).toBe(9);
      expect(qualImpact!.uniqueAfter).toBe(10);

      // Already sent -> zero incremental gain
      const clearedImpact = computeChallengeSendImpact({
        player: me,
        divisionPool: divisionPlayers,
        cleared: new Set(["DENVER 75"]),
        uniqueScores,
        challengeName: "DENVER 75",
        challengeLvl: 75,
      });
      expect(clearedImpact).not.toBeNull();
      expect(clearedImpact!.isCleared).toBe(true);
      expect(clearedImpact!.ptsGain).toBe(0);
      expect(clearedImpact!.delta).toBe(0);
      expect(clearedImpact!.rankGain).toBe(0);
    });
  });

  describe("selectBestOpportunityChallenge 0-send newcomer cascade guard", () => {
    it("skips a local city's sole LVL 82 APEX challenge for a 0-send newcomer in favor of an approachable <= LVL 49 starter line", () => {
      const newcomer = makePlayer({
        name: "Brand Newcomer",
        currentRank: "UR",
        challenges: 0,
        sends: 0,
        pts: 0,
        rating: 0,
        location: "Denver",
        countryName: "USA",
      });

      const skills: SkillData[] = [
        {
          name: "DENVER APEX 82",
          points: 82,
          city: "Denver",
          country: "USA",
          totalAllTimeRuns: 3,
        },
        {
          name: "BOULDER STARTER 26",
          points: 26,
          city: "Boulder",
          country: "USA",
          totalAllTimeRuns: 18,
          firstRunVideoUrl: "https://youtu.be/aaaaaaaaaaa",
        },
      ];

      const opp = selectBestOpportunityChallenge({
        player: newcomer,
        masterSkillList: skills,
        cleared: new Set(),
        uniqueScores: [],
        nextRankUp: null,
        effectiveCoords: null,
        playerPerfs: [],
        cMet: Object.fromEntries(skills.map((s) => [s.name, s])),
      });

      expect(opp).not.toBeNull();
      expect(opp?.skill.name).toBe("BOULDER STARTER 26");
      expect(opp?.geoSource).toBe("home_country");
      expect(opp?.lvl).toBe(26);
    });
  });

  describe("detectIOSBrowserState iPadOS 13+ desktop-class Safari detection", () => {
    it("detects iPadOS 13+ desktop-mode Safari via MacIntel + maxTouchPoints > 1 without false-flagging macOS desktop", () => {
      const ipadDesktopUa =
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15";
      expect(
        detectIOSBrowserState(ipadDesktopUa, false, "MacIntel", 5),
      ).toEqual({
        isIOS: true,
        isIOSNonSafari: false,
      });

      // Installed standalone iPadOS PWA suppresses install prompts
      expect(detectIOSBrowserState(ipadDesktopUa, true, "MacIntel", 5)).toEqual({
        isIOS: true,
        isIOSNonSafari: false,
      });

      // macOS desktop Safari (0 touch points) must NOT be treated as iOS
      expect(
        detectIOSBrowserState(ipadDesktopUa, false, "MacIntel", 0),
      ).toEqual({
        isIOS: false,
        isIOSNonSafari: false,
      });

      // iPadOS Chrome (CriOS)
      const ipadChromeUa =
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0.6367.88 Mobile/15E148 Safari/604.1";
      expect(detectIOSBrowserState(ipadChromeUa, false, "MacIntel", 5)).toEqual(
        {
          isIOS: true,
          isIOSNonSafari: true,
        },
      );

      // iPhone Instagram WebView
      const igWebViewUa =
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 325.0.0.0.0";
      expect(detectIOSBrowserState(igWebViewUa, false, "iPhone", 5)).toEqual({
        isIOS: true,
        isIOSNonSafari: true,
      });
    });
  });

  describe("applyCrossTabAppStorageEvent multi-tab sync (APW-041)", () => {
    beforeEach(() => {
      useAppStore.setState({
        pinnedPlayerKey: null,
        mapFilterMode: "all",
        mapLayerMode: "street",
        gen: "M",
        teamCategory: "gyms",
      });
    });

    it("syncs pinnedPlayerKey, resets upgrades filter on external unpin, and updates preferences", () => {
      applyCrossTabAppStorageEvent("asr_pinned_player_pkey_v1", "olofwood");
      expect(useAppStore.getState().pinnedPlayerKey).toBe("olofwood");

      useAppStore.setState({ mapFilterMode: "upgrades" });
      applyCrossTabAppStorageEvent("asr_pinned_player_pkey_v1", null);
      expect(useAppStore.getState().pinnedPlayerKey).toBeNull();
      expect(useAppStore.getState().mapFilterMode).toBe("all");

      applyCrossTabAppStorageEvent("asr_map_layer_mode_v1", "satellite");
      expect(useAppStore.getState().mapLayerMode).toBe("satellite");

      applyCrossTabAppStorageEvent("gen", JSON.stringify("F"));
      expect(useAppStore.getState().gen).toBe("F");

      applyCrossTabAppStorageEvent("teamCategory", JSON.stringify("teams"));
      expect(useAppStore.getState().teamCategory).toBe("teams");
    });
  });

  describe("auditSnapshotIntegrity structural & URL safety checks (APW-039)", () => {
    const buildValidContext = (): ASRDataContext =>
      ({
        data: [
          makePlayer({ name: "Olof Wood", pKey: "olofwood" }),
          makePlayer({ name: "Jason Bergeron", pKey: "jasonbergeron" }),
        ],
        atMet: {
          // Same player appearing in both `data` and `atMet` must NOT trigger duplicate slug error
          olofwood: makePlayer({ name: "Olof Wood", pKey: "olofwood" }),
        },
        setterMet: {
          olofwood: { name: "Olof Wood", sets: 3, leads: 3, assists: 0, impact: 12 },
        },
        settersWithImpact: [
          { name: "Olof Wood", sets: 3, leads: 3, assists: 0, impact: 12 },
        ],
        masterSkillList: [
          {
            name: "UMC 1",
            points: 52,
            city: "BOULDER",
            country: "USA",
            totalAllTimeRuns: 9,
            parsedCoords: [40.0067, -105.2716],
            demoVideo: "https://youtu.be/dQw4w9WgXcQ",
            sponsorLink: "mailto:team@apexmovement.co",
            leadSettersNormalized: ["olofwood"],
            assistantSettersNormalized: [],
          },
        ],
        skillRunsHistory: {
          "UMC 1": [
            {
              pKey: "olofwood",
              name: "Olof Wood",
              videoUrl: "https://drive.google.com/file/d/123456789/view",
              date: "2026-04-01",
            },
          ],
        },
        recentFeed: [
          {
            athlete: "Olof Wood",
            challenge: "UMC 1",
            videoUrl: "https://www.instagram.com/reel/abc123/",
          },
        ],
        kpiStats: {
          players: 2,
          challenges: 1,
          sends: 9,
          countries: 1,
        },
      }) as unknown as ASRDataContext;

    it("passes cleanly on valid snapshots and flags duplicate slugs, Null-Island coords, LVL > 100, and unsafe URLs", () => {
      const clean = auditSnapshotIntegrity(buildValidContext());
      expect(clean.ok).toBe(true);
      expect(clean.errors).toEqual([]);
      expect(clean.warnings).toEqual([]);

      const bad = buildValidContext();
      // Distinct pKey colliding on canonical slug "olof-wood"
      bad.data.push(makePlayer({ name: "Olof  Wood", pKey: "olofwood_dup" }));
      bad.masterSkillList.push({
        name: "BAD CHALLENGE",
        points: 125,
        parsedCoords: [0, 0],
        demoVideo: "javascript:alert(1)",
        leadSettersNormalized: ["Mystery Ghost Setter"],
      } as unknown as SkillData);

      const report = auditSnapshotIntegrity(bad);
      expect(report.ok).toBe(false);
      expect(report.errors.some((e) => e.includes('Duplicate player slug "olof-wood"'))).toBe(
        true,
      );
      expect(report.errors.some((e) => e.includes("out-of-range LVL points: 125"))).toBe(
        true,
      );
      expect(report.errors.some((e) => e.includes("Null Island [0, 0]"))).toBe(true);
      expect(report.errors.some((e) => e.includes("javascript:alert(1)"))).toBe(true);
      expect(report.warnings.some((w) => w.includes("Mystery Ghost Setter"))).toBe(
        true,
      );
    });
  });

  describe("CompressedEntityCache byte-budget LRU eviction & prerender .ts-import graph", () => {
    it("evicts oldest entries whenever totalBytes exceeds maxBytes and resets bytes on snapshotTag rotation", async () => {
      // Set maxEntries high (50) but tight maxBytes (6 KB)
      const cache = new CompressedEntityCache(50, 6 * 1024);
      const payloadA = JSON.stringify({ slug: "a", notes: "x".repeat(2200) });
      const payloadB = JSON.stringify({ slug: "b", notes: "y".repeat(2200) });
      const payloadC = JSON.stringify({ slug: "c", notes: "z".repeat(2200) });

      await cache.set("snap-1", "a", '"etag-a"', payloadA);
      await cache.set("snap-1", "b", '"etag-b"', payloadB);
      expect(cache.getStats().totalBytes).toBeLessThanOrEqual(6 * 1024);

      await cache.set("snap-1", "c", '"etag-c"', payloadC);
      expect(cache.getStats().totalBytes).toBeLessThanOrEqual(6 * 1024);
      expect(cache.get("snap-1", "a")).toBeUndefined();
      expect(cache.get("snap-1", "c")).toBeDefined();

      // Rotating snapshotTag clears entries and resets totalBytes
      expect(cache.get("snap-2", "c")).toBeUndefined();
      expect(cache.getStats().entries).toBe(0);
      expect(cache.getStats().totalBytes).toBe(0);
    });

    it("enforces explicit .ts/.js extensions on every relative import reachable from scripts/prerender.ts and lazy map CSS split", () => {
      const rootDir = process.cwd();
      const visited = new Set<string>();
      const extensionless: string[] = [];
      const importRe = /(?:from|import)\s*\(?\s*["'](\.[^"']+)["']/g;

      const walk = (absFile: string) => {
        if (visited.has(absFile) || !fs.existsSync(absFile)) return;
        visited.add(absFile);
        const src = fs.readFileSync(absFile, "utf8");
        let match: RegExpExecArray | null;
        importRe.lastIndex = 0;
        while ((match = importRe.exec(src)) !== null) {
          const spec = match[1];
          if (!/\.(ts|tsx|js|mjs|cjs|json)$/.test(spec)) {
            extensionless.push(`${path.relative(rootDir, absFile)} -> ${spec}`);
          }
          const resolvedBase = path.resolve(path.dirname(absFile), spec);
          for (const cand of [
            resolvedBase,
            `${resolvedBase}.ts`,
            `${resolvedBase}.tsx`,
            path.join(resolvedBase, "index.ts"),
          ]) {
            if (fs.existsSync(cand) && fs.statSync(cand).isFile()) {
              walk(cand);
              break;
            }
          }
        }
      };

      walk(path.join(rootDir, "scripts", "prerender.ts"));
      expect(visited.size).toBeGreaterThanOrEqual(10);
      expect(extensionless).toEqual([]);

      // Verify Mapbox chrome CSS was extracted out of global src/index.css into lazy map-mapbox.css
      const indexCss = fs.readFileSync(path.join(rootDir, "src", "index.css"), "utf8");
      const mapCss = fs.readFileSync(
        path.join(rootDir, "src", "components", "views", "map", "map-mapbox.css"),
        "utf8",
      );
      expect(indexCss).not.toContain(".asr-mapbox-map .mapboxgl-ctrl-scale");
      expect(mapCss).toContain(".asr-mapbox-map .mapboxgl-ctrl-scale");
    });
  });

  describe("Express createApp() HTTP integration tests (APW-038)", () => {
    let server: http.Server | null = null;
    let baseUrl = "";

    const ensureServer = async () => {
      if (server) return baseUrl;
      const { app } = await createApp({
        isProd: false,
        skipViteDevMiddleware: true,
      });
      server = http.createServer(app);
      await new Promise<void>((resolve) =>
        server!.listen(0, "127.0.0.1", () => resolve()),
      );
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      baseUrl = `http://127.0.0.1:${port}`;
      return baseUrl;
    };

    afterAll(async () => {
      if (server) {
        await new Promise<void>((resolve) => server!.close(() => resolve()));
        server = null;
      }
    });

    it("serves /api/health, /robots.txt, legacy 301 redirects, security headers, fail-closed refresh, and /api/og.png allowlist enforcement", async () => {
      const origin = await ensureServer();

      // 1. Security headers + /robots.txt
      const robotsRes = await fetch(`${origin}/robots.txt`);
      expect(robotsRes.status).toBe(200);
      expect(robotsRes.headers.get("x-content-type-options")).toBe("nosniff");
      expect(robotsRes.headers.get("referrer-policy")).toBe(
        "strict-origin-when-cross-origin",
      );
      expect(robotsRes.headers.get("permissions-policy")).toContain(
        "geolocation=(self)",
      );
      const robotsBody = await robotsRes.text();
      expect(robotsBody).toContain("Sitemap:");

      // 2. /api/health
      const healthRes = await fetch(`${origin}/api/health`);
      expect(healthRes.status).toBe(200);
      const healthJson = (await healthRes.json()) as {
        ok?: boolean;
        uptimeSec?: number;
      };
      expect(healthJson.ok).toBe(true);
      expect(typeof healthJson.uptimeSec).toBe("number");

      // 3. Legacy 301 canonical redirects preserve query parameters
      const statsRes = await fetch(`${origin}/stats?div=F`, {
        redirect: "manual",
      });
      expect(statsRes.status).toBe(301);
      expect(statsRes.headers.get("location")).toBe("/rankings?div=F");

      // 4. Fail-closed /api/snapshot?refresh=1 without valid admin bearer token
      const refreshRes = await fetch(`${origin}/api/snapshot?refresh=1`);
      expect(refreshRes.status).toBe(403);

      // 5. /api/og.png strict query allowlist & unknown-route rejection
      const badQueryOg = await fetch(`${origin}/api/og.png?path=/&evil=1`);
      expect(badQueryOg.status).toBe(404);
      expect(badQueryOg.headers.get("cache-control")).toContain("no-store");
      expect(badQueryOg.headers.get("x-robots-tag")).toContain("noindex");
      expect(await badQueryOg.text()).toContain(
        "Invalid OpenGraph query parameter",
      );

      const unknownRouteOg = await fetch(
        `${origin}/api/og.png?path=/not-a-real-route-xyz`,
      );
      expect(unknownRouteOg.status).toBe(404);
      expect(unknownRouteOg.headers.get("x-robots-tag")).toContain("noindex");
    });
  });
});
