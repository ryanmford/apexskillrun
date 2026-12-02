import React, { useMemo } from "react";
import {
  cn,
  fixCountryEntity,
  formatFlagsWithSpace,
  trackEvent,
  formatYYYYMMDD,
  parseCalendarDate,
} from "../../lib/asr-utils";
import { Trophy, Calendar, Play } from "lucide-react";
import { useAppNavigation } from "../../hooks/useDerivedData";
import { useAppStore } from "../../store/useAppStore";

interface ChampionSendInput {
  num?: number;
  time?: number;
  gender?: string;
  date?: string | null;
  pKey?: string;
  athlete?: string;
  country?: string;
  flag?: string;
  videoUrl?: string;
  demoVideo?: string;
  isInterim?: boolean;
}

interface ChampionEntry {
  time: number;
  date: string;
  dateMs: number;
  pKey?: string;
  athlete: string;
  country?: string;
  flag?: string;
  videoUrl?: string;
  isInterim?: boolean;
  daysHeld: number;
}

interface ChampionsProps {
  sends: ChampionSendInput[];
  theme: "light" | "dark";
}

function computeChampions(
  sends: ChampionSendInput[],
  genderFilter: string,
): ChampionEntry[] {
  const valid = sends
    .filter((r) => {
      const timeVal = typeof r.num === "number" ? r.num : r.time;
      return Boolean(timeVal && timeVal > 0 && r.gender === genderFilter);
    })
    .map((r) => {
      const timeVal = (typeof r.num === "number" ? r.num : r.time) ?? 0;
      const validDate = r.date ? parseCalendarDate(r.date) : null;
      return {
        ...r,
        timeVal,
        dateMs: validDate ? validDate.getTime() : 0,
        dateStr: validDate ? formatYYYYMMDD(validDate) : "Unknown Date",
      };
    })
    .sort((a, b) => a.dateMs - b.dateMs);

  if (valid.length === 0) return [];

  let currentWR = Infinity;
  const wrs: ChampionEntry[] = [];

  for (const send of valid) {
    if (send.timeVal < currentWR) {
      currentWR = send.timeVal;
      const dateStr = send.dateStr;
      const entry: ChampionEntry = {
        time: send.timeVal,
        date: dateStr,
        dateMs: send.dateMs,
        pKey: send.pKey,
        athlete: send.athlete || send.pKey || "Unknown",
        country: send.country,
        flag: send.flag,
        videoUrl: send.videoUrl || send.demoVideo,
        isInterim: send.isInterim,
        daysHeld: 0,
      };
      if (wrs.length > 0 && wrs[wrs.length - 1].date === dateStr) {
        wrs[wrs.length - 1] = entry;
      } else {
        wrs.push(entry);
      }
    }
  }

  for (let i = 0; i < wrs.length; i++) {
    const currentDataMs = wrs[i].dateMs;
    const nextDateMs = i < wrs.length - 1 ? wrs[i + 1].dateMs : Date.now();
    if (currentDataMs === 0 || nextDateMs === 0) {
      wrs[i].daysHeld = 0;
    } else {
      const diffMs = nextDateMs - currentDataMs;
      wrs[i].daysHeld = Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
    }
  }

  return wrs.reverse();
}

