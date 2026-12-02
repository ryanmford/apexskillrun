import React, { useEffect, useMemo, useState } from "react";
import { useSearchParams, useLocation, useNavigate } from "react-router-dom";
import {
  Calendar,
  Instagram,
  ShieldAlert,
  Building2,
  Users,
  X,
  MapPin,
  ArrowUpRight,
  Pin,
  Scale,
  Footprints,
} from "lucide-react";
import {
  cn,
  CONFIG,
  buildApwEntityPath,
  buildSisterAppUrl,
  formatLocation,
  getCombinedFlags,
  getSetterLevel,
  formatYYYYMMDD,
  normalizeName,
  normalizeSocialUrl,
  parseCalendarDate,
  slugify,
  fixCountryEntity,
  scrollToTopSmooth,
} from "../../lib/asr-utils";
import { useDataStore } from "../../store/useDataStore";
import { useAppStore } from "../../store/useAppStore";
import { fetchPlayerDetail } from "../../hooks/useASRData";
import { useOnlineStatus } from "../../hooks/useOnlineStatus";
import { ASRLocationsCard } from "./ASRLocationsCard";
import { BioRow } from "./BioComponents";
import { FallbackAvatar } from "../common/FallbackAvatar";
import {
  ProfileHeader,
  CompactKpiStrip,
  CompactPromoFooter,
  InspectorSegmentedControl,
  InspectorSpecGrid,
  InspectorSortMenu,
  SectionTitle,
  InspectorTabContainer,
} from "./InspectorComponents";
import { TokenChip, TrophyStand, FlatCard } from "./VaultComponents";
import {
  InteractiveCard,
  InteractiveTrophy,
  InteractiveToken,
} from "./InteractiveCollectibles";
import { ASRRankList } from "../list/ASRRankList";
import { ASREmptyState } from "../common/ASREmptyState";
import { ListSkeleton } from "../common/Skeletons";
import { ModalScrollContext } from "../common/ASRBaseModal";
import { ASRWeeklyActivityChart } from "./ASRWeeklyActivityChart";
import { ASRCompareDrawer } from "./ASRCompareDrawer";
import { ASRRatingSimulator } from "./ASRRatingSimulator";
import { PlayerProfile, ASRDataContext } from "../../types";
import { usePlayerDetailsData } from "../../hooks/useInspectorFormatting";

type PlayerTab = "sends" | "sets" | "bio" | "vault";
type PlayerDivision = "all-time" | "2026";
type PlayerSortKey = "points" | "date";

interface PlayerDetailsProps {
  player: PlayerProfile & Record<string, unknown>;
  dataContext: ASRDataContext;
  onEntityClick: (type: string, data: Record<string, unknown>) => void;
  theme: "light" | "dark";
  initialTab?: string;
}

const PLAYER_VALID_TABS: PlayerTab[] = ["sends", "sets", "vault", "bio"];
const PLAYER_VALID_MODES: PlayerDivision[] = ["all-time", "2026"];

