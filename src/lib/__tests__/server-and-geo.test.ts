import fs from "fs/promises";
import os from "os";
import path from "path";
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  buildCspPolicy,
  escapeHtml,
  isPrivateOrLoopbackHost,
  isTrustedRequestHost,
  isValidSheetGid,
  resolveTrustedRequestOrigin,
  shouldIncludeFrameAncestorsForHost,
} from "../server-utils";
import {
  validateSheetCsvPayload,
  validatePrerenderSnapshot,
} from "../asr-data";
import { computeDistanceKm } from "../geo-utils";
import {
  OgImageCache,
  detectValidImageMime,
  resolveSafeCacheFilePath,
  getMapboxBackdropCacheFilename,
  pruneUnusedBackdropCacheFiles,
  fetchMapboxBackdropWithMeta,
  resetMapboxBackdropCircuitBreaker,
} from "../asr-og";
import {
  simulateMultiSendRating,
  computeRequiredSendsForTargetRating,
} from "../../components/inspector/ASRRatingSimulator";

describe("Server Utilities", () => {
  it("escapes HTML special characters cleanly", () => {
    expect(escapeHtml(`<script>alert("x" & 'y')</script>`)).toBe(
      "&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;",
    );
  });

  it("validates Google Sheet GIDs strictly as digits", () => {
    expect(isValidSheetGid("0")).toBe(true);
    expect(isValidSheetGid("1234567890")).toBe(true);
    expect(isValidSheetGid("")).toBe(false);
    expect(isValidSheetGid("123;rm -rf")).toBe(false);
    expect(isValidSheetGid("123456789012345678901")).toBe(false);
  });

  it("enforces trusted request hostnames and neutralizes spoofed X-Forwarded-Host headers", () => {
    expect(isTrustedRequestHost("apexskillrun.com")).toBe(true);
    expect(isTrustedRequestHost("www.apexskillrun.com")).toBe(true);
    expect(isTrustedRequestHost("localhost:3000")).toBe(true);
    expect(isTrustedRequestHost("asr-preview-xyz.a.run.app")).toBe(true);
    expect(
      isTrustedRequestHost(
        "ais-dev-vqihbmbfpzg7qkl6jww7zb-67113201427.us-west2.run.app",
      ),
    ).toBe(true);
    expect(
      isTrustedRequestHost(
        "ais-pre-vqihbmbfpzg7qkl6jww7zb-67113201427.us-west2.run.app",
      ),
    ).toBe(true);
    expect(isTrustedRequestHost("apexskillrun-relay.onrender.com")).toBe(true);
    expect(isTrustedRequestHost("evil.onrender.com")).toBe(false);
    expect(isTrustedRequestHost("attacker.a.run.app")).toBe(false);
    expect(isTrustedRequestHost("apexskillrun.com.")).toBe(false);
    expect(isTrustedRequestHost("evil.example.com")).toBe(false);
    expect(isTrustedRequestHost("apexskillrun.com.evil.test")).toBe(false);

    expect(
      resolveTrustedRequestOrigin({
        forwardedHost: "evil.example.com",
        host: "evil.example.com",
        fallbackOrigin: "https://apexskillrun.com",
      }),
    ).toBe("https://apexskillrun.com");

    expect(
      resolveTrustedRequestOrigin({
        forwardedHost: "evil.onrender.com",
        host: "127.0.0.1:8080",
        fallbackOrigin: "https://apexskillrun.com",
      }),
    ).toBe("https://apexskillrun.com");

    // Direct custom production domain Host must not be downgraded by a conflicting X-Forwarded-Host
    expect(
      resolveTrustedRequestOrigin({
        forwardedHost: "asr-preview.a.run.app",
        host: "apexskillrun.com",
        fallbackOrigin: "https://apexskillrun.com",
      }),
    ).toBe("https://apexskillrun.com");

    expect(
      resolveTrustedRequestOrigin({
        forwardedHost: "asr-preview.a.run.app",
        host: "127.0.0.1:8080",
        fallbackOrigin: "https://apexskillrun.com",
      }),
    ).toBe("https://asr-preview.a.run.app");

    expect(
      resolveTrustedRequestOrigin({
        forwardedHost: undefined,
        host: "localhost:3000",
        fallbackOrigin: "https://apexskillrun.com",
      }),
    ).toBe("http://localhost:3000");
  });

  it("emits frame-ancestors on custom production hosts and resists forged X-Forwarded-Host headers while allowing preview frames", () => {
    expect(shouldIncludeFrameAncestorsForHost("apexskillrun.com")).toBe(true);
    expect(shouldIncludeFrameAncestorsForHost("www.apexskillrun.com")).toBe(true);
    expect(
      shouldIncludeFrameAncestorsForHost(
        "127.0.0.1:10000",
        "apexskillrun.onrender.com",
      ),
    ).toBe(true);
    // Forged X-Forwarded-Host must NOT strip frame-ancestors when Host is custom domain
    expect(
      shouldIncludeFrameAncestorsForHost(
        "apexskillrun.com",
        "evil-preview.a.run.app",
      ),
    ).toBe(true);

    // Local dev & Cloud Run / AI Studio preview hosts omit frame-ancestors so preview iframe renders
    expect(shouldIncludeFrameAncestorsForHost("localhost:3000")).toBe(false);
    expect(shouldIncludeFrameAncestorsForHost("127.0.0.1:3000")).toBe(false);
    expect(
      shouldIncludeFrameAncestorsForHost(
        "127.0.0.1:8080",
        "asr-preview-abc.a.run.app",
      ),
    ).toBe(false);
    expect(
      shouldIncludeFrameAncestorsForHost(
        "preview-123.googleusercontent.com",
        undefined,
      ),
    ).toBe(false);
  });

  it("blocks IPv4, CGNAT, link-local metadata, and IPv6/IPv4-mapped private or loopback upstream hosts", () => {
    expect(isPrivateOrLoopbackHost("localhost")).toBe(true);
    expect(isPrivateOrLoopbackHost("0.0.0.0")).toBe(true);
    expect(isPrivateOrLoopbackHost("127.0.0.1")).toBe(true);
    expect(isPrivateOrLoopbackHost("10.0.0.5")).toBe(true);
    expect(isPrivateOrLoopbackHost("172.16.0.1")).toBe(true);
    expect(isPrivateOrLoopbackHost("172.31.255.254")).toBe(true);
    expect(isPrivateOrLoopbackHost("192.168.1.10")).toBe(true);
    expect(isPrivateOrLoopbackHost("169.254.169.254")).toBe(true);
    expect(isPrivateOrLoopbackHost("100.64.12.3")).toBe(true);
    expect(isPrivateOrLoopbackHost("[::1]")).toBe(true);
    expect(isPrivateOrLoopbackHost("fd12:3456:789a::1")).toBe(true);
    expect(isPrivateOrLoopbackHost("fe80::1")).toBe(true);
    expect(isPrivateOrLoopbackHost("[::ffff:127.0.0.1]")).toBe(true);
    expect(isPrivateOrLoopbackHost("::ffff:169.254.169.254")).toBe(true);
    expect(isPrivateOrLoopbackHost("::ffff:0:169.254.169.254")).toBe(true);
    expect(isPrivateOrLoopbackHost("64:ff9b::a00:1")).toBe(true);
    expect(isPrivateOrLoopbackHost("2002:7f00:1::")).toBe(true);
    expect(isPrivateOrLoopbackHost("ff02::1")).toBe(true);
    expect(isPrivateOrLoopbackHost("198.18.0.1")).toBe(true);
    expect(isPrivateOrLoopbackHost("224.0.0.1")).toBe(true);
    expect(isPrivateOrLoopbackHost("metadata.google.internal")).toBe(true);
    expect(isPrivateOrLoopbackHost("metadata.google.internal.")).toBe(true);
    expect(isPrivateOrLoopbackHost("localhost.")).toBe(true);
    expect(isPrivateOrLoopbackHost("printer.local.")).toBe(true);
    expect(isPrivateOrLoopbackHost("[::1].")).toBe(true);

    expect(isPrivateOrLoopbackHost("apexskillrun.com")).toBe(false);
    expect(isPrivateOrLoopbackHost("script.google.com")).toBe(false);
    expect(isPrivateOrLoopbackHost("172.32.0.1")).toBe(false);
    expect(isPrivateOrLoopbackHost("100.128.0.1")).toBe(false);

    const csp = buildCspPolicy({ scriptHashes: [] });
    expect(csp).not.toContain("cdnjs.cloudflare.com");
  });

  it("rejects empty, 1-line, HTML CAPTCHA, or >50%-degraded sheet/prerender payloads", () => {
    expect(validateSheetCsvPayload("", "MENS")).toMatchObject({
      valid: false,
      reason: expect.stringMatching(/empty/i),
    });
    expect(validateSheetCsvPayload("Name,Rank\n", "MENS")).toMatchObject({
      valid: false,
      reason: expect.stringMatching(/fewer than 2/i),
    });
    expect(
      validateSheetCsvPayload("<!DOCTYPE html>\n<html>Captcha</html>", "LIVE"),
    ).toMatchObject({
      valid: false,
      reason: expect.stringMatching(/HTML\/CAPTCHA/i),
    });
    expect(
      validateSheetCsvPayload("Name,Points\nJoey Jepsen,88", "MENS"),
    ).toEqual({ valid: true });

    const validRaw = {
      rM: "Name,Points\nJoey Jepsen,88",
      rF: "Name,Points\nKatie McDonnell,72",
      rLive: "Date,Player,Challenge\n2026-05-01,Joey Jepsen,DENVER RAIL",
      rSet: "Challenge,LVL\nDENVER RAIL,45",
    };

    const healthyComputed = {
      data: Array.from({ length: 23 }, (_, i) => ({
        name: `Player ${i}`,
        pKey: `player${i}`,
      })),
      masterSkillList: Array.from({ length: 130 }, (_, i) => ({
        name: `CHALLENGE ${i}`,
      })),
      kpiStats: { players: 23, challenges: 130, sends: 139, countries: 8 },
    } as unknown as Parameters<typeof validatePrerenderSnapshot>[1];

    expect(
      validatePrerenderSnapshot(validRaw, healthyComputed, null),
    ).toEqual({ ok: true });

    // Below absolute catastrophic floor (<10 real players) must fail ok: false
    const belowFloorComputed = {
      ...healthyComputed,
      data: healthyComputed.data.slice(0, 9),
      kpiStats: { players: 9, challenges: 130, sends: 139, countries: 8 },
    } as unknown as Parameters<typeof validatePrerenderSnapshot>[1];

    expect(
      validatePrerenderSnapshot(validRaw, belowFloorComputed, null),
    ).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/below minimum production floor/i),
    });

    // >50% player regression (23 -> 10) vs previous healthy snapshot must fail ok: false
    const degradedPlayersComputed = {
      ...healthyComputed,
      data: healthyComputed.data.slice(0, 10),
      kpiStats: { players: 10, challenges: 130, sends: 139, countries: 8 },
    } as unknown as Parameters<typeof validatePrerenderSnapshot>[1];

    expect(
      validatePrerenderSnapshot(validRaw, degradedPlayersComputed, healthyComputed),
    ).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/Player count dropped sharply/i),
    });

    // >50% send regression vs previous healthy snapshot must fail ok: false
    const degradedSendsComputed = {
      ...healthyComputed,
      kpiStats: { players: 20, challenges: 130, sends: 60, countries: 8 },
    } as unknown as Parameters<typeof validatePrerenderSnapshot>[1];

    expect(
      validatePrerenderSnapshot(validRaw, degradedSendsComputed, healthyComputed),
    ).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/Send count dropped sharply/i),
    });
  });
});

