import { getSkillTierConfig, parseCalendarDate } from "./asr-utils";

export type StoryCardOutcome = "shared" | "downloaded" | "cancelled" | "failed";

export interface StoryTierBreakdown {
  apex: number;
  hard: number;
  solid: number;
  core: number;
  entry: number;
}

export interface PlayerStoryCardPayload {
  name: string;
  slug: string;
  flags?: string;
  location?: string;
  genderLabel?: "MEN" | "WOMEN";
  division: "all-time" | "2026";
  focus?: "player" | "setter";
  rank: number | string;
  rating: number;
  pts: number;
  sends: number;
  challenges: number;
  firstSends: number;
  tierCounts: StoryTierBreakdown;
  topItems?: Array<{ name: string; lvl: number; sub?: string }>;
  setterLevel?: number | string | null;
  sets?: number;
  leads?: number;
  assists?: number;
  impact?: number;
  contributionScore?: number;
}

export interface ChallengeStoryCardPayload {
  name: string;
  slug: string;
  flags?: string;
  location?: string;
  division: "all-time" | "2026";
  lvl: number;
  lengthM?: number | null;
  elevationM?: number | null;
  type?: string | null;
  textures?: string | null;
  dateSet?: string | null;
  sends: number;
  menSends: number;
  womenSends: number;
  firstSender?: string | null;
  leadSetters?: string | null;
  medianSenderRating?: number | null;
}

interface TierCardPalette {
  id: string;
  label: string;
  accent: string;
  border: string;
  bg: string;
  glowRgba: string;
}

const TIER_PALETTES: Record<string, TierCardPalette> = {
  apex: {
    id: "apex",
    label: "APEX",
    accent: "#a855f7",
    border: "#9333ea",
    bg: "#190d29",
    glowRgba: "rgba(168, 85, 247, 0.16)",
  },
  hard: {
    id: "hard",
    label: "HARD",
    accent: "#f43f5e",
    border: "#e11d48",
    bg: "#260c14",
    glowRgba: "rgba(244, 63, 94, 0.15)",
  },
  solid: {
    id: "solid",
    label: "SOLID",
    accent: "#f59e0b",
    border: "#d97706",
    bg: "#261908",
    glowRgba: "rgba(245, 158, 11, 0.14)",
  },
  core: {
    id: "core",
    label: "CORE",
    accent: "#0ea5e9",
    border: "#0284c7",
    bg: "#081e2b",
    glowRgba: "rgba(14, 165, 233, 0.14)",
  },
  entry: {
    id: "entry",
    label: "ENTRY",
    accent: "#10b981",
    border: "#059669",
    bg: "#072319",
    glowRgba: "rgba(16, 185, 129, 0.14)",
  },
  unrated: {
    id: "unrated",
    label: "UNRATED",
    accent: "#a1a1aa",
    border: "#3f3f46",
    bg: "#121215",
    glowRgba: "rgba(161, 161, 170, 0.10)",
  },
};

export function getStoryTierPalette(lvlOrRating: number): TierCardPalette {
  const rounded = Math.round(Number(lvlOrRating) || 0);
  if (rounded <= 0) return TIER_PALETTES.unrated;
  const cfg = getSkillTierConfig(rounded);
  const tierKey = String(cfg.tierName || "").toLowerCase();
  return TIER_PALETTES[tierKey] || TIER_PALETTES.unrated;
}

export function computeTierBreakdownFromScores(scores: number[]): StoryTierBreakdown {
  const counts: StoryTierBreakdown = {
    apex: 0,
    hard: 0,
    solid: 0,
    core: 0,
    entry: 0,
  };
  for (const raw of scores) {
    const lvl = Math.round(Number(raw) || 0);
    if (lvl >= 80) counts.apex += 1;
    else if (lvl >= 60) counts.hard += 1;
    else if (lvl >= 40) counts.solid += 1;
    else if (lvl >= 20) counts.core += 1;
    else if (lvl >= 1) counts.entry += 1;
  }
  return counts;
}

/**
 * Enforces First Send Protection (AGENTS.md §4):
 * If a Challenge has ANY undated legacy send, no later dated send may claim "1st Send".
 */
