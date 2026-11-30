import React, { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import {
  User,
  MapPin,
  Users,
  Trophy,
  ArrowRight,
  Globe,
  Target,
  Flame,
} from "lucide-react";
import { useDataStore } from "../../../store/useDataStore";
import { useAppStore } from "../../../store/useAppStore";
import { CountUp } from "../../common/CountUp";
import { MiniSparkline } from "./MiniSparkline";
import { cn } from "../../../lib/asr-utils";

interface HomeKpiGridProps {
  theme: "light" | "dark";
}

const MISSION_TARGETS = {
  countries: 100,
  players: 1000,
  challenges: 1000,
  sends: 10000,
} as const;

export const HomeKpiGrid = React.memo(({ theme }: HomeKpiGridProps) => {
    const navigate = useNavigate();
    const kpiStats = useDataStore((s) => s.kpiStats);
    const kpiTrends = useDataStore((s) => s.kpiTrends);
    const teamList_gyms_AT = useDataStore((s) => s.teamList_gyms_AT);
    const teamList_teams_AT = useDataStore((s) => s.teamList_teams_AT);
    const playerList_M_AT = useDataStore((s) => s.playerList_M_AT);
    const playerList_F_AT = useDataStore((s) => s.playerList_F_AT);
    const atMet = useDataStore((s) => s.atMet);
    const isLoading = useDataStore((s) => s.isLoading);
    const setTeamCategory = useAppStore((s) => s.setTeamCategory);

    const {
      kpi,
      totalGyms,
      totalTeams,
      playerCountries,
      teamCountries,
      totalCoins,
      runsTrendData,
      countriesTrendData,
      skillsTrendData,
    } = useMemo(() => {
      const kpiData = (kpiStats as Record<string, number>) || {};
      const tGyms = Math.max(teamList_gyms_AT?.length || 0, 1);
      const tTeams = Math.max(teamList_teams_AT?.length || 0, 1);

      const flagRegex = /[\uD83C][\uDDE6-\uDDFF][\uD83C][\uDDE6-\uDDFF]/g;

      const pFlags = new Set<string>();
      [...(playerList_M_AT || []), ...(playerList_F_AT || [])].forEach(
        (p) => {
          if (!p || p.isDivider) return;
          const pRec = p as unknown as Record<string, unknown>;
          [pRec.gymFlag, pRec.townFlag, pRec.region].forEach((f) => {
            if (f) {
              const matches = String(f).match(flagRegex);
              if (matches) matches.forEach((m) => pFlags.add(m));
            }
          });
          if (Array.isArray(p.teams)) {
            p.teams.forEach((t) => {
              const tFlag = typeof t === "object" && t ? (t as { flag?: string }).flag : undefined;
              if (tFlag) {
                const matches = String(tFlag).match(flagRegex);
                if (matches) matches.forEach((m) => pFlags.add(m));
              }
            });
          }
        },
      );

      const tFlags = new Set<string>();
      [...(teamList_teams_AT || []), ...(teamList_gyms_AT || [])].forEach(
        (t) => {
          const tFlag = (t as unknown as { flag?: string })?.flag;
          if (tFlag) {
            const matches = String(tFlag).match(flagRegex);
            if (matches) matches.forEach((m) => tFlags.add(m));
          }
        },
      );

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
        playerCountries: Math.max(pFlags.size, 1),
        teamCountries: Math.max(tFlags.size, 1),
        totalCoins: tCoins,
        runsTrendData: kpiTrends?.sends || [],
        countriesTrendData: kpiTrends?.countries || [],
        skillsTrendData: kpiTrends?.challenges || [],
      };
    }, [
      kpiStats,
      teamList_gyms_AT,
      teamList_teams_AT,
      kpiTrends,
      playerList_M_AT,
      playerList_F_AT,
      atMet,
    ]);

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
        },
        {
          label: "PLAYERS",
          current: playersCount,
          target: MISSION_TARGETS.players,
          barClass: "bg-purple-500",
          textClass: "text-purple-500",
          icon: <User className="w-3.5 h-3.5 text-purple-500" />,
        },
        {
          label: "CHALLENGES",
          current: challengesCount,
          target: MISSION_TARGETS.challenges,
          barClass: "bg-emerald-500",
          textClass: "text-emerald-500",
          icon: <MapPin className="w-3.5 h-3.5 text-emerald-500" />,
        },
        {
          label: "SENDS",
          current: sendsCount,
          target: MISSION_TARGETS.sends,
          barClass: "bg-amber-500",
          textClass: "text-amber-500",
          icon: <Flame className="w-3.5 h-3.5 text-amber-500" />,
        },
      ].map((m) => ({
        ...m,
        pct: Math.min(100, Math.max(0, (m.current / m.target) * 100)),
      }));
    }, [kpi.countries, kpi.players, kpi.challenges, kpi.sends]);

    if (isLoading) {
      return (
        <div className="grid grid-cols-12 gap-4 w-full max-w-4xl mx-auto px-2">
          {[...Array(4)].map((_, i) => (
            <div
              key={i}
              className="col-span-12 sm:col-span-6 bg-black/5 dark:bg-white/5 rounded-3xl p-6 h-[260px] flex flex-col items-center justify-center gap-4 animate-pulse"
            >
              <div className="w-8 h-8 bg-black/10 dark:bg-white/10 rounded-full" />
              <div className="w-20 h-10 bg-black/10 dark:bg-white/10 rounded-lg" />
              <div className="w-16 h-4 bg-black/10 dark:bg-white/10 rounded-full" />
              <div className="w-full h-12 bg-black/10 dark:bg-white/10 rounded-xl mt-4" />
            </div>
          ))}
        </div>
      );
    }

    return (
      <div className="grid grid-cols-12 gap-4 w-full max-w-4xl mx-auto px-2">
        {/* Card 1: PLAYERS & SENDS */}
        <div
          role="button"
          tabIndex={0}
          className="col-span-12 sm:col-span-6 relative overflow-hidden bg-black/5 dark:bg-white/5 rounded-3xl p-6 sm:p-8 backdrop-blur-md flex flex-col items-start text-left cursor-pointer transition-all duration-300 group hover:bg-black/10 dark:hover:bg-white/10 hover:-translate-y-1 active:scale-[0.98] active:bg-black/10 dark:active:bg-white/10 min-h-[220px] outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
          onClick={() => navigate("/players?eventType=all-time&mode=players")}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              navigate("/players?eventType=all-time&mode=players");
            }
          }}
        >
          <div className="absolute inset-x-0 bottom-0 top-1/4 opacity-25 group-hover:opacity-45 pointer-events-none transition-opacity duration-500 flex items-end mask-image-bottom">
            <MiniSparkline data={runsTrendData} stroke="#a855f7" />
          </div>

          <div className="absolute top-0 right-0 p-6 pointer-events-none z-30 transition-transform duration-300 group-hover:scale-110 group-hover:rotate-6 origin-top-right">
            <User className="w-12 h-12 text-purple-500/20 dark:text-purple-500/30 group-hover:text-purple-500/40 transition-colors" />
          </div>

          <div className="flex flex-col items-start gap-1 z-10 w-full relative pt-2">
            <h2 className="text-3xl sm:text-4xl font-display font-black tracking-tighter text-zinc-900 dark:text-white uppercase">
              Players
            </h2>
            <p className="text-sm font-medium text-zinc-500">
              View leaderboards
            </p>
          </div>

          <div className="mt-auto pt-8 w-full flex items-center justify-between z-10 text-xs sm:text-sm text-zinc-400 group-hover:text-zinc-600 dark:group-hover:text-zinc-300 transition-colors">
            <div className="flex flex-col items-start gap-1 sm:gap-2 font-mono font-medium">
              <span className="flex items-baseline gap-1">
                <strong className="text-zinc-900 dark:text-white tabular-nums text-sm sm:text-base">
                  <CountUp end={kpi.players || 0} />
                </strong>{" "}
                PLAYERS
              </span>
              <span className="flex items-baseline gap-1">
                <strong className="text-zinc-900 dark:text-white tabular-nums text-sm sm:text-base">
                  <CountUp end={kpi.sends || 0} />
                </strong>{" "}
                SENDS
              </span>
              <span className="flex items-baseline gap-1">
                <strong className="text-zinc-900 dark:text-white tabular-nums text-sm sm:text-base">
                  <CountUp end={playerCountries || 0} />
                </strong>{" "}
                COUNTRIES
              </span>
            </div>
            <ArrowRight className="w-5 h-5 text-purple-500 opacity-0 -translate-x-4 group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-300" />
          </div>
        </div>

        {/* Card 2: CHALLENGES */}
        <div
          role="button"
          tabIndex={0}
          className="col-span-12 sm:col-span-6 relative overflow-hidden bg-black/5 dark:bg-white/5 rounded-3xl p-6 sm:p-8 backdrop-blur-md flex flex-col items-start text-left cursor-pointer transition-all duration-300 group hover:bg-black/10 dark:hover:bg-white/10 hover:-translate-y-1 active:scale-[0.98] active:bg-black/10 dark:active:bg-white/10 min-h-[220px] outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
          onClick={() => navigate("/challenges")}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              navigate("/challenges");
            }
          }}
        >
          <div className="absolute inset-x-0 bottom-0 top-1/4 opacity-25 group-hover:opacity-45 pointer-events-none transition-opacity duration-500 flex items-end mask-image-bottom">
            <MiniSparkline data={skillsTrendData} stroke="#10b981" />
          </div>

          <div className="absolute top-0 right-0 p-6 pointer-events-none z-30 transition-transform duration-300 group-hover:scale-110 group-hover:rotate-6 origin-top-right">
            <MapPin className="w-12 h-12 text-emerald-500/20 dark:text-emerald-500/30 group-hover:text-emerald-500/40 transition-colors" />
          </div>

          <div className="flex flex-col items-start gap-1 z-10 w-full relative pt-2">
            <h2 className="text-3xl sm:text-4xl font-display font-black tracking-tighter text-zinc-900 dark:text-white uppercase">
              Challenges
            </h2>
            <p className="text-sm font-medium text-zinc-500">
              Explore challenges
            </p>
          </div>

          <div className="mt-auto pt-8 w-full flex items-center justify-between z-10 text-xs sm:text-sm text-zinc-400 group-hover:text-zinc-600 dark:group-hover:text-zinc-300 transition-colors">
            <div className="flex flex-col items-start gap-1 sm:gap-2 font-mono font-medium">
              <span className="flex items-baseline gap-1">
                <strong className="text-zinc-900 dark:text-white tabular-nums text-sm sm:text-base">
                  <CountUp end={kpi.challenges || 0} />
                </strong>{" "}
                CHALLENGES
              </span>
              <span className="flex items-baseline gap-1">
                <strong className="text-zinc-900 dark:text-white tabular-nums text-sm sm:text-base">
                  <CountUp end={kpi.cities || 0} />
                </strong>{" "}
                CITIES
              </span>
              <span className="flex items-baseline gap-1">
                <strong className="text-zinc-900 dark:text-white tabular-nums text-sm sm:text-base">
                  <CountUp end={kpi.countries || 0} />
                </strong>{" "}
                COUNTRIES
              </span>
            </div>
            <ArrowRight className="w-5 h-5 text-emerald-500 opacity-0 -translate-x-4 group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-300" />
          </div>
        </div>

        {/* Card 3: GYMS & TEAMS */}
        <div
          role="button"
          tabIndex={0}
          className="col-span-12 sm:col-span-6 relative overflow-hidden bg-black/5 dark:bg-white/5 rounded-3xl p-6 sm:p-8 backdrop-blur-md flex flex-col items-start text-left cursor-pointer transition-all duration-300 group hover:bg-black/10 dark:hover:bg-white/10 hover:-translate-y-1 active:scale-[0.98] active:bg-black/10 dark:active:bg-white/10 min-h-[220px] outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
          onClick={() => {
            setTeamCategory("gyms");
            navigate("/gyms?eventType=all-time&mode=gyms");
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setTeamCategory("gyms");
              navigate("/gyms?eventType=all-time&mode=gyms");
            }
          }}
        >
          <div className="absolute inset-x-0 bottom-0 top-1/4 opacity-25 group-hover:opacity-45 pointer-events-none transition-opacity duration-500 flex items-end mask-image-bottom">
            <MiniSparkline data={countriesTrendData} stroke="#6366f1" />
          </div>

          <div className="absolute top-0 right-0 p-6 pointer-events-none z-30 transition-transform duration-300 group-hover:scale-110 group-hover:rotate-6 origin-top-right">
            <Users className="w-12 h-12 text-indigo-500/20 dark:text-indigo-500/30 group-hover:text-indigo-500/40 transition-colors" />
          </div>

          <div className="flex flex-col items-start gap-1 z-10 w-full relative pt-2">
            <h2 className="text-3xl sm:text-4xl font-display font-black tracking-tighter text-zinc-900 dark:text-white uppercase">
              Teams
            </h2>
            <p className="text-sm font-medium text-zinc-500">
              Find gyms & teams
            </p>
          </div>

          <div className="mt-auto pt-8 w-full flex items-center justify-between z-10 text-xs sm:text-sm text-zinc-400 group-hover:text-zinc-600 dark:group-hover:text-zinc-300 transition-colors">
            <div className="flex flex-col items-start gap-1 sm:gap-2 font-mono font-medium">
              <span className="flex items-baseline gap-1">
                <strong className="text-zinc-900 dark:text-white tabular-nums text-sm sm:text-base">
                  <CountUp end={totalGyms || 0} />
                </strong>{" "}
                GYMS
              </span>
              <span className="flex items-baseline gap-1">
                <strong className="text-zinc-900 dark:text-white tabular-nums text-sm sm:text-base">
                  <CountUp end={totalTeams || 0} />
                </strong>{" "}
                TEAMS
              </span>
              <span className="flex items-baseline gap-1">
                <strong className="text-zinc-900 dark:text-white tabular-nums text-sm sm:text-base">
                  <CountUp end={teamCountries || 0} />
                </strong>{" "}
                COUNTRIES
              </span>
            </div>
            <ArrowRight className="w-5 h-5 text-indigo-500 opacity-0 -translate-x-4 group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-300" />
          </div>
        </div>

        {/* Card 4: HALL OF FAME */}
        <div
          role="button"
          tabIndex={0}
          className="col-span-12 sm:col-span-6 relative overflow-hidden bg-black/5 dark:bg-white/5 rounded-3xl p-6 sm:p-8 backdrop-blur-md flex flex-col items-start text-left cursor-pointer transition-all duration-300 group hover:bg-black/10 dark:hover:bg-white/10 hover:-translate-y-1 active:scale-[0.98] active:bg-black/10 dark:active:bg-white/10 min-h-[220px] outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
          onClick={() => navigate("/hof")}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              navigate("/hof");
            }
          }}
        >
          <div className="absolute inset-x-0 bottom-0 top-1/4 opacity-20 group-hover:opacity-40 pointer-events-none transition-opacity duration-500 flex items-end mask-image-bottom">
            <div className="w-full h-full border-t border-dashed border-amber-500/20" />
          </div>

          <div className="absolute top-0 right-0 p-6 pointer-events-none z-30 transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-12 origin-top-right">
            <Trophy className="w-12 h-12 text-amber-500/20 dark:text-amber-500/30 group-hover:text-amber-500/40 transition-colors" />
          </div>

          <div className="flex flex-col items-start gap-1 z-10 w-full relative pt-2">
            <h2 className="text-3xl sm:text-4xl font-display font-black tracking-tighter text-zinc-900 dark:text-white uppercase">
              HOF
            </h2>
            <p className="text-sm font-medium text-zinc-500">See ASR legends</p>
          </div>

          <div className="mt-auto pt-8 w-full flex items-center justify-between z-10 text-xs sm:text-sm text-zinc-400 group-hover:text-zinc-600 dark:group-hover:text-zinc-300 transition-colors">
            <div className="flex flex-col items-start gap-1 sm:gap-2 font-mono font-medium">
              <span className="flex items-baseline gap-1">
                <strong className="text-zinc-900 dark:text-white tabular-nums text-sm sm:text-base">
                  <CountUp end={totalCoins || 0} decimals={2} />
                </strong>{" "}
                COINS
              </span>
            </div>
            <ArrowRight className="w-5 h-5 text-amber-500 opacity-0 -translate-x-4 group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-300" />
          </div>
        </div>

        {/* Mission Progress Strip: 100 Countries · 1K Players · 1K Challenges · 10K Sends */}
        <div
          className={cn(
            "col-span-12 rounded-3xl p-5 sm:p-6 border transition-colors",
            theme === "dark"
              ? "bg-white/[0.04] border-white/5"
              : "bg-black/[0.03] border-black/5",
          )}
        >
          <div className="flex items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2">
              <Target className="w-4 h-4 text-purple-500 shrink-0" />
              <span className="text-[11px] font-display font-black uppercase tracking-widest text-zinc-900 dark:text-white">
                Network Mission
              </span>
            </div>
            <span className="text-[10px] font-mono tabular-nums uppercase tracking-widest text-zinc-500">
              100 · 1K · 1K · 10K
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {missionItems.map((m) => (
              <div key={m.label} className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[10px] font-mono tabular-nums">
                  <span className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-300">
                    {m.icon}
                    {m.label}
                  </span>
                  <span className={cn("font-black", m.textClass)}>
                    {m.current.toLocaleString()} / {m.target.toLocaleString()}
                  </span>
                </div>
                <div
                  className={cn(
                    "w-full h-1.5 rounded-full overflow-hidden",
                    theme === "dark" ? "bg-white/10" : "bg-black/10",
                  )}
                >
                  <div
                    className={cn(
                      "h-full rounded-full transition-all duration-700",
                      m.barClass,
                    )}
                    style={{ width: `${Math.max(m.pct, m.current > 0 ? 2 : 0)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  });
