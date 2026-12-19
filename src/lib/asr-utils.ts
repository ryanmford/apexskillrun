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
    SCALING_SKOOL: "https://apexmovement.co/coach",
    DENVER: "https://apexdenver.com",
    SHOP: "https://shop.apexmovement.com/",
    INSTAGRAM: "https://www.instagram.com/apexskillrun/",
    YOUTUBE: "https://www.youtube.com/apexmovement",
    BEACONS: "https://beacons.ai/apexskillrun",
    DRIVE_UPLOAD:
      "https://drive.google.com/drive/folders/1yD5y2olgKOFz0p7bsM3jZCrHHnqx8gGy?usp=sharing",
    SKOOL_AUDIT:
      "https://www.skool.com/apexmovement/share-verify-asr-clips-here",
  },
};

export const THEME = {
  CARD: (t: string) =>
    t === "dark"
      ? "bg-zinc-900/40 border-white/5 shadow-sm text-zinc-100"
      : "bg-white border-zinc-100 shadow-sm text-black",
  GLASS: (t: string) =>
    t === "dark"
      ? "bg-zinc-900/40 border-white/5 backdrop-blur-2xl shadow-xl"
      : "bg-white/60 border-zinc-100 backdrop-blur-xl shadow-lg",
  MODAL_SURFACE: (t: string) =>
    t === "dark"
      ? "bg-[#050505] border-white/5 text-zinc-100 shadow-2xl"
      : "bg-white border-zinc-100 text-black shadow-xl",
  HEADING_SM:
    "text-[9px] sm:text-[10px] font-display font-black uppercase tracking-[0.35em] opacity-50",
  HEADING_HOF:
    "text-[11px] sm:text-[13px] font-display font-bold uppercase tracking-tight opacity-90",
  HEADING_MAIN:
    "text-4xl sm:text-[64px] font-display font-black uppercase tracking-normal italic leading-none",
  LABEL:
    "text-[8px] sm:text-[9.5px] font-display font-black uppercase tracking-widest sm:tracking-[0.15em] opacity-60",
  VALUE: "font-mono font-black tabular-nums tracking-tighter",
  BENTO_CARD: (t: string) =>
    cn(
      "rounded-[1.5rem] border transition-colors duration-150",
      t === "dark"
        ? "bg-zinc-900/60 border-white/10 shadow-sm hover:bg-white/5 hover:border-white/20"
        : "bg-white border-black/5 shadow-sm hover:bg-black/5 hover:border-black/10"
    ),
  INPUT: (t: string) =>
    t === "dark"
      ? "bg-black/40 text-white focus:bg-white/[0.03] border-white/10 focus:border-blue-500/60 shadow-inner"
      : "bg-white/80 text-zinc-900 border-zinc-200 focus:border-blue-500 shadow-[inset_0_1px_3px_rgba(0,0,0,0.02)]",
  ICON_BUTTON: (t: string) =>
    cn(
      "p-2 sm:p-3 transition-all active:scale-90 text-zinc-500 hover:text-blue-500 flex items-center justify-center",
      t === "dark" ? "" : "",
    ),
  PILL_BASE: (t: string) =>
    cn(
      "px-6 py-3 rounded-full font-black uppercase tracking-[0.2em] text-[9.5px] transition-all border shadow-lg backdrop-blur-md",
      t === "dark"
        ? "bg-zinc-900/50 text-white border-white/10"
        : "bg-white/50 text-black border-black/10",
    ),
  NAV_ITEM: (t: string, active: boolean) =>
    cn(
      "relative z-10 flex-1 py-1.5 rounded-full text-[10px] font-bold uppercase tracking-widest transition-all",
      active
        ? "text-white"
        : t === "dark"
          ? "text-zinc-500 hover:text-zinc-300"
          : "text-zinc-400 hover:text-zinc-600",
    ),
};

export const cn = (...classes: (string | undefined | null | false)[]) => classes.filter(Boolean).join(" ");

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
  "muhammadsteedbaloch": "muhammadbaloch",
};

export const createSlug = (n: string) => {
  if (!n) return "";
  return foldSpecialLatin(String(n))
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s-]/g, "") // remove anything that's not a letter, number, space, or hyphen
    .trim()
    .replace(/[\s-]+/g, "-"); // replace spaces and consecutive hyphens with a single hyphen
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

const COUNTRY_ALIAS_MAP: Record<string, string> = {
  "UNITED STATES OF AMERICA": "USA",
  "UNITED STATES": "USA",
  "U.S.A.": "USA",
  "U.S.": "USA",
  US: "USA",
  USA: "USA",
  "UNITED KINGDOM": "UK",
  "GREAT BRITAIN": "UK",
  ENGLAND: "UK",
  UK: "UK",
  "U.K.": "UK",
  SCOTLAND: "UK",
  WALES: "UK",
  "NORTHERN IRELAND": "UK",
  "UNITED ARAB EMIRATES": "UAE",
  UAE: "UAE",
  "SOUTH KOREA": "KOREA",
  "REPUBLIC OF KOREA": "KOREA",
  "RUSSIAN FEDERATION": "RUSSIA",
  "THE NETHERLANDS": "NETHERLANDS",
  HOLLAND: "NETHERLANDS",
  "CZECH REPUBLIC": "CZECHIA",
  "UNITED MEXICAN STATES": "MEXICO",
  MACAO: "MACAU",
  "MACAU SAR": "MACAU",
  "HONG KONG SAR": "HONG KONG",
  "COTE D'IVOIRE": "IVORY COAST",
  "COTE DIVOIRE": "IVORY COAST",
  TURKIYE: "TURKEY",
  ISRAEL: "ISRAEL",
  TAIWAN: "TAIWAN",
  SWITZERLAND: "SWITZERLAND",
};

export const COUNTRY_FLAG_MAP: Record<string, string> = {
  // North America & Caribbean
  USA: "🇺🇸",
  CANADA: "🇨🇦",
  MEXICO: "🇲🇽",
  "PUERTO RICO": "🇵🇷",
  JAMAICA: "🇯🇲",
  "EL SALVADOR": "🇸🇻",
  GUATEMALA: "🇬🇹",
  HONDURAS: "🇭🇳",
  "COSTA RICA": "🇨🇷",
  PANAMA: "🇵🇦",
  NICARAGUA: "🇳🇮",
  BELIZE: "🇧🇿",
  CUBA: "🇨🇺",
  "DOMINICAN REPUBLIC": "🇩🇴",
  HAITI: "🇭🇹",
  BAHAMAS: "🇧🇸",
  BARBADOS: "🇧🇧",
  "TRINIDAD AND TOBAGO": "🇹🇹",
  "ANTIGUA AND BARBUDA": "🇦🇬",
  DOMINICA: "🇩🇲",
  GRENADA: "🇬🇩",
  "SAINT KITTS AND NEVIS": "🇰🇳",
  "SAINT LUCIA": "🇱🇨",
  "SAINT VINCENT AND THE GRENADINES": "🇻🇨",
  // South America
  BRAZIL: "🇧🇷",
  ARGENTINA: "🇦🇷",
  CHILE: "🇨🇱",
  COLOMBIA: "🇨🇴",
  PERU: "🇵🇪",
  VENEZUELA: "🇻🇪",
  BOLIVIA: "🇧🇴",
  ECUADOR: "🇪🇨",
  PARAGUAY: "🇵🇾",
  URUGUAY: "🇺🇾",
  GUYANA: "🇬🇾",
  SURINAME: "🇸🇷",
  // Europe
  UK: "🇬🇧",
  FRANCE: "🇫🇷",
  GERMANY: "🇩🇪",
  SPAIN: "🇪🇸",
  ITALY: "🇮🇹",
  PORTUGAL: "🇵🇹",
  NETHERLANDS: "🇳🇱",
  BELGIUM: "🇧🇪",
  LUXEMBOURG: "🇱🇺",
  SWITZERLAND: "🇨🇭",
  AUSTRIA: "🇦🇹",
  IRELAND: "🇮🇪",
  ICELAND: "🇮🇸",
  DENMARK: "🇩🇰",
  NORWAY: "🇳🇴",
  SWEDEN: "🇸🇪",
  FINLAND: "🇫🇮",
  ESTONIA: "🇪🇪",
  LATVIA: "🇱🇻",
  LITHUANIA: "🇱🇹",
  POLAND: "🇵🇱",
  CZECHIA: "🇨🇿",
  SLOVAKIA: "🇸🇰",
  HUNGARY: "🇭🇺",
  SLOVENIA: "🇸🇮",
  CROATIA: "🇭🇷",
  "BOSNIA AND HERZEGOVINA": "🇧🇦",
  SERBIA: "🇷🇸",
  MONTENEGRO: "🇲🇪",
  KOSOVO: "🇽🇰",
  ALBANIA: "🇦🇱",
  "NORTH MACEDONIA": "🇲🇰",
  GREECE: "🇬🇷",
  BULGARIA: "🇧🇬",
  ROMANIA: "🇷🇴",
  MOLDOVA: "🇲🇩",
  UKRAINE: "🇺🇦",
  BELARUS: "🇧🇾",
  RUSSIA: "🇷🇺",
  TURKEY: "🇹🇷",
  CYPRUS: "🇨🇾",
  MALTA: "🇲🇹",
  MONACO: "🇲🇨",
  ANDORRA: "🇦🇩",
  LIECHTENSTEIN: "🇱🇮",
  "SAN MARINO": "🇸🇲",
  GEORGIA: "🇬🇪",
  ARMENIA: "🇦🇲",
  AZERBAIJAN: "🇦🇿",
  // Africa
  TUNISIA: "🇹🇳",
  MOROCCO: "🇲🇦",
  ALGERIA: "🇩🇿",
  EGYPT: "🇪🇬",
  LIBYA: "🇱🇾",
  "SOUTH AFRICA": "🇿🇦",
  NIGERIA: "🇳🇬",
  KENYA: "🇰🇪",
  GHANA: "🇬🇭",
  SENEGAL: "🇸🇳",
  ETHIOPIA: "🇪🇹",
  TANZANIA: "🇹🇿",
  UGANDA: "🇺🇬",
  RWANDA: "🇷🇼",
  CAMEROON: "🇨🇲",
  "IVORY COAST": "🇨🇮",
  "SAO TOME AND PRINCIPE": "🇸🇹",
  "CABO VERDE": "🇨🇻",
  ANGOLA: "🇦🇴",
  MOZAMBIQUE: "🇲🇿",
  NAMIBIA: "🇳🇦",
  ZIMBABWE: "🇿🇼",
  ZAMBIA: "🇿🇲",
  BOTSWANA: "🇧🇼",
  MADAGASCAR: "🇲🇬",
  MAURITIUS: "🇲🇺",
  SUDAN: "🇸🇩",
  CONGO: "🇨🇬",
  // Asia & Middle East
  JAPAN: "🇯🇵",
  KOREA: "🇰🇷",
  CHINA: "🇨🇳",
  "HONG KONG": "🇭🇰",
  MACAU: "🇲🇴",
  TAIWAN: "🇹🇼",
  SINGAPORE: "🇸🇬",
  THAILAND: "🇹🇭",
  VIETNAM: "🇻🇳",
  MALAYSIA: "🇲🇾",
  INDONESIA: "🇮🇩",
  PHILIPPINES: "🇵🇭",
  INDIA: "🇮🇳",
  PAKISTAN: "🇵🇰",
  BANGLADESH: "🇧🇩",
  NEPAL: "🇳🇵",
  "SRI LANKA": "🇱🇰",
  CAMBODIA: "🇰🇭",
  LAOS: "🇱🇦",
  MYANMAR: "🇲🇲",
  MONGOLIA: "🇲🇳",
  KAZAKHSTAN: "🇰🇿",
  UZBEKISTAN: "🇺🇿",
  KYRGYZSTAN: "🇰🇬",
  ISRAEL: "🇮🇱",
  PALESTINE: "🇵🇸",
  LEBANON: "🇱🇧",
  JORDAN: "🇯🇴",
  IRAN: "🇮🇷",
  IRAQ: "🇮🇶",
  "SAUDI ARABIA": "🇸🇦",
  UAE: "🇦🇪",
  QATAR: "🇶🇦",
  KUWAIT: "🇰🇼",
  BAHRAIN: "🇧🇭",
  OMAN: "🇴🇲",
  SYRIA: "🇸🇾",
  YEMEN: "🇾🇪",
  AFGHANISTAN: "🇦🇫",
  // Oceania
  AUSTRALIA: "🇦🇺",
  "NEW ZEALAND": "🇳🇿",
  FIJI: "🇫🇯",
  SAMOA: "🇼🇸",
  TONGA: "🇹🇴",
  "PAPUA NEW GUINEA": "🇵🇬",
};

