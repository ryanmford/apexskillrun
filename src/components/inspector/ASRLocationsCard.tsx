import React, { useMemo, useState } from "react";
import {
  Globe,
  MapPin,
  Map as MapIcon,
  X,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { cn, resolveCountryEntities } from "../../lib/asr-utils";

interface LocationItem {
  challenge?: string;
  label?: string;
  name?: string;
  country?: string;
  city?: string;
  flag?: string;
  date?: string;
  dateSet?: string;
}

interface ASRLocationsCardProps {
  items: ReadonlyArray<LocationItem>;
  cMet?: Record<string, LocationItem>;
  mode: "sends" | "sets";
  theme: "light" | "dark";
  selectedCountry: string | null;
  selectedCity: string | null;
  onSelectFilter: (country: string | null, city: string | null) => void;
  onOpenMap?: (country?: string | null, city?: string | null) => void;
  defaultExpanded?: boolean;
  onClose?: () => void;
}

interface CountryAgg {
  country: string;
  flag: string;
  count: number;
}

interface CityAgg {
  city: string;
  country: string;
  flag: string;
  count: number;
}

function resolveItemLocation(
  item: LocationItem,
  cMet?: Record<string, LocationItem>,
) {
  const key = String(
    item?.challenge || item?.label || item?.name || "",
  ).toUpperCase();
  const meta: LocationItem = (key && cMet?.[key]) || item || {};
  const rawCountry = String(item?.country || meta?.country || "").trim();
  const rawCity = String(item?.city || meta?.city || "").trim();
  const rawFlag = String(item?.flag || meta?.flag || "").trim();
  const resolved = resolveCountryEntities(rawCountry, rawFlag)[0];
  const country = resolved?.key || "";
  const city =
    rawCity && rawCity.toUpperCase() !== "UNKNOWN" ? rawCity.toUpperCase() : "";
  const flag = resolved?.flag || "";

  return { country, city, flag };
}

export const ASRLocationsCard = React.memo(
  ({
    items,
    cMet,
    mode,
    theme,
    selectedCountry,
    selectedCity,
    onSelectFilter,
    onOpenMap,
    defaultExpanded = true,
    onClose,
  }: ASRLocationsCardProps) => {
    const [isExpanded, setIsExpanded] = useState(defaultExpanded);
    const [showAllCities, setShowAllCities] = useState(false);

    const { countries, cities } = useMemo(() => {
      const countryMap = new Map<string, CountryAgg>();
      const cityMap = new Map<string, CityAgg>();

      for (const item of items || []) {
        const { country, city, flag } = resolveItemLocation(item, cMet);
        if (country) {
          const prev = countryMap.get(country);
          if (prev) {
            prev.count++;
            if (!prev.flag && flag) prev.flag = flag;
          } else {
            countryMap.set(country, { country, flag, count: 1 });
          }
        }
        if (city) {
          const cityKey = `${city}||${country}`;
          const prev = cityMap.get(cityKey);
          if (prev) {
            prev.count++;
            if (!prev.flag && flag) prev.flag = flag;
          } else {
            cityMap.set(cityKey, {
              city,
              country,
              flag,
              count: 1,
            });
          }
        }
      }

      const sortedCountries = Array.from(countryMap.values()).sort(
        (a, b) => b.count - a.count || a.country.localeCompare(b.country),
      );
      const sortedCities = Array.from(cityMap.values()).sort(
        (a, b) => b.count - a.count || a.city.localeCompare(b.city),
      );

      return { countries: sortedCountries, cities: sortedCities };
    }, [items, cMet]);

    const filteredCities = useMemo(() => {
      if (!selectedCountry) return cities;
      return cities.filter((c) => c.country === selectedCountry);
    }, [cities, selectedCountry]);

    const hasFilter = Boolean(selectedCountry || selectedCity);

    // Auto-hide when <= 1 city and <= 1 country inline; when explicitly toggled (onClose), only hide if zero locations exist
    if (
      !hasFilter &&
      (onClose
        ? countries.length === 0 && cities.length === 0
        : countries.length <= 1 && cities.length <= 1)
    ) {
      return null;
    }

    const open = onClose ? true : isExpanded || hasFilter;
    const visibleCities = showAllCities
      ? filteredCities
      : filteredCities.slice(0, 6);
    const isDark = theme === "dark";

    return (
      <div
        className={cn(
          "rounded-2xl border overflow-hidden transition-colors",
          isDark
            ? "bg-[#050507] text-zinc-100 border-white/[0.08]"
            : "bg-white text-zinc-900 border-black/[0.08]",
        )}
      >
        <div className="flex items-center justify-between gap-2 px-3.5 py-2 min-h-[46px]">
          <button
            type="button"
            onClick={() => (onClose ? onClose() : setIsExpanded((v) => !v))}
            aria-expanded={open}
            className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-lg py-1"
          >
            <Globe size={14} className="text-blue-500 shrink-0" />
            <span
              className={cn(
                "font-display text-[11px] font-black uppercase tracking-widest shrink-0",
                isDark ? "text-zinc-100" : "text-zinc-900",
              )}
            >
              {mode === "sets" ? "LOCATIONS" : "LOCATIONS"}
            </span>
            {!open && (
              <span className="font-mono tabular-nums text-[10px] font-bold text-zinc-500 truncate">
                {cities.length} {cities.length === 1 ? "CITY" : "CITIES"}{" "}
                <span aria-hidden="true" className="opacity-60">
                  /
                </span>{" "}
                {countries.length}{" "}
                {countries.length === 1 ? "COUNTRY" : "COUNTRIES"}
              </span>
            )}
            {open ? (
              <ChevronUp size={14} className="text-zinc-500 shrink-0 ml-auto" />
            ) : (
              <ChevronDown size={14} className="text-zinc-500 shrink-0 ml-auto" />
            )}
          </button>

          {hasFilter && (
            <button
              type="button"
              onClick={() => onSelectFilter(null, null)}
              className={cn(
                "relative inline-flex items-center gap-1 px-2.5 min-h-[32px] after:content-[''] after:absolute after:-inset-y-1.5 after:-inset-x-1 rounded-lg border text-[10px] font-black uppercase tracking-wider transition-colors active:scale-95 cursor-pointer shrink-0",
                isDark
                  ? "border-white/[0.12] text-zinc-200 hover:bg-white/[0.08]"
                  : "border-black/[0.12] text-zinc-700 hover:bg-black/[0.05]",
              )}
            >
              <X size={11} />
              <span>CLEAR</span>
            </button>
          )}
        </div>

        {open && (
          <div
            className={cn(
              "px-3.5 pb-3.5 pt-3 border-t flex flex-col gap-3",
              isDark ? "border-white/[0.06]" : "border-black/[0.06]",
            )}
          >
            {countries.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <div className="px-0.5 text-[10px] font-mono font-bold uppercase tracking-widest text-zinc-500 tabular-nums">
                  {countries.length}{" "}
                  {countries.length === 1 ? "COUNTRY" : "COUNTRIES"}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                {countries.map((c) => {
                  const isSelected = selectedCountry === c.country && !selectedCity;
                  return (
                    <button
                      key={c.country}
                      type="button"
                      title={c.country}
                      onClick={() =>
                        onSelectFilter(
                          selectedCountry === c.country && !selectedCity
                            ? null
                            : c.country,
                          null,
                        )
                      }
                      className={cn(
                        "flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border text-left transition-colors active:scale-[0.98] min-w-0 cursor-pointer",
                        isSelected
                          ? "bg-blue-600 border-blue-500 text-white"
                          : isDark
                            ? "bg-white/[0.03] border-white/[0.08] text-zinc-200 hover:border-white/20"
                            : "bg-black/[0.02] border-black/[0.08] text-zinc-800 hover:border-black/20",
                      )}
                    >
                      <span className="min-w-0 flex items-center gap-1.5 text-[11px] font-black uppercase tracking-tight">
                        {c.flag && (
                          <span className="text-xs leading-none shrink-0">
                            {c.flag}
                          </span>
                        )}
                        <span className="truncate">{c.country}</span>
                      </span>
                      <span
                        className={cn(
                          "font-mono tabular-nums text-xs font-black shrink-0",
                          isSelected ? "text-blue-100" : "opacity-55",
                        )}
                      >
                        {c.count}
                      </span>
                    </button>
                  );
                })}
                </div>
              </div>
            )}

            {visibleCities.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <div className="px-0.5 text-[10px] font-mono font-bold uppercase tracking-widest text-zinc-500 tabular-nums">
                  {filteredCities.length}{" "}
                  {filteredCities.length === 1 ? "CITY" : "CITIES"}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                {visibleCities.map((c) => {
                  const isSelected =
                    selectedCity === c.city &&
                    (!selectedCountry || selectedCountry === c.country);
                  return (
                    <button
                      key={`${c.city}||${c.country}`}
                      type="button"
                      title={c.city}
                      onClick={() =>
                        onSelectFilter(
                          isSelected ? null : c.country || null,
                          isSelected ? null : c.city,
                        )
                      }
                      className={cn(
                        "flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border text-left transition-colors active:scale-[0.98] min-w-0 cursor-pointer",
                        isSelected
                          ? "bg-blue-600/15 border-blue-500 text-blue-500"
                          : isDark
                            ? "bg-white/[0.02] border-white/[0.06] hover:border-white/15 text-zinc-200"
                            : "bg-black/[0.02] border-black/[0.06] hover:border-black/15 text-zinc-800",
                      )}
                    >
                      <span className="min-w-0 flex items-center gap-1.5 text-[11px] font-black uppercase tracking-tight">
                        {c.flag ? (
                          <span className="text-xs leading-none shrink-0">
                            {c.flag}
                          </span>
                        ) : (
                          <MapPin size={10} className="shrink-0 opacity-60" />
                        )}
                        <span className="truncate">{c.city}</span>
                      </span>
                      <span className="font-mono tabular-nums text-xs font-black shrink-0">
                        {c.count}
                      </span>
                    </button>
                  );
                })}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-0.5">
              {filteredCities.length > 6 ? (
                <button
                  type="button"
                  onClick={() => setShowAllCities((v) => !v)}
                  className={cn(
                    "inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-widest opacity-65 hover:opacity-100 transition-opacity cursor-pointer",
                    isDark ? "text-zinc-300" : "text-zinc-700",
                  )}
                >
                  {showAllCities ? (
                    <>
                      <ChevronUp size={12} />
                      <span>SHOW FEWER</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown size={12} />
                      <span>ALL {filteredCities.length} CITIES</span>
                    </>
                  )}
                </button>
              ) : (
                <span />
              )}

              {onOpenMap && (
                <button
                  type="button"
                  onClick={() => onOpenMap(selectedCountry, selectedCity)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[10px] font-black uppercase tracking-wider transition-colors active:scale-95 cursor-pointer"
                >
                  <MapIcon size={11} strokeWidth={2.5} />
                  <span>VIEW ON MAP</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    );
  },
);
