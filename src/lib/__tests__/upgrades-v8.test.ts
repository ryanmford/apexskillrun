import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, beforeEach } from "vitest";
import { computeNextRankUpPlan } from "../asr-client-stats";
import {
  buildChallengeCalloutCopy,
  buildChallengeCalloutUrl,
  parseCalloutParams,
  sanitizeCalloutName,
} from "../callout-link";
import { buildSitemapXml } from "../asr-seo";
import { detectValidImageMime, renderOgPngBuffer } from "../asr-og";
import { useAppStore } from "../../store/useAppStore";
import type { PlayerProfile } from "../../types";

function makePlayer(overrides: Partial<PlayerProfile> & { name: string }): PlayerProfile {
  return {
    pKey: overrides.name.toLowerCase().replace(/\s+/g, ""),
    gender: "M",
    rating: 50,
    pts: 500,
    sends: 10,
    challenges: 10,
    currentRank: 1,
    ...overrides,
  } as PlayerProfile;
}

describe("Ecosystem Convergence v8 — OG Font Integrity, Next Rank Up, Callouts, Video Queue, Sitemap & Boot Watchdog", () => {
  it("renders a valid Satori OG PNG using bundled @fontsource/* .woff buffers (SPEED-126 guard)", async () => {
    const pkgJson = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), "package.json"), "utf-8"),
    );
    const allDeps = {
      ...(pkgJson.dependencies || {}),
      ...(pkgJson.devDependencies || {}),
    };
    expect(allDeps["@fontsource/inter"]).toBeTruthy();
    expect(allDeps["@fontsource/space-grotesk"]).toBeTruthy();
    expect(allDeps["@fontsource/jetbrains-mono"]).toBeTruthy();

    const png = await renderOgPngBuffer({
      title: "APEX SKILL RUN",
      desc: "OG FONT INTEGRITY TEST",
      stats: [{ value: "100", label: "CHALLENGES" }],
      skipMapbox: true,
    });
    expect(png.byteLength).toBeGreaterThan(2000);
    expect(detectValidImageMime(png)).toBe("image/png");
  });

  describe("computeNextRankUpPlan (Skill Run Top-10 Rating math)", () => {
    it("computes an exact 1-send LVL target to overtake the next rival when reachable", () => {
      const rival = makePlayer({
        name: "Rival One",
        currentRank: 4,
        rating: 52.3,
        pts: 523,
      });
      const player = makePlayer({
        name: "Challenger Five",
        currentRank: 5,
        rating: 50.0,
        pts: 500,
      });
      // Top-10 scores: 10x LVL 50 -> sum 500, floor 50, max 50.
      // Replacing 50 with L gives (450 + L) / 10. Need > 52.3 -> L >= 74 (52.40).
      // Wait: realisticMaxLvl = max(50+15, 50+10) = 65 -> 74 exceeds realistic ceiling!
      // Let's test a close rival (51.0 -> needs LVL 61 <= 65).
      const closeRival = makePlayer({
        name: "Close Rival",
        currentRank: 4,
        rating: 51.0,
        pts: 510,
      });
      const plan = computeNextRankUpPlan({
        player,
        divisionPlayers: [closeRival, player],
        uniqueScores: Array(10).fill(50),
      });

      expect(plan).not.toBeNull();
      expect(plan!.rivalName).toBe("Close Rival");
      expect(plan!.rivalRank).toBe(4);
      expect(plan!.clearsRivalInOneSend).toBe(true);
      expect(plan!.minLvlToOvertake).toBe(61);
      expect(plan!.targetLvl).toBe(61);
      expect(plan!.projectedRatingAfterTarget).toBeCloseTo(51.1, 4);
      expect(plan!.projectedRatingGain).toBeCloseTo(1.1, 4);

      // Far rival (> +15 LVL ceiling) falls back to a calibrated 1st-step target
      const farPlan = computeNextRankUpPlan({
        player,
        divisionPlayers: [rival, player],
        uniqueScores: Array(10).fill(50),
      });
      expect(farPlan).not.toBeNull();
      expect(farPlan!.clearsRivalInOneSend).toBe(false);
      expect(farPlan!.minLvlToOvertake).toBe(74);
      expect(farPlan!.targetLvl).toBe(60); // playerMax(50) + 10
      expect(farPlan!.remainingGapAfterTarget).toBeGreaterThan(0);
    });

    it("returns null for #1 ranked players or unranked (<10 unique challenges) players", () => {
      const top1 = makePlayer({ name: "Rank One", currentRank: 1, rating: 85 });
      const top2 = makePlayer({ name: "Rank Two", currentRank: 2, rating: 80 });
      expect(
        computeNextRankUpPlan({
          player: top1,
          divisionPlayers: [top1, top2],
          uniqueScores: Array(10).fill(85),
        }),
      ).toBeNull();

      const unranked = makePlayer({
        name: "Rookie",
        currentRank: "UR" as unknown as number,
        challenges: 6,
        rating: 40,
      });
      expect(
        computeNextRankUpPlan({
          player: unranked,
          divisionPlayers: [top1, unranked],
          uniqueScores: Array(6).fill(40),
        }),
      ).toBeNull();
    });
  });

  describe("Friend Callout deep links (?callout=&lvl=)", () => {
    it("builds and parses canonical callout URLs without colliding with ?challenge=", () => {
      const url = buildChallengeCalloutUrl({
        challengeName: "DENVER 12",
        callerName: "Ryan Ford",
        lvl: 64,
        origin: "https://apexskillrun.com",
      });
      const parsedUrl = new URL(url);
      expect(parsedUrl.pathname).toBe("/challenges/denver-12");
      expect(parsedUrl.searchParams.has("challenge")).toBe(false);
      expect(parsedUrl.searchParams.get("callout")).toBe("Ryan Ford");
      expect(parsedUrl.searchParams.get("lvl")).toBe("64");

      const payload = parseCalloutParams(parsedUrl.searchParams);
      expect(payload).toEqual({ callerName: "Ryan Ford", lvl: 64 });

      const copy = buildChallengeCalloutCopy({
        challengeName: "DENVER 12",
        callerName: "Ryan Ford",
        lvl: 64,
      });
      expect(copy).toContain("Ryan Ford sent DENVER 12 (LVL 64). Your turn.");
    });

    it("sanitizes unsafe characters and rejects out-of-range LVL bounds", () => {
      expect(sanitizeCalloutName("  <script>\u0007Alex\n  Lee  ")).toBe("script Alex Lee");
      const params = new URLSearchParams("callout=Alex&lvl=999");
      expect(parseCalloutParams(params)).toEqual({ callerName: "Alex", lvl: null });
      expect(parseCalloutParams(new URLSearchParams("lvl=50"))).toBeNull();
    });
  });

  describe("useAppStore in-modal video clip queue", () => {
    beforeEach(() => {
      useAppStore.getState().closeVideo();
    });

    it("opens, steps forward/backward with wrap-around, selects by index, and clears on close", () => {
      const queue = [
        { url: "https://youtu.be/aaaaaaaaaaa", title: "CLIP A", subtitle: "2026-01-01" },
        { url: "https://youtu.be/bbbbbbbbbbb", title: "CLIP B", subtitle: "2026-01-02" },
        { url: "https://youtu.be/ccccccccccc", title: "CLIP C", subtitle: "2026-01-03" },
      ];
      useAppStore.getState().openVideo(queue[1].url, queue[1].title, queue, 1);
      expect(useAppStore.getState().playingVideoQueue).toHaveLength(3);
      expect(useAppStore.getState().playingVideoQueueIndex).toBe(1);
      expect(useAppStore.getState().playingVideoUrl).toBe(queue[1].url);

      useAppStore.getState().stepVideoQueue(1);
      expect(useAppStore.getState().playingVideoQueueIndex).toBe(2);
      expect(useAppStore.getState().playingVideoTitle).toBe("CLIP C");

      useAppStore.getState().stepVideoQueue(1);
      expect(useAppStore.getState().playingVideoQueueIndex).toBe(0);
      expect(useAppStore.getState().playingVideoTitle).toBe("CLIP A");

      useAppStore.getState().stepVideoQueue(-1);
      expect(useAppStore.getState().playingVideoQueueIndex).toBe(2);

      useAppStore.getState().selectVideoQueueIndex(1);
      expect(useAppStore.getState().playingVideoUrl).toBe(queue[1].url);

      useAppStore.getState().closeVideo();
      expect(useAppStore.getState().playingVideoUrl).toBeNull();
      expect(useAppStore.getState().playingVideoQueue).toEqual([]);
      expect(useAppStore.getState().playingVideoQueueIndex).toBe(0);
    });
  });

  describe("buildSitemapXml per-route <lastmod>", () => {
    it("emits validated YYYY-MM-DD lastmod tags and stays compatible with plain string URLs", () => {
      const xml = buildSitemapXml([
        "https://apexskillrun.com/",
        { loc: "https://apexskillrun.com/challenges/denver-1", lastmod: "2026-05-14" },
        { loc: "https://apexskillrun.com/players/test", lastmod: "not-a-date" },
      ]);
      expect(xml).toContain("<loc>https://apexskillrun.com/</loc></url>");
      expect(xml).toContain(
        "<loc>https://apexskillrun.com/challenges/denver-1</loc><lastmod>2026-05-14</lastmod></url>",
      );
      expect(xml).not.toContain("not-a-date");
    });
  });

  describe("Boot watchdog & Vite HMR WS shim guards", () => {
    it("keeps pre-hydration boot watchdog in index.html and NO_WS_VITE_CLIENT_SHIM in vite.config.ts", () => {
      const indexHtml = fs.readFileSync(
        path.resolve(process.cwd(), "index.html"),
        "utf-8",
      );
      expect(indexHtml).toContain("__asrMarkMounted");
      expect(indexHtml).toContain("asr_boot_recover_ts");
      expect(indexHtml).toContain("data-asr-boot-fallback");

      const viteConfig = fs.readFileSync(
        path.resolve(process.cwd(), "vite.config.ts"),
        "utf-8",
      );
      expect(viteConfig).toContain("NO_WS_VITE_CLIENT_SHIM");
      expect(viteConfig).toContain("/@vite/client");
      expect(viteConfig).toContain("ws: false");
      expect(viteConfig).toContain("mp4|webm|mov|m4v");
    });
  });

  describe("HomeHero cross-browser & iPhone PWA video playback guards", () => {
    it("enforces post-mount syncPlayback, autoPlay, synchronous WebKit muted/playsinline attrs, non-zero active opacity, and no 3g false-positive block", () => {
      const heroSrc = fs.readFileSync(
        path.resolve(
          process.cwd(),
          "src/components/views/home/HomeHero.tsx",
        ),
        "utf-8",
      );

      // Must include autoPlay on active <video> AND re-run syncPlayback when `showVideos` mounts the element
      expect(heroSrc).toContain("autoPlay={isActive}");
      expect(heroSrc).toMatch(
        /useEffect\(\s*\(\)\s*=>\s*\{[\s\S]*?syncPlayback\(\);[\s\S]*?\},\s*\[[\s\S]*?showVideos[\s\S]*?activeSrc[\s\S]*?activeSlot[\s\S]*?\]/,
      );

      // Must synchronously enforce muted + playsinline + webkit-playsinline DOM attributes for iOS WKWebView / React
      expect(heroSrc).toContain("el.defaultMuted = true");
      expect(heroSrc).toContain('el.setAttribute("muted", "")');
      expect(heroSrc).toContain('el.setAttribute("playsinline", "")');
      expect(heroSrc).toContain('el.setAttribute("webkit-playsinline", "")');

      // Must never suppress video on Chromium's high-RTT "3g" heuristic
      expect(heroSrc).not.toContain('effectiveType === "3g"');

      // Active <video> must mount at opacity-100 (with poster layered above until first frame) so WebKit never throttles opacity:0 media
      expect(heroSrc).not.toContain('? "opacity-100"\n                        : "opacity-0 pointer-events-none"');
      expect(heroSrc).toContain('isActive\n                        ? "z-[2] opacity-100');

      // Must recover across iPhone PWA app-switch / BFCache / transient pause events
      expect(heroSrc).toContain('window.addEventListener("pageshow"');
      expect(heroSrc).toContain("onCanPlay={() => handleSlotCanPlay(slot)}");
      expect(heroSrc).toContain("onPause={(e) => handleSlotPause(slot, e)}");
    });
  });
});