const FLAG_TO_COUNTRY_KEY: Record<string, string> = Object.entries(
  COUNTRY_FLAG_MAP,
).reduce<Record<string, string>>((acc, [k, fl]) => {
  if (!acc[fl]) acc[fl] = k;
  return acc;
}, {});

const COUNTRY_DISPLAY_OVERRIDES: Record<string, string> = {
  USA: "USA",
  UK: "UK",
  UAE: "UAE",
  KOREA: "South Korea",
  "SAO TOME AND PRINCIPE": "São Tomé and Príncipe",
};

const LOWERCASE_COUNTRY_WORDS = new Set(["and", "of", "the", "da", "de", "do"]);

export const normalizeCountryKey = (name?: string | null): string => {
  if (!name) return "";
  let n = foldSpecialLatin(String(name))
    .toUpperCase()
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  // Remove emojis and country flags, especially those preceded by a comma
  n = n.replace(/,\s*\p{Extended_Pictographic}+/gu, "");
  n = n.replace(/\p{Extended_Pictographic}+/gu, "");
  n = n.replace(/,\s*[\uD83C][\uDDE6-\uDDFF][\uD83C][\uDDE6-\uDDFF]/g, "");
  n = n.replace(/[\uD83C][\uDDE6-\uDDFF][\uD83C][\uDDE6-\uDDFF]/g, "");
  n = n.replace(/\s+/g, " ").trim().replace(/,$/, "").trim();

  if (
    !n ||
    n === "UNKNOWN" ||
    n === "UNDEFINED" ||
    n === "NULL" ||
    n === "UNAFFILIATED" ||
    n === "N/A" ||
    n === "NONE"
  ) {
    return "";
  }
  return COUNTRY_ALIAS_MAP[n] || n;
};

const normalizeCountryName = normalizeCountryKey;

export const formatCountryDisplayName = (canonicalKey: string): string => {
  const key = normalizeCountryKey(canonicalKey);
  if (!key) return "";
  if (COUNTRY_DISPLAY_OVERRIDES[key]) return COUNTRY_DISPLAY_OVERRIDES[key];
  return key
    .split(" ")
    .filter(Boolean)
    .map((word, idx) => {
      const lower = word.toLowerCase();
      if (idx > 0 && LOWERCASE_COUNTRY_WORDS.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
};

export interface ResolvedCountryEntity {
  key: string;
  name: string;
  flag: string;
}

/**
 * Splits a single or multi-country string (e.g. "Tunisia, France", "Hong Kong, USA",
 * "São Tomé and Príncipe, Portugal") into deduplicated single-country records with
 * canonical keys, clean display names, and per-country emoji flags.
 */
export const resolveCountryEntities = (
  rawCountry?: string | null,
  rawFlag?: string | null,
): ResolvedCountryEntity[] => {
  const flagPairRegex = /[\uD83C][\uDDE6-\uDDFF]{2}/g;
  const explicitFlags = (String(rawFlag || "").match(flagPairRegex) || []).filter(
    (f) => f !== "🏳️",
  );
  const inlineFlags = (String(rawCountry || "").match(flagPairRegex) || []).filter(
    (f) => f !== "🏳️",
  );
  const flagTokens = explicitFlags.length > 0 ? explicitFlags : inlineFlags;

  const rawTokens = String(rawCountry || "")
    .split(/[,/&|;]+/)
    .map((part) => normalizeCountryKey(part))
    .filter(Boolean);

  const out: ResolvedCountryEntity[] = [];
  const seen = new Set<string>();

  if (rawTokens.length > 0) {
    rawTokens.forEach((key, idx) => {
      if (seen.has(key)) return;
      seen.add(key);

      // Prefer canonical ISO flag map so hometown/misaligned flags never corrupt country flags
      const canonicalFlag = COUNTRY_FLAG_MAP[key];
      const positionalFlag =
        rawTokens.length === flagTokens.length
          ? flagTokens[idx]
          : rawTokens.length === 1 && flagTokens.length === 1
            ? flagTokens[0]
            : "";

      out.push({
        key,
        name: formatCountryDisplayName(key),
        flag: canonicalFlag || positionalFlag || "",
      });
    });
    return out;
  }

  // Fallback when only country flag emoji(s) were supplied without text
  for (const fl of flagTokens) {
    const key = FLAG_TO_COUNTRY_KEY[fl];
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      name: formatCountryDisplayName(key),
      flag: fl,
    });
  }

  return out;
};

/**
 * Resolves all countries represented by a player or setter using their represented
 * country fields (`countryName` / `country` and `region` / `flag`) — never `townFlag` or `gymFlag`.
 */
export const resolvePlayerCountries = (
  entity:
    | {
        countryName?: string | null;
        country?: string | null;
        region?: string | null;
        flag?: string | null;
      }
    | null
    | undefined,
): ResolvedCountryEntity[] => {
  if (!entity) return [];
  const rawCountry = String(entity.countryName || entity.country || "").trim();
  const rawFlag = String(entity.region || entity.flag || "").trim();
  return resolveCountryEntities(rawCountry, rawFlag);
};

export const fixCountryEntity = (name: string, flag: string) => {
  const n = String(name || "").trim();
  const f = String(flag || "").trim();
  const flagRegex = /[\uD83C][\uDDE6-\uDDFF][\uD83C][\uDDE6-\uDDFF]/;

  if (flagRegex.test(n))
    return { name: CONFIG.FALLBACKS.UNKNOWN_LOCATION, flag: n };
  if (flagRegex.test(f))
    return { name: n || CONFIG.FALLBACKS.UNKNOWN_LOCATION, flag: f };

  const normalized = normalizeCountryName(n);
  const finalName = normalized || CONFIG.FALLBACKS.UNKNOWN_LOCATION;
  const finalFlag =
    COUNTRY_FLAG_MAP[finalName] ||
    (f && f !== "🏳️" ? f : CONFIG.FALLBACKS.UNKNOWN_FLAG);
  return { name: finalName, flag: finalFlag };
};

export const getSetterLevel = (impact: number, sets: number): string | null => {
  if (impact >= 1000 && sets >= 100) return "3";
  if (impact >= 100 && sets >= 10) return "2";
  if (impact >= 10 && sets >= 3) return "1";
  return null;
};

export const formatLocation = (locObj: { city?: string; country?: string; state?: string; stateProv?: string; region?: string; nation?: string; location?: string } | string) => {
  if (!locObj) return CONFIG.FALLBACKS.UNKNOWN_LOCATION;

  let city: string;
  let state = "";
  let country = "";

  if (typeof locObj === "string") {
    const parts = locObj.split(",").map((p) => p.trim());
    if (parts.length >= 3) {
      city = parts[0];
      state = parts[1];
      country = parts[parts.length - 1];
    } else if (parts.length === 2) {
      city = parts[0];
      country = parts[1];
    } else {
      city = parts[0];
    }
  } else {
    city = locObj.city || locObj.location || "";
    state = locObj.state || locObj.stateProv || locObj.region || "";
    country = locObj.country || locObj.nation || "";
  }

  const clean = (s: string) => {
    return String(s || "")
      .toUpperCase()
      .trim()
      .replace(/,\s*\p{Extended_Pictographic}+/gu, "")
      .replace(/\p{Extended_Pictographic}+/gu, "")
      .replace(/,\s*[\uD83C][\uDDE6-\uDDFF][\uD83C][\uDDE6-\uDDFF]/g, "")
      .replace(/[\uD83C][\uDDE6-\uDDFF][\uD83C][\uDDE6-\uDDFF]/g, "")
      .trim()
      .replace(/,$/, "")
      .trim();
  };

  const c = clean(city);
  const s = clean(state);
  const normalizedCountry = normalizeCountryName(country).toUpperCase().trim();

  if (!c && !normalizedCountry) return CONFIG.FALLBACKS.UNKNOWN_LOCATION;

  // De-dupe if city is same as country or state
  const parts = [c];
  if (s && s !== c && s !== normalizedCountry && !c.includes(s)) parts.push(s);
  if (
    normalizedCountry &&
    normalizedCountry !== c &&
    !c.endsWith(normalizedCountry)
  )
    parts.push(normalizedCountry);

  return parts.filter(Boolean).join(", ");
};

export const cleanNumeric = (v: string | number | null | undefined) => {
  if (typeof v === "number") return isNaN(v) ? null : v;
  if (v === undefined || v === null || v === "") return null;
  const str = String(v);
  if (str.includes("✅")) return 1;
  if (str.includes("#")) return null;

  const timeVal = str.replace(/[^\d:.-]/g, "").trim();
  if (timeVal.includes(":")) {
    const parts = timeVal.split(":");
    let totalSeconds = 0;
    if (parts.length === 2) {
      totalSeconds = parseInt(parts[0] || "0", 10) * 60 + parseFloat(parts[1] || "0");
    } else if (parts.length === 3) {
      totalSeconds = parseInt(parts[0] || "0", 10) * 3600 + parseInt(parts[1] || "0", 10) * 60 + parseFloat(parts[2] || "0");
    }
    if (!isNaN(totalSeconds)) return totalSeconds;
  }

  const clean = str
    .replace(/,/g, "")
    .replace(/[^\d.-]/g, "")
    .trim();
  if (!clean) return null;
  const num = parseFloat(clean);
  return isNaN(num) ? null : num;
};

const parseLine = (line: string = "") => {
  const result: string[] = [];
  let inQuotes = false;
  let start = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') {
      inQuotes = !inQuotes;
    } else if (line[i] === "," && !inQuotes) {
      let val = line.substring(start, i).trim();
      if (
        val.length > 1 &&
        val.charCodeAt(0) === 34 &&
        val.charCodeAt(val.length - 1) === 34
      ) {
        val = val.substring(1, val.length - 1).trim();
      }
      result.push(val);
      start = i + 1;
    }
  }
  let val = line.substring(start).trim();
  if (
    val.length > 1 &&
    val.charCodeAt(0) === 34 &&
    val.charCodeAt(val.length - 1) === 34
  ) {
    val = val.substring(1, val.length - 1).trim();
  }
  result.push(val);
  return result;
};

