import React, { useEffect, useMemo, useState } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { Globe } from "lucide-react";
import { InstagramIcon, YoutubeIcon } from "../common/SocialIcons";
import {
  ACTIVE_SEASON_YEAR,
  TEAM_SQUAD_SCORING_LIMIT,
  cn,
  formatLocation,
  getCombinedFlags,
  normalizeDivisionParam,
  normalizeName,
  normalizeSocialUrl,
  scrollToTopSmooth,
  slugify,
} from "../../lib/asr-utils";
import { useOnlineStatus } from "../../hooks/useOnlineStatus";
import { BioRow } from "./BioComponents";
import { FallbackAvatar } from "../common/FallbackAvatar";
import {
  ProfileHeader,
  CompactKpiStrip,
  CompactPromoFooter,
  InspectorSegmentedControl,
  SeasonSegmentedControl,
  InspectorSpecGrid,
  InspectorSortMenu,
  InspectorTabContainer,
  SectionTitle,
} from "./InspectorComponents";
import { ASRRankList } from "../list/ASRRankList";
import { ASREmptyState } from "../common/ASREmptyState";
import { ListSkeleton } from "../common/Skeletons";
import { ModalScrollContext } from "../common/ASRBaseModal";
import { TokenChip } from "./VaultComponents";
import { TeamProfile, ASRDataContext } from "../../types";
import { useTeamDetailsData } from "../../hooks/useInspectorFormatting";

type TeamTab = "players" | "setters" | "info";
type TeamDivision = "all-time" | "2026";
type TeamPlayerSort = "points" | "sends" | "rating";
type TeamSetterSort = "impact" | "sets";

interface TeamDetailsProps {
  team: TeamProfile & Record<string, unknown>;
  dataContext: ASRDataContext;
  onEntityClick: (type: string, data: Record<string, unknown>) => void;
  theme: "light" | "dark";
  initialMode?: "all-time" | "2026";
}

const TEAM_VALID_TABS = ["players", "athletes", "setters", "vault", "bio", "info"];
const TEAM_VALID_MODES: TeamDivision[] = ["all-time", "2026"];

function normalizeTeamTab(rawTab: string | null): TeamTab {
  if (!rawTab || !TEAM_VALID_TABS.includes(rawTab)) return "players";
  if (rawTab === "athletes" || rawTab === "players") return "players";
  if (rawTab === "setters") return "setters";
  return "info";
}

