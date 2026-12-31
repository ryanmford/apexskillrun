import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useSearchParams, useLocation, useNavigate } from "react-router-dom";
import {
  MapPin,
  Navigation,
  Play,
  Plus,
  ArrowUpRight,
  Copy,
  Check,
  Clock,
  X,
  Bookmark,
  ChevronDown,
  ChevronUp,
  ImageDown,
  Loader2,
  Globe,
  Eye,
  Send,
} from "lucide-react";
import {
  ACTIVE_SEASON_YEAR,
  MIN_CONSENSUS_VOTES_REQUIRED,
  cn,
  CONFIG,
  computeConsensusChallengeLvl,
  formatLocation,
  getCombinedFlags,
  getSkillRating,
  getSkillTierConfig,
  isPlaceholderPlayer,
  isQualifiedAthlete,
  isSafeHttpUrl,
  QUALIFICATION_CHALLENGES_REQUIRED,
  formatIsoCalendarDate,
  normalizeDivisionParam,
  parseCalendarDate,
  sanitizeFeltLvl,
  scrollToTopSmooth,
  slugify,
  buildApwEntityPath,
  buildSisterAppUrl,
  appendEcosystemUtm,
  trackEvent,
  normalizeName,
  matchesPlayerIdentity,
} from "../../lib/asr-utils";
import {
  collectChallengeConsensusVotes,
  computeChallengeSendImpact,
} from "../../lib/asr-client-stats";
import {
  buildChallengeCalloutCopy,
  buildChallengeCalloutUrl,
  parseCalloutParams,
} from "../../lib/callout-link";
import {
  resolveProtectedFirstSender,
  shareOrDownloadChallengeStoryCard,
} from "../../lib/asr-story-card";
import { extractPlayerClearedSkills } from "../../lib/asr-snapshot";
import { buildStreetViewPanoUrl } from "../../lib/geo-utils";
import {
  matchesChallengeReceipt,
  removeLocalReceipt,
  resolveReceiptStatus,
} from "../../lib/submission-utils";
import { fetchChallengeDetail } from "../../hooks/useASRData";
import { useLocalReceiptsSummary } from "../../hooks/useLocalReceiptsSummary";
import { useOnlineStatus } from "../../hooks/useOnlineStatus";
import { useShareAction } from "../../hooks/useShareAction";
import { useAppStore, type VideoQueueItem } from "../../store/useAppStore";
import { useDataStore } from "../../store/useDataStore";
import {
  MAX_SESSION_QUEUE_ITEMS,
  useQueueCapToast,
  useSessionQueueStore,
} from "../../store/useSessionQueueStore";
import {
  ProfileHeader,
  InspectorVideoStage,
  ASRPatronPill,
  AdoptChallengeStrip,
  CompactKpiStrip,
  CompactPromoFooter,
  InspectorSegmentedControl,
  SeasonSegmentedControl,
  DivisionSegmentedControl,
  InspectorSpecGrid,
  InspectorSortMenu,
  SectionTitle,
  InspectorTabContainer,
  type InspectorSpecItem,
} from "./InspectorComponents";
import { ASRRankList } from "../list/ASRRankList";
import { ASREmptyState } from "../common/ASREmptyState";
import { ListSkeleton } from "../common/Skeletons";
import { ASRWeeklyActivityChart } from "./ASRWeeklyActivityChart";
import { InspectorDisclosure } from "./InspectorDisclosure";
import { SetterDisplay } from "./SetterDisplay";
import {
  ModalScrollContext,
  ModalHeaderActionsContext,
  ModalStoryActionContext,
} from "../common/ASRBaseModal";
import {
  PlayerProfile,
  SkillData,
  ASRDataContext,
  SkillSendRecord,
} from "../../types";

type SkillTab = "leaderboards" | "info";
type SkillDivision = "all-time" | "2026";
type SkillGender = "M" | "F";
type SkillSortKey = "date" | "name";
type ShowcaseVideoId = "first" | "men" | "women" | "demo";

interface ShowcaseVideoSource {
  id: ShowcaseVideoId;
  label: string;
  url: string;
  caption: string;
}

function resolveInitialTab(urlTab: string | null): SkillTab {
  if (urlTab === "info" || urlTab === "stats" || urlTab === "bio") return "info";
  return "leaderboards";
}

function resolveInitialGender(urlTab: string | null, urlGender: string | null): SkillGender {
  if (urlGender === "F" || urlGender === "women" || urlTab === "women") return "F";
  return "M";
}

interface SkillDetailsProps {
  challenge: SkillData;
  dataContext: ASRDataContext;
  onEntityClick: (type: string, data: Record<string, unknown>) => void;
  theme: "light" | "dark";
}

