import { normalizeForSearch } from "../../../lib/asr-utils";
import type { ProjectedSendImpact } from "../../../lib/asr-client-stats";
import { computeDistanceKm } from "../../../lib/geo-utils";
import { getMapboxAccessToken } from "../../../lib/mapbox";
import {
  createTimeoutSignal,
  normalizeLocationFields,
  type SubmitCapabilities,
  type UploadedClipMeta,
} from "../../../lib/submission-utils";

export { computeDistanceKm };

export type SubmitMode = "send" | "challenge";
export type ChallengeStep = 1 | 2 | 3;
export type UploadCapabilities = SubmitCapabilities;
export type { UploadedClipMeta };

export interface ConfirmationPayload {
  kind: SubmitMode;
  sendId: string;
  challengeName: string;
  playerName: string;
  division: "M" | "F";
  date: string;
  videoUrl: string;
  lvl?: number;
  feltLvl?: number | null;
  location?: string;
  city?: string;
  country?: string;
  coordinates?: string;
  challengeType?: string;
  textures?: string;
  description?: string;
  leadSetters?: string;
  assistantSetters?: string;
  filmer?: string;
  projectedImpact?: ProjectedSendImpact | null;
  canOpenChallenge?: boolean;
}

export interface PersonSuggestion {
  key: string;
  name: string;
  gender?: "M" | "F";
  region?: string;
  countryName?: string;
  shoe?: string;
  subtitle: string;
  weight: number;
  searchKey: string;
}

export interface VideoMetaDetected {
  recordedDate?: string;
  coords?: { lat: number; lng: number };
  durationSec?: number;
  sizeBytes?: number;
  fps?: number;
}

export interface NearbyPinMarker {
  name: string;
  lat: number;
  lng: number;
  lvl?: number;
}

export interface PlaceSearchResult {
  id: string;
  name: string;
  placeName: string;
  lat: number;
  lng: number;
  city: string;
  state: string;
  country: string;
}

export const DEFAULT_CHALLENGE_TYPES = [
  "Campus",
  "Street",
  "Park",
];

export const SURFACE_TEXTURE_PRESETS = [
  "Concrete",
  "Brick",
  "Metal",
  "Rail",
  "Stone",
  "Wood",
  "Painted",
] as const;

export const LEVEL_TIER_PRESETS = [
  {
    label: "ENTRY",
    range: "1–19",
    midpoint: 10,
    desc: "Beginner friendly",
    activeCls: "bg-emerald-600 border-emerald-500 text-white",
  },
  {
    label: "CORE",
    range: "20–39",
    midpoint: 30,
    desc: "Everyday parkour",
    activeCls: "bg-sky-600 border-sky-500 text-white",
  },
  {
    label: "SOLID",
    range: "40–59",
    midpoint: 50,
    desc: "Technical challenge",
    activeCls: "bg-amber-600 border-amber-500 text-white",
  },
  {
    label: "HARD",
    range: "60–79",
    midpoint: 70,
    desc: "Advanced",
    activeCls: "bg-rose-600 border-rose-500 text-white",
  },
  {
    label: "APEX",
    range: "80–100",
    midpoint: 90,
    desc: "Elite / Pro",
    activeCls: "bg-purple-600 border-purple-500 text-white",
  },
] as const;

export function rankTextMatch(rawLabel: string, normQuery: string): number {
  const norm = normalizeForSearch(rawLabel);
  if (!norm || !normQuery) return 3;
  if (norm === normQuery) return 0;
  if (norm.startsWith(normQuery)) return 1;
  if (norm.includes(` ${normQuery}`)) return 2;
  return 3;
}

export interface MapboxGeocodeFeature {
  id?: string;
  text?: string;
  place_name?: string;
  center?: [number, number];
  place_type?: string[];
  context?: Array<{ id?: string; text?: string }>;
}

/**
 * Extracts normalized { city, state, country } from Mapbox Geocoding v5 features.
 * Prioritizes `place` (e.g., Tokyo, London, Seattle) over `locality` (ward/borough)
 * while still falling back to `locality` for unincorporated towns.
 */
