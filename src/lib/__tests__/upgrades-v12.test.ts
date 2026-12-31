// @vitest-environment happy-dom
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  extractCoordsFromMapsUrl,
  isIsoDateArtifactOceanCoords,
  parseAndFormatCoordinates,
} from "../submission-utils";
import { shouldPromoteDisplayName } from "../asr-data";
import { splitPersonList } from "../asr-utils";
import { buildWebAppJsonLd } from "../asr-seo";
import { shouldPreventNativePageZoom } from "../../hooks/useTouchZoomPolicy";
import { useAppStore } from "../../store/useAppStore";
import { SlidingWindowRateLimiter } from "../../../server/rate-limit";

function collectSourceFiles(dir: string, extFilter: (file: string) => boolean): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "__tests__" || entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectSourceFiles(full, extFilter));
    } else if (entry.isFile() && extFilter(full)) {
      out.push(full);
    }
  }
  return out;
}

describe("SKILL-113 — 4-App Ecosystem Sync v12", () => {
  it("routes all dynamic component boundaries through lazyWithRetry with zero raw React.lazy or named react lazy imports outside lazy-with-retry.ts", () => {
    const srcDir = path.join(process.cwd(), "src");
    const allowed = path.normalize(path.join(srcDir, "lib", "lazy-with-retry.ts"));
    const files = collectSourceFiles(srcDir, (f) => f.endsWith(".ts") || f.endsWith(".tsx"));
    const offenders: string[] = [];
    const namedReactLazyRe =
      /import\s+(?:React\s*,\s*)?\{[^}]*\blazy\b[^}]*\}\s+from\s+["']react["']/;

    for (const file of files) {
      if (path.normalize(file) === allowed) continue;
      const content = fs.readFileSync(file, "utf8");
      if (/\bReact\.lazy\s*\(/.test(content) || namedReactLazyRe.test(content)) {
        offenders.push(path.relative(process.cwd(), file));
      }
    }

    expect(offenders).toEqual([]);
  });

  it("places proportional fonts ahead of color emoji fonts and Segoe UI Symbol last across CSS font stacks while omitting 200ms root/theme color transitions", () => {
    const css = fs.readFileSync(path.join(process.cwd(), "src", "index.css"), "utf8");

    for (const stackName of ["--font-sans", "--font-mono", "--font-display"]) {
      const match = css.match(new RegExp(`${stackName}:([\\s\\S]*?);`));
      expect(match, `Missing ${stackName}`).toBeTruthy();
      const rule = match![1];
      const appleIdx = rule.indexOf('"Apple Color Emoji"');
      const notoIdx = rule.indexOf('"Noto Color Emoji"');
      const symbolIdx = rule.indexOf('"Segoe UI Symbol"');
      expect(appleIdx).toBeGreaterThan(0);
      expect(notoIdx).toBeGreaterThan(appleIdx);
      expect(symbolIdx).toBeGreaterThan(notoIdx);
    }

    const emojiFontMatch = css.match(/\.emoji-font\s*\{([^}]*)\}/);
    expect(emojiFontMatch).toBeTruthy();
    const emojiFontRule = emojiFontMatch![1];
    expect(emojiFontRule.indexOf('"Inter"')).toBeGreaterThanOrEqual(0);
    expect(emojiFontRule.indexOf('"Apple Color Emoji"')).toBeGreaterThan(
      emojiFontRule.indexOf('"Inter"'),
    );
    expect(emojiFontRule.indexOf('"Segoe UI Symbol"')).toBeGreaterThan(
      emojiFontRule.indexOf('"Noto Color Emoji"'),
    );

    expect(css).not.toContain("transition: background-color 0.2s ease");
    expect(css).toContain("transition-delay: 0s !important;");
    const themeBlock = css.match(/@layer components\s*\{([\s\S]*?)\n\}/);
    expect(themeBlock?.[1] || "").not.toContain("transition-colors");
  });

  it("maintains zero flex/inline-flex + truncate class token collisions across all TSX components", () => {
    const srcDir = path.join(process.cwd(), "src");
    const tsxFiles = collectSourceFiles(srcDir, (f) => f.endsWith(".tsx"));
    const collisions: string[] = [];
    // Single-line quoted string literals (avoids matching across JSX text apostrophes on separate lines)
    const stringLiteralRe = /(["'])((?:\\.|(?!\1)[^\\\r\n])*)\1/g;

    for (const file of tsxFiles) {
      const content = fs.readFileSync(file, "utf8");
      let match: RegExpExecArray | null;
      while ((match = stringLiteralRe.exec(content)) !== null) {
        const raw = match[2];
        if (!raw.includes("truncate")) continue;
        const tokens = raw.trim().split(/\s+/);
        const hasTruncate = tokens.includes("truncate");
        const hasFlex = tokens.includes("flex") || tokens.includes("inline-flex");
        if (hasTruncate && hasFlex) {
          collisions.push(`${path.relative(process.cwd(), file)}: "${raw}"`);
        }
      }
    }

    expect(collisions).toEqual([]);
  });

  it("rejects Null Island (0, 0) & ISO-date ocean artifacts and extracts the last !3d!4d pin from multi-waypoint Maps URLs", () => {
    expect(parseAndFormatCoordinates("0, 0")).toBeNull();
    expect(parseAndFormatCoordinates("0.000000, 0.000000")).toBeNull();
    expect(isIsoDateArtifactOceanCoords(-12, -22)).toBe(true);
    expect(parseAndFormatCoordinates("-12, -22")).toBeNull();
    expect(parseAndFormatCoordinates("-5, -18")).toBeNull();
    expect(parseAndFormatCoordinates("39.7392, -104.9903")?.formatted).toBe(
      "39.739200, -104.990300",
    );

    const multiWaypointUrl =
      "https://www.google.com/maps/dir/Origin/@39.7300,-104.9800,15z/data=!3m1!4b1!4m9!4m8!1m3!2m2!1d-104.9800!2d39.7300!3d39.7300!4d-104.9800!1m3!2m2!3d39.7555!4d-105.0011";
    expect(extractCoordsFromMapsUrl(multiWaypointUrl)?.formatted).toBe(
      "39.755500, -105.001100",
    );
  });

  it("promotes spaceless athlete display names to spaced form without ever demoting spaced names", () => {
    expect(shouldPromoteDisplayName("", "RyanFord")).toBe(true);
    expect(shouldPromoteDisplayName("RyanFord", "Ryan Ford")).toBe(true);
    expect(shouldPromoteDisplayName("Ryan Ford", "RyanFord")).toBe(false);
    expect(shouldPromoteDisplayName("Taylor Carpenter", "TaylorCarpenter")).toBe(false);
  });

  it("expands splitPersonList across ; + | and newline co-setter/filmer delimiters", () => {
    expect(
      splitPersonList("Ryan Ford; Taylor Carpenter + Amos Rendao | Hikaru Sato\nUkemi Crew"),
    ).toEqual([
      "Ryan Ford",
      "Taylor Carpenter",
      "Amos Rendao",
      "Hikaru Sato",
      "Ukemi Crew",
    ]);
  });

  it("enforces true-LRU recency on blocked rate-limit hits and sweeps expired keys before evicting active keys", () => {
    // Signature: new SlidingWindowRateLimiter(maxRequests, windowMs, maxKeys)
    const limiter = new SlidingWindowRateLimiter(1, 1_000, 2);

    // t=100: ip-a and ip-b fill the 2-key capacity; ip-a is oldest
    expect(limiter.allow("ip-a", 100).allowed).toBe(true);
    expect(limiter.allow("ip-b", 150).allowed).toBe(true);

    // t=200: ip-a makes a blocked request — true-LRU must refresh ip-a as most-recent
    expect(limiter.allow("ip-a", 200).allowed).toBe(false);

    // t=250: ip-c arrives while both ip-a & ip-b are unexpired -> ip-b (LRU) is evicted, ip-a stays blocked!
    expect(limiter.allow("ip-c", 250).allowed).toBe(true);
    expect(limiter.allow("ip-a", 300).allowed).toBe(false);

    // Sweep test: ip-expired is >1000ms old while ip-active is still within window
    const limiter2 = new SlidingWindowRateLimiter(1, 1_000, 2);
    expect(limiter2.allow("ip-expired", 100).allowed).toBe(true);
    expect(limiter2.allow("ip-active", 900).allowed).toBe(true);
    // At t=1_200, ip-expired is swept first so ip-active is NOT evicted when ip-new arrives
    expect(limiter2.allow("ip-new", 1_200).allowed).toBe(true);
    expect(limiter2.allow("ip-active", 1_250).allowed).toBe(false);
  });

  it("carves out [data-asr-allow-page-zoom='true'] list scrollers on /challenges while keeping locked chrome protected", () => {
    document.documentElement.setAttribute("data-map-route", "true");
    document.documentElement.removeAttribute("data-modal-lock");

    const mapCanvas = document.createElement("div");
    const listScroller = document.createElement("div");
    listScroller.setAttribute("data-asr-allow-page-zoom", "true");
    const listRow = document.createElement("span");
    listScroller.appendChild(listRow);

    const lockedChrome = document.createElement("div");
    lockedChrome.setAttribute("data-asr-no-page-zoom", "true");
    listScroller.appendChild(lockedChrome);

    document.body.append(mapCanvas, listScroller);

    try {
      expect(shouldPreventNativePageZoom(mapCanvas, document)).toBe(true);
      expect(shouldPreventNativePageZoom(listRow, document)).toBe(false);
      expect(shouldPreventNativePageZoom(lockedChrome, document)).toBe(true);
    } finally {
      mapCanvas.remove();
      listScroller.remove();
      document.documentElement.removeAttribute("data-map-route");
    }
  });

  it("rejects unsafe video URL schemes and deduplicates repeated URLs in useAppStore.openVideo", () => {
    useAppStore.getState().closeVideo();

    useAppStore.getState().openVideo("javascript:alert(1)", "XSS");
    expect(useAppStore.getState().playingVideoUrl).toBeNull();

    useAppStore.getState().openVideo(
      "https://youtu.be/clipB",
      "Clip B",
      [
        { url: "https://youtu.be/clipA", title: "Clip A" },
        { url: "javascript:alert(1)", title: "Bad" },
        { url: "https://youtu.be/clipA", title: "Clip A Duplicate" },
        { url: "https://youtu.be/clipB", title: "Clip B" },
      ],
      3,
    );

    const state = useAppStore.getState();
    expect(state.playingVideoQueue.map((q) => q.url)).toEqual([
      "https://youtu.be/clipA",
      "https://youtu.be/clipB",
    ]);
    expect(state.playingVideoQueueIndex).toBe(1);
    expect(state.playingVideoUrl).toBe("https://youtu.be/clipB");

    useAppStore.getState().closeVideo();
  });

  it("ships valid 16x16 PNG + 2-frame ICO favicons, 512x512 og:image dimensions, and WebApplication publisher logo JSON-LD", () => {
    const png16 = fs.readFileSync(path.join(process.cwd(), "public", "favicon-16x16.png"));
    expect(
      png16
        .subarray(0, 8)
        .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    ).toBe(true);
    expect(png16.readUInt32BE(16)).toBe(16);
    expect(png16.readUInt32BE(20)).toBe(16);

    const ico = fs.readFileSync(path.join(process.cwd(), "public", "favicon.ico"));
    expect(ico.readUInt16LE(0)).toBe(0);
    expect(ico.readUInt16LE(2)).toBe(1);
    expect(ico.readUInt16LE(4)).toBe(2);
    expect(ico[6]).toBe(16);
    expect(ico[7]).toBe(16);
    expect(ico[6 + 16]).toBe(32);
    expect(ico[7 + 16]).toBe(32);

    const indexHtml = fs.readFileSync(path.join(process.cwd(), "index.html"), "utf8");
    expect(indexHtml).toContain('property="og:image:width" content="512"');
    expect(indexHtml).toContain('property="og:image:height" content="512"');
    expect(indexHtml).toContain('href="/favicon.ico"');
    expect(indexHtml).toContain('href="/favicon-16x16.png"');
    expect(indexHtml).toContain('<meta name="apple-mobile-web-app-title" content="Apex Skill Run">');

    const manifest = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), "public", "manifest.json"), "utf8"),
    ) as { name?: string; short_name?: string };
    expect(manifest.name).toBe("Apex Skill Run");
    expect(manifest.short_name).toBe("Apex Skill Run");

    const globalSearchSrc = fs.readFileSync(
      path.join(process.cwd(), "src", "components", "common", "ASRGlobalSearch.tsx"),
      "utf8",
    );
    expect(globalSearchSrc).toContain('placeholder="search Apex Skill Run..."');
    expect(globalSearchSrc).not.toContain("${loc ? ` · ${loc}` : \"\"}");
    expect(globalSearchSrc).not.toContain("${loc ? ` / ${loc}` : \"\"}");

    const mapViewSrc = fs.readFileSync(
      path.join(process.cwd(), "src", "components", "views", "MapSkillsView.tsx"),
      "utf8",
    );
    expect(mapViewSrc).toContain(
      '`search ${listedChallengesCount.toLocaleString()} ${listedChallengesCount === 1 ? "challenge" : "challenges"}...`',
    );
    expect(mapViewSrc).not.toContain('placeholder="search challenges, cities..."');

    const jsonLd = buildWebAppJsonLd("https://apexskillrun.com") as Record<string, unknown>;
    expect(jsonLd.image).toBe("https://apexskillrun.com/asr.png");
    expect((jsonLd.publisher as Record<string, unknown>)?.logo).toBe(
      "https://apexskillrun.com/asr.png",
    );
  });
});
