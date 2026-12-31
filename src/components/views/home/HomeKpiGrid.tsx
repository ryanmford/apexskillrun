import React, { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  User,
  MapPin,
  ArrowRight,
  Globe,
  Target,
  CheckCircle2,
} from "lucide-react";
import { useDataStore } from "../../../store/useDataStore";
import { useAppStore } from "../../../store/useAppStore";
import { useOnlineStatus } from "../../../hooks/useOnlineStatus";
import { CountUp } from "../../common/CountUp";
import { InspectorSegmentedControl } from "../../common/ASRPrimitives";
import { cn } from "../../../lib/asr-utils";

interface HomeKpiGridProps {
  theme: "light" | "dark";
}

type NetworkTab = "mission" | "stats";

const NETWORK_TABS: ReadonlyArray<{ value: NetworkTab; label: string }> = [
  { value: "mission", label: "MISSION" },
  { value: "stats", label: "ALL STATS" },
];

const MISSION_TARGETS = {
  countries: 100,
  players: 1000,
  challenges: 1000,
  sends: 10000,
} as const;

function formatCompactMissionTarget(target: number): string {
  return target >= 1000 ? `${target / 1000}K` : target.toLocaleString();
}

export const HomeKpiGrid = React.memo(({ theme }: HomeKpiGridProps) => {
  const isDark = theme === "dark";
  const isOnline = useOnlineStatus();
  const navigate = useNavigate();
  const kpiStats = useDataStore((s) => s.kpiStats);
  const teamList_gyms_AT = useDataStore((s) => s.teamList_gyms_AT);
  const teamList_teams_AT = useDataStore((s) => s.teamList_teams_AT);
  const atMet = useDataStore((s) => s.atMet);
  const isLoading = useDataStore((s) => s.isLoading);
  const setTeamCategory = useAppStore((s) => s.setTeamCategory);

  const [tab, setTab] = useState<NetworkTab>("mission");

  const { kpi, totalGyms, totalTeams, totalCoins } = useMemo(() => {
    const kpiData = (kpiStats as Record<string, number>) || {};
    const tGyms = Math.max(teamList_gyms_AT?.length || 0, 0);
    const tTeams = Math.max(teamList_teams_AT?.length || 0, 0);

    let tCoins = 0;
    if (atMet) {
      Object.values(atMet).forEach((p) => {
        tCoins += Number(p?.contributionScore || 0);
      });
    }

    return {
      kpi: kpiData,
      totalGyms: tGyms,
      totalTeams: tTeams,
      totalCoins: tCoins,
    };
  }, [kpiStats, teamList_gyms_AT, teamList_teams_AT, atMet]);

  const missionItems = useMemo(() => {
    const countriesCount = Number(kpi.countries || 0);
    const playersCount = Number(kpi.players || 0);
    const challengesCount = Number(kpi.challenges || 0);
    const sendsCount = Number(kpi.sends || 0);

    return [
      {
        label: "COUNTRIES",
        current: countriesCount,
        target: MISSION_TARGETS.countries,
        barClass: "bg-indigo-500",
        textClass: "text-indigo-500",
        icon: <Globe className="w-3.5 h-3.5 text-indigo-500" />,
        to: "/challenges",
      },
      {
        label: "PLAYERS",
        current: playersCount,
        target: MISSION_TARGETS.players,
        barClass: "bg-blue-500",
        textClass: "text-blue-500",
        icon: <User className="w-3.5 h-3.5 text-blue-500" />,
        to: "/rankings",
      },
      {
        label: "CHALLENGES",
        current: challengesCount,
        target: MISSION_TARGETS.challenges,
        barClass: "bg-emerald-500",
        textClass: "text-emerald-500",
        icon: <MapPin className="w-3.5 h-3.5 text-emerald-500" />,
        to: "/challenges",
      },
      {
        label: "SENDS",
        current: sendsCount,
        target: MISSION_TARGETS.sends,
        barClass: "bg-amber-500",
        textClass: "text-amber-500",
        icon: <CheckCircle2 className="w-3.5 h-3.5 text-amber-500" />,
        to: "/rankings",
      },
    ].map((m) => ({
      ...m,
      targetLabel: formatCompactMissionTarget(m.target),
      pct: Math.min(100, Math.max(0, (m.current / m.target) * 100)),
    }));
  }, [kpi.countries, kpi.players, kpi.challenges, kpi.sends]);

  const showSkeleton = isLoading && isOnline && !kpiStats;

  if (showSkeleton) {
    return (
      <div className="w-full max-w-4xl mx-auto px-2">
        <div
          className={cn(
            "rounded-2xl border p-4 h-[172px] animate-pulse",
            isDark
              ? "bg-zinc-950/70 border-white/[0.08]"
              : "bg-white border-black/[0.08]",
          )}
        />
      </div>
    );
  }

  const allStatCells: Array<{
    label: string;
    value: number;
    decimals?: number;
    onClick: () => void;
  }> = [
    {
      label: "PLAYERS",
      value: Number(kpi.players || 0),
      onClick: () => navigate("/rankings"),
    },
    {
      label: "SENDS",
      value: Number(kpi.sends || 0),
      onClick: () => navigate("/rankings"),
    },
    {
      label: "CHALLENGES",
      value: Number(kpi.challenges || 0),
      onClick: () => navigate("/challenges"),
    },
    {
      label: "CITIES",
      value: Number(kpi.cities || 0),
      onClick: () => navigate("/challenges"),
    },
    {
      label: "COUNTRIES",
      value: Number(kpi.countries || 0),
      onClick: () => navigate("/challenges"),
    },
    {
      label: "TEAMS",
      value: totalTeams,
      onClick: () => {
        setTeamCategory("teams");
        navigate("/rankings?mode=teams");
      },
    },
    {
      label: "GYMS",
      value: totalGyms,
      onClick: () => {
        setTeamCategory("gyms");
        navigate("/rankings?mode=teams&teamType=gyms");
      },
    },
    {
      label: "COINS",
      value: totalCoins,
      decimals: 2,
      onClick: () => navigate("/rankings?mode=hof"),
    },
  ];

  return (
    <section
      aria-label="Global Network"
      className="w-full max-w-4xl mx-auto px-2"
    >
      <div
        className={cn(
          "rounded-2xl border p-3.5 sm:p-4 flex flex-col gap-3 transition-colors",
          isDark
            ? "bg-zinc-950/70 border-white/[0.08]"
            : "bg-white border-black/[0.08]",
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Target className="w-4 h-4 text-blue-500 shrink-0" />
            <div className="flex flex-col min-w-0">
              <span className="text-[11px] font-display font-black uppercase tracking-widest text-zinc-900 dark:text-white">
                Global Network
              </span>
              <span className="text-[10px] font-mono tabular-nums uppercase tracking-wider text-zinc-500 truncate">
                100 Countries / 1K Players / 1K Challenges / 10K Sends
              </span>
            </div>
          </div>

          <InspectorSegmentedControl
            options={NETWORK_TABS}
            value={tab}
            onChange={setTab}
            theme={theme}
            ariaLabel="Global network stats mode"
            size="sm"
          />
        </div>

        {tab === "mission" ? (
          <div className="flex flex-col gap-2.5">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
              {missionItems.map((m) => (
                <button
                  key={m.label}
                  type="button"
                  onClick={() => navigate(m.to)}
                  className={cn(
                    "min-h-[44px] flex flex-col justify-center gap-1.5 text-left rounded-xl p-2 -m-1 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                    isDark ? "hover:bg-white/[0.04]" : "hover:bg-black/[0.03]",
                  )}
                >
                  <div className="flex items-center justify-between gap-1 text-[9.5px] sm:text-[10px] font-mono tabular-nums w-full">
                    <span className="flex items-center gap-1 min-w-0 font-bold uppercase tracking-normal sm:tracking-wider text-zinc-600 dark:text-zinc-300">
                      {m.icon}
                      <span>{m.label}</span>
                    </span>
                    <span className={cn("font-black shrink-0", m.textClass)}>
                      {m.current.toLocaleString()} OF {m.targetLabel}
                    </span>
                  </div>
                  <div
                    className={cn(
                      "w-full h-1.5 rounded-full overflow-hidden",
                      isDark ? "bg-white/10" : "bg-black/10",
                    )}
                  >
                    <div
                      className={cn(
                        "h-full rounded-full transition-all duration-700",
                        m.barClass,
                      )}
                      style={{
                        width: `${Math.max(m.pct, m.current > 0 ? 2 : 0)}%`,
                      }}
                    />
                  </div>
                </button>
              ))}
            </div>

            <div
              className={cn(
                "pt-2.5 border-t flex flex-wrap items-center justify-between gap-2",
                isDark ? "border-white/[0.06]" : "border-black/[0.06]",
              )}
            >
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                {[
                  {
                    label: `${totalTeams} Teams`,
                    onClick: () => {
                      setTeamCategory("teams");
                      navigate("/rankings?mode=teams");
                    },
                  },
                  {
                    label: `${totalGyms} Gyms`,
                    onClick: () => {
                      setTeamCategory("gyms");
                      navigate("/rankings?mode=teams&teamType=gyms");
                    },
                  },
                  {
                    label: "Setters",
                    onClick: () => navigate("/rankings?mode=setters"),
                  },
                  {
                    label: "Hall of Fame",
                    onClick: () => navigate("/rankings?mode=hof"),
                  },
                ].map((link) => (
                  <button
                    key={link.label}
                    type="button"
                    onClick={link.onClick}
                    className={cn(
                      "min-h-[44px] sm:min-h-[32px] px-2.5 rounded-lg border text-[10px] font-mono font-black uppercase tracking-wider inline-flex items-center gap-1 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap",
                      isDark
                        ? "border-white/[0.08] bg-white/[0.02] text-zinc-300 hover:text-white hover:bg-white/[0.06]"
                        : "border-black/[0.08] bg-zinc-50 text-zinc-700 hover:text-zinc-950 hover:bg-zinc-100",
                    )}
                  >
                    <span>{link.label}</span>
                    <ArrowRight size={11} className="opacity-60" />
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {allStatCells.map((cell) => (
              <button
                key={cell.label}
                type="button"
                onClick={cell.onClick}
                className={cn(
                  "min-h-[60px] px-3 py-2.5 rounded-xl border flex flex-col items-start justify-between text-left transition-colors cursor-pointer group outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                  isDark
                    ? "bg-white/[0.02] border-white/[0.07] hover:border-blue-500/40 hover:bg-white/[0.04]"
                    : "bg-zinc-50/80 border-black/[0.07] hover:border-blue-500/40 hover:bg-zinc-100/80",
                )}
              >
                <div className="w-full flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-zinc-500">
                  <span>{cell.label}</span>
                  <ArrowRight
                    size={12}
                    className="opacity-40 group-hover:opacity-100 group-hover:text-blue-500 transition-opacity"
                  />
                </div>
                <span className="mt-1 font-mono tabular-nums text-base sm:text-lg font-black text-zinc-900 dark:text-white">
                  <CountUp
                    end={cell.value}
                    decimals={cell.decimals}
                    immediate
                    sessionKey={`home-all-stats:${cell.label}`}
                  />
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
});
