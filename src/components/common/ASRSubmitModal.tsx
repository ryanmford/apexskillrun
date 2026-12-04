import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AlertCircle, Copy, ExternalLink, MapPin, RotateCcw, Send } from "lucide-react";
import { useAppStore } from "../../store/useAppStore";
import { useDataStore } from "../../store/useDataStore";
import { ThemeContext } from "../../theme-context";
import { ASRModalShell } from "./ASRModalShell";
import {
  cn,
  CONFIG,
  copyTextWithFallback,
  createSlug,
  fixCountryEntity,
  normalizeForSearch,
  normalizeName,
  parseMediaTimestampSeconds,
} from "../../lib/asr-utils";
import {
  buildPostSubmitSkoolTemplate,
  clearSubmitDraft,
  createSubmissionId,
  findClosestPlayerMatch,
  formatLocalIsoDate,
  getDirectAppsScriptUrl,
  getSubmitApiOrigin,
  getSubmitApiUrl,
  isDirectWebhookMode,
  isStaticDeployWithoutApi,
  loadLastSubmitter,
  loadLocalReceipts,
  loadSubmitDraft,
  parseAndFormatCoordinates,
  removeLocalReceipt,
  sanitizeSheetCell,
  saveLastSubmitter,
  saveLocalReceipt,
  saveSubmitDraft,
  suggestNextCityChallengeName,
  validateAndNormalizeVideoUrl,
  type LocalSubmissionReceipt,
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

const DEFAULT_CAPABILITIES: UploadCapabilities = {
  directUpload: false,
  provider: null,
  maxBytes: 250 * 1024 * 1024,
  maxMb: 250,
  publicOrigin: null,
  webhookConfigured: null,
};

let cachedCapabilities: UploadCapabilities | null = null;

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
  const masterSkillList = useDataStore((s) => s.masterSkillList);
  const skillRunsHistory = useDataStore((s) => s.skillRunsHistory);
  const submissionStatuses = useDataStore((s) => s.submissionStatuses);
  const theme = useContext(ThemeContext);

  const isDark = theme === "dark";
  const bodyTextCls = isDark ? "text-zinc-400" : "text-zinc-600";
  const surfaceCls = isDark
    ? "bg-white/[0.03] border-white/[0.09]"
    : "bg-black/[0.02] border-black/[0.09]";
  const inputCls = cn(
    "w-full min-h-[44px] rounded-xl border px-3 py-2 text-[16px] sm:text-sm font-medium outline-none transition-colors focus:border-purple-500",
    isDark
      ? "bg-zinc-950/80 border-white/[0.1] text-white placeholder:text-zinc-500"
      : "bg-white border-black/[0.12] text-zinc-900 placeholder:text-zinc-400",
  );
  const labelCls =
    "block text-[10px] font-display font-black uppercase tracking-[0.14em] opacity-65 mb-1.5";

  // Top-level state
  const [mode, setMode] = useState<SubmitMode>("send");
  const [confirmation, setConfirmation] = useState<ConfirmationPayload | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [showSkoolFallback, setShowSkoolFallback] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isVideoUploading, setIsVideoUploading] = useState(false);
  const [dismissNotice, setDismissNotice] = useState<string | null>(null);
  const [copiedSkool, setCopiedSkool] = useState(false);
  const [showReceipts, setShowReceipts] = useState(false);
  const [receiptsStandaloneView, setReceiptsStandaloneView] = useState(false);
  const [receipts, setReceipts] = useState<LocalSubmissionReceipt[]>(() => loadLocalReceipts());
  const [honeypot, setHoneypot] = useState("");
  const [draftRestored, setDraftRestored] = useState(false);
  const [isLocatingNearby, setIsLocatingNearby] = useState(false);
  const [nearbyError, setNearbyError] = useState<string | null>(null);
  const [capabilities, setCapabilities] = useState<UploadCapabilities>(
    () => cachedCapabilities || DEFAULT_CAPABILITIES,
  );

  // Mode 1: LOG SEND state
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
  const [startAtText, setStartAtText] = useState("");
  const [sendDate, setSendDate] = useState(() => formatLocalIsoDate());
  const [sendVideoMetaHint, setSendVideoMetaHint] = useState<string | null>(null);
  const [filmer, setFilmer] = useState("");
  const [shoes, setShoes] = useState("");
  const [camera, setCamera] = useState("");

  // Mode 2: SET CHALLENGE state (Video-first: 1 = Video, 2 = Spot, 3 = Line)
  const [challengeStep, setChallengeStep] = useState<ChallengeStep>(1);
  const [coordsInput, setCoordsInput] = useState("");
  const [isLocatingGps, setIsLocatingGps] = useState(false);
  const [geoMessage, setGeoMessage] = useState<string | null>(null);
  const [city, setCity] = useState("");
  const [stateProv, setStateProv] = useState("");
  const [country, setCountry] = useState("");
  const [challengeType, setChallengeType] = useState("Street");
  const [description, setDescription] = useState("");
  const [proposedLvl, setProposedLvl] = useState<number>(45);
  const [leadSetters, setLeadSetters] = useState("");
  const [assistantSetters, setAssistantSetters] = useState("");
  const [firstSender, setFirstSender] = useState("");
  const [firstSenderDivision, setFirstSenderDivision] = useState<"M" | "F" | "">("");
  const [challengeVideoUrl, setChallengeVideoUrl] = useState("");
  const [challengeStartAtText, setChallengeStartAtText] = useState("");
  const [challengeVideoMetaHint, setChallengeVideoMetaHint] = useState<string | null>(null);
  const [dateSet, setDateSet] = useState(() => formatLocalIsoDate());
  const [challengeFilmer, setChallengeFilmer] = useState("");

  const copyTimerRef = useRef<number | null>(null);
  const dismissNoticeTimerRef = useRef<number | null>(null);
  const pendingSendIdRef = useRef<string | null>(null);
  const hydratedOpenRef = useRef(false);

  // Unified Player + Setter directory
  const allPlayers = useMemo<PlayerProfile[]>(() => {
    const list = Object.values(atMet || {}).filter(
      (p): p is PlayerProfile => Boolean(p && p.name && p.name.trim().length > 1),
    );
    return list.sort((a, b) => (b.sends || 0) - (a.sends || 0));
  }, [atMet]);

  const allPeople = useMemo<PersonSuggestion[]>(() => {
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
  }, [allPlayers, setterMet]);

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

  // Query server capabilities once to unlock native phone upload and know live intake status
  useEffect(() => {
    if (!isOpen || cachedCapabilities) return;
    if (isStaticDeployWithoutApi()) {
      const staticCaps: UploadCapabilities = {
        ...DEFAULT_CAPABILITIES,
        webhookConfigured: isDirectWebhookMode(),
      };
      cachedCapabilities = staticCaps;
      setCapabilities(staticCaps);
      return;
    }

    let active = true;
    (async () => {
      try {
        // External hosts (e.g. Render free tier) may cold-start from sleep; allow 45s instead of aborting at 4s
        const timeoutMs = getSubmitApiOrigin() ? 45000 : 4000;
        const resp = await fetch(getSubmitApiUrl("/api/submit/capabilities"), {
          method: "GET",
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!resp.ok) return;
        const json = (await resp.json().catch(() => null)) as Partial<UploadCapabilities> | null;
        if (active && json && typeof json.directUpload === "boolean") {
          const next: UploadCapabilities = {
            directUpload: json.directUpload,
            provider: json.provider ?? null,
            maxBytes: typeof json.maxBytes === "number" ? json.maxBytes : DEFAULT_CAPABILITIES.maxBytes,
            maxMb: typeof json.maxMb === "number" ? json.maxMb : DEFAULT_CAPABILITIES.maxMb,
            publicOrigin: typeof json.publicOrigin === "string" ? json.publicOrigin : null,
            webhookConfigured:
              typeof json.webhookConfigured === "boolean" ? json.webhookConfigured : null,
          };
          cachedCapabilities = next;
          setCapabilities(next);
        }
      } catch {
        // Offline or unreachable relay -> keep link mode silently
      }
    })();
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

  const applyCoordsAndGeocode = useCallback(async (lat: number, lng: number) => {
    const formatted = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
    setCoordsInput(formatted);
    setGeoMessage("Pin locked. Looking up city...");
    const geo = await reverseGeocodeMapbox(lat, lng);
    if (geo) {
      if (geo.city) setCity(geo.city);
      if (geo.state) setStateProv(geo.state);
      if (geo.country) setCountry(geo.country);
      setGeoMessage(`Locked ${geo.city || formatted}${geo.country ? `, ${geo.country}` : ""}.`);
    } else {
      setGeoMessage("Pin locked. Enter city & country below.");
    }
  }, []);

  // Identity defaults: saved submitter on this device beats pinned scout target
  const resolveDefaultIdentity = useCallback(() => {
    const last = loadLastSubmitter();
    if (last?.playerName) {
      const matched = atMet?.[normalizeName(last.playerName)];
      return {
        name: last.playerName,
        div: last.division || (matched?.gender === "F" ? "F" : matched?.gender === "M" ? "M" : ("" as const)),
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
    setGeoMessage(null);
    setCity("");
    setStateProv("");
    setCountry(id.country);
    setChallengeType("Street");
    setVideoUrl("");
    setStartAtText("");
    setSendDate(formatLocalIsoDate());
    setSendVideoMetaHint(null);
    setDateSet(formatLocalIsoDate());
    setChallengeVideoUrl("");
    setChallengeStartAtText("");
    setChallengeVideoMetaHint(null);
    setDescription("");
    setProposedLvl(45);
    setAssistantSetters("");
    setFilmer("");
    setChallengeFilmer("");
    setShoes(id.shoe);
    setCamera("");
    setChallengeStep(1);
    setDraftRestored(false);
    setNearbyError(null);
  }, [resolveDefaultIdentity]);

  // Reset & pre-fill (or restore draft) whenever modal opens
  useEffect(() => {
    if (!isOpen) {
      setCopiedSkool(false);
      setDismissNotice(null);
      setIsVideoUploading(false);
      hydratedOpenRef.current = false;
      return;
    }

    setReceipts(loadLocalReceipts());
    setConfirmation(null);
    setSubmitError(null);
    setShowSkoolFallback(false);
    setShowReceipts(Boolean(context?.showReceipts));
    setReceiptsStandaloneView(Boolean(context?.showReceipts));
    setHoneypot("");
    setNearbyError(null);
    setSendVideoMetaHint(null);
    setChallengeVideoMetaHint(null);
    pendingSendIdRef.current = null;

    const id = resolveDefaultIdentity();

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
      setVideoUrl(savedDraft.videoUrl || "");
      setStartAtText(savedDraft.startAtText || "");
      setSendDate(savedDraft.sendDate || formatLocalIsoDate());
      setFilmer(savedDraft.filmer || "");
      setShoes(savedDraft.shoes ?? id.shoe);
      setCamera(savedDraft.camera || "");
      setCoordsInput(savedDraft.coordsInput || "");
      setGeoMessage(null);
      setCity(savedDraft.city || "");
      setStateProv(savedDraft.stateProv || "");
      setCountry(savedDraft.country ?? id.country);
      setChallengeType(savedDraft.challengeType || "Street");
      setDescription(savedDraft.description || "");
      setProposedLvl(savedDraft.proposedLvl || 45);
      setLeadSetters(savedDraft.leadSetters ?? id.name);
      setAssistantSetters(savedDraft.assistantSetters || "");
      setFirstSender(savedDraft.firstSender ?? id.name);
      setFirstSenderDivision(savedDraft.firstSenderDivision ?? id.div);
      setChallengeVideoUrl(savedDraft.challengeVideoUrl || "");
      setChallengeStartAtText(savedDraft.challengeStartAtText || "");
      setDateSet(savedDraft.dateSet || formatLocalIsoDate());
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
    setGeoMessage(null);
    setCity(context?.city || "");
    setStateProv(context?.stateProv || "");
    setCountry(context?.country || id.country || "");
    setChallengeType("Street");
    setVideoUrl(context?.videoUrl || "");
    setStartAtText("");
    setSendDate(formatLocalIsoDate());
    setDateSet(formatLocalIsoDate());
    setChallengeVideoUrl(initialMode === "challenge" && context?.videoUrl ? context.videoUrl : "");
    setChallengeStartAtText("");
    setDescription("");
    setProposedLvl(45);
    setAssistantSetters("");
    setFilmer("");
    setChallengeFilmer("");
    setShoes(id.shoe);
    setCamera("");
    hydratedOpenRef.current = true;

    // Auto-reverse-geocode when opened from Map "+ SET" or shared Maps pin with coordinates
    if (initialMode === "challenge" && context?.coordinates && !context?.city) {
      const parsed = parseAndFormatCoordinates(context.coordinates);
      if (parsed) {
        void applyCoordsAndGeocode(parsed.lat, parsed.lng);
      }
    }

    // Auto-expand short Google Maps links shared via PWA share_target
    if (initialMode === "challenge" && context?.mapsLink && !context?.coordinates && !isStaticDeployWithoutApi()) {
      setGeoMessage("Reading shared Google Maps pin...");
      void (async () => {
        try {
          const resp = await fetch(getSubmitApiUrl("/api/resolve-map-link"), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ url: context.mapsLink }),
            signal: AbortSignal.timeout(6000),
          });
          const json = (await resp.json().catch(() => ({}))) as {
            ok?: boolean;
            lat?: number;
            lng?: number;
          };
          if (resp.ok && json.ok && typeof json.lat === "number" && typeof json.lng === "number") {
            await applyCoordsAndGeocode(json.lat, json.lng);
          } else {
            setGeoMessage("Couldn't read that shared pin. Search the spot or tap the map on Step 2.");
          }
        } catch {
          setGeoMessage("Couldn't read that shared pin. Search the spot or tap the map on Step 2.");
        }
      })();
    }
  }, [
    isOpen,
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
    resolveDefaultIdentity,
    applyCoordsAndGeocode,
  ]);

  // Persist draft to localStorage while open (and clear stale draft if user empties every field)
  useEffect(() => {
    if (!isOpen || confirmation || receiptsStandaloneView || !hydratedOpenRef.current) return;
    const hasProgress = Boolean(
      videoUrl.trim() ||
        challengeVideoUrl.trim() ||
        description.trim() ||
        coordsInput.trim() ||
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
      startAtText,
      sendDate,
      filmer,
      shoes,
      camera,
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
    startAtText,
    sendDate,
    filmer,
    shoes,
    camera,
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

  const popularChallenges = useMemo<SkillData[]>(() => {
    return (masterSkillList || [])
      .filter((c) => c && !c.isDivider && c.name)
      .sort((a, b) => (b.totalAllTimeRuns || 0) - (a.totalAllTimeRuns || 0))
      .slice(0, 3);
  }, [masterSkillList]);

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
    return Boolean(
      (lbM && lbM[pKey] !== undefined) || (lbF && lbF[pKey] !== undefined),
    );
  }, [selectedChallenge?.name, playerName, skillRunsHistory, lbAT]);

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
        void applyCoordsAndGeocode(meta.coords.lat, meta.coords.lng);
        notes.push("Spot pin detected from your video");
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
        videoUrl:
          challengeVideoCheck?.ok
            ? challengeVideoCheck.normalizedUrl
            : challengeVideoUrl || "[VIDEO LINK]",
        date: dateSet,
        lvl: proposedLvl,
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
  ]);

  const handleCopySkoolPost = async () => {
    const ok = await copyTextWithFallback(skoolPostText);
    if (ok) {
      setCopiedSkool(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedSkool(false);
        copyTimerRef.current = null;
      }, 2500);
    }
  };

  const handleBlockedDismiss = () => {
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
      setGeoMessage("GPS is not available in this browser. Search the spot or drop a pin instead.");
      return;
    }
    setIsLocatingGps(true);
    setGeoMessage(null);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        setIsLocatingGps(false);
        setUserLocation([pos.coords.latitude, pos.coords.longitude]);
        setUserLocationAccuracy(pos.coords.accuracy || null);
        await applyCoordsAndGeocode(pos.coords.latitude, pos.coords.longitude);
      },
      () => {
        setIsLocatingGps(false);
        setGeoMessage("Location access denied. Search the spot or drop a pin on the map.");
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 },
    );
  };

  const handleSelectGeocodedPlace = (place: PlaceSearchResult) => {
    const formatted = `${place.lat.toFixed(6)}, ${place.lng.toFixed(6)}`;
    setCoordsInput(formatted);
    if (place.city) setCity(place.city);
    if (place.state) setStateProv(place.state);
    if (place.country) setCountry(place.country);
    setGeoMessage("Pin placed. Drag it on the map to fine-tune the exact obstacle.");
  };

  const shouldOfferFallback = (status: number, code?: string) =>
    code === "WEBHOOK_NOT_CONFIGURED" || status === 404 || status === 405 || status >= 500;

  const handleSubmitSend = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    setShowSkoolFallback(false);

    if (isVideoUploading) {
      setSubmitError("Wait for your video upload to finish first.");
      return;
    }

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
                : rawMsg || "In-app submit could not reach the sheet right now. Post in Apex Skool below.",
            );
            setShowSkoolFallback(true);
            return;
          }
          finalSendId = json.sendId || sendId;
        }
      } else {
        const resp = await fetch(getSubmitApiUrl("/api/submit/send"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sendId,
            challenge: challengeName,
            player: cleanPlayer,
            division: resolvedDiv,
            date: sendDate,
            videoUrl: sendVideoCheck.normalizedUrl,
            startSeconds: sendVideoCheck.startSeconds,
            filmer: filmer.trim(),
            camera: camera.trim(),
            shoes: shoes.trim(),
            country: exactMatchedPlayer?.countryName || playerCountry.trim(),
            website: honeypot,
          }),
        });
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
        location: resolvedChallenge?.location,
      });
    } catch {
      setSubmitError("Connection dropped while submitting. Try again or post in Apex Skool below.");
      setShowSkoolFallback(true);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitChallenge = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    setShowSkoolFallback(false);

    if (isVideoUploading) {
      setSubmitError("Wait for your video upload to finish first.");
      return;
    }

    // Video-first step validation (1 = Video, 2 = Spot, 3 = Line)
    if (!challengeVideoCheck || challengeVideoCheck.ok === false) {
      setChallengeStep(1);
      setSubmitError(
        challengeVideoCheck && challengeVideoCheck.ok === false
          ? challengeVideoCheck.error
          : "Add your 1st send video proof first.",
      );
      return;
    }
    if (firstSenderDivision !== "M" && firstSenderDivision !== "F") {
      setChallengeStep(1);
      setSubmitError("Tap MEN or WOMEN to pick the division for the 1st send.");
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
    if (!leadSetters.trim()) {
      setChallengeStep(3);
      setSubmitError("Enter at least one Lead Setter.");
      return;
    }

    const cleanSender = firstSender.trim() || leadSetters.split(",")[0]?.trim() || "";
    const sendId = pendingSendIdRef.current || createSubmissionId("challenge");
    pendingSendIdRef.current = sendId;

    setIsSubmitting(true);
    try {
      let finalSendId = sendId;
      let finalChallengeName = provisionalChallengeName || `${city.trim().toUpperCase()} (NEW)`;
      let finalUrl = challengeVideoCheck.normalizedUrl;

      if (isDirectWebhookMode()) {
        const directUrl = getDirectAppsScriptUrl();
        if (!honeypot.trim()) {
          const cleanCity = sanitizeSheetCell(city.trim(), 60);
          const cleanState = sanitizeSheetCell(stateProv.trim(), 60);
          const countryInput = sanitizeSheetCell(country.trim(), 60);
          const geo = fixCountryEntity(countryInput, "");
          const resolvedCountry = geo.name !== "Unknown" ? geo.name : countryInput;
          const resolvedFlag = geo.flag !== "🏳️" ? geo.flag : "";

          const resp = await fetch(directUrl, {
            method: "POST",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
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
              proposedLvl: proposedLvl > 0 ? String(Math.round(proposedLvl)) : "",
              type: sanitizeSheetCell(challengeType, 40) || "Street",
              textures: "",
              leadSetters: sanitizeSheetCell(leadSetters.trim(), 120),
              assistantSetters: sanitizeSheetCell(assistantSetters.trim(), 120),
              player: sanitizeSheetCell(cleanSender, 80),
              division: firstSenderDivision,
              date: dateSet,
              videoUrl: challengeVideoCheck.normalizedUrl,
              filmer: sanitizeSheetCell(challengeFilmer.trim(), 80),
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
        const resp = await fetch(getSubmitApiUrl("/api/submit/challenge"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sendId,
            city: city.trim(),
            state: stateProv.trim(),
            country: country.trim(),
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
            filmer: challengeFilmer.trim(),
            website: honeypot,
          }),
        });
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
        country: country.trim() || undefined,
      });
      clearSubmitDraft();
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
        city: city.trim(),
        country: country.trim(),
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
        location: [city.trim(), stateProv.trim(), country.trim()].filter(Boolean).join(", "),
        description: description.trim(),
      });
    } catch {
      setSubmitError("Connection dropped while submitting. Try again or post in Apex Skool below.");
      setShowSkoolFallback(true);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitAnother = () => {
    clearSubmitDraft();
    setSubmitError(null);
    setShowSkoolFallback(false);
    setDraftRestored(false);
    if (confirmation?.kind === "challenge") {
      setChallengeStep(1);
      setCoordsInput("");
      setGeoMessage(null);
      setCity("");
      setStateProv("");
      setDescription("");
      setChallengeVideoUrl("");
      setChallengeStartAtText("");
      setChallengeVideoMetaHint(null);
    } else {
      setSelectedChallenge(null);
      setChallengeQuery("");
      setVideoUrl("");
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
    setShowSkoolFallback(false);
    setSendVideoMetaHint(null);
    setChallengeVideoMetaHint(null);
    if (receipt.kind === "challenge") {
      setMode("challenge");
      setChallengeStep(1);
      setFirstSender(receipt.playerName);
      setFirstSenderDivision(receipt.division);
      setDateSet(receipt.date);
      if (receipt.city) setCity(receipt.city);
      if (receipt.country) setCountry(receipt.country);
      setChallengeVideoUrl("");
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
      setSendDate(receipt.date);
      setVideoUrl("");
      setStartAtText("");
    }
  };

  const handleViewApprovedChallenge = (challengeName: string) => {
    setIsOpen(false);
    navigate(`/challenges/${createSlug(challengeName)}`);
  };

  // Context-aware header: hide redundant mode tabs when launched directly from a specific Challenge page
  const hideModeTabs = Boolean(
    !confirmation &&
      !receiptsStandaloneView &&
      mode === "send" &&
      context?.challengeName &&
      selectedChallenge?.name === context.challengeName,
  );

  const modalTitle = confirmation
    ? confirmation.kind === "challenge"
      ? "Challenge Received"
      : "Send Received"
    : receiptsStandaloneView
      ? "Your Submissions"
      : mode === "challenge"
        ? "Set a Challenge"
        : "Verify a Send";

  const modalSubtitle = confirmation
    ? "Waiting for admin approval · Usually 24–48 hours"
    : receiptsStandaloneView
      ? "Track review status or re-submit a clip."
      : mode === "challenge"
        ? "Add your video first, then pin the spot and describe the line."
        : "Film it clean, send the clip, get approved for the live board.";

  return (
    <ASRModalShell
      isOpen={isOpen}
      onClose={() => setIsOpen(false)}
      preventDismiss={isSubmitting || isVideoUploading}
      onBlockedDismiss={handleBlockedDismiss}
      mobileSheet
      title={modalTitle}
      subtitle={modalSubtitle}
      theme={theme}
      maxWidthClass="max-w-lg"
    >
      <div className="p-4 sm:p-5 space-y-4">
        {/* Blocked-dismiss warning while uploading or submitting */}
        {dismissNotice && (
          <div
            role="status"
            className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-500 flex items-center gap-2"
          >
            <AlertCircle size={14} className="shrink-0" />
            <span>{dismissNotice}</span>
          </div>
        )}

        {/* Upfront offline/paused intake banner so athletes aren't surprised after filling out the form */}
        {!confirmation && !receiptsStandaloneView && capabilities.webhookConfigured === false && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 space-y-2">
            <div className="text-xs font-medium text-amber-500">
              In-app submit is currently offline. Fill out your clip details below, then tap to copy &amp; post in Apex Skool.
            </div>
            <div className="flex items-center gap-2">
              <a
                href={CONFIG.SKOOL_LINK}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => void handleCopySkoolPost()}
                className="min-h-[36px] px-3 rounded-lg bg-purple-600 text-white font-display text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1.5"
              >
                <Copy size={11} />
                <span>{copiedSkool ? "COPIED — OPENING SKOOL" : "COPY & OPEN APEX SKOOL"}</span>
                <ExternalLink size={11} />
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
                isDark
                  ? "bg-zinc-950 border-white/[0.08]"
                  : "bg-zinc-100 border-black/[0.08]",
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
                  setShowSkoolFallback(false);
                }}
                className={cn(
                  "min-h-[44px] rounded-lg px-2.5 sm:px-3 font-display text-[11px] sm:text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                  mode === "send"
                    ? "bg-purple-600 text-white shadow-sm"
                    : isDark
                      ? "text-zinc-400 hover:text-white"
                      : "text-zinc-600 hover:text-zinc-900",
                )}
              >
                <Send size={13} className="shrink-0" />
                <span>VERIFY A SEND</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "challenge"}
                disabled={isVideoUploading || isSubmitting}
                onClick={() => {
                  setMode("challenge");
                  setSubmitError(null);
                  setShowSkoolFallback(false);
                }}
                className={cn(
                  "min-h-[44px] rounded-lg px-2.5 sm:px-3 font-display text-[11px] sm:text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed outline-none focus-visible:ring-2 focus-visible:ring-purple-500",
                  mode === "challenge"
                    ? "bg-purple-600 text-white shadow-sm"
                    : isDark
                      ? "text-zinc-400 hover:text-white"
                      : "text-zinc-600 hover:text-zinc-900",
                )}
              >
                <MapPin size={13} className="shrink-0" />
                <span>SET A CHALLENGE</span>
              </button>
            </div>

            {draftRestored && (
              <div
                className={cn(
                  "rounded-xl border px-3 py-1.5 flex items-center justify-between gap-2 text-[11px]",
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
                  className="font-mono text-[10px] font-black uppercase text-purple-500 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw size={11} />
                  <span>RESET</span>
                </button>
              </div>
            )}
          </div>
        )}

        {confirmation ? (
          <SubmitConfirmation
            confirmation={confirmation}
            copiedSkool={copiedSkool}
            onCopySkoolPost={() => void handleCopySkoolPost()}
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
              onSelectChallenge={setSelectedChallenge}
              challengeQuery={challengeQuery}
              onChallengeQueryChange={setChallengeQuery}
              onAutoMatchChallengeQuery={handleAutoMatchChallengeQuery}
              matchedChallenges={matchedChallenges}
              nearestChallenges={nearestChallenges}
              popularChallenges={popularChallenges}
              userLocation={userLocation}
              isLocatingNearby={isLocatingNearby}
              nearbyError={nearbyError}
              onLocateNearby={handleLocateNearbyChallenges}
              onBridgeToNewChallenge={(qClean) => {
                if (!city && /^[a-zA-Z\s-]{2,35}$/.test(qClean)) {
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
              videoUrl={videoUrl}
              onVideoUrlChange={setVideoUrl}
              startAtText={startAtText}
              onStartAtChange={setStartAtText}
              sendVideoCheck={sendVideoCheck}
              onOpenVideo={openVideo}
              capabilities={capabilities}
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
              copiedSkool={copiedSkool}
              onCopySkoolPost={() => void handleCopySkoolPost()}
              isSubmitting={isSubmitting}
              onUploadingChange={setIsVideoUploading}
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
                  }}
                  className={cn(
                    "min-h-[34px] text-[11px] font-medium hover:text-purple-500 transition-colors cursor-pointer",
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
            coordsInput={coordsInput}
            onCoordsChange={setCoordsInput}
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
            geoMessage={geoMessage}
            onGeoMessage={setGeoMessage}
            nearbyChallenges={nearbyPinMarkers}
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
            challengeStartAtText={challengeStartAtText}
            onChallengeStartAtChange={setChallengeStartAtText}
            challengeVideoCheck={challengeVideoCheck}
            videoMetaHint={challengeVideoMetaHint}
            onOpenVideo={openVideo}
            capabilities={capabilities}
            dateSet={dateSet}
            onDateSetChange={setDateSet}
            challengeFilmer={challengeFilmer}
            onChallengeFilmerChange={setChallengeFilmer}
            allPeople={allPeople}
            hasValidSpot={hasValidSpot}
            submitError={submitError}
            onClearError={() => setSubmitError(null)}
            showSkoolFallback={showSkoolFallback}
            copiedSkool={copiedSkool}
            onCopySkoolPost={() => void handleCopySkoolPost()}
            isSubmitting={isSubmitting}
            onUploadingChange={setIsVideoUploading}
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
