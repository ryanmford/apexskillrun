import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Check,
  Crosshair,
  Layers,
  Loader2,
  LocateFixed,
  MapPin,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import type { Map as MapboxMap, Marker as MapboxMarker } from "mapbox-gl";
import { cn } from "../../../lib/asr-utils";
import {
  ensureMapboxPreconnect,
  getMapboxAccessToken,
  getMapboxGlStyleUrl,
} from "../../../lib/mapbox";
import {
  createTimeoutSignal,
  extractCoordsFromMapsUrl,
  extractFirstUrlFromText,
  getSubmitApiUrl,
  getSubmitRequestTimeoutMs,
  isStaticDeployWithoutApi,
  normalizeLocationFields,
  parseAndFormatCoordinates,
} from "../../../lib/submission-utils";
import { isIsoDateArtifactOceanCoords } from "../../../lib/video-metadata";
import {
  computeDistanceKm,
  forwardGeocodeMapbox,
  type NearbyPinMarker,
  type PlaceSearchResult,
} from "./types";
import { getSoftProximityAnchor } from "../../views/map/map-utils";

interface SpotPinPickerProps {
  coordsInput: string;
  onCoordsChange: (next: string) => void;
  onApplyCoordsAndGeocode: (lat: number, lng: number) => Promise<void>;
  onSelectGeocodedPlace: (place: PlaceSearchResult) => void;
  city: string;
  stateProv: string;
  country: string;
  onCityChange: (v: string) => void;
  onStateChange: (v: string) => void;
  onCountryChange: (v: string) => void;
  userLocation: [number, number] | null;
  sessionAnchorCoords?: [number, number] | null;
  onUseCurrentGps: () => void;
  isLocatingGps: boolean;
  isReverseGeocoding?: boolean;
  geoAutoFillVersion?: number;
  geoMessage: string | null;
  onGeoMessage: (msg: string | null) => void;
  nearbyChallenges?: NearbyPinMarker[];
  coordsFromVideoMeta?: boolean;
  closeInteractiveMapSignal?: number;
  onInteractiveMapOpenChange?: (open: boolean) => void;
  isDark: boolean;
  inputCls: string;
  labelCls: string;
  bodyTextCls: string;
  surfaceCls: string;
}

