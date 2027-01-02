import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  ChevronRight,
  Copy,
  Loader2,
  LocateFixed,
  Minus,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  WifiOff,
} from "lucide-react";
import { appendStoredUtms, cn, CONFIG, getSkillTierConfig } from "../../../lib/asr-utils";
import { lazyWithRetry } from "../../../lib/lazy-with-retry";
import { preloadRouteChunk } from "../../../lib/route-preload";
import {
  formatLocalIsoDate,
  hasCommaSeparatedToken,
  parseAndFormatCoordinates,
  parseCommaSeparatedTokens,
  toggleCommaSeparatedToken,
  type UploadedClipMeta,
  type VideoProofValidationResult,
} from "../../../lib/submission-utils";
import type { SlotUploadController } from "../../../lib/use-direct-video-upload";
import { DivisionSegmentedControl } from "../ASRPrimitives";
import { InlineChunkErrorBoundary } from "../ModalChunkBoundary";
import { PersonAutocompleteInput } from "./PersonAutocompleteInput";
import { VideoProofField } from "./VideoProofField";
import {
  LEVEL_TIER_PRESETS,
  SURFACE_TEXTURE_PRESETS,
  type ChallengeStep,
  type NearbyPinMarker,
  type PersonSuggestion,
  type PlaceSearchResult,
  type UploadCapabilities,
  type VideoMetaDetected,
} from "./types";

