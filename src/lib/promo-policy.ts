import {
  CONFIG,
  appendEcosystemUtm,
  buildApwEntityPath,
  buildSisterAppUrl,
  buildSpeedRunEntityPath,
} from "./core-utils";
import { computeDistanceKm } from "./geo-utils";
import { classifyTimeZoneToWorldRegion } from "../components/views/map/map-utils";

/**
 * Apex Ecosystem Profile Promo & Commercialization Policy:
 * - "player": Personal player / setter profiles. Strictly FREE-ONLY promos.
 *   Never render paid programs, challenge sponsorships, gym ads, or merch on personal profiles.
 *   Future athlete-level commercialization is permitted ONLY via an explicit per-player
 *   opt-in sponsor field (e.g. athleteSponsorName / athleteSponsorUrl), never from this pool.
 * - "challenge": Primary commercial surface. Unsponsored challenges display a permanent slim
 *   "Adopt This Challenge" sponsorship strip plus 1 rotated commercial/ecosystem card
 *   (deduplicating APW and triggering a 3× "Claim 1st Send" / "Log a Send" prompt when <= 2 sends).
 *   Already-sponsored challenges show their top paid Sponsor pill plus 1 rotated card.
 * - "page": Non-personal views & community profiles (Home, Rankings, HOF, Gyms/Teams, Regions).
 *   Rotates 1 card across commercial + ecosystem + free promos (with a 4× "Set a Challenge"
 *   callout on 0-challenge regions).
 */
export type PromoScope = "player" | "challenge" | "page";

export type PromoTier = "free" | "paid";

export type PromoIconName =
  | "plus"
  | "network"
  | "waypoints"
  | "zap"
  | "globe"
  | "trending-up"
  | "building"
  | "shopping-bag"
  | "book-open"
  | "youtube";

export type PromoAccent = "purple" | "blue" | "orange" | "emerald" | "amber" | "zinc";

export type PromoId =
  | "submit-send"
  | "submit-challenge"
  | "parkour-skool"
  | "apex-blog"
  | "speed-run"
  | "apw"
  | "youtube"
  | "coach-mentorship"
  | "apex-denver"
  | "apex-merch";

export interface PromoContext {
  scope: PromoScope;
  theme: "light" | "dark";
  entityKind?: "player" | "setter" | "challenge" | "gym" | "team" | "region";
  entityName?: string;
  entitySlug?: string;
  entityCountry?: string;
  entityState?: string;
  entityLocation?: string;
  userLocation?: [number, number] | null;
  timeZone?: string | null;
  hasPaidSponsor?: boolean;
  isCertifiedSetter?: boolean;
  sendCount?: number;
  challengeCount?: number;
}

export interface ResolvedPromoItem {
  id: PromoId;
  tier: PromoTier;
  title: string;
  subtitle: string;
  ctaLabel?: string;
  href?: string;
  action?: "submit" | "submit-challenge";
  icon: PromoIconName;
  accent: PromoAccent;
  weight: number;
  analyticsType: string;
}

export const SEEN_PROMOS_STORAGE_KEY = "asr_seen_promos_v1";

const DENVER_COORDS: [number, number] = [39.7392, -104.9903];
const DENVER_RADIUS_KM = 150;

const COLORADO_TOKENS = [
  "colorado",
  "denver",
  "boulder",
  "morrison",
  "lakewood",
  "arvada",
  "westminster",
  "littleton",
  "aurora",
  "fort collins",
  "colorado springs",
  "golden",
  "longmont",
  "thornton",
  "broomfield",
];

const US_COUNTRY_TOKENS = ["usa", "u.s.a", "u.s.", "united states", "america"];

