import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  Loader2,
  MapPin,
  Plus,
  RotateCcw,
  Send,
} from "lucide-react";
import { useAppStore } from "../../store/useAppStore";
import { useDataStore } from "../../store/useDataStore";
import { ThemeContext } from "../../theme-context";
import { ASRModalShell } from "./ASRModalShell";
import { hasActiveModalHistorySlot } from "../../hooks/useModalBehavior";
import { fetchPlayerDetail } from "../../hooks/useASRData";
import {
  computeProjectedSendImpact,
  type ProjectedSendImpact,
} from "../../lib/asr-client-stats";
import {
  appendStoredUtms,
  cn,
  CONFIG,
  copyTextWithFallback,
  createSlug,
  fixCountryEntity,
  formatLocation,
  getSkillRating,
  normalizeForSearch,
  normalizeName,
  parseMediaTimestampSeconds,
  sanitizeFeltLvl,
} from "../../lib/asr-utils";
import {
  buildPostSubmitSkoolTemplate,
  clearSubmitDraft,
  createSubmissionId,
  createTimeoutSignal,
  findClosestPlayerMatch,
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
  prefetchSubmitCapabilities,
  removeLocalReceipt,
  sanitizeSheetCell,
  saveLastSubmitter,
  saveLocalReceipt,
  saveSubmitDraft,
  suggestNextCityChallengeName,
  validateAndNormalizeVideoUrl,
  type LocalSubmissionReceipt,
  type UploadedClipMeta,
} from "../../lib/submission-utils";
import type { PlayerProfile, SetterProfile, SkillData } from "../../types";
import { SubmitConfirmation } from "./submit/SubmitConfirmation";
import { SubmitReceiptsSection } from "./submit/SubmitReceiptsSection";
import { SubmitSendForm } from "./submit/SubmitSendForm";
import { SubmitChallengeForm } from "./submit/SubmitChallengeForm";
import {
  computeDistanceKm,
  DEFAULT_CHALLENGE_TYPES,
  rankTextMatch,
  reverseGeocodeMapbox,
  type ChallengeStep,
  type ConfirmationPayload,
  type NearbyPinMarker,
  type PersonSuggestion,
  type PlaceSearchResult,
  type SubmitMode,
  type UploadCapabilities,
  type VideoMetaDetected,
} from "./submit/types";