describe("Geo Utilities", () => {
  it("computes accurate Haversine distance in kilometers", () => {
    expect(computeDistanceKm([40.015, -105.2705], [40.015, -105.2705])).toBeCloseTo(0, 6);
    // Boulder, CO -> Denver, CO (~38–42 km)
    const dist = computeDistanceKm([40.015, -105.2705], [39.7392, -104.9903]);
    expect(dist).toBeGreaterThan(35);
    expect(dist).toBeLessThan(45);
  });
});

describe("OgImageCache LRU & Byte-Cap Eviction", () => {
  it("evicts oldest entries by maxKeys and maxBytes and refreshes LRU on get", () => {
    const cache = new OgImageCache(3, 100);
    cache.set("a", "desc-a", Buffer.alloc(30));
    cache.set("b", "desc-b", Buffer.alloc(30));
    cache.set("c", "desc-c", Buffer.alloc(30));
    expect(cache.stats().keys).toBe(3);

    // Touch "a" so "b" becomes least recently used
    expect(cache.get("a", "desc-a")).not.toBeNull();

    // Adding "d" (30 bytes) exceeds maxKeys (3) and maxBytes (100) -> evicts "b"
    cache.set("d", "desc-d", Buffer.alloc(30));
    expect(cache.get("b", "desc-b")).toBeNull();
    expect(cache.get("a", "desc-a")).not.toBeNull();
    expect(cache.get("c", "desc-c")).not.toBeNull();
    expect(cache.get("d", "desc-d")).not.toBeNull();
    expect(cache.stats().bytes).toBeLessThanOrEqual(100);

    // Oversized item larger than maxBytes is rejected cleanly
    cache.set("huge", "desc-huge", Buffer.alloc(150));
    expect(cache.get("huge", "desc-huge")).toBeNull();
  });
});

