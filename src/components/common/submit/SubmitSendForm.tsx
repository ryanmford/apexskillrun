import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  ChevronRight,
  Clock,
  Copy,
  Loader2,
  LocateFixed,
  MapPin,
  Minus,
  Plus,
  Search,
  SlidersHorizontal,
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
  type UploadedClipMeta,
  type VideoProofValidationResult,
} from "../../../lib/submission-utils";
import type { PlayerProfile, SkillData } from "../../../types";
import type { SlotUploadController } from "../../../lib/use-direct-video-upload";
import { InspectorSegmentedControl } from "../ASRPrimitives";
import { PersonAutocompleteInput } from "./PersonAutocompleteInput";
import { VideoProofField } from "./VideoProofField";
import type { PersonSuggestion, UploadCapabilities, VideoMetaDetected } from "./types";

const DIVISION_SEGMENT_OPTIONS = [
  { value: "M" as const, label: "MEN", ariaLabel: "Men's division" },
  { value: "F" as const, label: "WOMEN", ariaLabel: "Women's division" },
] as const;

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
  lastViewedChallenge?: SkillData | null;
  userLocation: [number, number] | null;
  isLocatingNearby: boolean;
  nearbyError: string | null;
  onLocateNearby: () => void;
  onBridgeToNewChallenge: (prefillCity: string) => void;
  unmatchedClipCoords?: { lat: number; lng: number } | null;
  onPromoteClipToNewChallenge?: () => void;
  challengeAutoFromClip?: boolean;
  dateAutoFromClip?: boolean;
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
  alreadySentChallenge: boolean;
  alreadySentOnSelectedDate?: boolean;
  isSeasonalRenewal?: boolean;
  isSetterOnChallenge?: boolean;
  projectedImpact?: ProjectedSendImpact | null;
  videoUrl: string;
  onVideoUrlChange: (v: string) => void;
  uploadController: SlotUploadController;
  uploadedClipMeta: UploadedClipMeta | null;
  onUploadedClipMetaChange: (meta: UploadedClipMeta | null) => void;
  startAtText: string;
  onStartAtChange: (v: string) => void;
  sendVideoCheck: VideoProofValidationResult | null;
  onOpenVideo: (url: string, title: string) => void;
  capabilities: UploadCapabilities;
  capabilitiesLoading: boolean;
  isQueuedAutoSubmit: boolean;
  onMinimize?: () => void;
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
  lastViewedChallenge = null,
  isLocatingNearby,
  nearbyError,
  onLocateNearby,
  onBridgeToNewChallenge,
  unmatchedClipCoords = null,
  onPromoteClipToNewChallenge,
  challengeAutoFromClip = false,
  dateAutoFromClip = false,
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
  alreadySentChallenge,
  alreadySentOnSelectedDate = false,
  isSeasonalRenewal = false,
  isSetterOnChallenge = false,
  projectedImpact,
  videoUrl,
  onVideoUrlChange,
  uploadController,
  uploadedClipMeta,
  onUploadedClipMetaChange,
  startAtText,
  onStartAtChange,
  sendVideoCheck,
  onOpenVideo,
  capabilities,
  capabilitiesLoading,
  isQueuedAutoSubmit,
  onMinimize,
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
  onVideoMetaDetected,
  onSubmit,
  isDark,
  inputCls,
  labelCls,
  bodyTextCls,
  surfaceCls,
}: SubmitSendFormProps) {
  const [challengeDropdownOpen, setChallengeDropdownOpen] = useState(false);
  const [challengeActiveIdx, setChallengeActiveIdx] = useState(-1);
  const [showOptionalFields, setShowOptionalFields] = useState(false);
  const [requestedNearbyDropdown, setRequestedNearbyDropdown] = useState(false);

  const errorRef = useRef<HTMLDivElement | null>(null);
  const challengeBlurTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (challengeBlurTimerRef.current !== null) {
        window.clearTimeout(challengeBlurTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setChallengeActiveIdx(-1);
  }, [challengeQuery, matchedChallenges.length]);

  useEffect(() => {
    if (requestedNearbyDropdown && !isLocatingNearby) {
      setChallengeDropdownOpen(true);
      setRequestedNearbyDropdown(false);
    }
  }, [requestedNearbyDropdown, isLocatingNearby]);

  useEffect(() => {
    if (submitError && errorRef.current) {
      errorRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [submitError]);

  const todayIso = formatLocalIsoDate();
  const resolvedDiv: "M" | "F" | "" = exactMatchedPlayer
    ? exactMatchedPlayer.gender === "F"
      ? "F"
      : "M"
    : division;

  const needsFullNameNudge =
    !exactMatchedPlayer &&
    !fuzzyPlayerSuggestion &&
    playerName.trim().length >= 2 &&
    !playerName.trim().includes(" ");

  const optionalFilledCount = useMemo(() => {
    let count = 0;
    if (filmer.trim()) count += 1;
    if (shoes.trim()) count += 1;
    if (camera.trim()) count += 1;
    if (!exactMatchedPlayer && playerCountry.trim()) count += 1;
    return count;
  }, [filmer, shoes, camera, exactMatchedPlayer, playerCountry]);

  const trimmedQuery = challengeQuery.trim();
  const showNearbyInDropdown = !trimmedQuery && nearestChallenges.length > 0;
  const showLastViewedInDropdown =
    !trimmedQuery &&
    Boolean(lastViewedChallenge?.name) &&
    !nearestChallenges.some(
      (n) =>
        n.skill.name.toUpperCase() === lastViewedChallenge!.name.toUpperCase(),
    );
  const showNoMatchInDropdown = trimmedQuery.length >= 2 && matchedChallenges.length === 0;
  const showChallengeFloatingMenu =
    !selectedChallenge &&
    challengeDropdownOpen &&
    (matchedChallenges.length > 0 ||
      showNearbyInDropdown ||
      showLastViewedInDropdown ||
      showNoMatchInDropdown ||
      Boolean(nearbyError));

  const renderInlineImpact = () => {
    if (!selectedChallenge) return null;
    if (alreadySentOnSelectedDate) {
      return (
        <span className="font-mono text-[11px] font-bold uppercase tabular-nums text-amber-500 truncate">
          Already logged {sendDate}
        </span>
      );
    }
    if (alreadySentChallenge && !isSeasonalRenewal) {
      return (
        <span
          className={cn(
            "font-mono text-[11px] font-bold uppercase tabular-nums truncate",
            isDark ? "text-blue-300" : "text-blue-700",
          )}
        >
          Repeat send · +1 Send
        </span>
      );
    }
    if (!projectedImpact) return null;

    const seasonPrefix =
      projectedImpact.scope === "season"
        ? `${projectedImpact.seasonLabel || "2026"} `
        : "";

    let summaryText: string;
    if (projectedImpact.unlocksOfficialRank) {
      summaryText = `${seasonPrefix}UNLOCKS RANK ${QUALIFICATION_CHALLENGES_REQUIRED}/${QUALIFICATION_CHALLENGES_REQUIRED} · TOP-10 ${projectedImpact.nextRating.toFixed(2)}`;
    } else if (!projectedImpact.wasQualified) {
      summaryText = `${seasonPrefix}${projectedImpact.nextChallenges}/${QUALIFICATION_CHALLENGES_REQUIRED} TO RANK · +${projectedImpact.ptsGain.toFixed(2)} PTS`;
    } else if (
      projectedImpact.hasExactScorecard &&
      projectedImpact.entersTop10 &&
      projectedImpact.ratingDelta > 0.0005
    ) {
      summaryText = `${seasonPrefix}TOP-10 ${projectedImpact.nextRating.toFixed(2)} (+${projectedImpact.ratingDelta.toFixed(2)})`;
    } else if (projectedImpact.scope === "season") {
      summaryText = `${projectedImpact.seasonLabel || "2026"} RENEWAL · +${projectedImpact.ptsGain.toFixed(2)} PTS`;
    } else if (projectedImpact.hasExactScorecard) {
      summaryText = `+${projectedImpact.ptsGain.toFixed(2)} PTS · TOP-10 ${projectedImpact.priorRating.toFixed(2)}`;
    } else {
      summaryText = `+${projectedImpact.ptsGain.toFixed(2)} PTS · #${projectedImpact.nextChallenges}`;
    }

    return (
      <span
        data-testid="projected-send-impact"
        className={cn(
          "font-mono text-[11px] font-bold uppercase tabular-nums truncate",
          projectedImpact.unlocksOfficialRank
            ? "text-emerald-500"
            : projectedImpact.wasQualified &&
                projectedImpact.hasExactScorecard &&
                projectedImpact.entersTop10 &&
                projectedImpact.ratingDelta > 0.0005
              ? "text-blue-500"
              : bodyTextCls,
        )}
      >
        {summaryText}
      </span>
    );
  };

  const compactInputCls = cn(inputCls, "min-h-[42px]");

  return (
    <form
      id="asr-send-form"
      onSubmit={(e) => {
        if (showOptionalFields) setShowOptionalFields(false);
        onSubmit(e);
      }}
      className="relative space-y-2.5"
      noValidate
    >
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

      {/* 1. Video First */}
      <div id="asr-step-video">
        <VideoProofField
          id="asr-send-video"
          label="Video"
          value={videoUrl}
          onChange={onVideoUrlChange}
          uploadController={uploadController}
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
          onMinimize={onMinimize}
          challengeContext={selectedChallenge?.name}
          playerContext={playerName}
          isDark={isDark}
          inputCls={compactInputCls}
          bodyTextCls={bodyTextCls}
          surfaceCls={surfaceCls}
          onVideoMetaDetected={onVideoMetaDetected}
        />
      </div>

      {/* 2. Challenge + Zero-Shift Inline Projected Impact + 1-Row Repeater Felt LVL */}
      <div id="asr-step-challenge" className="space-y-1.5">
        <div className="flex items-center justify-between gap-2 min-h-[20px]">
          <div className="flex items-center gap-1.5 shrink-0">
            <label
              htmlFor="asr-send-challenge-search"
              className={cn(labelCls, "mb-0")}
            >
              Challenge
            </label>
            {selectedChallenge && challengeAutoFromClip && (
              <span className="font-mono text-[10px] font-bold uppercase text-emerald-500">
                · Clip GPS
              </span>
            )}
          </div>

          <div className="min-w-0 flex items-center justify-end">
            {!selectedChallenge ? (
              <button
                type="button"
                onClick={() => {
                  setRequestedNearbyDropdown(true);
                  setChallengeDropdownOpen(true);
                  onLocateNearby();
                }}
                disabled={isLocatingNearby}
                className="font-mono text-[11px] font-black uppercase text-blue-500 hover:underline inline-flex items-center gap-1 cursor-pointer disabled:opacity-55 whitespace-nowrap"
              >
                {isLocatingNearby ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : (
                  <LocateFixed size={12} />
                )}
                <span>NEAR ME</span>
              </button>
            ) : (
              renderInlineImpact()
            )}
          </div>
        </div>

        {selectedChallenge ? (
          <div className="space-y-1.5">
            <div
              className={cn(
                "min-h-[42px] rounded-xl border px-3 py-1.5 flex items-center justify-between gap-2",
                isDark
                  ? "bg-blue-500/10 border-blue-500/35 text-blue-100"
                  : "bg-blue-50 border-blue-500/35 text-blue-950",
              )}
            >
              <div className="min-w-0 flex items-center gap-2">
                <MapPin size={14} className="text-blue-500 shrink-0" />
                <span className="font-display text-xs font-black uppercase truncate">
                  {selectedChallenge.name}
                </span>
                {selectedChallenge.location && (
                  <span className="text-[11px] opacity-70 truncate hidden xs:inline sm:inline">
                    · {selectedChallenge.location}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {typeof selectedChallenge.lvl === "number" && selectedChallenge.lvl > 0 && (
                  <span className="font-mono text-xs font-black tabular-nums text-blue-500">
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
                  className="min-w-[38px] min-h-[38px] -mr-1.5 rounded-lg flex items-center justify-center hover:bg-blue-500/15 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            {/* Single-Row Repeater Consensus Bar */}
            {!isSetterOnChallenge &&
              typeof selectedChallenge.lvl === "number" &&
              selectedChallenge.lvl > 0 &&
              (() => {
                const assignedLvl = Math.max(
                  1,
                  Math.min(100, Math.round(selectedChallenge.lvl)),
                );
                const softerVal = Math.max(1, assignedLvl - 5);
                const harderVal = Math.min(100, assignedLvl + 5);
                const currentVote = feltLvl ?? assignedLvl;
                const isSofter = feltLvl !== null && feltLvl < assignedLvl;
                const isSpotOn = feltLvl !== null && feltLvl === assignedLvl;
                const isHarder = feltLvl !== null && feltLvl > assignedLvl;

                return (
                  <div
                    className={cn(
                      "min-h-[40px] rounded-xl border px-2.5 py-1 flex items-center justify-between gap-1.5",
                      surfaceCls,
                    )}
                  >
                    <span className="text-[10px] font-display font-black uppercase tracking-wider opacity-70 shrink-0">
                      Felt LVL
                    </span>

                    <div className="flex items-center gap-1 min-w-0">
                      <button
                        type="button"
                        aria-label="Decrease felt level by 1"
                        disabled={currentVote <= 1}
                        onClick={() =>
                          onFeltLvlChange(Math.max(1, currentVote - 1))
                        }
                        className={cn(
                          "min-w-[32px] min-h-[32px] rounded-lg border flex items-center justify-center cursor-pointer disabled:opacity-35",
                          isDark
                            ? "border-white/[0.1] text-zinc-300 hover:bg-white/[0.06]"
                            : "border-black/[0.1] text-zinc-700 hover:bg-black/[0.04]",
                        )}
                      >
                        <Minus size={12} />
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          onFeltLvlChange(feltLvl === softerVal ? null : softerVal)
                        }
                        className={cn(
                          "min-h-[32px] px-2 rounded-lg border font-mono text-[11px] font-black uppercase cursor-pointer transition-colors whitespace-nowrap",
                          isSofter
                            ? "bg-blue-600 border-blue-500 text-white"
                            : isDark
                              ? "border-white/[0.1] text-zinc-300 hover:bg-white/[0.06]"
                              : "border-black/[0.1] text-zinc-700 hover:bg-black/[0.04]",
                        )}
                      >
                        Softer
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          onFeltLvlChange(feltLvl !== null ? null : assignedLvl)
                        }
                        title={
                          feltLvl !== null
                            ? "Tap to clear felt LVL vote"
                            : "Vote official LVL as spot-on"
                        }
                        className={cn(
                          "min-h-[32px] px-2 rounded-lg border font-mono text-[11px] font-black uppercase tabular-nums cursor-pointer transition-colors whitespace-nowrap",
                          isSpotOn || feltLvl !== null
                            ? "bg-blue-500/15 border-blue-500/45 text-blue-500"
                            : isDark
                              ? "border-white/[0.1] text-zinc-300 hover:bg-white/[0.06]"
                              : "border-black/[0.1] text-zinc-700 hover:bg-black/[0.04]",
                        )}
                      >
                        LVL {currentVote}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          onFeltLvlChange(feltLvl === harderVal ? null : harderVal)
                        }
                        className={cn(
                          "min-h-[32px] px-2 rounded-lg border font-mono text-[11px] font-black uppercase cursor-pointer transition-colors whitespace-nowrap",
                          isHarder
                            ? "bg-blue-600 border-blue-500 text-white"
                            : isDark
                              ? "border-white/[0.1] text-zinc-300 hover:bg-white/[0.06]"
                              : "border-black/[0.1] text-zinc-700 hover:bg-black/[0.04]",
                        )}
                      >
                        Harder
                      </button>

                      <button
                        type="button"
                        aria-label="Increase felt level by 1"
                        disabled={currentVote >= 100}
                        onClick={() =>
                          onFeltLvlChange(Math.min(100, currentVote + 1))
                        }
                        className={cn(
                          "min-w-[32px] min-h-[32px] rounded-lg border flex items-center justify-center cursor-pointer disabled:opacity-35",
                          isDark
                            ? "border-white/[0.1] text-zinc-300 hover:bg-white/[0.06]"
                            : "border-black/[0.1] text-zinc-700 hover:bg-black/[0.04]",
                        )}
                      >
                        <Plus size={12} />
                      </button>
                    </div>
                  </div>
                );
              })()}
          </div>
        ) : (
          <div className="relative">
            <Search
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 opacity-55"
            />
            <input
              id="asr-send-challenge-search"
              type="text"
              role="combobox"
              aria-expanded={showChallengeFloatingMenu}
              aria-controls={
                showChallengeFloatingMenu ? "asr-send-challenge-listbox" : undefined
              }
              aria-activedescendant={
                showChallengeFloatingMenu && challengeActiveIdx >= 0
                  ? `asr-send-challenge-opt-${challengeActiveIdx}`
                  : undefined
              }
              aria-autocomplete="list"
              value={challengeQuery}
              onFocus={() => setChallengeDropdownOpen(true)}
              onBlur={() => {
                onAutoMatchChallengeQuery();
                if (challengeBlurTimerRef.current !== null) {
                  window.clearTimeout(challengeBlurTimerRef.current);
                }
                challengeBlurTimerRef.current = window.setTimeout(() => {
                  setChallengeDropdownOpen(false);
                }, 160);
              }}
              onChange={(e) => {
                onChallengeQueryChange(e.target.value);
                setChallengeDropdownOpen(true);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  if (challengeDropdownOpen) {
                    e.preventDefault();
                    setChallengeDropdownOpen(false);
                    setChallengeActiveIdx(-1);
                  }
                  return;
                }
                if (matchedChallenges.length === 0) return;
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setChallengeDropdownOpen(true);
                  setChallengeActiveIdx((prev) => (prev + 1) % matchedChallenges.length);
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setChallengeDropdownOpen(true);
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
                  setChallengeDropdownOpen(false);
                  setChallengeActiveIdx(-1);
                }
              }}
              placeholder="search challenge or city..."
              aria-label="Search challenge"
              autoComplete="off"
              className={cn(compactInputCls, "pl-9", challengeQuery ? "pr-10" : "pr-3")}
            />
            {challengeQuery ? (
              <button
                type="button"
                onClick={() => {
                  onChallengeQueryChange("");
                  setChallengeDropdownOpen(true);
                }}
                aria-label="Clear search"
                className="absolute right-0 top-1/2 -translate-y-1/2 min-w-[42px] min-h-[42px] flex items-center justify-center opacity-65 hover:opacity-100 cursor-pointer"
              >
                <X size={15} />
              </button>
            ) : null}

            {/* Zero-Layout-Shift Floating Challenge Results */}
            {showChallengeFloatingMenu && (
              <div
                id="asr-send-challenge-listbox"
                role="listbox"
                className={cn(
                  "absolute left-0 right-0 top-full mt-1 z-30 max-h-48 overflow-y-auto rounded-xl border divide-y shadow-2xl",
                  isDark
                    ? "bg-[#09090d] border-white/[0.12] divide-white/[0.06]"
                    : "bg-white border-black/[0.12] divide-black/[0.06]",
                )}
              >
                {showLastViewedInDropdown &&
                  lastViewedChallenge &&
                  (() => {
                    const lvl = Math.round(getSkillRating(lastViewedChallenge));
                    const loc = [
                      lastViewedChallenge.city,
                      lastViewedChallenge.country,
                    ]
                      .filter(Boolean)
                      .join(", ");
                    return (
                      <button
                        key={`last-viewed-${lastViewedChallenge.name}`}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          onSelectChallenge({
                            name: lastViewedChallenge.name,
                            lvl: lvl > 0 ? lvl : undefined,
                            location: loc || undefined,
                          });
                          setChallengeDropdownOpen(false);
                        }}
                        className={cn(
                          "w-full min-h-[42px] px-3 py-1.5 flex items-center justify-between gap-2 text-left cursor-pointer",
                          isDark ? "hover:bg-white/[0.05]" : "hover:bg-black/[0.03]",
                        )}
                      >
                        <div className="min-w-0 flex items-center gap-1.5">
                          <Clock size={13} className="text-blue-500 shrink-0" />
                          <span className="font-display text-xs font-black uppercase truncate">
                            {lastViewedChallenge.name}
                          </span>
                        </div>
                        <span className="shrink-0 font-mono text-[11px] opacity-70 tabular-nums">
                          LAST VIEWED{lvl > 0 ? ` · LVL ${lvl}` : ""}
                        </span>
                      </button>
                    );
                  })()}

                {showNearbyInDropdown &&
                  nearestChallenges.map(({ skill, distKm }) => {
                    const lvl = Math.round(getSkillRating(skill));
                    const loc = [skill.city, skill.country].filter(Boolean).join(", ");
                    return (
                      <button
                        key={skill.name}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          onSelectChallenge({
                            name: skill.name,
                            lvl: lvl > 0 ? lvl : undefined,
                            location: loc || undefined,
                          });
                          setChallengeDropdownOpen(false);
                        }}
                        className={cn(
                          "w-full min-h-[42px] px-3 py-1.5 flex items-center justify-between gap-2 text-left cursor-pointer",
                          isDark ? "hover:bg-white/[0.05]" : "hover:bg-black/[0.03]",
                        )}
                      >
                        <div className="min-w-0 flex items-center gap-1.5">
                          <MapPin size={13} className="text-blue-500 shrink-0" />
                          <span className="font-display text-xs font-black uppercase truncate">
                            {skill.name}
                          </span>
                        </div>
                        <span className="shrink-0 font-mono text-[11px] opacity-70 tabular-nums">
                          {distKm < 1
                            ? `${Math.round(distKm * 1000)}m`
                            : `${distKm.toFixed(1)}km`}
                          {lvl > 0 ? ` · LVL ${lvl}` : ""}
                        </span>
                      </button>
                    );
                  })}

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
                        setChallengeDropdownOpen(false);
                      }}
                      className={cn(
                        "w-full min-h-[42px] px-3 py-1.5 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer",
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
                        {loc && (
                          <div className="text-[11px] opacity-60 truncate">{loc}</div>
                        )}
                      </div>
                      {lvl > 0 && (
                        <span className="shrink-0 font-mono text-[11px] font-black tabular-nums opacity-80">
                          LVL {lvl}
                        </span>
                      )}
                    </button>
                  );
                })}

                {showNoMatchInDropdown && (
                  <div className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                    <span className={cn("truncate", bodyTextCls)}>
                      No match for &ldquo;{trimmedQuery}&rdquo;
                    </span>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setChallengeDropdownOpen(false);
                        onBridgeToNewChallenge(trimmedQuery);
                      }}
                      className="shrink-0 min-h-[36px] px-2 rounded-lg font-mono text-xs font-black uppercase text-blue-500 hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                    >
                      <span>SET CHALLENGE</span>
                      <ChevronRight size={13} />
                    </button>
                  </div>
                )}

                {nearbyError && !trimmedQuery && nearestChallenges.length === 0 && (
                  <div className={cn("px-3 py-2 text-xs", bodyTextCls)}>{nearbyError}</div>
                )}
              </div>
            )}
          </div>
        )}

        {/* 1-Line Unmatched Clip-GPS Promotion Bar */}
        {!selectedChallenge && unmatchedClipCoords && onPromoteClipToNewChallenge && (
          <div
            className={cn(
              "min-h-[38px] rounded-xl border px-3 py-1.5 flex items-center justify-between gap-2 text-xs",
              isDark
                ? "bg-blue-500/[0.09] border-blue-500/40 text-blue-100"
                : "bg-blue-50 border-blue-500/40 text-blue-950",
            )}
          >
            <span className="truncate inline-flex items-center gap-1.5 min-w-0">
              <MapPin size={13} className="text-blue-500 shrink-0" />
              <span className="truncate">No ASR challenge at clip GPS</span>
            </span>
            <button
              type="button"
              onClick={onPromoteClipToNewChallenge}
              className="shrink-0 min-h-[32px] px-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-mono text-[11px] font-black uppercase tracking-wider inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <span>SET CHALLENGE</span>
              <ChevronRight size={12} />
            </button>
          </div>
        )}
      </div>

      {/* 3. Player + Division (1 Row, Upward Floating Autocomplete) */}
      <div id="asr-step-player" className="space-y-1">
        <div className="flex items-center justify-between gap-2 min-h-[20px]">
          <label htmlFor="asr-send-player" className={cn(labelCls, "mb-0")}>
            Player
          </label>
          {exactMatchedPlayer ? (
            <span className="font-mono text-[11px] font-bold text-emerald-500 truncate">
              Matched{exactMatchedPlayer.region ? ` · ${exactMatchedPlayer.region}` : ""}
            </span>
          ) : needsFullNameNudge ? (
            <span className={cn("text-[11px]", bodyTextCls)}>First &amp; last name</span>
          ) : !resolvedDiv && playerName.trim().length >= 2 ? (
            <span className="font-mono text-[11px] font-bold text-blue-500">
              Tap MEN or WOMEN
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          <PersonAutocompleteInput
            id="asr-send-player"
            value={playerName}
            onChange={onPlayerNameChange}
            onSelectPerson={(person) => {
              const matched = matchedPlayers.find(
                (p) => p.pKey === person.key || p.name === person.name,
              );
              if (matched) {
                onPickMatchedPlayer(matched);
              } else {
                onPlayerNameChange(person.name);
                if (person.gender) onDivisionChange(person.gender);
                if (person.countryName) onPlayerCountryChange(person.countryName);
                if (person.shoe && !shoes) onShoesChange(person.shoe);
              }
            }}
            people={allPeople}
            placeholder="First & last name"
            ariaLabel="Player name"
            dropdownPlacement="top"
            isDark={isDark}
            inputCls={compactInputCls}
            className="flex-1 min-w-0"
          />

          <InspectorSegmentedControl<"M" | "F" | "">
            options={DIVISION_SEGMENT_OPTIONS}
            value={resolvedDiv}
            onChange={(next) => {
              if (next === "M" || next === "F") {
                onDivisionChange(next);
              }
            }}
            theme={isDark ? "dark" : "light"}
            ariaLabel="Player division"
            tone="subtle"
            className={cn(
              "shrink-0",
              !resolvedDiv &&
                playerName.trim().length >= 2 &&
                "ring-1 ring-blue-500/50",
            )}
          />
        </div>

        {!exactMatchedPlayer && fuzzyPlayerSuggestion && (
          <div
            className={cn(
              "min-h-[36px] rounded-xl border px-3 py-1 flex items-center justify-between gap-2 text-xs",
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
              ?
            </span>
            <button
              type="button"
              onClick={() => onPickMatchedPlayer(fuzzyPlayerSuggestion)}
              className="shrink-0 min-h-[30px] px-2.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 font-mono text-[11px] font-black uppercase cursor-pointer"
            >
              USE
            </button>
          </div>
        )}
      </div>

      {/* 4. Date + Optional Upward Popout */}
      <div id="asr-step-date" className="space-y-1">
        <div className="flex items-center justify-between gap-2 min-h-[20px]">
          <div className="flex items-center gap-1.5">
            <label htmlFor="asr-send-date" className={cn(labelCls, "mb-0")}>
              Date
            </label>
            {dateAutoFromClip && (
              <span className="font-mono text-[10px] font-bold uppercase text-emerald-500">
                · From Clip
              </span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-[1.2fr_1fr] gap-2">
          <input
            id="asr-send-date"
            type="date"
            value={sendDate}
            max={todayIso}
            onChange={(e) => onSendDateChange(e.target.value)}
            aria-label="Send date"
            className={cn(compactInputCls, "px-2.5 font-mono")}
          />

          <button
            type="button"
            onClick={() => setShowOptionalFields((v) => !v)}
            aria-expanded={showOptionalFields}
            className={cn(
              "min-h-[42px] px-3 rounded-xl border font-mono text-xs font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap",
              optionalFilledCount > 0
                ? isDark
                  ? "bg-blue-500/12 border-blue-500/35 text-blue-200"
                  : "bg-blue-50 border-blue-500/35 text-blue-800"
                : isDark
                  ? "bg-white/[0.03] border-white/[0.1] text-zinc-300 hover:bg-white/[0.07]"
                  : "bg-black/[0.02] border-black/[0.12] text-zinc-700 hover:bg-black/[0.05]",
            )}
          >
            <SlidersHorizontal size={13} className="shrink-0" />
            <span>
              Optional{optionalFilledCount > 0 ? ` · +${optionalFilledCount}` : ""}
            </span>
          </button>
        </div>
      </div>

      {/* Upward Floating Optional Overlay (0px modal height growth) */}
      {showOptionalFields && (
        <>
          <div
            aria-hidden="true"
            onClick={() => setShowOptionalFields(false)}
            className="absolute -inset-2 z-30 rounded-xl bg-black/45"
          />
          <div
            role="dialog"
            aria-label="Optional send details"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setShowOptionalFields(false);
              }
            }}
            className={cn(
              "absolute inset-x-0 bottom-0 z-40 rounded-2xl border p-3 space-y-2.5 shadow-2xl",
              isDark
                ? "bg-[#09090d] border-white/[0.14]"
                : "bg-white border-black/[0.14]",
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <span className={cn(labelCls, "mb-0")}>Optional info</span>
              <button
                type="button"
                onClick={() => setShowOptionalFields(false)}
                className="min-h-[34px] px-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-mono text-[11px] font-black uppercase cursor-pointer"
              >
                DONE
              </button>
            </div>

            <PersonAutocompleteInput
              id="asr-send-filmer"
              value={filmer}
              onChange={onFilmerChange}
              people={allPeople}
              placeholder="Filmer name"
              ariaLabel="Filmer name"
              dropdownPlacement="top"
              isDark={isDark}
              inputCls={compactInputCls}
            />

            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={shoes}
                onChange={(e) => onShoesChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    setShowOptionalFields(false);
                  }
                }}
                placeholder="Shoes"
                aria-label="Shoes"
                className={compactInputCls}
              />
              <input
                type="text"
                value={camera}
                onChange={(e) => onCameraChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    setShowOptionalFields(false);
                  }
                }}
                placeholder="Camera"
                aria-label="Camera"
                className={compactInputCls}
              />
            </div>

            {!exactMatchedPlayer && (
              <input
                type="text"
                value={playerCountry}
                onChange={(e) => onPlayerCountryChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    setShowOptionalFields(false);
                  }
                }}
                placeholder="Player country (e.g. USA, Japan)"
                aria-label="Player country"
                className={compactInputCls}
              />
            )}
          </div>
        </>
      )}

      {submitError && (
        <div
          ref={errorRef}
          role="alert"
          className={cn(
            "rounded-xl border px-3 py-2 text-xs flex items-start gap-2",
            isDark
              ? "bg-rose-500/10 border-rose-500/30 text-rose-200"
              : "bg-rose-50 border-rose-500/30 text-rose-800",
          )}
        >
          <AlertCircle size={14} className="shrink-0 mt-0.5 text-rose-500" />
          <span>{submitError}</span>
        </div>
      )}

      {showSkoolFallback && (
        <div className={cn("rounded-xl border p-3 space-y-2", surfaceCls)}>
          <div className="text-xs font-semibold">
            Direct submit unavailable — copy your details and post in Apex Skool:
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onCopySkoolPost}
              className="min-h-[42px] rounded-lg border border-blue-500/40 px-3 font-mono text-xs font-black uppercase inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {copiedSkool ? <Check size={13} /> : <Copy size={13} />}
              <span>{copiedSkool ? "COPIED" : "COPY DETAILS"}</span>
            </button>
            <a
              href={appendStoredUtms(CONFIG.LINKS.SKOOL_AUDIT)}
              target="_blank"
              rel="noopener noreferrer"
              onClick={onCopySkoolPost}
              className="min-h-[42px] rounded-lg bg-blue-600 text-white px-3 font-mono text-xs font-black uppercase inline-flex items-center justify-center gap-1.5"
            >
              <span>OPEN SKOOL</span>
              <ArrowUpRight size={12} />
            </a>
          </div>
        </div>
      )}
    </form>
  );
}
