import type { Feature, FeatureCollection, LineString, Point, Polygon } from "geojson";
import type { SkillData } from "../../../types";
import { getSkillRating, getSkillTierConfig } from "../../../lib/asr-utils";
import { computeDistanceKm } from "../../../lib/geo-utils";

export const DEFAULT_WORLD_CENTER: [number, number] = [-104.9903, 39.7392]; // Denver, CO [lng, lat] — Apex Movement roots
export const DEFAULT_WORLD_ZOOM = 2.2;
export const SINGLE_PIN_ZOOM = 17.5;

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  return computeDistanceKm([lat1, lon1], [lat2, lon2]);
}

export function formatDistanceKm(km: number): string {
  if (!Number.isFinite(km) || km < 0) return "0.00 KM";
  return `${km.toFixed(2)} KM`;
}

export function normalizeHeading(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  return ((deg % 360) + 360) % 360;
}

export function shortestAngleDelta(fromDeg: number, toDeg: number): number {
  const diff = ((toDeg - fromDeg + 540) % 360) - 180;
  return diff;
}

export function getAtmosphereFog(theme: "light" | "dark", isSatellite: boolean) {
  if (isSatellite) {
    return {
      color: "rgb(18, 24, 38)",
      "high-color": "rgb(9, 13, 24)",
      "horizon-blend": 0.08,
      "space-color": "rgb(4, 6, 12)",
      "star-intensity": 0.45,
    };
  }
  if (theme === "dark") {
    return {
      color: "rgb(16, 14, 24)",
      "high-color": "rgb(10, 8, 18)",
      "horizon-blend": 0.06,
      "space-color": "rgb(3, 3, 6)",
      "star-intensity": 0.35,
    };
  }
  return {
    color: "rgb(232, 236, 244)",
    "high-color": "rgb(198, 210, 232)",
    "horizon-blend": 0.06,
    "space-color": "rgb(220, 226, 238)",
    "star-intensity": 0,
  };
}

export function coordBucketKey(lat: number, lng: number): string {
  // ~1.1m bucket (5 decimal places) so distinct obstacles 2–15m apart stay separated
  // while exact duplicate takeoff coordinates still stack cleanly.
  return `${lat.toFixed(5)},${lng.toFixed(5)}`;
}

export interface ChallengeGeoProperties {
  skillKey: string;
  name: string;
  spotLabel: string;
  coordKey: string;
  rating: number;
  minRating: number;
  maxRating: number;
  tierColor: string;
  sends: number;
  cleared: boolean;
  clearedCount: number;
  raisesRating: boolean;
  ratingDelta: number;
  stackCount: number;
  isStackTop: boolean;
}

