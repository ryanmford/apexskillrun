export const CONFIG = {
  SNAPSHOT_KEY: "asr_data_vault_v1_integrated_v70_skill_run",
  PREFS_KEY: "asr_user_prefs_v1",
  REFRESH_INTERVAL: 300000, // 5 mins
  SKOOL_LINK:
    "https://www.skool.com/apexmovement/about?ref=cdbeb6ddf53f452ab40ac16f6a8deb93",
  SPREADSHEET_ID: "19qI0mQJc4iW_tz-OycA1atgAM4qMzrS_diChMAbrobo",
  SHEET_GIDS: {
    MENS: "595214914",
    WOMENS: "566627843",
    LIVE: "623600169",
    SETS: "1961325686",
  },
  DATES: {
    OPEN_START: "2026-03-02T00:00:00Z",
    OPEN_END: "2026-05-31T23:59:59Z",
    COUNTDOWN_TARGET: "2026-06-04T07:00:00Z",
  },
  FALLBACKS: {
    UNKNOWN_LOCATION: "UNKNOWN",
    UNKNOWN_FLAG: "🏳️",
    UNAFFILIATED: "UNAFFILIATED",
  },
  LINKS: {
    HQ: "https://apexmovement.co",
    APW: "https://ryanmford.github.io/apexparkourworld",
    SPEED_RUN: "https://apexspeedrun.com",
    SKILL_RUN: "https://apexskillrun.com",
    COACH_MENTORSHIP: "https://apexmovement.co/coach",
    SUBSTACK: "https://apexmovement.substack.com/",
    DENVER: "https://apexdenver.com",
    SHOP: "https://shop.apexmovement.com/",
    INSTAGRAM: "https://www.instagram.com/apexskillrun/",
    YOUTUBE: "https://www.youtube.com/apexmovement",
    DRIVE_UPLOAD:
      "https://drive.google.com/drive/folders/1yD5y2olgKOFz0p7bsM3jZCrHHnqx8gGy?usp=sharing",
    SKOOL_AUDIT:
      "https://www.skool.com/apexmovement/share-verify-asr-clips-here",
  },
};

export const cn = (...classes: (string | undefined | null | false)[]) =>
  classes.filter(Boolean).join(" ");

export const foldSpecialLatin = (s: string): string =>
  s
    .replace(/İ/g, "i")
    .replace(/ı/g, "i")
    .replace(/[Øø]/g, "o")
    .replace(/[Łł]/g, "l")
    .replace(/[ĐđÐð]/g, "d")
    .replace(/[Þþ]/g, "th")
    .replace(/[Ħħ]/g, "h")
    .replace(/[Ŧŧ]/g, "t")
    .replace(/[Ŀŀ]/g, "l")
    .replace(/[Ææ]/g, "ae")
    .replace(/[Œœ]/g, "oe")
    .replace(/[ẞß]/g, "ss");

export const normalizeForSearch = (str: string | null | undefined): string => {
  if (!str) return "";
  return foldSpecialLatin(String(str))
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
};

const ALIAS_MAP: Record<string, string> = {
  muhammadsteedbaloch: "muhammadbaloch",
};

export const createSlug = (n: string) => {
  if (!n) return "";
  return foldSpecialLatin(String(n))
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/[\s-]+/g, "-");
};

export const normalizeName = (n: string) => {
  if (!n) return "";
  const raw = foldSpecialLatin(String(n))
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "")
    .trim();
  return ALIAS_MAP[raw] || raw;
};

export const slugify = (value: string): string => {
  if (!value) return "";
  return foldSpecialLatin(String(value))
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
};

export function safeDecodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

export const matchesPlayerIdentity = (
  candidate: { pKey?: string; name?: string } | null | undefined,
  targetKey: string | null | undefined,
): boolean => {
  if (!candidate || !targetKey) return false;
  if (candidate.pKey === targetKey || candidate.name === targetKey) return true;
  const normTarget = normalizeName(targetKey);
  if (!normTarget) return false;
  return (
    normalizeName(candidate.pKey || "") === normTarget ||
    normalizeName(candidate.name || "") === normTarget
  );
};

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
  }
}

export const trackEvent = (eventName: string, params = {}) => {
  if (typeof window !== "undefined" && window.gtag) {
    window.gtag("event", eventName, params);
  } else if (import.meta.env?.DEV) {
    console.log(`[GA4 Event] ${eventName}`, params);
  }
};

export const trackPageview = (path: string) => {
  if (typeof window !== "undefined" && window.gtag) {
    const cleanPath = path.replace(/^#\/?/, "") || "players";
    window.gtag("event", "page_view", {
      page_path: `/${cleanPath}`,
      page_title: `ASR - ${cleanPath.toUpperCase()}`,
    });
  }
};

export const parseSafeHttpUrl = (raw?: string | null): URL | null => {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed;
  } catch {
    return null;
  }
};

