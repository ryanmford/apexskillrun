import fs from "fs/promises";
import path from "path";
import satori from "satori";
import { Resvg } from "@resvg/resvg-js";
import {
  CONFIG,
  normalizeName,
  slugify,
  getCombinedFlags,
  formatLocation,
  getSkillRating,
  fixCountryEntity,
} from "../src/lib/asr-utils.ts";
import {
  fetchGoogleSheetCSV,
  validateMinimumFeedIntegrity,
} from "../src/lib/asr-data.ts";
import { computeAllState } from "../src/lib/asr-data-compute.ts";
import {
  serializeDirectorySnapshot,
  buildPlayerDetailPayload,
  buildChallengeDetailPayload,
} from "../src/lib/asr-snapshot.ts";
import { getMapboxStaticImageUrl, getMapboxAccessToken } from "../src/lib/mapbox.ts";
import {
  injectMetaTags,
  buildWebAppJsonLd,
  buildPersonJsonLd,
  buildChallengeJsonLd,
  normalizeOrigin,
} from "../src/lib/asr-seo.ts";
import type { ASRDataContext, PlayerProfile, SkillData } from "../src/types.ts";

const DIST_DIR = path.join(process.cwd(), "dist");
const SITE_ORIGIN = normalizeOrigin(
  process.env.SITE_ORIGIN || "https://apexskillrun.com",
);
const SKIP_MAPBOX_OG = process.env.SKIP_MAPBOX_OG === "1";
const OG_CONCURRENCY = 4;