export const csvToObjects = (
  csv: string,
  mapping: Record<string, string[]>,
  headerRowIndex: number = 0,
) => {
  if (!csv) return [];
  const rawCsv = csv.replace(/^\uFEFF/, "");
  const lines: string[] = [];
  let currentLine = "";
  let inQuotes = false;
  
  for (let i = 0; i < rawCsv.length; i++) {
    const char = rawCsv[i];
    if (char === '"') inQuotes = !inQuotes;
    
    if (char === '\n' && !inQuotes) {
      lines.push(currentLine.trimEnd());
      currentLine = "";
    } else {
      currentLine += char;
    }
  }
  if (currentLine) lines.push(currentLine.trimEnd());
  
  const validLines = lines.filter((l) => l.trim());
  if (validLines.length <= headerRowIndex) return [];
  
  const headers = parseLine(validLines[headerRowIndex]);
  const normalizedHeaders = headers.map((h) => h.toLowerCase().trim());
  const colMap: Record<string, number> = {};

  Object.entries(mapping).forEach(([field, searchTerms]: [string, string[]]) => {
    let matchedIdx = -1;
    // Pass 1: Exact header match (in priority order of searchTerms)
    for (const term of searchTerms) {
      const tLow = term.toLowerCase().trim();
      const exactIdx = normalizedHeaders.findIndex((h) => h === tLow);
      if (exactIdx !== -1) {
        matchedIdx = exactIdx;
        break;
      }
    }
    // Pass 2: Substring match (skipping single-character ASCII tokens like "#" to avoid false collisions)
    if (matchedIdx === -1) {
      for (const term of searchTerms) {
        const tLow = term.toLowerCase().trim();
        if (tLow.length === 0 || (tLow.length === 1 && tLow.charCodeAt(0) <= 127)) continue;
        const subIdx = normalizedHeaders.findIndex((h) => h.includes(tLow));
        if (subIdx !== -1) {
          matchedIdx = subIdx;
          break;
        }
      }
    }
    colMap[field] = matchedIdx;
  });

  return validLines.slice(headerRowIndex + 1).map((line) => {
    const vals = parseLine(line);
    const obj: Record<string, string | string[] | undefined> = {};
    Object.keys(mapping).forEach((field) => {
      const idx = colMap[field];
      obj[field] = idx !== -1 ? vals[idx] : undefined;
    });
    obj.__raw = vals;
    obj.__headers = normalizedHeaders;
    return obj as unknown as Record<string, string | undefined> & {
      __raw: string[];
      __headers: string[];
    };
  });
};

export const formatFlagsWithSpace = (f: string) => {
  if (!f) return "";
  const flagRegex = /[\uD83C][\uDDE6-\uDDFF][\uD83C][\uDDE6-\uDDFF]/g;
  const matches = String(f).match(flagRegex);
  if (matches && matches.length > 1) {
    return matches.join(" ");
  }
  return f;
};

export interface FlaggedObject {
  flag?: string | null;
  region?: string | null;
  country?: string | null;
  countryName?: string | null;
  townFlag?: string | null;
  gymFlag?: string | null;
  [key: string]: unknown;
}

export const getCombinedFlags = (...objects: (string | FlaggedObject | null | undefined)[]): string => {
  const flags = new Set<string>();
  const flagRegex = /[\uD83C][\uDDE6-\uDDFF][\uD83C][\uDDE6-\uDDFF]/g;

  // Process explicit strings or explicit flag/region fields first
  for (const obj of objects) {
    if (!obj) continue;
    
    if (typeof obj === "string") {
      const matches = obj.match(flagRegex);
      if (matches) matches.forEach((m) => flags.add(m));
      continue;
    }

    const explicitFlagField = obj.flag || obj.region;
    if (explicitFlagField) {
      const matches = String(explicitFlagField).match(flagRegex);
      if (matches && matches.length > 0) {
        matches.forEach((m) => flags.add(m));
      }
    }
  }

  // If we found any explicit flags, return them immediately.
  if (flags.size > 0) {
    return Array.from(flags).join(" ");
  }

  // Fallback: only if NO explicit flags were found across all objects
  for (const obj of objects) {
    if (!obj || typeof obj === "string") continue;

    const possibleFlagFields = [
      obj.country,
      obj.countryName,
      obj.townFlag,
      obj.gymFlag,
    ];

    for (const val of possibleFlagFields) {
      if (!val) continue;

      let resolvedFlag = String(val);
      if (!flagRegex.test(resolvedFlag) && resolvedFlag.trim() !== "") {
        resolvedFlag = fixCountryEntity(resolvedFlag, "").flag;
      }

      const matches = resolvedFlag.match(flagRegex);
      if (matches) {
        matches.forEach((m) => flags.add(m));
      }
    }
  }

  return Array.from(flags).join(" ");
};

export const toTitleCase = (str: string): string => {
  if (!str) return "";
  return str.split(" ").map(word => 
    word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
  ).join(" ");
};

export const getContinentData = (country: string) => {
  const continents: Record<string, string[]> = {
    eu: [
      "ALBANIA",
      "ANDORRA",
      "ARMENIA",
      "AUSTRIA",
      "AZERBAIJAN",
      "BELARUS",
      "BELGIUM",
      "BOSNIA AND HERZEGOVINA",
      "BULGARIA",
      "CROATIA",
      "CYPRIA",
      "CZECHIA",
      "CZECH REPUBLIC",
      "DENMARK",
      "ESTONIA",
      "FINLAND",
      "FRANCE",
      "GEORGIA",
      "GERMANY",
      "GREECE",
      "HUNGARY",
      "ICELAND",
      "IRELAND",
      "ITALY",
      "KAZAKHSTAN",
      "KOSOVO",
      "LATVIA",
      "LIECHTENSTEIN",
      "LITHUANIA",
      "LUXEMBOURG",
      "MALTA",
      "MOLDOVA",
      "MONACO",
      "MONTENEGRO",
      "NETHERLANDS",
      "NORTH MACEDONIA",
      "NORWAY",
      "POLAND",
      "PORTUGAL",
      "ROMANIA",
      "RUSSIA",
      "SAN MARINO",
      "SERBIA",
      "SLOVAKIA",
      "SLOVENIA",
      "SPAIN",
      "SWEDEN",
      "SWITZERLAND",
      "TURKEY",
      "UKRAINE",
      "UK",
      "UNITED KINGDOM",
    ],
    na: [
      "ANTIGUA AND BARBUDA",
      "BAHAMAS",
      "BARBADOS",
      "BELIZE",
      "CANADA",
      "COSTA RICA",
      "CUBA",
      "DOMINICA",
      "DOMINICAN REPUBLIC",
      "EL SALVADOR",
      "GRENADA",
      "GUATEMALA",
      "HAITI",
      "HONDURAS",
      "JAMAICA",
      "MEXICO",
      "NICARAGUA",
      "PANAMA",
      "SAINT KITTS AND NEVIS",
      "SAINT LUCIA",
      "SAINT VINCENT AND THE GRENADINES",
      "TRINIDAD AND TOBAGO",
      "USA",
      "UNITED STATES",
      "PUERTO RICO",
    ],
    sa: [
      "ARGENTINA",
      "BOLIVIA",
      "BRAZIL",
      "CHILE",
      "COLOMBIA",
      "ECUADOR",
      "GUYANA",
      "PARAGUAY",
      "PERU",
      "SURINAME",
      "URUGUAY",
      "VENEZUELA",
    ],
    as: [
      "AFGHANISTAN",
      "BAHRAIN",
      "BANGLADESH",
      "BHUTAN",
      "BRUNEI",
      "CAMBODIA",
      "CHINA",
      "INDIA",
      "INDONESIA",
      "IRAN",
      "IRAQ",
      "ISRAEL",
      "JAPAN",
      "JORDAN",
      "KOREA",
      "SOUTH KOREA",
      "KUWAIT",
      "KYRGYZSTAN",
      "LAOS",
      "LEBANON",
      "MALAYSIA",
      "MALDIVES",
      "MONGOLIA",
      "MYANMAR",
      "NEPAL",
      "OMAN",
      "PAKISTAN",
      "PALESTINE",
      "PHILIPPINES",
      "QATAR",
      "SAUDI ARABIA",
      "SINGAPORE",
      "SRI LANKA",
      "SYRIA",
      "TAIWAN",
      "TAJIKISTAN",
      "THAILAND",
      "TIMOR-LESTE",
      "TURKMENISTAN",
      "UNITED ARAB EMIRATES",
      "UZBEKISTAN",
      "VIETNAM",
      "YEMEN",
    ],
    af: [
      "ALGERIA",
      "ANGOLA",
      "BENIN",
      "BOTSWANA",
      "BURKINA FASO",
      "BURUNDI",
      "CABO VERDE",
      "CAMEROON",
      "CENTRAL AFRICAN REPUBLIC",
      "CHAD",
      "COMOROS",
      "CONGO",
      "DJIBOUTI",
      "EGYPT",
      "EQUATORIAL GUINEA",
      "ERITREA",
      "ESWATINI",
      "ETHIOPIA",
      "GABON",
      "GAMBIA",
      "GHANA",
      "IVORY COAST",
      "KENYA",
      "LESOTHO",
      "LIBERIA",
      "LIBYA",
      "MADAGASRAR",
      "MALAWI",
      "MALI",
      "MAURITANIA",
      "MAURITIUS",
      "MOROCCO",
      "MOZAMBIQUE",
      "NAMIBIA",
      "NIGER",
      "NIGERIA",
      "RWANDA",
      "SAO TOME AND PRINCIPE",
      "SENEGAL",
      "SEYCHELLES",
      "SIERRA LEONE",
      "SOMALIA",
      "SOUTH AFRICA",
      "SOUTH SUDAN",
      "SUDAN",
      "TANZANIA",
      "TOGO",
      "TUNISIA",
      "UGANDA",
      "ZAMBIA",
      "ZIMBABWE",
    ],
    oc: [
      "AUSTRALIA",
      "FIJI",
      "KIRIBATI",
      "MARSHALL ISLANDS",
      "MICRONESIA",
      "NAURU",
      "NEW ZEALAND",
      "PALAU",
      "PAPUA NEW GUINEA",
      "SAMOA",
      "SOLOMON ISLANDS",
      "TONGA",
      "TUVALU",
      "VANUATU",
    ],
  };
  const c = normalizeCountryName(country);
  const regionMap: Record<string, { name: string; flag: string }> = {
    eu: { name: "EUROPE", flag: "🌍" },
    na: { name: "NORTH AMERICA", flag: "🌎" },
    sa: { name: "SOUTH AMERICA", flag: "🌎" },
    as: { name: "ASIA", flag: "🌏" },
    oc: { name: "AUSTRALIA / OCEANIA", flag: "🌏" },
    af: { name: "AFRICA", flag: "🌍" },
  };
  for (const [regionCode, countriesArr] of Object.entries(continents)) {
    if ((countriesArr as string[]).includes(c)) return regionMap[regionCode];
  }
  return { name: "OTHER", flag: "🌐" };
};

