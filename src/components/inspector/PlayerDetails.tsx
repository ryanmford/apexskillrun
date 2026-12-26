import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useSearchParams, useLocation, useNavigate } from "react-router-dom";
import {
  Calendar,
  Building2,
  Users,
  MapPin,
  ArrowUpRight,
  Pin,
  ArrowLeftRight,
  Globe,
  Footprints,
  ImageDown,
  Loader2,
  Check,
  Sliders,
} from "lucide-react";
import { InstagramIcon } from "../common/SocialIcons";
import {
  ACTIVE_SEASON_YEAR,
  RATING_SCORECARD_SLOTS,
  cn,
  CONFIG,
  appendEcosystemUtm,
  buildApwEntityPath,
  buildSisterAppUrl,
  trackEvent,
  formatLocation,
  getCombinedFlags,
  getSetterLevel,
  getSkillTierConfig,
  isSafeHttpUrl,
  formatYYYYMMDD,
  normalizeCountryKey,
  normalizeName,
  normalizeSocialUrl,
  parseCalendarDate,
  prefersReducedMotion,
  slugify,
  fixCountryEntity,
  scrollToTopSmooth,
} from "../../lib/asr-utils";
import {
  comparePlayerSendsByLevelDesc,
  computeTop10ScorecardSummary,
  resolveRunScorecardKey,
} from "../../lib/asr-client-stats";
import {
  computeTierBreakdownFromScores,
  shareOrDownloadPlayerStoryCard,
} from "../../lib/asr-story-card";
import { useDataStore } from "../../store/useDataStore";
import { useAppStore, type VideoQueueItem } from "../../store/useAppStore";
import { fetchPlayerDetail } from "../../hooks/useASRData";
import { useOnlineStatus } from "../../hooks/useOnlineStatus";
import { ASRLocationsCard } from "./ASRLocationsCard";
import { BioRow } from "./BioComponents";
import { FallbackAvatar } from "../common/FallbackAvatar";
import {
  ProfileHeader,
  InspectorVideoStage,
  CompactKpiStrip,
  CompactPromoFooter,
  InspectorSegmentedControl,
  SeasonSegmentedControl,
  InspectorSpecGrid,
  InspectorSortMenu,
  SectionTitle,
  InspectorTabContainer,
} from "./InspectorComponents";
import { ASRRankList } from "../list/ASRRankList";
import { ASREmptyState } from "../common/ASREmptyState";
import { ListSkeleton } from "../common/Skeletons";
import {
  ModalScrollContext,
  ModalHeaderActionsContext,
  ModalStoryActionContext,
} from "../common/ASRBaseModal";
import { ASRWeeklyActivityChart } from "./ASRWeeklyActivityChart";
import { InspectorDisclosure } from "./InspectorDisclosure";
import { ASRCompareDrawer } from "./ASRCompareDrawer";
import { ASRRatingSimulator } from "./ASRRatingSimulator";
import { PlayerProfile, ASRDataContext } from "../../types";
import { usePlayerDetailsData } from "../../hooks/useInspectorFormatting";

type PlayerTab = "sends" | "sets" | "bio";
type PlayerDivision = "all-time" | "2026";
type PlayerSortKey = "points" | "date";

interface PlayerDetailsProps {
  player: PlayerProfile & Record<string, unknown>;
  dataContext: ASRDataContext;
  onEntityClick: (type: string, data: Record<string, unknown>) => void;
  theme: "light" | "dark";
  initialTab?: string;
}

const PLAYER_VALID_TABS: PlayerTab[] = ["sends", "sets", "bio"];
const PLAYER_VALID_MODES: PlayerDivision[] = ["all-time", "2026"];

interface SendVideoHighlight {
  videoUrl: string;
  challengeName: string;
  lvl: number;
  dateMs: number;
  dateStr: string;
}

function toSendVideoHighlight(
  item: Record<string, unknown>,
): SendVideoHighlight | null {
  const rawUrl = String(item?.videoUrl || "").trim();
  if (!rawUrl) return null;
  const rawName = String(
    item?.challenge || item?.label || item?.name || "",
  ).trim();
  if (!rawName) return null;
  const lvl = Math.round(
    Number(item?.pts ?? item?.skillPoints ?? item?.points ?? 0),
  );
  const parsedDate = item?.date ? parseCalendarDate(String(item.date)) : null;
  const dateMs = parsedDate?.getTime() || 0;
  const dateStr = parsedDate ? formatYYYYMMDD(parsedDate) : "";
  return {
    videoUrl: rawUrl,
    challengeName: rawName.toUpperCase(),
    lvl,
    dateMs,
    dateStr,
  };
}

