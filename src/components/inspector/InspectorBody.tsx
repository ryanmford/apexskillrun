import React from "react";
import { useDataStore } from "../../store/useDataStore";
import { useSettersDerived } from "../../hooks/useDerivedData";
import { DetailsSkeleton } from "../common/Skeletons";
import { cn } from "../../lib/asr-utils";
import { SearchX, AlertCircle } from "lucide-react";
import { lazyWithRetry } from "../../lib/lazy-with-retry";
import type {
  ASRDataContext,
  PlayerProfile,
  SkillData,
  TeamProfile,
} from "../../types";

const PlayerDetails = lazyWithRetry(() =>
  import("./PlayerDetails").then((m) => ({ default: m.PlayerDetails })),
);
const SkillDetails = lazyWithRetry(() =>
  import("./SkillDetails").then((m) => ({ default: m.SkillDetails })),
);
const TeamDetails = lazyWithRetry(() =>
  import("./TeamDetails").then((m) => ({ default: m.TeamDetails })),
);
const RegionDetails = lazyWithRetry(() =>
  import("./RegionDetails").then((m) => ({ default: m.RegionDetails })),
);

const EMPTY_PLAYER_LIST: PlayerProfile[] = [];
const EMPTY_SKILL_LIST: SkillData[] = [];
const EMPTY_OBJ = {};

interface PlayerInspectorContainerProps {
  player: PlayerProfile & Record<string, unknown>;
  onEntityClick: (type: string, data: Record<string, unknown>) => void;
  theme: "light" | "dark";
  initialTab: "sends" | "sets";
}

const PlayerInspectorContainer = React.memo(
  ({
    player,
    onEntityClick,
    theme,
    initialTab,
  }: PlayerInspectorContainerProps) => {
    const snapshotKind = useDataStore((s) => s.snapshotKind);
    const atMet = useDataStore((s) => s.atMet);
    const cMet = useDataStore((s) => s.cMet);
    const lbAT = useDataStore((s) => s.lbAT);
    const skillRunsHistory = useDataStore((s) => s.skillRunsHistory);
    const masterSkillList = useDataStore((s) => s.masterSkillList);
    const { setterMet } = useSettersDerived();
    const atPerfs = useDataStore((s) => s.atPerfs);
    const season26Perfs = useDataStore((s) => s.season26Perfs);
    const playerLB_AT = useDataStore((s) => s.playerLB_AT);
    const playerLB_2026 = useDataStore((s) => s.playerLB_2026);
    const pRaw = React.useMemo(
      () => ({ "all-time": atPerfs, "2026": season26Perfs }),
      [atPerfs, season26Perfs],
    );

    const dataContext = React.useMemo<ASRDataContext>(
      () =>
        ({
          data: EMPTY_PLAYER_LIST,
          atMet,
          cMet,
          lbAT,
          lbAT_Skills: lbAT,
          playerLB_AT,
          playerLB_2026,
          setterMet,
          pRaw,
          skillRunsHistory,
          masterSkillList,
          isDirectoryOnly: snapshotKind === "directory",
        }) as ASRDataContext,
      [
        atMet,
        cMet,
        lbAT,
        playerLB_AT,
        playerLB_2026,
        setterMet,
        pRaw,
        skillRunsHistory,
        masterSkillList,
        snapshotKind,
      ],
    );

    return (
      <PlayerDetails
        player={player}
        dataContext={dataContext}
        onEntityClick={onEntityClick}
        theme={theme}
        initialTab={initialTab}
      />
    );
  },
);

interface ChallengeInspectorContainerProps {
  challenge: SkillData & Record<string, unknown>;
  onEntityClick: (type: string, data: Record<string, unknown>) => void;
  theme: "light" | "dark";
}

const ChallengeInspectorContainer = React.memo(
  ({ challenge, onEntityClick, theme }: ChallengeInspectorContainerProps) => {
    const snapshotKind = useDataStore((s) => s.snapshotKind);
    const cMet = useDataStore((s) => s.cMet);
    const atMet = useDataStore((s) => s.atMet);
    const atPerfs = useDataStore((s) => s.atPerfs);
    const season26Perfs = useDataStore((s) => s.season26Perfs);
    const pRaw = React.useMemo(
      () => ({ "all-time": atPerfs, "2026": season26Perfs }),
      [atPerfs, season26Perfs],
    );
    const skillRunsHistory = useDataStore((s) => s.skillRunsHistory);
    const skillRecords_M_AT = useDataStore((s) => s.skillRecords_M_AT);
    const skillRecords_F_AT = useDataStore((s) => s.skillRecords_F_AT);
    const skillRecords_M_2026 = useDataStore((s) => s.skillRecords_M_2026);
    const skillRecords_F_2026 = useDataStore((s) => s.skillRecords_F_2026);
    const { setterMet } = useSettersDerived();

    const dataContext = React.useMemo<ASRDataContext>(
      () =>
        ({
          data: EMPTY_PLAYER_LIST,
          masterSkillList: EMPTY_SKILL_LIST,
          cMet,
          atMet,
          pRaw,
          setterMet,
          skillRunsHistory,
          skillRecords_M_AT,
          skillRecords_F_AT,
          skillRecords_M_2026,
          skillRecords_F_2026,
          isDirectoryOnly: snapshotKind === "directory",
        }) as ASRDataContext,
      [
        cMet,
        atMet,
        pRaw,
        setterMet,
        skillRunsHistory,
        skillRecords_M_AT,
        skillRecords_F_AT,
        skillRecords_M_2026,
        skillRecords_F_2026,
        snapshotKind,
      ],
    );

    return (
      <SkillDetails
        challenge={challenge}
        dataContext={dataContext}
        onEntityClick={onEntityClick}
        theme={theme}
      />
    );
  },
);