export function resolveProtectedFirstSender(
  runs: Array<{ date?: string | null; athlete?: string; name?: string; pKey?: string }>,
): string | null {
  if (!Array.isArray(runs) || runs.length === 0) return null;
  const hasUndated = runs.some((r) => !parseCalendarDate(String(r?.date || "")));
  if (hasUndated) return null;

  const dated = runs
    .map((r) => ({
      rec: r,
      ts: parseCalendarDate(String(r?.date || ""))?.getTime() ?? NaN,
    }))
    .filter((x) => Number.isFinite(x.ts))
    .sort((a, b) => a.ts - b.ts);

  if (dated.length === 0) return null;
  const earliestTs = dated[0].ts;
  const names = Array.from(
    new Set(
      dated
        .filter((x) => x.ts === earliestTs)
        .map((x) => String(x.rec.athlete || x.rec.name || x.rec.pKey || "").trim())
        .filter(Boolean),
    ),
  );
  if (names.length === 0) return null;
  return names.length <= 2 ? names.join(" & ") : `${names[0]} +${names.length - 1}`;
}

export function buildPlayerStoryCardSummary(payload: PlayerStoryCardPayload) {
  const isSetter = payload.focus === "setter" && (payload.sets || 0) > 0;
  const divisionLabel = payload.division === "2026" ? "2026" : "ALL-TIME";
  const rankDisplay =
    payload.rank === "UR" || !payload.rank ? "UR" : `#${payload.rank}`;
  const canonicalUrl = isSetter
    ? `apexskillrun.com/setters/${payload.slug}`
    : `apexskillrun.com/players/${payload.slug}`;

  return {
    brand: "APEX SKILL RUN",
    kicker: isSetter
      ? "SETTER IMPACT RECORD"
      : `PLAYER RECORD · ${divisionLabel}`,
    badge: isSetter
      ? payload.setterLevel
        ? `CERTIFIED L${payload.setterLevel}`
        : "SETTER"
      : rankDisplay === "UR"
        ? "UNRANKED"
        : `RANK ${rankDisplay}`,
    heroPrimaryLabel: isSetter ? "COMMUNITY IMPACT" : "RATING",
    heroPrimaryValue: isSetter
      ? String(Math.round(payload.impact || 0))
      : Number(payload.rating || 0).toFixed(2),
    heroSecondaryLabel: isSetter ? "CHALLENGES SET" : "RANK",
    heroSecondaryValue: isSetter ? String(Math.round(payload.sets || 0)) : rankDisplay,
    kpis: isSetter
      ? [
          { label: "SETS", value: String(Math.round(payload.sets || 0)) },
          { label: "LEADS", value: String(Math.round(payload.leads || 0)) },
          { label: "ASSISTS", value: String(Math.round(payload.assists || 0)) },
          {
            label: "COINS",
            value: Number(payload.contributionScore || 0).toFixed(2),
          },
        ]
      : [
          { label: "POINTS", value: Number(payload.pts || 0).toFixed(2) },
          { label: "CHALLENGES", value: String(Math.round(payload.challenges || 0)) },
          { label: "SENDS", value: String(Math.round(payload.sends || 0)) },
          { label: "1ST SENDS", value: String(Math.round(payload.firstSends || 0)) },
        ],
    canonicalUrl,
    isCommercialFree: true as const,
  };
}

