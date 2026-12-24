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
import { syncClientJsonLdTag } from "../asr-seo";
import {
  computeActivityStreaks,
  expandPerfActivityItems,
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
});