interface TeamInspectorContainerProps {
  team: TeamProfile & Record<string, unknown>;
  onEntityClick: (type: string, data: Record<string, unknown>) => void;
  theme: "light" | "dark";
  initialMode?: "all-time" | "2026";
}

const TeamInspectorContainer = React.memo(
  ({ team, onEntityClick, theme, initialMode }: TeamInspectorContainerProps) => {
    const isLoading = useDataStore((s) => s.isLoading);
    const snapshotKind = useDataStore((s) => s.snapshotKind);
    const dataCore = useDataStore((s) => s.data);
    const season26Data = useDataStore((s) => s.season26Data);
    const atMet = useDataStore((s) => s.atMet);
    const atPerfs = useDataStore((s) => s.atPerfs);
    const season26Perfs = useDataStore((s) => s.season26Perfs);
    const pRaw = React.useMemo(
      () => ({ "all-time": atPerfs, "2026": season26Perfs }),
      [atPerfs, season26Perfs],
    );
    const teamsAggregated = useDataStore((s) => s.teamsAggregated);
    const { settersWithImpact, setterMet } = useSettersDerived();

    const dataContext = React.useMemo<ASRDataContext>(
      () =>
        ({
          data: dataCore,
          season26Data,
          atMet,
          pRaw,
          teamsAggregated,
          settersWithImpact,
          setterMet,
          masterSkillList: EMPTY_SKILL_LIST,
          cMet: EMPTY_OBJ,
          isLoading,
          isDirectoryOnly: snapshotKind === "directory",
        }) as ASRDataContext,
      [
        dataCore,
        season26Data,
        atMet,
        pRaw,
        teamsAggregated,
        settersWithImpact,
        setterMet,
        isLoading,
        snapshotKind,
      ],
    );

    return (
      <TeamDetails
        team={team}
        dataContext={dataContext}
        onEntityClick={onEntityClick}
        theme={theme}
        initialMode={initialMode}
      />
    );
  },
);

interface RegionInspectorContainerProps {
  region: { name?: string; flag?: string; [key: string]: unknown };
  onEntityClick: (type: string, data: Record<string, unknown>) => void;
  theme: "light" | "dark";
}

const RegionInspectorContainer = React.memo(
  ({ region, onEntityClick, theme }: RegionInspectorContainerProps) => {
    const snapshotKind = useDataStore((s) => s.snapshotKind);
    const dataCore = useDataStore((s) => s.data);
    const season26Data = useDataStore((s) => s.season26Data);
    const atMet = useDataStore((s) => s.atMet);
    const masterSkillList = useDataStore((s) => s.masterSkillList);
    const skillRecords_M_AT = useDataStore((s) => s.skillRecords_M_AT);
    const skillRecords_F_AT = useDataStore((s) => s.skillRecords_F_AT);
    const skillRecords_M_2026 = useDataStore((s) => s.skillRecords_M_2026);
    const skillRecords_F_2026 = useDataStore((s) => s.skillRecords_F_2026);
    const { setterMet } = useSettersDerived();

    const dataContext = React.useMemo<ASRDataContext>(
      () =>
        ({
          data: dataCore,
          season26Data,
          atMet,
          setterMet,
          masterSkillList,
          skillRecords_M_AT,
          skillRecords_F_AT,
          skillRecords_M_2026,
          skillRecords_F_2026,
          cMet: EMPTY_OBJ,
          isDirectoryOnly: snapshotKind === "directory",
        }) as ASRDataContext,
      [
        dataCore,
        season26Data,
        atMet,
        setterMet,
        masterSkillList,
        skillRecords_M_AT,
        skillRecords_F_AT,
        skillRecords_M_2026,
        skillRecords_F_2026,
        snapshotKind,
      ],
    );

    return (
      <RegionDetails
        region={region}
        dataContext={dataContext}
        onEntityClick={onEntityClick}
        theme={theme}
      />
    );
  },
);

interface InspectorBodyProps {
  type: string;
  data?: Record<string, unknown>;
  item?: Record<string, unknown>;
  options?: Record<string, unknown>;
  onEntityClick: (type: string, data: Record<string, unknown>) => void;
  theme: "light" | "dark";
  initialMode?: "all-time" | "2026";
  isNotFound?: boolean;
  requestedId?: string;
}