export function buildChallengeStoryCardSummary(payload: ChallengeStoryCardPayload) {
  const lvlInt = Math.max(0, Math.round(Number(payload.lvl) || 0));
  const pal = getStoryTierPalette(lvlInt);
  const divisionLabel = payload.division === "2026" ? "2026" : "ALL-TIME";
  const lengthValue =
    typeof payload.lengthM === "number" && payload.lengthM > 0
      ? `${Math.round(payload.lengthM)}m`
      : "—";
  const elevInt =
    typeof payload.elevationM === "number" && Number.isFinite(payload.elevationM)
      ? Math.round(payload.elevationM)
      : null;
  const elevationValue =
    elevInt !== null ? `${elevInt > 0 ? `+${elevInt}` : elevInt}m` : "—";
  const medianValue =
    typeof payload.medianSenderRating === "number" && payload.medianSenderRating > 0
      ? payload.medianSenderRating.toFixed(2)
      : "—";

  return {
    brand: "APEX SKILL RUN",
    kicker: `CHALLENGE RECORD · ${divisionLabel}`,
    tierPalette: pal,
    lvlLabel: lvlInt > 0 ? `LVL ${lvlInt}` : "UNRATED",
    tierBadge: lvlInt > 0 ? `${pal.label} TIER` : "UNRATED",
    kpis: [
      { label: "SENDS", value: String(Math.round(payload.sends || 0)) },
      { label: "LENGTH", value: lengthValue },
      { label: "ELEVATION", value: elevationValue },
      { label: "MEDIAN RATING", value: medianValue },
    ],
    canonicalUrl: `apexskillrun.com/challenges/${payload.slug}`,
  };
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function fillAndStrokeCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  bg: string,
  border: string,
  lineWidth = 2,
): void {
  drawRoundedRect(ctx, x, y, w, h, r);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = border;
  ctx.stroke();
}

function truncateCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let trimmed = text;
  while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  return `${trimmed.trimEnd()}…`;
}

async function waitForFontsReady(timeoutMs = 1500): Promise<void> {
  if (typeof document === "undefined" || !("fonts" in document)) return;
  try {
    await Promise.race([
      document.fonts.ready,
      new Promise<void>((resolve) => window.setTimeout(resolve, timeoutMs)),
    ]);
  } catch {
    // ignore font load timeout
  }
}

function drawCardShell(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  glowRgba: string,
  kicker: string,
  rightBadgeText: string,
  rightBadgeAccent: string,
  rightBadgeBg: string,
  rightBadgeBorder: string,
) {
  ctx.fillStyle = "#030303";
  ctx.fillRect(0, 0, W, H);

  const glow = ctx.createRadialGradient(W * 0.5, 160, 40, W * 0.5, 220, 740);
  glow.addColorStop(0, glowRgba);
  glow.addColorStop(1, "rgba(3, 3, 3, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, 920);

  const cardX = 56;
  const cardY = 80;
  const cardW = W - cardX * 2;
  const cardH = H - cardY * 2;
  fillAndStrokeCard(ctx, cardX, cardY, cardW, cardH, 40, "#09090b", "#27272a", 2);

  const padX = cardX + 64;
  const innerW = cardW - 128;

  ctx.textBaseline = "alphabetic";
  ctx.font = '700 28px "Space Grotesk", system-ui, sans-serif';
  ctx.fillStyle = "#ffffff";
  ctx.fillText("APEX SKILL RUN", padX, cardY + 84);

  ctx.font = '600 18px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillStyle = "#71717a";
  ctx.fillText(kicker, padX, cardY + 118);

  ctx.font = '700 18px "JetBrains Mono", ui-monospace, monospace';
  const badgeW = ctx.measureText(rightBadgeText).width + 44;
  const badgeX = cardX + cardW - 64 - badgeW;
  const badgeY = cardY + 56;
  fillAndStrokeCard(
    ctx,
    badgeX,
    badgeY,
    badgeW,
    52,
    14,
    rightBadgeBg,
    rightBadgeBorder,
    2,
  );
  ctx.fillStyle = rightBadgeAccent;
  ctx.fillText(rightBadgeText, badgeX + 22, badgeY + 33);

  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, cardY + 154);
  ctx.lineTo(padX + innerW, cardY + 154);
  ctx.stroke();

  return { cardX, cardY, cardW, cardH, padX, innerW };
}

function drawCardFooter(
  ctx: CanvasRenderingContext2D,
  padX: number,
  innerW: number,
  cardY: number,
  cardH: number,
  canonicalUrl: string,
  accentHex: string,
) {
  const dividerY = cardY + cardH - 126;
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, dividerY);
  ctx.lineTo(padX + innerW, dividerY);
  ctx.stroke();

  const textY = cardY + cardH - 56;
  const motto = "PASS OR FAIL";
  ctx.font = '700 20px "Space Grotesk", system-ui, sans-serif';
  const mottoW = ctx.measureText(motto).width;
  ctx.fillStyle = accentHex;
  ctx.fillText(motto, padX + innerW - mottoW, textY);

  ctx.font = '600 21px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillStyle = "#e4e4e7";
  ctx.fillText(truncateCanvasText(ctx, canonicalUrl, innerW - mottoW - 32), padX, textY);
}

