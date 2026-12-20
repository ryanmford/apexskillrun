import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { formatOgStatValue } from "../asr-og";
import { injectMetaTags } from "../asr-seo";
import { isKnownAppRoute } from "../../meta-injector";

describe("[SKILL-075] Cross-Ecosystem Parity & Structural Regression Guards", () => {
  const rootDir = process.cwd();
  const read = (rel: string) => fs.readFileSync(path.join(rootDir, rel), "utf8");

  it("prevents comma insertion on 4-digit year/season/date OG stat labels while formatting counts", () => {
    expect(formatOgStatValue("2026", "SEASON")).toBe("2026");
    expect(formatOgStatValue("2027", "YEAR")).toBe("2027");
    expect(formatOgStatValue("2026", "DATE")).toBe("2026");
    expect(formatOgStatValue("1312", "SENDS")).toBe("1,312");
    expect(formatOgStatValue("12450", "POINTS")).toBe("12,450");
  });

  it("validates known static and entity routes via isKnownAppRoute and rejects traversal/unknown paths", () => {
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
  });

  it("strips default JSON-LD blocks whenever injectMetaTags sets noIndex: true", () => {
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

  it("enforces unified segmented controls, Top-5 Squad rail/divider, Rankings pinned jump, HOF hydration hash-scroll, and UI hygiene", () => {
    const primitivesSrc = read("src/components/common/ASRPrimitives.tsx");
    expect(primitivesSrc).toContain("equalWidth = true");
    expect(primitivesSrc).toContain("highlightUnselected = false");
    expect(primitivesSrc).toContain("export function SeasonSegmentedControl");
    expect(primitivesSrc).toContain("export function DivisionSegmentedControl");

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
    expect(footerSrc).toContain("Link2");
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
