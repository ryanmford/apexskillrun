import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Check,
  ClipboardPaste,
  Layers,
  Loader2,
  LocateFixed,
  MapPin,
  Pencil,
  Search,
  X,
} from "lucide-react";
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
  onUseCurrentGps: () => void;
  isLocatingGps: boolean;
  isReverseGeocoding?: boolean;
  geoAutoFillVersion?: number;
  geoMessage: string | null;
  onGeoMessage: (msg: string | null) => void;
  nearbyChallenges?: NearbyPinMarker[];
  coordsFromVideoMeta?: boolean;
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
  onUseCurrentGps,
  isLocatingGps,
  isReverseGeocoding = false,
  geoAutoFillVersion = 0,
  geoMessage,
  onGeoMessage,
  nearbyChallenges = [],
  coordsFromVideoMeta = false,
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
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const coordsInputRef = useRef<HTMLInputElement | null>(null);
  const lastGeocodedCoordsRef = useRef<string>("");
  const lastSeenAutoFillRef = useRef<number>(geoAutoFillVersion);
  const onApplyRef = useRef(onApplyCoordsAndGeocode);
  onApplyRef.current = onApplyCoordsAndGeocode;
  const onMapOpenChangeRef = useRef(onInteractiveMapOpenChange);
  onMapOpenChangeRef.current = onInteractiveMapOpenChange;

  const setInteractiveMapOpen = (next: boolean) => {
    setShowInteractiveMap(next);
    onMapOpenChangeRef.current?.(next);
  };

  useEffect(() => {
    return () => {
      onMapOpenChangeRef.current?.(false);
    };
  }, []);

  const parsedCoords = useMemo(() => parseAndFormatCoordinates(coordsInput), [coordsInput]);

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

  const initialMapCoordsRef = useRef<{ lat: number; lng: number; zoom: number }>(
    (() => {
      const anchor = getSoftProximityAnchor(userLocation);
      return {
        lat: anchor.coords[0],
        lng: anchor.coords[1],
        zoom: anchor.source === "gps" ? 13 : anchor.source === "anchor" ? 10 : 3.5,
      };
    })(),
  );
  if (!showInteractiveMap) {
    const anchor = getSoftProximityAnchor(userLocation);
    initialMapCoordsRef.current = {
      lat: parsedCoords?.lat ?? anchor.coords[0],
      lng: parsedCoords?.lng ?? anchor.coords[1],
      zoom: parsedCoords
        ? 18
        : anchor.source === "gps"
          ? 15
          : anchor.source === "anchor"
            ? 10
            : 3.5,
    };
  }

  const latestCoordsRef = useRef(parsedCoords);
  latestCoordsRef.current = parsedCoords;

  const desiredGlStyleUrl = getMapboxGlStyleUrl(
    mapStyleMode === "satellite" ? "satellite" : isDark ? "dark" : "light",
  );
  const desiredGlStyleRef = useRef(desiredGlStyleUrl);
  desiredGlStyleRef.current = desiredGlStyleUrl;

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

        const marker = new mapboxgl.Marker({ color: "#3b82f6", draggable: true })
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
        // Fallback if WebGL unavailable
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

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !mapReady) return;
    if (currentGlStyleRef.current === desiredGlStyleUrl) return;
    currentGlStyleRef.current = desiredGlStyleUrl;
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
        .addTo(map as never);
      nextDots.push(m);
    }
    nearbyMarkersRef.current = nextDots;

    return () => {
      for (const m of nearbyMarkersRef.current) m.remove();
      nearbyMarkersRef.current = [];
    };
  }, [showInteractiveMap, mapReady, nearbyChallenges]);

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

  const handlePasteMapsLink = async () => {
    if (typeof navigator === "undefined" || !navigator.clipboard?.readText) {
      searchInputRef.current?.focus();
      onGeoMessage("Tap inside the box and hold to paste.");
      return;
    }
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (text) {
        setSearchOrLink(text);
        await resolveLinkOrCoords(text);
      } else {
        searchInputRef.current?.focus();
        onGeoMessage("Clipboard is empty.");
      }
    } catch {
      searchInputRef.current?.focus();
      onGeoMessage("Tap inside the box and hold to paste.");
    }
  };

  const verifyPinMapsUrl = parsedCoords
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(parsedCoords.formatted)}`
    : null;

  const hasAutoLocation = Boolean(city.trim() && country.trim());
  const showCityInputs = showManualCityFields || (Boolean(parsedCoords) && !hasAutoLocation);
  const compactInputCls = cn(inputCls, "min-h-[42px]");

  // Single-Screen Satellite Pin Swap (0px modal overflow!)
  if (showInteractiveMap) {
    return (
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className={cn(labelCls, "mb-0")}>
            Pin Exact Takeoff
            {city.trim() ? (
              <span className="font-mono font-normal opacity-75">
                {" "}
                · {[city, country].filter(Boolean).join(", ")}
              </span>
            ) : null}
          </span>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() =>
                setMapStyleMode((prev) => (prev === "satellite" ? "street" : "satellite"))
              }
              aria-label="Toggle satellite or street map"
              className={cn(
                "min-h-[34px] px-2.5 rounded-lg border font-mono text-[11px] font-black uppercase tracking-wider inline-flex items-center gap-1 cursor-pointer",
                isDark
                  ? "border-white/[0.14] text-zinc-200 hover:bg-white/[0.08]"
                  : "border-black/[0.14] text-zinc-800 hover:bg-black/[0.05]",
              )}
            >
              <Layers size={12} />
              <span>{mapStyleMode === "satellite" ? "STREET" : "SATELLITE"}</span>
            </button>
            <button
              type="button"
              onClick={() => setInteractiveMapOpen(false)}
              className="min-h-[34px] px-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-mono text-[11px] font-black uppercase tracking-wider cursor-pointer"
            >
              DONE
            </button>
          </div>
        </div>

        <div
          ref={mapContainerRef}
          className={cn(
            "asr-mapbox-map w-full h-48 rounded-xl overflow-hidden border border-blue-500/40",
            mapStyleMode === "satellite" && "asr-map-satellite",
          )}
        />

        {closestExistingSpot ? (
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
            Tap or drag blue pin onto exact takeoff.
            {nearbyChallenges.length > 0 ? " White dots = existing ASR spots." : ""}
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
            "min-h-[42px] px-3 rounded-xl border font-display text-xs font-black uppercase tracking-wide inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap",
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
          <span>{isLocatingGps ? "LOCATING..." : "CURRENT GPS"}</span>
        </button>

        <button
          type="button"
          onClick={() => setInteractiveMapOpen(true)}
          className={cn(
            "min-h-[42px] px-3 rounded-xl border font-display text-xs font-black uppercase tracking-wide inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap",
            isDark
              ? "border-white/[0.14] text-zinc-100 hover:bg-white/[0.06]"
              : "border-black/[0.14] text-zinc-900 hover:bg-black/[0.04]",
          )}
        >
          <MapPin size={14} className="text-blue-500 shrink-0" />
          <span>{parsedCoords ? "ADJUST PIN" : "PIN ON SATELLITE"}</span>
        </button>
      </div>

      {/* 2. Non-Overlapping Place Search / Maps Link Row with Floating Dropdown */}
      <div className="relative">
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1 min-w-0">
            <Search
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 opacity-55"
            />
            <input
              ref={searchInputRef}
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

          {!searchOrLink && (
            <button
              type="button"
              onClick={() => void handlePasteMapsLink()}
              aria-label="Paste Google Maps link or coordinates"
              className={cn(
                "shrink-0 min-h-[42px] px-3 rounded-xl border font-mono text-xs font-black uppercase inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap",
                isDark
                  ? "bg-white/[0.05] border-white/[0.1] text-zinc-100 hover:bg-white/[0.12]"
                  : "bg-black/[0.04] border-black/[0.1] text-zinc-800 hover:bg-black/[0.09]",
              )}
            >
              <ClipboardPaste size={12} />
              <span>PASTE</span>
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

      {/* 3. Compact Pinned Coordinates Status Bar (replaces 112px static image) */}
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
            className={cn(compactInputCls, "px-2.5")}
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
            className={cn(compactInputCls, "px-2.5")}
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
            className={cn(compactInputCls, "px-2.5")}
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