function safeRouteSegment(raw: string): string {
  return raw
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function toCodePoint(unicodeSurrogates: string): string {
  const r: string[] = [];
  let c = 0;
  let p = 0;
  let i = 0;
  while (i < unicodeSurrogates.length) {
    c = unicodeSurrogates.charCodeAt(i++);
    if (p) {
      r.push((65536 + ((p - 55296) << 10) + (c - 56320)).toString(16));
      p = 0;
    } else if (55296 <= c && c <= 56319) {
      p = c;
    } else {
      r.push(c.toString(16));
    }
  }
  return r.filter((cp) => cp !== "fe0f").join("-");
}

const emojiCache = new Map<string, string>();
const mapImageCache = new Map<string, string | null>();
let interFontData: Buffer | null = null;

async function getInterFont(): Promise<Buffer> {
  if (interFontData) return interFontData;
  interFontData = await fs.readFile(
    path.join(
      process.cwd(),
      "node_modules",
      "@fontsource",
      "inter",
      "files",
      "inter-latin-700-normal.woff",
    ),
  );
  return interFontData;
}

async function fetchMapboxBackdrop(
  coords: [number, number] | null | undefined,
): Promise<string | null> {
  if (SKIP_MAPBOX_OG || !coords || coords.length !== 2) return null;
  if (!getMapboxAccessToken()) return null;
  const [lat, lon] = coords;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  if (mapImageCache.has(key)) return mapImageCache.get(key) ?? null;

  try {
    const url = getMapboxStaticImageUrl(lat, lon, 13, 1200, 630, true);
    const res = await fetch(url, { signal: AbortSignal.timeout(4500) });
    if (!res.ok) {
      mapImageCache.set(key, null);
      return null;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    const uri = `data:image/png;base64,${buf.toString("base64")}`;
    mapImageCache.set(key, uri);
    return uri;
  } catch {
    mapImageCache.set(key, null);
    return null;
  }
}

function buildOgSvgNode(
  title: string,
  desc: string,
  stats?: { value: string; label: string }[],
  mapImageDataUri?: string | null,
) {
  const hasStats = Boolean(stats && stats.length > 0);
  const statCount = stats ? stats.length : 0;
  const isSingleStat = statCount === 1;
  const isGridStats = statCount > 2;

  return {
    type: "div",
    props: {
      style: {
        display: "flex",
        height: "100%",
        width: "100%",
        flexDirection: "column",
        backgroundColor: "#09090b",
        color: "#ffffff",
        fontFamily: "Inter",
        padding: "60px 80px",
        position: "relative",
        overflow: "hidden",
      },
      children: [
        ...(mapImageDataUri
          ? [
              {
                type: "img",
                props: {
                  src: mapImageDataUri,
                  width: 1200,
                  height: 630,
                  style: {
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: 1200,
                    height: 630,
                    objectFit: "cover",
                    opacity: 0.55,
                  },
                },
              },
              {
                type: "div",
                props: {
                  style: {
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: 1200,
                    height: 630,
                    backgroundImage:
                      "linear-gradient(to right, rgba(9, 9, 11, 0.85) 0%, rgba(9, 9, 11, 0.48) 45%, rgba(9, 9, 11, 0.2) 100%)",
                  },
                },
              },
            ]
          : []),
        {
          type: "div",
          props: {
            style: {
              position: "relative",
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              height: "100%",
              width: "100%",
            },
            children: [
              {
                type: "div",
                props: {
                  style: {
                    display: "flex",
                    alignItems: "center",
                    gap: "14px",
                  },
                  children: [
                    {
                      type: "div",
                      props: {
                        style: {
                          width: 16,
                          height: 16,
                          borderRadius: 9999,
                          backgroundColor: "#a855f7",
                        },
                      },
                    },
                    {
                      type: "div",
                      props: {
                        style: {
                          fontSize: 34,
                          fontWeight: 700,
                          color: "#ffffff",
                          letterSpacing: "0.06em",
                          textTransform: "uppercase",
                        },
                        children: "APEX SKILL RUN",
                      },
                    },
                  ],
                },
              },
              {
                type: "div",
                props: {
                  style: {
                    display: "flex",
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "flex-end",
                    width: "100%",
                  },
                  children: [
                    {
                      type: "div",
                      props: {
                        style: {
                          display: "flex",
                          flexDirection: "column",
                          maxWidth: hasStats
                            ? isSingleStat
                              ? "830px"
                              : "660px"
                            : "1040px",
                        },
                        children: [
                          {
                            type: "div",
                            props: {
                              style: {
                                fontSize: hasStats
                                  ? title.length > 26
                                    ? 56
                                    : title.length > 20
                                      ? 64
                                      : 72
                                  : 92,
                                fontWeight: 700,
                                marginBottom: "22px",
                                lineHeight: 1.08,
                                color: "#ffffff",
                                letterSpacing: "-0.04em",
                                textTransform: "uppercase",
                              },
                              children: title,
                            },
                          },
                          {
                            type: "div",
                            props: {
                              style: {
                                fontSize: hasStats ? 32 : 38,
                                color: "#e4e4e7",
                                lineHeight: 1.25,
                                letterSpacing: "-0.02em",
                                fontWeight: 700,
                              },
                              children: desc,
                            },
                          },
                        ],
                      },
                    },
                    hasStats && stats
                      ? {
                          type: "div",
                          props: {
                            style: {
                              display: "flex",
                              flexDirection: isGridStats ? "row" : "column",
                              flexWrap: isGridStats ? "wrap" : "nowrap",
                              alignItems: "flex-end",
                              justifyContent: "flex-end",
                              gap: isGridStats ? "0px" : "34px",
                              width: isGridStats ? "400px" : "auto",
                            },
                            children: stats.map((stat, i) => ({
                              type: "div",
                              props: {
                                style: {
                                  display: "flex",
                                  flexDirection: "column",
                                  alignItems: isGridStats ? "flex-start" : "flex-end",
                                  textAlign: isGridStats ? "left" : "right",
                                  width: isGridStats ? "50%" : "auto",
                                  marginBottom: isGridStats && i < 2 ? "28px" : "0px",
                                },
                                children: [
                                  {
                                    type: "div",
                                    props: {
                                      style: {
                                        fontSize: isGridStats
                                          ? 62
                                          : isSingleStat
                                            ? 124
                                            : 96,
                                        fontWeight: 700,
                                        color: "#ffffff",
                                        lineHeight: 0.95,
                                        letterSpacing: "-0.05em",
                                      },
                                      children: stat.value,
                                    },
                                  },
                                  {
                                    type: "div",
                                    props: {
                                      style: {
                                        fontSize: isGridStats
                                          ? 20
                                          : isSingleStat
                                            ? 26
                                            : 24,
                                        fontWeight: 700,
                                        color: "#c084fc",
                                        textTransform: "uppercase",
                                        letterSpacing: "0.06em",
                                        marginTop: isGridStats ? "8px" : "12px",
                                      },
                                      children: stat.label,
                                    },
                                  },
                                ],
                              },
                            })),
                          },
                        }
                      : null,
                  ].filter(Boolean),
                },
              },
            ],
          },
        },
      ],
    },
  } as any;
}

async function renderOgPng(
  outPath: string,
  title: string,
  desc: string,
  stats?: { value: string; label: string }[],
  coords?: [number, number] | null,
): Promise<void> {
  const [fontData, mapDataUri] = await Promise.all([
    getInterFont(),
    fetchMapboxBackdrop(coords),
  ]);

  const svg = await satori(buildOgSvgNode(title, desc, stats, mapDataUri), {
    width: 1200,
    height: 630,
    fonts: [
      {
        name: "Inter",
        data: fontData,
        weight: 700,
        style: "normal",
      },
    ],
    loadAdditionalAsset: async (code, segment) => {
      if (code !== "emoji") return "";
      const cp = toCodePoint(segment);
      if (emojiCache.has(cp)) return emojiCache.get(cp)!;
      try {
        const res = await fetch(
          `https://cdnjs.cloudflare.com/ajax/libs/twemoji/14.0.2/svg/${cp}.svg`,
          { signal: AbortSignal.timeout(2500) },
        );
        if (res.ok) {
          const text = await res.text();
          const uri = `data:image/svg+xml;base64,${Buffer.from(text).toString("base64")}`;
          emojiCache.set(cp, uri);
          return uri;
        }
      } catch {
        // ignore missing emoji glyph
      }
      return "";
    },
  });

  const resvg = new Resvg(svg, {
    background: "#09090b",
    fitTo: { mode: "width", value: 1200 },
  });
  const png = resvg.render().asPng();
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, png);
}

interface RouteJob {
  routePath: string;
  ogFileName: string;
  title: string;
  description: string;
  ogType?: string;
  stats?: { value: string; label: string }[];
  coords?: [number, number] | null;
  jsonLd?: Record<string, unknown> | null;
}

async function runPool<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let idx = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const current = items[idx++];
      await worker(current);
    }
  });
  await Promise.all(runners);
}

