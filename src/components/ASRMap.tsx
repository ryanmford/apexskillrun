import React, {
  useEffect,
  useLayoutEffect,
  useRef,
  useImperativeHandle,
  forwardRef,
  useMemo,
  useCallback,
  useState,
} from "react";
import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import "./views/map/map-mapbox.css";
import {
  LocateFixed,
  Compass,
  Navigation,
  Layers,
  List,
  RotateCcw,
  AlertCircle,
  X,
} from "lucide-react";
import { SkillData } from "../types";
import { useAppStore } from "../store/useAppStore";
import { useSessionQueueStore } from "../store/useSessionQueueStore";
import { useUserLocation } from "../hooks/useUserLocation";
import { isMobileViewport } from "../hooks/useViewport";
import {
  prefetchChallengeDetail,
  cancelPrefetchChallengeDetail,
} from "../hooks/useASRData";
import {
  cn,
  getSkillRating,
  getSkillTierConfig,
  resolveVideoThumbnailUrl,
} from "../lib/asr-utils";
import { computeDistanceKm } from "../lib/geo-utils";
import {
  ensureMapboxPreconnect,
  getMapboxAccessToken,
  getMapboxGlStyleUrl,
} from "../lib/mapbox";
import {
  SINGLE_PIN_ZOOM,
  loadCoarseHomeAnchor,
  resolveRegionalWorldView,
  getAtmosphereFog,
  buildChallengesGeoJson,
  buildSelectedGeoJson,
  buildSelectedFootprintGeoJson,
  buildSessionQueueGeoJson,
  buildUserAccuracyGeoJson,
  computeClusterExtent,
  resolveClusterClickCamera,
  normalizeHeading,
  formatObstacleMicroSpecs,
  buildClusterRingIconExpression,
  renderClusterRingSprite,
  computeCircuitTerrainStats,
} from "./views/map/map-utils";

interface MapBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

interface ASRMapProps {
  challenges: SkillData[];
  totalSkills?: number;
  searchQuery?: string;
  theme: "light" | "dark";
  onSkillClick?: (challenge: SkillData) => void;
  onPinClick?: (challenge: SkillData) => void;
  onOpenStackedPicker?: (challenges: SkillData[]) => void;
  onMapClick?: () => void;
  onBoundsChange?: (bounds: MapBounds) => void;
  onOpenMobileSheet?: () => void;
  clearedSet?: Set<string>;
  upgradeDeltaMap?: Map<string, number>;
  isSidebarOpen?: boolean;
  mobileAttributionLift?: "none" | "peek" | "pin" | "peek-pin";
  hasBottomRightOverlay?: boolean;
  isActive?: boolean;
  className?: string;
}

export interface ASRMapHandle {
  resetView: () => void;
  fitToChallenges: () => void;
  frameSkillAndUser: (coords: [number, number]) => void;
  locateUser: () => void;
  flyToCoords: (coords: [number, number], zoom?: number) => void;
}

export const STREET_SCALE_MIN_ZOOM = 14;

const SOURCE_CHALLENGES = "asr-challenges";
const SOURCE_SELECTED = "asr-selected";
const SOURCE_SELECTED_FOOTPRINT = "asr-selected-footprint";
const SOURCE_USER_ACCURACY = "asr-user-accuracy";
const SOURCE_SESSION_QUEUE_LINE = "asr-session-queue-line";
const SOURCE_SESSION_QUEUE_STOPS = "asr-session-queue-stops";
const SOURCE_TERRAIN_DEM = "asr-terrain-dem";

const LAYER_SELECTED_FOOTPRINT_FILL = "asr-selected-footprint-fill";
const LAYER_SELECTED_FOOTPRINT_LINE = "asr-selected-footprint-line";
const LAYER_CLUSTERS = "asr-clusters";
const LAYER_CLUSTER_RING = "asr-cluster-ring";
const LAYER_CLUSTER_COUNT = "asr-cluster-count";
const LAYER_UNCLUSTERED_UPGRADE_RING = "asr-unclustered-upgrade-ring";
const LAYER_UNCLUSTERED_CLEARED_RING = "asr-unclustered-cleared-ring";
const LAYER_UNCLUSTERED_PIN = "asr-unclustered-pin";
const LAYER_UNCLUSTERED_STACK_BADGE = "asr-unclustered-stack-badge";
const LAYER_UNCLUSTERED_LABEL = "asr-unclustered-label";
const LAYER_SELECTED_PULSE = "asr-selected-pulse";
const LAYER_SELECTED_CENTER_DOT = "asr-selected-center-dot";
const LAYER_USER_ACCURACY_FILL = "asr-user-accuracy-fill";
const LAYER_USER_ACCURACY_LINE = "asr-user-accuracy-line";
const LAYER_SESSION_ROUTE_CASING = "asr-session-route-casing";
const LAYER_SESSION_ROUTE_LINE = "asr-session-route-line";
const LAYER_SESSION_STOP_CIRCLE = "asr-session-stop-circle";
const LAYER_SESSION_STOP_LABEL = "asr-session-stop-label";

function buildUserLocationDom(theme: "light" | "dark"): {
  root: HTMLDivElement;
  headingWrap: HTMLDivElement;
} {
  const root = document.createElement("div");
  root.className = "asr-location-puck";
  root.innerHTML = `
    <div class="asr-location-halo"></div>
    <div class="asr-location-pulse-ring"></div>
    <div class="asr-location-heading-wrap">
      <svg class="asr-location-heading-cone" viewBox="0 0 80 80" fill="none" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <radialGradient id="asr-pov-grad" cx="40" cy="40" r="36" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#3b82f6" stop-opacity="0.58" />
            <stop offset="100%" stop-color="#3b82f6" stop-opacity="0" />
          </radialGradient>
        </defs>
        <path d="M40 40 L22 8 A36 36 0 0 1 58 8 Z" fill="url(#asr-pov-grad)" />
      </svg>
    </div>
    <div class="asr-location-base ${theme === "dark" ? "asr-location-base--dark" : ""}">
      <div class="asr-location-core"></div>
    </div>
  `;
  const headingWrap = root.querySelector(".asr-location-heading-wrap") as HTMLDivElement;
  return { root, headingWrap };
}

