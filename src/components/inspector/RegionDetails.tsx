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
} from "../../lib/asr-utils";
import { ASRStatCard } from "../common/ASRStatCard";
import { FallbackAvatar } from "../common/FallbackAvatar";
import { ProfileHeader, InspectorTabContainer } from "./InspectorComponents";
import { ASRRankList } from "../list/ASRRankList";

import { ASRNeonToggle } from "../common/ASRNeonToggle";
import { ModalScrollContext } from "../common/ASRBaseModal";
import { ASREmptyState } from "../common/ASREmptyState";
import { useDataStore } from "../../store/useDataStore";

import { ASRDataContext, PlayerProfile, SkillData } from "../../types";

interface RegionDetailsProps {
  region: { name: string; flag?: string; city?: string; country?: string; type?: string };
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

const REGION_VALID_TABS = ["players", "challenges"];

export const RegionDetails = React.memo(
  ({ region, dataContext, onEntityClick, theme }: RegionDetailsProps) => {
    const { atMet = {} } = dataContext || {};
    const [searchParams, setSearchParams] = useSearchParams();
    const location = useLocation();
    const navigate = useNavigate();

    const playerList_M_AT = useDataStore((s) => s.playerList_M_AT);
    const playerList_F_AT = useDataStore((s) => s.playerList_F_AT);

    const allTimeRankedPKeys = useMemo(() => {
      const pKeys = new Set<string>();
      [...(playerList_M_AT || []), ...(playerList_F_AT || [])].forEach((p) => {
        if (p && p.currentRank !== "UR" && !p.isDivider) {
          pKeys.add(p.pKey || normalizeName(p.name));
        }
      });
      return pKeys;
    }, [playerList_M_AT, playerList_F_AT]);

    const urlTab = searchParams.get("tab");
    const initialTabSafe = REGION_VALID_TABS.includes(urlTab || "") ? (urlTab as string) : "players";
    const [uiTab, setUiTab] = useState(initialTabSafe);
    const [contentTab, setContentTab] = useState(initialTabSafe);

    useEffect(() => {
      if (urlTab && REGION_VALID_TABS.includes(urlTab)) {
        setUiTab(urlTab);
        setContentTab(urlTab);
      }
    }, [urlTab]);

    const scrollRef = React.useContext(ModalScrollContext);

    const scrollToTop = () => {
      if (scrollRef?.current) {
        if (scrollRef.current.scrollTop > 150) {
          scrollToTopSmooth(scrollRef.current);
        }
      }
    };

    const regionNameUpper = region.name
      .toUpperCase()
      .replace(/[\uD83C][\uDDE6-\uDDFF]|\p{Extended_Pictographic}/gu, "")
      .trim();
    const parts = regionNameUpper.split(",").map((s) => s.trim()).filter(Boolean);
    const potentialCountry = parts[parts.length - 1] || "";
    const computedFlagInfo = fixCountryEntity(potentialCountry, region.flag || "");
    const finalFlag =
      computedFlagInfo.flag && computedFlagInfo.flag !== "🏳️"
        ? computedFlagInfo.flag
        : getCombinedFlags(region.name);

    const matchRegion = React.useCallback(
      (obj: Record<string, unknown>): boolean => matchesRegionTarget(region, obj),
      [region],
    );

    const regionalSkills = useMemo<RankedRegionalSkill[]>(() => {
      const allSkills = dataContext.masterSkillList || [];
      const sorted = allSkills
        .filter((c) => !c.isDivider && matchRegion(c as unknown as Record<string, unknown>))
        .map((c) => ({
          ...c,
          sends: Number(c.totalAllTimeRuns || c.totalRuns || 0),
          pKey: normalizeName(c.name),
          rank: 1,
        }))
        .sort((a, b) => b.sends - a.sends);

      let currentRank = 1;
      return sorted.map((c, i) => {
        if (i > 0 && c.sends !== sorted[i - 1].sends) {
          currentRank = i + 1;
        }
        return { ...c, rank: currentRank };
      });
    }, [dataContext.masterSkillList, matchRegion]);

    const handleViewOnMap = React.useCallback(() => {
      const params = new URLSearchParams();
      if (region.city) {
        params.set("city", region.city.toUpperCase());
      } else if (parts.length >= 2) {
        params.set("city", parts[0]);
      }
      if (region.country) {
        params.set("country", fixCountryEntity(region.country, region.flag || "").name.toUpperCase());
      } else if (computedFlagInfo.name) {
        params.set("country", computedFlagInfo.name.toUpperCase());
      } else if (potentialCountry) {
        params.set("country", potentialCountry);
      }
      const qs = params.toString();
      navigate(qs ? `/challenges?${qs}` : "/challenges");
    }, [computedFlagInfo.name, navigate, parts, potentialCountry, region.city, region.country, region.flag]);

    const regionalPlayers = useMemo<RankedRegionalPlayer[]>(() => {
      const regionStats: Record<string, { sends: number; pts: number }> = {};

      regionalSkills.forEach((c) => {
        const mRecord = c.allTimeMRecord || c.mRecord;
        const fRecord = c.allTimeFRecord || c.fRecord;

        const mMAll = c.allTimeAthletesM || c.athletesMAll;
        if (Array.isArray(mMAll) && mRecord) {
          mMAll.forEach((a) => {
            if (a && a[0]) {
              const pKey = normalizeName(a[0]);
              if (!regionStats[pKey]) regionStats[pKey] = { sends: 0, pts: 0 };
              regionStats[pKey].sends += 1;
              regionStats[pKey].pts += Number(c.points || 0);
            }
          });
        }

        const fFAll = c.allTimeAthletesF || c.athletesFAll;
        if (Array.isArray(fFAll) && fRecord) {
          fFAll.forEach((a) => {
            if (a && a[0]) {
              const pKey = normalizeName(a[0]);
              if (!regionStats[pKey]) regionStats[pKey] = { sends: 0, pts: 0 };
              regionStats[pKey].sends += 1;
              regionStats[pKey].pts += Number(c.points || 0);
            }
          });
        }
      });

      const atPlayersMap = new Map<string, PlayerProfile>();
      (dataContext.data || []).forEach((p) => {
        const k = p.pKey || normalizeName(p.name);
        if (k) atPlayersMap.set(k, p);
      });

      const sorted = Object.values(atMet)
        .filter((p) => {
          const pKey = p.pKey || normalizeName(p.name);
          if (!allTimeRankedPKeys.has(pKey)) return false;
          const isFromRegion = matchRegion(p as unknown as Record<string, unknown>);
          const competedHere = Boolean(regionStats[pKey]);
          return isFromRegion || competedHere;
        })
        .map((p) => {
          const pKey = p.pKey || normalizeName(p.name);
          const liveP = atPlayersMap.get(pKey);
          const stats = regionStats[pKey] || { sends: 0, pts: 0 };
          const effectivePts = stats.sends > 0 ? stats.pts : Number(liveP?.pts ?? p.pts ?? 0);
          return {
            ...p,
            sends: stats.sends,
            pts: effectivePts,
            rank: 1,
          };
        })
        .sort((a, b) => (b.pts || 0) - (a.pts || 0) || (b.sends || 0) - (a.sends || 0));

      let currentRank = 1;
      return sorted.map((p, i) => {
        if (i > 0) {
          const prev = sorted[i - 1];
          const samePts = Math.round((p.pts || 0) * 100) === Math.round((prev.pts || 0) * 100);
          const sameSends = (p.sends || 0) === (prev.sends || 0);
          if (!samePts || !sameSends) {
            currentRank = i + 1;
          }
        }
        return { ...p, rank: currentRank };
      });
    }, [atMet, dataContext.data, matchRegion, regionalSkills, allTimeRankedPKeys]);

    return (
      <div
        className={cn(
          "flex flex-col relative pb-32 transition-colors",
          theme === "dark" ? "bg-[#030303]" : "bg-white",
        )}
      >
        <ProfileHeader
          theme={theme}
          avatar={<FallbackAvatar name={region.name} sizeCls="text-3xl" />}
          title={
            <span className="flex items-center gap-2">
              <span className="shrink-0 leading-none">{finalFlag}</span>
              <span className="truncate">{region.name}</span>
            </span>
          }
          subtitle={
            regionalSkills.length > 0 ? (
              <div className="mt-2">
                <button
                  type="button"
                  onClick={handleViewOnMap}
                  className={cn(
                    "inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-[10px] font-black uppercase tracking-widest transition-all active:scale-95",
                    theme === "dark"
                      ? "bg-purple-500/15 border-purple-500/40 text-purple-300 hover:bg-purple-500/25"
                      : "bg-purple-50 border-purple-500/35 text-purple-700 hover:bg-purple-100",
                  )}
                >
                  <MapPin size={11} strokeWidth={2.5} />
                  <span>VIEW ON MAP ({regionalSkills.length})</span>
                </button>
              </div>
            ) : undefined
          }
        />

        <div
          className={cn(
            "flex items-center justify-center border-y sticky top-0 z-40 backdrop-blur-3xl transition-colors py-2",
            theme === "dark"
              ? "border-white/5 bg-zinc-950/80 shadow-[0_4px_30px_rgba(0,0,0,0.1)]"
              : "border-black/5 bg-white/90 shadow-[0_4px_30px_rgba(0,0,0,0.03)]",
          )}
        >
          <div className="flex w-full max-w-2xl px-4">
            <ASRNeonToggle
              options={[
                { label: "PLAYERS", value: "players" },
                { label: "CHALLENGES", value: "challenges" },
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
              layoutId="region-tabs"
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
          {contentTab === "players" && (
            <InspectorTabContainer>
              <div className="grid grid-cols-2 gap-4">
                <ASRStatCard label="PLAYERS" value={regionalPlayers.length} />
                <ASRStatCard
                  label="SENDS"
                  value={regionalPlayers.reduce((sum, p) => sum + (p.sends || 0), 0)}
                />
              </div>

              {regionalPlayers.length > 0 ? (
                <div className="mt-4">
                  <ASRRankList
                    athletes={regionalPlayers.map((p) => [
                      p.pKey || normalizeName(p.name),
                      p.pts || 0,
                      undefined,
                      p.rank,
                    ])}
                    valueLabel="PTS"
                    dataContext={dataContext}
                    onEntityClick={onEntityClick}
                    entityType="player"
                    hideSubtitle={true}
                  />
                </div>
              ) : (
                <div className="mt-4">
                  <ASREmptyState
                    theme={theme}
                    title="NO REGIONAL PLAYERS"
                    message="THERE ARE NO ALL-TIME RANKED PLAYERS REGISTERED IN THIS LOCATION YET."
                  />
                </div>
              )}
            </InspectorTabContainer>
          )}

          {contentTab === "challenges" && (
            <InspectorTabContainer>
              <div className="grid grid-cols-2 gap-4">
                <ASRStatCard label="CHALLENGES" value={regionalSkills.length} />
                <ASRStatCard
                  label="SENDS"
                  value={regionalSkills.reduce((sum, c) => sum + (c.sends || 0), 0)}
                />
              </div>

              <div className="flex flex-col gap-4 mt-4 mb-8">
                {regionalSkills.length > 0 ? (
                  <ASRRankList
                    athletes={regionalSkills}
                    valueLabel="SENDS"
                    onEntityClick={onEntityClick}
                    dataContext={dataContext}
                    hideSubtitle={true}
                    entityType="challenge"
                  />
                ) : (
                  <ASREmptyState
                    theme={theme}
                    title="NO REGIONAL CHALLENGES"
                    message="THERE ARE NO OFFICIAL CHALLENGES REGISTERED IN THIS LOCATION YET."
                  />
                )}
              </div>
            </InspectorTabContainer>
          )}
        </div>
      </div>
    );
  },
);
