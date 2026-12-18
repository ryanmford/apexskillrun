import { useCallback, useEffect, useRef, useState } from "react";
import { useAppStore } from "../store/useAppStore";
import {
  normalizeHeading,
  saveCoarseHomeAnchor,
} from "../components/views/map/map-utils";

export type TrackingMode = "idle" | "follow" | "compass";

interface UseUserLocationOptions {
  isActive?: boolean;
  onFirstFix?: (coords: [number, number]) => void;
  onFollowUpdate?: (coords: [number, number]) => void;
}

function shortestAngleDelta(fromDeg: number, toDeg: number): number {
  let delta = ((toDeg - fromDeg + 540) % 360) - 180;
  if (delta < -180) delta += 360;
  return delta;
}

function classifyGeoError(err: GeolocationPositionError): string {
  const msg = String(err.message || "").toLowerCase();
  if (
    msg.includes("permissions policy") ||
    msg.includes("feature policy") ||
    msg.includes("disallowed")
  ) {
    return "Location blocked by browser or embedded frame permissions policy.";
  }
  switch (err.code) {
    case err.PERMISSION_DENIED:
      return "Location permission denied. Enable GPS access in browser settings to locate nearby challenges.";
    case err.POSITION_UNAVAILABLE:
      return "GPS signal unavailable. Check device location services or step outdoors.";
    case err.TIMEOUT:
      return "Location request timed out. Tap Locate again to retry.";
    default:
      return "Unable to determine your location right now.";
  }
}