export async function renderPlayerStoryCardBlob(
  payload: PlayerStoryCardPayload,
): Promise<Blob | null> {
  if (typeof document === "undefined") return null;
  await waitForFontsReady();

  const W = 1080;
  const H = 1920;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const summary = buildPlayerStoryCardSummary(payload);
  const isSetter = payload.focus === "setter" && (payload.sets || 0) > 0;
  const ratingPalette = isSetter
    ? TIER_PALETTES.apex
    : getStoryTierPalette(payload.rating > 0 ? payload.rating : 80);

  const { cardY, cardH, padX, innerW } = drawCardShell(
    ctx,
    W,
    H,
    ratingPalette.glowRgba,
    summary.kicker,
    summary.badge,
    "#d8b4fe",
    "#190d29",
    "#7e22ce",
  );

  // Identity block
  const cleanFlags = String(payload.flags || "").trim();
  const titleLine = cleanFlags
    ? `${cleanFlags}  ${payload.name.toUpperCase()}`
    : payload.name.toUpperCase();
  let nameSize = 66;
  ctx.font = `700 ${nameSize}px "Space Grotesk", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
  while (nameSize > 40 && ctx.measureText(titleLine).width > innerW) {
    nameSize -= 4;
    ctx.font = `700 ${nameSize}px "Space Grotesk", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
  }
  ctx.fillStyle = "#ffffff";
  ctx.fillText(truncateCanvasText(ctx, titleLine, innerW), padX, cardY + 246);

  const subParts = [
    payload.location && payload.location !== "UNKNOWN" ? payload.location : null,
    payload.genderLabel || null,
    payload.division === "2026" ? "2026 SEASON" : "ALL-TIME DIVISION",
  ].filter(Boolean);
  ctx.font = '500 24px "Inter", system-ui, sans-serif';
  ctx.fillStyle = "#a1a1aa";
  ctx.fillText(
    truncateCanvasText(ctx, subParts.join("  ·  "), innerW),
    padX,
    cardY + 296,
  );

  // Hero split: Rating/Impact (left) + Rank/Sets (right)
  const heroY = cardY + 344;
  const heroH = 256;
  const leftW = 524;
  const rightW = innerW - leftW - 24;

  fillAndStrokeCard(
    ctx,
    padX,
    heroY,
    leftW,
    heroH,
    28,
    ratingPalette.bg,
    ratingPalette.border,
    2.5,
  );
  ctx.font = '700 20px "Space Grotesk", system-ui, sans-serif';
  ctx.fillStyle = "#d4d4d8";
  ctx.fillText(summary.heroPrimaryLabel, padX + 36, heroY + 54);

  ctx.font = '700 90px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillStyle = "#ffffff";
  ctx.fillText(summary.heroPrimaryValue, padX + 36, heroY + 166);

  ctx.font = '600 18px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillStyle = ratingPalette.accent;
  ctx.fillText(
    isSetter ? "VERIFIED COMMUNITY SENDS" : "MEAN OF TOP 10 CHALLENGES",
    padX + 36,
    heroY + 216,
  );

  const rightX = padX + leftW + 24;
  fillAndStrokeCard(ctx, rightX, heroY, rightW, heroH, 28, "#111114", "#27272a", 2);
  ctx.font = '700 20px "Space Grotesk", system-ui, sans-serif';
  ctx.fillStyle = "#a1a1aa";
  ctx.fillText(summary.heroSecondaryLabel, rightX + 32, heroY + 54);

  ctx.font = '700 76px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillStyle = summary.heroSecondaryValue === "UR" ? "#71717a" : "#c084fc";
  ctx.fillText(
    truncateCanvasText(ctx, summary.heroSecondaryValue, rightW - 64),
    rightX + 32,
    heroY + 162,
  );

  ctx.font = '600 17px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillStyle = "#71717a";
  ctx.fillText(
    isSetter
      ? payload.setterLevel
        ? `LEVEL ${payload.setterLevel} SETTER`
        : "COURSE ARCHITECT"
      : summary.heroSecondaryValue === "UR"
        ? "3+ TO QUALIFY"
        : "QUALIFIED",
    rightX + 32,
    heroY + 216,
  );

  // 4-Column KPI Row
  const kpiY = heroY + heroH + 28;
  const kpiH = 166;
  const kpiGap = 18;
  const kpiW = (innerW - kpiGap * 3) / 4;
  summary.kpis.forEach((kpi, idx) => {
    const kx = padX + idx * (kpiW + kpiGap);
    fillAndStrokeCard(ctx, kx, kpiY, kpiW, kpiH, 22, "#111114", "#27272a", 1.5);
    ctx.font = '700 17px "Space Grotesk", system-ui, sans-serif';
    ctx.fillStyle = "#71717a";
    ctx.fillText(kpi.label, kx + 24, kpiY + 50);

    let valSize = 42;
    ctx.font = `700 ${valSize}px "JetBrains Mono", ui-monospace, monospace`;
    while (valSize > 26 && ctx.measureText(kpi.value).width > kpiW - 48) {
      valSize -= 3;
      ctx.font = `700 ${valSize}px "JetBrains Mono", ui-monospace, monospace`;
    }
    ctx.fillStyle = "#f4f4f5";
    ctx.fillText(kpi.value, kx + 24, kpiY + 124);
  });

  // 5-Tier Breakdown Card
  const tierY = kpiY + kpiH + 28;
  const tierH = 224;
  fillAndStrokeCard(ctx, padX, tierY, innerW, tierH, 26, "#111114", "#27272a", 2);
  ctx.font = '700 20px "Space Grotesk", system-ui, sans-serif';
  ctx.fillStyle = "#d4d4d8";
  ctx.fillText(
    isSetter ? "SETTER TIER DISTRIBUTION" : "CHALLENGE TIER DISTRIBUTION",
    padX + 36,
    tierY + 50,
  );

  const tierSpec = [
    { label: "APEX", count: payload.tierCounts.apex, hex: "#a855f7" },
    { label: "HARD", count: payload.tierCounts.hard, hex: "#f43f5e" },
    { label: "SOLID", count: payload.tierCounts.solid, hex: "#f59e0b" },
    { label: "CORE", count: payload.tierCounts.core, hex: "#0ea5e9" },
    { label: "ENTRY", count: payload.tierCounts.entry, hex: "#10b981" },
  ];
  const totalTierCount = tierSpec.reduce((s, t) => s + t.count, 0);

  const barX = padX + 36;
  const barY = tierY + 76;
  const barW = innerW - 72;
  drawRoundedRect(ctx, barX, barY, barW, 18, 9);
  ctx.fillStyle = "rgba(255,255,255,0.07)";
  ctx.fill();

  if (totalTierCount > 0) {
    let cursorX = barX;
    const nonZero = tierSpec.filter((t) => t.count > 0);
    nonZero.forEach((seg, idx) => {
      const segW =
        idx === nonZero.length - 1
          ? barX + barW - cursorX
          : Math.max(12, Math.round((seg.count / totalTierCount) * barW));
      drawRoundedRect(ctx, cursorX, barY, Math.max(8, segW - 4), 18, 6);
      ctx.fillStyle = seg.hex;
      ctx.fill();
      cursorX += segW;
    });
  }

  const tierColW = barW / 5;
  tierSpec.forEach((t, idx) => {
    const tx = barX + idx * tierColW;
    ctx.beginPath();
    ctx.arc(tx + 8, tierY + 132, 6, 0, Math.PI * 2);
    ctx.fillStyle = t.hex;
    ctx.fill();

    ctx.font = '700 16px "Space Grotesk", system-ui, sans-serif';
    ctx.fillStyle = "#a1a1aa";
    ctx.fillText(t.label, tx + 22, tierY + 138);

    ctx.font = '700 34px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillStyle = t.count > 0 ? "#ffffff" : "#52525b";
    ctx.fillText(String(t.count), tx, tierY + 188);
  });

  // Top Verified Sends / Sets List Card
  const listY = tierY + tierH + 28;
  const listH = 380;
  fillAndStrokeCard(ctx, padX, listY, innerW, listH, 26, "#111114", "#27272a", 2);
  ctx.font = '700 20px "Space Grotesk", system-ui, sans-serif';
  ctx.fillStyle = "#d4d4d8";
  ctx.fillText(
    isSetter ? "SIGNATURE CHALLENGES SET" : "HIGHEST-RATED VERIFIED SENDS",
    padX + 36,
    listY + 52,
  );

  const items = (payload.topItems || []).slice(0, 3);
  if (items.length === 0) {
    ctx.font = '500 24px "Inter", system-ui, sans-serif';
    ctx.fillStyle = "#71717a";
    ctx.fillText(
      "Complete clean video sends to populate your public record.",
      padX + 36,
      listY + 195,
    );
  } else {
    items.forEach((item, idx) => {
      const ry = listY + 84 + idx * 92;
      if (idx > 0) {
        ctx.strokeStyle = "rgba(255,255,255,0.06)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padX + 36, ry);
        ctx.lineTo(padX + innerW - 36, ry);
        ctx.stroke();
      }
      const pal = getStoryTierPalette(item.lvl);
      const lvlTxt = item.lvl > 0 ? `LVL ${Math.round(item.lvl)}` : "UNRATED";
      ctx.font = '700 22px "JetBrains Mono", ui-monospace, monospace';
      const lvlW = ctx.measureText(lvlTxt).width;

      ctx.beginPath();
      ctx.arc(padX + 46, ry + 46, 8, 0, Math.PI * 2);
      ctx.fillStyle = pal.accent;
      ctx.fill();

      ctx.font = '700 28px "Space Grotesk", system-ui, sans-serif';
      ctx.fillStyle = "#f4f4f5";
      ctx.fillText(
        truncateCanvasText(ctx, item.name.toUpperCase(), innerW - 140 - lvlW),
        padX + 68,
        ry + 55,
      );

      ctx.font = '700 22px "JetBrains Mono", ui-monospace, monospace';
      ctx.fillStyle = pal.accent;
      ctx.fillText(lvlTxt, padX + innerW - 36 - lvlW, ry + 54);
    });
  }

  drawCardFooter(
    ctx,
    padX,
    innerW,
    cardY,
    cardH,
    summary.canonicalUrl,
    "#a855f7",
  );

  return new Promise<Blob | null>((resolve) => {
    canvas.toBlob((blob) => resolve(blob), "image/png");
  });
}

