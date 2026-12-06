import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Calendar,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  Loader2,
  Minus,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Video,
} from "lucide-react";
import { cn, CONFIG, getSkillTierConfig } from "../../../lib/asr-utils";
import {
  formatLocalIsoDate,
  formatLocalYesterdayIsoDate,
  parseAndFormatCoordinates,
  type UploadedClipMeta,
  type VideoProofValidationResult,
} from "../../../lib/submission-utils";
import { PersonAutocompleteInput } from "./PersonAutocompleteInput";
import { SpotPinPicker } from "./SpotPinPicker";
import { VideoProofField } from "./VideoProofField";
import {
  LEVEL_TIER_PRESETS,
  type ChallengeStep,
  type NearbyPinMarker,
  type PersonSuggestion,
  type PlaceSearchResult,
  type UploadCapabilities,
  type VideoMetaDetected,
} from "./types";

interface SubmitChallengeFormProps {
  honeypot: string;
  onHoneypotChange: (v: string) => void;
  challengeStep: ChallengeStep;
  onStepChange: (s: ChallengeStep) => void;
  stepHint: string | null;
  onStepHintChange: (msg: string | null) => void;
  coordsInput: string;
  onCoordsChange: (v: string) => void;
  onApplyCoordsAndGeocode: (lat: number, lng: number) => Promise<void>;
  onSelectGeocodedPlace: (place: PlaceSearchResult) => void;
  city: string;
  stateProv: string;
  country: string;
  onCityChange: (v: string) => void;
  onStateChange: (v: string) => void;
  onCountryChange: (v: string) => void;
  userLocation: [number, number] | null;
  onUseCurrentGps: () => void;
  isLocatingGps: boolean;
  isReverseGeocoding?: boolean;
  geoAutoFillVersion?: number;
  geoMessage: string | null;
  onGeoMessage: (msg: string | null) => void;
  nearbyChallenges: NearbyPinMarker[];
  coordsFromVideoMeta?: boolean;
  provisionalChallengeName: string;
  challengeType: string;
  onChallengeTypeChange: (v: string) => void;
  challengeTypeOptions: string[];
  description: string;
  onDescriptionChange: (v: string) => void;
  proposedLvl: number | null;
  onProposedLvlChange: (v: number) => void;
  leadSetters: string;
  onLeadSettersChange: (v: string) => void;
  assistantSetters: string;
  onAssistantSettersChange: (v: string) => void;
  firstSender: string;
  onFirstSenderChange: (v: string) => void;
  firstSenderDivision: "M" | "F" | "";
  onFirstSenderDivisionChange: (div: "M" | "F") => void;
  challengeVideoUrl: string;
  onChallengeVideoUrlChange: (v: string) => void;
  uploadedClipMeta: UploadedClipMeta | null;
  onUploadedClipMetaChange: (meta: UploadedClipMeta | null) => void;
  challengeStartAtText: string;
  onChallengeStartAtChange: (v: string) => void;
  challengeVideoCheck: VideoProofValidationResult | null;
  videoMetaHint: string | null;
  onOpenVideo: (url: string, title: string) => void;
  capabilities: UploadCapabilities;
  capabilitiesLoading: boolean;
  isVideoUploading: boolean;
  uploadProgress: number | null;
  uploadError: string | null;
  isQueuedAutoSubmit: boolean;
  dateSet: string;
  onDateSetChange: (v: string) => void;
  challengeFilmer: string;
  onChallengeFilmerChange: (v: string) => void;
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

export function SubmitChallengeForm({
  honeypot,
  onHoneypotChange,
  challengeStep,
  onStepChange,
  stepHint,
  onStepHintChange,
  coordsInput,
  onCoordsChange,
  onApplyCoordsAndGeocode,
  onSelectGeocodedPlace,
  city,
  stateProv,
  country,
  onCityChange,
  onStateChange,
  onCountryChange,
  userLocation,
  onUseCurrentGps,
  isLocatingGps,
  isReverseGeocoding = false,
  geoAutoFillVersion = 0,
  geoMessage,
  onGeoMessage,
  nearbyChallenges,
  coordsFromVideoMeta = false,
  provisionalChallengeName,
  challengeType,
  onChallengeTypeChange,
  challengeTypeOptions,
  description,
  onDescriptionChange,
  proposedLvl,
  onProposedLvlChange,
  leadSetters,
  onLeadSettersChange,
  assistantSetters,
  onAssistantSettersChange,
  firstSender,
  onFirstSenderChange,
  firstSenderDivision,
  onFirstSenderDivisionChange,
  challengeVideoUrl,
  onChallengeVideoUrlChange,
  uploadedClipMeta,
  onUploadedClipMetaChange,
  challengeStartAtText,
  onChallengeStartAtChange,
  challengeVideoCheck,
  videoMetaHint,
  onOpenVideo,
  capabilities,
  capabilitiesLoading,
  isVideoUploading,
  uploadProgress,
  uploadError,
  isQueuedAutoSubmit,
  dateSet,
  onDateSetChange,
  challengeFilmer,
  onChallengeFilmerChange,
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
}: SubmitChallengeFormProps) {
  const [showOptionalLineDetails, setShowOptionalLineDetails] = useState(false);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const errorRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if ((submitError || stepHint) && errorRef.current) {
      errorRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [submitError, stepHint]);

  const proposedTier = useMemo(
    () => (proposedLvl !== null ? getSkillTierConfig(proposedLvl) : null),
    [proposedLvl],
  );
  const proposedTierPreset = useMemo(
    () =>
      proposedTier
        ? LEVEL_TIER_PRESETS.find((t) => t.label === proposedTier.tierName) || LEVEL_TIER_PRESETS[2]
        : null,
    [proposedTier],
  );

  const step1Valid = Boolean(
    (challengeVideoCheck?.ok || isVideoUploading) &&
      (firstSenderDivision === "M" || firstSenderDivision === "F"),
  );
  const step2Valid = Boolean(
    parseAndFormatCoordinates(coordsInput) && city.trim() && country.trim(),
  );
  const step3Valid = Boolean(
    description.trim().length >= 6 &&
      proposedLvl !== null &&
      proposedLvl >= 1 &&
      leadSetters.trim().length >= 2,
  );

  const todayIso = formatLocalIsoDate();
  const yesterdayIso = formatLocalYesterdayIsoDate();
  const dateDisplayLabel =
    dateSet === todayIso
      ? "Today"
      : dateSet === yesterdayIso
        ? "Yesterday"
        : dateSet;

  return (
    <form id="asr-challenge-form" onSubmit={onSubmit} className="space-y-4" noValidate>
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

      {/* Video-First Step Header: 1. Video -> 2. Spot -> 3. Line (green only when actually complete) */}
      <div className="grid grid-cols-3 gap-1.5">
        {(
          [
            { step: 1 as ChallengeStep, label: "1. Video", done: step1Valid },
            { step: 2 as ChallengeStep, label: "2. Spot", done: step2Valid },
            { step: 3 as ChallengeStep, label: "3. Line", done: step3Valid },
          ] as const
        ).map((s) => (
          <button
            key={s.step}
            type="button"
            onClick={() => {
              onStepHintChange(null);
              onStepChange(s.step);
            }}
            className={cn(
              "min-h-[44px] rounded-lg border px-2 font-mono text-xs font-black uppercase tracking-wider inline-flex items-center justify-center gap-1 transition-colors cursor-pointer",
              challengeStep === s.step
                ? "bg-purple-600/15 border-purple-500 text-purple-500"
                : s.done
                  ? isDark
                    ? "bg-emerald-500/12 border-emerald-500/35 text-emerald-400"
                    : "bg-emerald-50 border-emerald-500/35 text-emerald-700"
                  : isDark
                    ? "border-white/[0.1] text-zinc-400"
                    : "border-black/[0.1] text-zinc-600",
            )}
          >
            {s.done && challengeStep !== s.step && <Check size={12} className="shrink-0" />}
            <span>{s.label}</span>
          </button>
        ))}
      </div>

      {/* Live Background Upload Banner across Steps 2 & 3 (surfaces failures immediately!) */}
      {challengeStep !== 1 && (isVideoUploading || challengeVideoCheck?.ok || Boolean(uploadError)) && (
        <div
          className={cn(
            "rounded-xl border px-3 py-2 flex items-center justify-between gap-2 text-xs",
            uploadError && !isVideoUploading
              ? isDark
                ? "bg-rose-500/10 border-rose-500/30 text-rose-200"
                : "bg-rose-50 border-rose-500/30 text-rose-800"
              : isVideoUploading
                ? surfaceCls
                : isDark
                  ? "bg-purple-500/[0.08] border-purple-500/30 text-purple-200"
                  : "bg-purple-50 border-purple-500/30 text-purple-900",
          )}
        >
          <span className="inline-flex items-center gap-1.5 min-w-0 truncate font-medium">
            {uploadError && !isVideoUploading ? (
              <>
                <AlertCircle size={13} className="text-rose-500 shrink-0" />
                <span className="truncate">Video upload failed — tap to retry</span>
              </>
            ) : isVideoUploading ? (
              <>
                <Loader2 size={13} className="animate-spin text-purple-500 shrink-0" />
                <span className="truncate font-mono text-[11px] tabular-nums">
                  {isQueuedAutoSubmit
                    ? `Auto-submitting at 100% · ${uploadProgress ?? 1}%`
                    : `Uploading video · ${uploadProgress ?? 1}%`}
                </span>
              </>
            ) : (
              <>
                <Video size={13} className="text-purple-500 shrink-0" />
                <span className="truncate">Clip attached</span>
              </>
            )}
          </span>
          <button
            type="button"
            onClick={() => onStepChange(1)}
            className={cn(
              "shrink-0 min-h-[44px] px-2.5 font-mono text-xs font-black uppercase hover:underline cursor-pointer",
              uploadError && !isVideoUploading ? "text-rose-500" : "text-purple-500",
            )}
          >
            {uploadError && !isVideoUploading ? "RETRY" : isVideoUploading ? "VIEW" : "EDIT"}
          </button>
        </div>
      )}

      {/* STEP 1: VIDEO FIRST (kept mounted via CSS `hidden` so camera-roll upload runs in background!) */}
      <div className={cn("space-y-3.5", challengeStep !== 1 && "hidden")}>
        <VideoProofField
          id="asr-set-video"
          label="Demo / 1st Send Video"
          value={challengeVideoUrl}
          onChange={(v) => {
            onChallengeVideoUrlChange(v);
            onStepHintChange(null);
          }}
          uploadedClipMeta={uploadedClipMeta}
          onUploadedClipMetaChange={onUploadedClipMetaChange}
          startAtText={challengeStartAtText}
          onStartAtChange={onChallengeStartAtChange}
          validation={challengeVideoCheck}
          previewTitle={`${provisionalChallengeName || "NEW CHALLENGE"} · DEMO`}
          onOpenVideo={onOpenVideo}
          capabilities={capabilities}
          capabilitiesLoading={capabilitiesLoading}
          isQueuedAutoSubmit={isQueuedAutoSubmit}
          challengeContext={provisionalChallengeName || city}
          playerContext={firstSender || leadSetters}
          isDark={isDark}
          inputCls={inputCls}
          bodyTextCls={bodyTextCls}
          surfaceCls={surfaceCls}
          onUploadingChange={onUploadingChange}
          onUploadProgressChange={onUploadProgressChange}
          onUploadErrorChange={onUploadErrorChange}
          onVideoMetaDetected={onVideoMetaDetected}
        />

        {videoMetaHint && (
          <div className="text-[11px] text-purple-500 flex items-center gap-1.5 font-medium">
            <Sparkles size={12} className="shrink-0" />
            <span>{videoMetaHint}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div>
            <label htmlFor="asr-set-sender" className={labelCls}>
              Player in Video (1st Send)
            </label>
            <PersonAutocompleteInput
              id="asr-set-sender"
              value={firstSender}
              onChange={(val) => {
                onFirstSenderChange(val);
                if (!leadSetters || leadSetters === firstSender) {
                  onLeadSettersChange(val);
                }
              }}
              onSelectPerson={(person) => {
                if (person.gender) onFirstSenderDivisionChange(person.gender);
                if (!leadSetters || leadSetters === firstSender) {
                  onLeadSettersChange(person.name);
                }
              }}
              people={allPeople}
              placeholder="First & last name"
              isDark={isDark}
              inputCls={inputCls}
            />
          </div>
          <div>
            <span id="asr-set-division-label" className={labelCls}>
              Division
            </span>
            <div
              role="radiogroup"
              aria-labelledby="asr-set-division-label"
              className={cn(
                "grid grid-cols-2 gap-1 p-1 rounded-xl border min-h-[46px]",
                !firstSenderDivision
                  ? "border-purple-500/50 bg-purple-500/[0.05]"
                  : isDark
                    ? "bg-zinc-950 border-white/[0.08]"
                    : "bg-zinc-100 border-black/[0.08]",
              )}
            >
              {(["M", "F"] as const).map((div) => (
                <button
                  key={div}
                  type="button"
                  role="radio"
                  aria-checked={firstSenderDivision === div}
                  onClick={() => {
                    onFirstSenderDivisionChange(div);
                    onStepHintChange(null);
                  }}
                  className={cn(
                    "min-h-[44px] rounded-lg font-mono text-xs font-black uppercase cursor-pointer transition-colors",
                    firstSenderDivision === div
                      ? "bg-purple-600 text-white"
                      : "opacity-70 hover:opacity-100",
                  )}
                >
                  {div === "M" ? "MEN" : "WOMEN"}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Compact Date bar */}
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => setShowDatePicker((v) => !v)}
            className="min-h-[44px] text-xs font-mono font-bold uppercase tracking-wider inline-flex items-center gap-1.5 opacity-85 hover:opacity-100 cursor-pointer"
          >
            <Calendar size={14} className="text-purple-500" />
            <span>Date Set: {dateDisplayLabel}</span>
            <span className="text-purple-500 underline underline-offset-2">Change</span>
          </button>

          {showDatePicker && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onDateSetChange(todayIso)}
                className={cn(
                  "min-h-[44px] px-3 rounded-xl border font-mono text-[11px] font-black uppercase cursor-pointer transition-colors whitespace-nowrap",
                  dateSet === todayIso
                    ? "bg-purple-600 border-purple-500 text-white"
                    : isDark
                      ? "border-white/[0.1] text-zinc-300 hover:bg-white/[0.05]"
                      : "border-black/[0.1] text-zinc-700 hover:bg-black/[0.04]",
                )}
              >
                TODAY
              </button>
              <button
                type="button"
                onClick={() => onDateSetChange(yesterdayIso)}
                className={cn(
                  "min-h-[44px] px-3 rounded-xl border font-mono text-[11px] font-black uppercase cursor-pointer transition-colors whitespace-nowrap",
                  dateSet === yesterdayIso
                    ? "bg-purple-600 border-purple-500 text-white"
                    : isDark
                      ? "border-white/[0.1] text-zinc-300 hover:bg-white/[0.05]"
                      : "border-black/[0.1] text-zinc-700 hover:bg-black/[0.04]",
                )}
              >
                YESTERDAY
              </button>
              <input
                id="asr-set-date"
                type="date"
                value={dateSet}
                max={todayIso}
                onChange={(e) => onDateSetChange(e.target.value)}
                aria-label="Date set"
                className={cn(inputCls, "min-w-[140px] flex-1 font-mono")}
              />
            </div>
          )}
        </div>
      </div>

      {/* STEP 2: SPOT PIN (Satellite default zoom 18 + existing nearby ASR pins) */}
      {challengeStep === 2 && (
        <div className="space-y-3.5">
          <SpotPinPicker
            coordsInput={coordsInput}
            onCoordsChange={(v) => {
              onCoordsChange(v);
              onStepHintChange(null);
            }}
            onApplyCoordsAndGeocode={onApplyCoordsAndGeocode}
            onSelectGeocodedPlace={(place) => {
              onSelectGeocodedPlace(place);
              onStepHintChange(null);
            }}
            city={city}
            stateProv={stateProv}
            country={country}
            onCityChange={(v) => {
              onCityChange(v);
              onStepHintChange(null);
            }}
            onStateChange={onStateChange}
            onCountryChange={(v) => {
              onCountryChange(v);
              onStepHintChange(null);
            }}
            userLocation={userLocation}
            onUseCurrentGps={onUseCurrentGps}
            isLocatingGps={isLocatingGps}
            isReverseGeocoding={isReverseGeocoding}
            geoAutoFillVersion={geoAutoFillVersion}
            geoMessage={geoMessage}
            onGeoMessage={onGeoMessage}
            nearbyChallenges={nearbyChallenges}
            coordsFromVideoMeta={coordsFromVideoMeta}
            isDark={isDark}
            inputCls={inputCls}
            labelCls={labelCls}
            bodyTextCls={bodyTextCls}
            surfaceCls={surfaceCls}
          />

          {provisionalChallengeName && (
            <div
              className={cn(
                "rounded-xl border px-3 py-2 flex items-center justify-between gap-2 text-xs",
                surfaceCls,
              )}
            >
              <span className="opacity-70">Next City Name</span>
              <span className="font-display font-black uppercase text-purple-500">
                {provisionalChallengeName}
              </span>
            </div>
          )}
        </div>
      )}

      {/* STEP 3: LINE, LEVEL, SETTER */}
      {challengeStep === 3 && (
        <div className="space-y-3.5">
          <div>
            <label htmlFor="asr-set-desc" className={labelCls}>
              How to do the challenge (start &amp; finish)
            </label>
            <textarea
              id="asr-set-desc"
              rows={3}
              value={description}
              onChange={(e) => onDescriptionChange(e.target.value)}
              placeholder="e.g. Start on the red bench, jump to the concrete wall, stick the landing. Mention anything off-limits."
              className={cn(inputCls, "min-h-[92px] resize-y")}
            />
          </div>

          {/* Tier Quick-Tap Buttons + Fine-Tune Slider & Steppers */}
          <div
            className={cn(
              "rounded-xl border p-3.5 space-y-3 transition-colors",
              proposedLvl === null ? "border-purple-500/45 bg-purple-500/[0.04]" : surfaceCls,
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                id="asr-set-lvl-label"
                className={cn(
                  "text-xs font-display font-black uppercase tracking-[0.12em]",
                  isDark ? "text-zinc-300" : "text-zinc-700",
                )}
              >
                Estimated Difficulty (Level)
              </span>
              {proposedLvl !== null && proposedTier ? (
                <span className="font-mono text-xs font-black tabular-nums">
                  LVL {proposedLvl} · {proposedTier.tierName}
                </span>
              ) : (
                <span className="font-mono text-xs font-black uppercase text-purple-500">
                  TAP A TIER
                </span>
              )}
            </div>

            <div
              role="radiogroup"
              aria-labelledby="asr-set-lvl-label"
              className="grid grid-cols-5 gap-1"
            >
              {LEVEL_TIER_PRESETS.map((tier) => {
                const isSelected = Boolean(proposedTier && proposedTier.tierName === tier.label);
                return (
                  <button
                    key={tier.label}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    onClick={() => onProposedLvlChange(tier.midpoint)}
                    className={cn(
                      "min-h-[46px] rounded-lg border px-1 py-1 flex flex-col items-center justify-center leading-tight cursor-pointer transition-colors",
                      isSelected
                        ? tier.activeCls
                        : isDark
                          ? "border-white/[0.12] text-zinc-300 hover:bg-white/[0.06]"
                          : "border-black/[0.12] text-zinc-700 hover:bg-black/[0.04]",
                    )}
                  >
                    <span className="font-display text-[11px] font-black uppercase">
                      {tier.label}
                    </span>
                    <span className="font-mono text-[10px] opacity-80 tabular-nums">
                      {tier.range}
                    </span>
                  </button>
                );
              })}
            </div>

            {proposedLvl !== null && (
              <div className="flex items-center gap-2.5 pt-0.5">
                <button
                  type="button"
                  onClick={() => onProposedLvlChange(Math.max(1, proposedLvl - 1))}
                  disabled={proposedLvl <= 1}
                  aria-label="Decrease level by 1"
                  className={cn(
                    "min-w-[44px] min-h-[44px] rounded-xl border flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed",
                    isDark
                      ? "border-white/[0.14] text-zinc-200 hover:bg-white/[0.07]"
                      : "border-black/[0.14] text-zinc-800 hover:bg-black/[0.05]",
                  )}
                >
                  <Minus size={16} strokeWidth={2.5} />
                </button>
                <input
                  id="asr-set-lvl"
                  type="range"
                  min={1}
                  max={100}
                  step={1}
                  value={proposedLvl}
                  aria-label="Fine-tune level from 1 to 100"
                  onChange={(e) => onProposedLvlChange(Number(e.target.value))}
                  className="flex-1 accent-purple-600 cursor-pointer h-6"
                />
                <button
                  type="button"
                  onClick={() => onProposedLvlChange(Math.min(100, proposedLvl + 1))}
                  disabled={proposedLvl >= 100}
                  aria-label="Increase level by 1"
                  className={cn(
                    "min-w-[44px] min-h-[44px] rounded-xl border flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed",
                    isDark
                      ? "border-white/[0.14] text-zinc-200 hover:bg-white/[0.07]"
                      : "border-black/[0.14] text-zinc-800 hover:bg-black/[0.05]",
                  )}
                >
                  <Plus size={16} strokeWidth={2.5} />
                </button>
              </div>
            )}

            <p className={cn("text-xs leading-snug", bodyTextCls)}>
              {proposedTierPreset ? (
                <>
                  <strong className={isDark ? "text-zinc-200" : "text-zinc-900"}>
                    {proposedTierPreset.label}:
                  </strong>{" "}
                  {proposedTierPreset.desc}. Use − / + or slide to fine-tune — admins confirm the
                  final Level.
                </>
              ) : (
                "Tap one of the 5 tiers above to pick a starting Level — admins confirm the final rating."
              )}
            </p>
          </div>

          <div>
            <label htmlFor="asr-set-leads" className={labelCls}>
              Who Created This Spot? (Lead Setter)
            </label>
            <PersonAutocompleteInput
              id="asr-set-leads"
              value={leadSetters}
              onChange={onLeadSettersChange}
              people={allPeople}
              multi
              placeholder="First & last name (comma-separated for co-setters)"
              isDark={isDark}
              inputCls={inputCls}
            />
          </div>

          {/* Single Optional Details Drawer */}
          <div>
            <button
              type="button"
              onClick={() => setShowOptionalLineDetails((v) => !v)}
              className="min-h-[44px] text-xs font-mono font-bold uppercase tracking-wider inline-flex items-center gap-1.5 opacity-85 hover:opacity-100 cursor-pointer"
            >
              <SlidersHorizontal size={14} />
              <span>Optional: Spot Type, Co-Setters, Filmer</span>
              <ChevronDown
                size={14}
                className={cn("transition-transform", showOptionalLineDetails && "rotate-180")}
              />
            </button>

            {showOptionalLineDetails && (
              <div className={cn("mt-2 rounded-xl border p-3.5 space-y-3", surfaceCls)}>
                <div>
                  <label className={labelCls}>Spot Type</label>
                  <div className="flex flex-wrap gap-1.5">
                    {challengeTypeOptions.map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => onChallengeTypeChange(t)}
                        className={cn(
                          "min-h-[44px] px-3.5 rounded-lg border font-mono text-xs font-bold uppercase cursor-pointer transition-colors",
                          challengeType === t
                            ? "bg-purple-600 border-purple-500 text-white"
                            : isDark
                              ? "border-white/[0.12] text-zinc-300 hover:bg-white/[0.06]"
                              : "border-black/[0.12] text-zinc-700 hover:bg-black/[0.04]",
                        )}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="asr-set-assists" className={labelCls}>
                      Assistant Setter(s)
                    </label>
                    <PersonAutocompleteInput
                      id="asr-set-assists"
                      value={assistantSetters}
                      onChange={onAssistantSettersChange}
                      people={allPeople}
                      multi
                      placeholder="Optional"
                      isDark={isDark}
                      inputCls={inputCls}
                    />
                  </div>
                  <div>
                    <label htmlFor="asr-set-filmer" className={labelCls}>
                      Filmer
                    </label>
                    <PersonAutocompleteInput
                      id="asr-set-filmer"
                      value={challengeFilmer}
                      onChange={onChallengeFilmerChange}
                      people={allPeople}
                      placeholder="Optional"
                      isDark={isDark}
                      inputCls={inputCls}
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Shared Step Hints, Validation Errors & Skool Fallback (visible on ALL steps!) */}
      {(stepHint || submitError) && (
        <div ref={errorRef} className="space-y-2">
          {stepHint && !submitError && (
            <div role="status" className="text-xs text-amber-500 flex items-start gap-1.5">
              <AlertCircle size={14} className="shrink-0 mt-0.5" />
              <span>{stepHint}</span>
            </div>
          )}

          {submitError && (
            <div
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
        </div>
      )}

      {showSkoolFallback && (
        <div className={cn("rounded-xl border p-3 space-y-2", surfaceCls)}>
          <div className="text-xs font-semibold">
            Couldn&apos;t send directly right now — copy your challenge details and share in Apex Skool:
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onCopySkoolPost}
              className="min-h-[44px] rounded-lg border border-purple-500/40 px-3 font-mono text-xs font-black uppercase inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {copiedSkool ? <Check size={13} /> : <Copy size={13} />}
              <span>{copiedSkool ? "COPIED" : "COPY DETAILS"}</span>
            </button>
            <a
              href={CONFIG.LINKS.SKOOL_AUDIT}
              target="_blank"
              rel="noopener noreferrer"
              onClick={onCopySkoolPost}
              className="min-h-[44px] rounded-lg bg-purple-600 text-white px-3 font-mono text-xs font-black uppercase inline-flex items-center justify-center gap-1.5"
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