export function SpotPinPicker({
  coordsInput,
  onCoordsChange,
  onApplyCoordsAndGeocode,
  onSelectGeocodedPlace,
  city,
  stateProv,
  country,
  onCityChange,
  onStateChange,
  onCountryChange,
  userLocation,
  sessionAnchorCoords = null,
  onUseCurrentGps,
  isLocatingGps,
  isReverseGeocoding = false,
  geoAutoFillVersion = 0,
  geoMessage,
  onGeoMessage,
  nearbyChallenges = [],
  coordsFromVideoMeta = false,
  closeInteractiveMapSignal = 0,
  onInteractiveMapOpenChange,
  isDark,
  inputCls,
  labelCls,
  bodyTextCls,
  surfaceCls,
}: SpotPinPickerProps) {
  const [searchOrLink, setSearchOrLink] = useState("");
  const [isResolvingLink, setIsResolvingLink] = useState(false);
  const [placeResults, setPlaceResults] = useState<PlaceSearchResult[]>([]);
  const [isSearchingPlaces, setIsSearchingPlaces] = useState(false);
  const [showInteractiveMap, setShowInteractiveMap] = useState(false);
  const [mapStyleMode, setMapStyleMode] = useState<"satellite" | "street">("satellite");
  const [showManualCityFields, setShowManualCityFields] = useState(false);
  const [showManualCoords, setShowManualCoords] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [mapTilesLoaded, setMapTilesLoaded] = useState(false);
  const [mapLoadError, setMapLoadError] = useState<string | null>(null);
  const [mapSlowHint, setMapSlowHint] = useState(false);
  const [mapRetryNonce, setMapRetryNonce] = useState(0);
  const [centerMovedFromPin, setCenterMovedFromPin] = useState(false);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<MapboxMap | null>(null);
  const mapboxglModuleRef = useRef<typeof import("mapbox-gl").default | null>(null);
  const markerRef = useRef<MapboxMarker | null>(null);
  const nearbyMarkersRef = useRef<Array<{ remove: () => void }>>([]);
  const geocodeTimerRef = useRef<number | null>(null);
  const geocodeAbortRef = useRef<AbortController | null>(null);
  const geocodeSeqRef = useRef(0);
  const skipNextFlyToRef = useRef(false);
  const currentGlStyleRef = useRef<string>("");
  const coordsInputRef = useRef<HTMLInputElement | null>(null);
  const lastGeocodedCoordsRef = useRef<string>("");
  const lastSeenAutoFillRef = useRef<number>(geoAutoFillVersion);
  const lastCloseSignalRef = useRef<number>(closeInteractiveMapSignal);
  const onApplyRef = useRef(onApplyCoordsAndGeocode);
  onApplyRef.current = onApplyCoordsAndGeocode;
  const onMapOpenChangeRef = useRef(onInteractiveMapOpenChange);
  onMapOpenChangeRef.current = onInteractiveMapOpenChange;

  const setInteractiveMapOpen = useCallback((next: boolean) => {
    setShowInteractiveMap(next);
    onMapOpenChangeRef.current?.(next);
  }, []);

  useEffect(() => {
    return () => {
      onMapOpenChangeRef.current?.(false);
    };
  }, []);

  const parsedCoords = useMemo(() => {
    const raw = parseAndFormatCoordinates(coordsInput);
    if (raw && isIsoDateArtifactOceanCoords(raw.lat, raw.lng) && !city.trim()) {
      return null;
    }
    return raw;
  }, [coordsInput, city]);

  // Self-heal if poisoned date-artifact ocean coords reached SpotPinPicker without a city
  useEffect(() => {
    const raw = parseAndFormatCoordinates(coordsInput);
    if (raw && isIsoDateArtifactOceanCoords(raw.lat, raw.lng) && !city.trim()) {
      onCoordsChange("");
    }
  }, [coordsInput, city, onCoordsChange]);

  useEffect(() => {
    ensureMapboxPreconnect();
  }, []);

  useEffect(() => {
    if (geoAutoFillVersion > 0 && geoAutoFillVersion !== lastSeenAutoFillRef.current) {
      lastSeenAutoFillRef.current = geoAutoFillVersion;
      setShowManualCityFields(false);
      if (parsedCoords) {
        lastGeocodedCoordsRef.current = parsedCoords.formatted;
      }
    }
  }, [geoAutoFillVersion, parsedCoords]);

  const closestExistingSpot = useMemo<{ name: string; lvl?: number; meters: number } | null>(() => {
    if (!parsedCoords || nearbyChallenges.length === 0) return null;
    let best: { name: string; lvl?: number; meters: number } | null = null;
    for (const item of nearbyChallenges) {
      const meters = Math.round(
        computeDistanceKm([parsedCoords.lat, parsedCoords.lng], [item.lat, item.lng]) * 1000,
      );
      if (meters <= 25 && (!best || meters < best.meters)) {
        best = { name: item.name, lvl: item.lvl, meters };
      }
    }
    return best;
  }, [parsedCoords, nearbyChallenges]);

  useEffect(() => {
    const q = searchOrLink.trim();
    if (geocodeTimerRef.current !== null) window.clearTimeout(geocodeTimerRef.current);
    if (geocodeAbortRef.current) {
      geocodeAbortRef.current.abort();
      geocodeAbortRef.current = null;
    }

    if (
      q.length < 2 ||
      /^https?:\/\//i.test(q) ||
      /maps\.app\.goo\.gl|google\.com\/maps|goo\.gl/i.test(q) ||
      parseAndFormatCoordinates(q)
    ) {
      setPlaceResults([]);
      setIsSearchingPlaces(false);
      return;
    }

    const reqSeq = ++geocodeSeqRef.current;
    setIsSearchingPlaces(true);
    geocodeTimerRef.current = window.setTimeout(async () => {
      const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      geocodeAbortRef.current = controller;
      const timeoutId = controller
        ? window.setTimeout(() => {
            try {
              controller.abort();
            } catch {
              // ignore abort error
            }
          }, 6000)
        : null;
      try {
        const softAnchor = getSoftProximityAnchor(userLocation);
        const proximity: [number, number] | null = parsedCoords
          ? [parsedCoords.lat, parsedCoords.lng]
          : softAnchor.coords;
        const results = await forwardGeocodeMapbox(q, proximity, controller?.signal);
        if (reqSeq !== geocodeSeqRef.current) return;
        setPlaceResults(results);
        setIsSearchingPlaces(false);
      } finally {
        if (timeoutId !== null) window.clearTimeout(timeoutId);
      }
    }, 280);

    return () => {
      if (geocodeTimerRef.current !== null) window.clearTimeout(geocodeTimerRef.current);
      if (geocodeAbortRef.current) {
        geocodeAbortRef.current.abort();
        geocodeAbortRef.current = null;
      }
    };
  }, [searchOrLink, userLocation, parsedCoords]);

  const validSessionAnchor =
    Array.isArray(sessionAnchorCoords) &&
    sessionAnchorCoords.length === 2 &&
    Number.isFinite(sessionAnchorCoords[0]) &&
    Number.isFinite(sessionAnchorCoords[1]) &&
    !isIsoDateArtifactOceanCoords(sessionAnchorCoords[0], sessionAnchorCoords[1])
      ? sessionAnchorCoords
      : null;

  const initialMapCoordsRef = useRef<{ lat: number; lng: number; zoom: number }>(
    (() => {
      if (validSessionAnchor) {
        return {
          lat: validSessionAnchor[0],
          lng: validSessionAnchor[1],
          zoom: 17.5,
        };
      }
      const anchor = getSoftProximityAnchor(userLocation);
      return {
        lat: anchor.coords[0],
        lng: anchor.coords[1],
        zoom: anchor.source === "gps" ? 16 : anchor.source === "anchor" ? 11 : 3.5,
      };
    })(),
  );
  if (!showInteractiveMap) {
    const anchor = getSoftProximityAnchor(userLocation);
    initialMapCoordsRef.current = {
      lat: parsedCoords?.lat ?? validSessionAnchor?.[0] ?? anchor.coords[0],
      lng: parsedCoords?.lng ?? validSessionAnchor?.[1] ?? anchor.coords[1],
      zoom: parsedCoords
        ? 18
        : validSessionAnchor
          ? 17.5
          : anchor.source === "gps"
            ? 17
            : anchor.source === "anchor"
              ? 11
              : 3.5,
    };
  }

  const latestCoordsRef = useRef(parsedCoords);
  latestCoordsRef.current = parsedCoords;

  const commitMapCenterPin = useCallback(() => {
    const map = mapInstanceRef.current;
    if (!map) return false;
    const center = map.getCenter();
    markerRef.current?.setLngLat([center.lng, center.lat]);
    setCenterMovedFromPin(false);
    skipNextFlyToRef.current = true;
    void onApplyRef.current(center.lat, center.lng);
    return true;
  }, []);

  const handleOpenInteractiveMap = () => {
    // If no pin has been dropped yet and we already have a valid live GPS fix, seed the pin right away
    if (
      !parsedCoords &&
      Array.isArray(userLocation) &&
      userLocation.length === 2 &&
      Number.isFinite(userLocation[0]) &&
      Number.isFinite(userLocation[1]) &&
      !isIsoDateArtifactOceanCoords(userLocation[0], userLocation[1])
    ) {
      void onApplyCoordsAndGeocode(userLocation[0], userLocation[1]);
    }
    setInteractiveMapOpen(true);
  };

  const handleFinishInteractiveMap = useCallback(() => {
    // If the user opened the map without a pin, panned/zoomed into their spot, and tapped DONE/NEXT,
    // lock the center pin automatically instead of discarding their framing.
    const map = mapInstanceRef.current;
    if (!latestCoordsRef.current && map && map.getZoom() >= 12) {
      commitMapCenterPin();
    }
    setInteractiveMapOpen(false);
  }, [commitMapCenterPin, setInteractiveMapOpen]);

  // Allow parent sticky footer (e.g. BACK or NEXT: LINE & LVL needing City/Country) to exit the map sub-screen cleanly
  useEffect(() => {
    if (closeInteractiveMapSignal !== lastCloseSignalRef.current) {
      lastCloseSignalRef.current = closeInteractiveMapSignal;
      if (showInteractiveMap) {
        handleFinishInteractiveMap();
      }
    }
  }, [closeInteractiveMapSignal, showInteractiveMap, handleFinishInteractiveMap]);

  const desiredGlStyleUrl = getMapboxGlStyleUrl(
    mapStyleMode === "satellite" ? "satellite" : isDark ? "dark" : "light",
  );
  const desiredGlStyleRef = useRef(desiredGlStyleUrl);
  desiredGlStyleRef.current = desiredGlStyleUrl;

  useEffect(() => {
    if (!showInteractiveMap || !mapContainerRef.current) return;
    let cancelled = false;
    let resizeObserver: ResizeObserver | null = null;
    let loadWatchdogTimer: number | null = null;
    let detachContextListeners: (() => void) | null = null;

    setMapTilesLoaded(false);
    setMapLoadError(null);
    setMapSlowHint(false);
    setCenterMovedFromPin(false);

    const token = getMapboxAccessToken();
    if (!token) {
      setMapLoadError("Map preview unavailable — tap GPS or search the spot below.");
      return;
    }

    const currentCoords = latestCoordsRef.current;
    const activeLat = currentCoords?.lat ?? initialMapCoordsRef.current.lat;
    const activeLng = currentCoords?.lng ?? initialMapCoordsRef.current.lng;
    const activeZoom = currentCoords ? 18 : initialMapCoordsRef.current.zoom;
    const initialStyle = desiredGlStyleRef.current;

    (async () => {
      try {
        const [mapboxMod] = await Promise.all([
          import("mapbox-gl"),
          import("mapbox-gl/dist/mapbox-gl.css"),
          import("../../views/map/map-mapbox.css"),
        ]);
        if (cancelled || !mapContainerRef.current) return;
        const mapboxgl = mapboxMod.default;
        if (typeof mapboxgl.supported === "function" && !mapboxgl.supported()) {
          setMapLoadError("3D map disabled on this browser — tap GPS or search the spot below.");
          return;
        }
        mapboxgl.accessToken = token;
        mapboxglModuleRef.current = mapboxgl;

        const containerEl = mapContainerRef.current;
        const map = new mapboxgl.Map({
          container: containerEl,
          style: initialStyle,
          center: [activeLng, activeLat],
          zoom: activeZoom,
          maxZoom: 21,
          pitchWithRotate: false,
          dragRotate: false,
          touchPitch: false,
          attributionControl: false,
        });
        currentGlStyleRef.current = initialStyle;

        map.addControl(
          new mapboxgl.AttributionControl({ compact: true }),
          "bottom-left",
        );

        const marker = new mapboxgl.Marker({ color: "#3b82f6", draggable: true })
          .setLngLat([activeLng, activeLat])
          .addTo(map);

        const markTilesReady = () => {
          if (cancelled) return;
          if (loadWatchdogTimer !== null) {
            window.clearTimeout(loadWatchdogTimer);
            loadWatchdogTimer = null;
          }
          setMapTilesLoaded(true);
          setMapSlowHint(false);
          setMapLoadError(null);
          map.resize();
        };

        map.once("load", markTilesReady);
        map.on("idle", markTilesReady);

        loadWatchdogTimer = window.setTimeout(() => {
          loadWatchdogTimer = null;
          if (!cancelled) {
            setMapSlowHint(true);
          }
        }, 7000);

        const canvas = map.getCanvas();
        const onContextLost = (ev: Event) => {
          ev.preventDefault();
          if (!cancelled) {
            setMapLoadError("iOS paused the map canvas — tap Retry Map or GPS.");
          }
        };
        const onContextRestored = () => {
          if (!cancelled) {
            setMapLoadError(null);
            map.resize();
          }
        };
        canvas.addEventListener("webglcontextlost", onContextLost);
        canvas.addEventListener("webglcontextrestored", onContextRestored);
        detachContextListeners = () => {
          canvas.removeEventListener("webglcontextlost", onContextLost);
          canvas.removeEventListener("webglcontextrestored", onContextRestored);
        };

        if (typeof ResizeObserver !== "undefined") {
          resizeObserver = new ResizeObserver(() => {
            if (!cancelled) {
              map.resize();
            }
          });
          resizeObserver.observe(containerEl);
        }
        window.requestAnimationFrame(() => {
          if (!cancelled) {
            map.resize();
          }
        });

        marker.on("dragend", () => {
          const pos = marker.getLngLat();
          setCenterMovedFromPin(false);
          skipNextFlyToRef.current = true;
          void onApplyRef.current(pos.lat, pos.lng);
        });

        map.on("click", (evt) => {
          marker.setLngLat([evt.lngLat.lng, evt.lngLat.lat]);
          setCenterMovedFromPin(false);
          skipNextFlyToRef.current = true;
          void onApplyRef.current(evt.lngLat.lat, evt.lngLat.lng);
        });

        map.on("moveend", () => {
          if (cancelled) return;
          const c = map.getCenter();
          const mPos = marker.getLngLat();
          const movedKm = computeDistanceKm([c.lat, c.lng], [mPos.lat, mPos.lng]);
          setCenterMovedFromPin(!latestCoordsRef.current || movedKm > 0.012);
        });

        mapInstanceRef.current = map;
        markerRef.current = marker;
        setMapReady(true);
      } catch {
        if (!cancelled) {
          setMapLoadError("Could not load interactive map — tap GPS or search the spot below.");
        }
      }
    })();

    return () => {
      cancelled = true;
      if (loadWatchdogTimer !== null) {
        window.clearTimeout(loadWatchdogTimer);
      }
      resizeObserver?.disconnect();
      detachContextListeners?.();
      setMapReady(false);
      setMapTilesLoaded(false);
      setMapSlowHint(false);
      for (const m of nearbyMarkersRef.current) m.remove();
      nearbyMarkersRef.current = [];
      mapInstanceRef.current?.remove();
      mapInstanceRef.current = null;
      markerRef.current = null;
      currentGlStyleRef.current = "";
    };
  }, [showInteractiveMap, mapRetryNonce]);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !mapReady) return;
    if (currentGlStyleRef.current === desiredGlStyleUrl) return;
    currentGlStyleRef.current = desiredGlStyleUrl;
    setMapTilesLoaded(false);
    map.setStyle(desiredGlStyleUrl);
  }, [desiredGlStyleUrl, mapReady]);

  useEffect(() => {
    for (const m of nearbyMarkersRef.current) m.remove();
    nearbyMarkersRef.current = [];
    if (!showInteractiveMap || !mapReady || !mapInstanceRef.current || !mapboxglModuleRef.current) {
      return;
    }
    const mapboxgl = mapboxglModuleRef.current;
    const map = mapInstanceRef.current;
    const nextDots: Array<{ remove: () => void }> = [];
    for (const item of nearbyChallenges.slice(0, 20)) {
      const el = document.createElement("div");
      el.className =
        "w-3 h-3 rounded-full bg-zinc-950/85 border-2 border-white/85 shadow-sm cursor-pointer";
      el.title = item.lvl ? `${item.name} (LVL ${Math.round(item.lvl)})` : item.name;
      const popup = new mapboxgl.Popup({ offset: 10, closeButton: false }).setText(
        item.lvl ? `${item.name} · LVL ${Math.round(item.lvl)}` : item.name,
      );
      const m = new mapboxgl.Marker({ element: el })
        .setLngLat([item.lng, item.lat])
        .setPopup(popup)
        .addTo(map);
      nextDots.push(m);
    }
    nearbyMarkersRef.current = nextDots;

    return () => {
      for (const m of nearbyMarkersRef.current) m.remove();
      nearbyMarkersRef.current = [];
    };
  }, [showInteractiveMap, mapReady, nearbyChallenges]);

  useEffect(() => {
    if (!parsedCoords || !mapReady || !markerRef.current || !mapInstanceRef.current) return;
    markerRef.current.setLngLat([parsedCoords.lng, parsedCoords.lat]);
    setCenterMovedFromPin(false);
    if (skipNextFlyToRef.current) {
      skipNextFlyToRef.current = false;
      return;
    }
    const nextZoom = Math.max(mapInstanceRef.current.getZoom(), 18);
    mapInstanceRef.current.flyTo({ center: [parsedCoords.lng, parsedCoords.lat], zoom: nextZoom });
  }, [parsedCoords, mapReady]);

  const resolveLinkOrCoords = async (rawInput: string) => {
    const cleaned = extractFirstUrlFromText(rawInput) || rawInput.trim();
    if (!cleaned) return;
    onGeoMessage(null);

    const instant = extractCoordsFromMapsUrl(cleaned);
    if (instant) {
      await onApplyCoordsAndGeocode(instant.lat, instant.lng);
      setSearchOrLink("");
      setPlaceResults([]);
      return;
    }

    const directCoords = parseAndFormatCoordinates(cleaned);
    if (directCoords) {
      await onApplyCoordsAndGeocode(directCoords.lat, directCoords.lng);
      setSearchOrLink("");
      setPlaceResults([]);
      return;
    }

    if (!/maps\.app\.goo\.gl|goo\.gl|google\.com\/maps|maps\.google\.com/i.test(cleaned)) {
      return;
    }

    if (isStaticDeployWithoutApi()) {
      onGeoMessage(
        "Short Maps links cannot expand offline — search the spot name or pin on satellite.",
      );
      return;
    }

    setIsResolvingLink(true);
    try {
      const resp = await fetch(getSubmitApiUrl("/api/resolve-map-link"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: cleaned }),
        signal: createTimeoutSignal(getSubmitRequestTimeoutMs(8_000, 35_000)),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        lat?: number;
        lng?: number;
        error?: string;
      };
      if (resp.ok && json.ok && typeof json.lat === "number" && typeof json.lng === "number") {
        await onApplyCoordsAndGeocode(json.lat, json.lng);
        setSearchOrLink("");
        setPlaceResults([]);
      } else {
        onGeoMessage(
          json.error || "Could not read that Maps link. Search the spot or pin on satellite.",
        );
      }
    } catch {
      onGeoMessage("Could not expand that link. Search the spot or pin on satellite.");
    } finally {
      setIsResolvingLink(false);
    }
  };

  const verifyPinMapsUrl = parsedCoords
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(parsedCoords.formatted)}`
    : null;

  const hasAutoLocation = Boolean(city.trim() && country.trim());
  const showCityInputs = showManualCityFields || (Boolean(parsedCoords) && !hasAutoLocation);
  const compactInputCls = cn(inputCls.replace(/\bmin-h-\[[^\]]+\]/g, ""), "min-h-[42px]");
  const compactCityInputCls = cn(
    compactInputCls.replace(/\bpx-\S+/g, ""),
    "px-2.5",
  );

  // Single-Screen Satellite Pin Swap (0px modal overflow, full touch isolation!)
  if (showInteractiveMap) {
    return (
      <div className="space-y-2" data-no-swipe="true">
        <div className="flex items-center justify-between gap-1.5">
          <span className={cn(labelCls, "mb-0 min-w-0 truncate")}>
            Pin Takeoff
            {city.trim() ? (
              <span className="font-mono font-normal opacity-75">
                {" "}
                · {[city, country].filter(Boolean).join(", ")}
              </span>
            ) : isReverseGeocoding ? (
              <span className="font-mono font-normal opacity-75"> · locating...</span>
            ) : null}
          </span>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onUseCurrentGps}
              disabled={isLocatingGps}
              aria-label="Center pin on current GPS location"
              title="Snap pin to current GPS"
              className={cn(
                "min-h-[34px] px-2 rounded-lg border font-mono text-[11px] font-black uppercase tracking-wider inline-flex items-center gap-1 cursor-pointer",
                isDark
                  ? "border-blue-500/40 bg-blue-500/15 text-blue-200 hover:bg-blue-500/25"
                  : "border-blue-500/40 bg-blue-50 text-blue-800 hover:bg-blue-100",
              )}
            >
              {isLocatingGps ? (
                <Loader2 size={12} className="animate-spin shrink-0" />
              ) : (
                <LocateFixed size={12} className="shrink-0" />
              )}
              <span>GPS</span>
            </button>

            <button
              type="button"
              onClick={() =>
                setMapStyleMode((prev) => (prev === "satellite" ? "street" : "satellite"))
              }
              aria-label="Toggle satellite or street map"
              className={cn(
                "min-h-[34px] px-2 rounded-lg border font-mono text-[11px] font-black uppercase tracking-wider inline-flex items-center gap-1 cursor-pointer",
                isDark
                  ? "border-white/[0.14] text-zinc-200 hover:bg-white/[0.08]"
                  : "border-black/[0.14] text-zinc-800 hover:bg-black/[0.05]",
              )}
            >
              <Layers size={12} className="shrink-0" />
              <span>{mapStyleMode === "satellite" ? "STREET" : "SAT"}</span>
            </button>

            <button
              type="button"
              onClick={handleFinishInteractiveMap}
              className="min-h-[34px] px-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-mono text-[11px] font-black uppercase tracking-wider cursor-pointer"
            >
              DONE
            </button>
          </div>
        </div>

        <div
          className="relative w-full h-52 rounded-xl overflow-hidden border border-blue-500/40 touch-none"
          data-no-swipe="true"
          data-asr-no-page-zoom="true"
        >
          <div
            ref={mapContainerRef}
            data-no-swipe="true"
            className={cn(
              "asr-mapbox-map w-full h-full touch-none select-none",
              mapStyleMode === "satellite" && "asr-map-satellite",
            )}
          />

          {/* Center target reticle when panning away from pin or before dropping first pin */}
          {mapReady && !mapLoadError && (centerMovedFromPin || !parsedCoords) && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 flex items-center justify-center z-10"
            >
              <div className="w-6 h-6 rounded-full border-2 border-white/85 bg-blue-500/25 shadow-[0_0_0_1px_rgba(0,0,0,0.45)]" />
            </div>
          )}

          {/* Streaming tiles indicator */}
          {!mapTilesLoaded && !mapLoadError && (
            <div className="pointer-events-none absolute left-2.5 top-2.5 z-10 rounded-lg bg-black/70 text-white px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-wider inline-flex items-center gap-1.5">
              <Loader2 size={11} className="animate-spin text-blue-400 shrink-0" />
              <span>Loading map...</span>
            </div>
          )}

          {/* One-thumb Zoom +/- controls */}
          {mapReady && !mapLoadError && (
            <div
              className="absolute right-2 top-2 z-10 flex flex-col rounded-lg overflow-hidden border border-white/20 bg-black/75 text-white shadow-lg"
              data-no-swipe="true"
            >
              <button
                type="button"
                aria-label="Zoom in"
                onClick={() => mapInstanceRef.current?.zoomIn({ duration: 180 })}
                className="w-9 h-9 flex items-center justify-center hover:bg-white/15 active:bg-white/25 cursor-pointer border-b border-white/15"
              >
                <Plus size={15} strokeWidth={2.5} />
              </button>
              <button
                type="button"
                aria-label="Zoom out"
                onClick={() => mapInstanceRef.current?.zoomOut({ duration: 180 })}
                className="w-9 h-9 flex items-center justify-center hover:bg-white/15 active:bg-white/25 cursor-pointer"
              >
                <Minus size={15} strokeWidth={2.5} />
              </button>
            </div>
          )}

          {/* 1-Tap Drop Pin at Map Center button after one-thumb panning */}
          {mapReady && !mapLoadError && (centerMovedFromPin || !parsedCoords) && (
            <button
              type="button"
              onClick={commitMapCenterPin}
              className="absolute right-2 bottom-2 z-10 min-h-[34px] px-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white shadow-lg font-mono text-[11px] font-black uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Crosshair size={13} className="shrink-0" />
              <span>PIN CENTER</span>
            </button>
          )}

          {/* WebGL / Offline Map Recovery Overlay */}
          {mapLoadError && (
            <div
              className={cn(
                "absolute inset-0 z-20 p-3 flex flex-col items-center justify-center text-center gap-2.5",
                isDark ? "bg-[#07090f]/95 text-zinc-100" : "bg-white/95 text-zinc-900",
              )}
            >
              <p className="text-xs font-medium max-w-[260px] leading-snug">{mapLoadError}</p>
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setMapRetryNonce((n) => n + 1)}
                  className={cn(
                    "min-h-[36px] px-2.5 rounded-lg border font-mono text-[11px] font-black uppercase inline-flex items-center gap-1 cursor-pointer",
                    isDark
                      ? "border-white/20 text-zinc-100 hover:bg-white/10"
                      : "border-black/20 text-zinc-900 hover:bg-black/5",
                  )}
                >
                  <RotateCcw size={12} />
                  <span>RETRY MAP</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onUseCurrentGps();
                    setInteractiveMapOpen(false);
                  }}
                  className="min-h-[36px] px-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-mono text-[11px] font-black uppercase inline-flex items-center gap-1 cursor-pointer"
                >
                  <LocateFixed size={12} />
                  <span>USE GPS</span>
                </button>
                <button
                  type="button"
                  onClick={() => setInteractiveMapOpen(false)}
                  className={cn(
                    "min-h-[36px] px-2.5 rounded-lg border font-mono text-[11px] font-black uppercase cursor-pointer",
                    isDark
                      ? "border-white/20 text-zinc-200 hover:bg-white/10"
                      : "border-black/20 text-zinc-800 hover:bg-black/5",
                  )}
                >
                  SEARCH SPOT
                </button>
              </div>
            </div>
          )}
        </div>

        {mapSlowHint && !mapTilesLoaded && !mapLoadError ? (
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className={cn("truncate", bodyTextCls)}>
              Slow signal — switch to Street, tap GPS, or search by name.
            </span>
            <button
              type="button"
              onClick={() => setInteractiveMapOpen(false)}
              className="shrink-0 font-mono text-[11px] font-black uppercase text-blue-500 hover:underline cursor-pointer"
            >
              SEARCH SPOT
            </button>
          </div>
        ) : closestExistingSpot ? (
          <div
            role="status"
            className={cn(
              "rounded-xl border px-3 py-1.5 text-xs flex items-center gap-1.5",
              isDark
                ? "bg-amber-500/10 border-amber-500/35 text-amber-200"
                : "bg-amber-50 border-amber-500/40 text-amber-950",
            )}
          >
            <AlertTriangle size={13} className="text-amber-500 shrink-0" />
            <span className="truncate">
              {closestExistingSpot.meters}m from{" "}
              <strong className="font-display uppercase">{closestExistingSpot.name}</strong>
              {closestExistingSpot.lvl ? ` (LVL ${Math.round(closestExistingSpot.lvl)})` : ""}
            </span>
          </div>
        ) : (
          <p className={cn("text-xs leading-snug truncate", bodyTextCls)}>
            Tap map, drag blue pin, or pan &amp; tap Pin Center.
            {nearbyChallenges.length > 0 ? " White dots = ASR spots." : ""}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {/* 1. Primary 2-Button GPS / Satellite Row */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={onUseCurrentGps}
          disabled={isLocatingGps}
          className={cn(
            "min-w-0 min-h-[42px] px-2 sm:px-3 rounded-xl border font-display text-xs font-black uppercase tracking-wide inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap",
            isDark
              ? "bg-blue-500/15 border-blue-500/40 text-blue-100 hover:bg-blue-500/25"
              : "bg-blue-50 border-blue-500/40 text-blue-900 hover:bg-blue-100",
          )}
        >
          {isLocatingGps ? (
            <Loader2 size={14} className="animate-spin shrink-0" />
          ) : (
            <LocateFixed size={14} className="shrink-0" />
          )}
          <span className="truncate">{isLocatingGps ? "LOCATING..." : "CURRENT GPS"}</span>
        </button>

        <button
          type="button"
          onClick={handleOpenInteractiveMap}
          className={cn(
            "min-w-0 min-h-[42px] px-2 sm:px-3 rounded-xl border font-display text-xs font-black uppercase tracking-wide inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap",
            isDark
              ? "border-white/[0.14] text-zinc-100 hover:bg-white/[0.06]"
              : "border-black/[0.14] text-zinc-900 hover:bg-black/[0.04]",
          )}
        >
          <MapPin size={14} className="text-blue-500 shrink-0" />
          <span className="truncate">{parsedCoords ? "ADJUST PIN" : "PIN ON SATELLITE"}</span>
        </button>
      </div>

      {/* 2. Full-Width Place Search / Maps Link Row with Floating Dropdown */}
      <div className="relative">
        <div className="relative w-full">
          <Search
            size={15}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 opacity-55"
          />
          <input
            id="asr-spot-search"
            type="text"
            value={searchOrLink}
            onChange={(e) => {
              const val = e.target.value;
              setSearchOrLink(val);
              if (extractCoordsFromMapsUrl(val)) {
                void resolveLinkOrCoords(val);
              }
            }}
            onPaste={(e) => {
              const pasted = e.clipboardData?.getData("text")?.trim();
              if (
                pasted &&
                (/maps\.app\.goo\.gl|google\.com\/maps|maps\.google\.com/i.test(pasted) ||
                  extractCoordsFromMapsUrl(pasted) ||
                  Boolean(parseAndFormatCoordinates(pasted)))
              ) {
                e.preventDefault();
                setSearchOrLink(pasted);
                void resolveLinkOrCoords(pasted);
              }
            }}
            onBlur={() => {
              const trimmed = searchOrLink.trim();
              if (
                trimmed &&
                (/maps\.app\.goo\.gl|google\.com\/maps|maps\.google\.com/i.test(trimmed) ||
                  Boolean(parseAndFormatCoordinates(trimmed)))
              ) {
                void resolveLinkOrCoords(trimmed);
              }
            }}
            placeholder="search spot or paste Maps link..."
            className={cn(
              compactInputCls,
              "pl-9",
              searchOrLink || isResolvingLink || isSearchingPlaces ? "pr-10" : "pr-3",
            )}
          />
          {(isResolvingLink || isSearchingPlaces) && (
            <Loader2
              size={15}
              className="animate-spin text-blue-500 absolute right-3 top-1/2 -translate-y-1/2"
            />
          )}
          {!isResolvingLink && !isSearchingPlaces && searchOrLink && (
            <button
              type="button"
              onClick={() => {
                setSearchOrLink("");
                setPlaceResults([]);
              }}
              aria-label="Clear spot search"
              className="absolute right-0 top-1/2 -translate-y-1/2 min-w-[42px] min-h-[42px] flex items-center justify-center opacity-65 hover:opacity-100 cursor-pointer"
            >
              <X size={15} />
            </button>
          )}
        </div>

        {/* Floating Place Results (0px layout shift) */}
        {placeResults.length > 0 && (
          <div
            className={cn(
              "absolute left-0 right-0 top-full mt-1 z-30 max-h-48 overflow-y-auto rounded-xl border divide-y shadow-2xl",
              isDark
                ? "bg-[#09090d] border-white/[0.12] divide-white/[0.06]"
                : "bg-white border-black/[0.12] divide-black/[0.06]",
            )}
          >
            {placeResults.map((place) => (
              <button
                key={place.id}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onSelectGeocodedPlace(place);
                  setSearchOrLink("");
                  setPlaceResults([]);
                  setInteractiveMapOpen(true);
                }}
                className={cn(
                  "w-full min-h-[44px] px-3 py-2 flex items-start gap-2 text-left cursor-pointer",
                  isDark ? "hover:bg-white/[0.06]" : "hover:bg-black/[0.04]",
                )}
              >
                <MapPin size={14} className="text-blue-500 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold truncate">{place.name}</div>
                  <div className="text-[11px] opacity-65 truncate">{place.placeName}</div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 3. Compact Pinned Coordinates Status Bar */}
      {parsedCoords && !showManualCoords && (
        <div
          className={cn(
            "min-h-[38px] rounded-xl border px-3 py-1.5 flex items-center justify-between gap-2 text-xs",
            coordsFromVideoMeta
              ? isDark
                ? "bg-amber-500/10 border-amber-500/35 text-amber-200"
                : "bg-amber-50 border-amber-500/40 text-amber-950"
              : isDark
                ? "bg-emerald-500/10 border-emerald-500/35 text-emerald-200"
                : "bg-emerald-50 border-emerald-500/35 text-emerald-900",
          )}
        >
          <button
            type="button"
            onClick={() => setShowManualCoords(true)}
            title="Edit raw coordinates"
            className="min-w-0 inline-flex items-center gap-1.5 text-left cursor-pointer hover:underline"
          >
            {coordsFromVideoMeta ? (
              <AlertTriangle size={13} className="text-amber-500 shrink-0" />
            ) : (
              <Check size={13} className="text-emerald-500 shrink-0" />
            )}
            <span className="font-mono text-[11px] font-bold tabular-nums truncate">
              {parsedCoords.formatted}
              {coordsFromVideoMeta ? " · clip GPS (~11m)" : ""}
            </span>
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setInteractiveMapOpen(true)}
              className="min-h-[30px] px-2 rounded-lg font-mono text-[11px] font-black uppercase text-blue-500 hover:underline cursor-pointer"
            >
              REFINE
            </button>
            {verifyPinMapsUrl && (
              <a
                href={verifyPinMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Verify pin in Google Maps"
                className="min-h-[30px] px-1.5 rounded-lg font-mono text-[11px] font-black uppercase opacity-75 hover:opacity-100 inline-flex items-center gap-0.5"
              >
                <span>MAPS</span>
                <ArrowUpRight size={11} />
              </a>
            )}
          </div>
        </div>
      )}

      {/* Optional Raw Coordinates Editor */}
      {showManualCoords && (
        <div className="flex items-center gap-1.5">
          <input
            ref={coordsInputRef}
            id="asr-set-coords"
            type="text"
            value={coordsInput}
            onChange={(e) => {
              const val = e.target.value;
              onCoordsChange(val);
              if (extractCoordsFromMapsUrl(val)) {
                void resolveLinkOrCoords(val);
              }
            }}
            onBlur={() => {
              const trimmed = coordsInput.trim();
              const p = parseAndFormatCoordinates(trimmed);
              if (p && (p.formatted !== lastGeocodedCoordsRef.current || !city.trim())) {
                lastGeocodedCoordsRef.current = p.formatted;
                void onApplyCoordsAndGeocode(p.lat, p.lng);
              }
            }}
            placeholder="40.007276, -105.269440"
            className={cn(compactInputCls, "font-mono flex-1")}
          />
          <button
            type="button"
            onClick={() => setShowManualCoords(false)}
            className="min-h-[42px] px-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-mono text-xs font-black uppercase cursor-pointer"
          >
            DONE
          </button>
        </div>
      )}

      {/* Duplicate Spot Proximity Alert */}
      {closestExistingSpot && (
        <div
          role="status"
          className={cn(
            "rounded-xl border px-3 py-1.5 text-xs flex items-center gap-1.5",
            isDark
              ? "bg-amber-500/10 border-amber-500/35 text-amber-200"
              : "bg-amber-50 border-amber-500/40 text-amber-950",
          )}
        >
          <AlertTriangle size={13} className="text-amber-500 shrink-0" />
          <span className="truncate">
            Existing challenge {closestExistingSpot.meters}m away:{" "}
            <strong className="font-display uppercase">{closestExistingSpot.name}</strong>
            {closestExistingSpot.lvl ? ` (LVL ${Math.round(closestExistingSpot.lvl)})` : ""}
          </span>
        </div>
      )}

      {/* 4. Compact 1-Line Geocoded Location Summary OR 3-Col Inline City/State/Country */}
      {hasAutoLocation && !showManualCityFields ? (
        <div
          className={cn(
            "min-h-[38px] rounded-xl border px-3 py-1.5 flex items-center justify-between gap-2 text-xs",
            surfaceCls,
          )}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <MapPin size={13} className="text-blue-500 shrink-0" />
            <span className="font-semibold truncate">
              {[city, stateProv, country].filter(Boolean).join(", ")}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowManualCityFields(true)}
            className="shrink-0 min-h-[30px] px-2 font-mono text-[11px] font-black uppercase text-blue-500 hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            <Pencil size={11} />
            <span>EDIT</span>
          </button>
        </div>
      ) : null}

      {showCityInputs && (
        <div className="grid grid-cols-3 gap-1.5">
          <input
            id="asr-set-city"
            type="text"
            value={city}
            onFocus={() => setShowManualCityFields(true)}
            onChange={(e) => onCityChange(e.target.value)}
            onBlur={() => {
              if (city.trim()) {
                onCityChange(normalizeLocationFields({ city }).city);
              }
            }}
            placeholder="City"
            aria-label="City"
            className={compactCityInputCls}
          />
          <input
            id="asr-set-state"
            type="text"
            value={stateProv}
            onFocus={() => setShowManualCityFields(true)}
            onChange={(e) => onStateChange(e.target.value)}
            onBlur={() => {
              if (stateProv.trim()) {
                onStateChange(normalizeLocationFields({ state: stateProv }).state);
              }
            }}
            placeholder="State / Prov"
            aria-label="State or province"
            className={compactCityInputCls}
          />
          <input
            id="asr-set-country"
            type="text"
            value={country}
            onFocus={() => setShowManualCityFields(true)}
            onChange={(e) => onCountryChange(e.target.value)}
            onBlur={() => {
              if (country.trim()) {
                onCountryChange(normalizeLocationFields({ country }).country);
              }
            }}
            placeholder="Country"
            aria-label="Country"
            className={compactCityInputCls}
          />
        </div>
      )}

      {/* Quiet status line only when reverse-geocoding or actionable error occurs */}
      {geoMessage && (!hasAutoLocation || isReverseGeocoding) && (
        <p className={cn("text-xs leading-snug flex items-center gap-1.5", bodyTextCls)}>
          {isReverseGeocoding && (
            <Loader2 size={12} className="animate-spin text-blue-500 shrink-0" />
          )}
          <span>{geoMessage}</span>
        </p>
      )}

      {!parsedCoords && !showManualCoords && (
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <button
            type="button"
            onClick={() => setShowManualCoords(true)}
            className={cn(
              "font-mono hover:text-blue-500 inline-flex items-center gap-1 cursor-pointer",
              bodyTextCls,
            )}
          >
            <span>Enter raw Lat, Lng</span>
            <ArrowRight size={11} strokeWidth={2.5} className="shrink-0" />
          </button>
          {!hasAutoLocation && !showCityInputs && (
            <button
              type="button"
              onClick={() => setShowManualCityFields(true)}
              className={cn(
                "font-mono hover:text-blue-500 inline-flex items-center gap-1 cursor-pointer",
                bodyTextCls,
              )}
            >
              <span>Type City / Country</span>
              <ArrowRight size={11} strokeWidth={2.5} className="shrink-0" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