export async function renderChallengeStoryCardBlob(
  payload: ChallengeStoryCardPayload,
): Promise<Blob | null> {
  if (typeof document === "undefined") return null;
  await waitForFontsReady();

  const W = 1080;
  const H = 1920;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const summary = buildChallengeStoryCardSummary(payload);
  const pal = summary.tierPalette;
  const lvlInt = Math.max(0, Math.round(Number(payload.lvl) || 0));

  const { cardY, cardH, padX, innerW } = drawCardShell(
    ctx,
    W,
    H,
    pal.glowRgba,
    summary.kicker,
    summary.tierBadge,
    pal.accent,
    pal.bg,
    pal.border,
  );

  // Challenge Title & Location
  const cleanFlags = String(payload.flags || "").trim();
  const titleLine = cleanFlags
    ? `${cleanFlags}  ${payload.name.toUpperCase()}`
    : payload.name.toUpperCase();
  let nameSize = 64;
  ctx.font = `700 ${nameSize}px "Space Grotesk", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
  while (nameSize > 38 && ctx.measureText(titleLine).width > innerW) {
    nameSize -= 4;
    ctx.font = `700 ${nameSize}px "Space Grotesk", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
  }
  ctx.fillStyle = "#ffffff";
  ctx.fillText(truncateCanvasText(ctx, titleLine, innerW), padX, cardY + 246);

  const locationLine =
    payload.location && payload.location !== "UNKNOWN"
      ? payload.location
      : "Outdoor Digital Landmark";
  ctx.font = '500 24px "Inter", system-ui, sans-serif';
  ctx.fillStyle = "#a1a1aa";
  ctx.fillText(truncateCanvasText(ctx, locationLine, innerW), padX, cardY + 296);

  // Hero Level Card
  const heroY = cardY + 344;
  const heroH = 264;
  fillAndStrokeCard(ctx, padX, heroY, innerW, heroH, 28, pal.bg, pal.border, 2.5);

  ctx.font = '700 20px "Space Grotesk", system-ui, sans-serif';
  ctx.fillStyle = "#d4d4d8";
  ctx.fillText("ASSIGNED DIFFICULTY", padX + 36, heroY + 56);

  const scaleNote = "1–100 SCALE";
  ctx.font = '600 18px "JetBrains Mono", ui-monospace, monospace';
  const noteW = ctx.measureText(scaleNote).width;
  ctx.fillStyle = pal.accent;
  ctx.fillText(scaleNote, padX + innerW - 36 - noteW, heroY + 56);

  ctx.font = '700 94px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillStyle = "#ffffff";
  ctx.fillText(summary.lvlLabel, padX + 36, heroY + 168);

  const barX = padX + 36;
  const barY = heroY + 206;
  const barW = innerW - 72;
  drawRoundedRect(ctx, barX, barY, barW, 14, 7);
  ctx.fillStyle = "rgba(255,255,255,0.08)";
  ctx.fill();
  if (lvlInt > 0) {
    const fillW = Math.max(18, Math.round((Math.min(100, lvlInt) / 100) * barW));
    drawRoundedRect(ctx, barX, barY, fillW, 14, 7);
    ctx.fillStyle = pal.accent;
    ctx.fill();
  }

  // 4-Column Spec Row
  const kpiY = heroY + heroH + 28;
  const kpiH = 166;
  const kpiGap = 18;
  const kpiW = (innerW - kpiGap * 3) / 4;
  summary.kpis.forEach((kpi, idx) => {
    const kx = padX + idx * (kpiW + kpiGap);
    fillAndStrokeCard(ctx, kx, kpiY, kpiW, kpiH, 22, "#111114", "#27272a", 1.5);
    ctx.font = '700 16px "Space Grotesk", system-ui, sans-serif';
    ctx.fillStyle = "#71717a";
    ctx.fillText(kpi.label, kx + 22, kpiY + 50);

    let valSize = 42;
    ctx.font = `700 ${valSize}px "JetBrains Mono", ui-monospace, monospace`;
    while (valSize > 26 && ctx.measureText(kpi.value).width > kpiW - 44) {
      valSize -= 3;
      ctx.font = `700 ${valSize}px "JetBrains Mono", ui-monospace, monospace`;
    }
    ctx.fillStyle = "#f4f4f5";
    ctx.fillText(kpi.value, kx + 22, kpiY + 124);
  });

  // Course Surface & Setter Metadata Card
  const metaY = kpiY + kpiH + 28;
  const metaH = 290;
  fillAndStrokeCard(ctx, padX, metaY, innerW, metaH, 26, "#111114", "#27272a", 2);

  const surfaceParts = [
    payload.type ? String(payload.type).trim() : "Standard",
    payload.textures ? String(payload.textures).trim() : null,
  ].filter(Boolean);

  const metaRows = [
    { label: "SURFACES & STYLE", value: surfaceParts.join("  ·  ") },
    {
      label: "LEAD SETTER",
      value: payload.leadSetters ? String(payload.leadSetters).trim() : "Community",
    },
    {
      label: "DATE SET",
      value: payload.dateSet ? String(payload.dateSet).trim() : "Legacy Landmark",
    },
  ];

  metaRows.forEach((row, idx) => {
    const ry = metaY + 32 + idx * 84;
    if (idx > 0) {
      ctx.strokeStyle = "rgba(255,255,255,0.06)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padX + 36, ry - 14);
      ctx.lineTo(padX + innerW - 36, ry - 14);
      ctx.stroke();
    }
    ctx.font = '700 17px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillStyle = "#71717a";
    ctx.fillText(row.label, padX + 36, ry + 26);

    ctx.font = '700 25px "Space Grotesk", system-ui, sans-serif';
    const valTxt = truncateCanvasText(ctx, row.value.toUpperCase(), innerW - 320);
    const valW = ctx.measureText(valTxt).width;
    ctx.fillStyle = "#f4f4f5";
    ctx.fillText(valTxt, padX + innerW - 36 - valW, ry + 28);
  });

  // Verification & First Send Card
  const verY = metaY + metaH + 28;
  const verH = 294;
  fillAndStrokeCard(ctx, padX, verY, innerW, verH, 26, "#111114", "#27272a", 2);

  ctx.font = '700 20px "Space Grotesk", system-ui, sans-serif';
  ctx.fillStyle = "#d4d4d8";
  ctx.fillText("COMMUNITY VERIFICATION", padX + 36, verY + 54);

  ctx.font = '700 32px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillStyle = "#ffffff";
  ctx.fillText(
    `${Math.round(payload.menSends || 0)} MEN  ·  ${Math.round(payload.womenSends || 0)} WOMEN`,
    padX + 36,
    verY + 124,
  );

  ctx.strokeStyle = "rgba(255,255,255,0.06)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padX + 36, verY + 162);
  ctx.lineTo(padX + innerW - 36, verY + 162);
  ctx.stroke();

  ctx.font = '700 17px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillStyle = "#71717a";
  ctx.fillText("1ST VERIFIED SEND", padX + 36, verY + 206);

  const firstTxt = payload.firstSender
    ? payload.firstSender.toUpperCase()
    : payload.sends > 0
      ? "LEGACY ARCHIVE"
      : "UNCLAIMED — OPEN FOR 1ST SEND";
  ctx.font = '700 28px "Space Grotesk", system-ui, sans-serif';
  ctx.fillStyle = payload.firstSender ? pal.accent : "#a1a1aa";
  ctx.fillText(truncateCanvasText(ctx, firstTxt, innerW - 72), padX + 36, verY + 252);

  drawCardFooter(
    ctx,
    padX,
    innerW,
    cardY,
    cardH,
    summary.canonicalUrl,
    pal.accent,
  );

  return new Promise<Blob | null>((resolve) => {
    canvas.toBlob((blob) => resolve(blob), "image/png");
  });
}