export function parseMapboxReverseFeatures(
  features: MapboxGeocodeFeature[],
): { city: string; state: string; country: string } | null {
  let placeCity = "";
  let localityCity = "";
  let districtCity = "";
  let neighborhoodCity = "";
  let state = "";
  let country = "";

  for (const f of features) {
    const types = f.place_type || [];
    if (!placeCity && types.includes("place") && f.text) placeCity = f.text;
    if (!localityCity && types.includes("locality") && f.text) localityCity = f.text;
    if (!districtCity && types.includes("district") && f.text) districtCity = f.text;
    if (!neighborhoodCity && types.includes("neighborhood") && f.text) neighborhoodCity = f.text;
    if (!state && types.includes("region") && f.text) state = f.text;
    if (!country && types.includes("country") && f.text) country = f.text;

    for (const ctx of f.context || []) {
      const cid = ctx.id || "";
      if (!placeCity && cid.startsWith("place.") && ctx.text) placeCity = ctx.text;
      if (!localityCity && cid.startsWith("locality.") && ctx.text) localityCity = ctx.text;
      if (!districtCity && cid.startsWith("district.") && ctx.text) districtCity = ctx.text;
      if (!neighborhoodCity && cid.startsWith("neighborhood.") && ctx.text)
        neighborhoodCity = ctx.text;
      if (!state && cid.startsWith("region.") && ctx.text) state = ctx.text;
      if (!country && cid.startsWith("country.") && ctx.text) country = ctx.text;
    }
  }

  const city = placeCity || localityCity || districtCity || neighborhoodCity;
  if (!city && !country) return null;
  return normalizeLocationFields({ city, state, country });
}

export async function reverseGeocodeMapbox(
  lat: number,
  lng: number,
): Promise<{ city: string; state: string; country: string } | null> {
  try {
    const token = getMapboxAccessToken();
    if (!token) return null;
    // NOTE: Mapbox Geocoding v5 rejects `limit` when multiple `types` are passed (HTTP 422).
    // Omitting `limit` returns one matching feature per requested type in hierarchy order.
    const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${lng.toFixed(6)},${lat.toFixed(6)}.json?types=place,locality,region,country&language=en&access_token=${encodeURIComponent(token)}`;
    const resp = await fetch(url, { signal: createTimeoutSignal(6000) });
    if (!resp.ok) return null;
    const json = (await resp.json()) as { features?: MapboxGeocodeFeature[] };
    return parseMapboxReverseFeatures(json.features || []);
  } catch {
    return null;
  }
}

export async function forwardGeocodeMapbox(
  query: string,
  proximity?: [number, number] | null,
  externalSignal?: AbortSignal,
): Promise<PlaceSearchResult[]> {
  const clean = query.trim();
  if (clean.length < 2) return [];
  try {
    const token = getMapboxAccessToken();
    if (!token) return [];
    const proxParam = proximity
      ? `&proximity=${proximity[1].toFixed(4)},${proximity[0].toFixed(4)}`
      : "";
    const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(clean)}.json?limit=5&types=poi,address,neighborhood,locality,place&language=en${proxParam}&access_token=${encodeURIComponent(token)}`;
    const resp = await fetch(url, { signal: externalSignal ?? createTimeoutSignal(6000) });
    if (!resp.ok) return [];
    const json = (await resp.json()) as { features?: MapboxGeocodeFeature[] };
    const out: PlaceSearchResult[] = [];
    for (const f of json.features || []) {
      if (!f.center || f.center.length < 2) continue;
      const [lng, lat] = f.center;
      const parsed = parseMapboxReverseFeatures([f]);
      out.push({
        id: f.id || `${lat},${lng}`,
        name: f.text || f.place_name || clean,
        placeName: f.place_name || f.text || clean,
        lat,
        lng,
        city: parsed?.city || "",
        state: parsed?.state || "",
        country: parsed?.country || "",
      });
    }
    return out;
  } catch {
    return [];
  }
}
