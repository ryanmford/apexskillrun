/**
 * Great-circle Haversine distance in kilometers between two [lat, lng] coordinates.
 */
export function computeDistanceKm(
  a: [number, number],
  b: [number, number],
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371; // Earth radius in km
  const dLat = toRad(b[0] - a[0]);
  const dLon = toRad(b[1] - a[1]);
  const lat1 = toRad(a[0]);
  const lat2 = toRad(b[0]);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLon = Math.sin(dLon / 2);
  const h =
    sinDLat * sinDLat +
    Math.cos(lat1) * Math.cos(lat2) * sinDLon * sinDLon;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Returns true if the GPS position shifted enough to warrant recalculating distances or camera follow.
 */
export function isSignificantGpsMove(
  prev: [number, number] | null,
  next: [number, number],
  thresholdKm = 0.05,
): boolean {
  if (!prev) return true;
  return computeDistanceKm(prev, next) >= thresholdKm;
}

export function isValidCoordPair(
  coords: [number, number] | null | undefined,
): coords is [number, number] {
  return Boolean(
    Array.isArray(coords) &&
      coords.length === 2 &&
      Number.isFinite(coords[0]) &&
      Number.isFinite(coords[1]),
  );
}

/**
 * Computes total sequential Haversine leg distance (in km) across an ordered
 * list of stops, optionally starting from `origin`.
 */
export function computeCircuitDistanceKm(
  origin: [number, number] | null | undefined,
  coordsList: Array<[number, number] | null | undefined>,
): number {
  const valid = coordsList.filter(isValidCoordPair);
  if (valid.length === 0) return 0;

  let total = 0;
  let prev: [number, number] | null = isValidCoordPair(origin) ? origin : null;

  for (const curr of valid) {
    if (prev) {
      total += computeDistanceKm(prev, curr);
    }
    prev = curr;
  }
  return total;
}

export interface RouteStopInput {
  key: string;
  coords: [number, number] | null | undefined;
}

/**
 * Orders stops using a greedy Nearest-Neighbor walk starting from `origin`.
 * When `origin` is unavailable (no GPS), evaluates each coordinated stop as
 * a candidate starting anchor and picks the shortest total open-path circuit,
 * appending any uncoordinated stops at the tail in their existing order.
 */
export function optimizeNearestNeighborCircuit(
  origin: [number, number] | null | undefined,
  stops: RouteStopInput[],
): {
  orderedKeys: string[];
  totalCircuitKm: number;
  coordinatedCount: number;
} {
  const withCoords: Array<{ key: string; coords: [number, number] }> = [];
  const withoutCoords: string[] = [];

  for (const stop of stops) {
    if (isValidCoordPair(stop.coords)) {
      withCoords.push({ key: stop.key, coords: stop.coords });
    } else {
      withoutCoords.push(stop.key);
    }
  }

  if (withCoords.length === 0) {
    return {
      orderedKeys: withoutCoords,
      totalCircuitKm: 0,
      coordinatedCount: 0,
    };
  }

  const runGreedyWalk = (
    initialAnchor: [number, number],
    seedOrdered: Array<{ key: string; coords: [number, number] }>,
    pool: Array<{ key: string; coords: [number, number] }>,
  ) => {
    const remaining = [...pool];
    const ordered = [...seedOrdered];
    let totalKm = 0;
    let anchor = initialAnchor;

    while (remaining.length > 0) {
      let bestIdx = 0;
      let bestDist = computeDistanceKm(anchor, remaining[0].coords);
      for (let i = 1; i < remaining.length; i++) {
        const d = computeDistanceKm(anchor, remaining[i].coords);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      const chosen = remaining.splice(bestIdx, 1)[0];
      totalKm += bestDist;
      ordered.push(chosen);
      anchor = chosen.coords;
    }

    return { ordered, totalKm };
  };

  if (isValidCoordPair(origin)) {
    const { ordered, totalKm } = runGreedyWalk(origin, [], withCoords);
    return {
      orderedKeys: [...ordered.map((s) => s.key), ...withoutCoords],
      totalCircuitKm: totalKm,
      coordinatedCount: withCoords.length,
    };
  }

  let bestWalk: {
    ordered: Array<{ key: string; coords: [number, number] }>;
    totalKm: number;
  } | null = null;

  for (let startIdx = 0; startIdx < withCoords.length; startIdx++) {
    const startStop = withCoords[startIdx];
    const rest = withCoords.filter((_, idx) => idx !== startIdx);
    const candidate = runGreedyWalk(startStop.coords, [startStop], rest);
    if (!bestWalk || candidate.totalKm < bestWalk.totalKm - 1e-6) {
      bestWalk = candidate;
    }
  }

  return {
    orderedKeys: [...(bestWalk?.ordered.map((s) => s.key) || []), ...withoutCoords],
    totalCircuitKm: bestWalk?.totalKm || 0,
    coordinatedCount: withCoords.length,
  };
}

/**
 * Builds a Google Maps multi-stop Walking Directions URL (`travelmode=walking`),
 * supporting up to 10 ordered challenge stops plus optional GPS `origin`.
 */
export function buildMultiStopWalkingUrl(
  origin: [number, number] | null | undefined,
  coordsList: Array<[number, number] | null | undefined>,
): string | null {
  const valid = coordsList.filter(isValidCoordPair).slice(0, 10);
  if (valid.length === 0) return null;

  const fmt = (c: [number, number]) => `${c[0].toFixed(6)},${c[1].toFixed(6)}`;
  const destination = valid[valid.length - 1];
  const waypoints = valid.slice(0, -1);

  const params = new URLSearchParams();
  params.set("api", "1");
  params.set("travelmode", "walking");
  if (isValidCoordPair(origin)) {
    params.set("origin", fmt(origin));
  }
  params.set("destination", fmt(destination));
  if (waypoints.length > 0) {
    params.set("waypoints", waypoints.map(fmt).join("|"));
  }

  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

/**
 * Builds a zero-API-cost Google Maps 360° Street View panorama URL (`map_action=pano`)
 * anchored at a Challenge's exact [lat, lng] coordinate.
 */
export function buildStreetViewPanoUrl(
  coords: [number, number] | null | undefined,
): string | null {
  if (!isValidCoordPair(coords)) return null;
  const [lat, lng] = coords;
  return `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat.toFixed(6)},${lng.toFixed(6)}`;
}