export const isSafeHttpUrl = (raw?: string | null): boolean =>
  Boolean(parseSafeHttpUrl(raw));

export const UTM_STORAGE_KEY = "asr_session_utms_v1";

export const UTM_PARAM_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
] as const;

export type UtmParamKey = (typeof UTM_PARAM_KEYS)[number];
export type UtmParams = Partial<Record<UtmParamKey, string>>;

export const extractUtmParams = (search: string): UtmParams => {
  const out: UtmParams = {};
  if (!search) return out;
  try {
    const params = new URLSearchParams(
      search.startsWith("?") ? search : `?${search}`,
    );
    for (const key of UTM_PARAM_KEYS) {
      const val = params.get(key)?.trim();
      if (val && val.length <= 128) {
        out[key] = val;
      }
    }
  } catch {
    // ignore malformed query strings
  }
  return out;
};

const resolveSessionStorage = (): Storage | null => {
  try {
    if (typeof window !== "undefined" && window.sessionStorage) {
      return window.sessionStorage;
    }
    if (typeof sessionStorage !== "undefined" && sessionStorage) {
      return sessionStorage;
    }
  } catch {
    // ignore SecurityError in restricted iframes
  }
  return null;
};

export const getStoredSessionUtms = (): UtmParams => {
  const storage = resolveSessionStorage();
  if (!storage) return {};
  try {
    const raw = storage.getItem(UTM_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: UtmParams = {};
    for (const key of UTM_PARAM_KEYS) {
      const val = parsed?.[key];
      if (typeof val === "string" && val.trim().length > 0 && val.length <= 128) {
        out[key] = val.trim();
      }
    }
    return out;
  } catch {
    return {};
  }
};

export const captureSessionUtms = (explicitSearch?: string): UtmParams => {
  const stored = getStoredSessionUtms();
  const search =
    explicitSearch !== undefined
      ? explicitSearch
      : typeof window !== "undefined"
        ? window.location.search
        : "";
  const incoming = extractUtmParams(search);
  if (Object.keys(incoming).length > 0) {
    let merged: UtmParams | null = null;
    if (incoming.utm_source) {
      merged =
        stored.utm_source === incoming.utm_source
          ? { ...stored, ...incoming }
          : { ...incoming };
    } else if (stored.utm_source) {
      merged = { ...stored, ...incoming };
    }
    if (!merged) return stored;
    const storage = resolveSessionStorage();
    if (storage) {
      try {
        storage.setItem(UTM_STORAGE_KEY, JSON.stringify(merged));
      } catch {
        // ignore storage quota / iframe restrictions
      }
    }
    return merged;
  }
  return stored;
};

export const UTM_FORWARD_HOSTS: ReadonlySet<string> = new Set([
  "apexmovement.co",
  "apexmovement.com",
  "shop.apexmovement.com",
  "apexmovement.substack.com",
  "apexdenver.com",
  "apexspeedrun.com",
  "apexskillrun.com",
  "apexparkourworld.com",
  "ryanmford.github.io",
  "skool.com",
  "calendly.com",
]);

export const isUtmForwardHost = (rawUrl: string): boolean => {
  const parsed = parseSafeHttpUrl(rawUrl);
  if (!parsed) return false;
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  if (host === "ryanmford.github.io") {
    const cleanPath = parsed.pathname.replace(/\/+$/, "");
    return (
      cleanPath === "/apexparkourworld" ||
      cleanPath.startsWith("/apexparkourworld/")
    );
  }
  return UTM_FORWARD_HOSTS.has(host);
};

export const appendStoredUtms = (
  rawUrl: string,
  storedOverride?: UtmParams,
): string => {
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return rawUrl;
  const stored = storedOverride ?? getStoredSessionUtms();
  if (!stored.utm_source || !isUtmForwardHost(rawUrl)) return rawUrl;
  const entries = UTM_PARAM_KEYS.filter((k) => Boolean(stored[k]));
  if (entries.length === 0) return rawUrl;

  const hashIdx = rawUrl.indexOf("#");
  const withoutHash = hashIdx >= 0 ? rawUrl.slice(0, hashIdx) : rawUrl;
  const hashPart = hashIdx >= 0 ? rawUrl.slice(hashIdx) : "";

  const qIdx = withoutHash.indexOf("?");
  const basePart = qIdx >= 0 ? withoutHash.slice(0, qIdx) : withoutHash;
  const queryPart = qIdx >= 0 ? withoutHash.slice(qIdx + 1) : "";

  try {
    const params = new URLSearchParams(queryPart);
    for (const key of entries) {
      const val = stored[key];
      if (val && !params.has(key)) {
        params.set(key, val);
      }
    }
    const nextQuery = params.toString();
    return `${basePart}${nextQuery ? `?${nextQuery}` : ""}${hashPart}`;
  } catch {
    return rawUrl;
  }
};

export const appendEcosystemUtm = (
  rawUrl: string,
  medium: string,
  campaign: string,
  content?: string,
): string => {
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    const stored = getStoredSessionUtms();
    parsed.searchParams.set("utm_source", "apexskillrun");
    parsed.searchParams.set("utm_medium", medium);
    parsed.searchParams.set("utm_campaign", campaign);
    if (content) {
      parsed.searchParams.set("utm_content", content);
    }
    if (stored.utm_term && !parsed.searchParams.has("utm_term")) {
      parsed.searchParams.set("utm_term", stored.utm_term);
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
};

export const buildSisterAppUrl = (
  baseUrl: string,
  options?: { path?: string; theme?: "light" | "dark"; forwardUtms?: boolean },
): string => {
  const baseHashIdx = baseUrl.indexOf("#");
  const rawBase = baseHashIdx >= 0 ? baseUrl.slice(0, baseHashIdx) : baseUrl;
  let hashFragment = baseHashIdx >= 0 ? baseUrl.slice(baseHashIdx) : "";

  const trimmedBase = rawBase.replace(/\/+$/, "");
  let cleanPath = "";

  if (options?.path) {
    const pathHashIdx = options.path.indexOf("#");
    const rawPath =
      pathHashIdx >= 0 ? options.path.slice(0, pathHashIdx) : options.path;
    if (pathHashIdx >= 0) {
      hashFragment = options.path.slice(pathHashIdx);
    }
    const stripped = rawPath.replace(/^\/+/, "");
    cleanPath = stripped ? `/${stripped}` : "";
  }

  let url = `${trimmedBase}${cleanPath}`;
  if (options?.theme) {
    const sep = url.includes("?") ? "&" : "?";
    url = `${url}${sep}theme=${options.theme}`;
  }

  const combined = `${url}${hashFragment}`;
  return options?.forwardUtms === false ? combined : appendStoredUtms(combined);
};

export const getSearchShortcutLabel = (): string => {
  if (typeof navigator === "undefined") return "Ctrl K";
  const platform =
    `${navigator.platform || ""} ${navigator.userAgent || ""}`.toLowerCase();
  return /mac|iphone|ipad|ipod/.test(platform) ? "⌘K" : "Ctrl K";
};

const copyTextViaExecCommandSync = (text: string): boolean => {
  try {
    if (typeof document === "undefined" || !document.body) return false;
    const prevActive = document.activeElement as HTMLElement | null;
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    ta.style.pointerEvents = "none";
    ta.style.top = "0";
    ta.style.left = "0";
    document.body.appendChild(ta);
    ta.focus({ preventScroll: true });
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    if (prevActive && typeof prevActive.focus === "function") {
      try {
        prevActive.focus({ preventScroll: true });
      } catch {
        // ignore focus restore failures
      }
    }
    return ok;
  } catch {
    return false;
  }
};

export const copyTextWithFallback = async (
  text: string,
  options?: { syncFirst?: boolean },
): Promise<boolean> => {
  if (!text) return false;
  if (options?.syncFirst) {
    const syncOk = copyTextViaExecCommandSync(text);
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // synchronous copy already executed while tab held user-gesture focus
    }
    return syncOk;
  }
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to textarea copy fallback
  }
  return copyTextViaExecCommandSync(text);
};

