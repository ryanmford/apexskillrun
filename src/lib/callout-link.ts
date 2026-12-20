import { createSlug } from "./asr-utils.ts";

export interface CalloutPayload {
  callerName: string;
  lvl: number | null;
}

const MAX_CALLER_NAME_LEN = 64;

/**
 * Strips control characters, collapses whitespace, and caps length for safe URL display.
 */
export function sanitizeCalloutName(raw: string | null | undefined): string {
  if (!raw) return "";
  const cleaned = String(raw)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  return cleaned.slice(0, MAX_CALLER_NAME_LEN);
}

/**
 * Parses `?callout=<player>&lvl=<1..100>` from a URLSearchParams instance.
 * Uses `callout` (never `challenge`) so it never collides with `/submit?challenge=<slug>`.
 */
export function parseCalloutParams(
  searchParams: URLSearchParams | null | undefined,
): CalloutPayload | null {
  if (!searchParams) return null;
  const rawCaller = searchParams.get("callout");
  const callerName = sanitizeCalloutName(rawCaller);
  if (!callerName) return null;

  const rawLvl = searchParams.get("lvl");
  let lvl: number | null = null;
  if (rawLvl !== null && rawLvl.trim() !== "") {
    const parsed = Math.round(Number(rawLvl));
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 100) {
      lvl = parsed;
    }
  }

  return { callerName, lvl };
}

/**
 * Builds a canonical shareable Challenge Callout deep link (`/challenges/<slug>?callout=...&lvl=...`).
 */
export function buildChallengeCalloutUrl(params: {
  challengeName: string;
  callerName?: string | null;
  lvl?: number | null;
  origin?: string;
}): string {
  const origin =
    params.origin ||
    (typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : "https://apexskillrun.com");
  const slug = createSlug(params.challengeName);
  const url = new URL(`/challenges/${slug}`, origin);
  const cleanCaller = sanitizeCalloutName(params.callerName) || "A player";
  url.searchParams.set("callout", cleanCaller);

  const lvlNum = Number(params.lvl ?? 0);
  if (Number.isFinite(lvlNum) && lvlNum >= 1 && lvlNum <= 100) {
    url.searchParams.set("lvl", String(Math.round(lvlNum)));
  }

  return url.toString();
}

/**
 * Builds direct, minimalist ASR callout share text paired with the callout URL.
 */
export function buildChallengeCalloutCopy(params: {
  challengeName: string;
  callerName?: string | null;
  lvl?: number | null;
}): string {
  const cleanCaller = sanitizeCalloutName(params.callerName);
  const challengeLabel = String(params.challengeName || "").trim().toUpperCase();
  const lvlNum = Number(params.lvl ?? 0);
  const lvlTag =
    Number.isFinite(lvlNum) && lvlNum >= 1 && lvlNum <= 100
      ? ` (LVL ${Math.round(lvlNum)})`
      : "";
  if (cleanCaller) {
    return `${cleanCaller} sent ${challengeLabel}${lvlTag}. Your turn.`;
  }
  return `Send ${challengeLabel}${lvlTag} on APEX SKILL RUN. Pass or fail.`;
}