export const isPlaceholderPlayer = (name: string) => {
  if (!name) return false;
  const n = String(name).toUpperCase();
  return (
    n.includes("INTERIM") ||
    n.includes("TOP TIME") ||
    n.includes("PLACEHOLDER") ||
    n.includes("UNKNOWN") ||
    n.includes("UNCLAIMED")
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
  } else if (import.meta.env.DEV) {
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

export const robustSort = (a: Record<string, unknown>, b: Record<string, unknown>, key: string, dir: number) => {
  const aVal = a[key];
  const bVal = b[key];

  if (typeof aVal === "number" && typeof bVal === "number") {
    return (aVal - bVal) * dir;
  }

  if (
    aVal !== null &&
    aVal !== undefined &&
    bVal !== null &&
    bVal !== undefined
  ) {
    const aFloat = Number(aVal);
    const bFloat = Number(bVal);
    if (!isNaN(aFloat) && !isNaN(bFloat)) {
      return (aFloat - bFloat) * dir;
    }
  }

  const aStr = String(aVal || "").toLowerCase();
  const bStr = String(bVal || "").toLowerCase();
  return (aStr === bStr ? 0 : aStr < bStr ? -1 : 1) * dir; // Much faster than localeCompare
};

export const INAUGURAL_SEASON_YEAR = 2026;

export const resolveActiveSeasonYear = (
  now: Date | number = Date.now(),
): number => {
  const dt = typeof now === "number" ? new Date(now) : now;
  if (!(dt instanceof Date) || isNaN(dt.getTime())) return INAUGURAL_SEASON_YEAR;
  try {
    const yearStr = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Denver",
      year: "numeric",
    }).format(dt);
    const parsed = parseInt(yearStr, 10);
    if (Number.isFinite(parsed) && parsed >= INAUGURAL_SEASON_YEAR) {
      return parsed;
    }
  } catch {
    // Fallback to UTC year if Intl timeZone is unavailable
  }
  return Math.max(INAUGURAL_SEASON_YEAR, dt.getUTCFullYear());
};

export const ACTIVE_SEASON_YEAR = resolveActiveSeasonYear();
export const ACTIVE_SEASON_LABEL = String(ACTIVE_SEASON_YEAR);

export const normalizeDivisionParam = (
  raw: string | null | undefined,
  activeYear: number = ACTIVE_SEASON_YEAR,
): "all-time" | "2026" => {
  const cleaned = String(raw || "").trim().toLowerCase();
  if (!cleaned || cleaned === "all-time" || cleaned === "alltime") {
    return "all-time";
  }
  if (
    cleaned === "2026" ||
    cleaned === "season" ||
    cleaned === String(activeYear)
  ) {
    return "2026";
  }
  return "all-time";
};

export const formatDivisionLabel = (
  mode: string | boolean | null | undefined,
  activeYear: number = ACTIVE_SEASON_YEAR,
): string => {
  if (mode === true || mode === "all-time" || !mode) return "ALL-TIME";
  if (mode === "2026" || mode === "season" || mode === String(activeYear)) {
    return String(activeYear);
  }
  return "ALL-TIME";
};

export const QUALIFICATION_CHALLENGES_REQUIRED = 10;
export const RATING_SCORECARD_SLOTS = 10;
export const UNRANKED_DIVIDER_LABEL = "SEND 10+ CHALLENGES TO GET RANKED";

export const TEAM_SQUAD_SCORING_LIMIT = 5;
export const TEAM_QUALIFICATION_PLAYERS_REQUIRED = 3;
export const UNRANKED_TEAM_DIVIDER_LABEL =
  "FIELD 3+ ACTIVE PLAYERS TO GET RANKED";

export const isQualifiedTeam = (
  t:
    | {
        playersCount?: number;
        players?: unknown[];
        name?: string;
        isDivider?: boolean;
      }
    | null
    | undefined,
): boolean => {
  if (!t || t.isDivider) return false;
  const count =
    typeof t.playersCount === "number"
      ? t.playersCount
      : Array.isArray(t.players)
        ? t.players.length
        : 0;
  return count >= TEAM_QUALIFICATION_PLAYERS_REQUIRED;
};

export const computePlayerRatingFromScores = (scores: number[]): number => {
  const top10 = [...scores]
    .filter((v) => Number.isFinite(v) && v > 0)
    .sort((a, b) => b - a)
    .slice(0, RATING_SCORECARD_SLOTS);
  return top10.length > 0
    ? top10.reduce((sum, v) => sum + v, 0) / top10.length
    : 0;
};

export const sanitizeFeltLvl = (raw: unknown): number | null => {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "boolean") return null;
  const num = typeof raw === "number" ? raw : Number(String(raw).trim());
  if (!Number.isFinite(num)) return null;
  const rounded = Math.round(num);
  if (rounded < 1 || rounded > 100) return null;
  return rounded;
};

export const MIN_CONSENSUS_VOTES_REQUIRED = 2;

export const computeConsensusChallengeLvl = (
  assignedLvl: number,
  votes: Array<number | null | undefined>,
): { consensusLvl: number | null; gradeVotesCount: number } => {
  const validVotes = votes
    .map((v) => sanitizeFeltLvl(v))
    .filter((v): v is number => v !== null);
  const gradeVotesCount = validVotes.length;
  const base = Math.round(Number(assignedLvl) || 0);
  if (
    gradeVotesCount < MIN_CONSENSUS_VOTES_REQUIRED ||
    base < 1 ||
    base > 100
  ) {
    return { consensusLvl: null, gradeVotesCount };
  }
  const minClamp = Math.max(1, base - 15);
  const maxClamp = Math.min(100, base + 15);
  const clampedSum = validVotes.reduce(
    (sum, v) => sum + Math.max(minClamp, Math.min(maxClamp, v)),
    0,
  );
  const consensusLvl = Math.max(
    1,
    Math.min(100, Math.round((2 * base + clampedSum) / (2 + gradeVotesCount))),
  );
  return { consensusLvl, gradeVotesCount };
};

export const isQualifiedAthlete = (p: { sends?: number, challenges?: number, gender?: string, name?: string }, _mode?: string | boolean) => {
  if (!p || isPlaceholderPlayer(p.name || "")) return false;
  const challenges = p.challenges || 0;
  return challenges >= QUALIFICATION_CHALLENGES_REQUIRED;
};

export const getNormalizedNameList = (listStr: string) => {
  if (!listStr) return [];
  return listStr
    .split(/[,&/]| and /i)
    .map((n) => normalizeName(n))
    .filter(Boolean);
};

export interface RegionMatchable {
  flag?: string;
  country?: string;
  countryName?: string;
  location?: string;
  region?: string;
  state?: string;
  stateProv?: string;
  city?: string;
  teamLocation?: string;
  homeGym?: string;
  teams?: Array<{ location?: string }>;
}

const stripRegionEmoji = (val: string) =>
  String(val || "")
    .toUpperCase()
    .replace(/[\uD83C][\uDDE6-\uDDFF]|\p{Extended_Pictographic}/gu, "")
    .trim();

const normalizeLocationTokens = (raw: string): string[] => {
  const tokens = stripRegionEmoji(raw)
    .split(",")
    .map((s) => normalizeForSearch(s).toUpperCase().trim())
    .filter(Boolean);
  if (tokens.length > 0) {
    const last = tokens[tokens.length - 1];
    const normCountry = normalizeForSearch(normalizeCountryName(last))
      .toUpperCase()
      .trim();
    if (normCountry) tokens[tokens.length - 1] = normCountry;
  }
  return tokens;
};

export const matchesRegionTarget = (
  region: { name: string; flag?: string; type?: string; city?: string; country?: string },
  obj: RegionMatchable,
): boolean => {
  const targetTokens = normalizeLocationTokens(region.name);
  const potentialCountry = targetTokens[targetTokens.length - 1] || "";
  const computedFlagInfo = fixCountryEntity(potentialCountry, region.flag || "");
  const finalFlag =
    computedFlagInfo.flag && computedFlagInfo.flag !== "🏳️"
      ? computedFlagInfo.flag
      : getCombinedFlags(region.name);

  // Only allow country/flag-only matching for country-level targets; city/state targets must match tokens.
  const isCountryOnlyTarget =
    region.type === "country" ||
    targetTokens.length === 0 ||
    (targetTokens.length === 1 && fixCountryEntity(targetTokens[0], "").flag !== "🏳️");

  if (isCountryOnlyTarget) {
    const targetCountryKey = normalizeCountryKey(
      region.country || potentialCountry || region.name,
    );
    const representedCountries = resolvePlayerCountries(obj);
    if (representedCountries.length > 0 && targetCountryKey) {
      if (representedCountries.some((c) => c.key === targetCountryKey)) {
        return true;
      }
    }

    const regionFlags = getCombinedFlags(region.flag, finalFlag).split(" ").filter(Boolean);
    if (regionFlags.length > 0 && representedCountries.length === 0) {
      const objFlags = getCombinedFlags(
        obj.flag,
        obj.region,
        obj.country,
        obj.countryName,
      )
        .split(" ")
        .filter(Boolean);

      for (const flag of regionFlags) {
        if (flag !== "🏳️" && objFlags.includes(flag)) {
          return true;
        }
      }
    }
  }

  const locStr = formatLocation(obj);
  if (!locStr || locStr === CONFIG.FALLBACKS.UNKNOWN_LOCATION) return false;

  const isTokenMatch = (objTokens: string[]): boolean => {
    if (!objTokens || objTokens.length === 0 || targetTokens.length === 0) return false;
    if (objTokens.length >= targetTokens.length) {
      return targetTokens.every((t) => objTokens.includes(t));
    }
    return objTokens[0] === targetTokens[0] && objTokens.every((t) => targetTokens.includes(t));
  };

  const objTokens = normalizeLocationTokens(locStr);
  if (isTokenMatch(objTokens)) {
    return true;
  }

  const secondaryLocations = [
    obj.location,
    obj.teamLocation,
    obj.homeGym,
  ].filter(Boolean) as string[];

  if (Array.isArray(obj.teams)) {
    obj.teams.forEach((t) => {
      if (t?.location) secondaryLocations.push(String(t.location));
    });
  }

  for (const rv of secondaryLocations) {
    const rvTokens = normalizeLocationTokens(rv);
    if (isTokenMatch(rvTokens)) {
      return true;
    }
  }

  return false;
};

