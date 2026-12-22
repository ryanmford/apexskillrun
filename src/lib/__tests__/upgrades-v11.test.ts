import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  TOUCH_FLICK_MAX_VELOCITY_PX_PER_MS,
  classifyTickerDragStep,
  computePointerFlickVelocity,
  scrubMarqueeOffsetPx,
  wrapMarqueeOffsetPx,
} from "../../components/common/ASRLiveTicker";
import { STREET_SCALE_MIN_ZOOM } from "../../components/ASRMap";
import { syncClientJsonLdTag } from "../asr-seo";
import { shareOrCopyUrl } from "../core-utils";
import {
  matchesChallengeReceipt,
  resolveReceiptStatus,
  stripPendingChallengeSuffix,
  summarizeReceipts,
  type LocalSubmissionReceipt,
} from "../submission-utils";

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
});