export const ASRMap = forwardRef<ASRMapHandle, ASRMapProps>(
  (
    {
      challenges,
      searchQuery,
      theme,
      onSkillClick,
      onPinClick,
      onOpenStackedPicker,
      onMapClick,
      onBoundsChange,
      onOpenMobileSheet,
      clearedSet,
      upgradeDeltaMap,
      isSidebarOpen,
      mobileAttributionLift = "none",
      hasBottomRightOverlay = false,
      isActive = true,
      className,
    },
    ref,
  ) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const mapRef = useRef<mapboxgl.Map | null>(null);
    const styleLoadedRef = useRef(false);
    const userMarkerRef = useRef<mapboxgl.Marker | null>(null);
    const headingWrapRef = useRef<HTMLDivElement | null>(null);
    const currentStyleKeyRef = useRef<string>("");
    const programmaticCameraRef = useRef(false);

    const [cameraBearing, setCameraBearing] = useState(0);
    const [cameraPitch, setCameraPitch] = useState(0);
    const [showStreetScale, setShowStreetScale] = useState(false);
    const [failedHoverThumbUrl, setFailedHoverThumbUrl] = useState<string | null>(null);
    const [hoverTooltip, setHoverTooltip] = useState<{
      x: number;
      y: number;
      name: string;
      rating: number;
      stackCount: number;
      ratingDelta?: number;
      isCleared?: boolean;
      hasPinnedPlayer?: boolean;
      videoUrl: string;
      lengthMeters: number;
      elevationMeters: number;
      hasElevation: boolean;
      spotType: string;
      textures: string;
      lat: number;
      lng: number;
    } | null>(null);
    const [clusterTooltip, setClusterTooltip] = useState<{
      x: number;
      y: number;
      totalChallenges: number;
      minRating: number;
      maxRating: number;
      clearedChallenges: number;
      upgradeChallenges: number;
      hasPinnedPlayer: boolean;
    } | null>(null);

    const activeSkillId = useAppStore((s) => s.activeSkillId);
    const hoveredSkillId = useAppStore((s) => s.hoveredSkillId);
    const queuedNames = useSessionQueueStore((s) => s.queuedNames);
    const setCircuitElevation = useSessionQueueStore((s) => s.setCircuitElevation);
    const setIsMapReady = useAppStore((s) => s.setIsMapReady);
    const mapViewport = useAppStore((s) => s.mapViewport);
    const setMapViewport = useAppStore((s) => s.setMapViewport);
    const mapLayerMode = useAppStore((s) => s.mapLayerMode);
    const setMapLayerMode = useAppStore((s) => s.setMapLayerMode);
    const isSubmitModalOpen = useAppStore((s) => s.isSubmitModalOpen);
    const isSubmitMinimized = useAppStore((s) => s.isSubmitMinimized);
    const playingVideoUrl = useAppStore((s) => s.playingVideoUrl);
    const isOccludedByHeavyModal =
      (isSubmitModalOpen && !isSubmitMinimized) || Boolean(playingVideoUrl);

    const getMapPadding = useCallback(() => {
      const isDesktop = typeof window !== "undefined" && window.innerWidth >= 768;
      return {
        top: 64,
        right: 56,
        bottom: isDesktop ? 56 : 180,
        left: isDesktop && isSidebarOpen ? 460 : 48,
      };
    }, [isSidebarOpen]);
    const getMapPaddingRef = useRef(getMapPadding);
    getMapPaddingRef.current = getMapPadding;

    const {
      userLocation,
      userLocationAccuracy,
      isLocating,
      trackingMode,
      heading,
      geoError,
      clearGeoError,
      acquireLocation,
      cycleTrackingMode,
      stopTracking,
    } = useUserLocation({
      isActive,
      onFirstFix: ([lat, lng]) => {
        const map = mapRef.current;
        if (!map) return;
        programmaticCameraRef.current = true;
        map.flyTo({
          center: [lng, lat],
          zoom: Math.max(map.getZoom(), 13),
          padding: getMapPadding(),
          duration: 750,
        });
      },
      onFollowUpdate: ([lat, lng]) => {
        const map = mapRef.current;
        if (!map) return;
        programmaticCameraRef.current = true;
        map.easeTo({
          center: [lng, lat],
          padding: getMapPadding(),
          duration: 350,
        });
      },
    });

    const stopTrackingRef = useRef(stopTracking);
    stopTrackingRef.current = stopTracking;

    const userLocationRef = useRef(userLocation);
    userLocationRef.current = userLocation;

    // Refs to keep Mapbox event listeners fresh without re-binding
    const callbacksRef = useRef({
      onSkillClick,
      onPinClick,
      onOpenStackedPicker,
      onMapClick,
      onBoundsChange,
    });
    callbacksRef.current = {
      onSkillClick,
      onPinClick,
      onOpenStackedPicker,
      onMapClick,
      onBoundsChange,
    };

    const { geojson: challengesGeoJson, stacksByCoordKey } = useMemo(
      () => buildChallengesGeoJson(challenges, { clearedSet, upgradeDeltaMap }),
      [challenges, clearedSet, upgradeDeltaMap],
    );

    const stacksRef = useRef(stacksByCoordKey);
    stacksRef.current = stacksByCoordKey;
    const clearedSetRef = useRef(clearedSet);
    clearedSetRef.current = clearedSet;
    const upgradeDeltaMapRef = useRef(upgradeDeltaMap);
    upgradeDeltaMapRef.current = upgradeDeltaMap;

    const activeSkill = useMemo(() => {
      if (!activeSkillId) return null;
      const upper = activeSkillId.toUpperCase();
      return challenges.find((c) => (c.name || "").toUpperCase() === upper) || null;
    }, [activeSkillId, challenges]);

    const hoveredSkill = useMemo(() => {
      if (!hoveredSkillId) return null;
      const upper = hoveredSkillId.toUpperCase();
      return challenges.find((c) => (c.name || "").toUpperCase() === upper) || null;
    }, [hoveredSkillId, challenges]);

    const canvasHoveredSkill = useMemo(() => {
      const hoverName = hoverTooltip?.name;
      if (!hoverName) return null;
      const upper = hoverName.toUpperCase();
      return challenges.find((c) => (c.name || "").toUpperCase() === upper) || null;
    }, [hoverTooltip?.name, challenges]);

    const focusedSkill = hoveredSkill || canvasHoveredSkill || activeSkill;

    const selectedGeoJson = useMemo(
      () => buildSelectedGeoJson(hoveredSkill || activeSkill),
      [hoveredSkill, activeSkill],
    );

    const selectedFootprintGeoJson = useMemo(
      () => buildSelectedFootprintGeoJson(focusedSkill),
      [focusedSkill],
    );

    const queueGeoJson = useMemo(
      () => buildSessionQueueGeoJson(queuedNames, challenges),
      [queuedNames, challenges],
    );

    const accuracyGeoJson = useMemo(
      () =>
        buildUserAccuracyGeoJson(
          userLocation ? userLocation[0] : null,
          userLocation ? userLocation[1] : null,
          userLocationAccuracy,
        ),
      [userLocation, userLocationAccuracy],
    );

    const latestGeoRef = useRef({
      challengesGeoJson,
      selectedGeoJson,
      selectedFootprintGeoJson,
      queueGeoJson,
      accuracyGeoJson,
    });
    latestGeoRef.current = {
      challengesGeoJson,
      selectedGeoJson,
      selectedFootprintGeoJson,
      queueGeoJson,
      accuracyGeoJson,
    };

    const emitBounds = useCallback((map: mapboxgl.Map) => {
      const b = map.getBounds();
      if (!b) return;
      callbacksRef.current.onBoundsChange?.({
        north: b.getNorth(),
        south: b.getSouth(),
        east: b.getEast(),
        west: b.getWest(),
      });
    }, []);

    const setupSourcesAndLayers = useCallback(
      (map: mapboxgl.Map) => {
        const isSat = mapLayerMode === "satellite";
        const isDarkSurface = theme === "dark" || isSat;
        try {
          map.setProjection("globe");
          map.setFog(getAtmosphereFog(theme, isSat) as mapboxgl.FogSpecification);
        } catch {
          // ignore if fog/globe unsupported in headless renderer
        }

        // 0. Mapbox Terrain DEM v1 Source (zero API cost; powers silent Session Circuit climb/descent sampling)
        try {
          if (!map.getSource(SOURCE_TERRAIN_DEM)) {
            map.addSource(SOURCE_TERRAIN_DEM, {
              type: "raster-dem",
              url: "mapbox://mapbox.mapbox-terrain-dem-v1",
              tileSize: 512,
              maxzoom: 14,
            });
          }
        } catch {
          // ignore if raster-dem unsupported in headless environment
        }

        const {
          challengesGeoJson: cGeo,
          selectedGeoJson: sGeo,
          selectedFootprintGeoJson: fGeo,
          queueGeoJson: qGeo,
          accuracyGeoJson: aGeo,
        } = latestGeoRef.current;

        // 1. User Accuracy Polygon
        if (!map.getSource(SOURCE_USER_ACCURACY)) {
          map.addSource(SOURCE_USER_ACCURACY, {
            type: "geojson",
            data: aGeo,
          });
        }
        if (!map.getLayer(LAYER_USER_ACCURACY_FILL)) {
          map.addLayer({
            id: LAYER_USER_ACCURACY_FILL,
            type: "fill",
            source: SOURCE_USER_ACCURACY,
            paint: {
              "fill-color": "#3b82f6",
              "fill-opacity": 0.14,
            },
          });
        }
        if (!map.getLayer(LAYER_USER_ACCURACY_LINE)) {
          map.addLayer({
            id: LAYER_USER_ACCURACY_LINE,
            type: "line",
            source: SOURCE_USER_ACCURACY,
            paint: {
              "line-color": "#3b82f6",
              "line-width": 1.5,
              "line-opacity": 0.45,
            },
          });
        }

        // 1b. Session Queue Ordered Route Polyline (underneath clusters & pins)
        if (!map.getSource(SOURCE_SESSION_QUEUE_LINE)) {
          map.addSource(SOURCE_SESSION_QUEUE_LINE, {
            type: "geojson",
            data: qGeo.lineGeoJson,
          });
        }
        if (!map.getLayer(LAYER_SESSION_ROUTE_CASING)) {
          map.addLayer({
            id: LAYER_SESSION_ROUTE_CASING,
            type: "line",
            source: SOURCE_SESSION_QUEUE_LINE,
            layout: {
              "line-cap": "round",
              "line-join": "round",
            },
            paint: {
              "line-color": theme === "dark" || isSat ? "#09090b" : "#ffffff",
              "line-opacity": 0.72,
              "line-width": 5,
            },
          });
        }
        if (!map.getLayer(LAYER_SESSION_ROUTE_LINE)) {
          map.addLayer({
            id: LAYER_SESSION_ROUTE_LINE,
            type: "line",
            source: SOURCE_SESSION_QUEUE_LINE,
            layout: {
              "line-cap": "round",
              "line-join": "round",
            },
            paint: {
              "line-color": "#3b82f6",
              "line-opacity": 0.92,
              "line-width": 2.6,
              "line-dasharray": [2, 1.6],
            },
          });
        }

        // 1c. Selected / Hovered Challenge Geodesic Length (m) Footprint Ring (street zoom >= 16)
        if (!map.getSource(SOURCE_SELECTED_FOOTPRINT)) {
          map.addSource(SOURCE_SELECTED_FOOTPRINT, {
            type: "geojson",
            data: fGeo,
          });
        }
        if (!map.getLayer(LAYER_SELECTED_FOOTPRINT_FILL)) {
          map.addLayer({
            id: LAYER_SELECTED_FOOTPRINT_FILL,
            type: "fill",
            source: SOURCE_SELECTED_FOOTPRINT,
            minzoom: 16,
            paint: {
              "fill-color": ["get", "tierColor"],
              "fill-opacity": 0.11,
            },
          });
        }
        if (!map.getLayer(LAYER_SELECTED_FOOTPRINT_LINE)) {
          map.addLayer({
            id: LAYER_SELECTED_FOOTPRINT_LINE,
            type: "line",
            source: SOURCE_SELECTED_FOOTPRINT,
            minzoom: 16,
            paint: {
              "line-color": ["get", "tierColor"],
              "line-width": 1.75,
              "line-dasharray": [2, 1.5],
              "line-opacity": 0.88,
            },
          });
        }

        // 2. Challenges GeoJSON Source (GPU-clustered with true Challenge sum, 5-tier counts & upgrades)
        if (!map.getSource(SOURCE_CHALLENGES)) {
          map.addSource(SOURCE_CHALLENGES, {
            type: "geojson",
            data: cGeo,
            cluster: true,
            clusterMaxZoom: 11,
            clusterRadius: 28,
            clusterProperties: {
              totalChallenges: ["+", ["get", "stackCount"]],
              clearedChallenges: ["+", ["get", "clearedCount"]],
              upgradeChallenges: ["+", ["get", "upgradeCount"]],
              tierEntry: ["+", ["get", "tierEntryCount"]],
              tierCore: ["+", ["get", "tierCoreCount"]],
              tierSolid: ["+", ["get", "tierSolidCount"]],
              tierHard: ["+", ["get", "tierHardCount"]],
              tierApex: ["+", ["get", "tierApexCount"]],
              maxRating: ["max", ["get", "maxRating"]],
              minRating: ["min", ["get", "minRating"]],
            },
          });
        }

        // Cluster Backing Disc (rimmed by GPU @2x donut ring layer right above)
        if (!map.getLayer(LAYER_CLUSTERS)) {
          map.addLayer({
            id: LAYER_CLUSTERS,
            type: "circle",
            source: SOURCE_CHALLENGES,
            filter: ["has", "point_count"],
            paint: {
              "circle-color": isDarkSurface ? "#18181b" : "#ffffff",
              "circle-stroke-width": 0,
              "circle-radius": [
                "step",
                ["coalesce", ["get", "totalChallenges"], ["get", "point_count"]],
                13,
                10,
                15.5,
                35,
                18,
                100,
                21,
              ],
            },
          });
        }

        // GPU @2x Cluster Difficulty & Pinned Completion Donut Rings (synthesized on-demand via styleimagemissing)
        if (!map.getLayer(LAYER_CLUSTER_RING)) {
          map.addLayer({
            id: LAYER_CLUSTER_RING,
            type: "symbol",
            source: SOURCE_CHALLENGES,
            filter: ["has", "point_count"],
            layout: {
              "icon-image": buildClusterRingIconExpression(
                Boolean(clearedSetRef.current && clearedSetRef.current.size >= 0 && useAppStore.getState().pinnedPlayerKey),
                isDarkSurface,
              ) as mapboxgl.ExpressionSpecification,
              "icon-size": 1,
              "icon-allow-overlap": true,
              "icon-ignore-placement": true,
              "icon-pitch-alignment": "viewport",
              "icon-rotation-alignment": "viewport",
            },
          });
        }

        if (!map.getLayer(LAYER_CLUSTER_COUNT)) {
          map.addLayer({
            id: LAYER_CLUSTER_COUNT,
            type: "symbol",
            source: SOURCE_CHALLENGES,
            filter: ["has", "point_count"],
            layout: {
              "text-field": [
                "to-string",
                ["coalesce", ["get", "totalChallenges"], ["get", "point_count"]],
              ],
              "text-size": 11,
              "text-font": ["DIN Pro Bold", "Arial Unicode MS Bold"],
              "text-allow-overlap": true,
              "text-ignore-placement": true,
            },
            paint: {
              "text-color": isDarkSurface ? "#ffffff" : "#18181b",
            },
          });
        }

        // Upgrade Radar outer electric-blue ring (challenges that raise pinned player's Rating)
        if (!map.getLayer(LAYER_UNCLUSTERED_UPGRADE_RING)) {
          map.addLayer({
            id: LAYER_UNCLUSTERED_UPGRADE_RING,
            type: "circle",
            source: SOURCE_CHALLENGES,
            filter: [
              "all",
              ["!", ["has", "point_count"]],
              ["==", ["get", "raisesRating"], true],
            ],
            paint: {
              "circle-radius": [
                "interpolate",
                ["linear"],
                ["zoom"],
                8,
                10,
                13,
                13,
                17,
                16,
              ],
              "circle-color": "rgba(59, 130, 246, 0.25)",
              "circle-stroke-color": "#3b82f6",
              "circle-stroke-width": 2,
            },
          });
        }

        // Cleared outer emerald ring (challenges sent by pinned player)
        if (!map.getLayer(LAYER_UNCLUSTERED_CLEARED_RING)) {
          map.addLayer({
            id: LAYER_UNCLUSTERED_CLEARED_RING,
            type: "circle",
            source: SOURCE_CHALLENGES,
            filter: [
              "all",
              ["!", ["has", "point_count"]],
              ["==", ["get", "cleared"], true],
            ],
            paint: {
              "circle-radius": [
                "interpolate",
                ["linear"],
                ["zoom"],
                8,
                9,
                13,
                11.5,
                17,
                14.5,
              ],
              "circle-color": "rgba(16, 185, 129, 0.22)",
              "circle-stroke-color": "#10b981",
              "circle-stroke-width": 2,
            },
          });
        }

        // Unclustered Tier-Colored Challenge Pin (zoom-responsive sizing)
        if (!map.getLayer(LAYER_UNCLUSTERED_PIN)) {
          map.addLayer({
            id: LAYER_UNCLUSTERED_PIN,
            type: "circle",
            source: SOURCE_CHALLENGES,
            filter: ["!", ["has", "point_count"]],
            paint: {
              "circle-color": ["get", "tierColor"],
              "circle-radius": [
                "interpolate",
                ["linear"],
                ["zoom"],
                8,
                ["case", [">", ["get", "stackCount"], 1], 7, 5],
                13,
                ["case", [">", ["get", "stackCount"], 1], 9, 7],
                17,
                ["case", [">", ["get", "stackCount"], 1], 11, 9],
              ],
              "circle-stroke-color":
                theme === "dark" || isSat ? "#09090b" : "#ffffff",
              "circle-stroke-width": [
                "interpolate",
                ["linear"],
                ["zoom"],
                8,
                1.6,
                15,
                2.2,
              ],
            },
          });
        }

        // Stack Count Label (when 2+ challenges share the exact same ~1m obstacle pin)
        if (!map.getLayer(LAYER_UNCLUSTERED_STACK_BADGE)) {
          map.addLayer({
            id: LAYER_UNCLUSTERED_STACK_BADGE,
            type: "symbol",
            source: SOURCE_CHALLENGES,
            filter: [
              "all",
              ["!", ["has", "point_count"]],
              [">", ["get", "stackCount"], 1],
            ],
            layout: {
              "text-field": ["to-string", ["get", "stackCount"]],
              "text-size": 10,
              "text-font": ["DIN Pro Bold", "Arial Unicode MS Bold"],
              "text-allow-overlap": true,
            },
            paint: {
              "text-color": "#ffffff",
            },
          });
        }

        // High-Zoom Street/Plaza Spot Labels (auto-decluttered by Mapbox)
        if (!map.getLayer(LAYER_UNCLUSTERED_LABEL)) {
          map.addLayer({
            id: LAYER_UNCLUSTERED_LABEL,
            type: "symbol",
            source: SOURCE_CHALLENGES,
            minzoom: 16.5,
            filter: ["!", ["has", "point_count"]],
            layout: {
              "text-field": ["get", "spotLabel"],
              "text-size": 10.5,
              "text-font": ["DIN Pro Bold", "Arial Unicode MS Bold"],
              "text-offset": [0, 1.35],
              "text-anchor": "top",
              "text-max-width": 14,
              "text-padding": 3,
              "text-allow-overlap": false,
            },
            paint: {
              "text-color": theme === "dark" || isSat ? "#ffffff" : "#18181b",
              "text-halo-color":
                theme === "dark" || isSat
                  ? "rgba(9, 9, 11, 0.92)"
                  : "rgba(255, 255, 255, 0.95)",
              "text-halo-width": 1.6,
            },
          });
        }

        // 3. Selected / Hovered Highlight Halo + Street-Level Precision Center Dot
        if (!map.getSource(SOURCE_SELECTED)) {
          map.addSource(SOURCE_SELECTED, {
            type: "geojson",
            data: sGeo,
          });
        }
        if (!map.getLayer(LAYER_SELECTED_PULSE)) {
          map.addLayer({
            id: LAYER_SELECTED_PULSE,
            type: "circle",
            source: SOURCE_SELECTED,
            paint: {
              "circle-radius": [
                "interpolate",
                ["linear"],
                ["zoom"],
                8,
                14,
                14,
                17,
                18,
                20,
              ],
              "circle-color": "rgba(59, 130, 246, 0.22)",
              "circle-stroke-color":
                theme === "dark" || isSat ? "#ffffff" : "#18181b",
              "circle-stroke-width": 2.5,
            },
          });
        }
        if (!map.getLayer(LAYER_SELECTED_CENTER_DOT)) {
          map.addLayer({
            id: LAYER_SELECTED_CENTER_DOT,
            type: "circle",
            source: SOURCE_SELECTED,
            minzoom: 16,
            paint: {
              "circle-radius": 2.5,
              "circle-color": "#ffffff",
              "circle-stroke-color": "#09090b",
              "circle-stroke-width": 1,
            },
          });
        }

        // 4. Session Queue Numbered Stop Badges (1..N)
        if (!map.getSource(SOURCE_SESSION_QUEUE_STOPS)) {
          map.addSource(SOURCE_SESSION_QUEUE_STOPS, {
            type: "geojson",
            data: qGeo.stopsGeoJson,
          });
        }
        if (!map.getLayer(LAYER_SESSION_STOP_CIRCLE)) {
          map.addLayer({
            id: LAYER_SESSION_STOP_CIRCLE,
            type: "circle",
            source: SOURCE_SESSION_QUEUE_STOPS,
            paint: {
              "circle-radius": 8.5,
              "circle-color": "#2563eb",
              "circle-stroke-width": 1.8,
              "circle-stroke-color": theme === "dark" || isSat ? "#09090b" : "#ffffff",
              "circle-translate": [11, -11],
            },
          });
        }
        if (!map.getLayer(LAYER_SESSION_STOP_LABEL)) {
          map.addLayer({
            id: LAYER_SESSION_STOP_LABEL,
            type: "symbol",
            source: SOURCE_SESSION_QUEUE_STOPS,
            layout: {
              "text-field": ["get", "label"],
              "text-font": ["DIN Pro Bold", "Arial Unicode MS Bold"],
              "text-size": 10,
              "text-allow-overlap": true,
              "text-ignore-placement": true,
            },
            paint: {
              "text-color": "#ffffff",
              "text-translate": [11, -11],
            },
          });
        }
      },
      [theme, mapLayerMode],
    );

    const setupSourcesAndLayersRef = useRef(setupSourcesAndLayers);
    setupSourcesAndLayersRef.current = setupSourcesAndLayers;
    const emitBoundsRef = useRef(emitBounds);
    emitBoundsRef.current = emitBounds;
    const setMapViewportRef = useRef(setMapViewport);
    setMapViewportRef.current = setMapViewport;
    const setIsMapReadyRef = useRef(setIsMapReady);
    setIsMapReadyRef.current = setIsMapReady;
    const [mapRemountNonce, setMapRemountNonce] = useState(0);
    const [webglLost, setWebglLost] = useState(false);
    const pendingDeferredWebglRemountRef = useRef(false);
    const isMapForegroundedRef = useRef(isActive && !isOccludedByHeavyModal);
    isMapForegroundedRef.current = isActive && !isOccludedByHeavyModal;
    const initialMapConfigRef = useRef({ theme, mapLayerMode, mapViewport });
    initialMapConfigRef.current = { theme, mapLayerMode, mapViewport };

    const handleRecoverWebgl = useCallback(() => {
      pendingDeferredWebglRemountRef.current = false;
      setWebglLost(false);
      setMapRemountNonce((n) => n + 1);
    }, []);

    // Complete any deferred WebGL context recovery once blocking modals close and the page is visible
    useEffect(() => {
      const tryFlushDeferredRemount = () => {
        if (!pendingDeferredWebglRemountRef.current) return;
        if (!isMapForegroundedRef.current) return;
        if (typeof document !== "undefined" && document.visibilityState === "hidden") {
          return;
        }
        pendingDeferredWebglRemountRef.current = false;
        setWebglLost(false);
        setMapRemountNonce((n) => n + 1);
      };

      tryFlushDeferredRemount();
      if (typeof document === "undefined") return;
      document.addEventListener("visibilitychange", tryFlushDeferredRemount);
      return () => {
        document.removeEventListener("visibilitychange", tryFlushDeferredRemount);
      };
    }, [isActive, isOccludedByHeavyModal]);

    // Initialize Mapbox GL instance (re-runs only on WebGL context-loss recovery)
    useEffect(() => {
      if (!containerRef.current) return;

      const {
        theme: initTheme,
        mapLayerMode: initLayerMode,
        mapViewport: initViewport,
      } = initialMapConfigRef.current;

      mapboxgl.accessToken = getMapboxAccessToken();
      const initialStyleKey =
        initLayerMode === "satellite" ? "satellite" : initTheme;
      currentStyleKeyRef.current = initialStyleKey;

      const isMobile = isMobileViewport();
      const regionalView = resolveRegionalWorldView({
        isMobile,
        userLocation:
          useAppStore.getState().userLocation ?? loadCoarseHomeAnchor(),
      });
      const initialCenter: [number, number] = initViewport
        ? [initViewport.center[1], initViewport.center[0]]
        : regionalView.center;
      const initialZoom = initViewport ? initViewport.zoom : regionalView.zoom;

      const map = new mapboxgl.Map({
        container: containerRef.current,
        style: getMapboxGlStyleUrl(initialStyleKey),
        center: initialCenter,
        zoom: initialZoom,
        pitch: 0,
        minZoom: 1.2,
        maxZoom: 21,
        attributionControl: false,
        pitchWithRotate: true,
      });

      map.addControl(
        new mapboxgl.AttributionControl({ compact: true }),
        "bottom-left",
      );
      map.addControl(
        new mapboxgl.ScaleControl({ maxWidth: 76, unit: "metric" }),
        "bottom-right",
      );

      mapRef.current = map;
      setCameraPitch(0);
      setShowStreetScale(initialZoom >= STREET_SCALE_MIN_ZOOM);
      setWebglLost(false);

      // Guard against iOS Safari / in-app WebView GPU context eviction while backgrounded or playing 4K video.
      // Never auto-remount while occluded by ASRSubmitModal (SpotPinPicker) or ASRVideoModal, which would
      // cause a 3.5s WebGL eviction ping-pong loop under iOS Standalone PWA VRAM limits.
      const canvasEl = map.getCanvas();
      let contextRestoreTimer: number | null = null;
      const onContextLost = (e: Event) => {
        e.preventDefault();
        if (contextRestoreTimer !== null) window.clearTimeout(contextRestoreTimer);
        const isDocVisible =
          typeof document === "undefined" || document.visibilityState !== "hidden";
        if (!isMapForegroundedRef.current || !isDocVisible) {
          pendingDeferredWebglRemountRef.current = true;
          contextRestoreTimer = null;
          return;
        }
        setWebglLost(true);
        contextRestoreTimer = window.setTimeout(() => {
          contextRestoreTimer = null;
          const stillVisible =
            typeof document === "undefined" || document.visibilityState !== "hidden";
          if (!isMapForegroundedRef.current || !stillVisible) {
            pendingDeferredWebglRemountRef.current = true;
            return;
          }
          pendingDeferredWebglRemountRef.current = false;
          setMapRemountNonce((n) => n + 1);
        }, 3500);
      };
      const onContextRestored = () => {
        if (contextRestoreTimer !== null) {
          window.clearTimeout(contextRestoreTimer);
          contextRestoreTimer = null;
        }
        pendingDeferredWebglRemountRef.current = false;
        setWebglLost(false);
        try {
          map.resize();
          if (map.isStyleLoaded()) {
            setupSourcesAndLayersRef.current(map);
          }
        } catch {
          setMapRemountNonce((n) => n + 1);
        }
      };
      canvasEl.addEventListener("webglcontextlost", onContextLost);
      canvasEl.addEventListener("webglcontextrestored", onContextRestored);

      // Synthesize antialiased @2x RGBA GPU cluster donut sprites on demand
      map.on("styleimagemissing", (e: { id: string }) => {
        const id = e?.id;
        if (!id || map.hasImage(id)) return;
        const sprite = renderClusterRingSprite(id);
        if (!sprite) return;
        try {
          map.addImage(id, sprite, { pixelRatio: 2 });
        } catch {
          // ignore race if duplicate image registered concurrently
        }
      });

      map.on("style.load", () => {
        styleLoadedRef.current = true;
        setupSourcesAndLayersRef.current(map);
        setIsMapReadyRef.current(true);
        emitBoundsRef.current(map);
      });

      // Break follow/compass tracking cleanly if the user manually pans or rotates
      map.on("dragstart", () => {
        if (!programmaticCameraRef.current) {
          stopTrackingRef.current();
        }
      });

      map.on("rotate", () => {
        setCameraBearing(map.getBearing());
      });

      map.on("pitch", () => {
        setCameraPitch(map.getPitch());
      });

      const syncStreetScaleVisibility = () => {
        const shouldShow = map.getZoom() >= STREET_SCALE_MIN_ZOOM;
        setShowStreetScale((prev) => (prev === shouldShow ? prev : shouldShow));
      };
      map.on("zoom", syncStreetScaleVisibility);

      let moveBoundsTimer: number | null = null;
      let lastMoveBoundsEmitAt = 0;
      const LIVE_MOVE_BOUNDS_THROTTLE_MS = 120;

      map.on("move", () => {
        const now = Date.now();
        if (now - lastMoveBoundsEmitAt >= LIVE_MOVE_BOUNDS_THROTTLE_MS) {
          lastMoveBoundsEmitAt = now;
          if (moveBoundsTimer !== null) {
            window.clearTimeout(moveBoundsTimer);
            moveBoundsTimer = null;
          }
          emitBoundsRef.current(map);
          return;
        }
        if (moveBoundsTimer === null) {
          moveBoundsTimer = window.setTimeout(
            () => {
              moveBoundsTimer = null;
              lastMoveBoundsEmitAt = Date.now();
              emitBoundsRef.current(map);
            },
            Math.max(16, LIVE_MOVE_BOUNDS_THROTTLE_MS - (now - lastMoveBoundsEmitAt)),
          );
        }
      });

      map.on("moveend", () => {
        if (moveBoundsTimer !== null) {
          window.clearTimeout(moveBoundsTimer);
          moveBoundsTimer = null;
        }
        lastMoveBoundsEmitAt = Date.now();
        programmaticCameraRef.current = false;
        emitBoundsRef.current(map);
        setCameraBearing(map.getBearing());
        setCameraPitch(map.getPitch());
        syncStreetScaleVisibility();
        const c = map.getCenter();
        setMapViewportRef.current({
          center: [c.lat, c.lng],
          zoom: map.getZoom(),
        });
      });

      // Cluster click -> padded fitBounds across ALL leaves (never clips >100 or hides behind sidebar)
      const handledClusterClicks = new WeakSet<Event>();
      const handleClusterClick = (e: mapboxgl.MapLayerMouseEvent) => {
        if (e.originalEvent) {
          if (handledClusterClicks.has(e.originalEvent)) return;
          handledClusterClicks.add(e.originalEvent);
        }
        setClusterTooltip(null);
        const clusterLayers = [LAYER_CLUSTERS, LAYER_CLUSTER_RING].filter((id) =>
          Boolean(map.getLayer(id)),
        );
        const features = map.queryRenderedFeatures(e.point, {
          layers: clusterLayers,
        });
        const feature = features[0];
        if (!feature || feature.geometry.type !== "Point") return;
        const clusterId = feature.properties?.cluster_id;
        const clusterCoords = feature.geometry.coordinates as [number, number];
        const source = map.getSource(SOURCE_CHALLENGES) as mapboxgl.GeoJSONSource | undefined;
        if (!source || clusterId === undefined) return;
        const leafLimit = Math.max(Number(feature.properties?.point_count || 0), 500);

        source.getClusterExpansionZoom(clusterId, (err, expansionZoom) => {
          source.getClusterLeaves(clusterId, leafLimit, 0, (leafErr, leaves) => {
            const leafCoords: Array<[number, number]> = [];
            if (!leafErr && Array.isArray(leaves)) {
              for (const leaf of leaves) {
                if (leaf.geometry.type === "Point") {
                  leafCoords.push(leaf.geometry.coordinates as [number, number]);
                }
              }
            }
            const extent = computeClusterExtent(leafCoords);
            const padding = getMapPaddingRef.current();
            stopTrackingRef.current();
            programmaticCameraRef.current = true;
            if (extent && (extent.spanLng >= 0.0015 || extent.spanLat >= 0.0015)) {
              map.fitBounds(extent.bounds, {
                padding,
                maxZoom: 16.5,
                duration: 550,
              });
              return;
            }
            const target = resolveClusterClickCamera(
              map.getZoom(),
              err ? null : expansionZoom ?? null,
              clusterCoords,
              extent,
            );
            map.easeTo({
              center: target.center,
              zoom: target.zoom,
              padding,
              duration: 550,
            });
          });
        });
      };
      map.on("click", LAYER_CLUSTERS, handleClusterClick);
      map.on("click", LAYER_CLUSTER_RING, handleClusterClick);

      // Unclustered pin or high-zoom label click -> StackedSpotPicker if co-located or fat-finger overlap on touch
      const handledPinClicks = new WeakSet<Event>();
      const handleUnclusteredClick = (e: mapboxgl.MapLayerMouseEvent) => {
        if (e.originalEvent) {
          if (handledPinClicks.has(e.originalEvent)) return;
          handledPinClicks.add(e.originalEvent);
        }
        const isCoarsePointer =
          typeof window !== "undefined" &&
          window.matchMedia?.("(pointer: coarse)").matches;
        const queryArea: mapboxgl.PointLike | [mapboxgl.PointLike, mapboxgl.PointLike] =
          isCoarsePointer
            ? [
                [e.point.x - 6, e.point.y - 6],
                [e.point.x + 6, e.point.y + 6],
              ]
            : e.point;
        const activeLayers = [LAYER_UNCLUSTERED_PIN, LAYER_UNCLUSTERED_LABEL].filter((id) =>
          Boolean(map.getLayer(id)),
        );
        const features = map.queryRenderedFeatures(queryArea, {
          layers: activeLayers,
        });
        if (features.length === 0) return;

        const seenCoordKeys = new Set<string>();
        const collected: SkillData[] = [];
        for (const f of features) {
          const coordKey = String(f.properties?.coordKey || "");
          if (!coordKey || seenCoordKeys.has(coordKey)) continue;
          seenCoordKeys.add(coordKey);
          const stack = stacksRef.current.get(coordKey) || [];
          collected.push(...stack);
        }

        if (collected.length > 1 && callbacksRef.current.onOpenStackedPicker) {
          const sorted = [...collected].sort((a, b) => {
            const aDelta = upgradeDeltaMapRef.current?.get((a.name || "").toUpperCase()) || 0;
            const bDelta = upgradeDeltaMapRef.current?.get((b.name || "").toUpperCase()) || 0;
            if (aDelta > 0 && bDelta <= 0) return -1;
            if (bDelta > 0 && aDelta <= 0) return 1;
            return getSkillRating(b) - getSkillRating(a);
          });
          callbacksRef.current.onOpenStackedPicker(sorted);
        } else if (collected.length >= 1) {
          const chosen = collected[0];
          if (callbacksRef.current.onPinClick) {
            callbacksRef.current.onPinClick(chosen);
          } else {
            callbacksRef.current.onSkillClick?.(chosen);
          }
        }
      };
      map.on("click", LAYER_UNCLUSTERED_PIN, handleUnclusteredClick);
      map.on("click", LAYER_UNCLUSTERED_LABEL, handleUnclusteredClick);

      // Background map click
      map.on("click", (e) => {
        const hit = map.queryRenderedFeatures(e.point, {
          layers: [
            LAYER_CLUSTERS,
            LAYER_CLUSTER_RING,
            LAYER_UNCLUSTERED_PIN,
            LAYER_UNCLUSTERED_LABEL,
          ].filter((id) => Boolean(map.getLayer(id))),
        });
        if (hit.length === 0) {
          callbacksRef.current.onMapClick?.();
        }
      });

      // Pointer cursor feedback & desktop hover tooltips (pins & clusters), clamped inside visible viewport bounds
      const clampTooltipPoint = (pt: { x: number; y: number }, halfWidth = 140) => {
        const canvas = map.getCanvas();
        const width = canvas.clientWidth || 1024;
        const pad = getMapPaddingRef.current();
        const minX = Math.min(width - halfWidth - 16, Math.max(halfWidth + 12, pad.left + halfWidth - 20));
        const maxX = Math.max(minX, width - halfWidth - 16);
        return {
          x: Math.max(minX, Math.min(maxX, pt.x)),
          y: Math.max(64, pt.y),
        };
      };

      const updateClusterHover = (e: mapboxgl.MapLayerMouseEvent) => {
        map.getCanvas().style.cursor = "pointer";
        const feature = e.features?.[0];
        if (!feature) {
          setClusterTooltip(null);
          return;
        }
        const props = feature.properties || {};
        const totalChallenges = Number(props.totalChallenges ?? props.point_count ?? 0);
        const minRating = Number(props.minRating ?? 999);
        const maxRating = Number(props.maxRating ?? 0);
        const clearedChallenges = Number(props.clearedChallenges ?? 0);
        const upgradeChallenges = Number(props.upgradeChallenges ?? 0);
        const clamped = clampTooltipPoint(e.point, 130);
        setClusterTooltip({
          x: clamped.x,
          y: clamped.y,
          totalChallenges,
          minRating,
          maxRating,
          clearedChallenges,
          upgradeChallenges,
          hasPinnedPlayer: Boolean(useAppStore.getState().pinnedPlayerKey),
        });
      };
      const clearClusterHover = () => {
        map.getCanvas().style.cursor = "";
        setClusterTooltip(null);
      };
      let lastHoveredPinName = "";
      const updatePinHover = (e: mapboxgl.MapLayerMouseEvent) => {
        map.getCanvas().style.cursor = "pointer";
        setClusterTooltip(null);
        const feature = e.features?.[0];
        if (!feature || feature.geometry.type !== "Point") {
          setHoverTooltip(null);
          if (lastHoveredPinName) {
            const prev = lastHoveredPinName;
            lastHoveredPinName = "";
            cancelPrefetchChallengeDetail(prev);
          }
          return;
        }
        const [lng, lat] = feature.geometry.coordinates as [number, number];
        const props = feature.properties || {};
        const name = String(props.name || "");
        const upperName = name.toUpperCase();
        if (name && upperName !== lastHoveredPinName) {
          if (lastHoveredPinName) {
            cancelPrefetchChallengeDetail(lastHoveredPinName);
          }
          lastHoveredPinName = upperName;
          prefetchChallengeDetail(name);
        }
        const delta = upgradeDeltaMapRef.current?.get(upperName) || 0;
        const hasPinnedPlayer = Boolean(clearedSetRef.current);
        const isCleared = Boolean(clearedSetRef.current?.has(upperName));
        const clamped = clampTooltipPoint(e.point, 140);
        setHoverTooltip({
          x: clamped.x,
          y: clamped.y,
          name,
          rating: Number(props.rating || 0),
          stackCount: Number(props.stackCount || 1),
          ratingDelta: delta > 0 ? delta : undefined,
          isCleared,
          hasPinnedPlayer,
          videoUrl: String(props.videoUrl || ""),
          lengthMeters: Number(props.lengthMeters || 0),
          elevationMeters: Number(props.elevationMeters || 0),
          hasElevation: props.hasElevation === true || props.hasElevation === "true",
          spotType: String(props.spotType || ""),
          textures: String(props.textures || ""),
          lat,
          lng,
        });
      };
      const clearPinHover = () => {
        map.getCanvas().style.cursor = "";
        setHoverTooltip(null);
        setClusterTooltip(null);
        if (lastHoveredPinName) {
          const prev = lastHoveredPinName;
          lastHoveredPinName = "";
          cancelPrefetchChallengeDetail(prev);
        }
      };
      map.on("mouseenter", LAYER_CLUSTERS, updateClusterHover);
      map.on("mousemove", LAYER_CLUSTERS, updateClusterHover);
      map.on("mouseleave", LAYER_CLUSTERS, clearClusterHover);
      map.on("mouseenter", LAYER_CLUSTER_RING, updateClusterHover);
      map.on("mousemove", LAYER_CLUSTER_RING, updateClusterHover);
      map.on("mouseleave", LAYER_CLUSTER_RING, clearClusterHover);
      map.on("mouseenter", LAYER_UNCLUSTERED_PIN, updatePinHover);
      map.on("mousemove", LAYER_UNCLUSTERED_PIN, updatePinHover);
      map.on("mouseleave", LAYER_UNCLUSTERED_PIN, clearPinHover);
      map.on("mouseenter", LAYER_UNCLUSTERED_LABEL, updatePinHover);
      map.on("mouseleave", LAYER_UNCLUSTERED_LABEL, clearPinHover);
      map.on("movestart", clearPinHover);
      map.on("zoomstart", clearPinHover);

      return () => {
        if (moveBoundsTimer !== null) {
          window.clearTimeout(moveBoundsTimer);
          moveBoundsTimer = null;
        }
        if (contextRestoreTimer !== null) {
          window.clearTimeout(contextRestoreTimer);
          contextRestoreTimer = null;
        }
        canvasEl.removeEventListener("webglcontextlost", onContextLost);
        canvasEl.removeEventListener("webglcontextrestored", onContextRestored);
        styleLoadedRef.current = false;
        if (!programmaticCameraRef.current) {
          try {
            const c = map.getCenter();
            if (c && Number.isFinite(c.lat) && Number.isFinite(c.lng)) {
              setMapViewportRef.current({
                center: [c.lat, c.lng],
                zoom: map.getZoom(),
              });
            }
          } catch {
            // ignore if map is already torn down
          }
        }
        userMarkerRef.current?.remove();
        userMarkerRef.current = null;
        map.remove();
        mapRef.current = null;
      };
    }, [mapRemountNonce]);

    // Ensure Mapbox preconnect on mount and sync WebGL canvas dimensions when re-shown from keep-alive
    useEffect(() => {
      ensureMapboxPreconnect();
    }, []);

    useLayoutEffect(() => {
      if (!isActive) return;
      setHoverTooltip(null);
      setClusterTooltip(null);
      mapRef.current?.resize();
      const raf = window.requestAnimationFrame(() => {
        mapRef.current?.resize();
      });
      return () => window.cancelAnimationFrame(raf);
    }, [isActive]);

    // Observe actual container box changes (foldable unfold/fold, Android split-screen divider drag, dvh toolbar settle)
    useEffect(() => {
      if (!isActive || typeof ResizeObserver === "undefined") return;
      const el = containerRef.current;
      if (!el) return;
      let rafId: number | null = null;
      const ro = new ResizeObserver((entries) => {
        const rect = entries[0]?.contentRect;
        if (!rect || rect.width <= 0 || rect.height <= 0) return;
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          mapRef.current?.resize();
        });
      });
      ro.observe(el);
      return () => {
        ro.disconnect();
        if (rafId !== null) window.cancelAnimationFrame(rafId);
      };
    }, [isActive]);

    // Switch style when theme or satellite toggle changes
    useEffect(() => {
      const map = mapRef.current;
      if (!map) return;
      const desiredKey = mapLayerMode === "satellite" ? "satellite" : theme;
      if (currentStyleKeyRef.current === desiredKey) return;
      currentStyleKeyRef.current = desiredKey;
      styleLoadedRef.current = false;
      map.setStyle(getMapboxGlStyleUrl(desiredKey));
    }, [theme, mapLayerMode]);

    // Push updated challenges GeoJSON to GPU source without recreating map (frozen while off-tab)
    useEffect(() => {
      if (!isActive) return;
      const map = mapRef.current;
      if (!map || !styleLoadedRef.current) return;
      const src = map.getSource(SOURCE_CHALLENGES) as mapboxgl.GeoJSONSource | undefined;
      if (src) src.setData(challengesGeoJson);
    }, [challengesGeoJson, isActive]);

    // Push updated selected/hovered challenge highlight & physical meter footprint (frozen while off-tab)
    useEffect(() => {
      if (!isActive) return;
      const map = mapRef.current;
      if (!map || !styleLoadedRef.current) return;
      const src = map.getSource(SOURCE_SELECTED) as mapboxgl.GeoJSONSource | undefined;
      if (src) src.setData(selectedGeoJson);
    }, [selectedGeoJson, isActive]);

    useEffect(() => {
      if (!isActive) return;
      const map = mapRef.current;
      if (!map || !styleLoadedRef.current) return;
      const footprintSrc = map.getSource(SOURCE_SELECTED_FOOTPRINT) as
        | mapboxgl.GeoJSONSource
        | undefined;
      if (footprintSrc) footprintSrc.setData(selectedFootprintGeoJson);
    }, [selectedFootprintGeoJson, isActive]);

    // Push updated Session Queue route polyline & stop badges (frozen while off-tab)
    useEffect(() => {
      if (!isActive) return;
      const map = mapRef.current;
      if (!map || !styleLoadedRef.current) return;
      const lineSrc = map.getSource(SOURCE_SESSION_QUEUE_LINE) as mapboxgl.GeoJSONSource | undefined;
      if (lineSrc) lineSrc.setData(queueGeoJson.lineGeoJson);
      const stopsSrc = map.getSource(SOURCE_SESSION_QUEUE_STOPS) as mapboxgl.GeoJSONSource | undefined;
      if (stopsSrc) stopsSrc.setData(queueGeoJson.stopsGeoJson);
    }, [queueGeoJson, isActive]);

    // Push updated GPS accuracy polygon & user location puck marker
    useEffect(() => {
      const map = mapRef.current;
      if (!map) return;

      if (isActive && styleLoadedRef.current) {
        const src = map.getSource(SOURCE_USER_ACCURACY) as mapboxgl.GeoJSONSource | undefined;
        if (src) src.setData(accuracyGeoJson);
      }

      if (userLocation) {
        const [lat, lng] = userLocation;
        if (!userMarkerRef.current) {
          const { root, headingWrap } = buildUserLocationDom(theme);
          headingWrapRef.current = headingWrap;
          userMarkerRef.current = new mapboxgl.Marker({
            element: root,
            anchor: "center",
          })
            .setLngLat([lng, lat])
            .addTo(map);
        } else {
          userMarkerRef.current.setLngLat([lng, lat]);
          const baseEl = userMarkerRef.current
            .getElement()
            .querySelector(".asr-location-base");
          baseEl?.classList.toggle("asr-location-base--dark", theme === "dark");
        }
      } else if (userMarkerRef.current) {
        userMarkerRef.current.remove();
        userMarkerRef.current = null;
        headingWrapRef.current = null;
      }
    }, [userLocation, accuracyGeoJson, theme, isActive]);

    // Rotate user puck POV heading cone & sync map bearing when in Compass mode
    useEffect(() => {
      if (heading === null) return;
      const map = mapRef.current;
      const mapBearing = map ? map.getBearing() : 0;

      if (headingWrapRef.current) {
        // Keep heading cone accurate relative to current map rotation
        const relativeDeg = normalizeHeading(heading - mapBearing);
        headingWrapRef.current.style.opacity = "1";
        headingWrapRef.current.style.transform = `rotate(${relativeDeg}deg)`;
      }

      if (trackingMode === "compass" && map) {
        programmaticCameraRef.current = true;
        map.easeTo({
          bearing: heading,
          duration: 160,
          easing: (t) => t,
        });
      }
    }, [heading, trackingMode, cameraBearing]);

    const pinnedPlayerKey = useAppStore((s) => s.pinnedPlayerKey);
    const hasPinnedPlayer = Boolean(pinnedPlayerKey);
    const isDarkControl = theme === "dark";

    // Keep LAYER_CLUSTER_RING icon expression synced when pinned player or theme/satellite switches
    useEffect(() => {
      if (!isActive) return;
      const map = mapRef.current;
      if (!map || !styleLoadedRef.current || !map.getLayer(LAYER_CLUSTER_RING)) return;
      try {
        map.setLayoutProperty(
          LAYER_CLUSTER_RING,
          "icon-image",
          buildClusterRingIconExpression(
            hasPinnedPlayer,
            isDarkControl,
          ) as mapboxgl.ExpressionSpecification,
        );
      } catch {
        // ignore transient style reload errors
      }
    }, [hasPinnedPlayer, isDarkControl, isActive]);

    // Mount silent near-zero-exaggeration DEM terrain strictly when 2+ circuit stops need climb/descent sampling
    useEffect(() => {
      if (!isActive) return;
      const map = mapRef.current;
      if (!map || !styleLoadedRef.current) return;
      try {
        if (map.getSource(SOURCE_TERRAIN_DEM)) {
          if (queuedNames.length >= 2) {
            map.setTerrain({
              source: SOURCE_TERRAIN_DEM,
              exaggeration: 0.0001,
            });
          } else {
            map.setTerrain(null);
          }
        }
      } catch {
        // ignore if terrain unsupported
      }
    }, [queuedNames.length, theme, mapLayerMode, isActive]);

    // Client-side zero-cost DEM elevation sampling across active Session Circuits
    const circuitCoordsList = useMemo(() => {
      if (queuedNames.length < 2) return [];
      const byUpper = new Map<string, SkillData>();
      for (const c of challenges) {
        if (!c || c.isDivider) continue;
        const key = (c.name || "").toUpperCase();
        if (key && !byUpper.has(key)) byUpper.set(key, c);
      }
      const coords: Array<[number, number]> = [];
      for (const raw of queuedNames) {
        const found = byUpper.get(String(raw || "").toUpperCase());
        if (found?.parsedCoords && found.parsedCoords.length === 2) {
          coords.push(found.parsedCoords);
        }
      }
      return coords;
    }, [queuedNames, challenges]);

    const lastElevationSigRef = useRef<string>("");
    const sampleCircuitElevation = useCallback(() => {
      if (circuitCoordsList.length < 2) {
        if (lastElevationSigRef.current !== "") {
          lastElevationSigRef.current = "";
          setCircuitElevation(null);
        }
        return;
      }
      const map = mapRef.current;
      if (!map || !styleLoadedRef.current) return;
      try {
        const stats = computeCircuitTerrainStats(
          circuitCoordsList,
          (lngLat) => map.queryTerrainElevation(lngLat, { exaggerated: false }),
          8,
        );
        if (!stats) return;
        const sig = `${queuedNames.join("|")}::${stats.gainMeters}:${stats.lossMeters}:${stats.sampledStops}`;
        if (sig !== lastElevationSigRef.current) {
          lastElevationSigRef.current = sig;
          setCircuitElevation(stats);
        }
      } catch {
        // ignore if DEM tiles are still streaming
      }
    }, [circuitCoordsList, queuedNames, setCircuitElevation]);

    useEffect(() => {
      if (!isActive) return;
      const map = mapRef.current;
      if (!map) return;
      sampleCircuitElevation();
      const onIdle = () => sampleCircuitElevation();
      map.on("idle", onIdle);
      map.on("moveend", onIdle);
      return () => {
        map.off("idle", onIdle);
        map.off("moveend", onIdle);
      };
    }, [sampleCircuitElevation, isActive]);

    // Reset bearing & pitch cleanly when tapping the compass reset button
    const resetNorth = useCallback(() => {
      const map = mapRef.current;
      if (!map) return;
      if (trackingMode === "compass") {
        stopTracking();
      }
      programmaticCameraRef.current = true;
      map.easeTo({
        bearing: 0,
        pitch: 0,
        duration: 450,
      });
    }, [stopTracking, trackingMode]);

    // Auto-frame map when search query narrows challenges cleanly
    const prevSearchRef = useRef(searchQuery || "");
    useEffect(() => {
      const q = (searchQuery || "").trim();
      if (q === prevSearchRef.current) return;
      prevSearchRef.current = q;
      const map = mapRef.current;
      if (!map || !q) return;

      const coords: Array<[number, number]> = [];
      for (const c of challenges) {
        if (c.parsedCoords && c.parsedCoords.length === 2) {
          coords.push([c.parsedCoords[1], c.parsedCoords[0]]);
        }
      }
      if (coords.length === 1) {
        map.flyTo({
          center: coords[0],
          zoom: SINGLE_PIN_ZOOM,
          padding: getMapPadding(),
          duration: 650,
        });
      } else if (coords.length > 1) {
        const extent = computeClusterExtent(coords);
        if (extent) {
          map.fitBounds(extent.bounds, {
            padding: getMapPadding(),
            maxZoom: 13.5,
            duration: 650,
          });
        }
      }
    }, [searchQuery, challenges, getMapPadding]);

    const fitToChallenges = useCallback(() => {
      const map = mapRef.current;
      if (!map) return;
      const coords: Array<[number, number]> = [];
      for (const c of challenges) {
        if (c.parsedCoords && c.parsedCoords.length === 2) {
          coords.push([c.parsedCoords[1], c.parsedCoords[0]]);
        }
      }
      if (coords.length === 0) {
        const isMobile =
          typeof window !== "undefined" && window.innerWidth < 768;
        const regionalView = resolveRegionalWorldView({
          isMobile,
          userLocation: userLocationRef.current ?? loadCoarseHomeAnchor(),
        });
        map.flyTo({
          center: regionalView.center,
          zoom: regionalView.zoom,
          bearing: 0,
          pitch: 0,
          duration: 600,
        });
        return;
      }
      if (coords.length === 1) {
        map.flyTo({
          center: coords[0],
          zoom: SINGLE_PIN_ZOOM,
          padding: getMapPadding(),
          duration: 600,
        });
        return;
      }
      const extent = computeClusterExtent(coords);
      if (extent) {
        map.fitBounds(extent.bounds, {
          padding: getMapPadding(),
          maxZoom: 14,
          duration: 650,
        });
      }
    }, [challenges, getMapPadding]);

    const locateUser = useCallback(() => {
      if (!userLocation) {
        acquireLocation("follow");
      } else {
        cycleTrackingMode();
      }
    }, [acquireLocation, cycleTrackingMode, userLocation]);

    const resetView = useCallback(() => {
      stopTracking();
      programmaticCameraRef.current = true;
      const isMobile =
        typeof window !== "undefined" && window.innerWidth < 768;
      const regionalView = resolveRegionalWorldView({
        isMobile,
        userLocation: userLocationRef.current ?? loadCoarseHomeAnchor(),
      });
      mapRef.current?.flyTo({
        center: regionalView.center,
        zoom: regionalView.zoom,
        bearing: 0,
        pitch: 0,
        duration: 650,
      });
      setMapViewportRef.current({
        center: [regionalView.center[1], regionalView.center[0]],
        zoom: regionalView.zoom,
      });
    }, [stopTracking]);

    useImperativeHandle(
      ref,
      () => ({
        resetView,
        fitToChallenges,
        frameSkillAndUser: (coords: [number, number]) => {
          const map = mapRef.current;
          if (!map) return;
          const [lat, lng] = coords;
          if (userLocation) {
            const bounds = new mapboxgl.LngLatBounds();
            bounds.extend([lng, lat]);
            bounds.extend([userLocation[1], userLocation[0]]);
            map.fitBounds(bounds, {
              padding: getMapPadding(),
              maxZoom: SINGLE_PIN_ZOOM,
              duration: 700,
            });
          } else {
            map.flyTo({
              center: [lng, lat],
              zoom: SINGLE_PIN_ZOOM,
              padding: getMapPadding(),
              duration: 700,
            });
          }
        },
        locateUser,
        flyToCoords: (coords: [number, number], zoom = SINGLE_PIN_ZOOM) => {
          const map = mapRef.current;
          if (!map) return;
          map.flyTo({
            center: [coords[1], coords[0]],
            zoom,
            padding: getMapPadding(),
            duration: 650,
          });
        },
      }),
      [fitToChallenges, getMapPadding, locateUser, resetView, userLocation],
    );

    const showNorthReset =
      Math.abs(cameraBearing) > 1.5 || Math.abs(cameraPitch) > 1.5;

    const locateTitle =
      trackingMode === "compass"
        ? "Compass lock active (tap to unlock)"
        : trackingMode === "follow"
          ? "Following GPS (tap for compass heading lock)"
          : "Locate me";

    return (
      <div
        id="asr-map-container"
        data-asr-no-page-zoom="true"
        className={cn("relative w-full h-full overflow-hidden touch-none select-none", className)}
      >
        <div
          ref={containerRef}
          className={cn(
            "asr-mapbox-map asr-mapbox-fullscreen w-full h-full touch-none select-none",
            isSidebarOpen && "asr-map-sidebar-open",
            mapLayerMode === "satellite" && "asr-map-satellite",
            showStreetScale && "asr-map-street-scale",
            hasBottomRightOverlay && "asr-map-br-occluded",
            mobileAttributionLift === "pin" && "asr-map-attrib-pin",
            mobileAttributionLift === "peek" && "asr-map-attrib-peek",
            mobileAttributionLift === "peek-pin" && "asr-map-attrib-peek-pin",
          )}
        />

        {/* Desktop Pin Hover Preview Card (Video Frame Poster + Obstacle Micro-Specs) */}
        {hoverTooltip && hoverTooltip.name && (
          <div
            className="hidden sm:block pointer-events-none absolute z-30 -translate-x-1/2 -translate-y-full pb-3"
            style={{
              left: hoverTooltip.x,
              top: hoverTooltip.y,
            }}
          >
            {(() => {
              const tier = getSkillTierConfig(hoverTooltip.rating);
              const distKm = userLocation
                ? computeDistanceKm(userLocation, [hoverTooltip.lat, hoverTooltip.lng])
                : null;
              const posterUrl = hoverTooltip.videoUrl
                ? resolveVideoThumbnailUrl(hoverTooltip.videoUrl, "sm")
                : null;
              const showPoster = Boolean(posterUrl && failedHoverThumbUrl !== posterUrl);
              const microSpecs = formatObstacleMicroSpecs({
                lengthMeters: hoverTooltip.lengthMeters,
                elevationMeters: hoverTooltip.elevationMeters,
                hasElevation: hoverTooltip.hasElevation,
                spotType: hoverTooltip.spotType,
                textures: hoverTooltip.textures,
              });

              const statusNode =
                typeof hoverTooltip.ratingDelta === "number" && hoverTooltip.ratingDelta > 0 ? (
                  <span className="text-blue-500 font-black tabular-nums">
                    +{hoverTooltip.ratingDelta.toFixed(2)} RATING
                  </span>
                ) : hoverTooltip.hasPinnedPlayer ? (
                  hoverTooltip.isCleared ? (
                    <span className="text-emerald-500 font-black">SENT</span>
                  ) : (
                    <span className="opacity-65">UNSENT</span>
                  )
                ) : null;

              return (
                <div
                  className={cn(
                    "rounded-xl border shadow-2xl overflow-hidden",
                    showPoster ? "w-[228px]" : "max-w-[272px] px-2.5 py-2",
                    isDarkControl
                      ? "bg-zinc-950/95 border-white/15 text-white"
                      : "bg-white/95 border-black/10 text-zinc-900",
                  )}
                >
                  {showPoster && posterUrl && (
                    <div className="relative w-full aspect-video bg-zinc-900 overflow-hidden">
                      <img
                        src={posterUrl}
                        alt={`${hoverTooltip.name} preview`}
                        referrerPolicy="no-referrer"
                        onError={() => setFailedHoverThumbUrl(posterUrl)}
                        className="w-full h-full object-cover"
                      />
                      <div
                        aria-hidden="true"
                        className="absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-black/75 to-transparent"
                      />
                      {hoverTooltip.stackCount > 1 && (
                        <span className="absolute top-1.5 right-1.5 font-mono text-[9px] font-black uppercase tracking-wider text-white bg-black/75 px-1.5 py-0.5 rounded">
                          +{hoverTooltip.stackCount - 1} MORE
                        </span>
                      )}
                    </div>
                  )}

                  <div className={cn("flex flex-col gap-0.5", showPoster && "px-2.5 py-2")}>
                    <div className="flex items-center justify-between gap-1.5 min-w-0">
                      <span className="font-display font-black uppercase text-[11.5px] tracking-tight truncate">
                        {hoverTooltip.name}
                      </span>
                      {!showPoster && hoverTooltip.stackCount > 1 && (
                        <span className="font-mono text-[9.5px] font-black text-blue-500 shrink-0 tabular-nums">
                          +{hoverTooltip.stackCount - 1}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1 min-w-0 text-[10px] font-mono font-bold uppercase tracking-wider tabular-nums">
                      <span
                        className="font-black shrink-0"
                        style={{ color: tier.pinHex }}
                      >
                        {hoverTooltip.rating > 0
                          ? `LVL ${Math.round(hoverTooltip.rating)}`
                          : "UNRATED"}
                      </span>
                      {microSpecs.length > 0 && (
                        <span className="opacity-80 truncate">
                          / {microSpecs.join(" / ")}
                        </span>
                      )}
                    </div>

                    {(statusNode || (distKm !== null && Number.isFinite(distKm))) && (
                      <div className="flex items-center gap-1 text-[10px] font-mono font-bold uppercase tracking-wider tabular-nums">
                        {statusNode}
                        {statusNode && distKm !== null && Number.isFinite(distKm) && (
                          <span aria-hidden="true" className="opacity-45">
                            /
                          </span>
                        )}
                        {distKm !== null && Number.isFinite(distKm) && (
                          <span className="opacity-70">{distKm.toFixed(2)} KM</span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}
          </div>
        )}

        {/* Desktop Cluster Hover Tooltip */}
        {clusterTooltip && !hoverTooltip && clusterTooltip.totalChallenges > 0 && (
          <div
            className="hidden sm:block pointer-events-none absolute z-30 -translate-x-1/2 -translate-y-full pb-4"
            style={{
              left: clusterTooltip.x,
              top: clusterTooltip.y,
            }}
          >
            <div
              className={cn(
                "px-2.5 py-1.5 rounded-xl border shadow-xl flex items-center gap-2 whitespace-nowrap",
                isDarkControl
                  ? "bg-zinc-950/95 border-white/15 text-white"
                  : "bg-white/95 border-black/10 text-zinc-900",
              )}
            >
              <span className="font-display font-black uppercase text-[11px] tracking-tight tabular-nums">
                {clusterTooltip.totalChallenges}{" "}
                {clusterTooltip.totalChallenges === 1 ? "CHALLENGE" : "CHALLENGES"}
              </span>
              {clusterTooltip.maxRating > 0 && (
                <span className="font-mono tabular-nums text-[10px] font-bold opacity-70">
                  {clusterTooltip.minRating < clusterTooltip.maxRating &&
                  clusterTooltip.minRating < 999
                    ? `LVL ${clusterTooltip.minRating}–${clusterTooltip.maxRating}`
                    : `LVL ${clusterTooltip.maxRating}`}
                </span>
              )}
              {clusterTooltip.hasPinnedPlayer && clusterTooltip.clearedChallenges > 0 && (
                <span className="font-mono text-[10px] font-black uppercase tabular-nums text-emerald-500">
                  /{" "}
                  {clusterTooltip.clearedChallenges === clusterTooltip.totalChallenges
                    ? "ALL SENT"
                    : `${clusterTooltip.clearedChallenges} OF ${clusterTooltip.totalChallenges} SENT`}
                </span>
              )}
              {clusterTooltip.hasPinnedPlayer && clusterTooltip.upgradeChallenges > 0 && (
                <span className="font-mono text-[10px] font-black uppercase tabular-nums text-blue-500">
                  / {clusterTooltip.upgradeChallenges} +RATING
                </span>
              )}
            </div>
          </div>
        )}

        {/* WebGL Context Recovery Banner */}
        {webglLost && (
          <div
            role="status"
            aria-live="polite"
            className={cn(
              "absolute top-4 left-1/2 -translate-x-1/2 z-30 max-w-[90vw] sm:max-w-md px-3.5 py-2.5 rounded-2xl border shadow-lg flex items-center gap-3 text-xs font-semibold",
              isDarkControl
                ? "bg-zinc-950/95 border-blue-500/40 text-zinc-100"
                : "bg-white/95 border-blue-500/40 text-zinc-900",
            )}
          >
            <span className="leading-snug">Restoring map graphics…</span>
            <button
              type="button"
              onClick={handleRecoverWebgl}
              className="min-h-[36px] px-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-display text-[11px] font-black uppercase tracking-wider shrink-0 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
            >
              Reload Map
            </button>
          </div>
        )}

        {/* Non-blocking Geolocation Error Toast */}
        {geoError && (
          <div
            role="status"
            aria-live="polite"
            className={cn(
              "absolute top-4 left-1/2 -translate-x-1/2 z-30 max-w-[90vw] sm:max-w-md px-3.5 py-2.5 rounded-2xl border shadow-lg sm:backdrop-blur-md flex items-center gap-2.5 text-xs font-semibold animate-in fade-in slide-in-from-top-2 duration-200",
              isDarkControl
                ? "bg-zinc-950/95 border-rose-500/35 text-zinc-100"
                : "bg-white/95 border-rose-500/35 text-zinc-900",
            )}
          >
            <AlertCircle size={16} className="text-rose-500 shrink-0" />
            <span className="leading-snug">{geoError}</span>
            <button
              type="button"
              onClick={clearGeoError}
              aria-label="Dismiss location message"
              className="min-w-[44px] min-h-[44px] -mr-2 -my-1.5 rounded-xl flex items-center justify-center opacity-60 hover:opacity-100 transition-opacity shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <X size={15} />
            </button>
          </div>
        )}

        {/* Map Controls Stack (Top-Right) */}
        <div
          data-asr-no-page-zoom="true"
          className="absolute top-4 right-3 sm:right-4 z-20 flex flex-col gap-2 pointer-events-auto touch-none"
        >
          <button
            type="button"
            onClick={cycleTrackingMode}
            aria-label={locateTitle}
            title={locateTitle}
            className={cn(
              "w-11 h-11 rounded-2xl border flex items-center justify-center shadow-md transition-[background-color,border-color,color,transform] duration-150 transform-gpu backface-hidden active:scale-95 outline-none focus-visible:ring-2 focus-visible:ring-blue-500 sm:backdrop-blur-md",
              isLocating
                ? "bg-blue-600 border-blue-400 text-white animate-pulse"
                : trackingMode === "compass"
                  ? "bg-blue-600 border-blue-300 text-white ring-2 ring-blue-400/50"
                  : trackingMode === "follow"
                    ? "bg-blue-600 border-blue-400 text-white"
                    : userLocation
                      ? isDarkControl
                        ? "bg-zinc-950/95 border-blue-500/50 text-blue-400 hover:text-blue-300"
                        : "bg-white/95 border-blue-500/50 text-blue-600 hover:text-blue-700"
                      : isDarkControl
                        ? "bg-zinc-950/92 border-white/15 text-zinc-200 hover:text-white"
                        : "bg-white/95 border-black/10 text-zinc-800 hover:text-black",
            )}
          >
            {trackingMode === "compass" ? (
              <Compass size={19} strokeWidth={2} />
            ) : trackingMode === "follow" ? (
              <Navigation size={18} strokeWidth={2} className="fill-current" />
            ) : (
              <LocateFixed size={18} strokeWidth={2} />
            )}
          </button>

          {showNorthReset && (
            <button
              type="button"
              onClick={resetNorth}
              aria-label="Reset map orientation to North"
              title="Reset to North"
              className={cn(
                "w-11 h-11 rounded-2xl border flex items-center justify-center shadow-md transition-[background-color,border-color,color,transform] duration-150 transform-gpu backface-hidden active:scale-95 outline-none focus-visible:ring-2 focus-visible:ring-blue-500 sm:backdrop-blur-md",
                isDarkControl
                  ? "bg-zinc-950/92 border-white/15 text-zinc-100 hover:text-white"
                  : "bg-white/95 border-black/10 text-zinc-900 hover:text-black",
              )}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                style={{
                  transform: `rotate(${-cameraBearing}deg)`,
                  transition: "transform 120ms linear",
                }}
              >
                <path d="M12 2L15.5 12H8.5L12 2Z" fill="#f43f5e" />
                <path
                  d="M12 22L8.5 12H15.5L12 22Z"
                  fill={isDarkControl ? "#e4e4e7" : "#52525b"}
                />
                <circle cx="12" cy="12" r="2" fill={isDarkControl ? "#09090b" : "#ffffff"} />
              </svg>
            </button>
          )}

          <button
            type="button"
            onClick={() =>
              setMapLayerMode(mapLayerMode === "satellite" ? "street" : "satellite")
            }
            aria-label={`Switch to ${mapLayerMode === "satellite" ? "vector" : "satellite"} map`}
            title={mapLayerMode === "satellite" ? "Vector map" : "Satellite view"}
            className={cn(
              "w-11 h-11 rounded-2xl border flex items-center justify-center shadow-md transition-[background-color,border-color,color,transform] duration-150 transform-gpu backface-hidden active:scale-95 outline-none focus-visible:ring-2 focus-visible:ring-blue-500 sm:backdrop-blur-md",
              mapLayerMode === "satellite"
                ? "bg-blue-600 border-blue-400 text-white"
                : isDarkControl
                  ? "bg-zinc-950/92 border-white/15 text-zinc-200 hover:text-white"
                  : "bg-white/95 border-black/10 text-zinc-800 hover:text-black",
            )}
          >
            <Layers size={18} strokeWidth={2} />
          </button>

          <button
            type="button"
            onClick={resetView}
            aria-label="Reset globe view"
            title="Reset globe view"
            className={cn(
              "w-11 h-11 rounded-2xl border flex items-center justify-center shadow-md transition-[background-color,border-color,color,transform] duration-150 transform-gpu backface-hidden active:scale-95 outline-none focus-visible:ring-2 focus-visible:ring-blue-500 sm:backdrop-blur-md",
              isDarkControl
                ? "bg-zinc-950/92 border-white/15 text-zinc-200 hover:text-white"
                : "bg-white/95 border-black/10 text-zinc-800 hover:text-black",
            )}
          >
            <RotateCcw size={17} strokeWidth={2} />
          </button>

          {onOpenMobileSheet && (
            <button
              type="button"
              onClick={onOpenMobileSheet}
              aria-label="Show challenge list"
              title="Show challenge list"
              className={cn(
                "md:hidden w-11 h-11 rounded-2xl border flex items-center justify-center shadow-md transition-[background-color,border-color,color,transform] duration-150 transform-gpu backface-hidden active:scale-95 outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                isDarkControl
                  ? "bg-zinc-950/92 border-white/15 text-zinc-200 hover:text-white"
                  : "bg-white/95 border-black/10 text-zinc-800 hover:text-black",
              )}
            >
              <List size={18} strokeWidth={2} />
            </button>
          )}
        </div>
      </div>
    );
  },
);
