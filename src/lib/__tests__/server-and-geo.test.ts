import { describe, it, expect } from "vitest";
import {
  escapeHtml,
  getSafeHostFromHeaders,
  isValidSheetGid,
} from "../server-utils";
import { computeDistanceKm, isSignificantGpsMove } from "../geo-utils";
import { OgImageCache } from "../asr-og";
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

  it("extracts safe hostnames from proxy headers and rejects host injection", () => {
    expect(
      getSafeHostFromHeaders("apexskillrun.com, evil.com", undefined),
    ).toBe("apexskillrun.com");
    expect(getSafeHostFromHeaders(undefined, "localhost:3000")).toBe("localhost:3000");
    expect(
      getSafeHostFromHeaders(undefined, "evil.com/path?foo=bar", "fallback.test"),
    ).toBe("fallback.test");
    expect(getSafeHostFromHeaders(undefined, undefined, "fallback.test")).toBe("fallback.test");
  });

  it("validates Google Sheet GIDs strictly as digits", () => {
    expect(isValidSheetGid("0")).toBe(true);
    expect(isValidSheetGid("1234567890")).toBe(true);
    expect(isValidSheetGid("")).toBe(false);
    expect(isValidSheetGid("123;rm -rf")).toBe(false);
    expect(isValidSheetGid("123456789012345678901")).toBe(false);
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

  it("detects significant GPS moves above threshold", () => {
    expect(isSignificantGpsMove(null, [40.0, -105.0])).toBe(true);
    expect(isSignificantGpsMove([40.0, -105.0], [40.00001, -105.00001], 0.01)).toBe(false);
    expect(isSignificantGpsMove([40.0, -105.0], [40.001, -105.0], 0.01)).toBe(true);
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
  it("simulates multi-send Top-10 rating upgrades, qualification gate, and displaced scores", () => {
    // 2 sends -> unranked; adding 1 send qualifies
    const unrankedSim = simulateMultiSendRating([50, 60], [70]);
    expect(unrankedSim.isQualifiedNow).toBe(false);
    expect(unrankedSim.isQualifiedAfter).toBe(true);
    expect(unrankedSim.projectedRating).toBeCloseTo(60, 4);
    expect(unrankedSim.ratingDelta).toBeCloseTo(5, 4);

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
