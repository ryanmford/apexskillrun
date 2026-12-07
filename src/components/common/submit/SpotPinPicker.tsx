import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ClipboardPaste,
  Crosshair,
  ExternalLink,
  Layers,
  Loader2,
  MapPin,
  Pencil,
  Search,
  X,
} from "lucide-react";
import { cn } from "../../../lib/asr-utils";
import {
  DEFAULT_MAPBOX_SATELLITE_STYLE,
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
import {
  computeDistanceKm,
  forwardGeocodeMapbox,
  type NearbyPinMarker,
  type PlaceSearchResult,
} from "./types";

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
  onUseCurrentGps: () => void;
  isLocatingGps: boolean;
  isReverseGeocoding?: boolean;
  geoAutoFillVersion?: number;
  geoMessage: string | null;
  onGeoMessage: (msg: string | null) => void;
  nearbyChallenges?: NearbyPinMarker[];
  coordsFromVideoMeta?: boolean;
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
  onUseCurrentGps,
  isLocatingGps,
  isReverseGeocoding = false,
  geoAutoFillVersion = 0,
  geoMessage,
  onGeoMessage,
  nearbyChallenges = [],
  coordsFromVideoMeta = false,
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
  const [showManualLinkOrCoords, setShowManualLinkOrCoords] = useState(false);
  const [mapReady, setMapReady] = useState(false);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<{
    remove: () => void;
    flyTo: (opts: { center: [number, number]; zoom?: number }) => void;
    getZoom: () => number;
    setStyle: (style: string) => void;
  } | null>(null);
  const mapboxglModuleRef = useRef<typeof import("mapbox-gl").default | null>(null);
  const markerRef = useRef<{ setLngLat: (lngLat: [number, number]) => void } | null>(null);
  const nearbyMarkersRef = useRef<Array<{ remove: () => void }>>([]);
  const geocodeTimerRef = useRef<number | null>(null);
  const geocodeAbortRef = useRef<AbortController | null>(null);
  const geocodeSeqRef = useRef(0);
  const skipNextFlyToRef = useRef(false);
  const currentGlStyleRef = useRef<string>("");
  const coordsInputRef = useRef<HTMLInputElement | null>(null);
  const lastGeocodedCoordsRef = useRef<string>("");
  const lastSeenAutoFillRef = useRef<number>(geoAutoFillVersion);
  const onApplyRef = useRef(onApplyCoordsAndGeocode);
  onApplyRef.current = onApplyCoordsAndGeocode;

  const parsedCoords = useMemo(() => parseAndFormatCoordinates(coordsInput), [coordsInput]);

  useEffect(() => {
    ensureMapboxPreconnect();
  }, []);

  // Auto-collapse manual City/State/Country boxes ONLY when a fresh pin/GPS/search cleanly auto-fills them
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

  // Debounced forward geocoding with AbortController + sequence guard so stale responses never overwrite newer typing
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
        const results = await forwardGeocodeMapbox(q, userLocation, controller?.signal);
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
  }, [searchOrLink, userLocation]);

  const initialMapCoordsRef = useRef<{ lat: number; lng: number; zoom: number }>({
    lat: 39.7392,
    lng: -104.9903,
    zoom: 3,
  });
  if (!showInteractiveMap) {
    initialMapCoordsRef.current = {
      lat: parsedCoords?.lat ?? userLocation?.[0] ?? 39.7392,
      lng: parsedCoords?.lng ?? userLocation?.[1] ?? -104.9903,
      zoom: parsedCoords ? 18 : userLocation ? 16 : 3,
    };
  }

  const latestCoordsRef = useRef(parsedCoords);
  latestCoordsRef.current = parsedCoords;

  const desiredGlStyleUrl = getMapboxGlStyleUrl(
    mapStyleMode === "satellite" ? "satellite" : isDark ? "dark" : "light",
  );
  const desiredGlStyleRef = useRef(desiredGlStyleUrl);
  desiredGlStyleRef.current = desiredGlStyleUrl;

  // Interactive draggable Mapbox GL pin picker (defaults to Satellite zoom 18 so walls/rails are visible)
  useEffect(() => {
    if (!showInteractiveMap || !mapContainerRef.current) return;
    let cancelled = false;
    const token = getMapboxAccessToken();
    if (!token) return;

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
        ]);
        if (cancelled || !mapContainerRef.current) return;
        const mapboxgl = mapboxMod.default;
        mapboxgl.accessToken = token;
        mapboxglModuleRef.current = mapboxgl;

        const map = new mapboxgl.Map({
          container: mapContainerRef.current,
          style: initialStyle,
          center: [activeLng, activeLat],
          zoom: activeZoom,
          maxZoom: 21,
          attributionControl: false,
        });
        currentGlStyleRef.current = initialStyle;

        map.addControl(
          new mapboxgl.AttributionControl({ compact: true }),
          "bottom-left",
        );

        const marker = new mapboxgl.Marker({ color: "#a855f7", draggable: true })
          .setLngLat([activeLng, activeLat])
          .addTo(map);

        marker.on("dragend", () => {
          const pos = marker.getLngLat();
          skipNextFlyToRef.current = true;
          void onApplyRef.current(pos.lat, pos.lng);
        });

        map.on("click", (evt) => {
          marker.setLngLat([evt.lngLat.lng, evt.lngLat.lat]);
          skipNextFlyToRef.current = true;
          void onApplyRef.current(evt.lngLat.lat, evt.lngLat.lng);
        });

        mapInstanceRef.current = map;
        markerRef.current = marker;
        setMapReady(true);
      } catch {
        // Fallback to static preview if WebGL unavailable
      }
    })();

    return () => {
      cancelled = true;
      setMapReady(false);
      for (const m of nearbyMarkersRef.current) m.remove();
      nearbyMarkersRef.current = [];
      mapInstanceRef.current?.remove();
      mapInstanceRef.current = null;
      markerRef.current = null;
      currentGlStyleRef.current = "";
    };
  }, [showInteractiveMap]);

  // Swap Satellite / Street / Theme style in-place without tearing down the WebGL context
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !mapReady) return;
    if (currentGlStyleRef.current === desiredGlStyleUrl) return;
    currentGlStyleRef.current = desiredGlStyleUrl;
    map.setStyle(desiredGlStyleUrl);
  }, [desiredGlStyleUrl, mapReady]);

  // Keep nearby existing ASR challenge dots dynamically synced whenever nearbyChallenges changes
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
        .addTo(map as never);
      nextDots.push(m);
    }
    nearbyMarkersRef.current = nextDots;

    return () => {
      for (const m of nearbyMarkersRef.current) m.remove();
      nearbyMarkersRef.current = [];
    };
  }, [showInteractiveMap, mapReady, nearbyChallenges]);

  // Keep open interactive marker synced when coords update via GPS / search / Maps link without fighting user zoom
  useEffect(() => {
    if (!parsedCoords || !markerRef.current || !mapInstanceRef.current) return;
    markerRef.current.setLngLat([parsedCoords.lng, parsedCoords.lat]);
    if (skipNextFlyToRef.current) {
      skipNextFlyToRef.current = false;
      return;
    }
    const nextZoom = Math.max(mapInstanceRef.current.getZoom(), 18.5);
    mapInstanceRef.current.flyTo({ center: [parsedCoords.lng, parsedCoords.lat], zoom: nextZoom });
  }, [parsedCoords]);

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

    if (!/maps\.app\.goo\.gl|goo\.gl|google\.com\/maps|maps\.google\.com/i.test(cleaned)) {
      return;
    }

    if (isStaticDeployWithoutApi()) {
      onGeoMessage(
        "Short Maps links can't be expanded directly — search the spot name or tap the satellite map instead.",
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
          json.error || "Could not read that Maps link. Search the spot name or drop a pin on the map.",
        );
      }
    } catch {
      onGeoMessage("Could not expand that link. Search the spot name or drop a pin on the map.");
    } finally {
      setIsResolvingLink(false);
    }
  };

  const handlePasteMapsLink = async () => {
    if (typeof navigator === "undefined" || !navigator.clipboard?.readText) {
      coordsInputRef.current?.focus();
      onGeoMessage("Tap inside the box and hold to paste.");
      return;
    }
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (text) {
        setSearchOrLink(text);
        await resolveLinkOrCoords(text);
      } else {
        coordsInputRef.current?.focus();
        onGeoMessage("Clipboard is empty. Copy a Google Maps link or coordinates first.");
      }
    } catch {
      coordsInputRef.current?.focus();
      onGeoMessage("Tap inside the box and hold to paste.");
    }
  };

  const staticPinPreviewUrl = useMemo(() => {
    if (!parsedCoords) return null;
    const token = getMapboxAccessToken();
    if (!token) return null;
    const style =
      mapStyleMode === "satellite"
        ? DEFAULT_MAPBOX_SATELLITE_STYLE
        : isDark
          ? "mapbox/dark-v11"
          : "mapbox/light-v11";
    const lon = parsedCoords.lng.toFixed(5);
    const lat = parsedCoords.lat.toFixed(5);
    return `https://api.mapbox.com/styles/v1/${style}/static/pin-s+a855f7(${lon},${lat})/${lon},${lat},17,0/640x220@2x?access_token=${encodeURIComponent(token)}`;
  }, [parsedCoords, isDark, mapStyleMode]);

  const verifyPinMapsUrl = parsedCoords
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(parsedCoords.formatted)}`
    : null;

  const hasAutoLocation = Boolean(city.trim() && country.trim());
  const showCityInputs = showManualCityFields || (Boolean(parsedCoords) && !hasAutoLocation);

  return (
    <div className="space-y-3">
      {/* Simple 2-Button Start: At the Spot (GPS) OR Find on Map */}
      <div className="space-y-2.5">
        <label htmlFor="asr-spot-search" className={labelCls}>
          Where is this spot?
        </label>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onUseCurrentGps}
            disabled={isLocatingGps}
            className={cn(
              "min-h-[48px] px-3 rounded-xl border font-display text-xs font-black uppercase tracking-wide inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors",
              isDark
                ? "bg-purple-500/15 border-purple-500/40 text-purple-100 hover:bg-purple-500/25"
                : "bg-purple-50 border-purple-500/40 text-purple-900 hover:bg-purple-100",
            )}
          >
            {isLocatingGps ? <Loader2 size={15} className="animate-spin" /> : <Crosshair size={15} />}
            <span>{isLocatingGps ? "LOCATING..." : "USE MY LOCATION"}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowInteractiveMap((v) => !v)}
            className={cn(
              "min-h-[48px] px-3 rounded-xl border font-display text-xs font-black uppercase tracking-wide inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors",
              showInteractiveMap
                ? "bg-purple-600 border-purple-500 text-white"
                : isDark
                  ? "border-white/[0.14] text-zinc-100 hover:bg-white/[0.06]"
                  : "border-black/[0.14] text-zinc-900 hover:bg-black/[0.04]",
            )}
          >
            <MapPin size={15} />
            <span>{showInteractiveMap ? "HIDE MAP" : "FIND ON MAP"}</span>
          </button>
        </div>

        {/* Clean Place Search (also auto-reads pasted Maps links or coordinates) */}
        <div className="relative">
          <Search
            size={16}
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
                  extractCoordsFromMapsUrl(pasted))
              ) {
                e.preventDefault();
                setSearchOrLink(pasted);
                void resolveLinkOrCoords(pasted);
              }
            }}
            onBlur={() => {
              if (
                searchOrLink.trim() &&
                /maps\.app\.goo\.gl|google\.com\/maps|maps\.google\.com/i.test(searchOrLink)
              ) {
                void resolveLinkOrCoords(searchOrLink);
              }
            }}
            placeholder="Search a park, school, or address..."
            className={cn(inputCls, "pl-9 pr-12")}
          />
          <div className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center">
            {isResolvingLink || isSearchingPlaces ? (
              <Loader2 size={16} className="animate-spin text-purple-500 mr-2.5" />
            ) : searchOrLink ? (
              <button
                type="button"
                onClick={() => {
                  setSearchOrLink("");
                  setPlaceResults([]);
                }}
                aria-label="Clear spot search"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center opacity-65 hover:opacity-100 cursor-pointer"
              >
                <X size={16} />
              </button>
            ) : null}
          </div>
        </div>

        {/* Place search dropdown */}
        {placeResults.length > 0 && (
          <div
            className={cn(
              "rounded-xl border divide-y overflow-hidden",
              isDark
                ? "bg-[#09090d] border-white/[0.12] divide-white/[0.06]"
                : "bg-white border-black/[0.12] divide-black/[0.06]",
            )}
          >
            {placeResults.map((place) => (
              <button
                key={place.id}
                type="button"
                onClick={() => {
                  onSelectGeocodedPlace(place);
                  setSearchOrLink("");
                  setPlaceResults([]);
                  setShowInteractiveMap(true);
                }}
                className={cn(
                  "w-full min-h-[48px] px-3.5 py-2.5 flex items-start gap-2.5 text-left cursor-pointer",
                  isDark ? "hover:bg-white/[0.06]" : "hover:bg-black/[0.04]",
                )}
              >
                <MapPin size={15} className="text-purple-500 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-sm font-semibold truncate">{place.name}</div>
                  <div className="text-xs opacity-65 truncate">{place.placeName}</div>
                </div>
              </button>
            ))}
          </div>
        )}

        {geoMessage && (
          <p className={cn("text-[13px] leading-snug flex items-center gap-1.5", bodyTextCls)}>
            {isReverseGeocoding && (
              <Loader2 size={13} className="animate-spin text-purple-500 shrink-0" />
            )}
            <span>{geoMessage}</span>
          </p>
        )}

        {closestExistingSpot && (
          <div
            role="status"
            className={cn(
              "rounded-xl border px-3 py-2 text-xs flex items-start gap-2",
              isDark
                ? "bg-amber-500/10 border-amber-500/35 text-amber-200"
                : "bg-amber-50 border-amber-500/40 text-amber-950",
            )}
          >
            <AlertCircle size={14} className="text-amber-500 shrink-0 mt-0.5" />
            <span className="leading-snug">
              Existing challenge {closestExistingSpot.meters}m away:{" "}
              <strong className="font-display uppercase">{closestExistingSpot.name}</strong>
              {closestExistingSpot.lvl ? ` (LVL ${Math.round(closestExistingSpot.lvl)})` : ""} — make
              sure this is a new line.
            </span>
          </div>
        )}

        {coordsFromVideoMeta && parsedCoords && (
          <div
            role="status"
            className={cn(
              "rounded-xl border px-3 py-2.5 text-xs flex items-start justify-between gap-2.5",
              isDark
                ? "bg-amber-500/10 border-amber-500/35 text-amber-200"
                : "bg-amber-50 border-amber-500/40 text-amber-950",
            )}
          >
            <div className="flex items-start gap-2 min-w-0">
              <AlertCircle size={14} className="text-amber-500 shrink-0 mt-0.5" />
              <span className="leading-snug">
                Pin estimated from video (~11m). Zoom in on satellite and drag it onto the exact takeoff.
              </span>
            </div>
            {!showInteractiveMap && (
              <button
                type="button"
                onClick={() => setShowInteractiveMap(true)}
                className="shrink-0 min-h-[44px] px-3 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-600 dark:text-amber-200 font-mono text-xs font-black uppercase tracking-wider cursor-pointer"
              >
                REFINE
              </button>
            )}
          </div>
        )}

        {/* Interactive Draggable Pin Map (Satellite by default for exact walls/rails) */}
        {showInteractiveMap && (
          <div className="space-y-1.5">
            <div className="relative">
              <div
                ref={mapContainerRef}
                className={cn(
                  "asr-mapbox-map w-full h-56 rounded-xl overflow-hidden border border-purple-500/40",
                  mapStyleMode === "satellite" && "asr-map-satellite",
                )}
              />
              <button
                type="button"
                onClick={() =>
                  setMapStyleMode((prev) => (prev === "satellite" ? "street" : "satellite"))
                }
                aria-label="Toggle satellite or street map"
                className="absolute top-2 right-2 min-h-[44px] px-3 rounded-lg bg-black/80 hover:bg-black/95 text-white border border-white/20 font-mono text-xs font-black uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Layers size={13} />
                <span>{mapStyleMode === "satellite" ? "MAP" : "SATELLITE"}</span>
              </button>
            </div>
            <p className={cn("text-[13px] leading-snug", bodyTextCls)}>
              Tap the map or drag the purple pin onto the exact spot.
              {nearbyChallenges.length > 0 ? " White dots show existing ASR spots nearby." : ""}
            </p>
          </div>
        )}

        {/* Static pin preview when interactive map is closed */}
        {!showInteractiveMap && staticPinPreviewUrl && (
          <div className="relative overflow-hidden rounded-xl border border-purple-500/35">
            <img
              src={staticPinPreviewUrl}
              alt="Challenge location pin preview"
              referrerPolicy="no-referrer"
              className="w-full h-28 object-cover"
            />
            <div className="absolute bottom-2 right-2 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowInteractiveMap(true)}
                className="min-h-[44px] px-3 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-mono text-xs font-black uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer"
              >
                <MapPin size={12} />
                <span>ADJUST PIN</span>
              </button>
              {verifyPinMapsUrl && (
                <a
                  href={verifyPinMapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] px-3 rounded-lg bg-black/80 hover:bg-black/95 text-white font-mono text-xs font-black uppercase tracking-wider inline-flex items-center gap-1.5"
                >
                  <span>MAPS</span>
                  <ExternalLink size={12} />
                </a>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Collapsed 1-line geocoded location summary */}
      {hasAutoLocation && !showManualCityFields ? (
        <div
          className={cn(
            "rounded-xl border px-3.5 py-2 flex items-center justify-between gap-2 text-sm",
            surfaceCls,
          )}
        >
          <div className="flex items-center gap-2 min-w-0">
            <MapPin size={15} className="text-purple-500 shrink-0" />
            <span className="font-semibold truncate">
              {[city, stateProv, country].filter(Boolean).join(", ")}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowManualCityFields(true)}
            className="shrink-0 min-h-[44px] px-2.5 font-mono text-xs font-black uppercase text-purple-500 hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            <Pencil size={12} />
            <span>EDIT</span>
          </button>
        </div>
      ) : null}

      {showCityInputs && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <div>
            <label htmlFor="asr-set-city" className={labelCls}>
              City
            </label>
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
              placeholder="Denver"
              className={inputCls}
            />
          </div>
          <div>
            <label htmlFor="asr-set-state" className={labelCls}>
              State / Prov
            </label>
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
              placeholder="Colorado"
              className={inputCls}
            />
          </div>
          <div>
            <label htmlFor="asr-set-country" className={labelCls}>
              Country
            </label>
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
              placeholder="USA"
              className={inputCls}
            />
          </div>
        </div>
      )}

      {/* Single Collapsible Power-User Option: Google Maps Link OR Raw GPS Coordinates */}
      <div>
        {!showManualLinkOrCoords ? (
          <button
            type="button"
            onClick={() => setShowManualLinkOrCoords(true)}
            className={cn(
              "min-h-[44px] text-xs font-semibold hover:text-purple-500 inline-flex items-center gap-1.5 cursor-pointer",
              bodyTextCls,
            )}
          >
            <ClipboardPaste size={14} className="text-purple-500" />
            <span>
              {parsedCoords
                ? `GPS: ${parsedCoords.formatted} · Edit`
                : "Paste a Google Maps link or GPS coordinates"}
            </span>
          </button>
        ) : (
          <div className={cn("rounded-xl border p-3 space-y-2", surfaceCls)}>
            <div className="flex items-center justify-between">
              <label htmlFor="asr-set-coords" className={cn(labelCls, "mb-0")}>
                Google Maps Link or GPS
              </label>
              <button
                type="button"
                onClick={() => setShowManualLinkOrCoords(false)}
                className="min-h-[44px] px-2.5 text-xs font-mono uppercase opacity-70 hover:opacity-100 cursor-pointer"
              >
                Hide
              </button>
            </div>
            <div className="flex gap-2">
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
                onPaste={(e) => {
                  const pasted = e.clipboardData?.getData("text")?.trim();
                  if (
                    pasted &&
                    (/maps\.app\.goo\.gl|google\.com\/maps|maps\.google\.com/i.test(pasted) ||
                      extractCoordsFromMapsUrl(pasted))
                  ) {
                    e.preventDefault();
                    void resolveLinkOrCoords(pasted);
                  }
                }}
                onBlur={() => {
                  const trimmed = coordsInput.trim();
                  if (/maps\.app\.goo\.gl|google\.com\/maps|maps\.google\.com/i.test(trimmed)) {
                    void resolveLinkOrCoords(trimmed);
                    return;
                  }
                  const p = parseAndFormatCoordinates(trimmed);
                  if (p && (p.formatted !== lastGeocodedCoordsRef.current || !city.trim())) {
                    lastGeocodedCoordsRef.current = p.formatted;
                    void onApplyCoordsAndGeocode(p.lat, p.lng);
                  }
                }}
                placeholder="Paste Maps link or 40.007276, -105.269440"
                className={cn(inputCls, "font-mono flex-1")}
              />
              <button
                type="button"
                onClick={() => void handlePasteMapsLink()}
                className={cn(
                  "min-h-[44px] px-3 rounded-xl font-mono text-xs font-black uppercase inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors",
                  isDark
                    ? "bg-white/[0.1] text-zinc-100 hover:bg-white/[0.16]"
                    : "bg-black/[0.07] text-zinc-800 hover:bg-black/[0.12]",
                )}
              >
                <ClipboardPaste size={13} />
                <span>PASTE</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