export const formatYYYYMMDD = (date: Date): string => {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

export const parseSkillDifficulty = (diff: string): string => {
  if (!diff) return "-";
  const d = diff.toLowerCase();
  
  if (d.includes("green") || d.includes("🟢")) {
    if (d.includes("-") || d.includes("minus")) return "1";
    if (d.includes("+") || d.includes("plus")) return "3";
    return "2";
  }
  
  if (d.includes("blue") || d.includes("🔵")) {
    if (d.includes("-") || d.includes("minus")) return "4";
    if (d.includes("+") || d.includes("plus")) return "6";
    return "5";
  }
  
  if (d.includes("black") || d.includes("⚫")) {
    if (d.includes("-") || d.includes("minus")) return "7";
    if (d.includes("+") || d.includes("plus")) return "9";
    return "8";
  }
  
  return diff;
};

export type SkillRatingTierId = "1-19" | "20-39" | "40-59" | "60-79" | "80-100";

export interface SkillRatingTierConfig {
  id: SkillRatingTierId;
  label: string;
  tierName: string;
  min: number;
  max: number;
  dotCls: string;
  textDarkCls: string;
  textLightCls: string;
  badgeDarkCls: string;
  badgeLightCls: string;
  activePillDarkCls: string;
  activePillLightCls: string;
  pinHex: string;
}

export const UNRATED_SKILL_TIER: SkillRatingTierConfig = {
  id: "1-19",
  label: "UNRATED",
  tierName: "UNRATED",
  min: 0,
  max: 100,
  dotCls: "bg-zinc-400",
  textDarkCls: "text-white",
  textLightCls: "text-zinc-900",
  badgeDarkCls: "bg-zinc-800 text-zinc-200 border-zinc-700",
  badgeLightCls: "bg-zinc-100 text-zinc-800 border-zinc-300",
  activePillDarkCls: "bg-white text-black border-white shadow-[0_0_12px_rgba(255,255,255,0.25)]",
  activePillLightCls: "bg-zinc-900 text-white border-zinc-900 shadow-[0_2px_8px_rgba(0,0,0,0.2)]",
  pinHex: "#a1a1aa",
};

export const SKILL_RATING_TIERS: SkillRatingTierConfig[] = [
  {
    id: "1-19",
    label: "1–19",
    tierName: "ENTRY",
    min: 1,
    max: 19,
    dotCls: "bg-emerald-400",
    textDarkCls: "text-emerald-400",
    textLightCls: "text-emerald-600",
    badgeDarkCls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/35",
    badgeLightCls: "bg-emerald-500/10 text-emerald-700 border-emerald-500/30",
    activePillDarkCls: "bg-emerald-500/20 text-emerald-300 border-emerald-400/70 shadow-[0_0_12px_rgba(16,185,129,0.25)]",
    activePillLightCls: "bg-emerald-600 text-white border-emerald-600 shadow-[0_2px_8px_rgba(16,185,129,0.3)]",
    pinHex: "#10b981",
  },
  {
    id: "20-39",
    label: "20–39",
    tierName: "CORE",
    min: 20,
    max: 39,
    dotCls: "bg-sky-400",
    textDarkCls: "text-sky-400",
    textLightCls: "text-sky-600",
    badgeDarkCls: "bg-sky-500/15 text-sky-300 border-sky-500/35",
    badgeLightCls: "bg-sky-500/10 text-sky-700 border-sky-500/30",
    activePillDarkCls: "bg-sky-500/20 text-sky-300 border-sky-400/70 shadow-[0_0_12px_rgba(14,165,233,0.25)]",
    activePillLightCls: "bg-sky-600 text-white border-sky-600 shadow-[0_2px_8px_rgba(14,165,233,0.3)]",
    pinHex: "#0ea5e9",
  },
  {
    id: "40-59",
    label: "40–59",
    tierName: "SOLID",
    min: 40,
    max: 59,
    dotCls: "bg-amber-400",
    textDarkCls: "text-amber-400",
    textLightCls: "text-amber-600",
    badgeDarkCls: "bg-amber-500/15 text-amber-300 border-amber-500/35",
    badgeLightCls: "bg-amber-500/10 text-amber-700 border-amber-500/30",
    activePillDarkCls: "bg-amber-500/20 text-amber-300 border-amber-400/70 shadow-[0_0_12px_rgba(245,158,11,0.25)]",
    activePillLightCls: "bg-amber-500 text-white border-amber-500 shadow-[0_2px_8px_rgba(245,158,11,0.3)]",
    pinHex: "#f59e0b",
  },
  {
    id: "60-79",
    label: "60–79",
    tierName: "HARD",
    min: 60,
    max: 79,
    dotCls: "bg-rose-500",
    textDarkCls: "text-rose-400",
    textLightCls: "text-rose-600",
    badgeDarkCls: "bg-rose-500/15 text-rose-300 border-rose-500/35",
    badgeLightCls: "bg-rose-500/10 text-rose-700 border-rose-500/30",
    activePillDarkCls: "bg-rose-500/20 text-rose-300 border-rose-400/70 shadow-[0_0_12px_rgba(244,63,94,0.25)]",
    activePillLightCls: "bg-rose-600 text-white border-rose-600 shadow-[0_2px_8px_rgba(244,63,94,0.3)]",
    pinHex: "#f43f5e",
  },
  {
    id: "80-100",
    label: "80–100",
    tierName: "APEX",
    min: 80,
    max: 100,
    dotCls: "bg-purple-500",
    textDarkCls: "text-purple-400",
    textLightCls: "text-purple-600",
    badgeDarkCls: "bg-purple-500/15 text-purple-300 border-purple-500/35",
    badgeLightCls: "bg-purple-500/10 text-purple-700 border-purple-500/30",
    activePillDarkCls: "bg-purple-500/20 text-purple-300 border-purple-400/70 shadow-[0_0_12px_rgba(168,85,247,0.25)]",
    activePillLightCls: "bg-purple-600 text-white border-purple-600 shadow-[0_2px_8px_rgba(168,85,247,0.3)]",
    pinHex: "#a855f7",
  },
];

export const getSkillRating = (skill?: { points?: number | string; difficulty?: string | number } | null): number => {
  if (!skill) return 0;
  if (typeof skill.points === "number" && !isNaN(skill.points) && skill.points > 0) {
    return skill.points;
  }
  const p = parseFloat(String(skill.points || ""));
  if (!isNaN(p) && p > 0) return p;
  const d = parseFloat(String(skill.difficulty || ""));
  if (!isNaN(d) && d > 0) return d;
  return 0;
};

export const getSkillTierConfig = (rating: number): SkillRatingTierConfig => {
  const r = Math.round(rating);
  if (r <= 0) return UNRATED_SKILL_TIER;
  if (r <= 19) return SKILL_RATING_TIERS[0];
  if (r <= 39) return SKILL_RATING_TIERS[1];
  if (r <= 59) return SKILL_RATING_TIERS[2];
  if (r <= 79) return SKILL_RATING_TIERS[3];
  return SKILL_RATING_TIERS[4];
};

export const parseRatingRangeParam = (param: string | null | undefined): { min: number; max: number } | null => {
  if (!param || param === "all") return null;
  const clean = param.trim();
  const rangeMatch = clean.match(/^(\d{1,3})\s*[-–..]+\s*(\d{1,3})$/);
  if (rangeMatch) {
    const a = parseInt(rangeMatch[1], 10);
    const b = parseInt(rangeMatch[2], 10);
    return { min: Math.min(a, b), max: Math.max(a, b) };
  }
  return null;
};

export const parseRatingRangesList = (param: string | null | undefined): { min: number; max: number }[] => {
  if (!param || param === "all") return [];
  const parts = param.split(",").map(s => s.trim()).filter(Boolean);
  const ranges: { min: number; max: number }[] = [];
  for (const p of parts) {
    const r = parseRatingRangeParam(p);
    if (r) ranges.push(r);
  }
  return ranges;
};

const LEGACY_RATING_TIER_MAP: Record<string, SkillRatingTierId> = {
  "1-20": "1-19",
  "21-40": "20-39",
  "41-60": "40-59",
  "61-80": "60-79",
  "81-100": "80-100",
};

export const toggleRatingTierParam = (currentParam: string | null | undefined, clickedTierId: SkillRatingTierId): string => {
  const allTierIds: SkillRatingTierId[] = ["1-19", "20-39", "40-59", "60-79", "80-100"];
  const currentParts = (currentParam && currentParam !== "all" ? currentParam.split(",") : [])
    .map(s => {
      const trimmed = s.trim();
      return LEGACY_RATING_TIER_MAP[trimmed] || trimmed;
    })
    .filter((s): s is SkillRatingTierId => allTierIds.includes(s as SkillRatingTierId));

  const nextSet = new Set<SkillRatingTierId>(currentParts);
  if (nextSet.has(clickedTierId)) {
    nextSet.delete(clickedTierId);
  } else {
    nextSet.add(clickedTierId);
  }

  // If 0 selected, return "all" (unfiltered)
  if (nextSet.size === 0) {
    return "all";
  }

  return allTierIds.filter(id => nextSet.has(id)).join(",");
};

export const parseSearchQueryWithRating = (rawQuery: string): {
  textQuery: string;
  ratingRange: { min: number; max: number } | null;
} => {
  if (!rawQuery || !rawQuery.trim()) {
    return { textQuery: "", ratingRange: null };
  }
  const tokens = rawQuery.trim().split(/\s+/);
  const textTokens: string[] = [];
  let ratingRange: { min: number; max: number } | null = null;

  for (const token of tokens) {
    // Match range e.g. "1-25", "10-40", "10..40"
    const rangeMatch = token.match(/^(\d{1,3})(?:[-–]|\.\.)(\d{1,3})$/);
    if (rangeMatch) {
      const a = parseInt(rangeMatch[1], 10);
      const b = parseInt(rangeMatch[2], 10);
      if (a >= 0 && b <= 100) {
        ratingRange = { min: Math.max(1, Math.min(a, b)), max: Math.max(a, b) };
        continue;
      }
    }
    // Match <=30 or <30
    const ltMatch = token.match(/^<=?(\d{1,3})$/);
    if (ltMatch) {
      const maxVal = parseInt(ltMatch[1], 10);
      const isStrict = !token.startsWith("<=");
      ratingRange = { min: 1, max: isStrict ? Math.max(1, maxVal - 1) : maxVal };
      continue;
    }
    // Match >=70 or >70 or 70+
    const gtMatch = token.match(/^(?:>=?(\d{1,3})|(\d{1,3})\+)$/);
    if (gtMatch) {
      const minVal = parseInt(gtMatch[1] || gtMatch[2], 10);
      const isStrict = token.startsWith(">") && !token.startsWith(">=");
      ratingRange = { min: isStrict ? Math.min(100, minVal + 1) : minVal, max: 100 };
      continue;
    }
    // Match =50
    const eqMatch = token.match(/^=(\d{1,3})$/);
    if (eqMatch) {
      const val = parseInt(eqMatch[1], 10);
      ratingRange = { min: val, max: val };
      continue;
    }
    textTokens.push(token);
  }

  return {
    textQuery: textTokens.join(" "),
    ratingRange,
  };
};

// --- URL SAFETY, UNIVERSAL VIDEO EMBED RESOLVER & CROSS-APP ECOSYSTEM UTILS ---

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

export const isSafeHttpUrl = (raw?: string | null): boolean => Boolean(parseSafeHttpUrl(raw));

const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
  "youtu.be",
]);

const YOUTUBE_THUMB_HOSTS = new Set([
  "i.ytimg.com",
  "i1.ytimg.com",
  "i2.ytimg.com",
  "i3.ytimg.com",
  "i4.ytimg.com",
  "img.youtube.com",
]);

