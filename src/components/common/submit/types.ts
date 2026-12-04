import { normalizeForSearch } from "../../../lib/asr-utils";
import { getMapboxAccessToken } from "../../../lib/mapbox";
import type { SubmitCapabilities, UploadedClipMeta } from "../../../lib/submission-utils";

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
  location?: string;
  description?: string;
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

export function computeDistanceKm(a: [number, number], b: [number, number]): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b[0] - a[0]);
  const dLon = toRad(b[1] - a[1]);
  const lat1 = toRad(a[0]);
  const lat2 = toRad(b[0]);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export async function reverseGeocodeMapbox(
  lat: number,
  lng: number,
): Promise<{ city: string; state: string; country: string } | null> {
  try {
    const token = getMapboxAccessToken();
    if (!token) return null;
    const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${lng.toFixed(6)},${lat.toFixed(6)}.json?types=place,region,country&limit=3&access_token=${encodeURIComponent(token)}`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!resp.ok) return null;
    const json = (await resp.json()) as {
      features?: Array<{ id?: string; text?: string; place_type?: string[] }>;
    };
    const features = json.features || [];
    let city = "";
    let state = "";
    let country = "";
    for (const f of features) {
      const types = f.place_type || [];
      if (!city && types.includes("place") && f.text) city = f.text;
      if (!state && types.includes("region") && f.text) state = f.text;
      if (!country && types.includes("country") && f.text) country = f.text;
    }
    if (!city && !country) return null;
    return { city, state, country };
  } catch {
    return null;
  }
}

export async function forwardGeocodeMapbox(
  query: string,
  proximity?: [number, number] | null,
): Promise<PlaceSearchResult[]> {
  const clean = query.trim();
  if (clean.length < 2) return [];
  try {
    const token = getMapboxAccessToken();
    if (!token) return [];
    const proxParam = proximity
      ? `&proximity=${proximity[1].toFixed(4)},${proximity[0].toFixed(4)}`
      : "";
    const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(clean)}.json?limit=5&types=poi,address,neighborhood,locality,place${proxParam}&access_token=${encodeURIComponent(token)}`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!resp.ok) return [];
    const json = (await resp.json()) as {
      features?: Array<{
        id?: string;
        text?: string;
        place_name?: string;
        center?: [number, number];
        place_type?: string[];
        context?: Array<{ id?: string; text?: string }>;
      }>;
    };
    const out: PlaceSearchResult[] = [];
    for (const f of json.features || []) {
      if (!f.center || f.center.length < 2) continue;
      const [lng, lat] = f.center;
      let city = f.place_type?.includes("place") ? f.text || "" : "";
      let state = "";
      let country = "";
      for (const ctx of f.context || []) {
        const cid = ctx.id || "";
        if (!city && cid.startsWith("place.") && ctx.text) city = ctx.text;
        if (!state && cid.startsWith("region.") && ctx.text) state = ctx.text;
        if (!country && cid.startsWith("country.") && ctx.text) country = ctx.text;
      }
      out.push({
        id: f.id || `${lat},${lng}`,
        name: f.text || f.place_name || clean,
        placeName: f.place_name || f.text || clean,
        lat,
        lng,
        city,
        state,
        country,
      });
    }
    return out;
  } catch {
    return [];
  }
}
