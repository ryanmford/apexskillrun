import React, { useState, useEffect, useMemo } from "react";
import { useLocation } from "react-router-dom";
import { Pin, ArrowUpRight } from "lucide-react";
import { ASRNeonToggle } from "../common/ASRNeonToggle";
import { AnimatedListView } from "../common/AnimatedListView";
import { CompactPromoFooter } from "../common/ASRPrimitives";
import { PlayerProfile, TeamProfile } from "../../types";
import { useDataStore } from "../../store/useDataStore";
import { useAppStore } from "../../store/useAppStore";
import { useAppNavigation, usePlayerList, useTeamList, useURLState } from "../../hooks/useDerivedData";
import { cn, scrollToTopSmooth } from "../../lib/asr-utils";

export const RankingsView = React.memo(({ theme }: { theme: "light" | "dark" }) => {
  const isLoading = useDataStore(s => s.isLoading);
  const playerList_M_AT = useDataStore(s => s.playerList_M_AT);
  const playerList_F_AT = useDataStore(s => s.playerList_F_AT);
  const playerList_M_2026 = useDataStore(s => s.playerList_M_2026);
  const playerList_F_2026 = useDataStore(s => s.playerList_F_2026);

  const gen = useAppStore(s => s.gen);
  const setGen = useAppStore(s => s.setGen);
  const setTeamCategory = useAppStore(s => s.setTeamCategory);
  const pinnedPlayerKey = useAppStore(s => s.pinnedPlayerKey);
  const { navigateToEntity, prefetchEntity } = useAppNavigation();
  const { eventType, searchParams, setSearchParams } = useURLState();
  const location = useLocation();

  useEffect(() => {
    const t = window.setTimeout(() => prefetchEntity(), 150);
    return () => window.clearTimeout(t);
  }, [prefetchEntity]);

  const queryMode = searchParams.get("mode");
  const pathMode = location.pathname.includes("/teams") ? "teams" : (location.pathname.includes("/gyms") ? "gyms" : (location.pathname.includes("/players") ? "players" : null));
  const initialMode: "players" | "gyms" | "teams" =
    pathMode || (queryMode === "teams" ? "teams" : queryMode === "gyms" ? "gyms" : "players");

  const [uiMode, setUiMode] = useState<"players" | "gyms" | "teams">(initialMode);
  const [contentMode, setContentMode] = useState<"players" | "gyms" | "teams">(initialMode);
  const [uiGen, setUiGen] = useState<"M" | "F">(gen);

  useEffect(() => {
    setUiGen(gen);
  }, [gen]);

  useEffect(() => {
    if (queryMode === "teams" || queryMode === "gyms" || queryMode === "players") {
      setUiMode(queryMode);
      setContentMode(queryMode);
    } else if (pathMode) {
      setUiMode(pathMode);
      setContentMode(pathMode);
    }
  }, [queryMode, pathMode]);

  useEffect(() => {
    if (contentMode === "gyms") setTeamCategory("gyms");
    if (contentMode === "teams") setTeamCategory("teams");
  }, [contentMode, setTeamCategory]);

  const playerList = usePlayerList();
  const teamList = useTeamList();

  const pinnedEntry = useMemo<{ player: PlayerProfile; gender: "M" | "F" } | null>(() => {
    if (!pinnedPlayerKey) return null;
    const mDiv = eventType === "2026" ? playerList_M_2026 : playerList_M_AT;
    const fDiv = eventType === "2026" ? playerList_F_2026 : playerList_F_AT;
    const match = (list: PlayerProfile[]) =>
      list.find((p) => p && !p.isDivider && (p.pKey === pinnedPlayerKey || p.name === pinnedPlayerKey));
    const inM = match(mDiv || []);
    if (inM) return { player: inM, gender: "M" };
    const inF = match(fDiv || []);
    if (inF) return { player: inF, gender: "F" };
    const inMAll = match(playerList_M_AT || []);
    if (inMAll) return { player: inMAll, gender: "M" };
    const inFAll = match(playerList_F_AT || []);
    if (inFAll) return { player: inFAll, gender: "F" };
    return null;
  }, [
    pinnedPlayerKey,
    eventType,
    playerList_M_AT,
    playerList_F_AT,
    playerList_M_2026,
    playerList_F_2026,
  ]);

  const handlePlayerClick = React.useCallback((p: PlayerProfile) => {
    navigateToEntity("player", p);
  }, [navigateToEntity]);

  const handleTeamClick = React.useCallback((t: TeamProfile) => {
    const entityType = t.category === "gyms" || contentMode === "gyms" ? "gym" : "team";
    navigateToEntity(entityType, t);
  }, [navigateToEntity, contentMode]);

  const playerColumns = React.useMemo(() => [
    {
      label: "RATING",
      key: "rating",
      getValue: (p: PlayerProfile) => (p.rating || 0).toFixed(2),
      getSubValue: (p: PlayerProfile) => `${(p.pts || 0).toFixed(2)} PTS`,
    },
  ], []);

  const teamColumns = React.useMemo(() => [
    {
      label: "POINTS",
      key: "pts",
      getValue: (t: TeamProfile) => (t.pts || 0).toFixed(2),
    },
  ], []);

  const handleGenChange = React.useCallback((g: string) => {
    const nextGen = g as "M" | "F";
    setUiGen(nextGen);
    React.startTransition(() => {
      setGen(nextGen);
    });
    if (window.scrollY > 150) {
      scrollToTopSmooth();
    }
  }, [setGen]);

  const handleModeChange = React.useCallback((newMode: string) => {
    const nextMode = newMode as "players" | "gyms" | "teams";
    setUiMode(nextMode);
    React.startTransition(() => {
      setContentMode(nextMode);
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set("mode", nextMode);
          return next;
        },
        { replace: true, preventScrollReset: true }
      );
    });
    if (window.scrollY > 150) {
      scrollToTopSmooth();
    }
  }, [setSearchParams]);

  const handleJumpToPinned = React.useCallback(() => {
    if (!pinnedEntry) return;
    if (pinnedEntry.gender !== uiGen) {
      setUiGen(pinnedEntry.gender);
      React.startTransition(() => {
        setGen(pinnedEntry.gender);
      });
    }
    navigateToEntity("player", pinnedEntry.player);
  }, [pinnedEntry, uiGen, setGen, navigateToEntity]);

  const listData = React.useMemo(() => {
    if (contentMode === "teams" || contentMode === "gyms") return teamList;
    return playerList;
  }, [contentMode, playerList, teamList]);

  const listColumns = React.useMemo(() => {
    if (contentMode === "players") {
      return playerColumns.map((col) => ({
        ...col,
        getValue: (item: PlayerProfile | TeamProfile) => col.getValue(item as PlayerProfile),
        getSubValue: (item: PlayerProfile | TeamProfile) => col.getSubValue(item as PlayerProfile),
      }));
    }
    return teamColumns.map((col) => ({
      ...col,
      getValue: (item: PlayerProfile | TeamProfile) => col.getValue(item as TeamProfile),
    }));
  }, [contentMode, playerColumns, teamColumns]);

  const itemClick = React.useCallback(
    (item: PlayerProfile | TeamProfile) => {
      if (contentMode === "players") {
        handlePlayerClick(item as PlayerProfile);
      } else {
        handleTeamClick(item as TeamProfile);
      }
    },
    [contentMode, handlePlayerClick, handleTeamClick],
  );
  const searchPlaceholder = contentMode === "players" ? "search players..." : (contentMode === "gyms" ? "search gyms..." : "search teams...");
  const middleLabel = contentMode === "players" ? "PLAYER" : (contentMode === "gyms" ? "GYM" : "TEAM");
  const isDark = theme === "dark";

  const searchSubtext = (contentMode === "players") ? (
    <div className="flex flex-col gap-1.5 mt-2 mb-1 w-full">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <p className="text-[10px] sm:text-[11px] font-bold text-zinc-500/80 dark:text-zinc-500/80 tracking-widest uppercase">
            * SEND 3+ CHALLENGES TO GET RANKED
          </p>
        </div>
        {pinnedEntry && (
          <button
            type="button"
            onClick={handleJumpToPinned}
            className={cn(
              "inline-flex items-center gap-1.5 min-h-[32px] px-2.5 py-1 rounded-full border text-[10px] font-mono font-black uppercase tracking-wider transition-colors active:scale-95 outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
              isDark
                ? "bg-purple-500/12 border-purple-500/30 text-purple-300 hover:bg-purple-500/20"
                : "bg-purple-50 border-purple-500/25 text-purple-700 hover:bg-purple-100/80",
            )}
          >
            <Pin size={10} className="fill-current shrink-0" />
            <span className="truncate max-w-[140px]">
              {typeof pinnedEntry.player.currentRank === "number"
                ? `#${pinnedEntry.player.currentRank} `
                : ""}
              {pinnedEntry.player.name}
            </span>
            {pinnedEntry.gender !== uiGen && (
              <span className="opacity-70">({pinnedEntry.gender === "M" ? "M" : "W"})</span>
            )}
            <ArrowUpRight size={11} className="shrink-0 opacity-75" />
          </button>
        )}
      </div>
    </div>
  ) : undefined;

  return (
    <AnimatedListView<PlayerProfile | TeamProfile>
      title="RANKINGS"
      hideTitle={true}
      theme={theme}
      data={listData as (PlayerProfile | TeamProfile)[]}
      searchPlaceholder={searchPlaceholder}
      searchSubtext={searchSubtext}
      isLoading={isLoading}
      onItemClick={itemClick}
      middleLabel={middleLabel}
      columns={listColumns}
      categoryName={contentMode === "players" ? "Players" : "Teams"}
      topControls={
        <ASRNeonToggle
          options={[
            { label: "PLAYERS", value: "players" },
            { label: "GYMS", value: "gyms" },
            { label: "TEAMS", value: "teams" },
          ]}
          activeOption={uiMode}
          onChange={handleModeChange}
          layoutId="primary-mode-pill"
          theme={theme}
          className="w-[280px] mb-3"
        />
      }
      headerControls={
        uiMode === "players" ? (
          <ASRNeonToggle
            options={[
              { label: "M", value: "M" },
              { label: "W", value: "F" },
            ]}
            activeOption={uiGen}
            onChange={handleGenChange}
            layoutId="gen-pill"
            theme={theme}
            className="w-[100px] shrink-0"
          />
        ) : undefined
      }
      footer={<CompactPromoFooter scope="page" entityKey="rankings" theme={theme} />}
    />
  );
});