export const SkillDetails = React.memo(
  ({ challenge, dataContext, onEntityClick, theme }: SkillDetailsProps) => {
    const {
      cMet = {},
      atMet = {},
      pRaw = {},
      skillRunsHistory = {},
    } = dataContext || {};
    const isDark = theme === "dark";
    const isOnline = useOnlineStatus();
    const openVideo = useAppStore((s) => s.openVideo);
    const openSubmitModal = useAppStore((s) => s.openSubmitModal);
    const userLocation = useAppStore((s) => s.userLocation);
    const pinnedPlayerKey = useAppStore((s) => s.pinnedPlayerKey);
    const setLastViewedChallengeName = useAppStore(
      (s) => s.setLastViewedChallengeName,
    );
    const playerList_M_AT = useDataStore((s) => s.playerList_M_AT);
    const playerList_F_AT = useDataStore((s) => s.playerList_F_AT);
    const playerList_M_2026 = useDataStore((s) => s.playerList_M_2026);
    const playerList_F_2026 = useDataStore((s) => s.playerList_F_2026);
    const atPerfsStore = useDataStore((s) => s.atPerfs);
    const season26PerfsStore = useDataStore((s) => s.season26Perfs);
    const lbATStore = useDataStore((s) => s.lbAT);
    const lbSeason26Store = useDataStore((s) => s.lbSeason26);
    const cName = (challenge?.name || "").toUpperCase();
    const meta = useMemo(
      () => (cMet[cName] || challenge || {}) as SkillData,
      [cMet, cName, challenge],
    );
    const cSlug = slugify(cName);
    const snapshotKind = useDataStore((s) => s.snapshotKind);
    const isChallengeHydrated = useDataStore((s) =>
      cName ? Boolean(s.hydratedChallenges[cName]) : false,
    );
    const isHydratingChallenge = useDataStore((s) =>
      cSlug ? Boolean(s.detailLoading[`challenge:${cSlug}`]) : false,
    );
    const submissionStatuses = useDataStore((s) => s.submissionStatuses);
    const isAwaitingDirectoryDetail =
      isOnline &&
      (isHydratingChallenge ||
        (Boolean(dataContext.isDirectoryOnly || snapshotKind === "directory") &&
          !isChallengeHydrated));

    const isQueuedInSession = useSessionQueueStore((s) =>
      cName ? s.queuedNames.includes(cName) : false,
    );
    const queuedCount = useSessionQueueStore((s) => s.queuedNames.length);
    const toggleSessionChallenge = useSessionQueueStore((s) => s.toggleChallenge);
    const isQueueCapToastVisible = useQueueCapToast();

    const coordsShare = useShareAction(1800);
    const calloutShare = useShareAction(2000);
    const [notesExpanded, setNotesExpanded] = useState(false);
    const [sessionToast, setSessionToast] = useState<
      "queued" | "removed" | null
    >(null);
    const [selectedVideoId, setSelectedVideoId] =
      useState<ShowcaseVideoId | null>(null);
    const { receipts: localReceipts } = useLocalReceiptsSummary();
    const sessionTimerRef = useRef<number | null>(null);

    useEffect(() => {
      setSelectedVideoId(null);
      if (meta?.name || challenge?.name) {
        setLastViewedChallengeName(String(meta?.name || challenge?.name).trim());
      }
    }, [cName, meta?.name, challenge?.name, setLastViewedChallengeName]);

    const pendingChallengeReceipts = useMemo(() => {
      const history = skillRunsHistory[cName] || [];
      const lbM = lbATStore?.M?.[cName];
      const lbF = lbATStore?.F?.[cName];
      return localReceipts
        .filter((r) => matchesChallengeReceipt(r, cName))
        .map((r) => {
          const pKey = normalizeName(r.playerName);
          const verifiedByHistory =
            history.some((h) => h.pKey === pKey) ||
            Boolean(lbM && lbM[pKey] !== undefined) ||
            Boolean(lbF && lbF[pKey] !== undefined);
          const status = resolveReceiptStatus(r, submissionStatuses, verifiedByHistory);
          return { receipt: r, status };
        })
        .filter((item) => item.status.state !== "approved");
    }, [localReceipts, cName, skillRunsHistory, lbATStore, submissionStatuses]);

    useEffect(() => {
      return () => {
        if (sessionTimerRef.current !== null) {
          window.clearTimeout(sessionTimerRef.current);
        }
      };
    }, []);

    useEffect(() => {
      if (
        cName &&
        snapshotKind === "directory" &&
        !isChallengeHydrated
      ) {
        fetchChallengeDetail(cName);
      }
    }, [cName, snapshotKind, isChallengeHydrated]);

    const scrollRef = React.useContext(ModalScrollContext);
    const headerActionsSlot = React.useContext(ModalHeaderActionsContext);
    const registerStoryAction = React.useContext(ModalStoryActionContext);
    const scrollToTop = () => {
      if (scrollRef?.current && scrollRef.current.scrollTop > 150) {
        scrollToTopSmooth(scrollRef.current);
      }
    };

    const [searchParams, setSearchParams] = useSearchParams();
    const location = useLocation();
    const navigate = useNavigate();

    const urlTab = searchParams.get("tab");
    const urlGender = searchParams.get("gender");
    const urlMode = searchParams.get("mode");
    const eventTypeMode = searchParams.get("eventType");

    const resolvedUrlTab = resolveInitialTab(urlTab);
    const resolvedUrlGender = resolveInitialGender(urlTab, urlGender);

    const activeSeasonYear =
      dataContext.activeSeasonYear || ACTIVE_SEASON_YEAR;
    const activeSeasonLabel = String(activeSeasonYear);

    const resolveMode = (
      modeParam: string | null,
      eventParam: string | null,
    ): SkillDivision => {
      if (modeParam) {
        const normMode = normalizeDivisionParam(modeParam, activeSeasonYear);
        if (normMode === "2026" || modeParam === "all-time") return normMode;
      }
      if (eventParam) {
        return normalizeDivisionParam(eventParam, activeSeasonYear);
      }
      return "all-time";
    };

    const resolvedUrlMode = resolveMode(urlMode, eventTypeMode);

    const [uiTab, setUiTab] = useState<SkillTab>(resolvedUrlTab);
    const [contentTab, setContentTab] = useState<SkillTab>(resolvedUrlTab);
    const [uiGender, setUiGender] = useState<SkillGender>(resolvedUrlGender);
    const [contentGender, setContentGender] =
      useState<SkillGender>(resolvedUrlGender);
    const [uiMode, setUiMode] = useState<SkillDivision>(resolvedUrlMode);
    const [contentMode, setContentMode] =
      useState<SkillDivision>(resolvedUrlMode);

    // Sync Back/Forward URL changes cleanly without clobbering local transitions
    useEffect(() => {
      setUiTab(resolvedUrlTab);
      setContentTab(resolvedUrlTab);
    }, [resolvedUrlTab]);

    useEffect(() => {
      if (urlTab === "men" || urlTab === "women" || urlGender) {
        setUiGender(resolvedUrlGender);
        setContentGender(resolvedUrlGender);
      }
    }, [urlTab, urlGender, resolvedUrlGender]);

    useEffect(() => {
      setUiMode(resolvedUrlMode);
      setContentMode(resolvedUrlMode);
    }, [resolvedUrlMode]);

    const urlSort = searchParams.get("sort");
    const urlDir = searchParams.get("dir");
    const sortKey: SkillSortKey = urlSort === "name" ? "name" : "date";
    const sortDirection: "asc" | "desc" = urlDir === "desc" ? "desc" : "asc";

    const updateSort = (nextKey: SkillSortKey, nextDir: "asc" | "desc") => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set("sort", nextKey);
          next.set("dir", nextDir);
          return next;
        },
        { replace: true, state: location.state, preventScrollReset: true },
      );
    };

    const handleTabChange = (nextTab: SkillTab) => {
      setUiTab(nextTab);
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

    const handleGenderChange = (nextGender: SkillGender) => {
      setUiGender(nextGender);
      React.startTransition(() => {
        setContentGender(nextGender);
      });
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set("gender", nextGender);
          if (next.get("tab") === "men" || next.get("tab") === "women") {
            next.set("tab", "leaderboards");
          }
          return next;
        },
        { replace: true, state: location.state, preventScrollReset: true },
      );
    };

    const handleModeChange = (nextMode: SkillDivision) => {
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

    const allSkillRuns = useMemo(() => {
      interface SkillRunEntry extends Record<string, unknown> {
        pKey?: string;
        athlete?: string;
        gender?: string;
        country?: string;
        flag?: string;
        date?: string | null;
        feedOrder?: number;
        videoUrl?: string;
        isInterim?: boolean;
        challenge?: string;
        label?: string;
      }
      let runList: SkillRunEntry[] = [];
      if (skillRunsHistory[cName]) {
        runList = (skillRunsHistory[cName] as SkillRunEntry[])
          .filter(
            (r) =>
              !r?.isInterim &&
              !isPlaceholderPlayer(String(r?.athlete || r?.pKey || "")),
          )
          .map((r) => {
            const pKey = String(r.pKey || "");
            return {
              ...r,
              athlete: atMet[pKey]?.name || r.athlete || pKey,
              gender: atMet[pKey]?.gender || r.gender || "M",
              country:
                atMet[pKey]?.countryName || atMet[pKey]?.country || r.country,
              flag: atMet[pKey]?.region || atMet[pKey]?.flag || r.flag,
            };
          });
      } else {
        const allTimePlayers = pRaw["all-time"] || {};
        Object.entries(allTimePlayers).forEach(([pKey, playerRuns]) => {
          if (isPlaceholderPlayer(String(atMet[pKey]?.name || pKey))) return;
          if (Array.isArray(playerRuns)) {
            const filtered = (playerRuns as SkillRunEntry[]).filter(
              (r) => String(r.challenge || r.label || "").toUpperCase() === cName,
            );
            filtered.forEach((r) => {
              runList.push({
                ...r,
                pKey,
                athlete: atMet[pKey]?.name || pKey,
                gender: atMet[pKey]?.gender || "M",
                country: atMet[pKey]?.countryName || atMet[pKey]?.country,
                flag: atMet[pKey]?.region || atMet[pKey]?.flag,
              });
            });
          }
        });
      }
      return runList;
    }, [pRaw, cName, atMet, skillRunsHistory]);

    const recordsM = useMemo<SkillSendRecord[]>(
      () =>
        contentMode === "2026"
          ? dataContext.skillRecords_M_2026?.[cName] || []
          : dataContext.skillRecords_M_AT?.[cName] || [],
      [
        contentMode,
        cName,
        dataContext.skillRecords_M_AT,
        dataContext.skillRecords_M_2026,
      ],
    );

    const recordsF = useMemo<SkillSendRecord[]>(
      () =>
        contentMode === "2026"
          ? dataContext.skillRecords_F_2026?.[cName] || []
          : dataContext.skillRecords_F_AT?.[cName] || [],
      [
        contentMode,
        cName,
        dataContext.skillRecords_F_AT,
        dataContext.skillRecords_F_2026,
      ],
    );

    const sortRecords = React.useCallback(
      (records: SkillSendRecord[]) => {
        const filtered = records.filter(
          (r) =>
            !r?.isInterim &&
            !isPlaceholderPlayer(String(r?.athlete || r?.name || r?.pKey || "")),
        );
        const sorted = [...filtered];
        sorted.sort((a, b) => {
          const aName = String(
            atMet[a.pKey]?.name || a.pKey || a.athlete || "",
          ).toUpperCase();
          const bName = String(
            atMet[b.pKey]?.name || b.pKey || b.athlete || "",
          ).toUpperCase();

          if (sortKey === "name") {
            const cmp = aName.localeCompare(bName);
            return sortDirection === "desc" ? -cmp : cmp;
          }

          const aParsed = a.date ? parseCalendarDate(a.date)?.getTime() : undefined;
          const bParsed = b.date ? parseCalendarDate(b.date)?.getTime() : undefined;
          const aHasDate = typeof aParsed === "number" && !Number.isNaN(aParsed);
          const bHasDate = typeof bParsed === "number" && !Number.isNaN(bParsed);

          // Always keep undated legacy sends below dated sends
          if (aHasDate && !bHasDate) return -1;
          if (!aHasDate && bHasDate) return 1;

          if (aHasDate && bHasDate && aParsed !== bParsed) {
            const primary = aParsed - bParsed;
            return sortDirection === "desc" ? -primary : primary;
          }

          const aOrder = typeof a.feedOrder === "number" ? a.feedOrder : -1;
          const bOrder = typeof b.feedOrder === "number" ? b.feedOrder : -1;
          if (aOrder !== bOrder) {
            const feedCmp = bOrder - aOrder;
            return sortDirection === "desc" ? -feedCmp : feedCmp;
          }

          const aRank = typeof a.rank === "number" ? a.rank : Infinity;
          const bRank = typeof b.rank === "number" ? b.rank : Infinity;
          if (aRank !== bRank) {
            const rankCmp = aRank - bRank;
            return sortDirection === "desc" ? -rankCmp : rankCmp;
          }

          return aName.localeCompare(bName);
        });
        return sorted;
      },
      [sortDirection, sortKey, atMet],
    );

    const sortedRecordsM = useMemo(
      () => sortRecords(recordsM),
      [recordsM, sortRecords],
    );
    const sortedRecordsF = useMemo(
      () => sortRecords(recordsF),
      [recordsF, sortRecords],
    );

    const activeRecords =
      contentGender === "M" ? sortedRecordsM : sortedRecordsF;

    const displayActiveRecords = useMemo(() => {
      if (activeRecords.length === 0) return activeRecords;
      const hasUndatedLegacy = activeRecords.some(
        (r) => !r.date || !parseCalendarDate(String(r.date)),
      );

      return activeRecords.map((r) => {
        const parsedDate = r.date ? parseCalendarDate(String(r.date)) : null;
        const dateStr = parsedDate ? formatIsoCalendarDate(String(r.date)) : null;
        const isFirstSend =
          !hasUndatedLegacy && Boolean(parsedDate) && Number(r.rank) === 1;
        const feltLvl = sanitizeFeltLvl(r.feltLvl);

        return {
          ...r,
          subtitle: (
            <span className="inline-flex items-center gap-1.5 font-mono text-[10px] sm:text-[11px] font-bold tabular-nums tracking-tight max-w-full overflow-hidden whitespace-nowrap">
              <span className={cn("shrink-0", !dateStr && "opacity-60")}>
                {dateStr || "LEGACY SEND"}
              </span>
              {isFirstSend && (
                <>
                  <span aria-hidden="true" className="opacity-35 shrink-0">
                    /
                  </span>
                  <span
                    className={cn(
                      "font-black shrink-0",
                      isDark ? "text-blue-400" : "text-blue-600",
                    )}
                  >
                    1ST SEND
                  </span>
                </>
              )}
              {feltLvl !== null && (
                <>
                  <span aria-hidden="true" className="opacity-35 shrink-0">
                    /
                  </span>
                  <span className="opacity-75 shrink-0">FELT {feltLvl}</span>
                </>
              )}
            </span>
          ),
        };
      });
    }, [activeRecords, isDark]);

    const atRecordsM = useMemo<SkillSendRecord[]>(
      () =>
        (dataContext.skillRecords_M_AT?.[cName] || []).filter(
          (r) => !r.isInterim,
        ),
      [dataContext.skillRecords_M_AT, cName],
    );
    const atRecordsF = useMemo<SkillSendRecord[]>(
      () =>
        (dataContext.skillRecords_F_AT?.[cName] || []).filter(
          (r) => !r.isInterim,
        ),
      [dataContext.skillRecords_F_AT, cName],
    );

    const ratingInt = Math.round(getSkillRating(meta));
    const tierCfg = getSkillTierConfig(ratingInt);
    const lengthNum = meta.length ? parseFloat(String(meta.length)) : NaN;
    const hasLength = !Number.isNaN(lengthNum) && lengthNum > 0;
    const lengthInt = hasLength ? Math.round(lengthNum) : 0;
    const elevNum = meta.elevation ? parseFloat(String(meta.elevation)) : NaN;
    const hasElev = !Number.isNaN(elevNum) && String(meta.elevation ?? "").trim() !== "";
    const elevInt = hasElev ? Math.round(elevNum) : 0;

    const divisionSendCount = sortedRecordsM.length + sortedRecordsF.length;
    const totalAllTimePlayers = Math.max(
      atRecordsM.length + atRecordsF.length,
      Number(meta.totalAllTimeAthletes ?? challenge?.totalAllTimeAthletes ?? 0) || 0,
    );

    const consensusGrade = useMemo(() => {
      const nonSetterVotes = collectChallengeConsensusVotes(allSkillRuns, meta);
      if (nonSetterVotes.length > 0) {
        return computeConsensusChallengeLvl(ratingInt, nonSetterVotes);
      }
      if (allSkillRuns.length > 0) {
        return { consensusLvl: null, gradeVotesCount: 0 };
      }
      const fallbackVotes =
        Number(meta.gradeVotesCount ?? challenge?.gradeVotesCount ?? 0) || 0;
      const fallbackConsensus = sanitizeFeltLvl(
        meta.consensusLvl ?? challenge?.consensusLvl,
      );
      return {
        consensusLvl:
          fallbackVotes >= MIN_CONSENSUS_VOTES_REQUIRED
            ? fallbackConsensus
            : null,
        gradeVotesCount: fallbackVotes,
      };
    }, [
      allSkillRuns,
      meta,
      ratingInt,
      challenge?.gradeVotesCount,
      challenge?.consensusLvl,
    ]);

    const resolvedCoords: [number, number] | null = useMemo(() => {
      if (Array.isArray(meta.parsedCoords) && meta.parsedCoords.length === 2) {
        return [Number(meta.parsedCoords[0]), Number(meta.parsedCoords[1])];
      }
      if (
        Array.isArray(challenge?.parsedCoords) &&
        challenge.parsedCoords.length === 2
      ) {
        return [
          Number(challenge.parsedCoords[0]),
          Number(challenge.parsedCoords[1]),
        ];
      }
      const match = String(meta.coordinates || "").match(
        /(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/,
      );
      return match ? [parseFloat(match[1]), parseFloat(match[2])] : null;
    }, [meta.parsedCoords, meta.coordinates, challenge?.parsedCoords]);

    const distanceFromUserKm = useMemo(() => {
      if (!userLocation || !resolvedCoords) return null;
      const toRad = (deg: number) => (deg * Math.PI) / 180;
      const R = 6371;
      const dLat = toRad(resolvedCoords[0] - userLocation[0]);
      const dLon = toRad(resolvedCoords[1] - userLocation[1]);
      const lat1 = toRad(userLocation[0]);
      const lat2 = toRad(resolvedCoords[0]);
      const h =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
      return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
    }, [userLocation, resolvedCoords]);

    const destinationParam = resolvedCoords
      ? `${resolvedCoords[0]},${resolvedCoords[1]}`
      : meta.coordinates
        ? String(meta.coordinates).trim()
        : null;

    const directionsUrl = destinationParam
      ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destinationParam)}`
      : null;

    const streetViewUrl = useMemo(
      () => buildStreetViewPanoUrl(resolvedCoords),
      [resolvedCoords],
    );

    const { firstRunVideoUrl, showcaseVideos } = useMemo(() => {
      const hasLegacyUndated = allSkillRuns.some((r) => !r.date);
      const datedWithVideo = allSkillRuns
        .filter((r) => Boolean(r.videoUrl && r.date))
        .sort((a, b) => {
          const dateA = parseCalendarDate(String(a.date || ""))?.getTime() ?? Infinity;
          const dateB = parseCalendarDate(String(b.date || ""))?.getTime() ?? Infinity;
          if (dateA !== dateB) return dateA - dateB;
          const orderA = typeof a.feedOrder === "number" ? a.feedOrder : -1;
          const orderB = typeof b.feedOrder === "number" ? b.feedOrder : -1;
          return orderB - orderA;
        });

      const firstVidEntry = datedWithVideo[0] || null;
      const firstVid = firstVidEntry ? String(firstVidEntry.videoUrl || "") || null : null;

      const menCandidates = [
        ...datedWithVideo.filter((r) => String(r.gender || "M").toUpperCase() !== "F"),
        ...allSkillRuns.filter(
          (r) => !r.date && r.videoUrl && String(r.gender || "M").toUpperCase() !== "F",
        ),
      ];
      const womenCandidates = [
        ...datedWithVideo.filter((r) => String(r.gender || "").toUpperCase() === "F"),
        ...allSkillRuns.filter(
          (r) => !r.date && r.videoUrl && String(r.gender || "").toUpperCase() === "F",
        ),
      ];

      const sources: ShowcaseVideoSource[] = [];
      if (firstVid && firstVidEntry) {
        const label = hasLegacyUndated ? "EARLIEST VIDEO" : "1ST SEND";
        const athleteLabel = String(firstVidEntry.athlete || "").trim();
        const dateLabel = formatIsoCalendarDate(firstVidEntry.date);
        sources.push({
          id: "first",
          label,
          url: firstVid,
          caption: [label, athleteLabel, dateLabel].filter(Boolean).join(" / "),
        });
      }

      const topMen = menCandidates[0];
      if (topMen?.videoUrl && !sources.some((s) => s.url === topMen.videoUrl)) {
        const athleteLabel = String(topMen.athlete || "").trim();
        const dateLabel = formatIsoCalendarDate(topMen.date);
        sources.push({
          id: "men",
          label: "MEN'S",
          url: String(topMen.videoUrl),
          caption: ["MEN'S SEND", athleteLabel, dateLabel].filter(Boolean).join(" / "),
        });
      }

      const topWomen = womenCandidates[0];
      if (topWomen?.videoUrl && !sources.some((s) => s.url === topWomen.videoUrl)) {
        const athleteLabel = String(topWomen.athlete || "").trim();
        const dateLabel = formatIsoCalendarDate(topWomen.date);
        sources.push({
          id: "women",
          label: "WOMEN'S",
          url: String(topWomen.videoUrl),
          caption: ["WOMEN'S SEND", athleteLabel, dateLabel].filter(Boolean).join(" / "),
        });
      }

      const officialDemo = meta.demoVideo ? String(meta.demoVideo).trim() : "";
      if (officialDemo && !sources.some((s) => s.url === officialDemo)) {
        sources.push({
          id: "demo",
          label: sources.length > 0 ? "DEMO" : "OFFICIAL DEMO",
          url: officialDemo,
          caption: "OFFICIAL CHALLENGE DEMO",
        });
      }

      return { firstRunVideoUrl: firstVid, showcaseVideos: sources };
    }, [allSkillRuns, meta.demoVideo]);

    const rulesUrl = firstRunVideoUrl || meta.demoVideo || null;
    const activeShowcaseVideo = useMemo(() => {
      if (showcaseVideos.length === 0) return null;
      return (
        showcaseVideos.find((s) => s.id === selectedVideoId) || showcaseVideos[0]
      );
    }, [showcaseVideos, selectedVideoId]);

    // Deduplicated swipeable video queue across showcase clips + active division verified sends
    const challengeVideoQueue = useMemo<VideoQueueItem[]>(() => {
      const seen = new Set<string>();
      const queue: VideoQueueItem[] = [];
      for (const s of showcaseVideos) {
        if (!s.url || !isSafeHttpUrl(s.url) || seen.has(s.url)) continue;
        seen.add(s.url);
        queue.push({
          url: s.url,
          title: `${cName} / ${s.label}`,
          subtitle: s.caption,
        });
      }
      const orderedRecords =
        contentGender === "M"
          ? [...sortedRecordsM, ...sortedRecordsF]
          : [...sortedRecordsF, ...sortedRecordsM];
      for (const r of orderedRecords) {
        const rawUrl = String(r?.videoUrl || "").trim();
        if (!rawUrl || !isSafeHttpUrl(rawUrl) || seen.has(rawUrl)) continue;
        seen.add(rawUrl);
        const resolvedName =
          (r.pKey && atMet?.[r.pKey]?.name) ||
          r.name ||
          (r as { athlete?: string }).athlete ||
          r.pKey ||
          "PLAYER";
        const athleteName = String(resolvedName)
          .trim()
          .toUpperCase();
        const dateStr = r.date ? formatIsoCalendarDate(String(r.date)) : "";
        queue.push({
          url: rawUrl,
          title: `${athleteName} / ${cName}`,
          subtitle: [athleteName, dateStr || "LEGACY SEND"]
            .filter(Boolean)
            .join(" / "),
        });
      }
      return queue;
    }, [cName, showcaseVideos, contentGender, sortedRecordsM, sortedRecordsF, atMet]);

    const openChallengeClip = React.useCallback(
      (url: string, fallbackTitle: string) => {
        const startIdx = challengeVideoQueue.findIndex((q) => q.url === url);
        openVideo(
          url,
          fallbackTitle,
          challengeVideoQueue,
          startIdx >= 0 ? startIdx : undefined,
        );
      },
      [challengeVideoQueue, openVideo],
    );

    // Empirical Difficulty Calibration & Send Telemetry
    const telemetry = useMemo(() => {
      const totalSenders = atRecordsM.length + atRecordsF.length;
      const ratingByKey = new Map<string, number>();
      [...(playerList_M_AT || []), ...(playerList_F_AT || [])].forEach(
        (p: PlayerProfile) => {
          if (
            p &&
            !p.isDivider &&
            p.pKey &&
            Number(p.rating) > 0 &&
            isQualifiedAthlete(p) &&
            p.currentRank !== "UR" &&
            p.rank !== "UR"
          ) {
            ratingByKey.set(p.pKey, Number(p.rating));
          }
        },
      );

      const senderRatings: number[] = [];
      [...atRecordsM, ...atRecordsF].forEach((rec) => {
        const r = ratingByKey.get(rec.pKey);
        if (typeof r === "number" && r > 0) senderRatings.push(r);
      });
      senderRatings.sort((a, b) => a - b);

      let medianSenderRating: number | null = null;
      if (senderRatings.length > 0) {
        const mid = Math.floor(senderRatings.length / 2);
        medianSenderRating =
          senderRatings.length % 2 === 1
            ? senderRatings[mid]
            : (senderRatings[mid - 1] + senderRatings[mid]) / 2;
      }

      const calibrationDelta =
        medianSenderRating !== null && ratingInt > 0
          ? medianSenderRating - ratingInt
          : null;

      return {
        menCount: atRecordsM.length,
        womenCount: atRecordsF.length,
        totalSenders,
        medianSenderRating,
        calibrationDelta,
      };
    }, [atRecordsM, atRecordsF, playerList_M_AT, playerList_F_AT, ratingInt]);

    const pinnedStatus = useMemo(() => {
      if (!pinnedPlayerKey) return null;
      const useSeasonPool =
        contentMode === "2026" && Boolean(meta.is2026Skill);
      const mensPool = useSeasonPool ? playerList_M_2026 : playerList_M_AT;
      const womensPool = useSeasonPool ? playerList_F_2026 : playerList_F_AT;

      let matchedMens = (mensPool || []).find(
        (p: PlayerProfile) =>
          p && !p.isDivider && matchesPlayerIdentity(p, pinnedPlayerKey),
      );
      let matchedWomens = !matchedMens
        ? (womensPool || []).find(
            (p: PlayerProfile) =>
              p && !p.isDivider && matchesPlayerIdentity(p, pinnedPlayerKey),
          )
        : undefined;

      // If pinned player has 0 sends in 2026 so far, synthesize their 0-send 2026 baseline from All-Time identity
      if (!matchedMens && !matchedWomens && useSeasonPool) {
        const atM = (playerList_M_AT || []).find(
          (p: PlayerProfile) =>
            p && !p.isDivider && matchesPlayerIdentity(p, pinnedPlayerKey),
        );
        const atF = !atM
          ? (playerList_F_AT || []).find(
              (p: PlayerProfile) =>
                p && !p.isDivider && matchesPlayerIdentity(p, pinnedPlayerKey),
            )
          : undefined;
        const base = atM || atF;
        if (base) {
          const zeroBaseline: PlayerProfile = {
            ...base,
            rank: "UR",
            currentRank: "UR",
            rating: 0,
            pts: 0,
            sends: 0,
            challenges: 0,
            firstSends: 0,
          };
          if (atM) matchedMens = zeroBaseline;
          else matchedWomens = zeroBaseline;
        }
      }

      const player = matchedMens || matchedWomens;
      if (!player) return null;

      const divisionPool = matchedMens ? mensPool : womensPool;
      const perfsSource = useSeasonPool ? season26PerfsStore : atPerfsStore;
      const lbSource = useSeasonPool ? lbSeason26Store : lbATStore;

      const { cleared, scores } = extractPlayerClearedSkills(
        player.pKey,
        perfsSource,
        lbSource,
        cMet,
      );

      return computeChallengeSendImpact({
        player,
        divisionPool,
        cleared,
        uniqueScores: scores,
        challengeName: cName,
        challengeLvl: ratingInt,
      });
    }, [
      pinnedPlayerKey,
      contentMode,
      meta.is2026Skill,
      playerList_M_AT,
      playerList_F_AT,
      playerList_M_2026,
      playerList_F_2026,
      atPerfsStore,
      season26PerfsStore,
      lbATStore,
      lbSeason26Store,
      cMet,
      cName,
      ratingInt,
    ]);

    const handleFilterMapByTier = (e?: React.MouseEvent) => {
      e?.stopPropagation();
      if (ratingInt <= 0) return;
      const nextParams = new URLSearchParams();
      const eventTypeParam = searchParams.get("eventType");
      if (eventTypeParam) nextParams.set("eventType", eventTypeParam);
      nextParams.set("rating", tierCfg.id);
      navigate(`/challenges?${nextParams.toString()}`, {
        replace: false,
        state: {},
      });
    };

    const handleToggleSessionQueue = () => {
      if (!cName) return;
      if (!isQueuedInSession && queuedCount >= MAX_SESSION_QUEUE_ITEMS) {
        toggleSessionChallenge(cName);
        return;
      }
      const nextState = isQueuedInSession ? "removed" : "queued";
      toggleSessionChallenge(cName);
      setSessionToast(nextState);
      if (sessionTimerRef.current !== null) {
        window.clearTimeout(sessionTimerRef.current);
      }
      sessionTimerRef.current = window.setTimeout(() => {
        setSessionToast(null);
      }, 1800);
    };

    const { triggerCopy: triggerCopyCoords } = coordsShare;
    const handleCopyCoords = React.useCallback(async () => {
      if (!destinationParam) return;
      await triggerCopyCoords(destinationParam);
    }, [destinationParam, triggerCopyCoords]);

    const handleViewOnMap = () => {
      navigate(`/challenges?q=${encodeURIComponent(cName)}`, {
        replace: false,
        state: {},
      });
    };

    const handleOpenSubmit = () => {
      openSubmitModal({
        challengeName: cName,
        challengeLvl: ratingInt > 0 ? ratingInt : undefined,
        location: formatLocation(meta),
      });
    };

    const [storyStatus, setStoryStatus] = useState<"idle" | "busy" | "done">("idle");
    const storyTimerRef = useRef<number | null>(null);

    useEffect(() => {
      return () => {
        if (storyTimerRef.current !== null) {
          window.clearTimeout(storyTimerRef.current);
        }
      };
    }, []);

    const protectedFirstSender = useMemo(
      () => resolveProtectedFirstSender(allSkillRuns),
      [allSkillRuns],
    );

    const handleExportChallengeStory = async () => {
      if (storyStatus === "busy") return;
      setStoryStatus("busy");
      try {
        const outcome = await shareOrDownloadChallengeStoryCard({
          name: cName,
          slug: slugify(cName) || "challenge",
          flags: getCombinedFlags(meta),
          location: formatLocation(meta),
          division: contentMode,
          lvl: ratingInt,
          lengthM: hasLength ? lengthInt : null,
          elevationM: hasElev ? elevInt : null,
          type: meta.type || null,
          textures: meta.textures || null,
          dateSet: meta.dateSet || null,
          sends: divisionSendCount,
          menSends: sortedRecordsM.length,
          womenSends: sortedRecordsF.length,
          firstSender: protectedFirstSender,
          leadSetters: String(meta.leadSetters || meta.setter || "").trim() || null,
          medianSenderRating: telemetry.medianSenderRating,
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

    const exportChallengeStoryRef = useRef(handleExportChallengeStory);
    exportChallengeStoryRef.current = handleExportChallengeStory;

    useEffect(() => {
      if (!headerActionsSlot) return;
      registerStoryAction({
        label: "Save 9:16 Challenge Story",
        onExportStory: () => exportChallengeStoryRef.current(),
        isBusy: storyStatus === "busy",
      });
      return () => registerStoryAction(null);
    }, [headerActionsSlot, registerStoryAction, storyStatus]);

    const scoutingMetaParts = useMemo(() => {
      const parts: string[] = [];
      if (meta.type && meta.type.toUpperCase() !== "STANDARD") {
        parts.push(meta.type.toUpperCase());
      }
      if (meta.textures) {
        parts.push(String(meta.textures).toUpperCase());
      }
      const rawLeads = String(meta.leadSetters || meta.setter || "").trim();
      if (rawLeads) {
        parts.push(`SET BY ${rawLeads.toUpperCase()}`);
      }
      return parts;
    }, [meta.type, meta.textures, meta.leadSetters, meta.setter]);

    const cleanNotes = typeof meta.notes === "string" ? meta.notes.trim() : "";

    const hasPaidSponsor = Boolean(
      typeof meta.sponsorName === "string" && meta.sponsorName.trim(),
    );

    const showInlineDemoButton = Boolean(rulesUrl && !activeShowcaseVideo);
    const actionCount =
      1 +
      (showInlineDemoButton ? 1 : 0) +
      (directionsUrl ? 1 : 0) +
      (streetViewUrl ? 1 : 0);
    const actionGridCls =
      actionCount >= 4
        ? "grid-cols-2 sm:grid-cols-4"
        : actionCount === 3
          ? "grid-cols-3"
          : actionCount === 2
            ? "grid-cols-2"
            : "grid-cols-1";

    const specItems = useMemo<InspectorSpecItem[]>(() => {
      const items: InspectorSpecItem[] = [
        {
          label: "Level",
          value:
            ratingInt > 0
              ? `LVL ${ratingInt} / ${tierCfg.tierName}`
              : meta.difficulty || "UNRATED",
        },
        ...(consensusGrade.gradeVotesCount > 0 && consensusGrade.consensusLvl !== null
          ? [
              {
                label: "Community Vote",
                value: `LVL ${consensusGrade.consensusLvl} (${consensusGrade.gradeVotesCount} vote${consensusGrade.gradeVotesCount === 1 ? "" : "s"})`,
              },
            ]
          : []),
        {
          label: "All-Time Players",
          value: String(totalAllTimePlayers),
        },
        {
          label: "Total Sends",
          value: String(Math.max(totalAllTimePlayers, allSkillRuns.length)),
        },
        {
          label: "Length",
          value: hasLength ? `${lengthInt}m` : "-",
        },
        {
          label: "Elevation",
          value: hasElev ? `${elevInt > 0 ? `+${elevInt}` : elevInt}m` : "-",
        },
        {
          label: "Type",
          value: meta.type || "Standard",
        },
        ...(meta.textures
          ? [
              {
                label: "Textures",
                value: meta.textures,
              },
            ]
          : []),
        {
          label: "Date Set",
          value: meta.dateSet || "-",
        },
      ];

      if (telemetry.medianSenderRating !== null) {
        items.push({
          label: "Median Sender",
          value: telemetry.medianSenderRating.toFixed(2),
        });
      }
      if (telemetry.calibrationDelta !== null) {
        const deltaStr = `${telemetry.calibrationDelta > 0 ? "+" : ""}${telemetry.calibrationDelta.toFixed(2)}`;
        items.push({
          label: "vs Assigned LVL",
          value: (
            <span
              className={cn(
                Math.abs(telemetry.calibrationDelta) <= 5
                  ? "text-emerald-500"
                  : telemetry.calibrationDelta > 5
                    ? "text-amber-500"
                    : "text-blue-500",
              )}
            >
              {deltaStr}
            </span>
          ),
        });
      }
      if (telemetry.totalSenders > 0) {
        items.push({
          label: "Men / Women Split",
          value: `${telemetry.menCount} MEN / ${telemetry.womenCount} WOMEN`,
          fullWidth: true,
        });
      }
      if (destinationParam) {
        items.push({
          label: "Coordinates",
          fullWidth: true,
          value: (
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs tabular-nums truncate">
                {destinationParam}
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                {streetViewUrl && (
                  <a
                    href={streetViewUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Open curb-level 360° Street View"
                    aria-label={`Open 360 degree Street View for ${cName}`}
                    className={cn(
                      "relative py-1.5 px-2.5 rounded-lg border inline-flex items-center gap-1.5 text-[10px] font-mono font-black uppercase tracking-wider transition-colors shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-blue-500 after:content-[''] after:absolute after:-inset-y-2 after:-inset-x-1",
                      isDark
                        ? "bg-zinc-900 border-white/10 text-zinc-300 hover:text-white"
                        : "bg-white border-black/10 text-zinc-700 hover:text-black",
                    )}
                  >
                    <Eye size={12} />
                    <span>360°</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={handleCopyCoords}
                  title={`Copy GPS coordinates (${destinationParam})`}
                  aria-label="Copy GPS coordinates"
                  className={cn(
                    "relative py-1.5 px-2.5 rounded-lg border inline-flex items-center gap-1.5 text-[10px] font-mono font-black uppercase tracking-wider transition-colors cursor-pointer shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-blue-500 after:content-[''] after:absolute after:-inset-y-2 after:-inset-x-1",
                    coordsShare.status === "copied"
                      ? "bg-emerald-500/15 border-emerald-500/35 text-emerald-500"
                      : coordsShare.status === "failed"
                        ? "bg-rose-500/15 border-rose-500/35 text-rose-500"
                        : isDark
                          ? "bg-zinc-900 border-white/10 text-zinc-300 hover:text-white"
                          : "bg-white border-black/10 text-zinc-700 hover:text-black",
                  )}
                >
                  {coordsShare.status === "copied" ? (
                    <Check size={12} />
                  ) : (
                    <Copy size={12} />
                  )}
                  <span>
                    {coordsShare.status === "copied"
                      ? "COPIED"
                      : coordsShare.status === "failed"
                        ? "FAILED"
                        : "COPY GPS"}
                  </span>
                </button>
              </div>
            </div>
          ),
        });
      }
      return items;
    }, [
      ratingInt,
      tierCfg.tierName,
      meta.difficulty,
      meta.type,
      meta.textures,
      meta.dateSet,
      totalAllTimePlayers,
      consensusGrade,
      allSkillRuns.length,
      hasLength,
      lengthInt,
      hasElev,
      elevInt,
      telemetry,
      destinationParam,
      streetViewUrl,
      cName,
      coordsShare.status,
      isDark,
      handleCopyCoords,
    ]);

    const divisionExcludedMessage =
      contentMode === "2026" && !meta.is2026Skill
        ? `This challenge is not included in the ${activeSeasonLabel} Season.`
        : null;

    const calloutPayload = useMemo(
      () => parseCalloutParams(searchParams),
      [searchParams],
    );

    const callerSendVideoUrl = useMemo(() => {
      if (!calloutPayload) return null;
      const targetKey = normalizeName(calloutPayload.callerName);
      if (!targetKey) return null;
      const matched = allSkillRuns.find((r) => {
        if (!r || !r.videoUrl) return false;
        const candidates = [
          r.name,
          (r as { athlete?: string }).athlete,
          r.pKey,
          r.pKey ? atMet?.[r.pKey]?.name : "",
        ];
        return candidates.some(
          (val) => Boolean(val) && normalizeName(String(val)) === targetKey,
        );
      });
      return matched?.videoUrl ? String(matched.videoUrl) : null;
    }, [calloutPayload, allSkillRuns, atMet]);

    const handleDismissCallout = () => {
      const next = new URLSearchParams(searchParams);
      next.delete("callout");
      next.delete("lvl");
      setSearchParams(next, { replace: true, preventScrollReset: true });
    };

    const handleShareCallout = async () => {
      const callerLabel = pinnedStatus?.playerName || undefined;
      const calloutUrl = buildChallengeCalloutUrl({
        challengeName: cName,
        callerName: callerLabel,
        lvl: ratingInt > 0 ? ratingInt : undefined,
      });
      const calloutText = buildChallengeCalloutCopy({
        challengeName: cName,
        callerName: callerLabel,
        lvl: ratingInt > 0 ? ratingInt : undefined,
      });

      await calloutShare.triggerShare({
        title: `${cName} / APEX SKILL RUN`,
        text: calloutText,
        url: calloutUrl,
      });
    };

    const headerUtilityActions = (
      <div className="inline-flex items-center gap-0.5 relative shrink-0">
        {(isQueueCapToastVisible ||
          sessionToast ||
          calloutShare.status !== "idle" ||
          storyStatus === "done") && (
          <div
            className={cn(
              "absolute -bottom-9 right-0 px-2.5 py-1 text-white text-[10px] font-black uppercase tracking-widest rounded-lg shadow-xl pointer-events-none whitespace-nowrap z-50",
              isQueueCapToastVisible
                ? "bg-amber-600"
                : calloutShare.status === "failed"
                  ? "bg-rose-600"
                  : "bg-blue-600",
            )}
          >
            {isQueueCapToastVisible
              ? `Queue Full (${MAX_SESSION_QUEUE_ITEMS}/${MAX_SESSION_QUEUE_ITEMS} Max)`
              : calloutShare.status === "copied"
                ? "Callout Copied"
                : calloutShare.status === "shared"
                  ? "Callout Shared"
                  : calloutShare.status === "failed"
                    ? "Copy Blocked"
                    : storyStatus === "done"
                      ? "Story Saved"
                      : sessionToast === "queued"
                        ? "Queued in Session"
                        : "Removed from Session"}
          </div>
        )}
        <button
          type="button"
          onClick={() => void handleShareCallout()}
          aria-label={`Callout a friend to send ${cName}`}
          title="Callout a friend to send this challenge"
          className={cn(
            "p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl active:scale-95 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
            calloutShare.status === "copied" || calloutShare.status === "shared"
              ? "text-emerald-500"
              : calloutShare.status === "failed"
                ? "text-rose-500"
                : isDark
                  ? "text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                  : "text-zinc-500 hover:text-zinc-950 hover:bg-black/[0.05]",
          )}
        >
          {calloutShare.status === "copied" ||
          calloutShare.status === "shared" ? (
            <Check size={17} strokeWidth={2.5} />
          ) : (
            <Send size={17} strokeWidth={2.5} />
          )}
        </button>
        <button
          type="button"
          onClick={handleToggleSessionQueue}
          aria-pressed={isQueuedInSession}
          aria-label={
            isQueuedInSession
              ? "Remove challenge from session queue"
              : "Add challenge to session queue"
          }
          title={
            isQueuedInSession
              ? "Queued in your outdoor session (click to remove)"
              : "Bookmark into today's session queue"
          }
          className={cn(
            "p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl active:scale-95 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
            isQueuedInSession
              ? "text-blue-500 bg-blue-500/12"
              : isDark
                ? "text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                : "text-zinc-500 hover:text-zinc-950 hover:bg-black/[0.05]",
          )}
        >
          <Bookmark
            size={18}
            strokeWidth={2.5}
            className={cn(isQueuedInSession && "fill-current")}
          />
        </button>
        {!headerActionsSlot && (
          <button
            type="button"
            onClick={handleExportChallengeStory}
            disabled={storyStatus === "busy"}
            title="Export 9:16 Challenge Story Card PNG"
            aria-label="Export 9:16 Challenge Story Card PNG"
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
              <Loader2 size={18} className="animate-spin text-blue-500" />
            ) : storyStatus === "done" ? (
              <Check size={18} strokeWidth={2.5} />
            ) : (
              <ImageDown size={18} strokeWidth={2.5} />
            )}
          </button>
        )}
      </div>
    );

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
          title={
            <span className="flex items-center gap-2.5">
              <span className="shrink-0 leading-none">
                {getCombinedFlags(meta)}
              </span>
              <span className="truncate">{cName}</span>
            </span>
          }
          subtitle={
            <div className="flex items-center justify-between gap-2 w-full min-w-0 mt-0.5">
              <button
                type="button"
                onClick={handleViewOnMap}
                title="View spot on Challenge Map"
                aria-label={`View ${cName} on Challenge Map`}
                className={cn(
                  "relative group inline-flex items-center gap-1.5 py-1 text-left text-[11px] font-black uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-md min-w-0 after:content-[''] after:absolute after:-inset-y-2.5 after:-inset-x-1.5",
                  isDark
                    ? "text-zinc-400 hover:text-white"
                    : "text-zinc-500 hover:text-zinc-950",
                )}
              >
                <MapPin
                  size={12}
                  className="shrink-0 opacity-80 group-hover:text-blue-500 transition-colors"
                />
                <span className="truncate group-hover:underline underline-offset-4">
                  {formatLocation(meta)}
                </span>
                {distanceFromUserKm !== null && (
                  <>
                    <span aria-hidden="true" className="opacity-40 shrink-0">
                      /
                    </span>
                    <span className="font-mono tabular-nums text-blue-500 shrink-0">
                      {distanceFromUserKm.toFixed(2)} KM
                    </span>
                  </>
                )}
                <ArrowUpRight
                  size={12}
                  className="shrink-0 opacity-50 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all"
                />
              </button>
              {!headerActionsSlot && headerUtilityActions}
            </div>
          }
          extra={
            <div className="flex flex-col gap-2.5">
              {activeShowcaseVideo && (
                <div className="flex flex-col gap-1.5">
                  <InspectorVideoStage
                    videoUrl={activeShowcaseVideo.url}
                    ariaLabel={`Play ${cName} ${activeShowcaseVideo.label} video`}
                    theme={theme}
                    onPlay={() =>
                      openChallengeClip(
                        activeShowcaseVideo.url,
                        `${cName} / ${activeShowcaseVideo.label}`,
                      )
                    }
                  />
                  <div className="text-[10px] font-mono font-bold uppercase tracking-wider opacity-65 truncate px-0.5">
                    {activeShowcaseVideo.caption}
                  </div>
                  {showcaseVideos.length > 1 && (
                    <InspectorSegmentedControl
                      ariaLabel="Challenge video source"
                      theme={theme}
                      tone="subtle"
                      size="sm"
                      fullWidth
                      value={activeShowcaseVideo.id}
                      onChange={(id) =>
                        setSelectedVideoId(id as ShowcaseVideoId)
                      }
                      options={showcaseVideos.map((s) => ({
                        value: s.id,
                        label: s.label,
                      }))}
                    />
                  )}
                </div>
              )}

              <div className={cn("grid gap-2", actionGridCls)}>
                <button
                  type="button"
                  onClick={handleOpenSubmit}
                  className="min-h-[44px] px-2 sm:px-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white flex items-center justify-center gap-1 sm:gap-1.5 text-[10.5px] sm:text-[11px] font-display font-black uppercase tracking-wide sm:tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap"
                >
                  <Plus size={14} strokeWidth={2.5} className="shrink-0" />
                  <span>SUBMIT</span>
                </button>

                {showInlineDemoButton && rulesUrl && (
                  <a
                    href={rulesUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => {
                      e.preventDefault();
                      openChallengeClip(rulesUrl, `${cName} / DEMO`);
                    }}
                    className={cn(
                      "min-h-[44px] px-2 sm:px-3 rounded-xl border flex items-center justify-center gap-1 sm:gap-1.5 text-[10.5px] sm:text-[11px] font-display font-black uppercase tracking-wide sm:tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap",
                      isDark
                        ? "bg-zinc-900 border-white/10 text-zinc-100 hover:bg-zinc-800"
                        : "bg-zinc-100 border-black/10 text-zinc-900 hover:bg-zinc-200/80",
                    )}
                  >
                    <Play size={13} strokeWidth={2.5} className="shrink-0" />
                    <span>DEMO</span>
                  </a>
                )}

                {directionsUrl && (
                  <a
                    href={directionsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Open in Google Maps"
                    aria-label={`Open ${cName} in Google Maps`}
                    className={cn(
                      "min-h-[44px] px-2 sm:px-3 rounded-xl border flex items-center justify-center gap-1 sm:gap-1.5 text-[10.5px] sm:text-[11px] font-display font-black uppercase tracking-wide sm:tracking-wider transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap",
                      isDark
                        ? "bg-zinc-900 border-white/10 text-zinc-100 hover:bg-zinc-800"
                        : "bg-zinc-100 border-black/10 text-zinc-900 hover:bg-zinc-200/80",
                    )}
                  >
                    <Navigation
                      size={13}
                      strokeWidth={2.5}
                      className="shrink-0"
                    />
                    <span>MAP</span>
                  </a>
                )}

                {streetViewUrl && (
                  <a
                    href={streetViewUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Open curb-level 360° Street View"
                    aria-label={`Open 360 degree Street View for ${cName}`}
                    className={cn(
                      "min-h-[44px] px-2 sm:px-3 rounded-xl border flex items-center justify-center gap-1 sm:gap-1.5 text-[10.5px] sm:text-[11px] font-display font-black uppercase tracking-wide sm:tracking-wider transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap",
                      isDark
                        ? "bg-zinc-900 border-white/10 text-zinc-100 hover:bg-zinc-800"
                        : "bg-zinc-100 border-black/10 text-zinc-900 hover:bg-zinc-200/80",
                    )}
                  >
                    <Eye
                      size={13}
                      strokeWidth={2.5}
                      className="shrink-0"
                    />
                    <span>360°</span>
                  </a>
                )}
              </div>

              {pendingChallengeReceipts.length > 0 && (
                <div className="space-y-1.5">
                  {pendingChallengeReceipts.map(({ receipt, status }) => (
                    <div
                      key={receipt.sendId}
                      className={cn(
                        "rounded-xl border px-3 py-2 flex items-center justify-between gap-2 text-xs",
                        status.state === "rejected"
                          ? isDark
                            ? "bg-rose-500/10 border-rose-500/30 text-rose-200"
                            : "bg-rose-50 border-rose-500/30 text-rose-900"
                          : isDark
                            ? "bg-amber-500/10 border-amber-500/30 text-amber-200"
                            : "bg-amber-50 border-amber-500/30 text-amber-900",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => openSubmitModal({ showReceipts: true })}
                        className="min-w-0 flex-1 text-left cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-lg py-0.5"
                      >
                        <div className="flex items-center gap-1.5 font-mono text-[10px] font-black uppercase tracking-wider">
                          <Clock size={11} className="shrink-0" />
                          <span className="truncate">
                            {status.state === "rejected"
                              ? `NOT APPROVED / #${receipt.sendId} / TAP TO RESUBMIT`
                              : `YOUR SEND / PENDING AUDIT / #${receipt.sendId}`}
                          </span>
                        </div>
                        <div className="text-xs font-semibold truncate mt-0.5">
                          {receipt.playerName} / {receipt.date}
                        </div>
                        {status.note && (
                          <div className="text-[11px] opacity-85 mt-0.5">{status.note}</div>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => removeLocalReceipt(receipt.sendId)}
                        aria-label={`Dismiss ${receipt.sendId}`}
                        className="min-w-[44px] min-h-[44px] -mr-1.5 rounded-lg flex items-center justify-center opacity-70 hover:opacity-100 cursor-pointer shrink-0"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <CompactKpiStrip
                theme={theme}
                statContext="challenge"
                items={[
                  {
                    label: "LEVEL",
                    value:
                      ratingInt > 0 ? (
                        <span className="inline-flex items-baseline gap-1">
                          <span>{ratingInt}</span>
                          <span className="text-[10px] font-mono font-extrabold tracking-wider opacity-90">
                            {tierCfg.tierName}
                          </span>
                        </span>
                      ) : (
                        "-"
                      ),
                    accentClass:
                      ratingInt > 0
                        ? isDark
                          ? tierCfg.textDarkCls
                          : tierCfg.textLightCls
                        : undefined,
                    onClick:
                      ratingInt > 0
                        ? () => handleFilterMapByTier()
                        : undefined,
                    hint:
                      ratingInt > 0
                        ? `Filter map to ${tierCfg.tierName} (LVL ${tierCfg.label}) challenges.`
                        : "Difficulty rating on the 1–100 scale.",
                  },
                  {
                    label: "LENGTH",
                    value: hasLength ? `${lengthInt}m` : "-",
                    hint: "Approximate course length in meters.",
                  },
                  {
                    label: "ELEV",
                    value: hasElev
                      ? `${elevInt > 0 ? `+${elevInt}` : elevInt}m`
                      : "-",
                    hint: "Net vertical elevation change in meters.",
                  },
                  {
                    label: "SENDS",
                    value: totalAllTimePlayers,
                    hint: "Total verified players who have sent this challenge all-time.",
                  },
                ]}
              />
            </div>
          }
        />

        {hasPaidSponsor && (
          <ASRPatronPill challenge={meta} theme={theme} isBanner={true} />
        )}

        {pinnedStatus && (
          <div
            className={cn(
              "px-4 py-2.5 border-b text-xs font-medium flex items-center justify-between gap-2",
              pinnedStatus.isCleared
                ? isDark
                  ? "bg-emerald-500/10 border-emerald-500/20 text-emerald-300"
                  : "bg-emerald-500/8 border-emerald-500/20 text-emerald-700"
                : pinnedStatus.rankGain > 0 ||
                    pinnedStatus.qualifiesOnSend ||
                    pinnedStatus.delta > 0
                  ? isDark
                    ? "bg-blue-500/10 border-blue-500/25 text-blue-200"
                    : "bg-blue-500/8 border-blue-500/20 text-blue-800"
                  : isDark
                    ? "bg-white/[0.02] border-white/[0.06] text-zinc-400"
                    : "bg-black/[0.02] border-black/[0.06] text-zinc-600",
            )}
          >
            <span className="truncate">
              {pinnedStatus.isCleared
                ? `Cleared by ${pinnedStatus.playerName}`
                : pinnedStatus.qualifiesOnSend
                  ? `Qualifies ${pinnedStatus.playerName} at #${pinnedStatus.projectedRank}`
                  : pinnedStatus.rankGain > 0
                    ? `Moves ${pinnedStatus.playerName} #${pinnedStatus.currentRank} → #${pinnedStatus.projectedRank}`
                    : pinnedStatus.delta > 0
                      ? `Raises ${pinnedStatus.playerName}'s Rating`
                      : pinnedStatus.uniqueAfter <
                          QUALIFICATION_CHALLENGES_REQUIRED &&
                          pinnedStatus.ptsGain > 0
                        ? `Unsent by ${pinnedStatus.playerName} / Qualify ${pinnedStatus.uniqueBefore} of ${QUALIFICATION_CHALLENGES_REQUIRED} → ${pinnedStatus.uniqueAfter} of ${QUALIFICATION_CHALLENGES_REQUIRED}`
                        : `Unsent by ${pinnedStatus.playerName}`}
            </span>
            {pinnedStatus.isCleared ? (
              typeof pinnedStatus.currentRank === "number" && (
                <span className="font-mono font-black tabular-nums opacity-80 shrink-0">
                  #{pinnedStatus.currentRank}
                </span>
              )
            ) : pinnedStatus.qualifiesOnSend ? (
              <span className="font-mono font-black tabular-nums text-blue-500 shrink-0">
                {pinnedStatus.uniqueBefore} OF {QUALIFICATION_CHALLENGES_REQUIRED} → #
                {pinnedStatus.projectedRank} / +{pinnedStatus.ptsGain} PTS
              </span>
            ) : pinnedStatus.delta > 0 ? (
              <span className="font-mono font-black tabular-nums text-blue-500 shrink-0">
                +{pinnedStatus.delta.toFixed(2)} RTG / +{pinnedStatus.ptsGain} PTS
              </span>
            ) : pinnedStatus.ptsGain > 0 ? (
              <span className="font-mono font-bold tabular-nums opacity-80 shrink-0">
                +{pinnedStatus.ptsGain} PTS
              </span>
            ) : null}
          </div>
        )}

        {calloutPayload && (
          <div
            role="status"
            className={cn(
              "px-4 py-3 border-b flex flex-wrap items-center justify-between gap-2.5",
              isDark
                ? "bg-blue-500/[0.12] border-blue-500/30 text-blue-100"
                : "bg-blue-50 border-blue-500/25 text-blue-950",
            )}
          >
            <div className="min-w-0 flex-1">
              <div className="text-[10px] font-display font-black uppercase tracking-widest text-blue-500">
                FRIEND CALLOUT
              </div>
              <p className="text-xs font-semibold leading-snug mt-0.5">
                <strong>{calloutPayload.callerName}</strong> sent{" "}
                <strong className="uppercase">{cName}</strong>
                {(calloutPayload.lvl ?? (ratingInt > 0 ? ratingInt : null)) !==
                  null && (
                  <span className="font-mono font-black text-blue-500 ml-1">
                    (LVL {calloutPayload.lvl ?? ratingInt})
                  </span>
                )}
                . Your turn.
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {callerSendVideoUrl && (
                <button
                  type="button"
                  onClick={() =>
                    openChallengeClip(
                      callerSendVideoUrl,
                      `${cName} / ${calloutPayload.callerName}`,
                    )
                  }
                  className={cn(
                    "min-h-[38px] px-2.5 rounded-lg border font-mono text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1 cursor-pointer transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                    isDark
                      ? "bg-white/[0.08] border-white/15 text-white hover:bg-white/[0.14]"
                      : "bg-white border-black/15 text-zinc-900 hover:bg-black/[0.05]",
                  )}
                >
                  <Play size={11} className="fill-current text-blue-500" />
                  <span>WATCH</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleOpenSubmit}
                className="min-h-[38px] px-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-display text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1 cursor-pointer transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                <Plus size={12} strokeWidth={2.5} />
                <span>LOG SEND</span>
              </button>
              <button
                type="button"
                onClick={handleDismissCallout}
                aria-label="Dismiss callout banner"
                className="min-w-[38px] min-h-[38px] -mr-1.5 rounded-lg flex items-center justify-center opacity-70 hover:opacity-100 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                <X size={14} />
              </button>
            </div>
          </div>
        )}

        {/* Single compact sticky tab bar paired with inline division toggle on SENDS */}
        <div
          className={cn(
            "sticky -top-px z-40 px-4 py-1.5 border-b flex items-center gap-2 transition-colors",
            isDark
              ? "bg-[#030303] border-white/[0.08]"
              : "bg-white border-black/[0.08]",
          )}
        >
          <InspectorSegmentedControl
            roleVariant="tablist"
            ariaLabel="Challenge sections"
            theme={theme}
            fullWidth
            className="flex-1 min-w-0"
            value={uiTab}
            onChange={handleTabChange}
            options={[
              {
                value: "leaderboards",
                label: `SENDS (${divisionSendCount})`,
              },
              { value: "info", label: "INFO" },
            ]}
          />
          {uiTab === "leaderboards" && (
            <SeasonSegmentedControl
              ariaLabel="Challenge season"
              theme={theme}
              tone="subtle"
              size="sm"
              seasonLabel={activeSeasonLabel}
              value={uiMode}
              onChange={handleModeChange}
            />
          )}
        </div>

        <div className="flex flex-col flex-1">
          {contentTab === "leaderboards" && (
            <InspectorTabContainer tight>
              <div className="flex items-center justify-between gap-2">
                <DivisionSegmentedControl
                  ariaLabel="Gender division"
                  theme={theme}
                  size="sm"
                  value={uiGender}
                  onChange={handleGenderChange}
                  maleCount={sortedRecordsM.length}
                  femaleCount={sortedRecordsF.length}
                />

                <InspectorSortMenu
                  theme={theme}
                  size="sm"
                  ariaLabel="Sort sends"
                  value={sortKey}
                  direction={sortDirection}
                  onSelect={(next) =>
                    updateSort(next, next === "name" ? "asc" : sortDirection)
                  }
                  onToggleDirection={() =>
                    updateSort(sortKey, sortDirection === "asc" ? "desc" : "asc")
                  }
                  options={[
                    {
                      value: "date",
                      label: "DATE",
                      desc: "Chronological send order",
                    },
                    {
                      value: "name",
                      label: "PLAYER",
                      desc: "Alphabetical by name",
                    },
                  ]}
                />
              </div>

              {(scoutingMetaParts.length > 0 || cleanNotes) && (
                <div
                  className={cn(
                    "py-2 border-y flex flex-col gap-1",
                    isDark ? "border-white/[0.07]" : "border-black/[0.07]",
                  )}
                >
                  {scoutingMetaParts.length > 0 && (
                    <p className="text-[10.5px] font-mono font-bold uppercase tracking-wider opacity-70 min-w-0">
                      {scoutingMetaParts.join(" / ")}
                    </p>
                  )}

                  {cleanNotes && (
                    <div className="flex flex-col items-start gap-1">
                      <p
                        className={cn(
                          "text-xs leading-relaxed whitespace-pre-wrap",
                          isDark ? "text-zinc-300" : "text-zinc-700",
                          !notesExpanded && "line-clamp-2",
                        )}
                      >
                        {cleanNotes}
                      </p>
                      {cleanNotes.length > 120 && (
                        <button
                          type="button"
                          onClick={() => setNotesExpanded((prev) => !prev)}
                          className="relative py-1 inline-flex items-center gap-0.5 text-[10px] font-mono font-black uppercase tracking-wider text-blue-500 hover:opacity-80 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-md after:content-[''] after:absolute after:-inset-y-2.5 after:-inset-x-1.5"
                        >
                          <span>{notesExpanded ? "LESS" : "FULL RULES"}</span>
                          {notesExpanded ? (
                            <ChevronUp size={12} />
                          ) : (
                            <ChevronDown size={12} />
                          )}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {divisionExcludedMessage ? (
                <ASREmptyState
                  theme={theme}
                  title="NOT IN THIS DIVISION"
                  message={divisionExcludedMessage}
                  actionLabel="VIEW ALL-TIME"
                  onAction={() => handleModeChange("all-time")}
                />
              ) : isAwaitingDirectoryDetail && activeRecords.length === 0 ? (
                <ListSkeleton count={4} />
              ) : displayActiveRecords.length > 0 ? (
                <ASRRankList
                  athletes={displayActiveRecords}
                  dataContext={dataContext}
                  onEntityClick={onEntityClick}
                  entityType="player"
                  showDateSubtitle={true}
                  strictSendVideo={true}
                  hideStats={true}
                />
              ) : (
                <ASREmptyState
                  theme={theme}
                  title={`NO ${contentGender === "M" ? "MEN'S" : "WOMEN'S"} SENDS YET`}
                  message="Be the first to log a verified send on video."
                  actionLabel="SUBMIT SEND"
                  onAction={handleOpenSubmit}
                />
              )}
            </InspectorTabContainer>
          )}

          {contentTab === "info" && (
            <InspectorTabContainer tight>
              {meta.notes && (
                <div className="flex flex-col gap-2">
                  <SectionTitle>NOTES</SectionTitle>
                  <div
                    className={cn(
                      "rounded-2xl border p-3.5 text-sm leading-relaxed whitespace-pre-wrap",
                      isDark
                        ? "bg-zinc-950/70 border-white/[0.08] text-zinc-200"
                        : "bg-zinc-50/80 border-black/[0.08] text-zinc-800",
                    )}
                  >
                    {meta.notes}
                  </div>
                </div>
              )}

              <div className="flex flex-col gap-2">
                <SectionTitle>CHALLENGE SPECS</SectionTitle>
                <InspectorSpecGrid
                  items={specItems}
                  theme={theme}
                  statContext="challenge"
                />
              </div>

              {allSkillRuns.length > 0 && (
                <InspectorDisclosure
                  title="52-WEEK SEND ACTIVITY"
                  summary={`${allSkillRuns.length} SENDS`}
                  theme={theme}
                >
                  <ASRWeeklyActivityChart
                    sends={allSkillRuns}
                    type="send"
                    themeColor="blue"
                    hideWhenEmpty={true}
                  />
                </InspectorDisclosure>
              )}

              {(meta.leadSetters || meta.assistantsetters || meta.setter) && (
                <div className="flex flex-col gap-2">
                  <SectionTitle>SETTERS</SectionTitle>
                  <div
                    className={cn(
                      "rounded-2xl border p-3.5 flex flex-col gap-4",
                      isDark
                        ? "bg-zinc-950/70 border-white/[0.08]"
                        : "bg-zinc-50/80 border-black/[0.08]",
                    )}
                  >
                    {(meta.leadSetters || meta.setter) && (
                      <div className="flex flex-col gap-1.5">
                        <SectionTitle noPadding className="opacity-65">
                          LEADS
                        </SectionTitle>
                        <SetterDisplay
                          text={meta.leadSetters || meta.setter}
                          dataContext={dataContext}
                          onSetterClick={onEntityClick}
                          theme={theme}
                          isLead={true}
                        />
                      </div>
                    )}
                    {meta.assistantsetters && (
                      <div className="flex flex-col gap-1.5">
                        <SectionTitle noPadding className="opacity-65">
                          ASSISTS
                        </SectionTitle>
                        <SetterDisplay
                          text={meta.assistantsetters}
                          dataContext={dataContext}
                          onSetterClick={onEntityClick}
                          theme={theme}
                        />
                      </div>
                    )}
                  </div>
                </div>
              )}

              <a
                href={appendEcosystemUtm(
                  buildSisterAppUrl(CONFIG.LINKS.APW, {
                    path: buildApwEntityPath("challenge", cSlug, { name: cName }),
                    theme,
                    forwardUtms: false,
                  }),
                  "challenge_details",
                  "apw",
                  "spot_link",
                )}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() =>
                  trackEvent("outbound_click", {
                    link_url: CONFIG.LINKS.APW,
                    link_type: "challenge_apw_spot",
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
                  <Globe
                    size={14}
                    className={cn(
                      "shrink-0",
                      isDark ? "text-zinc-300" : "text-zinc-700",
                    )}
                  />
                  <span className="leading-snug">
                    EXPLORE SPOT ON APEX PARKOUR WORLD
                  </span>
                </span>
                <ArrowUpRight size={14} className="opacity-60 shrink-0" />
              </a>
            </InspectorTabContainer>
          )}

          {/* Footer: slim Adopt strip (when unsponsored) + single contextual Promo */}
          <div className="px-4 pt-2 pb-4 flex flex-col gap-2.5">
            {!hasPaidSponsor && (
              <AdoptChallengeStrip
                challengeName={cName}
                locationLabel={formatLocation(meta)}
                theme={theme}
              />
            )}
            <CompactPromoFooter
              scope="challenge"
              entityKey={cName}
              entityKind="challenge"
              entityName={cName}
              entitySlug={cSlug}
              entityCountry={meta.country}
              entityState={meta.stateProv}
              entityLocation={formatLocation(meta)}
              hasPaidSponsor={hasPaidSponsor}
              sendCount={Math.max(
                allSkillRuns.length,
                Math.round(Number(meta.totalAllTimeRuns || 0)),
              )}
              onSubmitSend={handleOpenSubmit}
              theme={theme}
            />
          </div>
        </div>
      </div>
    );
  },
);
