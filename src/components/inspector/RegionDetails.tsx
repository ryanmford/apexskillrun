import React, { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { MapPin } from "lucide-react";
import {
  cn,
  normalizeName,
  fixCountryEntity,
  getCombinedFlags,
  matchesRegionTarget,
  scrollToTopSmooth,
  slugify,
} from "../../lib/asr-utils";
import {
  ProfileHeader,
  CompactKpiStrip,
  CompactPromoFooter,
  InspectorSegmentedControl,
  InspectorSortMenu,
  InspectorTabContainer,
  SectionTitle,
} from "./InspectorComponents";
import { ASRRankList } from "../list/ASRRankList";
import { ModalScrollContext } from "../common/ASRBaseModal";
import { ASREmptyState } from "../common/ASREmptyState";
import { useDataStore } from "../../store/useDataStore";
import { promoteToFullSnapshot } from "../../hooks/useASRData";
import { ASRDataContext, PlayerProfile, SkillData } from "../../types";

type RegionTab = "players" | "challenges";
type RegionDivision = "all-time" | "2026";
type RegionPlayerSort = "pts" | "sends";
type RegionSkillSort = "sends" | "level";

interface RegionDetailsProps {
  region: {
    name?: string;
    flag?: string;
    city?: string;
    country?: string;
    type?: string;
    [key: string]: unknown;
  };
  dataContext: ASRDataContext;
  onEntityClick: (
    type: string,
    data: Record<string, unknown> | string | { name?: string; pKey?: string },
  ) => void;
  theme: "light" | "dark";
}

interface RankedRegionalSkill extends SkillData {
  sends: number;
  pKey: string;
  rank: number;
}

interface RankedRegionalPlayer extends PlayerProfile {
  sends: number;
  pts: number;
  rank: number;
}

const REGION_VALID_TABS: RegionTab[] = ["players", "challenges"];
const REGION_VALID_MODES: RegionDivision[] = ["all-time", "2026"];

export const RegionDetails = React.memo(
  ({ region, dataContext, onEntityClick, theme }: RegionDetailsProps) => {
    const isDark = theme === "dark";
    const { atMet = {} } = dataContext || {};
    const [searchParams, setSearchParams] = useSearchParams();
    const location = useLocation();
    const navigate = useNavigate();

    const playerList_M_AT = useDataStore((s) => s.playerList_M_AT);
    const playerList_F_AT = useDataStore((s) => s.playerList_F_AT);
    const playerList_M_2026 = useDataStore((s) => s.playerList_M_2026);
    const playerList_F_2026 = useDataStore((s) => s.playerList_F_2026);
    const snapshotKind = useDataStore((s) => s.snapshotKind);
    const lbSeason26 = useDataStore((s) => s.lbSeason26);
    const lbAT = useDataStore((s) => s.lbAT);

    const urlTab = searchParams.get("tab");
    const resolvedUrlTab: RegionTab =
      urlTab && REGION_VALID_TABS.includes(urlTab as RegionTab)
        ? (urlTab as RegionTab)
        : "players";

    const urlMode = searchParams.get("mode");
    const eventTypeMode = searchParams.get("eventType");
    const resolvedUrlMode: RegionDivision =
      urlMode && REGION_VALID_MODES.includes(urlMode as RegionDivision)
        ? (urlMode as RegionDivision)
        : eventTypeMode &&
            REGION_VALID_MODES.includes(eventTypeMode as RegionDivision)
          ? (eventTypeMode as RegionDivision)
          : "all-time";

    const [uiTab, setUiTab] = useState<RegionTab>(resolvedUrlTab);
    const [contentTab, setContentTab] = useState<RegionTab>(resolvedUrlTab);
    const [uiMode, setUiMode] = useState<RegionDivision>(resolvedUrlMode);
    const [contentMode, setContentMode] =
      useState<RegionDivision>(resolvedUrlMode);

    // Only sync when URL param actually changes (prevents 1-frame revert flicker)
    useEffect(() => {
      setUiTab(resolvedUrlTab);
      setContentTab(resolvedUrlTab);
    }, [resolvedUrlTab]);

    useEffect(() => {
      setUiMode(resolvedUrlMode);
      setContentMode(resolvedUrlMode);
    }, [resolvedUrlMode]);

    useEffect(() => {
      if (contentMode === "2026" && snapshotKind === "directory") {
        void promoteToFullSnapshot();
      }
    }, [contentMode, snapshotKind]);

    const urlSort = searchParams.get("sort");
    const urlDir = searchParams.get("dir");
    const playerSort: RegionPlayerSort = urlSort === "sends" ? "sends" : "pts";
    const skillSort: RegionSkillSort = urlSort === "level" ? "level" : "sends";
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

    const scrollRef = React.useContext(ModalScrollContext);
    const scrollToTop = () => {
      if (scrollRef?.current && scrollRef.current.scrollTop > 150) {
        scrollToTopSmooth(scrollRef.current);
      }
    };

    const regionNameStr = String(region?.name || "").trim();
    const regionNameUpper = regionNameStr
      .toUpperCase()
      .replace(/[\uD83C][\uDDE6-\uDDFF]|\p{Extended_Pictographic}/gu, "")
      .trim();
    const parts = regionNameUpper
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const potentialCountry = parts[parts.length - 1] || "";
    const computedFlagInfo = fixCountryEntity(
      potentialCountry,
      String(region?.flag || ""),
    );
    const finalFlag =
      computedFlagInfo.flag && computedFlagInfo.flag !== "🏳️"
        ? computedFlagInfo.flag
        : getCombinedFlags(regionNameStr);

    const matchRegion = React.useCallback(
      (obj: Record<string, unknown>): boolean =>
        matchesRegionTarget(
          {
            name: regionNameStr,
            city: region?.city,
            country: region?.country,
            flag: region?.flag,
          },
          obj,
        ),
      [regionNameStr, region?.city, region?.country, region?.flag],
    );

    const divisionRankedPKeys = useMemo(() => {
      const source =
        contentMode === "2026"
          ? [...(playerList_M_2026 || []), ...(playerList_F_2026 || [])]
          : [...(playerList_M_AT || []), ...(playerList_F_AT || [])];
      const pKeys = new Set<string>();
      source.forEach((p) => {
        if (p && p.currentRank !== "UR" && !p.isDivider) {
          pKeys.add(p.pKey || normalizeName(p.name));
        }
      });
      return pKeys;
    }, [
      contentMode,
      playerList_M_AT,
      playerList_F_AT,
      playerList_M_2026,
      playerList_F_2026,
    ]);

    const regionalSkills = useMemo<RankedRegionalSkill[]>(() => {
      const allSkills = dataContext.masterSkillList || [];
      const recordsMMap =
        contentMode === "2026"
          ? dataContext.skillRecords_M_2026
          : dataContext.skillRecords_M_AT;
      const recordsFMap =
        contentMode === "2026"
          ? dataContext.skillRecords_F_2026
          : dataContext.skillRecords_F_AT;

      const filtered = allSkills
        .filter((c) => {
          if (c.isDivider) return false;
          if (contentMode === "2026" && !c.is2026Skill) return false;
          return matchRegion(c as unknown as Record<string, unknown>);
        })
        .map((c) => {
          const upper = String(c.name || "").toUpperCase();
          let divSends: number;
          if (contentMode === "all-time") {
            divSends = Number(c.totalAllTimeRuns || c.totalRuns || 0);
          } else {
            const recCount =
              (recordsMMap?.[upper]?.filter((r) => !r.isInterim).length || 0) +
              (recordsFMap?.[upper]?.filter((r) => !r.isInterim).length || 0);
            if (recCount > 0) {
              divSends = recCount;
            } else if (typeof c.season26Runs === "number") {
              divSends = c.season26Runs;
            } else {
              divSends =
                Object.keys(lbSeason26?.M?.[upper] || {}).length +
                Object.keys(lbSeason26?.F?.[upper] || {}).length;
            }
          }
          return {
            ...c,
            sends: divSends,
            pKey: normalizeName(c.name),
            rank: 1,
          };
        });

      const canonicalOrder = [...filtered].sort((a, b) => b.sends - a.sends);
      const rankByKey = new Map<string, number>();
      let cRank = 1;
      canonicalOrder.forEach((c, i) => {
        if (i > 0 && c.sends !== canonicalOrder[i - 1].sends) cRank = i + 1;
        rankByKey.set(c.pKey, cRank);
      });

      const sorted = [...filtered].sort((a, b) => {
        const aVal = skillSort === "level" ? Number(a.points || 0) : a.sends;
        const bVal = skillSort === "level" ? Number(b.points || 0) : b.sends;
        if (aVal !== bVal) return sortDir === "desc" ? bVal - aVal : aVal - bVal;
        return String(a.name || "").localeCompare(String(b.name || ""));
      });

      return sorted.map((c) => ({
        ...c,
        rank: rankByKey.get(c.pKey) || 1,
      }));
    }, [
      dataContext.masterSkillList,
      dataContext.skillRecords_M_AT,
      dataContext.skillRecords_F_AT,
      dataContext.skillRecords_M_2026,
      dataContext.skillRecords_F_2026,
      lbSeason26,
      contentMode,
      matchRegion,
      skillSort,
      sortDir,
    ]);

    const regionalPlayers = useMemo<RankedRegionalPlayer[]>(() => {
      const regionStats: Record<string, { sends: number; pts: number }> = {};
      const recordsMMap =
        contentMode === "2026"
          ? dataContext.skillRecords_M_2026
          : dataContext.skillRecords_M_AT;
      const recordsFMap =
        contentMode === "2026"
          ? dataContext.skillRecords_F_2026
          : dataContext.skillRecords_F_AT;

      regionalSkills.forEach((c) => {
        const upper = String(c.name || "").toUpperCase();
        const pts = Number(c.points || 0);
        const recM = recordsMMap?.[upper] || [];
        const recF = recordsFMap?.[upper] || [];

        if (recM.length > 0 || recF.length > 0) {
          [...recM, ...recF].forEach((rec) => {
            if (!rec || rec.isInterim) return;
            const pKey = rec.pKey || normalizeName(String(rec.name || ""));
            if (!pKey) return;
            if (!regionStats[pKey]) regionStats[pKey] = { sends: 0, pts: 0 };
            regionStats[pKey].sends += 1;
            regionStats[pKey].pts += pts;
          });
        } else if (contentMode === "all-time") {
          const mAll = c.allTimeAthletesM || c.athletesMAll || [];
          const fAll = c.allTimeAthletesF || c.athletesFAll || [];
          if (mAll.length > 0 || fAll.length > 0) {
            [...mAll, ...fAll].forEach((a) => {
              if (a && a[0]) {
                const pKey = normalizeName(a[0]);
                if (!regionStats[pKey]) regionStats[pKey] = { sends: 0, pts: 0 };
                regionStats[pKey].sends += 1;
                regionStats[pKey].pts += pts;
              }
            });
          } else {
            const lbKeys = [
              ...Object.keys(lbAT?.M?.[upper] || {}),
              ...Object.keys(lbAT?.F?.[upper] || {}),
            ];
            lbKeys.forEach((rawKey) => {
              const pKey = normalizeName(rawKey);
              if (!pKey) return;
              if (!regionStats[pKey]) regionStats[pKey] = { sends: 0, pts: 0 };
              regionStats[pKey].sends += 1;
              regionStats[pKey].pts += pts;
            });
          }
        } else {
          const lbKeys = [
            ...Object.keys(lbSeason26?.M?.[upper] || {}),
            ...Object.keys(lbSeason26?.F?.[upper] || {}),
          ];
          lbKeys.forEach((rawKey) => {
            const pKey = normalizeName(rawKey);
            if (!pKey) return;
            if (!regionStats[pKey]) regionStats[pKey] = { sends: 0, pts: 0 };
            regionStats[pKey].sends += 1;
            regionStats[pKey].pts += pts;
          });
        }
      });

      const divPlayers =
        contentMode === "2026"
          ? dataContext.season26Data || []
          : dataContext.data || [];

      const livePlayersMap = new Map<string, PlayerProfile>();
      divPlayers.forEach((p) => {
        const k = p.pKey || normalizeName(p.name);
        if (k) livePlayersMap.set(k, p);
      });

      const matched = Object.values(atMet)
        .filter((p) => {
          const pKey = p.pKey || normalizeName(p.name);
          if (!divisionRankedPKeys.has(pKey)) return false;
          const isFromRegion = matchRegion(
            p as unknown as Record<string, unknown>,
          );
          const competedHere = Boolean(regionStats[pKey]);
          return isFromRegion || competedHere;
        })
        .map((p) => {
          const pKey = p.pKey || normalizeName(p.name);
          const liveP = livePlayersMap.get(pKey);
          const stats = regionStats[pKey] || { sends: 0, pts: 0 };
          const effectivePts =
            stats.sends > 0 ? stats.pts : Number(liveP?.pts ?? p.pts ?? 0);
          return {
            ...p,
            sends: stats.sends,
            pts: effectivePts,
            rank: 1,
          };
        });

      const canonical = [...matched].sort(
        (a, b) => (b.pts || 0) - (a.pts || 0) || (b.sends || 0) - (a.sends || 0),
      );
      const rankByKey = new Map<string, number>();
      let cRank = 1;
      canonical.forEach((p, i) => {
        if (i > 0) {
          const prev = canonical[i - 1];
          const samePts =
            Math.round((p.pts || 0) * 100) === Math.round((prev.pts || 0) * 100);
          const sameSends = (p.sends || 0) === (prev.sends || 0);
          if (!samePts || !sameSends) cRank = i + 1;
        }
        rankByKey.set(p.pKey || normalizeName(p.name), cRank);
      });

      const sorted = [...matched].sort((a, b) => {
        const aVal = playerSort === "sends" ? a.sends : a.pts;
        const bVal = playerSort === "sends" ? b.sends : b.pts;
        if (Math.abs(aVal - bVal) > 1e-6) {
          return sortDir === "desc" ? bVal - aVal : aVal - bVal;
        }
        return String(a.name || "").localeCompare(String(b.name || ""));
      });

      return sorted.map((p) => ({
        ...p,
        rank: rankByKey.get(p.pKey || normalizeName(p.name)) || 1,
      }));
    }, [
      atMet,
      contentMode,
      dataContext.data,
      dataContext.season26Data,
      dataContext.skillRecords_M_AT,
      dataContext.skillRecords_F_AT,
      dataContext.skillRecords_M_2026,
      dataContext.skillRecords_F_2026,
      lbAT,
      lbSeason26,
      matchRegion,
      regionalSkills,
      divisionRankedPKeys,
      playerSort,
      sortDir,
    ]);

    // Memoize player tuples so ASRRankList pagination does not reset on re-renders
    const regionalPlayerTuples = useMemo(
      () =>
        regionalPlayers.map(
          (p) =>
            [
              p.pKey || normalizeName(p.name),
              playerSort === "sends" ? p.sends : p.pts || 0,
              undefined,
              p.rank,
            ] as [string, number, undefined, number],
        ),
      [regionalPlayers, playerSort],
    );

    const totalRegionalSends = useMemo(
      () => regionalSkills.reduce((sum, c) => sum + (c.sends || 0), 0),
      [regionalSkills],
    );

    const handleViewOnMap = React.useCallback(() => {
      const params = new URLSearchParams();
      const actualCity =
        region.city || (parts.length >= 2 ? parts[0] : undefined);
      const actualCountry = region.country
        ? fixCountryEntity(region.country, String(region.flag || "")).name.toUpperCase()
        : computedFlagInfo.name
          ? computedFlagInfo.name.toUpperCase()
          : potentialCountry || undefined;

      if (actualCity) params.set("city", String(actualCity).toUpperCase());
      if (actualCountry) params.set("country", actualCountry);
      if (contentMode !== "all-time") params.set("eventType", contentMode);
      const qs = params.toString();
      navigate(qs ? `/challenges?${qs}` : "/challenges");
    }, [
      computedFlagInfo.name,
      contentMode,
      navigate,
      parts,
      potentialCountry,
      region.city,
      region.country,
      region.flag,
    ]);

    const handleTabChange = (nextTab: RegionTab) => {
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

    const handleModeChange = (nextMode: RegionDivision) => {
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
              <span className="shrink-0 leading-none">{finalFlag}</span>
              <span className="truncate">{regionNameStr}</span>
            </span>
          }
          subtitle={
            regionalSkills.length > 0 ? (
              <div className="mt-1">
                <button
                  type="button"
                  onClick={handleViewOnMap}
                  className={cn(
                    "inline-flex items-center gap-1.5 px-3 min-h-[44px] rounded-lg border text-[10px] font-black uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                    isDark
                      ? "bg-purple-500/12 border-purple-500/35 text-purple-300 hover:bg-purple-500/20"
                      : "bg-purple-50 border-purple-500/35 text-purple-700 hover:bg-purple-100",
                  )}
                >
                  <MapPin size={11} strokeWidth={2.5} />
                  <span>VIEW ON MAP ({regionalSkills.length})</span>
                </button>
              </div>
            ) : undefined
          }
          extra={
            <div className="flex flex-col gap-3">
              <InspectorSegmentedControl
                ariaLabel="Regional division"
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
                    label: "RANKED",
                    value: regionalPlayers.length,
                    hint: "Qualified players (3+ unique challenges sent) from or active in this region.",
                  },
                  {
                    label: "CHALLENGES",
                    value: regionalSkills.length,
                    hint: "Official challenges located in this region.",
                  },
                  {
                    label: "SENDS",
                    value: totalRegionalSends,
                    hint: "Verified sends logged on challenges in this region.",
                  },
                ]}
              />
            </div>
          }
        />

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
            ariaLabel="Region sections"
            theme={theme}
            fullWidth
            value={uiTab}
            onChange={handleTabChange}
            options={[
              { value: "players", label: `PLAYERS (${regionalPlayers.length})` },
              {
                value: "challenges",
                label: `CHALLENGES (${regionalSkills.length})`,
              },
            ]}
          />
        </div>

        <div className="flex flex-col flex-1">
          {contentTab === "players" && (
            <InspectorTabContainer tight>
              <div className="flex items-center justify-between gap-2">
                <SectionTitle noPadding>RANKED PLAYERS</SectionTitle>
                <InspectorSortMenu
                  theme={theme}
                  ariaLabel="Sort regional players"
                  value={playerSort}
                  direction={sortDir}
                  onSelect={(next) => updateSort(next, "desc")}
                  onToggleDirection={() =>
                    updateSort(playerSort, sortDir === "desc" ? "asc" : "desc")
                  }
                  options={[
                    {
                      value: "pts",
                      label: "POINTS",
                      desc: "Points scored in region",
                    },
                    {
                      value: "sends",
                      label: "SENDS",
                      desc: "Sends logged in region",
                    },
                  ]}
                />
              </div>

              {regionalPlayerTuples.length > 0 ? (
                <ASRRankList
                  athletes={regionalPlayerTuples}
                  valueLabel={playerSort === "sends" ? "SENDS" : "PTS"}
                  dataContext={dataContext}
                  onEntityClick={onEntityClick}
                  entityType="player"
                  hideSubtitle={true}
                />
              ) : (
                <ASREmptyState
                  theme={theme}
                  title="NO REGIONAL PLAYERS"
                  message="No qualified players are registered in this location for this division yet."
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

          {contentTab === "challenges" && (
            <InspectorTabContainer tight>
              <div className="flex items-center justify-between gap-2">
                <SectionTitle noPadding>REGIONAL CHALLENGES</SectionTitle>
                <InspectorSortMenu
                  theme={theme}
                  ariaLabel="Sort regional challenges"
                  value={skillSort}
                  direction={sortDir}
                  onSelect={(next) => updateSort(next, "desc")}
                  onToggleDirection={() =>
                    updateSort(skillSort, sortDir === "desc" ? "asc" : "desc")
                  }
                  options={[
                    {
                      value: "sends",
                      label: "SENDS",
                      desc: "Most verified sends",
                    },
                    {
                      value: "level",
                      label: "LEVEL",
                      desc: "Highest challenge level",
                    },
                  ]}
                />
              </div>

              {regionalSkills.length > 0 ? (
                <ASRRankList
                  athletes={regionalSkills}
                  valueLabel={skillSort === "level" ? "LVL" : "SENDS"}
                  onEntityClick={onEntityClick}
                  dataContext={dataContext}
                  hideSubtitle={true}
                  entityType="challenge"
                />
              ) : (
                <ASREmptyState
                  theme={theme}
                  title="NO REGIONAL CHALLENGES"
                  message="No official challenges are registered in this location for this division yet."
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

          <div className="px-4 pt-2 pb-4">
            <CompactPromoFooter
              scope="page"
              entityKey={`region:${regionNameStr}`}
              entityKind="region"
              entityName={regionNameStr}
              entitySlug={slugify(regionNameStr)}
              entityCountry={region.country || computedFlagInfo.name}
              entityLocation={regionNameStr}
              theme={theme}
            />
          </div>
        </div>
      </div>
    );
  },
);
