import React, { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { MapPin } from "lucide-react";
import {
  ACTIVE_SEASON_YEAR,
  UNRANKED_DIVIDER_LABEL,
  cn,
  normalizeName,
  fixCountryEntity,
  getCombinedFlags,
  getSkillRating,
  getSkillTierConfig,
  isPlaceholderPlayer,
  matchesRegionTarget,
  scrollToTopSmooth,
  slugify,
} from "../../lib/asr-utils";
import {
  ProfileHeader,
  CompactKpiStrip,
  CompactPromoFooter,
  InspectorSegmentedControl,
  SeasonSegmentedControl,
  DivisionSegmentedControl,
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
type RegionGenderFilter = "ALL" | "M" | "F";
type RegionPlayerSort = "pts" | "sends";
type RegionSkillSort = "sends" | "level";

interface RegionDetailsProps {
  region: {
    name?: string;
    flag?: string;
    city?: string;
    stateProv?: string;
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
  value: number;
  pKey: string;
  rank: number;
  subtitle?: React.ReactNode;
}

interface RankedRegionalPlayer extends PlayerProfile {
  sends: number;
  pts: number;
  isRanked: boolean;
  rank: number | "UR";
  rankM: number | "UR";
  rankF: number | "UR";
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

    const storeSeasonYear = useDataStore((s) => s.activeSeasonYear);
    const activeSeasonLabel = String(
      storeSeasonYear || dataContext.activeSeasonYear || ACTIVE_SEASON_YEAR,
    );
    const eventTypeMode = searchParams.get("eventType");
    const legacyUrlMode = searchParams.get("mode");
    const resolvedUrlMode: RegionDivision =
      eventTypeMode &&
      (REGION_VALID_MODES.includes(eventTypeMode as RegionDivision) ||
        eventTypeMode === activeSeasonLabel ||
        eventTypeMode === "season")
        ? eventTypeMode === "all-time"
          ? "all-time"
          : "2026"
        : legacyUrlMode &&
            (REGION_VALID_MODES.includes(legacyUrlMode as RegionDivision) ||
              legacyUrlMode === activeSeasonLabel ||
              legacyUrlMode === "season")
          ? legacyUrlMode === "all-time"
            ? "all-time"
            : "2026"
          : "all-time";

    const rawDiv = searchParams.get("div");
    const playerDiv: RegionGenderFilter =
      rawDiv === "M" || rawDiv === "F" ? rawDiv : "ALL";

    const [uiTab, setUiTab] = useState<RegionTab>(resolvedUrlTab);
    const [contentTab, setContentTab] = useState<RegionTab>(resolvedUrlTab);
    const [uiMode, setUiMode] = useState<RegionDivision>(resolvedUrlMode);
    const [contentMode, setContentMode] =
      useState<RegionDivision>(resolvedUrlMode);

    useEffect(() => {
      setUiTab(resolvedUrlTab);
      setContentTab(resolvedUrlTab);
    }, [resolvedUrlTab]);

    useEffect(() => {
      setUiMode(resolvedUrlMode);
      setContentMode(resolvedUrlMode);
    }, [resolvedUrlMode]);

    useEffect(() => {
      if (snapshotKind === "directory") {
        void promoteToFullSnapshot();
      }
    }, [snapshotKind]);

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

    const handleDivChange = (nextDiv: RegionGenderFilter) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (nextDiv === "ALL") {
            next.delete("div");
          } else {
            next.set("div", nextDiv);
          }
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

    const matchRegion = React.useCallback(
      (obj: Record<string, unknown>): boolean =>
        matchesRegionTarget(
          {
            name: regionNameStr,
            city: region?.city,
            country: region?.country,
            flag: region?.flag,
            type: region?.type,
          },
          obj,
        ),
      [regionNameStr, region?.city, region?.country, region?.flag, region?.type],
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

    const allTimeRegionalChallengeCount = useMemo(() => {
      const allSkills = dataContext.masterSkillList || [];
      let count = 0;
      for (const c of allSkills) {
        if (!c.isDivider && matchRegion(c as unknown as Record<string, unknown>)) {
          count += 1;
        }
      }
      return count;
    }, [dataContext.masterSkillList, matchRegion]);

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
            value: divSends,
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

      const uniqueCities = new Set(
        sorted
          .map((c) => String(c.city || "").trim().toUpperCase())
          .filter((c) => Boolean(c) && c !== "UNKNOWN"),
      );
      const isMultiCityRegion = uniqueCities.size > 1;

      return sorted.map((c) => {
        const lvlInt = Math.round(getSkillRating(c));
        const tier = getSkillTierConfig(lvlInt);
        const rawCity = String(c.city || "").trim();
        const upperTitle = String(c.name || "").toUpperCase();
        const showCity =
          isMultiCityRegion &&
          Boolean(rawCity) &&
          rawCity.toUpperCase() !== "UNKNOWN" &&
          !upperTitle.includes(rawCity.toUpperCase());

        const subtitle = (
          <span className="inline-flex items-center gap-1.5 font-mono text-[10px] sm:text-[11px] font-bold tabular-nums tracking-tight max-w-full overflow-hidden whitespace-nowrap">
            {skillSort === "level" ? (
              <span className="shrink-0">
                {c.sends} {c.sends === 1 ? "SEND" : "SENDS"}
              </span>
            ) : (
              <span
                className={cn(
                  "font-black shrink-0",
                  lvlInt > 0
                    ? isDark
                      ? tier.textDarkCls
                      : tier.textLightCls
                    : "opacity-45",
                )}
              >
                {lvlInt > 0 ? `LVL ${lvlInt}` : "UNRATED"}
              </span>
            )}
            {showCity && (
              <>
                <span aria-hidden="true" className="opacity-35 shrink-0">
                  /
                </span>
                <span className="truncate opacity-80">{rawCity.toUpperCase()}</span>
              </>
            )}
          </span>
        );

        return {
          ...c,
          value: skillSort === "level" ? lvlInt : c.sends,
          rank: rankByKey.get(c.pKey) || 1,
          subtitle,
        };
      });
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
      isDark,
    ]);

    const inferredSkillCountry = useMemo(() => {
      const countries = new Set(
        regionalSkills
          .map((c) => String(c.country || "").trim().toUpperCase())
          .filter((c) => Boolean(c) && c !== "UNKNOWN"),
      );
      return countries.size === 1 ? Array.from(countries)[0] : "";
    }, [regionalSkills]);

    const inferredSkillCity = useMemo(() => {
      const cities = new Set(
        regionalSkills
          .map((c) => String(c.city || "").trim().toUpperCase())
          .filter((c) => Boolean(c) && c !== "UNKNOWN"),
      );
      return cities.size === 1 ? Array.from(cities)[0] : "";
    }, [regionalSkills]);

    const singlePartIsKnownCountry =
      parts.length === 1 && fixCountryEntity(parts[0], "").flag !== "🏳️";

    const potentialCountry =
      String(region?.country || "").trim().toUpperCase() ||
      (parts.length > 1
        ? parts[parts.length - 1]
        : singlePartIsKnownCountry
          ? parts[0]
          : inferredSkillCountry);

    const potentialCity =
      String(region?.city || "").trim().toUpperCase() ||
      (parts.length > 1
        ? parts[0]
        : !singlePartIsKnownCountry && region?.type !== "country"
          ? inferredSkillCity || parts[0] || ""
          : "");

    const computedFlagInfo = fixCountryEntity(
      potentialCountry,
      String(region?.flag || regionalSkills[0]?.flag || ""),
    );
    const finalFlag =
      computedFlagInfo.flag && computedFlagInfo.flag !== "🏳️"
        ? computedFlagInfo.flag
        : getCombinedFlags(regionNameStr, region?.flag, regionalSkills[0]?.flag);

    const allRegionalPlayers = useMemo<RankedRegionalPlayer[]>(() => {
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

      const hasLocalChallenges = regionalSkills.length > 0;
      const seen = new Set<string>();
      const matched = Object.values(atMet)
        .filter((p) => {
          if (!p || p.isDivider || !p.name || isPlaceholderPlayer(p.name)) return false;
          const pKey = p.pKey || normalizeName(p.name);
          if (!pKey || seen.has(pKey)) return false;
          const localSends = Number(regionStats[pKey]?.sends ?? 0);
          if (hasLocalChallenges) {
            if (localSends <= 0) return false;
          } else {
            const isFromRegion = matchRegion(
              p as unknown as Record<string, unknown>,
            );
            if (!isFromRegion) return false;
            const liveP = livePlayersMap.get(pKey);
            const fallbackDivSends = Number(
              liveP?.sends ?? (contentMode === "all-time" ? p.sends : 0) ?? 0,
            );
            if (fallbackDivSends <= 0) return false;
          }
          seen.add(pKey);
          return true;
        })
        .map((p) => {
          const pKey = p.pKey || normalizeName(p.name);
          const liveP = livePlayersMap.get(pKey);
          const stats = regionStats[pKey];
          const hasLocalChallenges = regionalSkills.length > 0;
          const effectiveSends = hasLocalChallenges
            ? Number(stats?.sends ?? 0)
            : Number(
                liveP?.sends ?? (contentMode === "all-time" ? p.sends : 0) ?? 0,
              );
          const effectivePts = hasLocalChallenges
            ? Number(stats?.pts ?? 0)
            : Number(
                liveP?.pts ?? (contentMode === "all-time" ? p.pts : 0) ?? 0,
              );
          const isRanked =
            divisionRankedPKeys.has(pKey) &&
            (!hasLocalChallenges || effectiveSends > 0);
          return {
            ...p,
            gender: liveP?.gender || p.gender,
            sends: effectiveSends,
            pts: effectivePts,
            isRanked,
            rank: (isRanked ? 1 : "UR") as number | "UR",
            rankM: (isRanked ? 1 : "UR") as number | "UR",
            rankF: (isRanked ? 1 : "UR") as number | "UR",
          };
        });

      const computeRankMap = (
        pool: typeof matched,
      ): Map<string, number> => {
        const rankedPool = pool
          .filter((p) => p.isRanked)
          .sort(
            (a, b) =>
              (b.pts || 0) - (a.pts || 0) || (b.sends || 0) - (a.sends || 0),
          );
        const map = new Map<string, number>();
        let cRank = 1;
        rankedPool.forEach((p, i) => {
          if (i > 0) {
            const prev = rankedPool[i - 1];
            const samePts =
              Math.round((p.pts || 0) * 100) ===
              Math.round((prev.pts || 0) * 100);
            const sameSends = (p.sends || 0) === (prev.sends || 0);
            if (!samePts || !sameSends) cRank = i + 1;
          }
          map.set(p.pKey || normalizeName(p.name), cRank);
        });
        return map;
      };

      const rankByKeyAll = computeRankMap(matched);
      const rankByKeyM = computeRankMap(
        matched.filter((p) => p.gender !== "F"),
      );
      const rankByKeyF = computeRankMap(
        matched.filter((p) => p.gender === "F"),
      );

      return matched.map((p) => {
        const key = p.pKey || normalizeName(p.name);
        return {
          ...p,
          rank: p.isRanked ? rankByKeyAll.get(key) || 1 : "UR",
          rankM:
            p.isRanked && p.gender !== "F" ? rankByKeyM.get(key) || 1 : "UR",
          rankF:
            p.isRanked && p.gender === "F" ? rankByKeyF.get(key) || 1 : "UR",
        };
      });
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
    ]);

    const rankedRegionalCount = useMemo(
      () => allRegionalPlayers.filter((p) => p.isRanked).length,
      [allRegionalPlayers],
    );

    const hasBothGenders = useMemo(() => {
      const hasM = allRegionalPlayers.some((p) => p.gender !== "F");
      const hasF = allRegionalPlayers.some((p) => p.gender === "F");
      return hasM && hasF;
    }, [allRegionalPlayers]);

    const regionalPlayers = useMemo(() => {
      const filtered = allRegionalPlayers.filter((p) => {
        if (playerDiv === "M") return p.gender !== "F";
        if (playerDiv === "F") return p.gender === "F";
        return true;
      });
      return [...filtered].sort((a, b) => {
        if (a.isRanked !== b.isRanked) {
          return a.isRanked ? -1 : 1;
        }
        const aVal = playerSort === "sends" ? a.sends : a.pts;
        const bVal = playerSort === "sends" ? b.sends : b.pts;
        if (Math.abs(aVal - bVal) > 1e-6) {
          return sortDir === "desc" ? bVal - aVal : aVal - bVal;
        }
        return String(a.name || "").localeCompare(String(b.name || ""));
      });
    }, [allRegionalPlayers, playerDiv, playerSort, sortDir]);

    const regionalPlayerItems = useMemo(() => {
      const toTuple = (
        p: RankedRegionalPlayer,
      ): [string, number, undefined, number | "UR"] => {
        const divRank =
          playerDiv === "M"
            ? p.rankM
            : playerDiv === "F"
              ? p.rankF
              : p.rank;
        return [
          p.pKey || normalizeName(p.name),
          playerSort === "sends" ? p.sends : p.pts || 0,
          undefined,
          divRank,
        ];
      };

      const rankedRows = regionalPlayers.filter((p) => p.isRanked).map(toTuple);
      const unrankedRows = regionalPlayers
        .filter((p) => !p.isRanked)
        .map(toTuple);

      if (rankedRows.length > 0 && unrankedRows.length > 0) {
        return [
          ...rankedRows,
          {
            id: "region-unranked-divider",
            isDivider: true,
            label: UNRANKED_DIVIDER_LABEL,
          },
          ...unrankedRows,
        ];
      }
      return [...rankedRows, ...unrankedRows];
    }, [regionalPlayers, playerSort, playerDiv]);

    const totalRegionalSends = useMemo(
      () => regionalSkills.reduce((sum, c) => sum + (c.sends || 0), 0),
      [regionalSkills],
    );

    const handleViewOnMap = React.useCallback(() => {
      const params = new URLSearchParams();
      if (
        potentialCountry &&
        computedFlagInfo.name &&
        computedFlagInfo.name !== "UNKNOWN" &&
        computedFlagInfo.flag !== "🏳️"
      ) {
        params.set("country", computedFlagInfo.name.toUpperCase());
      } else if (
        potentialCountry &&
        fixCountryEntity(potentialCountry, "").flag !== "🏳️"
      ) {
        params.set("country", potentialCountry.toUpperCase());
      }

      if (potentialCity) {
        const matchedCitySkill = regionalSkills.find(
          (c) => c.city && c.city.toUpperCase().trim() === potentialCity,
        );
        if (matchedCitySkill?.city) {
          params.set("city", matchedCitySkill.city.toUpperCase());
        } else {
          params.set("q", potentialCity);
        }
      }

      if (!params.toString() && regionNameStr) {
        params.set("q", regionNameStr);
      }
      if (contentMode !== "all-time") params.set("eventType", contentMode);
      const qs = params.toString();
      navigate(qs ? `/challenges?${qs}` : "/challenges");
    }, [
      computedFlagInfo.flag,
      computedFlagInfo.name,
      contentMode,
      navigate,
      potentialCity,
      potentialCountry,
      regionNameStr,
      regionalSkills,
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
          if (nextMode === "all-time") {
            next.delete("eventType");
          } else {
            next.set("eventType", nextMode);
          }
          const prevMode = next.get("mode");
          if (prevMode === "2026" || prevMode === "all-time") {
            next.delete("mode");
          }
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
          isDark ? "bg-[#030303] text-zinc-100" : "bg-white text-zinc-900",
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
                    "inline-flex items-center gap-1.5 px-3 min-h-[44px] rounded-lg border text-[10px] font-black uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                    isDark
                      ? "bg-blue-500/12 border-blue-500/35 text-blue-300 hover:bg-blue-500/20"
                      : "bg-blue-50 border-blue-500/35 text-blue-700 hover:bg-blue-100",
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
              <SeasonSegmentedControl
                ariaLabel="Regional season"
                theme={theme}
                fullWidth
                seasonLabel={activeSeasonLabel}
                value={uiMode}
                onChange={handleModeChange}
              />

              <CompactKpiStrip
                theme={theme}
                items={[
                  {
                    label: "PLAYERS",
                    value: allRegionalPlayers.length,
                    hint: `${rankedRegionalCount} ranked (10+ unique challenges sent) / ${allRegionalPlayers.length - rankedRegionalCount} unranked active in this region.`,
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
            "sticky -top-px z-40 px-4 py-2.5 border-b transition-colors",
            isDark
              ? "bg-[#030303] border-white/[0.08]"
              : "bg-white border-black/[0.08]",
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
              { value: "players", label: `PLAYERS (${allRegionalPlayers.length})` },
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
              <div className="flex flex-wrap items-center justify-between gap-2">
                {hasBothGenders ? (
                  <DivisionSegmentedControl
                    includeAll
                    ariaLabel="Filter regional players by division"
                    theme={theme}
                    size="sm"
                    value={playerDiv}
                    onChange={handleDivChange}
                  />
                ) : (
                  <SectionTitle noPadding>PLAYERS</SectionTitle>
                )}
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

              {regionalPlayerItems.length > 0 ? (
                <ASRRankList
                  athletes={regionalPlayerItems}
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
                  message="No players with verified sends are registered in this location for this division yet."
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
                  hideSubtitle={false}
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
              challengeCount={allTimeRegionalChallengeCount}
              theme={theme}
            />
          </div>
        </div>
      </div>
    );
  },
);
