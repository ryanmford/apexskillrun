import React, { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { Play } from "lucide-react";
import {
  cn,
  getCombinedFlags,
  getSkillTierConfig,
  isPlaceholderPlayer,
  isSafeHttpUrl,
  normalizeCalendarDateString,
  normalizeName,
  parseCalendarDate,
  prefersReducedMotion,
} from "../../lib/asr-utils";
import {
  prefetchChallengeDetail,
  cancelPrefetchChallengeDetail,
  prefetchPlayerDetail,
  cancelPrefetchPlayerDetail,
} from "../../hooks/useASRData";
import { useHasOpenModal } from "../../hooks/useModalBehavior";
import { useAppStore } from "../../store/useAppStore";
import { useDataStore } from "../../store/useDataStore";
import type {
  FeedItem,
  PlayerProfile,
  SetterProfile,
  SkillData,
} from "../../types";

interface ASRLiveTickerProps {
  onEntityClick: (type: string, data: Record<string, unknown>) => void;
  onPlayVideo?: (url: string, title?: string) => void;
  theme: "light" | "dark";
  className?: string;
}

const MIN_LOOP_ITEMS = 20;
const MAX_UNIQUE_TICKER_ITEMS = 28;
const MAX_TICKER_CHALLENGES = 5;
const MAX_SENDS_PER_CHALLENGE_DAY = 3;
// Match directory-snapshot feed cap (60) so Phase-1 directory hydration and Phase-2 full hydration produce identical ticker items
const DIRECTORY_FEED_HORIZON = 60;
const JAM_CAP_FEED_THRESHOLD = 12;
const SCROLL_SPEED_PX_PER_SEC = 54;

const NEW_CHALLENGE_BADGE = {
  darkCls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/40",
  lightCls: "bg-emerald-500/10 text-emerald-700 border-emerald-500/35",
};

export interface TickerEntry {
  key: string;
  kind: "send" | "set";
  timestamp: number;
  timeString: string;
  personEntityType: "player" | "setter" | null;
  personPayload: Record<string, unknown> | null;
  personPrefetchKey: string;
  personFlag: string;
  personName: string;
  extraPersonCount: number;
  personTitle?: string;
  challengePayload: Record<string, unknown>;
  challengePrefetchKey: string;
  challengeFlag: string;
  challengeName: string;
  challengeScore: number | null;
  badgeText: string;
  badgeTitle: string;
  badgeDarkCls: string;
  badgeLightCls: string;
  videoUrl: string;
  videoModalTitle: string;
}

export interface BuildTickerEntriesInput {
  recentFeed: FeedItem[];
  masterSkillList?: SkillData[];
  cMet?: Record<string, SkillData>;
  atMet?: Record<string, PlayerProfile>;
  setterMet?: Record<string, SetterProfile>;
  settersWithImpact?: SetterProfile[];
}

function resolveChallengeScore(
  item: FeedItem | null,
  challenge: SkillData | undefined,
  cMet?: Record<string, SkillData>,
): number | null {
  const normKey = String(
    item?.skillName || challenge?.name || "",
  )
    .trim()
    .toUpperCase();
  const rawPoints = Number(
    challenge?.points ??
      cMet?.[normKey]?.points ??
      challenge?.difficulty ??
      cMet?.[normKey]?.difficulty ??
      0,
  );
  return Number.isFinite(rawPoints) && rawPoints > 0
    ? Math.round(rawPoints)
    : null;
}

function compareSendPriority(
  a: { item: FeedItem; originalIdx: number; score: number },
  b: { item: FeedItem; originalIdx: number; score: number },
): number {
  const aFirst = a.item.isCR || a.item.rank === 1 ? 1 : 0;
  const bFirst = b.item.isCR || b.item.rank === 1 ? 1 : 0;
  if (bFirst !== aFirst) return bFirst - aFirst;
  const aVid = isSafeHttpUrl(a.item.videoUrl) ? 1 : 0;
  const bVid = isSafeHttpUrl(b.item.videoUrl) ? 1 : 0;
  if (bVid !== aVid) return bVid - aVid;
  if (b.score !== a.score) return b.score - a.score;
  return a.originalIdx - b.originalIdx;
}

function curateFeedSendsForTicker(
  recentFeed: FeedItem[],
  challengeLookup: Map<string, SkillData>,
  cMet?: Record<string, SkillData>,
): FeedItem[] {
  if (recentFeed.length === 0) return [];

  const boundedFeed = recentFeed.slice(0, DIRECTORY_FEED_HORIZON);

  // 1. Deduplicate same-(day, player, challenge) attempts, keeping highest-priority send
  const bestBySession = new Map<
    string,
    { item: FeedItem; originalIdx: number; score: number }
  >();
  boundedFeed.forEach((item, originalIdx) => {
    const rawName = String(item.athlete?.name || item.name || "").trim();
    if (!rawName || isPlaceholderPlayer(rawName)) return;
    const dayKey = item.timeString || "LATEST";
    const playerKey = normalizeName(
      item.athlete?.pKey || rawName,
    );
    const challengeKey = String(item.skillName || item.challenge?.name || "")
      .trim()
      .toUpperCase();
    if (!challengeKey) return;
    const score =
      resolveChallengeScore(
        item,
        challengeLookup.get(challengeKey) || item.challenge,
        cMet,
      ) ?? 0;
    const sessionKey = `${dayKey}::${playerKey}::${challengeKey}`;
    const prev = bestBySession.get(sessionKey);
    const candidate = { item, originalIdx, score };
    if (!prev || compareSendPriority(candidate, prev) < 0) {
      bestBySession.set(sessionKey, candidate);
    }
  });

  const deduped = Array.from(bestBySession.values()).sort(
    (a, b) => a.originalIdx - b.originalIdx,
  );

  if (deduped.length <= JAM_CAP_FEED_THRESHOLD) {
    return deduped.map((e) => e.item);
  }

  // 2. Cap single-(day, challenge) jam bursts to top 3 highlights so one 25-send jam doesn't bury global challenges
  const groups = new Map<
    string,
    { item: FeedItem; originalIdx: number; score: number }[]
  >();
  deduped.forEach((entry, dedupIdx) => {
    const dayKey = entry.item.timeString || "LATEST";
    const challengeKey = String(
      entry.item.skillName || entry.item.challenge?.name || "",
    )
      .trim()
      .toUpperCase();
    const bucketKey = `${dayKey}::${challengeKey}`;
    const wrapped = { ...entry, originalIdx: dedupIdx };
    const existing = groups.get(bucketKey);
    if (existing) {
      existing.push(wrapped);
    } else {
      groups.set(bucketKey, [wrapped]);
    }
  });

  const keptIndices = new Set<number>();
  const overflowIndices: number[] = [];

  for (const groupEntries of groups.values()) {
    if (groupEntries.length <= MAX_SENDS_PER_CHALLENGE_DAY) {
      groupEntries.forEach((e) => keptIndices.add(e.originalIdx));
      continue;
    }
    const ranked = [...groupEntries].sort(compareSendPriority);
    ranked
      .slice(0, MAX_SENDS_PER_CHALLENGE_DAY)
      .forEach((e) => keptIndices.add(e.originalIdx));
    ranked
      .slice(MAX_SENDS_PER_CHALLENGE_DAY)
      .forEach((e) => overflowIndices.push(e.originalIdx));
  }

  // Backfill chronologically from overflow if jam capping drops unique items below JAM_CAP_FEED_THRESHOLD
  if (keptIndices.size < JAM_CAP_FEED_THRESHOLD) {
    overflowIndices.sort((a, b) => a - b);
    for (const idx of overflowIndices) {
      if (keptIndices.size >= JAM_CAP_FEED_THRESHOLD) break;
      keptIndices.add(idx);
    }
  }

  return deduped
    .filter((_, idx) => keptIndices.has(idx))
    .map((e) => e.item);
}

function mapSendToTickerEntry(
  item: FeedItem,
  idx: number,
  challengeLookup: Map<string, SkillData>,
  cMet?: Record<string, SkillData>,
  atMet?: Record<string, PlayerProfile>,
): TickerEntry {
  const rawPlayerName = String(
    item.athlete?.name || item.name || "UNKNOWN PLAYER",
  ).trim();
  const normPKey = normalizeName(item.athlete?.pKey || rawPlayerName);
  const resolvedAthlete = item.athlete || (normPKey ? atMet?.[normPKey] : undefined);
  // getCombinedFlags extracts valid regional-indicator emoji flags and strips fallback "🏳️"
  const athleteFlag = getCombinedFlags(resolvedAthlete).trim();
  const playerName = rawPlayerName.toUpperCase();

  const rawChallengeName = String(
    item.skillName || item.challenge?.name || "UNKNOWN CHALLENGE",
  ).trim();
  const normChallengeKey = rawChallengeName.toUpperCase();
  const fullChallenge =
    challengeLookup.get(normChallengeKey) || cMet?.[normChallengeKey];
  const resolvedChallenge: SkillData = {
    ...(fullChallenge || {}),
    ...(item.challenge || {}),
    name: rawChallengeName,
  };
  const challengeFlag = getCombinedFlags(resolvedChallenge).trim();
  const challengeName = normChallengeKey;

  const challengeScore = resolveChallengeScore(item, resolvedChallenge, cMet);
  const tier = getSkillTierConfig(challengeScore || 0);
  const badgeText =
    challengeScore !== null ? `LVL ${challengeScore}` : "SEND";

  const videoUrl = isSafeHttpUrl(item.videoUrl) ? String(item.videoUrl).trim() : "";
  const badgeTitle = `${playerName} sent ${challengeName}${challengeScore !== null ? ` (${badgeText} · ${tier.tierName})` : ""}${videoUrl ? " · Click to watch video proof" : ""}`;

  const parsedDate =
    item.timeString && item.timeString !== "LATEST"
      ? parseCalendarDate(item.timeString)
      : null;
  const timestamp =
    parsedDate && !Number.isNaN(parsedDate.getTime())
      ? parsedDate.getTime()
      : 0;
  const timeString =
    (parsedDate && normalizeCalendarDateString(parsedDate)) ||
    item.timeString ||
    "LATEST";

  return {
    key: `send-${item.id || idx}-${idx}`,
    kind: "send",
    timestamp,
    timeString,
    personEntityType: "player",
    personPayload: (resolvedAthlete || {
      name: rawPlayerName,
    }) as unknown as Record<string, unknown>,
    personPrefetchKey: normPKey,
    personFlag: athleteFlag,
    personName: playerName,
    extraPersonCount: 0,
    challengePayload: resolvedChallenge as unknown as Record<string, unknown>,
    challengePrefetchKey: rawChallengeName,
    challengeFlag,
    challengeName,
    challengeScore,
    badgeText,
    badgeTitle,
    badgeDarkCls: tier.badgeDarkCls,
    badgeLightCls: tier.badgeLightCls,
    videoUrl,
    videoModalTitle: `${playerName} · ${challengeName}${challengeScore !== null ? ` (LVL ${challengeScore})` : ""}`,
  };
}

function mapChallengeSetToTickerEntry(
  challenge: SkillData,
  timestamp: number,
  idx: number,
  cMet?: Record<string, SkillData>,
  atMet?: Record<string, PlayerProfile>,
  setterLookup?: Map<string, SetterProfile>,
): TickerEntry {
  const hasLeadArray =
    Array.isArray(challenge.leadSetters) && challenge.leadSetters.length > 0;
  const rawSetters = hasLeadArray
    ? (challenge.leadSetters as string[])
    : Array.isArray(challenge.leadSettersNormalized) &&
        challenge.leadSettersNormalized.length > 0
      ? challenge.leadSettersNormalized
      : String(
          (!Array.isArray(challenge.leadSetters) ? challenge.leadSetters : "") ||
            challenge.setter ||
            "",
        ).split(",");
  const setterNames = rawSetters
    .map((s) => String(s || "").trim())
    .filter(
      (s) =>
        Boolean(s) &&
        s.toUpperCase() !== "UNKNOWN" &&
        !isPlaceholderPlayer(s),
    );
  const primarySetterRaw = setterNames[0] || "";
  const isNamedSetter =
    Boolean(primarySetterRaw) &&
    primarySetterRaw.toLowerCase() !== "local community";
  const normSetterKey = isNamedSetter ? normalizeName(primarySetterRaw) : "";
  const setterProfile = normSetterKey
    ? atMet?.[normSetterKey] || setterLookup?.get(normSetterKey)
    : undefined;
  const setterFlag = setterProfile
    ? getCombinedFlags(setterProfile).trim()
    : "";

  const challengeFlag = getCombinedFlags(challenge).trim();
  const rawChallengeName = String(challenge.name || "UNKNOWN CHALLENGE").trim();
  const challengeName = rawChallengeName.toUpperCase();
  const challengeScore = resolveChallengeScore(null, challenge, cMet);

  const badgeText = "NEW CHALLENGE";
  // Prioritize earliest dated verified send video (firstRunVideoUrl), falling back to demoVideo (AGENTS.md §5)
  const rawVideoUrl =
    challenge.firstRunVideoUrl || challenge.demoVideo || challenge.videoUrl || "";
  const videoUrl = isSafeHttpUrl(rawVideoUrl) ? String(rawVideoUrl).trim() : "";

  const fullSetterCredits =
    setterNames.length > 0 ? setterNames.join(", ") : "Local Community";
  const locBits = [challenge.city, challenge.country]
    .filter((v): v is string => Boolean(v) && v.toUpperCase() !== "UNKNOWN")
    .join(", ");
  const badgeTitle = `New${challengeScore !== null ? ` LVL ${challengeScore}` : ""} challenge${locBits ? ` in ${locBits}` : ""} set by ${fullSetterCredits}${videoUrl ? " · Click to watch demo video" : ""}`;

  return {
    key: `set-${challengeName}-${idx}`,
    kind: "set",
    timestamp,
    timeString:
      normalizeCalendarDateString(challenge.dateSet) ||
      String(challenge.dateSet || "LATEST"),
    personEntityType: isNamedSetter ? "setter" : null,
    personPayload: isNamedSetter ? { name: primarySetterRaw } : null,
    personPrefetchKey: normSetterKey,
    personFlag: setterFlag,
    personName: (primarySetterRaw || "LOCAL SETTER").toUpperCase(),
    extraPersonCount: isNamedSetter ? Math.max(0, setterNames.length - 1) : 0,
    personTitle:
      setterNames.length > 1 ? `Set by ${fullSetterCredits}` : undefined,
    challengePayload: challenge as unknown as Record<string, unknown>,
    challengePrefetchKey: rawChallengeName,
    challengeFlag,
    challengeName,
    challengeScore,
    badgeText,
    badgeTitle,
    badgeDarkCls: NEW_CHALLENGE_BADGE.darkCls,
    badgeLightCls: NEW_CHALLENGE_BADGE.lightCls,
    videoUrl,
    videoModalTitle: `${challengeName} · Challenge Demo`,
  };
}

export function buildLiveTickerEntries({
  recentFeed,
  masterSkillList = [],
  cMet,
  atMet,
  setterMet,
  settersWithImpact = [],
}: BuildTickerEntriesInput): {
  entries: TickerEntry[];
  singleEntries: TickerEntry[];
} {
  const challengeLookup = new Map<string, SkillData>();
  for (const c of masterSkillList) {
    if (c?.name && !c.isDivider) {
      challengeLookup.set(c.name.trim().toUpperCase(), c);
    }
  }

  const setterLookup = new Map<string, SetterProfile>();
  if (setterMet) {
    for (const [k, v] of Object.entries(setterMet)) {
      if (v) setterLookup.set(k, v);
    }
  }
  for (const s of settersWithImpact) {
    if (s?.name) {
      const k = normalizeName(s.pKey || s.name);
      if (k && !setterLookup.has(k)) setterLookup.set(k, s);
    }
  }

  const curatedSends = curateFeedSendsForTicker(
    recentFeed || [],
    challengeLookup,
    cMet,
  ).slice(0, MAX_UNIQUE_TICKER_ITEMS);

  const sendEntries = curatedSends.map((item, idx) =>
    mapSendToTickerEntry(item, idx, challengeLookup, cMet, atMet),
  );

  const validDatedSets = masterSkillList
    .reduce<{ challenge: SkillData; timestamp: number }[]>((acc, challenge) => {
      if (!challenge?.name || challenge.isDivider || !challenge.dateSet) {
        return acc;
      }
      const parsed = parseCalendarDate(challenge.dateSet);
      const ts = parsed ? parsed.getTime() : NaN;
      if (!Number.isNaN(ts) && ts > 0) {
        acc.push({ challenge, timestamp: ts });
      }
      return acc;
    }, [])
    .sort(
      (a, b) =>
        b.timestamp - a.timestamp ||
        a.challenge.name.localeCompare(b.challenge.name),
    );

  const datedSendTimestamps = sendEntries
    .map((r) => r.timestamp)
    .filter((ts) => ts > 0);
  const horizonTs =
    datedSendTimestamps.length > 0 ? Math.min(...datedSendTimestamps) : 0;

  const eligibleSets = (
    sendEntries.length === 0
      ? validDatedSets.slice(0, MAX_UNIQUE_TICKER_ITEMS)
      : horizonTs === 0
        ? validDatedSets.slice(0, MAX_TICKER_CHALLENGES)
        : validDatedSets
            .filter((s) => s.timestamp >= horizonTs)
            .slice(0, MAX_TICKER_CHALLENGES)
  ).map((s, idx) =>
    mapChallengeSetToTickerEntry(
      s.challenge,
      s.timestamp,
      idx,
      cMet,
      atMet,
      setterLookup,
    ),
  );

  const combined: { entry: TickerEntry; order: number }[] = [
    ...eligibleSets.map((entry, i) => ({ entry, order: i })),
    ...sendEntries.map((entry, i) => ({
      entry,
      order: eligibleSets.length + i,
    })),
  ];

  combined.sort((a, b) => {
    if (b.entry.timestamp !== a.entry.timestamp) {
      return b.entry.timestamp - a.entry.timestamp;
    }
    // On identical calendar day, introduce a newly set challenge immediately ahead of sends from that day
    if (a.entry.kind !== b.entry.kind) {
      return a.entry.kind === "set" ? -1 : 1;
    }
    return a.order - b.order;
  });

  const single = combined
    .slice(0, MAX_UNIQUE_TICKER_ITEMS)
    .map((item) => item.entry);

  if (single.length === 0) {
    return { entries: [], singleEntries: [] };
  }

  let extended = [...single];
  let loopRound = 1;
  while (extended.length < MIN_LOOP_ITEMS) {
    const roundPrefix = loopRound++;
    extended = [
      ...extended,
      ...single.map((e) => ({ ...e, key: `${e.key}-r${roundPrefix}` })),
    ];
  }

  return {
    entries: extended,
    singleEntries: single,
  };
}

export const ASRLiveTicker = React.memo(
  ({ onEntityClick, onPlayVideo, theme, className }: ASRLiveTickerProps) => {
    const isDark = theme === "dark";
    const location = useLocation();
    const hasInspectorOverlay = Boolean(
      (location.state as { backgroundLocation?: unknown } | null)
        ?.backgroundLocation,
    );

    const rawFeed = useDataStore((s) => s.recentFeed) as FeedItem[] | undefined;
    const masterSkillList = useDataStore((s) => s.masterSkillList) as
      | SkillData[]
      | undefined;
    const cMet = useDataStore((s) => s.cMet) as
      | Record<string, SkillData>
      | undefined;
    const atMet = useDataStore((s) => s.atMet) as
      | Record<string, PlayerProfile>
      | undefined;
    const setterMet = useDataStore((s) => s.setterMet) as
      | Record<string, SetterProfile>
      | undefined;
    const settersWithImpact = useDataStore((s) => s.settersWithImpact) as
      | SetterProfile[]
      | undefined;

    const storeOpenVideo = useAppStore((s) => s.openVideo);
    const isVideoModalOpen = useAppStore((s) => Boolean(s.playingVideoUrl));
    const isSearchOpen = useAppStore((s) => s.isSearchOpen);
    const isOnboardingOpen = useAppStore((s) => s.showOnboarding);
    const isBlockingSubmitOpen = useAppStore(
      (s) => s.isSubmitModalOpen && !s.isSubmitMinimized,
    );
    const handlePlayVideo = onPlayVideo || storeOpenVideo;

    const regionRef = useRef<HTMLDivElement>(null);
    const trackRef = useRef<HTMLDivElement>(null);
    const firstSetRef = useRef<HTMLDivElement>(null);
    const lastMeasuredWidthRef = useRef<number>(0);

    const [isPageHidden, setIsPageHidden] = useState<boolean>(
      () =>
        typeof document !== "undefined" &&
        document.visibilityState !== "visible",
    );
    const [isOffscreen, setIsOffscreen] = useState<boolean>(false);
    const [isTouchPaused, setIsTouchPaused] = useState<boolean>(false);
    const touchResumeTimerRef = useRef<number | null>(null);
    const [isReducedMotion, setIsReducedMotion] = useState<boolean>(() =>
      prefersReducedMotion(),
    );
    const hasAnyOpenModal = useHasOpenModal();

    const triggerTouchPause = React.useCallback(() => {
      setIsTouchPaused(true);
      if (touchResumeTimerRef.current !== null) {
        window.clearTimeout(touchResumeTimerRef.current);
      }
      touchResumeTimerRef.current = window.setTimeout(() => {
        touchResumeTimerRef.current = null;
        setIsTouchPaused(false);
      }, 4500);
    }, []);

    useEffect(() => {
      return () => {
        if (touchResumeTimerRef.current !== null) {
          window.clearTimeout(touchResumeTimerRef.current);
        }
      };
    }, []);

    const { entries, singleEntries } = useMemo(
      () =>
        buildLiveTickerEntries({
          recentFeed: rawFeed || [],
          masterSkillList,
          cMet,
          atMet,
          setterMet,
          settersWithImpact,
        }),
      [rawFeed, masterSkillList, cMet, atMet, setterMet, settersWithImpact],
    );

    // Stable content signature so Phase-1 directory -> Phase-2 full snapshot background hydration
    // never tears down ResizeObserver or resets marquee animation phase when visible entries match.
    const entriesSignature = useMemo(
      () =>
        singleEntries
          .map((e) => `${e.key}:${e.badgeText}:${Boolean(e.videoUrl)}`)
          .join("|"),
      [singleEntries],
    );

    useEffect(() => {
      const reducedMotionQuery =
        typeof window !== "undefined" && window.matchMedia
          ? window.matchMedia("(prefers-reduced-motion: reduce)")
          : null;
      const handleMotionChange = (e: MediaQueryListEvent) => {
        setIsReducedMotion(e.matches);
      };
      reducedMotionQuery?.addEventListener?.("change", handleMotionChange);

      const handleVisibility = () => {
        setIsPageHidden(document.visibilityState !== "visible");
      };
      document.addEventListener("visibilitychange", handleVisibility);

      let intersectionObserver: IntersectionObserver | null = null;
      const regionEl = regionRef.current;
      if (regionEl && typeof IntersectionObserver !== "undefined") {
        intersectionObserver = new IntersectionObserver(
          (obsEntries) => {
            const entry = obsEntries[0];
            if (entry) {
              setIsOffscreen(!entry.isIntersecting);
            }
          },
          { threshold: 0 },
        );
        intersectionObserver.observe(regionEl);
      }

      return () => {
        reducedMotionQuery?.removeEventListener?.("change", handleMotionChange);
        document.removeEventListener("visibilitychange", handleVisibility);
        intersectionObserver?.disconnect();
      };
    }, []);

    useEffect(() => {
      lastMeasuredWidthRef.current = 0;
    }, [entriesSignature]);

    useEffect(() => {
      if (isReducedMotion || !entriesSignature) return;
      const track = trackRef.current;
      const firstSet = firstSetRef.current;
      if (!track || !firstSet) return;

      const syncDuration = () => {
        const width = firstSet.offsetWidth;
        if (width <= 0) return;
        // Ignore sub-4px font/emoji jitter so running CSS @keyframes never phase-jump mid-scroll
        if (
          lastMeasuredWidthRef.current > 0 &&
          Math.abs(width - lastMeasuredWidthRef.current) < 4
        ) {
          return;
        }
        lastMeasuredWidthRef.current = width;
        const durationSec = Math.max(12, width / SCROLL_SPEED_PX_PER_SEC);
        track.style.setProperty(
          "--asr-marquee-duration",
          `${durationSec.toFixed(2)}s`,
        );
      };

      syncDuration();

      let resizeObserver: ResizeObserver | null = null;
      if (typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(syncDuration);
        resizeObserver.observe(firstSet);
      }

      let cancelled = false;
      if (typeof document !== "undefined" && document.fonts?.ready) {
        void document.fonts.ready.then(() => {
          if (!cancelled) syncDuration();
        });
      }

      return () => {
        cancelled = true;
        resizeObserver?.disconnect();
      };
    }, [entriesSignature, isReducedMotion]);

    const shellClass = cn(
      "asr-marquee-region relative z-20 w-full h-11 flex items-center select-none border-y transition-colors duration-300",
      isDark
        ? "bg-[#08080a] border-white/[0.08] text-zinc-100"
        : "bg-white border-black/[0.08] text-zinc-900",
      className,
    );

    if (entries.length === 0) {
      return (
        <div ref={regionRef} className={cn(shellClass, "justify-center")}>
          <div className="opacity-40 text-[10px] font-display font-black uppercase tracking-[0.2em] animate-pulse px-6">
            SCANNING LIVE SENDS...
          </div>
        </div>
      );
    }

    const isOverlayOpen =
      hasAnyOpenModal ||
      isVideoModalOpen ||
      isSearchOpen ||
      isOnboardingOpen ||
      isBlockingSubmitOpen ||
      hasInspectorOverlay;
    const isMarqueePaused =
      isPageHidden || isOffscreen || isOverlayOpen || isTouchPaused;

    const renderEntry = (
      entry: TickerEntry,
      copyPrefix: string,
      isDuplicate = false,
    ) => {
      const badgeToneCls = isDark ? entry.badgeDarkCls : entry.badgeLightCls;
      const hasVideo = Boolean(entry.videoUrl);
      const isSet = entry.kind === "set";

      return (
        <div
          key={`${copyPrefix}-${entry.key}`}
          className="flex items-center h-11 gap-1.5 text-[11px] sm:text-xs leading-none select-none shrink-0"
        >
          <span
            className={cn(
              "shrink-0 font-mono tabular-nums text-[10px] font-bold pr-0.5",
              isDark ? "text-zinc-500" : "text-zinc-400",
            )}
          >
            {entry.timeString}
          </span>

          {entry.personEntityType && entry.personPayload ? (
            <button
              type="button"
              tabIndex={isDuplicate ? -1 : undefined}
              title={entry.personTitle}
              onMouseEnter={() => {
                if (entry.personPrefetchKey) {
                  prefetchPlayerDetail(entry.personPrefetchKey);
                }
              }}
              onMouseLeave={() => {
                if (entry.personPrefetchKey) {
                  cancelPrefetchPlayerDetail(entry.personPrefetchKey);
                }
              }}
              onFocus={() => {
                if (entry.personPrefetchKey) {
                  prefetchPlayerDetail(entry.personPrefetchKey);
                }
              }}
              onBlur={() => {
                if (entry.personPrefetchKey) {
                  cancelPrefetchPlayerDetail(entry.personPrefetchKey);
                }
              }}
              onClick={(e) => {
                e.stopPropagation();
                if (entry.personEntityType && entry.personPayload) {
                  onEntityClick(entry.personEntityType, entry.personPayload);
                }
              }}
              className={cn(
                "h-11 px-1 transition-colors cursor-pointer inline-flex items-center gap-1 outline-none focus-visible:ring-2 focus-visible:ring-inset rounded active:scale-95",
                isSet
                  ? isDark
                    ? "text-white hover:text-emerald-400 focus-visible:ring-emerald-500"
                    : "text-zinc-950 hover:text-emerald-600 focus-visible:ring-emerald-500"
                  : isDark
                    ? "text-white hover:text-blue-400 focus-visible:ring-blue-500"
                    : "text-zinc-950 hover:text-blue-600 focus-visible:ring-blue-500",
              )}
            >
              {entry.personFlag && (
                <span className="shrink-0 leading-none">{entry.personFlag}</span>
              )}
              <span className="shrink-0 font-display font-black uppercase tracking-tight">
                {entry.personName}
              </span>
              {entry.extraPersonCount > 0 && (
                <span
                  className={cn(
                    "shrink-0 font-mono tabular-nums text-[10px] font-bold",
                    isDark ? "text-zinc-400" : "text-zinc-500",
                  )}
                >
                  +{entry.extraPersonCount}
                </span>
              )}
            </button>
          ) : (
            <span
              className={cn(
                "inline-flex items-center h-11 gap-1 px-1 font-display font-black uppercase tracking-tight",
                isDark ? "text-zinc-200" : "text-zinc-800",
              )}
            >
              {entry.personName}
            </span>
          )}

          <span
            aria-hidden="true"
            className={cn(
              "text-[10px] font-mono select-none",
              isDark ? "text-zinc-600" : "text-zinc-300",
            )}
          >
            /
          </span>

          {/* Challenge + Pill sub-group locks challenge-to-pill visual spacing to an exact 6px whether hasVideo is true or false */}
          <div className="flex items-center h-11">
            <button
              type="button"
              tabIndex={isDuplicate ? -1 : undefined}
              title={!hasVideo ? entry.badgeTitle : undefined}
              onMouseEnter={() => {
                if (entry.challengePrefetchKey) {
                  prefetchChallengeDetail(entry.challengePrefetchKey);
                }
              }}
              onMouseLeave={() => {
                if (entry.challengePrefetchKey) {
                  cancelPrefetchChallengeDetail(entry.challengePrefetchKey);
                }
              }}
              onFocus={() => {
                if (entry.challengePrefetchKey) {
                  prefetchChallengeDetail(entry.challengePrefetchKey);
                }
              }}
              onBlur={() => {
                if (entry.challengePrefetchKey) {
                  cancelPrefetchChallengeDetail(entry.challengePrefetchKey);
                }
              }}
              onClick={(e) => {
                e.stopPropagation();
                onEntityClick("challenge", entry.challengePayload);
              }}
              className={cn(
                "group/challenge h-11 px-1 transition-colors cursor-pointer inline-flex items-center gap-1.5 outline-none focus-visible:ring-2 focus-visible:ring-inset rounded active:scale-95",
                isSet
                  ? isDark
                    ? "text-zinc-300 hover:text-emerald-300 focus-visible:ring-emerald-500"
                    : "text-zinc-700 hover:text-emerald-600 focus-visible:ring-emerald-500"
                  : isDark
                    ? "text-zinc-300 hover:text-blue-300 focus-visible:ring-blue-500"
                    : "text-zinc-700 hover:text-blue-600 focus-visible:ring-blue-500",
              )}
            >
              <span className="inline-flex items-center gap-1 shrink-0">
                {entry.challengeFlag && (
                  <span className="shrink-0 leading-none">
                    {entry.challengeFlag}
                  </span>
                )}
                <span className="shrink-0 font-display font-bold uppercase tracking-tight">
                  {entry.challengeName}
                </span>
              </span>
              {/* Non-video pill folds inside Challenge button with fixed h-5 height so it matches video pills to the pixel */}
              {!hasVideo && (
                <span
                  className={cn(
                    "shrink-0 h-5 px-1.5 inline-flex items-center font-mono tabular-nums text-[10px] font-black leading-none rounded-md border transition-all group-hover/challenge:brightness-115",
                    badgeToneCls,
                  )}
                >
                  {entry.badgeText}
                </span>
              )}
            </button>

            {hasVideo && (
              <button
                type="button"
                tabIndex={isDuplicate ? -1 : undefined}
                title={entry.badgeTitle}
                aria-label={
                  isSet
                    ? `Watch demo video for ${entry.challengeName}`
                    : `Watch send video by ${entry.personName} on ${entry.challengeName}`
                }
                onClick={(e) => {
                  e.stopPropagation();
                  handlePlayVideo(entry.videoUrl, entry.videoModalTitle);
                }}
                className="group/pill h-11 pl-0.5 pr-1 inline-flex items-center shrink-0 cursor-pointer outline-none"
              >
                <span
                  className={cn(
                    "h-5 px-1.5 inline-flex items-center font-mono tabular-nums text-[10px] font-black leading-none rounded-md border transition-all group-hover/pill:brightness-115 group-active/pill:scale-95 group-focus-visible/pill:ring-2",
                    isSet
                      ? "group-focus-visible/pill:ring-emerald-500"
                      : "group-focus-visible/pill:ring-blue-500",
                    badgeToneCls,
                  )}
                >
                  <span>{entry.badgeText}</span>
                  <span aria-hidden="true" className="whitespace-pre">
                    {" · "}
                  </span>
                  <Play className="w-[9px] h-[9px] fill-current shrink-0 opacity-90 group-hover/pill:opacity-100" />
                </span>
              </button>
            )}
          </div>
        </div>
      );
    };

    return (
      <div
        ref={regionRef}
        role="region"
        aria-label="Recent verified sends & new challenges"
        data-paused={isMarqueePaused ? "true" : "false"}
        onTouchStart={triggerTouchPause}
        onPointerDown={(e) => {
          if (e.pointerType === "touch") triggerTouchPause();
        }}
        className={shellClass}
      >
        <div className="relative z-10 w-full h-full flex items-center overflow-clip ticker-edge-mask">
          {isReducedMotion ? (
            <div className="w-full h-full flex items-center overflow-x-auto overflow-y-hidden overscroll-x-contain no-scrollbar touch-pan-x px-6">
              <div className="flex items-center w-max whitespace-nowrap gap-10 sm:gap-14">
                {singleEntries.map((entry) => renderEntry(entry, "rm", false))}
              </div>
            </div>
          ) : (
            <div className="w-full h-full flex items-center overflow-clip touch-pan-y">
              <div ref={trackRef} className="asr-marquee-track">
                <div
                  ref={firstSetRef}
                  className="flex items-center shrink-0 gap-10 sm:gap-14 pr-10 sm:pr-14"
                >
                  {entries.map((entry) => renderEntry(entry, "a", false))}
                </div>
                <div
                  aria-hidden="true"
                  className="flex items-center shrink-0 gap-10 sm:gap-14 pr-10 sm:pr-14"
                >
                  {entries.map((entry) => renderEntry(entry, "b", true))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  },
);
