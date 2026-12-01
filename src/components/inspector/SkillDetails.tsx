import React, { useEffect, useMemo, useState } from "react";
import { useSearchParams, useLocation, useNavigate } from "react-router-dom";
import {
  Compass,
  Users,
  Ruler,
  Mountain,
  Dna,
  Calendar,
  MapPin,
  Navigation,
  Play,
  Plus,
  ArrowDown,
  ArrowUpRight,
  Copy,
  Check,
  Loader2,
} from "lucide-react";
import {
  cn,
  CONFIG,
  formatLocation,
  THEME,
  getCombinedFlags,
  getSkillRating,
  getSkillTierConfig,
  isPlaceholderPlayer,
  computeRatingUpgradeMetrics,
  copyTextWithFallback,
  scrollToTopSmooth,
  slugify,
  buildApwEntityPath,
  buildSisterAppUrl,
} from "../../lib/asr-utils";
import { parseSafeDate } from "../../lib/asr-data";
import { extractPlayerClearedSkills } from "../../lib/asr-snapshot";
import { fetchChallengeDetail } from "../../hooks/useASRData";
import { useAppStore } from "../../store/useAppStore";
import { useDataStore } from "../../store/useDataStore";
import { ProfileHeader, ASRPatronPill, SectionTitle, InspectorTabContainer } from "./InspectorComponents";
import { FallbackAvatar } from "../common/FallbackAvatar";
import { ASRPromotionBanner } from "../common/ASRPromotionBanner";
import { ASRRankList } from "../list/ASRRankList";
import { ASRStandardButton } from "../common/ASRStandardButton";
import { ASRStatCard } from "../common/ASRStatCard";
import { ASRWeeklyActivityChart } from "./ASRWeeklyActivityChart";
import { SetterDisplay } from "./SetterDisplay";

import { ASRNeonToggle } from "../common/ASRNeonToggle";
import { ModalScrollContext } from "../common/ASRBaseModal";

import { PlayerProfile, SkillData, ASRDataContext, SkillSendRecord } from "../../types";

