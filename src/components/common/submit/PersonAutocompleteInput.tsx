import { useEffect, useMemo, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { cn, normalizeForSearch, normalizeName } from "../../../lib/asr-utils";
import { parseCommaSeparatedTokens } from "../../../lib/submission-utils";
import { rankTextMatch, type PersonSuggestion } from "./types";

interface PersonAutocompleteInputProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  onSelectPerson?: (person: PersonSuggestion) => void;
  people: PersonSuggestion[];
  placeholder: string;
  addMorePlaceholder?: string;
  ariaLabel?: string;
  multi?: boolean;
  maxNames?: number;
  isDark: boolean;
  inputCls: string;
  showClear?: boolean;
  dropdownPlacement?: "bottom" | "top";
  className?: string;
}

export function dedupePeopleNames(names: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const clean = raw.replace(/,/g, "").replace(/\s+/g, " ").trim();
    if (!clean) continue;
    const key = normalizeName(clean) || clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

export function parseCommittedPeople(raw: string, maxNames: number): string[] {
  if (!raw.trim()) return [];
  const tokens = dedupePeopleNames(parseCommaSeparatedTokens(raw));
  return Number.isFinite(maxNames) ? tokens.slice(0, maxNames) : tokens;
}

export function mergeCommittedPeople(
  committed: string[],
  additions: string[],
  maxNames: number,
): string[] {
  const merged = dedupePeopleNames([...committed, ...additions]);
  return Number.isFinite(maxNames) ? merged.slice(0, maxNames) : merged;
}

export function canAddCustomPersonName(
  rawDraft: string,
  existingKeys: Set<string>,
  people: PersonSuggestion[],
): boolean {
  const clean = rawDraft.replace(/,/g, "").replace(/\s+/g, " ").trim();
  if (clean.length < 2) return false;
  const norm = normalizeName(clean);
  if (!norm || existingKeys.has(norm)) return false;
  return !people.some((p) => p.key === norm);
}

export function PersonAutocompleteInput({
  id,
  value,
  onChange,
  onSelectPerson,
  people,
  placeholder,
  addMorePlaceholder = "+ add another",
  ariaLabel,
  multi = false,
  maxNames,
  isDark,
  inputCls,
  showClear = true,
  dropdownPlacement = "bottom",
  className,
}: PersonAutocompleteInputProps) {
  const effectiveMaxNames =
    typeof maxNames === "number"
      ? Math.max(1, Math.floor(maxNames))
      : multi
        ? Number.POSITIVE_INFINITY
        : 1;

  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const blurTimerRef = useRef<number | null>(null);
  const pendingFocusRef = useRef(false);

  const [committed, setCommitted] = useState<string[]>(() =>
    parseCommittedPeople(value, effectiveMaxNames),
  );
  const [draft, setDraft] = useState("");
  const draftRef = useRef("");
  const committedRef = useRef<string[]>(committed);
  const lastEmittedRef = useRef<string>(value);

  draftRef.current = draft;
  committedRef.current = committed;

  const isAtLimit = committed.length >= effectiveMaxNames;

  // Sync external value changes (prefills, draft restores, "USE" suggestions, cross-step copies)
  useEffect(() => {
    if (value !== lastEmittedRef.current) {
      if (blurTimerRef.current !== null) {
        window.clearTimeout(blurTimerRef.current);
        blurTimerRef.current = null;
      }
      const nextTokens = parseCommittedPeople(value, effectiveMaxNames);
      setCommitted(nextTokens);
      committedRef.current = nextTokens;
      setDraft("");
      draftRef.current = "";
      lastEmittedRef.current = value;
      setOpen(false);
      setActiveIndex(-1);
    }
  }, [value, effectiveMaxNames]);

  // Focus the input right after clearing a full single-name selection
  useEffect(() => {
    if (!isAtLimit && pendingFocusRef.current) {
      pendingFocusRef.current = false;
      inputRef.current?.focus();
    }
  }, [isAtLimit, committed.length]);

  useEffect(() => {
    return () => {
      if (blurTimerRef.current !== null) {
        window.clearTimeout(blurTimerRef.current);
      }
    };
  }, []);

  const peopleByKey = useMemo(() => {
    const map = new Map<string, PersonSuggestion>();
    for (const p of people) {
      if (p.key && !map.has(p.key)) map.set(p.key, p);
    }
    return map;
  }, [people]);

  const existingKeys = useMemo(
    () => new Set(committed.map((s) => normalizeName(s)).filter(Boolean)),
    [committed],
  );

  const emitState = (nextCommitted: string[], nextDraft: string) => {
    const cleanCommitted = mergeCommittedPeople([], nextCommitted, effectiveMaxNames);
    const reachedLimit = cleanCommitted.length >= effectiveMaxNames;
    const effectiveDraft = reachedLimit ? "" : nextDraft;
    const cleanDraft = effectiveDraft.replace(/,/g, "").replace(/\s+/g, " ").trim();
    const combined =
      cleanDraft && !reachedLimit
        ? mergeCommittedPeople(cleanCommitted, [cleanDraft], effectiveMaxNames)
        : cleanCommitted;
    const serialized = combined.join(", ");

    setCommitted(cleanCommitted);
    committedRef.current = cleanCommitted;
    setDraft(effectiveDraft);
    draftRef.current = effectiveDraft;
    lastEmittedRef.current = serialized;
    onChange(serialized);
  };

  const handleSelect = (person: PersonSuggestion) => {
    if (blurTimerRef.current !== null) {
      window.clearTimeout(blurTimerRef.current);
      blurTimerRef.current = null;
    }
    emitState([...committedRef.current, person.name], "");
    onSelectPerson?.(person);
    setOpen(false);
    setActiveIndex(-1);
  };

  const commitDraftText = (rawText: string) => {
    if (blurTimerRef.current !== null) {
      window.clearTimeout(blurTimerRef.current);
      blurTimerRef.current = null;
    }
    const tokens = parseCommaSeparatedTokens(rawText);
    if (tokens.length === 0) {
      emitState(committedRef.current, "");
      setOpen(false);
      setActiveIndex(-1);
      return;
    }

    // Single exact match -> snap to canonical casing & trigger person metadata callback
    if (tokens.length === 1) {
      const norm = normalizeName(tokens[0]);
      const exact = norm ? peopleByKey.get(norm) : undefined;
      if (exact && !existingKeys.has(exact.key)) {
        handleSelect(exact);
        return;
      }
    }

    const resolvedTokens = tokens.map((tok) => {
      const norm = normalizeName(tok);
      const exact = norm ? peopleByKey.get(norm) : undefined;
      return exact ? exact.name : tok;
    });
    emitState([...committedRef.current, ...resolvedTokens], "");
    setOpen(false);
    setActiveIndex(-1);
  };

  const handleAddCustom = () => {
    commitDraftText(draftRef.current);
  };

  const removeCommittedAt = (index: number) => {
    if (blurTimerRef.current !== null) {
      window.clearTimeout(blurTimerRef.current);
      blurTimerRef.current = null;
    }
    const next = committedRef.current.filter((_, idx) => idx !== index);
    pendingFocusRef.current = true;
    emitState(next, draftRef.current);
    setActiveIndex(-1);
    window.requestAnimationFrame(() => {
      if (pendingFocusRef.current && inputRef.current) {
        pendingFocusRef.current = false;
        inputRef.current.focus();
      }
    });
  };

  const activeToken = draft.replace(/,/g, "").replace(/\s+/g, " ").trim();

  const matches = useMemo<PersonSuggestion[]>(() => {
    if (isAtLimit) return [];
    const q = normalizeForSearch(activeToken);
    if (!q || q.length < 1) return [];

    return people
      .filter((p) => !existingKeys.has(p.key) && p.searchKey.includes(q))
      .sort((a, b) => {
        const rel = rankTextMatch(a.name, q) - rankTextMatch(b.name, q);
        if (rel !== 0) return rel;
        return b.weight - a.weight;
      })
      .slice(0, 5);
  }, [isAtLimit, activeToken, existingKeys, people]);

  const canAddCustom = useMemo(() => {
    if (isAtLimit) return false;
    return canAddCustomPersonName(draft, existingKeys, people);
  }, [isAtLimit, draft, existingKeys, people]);

  const totalOptions = matches.length + (canAddCustom ? 1 : 0);

  useEffect(() => {
    setActiveIndex(-1);
  }, [totalOptions, activeToken]);

  const hasDraftClear = showClear && draft.length > 0;
  const showDropdown = !isAtLimit && open && totalOptions > 0;
  const listboxId = `${id}-listbox`;

  return (
    <div className={cn("space-y-1.5", className)}>
      {committed.map((name, idx) => (
        <div
          key={`${normalizeName(name)}-${idx}`}
          id={isAtLimit && idx === 0 ? id : undefined}
          tabIndex={isAtLimit && idx === 0 ? -1 : undefined}
          data-person-selected="true"
          className={cn(
            "w-full min-h-[42px] rounded-xl border pl-3 pr-0 flex items-center justify-between gap-2 transition-colors outline-none",
            isDark
              ? "bg-zinc-950/80 border-white/[0.1] text-white"
              : "bg-white border-black/[0.12] text-zinc-900",
          )}
        >
          <span className="min-w-0 flex-1 py-2 text-[16px] font-medium leading-normal truncate">
            {name}
          </span>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => removeCommittedAt(idx)}
            aria-label={`Remove ${name}`}
            className="min-w-[42px] h-[40px] shrink-0 rounded-r-xl flex items-center justify-center opacity-55 hover:opacity-100 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 transition-opacity"
          >
            <X size={15} />
          </button>
        </div>
      ))}

      {!isAtLimit && (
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
            value={draft}
            onFocus={() => setOpen(true)}
            onBlur={() => {
              if (blurTimerRef.current !== null) window.clearTimeout(blurTimerRef.current);
              blurTimerRef.current = window.setTimeout(() => {
                setOpen(false);
                if (draftRef.current.replace(/,/g, "").trim().length >= 2) {
                  commitDraftText(draftRef.current);
                }
              }, 160);
            }}
            onChange={(e) => {
              const nextRaw = e.target.value;
              if (nextRaw.includes(",")) {
                const segments = nextRaw.split(",");
                const trailing = segments.pop() || "";
                const toCommit = segments
                  .map((s) => s.replace(/\s+/g, " ").trim())
                  .filter(Boolean);
                if (toCommit.length > 0) {
                  const firstNorm =
                    toCommit.length === 1 ? normalizeName(toCommit[0]) : "";
                  const exactSingle =
                    toCommit.length === 1 && firstNorm
                      ? peopleByKey.get(firstNorm)
                      : undefined;
                  const resolved = toCommit.map((tok) => {
                    const norm = normalizeName(tok);
                    return (norm ? peopleByKey.get(norm)?.name : undefined) || tok;
                  });
                  emitState(
                    [...committedRef.current, ...resolved],
                    trailing.trimStart(),
                  );
                  if (exactSingle && !existingKeys.has(exactSingle.key)) {
                    onSelectPerson?.(exactSingle);
                  }
                } else {
                  emitState(committedRef.current, trailing.trimStart());
                }
              } else {
                emitState(committedRef.current, nextRaw);
              }
              setOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === "Backspace" && !draft && committedRef.current.length > 0) {
                e.preventDefault();
                removeCommittedAt(committedRef.current.length - 1);
                return;
              }
              if (showDropdown) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setActiveIndex((prev) => (prev + 1) % totalOptions);
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setActiveIndex((prev) => (prev <= 0 ? totalOptions - 1 : prev - 1));
                  return;
                }
                if (e.key === "Enter" && activeIndex >= 0) {
                  e.preventDefault();
                  if (activeIndex < matches.length && matches[activeIndex]) {
                    handleSelect(matches[activeIndex]);
                  } else if (canAddCustom) {
                    handleAddCustom();
                  }
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  setOpen(false);
                  setActiveIndex(-1);
                  return;
                }
              }
              if (e.key === "Enter" && draft.trim()) {
                e.preventDefault();
                if (draft.replace(/,/g, "").trim().length >= 2) {
                  commitDraftText(draft);
                }
              }
            }}
            placeholder={committed.length > 0 ? addMorePlaceholder : placeholder}
            aria-label={ariaLabel}
            autoComplete="off"
            className={cn(inputCls, hasDraftClear && "pr-10")}
          />

          {hasDraftClear && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                if (blurTimerRef.current !== null) {
                  window.clearTimeout(blurTimerRef.current);
                  blurTimerRef.current = null;
                }
                emitState(committedRef.current, "");
                setOpen(true);
                setActiveIndex(-1);
                inputRef.current?.focus();
              }}
              aria-label={`Clear ${ariaLabel || "name"}`}
              className="absolute right-0 top-1/2 -translate-y-1/2 min-w-[42px] min-h-[42px] flex items-center justify-center opacity-55 hover:opacity-100 cursor-pointer"
            >
              <X size={15} />
            </button>
          )}

          {showDropdown && (
            <div
              id={listboxId}
              role="listbox"
              className={cn(
                "absolute left-0 right-0 z-40 max-h-48 overflow-y-auto rounded-xl border divide-y shadow-2xl",
                dropdownPlacement === "top" ? "bottom-full mb-1" : "top-full mt-1",
                isDark
                  ? "bg-[#09090d] border-white/[0.12] divide-white/[0.06]"
                  : "bg-white border-black/[0.12] divide-black/[0.06]",
              )}
            >
              {matches.map((p, idx) => (
                <button
                  key={p.key}
                  id={`${id}-opt-${idx}`}
                  type="button"
                  role="option"
                  aria-selected={idx === activeIndex}
                  onPointerDown={(e) => e.preventDefault()}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => handleSelect(p)}
                  className={cn(
                    "w-full min-h-[42px] px-3 py-1.5 flex items-center justify-between gap-2 text-left cursor-pointer",
                    idx === activeIndex
                      ? isDark
                        ? "bg-blue-500/15"
                        : "bg-blue-50"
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

              {canAddCustom && (
                <button
                  id={`${id}-opt-${matches.length}`}
                  type="button"
                  role="option"
                  aria-selected={activeIndex === matches.length}
                  onPointerDown={(e) => e.preventDefault()}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActiveIndex(matches.length)}
                  onClick={handleAddCustom}
                  className={cn(
                    "w-full min-h-[42px] px-3 py-1.5 flex items-center justify-between gap-2 text-left cursor-pointer text-blue-500",
                    activeIndex === matches.length
                      ? isDark
                        ? "bg-blue-500/15"
                        : "bg-blue-50"
                      : isDark
                        ? "hover:bg-white/[0.05]"
                        : "hover:bg-black/[0.03]",
                  )}
                >
                  <span className="min-w-0 inline-flex items-center gap-2">
                    <Plus size={14} strokeWidth={2.5} className="shrink-0" />
                    <span className="font-semibold text-sm truncate">
                      Add &ldquo;{activeToken}&rdquo;
                    </span>
                  </span>
                  <span className="font-mono text-[10px] font-bold uppercase opacity-75 shrink-0">
                    NEW · ENTER
                  </span>
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