export const TeamDetails = React.memo(
  ({
    team,
    dataContext,
    onEntityClick,
    theme,
    initialMode,
  }: TeamDetailsProps) => {
    const isDark = theme === "dark";
    const isOnline = useOnlineStatus();
    const [searchParams, setSearchParams] = useSearchParams();
    const location = useLocation();

    const resolvedUrlTab = normalizeTeamTab(searchParams.get("tab"));

    const [uiTab, setUiTab] = useState<TeamTab>(resolvedUrlTab);
    const [contentTab, setContentTab] = useState<TeamTab>(resolvedUrlTab);

    const activeSeasonYear =
      dataContext.activeSeasonYear || ACTIVE_SEASON_YEAR;
    const activeSeasonLabel = String(activeSeasonYear);
    const urlMode = searchParams.get("mode");
    const eventTypeMode = searchParams.get("eventType");
    const resolvedUrlMode: TeamDivision = urlMode
      ? normalizeDivisionParam(urlMode, activeSeasonYear)
      : eventTypeMode
        ? normalizeDivisionParam(eventTypeMode, activeSeasonYear)
        : initialMode && TEAM_VALID_MODES.includes(initialMode)
          ? initialMode
          : "all-time";

    const [uiMode, setUiMode] = useState<TeamDivision>(resolvedUrlMode);
    const [contentMode, setContentMode] =
      useState<TeamDivision>(resolvedUrlMode);

    useEffect(() => {
      setUiTab(resolvedUrlTab);
      setContentTab(resolvedUrlTab);
    }, [resolvedUrlTab]);

    useEffect(() => {
      setUiMode(resolvedUrlMode);
      setContentMode(resolvedUrlMode);
    }, [resolvedUrlMode]);

    const urlSort = searchParams.get("sort");
    const urlDir = searchParams.get("dir");
    const playerSort: TeamPlayerSort =
      urlSort === "sends" || urlSort === "rating" ? urlSort : "points";
    const setterSort: TeamSetterSort = urlSort === "sets" ? "sets" : "impact";
    const sortDir: "asc" | "desc" = urlDir === "asc" ? "asc" : "desc";

    const updateSort = (nextSort: string, nextDir: "asc" | "desc") => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set("sort", nextSort);
          next.set("dir", nextDir);
          return next;
        },
        { replace: true, state: location.state, preventScrollReset: true },
      );
    };

    const {
      tMeta,
      resolvedCategory,
      players,
      allTimePlayers,
      allTimeTotalRosterPts,
      setters,
      playerStats,
      setterStats,
      vaultItems,
    } = useTeamDetailsData(
      team,
      contentMode,
      dataContext,
      contentTab === "info",
    );

    const isWaitingHydration =
      isOnline &&
      Boolean(dataContext.isDirectoryOnly && dataContext.isLoading) &&
      players.length === 0 &&
      setters.length === 0;

    // Hide zero-state SETTERS (0) tab and recover gracefully if active
    useEffect(() => {
      if (
        !isWaitingHydration &&
        setters.length === 0 &&
        (uiTab === "setters" || contentTab === "setters")
      ) {
        setUiTab("players");
        setContentTab("players");
      }
    }, [isWaitingHydration, setters.length, uiTab, contentTab]);

    // Canonical ranks & Top-5 Active Squad scoring cutoff computed on default descending points before applying user sort/direction
    const sortedPlayerRows = useMemo(() => {
      const byPoints = [...players].sort(
        (a, b) =>
          Number(b.contribution || 0) - Number(a.contribution || 0) ||
          Number(b.rating || 0) - Number(a.rating || 0) ||
          Number(b.sends || 0) - Number(a.sends || 0) ||
          String(a.name || "").localeCompare(String(b.name || "")),
      );
      const canonicalRanks = new Map<string, number>();
      let cRank = 1;
      byPoints.forEach((p, i) => {
        const val = Math.round((p.contribution || 0) * 100);
        const prevVal =
          i > 0 ? Math.round((byPoints[i - 1].contribution || 0) * 100) : val;
        if (i > 0 && val !== prevVal) cRank = i + 1;
        canonicalRanks.set(p.pKey || normalizeName(p.name), cRank);
      });

      const hasOverflowSquad = byPoints.length > TEAM_SQUAD_SCORING_LIMIT;
      const topSquadSlice = hasOverflowSquad
        ? byPoints.slice(0, TEAM_SQUAD_SCORING_LIMIT)
        : [];
      const topSquadKeys = new Set(
        topSquadSlice.map((p) => p.pKey || normalizeName(p.name)),
      );
      const topSquadPts = topSquadSlice.reduce(
        (sum, p) => sum + Number(p.contribution || 0),
        0,
      );

      const list = [...byPoints];
      list.sort((a, b) => {
        const getVal = (p: (typeof players)[number]) =>
          playerSort === "sends"
            ? Number(p.sends || 0)
            : playerSort === "rating"
              ? Number(p.rating || 0)
              : Number(p.contribution || 0);
        const diff = getVal(a) - getVal(b);
        if (Math.abs(diff) > 1e-6) return sortDir === "desc" ? -diff : diff;
        const ptsDiff =
          Number(b.contribution || 0) - Number(a.contribution || 0);
        if (Math.abs(ptsDiff) > 1e-6) return ptsDiff;
        return String(a.name || "").localeCompare(String(b.name || ""));
      });

      const rows: Array<Record<string, unknown>> = list.map((p) => {
        const key = p.pKey || normalizeName(p.name);
        const metricVal =
          playerSort === "sends"
            ? Number(p.sends || 0)
            : playerSort === "rating"
              ? Number(p.rating || 0)
              : Number(p.contribution || 0);
        const inTopSquad = hasOverflowSquad && topSquadKeys.has(key);
        return {
          pKey: key,
          name: p.name,
          rank: canonicalRanks.get(key) || 1,
          value: metricVal,
          accentRail: inTopSquad,
          accentRailTitle: inTopSquad
            ? `Counts toward Top ${TEAM_SQUAD_SCORING_LIMIT} squad points`
            : undefined,
          mutePrimaryStat: hasOverflowSquad && !inTopSquad,
        };
      });

      if (
        hasOverflowSquad &&
        playerSort === "points" &&
        sortDir === "desc" &&
        rows.length > TEAM_SQUAD_SCORING_LIMIT
      ) {
        const remainingCount = list.length - TEAM_SQUAD_SCORING_LIMIT;
        rows.splice(TEAM_SQUAD_SCORING_LIMIT, 0, {
          id: "top-5-squad-divider",
          isDivider: true,
          label: `TOP ${TEAM_SQUAD_SCORING_LIMIT} SQUAD`,
          dividerValue: `${topSquadPts.toFixed(2)} PTS`,
          dividerMeta: `${remainingCount} MORE`,
          dividerAriaLabel: `Top ${TEAM_SQUAD_SCORING_LIMIT} squad cutoff: ${topSquadPts.toFixed(2)} points, ${remainingCount} more on roster`,
        });
      }

      return rows;
    }, [players, playerSort, sortDir]);

    const sortedSetterTuples = useMemo(() => {
      const canonicalRanks = new Map<string, number>();
      let cRank = 1;
      setters.forEach((s, i) => {
        const val = Number(s.impact || 0);
        const prevVal = i > 0 ? Number(setters[i - 1].impact || 0) : val;
        if (i > 0 && val !== prevVal) cRank = i + 1;
        canonicalRanks.set(s.pKey || normalizeName(s.name), cRank);
      });

      const list = [...setters];
      list.sort((a, b) => {
        const getVal = (s: (typeof setters)[number]) =>
          setterSort === "sets" ? Number(s.sets || 0) : Number(s.impact || 0);
        const diff = getVal(a) - getVal(b);
        if (diff !== 0) return sortDir === "desc" ? -diff : diff;
        return String(a.name || "").localeCompare(String(b.name || ""));
      });

      return list.map((s) => {
        const key = s.pKey || normalizeName(s.name);
        const metricVal =
          setterSort === "sets" ? Number(s.sets || 0) : Number(s.impact || 0);
        return [key, metricVal, undefined, canonicalRanks.get(key) || 1] as [
          string,
          number,
          undefined,
          number,
        ];
      });
    }, [setters, setterSort, sortDir]);

    const scrollRef = React.useContext(ModalScrollContext);
    const scrollToTop = () => {
      if (scrollRef?.current && scrollRef.current.scrollTop > 150) {
        scrollToTopSmooth(scrollRef.current);
      }
    };

    const handleTabChange = (nextTab: TeamTab) => {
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

    const handleModeChange = (nextMode: TeamDivision) => {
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

    const entityName = tMeta?.name || team.name;
    const entitySlug = slugify(entityName);
    const isGym = resolvedCategory !== "teams";
    const websiteHref = normalizeSocialUrl(
      "website",
      String(tMeta?.website || team?.website || ""),
    );
    const igRaw = String(tMeta?.instagram || team?.instagram || "").trim();
    const igHref = normalizeSocialUrl("instagram", igRaw);
    const ytRaw = String(tMeta?.youtube || team?.youtube || "").trim();
    const ytHref = normalizeSocialUrl("youtube", ytRaw);

    const tabOptions = useMemo(() => {
      const opts: Array<{ value: TeamTab; label: string }> = [
        { value: "players", label: `PLAYERS (${players.length})` },
      ];
      if (setters.length > 0) {
        opts.push({ value: "setters", label: `SETTERS (${setters.length})` });
      }
      opts.push({ value: "info", label: "INFO" });
      return opts;
    }, [players.length, setters.length]);

    return (
      <div
        className={cn(
          "flex flex-col relative pb-16 transition-colors",
          isDark ? "bg-[#030303] text-zinc-100" : "bg-white text-zinc-900",
        )}
      >
        <ProfileHeader
          theme={theme}
          avatar={<FallbackAvatar name={entityName} sizeCls="text-xl" />}
          title={(() => {
            const flags = getCombinedFlags(tMeta || team);
            return (
              <span className="flex items-center gap-2">
                {flags && <span className="shrink-0 leading-none">{flags}</span>}
                <span className="truncate">{entityName}</span>
              </span>
            );
          })()}
          subtitle={
            <div className="flex items-center gap-1.5 opacity-60 font-black text-[11px] uppercase tracking-widest mt-0.5 w-full min-w-0">
              <Globe size={12} className="shrink-0" />
              <span className="truncate">
                {formatLocation(tMeta || team) || "UNKNOWN LOC"}
              </span>
            </div>
          }
          extra={
            uiTab === "setters" ? (
              <CompactKpiStrip
                theme={theme}
                statContext="team"
                items={[
                  {
                    label: "IMPACT",
                    value: Math.round(Number(setterStats.impact || 0)),
                    accentClass:
                      theme === "dark" ? "text-blue-400" : "text-blue-700",
                  },
                  {
                    label: "SETS",
                    value: Number(setterStats.sets || 0),
                  },
                  {
                    label: "SETTERS",
                    value: setters.length,
                  },
                ]}
              />
            ) : (
              <CompactKpiStrip
                theme={theme}
                statContext="team"
                items={[
                  {
                    label: "POINTS",
                    value: Number(playerStats.points || 0).toFixed(2),
                  },
                  {
                    label: "SENDS",
                    value: Number(playerStats.sends || 0),
                  },
                  {
                    label: "PLAYERS",
                    value: players.length,
                  },
                ]}
              />
            )
          }
        />

        {/* Single sticky tab bar */}
        <div
          className={cn(
            "sticky -top-px z-40 px-4 py-2 border-b transition-colors",
            isDark
              ? "bg-[#030303] border-white/[0.08]"
              : "bg-white border-black/[0.08]",
          )}
        >
          <InspectorSegmentedControl
            roleVariant="tablist"
            ariaLabel="Organization sections"
            theme={theme}
            fullWidth
            value={uiTab === "setters" && setters.length === 0 ? "players" : uiTab}
            onChange={(t) => handleTabChange(t as TeamTab)}
            options={tabOptions}
          />
        </div>

        <div className="flex flex-col flex-1">
          {contentTab === "players" && (
            <InspectorTabContainer tight>
              <div className="flex items-center justify-between gap-2">
                <SeasonSegmentedControl
                  ariaLabel="Season"
                  theme={theme}
                  tone="subtle"
                  size="sm"
                  seasonLabel={activeSeasonLabel}
                  value={uiMode}
                  onChange={handleModeChange}
                />
                <InspectorSortMenu
                  theme={theme}
                  size="sm"
                  ariaLabel="Sort players"
                  value={playerSort}
                  direction={sortDir}
                  onSelect={(next) => updateSort(next, "desc")}
                  onToggleDirection={() =>
                    updateSort(playerSort, sortDir === "desc" ? "asc" : "desc")
                  }
                  options={[
                    {
                      value: "points",
                      label: "POINTS",
                      desc: "Total points contributed",
                    },
                    {
                      value: "sends",
                      label: "SENDS",
                      desc: "Verified sends logged",
                    },
                    {
                      value: "rating",
                      label: "RATING",
                      desc: "Top-10 average level",
                    },
                  ]}
                />
              </div>

              {isWaitingHydration ? (
                <ListSkeleton count={4} />
              ) : sortedPlayerRows.length > 0 ? (
                <ASRRankList
                  athletes={sortedPlayerRows}
                  valueLabel={
                    playerSort === "sends"
                      ? "SENDS"
                      : playerSort === "rating"
                        ? "RTG"
                        : "PTS"
                  }
                  dataContext={dataContext}
                  onEntityClick={onEntityClick}
                  entityType="player"
                  hideSubtitle={true}
                />
              ) : (
                <ASREmptyState
                  theme={theme}
                  title="NO VERIFIED PLAYERS"
                  message="No players from this roster have logged sends in this division."
                  actionLabel={
                    contentMode !== "all-time" ? "VIEW ALL-TIME" : undefined
                  }
                  onAction={
                    contentMode !== "all-time"
                      ? () => handleModeChange("all-time")
                      : undefined
                  }
                />
              )}
            </InspectorTabContainer>
          )}

          {contentTab === "setters" && setters.length > 0 && (
            <InspectorTabContainer tight>
              <div className="flex items-center justify-between gap-2">
                <SectionTitle noPadding>VERIFIED SETTERS</SectionTitle>
                <InspectorSortMenu
                  theme={theme}
                  size="sm"
                  ariaLabel="Sort setters"
                  value={setterSort}
                  direction={sortDir}
                  onSelect={(next) => updateSort(next, "desc")}
                  onToggleDirection={() =>
                    updateSort(setterSort, sortDir === "desc" ? "asc" : "desc")
                  }
                  options={[
                    {
                      value: "impact",
                      label: "IMPACT",
                      desc: "Community sends on sets",
                    },
                    {
                      value: "sets",
                      label: "SETS",
                      desc: "Total challenges set",
                    },
                  ]}
                />
              </div>

              {isWaitingHydration ? (
                <ListSkeleton count={4} />
              ) : sortedSetterTuples.length > 0 ? (
                <ASRRankList
                  athletes={sortedSetterTuples}
                  valueLabel={setterSort === "sets" ? "SETS" : "IMPACT"}
                  dataContext={dataContext}
                  onEntityClick={onEntityClick}
                  entityType="setter"
                  hideSubtitle={true}
                />
              ) : (
                <ASREmptyState
                  theme={theme}
                  title="NO VERIFIED SETTERS"
                  message="No setters are affiliated with this roster yet."
                />
              )}
            </InspectorTabContainer>
          )}

          {contentTab === "info" && (
            <InspectorTabContainer tight>
              <div className="flex flex-col gap-2">
                <SectionTitle>
                  {isGym ? "ALL-TIME GYM ROSTER" : "ALL-TIME TEAM ROSTER"}
                </SectionTitle>
                <InspectorSpecGrid
                  theme={theme}
                  statContext="team"
                  items={[
                    {
                      label: "Players",
                      value: String(allTimePlayers.length),
                    },
                    ...(allTimePlayers.length > TEAM_SQUAD_SCORING_LIMIT
                      ? [
                          {
                            label: "Full Roster Pts",
                            value: Number(allTimeTotalRosterPts || 0).toFixed(2),
                            hint: `Combined points across all ${allTimePlayers.length} all-time roster players (official Team Points score Top ${TEAM_SQUAD_SCORING_LIMIT}).`,
                          },
                        ]
                      : []),
                    {
                      label: "Setters",
                      value: String(setters.length),
                    },
                    {
                      label: "Setter Impact",
                      value: String(Math.round(Number(setterStats.impact || 0))),
                    },
                    {
                      label: "Total Sets",
                      value: String(Number(setterStats.sets || 0)),
                    },
                  ]}
                />
              </div>

              {(websiteHref || igHref || ytHref) && (
                <div className="flex flex-col gap-2">
                  <SectionTitle>LINKS</SectionTitle>
                  <div className="grid grid-cols-1 gap-2.5">
                    {websiteHref && (
                      <BioRow
                        theme={theme}
                        icon={<Globe size={16} />}
                        label="WEBSITE"
                        value={String(tMeta?.website || team?.website).replace(
                          /^https?:\/\//,
                          "",
                        )}
                        href={websiteHref}
                      />
                    )}
                    {igHref && (
                      <BioRow
                        theme={theme}
                        icon={<InstagramIcon size={16} />}
                        label="INSTAGRAM"
                        value={`@${igRaw.replace(/^@/, "")}`}
                        href={igHref}
                      />
                    )}
                    {ytHref && (
                      <BioRow
                        theme={theme}
                        icon={<YoutubeIcon size={16} />}
                        label="YOUTUBE"
                        value={ytRaw}
                        href={ytHref}
                      />
                    )}
                  </div>
                </div>
              )}

              {vaultItems.tokens.length > 0 && (
                <div className="flex flex-col gap-2.5">
                  <SectionTitle>BONUSES</SectionTitle>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-center">
                    {vaultItems.tokens.map((token) => (
                      <TokenChip key={token.id} token={token} theme={theme} />
                    ))}
                  </div>
                </div>
              )}
            </InspectorTabContainer>
          )}

          <div className="px-4 pt-2 pb-4">
            <CompactPromoFooter
              scope="page"
              entityKey={`${resolvedCategory}:${entityName}`}
              entityKind={isGym ? "gym" : "team"}
              entityName={entityName}
              entitySlug={entitySlug}
              entityLocation={formatLocation(tMeta || team)}
              theme={theme}
            />
          </div>
        </div>
      </div>
    );
  },
);