export function buildChallengesGeoJson(
  challenges: SkillData[],
  options?: {
    clearedSet?: Set<string>;
    upgradeDeltaMap?: Map<string, number>;
  },
): {
  geojson: FeatureCollection<Point, ChallengeGeoProperties>;
  stacksByCoordKey: Map<string, SkillData[]>;
} {
  const clearedSet = options?.clearedSet;
  const upgradeDeltaMap = options?.upgradeDeltaMap;
  const stacksByCoordKey = new Map<string, SkillData[]>();

  for (const c of challenges) {
    if (!c || (c as unknown as { isDivider?: boolean }).isDivider) continue;
    const coords = c.parsedCoords;
    if (!Array.isArray(coords) || coords.length !== 2) continue;
    const [lat, lng] = coords;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const key = coordBucketKey(lat, lng);
    const list = stacksByCoordKey.get(key);
    if (list) list.push(c);
    else stacksByCoordKey.set(key, [c]);
  }

  const features: Array<Feature<Point, ChallengeGeoProperties>> = [];

  stacksByCoordKey.forEach((group, coordKey) => {
    // Sort stack so highest LVL or upgrade target renders on top
    const sortedGroup = [...group].sort((a, b) => {
      const aName = (a.name || "").toUpperCase();
      const bName = (b.name || "").toUpperCase();
      const aDelta = upgradeDeltaMap?.get(aName) || 0;
      const bDelta = upgradeDeltaMap?.get(bName) || 0;
      if (aDelta > 0 && bDelta <= 0) return -1;
      if (bDelta > 0 && aDelta <= 0) return 1;
      return getSkillRating(b) - getSkillRating(a);
    });
    stacksByCoordKey.set(coordKey, sortedGroup);

    const top = sortedGroup[0];
    const [lat, lng] = top.parsedCoords!;
    const upperName = (top.name || "").toUpperCase();
    const rating = Math.round(getSkillRating(top));
    const tier = getSkillTierConfig(rating);

    const positiveRatings = sortedGroup
      .map((item) => Math.round(getSkillRating(item)))
      .filter((r) => r > 0);
    const minRating = positiveRatings.length > 0 ? Math.min(...positiveRatings) : 999;
    const maxRating = positiveRatings.length > 0 ? Math.max(...positiveRatings) : 0;

    const anyRaisesRating = sortedGroup.some(
      (item) => (upgradeDeltaMap?.get((item.name || "").toUpperCase()) || 0) > 0,
    );
    const clearedCount =
      clearedSet && clearedSet.size > 0
        ? sortedGroup.reduce(
            (acc, item) => acc + (clearedSet.has((item.name || "").toUpperCase()) ? 1 : 0),
            0,
          )
        : 0;
    const allCleared = clearedCount > 0 && clearedCount === sortedGroup.length;
    const bestDelta = Math.max(
      0,
      ...sortedGroup.map((item) => upgradeDeltaMap?.get((item.name || "").toUpperCase()) || 0),
    );

    const shortName =
      upperName.length > 22 ? `${upperName.slice(0, 21).trimEnd()}…` : upperName;
    const spotLabel =
      sortedGroup.length > 1
        ? `${shortName} +${sortedGroup.length - 1}`
        : rating > 0
          ? `${shortName} · ${rating}`
          : shortName;

    features.push({
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: [lng, lat],
      },
      properties: {
        skillKey: upperName,
        name: top.name,
        spotLabel,
        coordKey,
        rating,
        minRating,
        maxRating,
        tierColor: tier.pinHex,
        sends: Number(top.totalAllTimeRuns || top.totalRuns || 0),
        cleared: allCleared,
        clearedCount,
        raisesRating: anyRaisesRating,
        ratingDelta: Number(bestDelta.toFixed(2)),
        stackCount: sortedGroup.length,
        isStackTop: true,
      },
    });
  });

  return {
    geojson: {
      type: "FeatureCollection",
      features,
    },
    stacksByCoordKey,
  };
}

export function buildSelectedGeoJson(
  activeSkill: SkillData | null,
): FeatureCollection<Point, { name: string; tierColor: string }> {
  if (!activeSkill?.parsedCoords || activeSkill.parsedCoords.length !== 2) {
    return { type: "FeatureCollection", features: [] };
  }
  const [lat, lng] = activeSkill.parsedCoords;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { type: "FeatureCollection", features: [] };
  }
  const tier = getSkillTierConfig(getSkillRating(activeSkill));
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        geometry: {
          type: "Point",
          coordinates: [lng, lat],
        },
        properties: {
          name: activeSkill.name,
          tierColor: tier.pinHex,
        },
      },
    ],
  };
}

/**
 * Generates a geodesic accuracy ring polygon around [lng, lat] for a radius in meters.
 */
export function buildUserAccuracyGeoJson(
  lat: number | null,
  lng: number | null,
  accuracyMeters: number | null,
  steps = 48,
): FeatureCollection<Polygon> {
  if (
    lat === null ||
    lng === null ||
    accuracyMeters === null ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    !Number.isFinite(accuracyMeters) ||
    accuracyMeters <= 0
  ) {
    return { type: "FeatureCollection", features: [] };
  }

  const clampedMeters = Math.min(Math.max(accuracyMeters, 8), 2500);
  const earthRadius = 6378137;
  const latRad = (lat * Math.PI) / 180;
  const ring: Array<[number, number]> = [];

  for (let i = 0; i <= steps; i++) {
    const theta = (i / steps) * 2 * Math.PI;
    const dLat = (clampedMeters * Math.cos(theta)) / earthRadius;
    const dLng =
      (clampedMeters * Math.sin(theta)) / (earthRadius * Math.max(0.01, Math.cos(latRad)));
    const pLat = lat + (dLat * 180) / Math.PI;
    const pLng = lng + (dLng * 180) / Math.PI;
    ring.push([pLng, pLat]);
  }

  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        geometry: {
          type: "Polygon",
          coordinates: [ring],
        },
        properties: {},
      },
    ],
  };
}

export interface ClusterExtent {
  center: [number, number]; // [lng, lat]
  spanLng: number;
  spanLat: number;
  bounds: [[number, number], [number, number]];
}

/**
 * Computes antimeridian-safe bounding extent for a set of [lng, lat] coordinates.
 */
