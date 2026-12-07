import React, { useEffect, useMemo, useRef, useState } from "react";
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
  Map as MapIcon,
  Bookmark,
  ChevronDown,
  ChevronUp,
  ImageDown,
  Loader2,
} from "lucide-react";
import {
  cn,
  CONFIG,
  formatLocation,
  getCombinedFlags,
  getSkillRating,
  getSkillTierConfig,
  isPlaceholderPlayer,
  computeRatingUpgradeMetrics,
  copyTextWithFallback,
  parseCalendarDate,
  scrollToTopSmooth,
  slugify,
  buildApwEntityPath,
  buildSisterAppUrl,
  normalizeName,
  matchesPlayerIdentity,
} from "../../lib/asr-utils";
import {
  resolveProtectedFirstSender,
  shareOrDownloadChallengeStoryCard,
} from "../../lib/asr-story-card";
import { extractPlayerClearedSkills } from "../../lib/asr-snapshot";
import {
  loadLocalReceipts,
  matchesChallengeReceipt,
  removeLocalReceipt,
  resolveReceiptStatus,
  type LocalSubmissionReceipt,
} from "../../lib/submission-utils";
import { fetchChallengeDetail } from "../../hooks/useASRData";
import { useOnlineStatus } from "../../hooks/useOnlineStatus";
import { useAppStore } from "../../store/useAppStore";
import { useDataStore } from "../../store/useDataStore";
import { useSessionQueueStore } from "../../store/useSessionQueueStore";
import {
  ProfileHeader,
  ASRPatronPill,
  AdoptChallengeStrip,
  CompactKpiStrip,
  CompactPromoFooter,
  InspectorSegmentedControl,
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
import { SetterDisplay } from "./SetterDisplay";
import { ModalScrollContext } from "../common/ASRBaseModal";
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

const SKILL_VALID_MODES: SkillDivision[] = ["all-time", "2026"];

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
    const playerList_M_AT = useDataStore((s) => s.playerList_M_AT);
    const playerList_F_AT = useDataStore((s) => s.playerList_F_AT);
    const atPerfsStore = useDataStore((s) => s.atPerfs);
    const lbATStore = useDataStore((s) => s.lbAT);
    const snapshotKind = useDataStore((s) => s.snapshotKind);
    const hydratedChallenges = useDataStore((s) => s.hydratedChallenges);
    const detailLoading = useDataStore((s) => s.detailLoading);

    const submissionStatuses = useDataStore((s) => s.submissionStatuses);

    const cName = (challenge?.name || "").toUpperCase();
    const meta = (cMet[cName] || challenge || {}) as SkillData;
    const cSlug = slugify(cName);
    const isHydratingChallenge = Boolean(detailLoading[`challenge:${cSlug}`]);
    const isAwaitingDirectoryDetail =
      isOnline &&
      (isHydratingChallenge ||
        (Boolean(dataContext.isDirectoryOnly || snapshotKind === "directory") &&
          !hydratedChallenges[cName]));

    const isQueuedInSession = useSessionQueueStore((s) =>
      cName ? s.queuedNames.includes(cName) : false,
    );
    const toggleSessionChallenge = useSessionQueueStore((s) => s.toggleChallenge);

    const [coordsCopied, setCoordsCopied] = useState(false);
    const [notesExpanded, setNotesExpanded] = useState(false);
    const [inlineDemoOpen, setInlineDemoOpen] = useState(false);
    const [localReceipts, setLocalReceipts] = useState<LocalSubmissionReceipt[]>(() =>
      loadLocalReceipts(),
    );
    const copyTimerRef = useRef<number | null>(null);

    useEffect(() => {
      const syncReceipts = () => setLocalReceipts(loadLocalReceipts());
      window.addEventListener("asr:receipts-updated", syncReceipts);
      window.addEventListener("storage", syncReceipts);
      return () => {
        window.removeEventListener("asr:receipts-updated", syncReceipts);
        window.removeEventListener("storage", syncReceipts);
      };
    }, []);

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
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current);
        }
      };
    }, []);

    useEffect(() => {
      if (
        cName &&
        snapshotKind === "directory" &&
        !hydratedChallenges[cName]
      ) {
        fetchChallengeDetail(cName);
      }
    }, [cName, snapshotKind, hydratedChallenges]);

    const scrollRef = React.useContext(ModalScrollContext);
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

    const resolveMode = (
      modeParam: string | null,
      eventParam: string | null,
    ): SkillDivision => {
      if (modeParam && SKILL_VALID_MODES.includes(modeParam as SkillDivision)) {
        return modeParam as SkillDivision;
      }
      if (eventParam && SKILL_VALID_MODES.includes(eventParam as SkillDivision)) {
        return eventParam as SkillDivision;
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
          // Always write explicit mode (including "all-time") so it overrides global eventType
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
    const totalAllTimePlayers = atRecordsM.length + atRecordsF.length;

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

    const firstRunVideoUrl = useMemo(() => {
      const runsWithVideo = allSkillRuns.filter((r) =>
        Boolean(r.videoUrl && r.date),
      );
      if (runsWithVideo.length === 0) return null;
      runsWithVideo.sort((a, b) => {
        const dateA = parseCalendarDate(String(a.date || ""))?.getTime() ?? Infinity;
        const dateB = parseCalendarDate(String(b.date || ""))?.getTime() ?? Infinity;
        return dateA - dateB;
      });
      return String(runsWithVideo[0].videoUrl || "") || null;
    }, [allSkillRuns]);

    const rulesUrl = firstRunVideoUrl || meta.demoVideo || null;

    // Empirical Difficulty Calibration & Send Telemetry
    const telemetry = useMemo(() => {
      const totalSenders = atRecordsM.length + atRecordsF.length;
      const ratingByKey = new Map<string, number>();
      [...(playerList_M_AT || []), ...(playerList_F_AT || [])].forEach(
        (p: PlayerProfile) => {
          if (p && !p.isDivider && p.pKey && Number(p.rating) > 0) {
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
      const all = [...(playerList_M_AT || []), ...(playerList_F_AT || [])];
      const player = all.find(
        (p: PlayerProfile) => p && !p.isDivider && matchesPlayerIdentity(p, pinnedPlayerKey),
      );
      if (!player) return null;
      const { cleared, scores } = extractPlayerClearedSkills(
        player.pKey,
        atPerfsStore,
        lbATStore,
        cMet,
      );
      const isCleared = cleared.has(cName);
      const upgrade = computeRatingUpgradeMetrics(scores);
      const delta =
        !isCleared && ratingInt > 0
          ? upgrade.simulateNewSendDelta(ratingInt)
          : 0;

      return {
        playerName: player.name,
        isCleared,
        delta,
      };
    }, [
      pinnedPlayerKey,
      playerList_M_AT,
      playerList_F_AT,
      atPerfsStore,
      lbATStore,
      cMet,
      cName,
      ratingInt,
    ]);

    const handleFilterMapByTier = (e: React.MouseEvent) => {
      e.stopPropagation();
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

    const handleCopyCoords = async () => {
      if (!destinationParam) return;
      const ok = await copyTextWithFallback(destinationParam);
      if (ok) {
        setCoordsCopied(true);
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current);
        }
        copyTimerRef.current = window.setTimeout(
          () => setCoordsCopied(false),
          1800,
        );
      }
    };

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

    const inlinePreviewMedia = useMemo(() => {
      if (!rulesUrl) return null;
      const raw = rulesUrl.trim();
      if (/\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(raw)) {
        return { kind: "video" as const, src: raw };
      }
      const ytMatch = raw.match(
        /(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/,
      );
      if (ytMatch) {
        return {
          kind: "iframe" as const,
          src: `https://www.youtube-nocookie.com/embed/${ytMatch[1]}?playsinline=1&rel=0`,
        };
      }
      const driveMatch = raw.match(/drive\.google\.com\/file\/d\/([^/]+)/);
      if (driveMatch) {
        return {
          kind: "iframe" as const,
          src: `https://drive.google.com/file/d/${driveMatch[1]}/preview`,
        };
      }
      return null;
    }, [rulesUrl]);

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

    const actionCount = 1 + (rulesUrl ? 1 : 0) + (directionsUrl ? 1 : 0);
    const actionGridCls =
      actionCount === 3
        ? "grid-cols-3"
        : actionCount === 2
          ? "grid-cols-2"
          : "grid-cols-1";

    const specItems = useMemo<InspectorSpecItem[]>(() => {
      const items: InspectorSpecItem[] = [
        {
          label: "Level",
          value: ratingInt > 0 ? `LVL ${ratingInt} · ${tierCfg.label}` : meta.difficulty || "UNRATED",
        },
        {
          label: "All-Time Players",
          value: String(totalAllTimePlayers),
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
                    : "text-purple-500",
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
          value: `${telemetry.menCount} MEN · ${telemetry.womenCount} WOMEN`,
          fullWidth: true,
        });
      }
      return items;
    }, [
      ratingInt,
      tierCfg.label,
      meta.difficulty,
      meta.type,
      meta.textures,
      meta.dateSet,
      totalAllTimePlayers,
      hasLength,
      lengthInt,
      hasElev,
      elevInt,
      telemetry,
    ]);

    const divisionExcludedMessage =
      contentMode === "2026" && !meta.is2026Skill
        ? "This challenge is not included in the 2026 Season."
        : null;

    return (
      <div
        className={cn(
          "flex flex-col relative pb-16 transition-colors",
          isDark ? "bg-[#030303]" : "bg-white",
        )}
      >
        <ProfileHeader
          theme={theme}
          title={
            <span className="flex items-center gap-2">
              <span className="shrink-0 leading-none">
                {getCombinedFlags(meta)}
              </span>
              <span className="truncate">{cName}</span>
            </span>
          }
          subtitle={
            <div className="flex flex-col gap-2 mt-1 w-full min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-black uppercase tracking-wider w-full min-w-0">
                <span className="inline-flex items-center gap-1 opacity-65 min-w-0 truncate">
                  <MapPin size={12} className="shrink-0" />
                  <span className="truncate">{formatLocation(meta)}</span>
                </span>
                {distanceFromUserKm !== null && (
                  <span className="shrink-0 px-1.5 py-0.5 rounded-md bg-purple-500/15 text-purple-500 border border-purple-500/25 font-mono text-[10px] tabular-nums">
                    {distanceFromUserKm.toFixed(2)} KM
                  </span>
                )}
                <div className="inline-flex items-center gap-1.5 ml-auto shrink-0">
                  {destinationParam && (
                    <button
                      type="button"
                      onClick={handleCopyCoords}
                      title={`Copy GPS coordinates (${destinationParam})`}
                      aria-label="Copy GPS coordinates"
                      className={cn(
                        "min-h-[44px] -my-1 px-3 rounded-xl border inline-flex items-center gap-1.5 text-[11px] font-mono font-black uppercase transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                        coordsCopied
                          ? "bg-emerald-500/15 border-emerald-500/35 text-emerald-500"
                          : isDark
                            ? "bg-zinc-900 border-white/10 text-zinc-300 hover:text-white"
                            : "bg-zinc-100 border-black/10 text-zinc-700 hover:text-black",
                      )}
                    >
                      {coordsCopied ? <Check size={12} /> : <Copy size={12} />}
                      <span>{coordsCopied ? "COPIED" : "GPS"}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (cName) toggleSessionChallenge(cName);
                    }}
                    aria-pressed={isQueuedInSession}
                    aria-label={
                      isQueuedInSession
                        ? "Remove challenge from session queue"
                        : "Add challenge to session queue"
                    }
                    title={
                      isQueuedInSession
                        ? "Queued in your outdoor session"
                        : "Bookmark into today's session queue"
                    }
                    className={cn(
                      "min-h-[44px] -my-1 px-3 rounded-xl border inline-flex items-center gap-1.5 text-[11px] font-mono font-black uppercase transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                      isQueuedInSession
                        ? "bg-purple-500/15 border-purple-500/40 text-purple-400"
                        : isDark
                          ? "bg-zinc-900 border-white/10 text-zinc-300 hover:text-white"
                          : "bg-zinc-100 border-black/10 text-zinc-700 hover:text-black",
                    )}
                  >
                    <Bookmark
                      size={12}
                      className={cn(isQueuedInSession && "fill-current")}
                    />
                    <span>{isQueuedInSession ? "QUEUED" : "SESSION"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleViewOnMap}
                    aria-label="View challenge on map"
                    className={cn(
                      "min-h-[44px] -my-1 px-3 rounded-xl border inline-flex items-center gap-1.5 text-[11px] font-mono font-black uppercase transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                      isDark
                        ? "bg-zinc-900 border-white/10 text-zinc-300 hover:text-white"
                        : "bg-zinc-100 border-black/10 text-zinc-700 hover:text-black",
                    )}
                  >
                    <MapIcon size={12} />
                    <span>MAP</span>
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                {ratingInt > 0 ? (
                  <button
                    type="button"
                    onClick={handleFilterMapByTier}
                    title={`Filter map to ${tierCfg.label} challenges`}
                    className={cn(
                      "min-h-[44px] -my-1 inline-flex items-center gap-1.5 px-3 rounded-full border text-[11px] font-mono font-black uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500 whitespace-nowrap",
                      isDark ? tierCfg.badgeDarkCls : tierCfg.badgeLightCls,
                    )}
                  >
                    <span
                      className={cn("w-1.5 h-1.5 rounded-full", tierCfg.dotCls)}
                    />
                    <span>
                      LVL {ratingInt} · {tierCfg.label}
                    </span>
                  </button>
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  onClick={handleExportChallengeStory}
                  disabled={storyStatus === "busy"}
                  title="Export 9:16 Challenge Story Card PNG"
                  aria-label="Export 9:16 Challenge Story Card PNG"
                  className={cn(
                    "min-h-[44px] -my-1 px-3 rounded-xl border inline-flex items-center gap-1.5 text-[11px] font-mono font-black uppercase transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500 whitespace-nowrap disabled:opacity-60",
                    storyStatus === "done"
                      ? "bg-emerald-500/15 border-emerald-500/35 text-emerald-500"
                      : isDark
                        ? "bg-zinc-900 border-white/10 text-zinc-300 hover:text-white"
                        : "bg-zinc-100 border-black/10 text-zinc-700 hover:text-black",
                  )}
                >
                  {storyStatus === "busy" ? (
                    <Loader2 size={12} className="animate-spin" />
                  ) : storyStatus === "done" ? (
                    <Check size={12} />
                  ) : (
                    <ImageDown size={12} />
                  )}
                  <span>{storyStatus === "done" ? "SAVED" : "STORY"}</span>
                </button>
              </div>
            </div>
          }
          extra={
            <div className="flex flex-col gap-3">
              <div className={cn("grid gap-2", actionGridCls)}>
                <button
                  type="button"
                  onClick={handleOpenSubmit}
                  className="min-h-[44px] px-3 rounded-xl bg-purple-600 hover:bg-purple-500 text-white flex items-center justify-center gap-1.5 text-[11px] font-display font-black uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                >
                  <Plus size={14} strokeWidth={2.8} />
                  <span>SUBMIT</span>
                </button>

                {rulesUrl && (
                  <a
                    href={rulesUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => {
                      e.preventDefault();
                      openVideo(rulesUrl, `${cName} · DEMO`);
                    }}
                    className={cn(
                      "min-h-[44px] px-3 rounded-xl border flex items-center justify-center gap-1.5 text-[11px] font-display font-black uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                      isDark
                        ? "bg-zinc-900 border-white/10 text-zinc-100 hover:bg-zinc-800"
                        : "bg-zinc-100 border-black/10 text-zinc-900 hover:bg-zinc-200/80",
                    )}
                  >
                    <Play size={13} strokeWidth={2.5} />
                    <span>DEMO</span>
                  </a>
                )}

                {directionsUrl && (
                  <a
                    href={directionsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={cn(
                      "min-h-[44px] px-3 rounded-xl border flex items-center justify-center gap-1.5 text-[11px] font-display font-black uppercase tracking-wider transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                      isDark
                        ? "bg-zinc-900 border-white/10 text-zinc-100 hover:bg-zinc-800"
                        : "bg-zinc-100 border-black/10 text-zinc-900 hover:bg-zinc-200/80",
                    )}
                  >
                    <Navigation size={13} strokeWidth={2.5} />
                    <span>DIRECTIONS</span>
                  </a>
                )}
              </div>

              <InspectorSegmentedControl
                ariaLabel="Challenge division"
                theme={theme}
                fullWidth
                value={uiMode}
                onChange={handleModeChange}
                options={[
                  { value: "all-time", label: "ALL-TIME" },
                  { value: "2026", label: "2026" },
                ]}
              />

              <CompactKpiStrip
                theme={theme}
                items={[
                  {
                    label: "LEVEL",
                    value: ratingInt > 0 ? ratingInt : "-",
                    hint: "Difficulty rating on the 1–100 scale.",
                  },
                  {
                    label: "SENDS",
                    value: divisionSendCount,
                    hint: "Verified unique players who sent this challenge in the active division.",
                  },
                  {
                    label: "LENGTH",
                    value: hasLength ? `${lengthInt}m` : "-",
                    hint: "Approximate course length in meters.",
                  },
                  {
                    label: "ELEVATION",
                    value: hasElev
                      ? `${elevInt > 0 ? `+${elevInt}` : elevInt}m`
                      : "-",
                    hint: "Net vertical elevation change in meters.",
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
                : pinnedStatus.delta > 0
                  ? isDark
                    ? "bg-purple-500/10 border-purple-500/25 text-purple-200"
                    : "bg-purple-500/8 border-purple-500/20 text-purple-800"
                  : isDark
                    ? "bg-white/[0.02] border-white/[0.06] text-zinc-400"
                    : "bg-black/[0.02] border-black/[0.06] text-zinc-600",
            )}
          >
            <span className="truncate">
              {pinnedStatus.isCleared
                ? `Cleared by ${pinnedStatus.playerName}`
                : pinnedStatus.delta > 0
                  ? `Raises ${pinnedStatus.playerName}'s Rating`
                  : `Unsent by ${pinnedStatus.playerName}`}
            </span>
            {pinnedStatus.delta > 0 && (
              <span className="font-mono font-black tabular-nums text-purple-500 shrink-0">
                +{pinnedStatus.delta.toFixed(2)}
              </span>
            )}
          </div>
        )}

        {/* Single sticky tab bar (no double-sticky) */}
        <div
          className={cn(
            "sticky top-0 z-40 px-4 py-2.5 border-b transition-colors",
            isDark
              ? "bg-[#030303]/95 border-white/[0.08]"
              : "bg-white/95 border-black/[0.08]",
          )}
        >
          <InspectorSegmentedControl
            roleVariant="tablist"
            ariaLabel="Challenge sections"
            theme={theme}
            fullWidth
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
        </div>

        <div className="flex flex-col flex-1">
          {contentTab === "leaderboards" && (
            <InspectorTabContainer tight>
              {(scoutingMetaParts.length > 0 || cleanNotes || inlinePreviewMedia) && (
                <div
                  className={cn(
                    "pb-2.5 border-b flex flex-col gap-1.5",
                    isDark ? "border-white/[0.07]" : "border-black/[0.07]",
                  )}
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    {scoutingMetaParts.length > 0 ? (
                      <p className="text-[11px] font-mono font-bold uppercase tracking-wider opacity-70 min-w-0">
                        {scoutingMetaParts.join(" · ")}
                      </p>
                    ) : (
                      <span className="text-[10px] font-mono font-bold uppercase tracking-widest opacity-55">
                        SPOT RULES & DEMO
                      </span>
                    )}

                    {inlinePreviewMedia && (
                      <button
                        type="button"
                        onClick={() => setInlineDemoOpen((prev) => !prev)}
                        aria-expanded={inlineDemoOpen}
                        className={cn(
                          "min-h-[32px] px-2.5 rounded-lg border inline-flex items-center gap-1 text-[10px] font-mono font-black uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500 shrink-0",
                          inlineDemoOpen
                            ? "bg-purple-600 border-purple-500 text-white"
                            : isDark
                              ? "bg-white/[0.04] border-white/10 text-zinc-300 hover:text-white"
                              : "bg-black/[0.03] border-black/10 text-zinc-700 hover:text-black",
                        )}
                      >
                        <Play size={10} className="fill-current" />
                        <span>{inlineDemoOpen ? "HIDE CLIP" : "INLINE CLIP"}</span>
                      </button>
                    )}
                  </div>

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
                          className="inline-flex items-center gap-0.5 text-[10px] font-mono font-black uppercase tracking-wider text-purple-500 hover:opacity-80 cursor-pointer outline-none"
                        >
                          <span>{notesExpanded ? "LESS" : "FULL RULES"}</span>
                          {notesExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                        </button>
                      )}
                    </div>
                  )}

                  {inlineDemoOpen && inlinePreviewMedia && (
                    <div
                      className={cn(
                        "mt-1 w-full aspect-video rounded-xl overflow-hidden border bg-black",
                        isDark ? "border-white/10" : "border-black/10",
                      )}
                    >
                      {inlinePreviewMedia.kind === "video" ? (
                        <video
                          src={inlinePreviewMedia.src}
                          controls
                          playsInline
                          preload="metadata"
                          className="w-full h-full object-contain bg-black"
                        />
                      ) : (
                        <iframe
                          src={inlinePreviewMedia.src}
                          title={`${cName} inline demo`}
                          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                          allowFullScreen
                          className="w-full h-full border-0"
                        />
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 flex-wrap">
                <InspectorSegmentedControl
                  ariaLabel="Gender division"
                  theme={theme}
                  value={uiGender}
                  onChange={handleGenderChange}
                  options={[
                    { value: "M", label: `MEN (${sortedRecordsM.length})` },
                    { value: "F", label: `WOMEN (${sortedRecordsF.length})` },
                  ]}
                />

                <InspectorSortMenu
                  theme={theme}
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
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 font-mono text-[10px] font-black uppercase tracking-wider">
                          <Clock size={11} className="shrink-0" />
                          <span>
                            {status.state === "rejected"
                              ? `NOT APPROVED · #${receipt.sendId}`
                              : `PENDING AUDIT · #${receipt.sendId}`}
                          </span>
                        </div>
                        <div className="text-xs font-semibold truncate mt-0.5">
                          {receipt.playerName} · {receipt.date}
                        </div>
                        {status.state === "rejected" && status.note && (
                          <div className="text-[11px] opacity-85 mt-0.5">{status.note}</div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setLocalReceipts(removeLocalReceipt(receipt.sendId))}
                        aria-label={`Dismiss ${receipt.sendId}`}
                        className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center opacity-70 hover:opacity-100 cursor-pointer shrink-0"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ))}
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
              ) : activeRecords.length > 0 ? (
                <ASRRankList
                  athletes={activeRecords}
                  dataContext={dataContext}
                  onEntityClick={onEntityClick}
                  entityType="player"
                  showDateSubtitle={true}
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
                <InspectorSpecGrid items={specItems} theme={theme} />
              </div>

              <ASRWeeklyActivityChart
                sends={allSkillRuns}
                type="send"
                themeColor="purple"
                hideWhenEmpty={true}
              />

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
                href={buildSisterAppUrl(CONFIG.LINKS.APW, {
                  path: buildApwEntityPath("challenge", cSlug, { name: cName }),
                  theme,
                })}
                target="_blank"
                rel="noopener noreferrer"
                className={cn(
                  "min-h-[44px] px-3.5 rounded-xl border flex items-center justify-between gap-2 text-[11px] font-display font-black uppercase tracking-wider transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                  isDark
                    ? "bg-zinc-950/70 border-white/[0.08] text-zinc-200 hover:border-emerald-500/35 hover:text-white"
                    : "bg-zinc-50/80 border-black/[0.08] text-zinc-800 hover:border-emerald-500/40 hover:text-zinc-950",
                )}
              >
                <span className="inline-flex items-center gap-2 truncate">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                  <span className="truncate">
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
              <AdoptChallengeStrip challengeName={cName} theme={theme} />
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
              onSubmitSend={handleOpenSubmit}
              theme={theme}
            />
          </div>
        </div>
      </div>
    );
  },
);