const INSTAGRAM_HOSTS = new Set(["instagram.com", "www.instagram.com", "m.instagram.com"]);
const GDRIVE_HOSTS = new Set(["drive.google.com", "docs.google.com"]);
const VIMEO_HOSTS = new Set(["vimeo.com", "www.vimeo.com", "player.vimeo.com"]);
const TIKTOK_HOSTS = new Set([
  "tiktok.com",
  "www.tiktok.com",
  "m.tiktok.com",
  "vm.tiktok.com",
  "vt.tiktok.com",
]);
const LOOM_HOSTS = new Set(["loom.com", "www.loom.com"]);
const STREAMABLE_HOSTS = new Set(["streamable.com", "www.streamable.com"]);
const SKOOL_HOSTS = new Set(["skool.com", "www.skool.com"]);
const ICLOUD_HOSTS = new Set(["icloud.com", "www.icloud.com", "share.icloud.com"]);

export const extractYouTubeId = (raw?: string | null): string | null => {
  const parsed = parseSafeHttpUrl(raw);
  if (!parsed) return null;
  const host = parsed.hostname.toLowerCase();

  if (YOUTUBE_THUMB_HOSTS.has(host)) {
    const thumbMatch = parsed.pathname.match(/^\/vi(?:_webp)?\/([a-zA-Z0-9_-]{11})(?:\/|$)/i);
    return thumbMatch?.[1] || null;
  }

  if (!YOUTUBE_HOSTS.has(host)) return null;

  if (host === "youtu.be") {
    const id = parsed.pathname.replace(/^\/+/, "").split("/")[0] || "";
    return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
  }

  const vParam = parsed.searchParams.get("v");
  if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) return vParam;

  const pathMatch = parsed.pathname.match(/^\/(?:embed|shorts|live|v)\/([a-zA-Z0-9_-]{11})(?:\/|$)/i);
  return pathMatch?.[1] || null;
};

export const extractGoogleDriveResourceKey = (raw?: string | null): string | null => {
  const parsed = parseSafeHttpUrl(raw);
  if (!parsed) return null;
  if (!GDRIVE_HOSTS.has(parsed.hostname.toLowerCase())) return null;
  for (const [key, value] of parsed.searchParams.entries()) {
    if (key.toLowerCase() === "resourcekey") {
      const cleaned = value.trim();
      if (/^[A-Za-z0-9_-]{4,128}$/.test(cleaned)) {
        return cleaned;
      }
    }
  }
  return null;
};

export const extractGoogleDriveFileId = (raw?: string | null): string | null => {
  const parsed = parseSafeHttpUrl(raw);
  if (!parsed) return null;
  const host = parsed.hostname.toLowerCase();
  if (!GDRIVE_HOSTS.has(host)) return null;

  const pathname = parsed.pathname;
  if (/\/folders\//i.test(pathname) || /^\/embeddedfolderview(?:\/|$)/i.test(pathname)) {
    return null;
  }

  const fileMatch = pathname.match(/^\/file\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]+)(?:\/|$)/i);
  if (fileMatch?.[1]) return fileMatch[1];

  if (/^\/(?:open|uc|thumbnail)(?:\/|$)/i.test(pathname)) {
    const idParam = parsed.searchParams.get("id");
    if (idParam && /^[A-Za-z0-9_-]+$/.test(idParam)) {
      return idParam;
    }
  }

  return null;
};

export const isInstagramUrl = (raw?: string | null): boolean => {
  const parsed = parseSafeHttpUrl(raw);
  if (!parsed) return false;
  return INSTAGRAM_HOSTS.has(parsed.hostname.toLowerCase());
};

export const extractInstagramShortcode = (raw?: string | null): string | null => {
  const parsed = parseSafeHttpUrl(raw);
  if (!parsed) return null;
  if (!INSTAGRAM_HOSTS.has(parsed.hostname.toLowerCase())) return null;
  // /share/p/<token> and /share/reel/<token> use opaque share tokens, not media shortcodes
  if (/^\/share\//i.test(parsed.pathname)) return null;
  const igMatch = parsed.pathname.match(
    /^\/(?:[^/]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)(?:\/|$)/i,
  );
  return igMatch?.[1] || null;
};

export const extractInstagramCarouselSlide = (raw?: string | null): number | null => {
  const parsed = parseSafeHttpUrl(raw);
  if (!parsed) return null;
  if (!INSTAGRAM_HOSTS.has(parsed.hostname.toLowerCase())) return null;
  const rawIdx = parsed.searchParams.get("img_index");
  if (!rawIdx || !/^\d+$/.test(rawIdx.trim())) return null;
  const slide = Number.parseInt(rawIdx.trim(), 10);
  return Number.isFinite(slide) && slide >= 1 && slide <= 50 ? slide : null;
};

export const parseMediaTimestampSeconds = (raw?: string | null): number | null => {
  if (!raw || typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s) return null;

  // Plain seconds or `<secs>s` (e.g. "121", "121s", "73.5")
  const plainMatch = s.match(/^(\d+(?:\.\d+)?)s?$/i);
  if (plainMatch) {
    const val = Math.floor(Number(plainMatch[1]));
    return Number.isFinite(val) && val >= 0 ? val : null;
  }

  // Compound h/m/s notation (e.g. "1h2m3s", "2m1s", "2m", "1h30s")
  if (/[hms]/i.test(s)) {
    const hmsMatch = s.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/i);
    if (hmsMatch && (hmsMatch[1] || hmsMatch[2] || hmsMatch[3])) {
      const hours = Number(hmsMatch[1] || 0);
      const mins = Number(hmsMatch[2] || 0);
      const secs = Number(hmsMatch[3] || 0);
      const total = hours * 3600 + mins * 60 + secs;
      return Number.isFinite(total) && total >= 0 ? total : null;
    }
  }

  // Colon notation (e.g. "2:01", "1:02:03")
  const colonMatch = s.match(/^(\d+):([0-5]?\d)(?::([0-5]?\d))?$/);
  if (colonMatch) {
    const total =
      colonMatch[3] !== undefined
        ? Number(colonMatch[1]) * 3600 + Number(colonMatch[2]) * 60 + Number(colonMatch[3])
        : Number(colonMatch[1]) * 60 + Number(colonMatch[2]);
    return Number.isFinite(total) && total >= 0 ? total : null;
  }

  return null;
};

export const formatMediaTimestamp = (totalSeconds: number): string => {
  const secs = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
};

const extractHashParam = (hash: string, key: string): string | null => {
  if (!hash) return null;
  const cleaned = hash.replace(/^#/, "");
  if (!cleaned) return null;
  const target = key.toLowerCase();
  for (const part of cleaned.split("&")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) continue;
    const k = part.slice(0, eqIdx).trim().toLowerCase();
    if (k === target) {
      try {
        return decodeURIComponent(part.slice(eqIdx + 1));
      } catch {
        return part.slice(eqIdx + 1);
      }
    }
  }
  return null;
};

export type VideoEmbedProvider =
  | "youtube"
  | "instagram"
  | "gdrive-file"
  | "gdrive-folder"
  | "vimeo"
  | "tiktok"
  | "loom"
  | "streamable"
  | "skool"
  | "icloud"
  | "google-docs"
  | "direct";

export interface VideoEmbedSpec {
  kind: "iframe" | "video";
  src: string;
  provider: VideoEmbedProvider;
  layout: "landscape" | "portrait" | "card";
  startSeconds?: number;
  endSeconds?: number;
  /** True when the host/link shape cannot play inline and should open externally with host-branded UI */
  externalOnly?: boolean;
  /** 1-indexed Instagram carousel slide from ?img_index=N */
  carouselSlide?: number;
}

export const resolveVideoThumbnailUrl = (
  url?: string | null,
  size: "sm" | "lg" = "lg",
): string | null => {
  const ytId = extractYouTubeId(url);
  if (ytId) {
    // mqdefault.jpg is native 16:9 across all YouTube videos & Shorts without 4:3 letterbox bars
    return `https://i.ytimg.com/vi/${ytId}/mqdefault.jpg`;
  }

  const gdId = extractGoogleDriveFileId(url);
  if (gdId) {
    const resourceKey = extractGoogleDriveResourceKey(url);
    const rkQuery = resourceKey
      ? `?resourcekey=${encodeURIComponent(resourceKey)}`
      : "";
    return `https://lh3.googleusercontent.com/d/${gdId}=${size === "sm" ? "w400" : "w800"}${rkQuery}`;
  }

  const igCode = extractInstagramShortcode(url);
  if (igCode) {
    // Normalize /reel/, /reels/, /tv/, and /p/ to /p/<code>/media/ so Meta's endpoint resolves reliably
    return `https://www.instagram.com/p/${igCode}/media/?size=${size === "sm" ? "m" : "l"}`;
  }

  return null;
};

export const resolveVideoPosterUrl = (url?: string | null): string | null =>
  resolveVideoThumbnailUrl(url, "lg");