export function computeClusterExtent(coords: Array<[number, number]>): ClusterExtent | null {
  if (!coords || coords.length === 0) return null;

  let minLat = Infinity;
  let maxLat = -Infinity;
  const lngs: number[] = [];

  for (const [lng, lat] of coords) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    lngs.push((((lng + 180) % 360) + 360) % 360 - 180);
  }

  if (lngs.length === 0) return null;
  lngs.sort((a, b) => a - b);

  // Find largest gap across the 360° circle (handles Pacific antimeridian cleanly)
  let maxGap = -1;
  let gapIndex = 0;
  for (let i = 0; i < lngs.length; i++) {
    const next = i === lngs.length - 1 ? lngs[0] + 360 : lngs[i + 1];
    const gap = next - lngs[i];
    if (gap > maxGap) {
      maxGap = gap;
      gapIndex = i;
    }
  }

  const west = lngs[(gapIndex + 1) % lngs.length];
  let east = lngs[gapIndex];
  if (east < west) east += 360;

  const spanLng = Math.max(0, east - west);
  const spanLat = Math.max(0, maxLat - minLat);
  let centerLng = west + spanLng / 2;
  if (centerLng > 180) centerLng -= 360;
  const centerLat = (minLat + maxLat) / 2;

  return {
    center: [centerLng, centerLat],
    spanLng,
    spanLat,
    bounds: [
      [west, minLat],
      [east > 180 ? east - 360 : east, maxLat],
    ],
  };
}

/**
 * Determines decisive camera target when clicking a cluster so users never get stuck
 * doing tiny +0.2 zoom increments.
 */
export function resolveClusterClickCamera(
  currentZoom: number,
  expansionZoom: number | null,
  clusterCenter: [number, number],
  extent: ClusterExtent | null,
): { center: [number, number]; zoom: number } {
  const minStepZoom = currentZoom + 2.2;
  const baseTarget =
    typeof expansionZoom === "number" && Number.isFinite(expansionZoom)
      ? Math.max(expansionZoom + 0.5, minStepZoom)
      : minStepZoom;

  if (extent && extent.spanLng < 0.002 && extent.spanLat < 0.002) {
    return {
      center: extent.center,
      zoom: Math.max(baseTarget, SINGLE_PIN_ZOOM),
    };
  }

  return {
    center: extent ? extent.center : clusterCenter,
    zoom: Math.min(16.5, baseTarget),
  };
}

export interface SessionQueueStopProperties {
  name: string;
  stopNumber: number;
  label: string;
}

/**
 * Builds ordered dashed route LineString + numbered stop Point features (1..N)
 * for the active Session Queue on the map.
 */
export function buildSessionQueueGeoJson(
  queuedNames: string[],
  challenges: SkillData[],
): {
  lineGeoJson: FeatureCollection<LineString>;
  stopsGeoJson: FeatureCollection<Point, SessionQueueStopProperties>;
} {
  if (!Array.isArray(queuedNames) || queuedNames.length === 0) {
    return {
      lineGeoJson: { type: "FeatureCollection", features: [] },
      stopsGeoJson: { type: "FeatureCollection", features: [] },
    };
  }

  const byUpper = new Map<string, SkillData>();
  for (const c of challenges) {
    if (!c || (c as unknown as { isDivider?: boolean }).isDivider) continue;
    const key = (c.name || "").toUpperCase();
    if (key && !byUpper.has(key)) byUpper.set(key, c);
  }

  const validStops: Array<{ name: string; coords: [number, number] }> = [];
  for (const rawName of queuedNames) {
    const upper = String(rawName || "").toUpperCase();
    const item = byUpper.get(upper);
    const coords = item?.parsedCoords;
    if (
      item &&
      Array.isArray(coords) &&
      coords.length === 2 &&
      Number.isFinite(coords[0]) &&
      Number.isFinite(coords[1])
    ) {
      validStops.push({ name: item.name, coords });
    }
  }

  const stopFeatures: Array<Feature<Point, SessionQueueStopProperties>> =
    validStops.map((stop, idx) => {
      const stopNumber = idx + 1;
      return {
        type: "Feature",
        geometry: {
          type: "Point",
          coordinates: [stop.coords[1], stop.coords[0]],
        },
        properties: {
          name: stop.name,
          stopNumber,
          label: String(stopNumber),
        },
      };
    });

  const lineFeatures: Array<Feature<LineString>> =
    validStops.length >= 2
      ? [
          {
            type: "Feature",
            geometry: {
              type: "LineString",
              coordinates: validStops.map((s) => [s.coords[1], s.coords[0]]),
            },
            properties: {},
          },
        ]
      : [];

  return {
    lineGeoJson: {
      type: "FeatureCollection",
      features: lineFeatures,
    },
    stopsGeoJson: {
      type: "FeatureCollection",
      features: stopFeatures,
    },
  };
}

