import { useEffect, useMemo, useRef, useState } from "react";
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
  const [activeIndex, setActiveIndex] = useState(-1);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const blurTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (blurTimerRef.current !== null) {
        window.clearTimeout(blurTimerRef.current);
      }
    };
  }, []);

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

  useEffect(() => {
    setActiveIndex(-1);
  }, [matches.length, activeToken]);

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
    setActiveIndex(-1);
  };

  const hasClear = showClear && value.trim().length > 0;
  const showDropdown = open && matches.length > 0;
  const listboxId = `${id}-listbox`;

  return (
    <div className="relative">
      <div className="relative">
        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          aria-expanded={showDropdown}
          aria-controls={showDropdown ? listboxId : undefined}
          aria-activedescendant={
            showDropdown && activeIndex >= 0 ? `${id}-opt-${activeIndex}` : undefined
          }
          aria-autocomplete="list"
          value={value}
          onFocus={() => setOpen(true)}
          onBlur={() => {
            if (blurTimerRef.current !== null) window.clearTimeout(blurTimerRef.current);
            blurTimerRef.current = window.setTimeout(() => setOpen(false), 160);
          }}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (!showDropdown) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActiveIndex((prev) => (prev + 1) % matches.length);
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActiveIndex((prev) => (prev <= 0 ? matches.length - 1 : prev - 1));
            } else if (e.key === "Enter" && activeIndex >= 0 && matches[activeIndex]) {
              e.preventDefault();
              handleSelect(matches[activeIndex]);
            } else if (e.key === "Escape") {
              e.preventDefault();
              setOpen(false);
              setActiveIndex(-1);
            }
          }}
          placeholder={placeholder}
          aria-label={ariaLabel}
          autoComplete="off"
          className={cn(inputCls, hasClear && "pr-11")}
        />
        {hasClear && (
          <button
            type="button"
            onClick={() => {
              onChange("");
              setOpen(true);
              setActiveIndex(-1);
              inputRef.current?.focus();
            }}
            aria-label={`Clear ${ariaLabel || "name"}`}
            className="absolute right-0 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center opacity-55 hover:opacity-100 cursor-pointer"
          >
            <X size={16} />
          </button>
        )}
      </div>

      {showDropdown && (
        <div
          id={listboxId}
          role="listbox"
          className={cn(
            "mt-1 rounded-xl border divide-y overflow-hidden",
            isDark
              ? "bg-[#09090d] border-white/[0.1] divide-white/[0.06]"
              : "bg-white border-black/[0.1] divide-black/[0.06]",
          )}
        >
          {matches.map((p, idx) => (
            <button
              key={p.key}
              id={`${id}-opt-${idx}`}
              type="button"
              role="option"
              aria-selected={idx === activeIndex}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActiveIndex(idx)}
              onClick={() => handleSelect(p)}
              className={cn(
                "w-full min-h-[44px] px-3 py-1.5 flex items-center justify-between gap-2 text-left cursor-pointer",
                idx === activeIndex
                  ? isDark
                    ? "bg-purple-500/15"
                    : "bg-purple-50"
                  : isDark
                    ? "hover:bg-white/[0.05]"
                    : "hover:bg-black/[0.03]",
              )}
            >
              <span className="font-semibold text-sm truncate">
                {p.region ? `${p.region} ` : ""}
                {p.name}
              </span>
              <span className="font-mono text-xs opacity-65 shrink-0 tabular-nums">
                {p.subtitle}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
