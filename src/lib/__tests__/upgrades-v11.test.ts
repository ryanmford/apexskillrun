import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  TOUCH_FLICK_MAX_VELOCITY_PX_PER_MS,
  buildLiveTickerEntries,
  classifyTickerDragStep,
  computePointerFlickVelocity,
  scrubMarqueeOffsetPx,
  wrapMarqueeOffsetPx,
} from "../../components/common/ASRLiveTicker";
import { STREET_SCALE_MIN_ZOOM } from "../../components/ASRMap";
import {
  computeAchievableUpgradeBand,
  computeChallengeSendImpact,
  computeNextRankUpPlan,
  selectBestOpportunityChallenge,
} from "../asr-client-stats";
import {
  buildChallengeJsonLd,
  buildWebAppJsonLd,
  syncClientJsonLdTag,
} from "../asr-seo";
import { resolveRankListObjectMetric } from "../../components/list/ASRRankList";
import { sortPlayersWithQualificationGate } from "../../components/views/RankingsView";
import { buildMultiStopWalkingUrl } from "../geo-utils";
import {
  computeMinOvertakeTargetRating,
  computeRequiredSendsForTargetRating,
  rankSuggestedChallengesForPlayer,
} from "../../components/inspector/ASRRatingSimulator";
import { getSnapshotHealth } from "../../meta-injector";
import {
  computeActivityStreaks,
  expandPerfActivityItems,
  getCachedDriveVideoAspect,
  recordDriveVideoAspect,
  splitPersonList,
} from "../asr-utils";
import { shareOrCopyUrl } from "../core-utils";
import {
  matchesChallengeReceipt,
  resolveReceiptStatus,
  stripPendingChallengeSuffix,
  summarizeReceipts,
  type LocalSubmissionReceipt,
} from "../submission-utils";
import type { PlayerProfile, SkillData } from "../../types";