type SelectedVaultItem =
  | { type: "card"; item: React.ComponentProps<typeof InteractiveCard>["card"] }
  | { type: "trophy"; item: React.ComponentProps<typeof InteractiveTrophy>["trophy"] }
  | { type: "token"; item: React.ComponentProps<typeof InteractiveToken>["token"] };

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

    const pinnedPlayerKey = useAppStore((s) => s.pinnedPlayerKey);
    const setPinnedPlayerKey = useAppStore((s) => s.setPinnedPlayerKey);
    const snapshotKind = useDataStore((s) => s.snapshotKind);
    const hydratedPlayers = useDataStore((s) => s.hydratedPlayers);
    const detailLoading = useDataStore((s) => s.detailLoading);

    const playerNormKey = normalizeName(
      String(player?.pKey || player?.name || ""),
    );
    const isHydratingPlayer = Boolean(detailLoading[`player:${playerNormKey}`]);
    const isAwaitingDirectoryDetail =
      isOnline &&
      (isHydratingPlayer ||
        (Boolean(dataContext.isDirectoryOnly || snapshotKind === "directory") &&
          !hydratedPlayers[playerNormKey]));

    useEffect(() => {
      if (
        playerNormKey &&
        snapshotKind === "directory" &&
        !hydratedPlayers[playerNormKey]
      ) {
        fetchPlayerDetail(player.pKey || player.name);
      }
    }, [
      playerNormKey,
      player.pKey,
      player.name,
      snapshotKind,
      hydratedPlayers,
    ]);

    const [locationFilter, setLocationFilter] = useState<{
      country: string | null;
      city: string | null;
    }>({ country: null, city: null });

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

    const urlMode = searchParams.get("mode");
    const eventTypeMode = searchParams.get("eventType");
    const resolvedUrlMode: PlayerDivision =
      urlMode && PLAYER_VALID_MODES.includes(urlMode as PlayerDivision)
        ? (urlMode as PlayerDivision)
        : eventTypeMode &&
            PLAYER_VALID_MODES.includes(eventTypeMode as PlayerDivision)
          ? (eventTypeMode as PlayerDivision)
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
    }, [playerNormKey, contentMode]);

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

    const [selectedItem, setSelectedItem] =
      useState<SelectedVaultItem | null>(null);

    const scrollRef = React.useContext(ModalScrollContext);
    const scrollToTop = () => {
      if (scrollRef?.current && scrollRef.current.scrollTop > 150) {
        scrollToTopSmooth(scrollRef.current);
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

    const displayName = meta?.name || player.name;
    const pSlug = slugify(displayName);
    const canonicalPinKey = player.pKey || playerNormKey;
    const isPinned =
      Boolean(pinnedPlayerKey) &&
      (pinnedPlayerKey === canonicalPinKey ||
        normalizeName(pinnedPlayerKey || "") === playerNormKey);

    const handleTogglePin = () => {
      if (isPinned) {
        setPinnedPlayerKey(null);
      } else {
        setPinnedPlayerKey(canonicalPinKey);
      }
    };

    const assignedShoe = useMemo(() => {
      const rawShoe = vitals.shoe;
      const hasShoe = Boolean(rawShoe && rawShoe !== "-");
      return {
        model: hasShoe ? rawShoe : "SHOES UNKNOWN",
        hasDetails: hasShoe,
      };
    }, [vitals.shoe]);

    const affiliateLink = useMemo(() => {
      const modelLower = (assignedShoe.model || "").toLowerCase();
      if (
        modelLower.includes("strike movement") ||
        modelLower.includes("strike mvmnt")
      ) {
        return "https://strike-mvmnt.com/";
      }
      return `https://www.amazon.com/s?k=${encodeURIComponent(assignedShoe.model)}&tag=apexskillrun-20`;
    }, [assignedShoe.model]);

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
          const itemCountry = fixCountryEntity(
            String(item?.country || metaItem?.country || ""),
            String(item?.flag || metaItem?.flag || ""),
          ).name.toUpperCase();
          if (itemCountry !== locationFilter.country) return false;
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
        const aDate = a.date ? parseCalendarDate(String(a.date))?.getTime() || 0 : 0;
        const bDate = b.date ? parseCalendarDate(String(b.date))?.getTime() || 0 : 0;
        const aPts = Number(a.pts ?? a.points ?? 0);
        const bPts = Number(b.pts ?? b.points ?? 0);

        if (sortCategory === "date") {
          const primary = aDate - bDate;
          if (primary !== 0)
            return sortDirection === "desc" ? -primary : primary;
          return bPts - aPts;
        }
        const primary = aPts - bPts;
        if (primary !== 0)
          return sortDirection === "desc" ? -primary : primary;
        return bDate - aDate;
      });
      return sorted;
    }, [rankListRuns, matchesLocationFilter, sortCategory, sortDirection]);

    const sortedRankListSets = useMemo(() => {
      const filtered = rankListSets.filter((item) =>
        matchesLocationFilter(item as Record<string, unknown>),
      );
      const sorted = [...filtered];
      sorted.sort((a: Record<string, unknown>, b: Record<string, unknown>) => {
        const rawDateA = a.date || a.dateSet;
        const rawDateB = b.date || b.dateSet;
        const aDate = rawDateA
          ? parseCalendarDate(String(rawDateA))?.getTime() || 0
          : 0;
        const bDate = rawDateB
          ? parseCalendarDate(String(rawDateB))?.getTime() || 0
          : 0;
        const aPts = Number(a.pts ?? a.points ?? 0);
        const bPts = Number(b.pts ?? b.points ?? 0);

        if (sortCategory === "date") {
          const primary = aDate - bDate;
          if (primary !== 0)
            return sortDirection === "desc" ? -primary : primary;
          if (bPts !== aPts) return bPts - aPts;
          return String(a.name || "").localeCompare(String(b.name || ""));
        }
        const primary = aPts - bPts;
        if (primary !== 0)
          return sortDirection === "desc" ? -primary : primary;
        if (bDate !== aDate) return bDate - aDate;
        return String(a.name || "").localeCompare(String(b.name || ""));
      });
      return sorted;
    }, [rankListSets, matchesLocationFilter, sortCategory, sortDirection]);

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

    const apwUrl = pSlug
      ? buildSisterAppUrl(CONFIG.LINKS.APW, {
          path: buildApwEntityPath(
            uiTab === "sets" ? "setter" : "player",
            pSlug,
          ),
          theme,
        })
      : null;

    const speedUrl = pSlug
      ? buildSisterAppUrl(CONFIG.LINKS.SPEED_RUN, {
          path: `players/${pSlug}`,
          theme,
        })
      : null;

    const igUrl = meta.igHandle
      ? normalizeSocialUrl("instagram", String(meta.igHandle))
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
          avatar={<FallbackAvatar name={displayName} sizeCls="text-xl" />}
          title={
            <span className="flex items-center gap-2">
              <span className="shrink-0 leading-none">
                {getCombinedFlags(meta || player)}
              </span>
              <span className="truncate">{displayName}</span>
            </span>
          }
          subtitle={
            <div className="flex items-center gap-1.5 opacity-60 font-black text-[11px] uppercase tracking-widest mt-0.5 w-full min-w-0">
              <MapPin size={12} className="shrink-0" />
              <span className="truncate">{formatLocation(meta || player)}</span>
            </div>
          }
          extra={
            <div className="flex flex-col gap-3">
              {/* Clean 2-button Pin + Compare row */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleTogglePin}
                  aria-pressed={isPinned}
                  className={cn(
                    "min-h-[44px] px-3 rounded-xl border flex items-center justify-center gap-1.5 text-[11px] font-display font-black uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                    isPinned
                      ? "bg-purple-600 border-purple-500 text-white"
                      : isDark
                        ? "bg-zinc-900 border-white/10 text-zinc-200 hover:bg-zinc-800"
                        : "bg-zinc-100 border-black/10 text-zinc-800 hover:bg-zinc-200/80",
                  )}
                >
                  <Pin size={13} strokeWidth={2.5} />
                  <span>{isPinned ? "PINNED" : "PIN"}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setCompareOpponent(compareParam ? null : "open")
                  }
                  aria-pressed={Boolean(compareParam)}
                  className={cn(
                    "min-h-[44px] px-3 rounded-xl border flex items-center justify-center gap-1.5 text-[11px] font-display font-black uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                    compareParam
                      ? "bg-purple-600 border-purple-500 text-white"
                      : isDark
                        ? "bg-zinc-900 border-white/10 text-zinc-200 hover:bg-zinc-800"
                        : "bg-zinc-100 border-black/10 text-zinc-800 hover:bg-zinc-200/80",
                  )}
                >
                  <Scale size={13} strokeWidth={2.5} />
                  <span>{compareParam ? "CLOSE H2H" : "COMPARE"}</span>
                </button>
              </div>

              {!compareParam && uiTab === "sends" && (
                <>
                  <InspectorSegmentedControl
                    ariaLabel="Player division"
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
                        label: "RANK",
                        value:
                          stats.rank === "UR" ? "UR" : `#${stats.rank}`,
                        hint: "Requires 3+ unique challenges sent in this division to qualify.",
                      },
                      {
                        label: "RATING",
                        value: stats.rating.toFixed(2),
                        hint: "Mean level of the player's Top 10 highest-rated unique challenges.",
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
                </>
              )}

              {!compareParam && uiTab === "sets" && (
                <CompactKpiStrip
                  theme={theme}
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
                      hint: "Setter certification tier (L1: 10+ impact & 3+ sets).",
                    },
                    {
                      label: "IMPACT",
                      value: setterInfo?.impact || 0,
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
              )}
            </div>
          }
        />

        {/* Full-body Head-to-Head takeover when compare param is active */}
        {compareParam ? (
          <ASRCompareDrawer
            basePlayer={player}
            opponentSlug={compareParam}
            onSelectOpponent={setCompareOpponent}
            onEntityClick={onEntityClick}
            dataContext={dataContext}
            theme={theme}
          />
        ) : (
          <>
            {/* Single sticky tab bar */}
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
                ariaLabel="Player sections"
                theme={theme}
                fullWidth
                value={uiTab === "vault" ? "bio" : uiTab}
                onChange={(t) => handleTabChange(t as PlayerTab)}
                options={[
                  { value: "sends", label: "SENDS" },
                  { value: "sets", label: `SETS (${skillsSet.length})` },
                  { value: "bio", label: "BIO" },
                ]}
              />
            </div>

            <div className="flex flex-col flex-1">
              {contentTab === "sends" && (
                <InspectorTabContainer tight>
                  {contentMode === "all-time" && (
                    <ASRRatingSimulator
                      player={player}
                      playerNormKey={playerNormKey}
                      onEntityClick={onEntityClick}
                      theme={theme}
                    />
                  )}

                  {rankListRuns.length > 0 && (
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
                  )}

                  <div className="flex flex-col gap-3">
                    <div className="flex items-center justify-between gap-2">
                      <SectionTitle noPadding>
                        VERIFIED SENDS ({sortedRankListRuns.length})
                      </SectionTitle>
                      <InspectorSortMenu
                        theme={theme}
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
                    ) : isAwaitingDirectoryDetail &&
                      rankListRuns.length === 0 ? (
                      <ListSkeleton count={4} />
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

              {contentTab === "sets" && (
                <InspectorTabContainer tight>
                  <InspectorSpecGrid
                    theme={theme}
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

                  <ASRWeeklyActivityChart
                    sends={mappedSetsChartData}
                    type="set"
                    themeColor="emerald"
                    hideWhenEmpty={true}
                  />

                  {rankListSets.length > 0 && (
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
                  )}

                  <div className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <SectionTitle noPadding>
                          VERIFIED SETS ({sortedRankListSets.length})
                        </SectionTitle>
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
                              "inline-flex items-center gap-1 px-2.5 min-h-[32px] rounded-lg border text-[10px] font-black uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                              isDark
                                ? "bg-purple-500/12 border-purple-500/30 text-purple-300 hover:bg-purple-500/20"
                                : "bg-purple-50 border-purple-500/30 text-purple-700 hover:bg-purple-100",
                            )}
                          >
                            <MapPin size={10} strokeWidth={2.5} />
                            <span>MAP ({sortedRankListSets.length})</span>
                          </button>
                        )}
                      </div>

                      <InspectorSortMenu
                        theme={theme}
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

              {contentTab === "vault" && (
                <InspectorTabContainer tight className="text-center">
                  <div className="flex flex-col gap-4">
                    <SectionTitle noPadding>TOKENS</SectionTitle>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {vaultItems.tokens.map((token) => (
                        <TokenChip
                          key={token.id}
                          theme={theme}
                          token={token}
                          onClick={() =>
                            Number(token.count) > 0 &&
                            setSelectedItem({ type: "token", item: token })
                          }
                        />
                      ))}
                    </div>
                  </div>

                  {vaultItems.trophies.length > 0 && (
                    <div className="flex flex-col gap-4 items-center">
                      <SectionTitle noPadding>TROPHIES</SectionTitle>
                      <div className="flex flex-wrap justify-center gap-4">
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

                  <div className="flex flex-col gap-4">
                    <SectionTitle noPadding>CARDS</SectionTitle>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                <InspectorTabContainer tight>
                  {/* Weekly activity locked to All-Time sends */}
                  <ASRWeeklyActivityChart
                    sends={allRuns}
                    type="send"
                    themeColor="purple"
                    hideWhenEmpty={true}
                  />

                  {/* Career Details locked to All-Time */}
                  <div className="flex flex-col gap-2">
                    <SectionTitle>CAREER DETAILS</SectionTitle>
                    <InspectorSpecGrid
                      theme={theme}
                      items={[
                        {
                          label: "All-Time Sends",
                          value: String(allRuns.length),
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
                          label: "🪙 Score",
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
                              icon={<ShieldAlert size={16} />}
                              label="STATUS"
                              value="UNAFFILIATED"
                            />
                          )}
                    </div>
                  </div>

                  {/* Footwear */}
                  <div className="flex flex-col gap-2">
                    <SectionTitle>FOOTWEAR</SectionTitle>
                    <BioRow
                      theme={theme}
                      icon={<Footprints size={16} />}
                      label="SHOE"
                      value={assignedShoe.model}
                      href={assignedShoe.hasDetails ? affiliateLink : undefined}
                    />
                  </div>

                  {/* Socials */}
                  {igUrl && meta.igHandle && (
                    <div className="flex flex-col gap-2">
                      <SectionTitle>SOCIALS</SectionTitle>
                      <BioRow
                        theme={theme}
                        icon={<Instagram size={16} />}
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
                            className={cn(
                              "min-h-[44px] px-3.5 rounded-xl border flex items-center justify-between gap-2 text-[11px] font-display font-black uppercase tracking-wider transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                              isDark
                                ? "bg-zinc-950/70 border-white/[0.08] text-zinc-200 hover:border-blue-500/40 hover:text-white"
                                : "bg-zinc-50/80 border-black/[0.08] text-zinc-800 hover:border-blue-500/40 hover:text-zinc-950",
                            )}
                          >
                            <span className="inline-flex items-center gap-2 truncate">
                              <span className="w-2 h-2 rounded-full bg-blue-500 shrink-0" />
                              <span className="truncate">APEX SPEED RUN</span>
                            </span>
                            <ArrowUpRight size={13} className="opacity-60 shrink-0" />
                          </a>
                        )}
                        {apwUrl && (
                          <a
                            href={apwUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={cn(
                              "min-h-[44px] px-3.5 rounded-xl border flex items-center justify-between gap-2 text-[11px] font-display font-black uppercase tracking-wider transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                              isDark
                                ? "bg-zinc-950/70 border-white/[0.08] text-zinc-200 hover:border-emerald-500/40 hover:text-white"
                                : "bg-zinc-50/80 border-black/[0.08] text-zinc-800 hover:border-emerald-500/40 hover:text-zinc-950",
                            )}
                          >
                            <span className="inline-flex items-center gap-2 truncate">
                              <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                              <span className="truncate">APEX PARKOUR WORLD</span>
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

        {/* Interactive Vault Modal */}
        {selectedItem && (
          <div
            className={cn(
              "fixed inset-0 z-[130] flex items-center justify-center p-4 sm:backdrop-blur-md asr-backdrop-in",
              isDark ? "bg-black/90" : "bg-white/85",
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
                  "absolute -top-12 right-0 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full transition-colors cursor-pointer outline-none focus-visible:ring-2",
                  isDark
                    ? "bg-white/10 hover:bg-white/20 text-white focus-visible:ring-white"
                    : "bg-black/10 hover:bg-black/20 text-black focus-visible:ring-black",
                )}
              >
                <X size={22} />
              </button>

              {selectedItem.type === "card" && (
                <InteractiveCard
                  card={selectedItem.item}
                  player={meta}
                  theme={theme}
                />
              )}
              {selectedItem.type === "trophy" && (
                <InteractiveTrophy
                  trophy={selectedItem.item}
                  player={meta}
                  theme={theme}
                />
              )}
              {selectedItem.type === "token" && (
                <InteractiveToken
                  token={selectedItem.item}
                  player={meta}
                  theme={theme}
                />
              )}
            </div>
          </div>
        )}
      </div>
    );
  },
);
