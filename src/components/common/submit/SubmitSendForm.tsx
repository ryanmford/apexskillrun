import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Crosshair,
  ExternalLink,
  Film,
  Loader2,
  MapPin,
  Minus,
  Plus,
  Search,
  Sparkles,
  User,
  X,
} from "lucide-react";
import {
  appendStoredUtms,
  cn,
  CONFIG,
  getSkillRating,
  QUALIFICATION_CHALLENGES_REQUIRED,
} from "../../../lib/asr-utils";
import type { ProjectedSendImpact } from "../../../lib/asr-client-stats";
import {
  formatLocalIsoDate,
  formatLocalYesterdayIsoDate,
  type UploadedClipMeta,
  type VideoProofValidationResult,
} from "../../../lib/submission-utils";
import type { PlayerProfile, SkillData } from "../../../types";
import { PersonAutocompleteInput } from "./PersonAutocompleteInput";
import { VideoProofField } from "./VideoProofField";
import type { PersonSuggestion, UploadCapabilities, VideoMetaDetected } from "./types";

interface SubmitSendFormProps {
  honeypot: string;
  onHoneypotChange: (v: string) => void;
  selectedChallenge: { name: string; lvl?: number; location?: string } | null;
  onSelectChallenge: (c: { name: string; lvl?: number; location?: string } | null) => void;
  feltLvl: number | null;
  onFeltLvlChange: (v: number | null) => void;
  challengeQuery: string;
  onChallengeQueryChange: (v: string) => void;
  onAutoMatchChallengeQuery: () => void;
  matchedChallenges: SkillData[];
  nearestChallenges: Array<{ skill: SkillData; distKm: number }>;
  userLocation: [number, number] | null;
  isLocatingNearby: boolean;
  nearbyError: string | null;
  onLocateNearby: () => void;
  onBridgeToNewChallenge: (prefillCity: string) => void;
  videoMetaHint: string | null;
  playerName: string;
  onPlayerNameChange: (v: string) => void;
  exactMatchedPlayer: PlayerProfile | null;
  fuzzyPlayerSuggestion: PlayerProfile | null;
  matchedPlayers: PlayerProfile[];
  onPickMatchedPlayer: (p: PlayerProfile) => void;
  division: "M" | "F" | "";
  onDivisionChange: (div: "M" | "F") => void;
  playerCountry: string;
  onPlayerCountryChange: (v: string) => void;
  canCollapseIdentity: boolean;
  alreadySentChallenge: boolean;
  projectedImpact?: ProjectedSendImpact | null;
  videoUrl: string;
  onVideoUrlChange: (v: string) => void;
  uploadedClipMeta: UploadedClipMeta | null;
  onUploadedClipMetaChange: (meta: UploadedClipMeta | null) => void;
  startAtText: string;
  onStartAtChange: (v: string) => void;
  sendVideoCheck: VideoProofValidationResult | null;
  onOpenVideo: (url: string, title: string) => void;
  capabilities: UploadCapabilities;
  capabilitiesLoading: boolean;
  isQueuedAutoSubmit: boolean;
  sendDate: string;
  onSendDateChange: (v: string) => void;
  filmer: string;
  onFilmerChange: (v: string) => void;
  shoes: string;
  onShoesChange: (v: string) => void;
  camera: string;
  onCameraChange: (v: string) => void;
  allPeople: PersonSuggestion[];
  submitError: string | null;
  showSkoolFallback: boolean;
  copiedSkool: boolean;
  onCopySkoolPost: () => void;
  onUploadingChange: (uploading: boolean) => void;
  onUploadProgressChange: (progress: number | null) => void;
  onUploadErrorChange: (err: string | null) => void;
  onVideoMetaDetected: (meta: VideoMetaDetected) => void;
  onSubmit: (e: React.FormEvent) => void;
  isDark: boolean;
  inputCls: string;
  labelCls: string;
  bodyTextCls: string;
  surfaceCls: string;
}