export function useUserLocation(options: UseUserLocationOptions = {}) {
  const userLocation = useAppStore((s) => s.userLocation);
  const setUserLocation = useAppStore((s) => s.setUserLocation);
  const userLocationAccuracy = useAppStore((s) => s.userLocationAccuracy);
  const setUserLocationAccuracy = useAppStore((s) => s.setUserLocationAccuracy);
  const isMapLocating = useAppStore((s) => s.isMapLocating);
  const setIsMapLocating = useAppStore((s) => s.setIsMapLocating);
  const setSkillSortMode = useAppStore((s) => s.setSkillSortMode);

  const [trackingMode, setTrackingMode] = useState<TrackingMode>("idle");
  const [heading, setHeading] = useState<number | null>(null);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [isPageVisible, setIsPageVisible] = useState<boolean>(() =>
    typeof document === "undefined" ? true : document.visibilityState === "visible",
  );

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVisibility = () => {
      setIsPageVisible(document.visibilityState === "visible");
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  const isActive = options.isActive !== false;
  const shouldRunSensors = isActive && isPageVisible;
  const shouldRunSensorsRef = useRef(shouldRunSensors);
  shouldRunSensorsRef.current = shouldRunSensors;

  const trackingModeRef = useRef<TrackingMode>(trackingMode);
  trackingModeRef.current = trackingMode;

  const watchIdRef = useRef<number | null>(null);
  const wasWatchingRef = useRef(false);
  const lastHighAccuracyRef = useRef(true);
  const smoothedHeadingRef = useRef<number | null>(null);
  const lastHeadingEmitRef = useRef(0);
  const hasAbsoluteOrientationRef = useRef(false);
  const orientationRequestedRef = useRef(false);

  const callbacksRef = useRef(options);
  callbacksRef.current = options;

  const clearGeoError = useCallback(() => setGeoError(null), []);

  const emitSmoothedHeading = useCallback((rawDeg: number) => {
    const normalized = normalizeHeading(rawDeg);
    const prev = smoothedHeadingRef.current;
    const next =
      prev === null
        ? normalized
        : normalizeHeading(prev + shortestAngleDelta(prev, normalized) * 0.28);
    smoothedHeadingRef.current = next;

    const now = performance.now();
    if (now - lastHeadingEmitRef.current >= 50) {
      lastHeadingEmitRef.current = now;
      setHeading(next);
    }
  }, []);

  const requestCompassPermissionSync = useCallback(() => {
    if (orientationRequestedRef.current) return;
    orientationRequestedRef.current = true;
    const DOE =
      typeof window !== "undefined"
        ? (window.DeviceOrientationEvent as unknown as {
            requestPermission?: () => Promise<"granted" | "denied">;
          })
        : undefined;
    if (DOE && typeof DOE.requestPermission === "function") {
      // Must be invoked synchronously inside the user tap gesture for iOS Safari 13+
      DOE.requestPermission().catch(() => {
        // User declined compass permission — GPS tracking still works
      });
    }
  }, []);

  const startWatch = useCallback(
    (highAccuracy: boolean) => {
      if (typeof navigator === "undefined" || !navigator.geolocation) return;
      lastHighAccuracyRef.current = highAccuracy;
      if (!shouldRunSensorsRef.current) {
        wasWatchingRef.current = true;
        return;
      }
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      wasWatchingRef.current = false;

      watchIdRef.current = navigator.geolocation.watchPosition(
        (pos) => {
          const coords: [number, number] = [
            pos.coords.latitude,
            pos.coords.longitude,
          ];
          setUserLocation(coords);
          saveCoarseHomeAnchor(coords);
          setUserLocationAccuracy(pos.coords.accuracy || null);
          setGeoError(null);

          // GPS course heading fallback when walking/moving (>= 0.4 m/s)
          if (
            typeof pos.coords.heading === "number" &&
            Number.isFinite(pos.coords.heading) &&
            (pos.coords.speed ?? 0) >= 0.4 &&
            !hasAbsoluteOrientationRef.current
          ) {
            emitSmoothedHeading(pos.coords.heading);
          }

          if (
            trackingModeRef.current === "follow" ||
            trackingModeRef.current === "compass"
          ) {
            callbacksRef.current.onFollowUpdate?.(coords);
          }
        },
        (err) => {
          if (highAccuracy && (err.code === err.TIMEOUT || err.code === err.POSITION_UNAVAILABLE)) {
            startWatch(false);
          }
        },
        {
          enableHighAccuracy: highAccuracy,
          maximumAge: highAccuracy ? 10000 : 30000,
          timeout: highAccuracy ? 12000 : 20000,
        },
      );
    },
    [emitSmoothedHeading, setUserLocation, setUserLocationAccuracy],
  );

  const acquireLocation = useCallback(
    (desiredMode: TrackingMode = "follow") => {
      if (typeof navigator === "undefined" || !navigator.geolocation) {
        setGeoError("Geolocation is not supported in this browser.");
        return;
      }

      requestCompassPermissionSync();
      setGeoError(null);
      setIsMapLocating(true);

      const handleSuccess = (pos: GeolocationPosition, usedHighAccuracy: boolean) => {
        const coords: [number, number] = [
          pos.coords.latitude,
          pos.coords.longitude,
        ];
        setUserLocation(coords);
        saveCoarseHomeAnchor(coords);
        setUserLocationAccuracy(pos.coords.accuracy || null);
        setSkillSortMode("nearest");
        setIsMapLocating(false);
        setTrackingMode(desiredMode);
        callbacksRef.current.onFirstFix?.(coords);
        startWatch(usedHighAccuracy);
      };

      navigator.geolocation.getCurrentPosition(
        (pos) => handleSuccess(pos, true),
        (err) => {
          if (err.code === err.TIMEOUT || err.code === err.POSITION_UNAVAILABLE) {
            // Desktop Wi-Fi / indoor low-accuracy fallback
            navigator.geolocation.getCurrentPosition(
              (lowPos) => handleSuccess(lowPos, false),
              (lowErr) => {
                setIsMapLocating(false);
                setGeoError(classifyGeoError(lowErr));
              },
              { enableHighAccuracy: false, timeout: 12000, maximumAge: 60000 },
            );
            return;
          }
          setIsMapLocating(false);
          setGeoError(classifyGeoError(err));
        },
        { enableHighAccuracy: true, timeout: 9000, maximumAge: 20000 },
      );
    },
    [
      requestCompassPermissionSync,
      setIsMapLocating,
      setSkillSortMode,
      setUserLocation,
      setUserLocationAccuracy,
      startWatch,
    ],
  );

  const cycleTrackingMode = useCallback(() => {
    requestCompassPermissionSync();
    if (!userLocation) {
      acquireLocation("follow");
      return;
    }

    if (trackingModeRef.current === "idle") {
      setTrackingMode("follow");
      callbacksRef.current.onFirstFix?.(userLocation);
      if (watchIdRef.current === null) startWatch(true);
    } else if (trackingModeRef.current === "follow") {
      setTrackingMode("compass");
      callbacksRef.current.onFirstFix?.(userLocation);
    } else {
      setTrackingMode("idle");
    }
  }, [acquireLocation, requestCompassPermissionSync, startWatch, userLocation]);

  const stopTracking = useCallback(() => {
    setTrackingMode("idle");
  }, []);

  // Pause GPS watch when map route is inactive or tab is hidden; resume when active again
  useEffect(() => {
    if (!shouldRunSensors) {
      if (watchIdRef.current !== null) {
        if (typeof navigator !== "undefined" && navigator.geolocation) {
          navigator.geolocation.clearWatch(watchIdRef.current);
        }
        watchIdRef.current = null;
        wasWatchingRef.current = true;
      }
      return;
    }

    if (wasWatchingRef.current && userLocation && watchIdRef.current === null) {
      startWatch(lastHighAccuracyRef.current);
    }
  }, [shouldRunSensors, startWatch, userLocation]);

  // Listen to device compass orientation only while map is active & visible
  useEffect(() => {
    if (!userLocation || !shouldRunSensors) return;

    const handleAbsolute = (e: DeviceOrientationEvent) => {
      if (typeof e.alpha === "number" && Number.isFinite(e.alpha)) {
        hasAbsoluteOrientationRef.current = true;
        emitSmoothedHeading(360 - e.alpha);
      }
    };

    const handleStandard = (e: DeviceOrientationEvent) => {
      const webkitHeading = (
        e as unknown as { webkitCompassHeading?: number }
      ).webkitCompassHeading;
      if (typeof webkitHeading === "number" && Number.isFinite(webkitHeading)) {
        hasAbsoluteOrientationRef.current = true;
        emitSmoothedHeading(webkitHeading);
      } else if (
        !hasAbsoluteOrientationRef.current &&
        typeof e.alpha === "number" &&
        Number.isFinite(e.alpha)
      ) {
        emitSmoothedHeading(360 - e.alpha);
      }
    };

    window.addEventListener("deviceorientationabsolute", handleAbsolute as EventListener, true);
    window.addEventListener("deviceorientation", handleStandard, true);
    return () => {
      window.removeEventListener(
        "deviceorientationabsolute",
        handleAbsolute as EventListener,
        true,
      );
      window.removeEventListener("deviceorientation", handleStandard, true);
    };
  }, [userLocation, shouldRunSensors, emitSmoothedHeading]);

  // Clean up geolocation watch on unmount
  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && typeof navigator !== "undefined" && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, []);

  return {
    userLocation,
    userLocationAccuracy,
    isLocating: isMapLocating,
    trackingMode,
    heading,
    geoError,
    clearGeoError,
    acquireLocation,
    cycleTrackingMode,
    stopTracking,
  };
}