export type ShareOrCopyOutcome = "shared" | "copied" | "aborted" | "failed";

export const shareOrCopyUrl = async (
  payload: {
    title: string;
    text?: string;
    url: string;
  },
  options?: { syncFirst?: boolean },
): Promise<ShareOrCopyOutcome> => {
  const { title, text, url } = payload;
  if (!url) return "failed";
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      await navigator.share({
        title,
        ...(text ? { text } : {}),
        url,
      });
      return "shared";
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return "aborted";
      }
      // fall through to clipboard fallback when Web Share fails for non-abort reasons
    }
  }
  const fallbackText = text ? `${text}\n${url}` : url;
  const ok = await copyTextWithFallback(fallbackText, options);
  return ok ? "copied" : "failed";
};

export const matchesMediaQuery = (query: string): boolean => {
  try {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return false;
    }
    return Boolean(window.matchMedia(query)?.matches);
  } catch {
    return false;
  }
};

export const prefersReducedMotion = (): boolean =>
  matchesMediaQuery("(prefers-reduced-motion: reduce)");

export const scrollToTopSmooth = (
  target?: Window | Element | null,
  top = 0,
): void => {
  if (typeof window === "undefined") return;
  const behavior: ScrollBehavior = prefersReducedMotion() ? "auto" : "smooth";
  const el = target ?? window;
  if (el && typeof el.scrollTo === "function") {
    el.scrollTo({ top, left: 0, behavior });
  }
};