function hasGeoToken(haystack: string, tokens: string[]): boolean {
  if (!haystack) return false;
  return tokens.some((tok) => {
    const escaped = tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(^|[^a-z])${escaped}([^a-z]|$)`, "i").test(haystack);
  });
}

function resolvePromoTimeZone(ctx: PromoContext): string | null {
  if (ctx.timeZone !== undefined) return ctx.timeZone;
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

function isColoradoTimeZone(tz: string | null | undefined): boolean {
  const lower = String(tz || "").trim().toLowerCase();
  return (
    lower === "america/denver" ||
    lower === "us/mountain" ||
    lower === "mst7mdt"
  );
}

function isColoradoOrNearDenver(ctx: PromoContext): boolean {
  if (
    Array.isArray(ctx.userLocation) &&
    ctx.userLocation.length === 2 &&
    Number.isFinite(ctx.userLocation[0]) &&
    Number.isFinite(ctx.userLocation[1])
  ) {
    if (computeDistanceKm(ctx.userLocation, DENVER_COORDS) <= DENVER_RADIUS_KM) {
      return true;
    }
  }
  const state = String(ctx.entityState || "").trim();
  if (/^co$/i.test(state) || /^colorado$/i.test(state)) return true;

  const combined = [ctx.entityState, ctx.entityLocation, ctx.entityName]
    .filter(Boolean)
    .join(" ");
  if (hasGeoToken(combined, COLORADO_TOKENS)) return true;

  const geoContext = [ctx.entityCountry, ctx.entityState, ctx.entityLocation]
    .filter(Boolean)
    .join(" ")
    .trim();
  if (!geoContext && isColoradoTimeZone(resolvePromoTimeZone(ctx))) {
    return true;
  }
  return false;
}

function isDenverEligible(ctx: PromoContext): boolean {
  const cleanName = String(ctx.entityName || "").trim().toLowerCase();
  // Never advertise Apex Denver on the Apex Denver gym profile itself
  if (cleanName.includes("apex denver")) return false;

  if (isColoradoOrNearDenver(ctx)) return true;

  const geoContext = [ctx.entityCountry, ctx.entityState, ctx.entityLocation]
    .filter(Boolean)
    .join(" ")
    .trim();

  // If entity has explicit geographic metadata, restrict Apex Denver to US locations
  if (geoContext) {
    return (
      hasGeoToken(geoContext, US_COUNTRY_TOKENS) ||
      /\bUS\b/.test(geoContext)
    );
  }

  // General non-entity pages (Home, Rankings, HOF): allow unless user GPS or timezone is clearly outside US/North America
  if (
    Array.isArray(ctx.userLocation) &&
    ctx.userLocation.length === 2 &&
    Number.isFinite(ctx.userLocation[0]) &&
    Number.isFinite(ctx.userLocation[1])
  ) {
    const [lat, lng] = ctx.userLocation;
    return lat >= 24 && lat <= 50 && lng >= -126 && lng <= -66;
  }

  const tzRegion = classifyTimeZoneToWorldRegion(resolvePromoTimeZone(ctx));
  if (tzRegion && tzRegion !== "north_america") {
    return false;
  }

  return true;
}

export function appendPromoUtm(
  rawUrl: string,
  promoId: string,
  scope: PromoScope,
): string {
  return appendEcosystemUtm(rawUrl, "promo_footer", promoId, scope);
}

export function getAdoptChallengeHref(
  challengeName?: string,
  locationLabel?: string,
): string {
  const cleanName = String(challengeName || "").trim();
  const cleanLocation = String(locationLabel || "").trim();
  const subject = encodeURIComponent(
    cleanName
      ? `Challenge Sponsorship Enquiry: ${cleanName}`
      : "Challenge Sponsorship Enquiry",
  );
  if (cleanLocation && cleanLocation.toUpperCase() !== "UNKNOWN") {
    const body = encodeURIComponent(
      `Hi Apex team,\n\nI'd like to inquire about sponsoring ${
        cleanName || "an official challenge"
      } (${cleanLocation}) on Apex Skill Run.\n`,
    );
    return `mailto:apexmovement@gmail.com?subject=${subject}&body=${body}`;
  }
  return `mailto:apexmovement@gmail.com?subject=${subject}`;
}

export function getEligiblePromos(ctx: PromoContext): ResolvedPromoItem[] {
  const {
    scope,
    theme,
    entityKind,
    entityName,
    entitySlug,
    sendCount,
    challengeCount,
  } = ctx;
  const cleanName = String(entityName || "").trim();
  const cleanSlug = String(entitySlug || "").trim();

  const speedRunPath =
    entityKind === "player" || entityKind === "setter"
      ? buildSpeedRunEntityPath(entityKind, cleanSlug)
      : entityKind === "challenge" || entityKind === "region"
        ? buildSpeedRunEntityPath(entityKind, cleanSlug, {
            country: ctx.entityCountry,
          })
        : undefined;
  const speedRunHref = appendPromoUtm(
    buildSisterAppUrl(CONFIG.LINKS.SPEED_RUN, {
      path: speedRunPath,
      theme,
      forwardUtms: false,
    }),
    "speed-run",
    scope,
  );

  const apwPath =
    entityKind === "challenge"
      ? buildApwEntityPath("challenge", cleanSlug, { name: cleanName || undefined })
      : entityKind === "player" || entityKind === "setter"
        ? buildApwEntityPath(entityKind, cleanSlug)
        : entityKind === "region"
          ? buildApwEntityPath("region", cleanSlug, {
              name: cleanName || undefined,
              country: ctx.entityCountry,
            })
          : undefined;
  const apwHref = appendPromoUtm(
    buildSisterAppUrl(CONFIG.LINKS.APW, {
      path: apwPath,
      theme,
      forwardUtms: false,
    }),
    "apw",
    scope,
  );

  const coloradoBoost = isColoradoOrNearDenver(ctx);
  const denverAllowed = isDenverEligible(ctx);
  const isGymProfile = entityKind === "gym";
  const isLowSendChallenge =
    scope === "challenge" &&
    typeof sendCount === "number" &&
    Number.isFinite(sendCount) &&
    sendCount <= 2;
  const isZeroChallengeRegion =
    scope === "page" &&
    entityKind === "region" &&
    typeof challengeCount === "number" &&
    challengeCount === 0;

  const submitSendTitle = isLowSendChallenge
    ? sendCount <= 0
      ? "Claim 1st Send"
      : "Log a Send"
    : "Submit a Send";
  const submitSendSubtitle = isLowSendChallenge
    ? sendCount <= 0
      ? "0 sends logged. Put the 1st send on video."
      : sendCount === 1
        ? "Only 1 send logged. Add your send video."
        : "Only 2 sends logged. Add your send video."
    : "Pass or fail. Log verified video proof.";

  const catalog: ResolvedPromoItem[] = [
    // --- FREE / GRASSROOTS POOL ---
    {
      id: "submit-send",
      tier: "free",
      title: submitSendTitle,
      subtitle: submitSendSubtitle,
      action: "submit",
      icon: "plus",
      accent: "blue",
      weight: isLowSendChallenge ? 3 : scope === "player" ? 2 : 1,
      analyticsType: "promo_submit_send",
    },
    {
      id: "submit-challenge",
      tier: "free",
      title: "Set a Challenge",
      subtitle: isZeroChallengeRegion
        ? "No challenges mapped here yet. Set the first one."
        : "Map permanent urban geometry & log the 1st send",
      action: "submit-challenge",
      icon: "waypoints",
      accent: "emerald",
      weight: isZeroChallengeRegion ? 4 : entityKind === "setter" ? 2 : 1,
      analyticsType: "promo_submit_challenge",
    },
    {
      id: "parkour-skool",
      tier: "free",
      title: "Apex Parkour Skool",
      subtitle: "Free community, training library & send audits",
      href: appendPromoUtm(CONFIG.SKOOL_LINK, "parkour-skool", scope),
      icon: "network",
      accent: "blue",
      weight: scope === "player" ? 2 : 1,
      analyticsType: "promo_parkour_skool",
    },
    {
      id: "apex-blog",
      tier: "free",
      title: "Apex Substack",
      subtitle: "Skill parkour essays, surface literacy & notes",
      href: appendPromoUtm(CONFIG.LINKS.SUBSTACK, "apex-blog", scope),
      icon: "book-open",
      accent: "zinc",
      weight: 1,
      analyticsType: "promo_apex_blog",
    },
    {
      id: "speed-run",
      tier: "free",
      title: "Apex Speed Run",
      subtitle: "Race the clock on official global courses",
      href: speedRunHref,
      icon: "zap",
      accent: "orange",
      weight: 1,
      analyticsType: "promo_speed_run",
    },
    {
      id: "apw",
      tier: "free",
      title: "Apex Parkour World",
      subtitle: "Unified career levels, spots & coaches",
      href: apwHref,
      icon: "globe",
      accent: "zinc",
      weight: 1,
      analyticsType: "promo_apw",
    },
    {
      id: "youtube",
      tier: "free",
      title: "Apex YouTube",
      subtitle: "Breakdowns, documentaries & movement study",
      href: appendPromoUtm(CONFIG.LINKS.YOUTUBE, "youtube", scope),
      icon: "youtube",
      accent: "zinc",
      weight: 1,
      analyticsType: "promo_youtube",
    },
    // --- PAID / COMMERCIAL POOL (Strictly blocked on personal player profiles) ---
    {
      id: "coach-mentorship",
      tier: "paid",
      title: "Apex Method Mentorship",
      subtitle: "Turn parkour craft into coaching systems & income",
      href: appendPromoUtm(
        buildSisterAppUrl(CONFIG.LINKS.COACH_MENTORSHIP, {
          theme,
          forwardUtms: false,
        }),
        "coach-mentorship",
        scope,
      ),
      icon: "trending-up",
      accent: "amber",
      weight: isGymProfile ? 3 : 2,
      analyticsType: "promo_coach_mentorship",
    },
    {
      id: "apex-denver",
      tier: "paid",
      title: "Apex Denver",
      subtitle: "Train at the flagship Apex gym in Colorado",
      href: appendPromoUtm(CONFIG.LINKS.DENVER, "apex-denver", scope),
      icon: "building",
      accent: "emerald",
      weight: coloradoBoost ? 3 : 1,
      analyticsType: "promo_apex_denver",
    },
    {
      id: "apex-merch",
      tier: "paid",
      title: "Apex Movement Gear",
      subtitle: "Official Apex apparel & training essentials",
      href: appendPromoUtm(CONFIG.LINKS.SHOP, "apex-merch", scope),
      icon: "shopping-bag",
      accent: "zinc",
      weight: 1,
      analyticsType: "promo_apex_merch",
    },
  ];

  return catalog.filter((item) => {
    // Hard policy gate: personal player profiles are strictly FREE-ONLY
    // (Speed Run & APW live permanently as compact identity rows in Bio)
    if (scope === "player") {
      if (item.tier !== "free") return false;
      if (
        item.id === "speed-run" ||
        item.id === "apw" ||
        item.id === "youtube"
      ) {
        return false;
      }
      return true;
    }

    // Geo-target & self-exclude Apex Denver
    if (item.id === "apex-denver" && !denverAllowed) {
      return false;
    }

    // Challenge profiles already render a dedicated "EXPLORE SPOT ON APEX PARKOUR WORLD"
    // button and top Submit CTA — only surface submit-send when sends <= 2
    if (scope === "challenge") {
      if (item.id === "apw" || item.id === "submit-challenge") return false;
      if (item.id === "submit-send" && !isLowSendChallenge) return false;
      return true;
    }

    // General page footers only surface submit-challenge on 0-challenge regions
    if (scope === "page" && item.id === "submit-challenge" && !isZeroChallengeRegion) {
      return false;
    }

    return true;
  });
}

let lastShownPromoId: PromoId | null = null;

function resolvePromoSessionStorage(): Storage | null {
  try {
    if (typeof window !== "undefined" && window.sessionStorage) {
      return window.sessionStorage;
    }
    if (typeof sessionStorage !== "undefined" && sessionStorage) {
      return sessionStorage;
    }
  } catch {
    // ignore SecurityError in restricted iframes
  }
  return null;
}

function readSeenPromoIds(): Set<PromoId> {
  const storage = resolvePromoSessionStorage();
  if (!storage) return new Set();
  try {
    const raw = storage.getItem(SEEN_PROMOS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(
      parsed.filter((v): v is PromoId => typeof v === "string" && v.length > 0),
    );
  } catch {
    return new Set();
  }
}

function writeSeenPromoIds(ids: Iterable<PromoId>): void {
  const storage = resolvePromoSessionStorage();
  if (!storage) return;
  try {
    storage.setItem(SEEN_PROMOS_STORAGE_KEY, JSON.stringify(Array.from(ids)));
  } catch {
    // ignore quota / restricted storage errors
  }
}

export function resetLastShownPromo(): void {
  lastShownPromoId = null;
  const storage = resolvePromoSessionStorage();
  if (storage && typeof storage.removeItem === "function") {
    try {
      storage.removeItem(SEEN_PROMOS_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
}

export function pickRandomPromo(
  ctx: PromoContext,
  options?: {
    excludeId?: PromoId | null;
    rng?: () => number;
    rememberSelection?: boolean;
  },
): ResolvedPromoItem {
  const eligible = getEligiblePromos(ctx);
  if (eligible.length === 0) {
    throw new Error(`No eligible promos configured for scope "${ctx.scope}"`);
  }

  const excludeId =
    options && "excludeId" in options ? options.excludeId : lastShownPromoId;
  const basePool =
    eligible.length > 1 && excludeId
      ? eligible.filter((item) => item.id !== excludeId)
      : eligible;

  const seenIds = readSeenPromoIds();
  const unseenPool = basePool.filter((item) => !seenIds.has(item.id));
  const pool = unseenPool.length > 0 ? unseenPool : basePool;

  const totalWeight = pool.reduce(
    (sum, item) => sum + Math.max(1, item.weight),
    0,
  );
  const rand = options?.rng
    ? options.rng()
    : typeof window === "undefined"
      ? 0
      : Math.random();

  let threshold = Math.max(0, Math.min(0.999999, rand)) * totalWeight;
  let chosen = pool[pool.length - 1];
  for (const item of pool) {
    threshold -= Math.max(1, item.weight);
    if (threshold < 0) {
      chosen = item;
      break;
    }
  }

  if (options?.rememberSelection !== false) {
    lastShownPromoId = chosen.id;
    const nextSeen =
      unseenPool.length > 0 ? new Set(seenIds) : new Set<PromoId>();
    nextSeen.add(chosen.id);
    writeSeenPromoIds(nextSeen);
  }

  return chosen;
}