export const resolveVideoEmbed = (url?: string | null): VideoEmbedSpec | null => {
  const parsed = parseSafeHttpUrl(url);
  if (!parsed) return null;

  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname;

  // 1. YouTube (watch, youtu.be, shorts, embed, live) -> privacy-enhanced nocookie embed
  const ytId = extractYouTubeId(parsed.href);
  if (ytId) {
    const isShort = YOUTUBE_HOSTS.has(host) && /^\/shorts\//i.test(pathname);
    const startRaw =
      parsed.searchParams.get("start") ??
      parsed.searchParams.get("t") ??
      extractHashParam(parsed.hash, "t") ??
      extractHashParam(parsed.hash, "start");
    const endRaw =
      parsed.searchParams.get("end") ??
      extractHashParam(parsed.hash, "end");
    const startSeconds = parseMediaTimestampSeconds(startRaw);
    const endSeconds = parseMediaTimestampSeconds(endRaw);
    const validStart = startSeconds !== null && startSeconds > 0 ? startSeconds : undefined;
    const validEnd =
      endSeconds !== null && endSeconds > (validStart ?? 0) ? endSeconds : undefined;

    const embedParams = new URLSearchParams({
      autoplay: "1",
      rel: "0",
      playsinline: "1",
      enablejsapi: "1",
    });
    if (
      typeof window !== "undefined" &&
      window.location?.origin?.startsWith("http")
    ) {
      embedParams.set("origin", window.location.origin);
    }
    if (validStart !== undefined) embedParams.set("start", String(validStart));
    if (validEnd !== undefined) embedParams.set("end", String(validEnd));

    return {
      kind: "iframe",
      src: `https://www.youtube-nocookie.com/embed/${ytId}?${embedParams.toString()}`,
      provider: "youtube",
      layout: isShort ? "portrait" : "landscape",
      ...(validStart !== undefined ? { startSeconds: validStart } : {}),
      ...(validEnd !== undefined ? { endSeconds: validEnd } : {}),
    };
  }

  // 2. Instagram (/p/, /reel/, /reels/, /tv/, with or without username prefix, plus modern /share/ links)
  if (INSTAGRAM_HOSTS.has(host)) {
    const carouselSlide = extractInstagramCarouselSlide(parsed.href);
    const shareMatch = pathname.match(/^\/share\/(?:(?:p|reel|reels|tv)\/)?([A-Za-z0-9_-]+)(?:\/|$)/i);
    if (shareMatch?.[1]) {
      return {
        kind: "iframe",
        src: parsed.href,
        provider: "instagram",
        layout: "card",
        externalOnly: true,
        ...(carouselSlide !== null ? { carouselSlide } : {}),
      };
    }
    const igMatch = pathname.match(/^\/(?:[^/]+\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]+)(?:\/|$)/i);
    if (igMatch?.[2]) {
      const rawType = igMatch[1].toLowerCase();
      const normType = rawType === "reels" ? "reel" : rawType;
      return {
        kind: "iframe",
        src: `https://www.instagram.com/${normType}/${igMatch[2]}/embed/`,
        provider: "instagram",
        layout: "card",
        externalOnly: true,
        ...(carouselSlide !== null ? { carouselSlide } : {}),
      };
    }
  }

  // 3. Google Drive file preview, folder grid & Google Docs/Sheets links
  if (GDRIVE_HOSTS.has(host)) {
    const resourceKey = extractGoogleDriveResourceKey(parsed.href);
    const gdFileId = extractGoogleDriveFileId(parsed.href);
    if (gdFileId) {
      const previewUrl = new URL(`https://drive.google.com/file/d/${gdFileId}/preview`);
      if (resourceKey) previewUrl.searchParams.set("resourcekey", resourceKey);
      return {
        kind: "iframe",
        src: previewUrl.toString(),
        provider: "gdrive-file",
        layout: "landscape",
      };
    }
    if (host === "drive.google.com") {
      const gdFolderMatch = pathname.match(
        /^\/drive\/(?:u\/\d+\/)?folders\/([A-Za-z0-9_-]+)(?:\/|$)/i,
      );
      if (gdFolderMatch?.[1]) {
        const folderUrl = new URL("https://drive.google.com/embeddedfolderview");
        folderUrl.searchParams.set("id", gdFolderMatch[1]);
        if (resourceKey) folderUrl.searchParams.set("resourcekey", resourceKey);
        folderUrl.hash = "grid";
        return {
          kind: "iframe",
          src: folderUrl.toString(),
          provider: "gdrive-folder",
          layout: "card",
        };
      }
    }
    if (
      host === "docs.google.com" &&
      /^\/(?:document|spreadsheets|presentation|forms)\//i.test(pathname)
    ) {
      return {
        kind: "iframe",
        src: parsed.href,
        provider: "google-docs",
        layout: "card",
        externalOnly: true,
      };
    }
  }

  // 4. Vimeo (including unlisted privacy hash /<id>/<hash> or ?h=<hash>)
  if (VIMEO_HOSTS.has(host)) {
    const vimeoMatch = pathname.match(/^\/(?:video\/)?(\d+)(?:\/([A-Za-z0-9]+))?(?:\/|$)/i);
    if (vimeoMatch?.[1]) {
      const rawHash = vimeoMatch[2] || parsed.searchParams.get("h") || "";
      const validHash = /^[A-Za-z0-9]{4,32}$/.test(rawHash) ? rawHash : undefined;
      const startRaw =
        parsed.searchParams.get("t") ??
        parsed.searchParams.get("start") ??
        extractHashParam(parsed.hash, "t");
      const startSeconds = parseMediaTimestampSeconds(startRaw);
      const validStart = startSeconds !== null && startSeconds > 0 ? startSeconds : undefined;
      const vimeoParams = new URLSearchParams({
        autoplay: "1",
        playsinline: "1",
      });
      if (validHash) vimeoParams.set("h", validHash);
      return {
        kind: "iframe",
        src: `https://player.vimeo.com/video/${vimeoMatch[1]}?${vimeoParams.toString()}${validStart !== undefined ? `#t=${validStart}s` : ""}`,
        provider: "vimeo",
        layout: "landscape",
        ...(validStart !== undefined ? { startSeconds: validStart } : {}),
      };
    }
  }

  // 5. TikTok (full video embeds + mobile short links vm.tiktok.com / vt.tiktok.com / /t/)
  if (TIKTOK_HOSTS.has(host)) {
    const tiktokMatch = pathname.match(/^\/@[^/]+\/video\/(\d+)(?:\/|$)/i);
    if (tiktokMatch?.[1]) {
      return {
        kind: "iframe",
        src: `https://www.tiktok.com/embed/v2/${tiktokMatch[1]}`,
        provider: "tiktok",
        layout: "portrait",
      };
    }
    if (
      host === "vm.tiktok.com" ||
      host === "vt.tiktok.com" ||
      /^\/t\/[A-Za-z0-9_-]+(?:\/|$)/i.test(pathname)
    ) {
      return {
        kind: "iframe",
        src: parsed.href,
        provider: "tiktok",
        layout: "card",
        externalOnly: true,
      };
    }
  }

  // 6. Loom & Streamable
  if (LOOM_HOSTS.has(host)) {
    const loomMatch = pathname.match(/^\/(?:share|embed)\/([a-f0-9]{16,64})(?:\/|$)/i);
    if (loomMatch?.[1]) {
      return {
        kind: "iframe",
        src: `https://www.loom.com/embed/${loomMatch[1]}`,
        provider: "loom",
        layout: "landscape",
      };
    }
  }

  if (STREAMABLE_HOSTS.has(host)) {
    const streamMatch = pathname.match(/^\/(?:e\/)?([A-Za-z0-9]{4,16})(?:\/|$)/i);
    if (streamMatch?.[1]) {
      return {
        kind: "iframe",
        src: `https://streamable.com/e/${streamMatch[1]}`,
        provider: "streamable",
        layout: "landscape",
      };
    }
  }

  // 7. Skool & iCloud community/cloud proof links (external-only with branded cards)
  if (SKOOL_HOSTS.has(host)) {
    return {
      kind: "iframe",
      src: parsed.href,
      provider: "skool",
      layout: "card",
      externalOnly: true,
    };
  }

  if (ICLOUD_HOSTS.has(host)) {
    return {
      kind: "iframe",
      src: parsed.href,
      provider: "icloud",
      layout: "card",
      externalOnly: true,
    };
  }

  // 8. Direct HTML5 video files (HTTPS only to prevent mixed-content blocking)
  if (parsed.protocol === "https:" && /\.(mp4|webm|mov|m4v)$/i.test(pathname)) {
    return {
      kind: "video",
      src: parsed.href,
      provider: "direct",
      layout: "landscape",
    };
  }

  return null;
};

export const isCrossOriginFramed = (): boolean => {
  if (typeof window === "undefined") return false;
  try {
    if (window.self === window.top) return false;
    // Accessing top.location.origin throws SecurityError when cross-origin framed
    void window.top?.location?.origin;
    return false;
  } catch {
    return true;
  }
};

/**
 * Returns true when an embed provider blocks inline video playback or fails inside
 * cross-origin iframes (Instagram login-walled embeds; external-only hosts like
 * Skool/iCloud/Google Docs/TikTok short links; Google Drive /preview inside
 * nested cross-origin frames), so ASRVideoModal can render an instant direct-open card.
 */
export const shouldBypassVideoIframe = (
  spec?: VideoEmbedSpec | null,
  crossOriginFramed: boolean = isCrossOriginFramed(),
): boolean => {
  if (!spec || spec.kind !== "iframe") return false;
  if (spec.externalOnly || spec.provider === "instagram") return true;
  if (
    (spec.provider === "gdrive-file" || spec.provider === "gdrive-folder") &&
    crossOriginFramed
  ) {
    return true;
  }
  return false;
};

/**
 * Builds a shareable URL pinned to `seconds` for YouTube, Vimeo, or direct HTML5 clips.
 * Rewrites YouTube Shorts to `/watch?v=<id>&t=<sec>s` because the Shorts player ignores `?t=`.
 */
export const buildTimestampedVideoUrl = (
  rawUrl?: string | null,
  seconds?: number,
): string | null => {
  const parsed = parseSafeHttpUrl(rawUrl);
  if (!parsed) return null;
  const sec = Math.max(0, Math.floor(Number(seconds || 0)));

  const ytId = extractYouTubeId(parsed.href);
  if (ytId) {
    const isShort =
      YOUTUBE_HOSTS.has(parsed.hostname.toLowerCase()) &&
      /^\/shorts\//i.test(parsed.pathname);
    if (isShort) {
      const watchUrl = new URL("https://www.youtube.com/watch");
      watchUrl.searchParams.set("v", ytId);
      if (sec > 0) watchUrl.searchParams.set("t", `${sec}s`);
      return watchUrl.toString();
    }
    const out = new URL(`https://youtu.be/${ytId}`);
    if (sec > 0) out.searchParams.set("t", String(sec));
    return out.toString();
  }

  const host = parsed.hostname.toLowerCase();
  if (VIMEO_HOSTS.has(host)) {
    const next = new URL(parsed.href);
    next.hash = sec > 0 ? `t=${sec}s` : "";
    return next.toString();
  }

  if (parsed.protocol === "https:" && /\.(mp4|webm|mov|m4v)$/i.test(parsed.pathname)) {
    const next = new URL(parsed.href);
    next.hash = sec > 0 ? `t=${sec}` : "";
    return next.toString();
  }

  return parsed.href;
};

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
    const params = new URLSearchParams(search.startsWith("?") ? search : `?${search}`);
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

