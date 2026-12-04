import { useMemo, useState } from "react";
import { X } from "lucide-react";
import { cn, normalizeForSearch, normalizeName } from "../../../lib/asr-utils";
import { rankTextMatch, type PersonSuggestion } from "./types";

interface PersonAutocompleteInputProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  onSelectPerson?: (person: PersonSuggestion) => void;
  people: PersonSuggestion[];
  placeholder: string;
  ariaLabel?: string;
  multi?: boolean;
  isDark: boolean;
  inputCls: string;
  showClear?: boolean;
}

export function PersonAutocompleteInput({
  id,
  value,
  onChange,
  onSelectPerson,
  people,
  placeholder,
  ariaLabel,
  multi = false,
  isDark,
  inputCls,
  showClear = true,
}: PersonAutocompleteInputProps) {
  const [open, setOpen] = useState(false);

  const activeToken = useMemo(() => {
    if (!multi) return value.trim();
    const parts = value.split(",");
    return (parts[parts.length - 1] || "").trim();
  }, [value, multi]);

  const matches = useMemo<PersonSuggestion[]>(() => {
    const q = normalizeForSearch(activeToken);
    if (!q || q.length < 1) return [];

    const existingKeys = multi
      ? new Set(
          value
            .split(",")
            .slice(0, -1)
            .map((s) => normalizeName(s))
            .filter(Boolean),
        )
      : new Set<string>();

    if (!multi) {
      const normExact = normalizeName(activeToken);
      if (people.some((p) => p.key === normExact)) return [];
    }

    return people
      .filter((p) => !existingKeys.has(p.key) && p.searchKey.includes(q))
      .sort((a, b) => {
        const rel = rankTextMatch(a.name, q) - rankTextMatch(b.name, q);
        if (rel !== 0) return rel;
        return b.weight - a.weight;
      })
      .slice(0, 5);
  }, [activeToken, multi, value, people]);

  const handleSelect = (person: PersonSuggestion) => {
    if (multi) {
      const parts = value
        .split(",")
        .slice(0, -1)
        .map((s) => s.trim())
        .filter(Boolean);
      parts.push(person.name);
      onChange(parts.join(", "));
    } else {
      onChange(person.name);
    }
    onSelectPerson?.(person);
    setOpen(false);
  };

  const hasClear = showClear && value.trim().length > 0;

  return (
    <div className="relative">
      <div className="relative">
        <input
          id={id}
          type="text"
          value={value}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 160)}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
          }}
          placeholder={placeholder}
          aria-label={ariaLabel}
          autoComplete="off"
          className={cn(inputCls, hasClear && "pr-10")}
        />
        {hasClear && (
          <button
            type="button"
            onClick={() => {
              onChange("");
              setOpen(true);
            }}
            aria-label={`Clear ${ariaLabel || "name"}`}
            className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center opacity-55 hover:opacity-100 cursor-pointer"
          >
            <X size={15} />
          </button>
        )}
      </div>

      {open && matches.length > 0 && (
        <div
          className={cn(
            "mt-1 rounded-xl border divide-y overflow-hidden",
            isDark
              ? "bg-[#09090d] border-white/[0.1] divide-white/[0.06]"
              : "bg-white border-black/[0.1] divide-black/[0.06]",
          )}
        >
          {matches.map((p) => (
            <button
              key={p.key}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleSelect(p)}
              className={cn(
                "w-full min-h-[44px] px-3 py-1.5 flex items-center justify-between gap-2 text-left cursor-pointer",
                isDark ? "hover:bg-white/[0.05]" : "hover:bg-black/[0.03]",
              )}
            >
              <span className="font-semibold text-xs truncate">
                {p.region ? `${p.region} ` : ""}
                {p.name}
              </span>
              <span className="font-mono text-[10px] opacity-60 shrink-0 tabular-nums">
                {p.subtitle}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
