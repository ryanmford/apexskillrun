import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { formatOgStatValue } from "../asr-og";
import { injectMetaTags, syncClientJsonLdTag } from "../asr-seo";
import { isKnownAppRoute } from "../../meta-injector";
import { resolveSubmissionEventYear } from "../submission-utils";
import {
  computeNextRankUpPlan,
  inferPlayerHomeTurf,
  selectBestOpportunityChallenge,
} from "../asr-client-stats";
import type { PlayerProfile, SkillData } from "../../types";

describe("[SKILL-075 & SKILL-099] Cross-Ecosystem Parity & Structural Regression Guards", () => {
  const rootDir = process.cwd();
  const read = (rel: string) => fs.readFileSync(path.join(rootDir, rel), "utf8");

  it("prevents comma insertion on 4-digit year/season/date OG stat labels while formatting counts", () => {
    expect(formatOgStatValue("2026", "SEASON")).toBe("2026");
    expect(formatOgStatValue("2027", "YEAR")).toBe("2027");
    expect(formatOgStatValue("2026", "DATE")).toBe("2026");
    expect(formatOgStatValue("1312", "SENDS")).toBe("1,312");
    expect(formatOgStatValue("12450", "POINTS")).toBe("12,450");
  });

  it("validates known static and entity routes via isKnownAppRoute and rejects traversal, >160-char slugs, and control chars", () => {
    expect(isKnownAppRoute("/")).toBe(true);
    expect(isKnownAppRoute("/rankings")).toBe(true);
    expect(isKnownAppRoute("/challenges")).toBe(true);
    expect(isKnownAppRoute("/players/ryan-ford")).toBe(true);
    expect(isKnownAppRoute("/challenges/umc-gap")).toBe(true);
    expect(isKnownAppRoute("/gyms/apex-denver")).toBe(true);

    expect(isKnownAppRoute("/unknown-route")).toBe(false);
    expect(isKnownAppRoute("/players/a/b")).toBe(false);
    expect(isKnownAppRoute("/../etc/passwd")).toBe(false);
    expect(isKnownAppRoute("/challenges/%2e%2e")).toBe(false);
    expect(isKnownAppRoute(`/players/${"a".repeat(161)}`)).toBe(false);
    expect(isKnownAppRoute("/players/bad%00slug")).toBe(false);
    expect(isKnownAppRoute("/challenges/bad%1fslug")).toBe(false);
  });

  it("strips default JSON-LD blocks whenever injectMetaTags sets noIndex: true and syncs client SPA JSON-LD DOM tags", () => {
    const baseHtml =
      '<!doctype html><html><head><title>Old</title><script type="application/ld+json" data-asr-jsonld="true">{"@type":"WebApplication"}</script></head><body></body></html>';
    const out = injectMetaTags(baseHtml, {
      title: "Not Found",
      description: "Missing route",
      canonicalUrl: null,
      ogImageUrl: "https://apexskillrun.com/og/home.png",
      noIndex: true,
    });
    expect(out).not.toContain('data-asr-jsonld="true"');
    expect(out).not.toContain('"@type":"WebApplication"');
    expect(out).toContain("noindex");

    // Minimal DOM double for syncClientJsonLdTag
    type MockScript = {
      attrs: Record<string, string>;
      textContent: string;
      setAttribute: (k: string, v: string) => void;
      remove: () => void;
    };
    const nodes: MockScript[] = [];
    const mockDoc = {
      head: {
        appendChild: (n: MockScript) => {
          nodes.push(n);
        },
      },
      querySelector: () => nodes[0] || null,
      querySelectorAll: () => [...nodes],
      createElement: () => {
        const node: MockScript = {
          attrs: {},
          textContent: "",
          setAttribute(k, v) {
            this.attrs[k] = v;
          },
          remove() {
            const idx = nodes.indexOf(this);
            if (idx >= 0) nodes.splice(idx, 1);
          },
        };
        return node;
      },
    } as unknown as Document;

    syncClientJsonLdTag(mockDoc, { "@type": "WebApplication", name: "ASR" });
    expect(nodes).toHaveLength(1);
    expect(nodes[0].textContent).toContain('"@type":"WebApplication"');

    syncClientJsonLdTag(mockDoc, { "@type": "Person", name: "Olof Wood" });
    expect(nodes).toHaveLength(1);
    expect(nodes[0].textContent).toContain('"Olof Wood"');

    syncClientJsonLdTag(mockDoc, null);
    expect(nodes).toHaveLength(0);
  });

  it("clamps resolveSubmissionEventYear across 2026 -> 2027 New Year rollover and pre-2026 historical backfills", () => {
    const dec2026 = new Date("2026-12-25T18:00:00Z");
    const jan2027 = new Date("2027-01-05T18:00:00Z");

    expect(resolveSubmissionEventYear("2026-12-31", dec2026)).toBe("2026");
    expect(resolveSubmissionEventYear("2024-08-14", dec2026)).toBe("2026");
    expect(resolveSubmissionEventYear("2027-01-02", jan2027)).toBe("2027");
    expect(resolveSubmissionEventYear("2026-12-30", jan2027)).toBe("2026");
    expect(resolveSubmissionEventYear("", jan2027)).toBe("2027");
  });

  it("selects optimal nearby / inferred-home-turf rival overtake and unranked qualification challenges in selectBestOpportunityChallenge", () => {
    const player2: PlayerProfile = {
      name: "Chase Player",
      pKey: "chaseplayer",
      gender: "M",
      rank: 2,
      currentRank: 2,
      challenges: 10,
      sends: 10,
      pts: 550,
      rating: 55.0,
      countryName: "USA",
    };
    const player1: PlayerProfile = {
      name: "Top Rival",
      pKey: "toprival",
      gender: "M",
      rank: 1,
      currentRank: 1,
      challenges: 10,
      sends: 12,
      pts: 570,
      rating: 57.0,
      countryName: "USA",
    };
    const playerScores = [70, 65, 60, 58, 56, 54, 52, 50, 45, 40]; // sum=550, rating=55.0, 10th slot=40 -> needs LVL 61 to beat 57.00
    const rankPlan = computeNextRankUpPlan({
      player: player2,
      divisionPlayers: [player1, player2],
      uniqueScores: playerScores,
    });
    expect(rankPlan).not.toBeNull();
    expect(rankPlan?.minLvlToOvertake).toBe(61);
    expect(rankPlan?.clearsRivalInOneSend).toBe(true);

    const boulderSkills: SkillData[] = [
      {
        name: "BOULDER SENT A",
        points: 52,
        city: "Boulder",
        country: "USA",
        parsedCoords: [40.007, -105.272],
        totalAllTimeRuns: 9,
      },
      {
        name: "BOULDER SENT B",
        points: 54,
        city: "Boulder",
        country: "USA",
        parsedCoords: [40.008, -105.271],
        totalAllTimeRuns: 8,
      },
      {
        name: "BOULDER TARGET 63",
        points: 63,
        city: "Boulder",
        country: "USA",
        parsedCoords: [40.009, -105.27],
        totalAllTimeRuns: 5,
        firstRunVideoUrl: "https://youtu.be/dQw4w9WgXcQ",
      },
      {
        name: "PARIS OVERKILL 88",
        points: 88,
        city: "Paris",
        country: "France",
        parsedCoords: [48.8566, 2.3522],
        totalAllTimeRuns: 15,
      },
    ];

    const cMet = Object.fromEntries(boulderSkills.map((s) => [s.name, s]));
    const playerPerfs = [
      { label: "BOULDER SENT A" },
      { label: "BOULDER SENT B" },
    ];
    const cleared = new Set(["BOULDER SENT A", "BOULDER SENT B"]);

    const turf = inferPlayerHomeTurf({
      player: player2,
      playerPerfs,
      cMet,
    });
    expect(turf.cityKey).toBe("BOULDER");
    expect(turf.countryKey).toBe("USA");

    // Zero-GPS fallback uses inferred home city ("BOULDER") and picks LVL 63 overtake!
    const noGpsOpp = selectBestOpportunityChallenge({
      player: player2,
      masterSkillList: boulderSkills,
      cleared,
      uniqueScores: playerScores,
      nextRankUp: rankPlan,
      effectiveCoords: null,
      playerPerfs,
      cMet,
    });
    expect(noGpsOpp).not.toBeNull();
    expect(noGpsOpp?.skill.name).toBe("BOULDER TARGET 63");
    expect(noGpsOpp?.geoSource).toBe("home_city");
    expect(noGpsOpp?.goalKind).toBe("overtake");
    expect(noGpsOpp?.ratingDelta).toBeCloseTo(2.3, 2);

    // With GPS anchor near Boulder, resolves as "nearby" with exact km distance
    const gpsOpp = selectBestOpportunityChallenge({
      player: player2,
      masterSkillList: boulderSkills,
      cleared,
      uniqueScores: playerScores,
      nextRankUp: rankPlan,
      effectiveCoords: [40.015, -105.2705],
      playerPerfs,
      cMet,
    });
    expect(gpsOpp?.skill.name).toBe("BOULDER TARGET 63");
    expect(gpsOpp?.geoSource).toBe("nearby");
    expect(gpsOpp?.distanceKm).not.toBeNull();
    expect(gpsOpp!.distanceKm!).toBeLessThan(5);
  });

  it("enforces explicit .ts/.js extensions on every relative import reachable from server.ts for Node 22 native boot", () => {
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

    walk(path.join(rootDir, "server.ts"));
    expect(visited.size).toBeGreaterThanOrEqual(15);
    expect(extensionless).toEqual([]);
  });

  it("enforces PWA cache cleanup, /api/og.png hardening, GlobalErrorBoundary recovery, and CI cache resilience", () => {
    expect(read("vite.config.ts")).toContain("cleanupOutdatedCaches: true");

    const serverSrc = `${read("server.ts")}\n${read("server/routes/og-routes.ts")}`;
    expect(serverSrc).toContain("ALLOWED_OG_QUERY_KEYS");
    expect(serverSrc).toContain("isKnownAppRoute");
    expect(serverSrc).toContain('"Retry-After"');
    expect(serverSrc).toContain('"X-Robots-Tag"');

    const boundarySrc = read("src/components/common/GlobalErrorBoundary.tsx");
    expect(boundarySrc).toContain("Reload");
    expect(boundarySrc).toContain("Return Home");

    const workflowSrc = read(".github/workflows/deploy.yml");
    const continueMatches = workflowSrc.match(/continue-on-error:\s*true/g) || [];
    expect(continueMatches.length).toBeGreaterThanOrEqual(8);
  });

  it("enforces unified segmented controls, Top-5 Squad rail/divider, Rankings pinned jump, virtualizer scrollMargin, and footer Substack/Shop UTM hygiene", () => {
    const primitivesSrc = read("src/components/common/ASRPrimitives.tsx");
    expect(primitivesSrc).toContain("equalWidth = true");
    expect(primitivesSrc).toContain("highlightUnselected = false");
    expect(primitivesSrc).toContain("export function SeasonSegmentedControl");
    expect(primitivesSrc).toContain("export function DivisionSegmentedControl");

    const dataTableSrc = read("src/components/list/ASRDataTable.tsx");
    expect(dataTableSrc).toContain("scrollMargin");
    expect(dataTableSrc).toContain("virtualRow.start - scrollMargin");

    const teamSrc = read("src/components/inspector/TeamDetails.tsx");
    expect(teamSrc).toContain("accentRail: inTopSquad");
    expect(teamSrc).toContain("mutePrimaryStat: hasOverflowSquad && !inTopSquad");
    expect(teamSrc).toContain("isDivider: true");
    expect(teamSrc).not.toContain('|| "🏳️"');

    const rankingsSrc = read("src/components/views/RankingsView.tsx");
    expect(rankingsSrc).toContain("SeasonSegmentedControl");
    expect(rankingsSrc).toContain("DivisionSegmentedControl");
    expect(rankingsSrc).toContain("pinnedPlayerKey");
    expect(rankingsSrc).toContain("highlightItemKey={highlightedKey}");
    expect(rankingsSrc).toContain("gyms & teams...");

    const hofSrc = read("src/components/views/ASRWallOfFame.tsx");
    expect(hofSrc).toContain("[location.hash, stats, isFullSnapshot, scrollToSection]");

    const footerSrc = read("src/components/common/ASRFooter.tsx");
    expect(footerSrc).toContain("SubstackIcon");
    expect(footerSrc).toContain("CONFIG.LINKS.SUBSTACK");
    expect(footerSrc).toContain("CONFIG.LINKS.SHOP");
    expect(footerSrc).toContain("appendEcosystemUtm");
    expect(footerSrc).not.toContain("Syncing Live Data");
    expect(footerSrc).not.toContain("CheckCircle2");

    const heroSrc = read("src/components/views/home/HomeHero.tsx");
    expect(heroSrc).not.toContain("apexskillrun-old");
    expect(heroSrc).toContain("raw.githubusercontent.com/ryanmford/apexskillrun/main/public");

    const skillDetailsSrc = read("src/components/inspector/SkillDetails.tsx");
    expect(skillDetailsSrc).not.toContain("not included in the 2026 Season");

    const submitSendSrc = read("src/components/common/submit/SubmitSendForm.tsx");
    expect(submitSendSrc).not.toContain('projectedImpact.seasonLabel || "2026"');
  });
});