export const InspectorBody = React.memo(
  ({
    type,
    data,
    item,
    options,
    onEntityClick,
    theme,
    initialMode,
    isNotFound,
    requestedId,
  }: InspectorBodyProps) => {
    const isHydrating = useDataStore(
      (s) =>
        s.isLoading &&
        (!s.data || s.data.length === 0) &&
        (!s.masterSkillList || s.masterSkillList.length === 0),
    );

    const finalData = (data || item || {}) as Record<string, unknown>;
    const rawMode = initialMode || options?.initialMode;
    const finalMode: "all-time" | "2026" | undefined =
      rawMode === "all-time" || rawMode === "2026" ? rawMode : undefined;

    if (isHydrating) {
      return <DetailsSkeleton />;
    }

    if (isNotFound) {
      return (
        <div className="flex flex-col items-center justify-center p-6 sm:p-10 text-center min-h-[60vh]">
          <div
            className={cn(
              "p-8 sm:p-10 w-full max-w-sm rounded-2xl border border-dashed flex flex-col items-center justify-center text-center gap-4 transition-colors",
              theme === "dark"
                ? "bg-white/[0.02] border-white/[0.08]"
                : "bg-black/[0.02] border-black/[0.08]",
            )}
          >
            <div className="w-14 h-14 rounded-full flex items-center justify-center mb-1 bg-black/5 dark:bg-white/5">
              <SearchX size={26} className="text-zinc-500" />
            </div>

            <h2 className="font-display text-lg font-black uppercase tracking-widest theme-text-base">
              {type === "player"
                ? "Player Not Found"
                : type === "challenge"
                  ? "Challenge Not Found"
                  : type === "setter"
                    ? "Setter Not Found"
                    : type === "gym"
                      ? "Gym Not Found"
                      : type === "team"
                        ? "Team Not Found"
                        : "Entity Not Found"}
            </h2>
            <p className="text-[11px] font-mono font-bold uppercase tracking-widest opacity-55 px-2 line-clamp-2 theme-text-muted">
              ID: {requestedId}
            </p>
          </div>
        </div>
      );
    }

    let content: React.ReactNode;
    switch (type) {
      case "player":
        content = (
          <PlayerInspectorContainer
            player={finalData as unknown as PlayerProfile & Record<string, unknown>}
            onEntityClick={onEntityClick}
            theme={theme}
            initialTab="sends"
          />
        );
        break;
      case "setter":
        content = (
          <PlayerInspectorContainer
            player={finalData as unknown as PlayerProfile & Record<string, unknown>}
            onEntityClick={onEntityClick}
            theme={theme}
            initialTab="sets"
          />
        );
        break;
      case "challenge":
        content = (
          <ChallengeInspectorContainer
            challenge={finalData as unknown as SkillData & Record<string, unknown>}
            onEntityClick={onEntityClick}
            theme={theme}
          />
        );
        break;
      case "team":
      case "gym":
        content = (
          <TeamInspectorContainer
            team={finalData as unknown as TeamProfile & Record<string, unknown>}
            onEntityClick={onEntityClick}
            theme={theme}
            initialMode={finalMode}
          />
        );
        break;
      case "region":
        content = (
          <RegionInspectorContainer
            region={finalData as { name?: string; flag?: string; [key: string]: unknown }}
            onEntityClick={onEntityClick}
            theme={theme}
          />
        );
        break;
      case "info":
        content = (
          <div className="p-10 text-center flex flex-col gap-4 items-center justify-center min-h-[50vh]">
            <h2 className="font-display text-xl font-black uppercase tracking-widest theme-text-base">
              {String(finalData?.name || "INFORMATION")}
            </h2>
            <p className="max-w-md mx-auto text-sm opacity-60 theme-text-base">
              Detailed information will be available soon.
            </p>
          </div>
        );
        break;
      default:
        content = (
          <div className="p-10 flex flex-col items-center justify-center min-h-[50vh]">
            <div
              className={cn(
                "p-8 sm:p-10 w-full max-w-sm rounded-2xl border border-dashed flex flex-col items-center justify-center text-center gap-4",
                theme === "dark"
                  ? "bg-white/[0.02] border-white/[0.08]"
                  : "bg-black/[0.02] border-black/[0.08]",
              )}
            >
              <div className="w-14 h-14 rounded-full flex items-center justify-center mb-1 bg-black/5 dark:bg-white/5">
                <AlertCircle size={26} className="text-zinc-500" />
              </div>
              <h2 className="font-display text-lg font-black uppercase tracking-widest theme-text-base">
                NO DATA FOUND
              </h2>
            </div>
          </div>
        );
        break;
    }

    return (
      <React.Suspense fallback={<DetailsSkeleton />}>
        {content}
      </React.Suspense>
    );
  },
);