export function ASRSubmitModal() {
  const navigate = useNavigate();
  const isOpen = useAppStore((s) => s.isSubmitModalOpen);
  const setIsOpen = useAppStore((s) => s.setIsSubmitModalOpen);
  const context = useAppStore((s) => s.submitModalContext);
  const pinnedPlayerKey = useAppStore((s) => s.pinnedPlayerKey);
  const userLocation = useAppStore((s) => s.userLocation);
  const setUserLocation = useAppStore((s) => s.setUserLocation);
  const setUserLocationAccuracy = useAppStore((s) => s.setUserLocationAccuracy);
  const openVideo = useAppStore((s) => s.openVideo);

  const atMet = useDataStore((s) => s.atMet);
  const setterMet = useDataStore((s) => s.setterMet);
  const lbAT = useDataStore((s) => s.lbAT);
  const playerLB_AT = useDataStore((s) => s.playerLB_AT);
  const atPerfs = useDataStore((s) => s.atPerfs);
  const snapshotKind = useDataStore((s) => s.snapshotKind);
  const hydratedPlayers = useDataStore((s) => s.hydratedPlayers);
  const masterSkillList = useDataStore((s) => s.masterSkillList);
  const cMet = useDataStore((s) => s.cMet);
  const skillRunsHistory = useDataStore((s) => s.skillRunsHistory);
  const submissionStatuses = useDataStore((s) => s.submissionStatuses);
  const theme = useContext(ThemeContext);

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

  // Top-level state
  const [mode, setMode] = useState<SubmitMode>("send");
  const [confirmation, setConfirmation] = useState<ConfirmationPayload | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [challengeStepHint, setChallengeStepHint] = useState<string | null>(null);
  const [showSkoolFallback, setShowSkoolFallback] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isVideoUploading, setIsVideoUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [challengeUploadError, setChallengeUploadError] = useState<string | null>(null);
  const [autoSubmitQueued, setAutoSubmitQueued] = useState(false);
  const [dismissNotice, setDismissNotice] = useState<string | null>(null);
  const [showUnsavedCloseGuard, setShowUnsavedCloseGuard] = useState(false);
  const [copiedAction, setCopiedAction] = useState<"open" | "copy" | null>(null);
  const [showReceipts, setShowReceipts] = useState(false);
  const [receiptsStandaloneView, setReceiptsStandaloneView] = useState(false);
  const [receipts, setReceipts] = useState<LocalSubmissionReceipt[]>(() => loadLocalReceipts());
  const [honeypot, setHoneypot] = useState("");
  const [draftRestored, setDraftRestored] = useState(false);
  const [isLocatingNearby, setIsLocatingNearby] = useState(false);
  const [nearbyError, setNearbyError] = useState<string | null>(null);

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
  const [playerName, setPlayerName] = useState("");
  const [division, setDivision] = useState<"M" | "F" | "">("");
  const [playerCountry, setPlayerCountry] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [sendUploadedMeta, setSendUploadedMeta] = useState<UploadedClipMeta | null>(null);
  const [startAtText, setStartAtText] = useState("");
  const [sendDate, setSendDate] = useState(() => formatLocalIsoDate());
  const [sendVideoMetaHint, setSendVideoMetaHint] = useState<string | null>(null);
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
  const reverseGeoSeqRef = useRef(0);
  const [city, setCity] = useState("");
  const [stateProv, setStateProv] = useState("");
  const [country, setCountry] = useState("");
  const [challengeType, setChallengeType] = useState("Street");
  const [description, setDescription] = useState("");
  const [proposedLvl, setProposedLvl] = useState<number | null>(null);
  const [leadSetters, setLeadSetters] = useState("");
  const [assistantSetters, setAssistantSetters] = useState("");
  const [firstSender, setFirstSender] = useState("");
  const [firstSenderDivision, setFirstSenderDivision] = useState<"M" | "F" | "">("");
  const [challengeVideoUrl, setChallengeVideoUrl] = useState("");
  const [challengeUploadedMeta, setChallengeUploadedMeta] = useState<UploadedClipMeta | null>(null);
  const [challengeStartAtText, setChallengeStartAtText] = useState("");
  const [challengeVideoMetaHint, setChallengeVideoMetaHint] = useState<string | null>(null);
  const [dateSet, setDateSet] = useState(() => formatLocalIsoDate());
  const [challengeFilmer, setChallengeFilmer] = useState("");

  const copyTimerRef = useRef<number | null>(null);
  const dismissNoticeTimerRef = useRef<number | null>(null);
  const pendingSendIdRef = useRef<string | null>(null);
  const hydratedOpenRef = useRef(false);
  const openSessionKeyRef = useRef<string | null>(null);

  // Unified Player + Setter directory (computed lazily only while modal is open)
  const allPlayers = useMemo<PlayerProfile[]>(() => {
    if (!isOpen) return [];
    const list = Object.values(atMet || {}).filter(
      (p): p is PlayerProfile => Boolean(p && p.name && p.name.trim().length > 1),
    );
    return list.sort((a, b) => (b.sends || 0) - (a.sends || 0));
  }, [isOpen, atMet]);

  const allPeople = useMemo<PersonSuggestion[]>(() => {
    if (!isOpen) return [];
    const byKey = new Map<string, PersonSuggestion>();
    for (const p of allPlayers) {
      const key = p.pKey || normalizeName(p.name);
      if (!key) continue;
      byKey.set(key, {
        key,
        name: p.name,
        gender: p.gender === "F" ? "F" : "M",
        region: p.region,
        countryName: p.countryName,
        shoe: p.shoe,
        subtitle: `${p.gender === "F" ? "WOMEN" : "MEN"} · ${p.sends || 0} SENDS`,
        weight: (p.sends || 0) + 1,
        searchKey: p.searchKey || normalizeForSearch(`${p.name} ${p.countryName || ""}`),
      });
    }
    for (const s of Object.values(setterMet || {}) as SetterProfile[]) {
      if (!s?.name || s.name.trim().length < 2) continue;
      const key = normalizeName(s.name);
      if (!key || byKey.has(key)) continue;
      byKey.set(key, {
        key,
        name: s.name,
        region: s.flag,
        countryName: s.country,
        subtitle: `SETTER · ${s.sets || 0} SETS`,
        weight: (s.sets || 0) + (s.impact || 0) * 0.1,
        searchKey: normalizeForSearch(`${s.name} ${s.country || ""}`),
      });
    }
    return Array.from(byKey.values()).sort((a, b) => b.weight - a.weight);
  }, [isOpen, allPlayers, setterMet]);

  const pinnedPlayer = useMemo<PlayerProfile | null>(() => {
    if (!pinnedPlayerKey) return null;
    return atMet?.[pinnedPlayerKey] || null;
  }, [pinnedPlayerKey, atMet]);

  const challengeTypeOptions = useMemo<string[]>(() => {
    const blocked = new Set(["plaza", "urban", "nature"]);
    const seen = new Set<string>();
    const result: string[] = [];
    const addUnique = (raw: string) => {
      const clean = raw.trim();
      const lower = clean.toLowerCase();
      if (!clean || clean.length > 24 || blocked.has(lower) || seen.has(lower)) return;
      seen.add(lower);
      result.push(clean);
    };
    for (const def of DEFAULT_CHALLENGE_TYPES) addUnique(def);
    for (const s of masterSkillList || []) {
      if (s?.type) addUnique(String(s.type));
    }
    return result.slice(0, 8);
  }, [masterSkillList]);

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

  // Auto-clear blocked-dismiss notice once upload finishes
  useEffect(() => {
    if (!isVideoUploading && !isSubmitting) {
      setDismissNotice(null);
    }
  }, [isVideoUploading, isSubmitting]);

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
      } else {
        setGeoMessage("Pin locked. Enter city & country below.");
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
        shoe: matched?.shoe || "",
        hasSavedSubmitter: true,
      };
    }
    if (pinnedPlayer?.name) {
      return {
        name: pinnedPlayer.name,
        div: pinnedPlayer.gender === "F" ? ("F" as const) : ("M" as const),
        country: pinnedPlayer.countryName || "",
        shoe: pinnedPlayer.shoe || "",
        hasSavedSubmitter: false,
      };
    }
    return {
      name: "",
      div: "" as const,
      country: "",
      shoe: "",
      hasSavedSubmitter: false,
    };
  }, [atMet, pinnedPlayer]);
  const resolveDefaultIdentityRef = useRef(resolveDefaultIdentity);
  resolveDefaultIdentityRef.current = resolveDefaultIdentity;

  const applyFreshDefaults = useCallback(() => {
    const id = resolveDefaultIdentity();

    setPlayerName(id.name);
    setDivision(id.div);
    setPlayerCountry(id.country);
    setLeadSetters(id.name);
    setFirstSender(id.name);
    setFirstSenderDivision(id.div);
    setSelectedChallenge(null);
    setChallengeQuery("");
    setCoordsInput("");
    setCoordsFromVideoMeta(false);
    setGeoMessage(null);
    setCity("");
    setStateProv("");
    setCountry(id.country);
    setChallengeType("Street");
    setVideoUrl("");
    setSendUploadedMeta(null);
    setStartAtText("");
    setSendDate(formatLocalIsoDate());
    setSendVideoMetaHint(null);
    setDateSet(formatLocalIsoDate());
    setChallengeVideoUrl("");
    setChallengeUploadedMeta(null);
    setChallengeStartAtText("");
    setChallengeVideoMetaHint(null);
    setDescription("");
    setProposedLvl(null);
    setAssistantSetters("");
    setFilmer("");
    setChallengeFilmer("");
    setShoes(id.shoe);
    setCamera("");
    setFeltLvl(null);
    setChallengeStep(1);
    setChallengeStepHint(null);
    setChallengeUploadError(null);
    setAutoSubmitQueued(false);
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
      setCopiedAction(null);
      setDismissNotice(null);
      setShowUnsavedCloseGuard(false);
      setIsVideoUploading(false);
      setUploadProgress(null);
      setAutoSubmitQueued(false);
      setChallengeUploadError(null);
      hydratedOpenRef.current = false;
      openSessionKeyRef.current = null;
      return;
    }

    if (hydratedOpenRef.current && openSessionKeyRef.current === openContextKey) {
      return;
    }
    openSessionKeyRef.current = openContextKey;

    setReceipts(loadLocalReceipts());
    setConfirmation(null);
    setSubmitError(null);
    setChallengeStepHint(null);
    setChallengeUploadError(null);
    setShowSkoolFallback(false);
    setShowUnsavedCloseGuard(false);
    setAutoSubmitQueued(false);
    setShowReceipts(Boolean(context?.showReceipts));
    setReceiptsStandaloneView(Boolean(context?.showReceipts));
    setHoneypot("");
    setNearbyError(null);
    setSendVideoMetaHint(null);
    setChallengeVideoMetaHint(null);
    pendingSendIdRef.current = null;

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
      setPlayerCountry(savedDraft.playerCountry ?? id.country);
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
      setStartAtText(savedDraft.startAtText || "");
      setSendDate(resolvedSendDate);
      setFilmer(savedDraft.filmer || "");
      setShoes(savedDraft.shoes ?? id.shoe);
      setCamera(savedDraft.camera || "");
      setFeltLvl(sanitizeFeltLvl(savedDraft.feltLvl));
      setCoordsInput(savedDraft.coordsInput || "");
      setCoordsFromVideoMeta(false);
      setGeoMessage(null);
      setCity(savedDraft.city || "");
      setStateProv(savedDraft.stateProv || "");
      setCountry(savedDraft.country ?? id.country);
      setChallengeType(savedDraft.challengeType || "Street");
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
    setPlayerCountry(id.country);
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
    setFilmer("");
    setChallengeFilmer("");
    setShoes(id.shoe);
    setCamera("");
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
      playerCountry,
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
    playerCountry,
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

  // Computed suggestions
  const nearestChallenges = useMemo<Array<{ skill: SkillData; distKm: number }>>(() => {
    if (!userLocation) return [];
    const list: Array<{ skill: SkillData; distKm: number }> = [];
    for (const c of masterSkillList || []) {
      if (!c || c.isDivider || !c.parsedCoords) continue;
      const distKm = computeDistanceKm(userLocation, c.parsedCoords);
      if (Number.isFinite(distKm) && distKm <= 120) {
        list.push({ skill: c, distKm });
      }
    }
    return list.sort((a, b) => a.distKm - b.distKm).slice(0, 3);
  }, [userLocation, masterSkillList]);

  const matchedChallenges = useMemo<SkillData[]>(() => {
    const q = normalizeForSearch(challengeQuery.trim());
    if (!q) return [];
    const terms = q.split(/[\s,]+/).filter(Boolean);
    return (masterSkillList || [])
      .filter((c) => {
        if (!c || c.isDivider) return false;
        const key =
          c.searchKey ||
          normalizeForSearch(`${c.name} ${c.city} ${c.stateProv} ${c.country}`);
        return terms.every((t) => key.includes(t));
      })
      .sort((a, b) => {
        const rel = rankTextMatch(a.name || "", q) - rankTextMatch(b.name || "", q);
        if (rel !== 0) return rel;
        return (b.totalAllTimeRuns || 0) - (a.totalAllTimeRuns || 0);
      })
      .slice(0, 6);
  }, [challengeQuery, masterSkillList]);

  // Exact match helper for typed challenge names (on blur or submit)
  const findExactChallengeByQuery = useCallback(
    (rawQuery: string): SkillData | null => {
      const qNorm = normalizeName(rawQuery.trim());
      if (!qNorm) return null;
      for (const c of masterSkillList || []) {
        if (!c || c.isDivider || !c.name) continue;
        if (normalizeName(c.name) === qNorm) return c;
      }
      return null;
    },
    [masterSkillList],
  );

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

  const exactMatchedPlayer = useMemo<PlayerProfile | null>(() => {
    const norm = normalizeName(playerName.trim());
    if (!norm) return null;
    return atMet?.[norm] || null;
  }, [playerName, atMet]);

  const fuzzyPlayerSuggestion = useMemo<PlayerProfile | null>(() => {
    if (exactMatchedPlayer || playerName.trim().length < 4) return null;
    return findClosestPlayerMatch(playerName, allPlayers);
  }, [exactMatchedPlayer, playerName, allPlayers]);

  const matchedPlayers = useMemo<PlayerProfile[]>(() => {
    const q = normalizeForSearch(playerName.trim());
    if (!q || exactMatchedPlayer) return [];
    return allPlayers
      .filter((p) => {
        const key = p.searchKey || normalizeForSearch(`${p.name} ${p.countryName || ""}`);
        return key.includes(q);
      })
      .sort((a, b) => {
        const rel = rankTextMatch(a.name, q) - rankTextMatch(b.name, q);
        if (rel !== 0) return rel;
        return (b.sends || 0) - (a.sends || 0);
      })
      .slice(0, 5);
  }, [playerName, allPlayers, exactMatchedPlayer]);

  const canCollapseIdentity = useMemo(() => {
    const resolvedDiv = exactMatchedPlayer?.gender || division;
    if (!playerName.trim() || (resolvedDiv !== "M" && resolvedDiv !== "F")) return false;
    const saved = loadLastSubmitter();
    return Boolean(
      exactMatchedPlayer ||
        (saved?.playerName && normalizeName(saved.playerName) === normalizeName(playerName)),
    );
  }, [exactMatchedPlayer, division, playerName]);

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

  const parsedCoords = useMemo(() => parseAndFormatCoordinates(coordsInput), [coordsInput]);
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
        (proposedLvl !== null && proposedLvl >= 1),
    );
  }, [isOpen, confirmation, receiptsStandaloneView, mode, coordsInput, description, proposedLvl]);

  const hasUnsavedProgress = hasUnsubmittedVideo || hasUnsavedChallengeDraft;

  // Auto-clear unsaved close guard if user removes/clears the video & draft fields
  useEffect(() => {
    if (!hasUnsavedProgress && showUnsavedCloseGuard) {
      setShowUnsavedCloseGuard(false);
    }
  }, [hasUnsavedProgress, showUnsavedCloseGuard]);

  // Warn browser refresh / swipe-back / tab close while uploading, submitting, or holding unsaved progress
  useEffect(() => {
    if (!isOpen || (!isVideoUploading && !isSubmitting && !hasUnsavedProgress)) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [isOpen, isVideoUploading, isSubmitting, hasUnsavedProgress]);

  // Nearby existing ASR pins for SpotPinPicker duplicate prevention
  const nearbyPinMarkers = useMemo<NearbyPinMarker[]>(() => {
    const anchor: [number, number] | null = parsedCoords
      ? [parsedCoords.lat, parsedCoords.lng]
      : userLocation;
    if (!anchor) return [];
    const results: Array<{ marker: NearbyPinMarker; distKm: number }> = [];
    for (const c of masterSkillList || []) {
      if (!c || c.isDivider || !c.parsedCoords || !c.name) continue;
      const distKm = computeDistanceKm(anchor, c.parsedCoords);
      if (Number.isFinite(distKm) && distKm <= 25) {
        results.push({
          distKm,
          marker: {
            name: c.name,
            lat: c.parsedCoords[0],
            lng: c.parsedCoords[1],
            lvl: c.points,
          },
        });
      }
    }
    return results
      .sort((a, b) => a.distKm - b.distKm)
      .slice(0, 20)
      .map((item) => item.marker);
  }, [parsedCoords, userLocation, masterSkillList]);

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
      alreadySentChallenge ||
      !playerName.trim()
    ) {
      return null;
    }
    const pKey = exactMatchedPlayer
      ? exactMatchedPlayer.pKey || normalizeName(exactMatchedPlayer.name)
      : "";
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
      alreadySent: alreadySentChallenge,
      playerStats: lbEntry,
      existingChallengeScores: existingScores,
    });
  }, [
    isOpen,
    mode,
    selectedChallenge?.lvl,
    alreadySentChallenge,
    playerName,
    exactMatchedPlayer,
    playerLB_AT,
    atPerfs,
    cMet,
  ]);

  // Handle video file metadata (auto-fill date & suggest/match spot from camera GPS)
  const handleSendVideoMetaDetected = useCallback(
    (meta: VideoMetaDetected) => {
      const notes: string[] = [];
      const today = formatLocalIsoDate();
      if (meta.recordedDate && sendDate === today && meta.recordedDate !== today) {
        setSendDate(meta.recordedDate);
        notes.push(`Date set to ${meta.recordedDate}`);
      }
      if (meta.coords) {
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
            setChallengeQuery("");
            notes.push(`Matched ${best.skill.name} from video GPS`);
          }
        }
      }
      if (notes.length > 0) {
        setSendVideoMetaHint(notes.join(" · "));
      }
    },
    [sendDate, userLocation, setUserLocation, selectedChallenge, masterSkillList],
  );

  const handleChallengeVideoMetaDetected = useCallback(
    (meta: VideoMetaDetected) => {
      const notes: string[] = [];
      const today = formatLocalIsoDate();
      if (meta.recordedDate && dateSet === today && meta.recordedDate !== today) {
        setDateSet(meta.recordedDate);
        notes.push(`Date set to ${meta.recordedDate}`);
      }
      if (meta.coords && !coordsInput.trim()) {
        if (!userLocation) {
          setUserLocation([meta.coords.lat, meta.coords.lng]);
        }
        void applyCoordsAndGeocode(meta.coords.lat, meta.coords.lng, true);
        notes.push("Spot pin estimated from video — refine on Step 2");
      }
      if (notes.length > 0) {
        setChallengeVideoMetaHint(notes.join(" · "));
      }
    },
    [dateSet, coordsInput, userLocation, setUserLocation, applyCoordsAndGeocode],
  );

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

  const handleBlockedDismiss = () => {
    if (isVideoUploading || isSubmitting) {
      setDismissNotice(
        isVideoUploading
          ? "Your video is still uploading. Tap Cancel on the upload card first if you want to close."
          : "Sending your clip now — give it one second.",
      );
      if (dismissNoticeTimerRef.current !== null) {
        window.clearTimeout(dismissNoticeTimerRef.current);
      }
      dismissNoticeTimerRef.current = window.setTimeout(() => {
        setDismissNotice(null);
        dismissNoticeTimerRef.current = null;
      }, 4500);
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
        setUserLocation([pos.coords.latitude, pos.coords.longitude]);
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
      setUserLocation([pos.coords.latitude, pos.coords.longitude]);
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
    if (!hasChallenge) return "STEP 1: PICK A CHALLENGE";
    if (playerName.trim().length < 2) return "STEP 3: ENTER YOUR NAME";
    const resolvedDiv = exactMatchedPlayer?.gender || division;
    if (resolvedDiv !== "M" && resolvedDiv !== "F") return "STEP 3: PICK MEN OR WOMEN";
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

  // Step-by-step guidance for Send mode sticky CTA (smoothly scrolls to exact missing step)
  const sendNextMissing = useMemo<{
    label: string;
    targetId: string;
    focusSelector?: string;
  } | null>(() => {
    const hasChallenge = Boolean(
      selectedChallenge?.name || (challengeQuery.trim() && findExactChallengeByQuery(challengeQuery)),
    );
    if (!hasChallenge) {
      return {
        label: "STEP 1: PICK A CHALLENGE",
        targetId: "asr-step-challenge",
        focusSelector: "#asr-step-challenge input",
      };
    }
    if (!isVideoUploading && (!sendVideoCheck || !sendVideoCheck.ok)) {
      return {
        label: "STEP 2: ADD YOUR VIDEO",
        targetId: "asr-step-video",
      };
    }
    if (playerName.trim().length < 2) {
      return {
        label: "STEP 3: ENTER YOUR NAME",
        targetId: "asr-step-player",
        focusSelector: "#asr-send-player",
      };
    }
    const resolvedDiv = exactMatchedPlayer?.gender || division;
    if (resolvedDiv !== "M" && resolvedDiv !== "F") {
      return {
        label: "STEP 3: PICK MEN OR WOMEN",
        targetId: "asr-step-player",
      };
    }
    if (!isValidSubmissionDate(sendDate)) {
      return {
        label: "SELECT A VALID SEND DATE",
        targetId: "asr-step-date",
      };
    }
    return null;
  }, [
    selectedChallenge,
    challengeQuery,
    findExactChallengeByQuery,
    isVideoUploading,
    sendVideoCheck,
    playerName,
    exactMatchedPlayer,
    division,
    sendDate,
  ]);

  const scrollToGuidedStep = (targetId: string, focusSelector?: string) => {
    const section = document.getElementById(targetId);
    if (section) {
      section.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    if (focusSelector) {
      window.setTimeout(() => {
        const el = document.querySelector<HTMLElement>(focusSelector);
        el?.focus();
      }, 220);
    }
  };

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

    const challengeName = (resolvedChallenge?.name || "").trim();
    if (!challengeName) {
      setSubmitError("Pick a Challenge from the list first.");
      return;
    }
    const cleanPlayer = playerName.trim();
    if (cleanPlayer.length < 2) {
      setSubmitError("Enter your full name.");
      return;
    }
    const resolvedDiv = exactMatchedPlayer?.gender || division;
    if (resolvedDiv !== "M" && resolvedDiv !== "F") {
      setSubmitError("Tap MEN or WOMEN to pick your division.");
      return;
    }
    if (!isValidSubmissionDate(sendDate)) {
      setSubmitError("Enter a valid send date.");
      return;
    }

    // If video is still uploading and all fields above are valid -> arm Auto-Submit Queue!
    if (isVideoUploading) {
      setAutoSubmitQueued(true);
      return;
    }

    if (!sendVideoCheck || sendVideoCheck.ok === false) {
      setSubmitError(
        sendVideoCheck && sendVideoCheck.ok === false
          ? sendVideoCheck.error
          : "Add your video proof first.",
      );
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
            exactMatchedPlayer?.countryName || playerCountry.trim(),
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
              event: "",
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
          videoUrl: sendVideoCheck.normalizedUrl,
          startSeconds: sendVideoCheck.startSeconds,
          uploadToken: sendUploadToken,
          filmer: filmer.trim(),
          camera: camera.trim(),
          shoes: shoes.trim(),
          country: exactMatchedPlayer?.countryName || playerCountry.trim(),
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
        country: exactMatchedPlayer?.countryName || playerCountry.trim() || undefined,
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
      });
    } catch {
      setSubmitError("Connection dropped while submitting. Try again or post in Apex Skool below.");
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
    playerCountry,
    sendDate,
    filmer,
    camera,
    shoes,
    feltLvl,
    alreadySentChallenge,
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
              textures: "",
              leadSetters: sanitizeSheetCell(leadSetters.trim(), 120),
              assistantSetters: sanitizeSheetCell(assistantSetters.trim(), 120),
              player: sanitizeSheetCell(cleanSender, 80),
              division: firstSenderDivision,
              date: dateSet,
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
          textures: "",
          description: description.trim(),
          proposedLvl,
          leadSetters: leadSetters.trim(),
          assistantSetters: assistantSetters.trim(),
          firstSender: cleanSender,
          division: firstSenderDivision,
          date: dateSet,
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
        description: description.trim().slice(0, 260),
        proposedLvl: Math.round(proposedLvl),
        leadSetters: leadSetters.trim().slice(0, 120),
        assistantSetters: assistantSetters.trim().slice(0, 120) || undefined,
        filmer: challengeFilmer.trim().slice(0, 80) || undefined,
        shoes: senderShoe.slice(0, 60) || undefined,
      });
      setReceipts(nextReceipts);
      pendingSendIdRef.current = null;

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
        description: description.trim(),
      });
    } catch {
      setSubmitError("Connection dropped while submitting. Try again or post in Apex Skool below.");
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
    if (!hasValidSpot) {
      setChallengeStepHint(
        "Drop a pin, tap GPS, or search the spot — and make sure City & Country are filled.",
      );
      return;
    }
    const normLoc = normalizeLocationFields({ city, state: stateProv, country });
    setCity(normLoc.city);
    setStateProv(normLoc.state);
    setCountry(normLoc.country);
    setChallengeStepHint(null);
    setChallengeStep(3);
  };

  const handleSubmitAnother = () => {
    clearSubmitDraft();
    setSubmitError(null);
    setChallengeStepHint(null);
    setChallengeUploadError(null);
    setShowSkoolFallback(false);
    setAutoSubmitQueued(false);
    setShowUnsavedCloseGuard(false);
    setDraftRestored(false);
    if (confirmation?.kind === "challenge") {
      setChallengeStep(1);
      setCoordsInput("");
      setCoordsFromVideoMeta(false);
      setGeoMessage(null);
      setCity("");
      setStateProv("");
      setDescription("");
      setProposedLvl(null);
      setChallengeVideoUrl("");
      setChallengeUploadedMeta(null);
      setChallengeStartAtText("");
      setChallengeVideoMetaHint(null);
    } else {
      setSelectedChallenge(null);
      setChallengeQuery("");
      setFeltLvl(null);
      setVideoUrl("");
      setSendUploadedMeta(null);
      setStartAtText("");
      setSendVideoMetaHint(null);
    }
    setConfirmation(null);
  };

  const handleResubmitReceipt = (receipt: LocalSubmissionReceipt) => {
    const matched = findExactChallengeByQuery(receipt.challengeName);
    setReceiptsStandaloneView(false);
    setShowReceipts(false);
    setConfirmation(null);
    setSubmitError(null);
    setChallengeStepHint(null);
    setChallengeUploadError(null);
    setShowSkoolFallback(false);
    setAutoSubmitQueued(false);
    setShowUnsavedCloseGuard(false);
    setSendVideoMetaHint(null);
    setChallengeVideoMetaHint(null);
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

  // Context-aware header: hide redundant mode tabs when launched directly from a specific Challenge page
  const hideModeTabs = Boolean(
    !confirmation &&
      !receiptsStandaloneView &&
      mode === "send" &&
      context?.challengeName &&
      selectedChallenge?.name &&
      (selectedChallenge.name === context.challengeName ||
        createSlug(selectedChallenge.name) === createSlug(context.challengeName)),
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
      : mode === "challenge"
        ? "Upload video, pin the spot, describe the line."
        : "Pick the challenge. Drop the clip. Get ranked.";

  // Sticky Footer (keeps Submit / Next CTA permanently visible above the fold on mobile!)
  const renderStickyFooter = () => {
    if (confirmation || receiptsStandaloneView) return null;

    const guardBanner = showUnsavedCloseGuard ? (
      <div
        role="alertdialog"
        aria-label="Unsubmitted clip warning"
        className={cn(
          "mb-2.5 rounded-xl border p-3 space-y-2 text-xs",
          isDark
            ? "bg-amber-500/12 border-amber-500/35 text-amber-200"
            : "bg-amber-50 border-amber-500/40 text-amber-950",
        )}
      >
        <div className="flex items-start gap-2">
          <AlertCircle size={15} className="shrink-0 mt-0.5 text-amber-500" />
          <div className="leading-snug">
            <strong>Not submitted yet.</strong>{" "}
            {hasUnsubmittedVideo
              ? "Your clip is attached, but hasn't been sent for approval."
              : "Your challenge draft is saved on this device, but hasn't been submitted yet."}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setShowUnsavedCloseGuard(false)}
            className="min-h-[44px] rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-mono text-xs font-black uppercase tracking-wider cursor-pointer"
          >
            KEEP EDITING
          </button>
          <button
            type="button"
            onClick={() => {
              setShowUnsavedCloseGuard(false);
              setIsOpen(false);
            }}
            className={cn(
              "min-h-[44px] rounded-lg border font-mono text-xs font-black uppercase tracking-wider cursor-pointer",
              isDark
                ? "border-white/15 text-zinc-200 hover:bg-white/[0.06]"
                : "border-black/15 text-zinc-800 hover:bg-black/[0.05]",
            )}
          >
            CLOSE (SAVED)
          </button>
        </div>
      </div>
    ) : dismissNotice ? (
      <div
        role="status"
        className="mb-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-500 flex items-center gap-2"
      >
        <AlertCircle size={14} className="shrink-0" />
        <span>{dismissNotice}</span>
      </div>
    ) : null;

    if (mode === "send") {
      return (
        <div>
          {guardBanner}
          {isSubmitting ? (
            <button
              type="button"
              disabled
              className="w-full min-h-[50px] rounded-xl bg-blue-600 opacity-75 text-white font-display text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2"
            >
              <Loader2 size={15} className="animate-spin" />
              <span>SUBMITTING SEND...</span>
            </button>
          ) : isVideoUploading && autoSubmitQueued ? (
            <div className="flex items-center gap-2">
              <div
                className={cn(
                  "flex-1 min-h-[50px] rounded-xl border px-3 flex items-center justify-center gap-2 font-display text-xs font-black uppercase tracking-wider tabular-nums",
                  isDark
                    ? "bg-blue-500/15 border-blue-500/40 text-blue-200"
                    : "bg-blue-50 border-blue-500/40 text-blue-900",
                )}
              >
                <Loader2 size={15} className="animate-spin text-blue-500 shrink-0" />
                <span className="truncate">
                  AUTO-SUBMITTING AT 100% ({uploadProgress ?? 1}%)
                </span>
              </div>
              <button
                type="button"
                onClick={() => setAutoSubmitQueued(false)}
                className={cn(
                  "min-h-[50px] px-3.5 rounded-xl border font-mono text-xs font-black uppercase cursor-pointer shrink-0",
                  isDark
                    ? "border-white/[0.14] text-zinc-200 hover:bg-white/[0.06]"
                    : "border-black/[0.14] text-zinc-800 hover:bg-black/[0.04]",
                )}
              >
                WAIT
              </button>
            </div>
          ) : sendNextMissing ? (
            <button
              type="button"
              onClick={() =>
                scrollToGuidedStep(sendNextMissing.targetId, sendNextMissing.focusSelector)
              }
              className={cn(
                "w-full min-h-[50px] rounded-xl border-2 font-display text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                isDark
                  ? "bg-blue-500/15 border-blue-500/50 text-blue-200 hover:bg-blue-500/25"
                  : "bg-blue-50 border-blue-500/50 text-blue-900 hover:bg-blue-100",
              )}
            >
              {isVideoUploading && <Loader2 size={15} className="animate-spin shrink-0" />}
              <span className="truncate tabular-nums">
                {isVideoUploading
                  ? `${sendNextMissing.label} (${uploadProgress ?? 1}%)`
                  : sendNextMissing.label}
              </span>
              <ChevronRight size={16} className="shrink-0" />
            </button>
          ) : (
            <button
              type="submit"
              form="asr-send-form"
              className="w-full min-h-[50px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-display text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 transition-transform active:scale-[0.99] cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              {isVideoUploading ? (
                <>
                  <Loader2 size={15} className="animate-spin shrink-0" />
                  <span className="tabular-nums truncate">
                    {`SUBMIT WHEN UPLOAD FINISHES (${uploadProgress ?? 1}%)`}
                  </span>
                </>
              ) : (
                <>
                  <Send size={15} />
                  <span>SUBMIT SEND</span>
                </>
              )}
            </button>
          )}
        </div>
      );
    }

    // Mode 2: SET A CHALLENGE sticky step controls
    if (challengeStep === 1) {
      return (
        <div>
          {guardBanner}
          <button
            type="button"
            onClick={handleAdvanceChallengeStep1}
            className="w-full min-h-[48px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-display text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <span className="tabular-nums">
              {isVideoUploading
                ? `NEXT: PIN SPOT (UPLOADING ${uploadProgress ?? 1}%)`
                : "NEXT: PIN THE SPOT"}
            </span>
            <ChevronRight size={15} />
          </button>
        </div>
      );
    }

    if (challengeStep === 2) {
      return (
        <div>
          {guardBanner}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setChallengeStepHint(null);
                setChallengeStep(1);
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
              onClick={handleAdvanceChallengeStep2}
              className="min-h-[48px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-display text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1 cursor-pointer"
            >
              <span>NEXT: LINE</span>
              <ChevronRight size={15} />
            </button>
          </div>
        </div>
      );
    }

    // Challenge Step 3
    return (
      <div>
        {guardBanner}
        {isVideoUploading && autoSubmitQueued ? (
          <div className="flex items-center gap-2">
            <div
              className={cn(
                "flex-1 min-h-[48px] rounded-xl border px-3 flex items-center justify-center gap-2 font-display text-[11px] sm:text-xs font-black uppercase tracking-wider tabular-nums",
                isDark
                  ? "bg-blue-500/15 border-blue-500/40 text-blue-200"
                  : "bg-blue-50 border-blue-500/40 text-blue-900",
              )}
            >
              <Loader2 size={14} className="animate-spin text-blue-500 shrink-0" />
              <span className="truncate">
                QUEUED · SUBMITTING AT 100% ({uploadProgress ?? 1}%)
              </span>
            </div>
            <button
              type="button"
              onClick={() => setAutoSubmitQueued(false)}
              className={cn(
                "min-h-[48px] px-3.5 rounded-xl border font-mono text-xs font-black uppercase cursor-pointer shrink-0",
                isDark
                  ? "border-white/[0.14] text-zinc-200 hover:bg-white/[0.06]"
                  : "border-black/[0.14] text-zinc-800 hover:bg-black/[0.04]",
              )}
            >
              WAIT
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => {
                setChallengeStepHint(null);
                setChallengeStep(2);
              }}
              className={cn(
                "min-h-[48px] rounded-xl border font-mono text-xs font-black uppercase flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50",
                isDark ? "border-white/[0.12] text-zinc-200" : "border-black/[0.12] text-zinc-800",
              )}
            >
              <ChevronLeft size={15} />
              <span>BACK</span>
            </button>
            <button
              type="submit"
              form="asr-challenge-form"
              disabled={isSubmitting}
              className="col-span-2 min-h-[48px] rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-70 text-white font-display text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer px-2"
            >
              {isSubmitting ? (
                <>
                  <Loader2 size={15} className="animate-spin" />
                  <span>SUBMITTING...</span>
                </>
              ) : isVideoUploading ? (
                <>
                  <Loader2 size={15} className="animate-spin shrink-0" />
                  <span className="tabular-nums truncate">
                    {challengeMissingDuringUpload
                      ? challengeMissingDuringUpload
                      : `SUBMIT AT 100% (${uploadProgress ?? 1}%)`}
                  </span>
                </>
              ) : (
                <>
                  <Plus size={14} strokeWidth={2.8} />
                  <span>SUBMIT CHALLENGE</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <ASRModalShell
      isOpen={isOpen}
      onClose={() => setIsOpen(false)}
      preventDismiss={isSubmitting || isVideoUploading || hasUnsavedProgress}
      onBlockedDismiss={handleBlockedDismiss}
      scrollResetKey={
        confirmation ? "confirm" : receiptsStandaloneView ? "receipts" : `${mode}-${challengeStep}`
      }
      mobileSheet
      title={modalTitle}
      subtitle={modalSubtitle}
      hideSubtitleOnMobile={!confirmation && !receiptsStandaloneView}
      footer={renderStickyFooter()}
      theme={theme}
      maxWidthClass="max-w-lg"
    >
      <div className="p-4 sm:p-5 space-y-4">
        {/* Upfront offline/paused intake banner so players aren't surprised after filling out the form */}
        {!confirmation && !receiptsStandaloneView && capabilities.webhookConfigured === false && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 space-y-2">
            <div className="text-xs font-medium text-amber-500">
              In-app submit is currently offline. Fill out your clip details below, then tap to copy
              &amp; post in Apex Skool.
            </div>
            <div className="flex items-center gap-2">
              <a
                href={appendStoredUtms(CONFIG.LINKS.SKOOL_AUDIT)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => void handleCopySkoolPost("open")}
                className="min-h-[44px] px-3.5 rounded-lg bg-blue-600 text-white font-display text-xs font-black uppercase tracking-wider inline-flex items-center gap-1.5"
              >
                <Copy size={12} />
                <span>
                  {copiedAction === "open" ? "COPIED — OPENING SKOOL" : "COPY & OPEN APEX SKOOL"}
                </span>
                <ExternalLink size={12} />
              </a>
            </div>
          </div>
        )}

        {/* Mode Switcher (hidden on confirmation, standalone receipts, or direct Challenge page opens) */}
        {!confirmation && !receiptsStandaloneView && !hideModeTabs && (
          <div className="space-y-2">
            <div
              role="tablist"
              aria-label="Submission mode"
              className={cn(
                "grid grid-cols-2 gap-1 p-1 rounded-xl border",
                isDark ? "bg-zinc-950 border-white/[0.08]" : "bg-zinc-100 border-black/[0.08]",
              )}
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === "send"}
                disabled={isVideoUploading || isSubmitting}
                onClick={() => {
                  setMode("send");
                  setSubmitError(null);
                  setChallengeStepHint(null);
                  setShowSkoolFallback(false);
                  setAutoSubmitQueued(false);
                  setShowUnsavedCloseGuard(false);
                }}
                className={cn(
                  "min-h-[52px] rounded-lg px-2.5 py-1.5 flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                  mode === "send"
                    ? "bg-blue-600 text-white shadow-sm"
                    : isDark
                      ? "text-zinc-300 hover:text-white"
                      : "text-zinc-700 hover:text-zinc-900",
                )}
              >
                <span className="font-display text-xs font-black uppercase tracking-wider inline-flex items-center gap-1.5">
                  <Send size={13} className="shrink-0" />
                  <span>SUBMIT A SEND</span>
                </span>
                <span
                  className={cn(
                    "text-xs font-medium leading-none",
                    mode === "send" ? "text-blue-100" : "opacity-65",
                  )}
                >
                  I completed a challenge
                </span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "challenge"}
                disabled={isVideoUploading || isSubmitting}
                onClick={() => {
                  setMode("challenge");
                  setSubmitError(null);
                  setChallengeStepHint(null);
                  setShowSkoolFallback(false);
                  setAutoSubmitQueued(false);
                  setShowUnsavedCloseGuard(false);
                }}
                className={cn(
                  "min-h-[52px] rounded-lg px-2.5 py-1.5 flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                  mode === "challenge"
                    ? "bg-blue-600 text-white shadow-sm"
                    : isDark
                      ? "text-zinc-300 hover:text-white"
                      : "text-zinc-700 hover:text-zinc-900",
                )}
              >
                <span className="font-display text-xs font-black uppercase tracking-wider inline-flex items-center gap-1.5">
                  <MapPin size={13} className="shrink-0" />
                  <span>SET A CHALLENGE</span>
                </span>
                <span
                  className={cn(
                    "text-xs font-medium leading-none",
                    mode === "challenge" ? "text-blue-100" : "opacity-65",
                  )}
                >
                  Create a new challenge
                </span>
              </button>
            </div>

            {draftRestored && (
              <div
                className={cn(
                  "rounded-xl border px-3 py-1 flex items-center justify-between gap-2 text-xs",
                  surfaceCls,
                )}
              >
                <span className={bodyTextCls}>Draft restored from your device.</span>
                <button
                  type="button"
                  onClick={() => {
                    clearSubmitDraft();
                    applyFreshDefaults();
                  }}
                  className="min-h-[44px] px-2 -mr-2 rounded-lg font-mono text-xs font-black uppercase text-blue-500 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw size={12} />
                  <span>RESET</span>
                </button>
              </div>
            )}
          </div>
        )}

        {confirmation ? (
          <SubmitConfirmation
            confirmation={confirmation}
            copiedAction={copiedAction}
            onCopySkoolPost={(action) => void handleCopySkoolPost(action)}
            onSubmitAnother={handleSubmitAnother}
            onDone={() => setIsOpen(false)}
            isDark={isDark}
            bodyTextCls={bodyTextCls}
            surfaceCls={surfaceCls}
          />
        ) : receiptsStandaloneView ? (
          <SubmitReceiptsSection
            receipts={receipts}
            showReceipts={true}
            standalone={true}
            onToggleShow={() => {}}
            onBackToForm={() => {
              setReceiptsStandaloneView(false);
              setShowReceipts(false);
            }}
            onRemoveReceipt={(sendId) => setReceipts(removeLocalReceipt(sendId))}
            onResubmitReceipt={handleResubmitReceipt}
            onViewApprovedChallenge={handleViewApprovedChallenge}
            submissionStatuses={submissionStatuses}
            skillRunsHistory={skillRunsHistory}
            lbAT={lbAT}
            isDark={isDark}
            surfaceCls={surfaceCls}
          />
        ) : mode === "send" ? (
          <>
            <SubmitSendForm
              honeypot={honeypot}
              onHoneypotChange={setHoneypot}
              selectedChallenge={selectedChallenge}
              onSelectChallenge={(next) => {
                if (next?.name !== selectedChallenge?.name) {
                  setFeltLvl(null);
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
              videoMetaHint={sendVideoMetaHint}
              playerName={playerName}
              onPlayerNameChange={setPlayerName}
              exactMatchedPlayer={exactMatchedPlayer}
              fuzzyPlayerSuggestion={fuzzyPlayerSuggestion}
              matchedPlayers={matchedPlayers}
              onPickMatchedPlayer={(p) => {
                setPlayerName(p.name);
                setDivision(p.gender === "F" ? "F" : "M");
                if (p.countryName) setPlayerCountry(p.countryName);
                if (p.shoe && !shoes) setShoes(p.shoe);
              }}
              division={division}
              onDivisionChange={setDivision}
              playerCountry={playerCountry}
              onPlayerCountryChange={setPlayerCountry}
              canCollapseIdentity={canCollapseIdentity}
              alreadySentChallenge={alreadySentChallenge}
              projectedImpact={projectedSendImpact}
              videoUrl={videoUrl}
              onVideoUrlChange={setVideoUrl}
              uploadedClipMeta={sendUploadedMeta}
              onUploadedClipMetaChange={setSendUploadedMeta}
              startAtText={startAtText}
              onStartAtChange={setStartAtText}
              sendVideoCheck={sendVideoCheck}
              onOpenVideo={openVideo}
              capabilities={capabilities}
              capabilitiesLoading={capabilitiesLoading}
              isQueuedAutoSubmit={autoSubmitQueued}
              sendDate={sendDate}
              onSendDateChange={setSendDate}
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
              onUploadingChange={setIsVideoUploading}
              onUploadProgressChange={setUploadProgress}
              onUploadErrorChange={(err) => {
                if (err) setAutoSubmitQueued(false);
              }}
              onVideoMetaDetected={handleSendVideoMetaDetected}
              onSubmit={handleSubmitSend}
              isDark={isDark}
              inputCls={inputCls}
              labelCls={labelCls}
              bodyTextCls={bodyTextCls}
              surfaceCls={surfaceCls}
            />

            {hideModeTabs && (
              <div className="text-center">
                <button
                  type="button"
                  onClick={() => {
                    setMode("challenge");
                    setSubmitError(null);
                    setShowSkoolFallback(false);
                    setAutoSubmitQueued(false);
                  }}
                  className={cn(
                    "min-h-[44px] px-3 text-xs font-medium hover:text-blue-500 transition-colors cursor-pointer",
                    bodyTextCls,
                  )}
                >
                  Adding a brand-new challenge instead? Switch to Set a Challenge →
                </button>
              </div>
            )}
          </>
        ) : (
          <SubmitChallengeForm
            honeypot={honeypot}
            onHoneypotChange={setHoneypot}
            challengeStep={challengeStep}
            onStepChange={setChallengeStep}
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
            onUseCurrentGps={handleUseCurrentGps}
            isLocatingGps={isLocatingGps}
            isReverseGeocoding={isReverseGeocoding}
            geoAutoFillVersion={geoAutoFillVersion}
            geoMessage={geoMessage}
            onGeoMessage={setGeoMessage}
            nearbyChallenges={nearbyPinMarkers}
            coordsFromVideoMeta={coordsFromVideoMeta}
            provisionalChallengeName={provisionalChallengeName}
            challengeType={challengeType}
            onChallengeTypeChange={setChallengeType}
            challengeTypeOptions={challengeTypeOptions}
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
            onChallengeVideoUrlChange={setChallengeVideoUrl}
            uploadedClipMeta={challengeUploadedMeta}
            onUploadedClipMetaChange={setChallengeUploadedMeta}
            challengeStartAtText={challengeStartAtText}
            onChallengeStartAtChange={setChallengeStartAtText}
            challengeVideoCheck={challengeVideoCheck}
            videoMetaHint={challengeVideoMetaHint}
            onOpenVideo={openVideo}
            capabilities={capabilities}
            capabilitiesLoading={capabilitiesLoading}
            isVideoUploading={isVideoUploading}
            uploadProgress={uploadProgress}
            uploadError={challengeUploadError}
            isQueuedAutoSubmit={autoSubmitQueued}
            dateSet={dateSet}
            onDateSetChange={setDateSet}
            challengeFilmer={challengeFilmer}
            onChallengeFilmerChange={setChallengeFilmer}
            allPeople={allPeople}
            submitError={submitError}
            showSkoolFallback={showSkoolFallback}
            copiedSkool={copiedAction !== null}
            onCopySkoolPost={() => void handleCopySkoolPost("copy")}
            onUploadingChange={setIsVideoUploading}
            onUploadProgressChange={setUploadProgress}
            onUploadErrorChange={(err) => {
              setChallengeUploadError(err);
              if (err) setAutoSubmitQueued(false);
            }}
            onVideoMetaDetected={handleChallengeVideoMetaDetected}
            onSubmit={handleSubmitChallenge}
            isDark={isDark}
            inputCls={inputCls}
            labelCls={labelCls}
            bodyTextCls={bodyTextCls}
            surfaceCls={surfaceCls}
          />
        )}

        {!confirmation && !receiptsStandaloneView && (
          <SubmitReceiptsSection
            receipts={receipts}
            showReceipts={showReceipts}
            onToggleShow={() => setShowReceipts((v) => !v)}
            onRemoveReceipt={(sendId) => setReceipts(removeLocalReceipt(sendId))}
            onResubmitReceipt={handleResubmitReceipt}
            onViewApprovedChallenge={handleViewApprovedChallenge}
            submissionStatuses={submissionStatuses}
            skillRunsHistory={skillRunsHistory}
            lbAT={lbAT}
            isDark={isDark}
            surfaceCls={surfaceCls}
          />
        )}
      </div>
    </ASRModalShell>
  );
}