async function shareOrDownloadBlob(
  blob: Blob | null,
  filename: string,
  shareTitle: string,
): Promise<StoryCardOutcome> {
  if (!blob) return "failed";

  const isCoarsePointer =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: coarse)").matches;

  if (
    isCoarsePointer &&
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    typeof File === "function"
  ) {
    try {
      const file = new File([blob], filename, { type: "image/png" });
      const canShareFiles =
        typeof navigator.canShare === "function" &&
        navigator.canShare({ files: [file] });
      if (canShareFiles) {
        await navigator.share({
          title: shareTitle,
          files: [file],
        });
        return "shared";
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return "cancelled";
      }
      if (err instanceof Error && err.name === "AbortError") {
        return "cancelled";
      }
      // Fall through to direct download
    }
  }

  try {
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = filename;
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
    return "downloaded";
  } catch {
    return "failed";
  }
}

export async function shareOrDownloadPlayerStoryCard(
  payload: PlayerStoryCardPayload,
): Promise<StoryCardOutcome> {
  const blob = await renderPlayerStoryCardBlob(payload);
  const suffix = payload.focus === "setter" ? "setter" : payload.division;
  return shareOrDownloadBlob(
    blob,
    `asr-player-${payload.slug || "card"}-${suffix}.png`,
    `${payload.name} — APEX SKILL RUN`,
  );
}

export async function shareOrDownloadChallengeStoryCard(
  payload: ChallengeStoryCardPayload,
): Promise<StoryCardOutcome> {
  const blob = await renderChallengeStoryCardBlob(payload);
  return shareOrDownloadBlob(
    blob,
    `asr-challenge-${payload.slug || "card"}.png`,
    `${payload.name} — APEX SKILL RUN`,
  );
}
