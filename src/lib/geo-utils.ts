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
