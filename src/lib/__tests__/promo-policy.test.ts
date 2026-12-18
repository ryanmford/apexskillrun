import { describe, it, expect, beforeEach } from "vitest";
import {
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

  it("locks personal player profiles strictly to free grassroots offers", () => {
    const eligible = getEligiblePromos({
      scope: "player",
      theme: "dark",
      entityKind: "player",
      entityName: "Olof Wood",
      entitySlug: "olof-wood",
      isCertifiedSetter: false,
    });

    expect(eligible.length).toBeGreaterThan(0);
    expect(eligible.every((p) => p.tier === "free")).toBe(true);
    const ids = new Set(eligible.map((p) => p.id));
    expect(ids.has("submit-send")).toBe(true);
    expect(ids.has("parkour-skool")).toBe(true);
    expect(eligible.find((p) => p.id === "submit-send")?.accent).toBe("blue");
    expect(eligible.find((p) => p.id === "parkour-skool")?.accent).toBe("blue");
    expect(ids.has("setter-cert")).toBe(true);
    expect(ids.has("speed-run")).toBe(false);
    expect(ids.has("apw")).toBe(false);
    expect(ids.has("coach-mentorship")).toBe(false);
    expect(ids.has("apex-denver")).toBe(false);
    expect(ids.has("apex-merch")).toBe(false);
    expect(ids.has("apex-co")).toBe(false);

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

  it("excludes Challenge Setter Certification on already-certified setter profiles", () => {
    const eligible = getEligiblePromos({
      scope: "player",
      theme: "dark",
      entityKind: "setter",
      entityName: "Ryan Ford",
      entitySlug: "ryan-ford",
      isCertifiedSetter: true,
    });

    const ids = new Set(eligible.map((item) => item.id));
    expect(ids.has("setter-cert")).toBe(false);
    expect(ids.has("submit-send")).toBe(true);
    expect(ids.has("parkour-skool")).toBe(true);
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

    // Never advertise Apex Denver on the Apex Denver gym profile itself
    const apexDenverGym = getEligiblePromos({
      scope: "page",
      theme: "dark",
      entityKind: "gym",
      entityName: "Apex Denver",
      entityCountry: "USA",
      entityLocation: "Denver, Colorado",
    });
    expect(apexDenverGym.some((p) => p.id === "apex-denver")).toBe(false);
    // Gym profiles weight Apex Method Mentorship highest (weight 3)
    const mentorshipOnGym = apexDenverGym.find((p) => p.id === "coach-mentorship");
    expect(mentorshipOnGym?.title).toBe("Apex Method Mentorship");
    expect(mentorshipOnGym?.weight).toBe(3);
  });

  it("uses Apex Movement CO branding, links to apexmovement.co, and appends apexskillrun UTM tags", () => {
    const eligible = getEligiblePromos({
      scope: "challenge",
      theme: "light",
      entityKind: "challenge",
      entityName: "ÉVRY 1",
      entitySlug: "evry-1",
      entityCountry: "France",
    });

    // Challenges omit redundant Submit a Send
    expect(eligible.some((p) => p.id === "submit-send")).toBe(false);

    const speedRun = eligible.find((p) => p.id === "speed-run");
    expect(speedRun?.title).toBe("Apex Speed Run");
    expect(speedRun?.accent).toBe("orange");
    expect(speedRun?.href).toContain("https://apexspeedrun.com/");
    expect(speedRun?.href).toContain("utm_source=apexskillrun");

    const apexCo = eligible.find((p) => p.id === "apex-co");
    expect(apexCo?.title).toBe("Apex Movement CO");
    expect(apexCo?.href).toContain("https://apexmovement.co/");
    expect(apexCo?.href).toContain("theme=light");
    expect(apexCo?.href).toContain("utm_source=apexskillrun");
    expect(apexCo?.href).toContain("utm_medium=promo_footer");
    expect(apexCo?.href).toContain("utm_campaign=apex-co");
    expect(apexCo?.href).toContain("utm_content=challenge");

    const mentorship = eligible.find((p) => p.id === "coach-mentorship");
    expect(mentorship?.title).toBe("Apex Method Mentorship");
    expect(mentorship?.href).toContain("https://apexmovement.co/coach");
    expect(mentorship?.href).toContain("utm_campaign=coach-mentorship");

    const apw = eligible.find((p) => p.id === "apw");
    expect(apw?.accent).toBe("zinc");
    expect(apw?.href).toContain("track=skill");
    expect(apw?.href).toContain("theme=light");
    expect(apw?.href).toContain("utm_campaign=apw");
  });

  it("builds prefilled Adopt This Challenge mailto links without mutating non-http URLs", () => {
    const mailto = getAdoptChallengeHref("ÉVRY 1");
    expect(mailto).toBe(
      "mailto:apexmovement@gmail.com?subject=Challenge%20Sponsorship%20Enquiry%3A%20%C3%89VRY%201",
    );
    expect(appendPromoUtm(mailto, "adopt-challenge", "challenge")).toBe(mailto);
  });

  it("avoids repeating the immediately previous promo across consecutive picks", () => {
    const ctx = {
      scope: "challenge" as const,
      theme: "dark" as const,
      entityCountry: "USA",
      entityState: "Colorado",
    };
    const first = pickRandomPromo(ctx, { rng: () => 0 });
    const second = pickRandomPromo(ctx, { rng: () => 0 });
    expect(second.id).not.toBe(first.id);
  });

  it("preserves internal apexskillrun promo UTMs on apex-co even when incoming session UTMs exist", () => {
    const mockStorage = new Map<string, string>();
    mockStorage.set(
      "asr_session_utms_v1",
      JSON.stringify({
        utm_source: "instagram",
        utm_medium: "story",
        utm_campaign: "external_bio",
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
      const apexCo = eligible.find((p) => p.id === "apex-co");
      expect(apexCo?.href).toContain("utm_source=apexskillrun");
      expect(apexCo?.href).toContain("utm_medium=promo_footer");
      expect(apexCo?.href).toContain("utm_campaign=apex-co");
      expect(apexCo?.href).not.toContain("utm_source=instagram");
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

    // Explicit Colorado challenge still surfaces Apex Denver even for overseas visitors
    const coloradoFromParis = getEligiblePromos({
      scope: "challenge",
      theme: "dark",
      entityKind: "challenge",
      entityCountry: "USA",
      entityState: "Colorado",
      timeZone: "Europe/Paris",
    });
    expect(coloradoFromParis.find((p) => p.id === "apex-denver")?.weight).toBe(3);

    // Verify canonical icon taxonomy across grassroots promos
    const playerPromos = getEligiblePromos({
      scope: "player",
      theme: "dark",
      isCertifiedSetter: false,
    });
    expect(playerPromos.find((p) => p.id === "submit-send")?.icon).toBe("plus");
    expect(playerPromos.find((p) => p.id === "setter-cert")?.icon).toBe("waypoints");
  });
});