export const PlayerDetails = React.memo(
  ({
    player,
    dataContext,
    onEntityClick,
    theme,
    initialTab = "sends",
  }: PlayerDetailsProps) => {
    const isDark = theme === "dark";
    const isOnline = useOnlineStatus();
    const [searchParams, setSearchParams] = useSearchParams();
    const location = useLocation();
    const navigate = useNavigate();

    const openVideo = useAppStore((s) => s.openVideo);
    const pinnedPlayerKey = useAppStore((s) => s.pinnedPlayerKey);
    const setPinnedPlayerKey = useAppStore((s) => s.setPinnedPlayerKey);
    const playerNormKey = normalizeName(
      String(player?.pKey || player?.name || ""),
    );
    const snapshotKind = useDataStore((s) => s.snapshotKind);
    const isPlayerHydrated = useDataStore((s) =>
      playerNormKey ? Boolean(s.hydratedPlayers[playerNormKey]) : false,
    );
    const isHydratingPlayer = useDataStore((s) =>
      playerNormKey ? Boolean(s.detailLoading[`player:${playerNormKey}`]) : false,
    );
    const isAwaitingDirectoryDetail =
      isOnline &&
      (isHydratingPlayer ||
        (Boolean(dataContext.isDirectoryOnly || snapshotKind === "directory") &&
          !isPlayerHydrated));
    const isOfflineUnhydratedDirectory =
      !isOnline &&
      Boolean(dataContext.isDirectoryOnly || snapshotKind === "directory") &&
      !isPlayerHydrated;

    useEffect(() => {
      if (
        playerNormKey &&
        snapshotKind === "directory" &&
        !isPlayerHydrated
      ) {
        fetchPlayerDetail(player.pKey || player.name);
      }
    }, [
      playerNormKey,
      player.pKey,
      player.name,
      snapshotKind,
      isPlayerHydrated,
    ]);

    const [locationFilter, setLocationFilter] = useState<{
      country: string | null;
      city: string | null;
    }>({ country: null, city: null });
    const [showLocations, setShowLocations] = useState(false);
    const [showSimulator, setShowSimulator] = useState(false);
    const [videoPickSeed] = useState(() => ({
      bio: Math.random(),
    }));

    const urlTab = searchParams.get("tab");
    const defaultTabSafe: PlayerTab = PLAYER_VALID_TABS.includes(
      initialTab as PlayerTab,
    )
      ? (initialTab as PlayerTab)
      : "sends";
    const resolvedUrlTab: PlayerTab =
      urlTab && PLAYER_VALID_TABS.includes(urlTab as PlayerTab)
        ? (urlTab as PlayerTab)
        : defaultTabSafe;

    const [uiTab, setUiTab] = useState<PlayerTab>(resolvedUrlTab);
    const [contentTab, setContentTab] = useState<PlayerTab>(resolvedUrlTab);

    const activeSeasonLabel = String(
      dataContext.activeSeasonYear || ACTIVE_SEASON_YEAR,
    );
    const urlMode = searchParams.get("mode");
    const eventTypeMode = searchParams.get("eventType");
    const resolvedUrlMode: PlayerDivision =
      urlMode &&
      (PLAYER_VALID_MODES.includes(urlMode as PlayerDivision) ||
        urlMode === activeSeasonLabel ||
        urlMode === "season")
        ? urlMode === "all-time"
          ? "all-time"
          : "2026"
        : eventTypeMode &&
            (PLAYER_VALID_MODES.includes(eventTypeMode as PlayerDivision) ||
              eventTypeMode === activeSeasonLabel ||
              eventTypeMode === "season")
          ? eventTypeMode === "all-time"
            ? "all-time"
            : "2026"
          : "all-time";

    const [uiMode, setUiMode] = useState<PlayerDivision>(resolvedUrlMode);
    const [contentMode, setContentMode] =
      useState<PlayerDivision>(resolvedUrlMode);

    // Sync URL Back/Forward & /setters/:slug -> /players/:slug default tab
    useEffect(() => {
      setUiTab(resolvedUrlTab);
      setContentTab(resolvedUrlTab);
    }, [resolvedUrlTab]);

    useEffect(() => {
      setUiMode(resolvedUrlMode);
      setContentMode(resolvedUrlMode);
    }, [resolvedUrlMode]);

    // Reset location filter when switching player or division
    useEffect(() => {
      setLocationFilter({ country: null, city: null });
      setShowLocations(false);
    }, [playerNormKey, contentMode]);

    // Reset simulator drawer when switching player (keep open across division toggles)
    useEffect(() => {
      setShowSimulator(false);
    }, [playerNormKey]);

    const urlSort = searchParams.get("sort");
    const urlDir = searchParams.get("dir");
    const sortCategory: PlayerSortKey =
      urlSort === "date" ? "date" : "points";
    const sortDirection: "desc" | "asc" = urlDir === "asc" ? "asc" : "desc";

    const setSortState = (cat: PlayerSortKey, dir: "desc" | "asc") => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set("sort", cat);
          next.set("dir", dir);
          return next;
        },
        { replace: true, state: location.state, preventScrollReset: true },
      );
    };

    const compareParam = searchParams.get("compare");
    const setCompareOpponent = (slug: string | null) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (slug) {
            next.set("compare", slug);
          } else {
            next.delete("compare");
          }
          return next;
        },
        { replace: true, state: location.state, preventScrollReset: true },
      );
    };

    const scrollRef = React.useContext(ModalScrollContext);
    const stickyTabBarRef = useRef<HTMLDivElement>(null);
    const sendsHeaderRowRef = useRef<HTMLDivElement>(null);
    const setsHeaderRowRef = useRef<HTMLDivElement>(null);
    const pendingScrollTabRef = useRef<"sends" | "sets" | null>(null);
    const headerActionsSlot = React.useContext(ModalHeaderActionsContext);
    const registerStoryAction = React.useContext(ModalStoryActionContext);
    const scrollToTop = () => {
      if (scrollRef?.current && scrollRef.current.scrollTop > 150) {
        scrollToTopSmooth(scrollRef.current);
      }
    };

    const scrollHeaderRowIntoView = React.useCallback(
      (headerEl: HTMLDivElement | null) => {
        const scroller = scrollRef?.current;
        if (!scroller || !headerEl) return;
        const scrollerRect = scroller.getBoundingClientRect();
        const headerRect = headerEl.getBoundingClientRect();
        const stickyBarHeight =
          stickyTabBarRef.current?.getBoundingClientRect().height || 0;
        const delta =
          headerRect.top - scrollerRect.top - (stickyBarHeight + 12);
        if (Math.abs(delta) > 8) {
          scroller.scrollTo({
            top: Math.max(0, scroller.scrollTop + delta),
            behavior: prefersReducedMotion() ? "auto" : "smooth",
          });
        }
      },
      [scrollRef],
    );

    useEffect(() => {
      const targetTab = pendingScrollTabRef.current;
      if (!targetTab) return;
      pendingScrollTabRef.current = null;
      if (!showSimulator && !showLocations) return;
      const targetEl =
        targetTab === "sets"
          ? setsHeaderRowRef.current
          : sendsHeaderRowRef.current;
      if (!targetEl) return;
      const rafId = requestAnimationFrame(() => {
        scrollHeaderRowIntoView(targetEl);
      });
      return () => cancelAnimationFrame(rafId);
    }, [showSimulator, showLocations, scrollHeaderRowIntoView]);

    const {
      meta,
      stats,
      allRuns,
      allActivityRuns,
      allTimeSends,
      setterInfo,
      skillsSet,
      rankListSets,
      mappedSetsChartData,
      calculatedAvgLength,
      vitals,
      rankListRuns,
    } = usePlayerDetailsData(player, contentMode, dataContext, false);

    // Hide zero-state SETS (0) tab and recover gracefully if active
    useEffect(() => {
      if (
        !isAwaitingDirectoryDetail &&
        skillsSet.length === 0 &&
        (uiTab === "sets" || contentTab === "sets")
      ) {
        setUiTab("sends");
        setContentTab("sends");
      }
    }, [isAwaitingDirectoryDetail, skillsSet.length, uiTab, contentTab]);

    const displayName = meta?.name || player.name;
    const pSlug = slugify(displayName);
    const canonicalPinKey = player.pKey || playerNormKey;
    const isPinned =
      Boolean(pinnedPlayerKey) &&
      (pinnedPlayerKey === canonicalPinKey ||
        normalizeName(pinnedPlayerKey || "") === playerNormKey);

    const [pinToast, setPinToast] = useState<"pinned" | "unpinned" | null>(null);
    const pinToastTimerRef = useRef<number | null>(null);

    const handleTogglePin = () => {
      const nextState = isPinned ? "unpinned" : "pinned";
      if (isPinned) {
        setPinnedPlayerKey(null);
      } else {
        const resolvedGender =
          meta?.gender === "F" || player.gender === "F"
            ? "F"
            : meta?.gender === "M" || player.gender === "M"
              ? "M"
              : undefined;
        setPinnedPlayerKey(canonicalPinKey, resolvedGender);
      }
      setPinToast(nextState);
      if (pinToastTimerRef.current !== null) {
        window.clearTimeout(pinToastTimerRef.current);
      }
      pinToastTimerRef.current = window.setTimeout(() => {
        setPinToast(null);
      }, 1800);
    };

    const [storyStatus, setStoryStatus] = useState<"idle" | "busy" | "done">("idle");
    const storyTimerRef = useRef<number | null>(null);

    useEffect(() => {
      return () => {
        if (storyTimerRef.current !== null) {
          window.clearTimeout(storyTimerRef.current);
        }
        if (pinToastTimerRef.current !== null) {
          window.clearTimeout(pinToastTimerRef.current);
        }
      };
    }, []);

    const assignedShoe = useMemo(() => {
      const rawShoe = vitals.shoe;
      const hasShoe = Boolean(rawShoe && rawShoe !== "-");
      return {
        model: hasShoe ? rawShoe : "SHOES UNKNOWN",
      };
    }, [vitals.shoe]);

    const matchesLocationFilter = React.useCallback(
      (item: Record<string, unknown>) => {
        if (!locationFilter.country && !locationFilter.city) return true;
        const cNameKey = String(
          item?.challenge || item?.label || item?.name || "",
        ).toUpperCase();
        const metaItem = ((cNameKey && dataContext?.cMet?.[cNameKey]) ||
          item ||
          {}) as Record<string, unknown>;
        if (locationFilter.country) {
          const itemCountry =
            normalizeCountryKey(String(item?.country || metaItem?.country || "")) ||
            fixCountryEntity(
              String(item?.country || metaItem?.country || ""),
              String(item?.flag || metaItem?.flag || ""),
            ).name.toUpperCase();
          if (itemCountry !== normalizeCountryKey(locationFilter.country)) {
            return false;
          }
        }
        if (locationFilter.city) {
          const itemCity = String(item?.city || metaItem?.city || "")
            .trim()
            .toUpperCase();
          if (itemCity !== locationFilter.city) return false;
        }
        return true;
      },
      [locationFilter.country, locationFilter.city, dataContext?.cMet],
    );

    const handleOpenLocationsOnMap = React.useCallback(
      (
        tabMode: "sends" | "sets",
        country?: string | null,
        city?: string | null,
      ) => {
        const params = new URLSearchParams();
        if (tabMode === "sets") {
          const setterSlug = pSlug || playerNormKey;
          if (setterSlug) params.set("setter", setterSlug);
        }
        if (country) params.set("country", country);
        if (city) params.set("city", city);
        const qs = params.toString();
        navigate(qs ? `/challenges?${qs}` : "/challenges");
      },
      [navigate, pSlug, playerNormKey],
    );

    const sortedRankListRuns = useMemo(() => {
      const filtered = rankListRuns.filter((item) =>
        matchesLocationFilter(item as Record<string, unknown>),
      );
      const sorted = [...filtered];
      sorted.sort((a: Record<string, unknown>, b: Record<string, unknown>) => {
        const aParsed = a.date ? parseCalendarDate(String(a.date))?.getTime() : undefined;
        const bParsed = b.date ? parseCalendarDate(String(b.date))?.getTime() : undefined;
        const aHasDate = typeof aParsed === "number" && !Number.isNaN(aParsed) && aParsed > 0;
        const bHasDate = typeof bParsed === "number" && !Number.isNaN(bParsed) && bParsed > 0;
        const aDate = aHasDate ? aParsed : 0;
        const bDate = bHasDate ? bParsed : 0;
        const aPts = Number(a.pts ?? a.points ?? 0);
        const bPts = Number(b.pts ?? b.points ?? 0);

        if (sortCategory === "date") {
          if (aHasDate && !bHasDate) return -1;
          if (!aHasDate && bHasDate) return 1;
          if (aHasDate && bHasDate) {
            const primary = aDate - bDate;
            if (primary !== 0)
              return sortDirection === "desc" ? -primary : primary;
          }
          return bPts - aPts;
        }
        if (sortCategory === "points" && sortDirection === "desc") {
          return comparePlayerSendsByLevelDesc(a, b);
        }
        const primary = aPts - bPts;
        if (primary !== 0)
          return sortDirection === "desc" ? -primary : primary;
        if (aHasDate && !bHasDate) return -1;
        if (!aHasDate && bHasDate) return 1;
        if (bDate !== aDate) return bDate - aDate;
        return resolveRunScorecardKey(a).localeCompare(resolveRunScorecardKey(b));
      });
      return sorted;
    }, [rankListRuns, matchesLocationFilter, sortCategory, sortDirection]);

    const bestVideoSend = useMemo(() => {
      let best: SendVideoHighlight | null = null;
      for (const item of rankListRuns as Array<Record<string, unknown>>) {
        const highlight = toSendVideoHighlight(item);
        if (!highlight) continue;
        if (
          !best ||
          highlight.lvl > best.lvl ||
          (highlight.lvl === best.lvl && highlight.dateMs > best.dateMs)
        ) {
          best = highlight;
        }
      }
      return best;
    }, [rankListRuns]);

    const allVideoSends = useMemo(() => {
      const seen = new Set<string>();
      const list: SendVideoHighlight[] = [];
      for (const item of allRuns as Array<Record<string, unknown>>) {
        const highlight = toSendVideoHighlight(item);
        if (!highlight || seen.has(highlight.videoUrl)) continue;
        seen.add(highlight.videoUrl);
        list.push(highlight);
      }
      return list;
    }, [allRuns]);

    const bioVideoSend = useMemo(() => {
      if (allVideoSends.length === 0) {
        return bestVideoSend;
      }
      const pickFrom = (pool: SendVideoHighlight[], seed: number) =>
        pool[Math.floor(seed * pool.length) % pool.length];

      const bioPool = bestVideoSend
        ? allVideoSends.filter((v) => v.videoUrl !== bestVideoSend.videoUrl)
        : allVideoSends;
      return pickFrom(
        bioPool.length > 0 ? bioPool : allVideoSends,
        videoPickSeed.bio,
      );
    }, [allVideoSends, bestVideoSend, videoPickSeed.bio]);

    const sendsVideoQueue = useMemo<VideoQueueItem[] | undefined>(() => {
      const source =
        sortedRankListRuns.length > 0 ? sortedRankListRuns : allRuns;
      const seenUrls = new Set<string>();
      const queue: VideoQueueItem[] = [];
      for (const item of source as Array<Record<string, unknown>>) {
        const highlight = toSendVideoHighlight(item);
        if (!highlight || !isSafeHttpUrl(highlight.videoUrl)) continue;
        if (seenUrls.has(highlight.videoUrl)) continue;
        seenUrls.add(highlight.videoUrl);
        queue.push({
          url: highlight.videoUrl,
          title:
            highlight.lvl > 0
              ? `${displayName} · ${highlight.challengeName} (LVL ${highlight.lvl})`
              : `${displayName} · ${highlight.challengeName}`,
          subtitle: highlight.dateStr || null,
        });
      }
      return queue.length > 1 ? queue : undefined;
    }, [sortedRankListRuns, allRuns, displayName]);

    const sortedRankListSets = useMemo(() => {
      const filtered = rankListSets.filter((item) =>
        matchesLocationFilter(item as Record<string, unknown>),
      );
      const sorted = [...filtered];
      sorted.sort((a: Record<string, unknown>, b: Record<string, unknown>) => {
        const rawDateA = a.date || a.dateSet;
        const rawDateB = b.date || b.dateSet;
        const aParsed = rawDateA ? parseCalendarDate(String(rawDateA))?.getTime() : undefined;
        const bParsed = rawDateB ? parseCalendarDate(String(rawDateB))?.getTime() : undefined;
        const aHasDate = typeof aParsed === "number" && !Number.isNaN(aParsed) && aParsed > 0;
        const bHasDate = typeof bParsed === "number" && !Number.isNaN(bParsed) && bParsed > 0;
        const aDate = aHasDate ? aParsed : 0;
        const bDate = bHasDate ? bParsed : 0;
        const aPts = Number(a.pts ?? a.points ?? 0);
        const bPts = Number(b.pts ?? b.points ?? 0);

        if (sortCategory === "date") {
          if (aHasDate && !bHasDate) return -1;
          if (!aHasDate && bHasDate) return 1;
          if (aHasDate && bHasDate) {
            const primary = aDate - bDate;
            if (primary !== 0)
              return sortDirection === "desc" ? -primary : primary;
          }
          if (bPts !== aPts) return bPts - aPts;
          return String(a.name || "").localeCompare(String(b.name || ""));
        }
        const primary = aPts - bPts;
        if (primary !== 0)
          return sortDirection === "desc" ? -primary : primary;
        if (aHasDate && !bHasDate) return -1;
        if (!aHasDate && bHasDate) return 1;
        if (bDate !== aDate) return bDate - aDate;
        return String(a.name || "").localeCompare(String(b.name || ""));
      });
      return sorted;
    }, [rankListSets, matchesLocationFilter, sortCategory, sortDirection]);

    const { featuredSetVideo, setsVideoQueue } = useMemo(() => {
      const setsPool = (
        sortedRankListSets.length > 0 ? sortedRankListSets : rankListSets
      ) as Array<Record<string, unknown>>;
      if (setsPool.length === 0) {
        return {
          featuredSetVideo: null as {
            videoUrl: string;
            challengeName: string;
            lvl: number;
            sends: number;
            role: string;
            dateMs: number;
            dateStr: string;
          } | null,
          setsVideoQueue: undefined as VideoQueueItem[] | undefined,
        };
      }

      const resolveSetChallengeVideo = (rec: Record<string, unknown>): string => {
        const challengeKey = String(
          rec.name || rec.label || rec.challenge || rec.pKey || "",
        )
          .trim()
          .toUpperCase();
        const skillMeta = challengeKey
          ? (dataContext?.cMet?.[challengeKey] as Record<string, unknown> | undefined)
          : undefined;
        const historyRuns = challengeKey
          ? dataContext?.skillRunsHistory?.[challengeKey]
          : undefined;
        const earliestHistoryVid = Array.isArray(historyRuns)
          ? historyRuns.find(
              (h) => typeof h?.videoUrl === "string" && isSafeHttpUrl(h.videoUrl.trim()),
            )?.videoUrl
          : undefined;

        const candidates = [
          rec.videoUrl,
          rec.firstRunVideoUrl,
          rec.demoVideo,
          skillMeta?.firstRunVideoUrl,
          earliestHistoryVid,
          skillMeta?.demoVideo,
        ];
        for (const c of candidates) {
          if (typeof c === "string" && isSafeHttpUrl(c.trim())) {
            return c.trim();
          }
        }
        return "";
      };

      const withVideo: Array<{
        videoUrl: string;
        challengeName: string;
        lvl: number;
        sends: number;
        role: string;
        dateMs: number;
        dateStr: string;
      }> = [];
      const seenUrls = new Set<string>();

      for (const rec of setsPool) {
        const videoUrl = resolveSetChallengeVideo(rec);
        if (!videoUrl || seenUrls.has(videoUrl)) continue;
        seenUrls.add(videoUrl);
        const challengeName = String(
          rec.name || rec.label || rec.challenge || rec.pKey || "CHALLENGE",
        )
          .trim()
          .toUpperCase();
        const skillMeta = dataContext?.cMet?.[challengeName];
        const lvl = Math.round(
          Number(rec.pts ?? rec.points ?? skillMeta?.points ?? 0),
        );
        const sends = Math.max(
          0,
          Math.round(
            Number(
              rec.sends ??
                rec.impact ??
                skillMeta?.totalAllTimeRuns ??
                skillMeta?.totalRuns ??
                0,
            ),
          ),
        );
        const role = String(rec.role || "SET").trim().toUpperCase();
        const rawDate = rec.date || rec.dateSet || skillMeta?.dateSet;
        const parsedDate = rawDate ? parseCalendarDate(String(rawDate)) : null;
        withVideo.push({
          videoUrl,
          challengeName,
          lvl,
          sends,
          role,
          dateMs: parsedDate?.getTime() || 0,
          dateStr: parsedDate ? formatYYYYMMDD(parsedDate) : "",
        });
      }

      if (withVideo.length === 0) {
        return { featuredSetVideo: null, setsVideoQueue: undefined };
      }

      // Highlight the setter's highest-impact Set Challenge (most community sends -> highest LVL -> LEAD -> newest)
      const bestSet = [...withVideo].sort((a, b) => {
        if (b.sends !== a.sends) return b.sends - a.sends;
        if (b.lvl !== a.lvl) return b.lvl - a.lvl;
        const aLead = a.role === "LEAD" ? 1 : 0;
        const bLead = b.role === "LEAD" ? 1 : 0;
        if (bLead !== aLead) return bLead - aLead;
        return b.dateMs - a.dateMs;
      })[0];

      const queue: VideoQueueItem[] | undefined =
        withVideo.length > 1
          ? withVideo.map((v) => ({
              url: v.videoUrl,
              title:
                v.lvl > 0
                  ? `${v.challengeName} (LVL ${v.lvl}) · Set by ${displayName}`
                  : `${v.challengeName} · Set by ${displayName}`,
              subtitle:
                [
                  `${v.sends} ${v.sends === 1 ? "SEND" : "SENDS"}`,
                  v.role,
                  v.dateStr,
                ]
                  .filter(Boolean)
                  .join(" · ") || null,
            }))
          : undefined;

      return {
        featuredSetVideo: bestSet || null,
        setsVideoQueue: queue,
      };
    }, [
      sortedRankListSets,
      rankListSets,
      dataContext?.cMet,
      dataContext?.skillRunsHistory,
      displayName,
    ]);

    // Non-fabricated Joined date: only compute from real dated sends/sets
    const memberSince = useMemo(() => {
      const dates: Date[] = [];
      allRuns.forEach((r: Record<string, unknown>) => {
        if (r.date) {
          const d = parseCalendarDate(String(r.date));
          if (d) dates.push(d);
        }
      });
      rankListSets.forEach((s: Record<string, unknown>) => {
        const dateVal = (s.dateSet || s.date) as string | undefined;
        if (dateVal) {
          const d = parseCalendarDate(dateVal);
          if (d) dates.push(d);
        }
      });
      if (dates.length === 0) return null;
      dates.sort((a, b) => a.getTime() - b.getTime());
      return formatYYYYMMDD(dates[0]);
    }, [allRuns, rankListSets]);

    const setterLevel = getSetterLevel(
      setterInfo?.impact || 0,
      setterInfo?.sets || 0,
    );
    const setterLeads =
      setterInfo?.leads ||
      skillsSet.filter((c) => c.role === "LEAD").length;
    const setterAssists =
      setterInfo?.assists ||
      skillsSet.filter((c) => c.role === "ASSIST").length;

    const handleTabChange = (nextTab: PlayerTab) => {
      setUiTab(nextTab);
      setLocationFilter({ country: null, city: null });
      React.startTransition(() => {
        setContentTab(nextTab);
      });
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set("tab", nextTab);
          return next;
        },
        { replace: true, state: location.state, preventScrollReset: true },
      );
      scrollToTop();
    };

    const handleModeChange = (nextMode: PlayerDivision) => {
      setUiMode(nextMode);
      React.startTransition(() => {
        setContentMode(nextMode);
      });
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set("mode", nextMode);
          return next;
        },
        { replace: true, state: location.state, preventScrollReset: true },
      );
      scrollToTop();
    };

    const hasActiveLocationFilter = Boolean(
      locationFilter.country || locationFilter.city,
    );

    const top10Summary = useMemo(
      () =>
        computeTop10ScorecardSummary(
          rankListRuns as ReadonlyArray<Record<string, unknown>>,
        ),
      [rankListRuns],
    );

    const displayRankListRuns = useMemo(() => {
      if (sortedRankListRuns.length === 0) return sortedRankListRuns;

      const buildSendSubtitle = (rec: Record<string, unknown>) => {
        const parsedDate = rec.date ? parseCalendarDate(String(rec.date)) : null;
        const dateLabel = parsedDate ? formatYYYYMMDD(parsedDate) : null;
        const isFirstSend = Boolean(parsedDate && Number(rec.rank) === 1);
        const challengeTitle = String(
          rec.label || rec.name || rec.pKey || "",
        ).toUpperCase();
        const skillMetaObj =
          (rec.skillMeta as Record<string, unknown> | undefined) ||
          dataContext?.cMet?.[challengeTitle];
        const rawCity = String(rec.city || skillMetaObj?.city || "").trim();
        const showCity =
          Boolean(rawCity) &&
          rawCity.toUpperCase() !== "UNKNOWN" &&
          !challengeTitle.includes(rawCity.toUpperCase());

        if (!dateLabel && !isFirstSend && !showCity) return null;

        return (
          <span className="inline-flex items-center gap-1.5 font-mono text-[10px] sm:text-[11px] font-bold tabular-nums tracking-tight max-w-full overflow-hidden whitespace-nowrap">
            {dateLabel && <span className="shrink-0">{dateLabel}</span>}
            {isFirstSend && (
              <>
                {dateLabel && (
                  <span aria-hidden="true" className="opacity-35 shrink-0">
                    ·
                  </span>
                )}
                <span
                  className={cn(
                    "font-black shrink-0",
                    isDark ? "text-blue-400" : "text-blue-700",
                  )}
                >
                  1ST SEND
                </span>
              </>
            )}
            {showCity && (
              <>
                {(dateLabel || isFirstSend) && (
                  <span aria-hidden="true" className="opacity-35 shrink-0">
                    ·
                  </span>
                )}
                <span className="truncate opacity-80">{rawCity.toUpperCase()}</span>
              </>
            )}
          </span>
        );
      };

      const annotated = sortedRankListRuns.map((item) => {
        const rec = item as Record<string, unknown>;
        const subtitle = buildSendSubtitle(rec);
        const key = resolveRunScorecardKey(rec);
        const isInTop10 =
          top10Summary.hasCutoff &&
          Boolean(key && top10Summary.top10Keys.has(key));
        return {
          ...rec,
          subtitle,
          accentRail: isInTop10,
          accentRailTitle: isInTop10
            ? "Counts toward Top-10 Rating"
            : undefined,
          mutePrimaryStat: top10Summary.hasCutoff && !isInTop10,
        };
      });

      if (!top10Summary.hasCutoff) {
        return annotated;
      }

      const isDefaultLevelDesc =
        sortCategory === "points" &&
        sortDirection === "desc" &&
        !hasActiveLocationFilter;

      if (
        isDefaultLevelDesc &&
        annotated.length > RATING_SCORECARD_SLOTS &&
        annotated
          .slice(0, RATING_SCORECARD_SLOTS)
          .every((r) => Boolean(r.accentRail))
      ) {
        const avgStr = top10Summary.top10Average.toFixed(2);
        const hasRange =
          top10Summary.ceilingLvl !== null && top10Summary.floorLvl !== null;
        const rangeMeta = hasRange
          ? `${top10Summary.ceilingLvl} CEILING · ${top10Summary.floorLvl} FLOOR`
          : undefined;
        return [
          ...annotated.slice(0, RATING_SCORECARD_SLOTS),
          {
            id: "top-10-rating-cutoff",
            isDivider: true,
            label: "TOP 10 AVG",
            dividerValue: avgStr,
            dividerMeta: rangeMeta,
            dividerAriaLabel: hasRange
              ? `Top 10 Average ${avgStr}, ${top10Summary.ceilingLvl} ceiling, ${top10Summary.floorLvl} floor`
              : `Top 10 Average ${avgStr}`,
          },
          ...annotated.slice(RATING_SCORECARD_SLOTS),
        ];
      }

      return annotated;
    }, [
      top10Summary,
      sortedRankListRuns,
      sortCategory,
      sortDirection,
      hasActiveLocationFilter,
      dataContext?.cMet,
      isDark,
    ]);

    const displayRankListSets = useMemo(() => {
      return sortedRankListSets.map((item) => {
        const rec = item as Record<string, unknown>;
        const rawDate = rec.date || rec.dateSet;
        const parsedDate = rawDate ? parseCalendarDate(String(rawDate)) : null;
        const dateLabel = parsedDate ? formatYYYYMMDD(parsedDate) : null;
        const sendsCount = Math.round(Number(rec.sends ?? rec.impact ?? 0));
        const roleStr = String(rec.role || "").toUpperCase();
        const isLead = roleStr === "LEAD";

        return {
          ...rec,
          subtitle: (
            <span className="inline-flex items-center gap-1.5 font-mono text-[10px] sm:text-[11px] font-bold tabular-nums tracking-tight max-w-full overflow-hidden whitespace-nowrap">
              {dateLabel && (
                <>
                  <span className="shrink-0">{dateLabel}</span>
                  <span aria-hidden="true" className="opacity-35 shrink-0">
                    ·
                  </span>
                </>
              )}
              <span className="shrink-0">
                {sendsCount} {sendsCount === 1 ? "SEND" : "SENDS"}
              </span>
              {roleStr && (
                <>
                  <span aria-hidden="true" className="opacity-35 shrink-0">
                    ·
                  </span>
                  <span
                    className={cn(
                      "font-black shrink-0",
                      isLead
                        ? isDark
                          ? "text-emerald-400"
                          : "text-emerald-700"
                        : "opacity-75",
                    )}
                  >
                    {roleStr}
                  </span>
                </>
              )}
            </span>
          ),
        };
      });
    }, [sortedRankListSets, isDark]);

    const apwUrl = pSlug
      ? appendEcosystemUtm(
          buildSisterAppUrl(CONFIG.LINKS.APW, {
            path: buildApwEntityPath(
              uiTab === "sets" ? "setter" : "player",
              pSlug,
            ),
            theme,
            forwardUtms: false,
          }),
          "player_bio",
          "apw",
          uiTab === "sets" ? "setter" : "player",
        )
      : null;

    const speedUrl = pSlug
      ? appendEcosystemUtm(
          buildSisterAppUrl(CONFIG.LINKS.SPEED_RUN, {
            path: `players/${pSlug}`,
            theme,
            forwardUtms: false,
          }),
          "player_bio",
          "speed-run",
          "player",
        )
      : null;

    const igUrl = meta.igHandle
      ? normalizeSocialUrl("instagram", String(meta.igHandle))
      : null;

    const handleExportStoryCard = async () => {
      if (storyStatus === "busy") return;
      setStoryStatus("busy");
      try {
        const isSetterFocus = uiTab === "sets" && skillsSet.length > 0;
        const seenNames = new Set<string>();
        const uniqueSentItems: Array<{ name: string; lvl: number }> = [];
        for (const r of rankListRuns as Array<Record<string, unknown>>) {
          const rawName = String(r.challenge || r.label || r.name || "").trim();
          if (!rawName) continue;
          const upper = rawName.toUpperCase();
          if (seenNames.has(upper)) continue;
          seenNames.add(upper);
          uniqueSentItems.push({
            name: rawName,
            lvl: Math.round(Number(r.pts ?? r.skillPoints ?? r.points ?? 0)),
          });
        }
        uniqueSentItems.sort((a, b) => b.lvl - a.lvl);

        const setItems = skillsSet.map((s) => ({
          name: String(s.name || ""),
          lvl: Math.round(Number(s.pts ?? s.points ?? 0)),
        }));

        const tierCounts = computeTierBreakdownFromScores(
          (isSetterFocus ? setItems : uniqueSentItems).map((i) => i.lvl),
        );

        const genderRaw = String(meta?.gender || player.gender || "").toUpperCase();
        const genderLabel =
          genderRaw === "F" ? "WOMEN" : genderRaw === "M" ? "MEN" : undefined;

        const outcome = await shareOrDownloadPlayerStoryCard({
          name: displayName,
          slug: pSlug || "player",
          flags: getCombinedFlags(meta || player),
          location: formatLocation(meta || player),
          genderLabel,
          division: contentMode,
          focus: isSetterFocus ? "setter" : "player",
          rank: stats.rank,
          rating: stats.rating,
          pts: stats.pts,
          sends: stats.sends,
          challenges: stats.challenges,
          firstSends: stats.firstSends,
          tierCounts,
          topItems: (isSetterFocus ? setItems : uniqueSentItems).slice(0, 3),
          setterLevel,
          sets: skillsSet.length,
          leads: setterLeads,
          assists: setterAssists,
          impact: setterInfo?.impact || 0,
          contributionScore: Number(meta?.contributionScore || 0),
        });

        if (outcome === "shared" || outcome === "downloaded") {
          setStoryStatus("done");
          if (storyTimerRef.current !== null) {
            window.clearTimeout(storyTimerRef.current);
          }
          storyTimerRef.current = window.setTimeout(() => {
            setStoryStatus("idle");
          }, 2000);
        } else {
          setStoryStatus("idle");
        }
      } catch {
        setStoryStatus("idle");
      }
    };

    const exportPlayerStoryRef = useRef(handleExportStoryCard);
    exportPlayerStoryRef.current = handleExportStoryCard;

    useEffect(() => {
      if (!headerActionsSlot) return;
      if (compareParam && compareParam !== "open") return;
      const isSetterFocus = uiTab === "sets" && skillsSet.length > 0;
      registerStoryAction({
        label: isSetterFocus
          ? "Save 9:16 Setter Story"
          : "Save 9:16 Player Story",
        onExportStory: () => exportPlayerStoryRef.current(),
        isBusy: storyStatus === "busy",
      });
      return () => registerStoryAction(null);
    }, [
      headerActionsSlot,
      registerStoryAction,
      compareParam,
      storyStatus,
      uiTab,
      skillsSet.length,
    ]);

    const tabOptions = useMemo(() => {
      const opts: Array<{ value: PlayerTab; label: string }> = [
        { value: "sends", label: "SENDS" },
      ];
      if (skillsSet.length > 0) {
        opts.push({ value: "sets", label: `SETS (${skillsSet.length})` });
      }
      opts.push({ value: "bio", label: "BIO" });
      return opts;
    }, [skillsSet.length]);

    const headerUtilityActions = (
      <div className="inline-flex items-center gap-0.5 relative shrink-0">
        {(pinToast || storyStatus === "done") && (
          <div className="absolute -bottom-9 right-0 px-2.5 py-1 bg-blue-600 text-white text-[10px] font-black uppercase tracking-widest rounded-lg shadow-xl pointer-events-none whitespace-nowrap z-50">
            {storyStatus === "done"
              ? "Story Saved"
              : pinToast === "pinned"
                ? "Pinned Profile"
                : "Unpinned"}
          </div>
        )}
        <button
          type="button"
          onClick={handleTogglePin}
          aria-pressed={isPinned}
          aria-label={
            isPinned
              ? `Unpin ${displayName}`
              : `Pin ${displayName} as your profile`
          }
          title={isPinned ? "Pinned profile (tap to unpin)" : "Pin profile"}
          className={cn(
            "p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl active:scale-95 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
            isPinned
              ? "text-blue-500 bg-blue-500/12"
              : isDark
                ? "text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                : "text-zinc-500 hover:text-zinc-950 hover:bg-black/[0.05]",
          )}
        >
          <Pin
            size={17}
            strokeWidth={2.5}
            className={cn(isPinned && "fill-current")}
          />
        </button>
        <button
          type="button"
          onClick={() => setCompareOpponent(compareParam ? null : "open")}
          aria-pressed={Boolean(compareParam)}
          aria-label={compareParam ? "Close head-to-head comparison" : `Compare ${displayName} head-to-head`}
          title={compareParam ? "Close comparison" : "Compare head-to-head"}
          className={cn(
            "p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl active:scale-95 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
            compareParam
              ? "text-blue-500 bg-blue-500/12"
              : isDark
                ? "text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                : "text-zinc-500 hover:text-zinc-950 hover:bg-black/[0.05]",
          )}
        >
          <ArrowLeftRight size={17} strokeWidth={2.5} />
        </button>
        {!headerActionsSlot && (
          <button
            type="button"
            onClick={handleExportStoryCard}
            disabled={storyStatus === "busy"}
            title="Export 9:16 Story Card PNG"
            aria-label="Export 9:16 Story Card PNG"
            className={cn(
              "p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl active:scale-95 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-60",
              storyStatus === "done"
                ? "text-emerald-500"
                : isDark
                  ? "text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                  : "text-zinc-500 hover:text-zinc-950 hover:bg-black/[0.05]",
            )}
          >
            {storyStatus === "busy" ? (
              <Loader2 size={17} className="animate-spin text-blue-500" />
            ) : storyStatus === "done" ? (
              <Check size={17} strokeWidth={2.5} />
            ) : (
              <ImageDown size={17} strokeWidth={2.5} />
            )}
          </button>
        )}
      </div>
    );

    const renderHeroVideo = (
      video: {
        videoUrl: string;
        challengeName: string;
        lvl: number;
        metaTokens: Array<string | null | undefined>;
      } | null,
      ariaPrefix: string,
      modalTitle: string,
      queue?: VideoQueueItem[],
    ) => {
      if (!video) return null;
      const tier = getSkillTierConfig(video.lvl);
      const startIndex = queue
        ? queue.findIndex((q) => q.url === video.videoUrl)
        : undefined;
      return (
        <div className="flex flex-col gap-1.5">
          <InspectorVideoStage
            videoUrl={video.videoUrl}
            ariaLabel={`${ariaPrefix}: ${video.challengeName}`}
            theme={theme}
            onPlay={() =>
              openVideo(
                video.videoUrl,
                modalTitle,
                queue,
                typeof startIndex === "number" && startIndex >= 0
                  ? startIndex
                  : undefined,
              )
            }
          />
          <div className="flex items-center justify-between gap-2 px-0.5 text-[10px] font-mono font-bold uppercase tracking-wider min-w-0">
            <span className="opacity-65 truncate">
              {video.metaTokens.filter(Boolean).join(" · ")}
            </span>
            {video.lvl > 0 && tier && (
              <span
                className={cn(
                  "font-black tabular-nums shrink-0",
                  isDark ? tier.textDarkCls : tier.textLightCls,
                )}
              >
                LVL {video.lvl} · {tier.tierName}
              </span>
            )}
          </div>
        </div>
      );
    };

    const headerExtra =
      !compareParam && uiTab === "sends" ? (
        <div className="flex flex-col gap-3">
          {renderHeroVideo(
            bestVideoSend
              ? {
                  videoUrl: bestVideoSend.videoUrl,
                  challengeName: bestVideoSend.challengeName,
                  lvl: bestVideoSend.lvl,
                  metaTokens: [
                    "BEST SEND",
                    bestVideoSend.challengeName,
                    bestVideoSend.dateStr,
                  ],
                }
              : null,
            "Play best verified send",
            bestVideoSend
              ? `${displayName} · ${bestVideoSend.challengeName}`
              : displayName,
            sendsVideoQueue,
          )}

          <CompactKpiStrip
            theme={theme}
            statContext="player"
            items={[
              {
                label: "RANK",
                value: stats.rank === "UR" ? "UR" : `#${stats.rank}`,
                hintTitle:
                  stats.rank === "UR" ? "Unranked (UR)" : "Global Rank",
                hint: "Requires 10+ unique challenges sent in this division to qualify.",
              },
              {
                label: "RATING",
                value: stats.rating.toFixed(2),
                hint: "Average level of Top 10 unique challenges sent (or all unique rated challenges if under 10).",
              },
              {
                label: "POINTS",
                value: stats.pts.toFixed(2),
                hint: "Total points across all unique challenges sent.",
              },
              {
                label: "SENDS",
                value: stats.sends,
                hint: `${stats.firstSends} first send${stats.firstSends === 1 ? "" : "s"} in this division.`,
              },
            ]}
          />
        </div>
      ) : !compareParam && uiTab === "sets" && skillsSet.length > 0 ? (
        <div className="flex flex-col gap-3">
          {renderHeroVideo(
            featuredSetVideo
              ? {
                  videoUrl: featuredSetVideo.videoUrl,
                  challengeName: featuredSetVideo.challengeName,
                  lvl: featuredSetVideo.lvl,
                  metaTokens: [
                    "TOP SET",
                    featuredSetVideo.challengeName,
                    `${featuredSetVideo.sends} ${
                      featuredSetVideo.sends === 1 ? "SEND" : "SENDS"
                    }`,
                    featuredSetVideo.role,
                  ],
                }
              : null,
            "Play featured set challenge",
            featuredSetVideo
              ? `${featuredSetVideo.challengeName} · Set by ${displayName}`
              : displayName,
            setsVideoQueue,
          )}

          <CompactKpiStrip
            theme={theme}
            statContext="setter"
            items={[
              {
                label: "LEVEL",
                value: setterLevel ? (
                  <span className="inline-flex items-center justify-center bg-red-600 text-white rounded px-1.5 py-0.5 text-xs leading-none">
                    L{setterLevel}
                  </span>
                ) : (
                  "-"
                ),
                hint: "Setter certification tier (L1: 10+ sets & 50+ impact · L2: 50+ sets & 300+ impact · L3: 300+ sets & 3,000+ impact).",
              },
              {
                label: "IMPACT",
                value: setterInfo?.impact || 0,
                accentClass: isDark ? "text-blue-400" : "text-blue-700",
                hint: "Total verified community sends across challenges set.",
              },
              {
                label: "SETS",
                value: skillsSet.length,
                hint: `${setterLeads} leads · ${setterAssists} assists`,
              },
              {
                label: "🪙",
                value: (meta.contributionScore || 0).toFixed(2),
                hint: "Contribution score: sends × 0.1 + leads × 0.2 + assists × 0.1.",
              },
            ]}
          />
        </div>
      ) : !compareParam && uiTab === "bio" ? (
        <div className="flex flex-col gap-3">
          {renderHeroVideo(
            bioVideoSend
              ? {
                  videoUrl: bioVideoSend.videoUrl,
                  challengeName: bioVideoSend.challengeName,
                  lvl: bioVideoSend.lvl,
                  metaTokens: [
                    bioVideoSend.videoUrl === bestVideoSend?.videoUrl
                      ? "BEST SEND"
                      : "SEND",
                    bioVideoSend.challengeName,
                    bioVideoSend.dateStr,
                  ],
                }
              : null,
            "Play verified send",
            bioVideoSend
              ? `${displayName} · ${bioVideoSend.challengeName}`
              : displayName,
            sendsVideoQueue,
          )}

          <CompactKpiStrip
            theme={theme}
            statContext="player"
            items={[
              {
                label: "JOINED",
                value: memberSince ? memberSince.slice(0, 4) : "-",
                hint: memberSince
                  ? `Earliest verified send or set: ${memberSince}.`
                  : "No dated sends or sets recorded yet.",
              },
              {
                label: "SENDS",
                value: allTimeSends,
                hint: "Total verified sends across all seasons.",
              },
              {
                label: "CITIES",
                value: Math.round(Number(meta.cities || 0)),
                hint: "Unique cities with verified sends all-time.",
              },
              {
                label: "COUNTRIES",
                value: Math.round(Number(meta.countries || 0)),
                hint: "Unique countries with verified sends all-time.",
              },
            ]}
          />
        </div>
      ) : undefined;

    return (
      <div
        className={cn(
          "flex flex-col relative pb-16 transition-colors",
          isDark ? "bg-[#030303] text-zinc-100" : "bg-white text-zinc-900",
        )}
      >
        {headerActionsSlot
          ? createPortal(headerUtilityActions, headerActionsSlot)
          : null}

        <ProfileHeader
          theme={theme}
          avatar={<FallbackAvatar name={displayName} sizeCls="text-xl" />}
          title={
            <span className="flex items-center gap-2">
              <span className="shrink-0 leading-none tracking-normal">
                {getCombinedFlags(meta || player)}
              </span>
              <span className="truncate">{displayName}</span>
            </span>
          }
          subtitle={
            <div className="flex items-center justify-between gap-2 w-full min-w-0 mt-0.5">
              <div className="flex items-center gap-1.5 opacity-60 font-black text-[11px] uppercase tracking-widest min-w-0">
                <MapPin size={12} className="shrink-0" />
                <span className="truncate">{formatLocation(meta || player)}</span>
              </div>
              {!headerActionsSlot && headerUtilityActions}
            </div>
          }
          extra={headerExtra}
        />

        {/* Full-body Head-to-Head takeover when compare param is active */}
        {compareParam ? (
          <ASRCompareDrawer
            basePlayer={player}
            opponentSlug={compareParam}
            onSelectOpponent={setCompareOpponent}
            onEntityClick={onEntityClick}
            dataContext={dataContext}
            division={uiMode}
            onDivisionChange={handleModeChange}
            theme={theme}
          />
        ) : (
          <>
            {/* Sticky tab bar with division toggle stacked on its own row */}
            <div
              ref={stickyTabBarRef}
              className={cn(
                "sticky -top-px z-40 px-4 py-2 border-b flex flex-col gap-2 transition-colors",
                isDark
                  ? "bg-[#030303] border-white/[0.08]"
                  : "bg-white border-black/[0.08]",
              )}
            >
              <InspectorSegmentedControl
                roleVariant="tablist"
                ariaLabel="Player sections"
                theme={theme}
                fullWidth
                value={uiTab === "sets" && skillsSet.length === 0 ? "sends" : uiTab}
                onChange={(t) => handleTabChange(t as PlayerTab)}
                options={tabOptions}
              />
              {uiTab === "sends" && (
                <SeasonSegmentedControl
                  ariaLabel="Player season"
                  theme={theme}
                  tone="subtle"
                  size="sm"
                  fullWidth
                  seasonLabel={activeSeasonLabel}
                  value={uiMode}
                  onChange={handleModeChange}
                />
              )}
            </div>

            <div className="flex flex-col flex-1">
              {contentTab === "sends" && (
                <InspectorTabContainer tight>
                  <div className="flex flex-col gap-3">
                    <div
                      ref={sendsHeaderRowRef}
                      className="flex items-center justify-between gap-2"
                    >
                      <SectionTitle noPadding>
                        VERIFIED SENDS (
                        {isOfflineUnhydratedDirectory &&
                        rankListRuns.length === 0
                          ? stats.sends > 0
                            ? stats.sends
                            : "—"
                          : sortedRankListRuns.length}
                        )
                      </SectionTitle>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setShowSimulator((prev) => {
                              const next = !prev;
                              if (next) {
                                setShowLocations(false);
                                pendingScrollTabRef.current = "sends";
                              }
                              return next;
                            })
                          }
                          aria-expanded={showSimulator}
                          aria-label="Toggle stat simulator"
                          title="Stat simulator"
                          className={cn(
                            "relative inline-flex items-center justify-center gap-1 px-2.5 min-h-[36px] rounded-xl border text-[10px] font-display font-black uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap after:content-[''] after:absolute after:-inset-y-1 after:-inset-x-0.5",
                            showSimulator
                              ? "bg-blue-600 border-blue-500 text-white"
                              : isDark
                                ? "bg-zinc-900/80 border-white/10 text-zinc-300 hover:text-white"
                                : "bg-zinc-100/90 border-black/10 text-zinc-700 hover:text-black",
                          )}
                        >
                          <Sliders size={12} strokeWidth={2.5} />
                        </button>
                        {rankListRuns.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setShowLocations((prev) => {
                                const next = !prev;
                                if (next) {
                                  setShowSimulator(false);
                                  pendingScrollTabRef.current = "sends";
                                }
                                return next;
                              })
                            }
                            aria-expanded={showLocations}
                            aria-label="Filter sends by country or city"
                            title="Filter by location"
                            className={cn(
                              "relative inline-flex items-center justify-center gap-1 px-2.5 min-h-[36px] rounded-xl border text-[10px] font-display font-black uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap after:content-[''] after:absolute after:-inset-y-1 after:-inset-x-0.5",
                              showLocations || hasActiveLocationFilter
                                ? "bg-blue-600 border-blue-500 text-white"
                                : isDark
                                  ? "bg-zinc-900/80 border-white/10 text-zinc-300 hover:text-white"
                                  : "bg-zinc-100/90 border-black/10 text-zinc-700 hover:text-black",
                            )}
                          >
                            <Globe size={12} strokeWidth={2.5} />
                            {hasActiveLocationFilter && (
                              <span className="max-w-[84px] truncate">
                                {locationFilter.city || locationFilter.country}
                              </span>
                            )}
                          </button>
                        )}
                        <InspectorSortMenu
                          theme={theme}
                          size="sm"
                          ariaLabel="Sort sends"
                          value={sortCategory}
                          direction={sortDirection}
                          onSelect={(next) => setSortState(next, "desc")}
                          onToggleDirection={() =>
                            setSortState(
                              sortCategory,
                              sortDirection === "desc" ? "asc" : "desc",
                            )
                          }
                          options={[
                            {
                              value: "points",
                              label: "LEVEL",
                              desc: "Sort by challenge level",
                            },
                            {
                              value: "date",
                              label: "DATE",
                              desc: "Sort by send date",
                            },
                          ]}
                        />
                      </div>
                    </div>

                    {showSimulator && (
                      <ASRRatingSimulator
                        player={player}
                        playerNormKey={playerNormKey}
                        division={contentMode}
                        onEntityClick={onEntityClick}
                        theme={theme}
                        defaultOpen={true}
                        onClose={() => setShowSimulator(false)}
                      />
                    )}

                    {showLocations && rankListRuns.length > 0 && (
                      <ASRLocationsCard
                        items={rankListRuns}
                        cMet={dataContext?.cMet}
                        mode="sends"
                        theme={theme}
                        selectedCountry={locationFilter.country}
                        selectedCity={locationFilter.city}
                        onSelectFilter={(country, city) =>
                          setLocationFilter({ country, city })
                        }
                        onOpenMap={(country, city) =>
                          handleOpenLocationsOnMap("sends", country, city)
                        }
                        defaultExpanded={true}
                        onClose={() => setShowLocations(false)}
                      />
                    )}

                    {sortedRankListRuns.length > 0 ? (
                      <ASRRankList
                        athletes={displayRankListRuns}
                        valueLabel="LVL"
                        onEntityClick={onEntityClick}
                        dataContext={dataContext}
                        hideSubtitle={false}
                        showDateSubtitle={true}
                        strictSendVideo={true}
                        entityType="challenge"
                      />
                    ) : isAwaitingDirectoryDetail &&
                      rankListRuns.length === 0 ? (
                      <ListSkeleton count={4} />
                    ) : isOfflineUnhydratedDirectory &&
                      rankListRuns.length === 0 ? (
                      <ASREmptyState
                        theme={theme}
                        title="OFFLINE DIRECTORY RECORD"
                        message="Individual send history will load automatically once you reconnect."
                      />
                    ) : (
                      <ASREmptyState
                        theme={theme}
                        title="NO VERIFIED SENDS"
                        message={
                          hasActiveLocationFilter
                            ? "No verified sends match the selected location."
                            : "This player has not logged any official sends in this division."
                        }
                        actionLabel={
                          hasActiveLocationFilter ? "CLEAR FILTER" : undefined
                        }
                        onAction={
                          hasActiveLocationFilter
                            ? () =>
                                setLocationFilter({ country: null, city: null })
                            : undefined
                        }
                      />
                    )}
                  </div>
                </InspectorTabContainer>
              )}

              {contentTab === "sets" && skillsSet.length > 0 && (
                <InspectorTabContainer tight>
                  <InspectorSpecGrid
                    theme={theme}
                    statContext="setter"
                    items={[
                      { label: "Leads", value: String(setterLeads) },
                      { label: "Assists", value: String(setterAssists) },
                      { label: "Films", value: String(meta.films || 0) },
                      {
                        label: "Avg Length",
                        value:
                          calculatedAvgLength > 0
                            ? `${Math.round(calculatedAvgLength)}m`
                            : "-",
                      },
                    ]}
                  />

                  {mappedSetsChartData.length > 0 && (
                    <InspectorDisclosure
                      title="52-WEEK SET ACTIVITY"
                      summary={`${mappedSetsChartData.length} SETS`}
                      theme={theme}
                    >
                      <ASRWeeklyActivityChart
                        sends={mappedSetsChartData}
                        type="set"
                        themeColor="emerald"
                        hideWhenEmpty={true}
                      />
                    </InspectorDisclosure>
                  )}

                  <div className="flex flex-col gap-3">
                    <div
                      ref={setsHeaderRowRef}
                      className="flex items-center justify-between gap-2"
                    >
                      <SectionTitle noPadding>
                        VERIFIED SETS ({sortedRankListSets.length})
                      </SectionTitle>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {rankListSets.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setShowLocations((prev) => {
                                const next = !prev;
                                if (next) pendingScrollTabRef.current = "sets";
                                return next;
                              })
                            }
                            aria-expanded={showLocations}
                            aria-label="Filter sets by country or city"
                            title="Filter by location"
                            className={cn(
                              "relative inline-flex items-center justify-center gap-1 px-2.5 min-h-[36px] rounded-xl border text-[10px] font-display font-black uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap after:content-[''] after:absolute after:-inset-y-1 after:-inset-x-0.5",
                              showLocations || hasActiveLocationFilter
                                ? "bg-blue-600 border-blue-500 text-white"
                                : isDark
                                  ? "bg-zinc-900/80 border-white/10 text-zinc-300 hover:text-white"
                                  : "bg-zinc-100/90 border-black/10 text-zinc-700 hover:text-black",
                            )}
                          >
                            <Globe size={12} strokeWidth={2.5} />
                            {hasActiveLocationFilter && (
                              <span className="max-w-[84px] truncate">
                                {locationFilter.city || locationFilter.country}
                              </span>
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            handleOpenLocationsOnMap(
                              "sets",
                              locationFilter.country,
                              locationFilter.city,
                            )
                          }
                          className={cn(
                            "relative inline-flex items-center gap-1 px-2.5 min-h-[36px] rounded-xl border text-[10px] font-display font-black uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap after:content-[''] after:absolute after:-inset-y-1 after:-inset-x-0.5",
                            isDark
                              ? "bg-blue-500/12 border-blue-500/30 text-blue-300 hover:bg-blue-500/20"
                              : "bg-blue-50 border-blue-500/30 text-blue-700 hover:bg-blue-100",
                          )}
                        >
                          <MapPin size={11} strokeWidth={2.5} />
                          <span>MAP ({sortedRankListSets.length})</span>
                        </button>

                        <InspectorSortMenu
                          theme={theme}
                          size="sm"
                          ariaLabel="Sort sets"
                          value={sortCategory}
                          direction={sortDirection}
                          onSelect={(next) => setSortState(next, "desc")}
                          onToggleDirection={() =>
                            setSortState(
                              sortCategory,
                              sortDirection === "desc" ? "asc" : "desc",
                            )
                          }
                          options={[
                            {
                              value: "points",
                              label: "LEVEL",
                              desc: "Sort by challenge level",
                            },
                            {
                              value: "date",
                              label: "DATE",
                              desc: "Sort by date set",
                            },
                          ]}
                        />
                      </div>
                    </div>

                    {showLocations && rankListSets.length > 0 && (
                      <ASRLocationsCard
                        items={rankListSets}
                        cMet={dataContext?.cMet}
                        mode="sets"
                        theme={theme}
                        selectedCountry={locationFilter.country}
                        selectedCity={locationFilter.city}
                        onSelectFilter={(country, city) =>
                          setLocationFilter({ country, city })
                        }
                        onOpenMap={(country, city) =>
                          handleOpenLocationsOnMap("sets", country, city)
                        }
                        defaultExpanded={true}
                        onClose={() => setShowLocations(false)}
                      />
                    )}

                    {displayRankListSets.length > 0 ? (
                      <ASRRankList
                        athletes={displayRankListSets}
                        valueLabel="LVL"
                        onEntityClick={onEntityClick}
                        dataContext={dataContext}
                        hideSubtitle={false}
                        showDateSubtitle={true}
                        videoAccent="emerald"
                        entityType="challenge"
                      />
                    ) : (
                      <ASREmptyState
                        theme={theme}
                        title="NO VERIFIED SETS"
                        message={
                          hasActiveLocationFilter
                            ? "No verified sets match the selected location."
                            : "This player has not set any official challenges yet."
                        }
                        actionLabel={
                          hasActiveLocationFilter ? "CLEAR FILTER" : undefined
                        }
                        onAction={
                          hasActiveLocationFilter
                            ? () =>
                                setLocationFilter({ country: null, city: null })
                            : undefined
                        }
                      />
                    )}
                  </div>
                </InspectorTabContainer>
              )}

              {contentTab === "bio" && (
                <InspectorTabContainer tight>
                  {/* Weekly activity locked to All-Time sends */}
                  {allActivityRuns.length > 0 && (
                    <InspectorDisclosure
                      title="52-WEEK SEND ACTIVITY"
                      summary={`${allTimeSends} ${allTimeSends === 1 ? "SEND" : "SENDS"}`}
                      theme={theme}
                    >
                      <ASRWeeklyActivityChart
                        sends={allActivityRuns}
                        type="send"
                        themeColor="blue"
                        hideWhenEmpty={true}
                      />
                    </InspectorDisclosure>
                  )}

                  {/* Career Details locked to All-Time */}
                  <div className="flex flex-col gap-2">
                    <SectionTitle>CAREER DETAILS</SectionTitle>
                    <InspectorSpecGrid
                      theme={theme}
                      statContext="player"
                      items={[
                        {
                          label: "All-Time Sends",
                          value: String(allTimeSends),
                        },
                        {
                          label: "1st Sends",
                          value: String(meta.firstSends || 0),
                        },
                        {
                          label: "Sets",
                          value: String(skillsSet.length),
                        },
                        {
                          label: "Films",
                          value: String(meta.films || 0),
                        },
                        ...(memberSince
                          ? [{ label: "Joined", value: memberSince }]
                          : []),
                        {
                          label: "🪙",
                          value: (meta.contributionScore || 0).toFixed(2),
                        },
                      ]}
                    />
                  </div>

                  {/* Affiliations */}
                  <div className="flex flex-col gap-2">
                    <SectionTitle>AFFILIATIONS</SectionTitle>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {meta.homeGym && meta.homeGym !== "UNAFFILIATED" && (
                        <BioRow
                          theme={theme}
                          icon={<Building2 size={16} />}
                          label="HOME GYM"
                          value={String(meta.homeGym)}
                          onClick={() =>
                            onEntityClick("gym", {
                              name: String(meta.homeGym),
                              category: "gyms",
                            })
                          }
                        />
                      )}
                      {meta.teams && meta.teams.length > 0
                        ? meta.teams.map(
                            (t: Record<string, unknown> | string, i: number) => {
                              const teamName =
                                typeof t === "string" ? t : t?.name;
                              return (
                                <BioRow
                                  key={`${String(teamName)}-${i}`}
                                  theme={theme}
                                  icon={<Users size={16} />}
                                  label={
                                    meta.teams && meta.teams.length > 1
                                      ? `TEAM ${i + 1}`
                                      : "TEAM"
                                  }
                                  value={String(teamName)}
                                  onClick={() =>
                                    onEntityClick("team", {
                                      name: String(teamName),
                                      category: "teams",
                                    })
                                  }
                                />
                              );
                            },
                          )
                        : (!meta.homeGym ||
                            meta.homeGym === "UNAFFILIATED") && (
                            <BioRow
                              theme={theme}
                              icon={<Users size={16} />}
                              label="STATUS"
                              value="UNAFFILIATED"
                            />
                          )}
                    </div>
                  </div>

                  {/* Footwear (Strictly non-commercial plain text on personal profiles) */}
                  <div className="flex flex-col gap-2">
                    <SectionTitle>FOOTWEAR</SectionTitle>
                    <BioRow
                      theme={theme}
                      icon={<Footprints size={16} />}
                      label="SHOE"
                      value={assignedShoe.model}
                    />
                  </div>

                  {/* Socials */}
                  {igUrl && meta.igHandle && (
                    <div className="flex flex-col gap-2">
                      <SectionTitle>SOCIALS</SectionTitle>
                      <BioRow
                        theme={theme}
                        icon={<InstagramIcon size={16} />}
                        label="INSTAGRAM"
                        value={`@${String(meta.igHandle).replace(/^@/, "")}`}
                        href={igUrl}
                      />
                    </div>
                  )}

                  {/* Cross-Ecosystem Profiles */}
                  {(apwUrl || speedUrl) && (
                    <div className="flex flex-col gap-2">
                      <SectionTitle>APEX ECOSYSTEM</SectionTitle>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {speedUrl && (
                          <a
                            href={speedUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() =>
                              trackEvent("outbound_click", {
                                link_url: speedUrl,
                                link_type: "bio_speed_run",
                              })
                            }
                            className={cn(
                              "min-h-[44px] px-3.5 py-2 rounded-xl border flex items-center justify-between gap-2 text-[11px] font-display font-black uppercase tracking-wider transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                              isDark
                                ? "bg-zinc-950/70 border-white/[0.08] text-zinc-200 hover:border-[#f4792f]/45 hover:text-white"
                                : "bg-zinc-50/80 border-black/[0.08] text-zinc-800 hover:border-[#f4792f]/45 hover:text-zinc-950",
                            )}
                          >
                            <span className="inline-flex items-center gap-2 min-w-0">
                              <span className="w-2 h-2 rounded-full bg-[#f4792f] shrink-0" />
                              <span className="leading-snug">APEX SPEED RUN</span>
                            </span>
                            <ArrowUpRight size={13} className="opacity-60 shrink-0" />
                          </a>
                        )}
                        {apwUrl && (
                          <a
                            href={apwUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() =>
                              trackEvent("outbound_click", {
                                link_url: apwUrl,
                                link_type: "bio_apw",
                              })
                            }
                            className={cn(
                              "min-h-[44px] px-3.5 py-2 rounded-xl border flex items-center justify-between gap-2 text-[11px] font-display font-black uppercase tracking-wider transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                              isDark
                                ? "bg-zinc-950/70 border-white/[0.08] text-zinc-200 hover:border-white/30 hover:text-white"
                                : "bg-zinc-50/80 border-black/[0.08] text-zinc-800 hover:border-zinc-900/30 hover:text-zinc-950",
                            )}
                          >
                            <span className="inline-flex items-center gap-2 min-w-0">
                              <span
                                className={cn(
                                  "w-2 h-2 rounded-full shrink-0",
                                  isDark ? "bg-white" : "bg-zinc-900",
                                )}
                              />
                              <span className="leading-snug">APEX PARKOUR WORLD</span>
                            </span>
                            <ArrowUpRight size={13} className="opacity-60 shrink-0" />
                          </a>
                        )}
                      </div>
                    </div>
                  )}

                  {memberSince && (
                    <div className="hidden" aria-hidden="true">
                      <Calendar size={14} />
                    </div>
                  )}
                </InspectorTabContainer>
              )}

              {/* Player footer: strictly FREE-ONLY ecosystem promos */}
              <div className="px-4 pt-2 pb-4">
                <CompactPromoFooter
                  scope="player"
                  entityKey={playerNormKey}
                  entityKind={uiTab === "sets" ? "setter" : "player"}
                  entityName={displayName}
                  entitySlug={pSlug}
                  entityCountry={meta?.countryName || meta?.country}
                  entityLocation={formatLocation(meta || player)}
                  isCertifiedSetter={Boolean(setterLevel)}
                  theme={theme}
                />
              </div>
            </div>
          </>
        )}
      </div>
    );
  },
);