describe("Top-10 Rating & Rank Simulator Math", () => {
  it("simulates multi-send Top-10 mean rating upgrades, 10-challenge qualification gate, and displaced scores", () => {
    // 2 sends [50, 60] -> unranked mean 55.0; adding LVL 70 raises mean to 60.0 (+5.0), still < 10 challenges
    const preTenSim = simulateMultiSendRating([50, 60], [70]);
    expect(preTenSim.isQualifiedNow).toBe(false);
    expect(preTenSim.isQualifiedAfter).toBe(false);
    expect(preTenSim.currentRating).toBeCloseTo(55.0, 4);
    expect(preTenSim.projectedRating).toBeCloseTo(60.0, 4);
    expect(preTenSim.ratingDelta).toBeCloseTo(5.0, 4);

    // 9 sends [90..50] -> unranked mean 70.0; adding 10th send (LVL 95) raises mean to 72.5 (+2.5) AND qualifies!
    const qualifyUpSim = simulateMultiSendRating([90, 85, 80, 75, 70, 65, 60, 55, 50], [95]);
    expect(qualifyUpSim.isQualifiedNow).toBe(false);
    expect(qualifyUpSim.isQualifiedAfter).toBe(true);
    expect(qualifyUpSim.currentRating).toBeCloseTo(70.0, 4);
    expect(qualifyUpSim.projectedRating).toBeCloseTo(72.5, 4);
    expect(qualifyUpSim.ratingDelta).toBeCloseTo(2.5, 4);

    // Adding a lower 10th send (LVL 45) qualifies (10 challenges) with true 10-send mean 67.5 (-2.5)
    const qualifySim = simulateMultiSendRating([90, 85, 80, 75, 70, 65, 60, 55, 50], [45]);
    expect(qualifySim.isQualifiedNow).toBe(false);
    expect(qualifySim.isQualifiedAfter).toBe(true);
    expect(qualifySim.currentRating).toBeCloseTo(70.0, 4);
    expect(qualifySim.projectedRating).toBeCloseTo(67.5, 4);
    expect(qualifySim.ratingDelta).toBeCloseTo(-2.5, 4);

    // Full Top-10: [80, 75, 70, 65, 60, 55, 50, 45, 40, 35] -> avg = 57.5
    const fullTop10 = [80, 75, 70, 65, 60, 55, 50, 45, 40, 35];
    const upgradeSim = simulateMultiSendRating(fullTop10, [95, 85]);
    // Replaces 35 and 40 -> sum increases by (95-35) + (85-40) = 105 -> +10.5 avg -> 68.0
    expect(upgradeSim.currentRating).toBeCloseTo(57.5, 4);
    expect(upgradeSim.projectedRating).toBeCloseTo(68.0, 4);
    expect(upgradeSim.ratingDelta).toBeCloseTo(10.5, 4);
    expect(upgradeSim.displacedScores).toEqual([40, 35]);
    expect(upgradeSim.addedPointsTotal).toBe(180);
  });

  it("computes minimum single-send LVL or multi-send count for a target rating", () => {
    const scores = [80, 75, 70, 65, 60, 55, 50, 45, 40, 35]; // avg 57.5, floor 35
    // Target 60.0 -> need +2.5 avg -> +25 pts above 35 -> LVL 60
    const oneSend = computeRequiredSendsForTargetRating(scores, 60.0);
    expect(oneSend.achievableInOneSend).toBe(true);
    expect(oneSend.minSingleSendLvl).toBe(60);

    // Target 70.0 -> need +12.5 avg -> +125 pts; 1 LVL 100 gives +65 -> need 2 LVL 100s (+65 +60 = +125)
    const multiSend = computeRequiredSendsForTargetRating(scores, 70.0);
    expect(multiSend.achievableInOneSend).toBe(false);
    expect(multiSend.minSingleSendLvl).toBeNull();
    expect(multiSend.minSendsAtMaxLvl).toBe(2);
  });
});