const SKILL_VALID_TABS = ["stats", "men", "women"];
const SKILL_VALID_MODES = ["open", "all-time", "2026"];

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
    const cName = (challenge?.name || "").toUpperCase();
    const meta = (cMet[cName] || challenge || {}) as SkillData;
    const cSlug = slugify(cName);
    const isHydratingChallenge = Boolean(detailLoading[`challenge:${cSlug}`]);
    const [coordsCopied, setCoordsCopied] = useState(false);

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
      if (scrollRef?.current) {
        if (scrollRef.current.scrollTop > 150) {
          scrollToTopSmooth(scrollRef.current);
        }
      }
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
          .filter((r) => !r?.isInterim && !isPlaceholderPlayer(String(r?.athlete || r?.pKey || "")))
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
        Object.entries(allTimePlayers).forEach(
          ([pKey, playerRuns]) => {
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
          },
        );
      }

      return runList;
    }, [pRaw, cName, atMet, skillRunsHistory]);

    const [searchParams, setSearchParams] = useSearchParams();
    const location = useLocation();
    const navigate = useNavigate();
    const urlTab = searchParams.get("tab");
    const initialTabSafe = SKILL_VALID_TABS.includes(urlTab as string)
        ? (urlTab as "stats" | "men" | "women")
        : "stats";
    const [uiTab, setUiTab] = useState<string>(initialTabSafe);
    const [contentTab, setContentTab] = useState<string>(initialTabSafe);

    const urlMode = searchParams.get("mode");
    const eventTypeMode = searchParams.get("eventType");
    
    let initialModeSafe: "open" | "all-time" | "2026" = "all-time";
    if (SKILL_VALID_MODES.includes(urlMode as string)) {
      initialModeSafe = urlMode as "open" | "all-time" | "2026";
    } else if (SKILL_VALID_MODES.includes(eventTypeMode as string)) {
      initialModeSafe = eventTypeMode as "open" | "all-time" | "2026";
    }
    const [uiMode, setUiMode] = useState<"open" | "all-time" | "2026">(initialModeSafe);
    const [contentMode, setContentMode] = useState<"open" | "all-time" | "2026">(initialModeSafe);

    useEffect(() => {
      if (urlTab && SKILL_VALID_TABS.includes(urlTab)) {
        setUiTab(urlTab);
        setContentTab(urlTab);
      }
    }, [urlTab]);

    useEffect(() => {
      const nextMode = SKILL_VALID_MODES.includes(urlMode as string)
        ? (urlMode as "open" | "all-time" | "2026")
        : SKILL_VALID_MODES.includes(eventTypeMode as string)
          ? (eventTypeMode as "open" | "all-time" | "2026")
          : null;
      if (nextMode) {
        setUiMode(nextMode);
        setContentMode(nextMode);
      }
    }, [urlMode, eventTypeMode]);

    const urlDir = searchParams.get("dir");
    const validDirs = ["desc", "asc"];
    const sortDirection = validDirs.includes(urlDir as string) ? (urlDir as "desc" | "asc") : "asc";

    const toggleSortDirection = () => {
      const nextDir = sortDirection === "desc" ? "asc" : "desc";
      setSearchParams(prev => {
        const next = new URLSearchParams(prev);
        next.delete("sort");
        next.set("dir", nextDir);
        return next;
      }, { replace: true, state: location.state, preventScrollReset: true });
    };

    const recordsM = useMemo<SkillSendRecord[]>(() => (
      contentMode === "all-time"
        ? (dataContext.skillRecords_M_AT?.[cName] || [])
        : contentMode === "2026"
        ? (dataContext.skillRecords_M_2026?.[cName] || [])
        : (dataContext.skillRecords_M_OP?.[cName] || [])
    ), [contentMode, cName, dataContext.skillRecords_M_AT, dataContext.skillRecords_M_2026, dataContext.skillRecords_M_OP]);

    const recordsF = useMemo<SkillSendRecord[]>(() => (
      contentMode === "all-time"
        ? (dataContext.skillRecords_F_AT?.[cName] || [])
        : contentMode === "2026"
        ? (dataContext.skillRecords_F_2026?.[cName] || [])
        : (dataContext.skillRecords_F_OP?.[cName] || [])
    ), [contentMode, cName, dataContext.skillRecords_F_AT, dataContext.skillRecords_F_2026, dataContext.skillRecords_F_OP]);

    const sortRecords = React.useCallback((records: SkillSendRecord[]) => {
      const sorted = [...records];
      sorted.sort((a, b) => {
        if (a.isInterim && !b.isInterim) return -1;
        if (!a.isInterim && b.isInterim) return 1;

        const aParsed = a.date ? parseSafeDate(a.date)?.getTime() : undefined;
        const bParsed = b.date ? parseSafeDate(b.date)?.getTime() : undefined;
        const aHasDate = typeof aParsed === "number" && !isNaN(aParsed);
        const bHasDate = typeof bParsed === "number" && !isNaN(bParsed);

        // Always keep undated legacy sends below dated sends
        if (aHasDate && !bHasDate) return -1;
        if (!aHasDate && bHasDate) return 1;

        if (aHasDate && bHasDate && aParsed !== bParsed) {
          const primary = aParsed - bParsed;
          return sortDirection === "desc" ? -primary : primary;
        }

        const aName = String(atMet[a.pKey]?.name || a.pKey || a.athlete || "").toUpperCase();
        const bName = String(atMet[b.pKey]?.name || b.pKey || b.athlete || "").toUpperCase();
        return aName.localeCompare(bName);
      });
      return sorted;
    }, [sortDirection, atMet]);

    const sortedRecordsM = useMemo(() => sortRecords(recordsM), [recordsM, sortRecords]);
    const sortedRecordsF = useMemo(() => sortRecords(recordsF), [recordsF, sortRecords]);

    const atRecordsM = useMemo<SkillSendRecord[]>(
      () => dataContext.skillRecords_M_AT?.[cName] || [],
      [dataContext.skillRecords_M_AT, cName],
    );
    const atRecordsF = useMemo<SkillSendRecord[]>(
      () => dataContext.skillRecords_F_AT?.[cName] || [],
      [dataContext.skillRecords_F_AT, cName],
    );

    const ratingInt = Math.round(getSkillRating(meta));
    const tierCfg = getSkillTierConfig(ratingInt);
    const lengthNum = meta.length ? parseFloat(String(meta.length)) : NaN;
    const hasLength = !isNaN(lengthNum) && lengthNum > 0;
    const elevNum = meta.elevation ? parseFloat(meta.elevation) : NaN;
    const hasElev = !isNaN(elevNum) && meta.elevation !== "";

    const handleFilterMapByTier = (e: React.MouseEvent) => {
      e.stopPropagation();
      if (ratingInt <= 0) return;
      const nextParams = new URLSearchParams();
      const eventTypeParam = searchParams.get("eventType");
      if (eventTypeParam) nextParams.set("eventType", eventTypeParam);
      nextParams.set("rating", tierCfg.id);
      navigate(`/challenges?${nextParams.toString()}`, { replace: false, state: {} });
    };

    const stats = [
      {
        label: "Level",
        value: ratingInt > 0 ? String(ratingInt) : (meta.difficulty || "-"),
        icon: <Compass className="w-3.5 h-3.5" />,
      },
      {
        label: "Players",
        value: String(
          atRecordsM.filter(r => !r.isInterim).length +
          atRecordsF.filter(r => !r.isInterim).length
        ),
        icon: <Users className="w-3.5 h-3.5" />,
      },
      {
        label: "Length",
        value: hasLength ? `${lengthNum.toFixed(2)}m` : "-",
        icon: <Ruler className="w-3.5 h-3.5" />,
      },
      {
        label: "Elevation",
        value: hasElev ? `${elevNum.toFixed(2)}m` : "-",
        icon: <Mountain className="w-3.5 h-3.5" />,
      },
      {
        label: "Type",
        value: meta.type || "Standard",
        icon: <Dna className="w-3.5 h-3.5" />,
      },
      {
        label: "Date",
        value: meta.dateSet || "-",
        icon: <Calendar className="w-3.5 h-3.5" />,
      },
    ];

    const resolvedCoords: [number, number] | null = useMemo(() => {
      if (Array.isArray(meta.parsedCoords) && meta.parsedCoords.length === 2) {
        return [Number(meta.parsedCoords[0]), Number(meta.parsedCoords[1])];
      }
      if (Array.isArray(challenge?.parsedCoords) && challenge.parsedCoords.length === 2) {
        return [Number(challenge.parsedCoords[0]), Number(challenge.parsedCoords[1])];
      }
      const match = String(meta.coordinates || "").match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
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
      const runsWithVideo = allSkillRuns.filter((r) => Boolean(r.videoUrl && r.date));
      if (runsWithVideo.length === 0) return null;
      runsWithVideo.sort((a, b) => {
        const dateA = parseSafeDate(String(a.date || ""))?.getTime() ?? Infinity;
        const dateB = parseSafeDate(String(b.date || ""))?.getTime() ?? Infinity;
        return dateA - dateB;
      });
      return runsWithVideo[0].videoUrl || null;
    }, [allSkillRuns]);

    const rulesUrl = firstRunVideoUrl || meta.demoVideo;

    // Empirical Difficulty Calibration & Scientific Telemetry
    const telemetry = useMemo(() => {
      const realM = atRecordsM.filter((r) => !r.isInterim);
      const realF = atRecordsF.filter((r) => !r.isInterim);
      const totalSenders = realM.length + realF.length;

      const ratingByKey = new Map<string, number>();
      [...(playerList_M_AT || []), ...(playerList_F_AT || [])].forEach((p: PlayerProfile) => {
        if (p && !p.isDivider && p.pKey && Number(p.rating) > 0) {
          ratingByKey.set(p.pKey, Number(p.rating));
        }
      });

      const senderRatings: number[] = [];
      [...realM, ...realF].forEach((rec) => {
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
        menCount: realM.length,
        womenCount: realF.length,
        totalSenders,
        ratedSenderCount: senderRatings.length,
        medianSenderRating,
        calibrationDelta,
      };
    }, [atRecordsM, atRecordsF, playerList_M_AT, playerList_F_AT, ratingInt]);

    // Pinned Player Radar Status on this Challenge
    const pinnedStatus = useMemo(() => {
      if (!pinnedPlayerKey) return null;
      const all = [...(playerList_M_AT || []), ...(playerList_F_AT || [])];
      const player = all.find(
        (p: PlayerProfile) => p && !p.isDivider && (p.pKey === pinnedPlayerKey || p.name === pinnedPlayerKey),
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
      const delta = !isCleared && ratingInt > 0 ? upgrade.simulateNewSendDelta(ratingInt) : 0;

      return {
        playerName: player.name,
        isCleared,
        delta,
        lowestTop10: upgrade.lowestTop10Score,
      };
    }, [pinnedPlayerKey, playerList_M_AT, playerList_F_AT, atPerfsStore, lbATStore, cMet, cName, ratingInt]);

    const handleCopyCoords = async () => {
      if (!destinationParam) return;
      const ok = await copyTextWithFallback(destinationParam);
      if (ok) {
        setCoordsCopied(true);
        window.setTimeout(() => setCoordsCopied(false), 1800);
      }
    };

    const handleViewOnMap = () => {
      navigate(`/challenges?q=${encodeURIComponent(cName)}`, { replace: false, state: {} });
    };

    const handleOpenSubmit = () => {
      openSubmitModal({
        challengeName: cName,
        challengeLvl: ratingInt > 0 ? ratingInt : undefined,
        location: formatLocation(meta),
      });
    };

    return (
      <div
        className={cn(
          "flex flex-col relative pb-20 transition-colors",
          theme === "dark" ? "bg-[#030303]" : "bg-white",
        )}
      >
        <ProfileHeader
          theme={theme}
          avatar={<FallbackAvatar name={cName} sizeCls="text-3xl" />}
          title={
            <span className="flex items-center gap-2">
              <span className="shrink-0 leading-none">{getCombinedFlags(meta)}</span>
              <span className="truncate">{cName}</span>
            </span>
          }
          subtitle={
            <div className="flex flex-col gap-1.5 mt-1 w-full min-w-0">
              <div className="flex items-center gap-1.5 opacity-60 font-black text-[11px] uppercase tracking-widest w-full min-w-0">
                <MapPin size={12} className="shrink-0" />
                <span className="truncate">{formatLocation(meta)}</span>
                {distanceFromUserKm !== null && (
                  <span className="shrink-0 ml-1 px-1.5 py-0.5 rounded-md bg-purple-500/15 text-purple-400 border border-purple-500/30 font-mono text-[10px] tabular-nums">
                    {distanceFromUserKm.toFixed(2)} KM
                  </span>
                )}
              </div>
              {(ratingInt > 0 || hasLength || hasElev) && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  {ratingInt > 0 && (
                    <button
                      type="button"
                      onClick={handleFilterMapByTier}
                      title={`Filter map to LVL ${tierCfg.label} challenges`}
                      className={cn(
                        "inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-mono font-black uppercase tracking-wider transition-all active:scale-95 cursor-pointer",
                        theme === "dark" ? tierCfg.badgeDarkCls : tierCfg.badgeLightCls
                      )}
                    >
                      <span className={cn("w-1.5 h-1.5 rounded-full", tierCfg.dotCls)} />
                      <span>LVL {ratingInt}</span>
                    </button>
                  )}
                  {hasLength && (
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-mono font-bold uppercase tracking-wider",
                        theme === "dark"
                          ? "bg-white/[0.04] border-white/10 text-zinc-300"
                          : "bg-black/[0.04] border-black/10 text-zinc-700"
                      )}
                    >
                      {lengthNum.toFixed(2)}M
                    </span>
                  )}
                  {hasElev && (
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-mono font-bold uppercase tracking-wider",
                        theme === "dark"
                          ? "bg-white/[0.04] border-white/10 text-zinc-300"
                          : "bg-black/[0.04] border-black/10 text-zinc-700"
                      )}
                    >
                      {elevNum > 0 ? `+${elevNum.toFixed(2)}M` : `${elevNum.toFixed(2)}M`}
                    </span>
                  )}
                </div>
              )}
            </div>
          }

        />
        <div
          className={cn(
            "flex flex-col gap-2 px-4 py-3 pt-4 border-b",
            theme === "dark" ? "border-white/[0.05]" : "border-black/[0.05]",
          )}
        >
          <div className="flex w-full gap-2">
            <ASRStandardButton
              href={directionsUrl || undefined}
              target="_blank"
              rel="noopener noreferrer"
              variant="premium"
              color="blue"
              theme={theme}
              disabled={!directionsUrl}
              className="flex-1 py-2.5 px-0 justify-center rounded-xl text-[12px]"
              onClick={(e: React.MouseEvent) =>
                !directionsUrl && e.preventDefault()
              }
            >
              <Navigation size={15} strokeWidth={2.5} />
              <span>DIRECTIONS</span>
            </ASRStandardButton>
            <ASRStandardButton
              href={rulesUrl || undefined}
              target="_blank"
              rel="noopener noreferrer"
              variant="premium"
              color="red"
              theme={theme}
              disabled={!rulesUrl}
              className="flex-1 py-2.5 px-0 justify-center rounded-xl text-[12px]"
              onClick={(e: React.MouseEvent) => {
                e.preventDefault();
                if (rulesUrl) {
                  openVideo(rulesUrl, `${cName} · DEMO`);
                }
              }}
            >
              <Play size={15} strokeWidth={2.5} />
              <span>DEMO</span>
            </ASRStandardButton>
            {destinationParam && (
              <button
                type="button"
                onClick={handleCopyCoords}
                title={`Copy GPS coordinates (${destinationParam})`}
                aria-label="Copy GPS coordinates"
                className={cn(
                  "min-h-[44px] px-3 rounded-xl border flex items-center justify-center gap-1.5 text-[11px] font-mono font-black uppercase transition-all active:scale-95 shrink-0 cursor-pointer",
                  coordsCopied
                    ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-500"
                    : theme === "dark"
                      ? "bg-zinc-900 border-white/10 text-zinc-300 hover:text-white"
                      : "bg-zinc-100 border-black/10 text-zinc-700 hover:text-black",
                )}
              >
                {coordsCopied ? <Check size={14} /> : <Copy size={14} />}
                <span className="hidden sm:inline">{coordsCopied ? "COPIED" : "GPS"}</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleViewOnMap}
              className={cn(
                "min-h-[44px] px-3 rounded-xl border flex items-center justify-center gap-1.5 text-[11px] font-display font-black uppercase tracking-wider transition-all active:scale-[0.98] cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                theme === "dark"
                  ? "bg-zinc-900/70 border-white/10 text-zinc-200 hover:bg-zinc-800 hover:text-white"
                  : "bg-zinc-100/80 border-black/10 text-zinc-800 hover:bg-zinc-200/80",
              )}
            >
              <MapPin size={14} strokeWidth={2.4} />
              <span>VIEW ON MAP</span>
            </button>
            <button
              type="button"
              onClick={handleOpenSubmit}
              className="min-h-[44px] px-3 rounded-xl bg-purple-600 hover:bg-purple-500 text-white flex items-center justify-center gap-1.5 text-[11px] font-display font-black uppercase tracking-wider transition-all active:scale-[0.98] cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
            >
              <Plus size={14} strokeWidth={2.8} />
              <span>SUBMIT SEND</span>
            </button>
          </div>

          <a
            href={buildSisterAppUrl(CONFIG.LINKS.APW, {
              path: buildApwEntityPath("challenge", slugify(cName), { name: cName }),
              theme,
            })}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(
              "min-h-[44px] px-3 rounded-xl border flex items-center justify-between gap-2 text-[11px] font-display font-black uppercase tracking-wider transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
              theme === "dark"
                ? "bg-white/[0.02] border-white/10 text-zinc-300 hover:bg-white/[0.06] hover:text-white"
                : "bg-black/[0.02] border-black/10 text-zinc-700 hover:bg-black/[0.05] hover:text-zinc-950",
            )}
          >
            <span className="inline-flex items-center gap-2 truncate">
              <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
              <span className="truncate">EXPLORE SPOT ON APEX PARKOUR WORLD</span>
            </span>
            <ArrowUpRight size={14} className="opacity-60 shrink-0" />
          </a>
        </div>

        {pinnedStatus && (
          <div
            className={cn(
              "px-4 py-2.5 border-b text-xs font-medium flex items-center justify-between gap-2",
              pinnedStatus.isCleared
                ? theme === "dark"
                  ? "bg-emerald-500/10 border-emerald-500/20 text-emerald-300"
                  : "bg-emerald-500/8 border-emerald-500/20 text-emerald-700"
                : pinnedStatus.delta > 0
                  ? theme === "dark"
                    ? "bg-purple-500/12 border-purple-500/25 text-purple-200"
                    : "bg-purple-500/8 border-purple-500/20 text-purple-800"
                  : theme === "dark"
                    ? "bg-white/[0.02] border-white/[0.05] text-zinc-400"
                    : "bg-black/[0.02] border-black/[0.05] text-zinc-600",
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

        <div
          className={cn(
            "w-full px-4 py-3 border-b",
            theme === "dark" ? "border-white/[0.05]" : "border-black/[0.05]",
          )}
        >
          <ASRPatronPill challenge={meta} theme={theme} isBanner={false} />
        </div>

        <div
          className={cn(
            "flex items-center justify-center border-b sticky top-0 z-40 backdrop-blur-3xl transition-colors py-2",
            theme === "dark"
              ? "border-white/5 bg-zinc-950/80 shadow-[0_4px_30px_rgba(0,0,0,0.1)]"
              : "border-black/5 bg-white/90 shadow-[0_4px_30px_rgba(0,0,0,0.03)]",
          )}
        >
          <div className="flex w-full max-w-2xl px-4">
            <ASRNeonToggle theme={theme}
              options={[
                { label: "MEN", value: "men" },
                { label: "WOMEN", value: "women" },
                { label: "BIO", value: "stats" },
              ]}
              activeOption={uiTab}
              onChange={(t) => {
                setUiTab(t);
                React.startTransition(() => {
                  setContentTab(t);
                });
                setSearchParams(
                  (prev) => {
                    const next = new URLSearchParams(prev);
                    next.set("tab", t);
                    return next;
                  },
                  { replace: true, state: location.state, preventScrollReset: true },
                );
                scrollToTop();
              }}
              layoutId="challenge-tabs"
              className="w-full" />
          </div>
        </div>

        <div
          className={cn(
            "flex flex-col flex-1 transition-colors",
            theme === "dark" ? "bg-[#030303]" : "bg-white",
          )}
        >
          {contentTab === "men" && (
            <div className="animate-in fade-in duration-300 flex flex-col h-full overflow-visible">
              <div
                className={cn(
                  "flex justify-center border-b transition-colors overflow-visible sticky top-[46px] z-30 py-3",
                  theme === "dark"
                    ? "border-white/[0.05] bg-zinc-950/80 backdrop-blur-xl"
                    : "border-black/[0.05] bg-white/90 backdrop-blur-xl",
                )}
              >
                <ASRNeonToggle theme={theme}
                  options={[
                    { label: "ALL-TIME", value: "all-time" },
                    { label: "2026", value: "2026" },
                    
                  ]}
                  activeOption={uiMode}
                  onChange={(m) => {
                    const nextMode = m as "all-time" | "2026";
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
                  }}
                  layoutId="challenge-mode-pill-m"
                  className="w-full max-w-[280px]" />
              </div>
              <div className="px-4 py-6 overflow-visible min-h-[500px]">
                {contentMode === "open" && !meta.isOpenSkill ? (
                  <div className="text-center text-zinc-500 py-10 px-4 text-sm max-w-sm mx-auto">
                    * Challenge not included in the 2026 ASR Open.
                  </div>
                ) : contentMode === "2026" && !meta.is2026Skill ? (
                  <div className="text-center text-zinc-500 py-10 px-4 text-sm max-w-sm mx-auto">
                    * Challenge not included in the 2026 Season.
                  </div>
                ) : (
                  <div className="flex flex-col gap-6">
                    <div className="flex items-center justify-between">
                      <SectionTitle noPadding>VERIFIED SENDS</SectionTitle>
                      <button
                        type="button"
                        onClick={toggleSortDirection}
                        className={cn(
                          "flex items-center rounded-full border text-[10px] font-black uppercase tracking-widest hover:opacity-70 active:scale-95 transition-all",
                          theme === "dark" ? "border-white/10 bg-zinc-900/50" : "border-black/10 bg-zinc-100/50"
                        )}
                      >
                        <span className="px-3 py-1.5 uppercase">DATE</span>
                        <div className={cn("w-px h-3", theme === "dark" ? "bg-white/20" : "bg-black/20")} />
                        <span className="px-2 py-1.5 flex items-center justify-center">
                          <ArrowDown size={14} className={cn("transition-transform duration-200", sortDirection === "asc" ? "rotate-180" : "")} />
                        </span>
                      </button>
                    </div>
                    {isHydratingChallenge && sortedRecordsM.length === 0 ? (
                      <div className="flex items-center justify-center gap-2.5 py-12 text-xs font-black uppercase tracking-widest opacity-60">
                        <Loader2 size={16} className="animate-spin text-purple-500" />
                        <span>LOADING VERIFIED SENDS...</span>
                      </div>
                    ) : (
                      <ASRRankList
                        athletes={sortedRecordsM}
                        dataContext={dataContext}
                        onEntityClick={onEntityClick}
                        entityType="player"
                        showDateSubtitle={true}
                        hideStats={true}
                        padTo={3}
                      />
                    )}
                  </div>
                )}
              </div>
              <div className="pt-4 px-4 pb-8">
                <ASRPromotionBanner
                  type="sponsor"
                  theme={theme}
                  challenge={challenge}
                />
              </div>
            </div>
          )}

          {contentTab === "women" && (
            <div className="animate-in fade-in duration-300 flex flex-col h-full overflow-visible">
              <div
                className={cn(
                  "flex justify-center border-b transition-colors overflow-visible sticky top-[46px] z-30 py-3",
                  theme === "dark"
                    ? "border-white/[0.05] bg-zinc-950/80 backdrop-blur-xl"
                    : "border-black/[0.05] bg-white/90 backdrop-blur-xl",
                )}
              >
                <ASRNeonToggle theme={theme}
                  options={[
                    { label: "ALL-TIME", value: "all-time" },
                    { label: "2026", value: "2026" },
                    
                  ]}
                  activeOption={uiMode}
                  onChange={(m) => {
                    const nextMode = m as "all-time" | "2026";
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
                  }}
                  layoutId="challenge-mode-pill-f"
                  className="w-full max-w-[280px]" />
              </div>
              <div className="px-4 py-6 overflow-visible min-h-[500px]">
                {contentMode === "open" && !meta.isOpenSkill ? (
                  <div className="text-center text-zinc-500 py-10 px-4 text-sm max-w-sm mx-auto">
                    * Challenge not included in the 2026 ASR Open.
                  </div>
                ) : contentMode === "2026" && !meta.is2026Skill ? (
                  <div className="text-center text-zinc-500 py-10 px-4 text-sm max-w-sm mx-auto">
                    * Challenge not included in the 2026 Season.
                  </div>
                ) : (
                  <div className="flex flex-col gap-6">
                    <div className="flex items-center justify-between">
                      <SectionTitle noPadding>VERIFIED SENDS</SectionTitle>
                      <button
                        type="button"
                        onClick={toggleSortDirection}
                        className={cn(
                          "flex items-center rounded-full border text-[10px] font-black uppercase tracking-widest hover:opacity-70 active:scale-95 transition-all",
                          theme === "dark" ? "border-white/10 bg-zinc-900/50" : "border-black/10 bg-zinc-100/50"
                        )}
                      >
                        <span className="px-3 py-1.5 uppercase">DATE</span>
                        <div className={cn("w-px h-3", theme === "dark" ? "bg-white/20" : "bg-black/20")} />
                        <span className="px-2 py-1.5 flex items-center justify-center">
                          <ArrowDown size={14} className={cn("transition-transform duration-200", sortDirection === "asc" ? "rotate-180" : "")} />
                        </span>
                      </button>
                    </div>
                    {isHydratingChallenge && sortedRecordsF.length === 0 ? (
                      <div className="flex items-center justify-center gap-2.5 py-12 text-xs font-black uppercase tracking-widest opacity-60">
                        <Loader2 size={16} className="animate-spin text-purple-500" />
                        <span>LOADING VERIFIED SENDS...</span>
                      </div>
                    ) : (
                      <ASRRankList
                        athletes={sortedRecordsF}
                        dataContext={dataContext}
                        onEntityClick={onEntityClick}
                        entityType="player"
                        showDateSubtitle={true}
                        hideStats={true}
                        padTo={3}
                      />
                    )}
                  </div>
                )}
              </div>
              <div className="pt-4 px-4 pb-8">
                <ASRPromotionBanner
                  type="sponsor"
                  theme={theme}
                  challenge={challenge}
                />
              </div>
            </div>
          )}

          {contentTab === "stats" && (
            <InspectorTabContainer tight>
              <div className="flex flex-col gap-4">
                {meta.notes && (
                  <div className="flex flex-col gap-3 pb-2">
                    <SectionTitle>NOTES</SectionTitle>
                    <div
                      className={cn(
                        "text-[15px] leading-relaxed whitespace-pre-wrap px-1",
                        theme === "dark" ? "text-zinc-300" : "text-zinc-700",
                      )}
                    >
                      {meta.notes}
                    </div>
                  </div>
                )}
                
                <SectionTitle>STATS</SectionTitle>

                <div className="grid grid-cols-2 gap-2.5 overflow-visible">
                  {stats.map((s, i) => (
                    <div key={i} className="flex asr-fade-in">
                      <ASRStatCard label={s.label} value={s.value} icon={s.icon} />
                    </div>
                  ))}
                </div>
              </div>

              {/* Scientific Difficulty Calibration & Send Telemetry */}
              {telemetry.totalSenders > 0 && (
                <div className="flex flex-col gap-3">
                  <SectionTitle>CALIBRATION TELEMETRY</SectionTitle>
                  <div
                    className={cn(
                      "rounded-2xl border p-4 space-y-3.5",
                      theme === "dark"
                        ? "bg-zinc-950/80 border-white/10"
                        : "bg-zinc-50/80 border-black/10",
                    )}
                  >
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <div className="text-[10px] font-black uppercase tracking-widest opacity-50">
                          Median Sender Rating
                        </div>
                        <div className="font-mono tabular-nums text-lg font-black mt-0.5">
                          {telemetry.medianSenderRating !== null
                            ? telemetry.medianSenderRating.toFixed(2)
                            : "-"}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] font-black uppercase tracking-widest opacity-50">
                          vs Assigned LVL
                        </div>
                        <div
                          className={cn(
                            "font-mono tabular-nums text-lg font-black mt-0.5",
                            telemetry.calibrationDelta === null
                              ? "opacity-50"
                              : Math.abs(telemetry.calibrationDelta) <= 5
                                ? "text-emerald-500"
                                : telemetry.calibrationDelta > 5
                                  ? "text-amber-500"
                                  : "text-purple-500",
                          )}
                        >
                          {telemetry.calibrationDelta === null
                            ? "-"
                            : `${telemetry.calibrationDelta > 0 ? "+" : ""}${telemetry.calibrationDelta.toFixed(2)}`}
                        </div>
                      </div>
                    </div>

                    {/* Men vs Women Send Split Bar */}
                    <div className="space-y-1.5 pt-1 border-t border-current/10">
                      <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                        <span>MEN · {telemetry.menCount}</span>
                        <span>WOMEN · {telemetry.womenCount}</span>
                      </div>
                      <div className="h-2 rounded-full overflow-hidden flex bg-current/10">
                        <div
                          className="h-full bg-purple-500"
                          style={{
                            width: `${(telemetry.menCount / telemetry.totalSenders) * 100}%`,
                          }}
                        />
                        <div
                          className="h-full bg-pink-500"
                          style={{
                            width: `${(telemetry.womenCount / telemetry.totalSenders) * 100}%`,
                          }}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              )}

              <div className="flex flex-col gap-4">
                <SectionTitle>WEEKLY ACTIVITY</SectionTitle>
                <div className="px-2 pb-2">
                  <ASRWeeklyActivityChart sends={allSkillRuns} type="send" themeColor="pink" />
                </div>
              </div>

              {(meta.leadSetters || meta.assistantsetters || meta.setter) && (
                <div className="flex flex-col gap-4 text-left overflow-visible w-full">
                  <SectionTitle>SETTERS</SectionTitle>
                  <div
                    className={cn(
                      "flex flex-col gap-6 p-5 rounded-[2rem]",
                      THEME.BENTO_CARD(theme),
                    )}
                  >
                    {(meta.leadSetters || meta.setter) && (
                      <div className="flex flex-col gap-1">
                        <SectionTitle noPadding className="opacity-40">
                          LEADS
                        </SectionTitle>
                        <div
                          className={cn(
                            "text-[15px] font-black tabular-nums tracking-tighter",
                            "theme-text-base",
                          )}
                        >
                          <SetterDisplay
                            text={meta.leadSetters || meta.setter}
                            dataContext={dataContext}
                            onSetterClick={onEntityClick}
                            theme={theme}
                            isLead={true}
                          />
                        </div>
                      </div>
                    )}
                    {meta.assistantsetters && (
                      <div className="flex flex-col gap-1 mt-2">
                        <SectionTitle noPadding className="opacity-40">
                          ASSISTS
                        </SectionTitle>
                        <div
                          className={cn(
                            "text-[15px] font-black tabular-nums tracking-tighter",
                            "theme-text-base",
                          )}
                        >
                          <SetterDisplay
                            text={meta.assistantsetters}
                            dataContext={dataContext}
                            onSetterClick={onEntityClick}
                            theme={theme}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div className="pt-4 pb-8">
                <ASRPromotionBanner
                  type="sponsor"
                  theme={theme}
                  challenge={challenge}
                />
              </div>
            </InspectorTabContainer>
          )}
        </div>
      </div>
    );
  },
);
