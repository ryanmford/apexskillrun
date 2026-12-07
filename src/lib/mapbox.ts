const DEFAULT_MAPBOX_PUBLIC_TOKEN_B64 =
  "cGsuZXlKMUlqb2lZWEJsZUcxdmRtVnRaVzUwSWl3aVlTSTZJbU50ZEdJMmMycHBOakE0TTJzeWVIQjRiM041ZDJ4dU5XY2lmUS5hdFAzRW55VmVzSFJsSnlVZldGUU5n";

export const DEFAULT_MAPBOX_LIGHT_STYLE = "mapbox/light-v11";
export const DEFAULT_MAPBOX_DARK_STYLE = "mapbox/dark-v11";
export const DEFAULT_MAPBOX_SATELLITE_STYLE = "mapbox/satellite-streets-v12";

function decodeBase64(b64: string): string {
  if (typeof atob === "function") {
    return atob(b64);
  }
  if (typeof Buffer !== "undefined") {
    return Buffer.from(b64, "base64").toString("utf8");
  }
  return "";
}

function readViteEnv(key: string): string | undefined {
  try {
    switch (key) {
      case "VITE_MAPBOX_ACCESS_TOKEN":
        return import.meta.env.VITE_MAPBOX_ACCESS_TOKEN;
      case "VITE_MAPBOX_TOKEN":
        return import.meta.env.VITE_MAPBOX_TOKEN;
      case "VITE_MAPBOX_LIGHT_STYLE":
        return import.meta.env.VITE_MAPBOX_LIGHT_STYLE;
      case "VITE_MAPBOX_DARK_STYLE":
        return import.meta.env.VITE_MAPBOX_DARK_STYLE;
      default:
        return undefined;
    }
  } catch {
    return undefined;
  }
}

function readEnv(key: string): string | undefined {
  const viteVal = readViteEnv(key);
  if (typeof viteVal === "string" && viteVal) {
    return viteVal;
  }
  if (typeof process !== "undefined" && process.env && process.env[key]) {
    return process.env[key];
  }
  return undefined;
}

export function getMapboxAccessToken(): string {
  const candidates = [
    readEnv("VITE_MAPBOX_ACCESS_TOKEN"),
    readEnv("VITE_MAPBOX_TOKEN"),
    readEnv("MAPBOX_ACCESS_TOKEN"),
  ];
  for (const candidate of candidates) {
    const trimmed = (candidate || "").trim();
    if (trimmed.startsWith("pk.")) {
      return trimmed;
    }
  }
  return decodeBase64(DEFAULT_MAPBOX_PUBLIC_TOKEN_B64);
}

export function getMapboxServerToken(): string {
  const candidates = [
    readEnv("MAPBOX_SERVER_TOKEN"),
    readEnv("MAPBOX_ACCESS_TOKEN"),
  ];
  for (const candidate of candidates) {
    const trimmed = (candidate || "").trim();
    if (trimmed.startsWith("pk.") || trimmed.startsWith("sk.")) {
      return trimmed;
    }
  }
  return getMapboxAccessToken();
}

export function hasMapboxAccessToken(): boolean {
  const token = getMapboxAccessToken().trim();
  return token.startsWith("pk.") && token.length > 20;
}

export function getMapboxStyles() {
  return {
    light: readEnv("VITE_MAPBOX_LIGHT_STYLE") || DEFAULT_MAPBOX_LIGHT_STYLE,
    dark: readEnv("VITE_MAPBOX_DARK_STYLE") || DEFAULT_MAPBOX_DARK_STYLE,
    satellite: DEFAULT_MAPBOX_SATELLITE_STYLE,
    og: readEnv("MAPBOX_OG_STYLE") || readEnv("VITE_MAPBOX_DARK_STYLE") || DEFAULT_MAPBOX_DARK_STYLE,
  };
}

export function getMapboxGlStyleUrl(mode: "light" | "dark" | "satellite"): string {
  const styles = getMapboxStyles();
  const styleId =
    mode === "satellite" ? styles.satellite : mode === "dark" ? styles.dark : styles.light;
  return `mapbox://styles/${styleId}`;
}

export function getMapboxTileUrls() {
  const token = getMapboxAccessToken();
  const styles = getMapboxStyles();
  return {
    light: `https://api.mapbox.com/styles/v1/${styles.light}/tiles/256/{z}/{x}/{y}@2x?access_token=${token}`,
    dark: `https://api.mapbox.com/styles/v1/${styles.dark}/tiles/256/{z}/{x}/{y}@2x?access_token=${token}`,
    satellite: `https://api.mapbox.com/styles/v1/${styles.satellite}/tiles/256/{z}/{x}/{y}@2x?access_token=${token}`,
  };
}

export function getMapboxStaticImageUrl(
  lat: number,
  lon: number,
  zoom: number = 13,
  width: number = 1200,
  height: number = 630,
  retina: boolean = true,
): string {
  const token = getMapboxServerToken();
  const { og } = getMapboxStyles();
  const suffix = retina ? "@2x" : "";
  return `https://api.mapbox.com/styles/v1/${og}/static/${lon.toFixed(5)},${lat.toFixed(5)},${zoom},0/${width}x${height}${suffix}?logo=false&attribution=false&access_token=${encodeURIComponent(token)}`;
}

let mapboxPreconnected = false;

export function ensureMapboxPreconnect(): void {
  if (mapboxPreconnected || typeof document === "undefined" || !document.head) {
    return;
  }
  mapboxPreconnected = true;
  for (const href of ["https://api.mapbox.com", "https://events.mapbox.com"]) {
    if (document.head.querySelector(`link[rel="preconnect"][href="${href}"]`)) {
      continue;
    }
    const link = document.createElement("link");
    link.rel = "preconnect";
    link.href = href;
    link.crossOrigin = "anonymous";
    document.head.appendChild(link);
  }
}