describe("OG Mapbox Backdrop Disk Cache, Validation & Circuit Breaker", () => {
  afterEach(() => {
    resetMapboxBackdropCircuitBreaker();
    vi.restoreAllMocks();
  });

  it("validates PNG, JPEG, and WebP magic bytes and rejects HTML/non-WebP RIFF/corrupt buffers", () => {
    const pngBuf = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const jpgBuf = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
    ]);
    const webpBuf = Buffer.from("RIFF\x24\x00\x00\x00WEBPVP8 ", "latin1");
    const wavBuf = Buffer.from("RIFF\x24\x00\x00\x00WAVEfmt ", "latin1");
    const htmlBuf = Buffer.from("<!DOCTYPE html><html>401 Unauthorized</html>");

    expect(detectValidImageMime(pngBuf)).toBe("image/png");
    expect(detectValidImageMime(jpgBuf)).toBe("image/jpeg");
    expect(detectValidImageMime(webpBuf)).toBe("image/webp");
    expect(detectValidImageMime(wavBuf)).toBeNull();
    expect(detectValidImageMime(htmlBuf)).toBeNull();
    expect(detectValidImageMime(Buffer.from([0x89, 0x50]))).toBeNull();
  });

  it("confines OG disk cache file paths and blocks path traversal attempts", () => {
    const cacheDir = "/tmp/asr-og-cache";
    const safe = resolveSafeCacheFilePath(cacheDir, "mb-0123456789abcdef0123.img");
    expect(safe).toBe(path.resolve(cacheDir, "mb-0123456789abcdef0123.img"));
    expect(resolveSafeCacheFilePath(cacheDir, "../etc/passwd")).toBeNull();
    expect(resolveSafeCacheFilePath(cacheDir, "nested/file.img")).toBeNull();
    expect(resolveSafeCacheFilePath(cacheDir, "/etc/passwd")).toBeNull();
    expect(resolveSafeCacheFilePath(cacheDir, "")).toBeNull();
  });

  it("reads persistent disk cache hits without network calls and prunes stale files", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "asr-og-test-"));
    try {
      const coords: [number, number] = [40.015, -105.2705];
      const fileName = getMapboxBackdropCacheFilename(coords[0], coords[1], 13);
      expect(fileName).toMatch(/^mb-[0-9a-f]{20}\.img$/);
      expect(getMapboxBackdropCacheFilename(coords[0], coords[1], 13)).toBe(fileName);
      expect(getMapboxBackdropCacheFilename(51.5072, -0.1276, 13)).not.toBe(fileName);

      const pngBuf = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      ]);
      await fs.writeFile(path.join(tmpDir, fileName), pngBuf);
      await fs.writeFile(path.join(tmpDir, "mb-deadbeefdeadbeef0000.img"), pngBuf);
      await fs.writeFile(path.join(tmpDir, "notes.txt"), "keep");

      const fetchSpy = vi.spyOn(globalThis, "fetch");
      const first = await fetchMapboxBackdropWithMeta(coords, { cacheDir: tmpDir });
      expect(first.source).toBe("disk");
      expect(first.dataUri).toContain("data:image/png;base64,");
      expect(fetchSpy).not.toHaveBeenCalled();

      const second = await fetchMapboxBackdropWithMeta(coords, { cacheDir: tmpDir });
      expect(second.source).toBe("memory");
      expect(fetchSpy).not.toHaveBeenCalled();

      const pruned = await pruneUnusedBackdropCacheFiles(tmpDir, new Set([fileName]));
      expect(pruned).toBe(1);
      const remaining = await fs.readdir(tmpDir);
      expect(remaining).toContain(fileName);
      expect(remaining).toContain("notes.txt");
      expect(remaining).not.toContain("mb-deadbeefdeadbeef0000.img");
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("trips 401/403 auth circuit breaker and skips subsequent Mapbox requests", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("Unauthorized", { status: 401 }));

    const r1 = await fetchMapboxBackdropWithMeta([40.015, -105.2705]);
    expect(r1.dataUri).toBeNull();
    expect(r1.authBlocked).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Different coords must short-circuit without calling fetch again
    const r2 = await fetchMapboxBackdropWithMeta([51.5072, -0.1276]);
    expect(r2.dataUri).toBeNull();
    expect(r2.authBlocked).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

