import React from "react";
import { useDataStore } from "../../store/useDataStore";
import { useSettersDerived } from "../../hooks/useDerivedData";
import { useLeaderboards } from "../../hooks/useAppCalculations";
import { DetailsSkeleton } from "../common/Skeletons";
import { cn } from "../../lib/asr-utils";
import { SearchX, AlertCircle } from "lucide-react";
import type {
  ASRDataContext,
  PlayerProfile,
  SkillData,
  TeamProfile,
} from "../../types";

const PlayerDetails = React.lazy(() =>
  import("./PlayerDetails").then((m) => ({ default: m.PlayerDetails })),
);
const SkillDetails = React.lazy(() =>
  import("./SkillDetails").then((m) => ({ default: m.SkillDetails })),
);
const TeamDetails = React.lazy(() =>
  import("./TeamDetails").then((m) => ({ default: m.TeamDetails })),
);
const RegionDetails = React.lazy(() =>
  import("./RegionDetails").then((m) => ({ default: m.RegionDetails })),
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
    const isLoading = useDataStore((s) => s.isLoading);
    const snapshotKind = useDataStore((s) => s.snapshotKind);
    const dataCore = useDataStore((s) => s.data);
    const atPerfs = useDataStore((s) => s.atPerfs);
    const opPerfs = useDataStore((s) => s.opPerfs);
    const season26Perfs = useDataStore((s) => s.season26Perfs);
    const atMet = useDataStore((s) => s.atMet);
    const openData = useDataStore((s) => s.openData);
    const cMet = useDataStore((s) => s.cMet);
    const atRawBest = useDataStore((s) => s.atRawBest);
    const opRawBest = useDataStore((s) => s.opRawBest);
    const lbAT = useDataStore((s) => s.lbAT);
    const lbOpen = useDataStore((s) => s.lbOpen);
    const lbSeason26 = useDataStore((s) => s.lbSeason26);
    const teamsAggregated = useDataStore((s) => s.teamsAggregated);
    const skillRunsHistory = useDataStore((s) => s.skillRunsHistory);
    const masterSkillList = useDataStore((s) => s.masterSkillList);

    const skillRecords_M_AT = useDataStore((s) => s.skillRecords_M_AT);
    const skillRecords_F_AT = useDataStore((s) => s.skillRecords_F_AT);
    const skillRecords_M_OP = useDataStore((s) => s.skillRecords_M_OP);
    const skillRecords_F_OP = useDataStore((s) => s.skillRecords_F_OP);
    const skillRecords_M_2026 = useDataStore((s) => s.skillRecords_M_2026);
    const skillRecords_F_2026 = useDataStore((s) => s.skillRecords_F_2026);

    const { settersWithImpact, setterMet } = useSettersDerived();
    const { pRaw, playerLB_AT, playerLB_OP, playerLB_2026 } = useLeaderboards();
    const season26Data = useDataStore((s) => s.season26Data);

    const dataContext = React.useMemo<ASRDataContext>(
      () => ({
        data: dataCore,
        atPerfs,
        opPerfs,
        season26Perfs,
        atMet,
        openData,
        cMet,
        lbAT,
        lbOpen,
        lbSeason26,
        playerLB_AT,
        playerLB_OP,
        playerLB_2026,
        season26Data,
        setterMet,
        pRaw,
        settersWithImpact,
        atRawBest,
        opRawBest,
        lbAT_Skills: lbAT,
        lbOP_Skills: lbOpen,
        teamsAggregated,
        skillRunsHistory,
        masterSkillList,
        skillRecords_M_AT,
        skillRecords_F_AT,
        skillRecords_M_OP,
        skillRecords_F_OP,
        skillRecords_M_2026,
        skillRecords_F_2026,
        isDirectoryOnly: snapshotKind === "directory",
      }),
      [
        dataCore,
        atPerfs,
        opPerfs,
        season26Perfs,
        atMet,
        openData,
        cMet,
        playerLB_AT,
        playerLB_OP,
        playerLB_2026,
        season26Data,
        setterMet,
        pRaw,
        settersWithImpact,
        atRawBest,
        opRawBest,
        lbAT,
        lbOpen,
        lbSeason26,
        teamsAggregated,
        skillRunsHistory,
        masterSkillList,
        skillRecords_M_AT,
        skillRecords_F_AT,
        skillRecords_M_OP,
        skillRecords_F_OP,
        skillRecords_M_2026,
        skillRecords_F_2026,
        snapshotKind,
      ],
    );

    const finalData = (data || item || {}) as Record<string, unknown>;
    const rawMode = initialMode || options?.initialMode;
    const finalMode: "all-time" | "2026" | undefined =
      rawMode === "all-time" || rawMode === "2026"
        ? rawMode
        : undefined;

    const isHydrating =
      isLoading &&
      (!dataCore || dataCore.length === 0) &&
      (!masterSkillList || masterSkillList.length === 0);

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
          <PlayerDetails
            player={finalData as unknown as PlayerProfile & Record<string, unknown>}
            dataContext={dataContext}
            onEntityClick={onEntityClick}
            theme={theme}
            initialTab="sends"
          />
        );
        break;
      case "setter":
        content = (
          <PlayerDetails
            player={finalData as unknown as PlayerProfile & Record<string, unknown>}
            dataContext={dataContext}
            onEntityClick={onEntityClick}
            theme={theme}
            initialTab="sets"
          />
        );
        break;
      case "challenge":
        content = (
          <SkillDetails
            challenge={finalData as unknown as SkillData & Record<string, unknown>}
            dataContext={dataContext}
            onEntityClick={onEntityClick}
            theme={theme}
          />
        );
        break;
      case "team":
      case "gym":
        content = (
          <TeamDetails
            team={finalData as unknown as TeamProfile & Record<string, unknown>}
            dataContext={dataContext}
            onEntityClick={onEntityClick}
            theme={theme}
            initialMode={finalMode}
          />
        );
        break;
      case "region":
        content = (
          <RegionDetails
            region={finalData as { name?: string; flag?: string; [key: string]: unknown }}
            dataContext={dataContext}
            onEntityClick={onEntityClick}
            theme={theme}
          />
        );
        break;
      case "info":
        content = (
          <div className="p-10 text-center flex flex-col gap-4 items-center justify-center min-h-[50vh]">
            <h2 className="font-display text-xl font-black uppercase tracking-widest">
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