describe("Ecosystem Convergence v11 ([SKILL-102]) regression guards", () => {
  describe("ASRLiveTicker 1:1 GPU pixel-modulo scrubbing & split touch/mouse flick physics ([SPEED-137] v2)", () => {
    it("wraps positive, negative, and multi-lap marquee pixel offsets seamlessly in [0, singleSetWidthPx)", () => {
      expect(wrapMarqueeOffsetPx(0, 1200)).toBe(0);
      expect(wrapMarqueeOffsetPx(1250, 1200)).toBe(50);
      expect(wrapMarqueeOffsetPx(-40, 1200)).toBe(1160);
      expect(wrapMarqueeOffsetPx(-2450, 1200)).toBe(1150);
      expect(wrapMarqueeOffsetPx(100, 0)).toBe(0);

      // Dragging right (pixelDeltaX > 0) rewinds smoothly across the 0px loop seam
      expect(scrubMarqueeOffsetPx(20, 50, 1200)).toBe(1170);
      // Dragging left (pixelDeltaX < 0) fast-forwards smoothly across singleSetWidthPx
      expect(scrubMarqueeOffsetPx(1185, -45, 1200)).toBe(30);
    });

    it("classifies drag gestures cleanly between horizontal scrub and vertical scroll passthrough", () => {
      expect(classifyTickerDragStep(3, 4)).toBe("pending");
      expect(classifyTickerDragStep(-12, 4)).toBe("horizontal");
      expect(classifyTickerDragStep(9, 9)).toBe("horizontal");
      expect(classifyTickerDragStep(4, 11)).toBe("vertical");
    });

    it("caps capacitive touch flicks to tail finger velocity (<= 1.65 px/ms) without 1.25x mouse release boost", () => {
      // Simulate a fast 120Hz iPhone swipe with an early spike followed by controlled tail release:
      // tail anchor walks back to t=16 (dt=64ms >= 55ms), giving (110 - 210) / 64 = -1.5625 px/ms (no 1.25x mouse boost)
      const touchSamples = [
        { x: 300, t: 0 },
        { x: 210, t: 16 },
        { x: 150, t: 48 },
        { x: 110, t: 80 },
      ];
      const touchVx = computePointerFlickVelocity(touchSamples, 86, "touch");
      expect(touchVx).toBeLessThan(0);
      expect(Math.abs(touchVx)).toBeLessThanOrEqual(
        TOUCH_FLICK_MAX_VELOCITY_PX_PER_MS,
      );
      expect(Math.abs(touchVx)).toBeCloseTo(100 / 64, 3);

      // Even an extreme finger whip clamps strictly to TOUCH_FLICK_MAX_VELOCITY_PX_PER_MS (1.65)
      const extremeTouch = [
        { x: 360, t: 0 },
        { x: 240, t: 24 },
        { x: 80, t: 56 },
      ];
      expect(
        computePointerFlickVelocity(extremeTouch, 60, "touch"),
      ).toBeCloseTo(-TOUCH_FLICK_MAX_VELOCITY_PX_PER_MS, 4);
    });

    it("filters 1-7px desktop mouse unclick micro-recoil while respecting >= 8px direction reversals and parked hands", () => {
      // Fast leftward mouse throw followed by a 4px rightward microswitch unclick recoil on release
      const recoilSamples = [
        { x: 400, t: 0 },
        { x: 330, t: 24 },
        { x: 250, t: 48 },
        { x: 254, t: 56 }, // +4px unclick recoil (< 8px hysteresis)
      ];
      const vx = computePointerFlickVelocity(recoilSamples, 60, "mouse");
      expect(vx).toBeLessThan(-1.2);

      // Genuine >= 8px reversal rightward before release throws rightward
      const reversedSamples = [
        { x: 400, t: 0 },
        { x: 300, t: 30 },
        { x: 336, t: 54 }, // +36px reversal (>= 8px hysteresis)
      ];
      expect(
        computePointerFlickVelocity(reversedSamples, 58, "mouse"),
      ).toBeGreaterThan(0.8);

      // Fast sweep followed by >= 85ms parked hand drops cleanly in place (0 velocity)
      const parkedSamples = [
        { x: 400, t: 0 },
        { x: 240, t: 40 },
        { x: 239, t: 100 },
        { x: 239, t: 140 },
      ];
      expect(computePointerFlickVelocity(parkedSamples, 145, "mouse")).toBe(0);
    });

    it("keeps sticky :focus-within and unscoped :hover out of marquee CSS", () => {
      const indexCss = fs.readFileSync(
        path.resolve(process.cwd(), "src/index.css"),
        "utf8",
      );
      expect(indexCss).not.toContain(".asr-marquee-region:focus-within");
      expect(indexCss).toContain("@media (hover: hover) and (pointer: fine)");
      expect(indexCss).toContain(".asr-marquee-track");
    });
  });

  describe("Mapbox chrome declutter & street-zoom-gated ScaleControl ([SPEED-136])", () => {
    it("zoom-gates ScaleControl to zoom >= 14 in bottom-right and orders compact attribution to the right of © mapbox", () => {
      expect(STREET_SCALE_MIN_ZOOM).toBe(14);
      const mapCss = fs.readFileSync(
        path.resolve(process.cwd(), "src/components/views/map/map-mapbox.css"),
        "utf8",
      );
      expect(mapCss).toContain(
        ".asr-mapbox-map.asr-map-street-scale:not(.asr-map-br-occluded) .mapboxgl-ctrl-scale",
      );
      expect(mapCss).toContain(".asr-mapbox-map .mapboxgl-ctrl-bottom-right");
      expect(mapCss).toContain("order: 2;");
      expect(mapCss).not.toMatch(
        /a\.mapboxgl-ctrl-logo\s*\{[^}]*transform:\s*scale/s,
      );
    });
  });

  describe("(PENDING) receipt suffix normalization & moderator note preservation", () => {
    const baseChallengeReceipt: LocalSubmissionReceipt = {
      sendId: "CHL-RC1",
      kind: "challenge",
      submittedAt: Date.now() - 60_000,
      playerName: "RYAN FORD",
      challengeName: "CIVIC RAIL (PENDING)",
      division: "M",
      date: "2026-12-20",
      videoUrl: "https://youtu.be/dQw4w9WgXcQ",
    };

    it("strips trailing (PENDING) across matching, status resolution, and summary counts while preserving moderator notes", () => {
      expect(stripPendingChallengeSuffix("CIVIC RAIL (PENDING)")).toBe(
        "CIVIC RAIL",
      );
      expect(stripPendingChallengeSuffix("civic rail   (pending) ")).toBe(
        "civic rail",
      );
      expect(matchesChallengeReceipt(baseChallengeReceipt, "Civic Rail")).toBe(
        true,
      );

      // Pending status preserves remote moderator note without falsely claiming provisional (PENDING) is canonical
      const pendingRes = resolveReceiptStatus(
        baseChallengeReceipt,
        {
          "CHL-RC1": {
            status: "pending",
            challenge: "CIVIC RAIL (PENDING)",
            note: "Checking raw frame rate with setters.",
          },
        },
        false,
      );
      expect(pendingRes).toEqual({
        state: "pending",
        note: "Checking raw frame rate with setters.",
      });

      // Approved status preserves moderator note and upgrades challengeName once (PENDING) is removed
      const approvedRes = resolveReceiptStatus(
        baseChallengeReceipt,
        {
          "CHL-RC1": {
            status: "approved",
            challenge: "CIVIC RAIL",
            note: "Verified 1st send!",
          },
        },
        true,
      );
      expect(approvedRes).toEqual({
        state: "approved",
        challengeName: "CIVIC RAIL",
        note: "Verified 1st send!",
      });

      // summarizeReceipts strips (PENDING) to match skillRunsHistory["CIVIC RAIL"] and tracks rejected receipts
      const rejectedReceipt: LocalSubmissionReceipt = {
        ...baseChallengeReceipt,
        sendId: "CHL-RC2",
        challengeName: "PARK GAP",
      };
      const summary = summarizeReceipts(
        [baseChallengeReceipt, rejectedReceipt],
        {
          "CHL-RC2": {
            status: "rejected",
            note: "Camera cut before landing hold.",
          },
        },
        {
          "CIVIC RAIL": [{ pKey: "ryanford" }],
        },
        {},
      );
      expect(summary.total).toBe(2);
      expect(summary.pending).toBe(0);
      expect(summary.approved).toBe(1);
      expect(summary.rejected).toBe(1);
      expect(summary.latestApprovedName).toBe("CIVIC RAIL");
    });
  });

  describe("Unified shareOrCopyUrl & first-mount syncClientJsonLdTag preservation ([HQ-021])", () => {
    it("handles native Web Share, user cancellation (AbortError), and clipboard fallback cleanly", async () => {
      const origShare = navigator.share;
      const origClipboard = navigator.clipboard;

      try {
        Object.defineProperty(navigator, "share", {
          configurable: true,
          value: vi.fn().mockResolvedValue(undefined),
        });
        await expect(
          shareOrCopyUrl({ title: "ASR", url: "https://apexskillrun.com" }),
        ).resolves.toBe("shared");

        const abortErr = Object.assign(new Error("Cancelled"), {
          name: "AbortError",
        });
        Object.defineProperty(navigator, "share", {
          configurable: true,
          value: vi.fn().mockRejectedValue(abortErr),
        });
        await expect(
          shareOrCopyUrl({ title: "ASR", url: "https://apexskillrun.com" }),
        ).resolves.toBe("aborted");

        Object.defineProperty(navigator, "share", {
          configurable: true,
          value: undefined,
        });
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: { writeText: vi.fn().mockResolvedValue(undefined) },
        });
        await expect(
          shareOrCopyUrl({ title: "ASR", url: "https://apexskillrun.com" }),
        ).resolves.toBe("copied");
      } finally {
        Object.defineProperty(navigator, "share", {
          configurable: true,
          value: origShare,
        });
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: origClipboard,
        });
      }
    });

    it("preserves rich server/prerendered JSON-LD on cold mount while upgrading WebApplication fallbacks and stripping 404s", () => {
      const nodes: Array<{
        attrs: Record<string, string>;
        textContent: string;
        setAttribute: (k: string, v: string) => void;
        getAttribute: (k: string) => string | null;
        remove: () => void;
      }> = [];

      const createMockNode = (
        initialJson: Record<string, unknown>,
        clientAuthored = false,
      ) => {
        const attrs: Record<string, string> = {
          type: "application/ld+json",
          id: "asr-jsonld",
          "data-asr-jsonld": "true",
          ...(clientAuthored ? { "data-asr-jsonld-client": "true" } : {}),
        };
        const node = {
          attrs,
          textContent: JSON.stringify(initialJson),
          setAttribute(k: string, v: string) {
            attrs[k] = v;
          },
          getAttribute(k: string) {
            return k in attrs ? attrs[k] : null;
          },
          remove() {
            const idx = nodes.indexOf(node);
            if (idx !== -1) nodes.splice(idx, 1);
          },
        };
        return node;
      };

      const mockDoc = {
        head: {
          appendChild(node: unknown) {
            nodes.push(node as (typeof nodes)[number]);
            return node;
          },
        },
        querySelector: () => nodes[0] ?? null,
        querySelectorAll: () => nodes,
        createElement: () => createMockNode({}),
      } as unknown as Pick<
        Document,
        "head" | "querySelector" | "querySelectorAll" | "createElement"
      >;

      // 1) Prerendered /challenges/civic-rail carries rich geo/notes JSON-LD without data-asr-jsonld-client
      const richPrerendered = {
        "@context": "https://schema.org",
        "@type": "Place",
        name: "CIVIC RAIL",
        url: "https://apexskillrun.com/challenges/civic-rail",
        description: "Rich prerendered obstacle notes",
      };
      nodes.push(createMockNode(richPrerendered, false));

      // Phase-1 sparse directory mount with preservePrerendered: true MUST NOT downgrade it
      syncClientJsonLdTag(
        mockDoc,
        {
          "@context": "https://schema.org",
          "@type": "Place",
          name: "CIVIC RAIL",
          url: "https://apexskillrun.com/challenges/civic-rail",
          description: "Sparse fallback",
        },
        { preservePrerendered: true },
      );
      expect(JSON.parse(nodes[0].textContent).description).toBe(
        "Rich prerendered obstacle notes",
      );
      expect(nodes[0].getAttribute("data-asr-jsonld-client")).toBeNull();

      // 2) Non-prerendered SPA deep link starting from index.html's fallback WebApplication tag:
      // Phase-1 upgrades WebApplication -> Place (stamping data-asr-jsonld-client="true"), and Phase-2 enriches Place!
      nodes.length = 0;
      nodes.push(
        createMockNode(
          {
            "@context": "https://schema.org",
            "@type": "WebApplication",
            name: "APEX SKILL RUN",
            url: "https://apexskillrun.com/",
          },
          false,
        ),
      );
      syncClientJsonLdTag(
        mockDoc,
        {
          "@context": "https://schema.org",
          "@type": "Place",
          name: "NEW RAIL",
          url: "https://apexskillrun.com/challenges/new-rail",
          description: "Phase 1 sparse",
        },
        { preservePrerendered: true },
      );
      expect(JSON.parse(nodes[0].textContent)["@type"]).toBe("Place");
      expect(nodes[0].getAttribute("data-asr-jsonld-client")).toBe("true");

      // Phase-2 full hydration on the same initial URL enriches the client-authored tag
      syncClientJsonLdTag(
        mockDoc,
        {
          "@context": "https://schema.org",
          "@type": "Place",
          name: "NEW RAIL",
          url: "https://apexskillrun.com/challenges/new-rail",
          description: "Phase 2 full obstacle spec",
        },
        { preservePrerendered: true },
      );
      expect(JSON.parse(nodes[0].textContent).description).toBe(
        "Phase 2 full obstacle spec",
      );

      // 3) Client 404 strips #asr-jsonld immediately
      syncClientJsonLdTag(mockDoc, null);
      expect(nodes).toHaveLength(0);
    });
  });

  describe("iOS PWA Date/Optional containment & Live Ticker spaced person names ([SKILL-106])", () => {
    it("preserves spaces in first/last names on NEW CHALLENGE and SEND ticker entries even when leadSettersNormalized contains spaceless pKeys", () => {
      const { singleEntries } = buildLiveTickerEntries({
        recentFeed: [
          {
            id: "send-1",
            name: "rolandturner",
            skillName: "HONOLULU 6",
            timeString: "2026-12-22",
            videoUrl: "https://youtu.be/dQw4w9WgXcQ",
          },
        ],
        masterSkillList: [
          {
            name: "HONOLULU 6",
            points: 48,
            flag: "🇺🇸",
            city: "HONOLULU",
            country: "UNITED STATES",
            dateSet: "2026-12-22",
            // Exact production SkillData shape: leadSetters is a comma-separated string while leadSettersNormalized is spaceless pKeys
            leadSetters: "Taylor Carpenter, Alex Smith, Jamie Lee",
            leadSettersNormalized: [
              "taylorcarpenter",
              "alexsmith",
              "jamielee",
            ],
            setter: "Taylor Carpenter, Alex Smith, Jamie Lee",
          },
          {
            name: "BOULDER 9",
            points: 62,
            flag: "🇺🇸",
            city: "BOULDER",
            country: "UNITED STATES",
            dateSet: "2026-12-22",
            // Fallback case: only normalized pKeys present on wire, resolved via setterMet / atMet
            leadSettersNormalized: ["ryanford"],
          },
        ],
        atMet: {
          rolandturner: {
            pKey: "rolandturner",
            name: "Roland Turner",
            gender: "M",
            rating: 55,
            sends: 4,
            region: "🇺🇸",
          },
          taylorcarpenter: {
            pKey: "taylorcarpenter",
            name: "Taylor Carpenter",
            gender: "M",
            rating: 61,
            sends: 12,
            region: "🇺🇸",
          },
        },
        setterMet: {
          ryanford: {
            name: "Ryan Ford",
            pKey: "ryanford",
            sets: 15,
            leads: 15,
            assists: 0,
            impact: 180,
            region: "🇺🇸",
          },
        },
      });

      const honoluluSet = singleEntries.find(
        (e) => e.kind === "set" && e.challengeName === "HONOLULU 6",
      );
      expect(honoluluSet).toBeDefined();
      expect(honoluluSet?.personName).toBe("TAYLOR CARPENTER");
      expect(honoluluSet?.extraPersonCount).toBe(2);
      expect(honoluluSet?.personTitle).toBe(
        "Set by Taylor Carpenter, Alex Smith, Jamie Lee",
      );
      expect(honoluluSet?.personFlag).toBe("🇺🇸");

      const boulderSet = singleEntries.find(
        (e) => e.kind === "set" && e.challengeName === "BOULDER 9",
      );
      expect(boulderSet).toBeDefined();
      expect(boulderSet?.personName).toBe("RYAN FORD");

      const sendEntry = singleEntries.find((e) => e.kind === "send");
      expect(sendEntry).toBeDefined();
      expect(sendEntry?.personName).toBe("ROLAND TURNER");
    });

    it("wraps native <input type='date'> in an overflow-clipped container with -webkit-appearance: none across SubmitSendForm and SubmitChallengeForm", () => {
      const indexCss = fs.readFileSync(
        path.resolve(process.cwd(), "src/index.css"),
        "utf8",
      );
      const sendFormSrc = fs.readFileSync(
        path.resolve(
          process.cwd(),
          "src/components/common/submit/SubmitSendForm.tsx",
        ),
        "utf8",
      );
      const challengeFormSrc = fs.readFileSync(
        path.resolve(
          process.cwd(),
          "src/components/common/submit/SubmitChallengeForm.tsx",
        ),
        "utf8",
      );

      expect(indexCss).toContain('input.asr-date-input[type="date"]');
      expect(indexCss).toContain("-webkit-appearance: none;");
      expect(indexCss).toContain("::-webkit-date-and-time-value");

      expect(sendFormSrc).toContain("asr-date-input");
      expect(sendFormSrc).toContain("overflow-hidden rounded-xl border");
      expect(challengeFormSrc).toContain("asr-date-input");
      expect(challengeFormSrc).toContain("overflow-hidden rounded-xl border");
    });
  });

  describe("Secondary-feature audit fixes, pinned Log removal & achievable coach tips ([SKILL-107])", () => {
    it("splits multi-setter credits across commas, '&', '/', and 'and' without mangling names containing 'and'", () => {
      expect(
        splitPersonList("Ryan Ford & Taylor Carpenter / Roland Turner and Ferdinand Anderson"),
      ).toEqual([
        "Ryan Ford",
        "Taylor Carpenter",
        "Roland Turner",
        "Ferdinand Anderson",
      ]);
      expect(
        splitPersonList(["Alex Smith & Jamie Lee", "Chris Doe, Pat Roe"]),
      ).toEqual(["Alex Smith", "Jamie Lee", "Chris Doe", "Pat Roe"]);
    });

    it("recommends achievable nearby challenges close to a 65-rated player's level instead of nearby LVL 90 monsters", () => {
      const rival: PlayerProfile = {
        pKey: "eliterival",
        name: "Elite Rival",
        gender: "M",
        currentRank: 11,
        rank: 11,
        challenges: 14,
        sends: 18,
        pts: 950,
        rating: 68.5, // Needs LVL 96 in 1 send -> unrealistic single-send leap for a 65-rated player
      };
      const player65: PlayerProfile = {
        pKey: "player65",
        name: "Player SixtyFive",
        gender: "M",
        currentRank: 12,
        rank: 12,
        challenges: 10,
        sends: 10,
        pts: 650,
        rating: 65.0,
      };
      // Top-10 scores averaging 65.00, even with one LVL 78 personal-best outlier
      const scores65 = [78, 68, 66, 65, 64, 63, 62, 62, 61, 61];
      const band = computeAchievableUpgradeBand(scores65);
      expect(band.minUpgradeLvl).toBe(62);
      expect(band.sweetSpotLvl).toBe(69);
      expect(band.achievableMaxLvl).toBeLessThanOrEqual(80);

      const rankPlan = computeNextRankUpPlan({
        player: player65,
        divisionPlayers: [rival, player65],
        uniqueScores: scores65,
      });
      expect(rankPlan).not.toBeNull();
      // Even with a LVL 78 outlier, a LVL 96 overtake is capped as multi-step (never a 1-send LVL 90+ target)
      expect(rankPlan?.clearsRivalInOneSend).toBe(false);
      expect(rankPlan?.targetLvl).toBeLessThanOrEqual(75);

      const nearbySkills: SkillData[] = [
        {
          name: "DENVER APEX MONSTER 90",
          points: 90,
          city: "Denver",
          country: "USA",
          // Very close (0.6 km away), plus non-HTTP placeholder demoVideo
          parsedCoords: [39.7395, -104.9905],
          totalAllTimeRuns: 12,
          demoVideo: "TBD",
        },
        {
          name: "DENVER ACHIEVABLE 68",
          points: 68,
          city: "Denver",
          country: "USA",
          // Slightly further (3.2 km away), right in the 65-rated player's sweet spot
          parsedCoords: [39.765, -104.995],
          totalAllTimeRuns: 7,
          firstRunVideoUrl: "N/A",
        },
        {
          name: "PARIS PERFECT 75",
          points: 75,
          city: "Paris",
          country: "France",
          parsedCoords: [48.8566, 2.3522],
          totalAllTimeRuns: 20,
        },
      ];

      const opp = selectBestOpportunityChallenge({
        player: player65,
        masterSkillList: nearbySkills,
        cleared: new Set(),
        uniqueScores: scores65,
        nextRankUp: rankPlan,
        effectiveCoords: [39.7392, -104.9903],
      });

      expect(opp).not.toBeNull();
      expect(opp?.skill.name).toBe("DENVER ACHIEVABLE 68");
      expect(opp?.geoSource).toBe("nearby");
      expect(opp?.lvl).toBe(68);
      // Non-HTTP "N/A" video placeholder is stripped to null
      expect(opp?.videoUrl).toBeNull();
    });

    it("preserves inaugural firstDate months in activity streaks when a challenge is re-sent in a later month", () => {
      // Sent Challenge A in Oct 2026 and re-sent it in Dec 2026 (which updates `date` to Dec while preserving `firstDate` = Oct),
      // plus sent Challenge B in Nov 2026 -> uninterrupted 3-month Oct-Nov-Dec streak!
      const perfs = [
        {
          label: "CIVIC RAIL",
          date: "2026-12-15",
          firstDate: "2026-10-10",
          sendCount: 2,
          skillPoints: 55,
        },
        {
          label: "PARK WALL",
          date: "2026-11-12",
          firstDate: "2026-11-12",
          sendCount: 1,
          skillPoints: 48,
        },
      ];

      const expandedOnce = expandPerfActivityItems(perfs);
      expect(expandedOnce).toHaveLength(3);
      // Idempotent when called again downstream inside charts/streak helpers
      expect(expandPerfActivityItems(expandedOnce)).toHaveLength(3);

      const streaks = computeActivityStreaks(
        perfs,
        new Date("2026-12-23T12:00:00Z"),
      );
      expect(streaks.activeMonths).toBe(3);
      expect(streaks.currentMonthStreak).toBe(3);
      expect(streaks.bestMonthStreak).toBe(3);
      expect(streaks.sendsYear).toBe(3);

      // Also expands 3+ repeat sends across 3 months when skillRunsHistory is supplied
      const threeMonthPerfs = [
        {
          label: "CIVIC RAIL",
          date: "2026-12-15",
          firstDate: "2026-10-10",
          sendCount: 3,
        },
      ];
      const expandedFromHistory = expandPerfActivityItems(threeMonthPerfs, {
        pKey: "ryanford",
        skillRunsHistory: {
          "CIVIC RAIL": [
            { pKey: "ryanford", date: "2026-10-10" },
            { pKey: "ryanford", date: "2026-11-14" },
            { pKey: "ryanford", date: "2026-12-15" },
          ],
        },
      });
      expect(expandedFromHistory).toHaveLength(3);
      const historyStreaks = computeActivityStreaks(
        expandedFromHistory,
        new Date("2026-12-23T12:00:00Z"),
      );
      expect(historyStreaks.currentMonthStreak).toBe(3);
    });

    it("enforces chronological tiebreaker #4 on simulated future sends, removes Log from HomePinnedCard, and strips conflicting w-full on inline timestamp inputs", () => {
      // Exact rating + pts + sends tie places a future simulated send behind an earlier-dated rival (#2, not #1)
      const existingPeer: PlayerProfile = {
        pKey: "pioneer",
        name: "Pioneer One",
        gender: "M",
        currentRank: 1,
        challenges: 10,
        sends: 11,
        pts: 610,
        rating: 60.0,
        latestRunDate: new Date("2026-06-01T00:00:00Z"),
      };
      const challenger: PlayerProfile = {
        pKey: "challenger",
        name: "Challenger Two",
        gender: "M",
        currentRank: 2,
        challenges: 10,
        sends: 10,
        pts: 550,
        rating: 55.0,
        latestRunDate: new Date("2026-07-01T00:00:00Z"),
      };
      // Challenger has [60x9, 10] (sum 550, rating 55.0). Sending LVL 60 gives Top-10 [60x10] -> rating 60.0, pts 610, sends 11 (exact 3-way tie with Pioneer!)
      const impact = computeChallengeSendImpact({
        player: challenger,
        divisionPool: [existingPeer, challenger],
        cleared: new Set(),
        uniqueScores: [60, 60, 60, 60, 60, 60, 60, 60, 60, 10],
        challengeName: "TIE CHALLENGE 60",
        challengeLvl: 60,
      });
      expect(impact?.projectedRank).toBe(2);

      const pinnedCardSrc = fs.readFileSync(
        path.resolve(
          process.cwd(),
          "src/components/views/home/HomePinnedCard.tsx",
        ),
        "utf8",
      );
      expect(pinnedCardSrc).not.toContain("openSubmitModal");
      expect(pinnedCardSrc).not.toContain("Log send on");

      const videoFieldSrc = fs.readFileSync(
        path.resolve(
          process.cwd(),
          "src/components/common/submit/VideoProofField.tsx",
        ),
        "utf8",
      );
      expect(videoFieldSrc).toContain(
        'inputCls.replace(/\\b(w-full|min-h-\\[[^\\]]+\\]|px-\\S+|py-\\S+)\\b/g, "")',
      );
    });

    it("enforces SKILL-108 anti-crop KPI labels, 1-line Top-10 rating prompt, unified Pinned Profile target card, and Pinned Profile copy", () => {
      const pinnedCardSrc = fs.readFileSync(
        path.resolve(
          process.cwd(),
          "src/components/views/home/HomePinnedCard.tsx",
        ),
        "utf8",
      );
      expect(pinnedCardSrc).toContain("<span>Pinned Profile</span>");
      expect(pinnedCardSrc).not.toContain("Pinned Record");
      expect(pinnedCardSrc).not.toContain("Lowest Top-10 score");
      expect(pinnedCardSrc).toContain("raises Rating");
      expect(pinnedCardSrc).toContain(
        "mt-3 rounded-xl border overflow-hidden divide-y",
      );

      const globalSearchSrc = fs.readFileSync(
        path.resolve(
          process.cwd(),
          "src/components/common/ASRGlobalSearch.tsx",
        ),
        "utf8",
      );
      expect(globalSearchSrc).toContain('section: "Pinned Profile"');
      expect(globalSearchSrc).not.toContain("Pinned Record");

      const playerDetailsSrc = fs.readFileSync(
        path.resolve(
          process.cwd(),
          "src/components/inspector/PlayerDetails.tsx",
        ),
        "utf8",
      );
      expect(playerDetailsSrc).toContain('"Pinned Profile"');
      expect(playerDetailsSrc).not.toContain("Pinned Record");

      const primitivesSrc = fs.readFileSync(
        path.resolve(
          process.cwd(),
          "src/components/common/ASRPrimitives.tsx",
        ),
        "utf8",
      );
      // Ensure CompactKpiStrip never pairs inline-flex + truncate on KPI labels
      expect(primitivesSrc).not.toContain(
        "inline-flex items-center gap-1 max-w-full truncate",
      );
      expect(primitivesSrc).toContain("whitespace-normal break-keep");
    });
  });

  describe("Sub-100ms latency, Frame-0 Drive aspect cache & high-frequency loop polish ([SKILL-110])", () => {
    it("shares cached Google Drive aspect orientation across /file/d/ and /open?id= URL variants", () => {
      const viewUrl =
        "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view?usp=sharing";
      const openUrl =
        "https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz012345";

      expect(getCachedDriveVideoAspect(viewUrl)).toBeNull();
      expect(recordDriveVideoAspect(viewUrl, 360, 640)).toBe("portrait");
      expect(getCachedDriveVideoAspect(viewUrl)).toBe("portrait");
      expect(getCachedDriveVideoAspect(openUrl)).toBe("portrait");

      // Non-Drive URLs are ignored cleanly
      expect(
        recordDriveVideoAspect("https://youtu.be/dQw4w9WgXcQ", 1280, 720),
      ).toBeNull();
    });

    it("enforces synchronous entity detail kickoff, sticky rankings table header without backdrop-blur, and 3-clip spotlight queue", () => {
      const derivedSrc = fs.readFileSync(
        path.resolve(process.cwd(), "src/hooks/useDerivedData.tsx"),
        "utf8",
      );
      expect(derivedSrc).toContain("fetchChallengeDetail(rawEntityName)");
      expect(derivedSrc).toContain("fetchPlayerDetail(targetPlayerKey)");

      const tableSrc = fs.readFileSync(
        path.resolve(process.cwd(), "src/components/list/ASRDataTable.tsx"),
        "utf8",
      );
      expect(tableSrc).toContain("sticky top-[var(--asr-header-h,56px)] z-20");
      expect(tableSrc).not.toContain("backdrop-blur");

      const spotlightsSrc = fs.readFileSync(
        path.resolve(
          process.cwd(),
          "src/components/views/home/HomeSpotlights.tsx",
        ),
        "utf8",
      );
      expect(spotlightsSrc).toContain("spotlightQueue");
    });
  });

  describe("Precision bug fixes, field GPS, simulator tiebreakers, proxy compression & SSR JSON-LD ([SKILL-111])", () => {
    it("resolves ASRRankList metrics by valueLabel so SkillData rows show sends under SENDS and points under LVL", () => {
      const challengeRow = {
        name: "CIVIC RAIL",
        points: 74,
        sends: 6,
        value: 6,
      };
      expect(resolveRankListObjectMetric(challengeRow, "SENDS")).toBe(6);
      expect(resolveRankListObjectMetric(challengeRow, "LVL")).toBe(74);
      expect(resolveRankListObjectMetric(challengeRow, "LEVEL")).toBe(74);
      expect(
        resolveRankListObjectMetric({ sets: 12, impact: 145, leads: 9 }, "SETS"),
      ).toBe(12);
      expect(
        resolveRankListObjectMetric({ sets: 12, impact: 145, leads: 9 }, "LEADS"),
      ).toBe(9);
      expect(
        resolveRankListObjectMetric({ sets: 12, impact: 145, leads: 9 }, "IMPACT"),
      ).toBe(145);
      expect(
        resolveRankListObjectMetric({ firstSends: 4, sends: 19 }, "1ST SENDS"),
      ).toBe(4);
    });

    it("formats Session Circuit Field Mode walking URLs strictly as [lat, lng] with optional user GPS origin", () => {
      const withOrigin = buildMultiStopWalkingUrl(
        [39.7392, -104.9903],
        [[40.015, -105.2705]],
      );
      expect(withOrigin).toContain("origin=39.739200%2C-104.990300");
      expect(withOrigin).toContain("destination=40.015000%2C-105.270500");
      // Must never emit longitude (-105.270500) as latitude first
      expect(withOrigin).not.toContain("destination=-105.2705");

      const queuePanelSrc = fs.readFileSync(
        path.resolve(
          process.cwd(),
          "src/components/views/map/SessionQueuePanel.tsx",
        ),
        "utf8",
      );
      expect(queuePanelSrc).toContain("buildMultiStopWalkingUrl(userLocation, [stopCoords])");
      expect(queuePanelSrc).toContain("circuitVideoQueue");
    });

    it("enforces chronological tiebreaker #4 across pts, sends, and firstSends sorts in RankingsView", () => {
      const laterAlpha: PlayerProfile = {
        pKey: "aaronalpha",
        name: "Aaron Alpha",
        gender: "M",
        challenges: 10,
        sends: 12,
        firstSends: 3,
        pts: 620,
        rating: 62.0,
        latestRunDate: new Date("2026-08-15T00:00:00Z"),
      };
      const earlierZeta: PlayerProfile = {
        pKey: "zoezeta",
        name: "Zoe Zeta",
        gender: "M",
        challenges: 10,
        sends: 12,
        firstSends: 3,
        pts: 620,
        rating: 62.0,
        latestRunDate: new Date("2026-05-01T00:00:00Z"),
      };

      for (const sortKey of ["pts", "sends", "firstSends"] as const) {
        const sorted = sortPlayersWithQualificationGate(
          [laterAlpha, earlierZeta],
          sortKey,
          "desc",
        );
        expect(sorted[0].pKey).toBe("zoezeta");
        expect(sorted[1].pKey).toBe("aaronalpha");
        expect(sorted[0].currentRank).toBe(1);
        expect(sorted[1].currentRank).toBe(1);
      }
    });

    it("computes tiebreaker-exact rank presets without +1 LVL overshoot and prioritizes nearby/home-region challenges in ASRRatingSimulator", () => {
      // 10 sends of LVL 50 -> rating 50.00, pts 500. Peer has rating 51.00, pts 505.
      // Sending LVL 60 raises Top-10 mean to exact 51.00 AND raises pts to 560 > 505, overtaking peer without needing 51.01 (LVL 61)!
      const scores = Array.from({ length: 10 }, () => 50);
      const targetPreset = computeMinOvertakeTargetRating(scores, 500, 10, {
        rating: 51.0,
        pts: 505,
        sends: 10,
      });
      expect(targetPreset).toBe(51.0);
      const plan = computeRequiredSendsForTargetRating(scores, targetPreset!);
      expect(plan.minSingleSendLvl).toBe(60);

      const pool: SkillData[] = [
        {
          name: "TOKYO POPULAR 55",
          points: 55,
          city: "Tokyo",
          country: "Japan",
          parsedCoords: [35.6762, 139.6503],
          totalAllTimeRuns: 45,
        },
        {
          name: "DENVER HOME CITY 56",
          points: 56,
          city: "Denver",
          country: "USA",
          parsedCoords: [39.7392, -104.9903],
          totalAllTimeRuns: 4,
        },
        {
          name: "BOULDER NEARBY GPS 57",
          points: 57,
          city: "Boulder",
          country: "USA",
          parsedCoords: [40.015, -105.2705],
          totalAllTimeRuns: 3,
        },
      ];

      // With GPS in Boulder, both Boulder (0 km) and Denver (~39 km) are <= 150 km (Tier 0), ordered by smallest (lvl - minLvl)
      const withGps = rankSuggestedChallengesForPlayer(pool, {
        clearedUpperSet: new Set(),
        minLvl: 55,
        is2026: false,
        userLocation: [40.015, -105.2705],
        player: { location: "Denver, USA", countryName: "USA" },
      });
      expect(withGps.map((c) => c.name)).toEqual([
        "DENVER HOME CITY 56",
        "BOULDER NEARBY GPS 57",
        "TOKYO POPULAR 55",
      ]);

      // Without GPS, player's home city (Denver) -> home country (Boulder, USA) -> global (Tokyo)
      const withoutGps = rankSuggestedChallengesForPlayer(pool, {
        clearedUpperSet: new Set(),
        minLvl: 55,
        is2026: false,
        userLocation: null,
        player: { city: "Denver", countryName: "USA" },
      });
      expect(withoutGps.map((c) => c.name)).toEqual([
        "DENVER HOME CITY 56",
        "BOULDER NEARBY GPS 57",
        "TOKYO POPULAR 55",
      ]);
    });

    it("formats Challenge JSON-LD length and elevation as discrete integers and includes sends AchieveAction in WebApplication JSON-LD", () => {
      const challengeLd = buildChallengeJsonLd("https://apexskillrun.com", {
        name: "CIVIC RAIL",
        slug: "civic-rail",
        points: 68,
        length: 14.2,
        elevation: -2.7,
      });
      const props = challengeLd.additionalProperty as Array<{
        name: string;
        value: unknown;
      }>;
      expect(props.find((p) => p.name === "Length")?.value).toBe(14);
      expect(props.find((p) => p.name === "Elevation")?.value).toBe(-3);

      const webAppLd = buildWebAppJsonLd("https://apexskillrun.com", {
        totalAthletes: 25,
        totalSkills: 140,
        sends: 310,
      });
      const interactions = webAppLd.interactionStatistic as Array<{
        interactionType: string;
        userInteractionCount: number;
      }>;
      expect(
        interactions.find((i) => i.interactionType.endsWith("AchieveAction"))
          ?.userInteractionCount,
      ).toBe(310);
      expect(typeof getSnapshotHealth().sends).toBe("number");
    });

    it("verifies RegionDetails, HomePinnedCard, SkillDetails, SubmitChallengeForm, ASRWallOfFame, useASRData, and data-routes wiring", () => {
      const regionSrc = fs.readFileSync(
        path.resolve(process.cwd(), "src/components/inspector/RegionDetails.tsx"),
        "utf8",
      );
      expect(regionSrc).toContain("UNRANKED_DIVIDER_LABEL");
      expect(regionSrc).toContain('if (snapshotKind === "directory")');

      const pinnedSrc = fs.readFileSync(
        path.resolve(process.cwd(), "src/components/views/home/HomePinnedCard.tsx"),
        "utf8",
      );
      expect(pinnedSrc).toContain("expandPerfActivityItems(playerPerfs");
      expect(pinnedSrc).toContain("targetVideoQueue");

      const skillSrc = fs.readFileSync(
        path.resolve(process.cwd(), "src/components/inspector/SkillDetails.tsx"),
        "utf8",
      );
      expect(skillSrc).toContain("r.pKey && atMet?.[r.pKey]?.name");

      const submitFormSrc = fs.readFileSync(
        path.resolve(
          process.cwd(),
          "src/components/common/submit/SubmitChallengeForm.tsx",
        ),
        "utf8",
      );
      expect(submitFormSrc).toContain("firstSender.trim().length >= 2");
      expect(submitFormSrc).toContain("min-w-[40px] min-h-[40px]");

      const hofSrc = fs.readFileSync(
        path.resolve(process.cwd(), "src/components/views/ASRWallOfFame.tsx"),
        "utf8",
      );
      expect(hofSrc).toContain("isHydratingActivityBoards");
      expect(hofSrc).toContain("* 10+ CHALLENGES TO QUALIFY (CAREER BOARDS)");

      const dataHookSrc = fs.readFileSync(
        path.resolve(process.cwd(), "src/hooks/useASRData.ts"),
        "utf8",
      );
      expect(dataHookSrc).toContain("clearSyncEtagHint()");
      expect(dataHookSrc).toContain('consumePrimedSnapshot("api-full")');

      const dataRoutesSrc = fs.readFileSync(
        path.resolve(process.cwd(), "server/routes/data-routes.ts"),
        "utf8",
      );
      expect(dataRoutesSrc).toContain('"text/csv; charset=utf-8"');
      expect(dataRoutesSrc).toContain("`\"sheet-${gid}-${hash}\"`");
    });
  });
});
