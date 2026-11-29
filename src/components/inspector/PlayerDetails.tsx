import React, { useEffect, useMemo, useState } from "react";
import { useSearchParams, useLocation, useNavigate } from "react-router-dom";
import { ASRWeeklyActivityChart } from "./ASRWeeklyActivityChart";
import {
  Calendar,
  Instagram,
  ShieldAlert,
  Building2,
  Users,
  X,
  MapPin,
  ArrowDown,
  ArrowUpRight,
  Loader2,
} from "lucide-react";
import {
  cn,
  CONFIG,
  buildSisterAppUrl,
  formatLocation,
  getCombinedFlags,
  getSetterLevel,
  formatYYYYMMDD,
  normalizeName,
  slugify,
  fixCountryEntity,
  scrollToTopSmooth,
} from "../../lib/asr-utils";
import { parseSafeDate } from "../../lib/asr-data";
import { useDataStore } from "../../store/useDataStore";
import { fetchPlayerDetail } from "../../hooks/useASRData";
import { ASRLocationsCard } from "./ASRLocationsCard";
import { ASRStatCard } from "../common/ASRStatCard";
import { BioRow } from "./BioComponents";
import { ASRNeonToggle } from "../common/ASRNeonToggle";
import { FallbackAvatar } from "../common/FallbackAvatar";
import {
  ProfileHeader,
  SectionTitle,
  InspectorTabContainer,
} from "./InspectorComponents";
import { TokenChip, TrophyStand, FlatCard } from "./VaultComponents";
import { ASRPromotionBanner, PromoType } from "../common/ASRPromotionBanner";
import {
  InteractiveCard,
  InteractiveTrophy,
  InteractiveToken,
} from "./InteractiveCollectibles";
import { ASRRankList } from "../list/ASRRankList";

import { ASREmptyState } from "../common/ASREmptyState";
import { ModalScrollContext } from "../common/ASRBaseModal";

import { PlayerProfile, ASRDataContext } from "../../types";
import { usePlayerDetailsData } from "../../hooks/useInspectorFormatting";
import { ASRCompareDrawer } from "./ASRCompareDrawer";
import { ASRRatingSimulator } from "./ASRRatingSimulator";

interface PlayerDetailsProps {
  player: PlayerProfile & Record<string, unknown>;
  dataContext: ASRDataContext;
  onEntityClick: (type: string, data: Record<string, unknown>) => void;
  theme: "light" | "dark";
  initialTab?: string;
}

const PLAYER_VALID_TABS = ["sends", "sets", "vault", "bio"];
const PLAYER_VALID_MODES = ["open", "all-time", "2026"];

