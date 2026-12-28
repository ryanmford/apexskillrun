import { Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Loader2,
  Minimize2,
  RotateCcw,
  Wifi,
  WifiOff,
} from "lucide-react";
import { useAppStore } from "../../store/useAppStore";
import { useDataStore } from "../../store/useDataStore";
import { ThemeContext } from "../../theme-context";
import { ASRModalShell } from "./ASRModalShell";
import { InlineChunkErrorBoundary } from "./ModalChunkBoundary";
import { InspectorSegmentedControl } from "./ASRPrimitives";
import { hasActiveModalHistorySlot } from "../../hooks/useModalBehavior";
import { useOnlineStatus } from "../../hooks/useOnlineStatus";
import { fetchPlayerDetail } from "../../hooks/useASRData";
import { loadCoarseHomeAnchor, saveCoarseHomeAnchor } from "../views/map/map-utils";
import { setSubmitSessionReloadLock } from "../../lib/pwa-reload-guard";
import { isIsoDateArtifactOceanCoords } from "../../lib/video-metadata";
import {
  computeProjectedSendImpact,
  extractChallengeSetterKeys,
  type ProjectedSendImpact,
} from "../../lib/asr-client-stats";
import {
  ACTIVE_SEASON_YEAR,
  appendStoredUtms,
  cn,
  CONFIG,
  copyTextWithFallback,
  createSlug,
  fixCountryEntity,
  formatLocation,
  getSkillRating,
  INAUGURAL_SEASON_YEAR,
  normalizeCalendarDateString,
  normalizeName,
  parseMediaTimestampSeconds,
  sanitizeFeltLvl,
} from "../../lib/asr-utils";
import {
  buildPostSubmitSkoolTemplate,
  clearSubmitDraft,
  createSubmissionId,
  createTimeoutSignal,
  formatLocalIsoDate,
  getCachedSubmitCapabilities,
  getDirectAppsScriptUrl,
  getSubmitApiUrl,
  getSubmitRequestTimeoutMs,
  isDirectWebhookMode,
  isStaticDeployWithoutApi,
  isValidSubmissionDate,
  loadLastSubmitter,
  loadLocalReceipts,
  loadSubmitDraft,
  normalizeLocationFields,
  parseAndFormatCoordinates,
  parseCommaSeparatedTokens,
  prefetchSubmitCapabilities,
  removeLocalReceipt,
  resolveReceiptStatus,
  resolveSubmissionEventYear,
  sanitizeSheetCell,
  saveLastSubmitter,
  saveLocalReceipt,
  saveSubmitDraft,
  suggestNextCityChallengeName,
  summarizeReceipts,
  validateAndNormalizeVideoUrl,
  type LocalSubmissionReceipt,
  type UploadedClipMeta,
} from "../../lib/submission-utils";
import type { SkillData } from "../../types";
import { useModalVideoUploads } from "../../lib/use-direct-video-upload";
import {
  MinimizedUploadPill,
  type MinimizedPillStatus,
} from "./submit/MinimizedUploadPill";
import { SubmitSendForm } from "./submit/SubmitSendForm";
import { SubmitCloseGuards } from "./submit/SubmitCloseGuards";
import { useSubmitDirectory } from "./submit/useSubmitDirectory";

import { lazyWithRetry as lazy } from "../../lib/lazy-with-retry";

const SubmitChallengeForm = lazy(() =>
  import("./submit/SubmitChallengeForm").then((m) => ({
    default: m.SubmitChallengeForm,
  })),
);
const SubmitConfirmation = lazy(() =>
  import("./submit/SubmitConfirmation").then((m) => ({
    default: m.SubmitConfirmation,
  })),
);
const SubmitReceiptsSection = lazy(() =>
  import("./submit/SubmitReceiptsSection").then((m) => ({
    default: m.SubmitReceiptsSection,
  })),
);
import {
  computeDistanceKm,
  reverseGeocodeMapbox,
  type ChallengeStep,
  type ConfirmationPayload,
  type PlaceSearchResult,
  type SubmitMode,
  type UploadCapabilities,
  type VideoMetaDetected,
} from "./submit/types";

const EMPTY_RECORD: Record<string, never> = {};
const EMPTY_ARRAY: never[] = [];
const EMPTY_LB = { M: {}, F: {} } as const;