async function main() {
  console.log(`[prerender] Starting ASR static prerender for ${SITE_ORIGIN}...`);

  const baseHtmlPath = path.join(DIST_DIR, "index.html");
  const baseHtml = await fs.readFile(baseHtmlPath, "utf-8");

  // Preserve clean SPA fallback for GitHub Pages 404 handling
  await fs.writeFile(path.join(DIST_DIR, "404.html"), baseHtml, "utf-8");
  await fs.writeFile(path.join(DIST_DIR, ".nojekyll"), "", "utf-8");

  const [rM, rF, rLive, rSet] = await Promise.all([
    fetchGoogleSheetCSV(CONFIG.SPREADSHEET_ID, CONFIG.SHEET_GIDS.MENS, {
      skipProxy: true,
      retries: 2,
      timeoutMs: 15000,
    }),
    fetchGoogleSheetCSV(CONFIG.SPREADSHEET_ID, CONFIG.SHEET_GIDS.WOMENS, {
      skipProxy: true,
      retries: 2,
      timeoutMs: 15000,
    }),
    fetchGoogleSheetCSV(CONFIG.SPREADSHEET_ID, CONFIG.SHEET_GIDS.LIVE, {
      skipProxy: true,
      retries: 2,
      timeoutMs: 15000,
    }),
    fetchGoogleSheetCSV(CONFIG.SPREADSHEET_ID, CONFIG.SHEET_GIDS.SETS, {
      skipProxy: true,
      retries: 2,
      timeoutMs: 15000,
    }),
  ]);

  const computed: ASRDataContext = computeAllState({
    rM,
    rF,
    rLive,
    rSet,
    hasTotalError: false,
    hasPartialError: false,
  });

  const integrity = validateMinimumFeedIntegrity({ rM, rF, rLive, rSet }, computed);
  if (!integrity.ok) {
    console.error(`[prerender] Feed integrity check failed: ${integrity.reason}`);
    process.exit(1);
  }

  const snapshotPayload: ASRDataContext = {
    ...computed,
    snapshotKind: "full",
    lastUpdated: Date.now(),
  };
  const directoryPayload = serializeDirectorySnapshot(snapshotPayload);

  await Promise.all([
    fs.writeFile(
      path.join(DIST_DIR, "snapshot.json"),
      JSON.stringify(snapshotPayload),
      "utf-8",
    ),
    fs.writeFile(
      path.join(DIST_DIR, "snapshot-directory.json"),
      JSON.stringify(directoryPayload),
      "utf-8",
    ),
  ]);

  // Write static per-entity detail JSONs so static hosting supports lazy detail hydration
  const playersDataDir = path.join(DIST_DIR, "data", "players");
  const challengesDataDir = path.join(DIST_DIR, "data", "challenges");
  await Promise.all([
    fs.mkdir(playersDataDir, { recursive: true }),
    fs.mkdir(challengesDataDir, { recursive: true }),
  ]);

  const playerDetailSlugs = new Set<string>();
  for (const player of (computed.data || []) as PlayerProfile[]) {
    const slug = slugify(player?.name || "") || normalizeName(player?.name || "");
    if (slug) playerDetailSlugs.add(slug);
  }
  for (const setter of (computed.settersWithImpact || []) as any[]) {
    const slug = slugify(setter?.name || "") || normalizeName(setter?.name || "");
    if (slug) playerDetailSlugs.add(slug);
  }

  let writtenPlayerDetails = 0;
  await runPool(Array.from(playerDetailSlugs), 16, async (slug) => {
    const detail = buildPlayerDetailPayload(snapshotPayload, slug);
    if (!detail) return;
    await fs.writeFile(
      path.join(playersDataDir, `${safeRouteSegment(slug)}.json`),
      JSON.stringify(detail),
      "utf-8",
    );
    writtenPlayerDetails++;
  });

  const challengeDetailSlugs = new Set<string>();
  for (const skill of (computed.masterSkillList || []) as SkillData[]) {
    const slug = slugify(skill?.name || "") || normalizeName(skill?.name || "");
    if (slug) challengeDetailSlugs.add(slug);
  }

  let writtenChallengeDetails = 0;
  await runPool(Array.from(challengeDetailSlugs), 16, async (slug) => {
    const detail = buildChallengeDetailPayload(snapshotPayload, slug);
    if (!detail) return;
    await fs.writeFile(
      path.join(challengesDataDir, `${safeRouteSegment(slug)}.json`),
      JSON.stringify(detail),
      "utf-8",
    );
    writtenChallengeDetails++;
  });

  const kpi = (computed.kpiStats || {}) as {
    players?: number;
    challenges?: number;
    sends?: number;
    countries?: number;
    totalAthletes?: number;
    totalSkills?: number;
    totalRuns?: number;
    totalCountries?: number;
  };
  const totalPlayers = Number(kpi.players ?? kpi.totalAthletes ?? computed.data.length ?? 0);
  const totalChallenges = Number(kpi.challenges ?? kpi.totalSkills ?? computed.masterSkillList.length ?? 0);
  const totalSends = Number(kpi.sends ?? kpi.totalRuns ?? 0);
  const totalCountries = Number(kpi.countries ?? kpi.totalCountries ?? 0);

  console.log(
    `[prerender] Wrote dist/snapshot.json, snapshot-directory.json, ${writtenPlayerDetails} player JSONs, ${writtenChallengeDetails} challenge JSONs (${totalPlayers} players, ${totalChallenges} challenges, ${totalSends} sends, ${totalCountries} countries)`,
  );

  const globalStats = [
    { value: String(totalChallenges), label: "CHALLENGES" },
    { value: String(totalPlayers), label: "PLAYERS" },
    { value: String(totalSends), label: "SENDS" },
    { value: String(totalCountries), label: "COUNTRIES" },
  ];

  const webAppJsonLd = buildWebAppJsonLd(SITE_ORIGIN, {
    totalAthletes: totalPlayers,
    totalSkills: totalChallenges,
    totalRuns: totalSends,
    totalCountries,
  });

  const jobs: RouteJob[] = [
    {
      routePath: "/home",
      ogFileName: "home.png",
      title: "APEX SKILL RUN",
      description: `PLAYERS: ${totalPlayers} | CHALLENGES: ${totalChallenges} | SENDS: ${totalSends} | COUNTRIES: ${totalCountries}`,
      stats: globalStats,
      jsonLd: webAppJsonLd,
    },
    {
      routePath: "/challenges",
      ogFileName: "challenges.png",
      title: "CHALLENGE MAP — APEX SKILL RUN",
      description: `CHALLENGES: ${totalChallenges} | SENDS: ${totalSends} | COUNTRIES: ${totalCountries}`,
      stats: globalStats,
      jsonLd: webAppJsonLd,
    },
    {
      routePath: "/rankings",
      ogFileName: "rankings.png",
      title: "GLOBAL RANKINGS — APEX SKILL RUN",
      description: `PLAYERS: ${totalPlayers} | CHALLENGES: ${totalChallenges} | SENDS: ${totalSends}`,
      stats: globalStats,
      jsonLd: webAppJsonLd,
    },
    {
      routePath: "/hof",
      ogFileName: "hof.png",
      title: "HALL OF FAME — APEX SKILL RUN",
      description: `ALL-TIME CHAMPIONS & WORLD RECORDS | PLAYERS: ${totalPlayers} | SENDS: ${totalSends}`,
      stats: globalStats,
      jsonLd: webAppJsonLd,
    },
  ];

  // Players
  const seenPlayerSlugs = new Set<string>();
  for (const player of (computed.data || []) as PlayerProfile[]) {
    const slug = normalizeName(player.name || "");
    if (!slug || seenPlayerSlugs.has(slug)) continue;
    seenPlayerSlugs.add(slug);

    const gender = player.gender || "M";
    const pKey = player.pKey || slug;
    const lbEntry = (computed.playerLB_AT as any)?.[gender]?.[pKey];
    const rank = lbEntry?.rank || "UR";
    const rating = Number(lbEntry?.rating ?? player.rating ?? 0).toFixed(2);
    const challenges = lbEntry?.challenges ?? player.challenges ?? 0;
    const sends = lbEntry?.sends ?? player.sends ?? 0;
    const firstSends = lbEntry?.firstSends ?? player.firstSends ?? 0;
    const flags = getCombinedFlags(player).trim();
    const title = `${flags ? `${flags} ` : ""}${player.name.toUpperCase()} — APEX SKILL RUN`;
    const desc = `RATING: ${rating} | RANK: ${rank} | CHALLENGES: ${challenges} | SENDS: ${sends}${firstSends > 0 ? ` | 1ST SENDS: ${firstSends}` : ""}`;

    jobs.push({
      routePath: `/players/${encodeURIComponent(slug)}`,
      ogFileName: `players-${safeRouteSegment(slug)}.png`,
      title,
      description: desc,
      ogType: "profile",
      stats: [
        { value: rating, label: "RATING" },
        { value: String(rank), label: "RANK" },
        { value: String(Math.round(challenges)), label: "CHALLENGES" },
        { value: String(Math.round(sends)), label: "SENDS" },
      ],
      jsonLd: buildPersonJsonLd(SITE_ORIGIN, {
        name: player.name,
        slug,
        role: "player",
        countryName: player.countryName,
        homeGym: player.homeGym,
        ig: player.ig,
        description: desc,
      }),
    });
  }

  // Challenges
  const seenChallengeSlugs = new Set<string>();
  for (const skill of (computed.masterSkillList || []) as SkillData[]) {
    const slug = normalizeName(skill.name || "");
    if (!slug || seenChallengeSlugs.has(slug)) continue;
    seenChallengeSlugs.add(slug);

    const flags = getCombinedFlags(skill).trim();
    const upperName = String(skill.name || "").toUpperCase();
    const level = Math.round(getSkillRating(skill));
    const loc = formatLocation(skill);
    const sends = Math.round(Number(skill.totalAllTimeRuns || 0));
    const title = `${flags ? `${flags} ` : ""}${upperName} — LVL ${level || "--"} CHALLENGE`;
    const desc = `${loc !== "UNKNOWN" ? `${loc} | ` : ""}LVL ${level || "--"} | SENDS: ${sends} | APEX SKILL RUN`;

    jobs.push({
      routePath: `/challenges/${encodeURIComponent(slug)}`,
      ogFileName: `challenges-${safeRouteSegment(slug)}.png`,
      title,
      description: desc,
      stats: [
        { value: level > 0 ? String(level) : "--", label: "LEVEL" },
        { value: String(sends), label: "SENDS" },
      ],
      coords: Array.isArray(skill.parsedCoords) ? skill.parsedCoords : null,
      jsonLd: buildChallengeJsonLd(SITE_ORIGIN, {
        name: skill.name,
        slug,
        city: skill.city,
        stateProv: skill.stateProv,
        country: skill.country,
        points: level,
        length: Number(skill.length || 0) || undefined,
        elevation: Number(skill.elevation || 0) || undefined,
        parsedCoords: skill.parsedCoords || null,
        notes: skill.notes,
      }),
    });
  }

  // Setters
  const seenSetterSlugs = new Set<string>();
  for (const setter of (computed.settersWithImpact || []) as any[]) {
    const slug = normalizeName(setter.name || "");
    if (!slug || seenSetterSlugs.has(slug)) continue;
    seenSetterSlugs.add(slug);

    const flags = getCombinedFlags(setter).trim();
    const impact = Math.round(Number(setter.impact || 0));
    const sets = Math.round(Number(setter.sets || 0));
    const leads = Math.round(Number(setter.leads || 0));
    const title = `${flags ? `${flags} ` : ""}${String(setter.name).toUpperCase()} — SETTER`;
    const desc = `IMPACT: ${impact} | SETS: ${sets} | LEADS: ${leads} | APEX SKILL RUN`;

    jobs.push({
      routePath: `/setters/${encodeURIComponent(slug)}`,
      ogFileName: `setters-${safeRouteSegment(slug)}.png`,
      title,
      description: desc,
      ogType: "profile",
      stats: [
        { value: String(impact), label: "IMPACT" },
        { value: String(sets), label: "SETS" },
      ],
      jsonLd: buildPersonJsonLd(SITE_ORIGIN, {
        name: setter.name,
        slug,
        role: "setter",
        countryName: setter.countryName,
        homeGym: setter.homeGym,
        ig: setter.ig,
        description: desc,
      }),
    });
  }

  // Gyms & Teams
  for (const cat of ["gyms", "teams"] as const) {
    const list: any[] = (computed.teamsAggregated as any)?.[cat]?.allTime || [];
    const seen = new Set<string>();
    list.forEach((entity, idx) => {
      const slug = normalizeName(entity.name || "");
      if (!slug || seen.has(slug)) return;
      seen.add(slug);
      const pts = Number(entity.pts || 0).toFixed(2);
      const playersCount = Math.round(Number(entity.playersCount || entity.players?.length || 0));
      const sendsCount = Math.round(Number(entity.runsCount || 0));
      const label = cat === "gyms" ? "GYM" : "TEAM";
      const title = `${String(entity.name).toUpperCase()} — ${label}`;
      const desc = `${label} | POINTS: ${pts} | PLAYERS: ${playersCount} | SENDS: ${sendsCount}`;
      jobs.push({
        routePath: `/${cat}/${encodeURIComponent(slug)}`,
        ogFileName: `${cat}-${safeRouteSegment(slug)}.png`,
        title,
        description: desc,
        stats: [
          { value: pts, label: "POINTS" },
          { value: String(idx + 1), label: "RANK" },
        ],
        jsonLd: webAppJsonLd,
      });
    });
  }

  // Regions (unique countries from masterSkillList)
  const seenRegions = new Set<string>();
  for (const skill of (computed.masterSkillList || []) as SkillData[]) {
    const country = String(skill.country || "").trim();
    if (!country || country === "UNKNOWN") continue;
    const upper = country.toUpperCase();
    if (seenRegions.has(upper)) continue;
    seenRegions.add(upper);

    const countrySkills = (computed.masterSkillList || []).filter(
      (s) => String(s.country || "").trim().toUpperCase() === upper,
    );
    const sends = countrySkills.reduce(
      (sum, s) => sum + Number(s.totalAllTimeRuns || 0),
      0,
    );
    const flagInfo = fixCountryEntity(upper, "");
    const title = `${flagInfo.flag && flagInfo.flag !== "🏳️" ? `${flagInfo.flag} ` : ""}${upper} — APEX SKILL RUN`;
    const desc = `CHALLENGES: ${countrySkills.length} | SENDS: ${Math.round(sends)} | APEX SKILL RUN`;

    jobs.push({
      routePath: `/regions/${encodeURIComponent(upper)}`,
      ogFileName: `regions-${safeRouteSegment(upper.toLowerCase())}.png`,
      title,
      description: desc,
      stats: [
        { value: String(countrySkills.length), label: "CHALLENGES" },
        { value: String(Math.round(sends)), label: "SENDS" },
      ],
      jsonLd: webAppJsonLd,
    });
  }

  // Update root index.html with home metadata + WebApp JSON-LD
  const homeOgUrl = `${SITE_ORIGIN}/og/home.png`;
  const rootHtml = injectMetaTags(baseHtml, {
    title: "Apex Skill Run",
    description: `Global skill parkour leaderboards, ${totalChallenges} verified challenges, and ${totalPlayers} players across ${totalCountries} countries.`,
    canonicalUrl: `${SITE_ORIGIN}/`,
    ogImageUrl: homeOgUrl,
    jsonLd: webAppJsonLd,
  });
  await fs.writeFile(baseHtmlPath, rootHtml, "utf-8");

  // Render static OG cards & HTML files in a controlled pool
  let renderedOgCount = 0;
  let renderedHtmlCount = 0;

  await runPool(jobs, OG_CONCURRENCY, async (job) => {
    const ogOutPath = path.join(DIST_DIR, "og", job.ogFileName);
    const ogUrl = `${SITE_ORIGIN}/og/${job.ogFileName}`;
    try {
      await renderOgPng(ogOutPath, job.title, job.description, job.stats, job.coords);
      renderedOgCount++;
    } catch (err) {
      console.warn(`[prerender] OG render fallback for ${job.routePath}:`, err);
    }

    const html = injectMetaTags(baseHtml, {
      title: job.title,
      description: job.description,
      canonicalUrl: `${SITE_ORIGIN}${job.routePath}`,
      ogImageUrl: ogUrl,
      ogType: job.ogType || "website",
      jsonLd: job.jsonLd || webAppJsonLd,
    });

    // Write both clean directory index (/players/slug/index.html)
    const relDir = job.routePath
      .replace(/^\/+/, "")
      .split("/")
      .map((seg) => decodeURIComponent(seg))
      .join(path.sep);
    const outHtmlPath = path.join(DIST_DIR, relDir, "index.html");
    await fs.mkdir(path.dirname(outHtmlPath), { recursive: true });
    await fs.writeFile(outHtmlPath, html, "utf-8");
    renderedHtmlCount++;
  });

  // Write sitemap.xml
  const sitemapUrls = [
    `${SITE_ORIGIN}/`,
    ...jobs.map((j) => `${SITE_ORIGIN}${j.routePath}`),
  ];
  const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sitemapUrls
    .map((u) => `  <url><loc>${u.replace(/&/g, "&amp;")}</loc></url>`)
    .join("\n")}\n</urlset>\n`;
  await fs.writeFile(path.join(DIST_DIR, "sitemap.xml"), sitemapXml, "utf-8");

  console.log(
    `[prerender] Done! Generated ${renderedHtmlCount} static HTML pages, ${renderedOgCount} OG PNG cards, snapshot.json, and sitemap.xml.`,
  );
}

main().catch((err) => {
  console.error("[prerender] Fatal error:", err);
  process.exit(1);
});