export const PlayerDetails = React.memo(
  ({
    player,
    dataContext,
    onEntityClick,
    theme,
    initialTab = "sends",
  }: PlayerDetailsProps) => {
    const [searchParams, setSearchParams] = useSearchParams();
    const location = useLocation();
    const navigate = useNavigate();

    const snapshotKind = useDataStore((s) => s.snapshotKind);
    const hydratedPlayers = useDataStore((s) => s.hydratedPlayers);
    const detailLoading = useDataStore((s) => s.detailLoading);

    const playerNormKey = normalizeName(String(player?.pKey || player?.name || ""));
    const isHydratingPlayer = Boolean(detailLoading[`player:${playerNormKey}`]);

    useEffect(() => {
      if (
        playerNormKey &&
        snapshotKind === "directory" &&
        !hydratedPlayers[playerNormKey]
      ) {
        fetchPlayerDetail(player.pKey || player.name);
      }
    }, [playerNormKey, player.pKey, player.name, snapshotKind, hydratedPlayers]);

    const [locationFilter, setLocationFilter] = useState<{
      country: string | null;
      city: string | null;
    }>({ country: null, city: null });

    const urlTab = searchParams.get("tab");
    const initialTabSafe = PLAYER_VALID_TABS.includes(urlTab as string) ? (urlTab as string) : initialTab || "sends";
    const [uiTab, setUiTab] = useState<string>(initialTabSafe);
    const [contentTab, setContentTab] = useState<string>(initialTabSafe);

    const urlMode = searchParams.get("mode");
    const eventTypeMode = searchParams.get("eventType");
    
    let initialModeSafe: "open" | "all-time" | "2026" = "all-time";
    if (PLAYER_VALID_MODES.includes(urlMode as string)) {
      initialModeSafe = urlMode as "open" | "all-time" | "2026";
    } else if (PLAYER_VALID_MODES.includes(eventTypeMode as string)) {
      initialModeSafe = eventTypeMode as "open" | "all-time" | "2026";
    }
    const [uiMode, setUiMode] = useState<"open" | "all-time" | "2026">(initialModeSafe);
    const [contentMode, setContentMode] = useState<"open" | "all-time" | "2026">(initialModeSafe);

    useEffect(() => {
      if (urlTab && PLAYER_VALID_TABS.includes(urlTab)) {
        setUiTab(urlTab);
        setContentTab(urlTab);
      }
    }, [urlTab]);

    useEffect(() => {
      const nextMode = PLAYER_VALID_MODES.includes(urlMode as string)
        ? (urlMode as "open" | "all-time" | "2026")
        : PLAYER_VALID_MODES.includes(eventTypeMode as string)
          ? (eventTypeMode as "open" | "all-time" | "2026")
          : null;
      if (nextMode) {
        setUiMode(nextMode);
        setContentMode(nextMode);
      }
    }, [urlMode, eventTypeMode]);

    const urlSort = searchParams.get("sort");
    const urlDir = searchParams.get("dir");
    const validSorts = ["points", "date"];
    const validDirs = ["desc", "asc"];

    const sortCategory = validSorts.includes(urlSort as string) ? (urlSort as "points" | "date") : "points";
    const sortDirection = validDirs.includes(urlDir as string) ? (urlDir as "desc" | "asc") : "desc";

    const setSortState = (cat: string, dir: string) => {
      setSearchParams(prev => {
        const next = new URLSearchParams(prev);
        next.set("sort", cat);
        next.set("dir", dir);
        return next;
      }, { replace: true, state: location.state, preventScrollReset: true });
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

    const [selectedItem, setSelectedItem] = useState<{ type: string; item: unknown } | null>(null);

    const randomRunsPromo = useMemo(() => {
      const types: PromoType[] = ["skool"];
      return types[Math.floor(Math.random() * types.length)];
    }, []);

    const scrollRef = React.useContext(ModalScrollContext);

    const scrollToTop = () => {
      if (scrollRef?.current) {
        if (scrollRef.current.scrollTop > 150) {
          scrollToTopSmooth(scrollRef.current);
        }
      }
    };

    const {
      meta,
      stats,
      allRuns,
      setterInfo,
      skillsSet,
      rankListSets,
      mappedSetsChartData,
      calculatedAvgLength,
      vitals,
      rankListRuns,
      vaultItems,
    } = usePlayerDetailsData(player, contentMode, dataContext);

    const assignedShoe = useMemo(() => {
      const rawShoe = vitals.shoe;
      const hasShoe = rawShoe && rawShoe !== "-";
      
      if (hasShoe) {
        return {
          model: rawShoe,
          hasDetails: true
        };
      }

      return {
        model: "SHOES UNKNOWN",
        hasDetails: false
      };
    }, [vitals.shoe]);

    const affiliateLink = useMemo(() => {
      const modelLower = (assignedShoe.model || "").toLowerCase();
      if (modelLower.includes("strike movement") || modelLower.includes("strike mvmnt")) {
        return "https://strike-mvmnt.com/";
      }
      return `https://www.amazon.com/s?k=${encodeURIComponent(assignedShoe.model)}&tag=apexskillrun-20`;
    }, [assignedShoe.model]);

    const matchesLocationFilter = React.useCallback(
      (item: Record<string, unknown>) => {
        if (!locationFilter.country && !locationFilter.city) return true;
        const cNameKey = String(item?.challenge || item?.label || item?.name || "").toUpperCase();
        const metaItem = ((cNameKey && dataContext?.cMet?.[cNameKey]) || item || {}) as Record<string, unknown>;
        if (locationFilter.country) {
          const itemCountry = fixCountryEntity(
            String(item?.country || metaItem?.country || ""),
            String(item?.flag || metaItem?.flag || ""),
          ).name.toUpperCase();
          if (itemCountry !== locationFilter.country) return false;
        }
        if (locationFilter.city) {
          const itemCity = String(item?.city || metaItem?.city || "").trim().toUpperCase();
          if (itemCity !== locationFilter.city) return false;
        }
        return true;
      },
      [locationFilter.country, locationFilter.city, dataContext?.cMet],
    );

    const handleOpenLocationsOnMap = React.useCallback(
      (tabMode: "sends" | "sets", country?: string | null, city?: string | null) => {
        const params = new URLSearchParams();
        if (tabMode === "sets") {
          const setterSlug = slugify(meta?.name || player.name) || playerNormKey;
          if (setterSlug) params.set("setter", setterSlug);
        }
        if (country) params.set("country", country);
        if (city) params.set("city", city);
        const qs = params.toString();
        navigate(qs ? `/challenges?${qs}` : "/challenges");
      },
      [meta?.name, navigate, player.name, playerNormKey],
    );

    const sortedRankListRuns = useMemo(() => {
      const filtered = rankListRuns.filter((item) => matchesLocationFilter(item as Record<string, unknown>));
      const sorted = [...filtered];
      sorted.sort((a: Record<string, unknown>, b: Record<string, unknown>) => {
        const aDate = a.date ? (parseSafeDate(String(a.date))?.getTime() || 0) : 0;
        const bDate = b.date ? (parseSafeDate(String(b.date))?.getTime() || 0) : 0;
        const aPts = Number(a.pts ?? a.points ?? 0);
        const bPts = Number(b.pts ?? b.points ?? 0);

        if (sortCategory === "date") {
          const primary = aDate - bDate;
          if (primary !== 0) return sortDirection === "desc" ? -primary : primary;
          return bPts - aPts;
        } else {
          const primary = aPts - bPts;
          if (primary !== 0) return sortDirection === "desc" ? -primary : primary;
          return bDate - aDate;
        }
      });
      return sorted;
    }, [rankListRuns, matchesLocationFilter, sortCategory, sortDirection]);

    const sortedRankListSets = useMemo(() => {
      const filtered = rankListSets.filter((item) => matchesLocationFilter(item as Record<string, unknown>));
      const sorted = [...filtered];
      sorted.sort((a: Record<string, unknown>, b: Record<string, unknown>) => {
        const rawDateA = a.date || a.dateSet;
        const rawDateB = b.date || b.dateSet;
        const aDate = rawDateA ? (parseSafeDate(String(rawDateA))?.getTime() || 0) : 0;
        const bDate = rawDateB ? (parseSafeDate(String(rawDateB))?.getTime() || 0) : 0;
        const aPts = Number(a.pts ?? a.points ?? 0);
        const bPts = Number(b.pts ?? b.points ?? 0);

        if (sortCategory === "date") {
          const primary = aDate - bDate;
          if (primary !== 0) return sortDirection === "desc" ? -primary : primary;
          if (bPts !== aPts) return bPts - aPts;
          return String(a.name || "").localeCompare(String(b.name || ""));
        } else {
          const primary = aPts - bPts;
          if (primary !== 0) return sortDirection === "desc" ? -primary : primary;
          if (bDate !== aDate) return bDate - aDate;
          return String(a.name || "").localeCompare(String(b.name || ""));
        }
      });
      return sorted;
    }, [rankListSets, matchesLocationFilter, sortCategory, sortDirection]);

    const memberSince = useMemo(() => {
      const dates: Date[] = [];
      allRuns.forEach((r: Record<string, unknown>) => {
        if (r.date) {
          const d = parseSafeDate(r.date as string);
          if (d) {
            dates.push(d);
          }
        }
      });
      rankListSets.forEach((s: Record<string, unknown>) => {
        const dateVal = (s.dateSet || s.date) as string | undefined;
        if (dateVal) {
          const d = parseSafeDate(dateVal);
          if (d) {
            dates.push(d);
          }
        }
      });

      if (dates.length === 0) {
        return "2024-03-01"; // fallback for default members
      }

      dates.sort((a, b) => a.getTime() - b.getTime());
      const earliestDate = dates[0];
      return formatYYYYMMDD(earliestDate);
    }, [allRuns, rankListSets]);

    return (
      <div
        className={cn(
          "flex flex-col relative pb-32 transition-colors",
          theme === "dark" ? "bg-[#030303]" : "bg-white",
        )}
      >
        <ProfileHeader
          theme={theme}
          avatar={<FallbackAvatar name={meta?.name || player.name} sizeCls="text-3xl" />}
          title={
            <span className="flex items-center gap-2">
              <span className="shrink-0 leading-none">{getCombinedFlags(meta || player)}</span>
              <span className="truncate">{meta?.name || player.name}</span>
            </span>
          }
          subtitle={
            <div className="flex flex-col gap-2 mt-1 w-full min-w-0">
              <div className="flex items-center gap-1.5 opacity-60 font-black text-[11px] uppercase tracking-widest w-full min-w-0">
                <MapPin size={12} className="shrink-0" />
                <span className="truncate">{formatLocation(meta || player)}</span>
              </div>
              {(() => {
                const pSlug = slugify(meta?.name || player.name);
                if (!pSlug) return null;
                const apwSeg = uiTab === "sets" ? "setters" : "players";
                const apwUrl = buildSisterAppUrl(CONFIG.LINKS.APW, {
                  path: `${apwSeg}/${pSlug}`,
                  theme,
                });
                const speedUrl = buildSisterAppUrl(CONFIG.LINKS.SPEED_RUN, {
                  path: `players/${pSlug}`,
                  theme,
                });
                return (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <a
                      href={apwUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={cn(
                        "inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[10px] font-mono font-black uppercase tracking-wider transition-colors",
                        theme === "dark"
                          ? "bg-white/[0.04] border-white/12 text-zinc-200 hover:border-purple-400/50 hover:text-white"
                          : "bg-black/[0.03] border-black/10 text-zinc-700 hover:border-purple-500/40 hover:text-zinc-950",
                      )}
                    >
                      <span>APW PASSPORT</span>
                      <ArrowUpRight size={11} />
                    </a>
                    <a
                      href={speedUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={cn(
                        "inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[10px] font-mono font-black uppercase tracking-wider transition-colors",
                        theme === "dark"
                          ? "bg-white/[0.04] border-white/12 text-zinc-200 hover:border-blue-400/50 hover:text-white"
                          : "bg-black/[0.03] border-black/10 text-zinc-700 hover:border-blue-500/40 hover:text-zinc-950",
                      )}
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-blue-500" />
                      <span>SPEED RUN</span>
                      <ArrowUpRight size={11} />
                    </a>
                  </div>
                );
              })()}
            </div>
          }
        />

        {compareParam && (
          <ASRCompareDrawer
            basePlayer={player}
            opponentSlug={compareParam}
            onSelectOpponent={setCompareOpponent}
            onEntityClick={onEntityClick}
            dataContext={dataContext}
            theme={theme}
          />
        )}

        <div
          className={cn(
            "flex items-center justify-center border-b sticky top-0 z-40 backdrop-blur-3xl transition-colors py-2",
            theme === "dark"
              ? "border-white/5 bg-zinc-950/80 shadow-[0_4px_30px_rgba(0,0,0,0.1)]"
              : "border-black/5 bg-white/90 shadow-[0_4px_30px_rgba(0,0,0,0.03)]",
          )}
        >
          <div className="flex w-full max-w-2xl px-4">
            <ASRNeonToggle
              options={[
                { label: "SENDS", value: "sends" },
                { label: "SETS", value: "sets" },
                { label: "BIO", value: "bio" },
              ]}
              activeOption={uiTab}
              onChange={(t) => {
                setUiTab(t);
                setLocationFilter({ country: null, city: null });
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
              layoutId="profile-tabs"
              theme={theme}
              className="w-full"
            />
          </div>
        </div>

        <div
          className={cn(
            "flex flex-col flex-1 transition-colors",
            theme === "dark" ? "bg-[#050505]" : "bg-[#FAFAFA]",
          )}
        >
          {contentTab === "sends" && (
            <div className="animate-in fade-in duration-300 flex flex-col h-full overflow-visible">
              <div
                className={cn(
                  "flex justify-center border-b transition-colors overflow-visible sticky top-[46px] z-30 py-3",
                  theme === "dark"
                    ? "border-white/[0.05] bg-zinc-950/80 backdrop-blur-xl"
                    : "border-black/[0.05] bg-white/90 backdrop-blur-xl",
                )}
              >
                <ASRNeonToggle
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
                  layoutId="player-mode-pill"
                  theme={theme}
                  className="w-full max-w-[280px]"
                />
              </div>

              <div
                className={cn(
                  "flex flex-col border-b transition-colors overflow-visible",
                  theme === "dark"
                    ? "border-white/[0.05]"
                    : "border-black/[0.05]",
                )}
              >
                <div className="grid grid-cols-2 gap-2.5 px-4 py-6 overflow-visible">
                  {[
                    {
                      label: "RANK",
                      value: stats.rank,
                      glow: "",
                    },
                    { label: "RATING", value: stats.rating.toFixed(2) },
                    { label: "POINTS", value: (stats.pts || 0).toFixed(2) },
                    { label: "SENDS", value: stats.sends },
                    { label: "1ST SENDS", value: stats.firstSends },
                  ].map((s) => (
                    <div key={s.label} className="flex">
                      <ASRStatCard
                        label={s.label}
                        value={s.value}
                        glowClass={s.glow}
                      />
                    </div>
                  ))}
                </div>
              </div>

              {contentMode === "all-time" && (
                <>
                  <ASRRatingSimulator
                    player={player}
                    playerNormKey={playerNormKey}
                    onEntityClick={onEntityClick}
                    theme={theme}
                  />
                  <div className="px-6 pb-2 pt-2">
                    <ASRWeeklyActivityChart sends={allRuns} themeColor="pink" />
                  </div>
                </>
              )}

              {rankListRuns.length > 0 && (
                <div className="px-6 pt-4">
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
                  />
                </div>
              )}

              <div className="p-6 flex flex-col gap-6 pt-6 relative min-h-[300px]">
                <div className="flex items-center justify-between">
                  <SectionTitle noPadding>VERIFIED SENDS</SectionTitle>
                  <div
                    className={cn(
                      "flex items-center rounded-full border text-[10px] font-black uppercase tracking-widest",
                      theme === "dark" ? "border-white/10 bg-zinc-900/50" : "border-black/10 bg-zinc-100/50"
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => setSortState(sortCategory === "points" ? "date" : "points", "desc")}
                      className="px-3 py-1.5 hover:opacity-70 active:scale-95 transition-all uppercase"
                    >
                      {sortCategory === "points" ? "LEVEL" : "DATE"}
                    </button>
                    <div className={cn("w-px h-3", theme === "dark" ? "bg-white/20" : "bg-black/20")} />
                    <button
                      type="button"
                      onClick={() => setSortState(sortCategory, sortDirection === "desc" ? "asc" : "desc")}
                      className="px-2 py-1.5 hover:opacity-70 active:scale-95 transition-all flex items-center justify-center"
                    >
                      <ArrowDown size={14} className={cn("transition-transform duration-200", sortDirection === "asc" ? "rotate-180" : "")} />
                    </button>
                  </div>
                </div>
                {sortedRankListRuns.length > 0 ? (
                  <ASRRankList
                    athletes={sortedRankListRuns}
                    valueLabel="LVL"
                    onEntityClick={onEntityClick}
                    dataContext={dataContext}
                    hideSubtitle={false}
                    showDateSubtitle={true}
                    entityType="challenge"
                  />
                ) : isHydratingPlayer && rankListRuns.length === 0 ? (
                  <div className="flex items-center justify-center gap-2.5 py-12 text-xs font-black uppercase tracking-widest opacity-60">
                    <Loader2 size={16} className="animate-spin text-purple-500" />
                    <span>LOADING VERIFIED SENDS...</span>
                  </div>
                ) : (
                  <ASREmptyState 
                    theme={theme}
                    title="NO VERIFIED SENDS"
                    message={
                      locationFilter.country || locationFilter.city
                        ? "NO VERIFIED SENDS MATCH THE SELECTED LOCATION."
                        : "THIS PLAYER HAS NOT LOGGED ANY OFFICIAL SENDS IN THIS DIVISION."
                    }
                  />
                )}
                <div className="pt-8 relative z-10">
                  <ASRPromotionBanner type={randomRunsPromo} theme={theme} />
                </div>
              </div>
            </div>
          )}

          {contentTab === "sets" && (
            <div className="animate-in fade-in duration-300 flex flex-col h-full overflow-visible">
              <div
                className={cn(
                  "flex flex-col border-b transition-colors overflow-visible",
                  theme === "dark"
                    ? "border-white/[0.05] bg-zinc-950/50"
                    : "border-black/[0.05] bg-white",
                )}
              >
                <div className="grid grid-cols-2 gap-2.5 px-4 py-6 overflow-visible">
                  {[
                    (() => {
                      const computedLevel = getSetterLevel(setterInfo?.impact || 0, setterInfo?.sets || 0);
                      return { 
                        label: "LEVEL", 
                        value: computedLevel ? (
                          <span className="inline-flex items-center justify-center bg-red-600 text-white rounded-[4px] px-1.5 py-0.5 min-w-[24px] shadow-[0_0_8px_rgba(220,38,38,0.3)] leading-none border border-red-500/50">
                            {computedLevel}
                          </span>
                        ) : "-"
                      };
                    })(),
                    {
                      label: "IMPACT",
                      value: setterInfo?.impact || 0,
                    },
                    { label: "SETS", value: skillsSet.length },
                    {
                      label: "LEADS",
                      value:
                        setterInfo?.leads ||
                        skillsSet.filter((c) => c.role === "LEAD").length,
                    },
                    {
                      label: "ASSISTS",
                      value:
                        setterInfo?.assists ||
                        skillsSet.filter((c) => c.role === "ASSIST").length,
                    },
                    { label: "FILMS", value: meta.films || 0 },
                    {
                      label: "AVG LEN",
                      value: `${calculatedAvgLength.toFixed(2)}m`,
                    },
                    {
                      label: "🪙",
                      value: (meta.contributionScore || 0).toFixed(2),
                    },
                  ].map((s) => (
                    <div key={s.label} className="flex">
                      <ASRStatCard label={s.label} value={s.value} />
                    </div>
                  ))}
                </div>
              </div>

              <div className="px-6 pb-2">
                <ASRWeeklyActivityChart sends={mappedSetsChartData} type="set" themeColor="emerald" />
              </div>

              {rankListSets.length > 0 && (
                <div className="px-6 pt-4">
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
                  />
                </div>
              )}

              <div className="p-6 flex flex-col gap-6 pt-6 relative min-h-[300px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <SectionTitle noPadding>VERIFIED SETS</SectionTitle>
                    {skillsSet.length > 0 && (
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
                          "inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[9px] font-black uppercase tracking-widest transition-all active:scale-95",
                          theme === "dark"
                            ? "bg-purple-500/15 border-purple-500/35 text-purple-300 hover:bg-purple-500/25"
                            : "bg-purple-50 border-purple-500/35 text-purple-700 hover:bg-purple-100",
                        )}
                      >
                        <MapPin size={10} strokeWidth={2.5} />
                        <span>VIEW ON MAP ({sortedRankListSets.length})</span>
                      </button>
                    )}
                  </div>
                  <div
                    className={cn(
                      "flex items-center rounded-full border text-[10px] font-black uppercase tracking-widest",
                      theme === "dark" ? "border-white/10 bg-zinc-900/50" : "border-black/10 bg-zinc-100/50"
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => setSortState(sortCategory === "points" ? "date" : "points", "desc")}
                      className="px-3 py-1.5 hover:opacity-70 active:scale-95 transition-all uppercase"
                    >
                      {sortCategory === "points" ? "LEVEL" : "DATE"}
                    </button>
                    <div className={cn("w-px h-3", theme === "dark" ? "bg-white/20" : "bg-black/20")} />
                    <button
                      type="button"
                      onClick={() => setSortState(sortCategory, sortDirection === "desc" ? "asc" : "desc")}
                      className="px-2 py-1.5 hover:opacity-70 active:scale-95 transition-all flex items-center justify-center"
                    >
                      <ArrowDown size={14} className={cn("transition-transform duration-200", sortDirection === "asc" ? "rotate-180" : "")} />
                    </button>
                  </div>
                </div>
                {sortedRankListSets.length > 0 ? (
                  <ASRRankList
                    athletes={sortedRankListSets}
                    valueLabel="LVL"
                    onEntityClick={onEntityClick}
                    dataContext={dataContext}
                    hideSubtitle={false}
                    showDateSubtitle={true}
                    entityType="challenge"
                  />
                ) : (
                  <ASREmptyState 
                    theme={theme}
                    title="NO VERIFIED SETS"
                    message={
                      locationFilter.country || locationFilter.city
                        ? "NO VERIFIED SETS MATCH THE SELECTED LOCATION."
                        : "THIS PLAYER HAS NOT SET ANY OFFICIAL CHALLENGES YET."
                    }
                  />
                )}
                <div className="pt-8 relative z-10">
                  <ASRPromotionBanner type="setter" theme={theme} />
                </div>
              </div>
            </div>
          )}

          {contentTab === "vault" && (
            <InspectorTabContainer className="gap-14 text-center">
              <div className="flex flex-col gap-8">
                <SectionTitle noPadding>TOKENS</SectionTitle>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {vaultItems.tokens.map((token) => (
                    <TokenChip
                      key={token.id}
                      theme={theme}
                      token={token}
                      onClick={() =>
                        token.count > 0 &&
                        setSelectedItem({ type: "token", item: token })
                      }
                    />
                  ))}
                </div>
              </div>

              {vaultItems.trophies.length > 0 && (
                <div className="flex flex-col gap-5 items-center">
                  <SectionTitle noPadding>TROPHIES</SectionTitle>
                  <div className="flex flex-wrap justify-center sm:justify-start gap-4 sm:gap-6">
                    {vaultItems.trophies.map((trophy) => (
                      <TrophyStand
                        key={trophy.id}
                        trophy={trophy}
                        theme={theme}
                        onClick={() =>
                          setSelectedItem({ type: "trophy", item: trophy })
                        }
                      />
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-col gap-5">
                <SectionTitle noPadding>CARDS</SectionTitle>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {vaultItems.cards.map((card) => (
                    <FlatCard
                      key={card.id}
                      card={card}
                      theme={theme}
                      onClick={() =>
                        setSelectedItem({ type: "card", item: card })
                      }
                    />
                  ))}
                </div>
              </div>
            </InspectorTabContainer>
          )}

          {contentTab === "bio" && (
            <InspectorTabContainer>
              {/* Profile Channels / Networks */}
              {meta.igHandle ? (
                <div className="flex flex-col gap-4">
                  <SectionTitle>SOCIALS</SectionTitle>
                  <div className="grid grid-cols-1 gap-4">
                    <BioRow
                      theme={theme}
                      icon={<Instagram size={18} />}
                      label="INSTAGRAM"
                      value={`@${meta.igHandle}`}
                      href={`https://instagram.com/${meta.igHandle}`}
                    />
                  </div>
                </div>
              ) : null}

              {/* Gym and team affiliations (AFFILIATIONS) */}
              <div className="flex flex-col gap-4">
                <SectionTitle>AFFILIATIONS</SectionTitle>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {meta.homeGym && meta.homeGym !== "UNAFFILIATED" && (
                    <BioRow
                      theme={theme}
                      icon={<Building2 size={18} />}
                      label="GYM"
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
                    ? meta.teams.map((t: Record<string, unknown> | string, i: number) => {
                        const teamName = typeof t === "string" ? t : t?.name;
                        return (
                          <BioRow
                            key={i}
                            theme={theme}
                            icon={<Users size={18} />}
                            label={meta.teams && meta.teams.length > 1 ? `TEAM ${i + 1}` : "TEAM"}
                            value={String(teamName)}
                            onClick={() =>
                              onEntityClick("team", {
                                name: String(teamName),
                                category: "teams",
                              })
                            }
                          />
                        );
                      })
                    : (!meta.homeGym || meta.homeGym === "UNAFFILIATED") && (
                        <BioRow
                          theme={theme}
                          icon={<ShieldAlert size={18} />}
                          label="STATUS"
                          value="UNAFFILIATED"
                        />
                      )}
                </div>
              </div>

              {/* Official Footwear Spec Section */}
              <div className="flex flex-col gap-4">
                <SectionTitle>FOOTWEAR</SectionTitle>
                {assignedShoe.hasDetails ? (
                  <a
                    href={affiliateLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={cn(
                      "p-[1.5rem] rounded-[1.5rem] border relative overflow-hidden transition-all flex flex-col justify-center shadow-sm group hover:scale-[1.01] duration-300 pointer-events-auto",
                      theme === "dark"
                        ? "bg-zinc-950/40 border-white/5 hover:border-white/10 hover:bg-zinc-950/60"
                        : "bg-zinc-50/60 border-black/5 hover:border-black/10 hover:bg-zinc-50/80"
                    )}
                  >
                    <span className={cn(
                      "text-base font-black uppercase tracking-tight truncate group-hover:text-purple-500 transition-colors",
                      theme === "dark" ? "text-white" : "text-zinc-900"
                    )}>
                      {assignedShoe.model}
                    </span>
                  </a>
                ) : (
                  <div
                    className={cn(
                      "p-[1.5rem] rounded-[1.5rem] border relative overflow-hidden flex flex-col justify-center shadow-sm",
                      theme === "dark"
                        ? "bg-zinc-950/10 border-white/5"
                        : "bg-zinc-50/20 border-black/5"
                    )}
                  >
                    <span className="text-sm font-black uppercase tracking-tight text-zinc-400 dark:text-zinc-600">
                      {assignedShoe.model}
                    </span>
                  </div>
                )}
              </div>

              {/* Membership Registration */}
              <div className="flex flex-col gap-4">
                <SectionTitle>JOINED</SectionTitle>
                <BioRow
                  theme={theme}
                  icon={<Calendar size={18} />}
                  label=""
                  value={memberSince}
                />
              </div>
            </InspectorTabContainer>
          )}
        </div>

        {/* Interactive Modal */}
        {selectedItem && (
          <div
            className={cn(
              "fixed inset-0 z-[130] flex items-center justify-center p-4 backdrop-blur-xl asr-backdrop-in",
              theme === "dark" ? "bg-black/90" : "bg-white/80"
            )}
          >
            <div
              className="absolute inset-0"
              onClick={() => setSelectedItem(null)}
            />
            <div className="relative z-10 flex flex-col items-center w-full max-w-sm asr-dialog-in">
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                aria-label="Close preview"
                className={cn(
                  "absolute -top-12 right-0 p-2 rounded-full transition-all active:scale-95 outline-none focus-visible:ring-2",
                  theme === "dark"
                    ? "bg-white/10 hover:bg-white/20 text-white focus-visible:ring-white"
                    : "bg-black/10 hover:bg-black/20 text-black focus-visible:ring-black"
                )}
              >
                <X size={24} />
              </button>

              {selectedItem.type === "card" && (
                <InteractiveCard card={selectedItem.item} player={meta} theme={theme} />
              )}
              {selectedItem.type === "trophy" && (
                <InteractiveTrophy trophy={selectedItem.item} player={meta} theme={theme} />
              )}
              {selectedItem.type === "token" && (
                <InteractiveToken token={selectedItem.item} player={meta} theme={theme} />
              )}
            </div>
          </div>
        )}
      </div>
    );
  },
);