export const SkillChampions = ({ sends, theme }: ChampionsProps) => {
  const { navigateToEntity } = useAppNavigation();
  const openVideo = useAppStore((s) => s.openVideo);
  const isDark = theme === "dark";

  const mensChamps = useMemo(() => computeChampions(sends, "M"), [sends]);
  const womensChamps = useMemo(() => computeChampions(sends, "F"), [sends]);

  if (mensChamps.length === 0 && womensChamps.length === 0) {
    return (
      <div
        className={cn(
          "text-center py-6 text-xs font-bold tracking-widest uppercase",
          isDark ? "text-zinc-600" : "text-zinc-400",
        )}
      >
        No Challenge Records Yet
      </div>
    );
  }

  const renderChampsList = (champs: ChampionEntry[], label: string) => {
    if (champs.length === 0) return null;
    const anyVideo = champs.some((c) => Boolean(c.videoUrl));

    return (
      <div className="flex flex-col gap-2">
        <span className="text-[10px] font-black uppercase tracking-[0.18em] text-zinc-500 pl-0.5">
          {label} ({champs.length})
        </span>
        <div
          className={cn(
            "rounded-2xl border overflow-hidden divide-y",
            isDark
              ? "bg-[#050507] border-white/[0.08] divide-white/[0.06]"
              : "bg-white border-black/[0.08] divide-black/[0.06]",
          )}
        >
          {champs.map((champ, i) => {
            const isInteractive = !champ.isInterim;
            return (
              <div
                key={`${champ.athlete}-${champ.date}-${i}`}
                className={cn(
                  "relative group flex items-center justify-between gap-2.5 px-3.5 py-3 transition-colors",
                  isInteractive
                    ? isDark
                      ? "hover:bg-white/[0.04]"
                      : "hover:bg-black/[0.03]"
                    : "opacity-60 grayscale",
                )}
              >
                {isInteractive && (
                  <button
                    type="button"
                    aria-label={`Inspect ${champ.athlete}`}
                    onClick={() =>
                      navigateToEntity("player", {
                        pKey: champ.pKey || champ.athlete,
                        name: champ.athlete,
                      })
                    }
                    className="absolute inset-0 z-0 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-purple-500"
                  />
                )}

                <div className="relative z-10 pointer-events-none flex items-center gap-3 min-w-0 flex-1">
                  <div
                    className={cn(
                      "w-7 h-7 rounded-full flex items-center justify-center shrink-0",
                      i === 0
                        ? "bg-amber-500/15 text-amber-500"
                        : isDark
                          ? "bg-white/[0.05] text-zinc-500"
                          : "bg-black/[0.05] text-zinc-400",
                    )}
                  >
                    <Trophy size={13} />
                  </div>
                  <div className="flex flex-col min-w-0 flex-1">
                    <span
                      className={cn(
                        "font-display font-black text-xs sm:text-sm uppercase tracking-tight truncate",
                        i === 0 ? "theme-text-base" : "theme-text-muted",
                      )}
                    >
                      {(champ.flag || champ.country) && (
                        <span className="mr-1.5 inline-block whitespace-nowrap">
                          {formatFlagsWithSpace(
                            champ.flag ||
                              fixCountryEntity(champ.country || "", "").flag,
                          )}
                        </span>
                      )}
                      {champ.athlete}
                    </span>
                    <span className="text-[10px] font-mono tabular-nums flex items-center flex-wrap gap-1 mt-0.5 text-zinc-500">
                      <Calendar size={10} /> {champ.date}
                      {champ.daysHeld > 0 ? (
                        <span className="opacity-75">
                          · {i === 0 ? "Active" : "Held"} {champ.daysHeld}{" "}
                          {champ.daysHeld === 1 ? "day" : "days"}
                        </span>
                      ) : champ.dateMs > 0 ? (
                        <span className="opacity-75">
                          · {i === 0 ? "Set today" : "< 1 day"}
                        </span>
                      ) : null}
                    </span>
                  </div>
                </div>

                <div className="relative z-10 pointer-events-none flex items-center gap-2 shrink-0">
                  <div className="flex flex-col items-end text-right">
                    <span
                      className={cn(
                        "font-mono font-black text-sm sm:text-base tabular-nums tracking-tight",
                        i === 0
                          ? "text-amber-500"
                          : isDark
                            ? "text-white"
                            : "text-zinc-900",
                      )}
                    >
                      {champ.time.toFixed(2)}
                    </span>
                    <span
                      className={cn(
                        "text-[9px] font-black uppercase tracking-wider",
                        i === 0 ? "text-amber-500/80" : "text-zinc-500",
                      )}
                    >
                      {i === 0 ? "CURRENT" : "FORMER"}
                    </span>
                  </div>

                  {anyVideo && (
                    <div className="w-10 h-10 flex items-center justify-center shrink-0">
                      {champ.videoUrl ? (
                        <button
                          type="button"
                          aria-label={`Watch ${champ.athlete} record video`}
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            trackEvent("outbound_click", {
                              link_url: champ.videoUrl,
                              link_type: "video",
                            });
                            openVideo(
                              champ.videoUrl!,
                              `${champ.athlete} — Record Send`,
                            );
                          }}
                          className={cn(
                            "pointer-events-auto w-10 h-10 rounded-xl flex items-center justify-center transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                            isDark
                              ? "text-zinc-400 hover:text-purple-400 hover:bg-white/[0.08]"
                              : "text-zinc-500 hover:text-purple-600 hover:bg-black/[0.05]",
                          )}
                        >
                          <Play className="w-4 h-4 fill-current" strokeWidth={2.25} />
                        </button>
                      ) : null}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-5 w-full mt-2">
      {renderChampsList(mensChamps, "MEN")}
      {renderChampsList(womensChamps, "WOMEN")}
    </div>
  );
};