export const scrollIntoViewSmooth = (
  el: HTMLElement | null | undefined,
  opts?: Omit<ScrollIntoViewOptions, "behavior">,
): void => {
  if (!el || typeof el.scrollIntoView !== "function") return;
  const behavior: ScrollBehavior = prefersReducedMotion() ? "auto" : "smooth";
  el.scrollIntoView({ ...opts, behavior });
};

const APW_ENTITY_SEGMENTS: Record<string, string> = {
  player: "players",
  setter: "setters",
};

const SPEED_RUN_ENTITY_SEGMENTS: Record<string, string> = {
  player: "players",
  setter: "setters",
};

export const buildApwEntityPath = (
  entityType: string | null | undefined,
  slug: string | null | undefined,
  options?: {
    name?: string | null;
    country?: string | null;
    city?: string | null;
  },
): string => {
  const cleanType = (entityType || "").trim().toLowerCase();
  const cleanSlug = (slug || "").trim().replace(/^\/+|\/+$/g, "");
  const cleanName = (options?.name || "").trim();
  const cleanCountry = (options?.country || "").trim();
  const cleanCity = (options?.city || "").trim();

  const seg = APW_ENTITY_SEGMENTS[cleanType];
  if (seg && cleanSlug) {
    return `${seg}/${cleanSlug}`;
  }

  if (cleanType === "challenge" || cleanType === "skill") {
    if (cleanName) {
      return `map?q=${encodeURIComponent(cleanName)}&track=skill`;
    }
    if (cleanSlug) {
      return `map/skill-${cleanSlug}`;
    }
    return "";
  }

  if (cleanType === "region") {
    if (cleanCity && cleanCountry) {
      return `map?country=${encodeURIComponent(cleanCountry)}&city=${encodeURIComponent(cleanCity)}`;
    }
    if (cleanCity) {
      return `map?city=${encodeURIComponent(cleanCity)}`;
    }
    if (cleanCountry) {
      return `map?country=${encodeURIComponent(cleanCountry)}`;
    }
    const label = cleanName || cleanSlug.replace(/-/g, " ");
    if (!label) return "";
    if (label.includes(",")) {
      const city = label.split(",")[0].trim();
      return city ? `map?city=${encodeURIComponent(city)}` : "";
    }
    return `map?country=${encodeURIComponent(label)}`;
  }

  return "";
};

export const buildSpeedRunEntityPath = (
  entityType: string | null | undefined,
  slug: string | null | undefined,
  options?: { country?: string | null; city?: string | null },
): string => {
  const cleanType = (entityType || "").trim().toLowerCase();
  const cleanSlug = (slug || "").trim().replace(/^\/+|\/+$/g, "");
  const seg = SPEED_RUN_ENTITY_SEGMENTS[cleanType];
  if (seg && cleanSlug) {
    return `${seg}/${cleanSlug}`;
  }
  if (
    cleanType === "challenge" ||
    cleanType === "skill" ||
    cleanType === "region"
  ) {
    const cleanCountry = (options?.country || "").trim();
    const cleanCity = (options?.city || "").trim();
    const params = new URLSearchParams();
    if (cleanCountry && cleanCountry.toUpperCase() !== "UNKNOWN") {
      params.set("country", cleanCountry);
    }
    if (cleanCity && cleanCity.toUpperCase() !== "UNKNOWN") {
      params.set("city", cleanCity);
    }
    const qs = params.toString();
    return qs ? `courses?${qs}` : "";
  }
  return "";
};

export const readExplicitStoredTheme = (
  storageKey: string = CONFIG.PREFS_KEY,
): "light" | "dark" | null => {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && (parsed.theme === "light" || parsed.theme === "dark")) {
      return parsed.theme;
    }
  } catch {
    // Ignore storage/JSON errors in restricted frames
  }
  return null;
};

export const hasExplicitStoredTheme = (
  storageKey: string = CONFIG.PREFS_KEY,
): boolean => readExplicitStoredTheme(storageKey) !== null;

export const persistExplicitTheme = (
  theme: "light" | "dark",
  storageKey: string = CONFIG.PREFS_KEY,
): void => {
  try {
    if (typeof localStorage === "undefined") return;
    const raw = localStorage.getItem(storageKey);
    const parsed = raw ? JSON.parse(raw) : {};
    const nextObj =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? { ...parsed, theme }
        : { theme };
    localStorage.setItem(storageKey, JSON.stringify(nextObj));
  } catch {
    // Ignore storage errors in restricted frames
  }
};
