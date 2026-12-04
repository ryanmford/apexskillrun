import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  Loader2,
  Plus,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { cn, CONFIG, getSkillTierConfig } from "../../../lib/asr-utils";
import {
  formatLocalIsoDate,
  formatLocalYesterdayIsoDate,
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
  geoMessage: string | null;
  onGeoMessage: (msg: string | null) => void;
  nearbyChallenges: NearbyPinMarker[];
  provisionalChallengeName: string;
  challengeType: string;
  onChallengeTypeChange: (v: string) => void;
  challengeTypeOptions: string[];
  description: string;
  onDescriptionChange: (v: string) => void;
  proposedLvl: number;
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
  challengeStartAtText: string;
  onChallengeStartAtChange: (v: string) => void;
  challengeVideoCheck: VideoProofValidationResult | null;
  videoMetaHint: string | null;
  onOpenVideo: (url: string, title: string) => void;
  capabilities: UploadCapabilities;
  dateSet: string;
  onDateSetChange: (v: string) => void;
  challengeFilmer: string;
  onChallengeFilmerChange: (v: string) => void;
  allPeople: PersonSuggestion[];
  hasValidSpot: boolean;
  submitError: string | null;
  onClearError: () => void;
  showSkoolFallback: boolean;
  copiedSkool: boolean;
  onCopySkoolPost: () => void;
  isSubmitting: boolean;
  onUploadingChange: (uploading: boolean) => void;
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
  geoMessage,
  onGeoMessage,
  nearbyChallenges,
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
  challengeStartAtText,
  onChallengeStartAtChange,
  challengeVideoCheck,
  videoMetaHint,
  onOpenVideo,
  capabilities,
  dateSet,
  onDateSetChange,
  challengeFilmer,
  onChallengeFilmerChange,
  allPeople,
  hasValidSpot,
  submitError,
  onClearError,
  showSkoolFallback,
  copiedSkool,
  onCopySkoolPost,
  isSubmitting,
  onUploadingChange,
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
  const [isVideoUploading, setIsVideoUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [stepHint, setStepHint] = useState<string | null>(null);
  const errorRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (submitError && errorRef.current) {
      errorRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [submitError]);

  const handleUploadingChange = (uploading: boolean) => {
    setIsVideoUploading(uploading);
    onUploadingChange(uploading);
  };

  const proposedTier = useMemo(() => getSkillTierConfig(proposedLvl), [proposedLvl]);

  const todayIso = formatLocalIsoDate();
  const yesterdayIso = formatLocalYesterdayIsoDate();
  const dateDisplayLabel =
    dateSet === todayIso
      ? "Today"
      : dateSet === yesterdayIso
        ? "Yesterday"
        : dateSet;

  // Step 1 (Video) can advance as soon as a valid video is picked OR is actively uploading in background!
  const handleAdvanceFromStep1 = () => {
    onClearError();
    if (!isVideoUploading && (!challengeVideoCheck || !challengeVideoCheck.ok)) {
      setStepHint("Pick a video from your phone or paste your demo link first.");
      return;
    }
    if (firstSenderDivision !== "M" && firstSenderDivision !== "F") {
      setStepHint("Tap MEN or WOMEN for the player in the video.");
      return;
    }
    if (!leadSetters.trim() && firstSender.trim()) {
      onLeadSettersChange(firstSender.trim());
    }
    setStepHint(null);
    onStepChange(2);
  };

  const handleAdvanceFromStep2 = () => {
    onClearError();
    if (!hasValidSpot) {
      setStepHint("Drop a pin, tap GPS, or search the spot — and make sure City & Country are filled.");
      return;
    }
    setStepHint(null);
    onStepChange(3);
  };

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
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

      {/* Video-First Step Header: 1. Video -> 2. Spot -> 3. Line */}
      <div className="grid grid-cols-3 gap-1.5">
        {(
          [
            { step: 1 as ChallengeStep, label: "1. Video" },
            { step: 2 as ChallengeStep, label: "2. Spot" },
            { step: 3 as ChallengeStep, label: "3. Line" },
          ] as const
        ).map((s) => (
          <button
            key={s.step}
            type="button"
            onClick={() => {
              setStepHint(null);
              onStepChange(s.step);
            }}
            className={cn(
              "min-h-[38px] rounded-lg border px-2 font-mono text-[10px] font-black uppercase tracking-wider transition-colors cursor-pointer",
              challengeStep === s.step
                ? "bg-purple-600/15 border-purple-500 text-purple-500"
                : challengeStep > s.step
                  ? isDark
                    ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400"
                    : "bg-emerald-50 border-emerald-500/30 text-emerald-700"
                  : isDark
                    ? "border-white/[0.08] text-zinc-500"
                    : "border-black/[0.08] text-zinc-500",
            )}
          >
            {s.label}
          </button>
        ))}
      </div>

      {/* Live Background Upload Banner when athlete advances to Step 2 or Step 3 while uploading */}
      {challengeStep !== 1 && (isVideoUploading || challengeVideoCheck?.ok) && (
        <div
          className={cn(
            "rounded-xl border px-3 py-2 flex items-center justify-between gap-2 text-xs",
            isVideoUploading
              ? surfaceCls
              : isDark
                ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-300"
                : "bg-emerald-50 border-emerald-500/30 text-emerald-800",
          )}
        >
          <span className="inline-flex items-center gap-1.5 min-w-0 truncate font-medium">
            {isVideoUploading ? (
              <>
                <Loader2 size={13} className="animate-spin text-purple-500 shrink-0" />
                <span className="truncate">
                  Uploading video in background · {uploadProgress ?? 1}%
                </span>
              </>
            ) : (
              <>
                <CheckCircle2 size={13} className="text-emerald-500 shrink-0" />
                <span className="truncate">Video ready</span>
              </>
            )}
          </span>
          <button
            type="button"
            onClick={() => onStepChange(1)}
            className="shrink-0 font-mono text-[10px] font-black uppercase text-purple-500 hover:underline cursor-pointer"
          >
            EDIT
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
            setStepHint(null);
          }}
          startAtText={challengeStartAtText}
          onStartAtChange={onChallengeStartAtChange}
          validation={challengeVideoCheck}
          previewTitle={`${provisionalChallengeName || "NEW CHALLENGE"} · DEMO`}
          onOpenVideo={onOpenVideo}
          capabilities={capabilities}
          challengeContext={provisionalChallengeName || city}
          playerContext={firstSender || leadSetters}
          isDark={isDark}
          inputCls={inputCls}
          bodyTextCls={bodyTextCls}
          surfaceCls={surfaceCls}
          onUploadingChange={handleUploadingChange}
          onUploadProgressChange={setUploadProgress}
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
            <label className={labelCls}>Division</label>
            <div
              className={cn(
                "grid grid-cols-2 gap-1 p-1 rounded-xl border min-h-[44px]",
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
                  onClick={() => {
                    onFirstSenderDivisionChange(div);
                    setStepHint(null);
                  }}
                  className={cn(
                    "rounded-lg font-mono text-[11px] font-black uppercase cursor-pointer transition-colors",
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
            className="min-h-[38px] text-[11px] font-mono font-bold uppercase tracking-wider inline-flex items-center gap-1.5 opacity-80 hover:opacity-100 cursor-pointer"
          >
            <Calendar size={13} className="text-purple-500" />
            <span>Date Set: {dateDisplayLabel}</span>
            <span className="text-purple-500 underline underline-offset-2">Change</span>
          </button>

          {showDatePicker && (
            <div className="flex items-center gap-2">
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
                className={cn(inputCls, "flex-1 font-mono")}
              />
            </div>
          )}
        </div>

        {stepHint && (
          <div className="text-xs text-amber-500 flex items-start gap-1.5">
            <AlertCircle size={14} className="shrink-0 mt-0.5" />
            <span>{stepHint}</span>
          </div>
        )}

        <button
          type="button"
          onClick={handleAdvanceFromStep1}
          className="w-full min-h-[48px] rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-display text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <span>
            {isVideoUploading ? "NEXT: PIN SPOT (UPLOADING...)" : "NEXT: PIN THE SPOT"}
          </span>
          <ChevronRight size={15} />
        </button>
      </div>

      {/* STEP 2: SPOT PIN (Satellite default zoom 18 + existing nearby ASR pins) */}
      {challengeStep === 2 && (
        <div className="space-y-3.5">
          <SpotPinPicker
            coordsInput={coordsInput}
            onCoordsChange={(v) => {
              onCoordsChange(v);
              setStepHint(null);
            }}
            onApplyCoordsAndGeocode={onApplyCoordsAndGeocode}
            onSelectGeocodedPlace={(place) => {
              onSelectGeocodedPlace(place);
              setStepHint(null);
            }}
            city={city}
            stateProv={stateProv}
            country={country}
            onCityChange={(v) => {
              onCityChange(v);
              setStepHint(null);
            }}
            onStateChange={onStateChange}
            onCountryChange={(v) => {
              onCountryChange(v);
              setStepHint(null);
            }}
            userLocation={userLocation}
            onUseCurrentGps={onUseCurrentGps}
            isLocatingGps={isLocatingGps}
            geoMessage={geoMessage}
            onGeoMessage={onGeoMessage}
            nearbyChallenges={nearbyChallenges}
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
              <span className="opacity-70">Suggested Name</span>
              <span className="font-display font-black uppercase text-purple-500">
                {provisionalChallengeName}
              </span>
            </div>
          )}

          {stepHint && (
            <div className="text-xs text-amber-500 flex items-start gap-1.5">
              <AlertCircle size={14} className="shrink-0 mt-0.5" />
              <span>{stepHint}</span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setStepHint(null);
                onStepChange(1);
              }}
              className={cn(
                "min-h-[48px] rounded-xl border font-mono text-xs font-black uppercase flex items-center justify-center gap-1 cursor-pointer",
                isDark ? "border-white/[0.12] text-zinc-200" : "border-black/[0.12] text-zinc-800",
              )}
            >
              <ChevronLeft size={15} />
              <span>BACK</span>
            </button>
            <button
              type="button"
              onClick={handleAdvanceFromStep2}
              className="min-h-[48px] rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-display text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1 cursor-pointer"
            >
              <span>NEXT: LINE</span>
              <ChevronRight size={15} />
            </button>
          </div>
        </div>
      )}

      {/* STEP 3: LINE, LEVEL, SETTER & SUBMIT */}
      {challengeStep === 3 && (
        <div className="space-y-3.5">
          <div>
            <label htmlFor="asr-set-desc" className={labelCls}>
              Line &amp; Start / Finish Rules
            </label>
            <textarea
              id="asr-set-desc"
              rows={3}
              value={description}
              onChange={(e) => onDescriptionChange(e.target.value)}
              placeholder="e.g. Running step-up to rail precision, stick the landing — mention start/finish landmarks and anything off-limits"
              className={cn(inputCls, "min-h-[88px] resize-y")}
            />
          </div>

          {/* Tier Quick-Tap Buttons + Fine-Tune Slider */}
          <div className={cn("rounded-xl border p-3.5 space-y-3", surfaceCls)}>
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="asr-set-lvl"
                className="text-[10px] font-display font-black uppercase tracking-[0.14em] opacity-70"
              >
                Estimated Level
              </label>
              <span className="font-mono text-xs font-black tabular-nums">
                LVL {proposedLvl} · {proposedTier.label}
              </span>
            </div>

            <div className="grid grid-cols-5 gap-1">
              {LEVEL_TIER_PRESETS.map((tier) => {
                const isSelected = proposedTier.label === tier.label;
                return (
                  <button
                    key={tier.label}
                    type="button"
                    onClick={() => onProposedLvlChange(tier.midpoint)}
                    className={cn(
                      "min-h-[42px] rounded-lg border px-1 py-1 flex flex-col items-center justify-center leading-tight cursor-pointer transition-colors",
                      isSelected
                        ? tier.activeCls
                        : isDark
                          ? "border-white/[0.1] text-zinc-300 hover:bg-white/[0.05]"
                          : "border-black/[0.1] text-zinc-700 hover:bg-black/[0.04]",
                    )}
                  >
                    <span className="font-display text-[10px] font-black uppercase">
                      {tier.label}
                    </span>
                    <span className="font-mono text-[9px] opacity-75 tabular-nums">
                      {tier.range}
                    </span>
                  </button>
                );
              })}
            </div>

            <input
              id="asr-set-lvl"
              type="range"
              min={1}
              max={100}
              step={1}
              value={proposedLvl}
              onChange={(e) => onProposedLvlChange(Number(e.target.value))}
              className="w-full accent-purple-600 cursor-pointer"
            />
          </div>

          <div>
            <label htmlFor="asr-set-leads" className={labelCls}>
              Who Set This Spot? (Lead Setter)
            </label>
            <PersonAutocompleteInput
              id="asr-set-leads"
              value={leadSetters}
              onChange={onLeadSettersChange}
              people={allPeople}
              multi
              placeholder="Full name (comma-separated for co-setters)"
              isDark={isDark}
              inputCls={inputCls}
            />
          </div>

          {/* Single Optional Details Drawer */}
          <div>
            <button
              type="button"
              onClick={() => setShowOptionalLineDetails((v) => !v)}
              className="min-h-[38px] text-[11px] font-mono font-bold uppercase tracking-wider inline-flex items-center gap-1.5 opacity-75 hover:opacity-100 cursor-pointer"
            >
              <SlidersHorizontal size={13} />
              <span>Optional: Spot Type, Co-Setters, Filmer</span>
              <ChevronDown
                size={13}
                className={cn("transition-transform", showOptionalLineDetails && "rotate-180")}
              />
            </button>

            {showOptionalLineDetails && (
              <div className={cn("mt-2 rounded-xl border p-3 space-y-3", surfaceCls)}>
                <div>
                  <label className={labelCls}>Spot Type</label>
                  <div className="flex flex-wrap gap-1.5">
                    {challengeTypeOptions.map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => onChallengeTypeChange(t)}
                        className={cn(
                          "min-h-[36px] px-3 rounded-lg border font-mono text-[11px] font-bold uppercase cursor-pointer transition-colors",
                          challengeType === t
                            ? "bg-purple-600 border-purple-500 text-white"
                            : isDark
                              ? "border-white/[0.1] text-zinc-300 hover:bg-white/[0.05]"
                              : "border-black/[0.1] text-zinc-700 hover:bg-black/[0.04]",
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
              <div className="text-[11px] font-semibold">
                Couldn&apos;t send directly right now — copy your challenge details and share in Apex Skool:
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={onCopySkoolPost}
                  className="min-h-[42px] rounded-lg border border-purple-500/40 px-3 font-mono text-[10px] font-black uppercase inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {copiedSkool ? <Check size={13} /> : <Copy size={13} />}
                  <span>{copiedSkool ? "COPIED" : "COPY DETAILS"}</span>
                </button>
                <a
                  href={CONFIG.LINKS.SKOOL_AUDIT}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={onCopySkoolPost}
                  className="min-h-[42px] rounded-lg bg-purple-600 text-white px-3 font-mono text-[10px] font-black uppercase inline-flex items-center justify-center gap-1.5"
                >
                  <span>OPEN SKOOL</span>
                  <ExternalLink size={12} />
                </a>
              </div>
            </div>
          )}

          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => onStepChange(2)}
              className={cn(
                "min-h-[48px] rounded-xl border font-mono text-xs font-black uppercase flex items-center justify-center gap-1 cursor-pointer",
                isDark ? "border-white/[0.12] text-zinc-200" : "border-black/[0.12] text-zinc-800",
              )}
            >
              <ChevronLeft size={15} />
              <span>BACK</span>
            </button>
            <button
              type="submit"
              disabled={isSubmitting || isVideoUploading}
              className="col-span-2 min-h-[48px] rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-60 text-white font-display text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {isSubmitting ? (
                <>
                  <Loader2 size={15} className="animate-spin" />
                  <span>SUBMITTING...</span>
                </>
              ) : isVideoUploading ? (
                <>
                  <Loader2 size={15} className="animate-spin" />
                  <span>FINISHING UPLOAD ({uploadProgress ?? 1}%)...</span>
                </>
              ) : (
                <>
                  <Plus size={14} strokeWidth={2.8} />
                  <span>SET A CHALLENGE</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </form>
  );
}
