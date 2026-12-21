import { describe, it, expect, beforeEach } from "vitest";
import { appendEcosystemUtm } from "../core-utils";
import {
  SEEN_PROMOS_STORAGE_KEY,
  appendPromoUtm,
  getAdoptChallengeHref,
  getEligiblePromos,
  pickRandomPromo,
  resetLastShownPromo,
} from "../promo-policy";

describe("promo-policy (Apex Skill Run)", () => {
  beforeEach(() => {
    resetLastShownPromo();
  });

  it("locks personal player profiles strictly to free grassroots offers with unique destinations", () => {
    const eligible = getEligiblePromos({
      scope: "player",
      theme: "dark",
      entityKind: "player",
      entityName: "Olof Wood",
      entitySlug: "olof-wood",
      isCertifiedSetter: false,
    });

    expect(eligible.length).toBe(4);
    expect(eligible.every((p) => p.tier === "free")).toBe(true);
    const ids = new Set(eligible.map((p) => p.id));
    expect(ids.has("submit-send")).toBe(true);
    expect(ids.has("submit-challenge")).toBe(true);
    expect(ids.has("parkour-skool")).toBe(true);
    expect(ids.has("apex-blog")).toBe(true);
    expect(eligible.find((p) => p.id === "submit-send")?.accent).toBe("blue");
    expect(eligible.find((p) => p.id === "parkour-skool")?.accent).toBe("blue");
    expect(eligible.find((p) => p.id === "submit-challenge")?.action).toBe(
      "submit-challenge",
    );
    expect(ids.has("speed-run")).toBe(false);
    expect(ids.has("apw")).toBe(false);
    expect(ids.has("youtube")).toBe(false);
    expect(ids.has("coach-mentorship")).toBe(false);
    expect(ids.has("apex-denver")).toBe(false);
    expect(ids.has("apex-merch")).toBe(false);

    for (let i = 0; i < 20; i++) {
      const picked = pickRandomPromo(
        {
          scope: "player",
          theme: "dark",
          entityKind: "player",
          entityName: "Olof Wood",
          entitySlug: "olof-wood",
        },
        { rng: () => (i % 10) / 10 },
      );
      expect(picked.tier).toBe("free");
    }
  });

  it("boosts Set a Challenge weight on setter tabs and 0-challenge regions while hiding it on normal pages", () => {
    const setterTab = getEligiblePromos({
      scope: "player",
      theme: "dark",
      entityKind: "setter",
      entityName: "Ryan Ford",
      entitySlug: "ryan-ford",
      isCertifiedSetter: true,
    });
    expect(setterTab.find((p) => p.id === "submit-challenge")?.weight).toBe(2);

    const emptyRegion = getEligiblePromos({
      scope: "page",
      theme: "dark",
      entityKind: "region",
      entityName: "REYKJAVIK, ICELAND",
      entityCountry: "Iceland",
      challengeCount: 0,
      timeZone: "Atlantic/Reykjavik",
    });
    const setChallengeEmpty = emptyRegion.find(
      (p) => p.id === "submit-challenge",
    );
    expect(setChallengeEmpty?.weight).toBe(4);
    expect(setChallengeEmpty?.subtitle).toContain("No challenges mapped here yet");

    const populatedRegion = getEligiblePromos({
      scope: "page",
      theme: "dark",
      entityKind: "region",
      entityName: "BOULDER, CO, USA",
      entityCountry: "USA",
      challengeCount: 14,
    });
    expect(populatedRegion.some((p) => p.id === "submit-challenge")).toBe(false);
  });

  it("deduplicates APW on challenges and triggers 3x Claim 1st Send / Log a Send only when sendCount <= 2", () => {
    const popularChallenge = getEligiblePromos({
      scope: "challenge",
      theme: "light",
      entityKind: "challenge",
      entityName: "ÉVRY 1",
      entitySlug: "evry-1",
      entityCountry: "France",
      sendCount: 8,
    });
    expect(popularChallenge.some((p) => p.id === "apw")).toBe(false);
    expect(popularChallenge.some((p) => p.id === "submit-challenge")).toBe(false);
    expect(popularChallenge.some((p) => p.id === "submit-send")).toBe(false);

    const zeroSendChallenge = getEligiblePromos({
      scope: "challenge",
      theme: "dark",
      entityKind: "challenge",
      entityName: "NEW GAP 1",
      sendCount: 0,
    });
    const claimFirst = zeroSendChallenge.find((p) => p.id === "submit-send");
    expect(claimFirst?.title).toBe("Claim 1st Send");
    expect(claimFirst?.weight).toBe(3);

    const singleSendChallenge = getEligiblePromos({
      scope: "challenge",
      theme: "dark",
      entityKind: "challenge",
      entityName: "NEW GAP 2",
      sendCount: 1,
    });
    const logSend = singleSendChallenge.find((p) => p.id === "submit-send");
    expect(logSend?.title).toBe("Log a Send");
    expect(logSend?.subtitle).toContain("Only 1 send logged");
    expect(logSend?.weight).toBe(3);
  });

  it("geo-targets Apex Denver to Colorado/US and excludes non-US challenges & self-promo", () => {
    const coloradoChallenge = getEligiblePromos({
      scope: "challenge",
      theme: "dark",
      entityKind: "challenge",
      entityName: "UMC 1",
      entitySlug: "umc-1",
      entityCountry: "USA",
      entityState: "Colorado",
      entityLocation: "Boulder, CO, USA",
    });
    const denverCo = coloradoChallenge.find((p) => p.id === "apex-denver");
    expect(denverCo).toBeDefined();
    expect(denverCo?.weight).toBe(3);

    const franceChallenge = getEligiblePromos({
      scope: "challenge",
      theme: "dark",
      entityKind: "challenge",
      entityName: "ÉVRY 1",
      entitySlug: "evry-1",
      entityCountry: "France",
      entityLocation: "Évry, France",
    });
    expect(franceChallenge.some((p) => p.id === "apex-denver")).toBe(false);

    const apexDenverGym = getEligiblePromos({
      scope: "page",
      theme: "dark",
      entityKind: "gym",
      entityName: "Apex Denver",
      entityCountry: "USA",
      entityLocation: "Denver, Colorado",
    });
    expect(apexDenverGym.some((p) => p.id === "apex-denver")).toBe(false);
    const mentorshipOnGym = apexDenverGym.find(
      (p) => p.id === "coach-mentorship",
    );
    expect(mentorshipOnGym?.title).toBe("Apex Method Mentorship");
    expect(mentorshipOnGym?.weight).toBe(3);
  });

  it("attaches canonical apexskillrun UTMs across promo catalog and appendEcosystemUtm", () => {
    const eligible = getEligiblePromos({
      scope: "page",
      theme: "light",
      entityKind: "region",
      entityName: "ÉVRY, FRANCE",
      entitySlug: "evry-france",
      entityCountry: "France",
      challengeCount: 5,
    });

    const speedRun = eligible.find((p) => p.id === "speed-run");
    expect(speedRun?.title).toBe("Apex Speed Run");
    expect(speedRun?.accent).toBe("orange");
    expect(speedRun?.href).toContain("https://apexspeedrun.com/courses");
    expect(speedRun?.href).toContain("utm_source=apexskillrun");

    const mentorship = eligible.find((p) => p.id === "coach-mentorship");
    expect(mentorship?.title).toBe("Apex Method Mentorship");
    expect(mentorship?.href).toContain("https://apexmovement.co/coach");
    expect(mentorship?.href).toContain("theme=light");
    expect(mentorship?.href).toContain("utm_source=apexskillrun");
    expect(mentorship?.href).toContain("utm_medium=promo_footer");
    expect(mentorship?.href).toContain("utm_campaign=coach-mentorship");
    expect(mentorship?.href).toContain("utm_content=page");

    const substack = eligible.find((p) => p.id === "apex-blog");
    expect(substack?.href).toContain("https://apexmovement.substack.com/");
    expect(substack?.href).toContain("utm_campaign=apex-blog");

    const youtube = eligible.find((p) => p.id === "youtube");
    expect(youtube?.href).toContain("https://www.youtube.com/apexmovement");
    expect(youtube?.href).toContain("utm_campaign=youtube");

    const apw = eligible.find((p) => p.id === "apw");
    expect(apw?.accent).toBe("zinc");
    expect(apw?.href).toContain("theme=light");
    expect(apw?.href).toContain("utm_campaign=apw");

    const switcherUrl = appendEcosystemUtm(
      "https://apexspeedrun.com/players/olof-wood?theme=dark",
      "app_switcher",
      "speed-run",
      "player",
    );
    expect(switcherUrl).toContain("utm_source=apexskillrun");
    expect(switcherUrl).toContain("utm_medium=app_switcher");
    expect(switcherUrl).toContain("utm_campaign=speed-run");
    expect(switcherUrl).toContain("utm_content=player");
  });

  it("builds prefilled Adopt This Challenge mailto links without mutating non-http URLs", () => {
    const mailto = getAdoptChallengeHref("ÉVRY 1");
    expect(mailto).toBe(
      "mailto:apexmovement@gmail.com?subject=Challenge%20Sponsorship%20Enquiry%3A%20%C3%89VRY%201",
    );
    expect(appendPromoUtm(mailto, "adopt-challenge", "challenge")).toBe(mailto);

    const withLoc = getAdoptChallengeHref("UMC 1", "BOULDER, CO, USA");
    expect(withLoc).toContain("subject=Challenge%20Sponsorship%20Enquiry%3A%20UMC%201");
    expect(withLoc).toContain("body=");
    expect(decodeURIComponent(withLoc)).toContain("BOULDER, CO, USA");
  });

  it("cycles through all unseen eligible promos in sessionStorage before repeating", () => {
    const mockStorage = new Map<string, string>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      sessionStorage: {
        getItem: (k: string) => mockStorage.get(k) ?? null,
        setItem: (k: string, v: string) => {
          mockStorage.set(k, v);
        },
        removeItem: (k: string) => {
          mockStorage.delete(k);
        },
      },
    };
    try {
      resetLastShownPromo();
      const ctx = {
        scope: "player" as const,
        theme: "dark" as const,
        entityKind: "player" as const,
      };
      const seenInCycle = new Set<string>();
      for (let i = 0; i < 4; i++) {
        const picked = pickRandomPromo(ctx, { rng: () => 0 });
        expect(seenInCycle.has(picked.id)).toBe(false);
        seenInCycle.add(picked.id);
      }
      expect(seenInCycle.size).toBe(4);
      expect(JSON.parse(mockStorage.get(SEEN_PROMOS_STORAGE_KEY) || "[]")).toHaveLength(4);

      // 5th pick cleanly starts a new cycle while still avoiding immediate repeat of 4th
      const fourthId = Array.from(seenInCycle)[3];
      const fifth = pickRandomPromo(ctx, { rng: () => 0 });
      expect(fifth.id).not.toBe(fourthId);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    }
  });

  it("preserves internal apexskillrun promo UTMs even when incoming session UTMs exist", () => {
    const mockStorage = new Map<string, string>();
    mockStorage.set(
      "asr_session_utms_v1",
      JSON.stringify({
        utm_source: "instagram",
        utm_medium: "story",
        utm_campaign: "external_bio",
        utm_term: "parkour_reel",
      }),
    );
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      sessionStorage: {
        getItem: (k: string) => mockStorage.get(k) ?? null,
        setItem: (k: string, v: string) => {
          mockStorage.set(k, v);
        },
      },
    };
    try {
      const eligible = getEligiblePromos({
        scope: "page",
        theme: "dark",
      });
      const mentorship = eligible.find((p) => p.id === "coach-mentorship");
      expect(mentorship?.href).toContain("utm_source=apexskillrun");
      expect(mentorship?.href).toContain("utm_medium=promo_footer");
      expect(mentorship?.href).toContain("utm_campaign=coach-mentorship");
      expect(mentorship?.href).toContain("utm_term=parkour_reel");
      expect(mentorship?.href).not.toContain("utm_source=instagram");
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    }
  });

  it("suppresses Apex Denver on general pages outside North America via passive timezone and boosts America/Denver", () => {
    const europeGeneral = getEligiblePromos({
      scope: "page",
      theme: "dark",
      timeZone: "Europe/Paris",
    });
    expect(europeGeneral.some((p) => p.id === "apex-denver")).toBe(false);

    const japanGeneral = getEligiblePromos({
      scope: "page",
      theme: "dark",
      timeZone: "Asia/Tokyo",
    });
    expect(japanGeneral.some((p) => p.id === "apex-denver")).toBe(false);

    const denverGeneral = getEligiblePromos({
      scope: "page",
      theme: "dark",
      timeZone: "America/Denver",
    });
    const denverPromo = denverGeneral.find((p) => p.id === "apex-denver");
    expect(denverPromo).toBeDefined();
    expect(denverPromo?.weight).toBe(3);
    expect(denverPromo?.icon).toBe("building");

    const coloradoFromParis = getEligiblePromos({
      scope: "challenge",
      theme: "dark",
      entityKind: "challenge",
      entityCountry: "USA",
      entityState: "Colorado",
      timeZone: "Europe/Paris",
    });
    expect(coloradoFromParis.find((p) => p.id === "apex-denver")?.weight).toBe(3);

    const playerPromos = getEligiblePromos({
      scope: "player",
      theme: "dark",
    });
    expect(playerPromos.find((p) => p.id === "submit-send")?.icon).toBe("plus");
    expect(playerPromos.find((p) => p.id === "submit-challenge")?.icon).toBe("waypoints");
    expect(playerPromos.find((p) => p.id === "apex-blog")?.icon).toBe("book-open");
  });
});