export function SubmitSendForm({
  honeypot,
  onHoneypotChange,
  selectedChallenge,
  onSelectChallenge,
  feltLvl,
  onFeltLvlChange,
  challengeQuery,
  onChallengeQueryChange,
  onAutoMatchChallengeQuery,
  matchedChallenges,
  nearestChallenges,
  userLocation,
  isLocatingNearby,
  nearbyError,
  onLocateNearby,
  onBridgeToNewChallenge,
  videoMetaHint,
  playerName,
  onPlayerNameChange,
  exactMatchedPlayer,
  fuzzyPlayerSuggestion,
  matchedPlayers,
  onPickMatchedPlayer,
  division,
  onDivisionChange,
  playerCountry,
  onPlayerCountryChange,
  canCollapseIdentity,
  alreadySentChallenge,
  projectedImpact,
  videoUrl,
  onVideoUrlChange,
  uploadedClipMeta,
  onUploadedClipMetaChange,
  startAtText,
  onStartAtChange,
  sendVideoCheck,
  onOpenVideo,
  capabilities,
  capabilitiesLoading,
  isQueuedAutoSubmit,
  sendDate,
  onSendDateChange,
  filmer,
  onFilmerChange,
  shoes,
  onShoesChange,
  camera,
  onCameraChange,
  allPeople,
  submitError,
  showSkoolFallback,
  copiedSkool,
  onCopySkoolPost,
  onUploadingChange,
  onUploadProgressChange,
  onUploadErrorChange,
  onVideoMetaDetected,
  onSubmit,
  isDark,
  inputCls,
  labelCls,
  bodyTextCls,
  surfaceCls,
}: SubmitSendFormProps) {
  const [playerDropdownOpen, setPlayerDropdownOpen] = useState(false);
  const [challengeActiveIdx, setChallengeActiveIdx] = useState(-1);
  const [playerActiveIdx, setPlayerActiveIdx] = useState(-1);
  const [editingIdentity, setEditingIdentity] = useState(() => !canCollapseIdentity);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showOptionalFields, setShowOptionalFields] = useState(false);
  const errorRef = useRef<HTMLDivElement | null>(null);
  const playerBlurTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (playerBlurTimerRef.current !== null) {
        window.clearTimeout(playerBlurTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setChallengeActiveIdx(-1);
  }, [challengeQuery, matchedChallenges.length]);

  useEffect(() => {
    setPlayerActiveIdx(-1);
  }, [playerName, matchedPlayers.length]);

  useEffect(() => {
    if (!canCollapseIdentity) {
      setEditingIdentity(true);
    }
  }, [canCollapseIdentity]);

  useEffect(() => {
    if (submitError && errorRef.current) {
      errorRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [submitError]);

  const todayIso = formatLocalIsoDate();
  const yesterdayIso = formatLocalYesterdayIsoDate();
  const dateDisplayLabel =
    sendDate === todayIso
      ? "Today"
      : sendDate === yesterdayIso
        ? "Yesterday"
        : sendDate;

  const resolvedDiv = exactMatchedPlayer?.gender || division;
  const showCompactIdentity = canCollapseIdentity && !editingIdentity && Boolean(playerName.trim());
  const needsFullNameNudge =
    !exactMatchedPlayer &&
    !fuzzyPlayerSuggestion &&
    playerName.trim().length >= 2 &&
    !playerName.trim().includes(" ");

  const step1Done = Boolean(selectedChallenge);
  const step2Done = Boolean(sendVideoCheck?.ok);
  const step3Done = Boolean(
    playerName.trim().length >= 2 && (resolvedDiv === "M" || resolvedDiv === "F"),
  );

  const renderStepBadge = (num: number, done: boolean) => (
    <span
      aria-hidden="true"
      className={cn(
        "w-5 h-5 rounded-full font-mono text-[11px] font-black inline-flex items-center justify-center shrink-0 transition-colors",
        done
          ? "bg-emerald-500 text-white"
          : isDark
            ? "bg-blue-500/20 text-blue-300"
            : "bg-blue-100 text-blue-800",
      )}
    >
      {done ? <Check size={12} strokeWidth={3} /> : num}
    </span>
  );

  return (
    <form id="asr-send-form" onSubmit={onSubmit} className="space-y-4" noValidate>
      {/* Hidden honeypot */}
      <input
        type="text"
        name="website"
        value={honeypot}
        onChange={(e) => onHoneypotChange(e.target.value)}
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        className="hidden"
      />

      {/* Compact Returning-Player Identity Strip (collapses Step 3 down to 1 line) */}
      {showCompactIdentity && (
        <div
          id="asr-step-player"
          className={cn(
            "rounded-xl border px-3.5 py-2 flex items-center justify-between gap-2 text-xs",
            surfaceCls,
          )}
        >
          <div className="flex items-center gap-2 min-w-0">
            <User size={15} className="text-blue-500 shrink-0" />
            <span className="truncate text-[13px]">
              <span className="opacity-70">Submitting as </span>
              <strong className="font-semibold">
                {exactMatchedPlayer?.region ? `${exactMatchedPlayer.region} ` : ""}
                {playerName.trim()}
              </strong>
              {resolvedDiv ? (
                <span className="font-mono text-xs opacity-70 ml-1.5">
                  {resolvedDiv === "F" ? "WOMEN" : "MEN"}
                </span>
              ) : null}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setEditingIdentity(true)}
            className="shrink-0 min-h-[44px] px-2.5 font-mono text-xs font-black uppercase text-blue-500 hover:underline cursor-pointer"
          >
            SWITCH
          </button>
        </div>
      )}

      {/* 1. Challenge */}
      <div id="asr-step-challenge" className="scroll-mt-3">
        <div className="flex items-center gap-2 mb-1.5">
          {renderStepBadge(1, step1Done)}
          <span className={cn(labelCls, "mb-0")}>Which Challenge?</span>
        </div>
        {selectedChallenge ? (
          <div className="space-y-2">
            <div
              className={cn(
                "rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-2",
                isDark
                  ? "bg-blue-500/10 border-blue-500/30 text-blue-100"
                  : "bg-blue-50 border-blue-500/30 text-blue-950",
              )}
            >
              <div className="min-w-0">
                <div className="font-display text-xs font-black uppercase truncate">
                  {selectedChallenge.name}
                </div>
                {selectedChallenge.location && (
                  <div className="text-[11px] opacity-70 truncate">
                    {selectedChallenge.location}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {typeof selectedChallenge.lvl === "number" && selectedChallenge.lvl > 0 && (
                  <span className="font-mono text-[11px] font-black tabular-nums text-blue-500">
                    LVL {Math.round(selectedChallenge.lvl)}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onSelectChallenge(null);
                    onFeltLvlChange(null);
                    onChallengeQueryChange("");
                  }}
                  aria-label="Change challenge"
                  className="min-w-[44px] min-h-[44px] rounded-lg flex items-center justify-center hover:bg-blue-500/15 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {projectedImpact && (
              <div
                data-testid="projected-send-impact"
                className={cn(
                  "rounded-xl border px-3 py-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px]",
                  projectedImpact.unlocksOfficialRank
                    ? isDark
                      ? "bg-emerald-500/10 border-emerald-500/35 text-emerald-200"
                      : "bg-emerald-50 border-emerald-500/35 text-emerald-900"
                    : projectedImpact.wasQualified &&
                        projectedImpact.hasExactScorecard &&
                        projectedImpact.entersTop10 &&
                        projectedImpact.ratingDelta > 0.0005
                      ? isDark
                        ? "bg-blue-500/10 border-blue-500/35 text-blue-100"
                        : "bg-blue-50 border-blue-500/35 text-blue-950"
                      : surfaceCls,
                )}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <Sparkles
                    size={13}
                    className={cn(
                      "shrink-0",
                      projectedImpact.unlocksOfficialRank
                        ? "text-emerald-500"
                        : "text-blue-500",
                    )}
                  />
                  <span className="font-display font-black uppercase tracking-wider truncate">
                    {projectedImpact.unlocksOfficialRank
                      ? `Unlocks Official Rank (${QUALIFICATION_CHALLENGES_REQUIRED}/${QUALIFICATION_CHALLENGES_REQUIRED})`
                      : projectedImpact.isNewPlayer
                        ? `1st Send · Challenge 1/${QUALIFICATION_CHALLENGES_REQUIRED} Toward Ranked`
                        : !projectedImpact.wasQualified
                          ? `Challenge ${projectedImpact.nextChallenges}/${QUALIFICATION_CHALLENGES_REQUIRED} Toward Ranked`
                          : projectedImpact.hasExactScorecard &&
                              projectedImpact.entersTop10 &&
                              projectedImpact.ratingDelta > 0.0005
                            ? "Enters Your Top 10"
                            : `+${projectedImpact.ptsGain.toFixed(2)} Career PTS`}
                  </span>
                </div>

                <div className="font-mono tabular-nums font-bold text-[11px] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  {projectedImpact.unlocksOfficialRank ? (
                    <>
                      <span>
                        TOP-10 {projectedImpact.nextRating.toFixed(2)}
                      </span>
                      <span className="opacity-45">·</span>
                      <span>
                        +{projectedImpact.ptsGain.toFixed(2)} PTS ({projectedImpact.nextPts.toFixed(2)})
                      </span>
                    </>
                  ) : projectedImpact.isNewPlayer ? (
                    <>
                      <span>RATING {projectedImpact.nextRating.toFixed(2)}</span>
                      <span className="opacity-45">·</span>
                      <span>+{projectedImpact.ptsGain.toFixed(2)} PTS</span>
                    </>
                  ) : !projectedImpact.wasQualified ? (
                    <>
                      <span>
                        RATING {projectedImpact.priorRating.toFixed(2)} →{" "}
                        {projectedImpact.nextRating.toFixed(2)}
                      </span>
                      <span className="opacity-45">·</span>
                      <span>+{projectedImpact.ptsGain.toFixed(2)} PTS</span>
                    </>
                  ) : projectedImpact.hasExactScorecard &&
                    projectedImpact.entersTop10 &&
                    projectedImpact.ratingDelta > 0.0005 ? (
                    <>
                      <span>
                        RATING {projectedImpact.priorRating.toFixed(2)} →{" "}
                        {projectedImpact.nextRating.toFixed(2)} (+
                        {projectedImpact.ratingDelta.toFixed(2)})
                      </span>
                      <span className="opacity-45">·</span>
                      <span>+{projectedImpact.ptsGain.toFixed(2)} PTS</span>
                    </>
                  ) : projectedImpact.hasExactScorecard ? (
                    <span className="opacity-80">
                      {projectedImpact.nextPts.toFixed(2)} TOTAL PTS · TOP-10 PROTECTED AT{" "}
                      {projectedImpact.priorRating.toFixed(2)}
                    </span>
                  ) : (
                    <span className="opacity-80">
                      {projectedImpact.nextPts.toFixed(2)} TOTAL PTS · CHALLENGE #
                      {projectedImpact.nextChallenges}
                    </span>
                  )}
                </div>
              </div>
            )}

            {typeof selectedChallenge.lvl === "number" && selectedChallenge.lvl > 0 && (() => {
              const assignedLvl = Math.max(1, Math.min(100, Math.round(selectedChallenge.lvl)));
              const softerVal = Math.max(1, assignedLvl - 5);
              const harderVal = Math.min(100, assignedLvl + 5);
              const presets = [
                { key: "softer", label: "SOFTER", val: softerVal },
                { key: "spot", label: "SPOT ON", val: assignedLvl },
                { key: "harder", label: "HARDER", val: harderVal },
              ] as const;

              return (
                <div
                  className={cn(
                    "rounded-xl border px-3 py-2.5 space-y-2",
                    surfaceCls,
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-display font-black uppercase tracking-wider opacity-75">
                      How did LVL {assignedLvl} feel?{" "}
                      <span className="font-mono font-normal opacity-75">(optional)</span>
                    </span>
                    {feltLvl !== null && (
                      <button
                        type="button"
                        onClick={() => onFeltLvlChange(null)}
                        className="text-[10px] font-mono font-black uppercase tracking-wider text-blue-500 hover:underline cursor-pointer"
                      >
                        CLEAR
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-1.5">
                    {presets.map((preset) => {
                      const isActive =
                        feltLvl !== null &&
                        ((preset.key === "spot" && feltLvl === assignedLvl) ||
                          (preset.key === "softer" && feltLvl < assignedLvl) ||
                          (preset.key === "harder" && feltLvl > assignedLvl));
                      return (
                        <button
                          key={preset.key}
                          type="button"
                          onClick={() =>
                            onFeltLvlChange(feltLvl === preset.val ? null : preset.val)
                          }
                          className={cn(
                            "min-h-[44px] px-2 rounded-lg border flex flex-col items-center justify-center transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                            isActive
                              ? "bg-blue-600 border-blue-500 text-white"
                              : isDark
                                ? "bg-zinc-900 border-white/[0.1] text-zinc-300 hover:border-blue-500/40"
                                : "bg-white border-black/[0.1] text-zinc-800 hover:border-blue-500/40",
                          )}
                        >
                          <span className="font-display text-[11px] font-black uppercase leading-tight">
                            {preset.label}
                          </span>
                          <span
                            className={cn(
                              "font-mono text-[10px] tabular-nums leading-tight",
                              isActive ? "text-blue-100" : "opacity-65",
                            )}
                          >
                            LVL {preset.val}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {feltLvl !== null && (
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <button
                        type="button"
                        aria-label="Decrease felt level by 1"
                        disabled={feltLvl <= 1}
                        onClick={() => onFeltLvlChange(Math.max(1, feltLvl - 1))}
                        className={cn(
                          "min-h-[44px] px-3 rounded-lg border font-mono text-xs font-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed",
                          isDark
                            ? "bg-zinc-900 border-white/[0.12] text-zinc-200 hover:bg-zinc-800"
                            : "bg-white border-black/[0.12] text-zinc-800 hover:bg-zinc-100",
                        )}
                      >
                        <Minus size={13} />
                        <span>1</span>
                      </button>
                      <div className="font-mono text-xs font-black tabular-nums text-blue-500">
                        YOUR VOTE: LVL {feltLvl}
                      </div>
                      <button
                        type="button"
                        aria-label="Increase felt level by 1"
                        disabled={feltLvl >= 100}
                        onClick={() => onFeltLvlChange(Math.min(100, feltLvl + 1))}
                        className={cn(
                          "min-h-[44px] px-3 rounded-lg border font-mono text-xs font-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed",
                          isDark
                            ? "bg-zinc-900 border-white/[0.12] text-zinc-200 hover:bg-zinc-800"
                            : "bg-white border-black/[0.12] text-zinc-800 hover:bg-zinc-100",
                        )}
                      >
                        <Plus size={13} />
                        <span>1</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search
                  size={16}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 opacity-55"
                />
                <input
                  id="asr-send-challenge-search"
                  type="text"
                  role="combobox"
                  aria-expanded={matchedChallenges.length > 0}
                  aria-controls={
                    matchedChallenges.length > 0 ? "asr-send-challenge-listbox" : undefined
                  }
                  aria-activedescendant={
                    matchedChallenges.length > 0 && challengeActiveIdx >= 0
                      ? `asr-send-challenge-opt-${challengeActiveIdx}`
                      : undefined
                  }
                  aria-autocomplete="list"
                  value={challengeQuery}
                  onChange={(e) => onChallengeQueryChange(e.target.value)}
                  onBlur={onAutoMatchChallengeQuery}
                  onKeyDown={(e) => {
                    if (matchedChallenges.length === 0) return;
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      setChallengeActiveIdx((prev) => (prev + 1) % matchedChallenges.length);
                    } else if (e.key === "ArrowUp") {
                      e.preventDefault();
                      setChallengeActiveIdx((prev) =>
                        prev <= 0 ? matchedChallenges.length - 1 : prev - 1,
                      );
                    } else if (
                      e.key === "Enter" &&
                      challengeActiveIdx >= 0 &&
                      matchedChallenges[challengeActiveIdx]
                    ) {
                      e.preventDefault();
                      const c = matchedChallenges[challengeActiveIdx];
                      const lvl = Math.round(getSkillRating(c));
                      const loc = [c.city, c.country].filter(Boolean).join(", ");
                      onSelectChallenge({
                        name: c.name,
                        lvl: lvl > 0 ? lvl : undefined,
                        location: loc || undefined,
                      });
                      onChallengeQueryChange("");
                      setChallengeActiveIdx(-1);
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      onChallengeQueryChange("");
                      setChallengeActiveIdx(-1);
                    }
                  }}
                  placeholder="search challenges..."
                  aria-label="Search challenge"
                  autoComplete="off"
                  className={cn(inputCls, "pl-9 pr-11")}
                />
                {challengeQuery && (
                  <button
                    type="button"
                    onClick={() => onChallengeQueryChange("")}
                    aria-label="Clear search"
                    className="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center opacity-65 hover:opacity-100 cursor-pointer"
                  >
                    <X size={16} />
                  </button>
                )}
              </div>
              {!userLocation && (
                <button
                  type="button"
                  onClick={onLocateNearby}
                  disabled={isLocatingNearby}
                  title="Find challenges near your GPS location"
                  className={cn(
                    "min-h-[44px] px-3 rounded-xl border font-mono text-xs font-black uppercase tracking-wider inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors",
                    isDark
                      ? "bg-blue-500/15 border-blue-500/35 text-blue-200 hover:bg-blue-500/25"
                      : "bg-blue-50 border-blue-500/35 text-blue-800 hover:bg-blue-100",
                  )}
                >
                  {isLocatingNearby ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : (
                    <Crosshair size={13} />
                  )}
                  <span>NEARBY</span>
                </button>
              )}
            </div>

            {nearbyError && <p className={cn("text-[11px]", bodyTextCls)}>{nearbyError}</p>}

            {!challengeQuery && nearestChallenges.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {nearestChallenges.map(({ skill, distKm }) => {
                  const lvl = Math.round(getSkillRating(skill));
                  const loc = [skill.city, skill.country].filter(Boolean).join(", ");
                  return (
                    <button
                      key={skill.name}
                      type="button"
                      onClick={() =>
                        onSelectChallenge({
                          name: skill.name,
                          lvl: lvl > 0 ? lvl : undefined,
                          location: loc || undefined,
                        })
                      }
                      className={cn(
                        "min-h-[44px] px-3 py-1.5 rounded-lg border text-left text-xs font-display font-black uppercase tracking-wide flex items-center gap-1.5 transition-colors cursor-pointer",
                        isDark
                          ? "bg-zinc-900 border-white/[0.12] text-zinc-200 hover:border-blue-500/50"
                          : "bg-zinc-50 border-black/[0.12] text-zinc-800 hover:border-blue-500/50",
                      )}
                    >
                      <MapPin size={12} className="text-blue-500 shrink-0" />
                      <span>{skill.name}</span>
                      <span className="font-mono text-[11px] opacity-65 tabular-nums">
                        {distKm < 1 ? `${Math.round(distKm * 1000)}m` : `${distKm.toFixed(1)}km`}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {!challengeQuery && capabilities.directUpload && !videoUrl && (
              <p className={cn("text-xs", bodyTextCls)}>
                Or pick your video below — we&apos;ll match a nearby spot if your video has GPS.
              </p>
            )}

            {matchedChallenges.length > 0 && (
              <div
                id="asr-send-challenge-listbox"
                role="listbox"
                className={cn(
                  "rounded-xl border divide-y overflow-hidden",
                  isDark
                    ? "bg-[#09090d] border-white/[0.1] divide-white/[0.06]"
                    : "bg-white border-black/[0.1] divide-black/[0.06]",
                )}
              >
                {matchedChallenges.map((c, idx) => {
                  const lvl = Math.round(getSkillRating(c));
                  const loc = [c.city, c.country].filter(Boolean).join(", ");
                  const isActive = idx === challengeActiveIdx;
                  return (
                    <button
                      key={c.name}
                      id={`asr-send-challenge-opt-${idx}`}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseEnter={() => setChallengeActiveIdx(idx)}
                      onClick={() => {
                        onSelectChallenge({
                          name: c.name,
                          lvl: lvl > 0 ? lvl : undefined,
                          location: loc || undefined,
                        });
                        onChallengeQueryChange("");
                      }}
                      className={cn(
                        "w-full min-h-[44px] px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer",
                        isActive
                          ? isDark
                            ? "bg-blue-500/15"
                            : "bg-blue-50"
                          : isDark
                            ? "hover:bg-white/[0.05]"
                            : "hover:bg-black/[0.03]",
                      )}
                    >
                      <div className="min-w-0">
                        <div className="font-display text-xs font-black uppercase truncate">
                          {c.name}
                        </div>
                        {loc && <div className="text-[11px] opacity-60 truncate">{loc}</div>}
                      </div>
                      {lvl > 0 && (
                        <span className="shrink-0 font-mono text-[10px] font-black tabular-nums opacity-75">
                          LVL {lvl}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {challengeQuery.trim().length >= 2 && matchedChallenges.length === 0 && (
              <div
                className={cn(
                  "rounded-xl border px-3 py-2.5 flex items-center justify-between gap-2 text-xs",
                  surfaceCls,
                )}
              >
                <span className={bodyTextCls}>
                  No challenge matching &ldquo;{challengeQuery.trim()}&rdquo;.
                </span>
                <button
                  type="button"
                  onClick={() => onBridgeToNewChallenge(challengeQuery.trim())}
                  className="shrink-0 min-h-[44px] px-2 -mr-2 rounded-lg font-mono text-xs font-black uppercase text-blue-500 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>SET NEW CHALLENGE</span>
                  <ChevronRight size={13} />
                </button>
              </div>
            )}
          </div>
        )}

        {alreadySentChallenge && (
          <p className="mt-1.5 text-[11px] text-amber-500">
            Already on this board — only submit again if uploading a cleaner angle.
          </p>
        )}
      </div>

      {/* 2. Video Proof */}
      <div id="asr-step-video" className="scroll-mt-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {renderStepBadge(2, step2Done)}
            <span className={cn(labelCls, "mb-0")}>Add Your Video</span>
          </div>
          <span className={cn("text-xs", bodyTextCls)}>
            {capabilities.directUpload || capabilitiesLoading
              ? "Phone video or link"
              : "YouTube · IG · Vimeo · Drive"}
          </span>
        </div>

        <VideoProofField
          id="asr-send-video"
          label="Video Proof"
          hideLabel
          value={videoUrl}
          onChange={onVideoUrlChange}
          uploadedClipMeta={uploadedClipMeta}
          onUploadedClipMetaChange={onUploadedClipMetaChange}
          startAtText={startAtText}
          onStartAtChange={onStartAtChange}
          validation={sendVideoCheck}
          previewTitle={`${selectedChallenge?.name || "VIDEO"} · PREVIEW`}
          onOpenVideo={onOpenVideo}
          capabilities={capabilities}
          capabilitiesLoading={capabilitiesLoading}
          isQueuedAutoSubmit={isQueuedAutoSubmit}
          challengeContext={selectedChallenge?.name}
          playerContext={playerName}
          isDark={isDark}
          inputCls={inputCls}
          bodyTextCls={bodyTextCls}
          surfaceCls={surfaceCls}
          onUploadingChange={onUploadingChange}
          onUploadProgressChange={onUploadProgressChange}
          onUploadErrorChange={onUploadErrorChange}
          onVideoMetaDetected={onVideoMetaDetected}
        />
      </div>

      {videoMetaHint && (
        <div className="text-xs text-blue-500 flex items-center gap-1.5 font-medium">
          <Sparkles size={14} className="shrink-0" />
          <span>{videoMetaHint}</span>
        </div>
      )}

      {/* 3. Player Identity (expanded only for first-time submitters or when switching) */}
      {!showCompactIdentity && (
        <div id="asr-step-player" className="relative scroll-mt-3">
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <div className="flex items-center gap-2">
              {renderStepBadge(3, step3Done)}
              <label htmlFor="asr-send-player" className={cn(labelCls, "mb-0")}>
                Who&apos;s in the Video?
              </label>
            </div>
            {exactMatchedPlayer ? (
              <span className="text-xs font-mono font-bold text-emerald-500">
                Matched · {exactMatchedPlayer.gender === "F" ? "WOMEN" : "MEN"}
                {exactMatchedPlayer.region ? ` ${exactMatchedPlayer.region}` : ""}
              </span>
            ) : playerName.trim().length >= 2 ? (
              <span className={cn("text-xs font-mono", bodyTextCls)}>
                {division
                  ? `New player · ${division === "F" ? "WOMEN" : "MEN"}`
                  : "Pick MEN or WOMEN"}
              </span>
            ) : null}
          </div>
          <div className="relative">
            <input
              id="asr-send-player"
              type="text"
              role="combobox"
              aria-expanded={playerDropdownOpen && matchedPlayers.length > 0}
              aria-controls={
                playerDropdownOpen && matchedPlayers.length > 0
                  ? "asr-send-player-listbox"
                  : undefined
              }
              aria-activedescendant={
                playerDropdownOpen && matchedPlayers.length > 0 && playerActiveIdx >= 0
                  ? `asr-send-player-opt-${playerActiveIdx}`
                  : undefined
              }
              aria-autocomplete="list"
              value={playerName}
              onFocus={() => setPlayerDropdownOpen(true)}
              onBlur={() => {
                if (playerBlurTimerRef.current !== null) {
                  window.clearTimeout(playerBlurTimerRef.current);
                }
                playerBlurTimerRef.current = window.setTimeout(() => {
                  setPlayerDropdownOpen(false);
                  playerBlurTimerRef.current = null;
                }, 180);
              }}
              onChange={(e) => {
                onPlayerNameChange(e.target.value);
                setPlayerDropdownOpen(true);
              }}
              onKeyDown={(e) => {
                if (!playerDropdownOpen || matchedPlayers.length === 0) return;
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setPlayerActiveIdx((prev) => (prev + 1) % matchedPlayers.length);
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setPlayerActiveIdx((prev) =>
                    prev <= 0 ? matchedPlayers.length - 1 : prev - 1,
                  );
                } else if (
                  e.key === "Enter" &&
                  playerActiveIdx >= 0 &&
                  matchedPlayers[playerActiveIdx]
                ) {
                  e.preventDefault();
                  onPickMatchedPlayer(matchedPlayers[playerActiveIdx]);
                  setPlayerDropdownOpen(false);
                  setPlayerActiveIdx(-1);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setPlayerDropdownOpen(false);
                  setPlayerActiveIdx(-1);
                }
              }}
              placeholder="First & last name (e.g. Taylor Carpenter)"
              autoComplete="name"
              className={cn(inputCls, playerName && "pr-11")}
            />
            {playerName && (
              <button
                type="button"
                onClick={() => {
                  onPlayerNameChange("");
                  setPlayerDropdownOpen(true);
                  setPlayerActiveIdx(-1);
                }}
                aria-label="Clear player name"
                className="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center opacity-65 hover:opacity-100 cursor-pointer"
              >
                <X size={16} />
              </button>
            )}
          </div>

          {playerDropdownOpen && matchedPlayers.length > 0 && (
            <div
              id="asr-send-player-listbox"
              role="listbox"
              className={cn(
                "mt-1 rounded-xl border divide-y overflow-hidden",
                isDark
                  ? "bg-[#09090d] border-white/[0.1] divide-white/[0.06]"
                  : "bg-white border-black/[0.1] divide-black/[0.06]",
              )}
            >
              {matchedPlayers.map((p, idx) => {
                const isActive = idx === playerActiveIdx;
                return (
                  <button
                    key={p.pKey}
                    id={`asr-send-player-opt-${idx}`}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setPlayerActiveIdx(idx)}
                    onClick={() => {
                      onPickMatchedPlayer(p);
                      setPlayerDropdownOpen(false);
                    }}
                    className={cn(
                      "w-full min-h-[44px] px-3 py-2 flex items-center justify-between gap-2 text-left cursor-pointer",
                      isActive
                        ? isDark
                          ? "bg-blue-500/15"
                          : "bg-blue-50"
                        : isDark
                          ? "hover:bg-white/[0.05]"
                          : "hover:bg-black/[0.03]",
                    )}
                  >
                    <span className="font-semibold text-xs truncate">
                      {p.region ? `${p.region} ` : ""}
                      {p.name}
                    </span>
                    <span className="font-mono text-[10px] opacity-60 shrink-0 tabular-nums">
                      {p.gender === "F" ? "WOMEN" : "MEN"} · {p.sends || 0} SENDS
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Fuzzy Typo Guard: catches misspelled existing players before creating duplicate profiles */}
          {!exactMatchedPlayer && fuzzyPlayerSuggestion && (
            <div
              className={cn(
                "mt-2 rounded-xl border px-3 py-2 flex items-center justify-between gap-2 text-xs",
                isDark
                  ? "bg-amber-500/10 border-amber-500/30 text-amber-200"
                  : "bg-amber-50 border-amber-500/35 text-amber-900",
              )}
            >
              <span className="min-w-0 truncate">
                Did you mean{" "}
                <strong>
                  {fuzzyPlayerSuggestion.region ? `${fuzzyPlayerSuggestion.region} ` : ""}
                  {fuzzyPlayerSuggestion.name}
                </strong>
                ? ({fuzzyPlayerSuggestion.sends || 0} sends)
              </span>
              <button
                type="button"
                onClick={() => {
                  onPickMatchedPlayer(fuzzyPlayerSuggestion);
                  setPlayerDropdownOpen(false);
                }}
                className="shrink-0 min-h-[44px] px-3 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 font-mono text-xs font-black uppercase cursor-pointer"
              >
                USE
              </button>
            </div>
          )}

          {needsFullNameNudge && (
            <p className={cn("mt-1.5 text-xs", bodyTextCls)}>
              Use your first &amp; last name so all your sends stay on one profile.
            </p>
          )}

          {/* New Player explicit Division + optional Country */}
          {!exactMatchedPlayer && playerName.trim().length >= 2 && (
            <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div
                role="radiogroup"
                aria-label="Player division"
                className={cn(
                  "grid grid-cols-2 gap-1 p-1 rounded-xl border",
                  !division
                    ? "border-blue-500/50 bg-blue-500/[0.05]"
                    : isDark
                      ? "bg-zinc-950 border-white/[0.1]"
                      : "bg-zinc-100 border-black/[0.1]",
                )}
              >
                {(["M", "F"] as const).map((div) => (
                  <button
                    key={div}
                    type="button"
                    role="radio"
                    aria-checked={division === div}
                    onClick={() => onDivisionChange(div)}
                    className={cn(
                      "min-h-[44px] rounded-lg font-mono text-xs font-black uppercase cursor-pointer transition-colors",
                      division === div
                        ? "bg-blue-600 text-white"
                        : "opacity-75 hover:opacity-100",
                    )}
                  >
                    {div === "M" ? "MEN" : "WOMEN"}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={playerCountry}
                onChange={(e) => onPlayerCountryChange(e.target.value)}
                placeholder="Country (optional)"
                aria-label="Player country"
                className={inputCls}
              />
            </div>
          )}
        </div>
      )}

      {/* Compact 1-line Date & Optional Attribution bar */}
      <div id="asr-step-date" className="space-y-2 pt-0.5 scroll-mt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowDatePicker((v) => !v)}
            className="min-h-[44px] text-xs font-mono font-bold uppercase tracking-wider inline-flex items-center gap-1.5 opacity-85 hover:opacity-100 cursor-pointer"
          >
            <Calendar size={14} className="text-blue-500" />
            <span>Date: {dateDisplayLabel}</span>
            <span className="text-blue-500 underline underline-offset-2">Change</span>
          </button>

          <button
            type="button"
            onClick={() => setShowOptionalFields((v) => !v)}
            className="min-h-[44px] text-xs font-mono font-bold uppercase tracking-wider inline-flex items-center gap-1 opacity-80 hover:opacity-100 cursor-pointer"
          >
            <Film size={14} />
            <span>Filmer / Gear</span>
            <ChevronDown
              size={14}
              className={cn("transition-transform", showOptionalFields && "rotate-180")}
            />
          </button>
        </div>

        {showDatePicker && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onSendDateChange(todayIso)}
              className={cn(
                "min-h-[44px] px-3 rounded-xl border font-mono text-[11px] font-black uppercase cursor-pointer transition-colors whitespace-nowrap",
                sendDate === todayIso
                  ? "bg-blue-600 border-blue-500 text-white"
                  : isDark
                    ? "border-white/[0.1] text-zinc-300 hover:bg-white/[0.05]"
                    : "border-black/[0.1] text-zinc-700 hover:bg-black/[0.04]",
              )}
            >
              TODAY
            </button>
            <button
              type="button"
              onClick={() => onSendDateChange(yesterdayIso)}
              className={cn(
                "min-h-[44px] px-3 rounded-xl border font-mono text-[11px] font-black uppercase cursor-pointer transition-colors whitespace-nowrap",
                sendDate === yesterdayIso
                  ? "bg-blue-600 border-blue-500 text-white"
                  : isDark
                    ? "border-white/[0.1] text-zinc-300 hover:bg-white/[0.05]"
                    : "border-black/[0.1] text-zinc-700 hover:bg-black/[0.04]",
              )}
            >
              YESTERDAY
            </button>
            <input
              id="asr-send-date"
              type="date"
              value={sendDate}
              max={todayIso}
              onChange={(e) => onSendDateChange(e.target.value)}
              aria-label="Send date"
              className={cn(inputCls, "min-w-[140px] flex-1 font-mono")}
            />
          </div>
        )}

        {showOptionalFields && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <PersonAutocompleteInput
              id="asr-send-filmer"
              value={filmer}
              onChange={onFilmerChange}
              people={allPeople}
              placeholder="Filmer name"
              ariaLabel="Filmer name"
              isDark={isDark}
              inputCls={inputCls}
            />
            <input
              type="text"
              value={shoes}
              onChange={(e) => onShoesChange(e.target.value)}
              placeholder="Shoes (e.g. Strike MVMNT)"
              aria-label="Shoes"
              className={inputCls}
            />
            <input
              type="text"
              value={camera}
              onChange={(e) => onCameraChange(e.target.value)}
              placeholder="Camera (e.g. iPhone 16)"
              aria-label="Camera"
              className={inputCls}
            />
          </div>
        )}
      </div>

      {submitError && (
        <div
          ref={errorRef}
          role="alert"
          className={cn(
            "rounded-xl border px-3 py-2.5 text-xs flex items-start gap-2",
            isDark
              ? "bg-rose-500/10 border-rose-500/30 text-rose-200"
              : "bg-rose-50 border-rose-500/30 text-rose-800",
          )}
        >
          <AlertCircle size={15} className="shrink-0 mt-0.5 text-rose-500" />
          <span>{submitError}</span>
        </div>
      )}

      {showSkoolFallback && (
        <div className={cn("rounded-xl border p-3 space-y-2", surfaceCls)}>
          <div className="text-xs font-semibold">
            Couldn&apos;t send directly right now — copy your details and share in Apex Skool:
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onCopySkoolPost}
              className="min-h-[44px] rounded-lg border border-blue-500/40 px-3 font-mono text-xs font-black uppercase inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {copiedSkool ? <Check size={13} /> : <Copy size={13} />}
              <span>{copiedSkool ? "COPIED" : "COPY DETAILS"}</span>
            </button>
            <a
              href={appendStoredUtms(CONFIG.LINKS.SKOOL_AUDIT)}
              target="_blank"
              rel="noopener noreferrer"
              onClick={onCopySkoolPost}
              className="min-h-[44px] rounded-lg bg-blue-600 text-white px-3 font-mono text-xs font-black uppercase inline-flex items-center justify-center gap-1.5"
            >
              <span>OPEN SKOOL</span>
              <ExternalLink size={12} />
            </a>
          </div>
        </div>
      )}
    </form>
  );
}