export const appendStoredUtms = (rawUrl: string, storedOverride?: UtmParams): string => {
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return rawUrl;
  const stored = storedOverride ?? getStoredSessionUtms();
  // Require utm_source so partial orphan params never stamp malformed attribution,
  // and restrict forwarding strictly to Apex ecosystem & conversion destinations.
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
    const rawPath = pathHashIdx >= 0 ? options.path.slice(0, pathHashIdx) : options.path;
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
  const platform = `${navigator.platform || ""} ${navigator.userAgent || ""}`.toLowerCase();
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

/**
 * Computes a player's Top-10 Rating upgrade threshold and simulated Rating delta
 * for completing an unsent challenge of a given LVL (1-100).
 */
export const computeRatingUpgradeMetrics = (
  uniqueSkillScores: number[],
): {
  currentRating: number;
  top10Scores: number[];
  lowestTop10Score: number;
  slotsRemainingInTop10: number;
  minLvlToRaiseRating: number;
  simulateNewSendDelta: (challengeLvl: number) => number;
} => {
  const sorted = [...uniqueSkillScores]
    .filter((v) => Number.isFinite(v) && v > 0)
    .sort((a, b) => b - a);
  const top10 = sorted.slice(0, RATING_SCORECARD_SLOTS);
  const currentRating =
    top10.length > 0
      ? top10.reduce((sum, v) => sum + v, 0) / top10.length
      : 0;
  const slotsRemaining = Math.max(0, RATING_SCORECARD_SLOTS - top10.length);
  const lowestTop10Score =
    top10.length >= RATING_SCORECARD_SLOTS
      ? top10[RATING_SCORECARD_SLOTS - 1]
      : 0;
  const minLvlToRaiseRating =
    top10.length === 0
      ? 1
      : top10.length < RATING_SCORECARD_SLOTS
        ? Math.min(100, Math.floor(currentRating) + 1)
        : Math.min(100, Math.floor(lowestTop10Score) + 1);

  const simulateNewSendDelta = (challengeLvl: number): number => {
    const lvl = Number(challengeLvl);
    if (!Number.isFinite(lvl) || lvl <= 0) return 0;
    const nextTop10 = [...top10, lvl]
      .sort((a, b) => b - a)
      .slice(0, RATING_SCORECARD_SLOTS);
    const nextRating =
      nextTop10.reduce((sum, v) => sum + v, 0) / nextTop10.length;
    return Number((nextRating - currentRating).toFixed(4));
  };

  return {
    currentRating,
    top10Scores: top10,
    lowestTop10Score,
    slotsRemainingInTop10: slotsRemaining,
    minLvlToRaiseRating,
    simulateNewSendDelta,
  };
};

export const prefersReducedMotion = (): boolean => {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
};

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

export interface AuditPostTemplateInput {
  playerName?: string;
  challengeName?: string;
  challengeLvl?: number;
  location?: string;
  date?: string;
}

export const buildAuditPostTemplate = (
  input: AuditPostTemplateInput = {},
): string => {
  const player = input.playerName?.trim().toUpperCase() || "[YOUR NAME]";
  const challenge = input.challengeName?.trim().toUpperCase() || "[CHALLENGE NAME]";
  const lvl =
    typeof input.challengeLvl === "number" && input.challengeLvl > 0
      ? `LVL ${Math.round(input.challengeLvl)}`
      : "LVL [1-100]";
  const loc = input.location?.trim() ? ` (${input.location.trim()})` : "";
  const today = input.date?.trim() || formatYYYYMMDD(new Date());

  return [
    `PLAYER: ${player}`,
    `CHALLENGE: ${challenge} — ${lvl}${loc}`,
    `DATE: ${today}`,
    `FILMER: [FILMER NAME]`,
    `RAW VIDEO: [GOOGLE DRIVE LINK]`,
  ].join("\n");
};

const APW_ENTITY_SEGMENTS: Record<string, string> = {
  player: "players",
  setter: "setters",
};

const SPEED_RUN_ENTITY_SEGMENTS: Record<string, string> = {
  player: "players",
  setter: "setters",
};

/**
 * Build a valid Apex Parkour World subpath for cross-app deep links.
 * APW exposes /players/:slug, /setters/:slug, /map/:spotSlug, and /map?q=&country=&city=.
 * Unsupported entities (gym, team) gracefully fall back to APW home ("").
 */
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

/**
 * Build a valid Apex Speed Run subpath for cross-app deep links.
 * For Challenges and Regions with known city/country metadata, deep-links to Speed Run's map filtered to that location.
 */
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

export interface ActivityStreakSummary {
  sends30d: number;
  sendsYear: number;
  activeMonths: number;
  currentMonthStreak: number;
  bestMonthStreak: number;
}

export const parseCalendarDate = (
  raw: string | number | Date | null | undefined,
): Date | null => {
  if (raw === null || raw === undefined || raw === "") return null;
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw;
  }
  if (typeof raw === "number") {
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const s = String(raw).trim();
  if (!s || s === "-" || s.toUpperCase() === "N/A") return null;

  const buildValidatedLocalDate = (
    year: number,
    month: number,
    day: number,
  ): Date | null => {
    if (
      !Number.isInteger(year) ||
      !Number.isInteger(month) ||
      !Number.isInteger(day) ||
      month < 1 ||
      month > 12 ||
      day < 1 ||
      day > 31
    ) {
      return null;
    }
    const dt = new Date(year, month - 1, day);
    if (
      Number.isNaN(dt.getTime()) ||
      dt.getFullYear() !== year ||
      dt.getMonth() !== month - 1 ||
      dt.getDate() !== day
    ) {
      return null;
    }
    return dt;
  };

  // Pure calendar dates (YYYY-MM-DD / YYYY/MM/DD) or midnight-UTC date-only stamps
  const isoDateOnlyMatch =
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s]00:00(?::00(?:\.0+)?)?Z?)?$/i.exec(
      s,
    );
  if (isoDateOnlyMatch) {
    return buildValidatedLocalDate(
      Number(isoDateOnlyMatch[1]),
      Number(isoDateOnlyMatch[2]),
      Number(isoDateOnlyMatch[3]),
    );
  }

  // US slash calendar dates M/D/YY or M/D/YYYY
  const slashMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(s);
  if (slashMatch) {
    const rawYear = Number(slashMatch[3]);
    const year = slashMatch[3].length === 2 ? 2000 + rawYear : rawYear;
    return buildValidatedLocalDate(
      year,
      Number(slashMatch[1]),
      Number(slashMatch[2]),
    );
  }

  // Reject malformed ISO timestamps whose calendar prefix would silently roll over (e.g. 2026-02-31T12:00:00Z)
  const isoTimestampPrefix = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[T\s]/.exec(s);
  if (isoTimestampPrefix) {
    const validPrefix = buildValidatedLocalDate(
      Number(isoTimestampPrefix[1]),
      Number(isoTimestampPrefix[2]),
      Number(isoTimestampPrefix[3]),
    );
    if (!validPrefix) return null;
  }

  const fallback = new Date(s);
  return Number.isNaN(fallback.getTime()) ? null : fallback;
};

export const normalizeCalendarDateString = (
  raw: string | number | Date | null | undefined,
): string => {
  if (raw instanceof Date) {
    const ms = raw.getTime();
    if (Number.isNaN(ms) || ms <= 0) return "";
    // Preserve exact UTC calendar day for UTC-midnight Dates so cross-timezone Date serialization never drifts
    if (
      raw.getUTCHours() === 0 &&
      raw.getUTCMinutes() === 0 &&
      raw.getUTCSeconds() === 0 &&
      raw.getUTCMilliseconds() === 0
    ) {
      const y = raw.getUTCFullYear();
      const m = String(raw.getUTCMonth() + 1).padStart(2, "0");
      const d = String(raw.getUTCDate()).padStart(2, "0");
      return `${y}-${m}-${d}`;
    }
  }
  const parsed = parseCalendarDate(raw);
  if (!parsed || parsed.getTime() <= 0) return "";
  return formatYYYYMMDD(parsed);
};

/**
 * Timezone-invariant UTC-midnight timestamp (`Date.UTC(year, month - 1, day)`)
 * for canonical calendar-day ordering, season window checks, and tiebreakers.
 * Missing, invalid, or sentinel epoch (`<= 0`, e.g. `1970-01-01`) values return `Infinity`
 * so undated legacy rows always sort after real dated sends.
 */
export const parseCanonicalDayMs = (raw: unknown): number => {
  if (raw === null || raw === undefined || raw === "") return Infinity;
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw > 0 ? raw : Infinity;
  }
  const ymd = normalizeCalendarDateString(raw as string | Date);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return Infinity;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const utcMs = Date.UTC(year, month - 1, day);
  return Number.isFinite(utcMs) && utcMs > 0 ? utcMs : Infinity;
};

export const formatIsoCalendarDate = (
  raw: string | number | Date | null | undefined,
): string => {
  if (raw === null || raw === undefined || raw === "") return "";
  const normalized = normalizeCalendarDateString(raw);
  if (normalized) return normalized;
  return String(raw)
    .trim()
    .replace(/T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?$/i, "");
};

export const normalizeSocialUrl = (
  platform: "youtube" | "instagram" | "website",
  raw: string | null | undefined,
): string | null => {
  if (!raw) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;

  if (/^https?:\/\//i.test(trimmed)) {
    return isSafeHttpUrl(trimmed) ? trimmed : null;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    return null;
  }
  if (platform === "website") {
    const candidate = `https://${trimmed.replace(/^\/+/, "")}`;
    return isSafeHttpUrl(candidate) ? candidate : null;
  }
  if (
    /^(?:www\.)?(?:instagram\.com|instagr\.am|youtube\.com|youtu\.be)\//i.test(
      trimmed,
    )
  ) {
    const candidate = `https://${trimmed}`;
    return isSafeHttpUrl(candidate) ? candidate : null;
  }

  const cleaned = trimmed.replace(/^@+/, "").replace(/^\/+/, "").trim();
  if (!cleaned) return null;

  if (platform === "instagram") {
    return `https://instagram.com/${encodeURIComponent(cleaned)}`;
  }
  if (/^(?:channel|c|user)\//i.test(cleaned)) {
    const candidate = `https://youtube.com/${cleaned}`;
    return isSafeHttpUrl(candidate) ? candidate : null;
  }
  return `https://youtube.com/@${encodeURIComponent(cleaned)}`;
};

export const pruneOrphanedDividers = <T extends { isDivider?: boolean }>(
  items: ReadonlyArray<T>,
): T[] => {
  const result: T[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item?.isDivider) {
      result.push(item);
      continue;
    }
    const next = items[i + 1];
    if (next && !next.isDivider) {
      result.push(item);
    }
  }
  return result;
};

/**
 * Compute consistency streaks & recency counters from dated sends.
 * Current monthly streak grants a 1-month grace window (active if current month OR previous month has a send).
 */
export const computeActivityStreaks = (
  items: ReadonlyArray<{ date?: string | null }>,
  now: Date = new Date(),
): ActivityStreakSummary => {
  if (!Array.isArray(items) || items.length === 0) {
    return {
      sends30d: 0,
      sendsYear: 0,
      activeMonths: 0,
      currentMonthStreak: 0,
      bestMonthStreak: 0,
    };
  }

  const refYear = now.getFullYear();
  const refMonth = now.getMonth();
  const refEndOfDay = new Date(refYear, refMonth, now.getDate(), 23, 59, 59, 999).getTime();
  const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
  const curMonthIdx = refYear * 12 + refMonth;

  let sends30d = 0;
  let sendsYear = 0;
  const monthIndices = new Set<number>();

  for (const item of items) {
    const dt = parseCalendarDate(item?.date);
    if (!dt) continue;
    const ts = dt.getTime();
    if (ts > refEndOfDay + 24 * 60 * 60 * 1000) continue;

    if (refEndOfDay - ts <= thirtyDaysMs && refEndOfDay - ts >= 0) {
      sends30d++;
    }
    if (dt.getFullYear() === refYear) {
      sendsYear++;
    }
    monthIndices.add(dt.getFullYear() * 12 + dt.getMonth());
  }

  const sortedMonths = Array.from(monthIndices).sort((a, b) => a - b);
  let bestMonthStreak = 0;
  let run = 0;
  let prev = -Infinity;
  for (const idx of sortedMonths) {
    if (idx === prev + 1) {
      run++;
    } else {
      run = 1;
    }
    if (run > bestMonthStreak) bestMonthStreak = run;
    prev = idx;
  }

  let currentMonthStreak = 0;
  let cursor = monthIndices.has(curMonthIdx)
    ? curMonthIdx
    : monthIndices.has(curMonthIdx - 1)
      ? curMonthIdx - 1
      : -1;
  while (cursor >= 0 && monthIndices.has(cursor)) {
    currentMonthStreak++;
    cursor--;
  }

  return {
    sends30d,
    sendsYear,
    activeMonths: monthIndices.size,
    currentMonthStreak,
    bestMonthStreak,
  };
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