export function ASRSubmitModal() {
  const navigate = useNavigate();
  const isOpen = useAppStore((s) => s.isSubmitModalOpen);
  const setIsOpen = useAppStore((s) => s.setIsSubmitModalOpen);
  const setStoreIsMinimized = useAppStore((s) => s.setIsSubmitMinimized);
  const context = useAppStore((s) => s.submitModalContext);
  const pinnedPlayerKey = useAppStore((s) => s.pinnedPlayerKey);
  const userLocation = useAppStore((s) => s.userLocation);
  const setUserLocation = useAppStore((s) => s.setUserLocation);
  const setUserLocationAccuracy = useAppStore((s) => s.setUserLocationAccuracy);
  const openVideo = useAppStore((s) => s.openVideo);

  // Gate heavy catalog/leaderboard subscriptions behind isOpen so closed/minimized uploads never re-render on background data updates
  const atMet = useDataStore((s) => (isOpen ? s.atMet : EMPTY_RECORD));
  const setterMet = useDataStore((s) => (isOpen ? s.setterMet : EMPTY_RECORD));
  const lbAT = useDataStore((s) => (isOpen ? s.lbAT : EMPTY_LB));
  const lbSeason26 = useDataStore((s) => (isOpen ? s.lbSeason26 : EMPTY_LB));
  const playerLB_AT = useDataStore((s) => (isOpen ? s.playerLB_AT : EMPTY_LB));
  const playerLB_2026 = useDataStore((s) => (isOpen ? s.playerLB_2026 : EMPTY_LB));
  const atPerfs = useDataStore((s) => (isOpen ? s.atPerfs : EMPTY_RECORD));
  const season26Perfs = useDataStore((s) => (isOpen ? s.season26Perfs : EMPTY_RECORD));
  const storeSeasonYear = useDataStore((s) => s.activeSeasonYear);
  const snapshotKind = useDataStore((s) => (isOpen ? s.snapshotKind : "full"));
  const hydratedPlayers = useDataStore((s) => (isOpen ? s.hydratedPlayers : EMPTY_RECORD));
  const masterSkillList = useDataStore((s) => (isOpen ? s.masterSkillList : EMPTY_ARRAY));
  const cMet = useDataStore((s) => (isOpen ? s.cMet : EMPTY_RECORD));
  const skillRunsHistory = useDataStore((s) => (isOpen ? s.skillRunsHistory : EMPTY_RECORD));
  const submissionStatuses = useDataStore((s) => (isOpen ? s.submissionStatuses : EMPTY_RECORD));
  const theme = useContext(ThemeContext);
  const activeSeasonYear = storeSeasonYear || ACTIVE_SEASON_YEAR;
  const activeSeasonLabel = String(activeSeasonYear);

  const isDark = theme === "dark";
  const bodyTextCls = isDark ? "text-zinc-400" : "text-zinc-600";
  const surfaceCls = isDark
    ? "bg-white/[0.03] border-white/[0.09]"
    : "bg-black/[0.02] border-black/[0.09]";
  const inputCls = cn(
    "w-full min-h-[44px] rounded-xl border px-3 py-2 text-[16px] font-medium outline-none transition-colors focus:border-blue-500",
    isDark
      ? "bg-zinc-950/80 border-white/[0.1] text-white placeholder:text-zinc-500"
      : "bg-white border-black/[0.12] text-zinc-900 placeholder:text-zinc-400",
  );
  const labelCls = cn(
    "block text-xs font-display font-black uppercase tracking-[0.12em] mb-1.5",
    isDark ? "text-zinc-300" : "text-zinc-700",
  );

  // Hoisted dual-slot upload engine (survives tab switches, step navigation, and background minimize)
  const { sendController, challengeController, anySlotBusy, promoteSlot, resetAllSlots } =
    useModalVideoUploads();
  const resetAllSlotsRef = useRef(resetAllSlots);
  resetAllSlotsRef.current = resetAllSlots;
  const sendControllerRef = useRef(sendController);
  sendControllerRef.current = sendController;
  const challengeControllerRef = useRef(challengeController);
  challengeControllerRef.current = challengeController;

  // Top-level state
  const [mode, setMode] = useState<SubmitMode>("send");
  const [isMinimized, setIsMinimized] = useState(false);

  useEffect(() => {
    setStoreIsMinimized(Boolean(isOpen && isMinimized));
    return () => setStoreIsMinimized(false);
  }, [isOpen, isMinimized, setStoreIsMinimized]);
  const [confirmation, setConfirmation] = useState<ConfirmationPayload | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [challengeStepHint, setChallengeStepHint] = useState<string | null>(null);
  const [showSkoolFallback, setShowSkoolFallback] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [autoSubmitQueued, setAutoSubmitQueued] = useState(false);
  const [dismissNotice, setDismissNotice] = useState<string | null>(null);
  const [showUploadCloseGuard, setShowUploadCloseGuard] = useState(false);
  const [showUnsavedCloseGuard, setShowUnsavedCloseGuard] = useState(false);
  const [copiedAction, setCopiedAction] = useState<"open" | "copy" | null>(null);
  const [receiptsStandaloneView, setReceiptsStandaloneView] = useState(false);
  const [receipts, setReceipts] = useState<LocalSubmissionReceipt[]>(() => loadLocalReceipts());
  const [honeypot, setHoneypot] = useState("");
  const [draftRestored, setDraftRestored] = useState(false);
  const [isLocatingNearby, setIsLocatingNearby] = useState(false);
  const [nearbyError, setNearbyError] = useState<string | null>(null);
  const [networkDroppedMode, setNetworkDroppedMode] = useState<SubmitMode | null>(null);
  const isOnline = useOnlineStatus();

  const activeUploadController = mode === "challenge" ? challengeController : sendController;
  const isVideoUploading = activeUploadController.isBusy;
  const uploadProgress = activeUploadController.isBusy
    ? activeUploadController.state.progress
    : null;
  const challengeUploadError = challengeController.state.error;

  const initialCaps = useMemo(() => getCachedSubmitCapabilities(), []);
  const [capabilities, setCapabilities] = useState<UploadCapabilities>(
    () => initialCaps.capabilities,
  );
  const [capabilitiesLoading, setCapabilitiesLoading] = useState<boolean>(
    () => !initialCaps.isHydrated,
  );

  // Mode 1: SUBMIT SEND state
  const [challengeQuery, setChallengeQuery] = useState("");
  const [selectedChallenge, setSelectedChallenge] = useState<{
    name: string;
    lvl?: number;
    location?: string;
  } | null>(null);
  const [unmatchedSendClipCoords, setUnmatchedSendClipCoords] = useState<{
    lat: number;
    lng: number;
  } | null>(null);
  const [playerName, setPlayerName] = useState("");
  const [division, setDivision] = useState<"M" | "F" | "">("");
  const [videoUrl, setVideoUrl] = useState("");
  const [sendUploadedMeta, setSendUploadedMeta] = useState<UploadedClipMeta | null>(null);
  const [startAtText, setStartAtText] = useState("");
  const [sendDate, setSendDate] = useState(() => formatLocalIsoDate());
  const [sendChallengeAutoFromClip, setSendChallengeAutoFromClip] = useState(false);
  const [sendDateAutoFromClip, setSendDateAutoFromClip] = useState(false);
  const [filmer, setFilmer] = useState("");
  const [shoes, setShoes] = useState("");
  const [camera, setCamera] = useState("");
  const [feltLvl, setFeltLvl] = useState<number | null>(null);

  // Mode 2: SET CHALLENGE state (Video-first: 1 = Video, 2 = Spot, 3 = Line)
  const [challengeStep, setChallengeStep] = useState<ChallengeStep>(1);
  const [coordsInput, setCoordsInput] = useState("");
  const [coordsFromVideoMeta, setCoordsFromVideoMeta] = useState(false);
  const [isLocatingGps, setIsLocatingGps] = useState(false);
  const [isReverseGeocoding, setIsReverseGeocoding] = useState(false);
  const [geoAutoFillVersion, setGeoAutoFillVersion] = useState(0);
  const [geoMessage, setGeoMessage] = useState<string | null>(null);
  const [isStep2MapOpen, setIsStep2MapOpen] = useState(false);
  const [closeInteractiveMapSignal, setCloseInteractiveMapSignal] = useState(0);
  const [sessionAnchorCoords, setSessionAnchorCoords] = useState<[number, number] | null>(null);
  const reverseGeoSeqRef = useRef(0);
  const pendingStep2AdvanceRef = useRef(false);
  const [city, setCity] = useState("");
  const [stateProv, setStateProv] = useState("");
  const [country, setCountry] = useState("");
  const [challengeType, setChallengeType] = useState("Street");
  const [textures, setTextures] = useState("");
  const [description, setDescription] = useState("");
  const [proposedLvl, setProposedLvl] = useState<number | null>(null);
  const [leadSetters, setLeadSetters] = useState("");
  const [assistantSetters, setAssistantSetters] = useState("");
  const [firstSender, setFirstSender] = useState("");
  const [firstSenderDivision, setFirstSenderDivision] = useState<"M" | "F" | "">("");
  const [challengeVideoUrl, setChallengeVideoUrl] = useState("");
  const [challengeUploadedMeta, setChallengeUploadedMeta] = useState<UploadedClipMeta | null>(null);
  const [challengeStartAtText, setChallengeStartAtText] = useState("");
  const [dateSet, setDateSet] = useState(() => formatLocalIsoDate());
  const [challengeDateAutoFromClip, setChallengeDateAutoFromClip] = useState(false);
  const [challengeFilmer, setChallengeFilmer] = useState("");

  const copyTimerRef = useRef<number | null>(null);
  const dismissNoticeTimerRef = useRef<number | null>(null);
  const pendingSendIdRef = useRef<string | null>(null);
  const hydratedOpenRef = useRef(false);
  const openSessionKeyRef = useRef<string | null>(null);
  const wasBusyOrSubmittingRef = useRef(false);
  const activeSessionProtectionRef = useRef({
    anySlotBusy: false,
    isSubmitting: false,
    hasLocalUploadFile: false,
    isMinimized: false,
    hasUnsavedDraftFields: false,
  });

  const parsedCoords = useMemo(
    () => parseAndFormatCoordinates(coordsInput),
    [coordsInput],
  );

  const {
    allPeople,
    pinnedPlayer,
    challengeTypeOptions,
    nearestChallenges,
    matchedChallenges,
    findExactChallengeByQuery,
    exactMatchedPlayer,
    fuzzyPlayerSuggestion,
    matchedPlayers,
    nearbyPinMarkers,
  } = useSubmitDirectory({
    isOpen,
    atMet,
    setterMet,
    masterSkillList,
    pinnedPlayerKey,
    userLocation,
    parsedCoords,
    challengeQuery,
    playerName,
  });

  // Hydrate & refresh capabilities via shared SWR cache (eliminates mobile 0.1s pop-in)
  useEffect(() => {
    if (!isOpen) return;
    const cached = getCachedSubmitCapabilities();
    setCapabilities(cached.capabilities);
    setCapabilitiesLoading(!cached.isHydrated);

    if (isStaticDeployWithoutApi()) {
      setCapabilitiesLoading(false);
      return;
    }

    let active = true;
    // Always force-refresh when directUpload is not confirmed true yet so transient false never sticks
    void prefetchSubmitCapabilities(!cached.capabilities.directUpload).then((next) => {
      if (!active) return;
      if (next) setCapabilities(next);
      setCapabilitiesLoading(false);
    });

    return () => {
      active = false;
    };
  }, [isOpen]);

  // Preload Set Challenge chunk on modal open when online so switching tabs is instant without unhandled offline rejections
  useEffect(() => {
    if (!isOpen) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    void import("./submit/SubmitChallengeForm").catch(() => {});
  }, [isOpen]);

  // Keep synchronous ref of active upload / minimized draft state so external openSubmitModal(context)
  // calls while minimized or uploading never abort an active XHR or wipe unsaved progress.
  activeSessionProtectionRef.current = {
    anySlotBusy,
    isSubmitting,
    hasLocalUploadFile: Boolean(
      !confirmation &&
        (sendController.state.file !== null || challengeController.state.file !== null),
    ),
    isMinimized,
    hasUnsavedDraftFields: Boolean(
      !confirmation &&
        !receiptsStandaloneView &&
        (videoUrl.trim() ||
          challengeVideoUrl.trim() ||
          coordsInput.trim() ||
          description.trim() ||
          textures.trim() ||
          (proposedLvl !== null && proposedLvl >= 1)),
    ),
  };

  const shouldLockSwReload = Boolean(
    isOpen &&
      (activeSessionProtectionRef.current.anySlotBusy ||
        activeSessionProtectionRef.current.isSubmitting ||
        activeSessionProtectionRef.current.hasLocalUploadFile ||
        activeSessionProtectionRef.current.hasUnsavedDraftFields),
  );

  useEffect(() => {
    setSubmitSessionReloadLock(shouldLockSwReload);
  }, [shouldLockSwReload]);

  useEffect(() => {
    return () => {
      setSubmitSessionReloadLock(false);
    };
  }, []);

  // Auto-clear blocked-dismiss notice once an active upload/submit finishes, and disarm auto-submit on upload error
  useEffect(() => {
    const isNowBusy = anySlotBusy || isSubmitting;
    if (wasBusyOrSubmittingRef.current && !isNowBusy) {
      setDismissNotice(null);
    }
    wasBusyOrSubmittingRef.current = isNowBusy;
    if (!anySlotBusy && showUploadCloseGuard) {
      setShowUploadCloseGuard(false);
    }
  }, [anySlotBusy, isSubmitting, showUploadCloseGuard]);

  useEffect(() => {
    if (
      autoSubmitQueued &&
      (sendController.state.phase === "error" || challengeController.state.phase === "error")
    ) {
      setAutoSubmitQueued(false);
    }
  }, [autoSubmitQueued, sendController.state.phase, challengeController.state.phase]);

  // If user minimized purely to wait out a large upload (without arming Auto-Submit), pop modal back open once ready
  useEffect(() => {
    if (
      !isOpen ||
      !isMinimized ||
      autoSubmitQueued ||
      isSubmitting ||
      confirmation ||
      anySlotBusy
    ) {
      return;
    }
    if (activeUploadController.state.phase === "done" && !submitError) {
      setIsMinimized(false);
    }
  }, [
    isOpen,
    isMinimized,
    autoSubmitQueued,
    isSubmitting,
    confirmation,
    anySlotBusy,
    activeUploadController.state.phase,
    submitError,
  ]);

  // Sync receipts across components/tabs
  useEffect(() => {
    const sync = () => setReceipts(loadLocalReceipts());
    window.addEventListener("asr:receipts-updated", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("asr:receipts-updated", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const applyCoordsAndGeocode = useCallback(
    async (
      lat: number,
      lng: number,
      opts?: boolean | { fromVideoMeta?: boolean; accuracyMeters?: number | null },
    ) => {
      const fromVideoMeta = typeof opts === "boolean" ? opts : Boolean(opts?.fromVideoMeta);
      const accuracyMeters =
        typeof opts === "object" && opts && typeof opts.accuracyMeters === "number" && Number.isFinite(opts.accuracyMeters)
          ? Math.round(opts.accuracyMeters)
          : null;

      if (isIsoDateArtifactOceanCoords(lat, lng)) {
        return;
      }

      const reqSeq = ++reverseGeoSeqRef.current;
      const formatted = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
      setCoordsInput(formatted);
      setCoordsFromVideoMeta(fromVideoMeta);
      setIsReverseGeocoding(true);
      setGeoMessage("Pin locked. Looking up city...");

      const geo = await reverseGeocodeMapbox(lat, lng);
      if (reqSeq !== reverseGeoSeqRef.current) return;
      setIsReverseGeocoding(false);

      if (geo) {
        // Always overwrite all three fields on a fresh geocode so stale state/country from an earlier spot never lingers
        setCity(geo.city);
        setStateProv(geo.state);
        setCountry(geo.country);
        setGeoAutoFillVersion((v) => v + 1);
        const locLabel = [geo.city, geo.state, geo.country].filter(Boolean).join(", ") || formatted;
        if (accuracyMeters !== null && accuracyMeters > 30) {
          setGeoMessage(
            `Locked ${locLabel} (±${accuracyMeters}m GPS) — tap Adjust Pin to drag onto the exact takeoff.`,
          );
        } else if (accuracyMeters !== null && accuracyMeters > 0) {
          setGeoMessage(`Locked ${locLabel} (±${accuracyMeters}m GPS).`);
        } else {
          setGeoMessage(`Locked ${locLabel}.`);
        }
        if (pendingStep2AdvanceRef.current) {
          pendingStep2AdvanceRef.current = false;
          if (geo.city.trim().length >= 2 && geo.country.trim().length >= 2) {
            setCloseInteractiveMapSignal((s) => s + 1);
            setChallengeStepHint(null);
            setChallengeStep(3);
          } else {
            setCloseInteractiveMapSignal((s) => s + 1);
            setChallengeStepHint("Pin saved — type City & Country above to continue.");
          }
        }
      } else {
        setGeoMessage("Pin locked. Enter city & country below.");
        if (pendingStep2AdvanceRef.current) {
          pendingStep2AdvanceRef.current = false;
          setCloseInteractiveMapSignal((s) => s + 1);
          setChallengeStepHint("Pin saved — type City & Country above to continue.");
        }
      }
    },
    [],
  );

  // Identity defaults: saved submitter on this device beats pinned scout target
  const resolveDefaultIdentity = useCallback(() => {
    const last = loadLastSubmitter();
    if (last?.playerName) {
      const matched = atMet?.[normalizeName(last.playerName)];
      return {
        name: last.playerName,
        div:
          last.division ||
          (matched?.gender === "F" ? "F" : matched?.gender === "M" ? "M" : ("" as const)),
        country: last.country || matched?.countryName || "",
        shoe: last.shoes || matched?.shoe || "",
        camera: last.camera || "",
        filmer: last.filmer || "",
        hasSavedSubmitter: true,
      };
    }
    if (pinnedPlayer?.name) {
      return {
        name: pinnedPlayer.name,
        div: pinnedPlayer.gender === "F" ? ("F" as const) : ("M" as const),
        country: pinnedPlayer.countryName || "",
        shoe: last?.shoes || pinnedPlayer.shoe || "",
        camera: last?.camera || "",
        filmer: last?.filmer || "",
        hasSavedSubmitter: false,
      };
    }
    return {
      name: "",
      div: "" as const,
      country: "",
      shoe: last?.shoes || "",
      camera: last?.camera || "",
      filmer: last?.filmer || "",
      hasSavedSubmitter: false,
    };
  }, [atMet, pinnedPlayer]);
  const resolveDefaultIdentityRef = useRef(resolveDefaultIdentity);
  resolveDefaultIdentityRef.current = resolveDefaultIdentity;

  const applyFreshDefaults = useCallback(() => {
    const id = resolveDefaultIdentity();
    resetAllSlotsRef.current();

    setPlayerName(id.name);
    setDivision(id.div);
    setLeadSetters(id.name);
    setFirstSender(id.name);
    setFirstSenderDivision(id.div);
    setSelectedChallenge(null);
    setUnmatchedSendClipCoords(null);
    setChallengeQuery("");
    setCoordsInput("");
    setCoordsFromVideoMeta(false);
    setGeoMessage(null);
    setCity("");
    setStateProv("");
    setCountry(id.country);
    setChallengeType("Street");
    setTextures("");
    setVideoUrl("");
    setSendUploadedMeta(null);
    setStartAtText("");
    setSendDate(formatLocalIsoDate());
    setSendChallengeAutoFromClip(false);
    setSendDateAutoFromClip(false);
    setDateSet(formatLocalIsoDate());
    setChallengeDateAutoFromClip(false);
    setChallengeVideoUrl("");
    setChallengeUploadedMeta(null);
    setChallengeStartAtText("");
    setDescription("");
    setProposedLvl(null);
    setAssistantSetters("");
    setFilmer(id.filmer);
    setChallengeFilmer(id.filmer);
    setShoes(id.shoe);
    setCamera(id.camera);
    setFeltLvl(null);
    setChallengeStep(1);
    setChallengeStepHint(null);
    setAutoSubmitQueued(false);
    setShowUploadCloseGuard(false);
    setShowUnsavedCloseGuard(false);
    setDraftRestored(false);
    setNearbyError(null);
  }, [resolveDefaultIdentity]);

  // Reset & pre-fill (or restore draft) ONLY on open transition or explicit context change
  // (never resets when live sheet data refreshes `atMet` in the background!)
  const openContextKey = [
    context?.mode || "",
    context?.challengeName || "",
    context?.challengeLvl ?? "",
    context?.location || "",
    context?.coordinates || "",
    context?.mapsLink || "",
    context?.city || "",
    context?.stateProv || "",
    context?.country || "",
    context?.videoUrl || "",
    context?.showReceipts ? "1" : "0",
  ].join("|");

  useEffect(() => {
    if (!isOpen) {
      setIsMinimized(false);
      setCopiedAction(null);
      setDismissNotice(null);
      setShowUploadCloseGuard(false);
      setShowUnsavedCloseGuard(false);
      setUnmatchedSendClipCoords(null);
      setSessionAnchorCoords(null);
      setAutoSubmitQueued(false);
      resetAllSlotsRef.current();
      hydratedOpenRef.current = false;
      openSessionKeyRef.current = null;
      return;
    }

    if (hydratedOpenRef.current && openSessionKeyRef.current === openContextKey) {
      return;
    }
    const guard = activeSessionProtectionRef.current;
    if (
      hydratedOpenRef.current &&
      (guard.anySlotBusy ||
        guard.isSubmitting ||
        guard.hasLocalUploadFile ||
        (guard.isMinimized && guard.hasUnsavedDraftFields))
    ) {
      openSessionKeyRef.current = openContextKey;
      setIsMinimized(false);
      if (context?.showReceipts && !guard.isSubmitting) {
        setReceipts(loadLocalReceipts());
        setReceiptsStandaloneView(true);
      } else {
        setReceiptsStandaloneView(false);
        const noticeText =
          guard.anySlotBusy || guard.isSubmitting
            ? "Active upload restored — finish or cancel it before starting a new submission."
            : "Current draft restored — submit or tap Reset before starting a new submission.";
        setDismissNotice(noticeText);
        if (dismissNoticeTimerRef.current !== null) {
          window.clearTimeout(dismissNoticeTimerRef.current);
        }
        dismissNoticeTimerRef.current = window.setTimeout(() => {
          setDismissNotice(null);
          dismissNoticeTimerRef.current = null;
        }, 4500);
      }
      return;
    }
    openSessionKeyRef.current = openContextKey;
    resetAllSlotsRef.current();

    setIsMinimized(false);
    setReceipts(loadLocalReceipts());
    setConfirmation(null);
    setSubmitError(null);
    setChallengeStepHint(null);
    setShowSkoolFallback(false);
    setShowUploadCloseGuard(false);
    setShowUnsavedCloseGuard(false);
    setUnmatchedSendClipCoords(null);
    setAutoSubmitQueued(false);
    setReceiptsStandaloneView(Boolean(context?.showReceipts));
    setHoneypot("");
    setNearbyError(null);
    setSendChallengeAutoFromClip(false);
    setSendDateAutoFromClip(false);
    setChallengeDateAutoFromClip(false);
    setIsStep2MapOpen(false);
    pendingStep2AdvanceRef.current = false;
    pendingSendIdRef.current = null;

    // Self-heal any poisoned date-artifact South Atlantic Ocean anchor/store location on open
    loadCoarseHomeAnchor();
    const currentLiveLoc = useAppStore.getState().userLocation;
    if (
      currentLiveLoc &&
      isIsoDateArtifactOceanCoords(currentLiveLoc[0], currentLiveLoc[1])
    ) {
      setUserLocation(null);
    }

    const id = resolveDefaultIdentityRef.current();

    const hasExplicitContext = Boolean(
      context?.challengeName ||
        context?.coordinates ||
        context?.mapsLink ||
        context?.mode ||
        context?.videoUrl ||
        context?.showReceipts,
    );
    const savedDraft = loadSubmitDraft();
    const hasDraftContent = Boolean(
      savedDraft &&
        (savedDraft.videoUrl ||
          savedDraft.challengeVideoUrl ||
          savedDraft.description ||
          savedDraft.textures ||
          savedDraft.coordsInput ||
          (typeof savedDraft.proposedLvl === "number" && savedDraft.proposedLvl >= 1) ||
          savedDraft.selectedChallengeName),
    );

    if (savedDraft && hasDraftContent && !hasExplicitContext) {
      setMode(savedDraft.mode === "challenge" ? "challenge" : "send");
      setChallengeStep(savedDraft.challengeStep || 1);
      setSelectedChallenge(
        savedDraft.selectedChallengeName
          ? {
              name: savedDraft.selectedChallengeName,
              lvl: savedDraft.selectedChallengeLvl,
              location: savedDraft.selectedChallengeLocation,
            }
          : null,
      );
      setChallengeQuery("");
      setPlayerName(savedDraft.playerName ?? id.name);
      setDivision(savedDraft.division ?? id.div);
      const todayIso = formatLocalIsoDate();
      const draftDayIso = savedDraft.savedAt
        ? formatLocalIsoDate(new Date(savedDraft.savedAt))
        : todayIso;
      const resolvedSendDate =
        savedDraft.sendDate &&
        isValidSubmissionDate(savedDraft.sendDate) &&
        !(savedDraft.sendDate === draftDayIso && draftDayIso !== todayIso && !savedDraft.videoUrl)
          ? savedDraft.sendDate
          : todayIso;
      const resolvedDateSet =
        savedDraft.dateSet &&
        isValidSubmissionDate(savedDraft.dateSet) &&
        !(
          savedDraft.dateSet === draftDayIso &&
          draftDayIso !== todayIso &&
          !savedDraft.challengeVideoUrl
        )
          ? savedDraft.dateSet
          : todayIso;

      setVideoUrl(savedDraft.videoUrl || "");
      setSendUploadedMeta(savedDraft.sendUploadedMeta || null);
      sendControllerRef.current.hydrateExternalMeta(savedDraft.sendUploadedMeta || null);
      setStartAtText(savedDraft.startAtText || "");
      setSendDate(resolvedSendDate);
      setFilmer(savedDraft.filmer || id.filmer);
      setShoes(savedDraft.shoes ?? id.shoe);
      setCamera(savedDraft.camera || id.camera);
      setFeltLvl(sanitizeFeltLvl(savedDraft.feltLvl));
      const draftCoordsParsed = savedDraft.coordsInput
        ? parseAndFormatCoordinates(savedDraft.coordsInput)
        : null;
      const hasPoisonedDraftCoords = Boolean(
        draftCoordsParsed &&
          isIsoDateArtifactOceanCoords(draftCoordsParsed.lat, draftCoordsParsed.lng) &&
          !(savedDraft.city || "").trim(),
      );
      setCoordsInput(hasPoisonedDraftCoords ? "" : savedDraft.coordsInput || "");
      setCoordsFromVideoMeta(false);
      setGeoMessage(null);
      setCity(savedDraft.city || "");
      setStateProv(savedDraft.stateProv || "");
      setCountry(savedDraft.country ?? id.country);
      setChallengeType(savedDraft.challengeType || "Street");
      setTextures(savedDraft.textures || "");
      setDescription(savedDraft.description || "");
      setProposedLvl(
        typeof savedDraft.proposedLvl === "number" && savedDraft.proposedLvl >= 1
          ? savedDraft.proposedLvl
          : null,
      );
      setLeadSetters(savedDraft.leadSetters ?? id.name);
      setAssistantSetters(savedDraft.assistantSetters || "");
      setFirstSender(savedDraft.firstSender ?? id.name);
      setFirstSenderDivision(savedDraft.firstSenderDivision ?? id.div);
      setChallengeVideoUrl(savedDraft.challengeVideoUrl || "");
      setChallengeUploadedMeta(savedDraft.challengeUploadedMeta || null);
      challengeControllerRef.current.hydrateExternalMeta(savedDraft.challengeUploadedMeta || null);
      setChallengeStartAtText(savedDraft.challengeStartAtText || "");
      setDateSet(resolvedDateSet);
      setChallengeFilmer(savedDraft.challengeFilmer || "");
      setDraftRestored(true);
      hydratedOpenRef.current = true;
      return;
    }

    const initialMode: SubmitMode = context?.mode === "challenge" ? "challenge" : "send";
    setMode(initialMode);
    setChallengeStep(1);
    setDraftRestored(false);

    setPlayerName(id.name);
    setDivision(id.div);
    setLeadSetters(id.name);
    setFirstSender(id.name);
    setFirstSenderDivision(id.div);

    if (context?.challengeName) {
      setSelectedChallenge({
        name: context.challengeName,
        lvl: context.challengeLvl,
        location: context.location,
      });
      setChallengeQuery("");
    } else {
      setSelectedChallenge(null);
      setChallengeQuery("");
    }

    setCoordsInput(context?.coordinates || "");
    setCoordsFromVideoMeta(false);
    setGeoMessage(null);
    setCity(context?.city || "");
    setStateProv(context?.stateProv || "");
    setCountry(context?.country || id.country || "");
    setChallengeType("Street");
    setTextures("");
    setVideoUrl(context?.videoUrl || "");
    setSendUploadedMeta(null);
    setStartAtText("");
    setSendDate(formatLocalIsoDate());
    setDateSet(formatLocalIsoDate());
    setChallengeVideoUrl(initialMode === "challenge" && context?.videoUrl ? context.videoUrl : "");
    setChallengeUploadedMeta(null);
    setChallengeStartAtText("");
    setDescription("");
    setProposedLvl(null);
    setAssistantSetters("");
    setFilmer(id.filmer);
    setChallengeFilmer(id.filmer);
    setShoes(id.shoe);
    setCamera(id.camera);
    setFeltLvl(null);
    hydratedOpenRef.current = true;

    // Auto-reverse-geocode when opened from Map "+ SET" or shared Maps pin with coordinates
    if (initialMode === "challenge" && context?.coordinates && !context?.city) {
      const parsed = parseAndFormatCoordinates(context.coordinates);
      if (parsed) {
        void applyCoordsAndGeocode(parsed.lat, parsed.lng);
      }
    }

    // Auto-expand short Google Maps links shared via PWA share_target
    if (
      initialMode === "challenge" &&
      context?.mapsLink &&
      !context?.coordinates &&
      !isStaticDeployWithoutApi()
    ) {
      setGeoMessage("Reading shared Google Maps pin...");
      void (async () => {
        try {
          const resp = await fetch(getSubmitApiUrl("/api/resolve-map-link"), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ url: context.mapsLink }),
            signal: createTimeoutSignal(getSubmitRequestTimeoutMs(6_000, 35_000)),
          });
          const json = (await resp.json().catch(() => ({}))) as {
            ok?: boolean;
            lat?: number;
            lng?: number;
          };
          if (resp.ok && json.ok && typeof json.lat === "number" && typeof json.lng === "number") {
            await applyCoordsAndGeocode(json.lat, json.lng);
          } else {
            setGeoMessage(
              "Couldn't read that shared pin. Search the spot or tap the map on Step 2.",
            );
          }
        } catch {
          setGeoMessage(
            "Couldn't read that shared pin. Search the spot or tap the map on Step 2.",
          );
        }
      })();
    }
  }, [
    isOpen,
    openContextKey,
    context?.mode,
    context?.challengeName,
    context?.challengeLvl,
    context?.location,
    context?.coordinates,
    context?.mapsLink,
    context?.city,
    context?.stateProv,
    context?.country,
    context?.videoUrl,
    context?.showReceipts,
    applyCoordsAndGeocode,
    setUserLocation,
  ]);

  // Reactive cold-boot hydration for /submit?challenge=<slug> once catalog finishes loading
  useEffect(() => {
    if (!isOpen || mode !== "send" || !selectedChallenge?.name) return;
    if (selectedChallenge.lvl !== undefined && Boolean(selectedChallenge.location)) return;

    const rawUpper = selectedChallenge.name.trim().toUpperCase();
    const targetSlug = createSlug(rawUpper);
    const catalog =
      masterSkillList && masterSkillList.length > 0
        ? masterSkillList
        : Object.values(cMet || {});
    if (!catalog || catalog.length === 0) return;

    const matched = catalog.find(
      (c) =>
        c &&
        !c.isDivider &&
        c.name &&
        (c.name.toUpperCase() === rawUpper || createSlug(c.name) === targetSlug),
    );
    if (!matched) return;

    const resolvedLvl = Math.round(getSkillRating(matched)) || undefined;
    const resolvedLoc = formatLocation(matched) || undefined;
    if (
      matched.name !== selectedChallenge.name ||
      resolvedLvl !== selectedChallenge.lvl ||
      resolvedLoc !== selectedChallenge.location
    ) {
      setSelectedChallenge({
        name: matched.name,
        lvl: resolvedLvl,
        location: resolvedLoc,
      });
    }
  }, [isOpen, mode, selectedChallenge, masterSkillList, cMet]);

  // Persist draft to localStorage while open (and clear stale draft if user empties every field)
  useEffect(() => {
    if (!isOpen || confirmation || receiptsStandaloneView || !hydratedOpenRef.current) return;
    const hasProgress = Boolean(
      videoUrl.trim() ||
        challengeVideoUrl.trim() ||
        description.trim() ||
        textures.trim() ||
        coordsInput.trim() ||
        (proposedLvl !== null && proposedLvl >= 1) ||
        selectedChallenge?.name,
    );
    if (!hasProgress) {
      clearSubmitDraft();
      return;
    }

    saveSubmitDraft({
      savedAt: Date.now(),
      mode,
      challengeStep,
      selectedChallengeName: selectedChallenge?.name,
      selectedChallengeLvl: selectedChallenge?.lvl,
      selectedChallengeLocation: selectedChallenge?.location,
      playerName,
      division,
      videoUrl,
      sendUploadedMeta,
      startAtText,
      sendDate,
      filmer,
      shoes,
      camera,
      feltLvl,
      coordsInput,
      city,
      stateProv,
      country,
      challengeType,
      textures,
      description,
      proposedLvl,
      leadSetters,
      assistantSetters,
      firstSender,
      firstSenderDivision,
      challengeVideoUrl,
      challengeUploadedMeta,
      challengeStartAtText,
      dateSet,
      challengeFilmer,
    });
  }, [
    isOpen,
    confirmation,
    receiptsStandaloneView,
    mode,
    challengeStep,
    selectedChallenge,
    playerName,
    division,
    videoUrl,
    sendUploadedMeta,
    startAtText,
    sendDate,
    filmer,
    shoes,
    camera,
    feltLvl,
    coordsInput,
    city,
    stateProv,
    country,
    challengeType,
    textures,
    description,
    proposedLvl,
    leadSetters,
    assistantSetters,
    firstSender,
    firstSenderDivision,
    challengeVideoUrl,
    challengeUploadedMeta,
    challengeStartAtText,
    dateSet,
    challengeFilmer,
  ]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (dismissNoticeTimerRef.current !== null) window.clearTimeout(dismissNoticeTimerRef.current);
    };
  }, []);

  const lastViewedChallengeName = useAppStore((s) => s.lastViewedChallengeName);
  const lastViewedChallenge = useMemo<SkillData | null>(() => {
    if (!lastViewedChallengeName) return null;
    const upper = lastViewedChallengeName.toUpperCase();
    return (
      cMet?.[upper] ||
      (masterSkillList || []).find((c) => c && !c.isDivider && c.name?.toUpperCase() === upper) ||
      null
    );
  }, [lastViewedChallengeName, cMet, masterSkillList]);

  const handleAutoMatchChallengeQuery = useCallback(() => {
    if (selectedChallenge || !challengeQuery.trim()) return;
    const exact = findExactChallengeByQuery(challengeQuery);
    if (exact) {
      setSelectedChallenge({
        name: exact.name,
        lvl: exact.points,
        location: [exact.city, exact.country].filter(Boolean).join(", "),
      });
      setChallengeQuery("");
    }
  }, [selectedChallenge, challengeQuery, findExactChallengeByQuery]);

  const parsedSendStartSec = useMemo(
    () => parseMediaTimestampSeconds(startAtText.trim()),
    [startAtText],
  );
  const sendVideoCheck = useMemo(() => {
    if (!videoUrl.trim()) return null;
    return validateAndNormalizeVideoUrl(videoUrl, parsedSendStartSec, capabilities.publicOrigin);
  }, [videoUrl, parsedSendStartSec, capabilities.publicOrigin]);

  const parsedChallengeStartSec = useMemo(
    () => parseMediaTimestampSeconds(challengeStartAtText.trim()),
    [challengeStartAtText],
  );
  const challengeVideoCheck = useMemo(() => {
    if (!challengeVideoUrl.trim()) return null;
    return validateAndNormalizeVideoUrl(
      challengeVideoUrl,
      parsedChallengeStartSec,
      capabilities.publicOrigin,
    );
  }, [challengeVideoUrl, parsedChallengeStartSec, capabilities.publicOrigin]);

  const hasValidSpot = Boolean(
    parsedCoords && city.trim().length >= 2 && country.trim().length >= 2,
  );
  const provisionalChallengeName = useMemo(
    () => suggestNextCityChallengeName(city, masterSkillList),
    [city, masterSkillList],
  );

  // Guard against accidental close after attaching a video or drafting a new challenge spot/line
  const hasUnsubmittedVideo = useMemo(() => {
    if (!isOpen || confirmation || receiptsStandaloneView) return false;
    if (mode === "send") {
      return Boolean(sendVideoCheck?.ok || sendUploadedMeta);
    }
    return Boolean(challengeVideoCheck?.ok || challengeUploadedMeta);
  }, [
    isOpen,
    confirmation,
    receiptsStandaloneView,
    mode,
    sendVideoCheck,
    sendUploadedMeta,
    challengeVideoCheck,
    challengeUploadedMeta,
  ]);

  const hasUnsavedChallengeDraft = useMemo(() => {
    if (!isOpen || confirmation || receiptsStandaloneView || mode !== "challenge") return false;
    return Boolean(
      coordsInput.trim() ||
        description.trim() ||
        textures.trim() ||
        (proposedLvl !== null && proposedLvl >= 1),
    );
  }, [
    isOpen,
    confirmation,
    receiptsStandaloneView,
    mode,
    coordsInput,
    description,
    textures,
    proposedLvl,
  ]);

  const hasUnsavedProgress = hasUnsubmittedVideo || hasUnsavedChallengeDraft;

  // Auto-clear unsaved close guard if user removes/clears the video & draft fields
  useEffect(() => {
    if (!hasUnsavedProgress && showUnsavedCloseGuard) {
      setShowUnsavedCloseGuard(false);
    }
  }, [hasUnsavedProgress, showUnsavedCloseGuard]);

  // Warn browser refresh / swipe-back / tab close while uploading, submitting, or holding unsaved progress
  useEffect(() => {
    if (!isOpen || (!anySlotBusy && !isSubmitting && !hasUnsavedProgress)) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [isOpen, anySlotBusy, isSubmitting, hasUnsavedProgress]);


  const alreadySentChallenge = useMemo(() => {
    if (!selectedChallenge?.name || !playerName.trim()) return false;
    const pKey = normalizeName(playerName);
    const upperC = selectedChallenge.name.toUpperCase();
    const history = skillRunsHistory?.[upperC] || [];
    if (history.some((r) => r.pKey === pKey)) return true;
    const lbM = lbAT?.M?.[upperC];
    const lbF = lbAT?.F?.[upperC];
    return Boolean((lbM && lbM[pKey] !== undefined) || (lbF && lbF[pKey] !== undefined));
  }, [selectedChallenge?.name, playerName, skillRunsHistory, lbAT]);

  const isSetterOnSelectedChallenge = useMemo(() => {
    if (!selectedChallenge?.name || !playerName.trim()) return false;
    const pKey = normalizeName(playerName);
    if (!pKey) return false;
    const upperC = selectedChallenge.name.toUpperCase();
    const setterKeys = extractChallengeSetterKeys(cMet?.[upperC]);
    return setterKeys.has(pKey);
  }, [selectedChallenge?.name, playerName, cMet]);

  useEffect(() => {
    if (isSetterOnSelectedChallenge && feltLvl !== null) {
      setFeltLvl(null);
    }
  }, [isSetterOnSelectedChallenge, feltLvl]);

  const alreadySentOnSelectedDate = useMemo(() => {
    if (!selectedChallenge?.name || !playerName.trim() || !sendDate) return false;
    const pKey = normalizeName(playerName);
    const upperC = selectedChallenge.name.toUpperCase();
    const normalizedTargetDate = normalizeCalendarDateString(sendDate) || sendDate;
    const history = skillRunsHistory?.[upperC] || [];
    if (
      history.some(
        (r) =>
          r.pKey === pKey &&
          normalizeCalendarDateString(String(r.date || "")) === normalizedTargetDate,
      )
    ) {
      return true;
    }
    return receipts.some((rec) => {
      if (rec.kind !== "send") return false;
      if (normalizeName(rec.playerName) !== pKey) return false;
      if (rec.challengeName.toUpperCase() !== upperC) return false;
      const recDate = normalizeCalendarDateString(rec.date) || rec.date;
      if (recDate !== normalizedTargetDate) return false;
      const status = resolveReceiptStatus(rec, submissionStatuses, false);
      return status.state !== "rejected";
    });
  }, [
    selectedChallenge?.name,
    playerName,
    sendDate,
    skillRunsHistory,
    receipts,
    submissionStatuses,
  ]);

  const alreadySentActiveSeason = useMemo(() => {
    if (!selectedChallenge?.name || !playerName.trim()) return false;
    const pKey = normalizeName(playerName);
    const upperC = selectedChallenge.name.toUpperCase();
    const seasonPrefix = `${activeSeasonLabel}-`;
    const history = skillRunsHistory?.[upperC] || [];
    if (
      history.some((r) => {
        if (r.pKey !== pKey) return false;
        const iso = normalizeCalendarDateString(String(r.date || ""));
        return Boolean(iso && iso.startsWith(seasonPrefix));
      })
    ) {
      return true;
    }
    const lbM = lbSeason26?.M?.[upperC];
    const lbF = lbSeason26?.F?.[upperC];
    if ((lbM && lbM[pKey] !== undefined) || (lbF && lbF[pKey] !== undefined)) {
      return true;
    }
    const sPerfs = season26Perfs?.[pKey] || [];
    return sPerfs.some((r) => String(r.label || "").toUpperCase() === upperC);
  }, [
    selectedChallenge?.name,
    playerName,
    activeSeasonLabel,
    skillRunsHistory,
    lbSeason26,
    season26Perfs,
  ]);

  const isSelectedChallengeSeasonEligible = useMemo(() => {
    if (!selectedChallenge?.name) return false;
    const upperC = selectedChallenge.name.toUpperCase();
    const meta = cMet?.[upperC];
    if (!meta) return Number(selectedChallenge.lvl || 0) > 0;
    const explicitFlag = meta.seasonFlags?.[activeSeasonLabel];
    if (typeof explicitFlag === "boolean") return explicitFlag;
    if (activeSeasonYear === INAUGURAL_SEASON_YEAR) {
      return Boolean(meta.is2026Skill);
    }
    if (typeof meta.seasonFlags?.season === "boolean") {
      return meta.seasonFlags.season;
    }
    return meta.isAllTimeSkill !== false && Number(meta.points ?? selectedChallenge.lvl ?? 0) > 0;
  }, [selectedChallenge?.name, selectedChallenge?.lvl, cMet, activeSeasonLabel, activeSeasonYear]);

  const isSeasonalRenewal = Boolean(
    alreadySentChallenge &&
      !alreadySentActiveSeason &&
      !alreadySentOnSelectedDate &&
      sendDate.startsWith(`${activeSeasonLabel}-`) &&
      isSelectedChallengeSeasonEligible,
  );

  // Ensure matched player's per-challenge send scorecard is hydrated in directory-snapshot mode
  useEffect(() => {
    if (
      !isOpen ||
      mode !== "send" ||
      !exactMatchedPlayer ||
      snapshotKind !== "directory"
    ) {
      return;
    }
    const pKey = exactMatchedPlayer.pKey || normalizeName(exactMatchedPlayer.name);
    if (pKey && !hydratedPlayers[pKey]) {
      fetchPlayerDetail(pKey);
    }
  }, [isOpen, mode, exactMatchedPlayer, snapshotKind, hydratedPlayers]);

  const projectedSendImpact = useMemo<ProjectedSendImpact | null>(() => {
    if (
      !isOpen ||
      mode !== "send" ||
      !selectedChallenge?.lvl ||
      !playerName.trim() ||
      alreadySentOnSelectedDate ||
      (alreadySentChallenge && !isSeasonalRenewal)
    ) {
      return null;
    }
    const pKey = exactMatchedPlayer
      ? exactMatchedPlayer.pKey || normalizeName(exactMatchedPlayer.name)
      : normalizeName(playerName);

    if (isSeasonalRenewal) {
      const seasonLbEntry = pKey
        ? playerLB_2026?.M?.[pKey] || playerLB_2026?.F?.[pKey] || null
        : null;
      const rawSeasonPerfs = pKey ? season26Perfs?.[pKey] || [] : [];
      const existingSeasonScores = rawSeasonPerfs
        .map((r) => {
          const sp = Number(r.skillPoints ?? 0);
          if (Number.isFinite(sp) && sp > 0) return sp;
          const metaPts = Number(
            cMet?.[String(r.label || "").toUpperCase()]?.points ?? 0,
          );
          return Number.isFinite(metaPts) && metaPts > 0 ? metaPts : 0;
        })
        .filter((v) => v > 0);

      return computeProjectedSendImpact({
        challengeLvl: selectedChallenge.lvl,
        alreadySent: false,
        playerStats: seasonLbEntry,
        existingChallengeScores: existingSeasonScores,
        scope: "season",
        seasonLabel: activeSeasonLabel,
      });
    }

    const lbEntry = pKey
      ? playerLB_AT?.M?.[pKey] || playerLB_AT?.F?.[pKey] || exactMatchedPlayer
      : null;
    const rawPerfs = pKey ? atPerfs?.[pKey] || [] : [];
    const existingScores = rawPerfs
      .map((r) => {
        const sp = Number(r.skillPoints ?? 0);
        if (Number.isFinite(sp) && sp > 0) return sp;
        const metaPts = Number(
          cMet?.[String(r.label || "").toUpperCase()]?.points ?? 0,
        );
        return Number.isFinite(metaPts) && metaPts > 0 ? metaPts : 0;
      })
      .filter((v) => v > 0);

    return computeProjectedSendImpact({
      challengeLvl: selectedChallenge.lvl,
      alreadySent: false,
      playerStats: lbEntry,
      existingChallengeScores: existingScores,
      scope: "career",
    });
  }, [
    isOpen,
    mode,
    selectedChallenge?.lvl,
    alreadySentChallenge,
    alreadySentOnSelectedDate,
    isSeasonalRenewal,
    activeSeasonLabel,
    playerName,
    exactMatchedPlayer,
    playerLB_AT,
    playerLB_2026,
    atPerfs,
    season26Perfs,
    cMet,
  ]);

  // Handle video file metadata (auto-fill date & suggest/match spot from camera GPS)
  const handleSendVideoMetaDetected = useCallback(
    (meta: VideoMetaDetected) => {
      const today = formatLocalIsoDate();
      if (meta.recordedDate && sendDate === today && meta.recordedDate !== today) {
        setSendDate(meta.recordedDate);
        setSendDateAutoFromClip(true);
      }
      if (
        meta.coords &&
        !isIsoDateArtifactOceanCoords(meta.coords.lat, meta.coords.lng)
      ) {
        saveCoarseHomeAnchor([meta.coords.lat, meta.coords.lng]);
        if (!userLocation) {
          setUserLocation([meta.coords.lat, meta.coords.lng]);
        }
        if (!selectedChallenge) {
          let best: { skill: SkillData; distKm: number } | null = null;
          for (const c of masterSkillList || []) {
            if (!c || c.isDivider || !c.parsedCoords) continue;
            const d = computeDistanceKm([meta.coords.lat, meta.coords.lng], c.parsedCoords);
            if (Number.isFinite(d) && d <= 0.5 && (!best || d < best.distKm)) {
              best = { skill: c, distKm: d };
            }
          }
          if (best) {
            setSelectedChallenge({
              name: best.skill.name,
              lvl: best.skill.points,
              location: [best.skill.city, best.skill.country].filter(Boolean).join(", "),
            });
            setSendChallengeAutoFromClip(true);
            setChallengeQuery("");
            setUnmatchedSendClipCoords(null);
          } else if (masterSkillList && masterSkillList.length > 0) {
            setUnmatchedSendClipCoords({ lat: meta.coords.lat, lng: meta.coords.lng });
          }
        }
      }
    },
    [sendDate, userLocation, setUserLocation, selectedChallenge, masterSkillList],
  );

  const handleChallengeVideoMetaDetected = useCallback(
    (meta: VideoMetaDetected) => {
      const today = formatLocalIsoDate();
      if (meta.recordedDate && dateSet === today && meta.recordedDate !== today) {
        setDateSet(meta.recordedDate);
        setChallengeDateAutoFromClip(true);
      }
      const validMetaCoords =
        meta.coords && !isIsoDateArtifactOceanCoords(meta.coords.lat, meta.coords.lng)
          ? meta.coords
          : null;
      if (validMetaCoords) {
        saveCoarseHomeAnchor([validMetaCoords.lat, validMetaCoords.lng]);
      }
      if (validMetaCoords && !coordsInput.trim()) {
        if (!userLocation) {
          setUserLocation([validMetaCoords.lat, validMetaCoords.lng]);
        }
        void applyCoordsAndGeocode(validMetaCoords.lat, validMetaCoords.lng, true);
      }
    },
    [dateSet, coordsInput, userLocation, setUserLocation, applyCoordsAndGeocode],
  );

  // Zero-abort promotion when a clip's embedded GPS doesn't match any challenge within 500m
  const handlePromoteClipToNewChallenge = useCallback(() => {
    const coords =
      unmatchedSendClipCoords || sendController.state.detectedMeta?.coords || null;
    const movingUrl = videoUrl;
    const movingMeta = sendUploadedMeta;

    promoteSlot("send", "challenge", {
      onUploaded: (meta) => {
        setChallengeUploadedMeta(meta);
        setChallengeVideoUrl(meta.url);
      },
      onMetaDetected: handleChallengeVideoMetaDetected,
    });

    if (movingUrl) setChallengeVideoUrl(movingUrl);
    if (movingMeta) setChallengeUploadedMeta(movingMeta);
    if (startAtText) setChallengeStartAtText(startAtText);
    if (isValidSubmissionDate(sendDate)) {
      setDateSet(sendDate);
      setChallengeDateAutoFromClip(sendDateAutoFromClip);
    }

    const trimmedPlayer = playerName.trim();
    if (trimmedPlayer) {
      setFirstSender(trimmedPlayer);
      if (!leadSetters.trim()) setLeadSetters(trimmedPlayer);
    }
    const resolvedDiv = exactMatchedPlayer?.gender || division;
    if (resolvedDiv === "M" || resolvedDiv === "F") {
      setFirstSenderDivision(resolvedDiv);
    }
    if (filmer.trim() && !challengeFilmer.trim()) {
      setChallengeFilmer(filmer.trim());
    }

    setVideoUrl("");
    setSendUploadedMeta(null);
    setStartAtText("");
    setSendChallengeAutoFromClip(false);
    setSendDateAutoFromClip(false);
    setUnmatchedSendClipCoords(null);
    setSubmitError(null);
    setChallengeStepHint(null);
    setShowSkoolFallback(false);
    setAutoSubmitQueued(false);
    setMode("challenge");

    const canJumpToSpot = Boolean(coords && (resolvedDiv === "M" || resolvedDiv === "F"));
    setChallengeStep(canJumpToSpot ? 2 : 1);

    if (coords) {
      void applyCoordsAndGeocode(coords.lat, coords.lng, { fromVideoMeta: true });
    }
  }, [
    unmatchedSendClipCoords,
    sendController.state.detectedMeta,
    videoUrl,
    sendUploadedMeta,
    startAtText,
    sendDate,
    sendDateAutoFromClip,
    playerName,
    leadSetters,
    exactMatchedPlayer,
    division,
    filmer,
    challengeFilmer,
    promoteSlot,
    handleChallengeVideoMetaDetected,
    applyCoordsAndGeocode,
  ]);

  const skoolPostText = useMemo(() => {
    if (confirmation) {
      return buildPostSubmitSkoolTemplate(confirmation);
    }
    if (mode === "challenge") {
      return buildPostSubmitSkoolTemplate({
        kind: "challenge",
        sendId: pendingSendIdRef.current || "PENDING",
        challengeName: provisionalChallengeName || city.toUpperCase() || "NEW CHALLENGE",
        playerName: firstSender || leadSetters || "[YOUR NAME]",
        videoUrl: challengeVideoCheck?.ok
          ? challengeVideoCheck.normalizedUrl
          : challengeVideoUrl || "[VIDEO LINK]",
        date: dateSet,
        lvl: proposedLvl ?? undefined,
        location: [city, stateProv, country].filter(Boolean).join(", ") || undefined,
        description: description || undefined,
      });
    }
    return buildPostSubmitSkoolTemplate({
      kind: "send",
      sendId: pendingSendIdRef.current || "PENDING",
      challengeName:
        selectedChallenge?.name || challengeQuery.trim().toUpperCase() || "[CHALLENGE]",
      playerName: playerName.trim() || "[YOUR NAME]",
      videoUrl: sendVideoCheck?.ok ? sendVideoCheck.normalizedUrl : videoUrl || "[VIDEO LINK]",
      date: sendDate,
      lvl: selectedChallenge?.lvl,
      feltLvl,
      location: selectedChallenge?.location,
    });
  }, [
    confirmation,
    mode,
    provisionalChallengeName,
    city,
    stateProv,
    country,
    firstSender,
    leadSetters,
    challengeVideoCheck,
    challengeVideoUrl,
    dateSet,
    proposedLvl,
    description,
    selectedChallenge,
    challengeQuery,
    playerName,
    sendVideoCheck,
    videoUrl,
    sendDate,
    feltLvl,
  ]);

  const handleCopySkoolPost = async (action: "open" | "copy" = "copy") => {
    const ok = await copyTextWithFallback(skoolPostText, {
      syncFirst: action === "open",
    });
    if (ok) {
      setCopiedAction(action);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedAction(null);
        copyTimerRef.current = null;
      }, 2500);
    }
  };

  const handleMinimizeModal = useCallback(() => {
    setShowUploadCloseGuard(false);
    setShowUnsavedCloseGuard(false);
    setDismissNotice(null);
    setIsMinimized(true);
  }, []);

  const handleBlockedDismiss = () => {
    if (isSubmitting) {
      setDismissNotice("Sending your clip now — give it one second.");
      if (dismissNoticeTimerRef.current !== null) {
        window.clearTimeout(dismissNoticeTimerRef.current);
      }
      dismissNoticeTimerRef.current = window.setTimeout(() => {
        setDismissNotice(null);
        dismissNoticeTimerRef.current = null;
      }, 4500);
      return;
    }

    if (anySlotBusy) {
      setShowUploadCloseGuard(true);
      return;
    }

    if (hasUnsavedProgress) {
      setShowUnsavedCloseGuard(true);
    }
  };

  const handleLocateNearbyChallenges = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setNearbyError("GPS unavailable in this browser.");
      return;
    }
    setIsLocatingNearby(true);
    setNearbyError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setIsLocatingNearby(false);
        const coords: [number, number] = [pos.coords.latitude, pos.coords.longitude];
        setUserLocation(coords);
        saveCoarseHomeAnchor(coords);
        setUserLocationAccuracy(pos.coords.accuracy || null);
      },
      () => {
        setIsLocatingNearby(false);
        setNearbyError("Location access denied. Search by city or challenge name.");
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 },
    );
  };

  const handleUseCurrentGps = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGeoMessage(
        "GPS is not available in this browser. Search the spot or drop a pin instead.",
      );
      return;
    }
    setIsLocatingGps(true);
    setGeoMessage("Getting your GPS location...");

    const onSuccess = async (pos: GeolocationPosition) => {
      setIsLocatingGps(false);
      const coords: [number, number] = [pos.coords.latitude, pos.coords.longitude];
      setUserLocation(coords);
      saveCoarseHomeAnchor(coords);
      setUserLocationAccuracy(pos.coords.accuracy || null);
      await applyCoordsAndGeocode(pos.coords.latitude, pos.coords.longitude, {
        accuracyMeters: pos.coords.accuracy,
      });
    };

    const onFinalError = (err: GeolocationPositionError) => {
      setIsLocatingGps(false);
      setGeoMessage(
        err.code === 1
          ? "Location access denied. Search the spot or drop a pin on the map."
          : "Couldn't get a GPS fix right now. Search the spot or drop a pin on the map.",
      );
    };

    navigator.geolocation.getCurrentPosition(
      (pos) => void onSuccess(pos),
      (err) => {
        // If high-accuracy GPS times out or is unavailable (common indoors/desktop), retry once with standard accuracy
        if (err.code !== 1) {
          navigator.geolocation.getCurrentPosition(
            (pos) => void onSuccess(pos),
            onFinalError,
            { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 },
          );
          return;
        }
        onFinalError(err);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 },
    );
  };

  const handleSelectGeocodedPlace = (place: PlaceSearchResult) => {
    if (place.city && place.country) {
      reverseGeoSeqRef.current++;
      setIsReverseGeocoding(false);
      const formatted = `${place.lat.toFixed(6)}, ${place.lng.toFixed(6)}`;
      setCoordsInput(formatted);
      setCoordsFromVideoMeta(false);
      setCity(place.city);
      setStateProv(place.state || "");
      setCountry(place.country);
      setGeoAutoFillVersion((v) => v + 1);
      setGeoMessage("Pin placed. Drag it on the map to fine-tune the exact obstacle.");
      return;
    }
    // Forward POI/address lacks full city or country context -> reverse-geocode exact coordinates so stale values never stick
    void applyCoordsAndGeocode(place.lat, place.lng);
  };

  const shouldOfferFallback = (status: number, code?: string) =>
    code === "WEBHOOK_NOT_CONFIGURED" || status === 404 || status === 405 || status >= 500;

  // Readiness check for Send mode (used to enable 1-tap Queue & Auto-Submit while uploading)
  const sendMissingDuringUpload = useMemo<string | null>(() => {
    const hasChallenge = Boolean(
      selectedChallenge?.name || (challengeQuery.trim() && findExactChallengeByQuery(challengeQuery)),
    );
    if (!hasChallenge) return "PICK A CHALLENGE";
    if (playerName.trim().length < 2) return "ENTER PLAYER NAME";
    const resolvedDiv = exactMatchedPlayer?.gender || division;
    if (resolvedDiv !== "M" && resolvedDiv !== "F") return "PICK MEN OR WOMEN";
    if (!isValidSubmissionDate(sendDate)) return "SELECT A VALID SEND DATE";
    return null;
  }, [
    selectedChallenge,
    challengeQuery,
    findExactChallengeByQuery,
    playerName,
    exactMatchedPlayer,
    division,
    sendDate,
  ]);

  // Readiness check for Set a Challenge Step 3 (mirrors Send mode during background uploads)
  const challengeMissingDuringUpload = useMemo<string | null>(() => {
    if (firstSenderDivision !== "M" && firstSenderDivision !== "F") {
      return "PICK DIVISION ON STEP 1";
    }
    if (!isValidSubmissionDate(dateSet)) {
      return "SELECT VALID DATE ON STEP 1";
    }
    if (!hasValidSpot) return "PIN THE SPOT ON STEP 2";
    if (description.trim().length < 6) return "DESCRIBE THE LINE TO SUBMIT";
    if (proposedLvl === null || proposedLvl < 1) return "PICK A LEVEL TIER TO SUBMIT";
    if (!leadSetters.trim()) return "ENTER LEAD SETTER TO SUBMIT";
    return null;
  }, [firstSenderDivision, dateSet, hasValidSpot, description, proposedLvl, leadSetters]);

  const executeSubmitSend = useCallback(async () => {
    setSubmitError(null);
    setShowSkoolFallback(false);
    setShowUnsavedCloseGuard(false);

    let resolvedChallenge = selectedChallenge;
    if (!resolvedChallenge && challengeQuery.trim()) {
      const exact = findExactChallengeByQuery(challengeQuery);
      if (exact) {
        resolvedChallenge = {
          name: exact.name,
          lvl: exact.points,
          location: [exact.city, exact.country].filter(Boolean).join(", "),
        };
        setSelectedChallenge(resolvedChallenge);
        setChallengeQuery("");
      }
    }

    if (!isVideoUploading && (!sendVideoCheck || sendVideoCheck.ok === false)) {
      setSubmitError(
        sendVideoCheck && sendVideoCheck.ok === false
          ? sendVideoCheck.error
          : "Upload raw video or paste a link first.",
      );
      document.querySelector<HTMLElement>("#asr-send-video")?.focus();
      return;
    }

    const challengeName = (resolvedChallenge?.name || "").trim();
    if (!challengeName) {
      setSubmitError("Pick a Challenge first.");
      document.querySelector<HTMLElement>("#asr-send-challenge-search")?.focus();
      return;
    }
    const cleanPlayer = playerName.trim();
    if (cleanPlayer.length < 2) {
      setSubmitError("Enter the player's first & last name.");
      document.querySelector<HTMLElement>("#asr-send-player")?.focus();
      return;
    }
    const resolvedDiv = exactMatchedPlayer?.gender || division;
    if (resolvedDiv !== "M" && resolvedDiv !== "F") {
      setSubmitError("Tap MEN or WOMEN to pick the division.");
      return;
    }
    if (!isValidSubmissionDate(sendDate)) {
      setSubmitError("Enter a valid send date.");
      document.querySelector<HTMLElement>("#asr-send-date")?.focus();
      return;
    }

    // If video is still uploading and all fields above are valid -> arm Auto-Submit Queue!
    if (isVideoUploading) {
      setAutoSubmitQueued(true);
      return;
    }

    if (!sendVideoCheck || sendVideoCheck.ok === false) {
      setSubmitError("Upload raw video or paste a link first.");
      return;
    }

    const sendId = pendingSendIdRef.current || createSubmissionId("send");
    pendingSendIdRef.current = sendId;

    setIsSubmitting(true);
    try {
      let finalSendId = sendId;
      let finalUrl = sendVideoCheck.normalizedUrl;

      if (isDirectWebhookMode()) {
        const directUrl = getDirectAppsScriptUrl();
        if (!honeypot.trim()) {
          const countryRaw = sanitizeSheetCell(
            exactMatchedPlayer?.countryName || "",
            60,
          );
          const geo = countryRaw ? fixCountryEntity(countryRaw, "") : null;
          const resolvedCountry = geo && geo.name !== "Unknown" ? geo.name : countryRaw;
          const resolvedFlag = geo && geo.flag !== "🏳️" ? geo.flag : "";

          // Use text/plain so Google Apps Script doPost executes as a simple CORS request (no OPTIONS preflight)
          const resp = await fetch(directUrl, {
            method: "POST",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            signal: createTimeoutSignal(25_000),
            body: JSON.stringify({
              submissionType: "send",
              sendId,
              date: sendDate,
              challenge: sanitizeSheetCell(challengeName, 100),
              player: sanitizeSheetCell(cleanPlayer, 80),
              division: resolvedDiv,
              event: resolveSubmissionEventYear(sendDate),
              videoUrl: sendVideoCheck.normalizedUrl,
              filmer: sanitizeSheetCell(filmer.trim(), 80),
              camera: sanitizeSheetCell(camera.trim(), 60),
              shoes: sanitizeSheetCell(shoes.trim(), 60),
              country: resolvedCountry,
              flag: resolvedFlag,
              feltLvl: sanitizeFeltLvl(feltLvl) ?? undefined,
              website: honeypot,
            }),
          });
          const json = (await resp.json().catch(() => ({}))) as {
            status?: string;
            ok?: boolean;
            message?: string;
            error?: string;
            sendId?: string;
          };
          const ok = resp.ok && (json.status === "ok" || json.ok === true);
          if (!ok) {
            const rawMsg = json.message || json.error || "";
            const isAuthErr = /unauthorized/i.test(rawMsg);
            setSubmitError(
              isAuthErr
                ? "In-app submit needs a quick admin setting update. Copy your details and post in Apex Skool below."
                : rawMsg ||
                    "In-app submit could not reach the sheet right now. Post in Apex Skool below.",
            );
            setShowSkoolFallback(true);
            return;
          }
          finalSendId = json.sendId || sendId;
        }
      } else {
        const sendUploadToken =
          sendUploadedMeta?.url === sendVideoCheck.normalizedUrl
            ? sendUploadedMeta.uploadToken
            : undefined;
        const sendPayload = JSON.stringify({
          sendId,
          challenge: challengeName,
          player: cleanPlayer,
          division: resolvedDiv,
          date: sendDate,
          event: resolveSubmissionEventYear(sendDate),
          videoUrl: sendVideoCheck.normalizedUrl,
          startSeconds: sendVideoCheck.startSeconds,
          uploadToken: sendUploadToken,
          filmer: filmer.trim(),
          camera: camera.trim(),
          shoes: shoes.trim(),
          country: exactMatchedPlayer?.countryName || "",
          feltLvl: sanitizeFeltLvl(feltLvl),
          website: honeypot,
        });
        const postSendOnce = () =>
          fetch(getSubmitApiUrl("/api/submit/send"), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: createTimeoutSignal(getSubmitRequestTimeoutMs(25_000, 55_000)),
            body: sendPayload,
          });
        let resp: Response;
        try {
          resp = await postSendOnce();
        } catch {
          await new Promise((r) => window.setTimeout(r, 1200));
          resp = await postSendOnce();
        }
        const json = (await resp.json().catch(() => ({}))) as {
          ok?: boolean;
          code?: string;
          error?: string;
          sendId?: string;
          normalizedUrl?: string;
        };

        if (!resp.ok || !json.ok) {
          const fallbackNeeded = shouldOfferFallback(resp.status, json.code);
          setSubmitError(
            json.error ||
              (fallbackNeeded
                ? "In-app submit is temporarily offline. Copy your details and post in Apex Skool below."
                : "Could not submit right now. Please check your details and try again."),
          );
          if (fallbackNeeded) setShowSkoolFallback(true);
          return;
        }

        finalSendId = json.sendId || sendId;
        finalUrl = json.normalizedUrl || sendVideoCheck.normalizedUrl;
      }

      saveLastSubmitter({
        playerName: cleanPlayer,
        division: resolvedDiv,
        country: exactMatchedPlayer?.countryName || undefined,
        shoes: shoes.trim(),
        camera: camera.trim(),
        ...(filmer.trim() ? { filmer: filmer.trim() } : {}),
      });
      clearSubmitDraft();
      setSendUploadedMeta(null);
      setDraftRestored(false);

      const nextReceipts = saveLocalReceipt({
        sendId: finalSendId,
        kind: "send",
        challengeName,
        playerName: cleanPlayer,
        division: resolvedDiv,
        date: sendDate,
        videoUrl: finalUrl,
        submittedAt: Date.now(),
        hadPriorSend: alreadySentChallenge || undefined,
        filmer: filmer.trim().slice(0, 80) || undefined,
        shoes: shoes.trim().slice(0, 60) || undefined,
        camera: camera.trim().slice(0, 60) || undefined,
        feltLvl: sanitizeFeltLvl(feltLvl) ?? undefined,
      });
      setReceipts(nextReceipts);
      pendingSendIdRef.current = null;

      setNetworkDroppedMode(null);
      setConfirmation({
        kind: "send",
        sendId: finalSendId,
        challengeName,
        playerName: cleanPlayer,
        division: resolvedDiv,
        date: sendDate,
        videoUrl: finalUrl,
        lvl: resolvedChallenge?.lvl,
        feltLvl: sanitizeFeltLvl(feltLvl),
        location: resolvedChallenge?.location,
        filmer: filmer.trim() || undefined,
        projectedImpact: projectedSendImpact,
        canOpenChallenge: Boolean(cMet?.[challengeName.toUpperCase()]),
      });
    } catch {
      setNetworkDroppedMode("send");
      setSubmitError(
        typeof navigator !== "undefined" && !navigator.onLine
          ? "You're offline — your clip and details are saved on this device. Tap Retry when signal returns."
          : "Connection dropped while submitting. Your details are saved — tap Retry or post in Apex Skool below.",
      );
      setShowSkoolFallback(true);
    } finally {
      setIsSubmitting(false);
    }
  }, [
    selectedChallenge,
    challengeQuery,
    findExactChallengeByQuery,
    playerName,
    exactMatchedPlayer,
    division,
    isVideoUploading,
    sendVideoCheck,
    sendUploadedMeta,
    honeypot,
    sendDate,
    filmer,
    camera,
    shoes,
    feltLvl,
    alreadySentChallenge,
    projectedSendImpact,
    cMet,
  ]);

  const handleSubmitSend = (e: React.FormEvent) => {
    e.preventDefault();
    void executeSubmitSend();
  };

  const executeSubmitChallenge = useCallback(async () => {
    setSubmitError(null);
    setChallengeStepHint(null);
    setShowSkoolFallback(false);
    setShowUnsavedCloseGuard(false);

    // Validate non-video fields first so user can arm Auto-Submit while video finishes uploading!
    if (firstSenderDivision !== "M" && firstSenderDivision !== "F") {
      setChallengeStep(1);
      setSubmitError("Tap MEN or WOMEN to pick the division for the 1st send.");
      return;
    }
    if (!isValidSubmissionDate(dateSet)) {
      setChallengeStep(1);
      setSubmitError("Enter a valid date set.");
      return;
    }
    if (!parsedCoords) {
      setChallengeStep(2);
      setSubmitError("Drop a pin, tap GPS, or search the spot first.");
      return;
    }
    if (!city.trim() || !country.trim()) {
      setChallengeStep(2);
      setSubmitError("Enter both City and Country.");
      return;
    }
    if (description.trim().length < 6) {
      setChallengeStep(3);
      setSubmitError("Describe the movement sequence and start/finish landmarks.");
      return;
    }
    if (proposedLvl === null || proposedLvl < 1) {
      setChallengeStep(3);
      setSubmitError("Tap a difficulty tier (ENTRY–APEX) to estimate the Level.");
      return;
    }
    if (!leadSetters.trim()) {
      setChallengeStep(3);
      setSubmitError("Enter at least one Lead Setter.");
      return;
    }

    if (isVideoUploading) {
      setAutoSubmitQueued(true);
      return;
    }

    if (!challengeVideoCheck || challengeVideoCheck.ok === false) {
      setChallengeStep(1);
      setSubmitError(
        challengeVideoCheck && challengeVideoCheck.ok === false
          ? challengeVideoCheck.error
          : "Add your 1st send video proof first.",
      );
      return;
    }

    const cleanSender = firstSender.trim() || leadSetters.split(",")[0]?.trim() || "";
    const senderShoe =
      shoes.trim() || (cleanSender ? atMet?.[normalizeName(cleanSender)]?.shoe || "" : "");
    const sendId = pendingSendIdRef.current || createSubmissionId("challenge");
    pendingSendIdRef.current = sendId;

    const normLoc = normalizeLocationFields({
      city: city.trim(),
      state: stateProv.trim(),
      country: country.trim(),
    });

    setIsSubmitting(true);
    try {
      let finalSendId = sendId;
      let finalChallengeName = `${normLoc.city.toUpperCase()} (PENDING)`;
      let finalUrl = challengeVideoCheck.normalizedUrl;

      if (isDirectWebhookMode()) {
        const directUrl = getDirectAppsScriptUrl();
        if (!honeypot.trim()) {
          const cleanCity = sanitizeSheetCell(normLoc.city, 60);
          const cleanState = sanitizeSheetCell(normLoc.state, 60);
          const countryInput = sanitizeSheetCell(normLoc.country, 60);
          const geo = fixCountryEntity(countryInput, "");
          const resolvedCountry =
            geo.name !== "Unknown"
              ? normalizeLocationFields({ country: geo.name }).country
              : countryInput;
          const resolvedFlag = geo.flag !== "🏳️" ? geo.flag : "";

          const resp = await fetch(directUrl, {
            method: "POST",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            signal: createTimeoutSignal(25_000),
            body: JSON.stringify({
              submissionType: "new_challenge",
              sendId,
              city: cleanCity,
              state: cleanState,
              country: resolvedCountry,
              flag: resolvedFlag,
              coordinates: parsedCoords.formatted,
              googleMapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(parsedCoords.formatted)}`,
              fallbackChallengeName: finalChallengeName,
              description: sanitizeSheetCell(description.trim(), 260),
              proposedLvl: String(Math.round(proposedLvl)),
              type: sanitizeSheetCell(challengeType, 40) || "Street",
              textures: sanitizeSheetCell(textures.trim(), 120),
              leadSetters: sanitizeSheetCell(parseCommaSeparatedTokens(leadSetters).join(", "), 200),
              assistantSetters: sanitizeSheetCell(parseCommaSeparatedTokens(assistantSetters).join(", "), 200),
              player: sanitizeSheetCell(cleanSender, 80),
              division: firstSenderDivision,
              date: dateSet,
              event: resolveSubmissionEventYear(dateSet),
              videoUrl: challengeVideoCheck.normalizedUrl,
              filmer: sanitizeSheetCell(challengeFilmer.trim(), 80),
              shoes: sanitizeSheetCell(senderShoe, 60),
              website: honeypot,
            }),
          });
          const json = (await resp.json().catch(() => ({}))) as {
            status?: string;
            ok?: boolean;
            message?: string;
            error?: string;
            sendId?: string;
            challengeName?: string;
          };
          const ok = resp.ok && (json.status === "ok" || json.ok === true);
          if (!ok) {
            const rawMsg = json.message || json.error || "";
            const isAuthErr = /unauthorized/i.test(rawMsg);
            setSubmitError(
              isAuthErr
                ? "In-app submit needs a quick admin setting update. Copy your details and post in Apex Skool below."
                : rawMsg || "Could not submit challenge right now. Post in Apex Skool below.",
            );
            setShowSkoolFallback(true);
            return;
          }
          finalSendId = json.sendId || sendId;
          finalChallengeName = json.challengeName || finalChallengeName;
        }
      } else {
        const challengeUploadToken =
          challengeUploadedMeta?.url === challengeVideoCheck.normalizedUrl
            ? challengeUploadedMeta.uploadToken
            : undefined;
        const challengePayload = JSON.stringify({
          sendId,
          city: normLoc.city,
          state: normLoc.state,
          country: normLoc.country,
          coordinates: parsedCoords.formatted,
          type: challengeType,
          textures: sanitizeSheetCell(textures.trim(), 120),
          description: description.trim(),
          proposedLvl,
          leadSetters: parseCommaSeparatedTokens(leadSetters).join(", "),
          assistantSetters: parseCommaSeparatedTokens(assistantSetters).join(", "),
          firstSender: cleanSender,
          division: firstSenderDivision,
          date: dateSet,
          event: resolveSubmissionEventYear(dateSet),
          videoUrl: challengeVideoCheck.normalizedUrl,
          startSeconds: challengeVideoCheck.startSeconds,
          uploadToken: challengeUploadToken,
          filmer: challengeFilmer.trim(),
          shoes: senderShoe,
          website: honeypot,
        });
        const postChallengeOnce = () =>
          fetch(getSubmitApiUrl("/api/submit/challenge"), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: createTimeoutSignal(getSubmitRequestTimeoutMs(25_000, 55_000)),
            body: challengePayload,
          });
        let resp: Response;
        try {
          resp = await postChallengeOnce();
        } catch {
          await new Promise((r) => window.setTimeout(r, 1200));
          resp = await postChallengeOnce();
        }
        const json = (await resp.json().catch(() => ({}))) as {
          ok?: boolean;
          code?: string;
          error?: string;
          sendId?: string;
          challengeName?: string;
          normalizedUrl?: string;
        };

        if (!resp.ok || !json.ok) {
          const fallbackNeeded = shouldOfferFallback(resp.status, json.code);
          setSubmitError(
            json.error ||
              (fallbackNeeded
                ? "In-app submit is temporarily offline. Copy your details and post in Apex Skool below."
                : "Could not submit challenge right now. Please try again."),
          );
          if (fallbackNeeded) setShowSkoolFallback(true);
          return;
        }

        finalSendId = json.sendId || sendId;
        finalChallengeName = json.challengeName || finalChallengeName;
        finalUrl = json.normalizedUrl || challengeVideoCheck.normalizedUrl;
      }

      saveLastSubmitter({
        playerName: cleanSender,
        division: firstSenderDivision,
        country: normLoc.country || undefined,
        ...(challengeFilmer.trim() ? { filmer: challengeFilmer.trim() } : {}),
      });
      clearSubmitDraft();
      setChallengeUploadedMeta(null);
      setCoordsFromVideoMeta(false);
      setDraftRestored(false);

      const nextReceipts = saveLocalReceipt({
        sendId: finalSendId,
        kind: "challenge",
        challengeName: finalChallengeName,
        playerName: cleanSender,
        division: firstSenderDivision,
        date: dateSet,
        videoUrl: finalUrl,
        submittedAt: Date.now(),
        provisional: true,
        city: normLoc.city,
        stateProv: normLoc.state || undefined,
        country: normLoc.country,
        coordinates: parsedCoords.formatted,
        challengeType: challengeType || "Street",
        textures: textures.trim().slice(0, 120) || undefined,
        description: description.trim().slice(0, 260),
        proposedLvl: Math.round(proposedLvl),
        leadSetters: parseCommaSeparatedTokens(leadSetters).join(", ").slice(0, 200),
        assistantSetters: parseCommaSeparatedTokens(assistantSetters).join(", ").slice(0, 200) || undefined,
        filmer: challengeFilmer.trim().slice(0, 80) || undefined,
        shoes: senderShoe.slice(0, 60) || undefined,
      });
      setReceipts(nextReceipts);
      pendingSendIdRef.current = null;

      setNetworkDroppedMode(null);
      setConfirmation({
        kind: "challenge",
        sendId: finalSendId,
        challengeName: finalChallengeName,
        playerName: cleanSender,
        division: firstSenderDivision,
        date: dateSet,
        videoUrl: finalUrl,
        lvl: proposedLvl,
        location: [normLoc.city, normLoc.state, normLoc.country].filter(Boolean).join(", "),
        city: normLoc.city,
        country: normLoc.country,
        coordinates: parsedCoords.formatted,
        challengeType: challengeType || "Street",
        textures: textures.trim().slice(0, 120) || undefined,
        leadSetters: parseCommaSeparatedTokens(leadSetters).join(", "),
        assistantSetters: parseCommaSeparatedTokens(assistantSetters).join(", ") || undefined,
        filmer: challengeFilmer.trim() || undefined,
        description: description.trim(),
        canOpenChallenge: false,
      });
    } catch {
      setNetworkDroppedMode("challenge");
      setSubmitError(
        typeof navigator !== "undefined" && !navigator.onLine
          ? "You're offline — your spot and video are saved on this device. Tap Retry when signal returns."
          : "Connection dropped while submitting. Your spot is saved — tap Retry or post in Apex Skool below.",
      );
      setShowSkoolFallback(true);
    } finally {
      setIsSubmitting(false);
    }
  }, [
    firstSenderDivision,
    parsedCoords,
    city,
    country,
    description,
    leadSetters,
    isVideoUploading,
    challengeVideoCheck,
    challengeUploadedMeta,
    firstSender,
    shoes,
    atMet,
    honeypot,
    stateProv,
    proposedLvl,
    challengeType,
    textures,
    assistantSetters,
    dateSet,
    challengeFilmer,
  ]);

  const handleSubmitChallenge = (e: React.FormEvent) => {
    e.preventDefault();
    void executeSubmitChallenge();
  };

  // Auto-submit the instant a deliberately queued upload finishes (even if user stepped back to review Step 1 or 2)
  useEffect(() => {
    if (!autoSubmitQueued || isVideoUploading || isSubmitting) return;
    setAutoSubmitQueued(false);
    if (mode === "send" && sendVideoCheck?.ok && !sendMissingDuringUpload) {
      void executeSubmitSend();
    } else if (mode === "challenge" && challengeVideoCheck?.ok && !challengeMissingDuringUpload) {
      void executeSubmitChallenge();
    }
  }, [
    autoSubmitQueued,
    isVideoUploading,
    isSubmitting,
    mode,
    sendVideoCheck,
    sendMissingDuringUpload,
    challengeVideoCheck,
    challengeMissingDuringUpload,
    executeSubmitSend,
    executeSubmitChallenge,
  ]);

  // Step navigation for Set a Challenge sticky footer
  const handleAdvanceChallengeStep1 = () => {
    setSubmitError(null);
    if (!isVideoUploading && (!challengeVideoCheck || !challengeVideoCheck.ok)) {
      setChallengeStepHint("Upload a video or paste your demo link first.");
      return;
    }
    if (firstSender.trim().length < 2) {
      setChallengeStepHint("Enter the player in the video (1st send).");
      return;
    }
    if (firstSenderDivision !== "M" && firstSenderDivision !== "F") {
      setChallengeStepHint("Tap MEN or WOMEN for the player in the video.");
      return;
    }
    if (!leadSetters.trim() && firstSender.trim()) {
      setLeadSetters(firstSender.trim());
    }
    setChallengeStepHint(null);
    setChallengeStep(2);
  };

  const handleAdvanceChallengeStep2 = () => {
    setSubmitError(null);
    if (hasValidSpot) {
      pendingStep2AdvanceRef.current = false;
      const normLoc = normalizeLocationFields({ city, state: stateProv, country });
      setCity(normLoc.city);
      setStateProv(normLoc.state);
      setCountry(normLoc.country);
      if (isStep2MapOpen) {
        setCloseInteractiveMapSignal((s) => s + 1);
      }
      setChallengeStepHint(null);
      setChallengeStep(3);
      return;
    }

    if (parsedCoords && isReverseGeocoding) {
      pendingStep2AdvanceRef.current = true;
      setChallengeStepHint("Looking up city for your pin...");
      return;
    }

    if (isStep2MapOpen) {
      setCloseInteractiveMapSignal((s) => s + 1);
    }
    setChallengeStepHint(
      parsedCoords
        ? "Pin saved — type City & Country above to continue."
        : "Drop a pin, tap GPS, or search the spot — and make sure City & Country are filled.",
    );
  };

  const handleSubmitAnother = () => {
    clearSubmitDraft();
    setSubmitError(null);
    setChallengeStepHint(null);
    setShowSkoolFallback(false);
    setAutoSubmitQueued(false);
    setShowUploadCloseGuard(false);
    setShowUnsavedCloseGuard(false);
    setDraftRestored(false);
    if (confirmation?.kind === "challenge") {
      // Preserve setter crew, city/state/country, spot type, and last-pinned plaza camera anchor
      // so setting multiple lines at the same park/plaza shaves ~15–20s per Challenge.
      if (parsedCoords && !isIsoDateArtifactOceanCoords(parsedCoords.lat, parsedCoords.lng)) {
        setSessionAnchorCoords([parsedCoords.lat, parsedCoords.lng]);
      }
      challengeController.cancelAndClear();
      setChallengeStep(1);
      setCoordsInput("");
      setCoordsFromVideoMeta(false);
      setGeoMessage(null);
      setTextures("");
      setDescription("");
      setProposedLvl(null);
      setChallengeVideoUrl("");
      setChallengeUploadedMeta(null);
      setChallengeStartAtText("");
      setChallengeDateAutoFromClip(false);
    } else {
      sendController.cancelAndClear();
      setSelectedChallenge(null);
      setSendChallengeAutoFromClip(false);
      setSendDateAutoFromClip(false);
      setUnmatchedSendClipCoords(null);
      setChallengeQuery("");
      setFeltLvl(null);
      setVideoUrl("");
      setSendUploadedMeta(null);
      setStartAtText("");
    }
    setConfirmation(null);
  };

  const handleResubmitReceipt = (receipt: LocalSubmissionReceipt) => {
    resetAllSlots();
    const matched = findExactChallengeByQuery(receipt.challengeName);
    setReceiptsStandaloneView(false);
    setConfirmation(null);
    setSubmitError(null);
    setChallengeStepHint(null);
    setShowSkoolFallback(false);
    setAutoSubmitQueued(false);
    setShowUploadCloseGuard(false);
    setShowUnsavedCloseGuard(false);
    setUnmatchedSendClipCoords(null);
    setSendChallengeAutoFromClip(false);
    setSendDateAutoFromClip(false);
    setChallengeDateAutoFromClip(false);
    if (receipt.kind === "challenge") {
      setMode("challenge");
      setChallengeStep(1);
      setFirstSender(receipt.playerName);
      setFirstSenderDivision(receipt.division);
      setDateSet(isValidSubmissionDate(receipt.date) ? receipt.date : formatLocalIsoDate());
      setCity(receipt.city || "");
      setStateProv(receipt.stateProv || "");
      setCountry(receipt.country || "");
      if (receipt.coordinates) {
        setCoordsInput(receipt.coordinates);
        setCoordsFromVideoMeta(false);
      }
      if (receipt.challengeType) setChallengeType(receipt.challengeType);
      setTextures(receipt.textures || "");
      if (receipt.description) setDescription(receipt.description);
      if (typeof receipt.proposedLvl === "number" && receipt.proposedLvl >= 1) {
        setProposedLvl(receipt.proposedLvl);
      }
      setLeadSetters(receipt.leadSetters || receipt.playerName);
      setAssistantSetters(receipt.assistantSetters || "");
      setChallengeFilmer(receipt.filmer || "");
      if (receipt.shoes) setShoes(receipt.shoes);
      setChallengeVideoUrl("");
      setChallengeUploadedMeta(null);
      setChallengeStartAtText("");
    } else {
      setMode("send");
      setSelectedChallenge({
        name: matched?.name || receipt.challengeName,
        lvl: matched?.points,
        location: matched
          ? [matched.city, matched.country].filter(Boolean).join(", ")
          : undefined,
      });
      setChallengeQuery("");
      setPlayerName(receipt.playerName);
      setDivision(receipt.division);
      setSendDate(isValidSubmissionDate(receipt.date) ? receipt.date : formatLocalIsoDate());
      if (receipt.filmer) setFilmer(receipt.filmer);
      if (receipt.shoes) setShoes(receipt.shoes);
      if (receipt.camera) setCamera(receipt.camera);
      setFeltLvl(sanitizeFeltLvl(receipt.feltLvl));
      setVideoUrl("");
      setSendUploadedMeta(null);
      setStartAtText("");
    }
  };

  const handleViewApprovedChallenge = (challengeName: string) => {
    const replaceSlot = hasActiveModalHistorySlot();
    setIsOpen(false);
    navigate(`/challenges/${createSlug(challengeName)}`, { replace: replaceSlot });
  };

  const receiptSummary = useMemo(
    () => summarizeReceipts(receipts, submissionStatuses, skillRunsHistory, lbAT),
    [receipts, submissionStatuses, skillRunsHistory, lbAT],
  );

  const modalTitle = confirmation
    ? confirmation.kind === "challenge"
      ? "Challenge Received"
      : "Send Received"
    : receiptsStandaloneView
      ? "Your Submissions"
      : mode === "challenge"
        ? "Set a Challenge"
        : "Submit a Send";

  const modalSubtitle = confirmation
    ? "Waiting for admin approval · Usually 24–48 hours"
    : receiptsStandaloneView
      ? "Track review status or re-submit a clip."
      : undefined;

  const canMinimize = Boolean(
    !confirmation && !receiptsStandaloneView && (anySlotBusy || isSubmitting || autoSubmitQueued),
  );

  // Sticky Footer (constant action verbs + adjacent Minimize2 square button while uploading)
  const renderStickyFooter = () => {
    if (confirmation || receiptsStandaloneView) return null;

    const minimizeSquareBtn = canMinimize ? (
      <button
        type="button"
        onClick={handleMinimizeModal}
        aria-label="Minimize while uploading"
        title="Minimize while uploading"
        className={cn(
          "shrink-0 min-w-[46px] min-h-[46px] rounded-xl border flex items-center justify-center cursor-pointer transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
          isDark
            ? "border-white/[0.14] bg-white/[0.04] text-zinc-200 hover:bg-white/[0.1]"
            : "border-black/[0.14] bg-black/[0.03] text-zinc-800 hover:bg-black/[0.08]",
        )}
      >
        <Minimize2 size={16} />
      </button>
    ) : null;

    const autoSubmitHelperRow =
      isVideoUploading && autoSubmitQueued ? (
        <div className="flex items-center justify-between gap-2 text-[11px] mb-1.5">
          <span className={bodyTextCls}>Auto-submits at 100% — safe to minimize</span>
          <button
            type="button"
            onClick={() => setAutoSubmitQueued(false)}
            className="font-mono font-black uppercase text-blue-500 hover:underline cursor-pointer"
          >
            Cancel Auto
          </button>
        </div>
      ) : null;

    if (mode === "send") {
      return (
        <div>
          {autoSubmitHelperRow}
          <div className="flex items-center gap-2">
            {isSubmitting ? (
              <button
                type="button"
                disabled
                className="flex-1 min-h-[46px] rounded-xl bg-blue-600 opacity-75 text-white font-display text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2"
              >
                <Loader2 size={15} className="animate-spin" />
                <span>SUBMITTING SEND...</span>
              </button>
            ) : isVideoUploading && autoSubmitQueued ? (
              <div
                className={cn(
                  "flex-1 min-w-0 min-h-[46px] rounded-xl border px-3 flex items-center justify-center gap-2 font-display text-xs font-black uppercase tracking-wider tabular-nums",
                  isDark
                    ? "bg-blue-500/15 border-blue-500/40 text-blue-200"
                    : "bg-blue-50 border-blue-500/40 text-blue-900",
                )}
              >
                <Loader2 size={14} className="animate-spin text-blue-500 shrink-0" />
                <span className="truncate">
                  UPLOADING {uploadProgress ?? 1}% · WILL AUTO-SUBMIT
                </span>
              </div>
            ) : (
              <button
                type="submit"
                form="asr-send-form"
                className="flex-1 min-w-0 min-h-[46px] px-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-display text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition-transform active:scale-[0.99] cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                {isVideoUploading && <Loader2 size={14} className="animate-spin shrink-0" />}
                <span className="tabular-nums truncate">
                  {isVideoUploading
                    ? `SUBMIT SEND (${uploadProgress ?? 1}%)`
                    : "SUBMIT SEND"}
                </span>
                <ArrowRight size={15} className="shrink-0" />
              </button>
            )}
            {minimizeSquareBtn}
          </div>
        </div>
      );
    }

    // Mode 2: SET CHALLENGE sticky step controls
    if (challengeStep === 1) {
      return (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleAdvanceChallengeStep1}
            className="flex-1 min-w-0 min-h-[46px] px-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-display text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            {isVideoUploading && <Loader2 size={14} className="animate-spin shrink-0" />}
            <span className="tabular-nums truncate">
              {isVideoUploading
                ? `NEXT: PIN SPOT (${uploadProgress ?? 1}%)`
                : "NEXT: PIN SPOT"}
            </span>
            <ChevronRight size={15} className="shrink-0" />
          </button>
          {minimizeSquareBtn}
        </div>
      );
    }

    if (challengeStep === 2) {
      return (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setChallengeStepHint(null);
              pendingStep2AdvanceRef.current = false;
              if (isStep2MapOpen) {
                setCloseInteractiveMapSignal((s) => s + 1);
                return;
              }
              setChallengeStep(1);
            }}
            className={cn(
              "min-h-[46px] px-3.5 rounded-xl border font-mono text-xs font-black uppercase inline-flex items-center justify-center gap-1 cursor-pointer shrink-0",
              isDark ? "border-white/[0.12] text-zinc-200" : "border-black/[0.12] text-zinc-800",
            )}
          >
            <ChevronLeft size={15} />
            <span>BACK</span>
          </button>
          <button
            type="button"
            onClick={handleAdvanceChallengeStep2}
            className="flex-1 min-w-0 min-h-[46px] px-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-display text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1 cursor-pointer"
          >
            <span className="truncate">NEXT: LINE &amp; LVL</span>
            <ChevronRight size={15} className="shrink-0" />
          </button>
          {minimizeSquareBtn}
        </div>
      );
    }

    // Challenge Step 3
    return (
      <div>
        {autoSubmitHelperRow}
        <div className="flex items-center gap-2">
          {!autoSubmitQueued && (
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => {
                setChallengeStepHint(null);
                setChallengeStep(2);
              }}
              className={cn(
                "min-h-[46px] px-3.5 rounded-xl border font-mono text-xs font-black uppercase inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50 shrink-0",
                isDark ? "border-white/[0.12] text-zinc-200" : "border-black/[0.12] text-zinc-800",
              )}
            >
              <ChevronLeft size={15} />
              <span>BACK</span>
            </button>
          )}

          {isVideoUploading && autoSubmitQueued ? (
            <div
              className={cn(
                "flex-1 min-w-0 min-h-[46px] rounded-xl border px-3 flex items-center justify-center gap-2 font-display text-xs font-black uppercase tracking-wider tabular-nums",
                isDark
                  ? "bg-blue-500/15 border-blue-500/40 text-blue-200"
                  : "bg-blue-50 border-blue-500/40 text-blue-900",
              )}
            >
              <Loader2 size={14} className="animate-spin text-blue-500 shrink-0" />
              <span className="truncate">
                UPLOADING {uploadProgress ?? 1}% · WILL AUTO-SUBMIT
              </span>
            </div>
          ) : (
            <button
              type="submit"
              form="asr-challenge-form"
              disabled={isSubmitting}
              className="flex-1 min-w-0 min-h-[46px] rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-70 text-white font-display text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer px-2"
            >
              {isSubmitting ? (
                <>
                  <Loader2 size={15} className="animate-spin shrink-0" />
                  <span className="truncate">SUBMITTING...</span>
                </>
              ) : (
                <>
                  {isVideoUploading && <Loader2 size={14} className="animate-spin shrink-0" />}
                  <span className="tabular-nums truncate">
                    {isVideoUploading
                      ? `SUBMIT CHALLENGE (${uploadProgress ?? 1}%)`
                      : "SUBMIT CHALLENGE"}
                  </span>
                  <ArrowRight size={15} className="shrink-0" />
                </>
              )}
            </button>
          )}
          {minimizeSquareBtn}
        </div>
      </div>
    );
  };

  const showHeaderModeSwitch = !confirmation && !receiptsStandaloneView;

  const modeSegmentOptions = useMemo(
    () => [
      {
        value: "send" as SubmitMode,
        label:
          sendController.isBusy && mode !== "send"
            ? `SUBMIT SEND · ${Math.max(1, Math.round(sendController.state.progress))}%`
            : "SUBMIT SEND",
        ariaLabel: "Submit a Send",
      },
      {
        value: "challenge" as SubmitMode,
        label:
          challengeController.isBusy && mode !== "challenge"
            ? `SET CHALLENGE · ${Math.max(1, Math.round(challengeController.state.progress))}%`
            : "SET CHALLENGE",
        ariaLabel: "Set a Challenge",
      },
    ],
    [
      sendController.isBusy,
      sendController.state.progress,
      challengeController.isBusy,
      challengeController.state.progress,
      mode,
    ],
  );

  const headerModeSwitchNode = showHeaderModeSwitch ? (
    <InspectorSegmentedControl<SubmitMode>
      options={modeSegmentOptions}
      value={mode}
      onChange={(nextMode) => {
        if (isSubmitting || nextMode === mode) return;
        setMode(nextMode);
        setSubmitError(null);
        setChallengeStepHint(null);
        setShowSkoolFallback(false);
        setAutoSubmitQueued(false);
        setShowUploadCloseGuard(false);
        setShowUnsavedCloseGuard(false);
      }}
      theme={theme}
      ariaLabel="Submission mode"
      tone="accent"
      fullWidth
      roleVariant="tablist"
    />
  ) : undefined;

  const headerReceiptsButton =
    !confirmation && !receiptsStandaloneView && receiptSummary.total > 0 ? (
      <button
        type="button"
        onClick={() => setReceiptsStandaloneView(true)}
        aria-label={`Your submissions (${receiptSummary.total})`}
        title="View your recent submissions"
        className={cn(
          "min-h-[38px] px-2.5 rounded-xl border font-mono text-xs font-black tabular-nums inline-flex items-center gap-1.5 cursor-pointer transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
          receiptSummary.rejected > 0
            ? isDark
              ? "bg-rose-500/15 border-rose-500/40 text-rose-300 hover:bg-rose-500/25"
              : "bg-rose-50 border-rose-500/40 text-rose-700 hover:bg-rose-100"
            : receiptSummary.pending > 0
              ? isDark
                ? "bg-amber-500/15 border-amber-500/35 text-amber-300 hover:bg-amber-500/25"
                : "bg-amber-50 border-amber-500/35 text-amber-800 hover:bg-amber-100"
              : isDark
                ? "bg-white/[0.06] border-white/[0.12] text-zinc-200 hover:bg-white/[0.12]"
                : "bg-black/[0.04] border-black/[0.12] text-zinc-800 hover:bg-black/[0.08]",
        )}
      >
        <Clock size={13} className="shrink-0" />
        <span>{receiptSummary.total}</span>
      </button>
    ) : undefined;

  const pillController =
    activeUploadController.isBusy || activeUploadController.state.phase === "error"
      ? activeUploadController
      : sendController.isBusy || sendController.state.phase === "error"
        ? sendController
        : challengeController;

  const minimizedStatus: MinimizedPillStatus = confirmation
    ? "submitted"
    : isSubmitting
      ? "submitting"
      : pillController.state.phase === "error" || Boolean(submitError)
        ? "error"
        : pillController.state.phase === "finalizing"
          ? "finalizing"
          : "uploading";

  const minimizedLabel = confirmation
    ? confirmation.challengeName
    : pillController === challengeController
      ? provisionalChallengeName || city.trim().toUpperCase() || "NEW CHALLENGE"
      : selectedChallenge?.name || challengeQuery.trim().toUpperCase() || undefined;

  return (
    <>
      <MinimizedUploadPill
        visible={isOpen && isMinimized}
        status={minimizedStatus}
        progress={pillController.state.progress}
        autoSubmitQueued={autoSubmitQueued}
        challengeLabel={minimizedLabel}
        theme={theme}
        onRestore={() => setIsMinimized(false)}
      />

      <ASRModalShell
        isOpen={isOpen}
        isMinimized={isMinimized}
        onClose={() => setIsOpen(false)}
        preventDismiss={isSubmitting || anySlotBusy || hasUnsavedProgress}
        onBlockedDismiss={handleBlockedDismiss}
        scrollResetKey={
          confirmation
            ? "confirm"
            : receiptsStandaloneView
              ? "receipts"
              : `${mode}-${challengeStep}`
        }
        mobileSheet
        title={modalTitle}
        subtitle={modalSubtitle}
        hideSubtitleOnMobile={!confirmation && !receiptsStandaloneView}
        headerLeft={headerModeSwitchNode}
        headerRight={headerReceiptsButton}
        hideCloseButton={showHeaderModeSwitch}
        footer={renderStickyFooter()}
        theme={theme}
        maxWidthClass="max-w-md"
        heightClass="h-[min(88dvh,720px)] sm:h-[min(84dvh,700px)]"
      >
        <div className="relative p-3 sm:p-4 space-y-2.5">
          {/* Zero-Layout-Shift Floating Close Confirmation / Active Submit Notice */}
          <SubmitCloseGuards
            showUploadCloseGuard={showUploadCloseGuard}
            showUnsavedCloseGuard={showUnsavedCloseGuard}
            dismissNotice={dismissNotice}
            hasUnsubmittedVideo={hasUnsubmittedVideo}
            isDark={isDark}
            onStayUpload={() => setShowUploadCloseGuard(false)}
            onMinimizeUpload={handleMinimizeModal}
            onCancelUploadAndClose={() => {
              resetAllSlots();
              setAutoSubmitQueued(false);
              setShowUploadCloseGuard(false);
              setIsMinimized(false);
              setIsOpen(false);
            }}
            onStayUnsaved={() => setShowUnsavedCloseGuard(false)}
            onCloseSaved={() => {
              setShowUnsavedCloseGuard(false);
              setIsOpen(false);
            }}
          />

          {/* Outdoor Flaky-Network Recovery Banner */}
          {!confirmation && !receiptsStandaloneView && (!isOnline || networkDroppedMode === mode) && (
            <div
              role="status"
              aria-live="polite"
              className={cn(
                "rounded-xl border px-3 py-2 flex items-center justify-between gap-2 text-xs",
                !isOnline
                  ? isDark
                    ? "border-amber-500/35 bg-amber-500/10 text-amber-300"
                    : "border-amber-500/40 bg-amber-50 text-amber-900"
                  : isDark
                    ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                    : "border-emerald-500/40 bg-emerald-50 text-emerald-900",
              )}
            >
              <div className="flex items-center gap-2 min-w-0">
                {!isOnline ? (
                  <WifiOff size={14} className="shrink-0" />
                ) : (
                  <Wifi size={14} className="shrink-0" />
                )}
                <span className="font-medium leading-snug">
                  {!isOnline
                    ? "Offline — draft & clip stay saved on this device until signal returns."
                    : "Back online — your saved submission is ready to retry."}
                </span>
              </div>
              {isOnline && networkDroppedMode === mode && !isSubmitting && (
                <button
                  type="button"
                  onClick={() => {
                    setNetworkDroppedMode(null);
                    if (mode === "send") {
                      void executeSubmitSend();
                    } else {
                      void executeSubmitChallenge();
                    }
                  }}
                  className="shrink-0 min-h-[34px] px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-mono text-[11px] font-black uppercase tracking-wider cursor-pointer"
                >
                  RETRY NOW
                </button>
              )}
            </div>
          )}

          {/* Upfront offline/paused intake banner */}
          {!confirmation && !receiptsStandaloneView && capabilities.webhookConfigured === false && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-amber-500">
                Direct submit offline — fill details &amp; copy to Skool.
              </span>
              <a
                href={appendStoredUtms(CONFIG.LINKS.SKOOL_AUDIT)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => void handleCopySkoolPost("open")}
                className="shrink-0 min-h-[36px] px-2.5 rounded-lg bg-blue-600 text-white font-mono text-[11px] font-black uppercase tracking-wider inline-flex items-center gap-1"
              >
                <Copy size={11} />
                <span>{copiedAction === "open" ? "COPIED" : "SKOOL"}</span>
                <ArrowUpRight size={11} />
              </a>
            </div>
          )}

          {!confirmation && !receiptsStandaloneView && draftRestored && (
            <div
              className={cn(
                "min-h-[34px] rounded-xl border px-3 py-1 flex items-center justify-between gap-2 text-xs",
                surfaceCls,
              )}
            >
              <span className={bodyTextCls}>Draft restored</span>
              <button
                type="button"
                onClick={() => {
                  clearSubmitDraft();
                  applyFreshDefaults();
                }}
                className="min-h-[30px] px-2 -mr-1.5 rounded-lg font-mono text-[11px] font-black uppercase text-blue-500 hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw size={11} />
                <span>RESET</span>
              </button>
            </div>
          )}

          {confirmation ? (
            <InlineChunkErrorBoundary
              isDark={isDark}
              resetKey="confirmation"
              backLabel="Done"
              onBack={() => setIsOpen(false)}
            >
              <Suspense
                fallback={
                  <div className="py-12 flex items-center justify-center">
                    <Loader2 size={20} className="animate-spin text-blue-500" />
                  </div>
                }
              >
                <SubmitConfirmation
                  confirmation={confirmation}
                  localVideoFile={
                    confirmation.kind === "send"
                      ? sendController.state.file
                      : challengeController.state.file
                  }
                  onOpenVideo={openVideo}
                  onViewChallenge={
                    confirmation.canOpenChallenge
                      ? () => handleViewApprovedChallenge(confirmation.challengeName)
                      : undefined
                  }
                  onSubmitAnother={handleSubmitAnother}
                  onDone={() => setIsOpen(false)}
                  isDark={isDark}
                  bodyTextCls={bodyTextCls}
                  surfaceCls={surfaceCls}
                />
              </Suspense>
            </InlineChunkErrorBoundary>
          ) : receiptsStandaloneView ? (
            <InlineChunkErrorBoundary
              isDark={isDark}
              resetKey="receipts"
              backLabel="Back to Form"
              onBack={() => setReceiptsStandaloneView(false)}
            >
              <Suspense
                fallback={
                  <div className="py-12 flex items-center justify-center">
                    <Loader2 size={20} className="animate-spin text-blue-500" />
                  </div>
                }
              >
                <SubmitReceiptsSection
                  receipts={receipts}
                  showReceipts={true}
                  standalone={true}
                  onToggleShow={() => {}}
                  onBackToForm={() => setReceiptsStandaloneView(false)}
                  onRemoveReceipt={(sendId) => setReceipts(removeLocalReceipt(sendId))}
                  onResubmitReceipt={handleResubmitReceipt}
                  onViewApprovedChallenge={handleViewApprovedChallenge}
                  submissionStatuses={submissionStatuses}
                  skillRunsHistory={skillRunsHistory}
                  lbAT={lbAT}
                  isDark={isDark}
                  surfaceCls={surfaceCls}
                />
              </Suspense>
            </InlineChunkErrorBoundary>
          ) : mode === "send" ? (
            <SubmitSendForm
              honeypot={honeypot}
              onHoneypotChange={setHoneypot}
              selectedChallenge={selectedChallenge}
              onSelectChallenge={(next) => {
                if (next?.name !== selectedChallenge?.name) {
                  setFeltLvl(null);
                }
                setSendChallengeAutoFromClip(false);
                if (next) {
                  setUnmatchedSendClipCoords(null);
                }
                setSelectedChallenge(next);
              }}
              feltLvl={feltLvl}
              onFeltLvlChange={setFeltLvl}
              challengeQuery={challengeQuery}
              onChallengeQueryChange={setChallengeQuery}
              onAutoMatchChallengeQuery={handleAutoMatchChallengeQuery}
              matchedChallenges={matchedChallenges}
              nearestChallenges={nearestChallenges}
              lastViewedChallenge={lastViewedChallenge}
              userLocation={userLocation}
              isLocatingNearby={isLocatingNearby}
              nearbyError={nearbyError}
              onLocateNearby={handleLocateNearbyChallenges}
              onBridgeToNewChallenge={(qClean) => {
                if (!city && /^[\p{L}\s.'-]{2,35}$/u.test(qClean)) {
                  setCity(qClean);
                }
                setMode("challenge");
                setChallengeStep(1);
                setSubmitError(null);
              }}
              unmatchedClipCoords={unmatchedSendClipCoords}
              onPromoteClipToNewChallenge={handlePromoteClipToNewChallenge}
              challengeAutoFromClip={sendChallengeAutoFromClip}
              dateAutoFromClip={sendDateAutoFromClip}
              playerName={playerName}
              onPlayerNameChange={setPlayerName}
              exactMatchedPlayer={exactMatchedPlayer}
              fuzzyPlayerSuggestion={fuzzyPlayerSuggestion}
              matchedPlayers={matchedPlayers}
              onPickMatchedPlayer={(p) => {
                setPlayerName(p.name);
                setDivision(p.gender === "F" ? "F" : "M");
                if (p.shoe && !shoes) setShoes(p.shoe);
              }}
              division={division}
              onDivisionChange={setDivision}
              alreadySentChallenge={alreadySentChallenge}
              alreadySentOnSelectedDate={alreadySentOnSelectedDate}
              isSeasonalRenewal={isSeasonalRenewal}
              isSetterOnChallenge={isSetterOnSelectedChallenge}
              projectedImpact={projectedSendImpact}
              videoUrl={videoUrl}
              onVideoUrlChange={(v) => {
                setVideoUrl(v);
                if (!v.trim()) {
                  setUnmatchedSendClipCoords(null);
                  setSendChallengeAutoFromClip(false);
                  setSendDateAutoFromClip(false);
                }
              }}
              uploadController={sendController}
              uploadedClipMeta={sendUploadedMeta}
              onUploadedClipMetaChange={setSendUploadedMeta}
              startAtText={startAtText}
              onStartAtChange={setStartAtText}
              sendVideoCheck={sendVideoCheck}
              onOpenVideo={openVideo}
              capabilities={capabilities}
              capabilitiesLoading={capabilitiesLoading}
              isQueuedAutoSubmit={autoSubmitQueued}
              onMinimize={handleMinimizeModal}
              sendDate={sendDate}
              onSendDateChange={(v) => {
                setSendDateAutoFromClip(false);
                setSendDate(v);
              }}
              filmer={filmer}
              onFilmerChange={setFilmer}
              shoes={shoes}
              onShoesChange={setShoes}
              camera={camera}
              onCameraChange={setCamera}
              allPeople={allPeople}
              submitError={submitError}
              showSkoolFallback={showSkoolFallback}
              copiedSkool={copiedAction !== null}
              onCopySkoolPost={() => void handleCopySkoolPost("copy")}
              onVideoMetaDetected={handleSendVideoMetaDetected}
              onSubmit={handleSubmitSend}
              isDark={isDark}
              inputCls={inputCls}
              labelCls={labelCls}
              bodyTextCls={bodyTextCls}
              surfaceCls={surfaceCls}
            />
          ) : (
            <InlineChunkErrorBoundary
              isDark={isDark}
              resetKey="challenge"
              backLabel="Send Form"
              onBack={() => setMode("send")}
            >
              <Suspense
                fallback={
                  <div className="py-12 flex items-center justify-center">
                    <Loader2 size={20} className="animate-spin text-blue-500" />
                  </div>
                }
              >
                <SubmitChallengeForm
                honeypot={honeypot}
                onHoneypotChange={setHoneypot}
                challengeStep={challengeStep}
                onStepChange={(nextStep) => {
                  pendingStep2AdvanceRef.current = false;
                  setChallengeStep(nextStep);
                }}
                stepHint={challengeStepHint}
                onStepHintChange={setChallengeStepHint}
                coordsInput={coordsInput}
                onCoordsChange={(v) => {
                  setCoordsFromVideoMeta(false);
                  setCoordsInput(v);
                }}
                onApplyCoordsAndGeocode={applyCoordsAndGeocode}
                onSelectGeocodedPlace={handleSelectGeocodedPlace}
                city={city}
                stateProv={stateProv}
                country={country}
                onCityChange={setCity}
                onStateChange={setStateProv}
                onCountryChange={setCountry}
                userLocation={userLocation}
                sessionAnchorCoords={sessionAnchorCoords}
                onUseCurrentGps={handleUseCurrentGps}
                isLocatingGps={isLocatingGps}
                isReverseGeocoding={isReverseGeocoding}
                geoAutoFillVersion={geoAutoFillVersion}
                geoMessage={geoMessage}
                onGeoMessage={setGeoMessage}
                nearbyChallenges={nearbyPinMarkers}
                coordsFromVideoMeta={coordsFromVideoMeta}
                closeInteractiveMapSignal={closeInteractiveMapSignal}
                onInteractiveMapOpenChange={setIsStep2MapOpen}
                provisionalChallengeName={provisionalChallengeName}
                challengeType={challengeType}
                onChallengeTypeChange={setChallengeType}
                challengeTypeOptions={challengeTypeOptions}
                textures={textures}
                onTexturesChange={setTextures}
                description={description}
                onDescriptionChange={setDescription}
                proposedLvl={proposedLvl}
                onProposedLvlChange={setProposedLvl}
                leadSetters={leadSetters}
                onLeadSettersChange={setLeadSetters}
                assistantSetters={assistantSetters}
                onAssistantSettersChange={setAssistantSetters}
                firstSender={firstSender}
                onFirstSenderChange={setFirstSender}
                firstSenderDivision={firstSenderDivision}
                onFirstSenderDivisionChange={setFirstSenderDivision}
                challengeVideoUrl={challengeVideoUrl}
                onChallengeVideoUrlChange={(v) => {
                  setChallengeVideoUrl(v);
                  if (!v.trim()) {
                    setChallengeDateAutoFromClip(false);
                  }
                }}
                uploadController={challengeController}
                uploadedClipMeta={challengeUploadedMeta}
                onUploadedClipMetaChange={setChallengeUploadedMeta}
                challengeStartAtText={challengeStartAtText}
                onChallengeStartAtChange={setChallengeStartAtText}
                challengeVideoCheck={challengeVideoCheck}
                dateAutoFromClip={challengeDateAutoFromClip}
                onOpenVideo={openVideo}
                capabilities={capabilities}
                capabilitiesLoading={capabilitiesLoading}
                isVideoUploading={isVideoUploading}
                uploadProgress={uploadProgress}
                uploadError={challengeUploadError}
                isQueuedAutoSubmit={autoSubmitQueued}
                onMinimize={handleMinimizeModal}
                dateSet={dateSet}
                onDateSetChange={(v) => {
                  setChallengeDateAutoFromClip(false);
                  setDateSet(v);
                }}
                challengeFilmer={challengeFilmer}
                onChallengeFilmerChange={setChallengeFilmer}
                allPeople={allPeople}
                submitError={submitError}
                showSkoolFallback={showSkoolFallback}
                copiedSkool={copiedAction !== null}
                onCopySkoolPost={() => void handleCopySkoolPost("copy")}
                onVideoMetaDetected={handleChallengeVideoMetaDetected}
                onSubmit={handleSubmitChallenge}
                isDark={isDark}
                inputCls={inputCls}
                labelCls={labelCls}
                bodyTextCls={bodyTextCls}
                surfaceCls={surfaceCls}
              />
              </Suspense>
            </InlineChunkErrorBoundary>
          )}
        </div>
      </ASRModalShell>
    </>
  );
}