const SpotPinPicker = lazyWithRetry(() =>
  import("./SpotPinPicker").then((m) => ({ default: m.SpotPinPicker })),
);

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
  sessionAnchorCoords?: [number, number] | null;
  onUseCurrentGps: () => void;
  isLocatingGps: boolean;
  isReverseGeocoding?: boolean;
  geoAutoFillVersion?: number;
  geoMessage: string | null;
  onGeoMessage: (msg: string | null) => void;
  nearbyChallenges: NearbyPinMarker[];
  coordsFromVideoMeta?: boolean;
  closeInteractiveMapSignal?: number;
  onInteractiveMapOpenChange?: (open: boolean) => void;
  provisionalChallengeName: string;
  challengeType: string;
  onChallengeTypeChange: (v: string) => void;
  challengeTypeOptions: string[];
  textures: string;
  onTexturesChange: (v: string) => void;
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
  uploadController: SlotUploadController;
  uploadedClipMeta: UploadedClipMeta | null;
  onUploadedClipMetaChange: (meta: UploadedClipMeta | null) => void;
  challengeStartAtText: string;
  onChallengeStartAtChange: (v: string) => void;
  challengeVideoCheck: VideoProofValidationResult | null;
  dateAutoFromClip?: boolean;
  onOpenVideo: (url: string, title: string) => void;
  capabilities: UploadCapabilities;
  capabilitiesLoading: boolean;
  isVideoUploading: boolean;
  uploadProgress: number | null;
  uploadError: string | null;
  isQueuedAutoSubmit: boolean;
  onMinimize?: () => void;
  dateSet: string;
  onDateSetChange: (v: string) => void;
  challengeFilmer: string;
  onChallengeFilmerChange: (v: string) => void;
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
  sessionAnchorCoords = null,
  onUseCurrentGps,
  isLocatingGps,
  isReverseGeocoding = false,
  geoAutoFillVersion = 0,
  geoMessage,
  onGeoMessage,
  nearbyChallenges,
  coordsFromVideoMeta = false,
  closeInteractiveMapSignal = 0,
  onInteractiveMapOpenChange,
  provisionalChallengeName,
  challengeType,
  onChallengeTypeChange,
  challengeTypeOptions,
  textures,
  onTexturesChange,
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
  uploadController,
  uploadedClipMeta,
  onUploadedClipMetaChange,
  challengeStartAtText,
  onChallengeStartAtChange,
  challengeVideoCheck,
  dateAutoFromClip = false,
  onOpenVideo,
  capabilities,
  capabilitiesLoading,
  isVideoUploading,
  uploadProgress,
  uploadError,
  isQueuedAutoSubmit,
  onMinimize,
  dateSet,
  onDateSetChange,
  challengeFilmer,
  onChallengeFilmerChange,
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
}: SubmitChallengeFormProps) {
  const [showStep1Optional, setShowStep1Optional] = useState(false);
  const [isInteractiveMapOpen, setIsInteractiveMapOpen] = useState(false);
  const [showSurfaceDetails, setShowSurfaceDetails] = useState(false);
  const [showCustomTextureInput, setShowCustomTextureInput] = useState(false);
  const [customTextureDraft, setCustomTextureDraft] = useState("");
  const errorRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setShowStep1Optional(false);
    setShowSurfaceDetails(false);
    if (challengeStep !== 2) {
      setIsInteractiveMapOpen(false);
      onInteractiveMapOpenChange?.(false);
    }
  }, [challengeStep, onInteractiveMapOpenChange]);

  useEffect(() => {
    if ((submitError || stepHint) && errorRef.current) {
      errorRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [submitError, stepHint]);

  const proposedTier = useMemo(
    () => (proposedLvl !== null ? getSkillTierConfig(proposedLvl) : null),
    [proposedLvl],
  );

  const step1Valid = Boolean(
    (challengeVideoCheck?.ok || isVideoUploading) &&
      firstSender.trim().length >= 2 &&
      (firstSenderDivision === "M" || firstSenderDivision === "F"),
  );
  const step2Valid = Boolean(
    parseAndFormatCoordinates(coordsInput) && city.trim() && country.trim(),
  );

  // Pre-warm SpotPinPicker (and Mapbox GL) only once Step 1 is ready or Step 2 is active while online,
  // keeping Step 1 & idle app warmup free of the ~1.6 MB Mapbox bundle.
  useEffect(() => {
    if (!step1Valid && challengeStep !== 2) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    preloadRouteChunk("spot_pin_picker");
  }, [step1Valid, challengeStep]);
  const step3Valid = Boolean(
    description.trim().length >= 6 &&
      proposedLvl !== null &&
      proposedLvl >= 1 &&
      leadSetters.trim().length >= 2,
  );

  const todayIso = formatLocalIsoDate();
  const compactInputCls = cn(inputCls.replace(/\bmin-h-\[[^\]]+\]/g, ""), "min-h-[42px]");
  const textureTokens = useMemo(() => parseCommaSeparatedTokens(textures), [textures]);

  return (
    <form
      id="asr-challenge-form"
      onSubmit={(e) => {
        if (showStep1Optional) setShowStep1Optional(false);
        if (showSurfaceDetails) setShowSurfaceDetails(false);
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

      {/* Compact 3-Step Header */}
      <div className="grid grid-cols-3 gap-1.5">
        {(
          [
            { step: 1 as ChallengeStep, label: "1. Video", done: step1Valid },
            { step: 2 as ChallengeStep, label: "2. Pin Spot", done: step2Valid },
            { step: 3 as ChallengeStep, label: "3. Line & LVL", done: step3Valid },
          ] as const
        ).map((s) => (
          <button
            key={s.step}
            type="button"
            onPointerEnter={
              s.step === 2 ? () => preloadRouteChunk("spot_pin_picker") : undefined
            }
            onFocus={
              s.step === 2 ? () => preloadRouteChunk("spot_pin_picker") : undefined
            }
            onClick={() => {
              onStepHintChange(null);
              onStepChange(s.step);
            }}
            className={cn(
              "min-h-[36px] rounded-lg border px-2 font-mono text-[11px] font-black uppercase tracking-wider inline-flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap",
              challengeStep === s.step
                ? "bg-blue-600/15 border-blue-500 text-blue-500"
                : s.done
                  ? isDark
                    ? "bg-emerald-500/12 border-emerald-500/35 text-emerald-400"
                    : "bg-emerald-50 border-emerald-500/35 text-emerald-700"
                  : isDark
                    ? "border-white/[0.1] text-zinc-400"
                    : "border-black/[0.1] text-zinc-600",
            )}
          >
            {s.done && challengeStep !== s.step && <Check size={11} className="shrink-0" />}
            <span>{s.label}</span>
          </button>
        ))}
      </div>

      {/* Cross-Step Background Upload / Error / Missing-Clip Bar (hidden once clip is attached since Step 1 tab turns emerald) */}
      {challengeStep !== 1 &&
        (isVideoUploading || Boolean(uploadError) || !challengeVideoCheck?.ok) && (
          <div
            className={cn(
              "min-h-[36px] rounded-xl border px-3 py-1 flex items-center justify-between gap-2 text-xs",
              uploadError && !isVideoUploading
                ? isDark
                  ? "bg-rose-500/10 border-rose-500/30 text-rose-200"
                  : "bg-rose-50 border-rose-500/30 text-rose-800"
                : !isVideoUploading && !challengeVideoCheck?.ok
                  ? isDark
                    ? "bg-amber-500/10 border-amber-500/30 text-amber-200"
                    : "bg-amber-50 border-amber-500/35 text-amber-900"
                  : surfaceCls,
            )}
          >
            <span className="inline-flex items-center gap-1.5 min-w-0 font-medium">
              {uploadError && !isVideoUploading ? (
                <>
                  <AlertCircle size={13} className="text-rose-500 shrink-0" />
                  <span className="truncate">Video upload failed — tap to retry</span>
                </>
              ) : !isVideoUploading && !challengeVideoCheck?.ok ? (
                <>
                  <AlertCircle size={13} className="text-amber-500 shrink-0" />
                  <span className="truncate">Step 1 video needed — re-select clip to submit</span>
                </>
              ) : (
                <>
                  <Loader2 size={13} className="animate-spin text-blue-500 shrink-0" />
                  <span className="truncate font-mono text-[11px] tabular-nums">
                    {isQueuedAutoSubmit
                      ? `Auto-submits at 100% / ${uploadProgress ?? 1}%`
                      : `Uploading video / ${uploadProgress ?? 1}%`}
                  </span>
                </>
              )}
            </span>
            <button
              type="button"
              onClick={() => onStepChange(1)}
              className={cn(
                "shrink-0 min-h-[30px] px-2 font-mono text-[11px] font-black uppercase hover:underline cursor-pointer",
                uploadError && !isVideoUploading
                  ? "text-rose-500"
                  : !isVideoUploading && !challengeVideoCheck?.ok
                    ? "text-amber-500"
                    : "text-blue-500",
              )}
            >
              {uploadError && !isVideoUploading
                ? "RETRY"
                : !isVideoUploading && !challengeVideoCheck?.ok
                  ? "ATTACH"
                  : "VIEW"}
            </button>
          </div>
        )}

      {/* STEP 1: VIDEO + 1ST SENDER + DATE (kept mounted via `hidden` so camera-roll upload runs across steps) */}
      <div className={cn("space-y-2.5", challengeStep !== 1 && "hidden")}>
        <VideoProofField
          id="asr-set-video"
          label="First Send or Demo Video"
          value={challengeVideoUrl}
          onChange={(v) => {
            onChallengeVideoUrlChange(v);
            onStepHintChange(null);
          }}
          uploadController={uploadController}
          uploadedClipMeta={uploadedClipMeta}
          onUploadedClipMetaChange={onUploadedClipMetaChange}
          startAtText={challengeStartAtText}
          onStartAtChange={onChallengeStartAtChange}
          validation={challengeVideoCheck}
          previewTitle={`${provisionalChallengeName || "NEW CHALLENGE"} / DEMO`}
          onOpenVideo={onOpenVideo}
          capabilities={capabilities}
          capabilitiesLoading={capabilitiesLoading}
          isQueuedAutoSubmit={isQueuedAutoSubmit}
          onMinimize={onMinimize}
          challengeContext={provisionalChallengeName || city}
          playerContext={firstSender || leadSetters}
          isDark={isDark}
          inputCls={compactInputCls}
          bodyTextCls={bodyTextCls}
          surfaceCls={surfaceCls}
          onVideoMetaDetected={onVideoMetaDetected}
        />

        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2 min-h-[20px]">
            <label htmlFor="asr-set-sender" className={cn(labelCls, "mb-0")}>
              Player (1st Send)
            </label>
            {!firstSenderDivision && firstSender.trim().length >= 2 && (
              <span className="font-mono text-[11px] font-bold text-blue-500">
                Tap MEN or WOMEN
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <PersonAutocompleteInput
              id="asr-set-sender"
              value={firstSender}
              onChange={(val) => {
                onFirstSenderChange(val);
                onStepHintChange(null);
                if (!leadSetters || leadSetters === firstSender) {
                  onLeadSettersChange(val);
                }
              }}
              onSelectPerson={(person) => {
                if (person.gender) {
                  onFirstSenderDivisionChange(person.gender);
                  onStepHintChange(null);
                }
                if (!leadSetters || leadSetters === firstSender) {
                  onLeadSettersChange(person.name);
                }
              }}
              people={allPeople}
              placeholder="First & last name"
              ariaLabel="Player in video"
              dropdownPlacement="top"
              isDark={isDark}
              inputCls={compactInputCls}
              className="flex-1 min-w-0"
            />

            <DivisionSegmentedControl
              ariaLabel="1st send division"
              theme={isDark ? "dark" : "light"}
              tone="subtle"
              value={firstSenderDivision}
              onChange={(next) => {
                onFirstSenderDivisionChange(next);
                onStepHintChange(null);
              }}
              highlightUnselected
            />
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex items-center gap-1.5 min-h-[20px]">
            <label htmlFor="asr-set-date" className={cn(labelCls, "mb-0")}>
              Date Set
            </label>
            {dateAutoFromClip && (
              <span className="font-mono text-[10px] font-bold uppercase text-emerald-500">
                / From Clip
              </span>
            )}
          </div>

          <div className="grid grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] gap-2 items-stretch">
            <div
              className={cn(
                "relative z-0 flex items-center min-w-0 w-full min-h-[42px] overflow-hidden rounded-xl border transition-colors focus-within:border-blue-500",
                isDark
                  ? "bg-zinc-950/80 border-white/[0.1] text-white"
                  : "bg-white border-black/[0.12] text-zinc-900",
              )}
            >
              <input
                id="asr-set-date"
                type="date"
                value={dateSet}
                max={todayIso}
                onChange={(e) => onDateSetChange(e.target.value)}
                aria-label="Date set"
                className="asr-date-input w-full min-w-0 max-w-full border-0 bg-transparent px-2.5 text-[16px] font-mono font-medium text-inherit outline-none"
              />
            </div>

            <button
              type="button"
              onClick={() => setShowStep1Optional((v) => !v)}
              aria-expanded={showStep1Optional}
              className={cn(
                "relative z-10 min-w-0 min-h-[42px] px-2.5 sm:px-3 rounded-xl border font-mono text-xs font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap",
                challengeFilmer.trim()
                  ? isDark
                    ? "bg-blue-500/12 border-blue-500/35 text-blue-200"
                    : "bg-blue-50 border-blue-500/35 text-blue-800"
                  : isDark
                    ? "bg-white/[0.03] border-white/[0.1] text-zinc-300 hover:bg-white/[0.07]"
                    : "bg-black/[0.02] border-black/[0.12] text-zinc-700 hover:bg-black/[0.05]",
              )}
            >
              <SlidersHorizontal size={13} className="shrink-0" />
              <span className="truncate">Optional{challengeFilmer.trim() ? " / +1" : ""}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Step 1 Upward Optional Overlay (Filmer) */}
      {challengeStep === 1 && showStep1Optional && (
        <>
          <div
            aria-hidden="true"
            onClick={() => setShowStep1Optional(false)}
            className="absolute -inset-2 z-30 rounded-xl bg-black/45"
          />
          <div
            role="dialog"
            aria-label="Optional demo video details"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setShowStep1Optional(false);
              }
            }}
            className={cn(
              "absolute inset-x-0 bottom-0 z-40 rounded-2xl border p-3 space-y-2 shadow-2xl",
              isDark
                ? "bg-[#09090d] border-white/[0.14]"
                : "bg-white border-black/[0.14]",
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <span className={cn(labelCls, "mb-0")}>Optional info</span>
              <button
                type="button"
                onClick={() => setShowStep1Optional(false)}
                className="min-h-[34px] px-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-mono text-[11px] font-black uppercase cursor-pointer"
              >
                DONE
              </button>
            </div>
            <PersonAutocompleteInput
              id="asr-set-filmer"
              value={challengeFilmer}
              onChange={onChallengeFilmerChange}
              people={allPeople}
              placeholder="Camera person"
              ariaLabel="Camera person"
              dropdownPlacement="top"
              isDark={isDark}
              inputCls={compactInputCls}
            />
          </div>
        </>
      )}

      {/* STEP 2: SPOT PIN & CITY */}
      {challengeStep === 2 && (
        <div className="space-y-2">
          {!isInteractiveMapOpen && (
            <div className="flex items-center justify-between gap-2 min-h-[20px]">
              <span className={cn(labelCls, "mb-0")}>Spot Pin &amp; City</span>
              {provisionalChallengeName ? (
                <span className="font-display text-[11px] font-black uppercase text-blue-500 truncate">
                  Next: {provisionalChallengeName}
                </span>
              ) : coordsFromVideoMeta ? (
                <span className="font-mono text-[10px] font-bold uppercase text-emerald-500">
                  Auto-pinned from clip
                </span>
              ) : null}
            </div>
          )}

          <InlineChunkErrorBoundary
            isDark={isDark}
            renderFallback={({ retry, isOffline }) => (
              <div className="space-y-2.5">
                <div
                  role="status"
                  className={cn(
                    "rounded-xl border px-3 py-2 flex items-center justify-between gap-2 text-xs",
                    surfaceCls,
                  )}
                >
                  <span className="inline-flex items-center gap-1.5 min-w-0">
                    <WifiOff
                      size={14}
                      className={cn(
                        "shrink-0",
                        isDark ? "text-amber-400" : "text-amber-600",
                      )}
                    />
                    <span className="truncate">
                      {isOffline
                        ? "Map offline — enter GPS & city manually"
                        : "Map unavailable — enter GPS & city or retry"}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={retry}
                    className="shrink-0 min-h-[34px] px-2.5 rounded-lg border border-blue-500/40 font-mono text-[11px] font-black uppercase text-blue-500 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw size={12} strokeWidth={2.5} />
                    <span>RETRY MAP</span>
                  </button>
                </div>

                <div className="space-y-1">
                  <label htmlFor="asr-fallback-coords" className={cn(labelCls, "mb-0")}>
                    GPS Coordinates (lat, lng)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="asr-fallback-coords"
                      type="text"
                      inputMode="decimal"
                      value={coordsInput}
                      onChange={(e) => {
                        onCoordsChange(e.target.value);
                        onStepHintChange(null);
                      }}
                      placeholder="39.73920, -104.99030"
                      className={cn(compactInputCls, "flex-1 font-mono")}
                    />
                    <button
                      type="button"
                      onClick={onUseCurrentGps}
                      disabled={isLocatingGps}
                      className={cn(
                        "shrink-0 min-h-[42px] px-3 rounded-xl border font-mono text-xs font-black uppercase inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50",
                        isDark
                          ? "border-white/[0.12] text-zinc-200 hover:bg-white/[0.06]"
                          : "border-black/[0.12] text-zinc-800 hover:bg-black/[0.04]",
                      )}
                    >
                      {isLocatingGps ? (
                        <Loader2 size={14} className="animate-spin text-blue-500" />
                      ) : (
                        <LocateFixed size={14} className="text-blue-500" />
                      )}
                      <span>GPS</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label htmlFor="asr-fallback-city" className={cn(labelCls, "mb-1")}>
                      City
                    </label>
                    <input
                      id="asr-fallback-city"
                      type="text"
                      value={city}
                      onChange={(e) => {
                        onCityChange(e.target.value);
                        onStepHintChange(null);
                      }}
                      placeholder="City"
                      className={compactInputCls}
                    />
                  </div>
                  <div>
                    <label htmlFor="asr-fallback-state" className={cn(labelCls, "mb-1")}>
                      State / Region
                    </label>
                    <input
                      id="asr-fallback-state"
                      type="text"
                      value={stateProv}
                      onChange={(e) => onStateChange(e.target.value)}
                      placeholder="Optional"
                      className={compactInputCls}
                    />
                  </div>
                  <div>
                    <label htmlFor="asr-fallback-country" className={cn(labelCls, "mb-1")}>
                      Country
                    </label>
                    <input
                      id="asr-fallback-country"
                      type="text"
                      value={country}
                      onChange={(e) => {
                        onCountryChange(e.target.value);
                        onStepHintChange(null);
                      }}
                      placeholder="Country"
                      className={compactInputCls}
                    />
                  </div>
                </div>
              </div>
            )}
          >
            <Suspense
              fallback={
                <div
                  role="status"
                  aria-live="polite"
                  className={cn(
                    "min-h-[168px] rounded-2xl border flex items-center justify-center gap-2.5 px-4 py-6",
                    surfaceCls,
                  )}
                >
                  <Loader2 size={16} className="animate-spin text-blue-500 shrink-0" />
                  <span className="font-mono text-xs font-bold uppercase tracking-wider opacity-75">
                    Loading spot picker...
                  </span>
                </div>
              }
            >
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
                sessionAnchorCoords={sessionAnchorCoords}
                onUseCurrentGps={onUseCurrentGps}
                isLocatingGps={isLocatingGps}
                isReverseGeocoding={isReverseGeocoding}
                geoAutoFillVersion={geoAutoFillVersion}
                geoMessage={geoMessage}
                onGeoMessage={onGeoMessage}
                nearbyChallenges={nearbyChallenges}
                coordsFromVideoMeta={coordsFromVideoMeta}
                closeInteractiveMapSignal={closeInteractiveMapSignal}
                onInteractiveMapOpenChange={(open) => {
                  setIsInteractiveMapOpen(open);
                  onInteractiveMapOpenChange?.(open);
                }}
                isDark={isDark}
                inputCls={compactInputCls}
                labelCls={labelCls}
                bodyTextCls={bodyTextCls}
                surfaceCls={surfaceCls}
              />
            </Suspense>
          </InlineChunkErrorBoundary>
        </div>
      )}

      {/* STEP 3: LINE, LEVEL & SETTERS (with in-place zero-scroll swap for Spot Type & Surface Textures) */}
      {challengeStep === 3 &&
        (showSurfaceDetails ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className={cn(labelCls, "mb-0")}>Spot Type &amp; Textures</span>
              <button
                type="button"
                onClick={() => setShowSurfaceDetails(false)}
                className="min-h-[34px] px-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-mono text-[11px] font-black uppercase cursor-pointer"
              >
                DONE
              </button>
            </div>

            <div className="space-y-1.5">
              <span className={cn("block text-[11px] font-mono font-bold uppercase", bodyTextCls)}>
                Spot Type
              </span>
              <div className="flex flex-wrap gap-1.5">
                {challengeTypeOptions.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => onChallengeTypeChange(t)}
                    className={cn(
                      "min-h-[38px] px-3 rounded-lg border font-mono text-xs font-bold uppercase cursor-pointer transition-colors whitespace-nowrap",
                      challengeType === t
                        ? "bg-blue-600 border-blue-500 text-white"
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

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className={cn("text-[11px] font-mono font-bold uppercase", bodyTextCls)}>
                  Surface Textures
                </span>
                {textures.trim() ? (
                  <button
                    type="button"
                    onClick={() => onTexturesChange("")}
                    className="font-mono text-[11px] font-black uppercase text-blue-500 hover:underline cursor-pointer"
                  >
                    CLEAR
                  </button>
                ) : null}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {SURFACE_TEXTURE_PRESETS.map((preset) => {
                  const active = hasCommaSeparatedToken(textures, preset);
                  return (
                    <button
                      key={preset}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        onTexturesChange(toggleCommaSeparatedToken(textures, preset))
                      }
                      className={cn(
                        "min-h-[38px] px-2.5 rounded-lg border font-mono text-xs font-bold uppercase cursor-pointer transition-colors whitespace-nowrap",
                        active
                          ? "bg-blue-600 border-blue-500 text-white"
                          : isDark
                            ? "border-white/[0.12] text-zinc-300 hover:bg-white/[0.06]"
                            : "border-black/[0.12] text-zinc-700 hover:bg-black/[0.04]",
                      )}
                    >
                      {preset}
                    </button>
                  );
                })}

                {textureTokens
                  .filter(
                    (tok) =>
                      !SURFACE_TEXTURE_PRESETS.some(
                        (p) => p.toLowerCase() === tok.toLowerCase(),
                      ),
                  )
                  .map((customTok) => (
                    <button
                      key={customTok}
                      type="button"
                      aria-pressed={true}
                      onClick={() =>
                        onTexturesChange(toggleCommaSeparatedToken(textures, customTok))
                      }
                      className="min-h-[38px] px-2.5 rounded-lg border bg-blue-600 border-blue-500 text-white font-mono text-xs font-bold uppercase cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <span>{customTok}</span>
                      <span aria-hidden="true" className="opacity-80">
                        ×
                      </span>
                    </button>
                  ))}

                <button
                  type="button"
                  onClick={() => setShowCustomTextureInput((v) => !v)}
                  className={cn(
                    "min-h-[38px] px-2.5 rounded-lg border border-dashed font-mono text-xs font-bold uppercase cursor-pointer transition-colors whitespace-nowrap",
                    isDark
                      ? "border-white/[0.16] text-zinc-400 hover:text-zinc-200"
                      : "border-black/[0.16] text-zinc-600 hover:text-zinc-900",
                  )}
                >
                  + CUSTOM
                </button>
              </div>

              {showCustomTextureInput && (
                <div className="flex items-center gap-1.5 pt-1">
                  <input
                    type="text"
                    value={customTextureDraft}
                    onChange={(e) => setCustomTextureDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        const clean = customTextureDraft.trim();
                        if (clean) {
                          onTexturesChange(toggleCommaSeparatedToken(textures, clean));
                          setCustomTextureDraft("");
                          setShowCustomTextureInput(false);
                        }
                      }
                    }}
                    placeholder="e.g. Granite, Sandstone..."
                    aria-label="Add custom surface texture"
                    className={cn(compactInputCls, "flex-1")}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const clean = customTextureDraft.trim();
                      if (clean) {
                        onTexturesChange(toggleCommaSeparatedToken(textures, clean));
                        setCustomTextureDraft("");
                      }
                      setShowCustomTextureInput(false);
                    }}
                    className="min-h-[42px] px-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-mono text-xs font-black uppercase cursor-pointer"
                  >
                    ADD
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div>
              <label htmlFor="asr-set-desc" className={cn(labelCls, "mb-1")}>
                Line &amp; Rules
              </label>
              <textarea
                id="asr-set-desc"
                rows={2}
                value={description}
                onChange={(e) => onDescriptionChange(e.target.value)}
                placeholder="Exact start, mandatory surfaces/path, and controlled finish..."
                className={cn(inputCls, "min-h-[68px] py-2 resize-none leading-snug")}
              />
            </div>

            {/* Compact 5-Tier Level Bar + Inline Fine-Tune Stepper */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 min-h-[26px]">
                <span id="asr-set-lvl-label" className={cn(labelCls, "mb-0")}>
                  Proposed Level
                </span>

                {proposedLvl !== null && proposedTier ? (
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onProposedLvlChange(Math.max(1, proposedLvl - 1))}
                      disabled={proposedLvl <= 1}
                      aria-label="Decrease level by 1"
                      className={cn(
                        "relative min-w-[40px] min-h-[40px] after:content-[''] after:absolute after:-inset-1 rounded-lg border flex items-center justify-center cursor-pointer disabled:opacity-35",
                        isDark
                          ? "border-white/[0.14] text-zinc-200 hover:bg-white/[0.07]"
                          : "border-black/[0.14] text-zinc-800 hover:bg-black/[0.05]",
                      )}
                    >
                      <Minus size={14} strokeWidth={2.5} />
                    </button>
                    <span className="font-mono text-xs font-black tabular-nums px-1.5">
                      LVL {proposedLvl} / {proposedTier.tierName}
                    </span>
                    <button
                      type="button"
                      onClick={() => onProposedLvlChange(Math.min(100, proposedLvl + 1))}
                      disabled={proposedLvl >= 100}
                      aria-label="Increase level by 1"
                      className={cn(
                        "relative min-w-[40px] min-h-[40px] after:content-[''] after:absolute after:-inset-1 rounded-lg border flex items-center justify-center cursor-pointer disabled:opacity-35",
                        isDark
                          ? "border-white/[0.14] text-zinc-200 hover:bg-white/[0.07]"
                          : "border-black/[0.14] text-zinc-800 hover:bg-black/[0.05]",
                      )}
                    >
                      <Plus size={14} strokeWidth={2.5} />
                    </button>
                  </div>
                ) : (
                  <span className="font-mono text-[11px] font-black uppercase text-blue-500">
                    Tap a tier
                  </span>
                )}
              </div>

              <div
                role="radiogroup"
                aria-labelledby="asr-set-lvl-label"
                className="grid grid-cols-5 gap-1"
              >
                {LEVEL_TIER_PRESETS.map((tier) => {
                  const isSelected = Boolean(
                    proposedTier && proposedTier.tierName === tier.label,
                  );
                  return (
                    <button
                      key={tier.label}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      onClick={() => onProposedLvlChange(tier.midpoint)}
                      className={cn(
                        "min-h-[42px] rounded-lg border px-1 py-1 flex flex-col items-center justify-center leading-tight cursor-pointer transition-colors",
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
            </div>

            {/* Full-Width Lead & Assistant Setters (Multi-Person Token Autocomplete) */}
            <div className="space-y-2.5">
              <div>
                <label htmlFor="asr-set-leads" className={cn(labelCls, "mb-1")}>
                  Lead Setter(s)
                </label>
                <PersonAutocompleteInput
                  id="asr-set-leads"
                  value={leadSetters}
                  onChange={onLeadSettersChange}
                  people={allPeople}
                  multi
                  placeholder="add lead setter(s)..."
                  addMorePlaceholder="+ add lead"
                  ariaLabel="Lead setters"
                  dropdownPlacement="top"
                  isDark={isDark}
                  inputCls={compactInputCls}
                />
              </div>

              <div>
                <label htmlFor="asr-set-assists" className={cn(labelCls, "mb-1")}>
                  Assistant Setter(s)
                </label>
                <PersonAutocompleteInput
                  id="asr-set-assists"
                  value={assistantSetters}
                  onChange={onAssistantSettersChange}
                  people={allPeople}
                  multi
                  placeholder="add assistant setter(s)..."
                  addMorePlaceholder="+ add assistant"
                  ariaLabel="Assistant setters"
                  dropdownPlacement="top"
                  isDark={isDark}
                  inputCls={compactInputCls}
                />
              </div>
            </div>

            {/* In-Place Trigger for Spot Type & Surface Textures */}
            <button
              type="button"
              onClick={() => setShowSurfaceDetails(true)}
              className={cn(
                "w-full min-h-[40px] px-3 rounded-xl border flex items-center justify-between gap-2 text-xs cursor-pointer transition-colors",
                textureTokens.length > 0 || (challengeType && challengeType !== "Street")
                  ? isDark
                    ? "bg-blue-500/10 border-blue-500/35 text-blue-100"
                    : "bg-blue-50 border-blue-500/35 text-blue-900"
                  : surfaceCls,
              )}
            >
              <span className="inline-flex items-center gap-1.5 min-w-0 font-mono text-[11px] font-bold uppercase tracking-wider">
                <SlidersHorizontal size={13} className="text-blue-500 shrink-0" />
                <span className="truncate">Spot Type &amp; Surface Textures</span>
              </span>
              <span className="shrink-0 inline-flex items-center gap-1 font-mono text-[11px] font-black uppercase text-blue-500 whitespace-nowrap">
                <span>
                  {challengeType || "Street"}
                  {textureTokens.length > 0 ? ` / +${textureTokens.length}` : ""}
                </span>
                <ChevronRight size={13} />
              </span>
            </button>
          </div>
        ))}

      {/* Shared Step Hints, Validation Errors & Skool Fallback */}
      {(stepHint || submitError) && (
        <div ref={errorRef} className="space-y-1.5">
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
        </div>
      )}

      {showSkoolFallback && (
        <div className={cn("rounded-xl border p-3 space-y-2", surfaceCls)}>
          <div className="text-xs font-semibold">
            Direct submit unavailable — copy your challenge details and post in Apex Skool:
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
