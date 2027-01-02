import React, { useState, useMemo, useEffect, useRef, useDeferredValue, useCallback } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import {
  Search,
  MapPin,
  User,
  Users,
  Building2,
  Waypoints,
  ChevronRight,
  Clock,
  Pin,
  ArrowLeftRight,
  X,
  Home,
  Trophy,
  Award,
  Plus,
  Check,
  Compass,
} from "lucide-react";
import { useDataStore } from "../../store/useDataStore";
import { useAppStore, RecentSearchItem } from "../../store/useAppStore";
import {
  useSessionQueueStore,
  useQueueCapToast,
} from "../../store/useSessionQueueStore";
import { useAppNavigation, useURLState } from "../../hooks/useDerivedData";
import {
  useModalBehavior,
  hasActiveModalHistorySlot,
} from "../../hooks/useModalBehavior";
import {
  prefetchPlayerDetail,
  cancelPrefetchPlayerDetail,
  prefetchChallengeDetail,
  cancelPrefetchChallengeDetail,
} from "../../hooks/useASRData";
import {
  cn,
  computeRatingUpgradeMetrics,
  createSlug,
  getCombinedFlags,
  normalizeForSearch,
  getSkillRating,
  getSkillTierConfig,
  matchesPlayerIdentity,
} from "../../lib/asr-utils";
import {
  buildSearchLocations,
  extractPlayerClearedSkills,
} from "../../lib/asr-snapshot";
import {
  classifyCoordsToWorldRegion,
  loadCoarseHomeAnchor,
  resolveRegionalWorldView,
} from "../views/map/map-utils";
import { PlayerProfile, SearchLocationItem, SkillData } from "../../types";
import { ASREmptyState } from "./ASREmptyState";

/** Lower score = stronger match: exact (0) > startsWith (1) > word boundary (2) > substring (3) */
function rankSearchMatch(rawLabel: string, normQuery: string): number {
  const norm = normalizeForSearch(rawLabel);
  if (!norm || !normQuery) return 3;
  if (norm === normQuery) return 0;
  if (norm.startsWith(normQuery)) return 1;
  if (norm.includes(` ${normQuery}`)) return 2;
  return 3;
}

/** Single-letter queries match word prefixes on the entity's primary name to eliminate substring noise */
function matchesSingleCharPrefix(rawLabel: string, singleCharQuery: string): boolean {
  const norm = normalizeForSearch(rawLabel);
  if (!norm || !singleCharQuery) return false;
  return norm
    .split(/\s+/)
    .some((word) => word.startsWith(singleCharQuery));
}

interface SecondaryAction {
  id: string;
  label: string;
  active?: boolean;
  icon: React.ReactNode;
  onClick: () => void;
}

interface CommandItem {
  id: string;
  section: string;
  label: string;
  flag?: string;
  meta?: string;
  icon: React.ReactNode;
  accentHex?: string;
  onSelect: () => void;
  onPrefetch?: () => void;
  onCancelPrefetch?: () => void;
  onMapJump?: () => void;
  mapJumpLabel?: string;
  secondaryActions?: SecondaryAction[];
}

export const ASRGlobalSearch = React.memo(({ theme }: { theme: "light" | "dark" }) => {
  const isOpen = useAppStore((s) => s.isSearchOpen);
  const setIsOpen = useAppStore((s) => s.setIsSearchOpen);
  const pinnedPlayerKey = useAppStore((s) => s.pinnedPlayerKey);
  const setPinnedPlayerKey = useAppStore((s) => s.setPinnedPlayerKey);
  const recentSearchItems = useAppStore((s) => s.recentSearchItems);
  const addRecentSearchItem = useAppStore((s) => s.addRecentSearchItem);
  const clearRecentSearches = useAppStore((s) => s.clearRecentSearches);
  const openSubmitModal = useAppStore((s) => s.openSubmitModal);
  const userLocation = useAppStore((s) => s.userLocation);
  const setActiveSkillId = useAppStore((s) => s.setActiveSkillId);
  const setMapViewport = useAppStore((s) => s.setMapViewport);
  const queuedNames = useSessionQueueStore((s) => s.queuedNames);
  const maxQueueItems = useSessionQueueStore((s) => s.maxItems);
  const toggleChallengeInQueue = useSessionQueueStore((s) => s.toggleChallenge);
  const showQueueCapNotice = useQueueCapToast();
  const queuedChallengeSet = useMemo(
    () => new Set(queuedNames.map((n) => String(n || "").trim().toUpperCase())),
    [queuedNames],
  );

  const masterSkillList = useDataStore((s) => s.masterSkillList);
  const atPerfs = useDataStore((s) => s.atPerfs);
  const lbAT = useDataStore((s) => s.lbAT);
  const cMet = useDataStore((s) => s.cMet);
  const playerList_M_AT = useDataStore((s) => s.playerList_M_AT);
  const playerList_F_AT = useDataStore((s) => s.playerList_F_AT);
  const playerList_M_2026 = useDataStore((s) => s.playerList_M_2026);
  const playerList_F_2026 = useDataStore((s) => s.playerList_F_2026);
  const settersList = useDataStore((s) => s.settersList);
  const teamList_gyms_AT = useDataStore((s) => s.teamList_gyms_AT);
  const teamList_teams_AT = useDataStore((s) => s.teamList_teams_AT);
  const teamList_gyms_2026 = useDataStore((s) => s.teamList_gyms_2026);
  const teamList_teams_2026 = useDataStore((s) => s.teamList_teams_2026);
  const precomputedLocations = useDataStore((s) => s.searchLocations);

  const { eventType } = useURLState();
  const { navigateToEntity } = useAppNavigation();
  const navigate = useNavigate();
  const location = useLocation();

  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [activeIndex, setActiveIndex] = useState(0);

  const overlayRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const handleClose = useCallback(() => {
    setIsOpen(false);
    setQuery("");
    setActiveIndex(0);
  }, [setIsOpen]);

  const navigateFromSearch = useCallback(
    (to: string, navOptions?: { state?: Record<string, unknown>; replace?: boolean }) => {
      const replaceModalSlot = Boolean(navOptions?.replace) || hasActiveModalHistorySlot();
      handleClose();
      const currentFull = `${location.pathname}${location.search}`;
      if (!navOptions?.state && to === currentFull) {
        return;
      }
      navigate(to, { ...navOptions, replace: replaceModalSlot });
    },
    [handleClose, location.pathname, location.search, navigate],
  );

  useModalBehavior(isOpen, handleClose, dialogRef, { enableBackClose: true });

  // Shrink search dialog max-height above iOS/Android software keyboard via visualViewport
  useEffect(() => {
    if (!isOpen || typeof window === "undefined") return;
    const vv = window.visualViewport;
    const dialogEl = dialogRef.current;
    const initialOverlayEl = overlayRef.current;
    if (!vv) return;

    const syncViewportHeight = () => {
      const dialog = dialogRef.current;
      const overlay = overlayRef.current;
      if (!dialog) return;
      if (overlay) {
        const vvTop =
          (vv.scale ?? 1) <= 1.05 ? Math.max(0, Math.round(vv.offsetTop)) : 0;
        overlay.style.setProperty("--asr-search-vv-top", `${vvTop}px`);
      }
      const topOffset = dialog.getBoundingClientRect().top;
      const available = Math.max(
        140,
        Math.floor(vv.height + vv.offsetTop - topOffset - 10),
      );
      dialog.style.setProperty("--asr-search-max-h", `${available}px`);
    };

    syncViewportHeight();
    vv.addEventListener("resize", syncViewportHeight);
    vv.addEventListener("scroll", syncViewportHeight);
    window.addEventListener("resize", syncViewportHeight, { passive: true });
    return () => {
      vv.removeEventListener("resize", syncViewportHeight);
      vv.removeEventListener("scroll", syncViewportHeight);
      window.removeEventListener("resize", syncViewportHeight);
      dialogEl?.style.removeProperty("--asr-search-max-h");
      initialOverlayEl?.style.removeProperty("--asr-search-vv-top");
    };
  }, [isOpen]);

  // Focus input on open and always reset query/selection when closed via any trigger (Esc, Cmd/Ctrl+K, backdrop, nav)
  useEffect(() => {
    if (isOpen) {
      setActiveIndex(0);
      const t = window.setTimeout(() => {
        inputRef.current?.focus();
      }, 20);
      return () => window.clearTimeout(t);
    }
    setQuery("");
    setActiveIndex(0);
  }, [isOpen]);

  const allPlayers = useMemo<PlayerProfile[]>(() => {
    const seen = new Set<string>();
    const out: PlayerProfile[] = [];
    const primaryPool =
      eventType === "2026"
        ? [...playerList_M_2026, ...playerList_F_2026, ...playerList_M_AT, ...playerList_F_AT]
        : [...playerList_M_AT, ...playerList_F_AT];
    for (const p of primaryPool) {
      if (!p || p.isDivider) continue;
      const key = p.pKey || p.name;
      if (key && !seen.has(key)) {
        seen.add(key);
        out.push(p);
      }
    }
    return out;
  }, [eventType, playerList_M_AT, playerList_F_AT, playerList_M_2026, playerList_F_2026]);

  const pinnedPlayer = useMemo(() => {
    if (!pinnedPlayerKey) return null;
    return allPlayers.find((p) => matchesPlayerIdentity(p, pinnedPlayerKey)) || null;
  }, [pinnedPlayerKey, allPlayers]);

  const locationsList = useMemo<SearchLocationItem[]>(() => {
    if (precomputedLocations && precomputedLocations.length > 0) {
      return precomputedLocations;
    }
    return buildSearchLocations(masterSkillList);
  }, [masterSkillList, precomputedLocations]);

  const selectEntity = useCallback(
    (
      type:
        | "player"
        | "challenge"
        | "setter"
        | "gym"
        | "team"
        | "region"
        | "location",
      data: Record<string, unknown>,
      recentMeta?: RecentSearchItem,
    ) => {
      if (recentMeta) {
        addRecentSearchItem(recentMeta);
      }
      handleClose();
      navigateToEntity(type, data);
    },
    [addRecentSearchItem, handleClose, navigateToEntity],
  );

  const jumpToChallengeOnMap = useCallback(
    (c: SkillData) => {
      addRecentSearchItem({
        type: "challenge",
        name: c.name,
        flag: c.flag,
      });
      if (c.parsedCoords && c.parsedCoords.length === 2) {
        setMapViewport({
          center: [c.parsedCoords[0], c.parsedCoords[1]],
          zoom: 16.5,
        });
      }
      setActiveSkillId(c.name);
      const evSuffix = eventType === "2026" ? "&eventType=2026" : "";
      navigateFromSearch(`/challenges?q=${encodeURIComponent(c.name)}${evSuffix}`);
    },
    [addRecentSearchItem, setMapViewport, setActiveSkillId, eventType, navigateFromSearch],
  );

  const buildChallengeCircuitAction = useCallback(
    (challengeName: string): SecondaryAction => {
      const upper = String(challengeName || "").trim().toUpperCase();
      const isQueued = Boolean(upper && queuedChallengeSet.has(upper));
      return {
        id: `circuit-${upper}`,
        label: isQueued
          ? `Remove ${challengeName} from session circuit`
          : `Add ${challengeName} to session circuit`,
        active: isQueued,
        icon: isQueued ? <Check size={15} strokeWidth={2.5} /> : <Plus size={15} />,
        onClick: () => {
          toggleChallengeInQueue(challengeName);
        },
      };
    },
    [queuedChallengeSet, toggleChallengeInQueue],
  );

  const items = useMemo<CommandItem[]>(() => {
    const trimmed = deferredQuery.trim();
    const out: CommandItem[] = [];

    if (trimmed.length < 1) {
      // 1. Pinned Player + 1-Tap Unsent Upgrade Radar
      if (pinnedPlayer) {
        const pKey = String(pinnedPlayer.pKey || pinnedPlayer.name || "");
        out.push({
          id: `pinned-${pKey}`,
          section: "Pinned Profile",
          label: pinnedPlayer.name,
          flag: getCombinedFlags(pinnedPlayer).trim() || undefined,
          meta: `${pinnedPlayer.rating ? Number(pinnedPlayer.rating).toFixed(2) : "0.00"} Rating / ${pinnedPlayer.challenges || 0} Challenges`,
          icon: <Pin size={15} className="text-blue-500" />,
          onPrefetch: () => {
            if (pKey) prefetchPlayerDetail(pKey);
          },
          onCancelPrefetch: cancelPrefetchPlayerDetail,
          onSelect: () =>
            selectEntity(
              "player",
              pinnedPlayer as unknown as Record<string, unknown>,
              {
                type: "player",
                name: pinnedPlayer.name,
                pKey: pinnedPlayer.pKey,
                flag: pinnedPlayer.flag,
              },
            ),
        });
        out.push({
          id: `pinned-radar-${pKey}`,
          section: "Pinned Profile",
          label: "Scout unsent challenges on map",
          meta: `Filter map to ${pinnedPlayer.name}'s unsent challenges`,
          icon: <Compass size={15} className="text-blue-500" />,
          onSelect: () => {
            navigateFromSearch(
              eventType === "2026"
                ? "/challenges?unsent=1&eventType=2026"
                : "/challenges?unsent=1",
            );
          },
        });
      }

      // 2. Recent Searches
      recentSearchItems.forEach((recent, idx) => {
        const recentChallenge =
          recent.type === "challenge"
            ? masterSkillList.find((c) => c.name === recent.name)
            : undefined;
        const rcRating = recentChallenge ? getSkillRating(recentChallenge) : 0;
        const rcTier = recentChallenge ? getSkillTierConfig(rcRating) : null;
        const rcSends = recentChallenge ? recentChallenge.totalAllTimeRuns || 0 : 0;

        const recentPlayer =
          recent.type === "player"
            ? allPlayers.find(
                (p) => (recent.pKey && p.pKey === recent.pKey) || p.name === recent.name,
              )
            : undefined;
        const recentSetter =
          recent.type === "setter"
            ? settersList.find((s) => s.name === recent.name)
            : undefined;
        const recentFlag = (
          recentChallenge
            ? getCombinedFlags(recentChallenge)
            : recentPlayer
              ? getCombinedFlags(recentPlayer)
              : recentSetter
                ? getCombinedFlags(recentSetter as unknown as Record<string, unknown>)
                : recent.flag || ""
        ).trim();

        out.push({
          id: `recent-${idx}-${recent.type}-${recent.name}`,
          section: "Recent",
          label: recent.name,
          flag: recentFlag || undefined,
          meta:
            recent.type === "challenge"
              ? recentChallenge
                ? `${rcRating > 0 ? `LVL ${Math.round(rcRating)}` : "UNRATED"} / ${rcSends} ${rcSends === 1 ? "send" : "sends"}`
                : "CHALLENGE"
              : recent.type.toUpperCase(),
          icon:
            recent.type === "challenge" ? (
              <MapPin
                size={15}
                style={rcTier ? { color: rcTier.pinHex } : undefined}
                className={rcTier ? undefined : "opacity-75 group-hover:text-blue-500 transition-colors"}
              />
            ) : (
              <Clock size={15} className="opacity-55" />
            ),
          ...(recentChallenge
            ? {
                secondaryActions: [buildChallengeCircuitAction(recentChallenge.name)],
                mapJumpLabel: `Fly to ${recentChallenge.name} on map`,
                onMapJump: () => jumpToChallengeOnMap(recentChallenge),
              }
            : {}),
          onSelect: () => {
            if (recent.type === "player") {
              selectEntity(
                "player",
                (recentPlayer as unknown as Record<string, unknown>) || {
                  name: recent.name,
                  pKey: recent.pKey,
                },
              );
            } else if (recent.type === "challenge") {
              selectEntity(
                "challenge",
                (recentChallenge as unknown as Record<string, unknown>) || {
                  name: recent.name,
                },
              );
            } else if (recent.type === "setter") {
              const found = settersList.find((s) => s.name === recent.name);
              selectEntity(
                "setter",
                (found as unknown as Record<string, unknown>) || { name: recent.name },
              );
            } else if (recent.type === "gym") {
              selectEntity("gym", { name: recent.name, category: "gyms" });
            } else if (recent.type === "team") {
              selectEntity("team", { name: recent.name, category: "teams" });
            } else if (recent.type === "region") {
              const found = locationsList.find((l) => l.name === recent.name);
              selectEntity(
                "region",
                (found as unknown as Record<string, unknown>) || {
                  name: recent.name,
                  flag: recent.flag || "",
                },
              );
            }
          },
        });
      });

      // 3. Quick Jumps
      const eventSuffix = eventType === "2026" ? "eventType=2026" : "";
      const jumps: CommandItem[] = [
        {
          id: "jump-home",
          section: "Quick Jumps",
          label: "Home",
          meta: "Daily spotlight & live ticker",
          icon: <Home size={15} className="opacity-65" />,
          onSelect: () => {
            navigateFromSearch("/");
          },
        },
        {
          id: "jump-challenges",
          section: "Quick Jumps",
          label: "Map",
          meta: `${masterSkillList.filter((c) => !c.isDivider).length} outdoor challenges`,
          icon: <MapPin size={15} className="opacity-65" />,
          onSelect: () => {
            navigateFromSearch(eventSuffix ? `/challenges?${eventSuffix}` : "/challenges");
          },
        },
        {
          id: "jump-rankings",
          section: "Quick Jumps",
          label: "Stats",
          meta: "Players, setters, teams & Hall of Fame",
          icon: <Trophy size={15} className="opacity-65" />,
          onSelect: () => {
            navigateFromSearch(eventSuffix ? `/rankings?${eventSuffix}` : "/rankings");
          },
        },
        {
          id: "jump-setters",
          section: "Quick Jumps",
          label: "Setters",
          meta: `${(settersList || []).filter((s) => !s.isDivider).length} credited setters by impact`,
          icon: <Waypoints size={15} className="opacity-65" />,
          onSelect: () => {
            navigateFromSearch("/rankings?mode=setters");
          },
        },
        {
          id: "jump-hof",
          section: "Quick Jumps",
          label: "HOF",
          meta: "All-time milestones & records",
          icon: <Award size={15} className="opacity-65" />,
          onSelect: () => {
            navigateFromSearch("/rankings?mode=hof");
          },
        },
        {
          id: "jump-submit",
          section: "Quick Jumps",
          label: "Submit",
          meta: "Raw video proof & Apex Skool audit",
          icon: <Plus size={15} className="text-blue-500" />,
          onSelect: () => {
            handleClose();
            openSubmitModal(null);
          },
        },
      ];
      out.push(...jumps);

      // 4. Smart Challenge Suggestions (Pinned Upgrade Targets -> Local Region -> Popular)
      const validChallenges = (masterSkillList || []).filter(
        (c) => c && !c.isDivider && c.name,
      );
      if (validChallenges.length > 0) {
        let suggestedChallenges: typeof validChallenges = [];
        let sectionTitle = "Popular Challenges";

        if (pinnedPlayer?.pKey) {
          const { cleared, scores } = extractPlayerClearedSkills(
            pinnedPlayer.pKey,
            atPerfs,
            lbAT,
            cMet,
          );
          if (scores.length > 0 || cleared.size > 0) {
            const upgrade = computeRatingUpgradeMetrics(scores);
            const upgradeTargets = validChallenges
              .filter((c) => {
                const upper = c.name.toUpperCase();
                if (cleared.has(upper)) return false;
                const r = Math.round(getSkillRating(c));
                return r >= upgrade.minLvlToRaiseRating && upgrade.simulateNewSendDelta(r) > 0;
              })
              .sort(
                (a, b) =>
                  (b.totalAllTimeRuns || 0) - (a.totalAllTimeRuns || 0) ||
                  getSkillRating(a) - getSkillRating(b),
              )
              .slice(0, 4);
            if (upgradeTargets.length > 0) {
              suggestedChallenges = upgradeTargets;
              sectionTitle = "Upgrade Targets";
            }
          }
        }

        if (suggestedChallenges.length === 0) {
          const userRegion = resolveRegionalWorldView({
            userLocation: userLocation ?? loadCoarseHomeAnchor(),
          }).regionId;
          const regional = validChallenges
            .filter(
              (c) =>
                c.parsedCoords &&
                classifyCoordsToWorldRegion(c.parsedCoords) === userRegion,
            )
            .sort((a, b) => (b.totalAllTimeRuns || 0) - (a.totalAllTimeRuns || 0))
            .slice(0, 4);
          if (regional.length >= 2) {
            suggestedChallenges = regional;
            sectionTitle = "Local Challenges";
          } else {
            suggestedChallenges = [...validChallenges]
              .sort((a, b) => (b.totalAllTimeRuns || 0) - (a.totalAllTimeRuns || 0))
              .slice(0, 4);
          }
        }

        suggestedChallenges.forEach((c) => {
          const rating = getSkillRating(c);
          const tier = getSkillTierConfig(rating);
          const sends = c.totalAllTimeRuns || 0;
          out.push({
            id: `suggested-challenge-${c.name}`,
            section: sectionTitle,
            label: c.name,
            flag: getCombinedFlags(c).trim() || undefined,
            meta: `${rating > 0 ? `LVL ${Math.round(rating)}` : "UNRATED"} / ${sends} ${sends === 1 ? "send" : "sends"}`,
            icon: <MapPin size={15} style={{ color: tier.pinHex }} />,
            accentHex: tier.pinHex,
            onPrefetch: () => prefetchChallengeDetail(c.name),
            onCancelPrefetch: cancelPrefetchChallengeDetail,
            secondaryActions: [buildChallengeCircuitAction(c.name)],
            mapJumpLabel: `Fly to ${c.name} on map`,
            onMapJump: () => jumpToChallengeOnMap(c),
            onSelect: () =>
              selectEntity("challenge", c as unknown as Record<string, unknown>, {
                type: "challenge",
                name: c.name,
                flag: c.flag,
              }),
          });
        });
      }

      return out;
    }

    const q = normalizeForSearch(trimmed);
    const isSingleChar = q.length === 1;
    const terms = q.split(/[\s,]+/).filter(Boolean);

    // 1. Challenges (relevance-first, then sends)
    const allMatchedChallenges = masterSkillList
      .filter((c) => {
        if (!c || c.isDivider) return false;
        if (isSingleChar) return matchesSingleCharPrefix(c.name || "", q);
        const key =
          c.searchKey ||
          normalizeForSearch(`${c.name} ${c.city} ${c.stateProv} ${c.country}`);
        return terms.every((t) => key.includes(t));
      })
      .sort((a, b) => {
        const rel = rankSearchMatch(a.name || "", q) - rankSearchMatch(b.name || "", q);
        if (rel !== 0) return rel;
        return (b.totalAllTimeRuns || 0) - (a.totalAllTimeRuns || 0);
      });

    allMatchedChallenges.slice(0, 8).forEach((c) => {
      const rating = getSkillRating(c);
      const tier = getSkillTierConfig(rating);
      const sends = c.totalAllTimeRuns || 0;
      out.push({
        id: `challenge-${c.name}`,
        section: "Challenges",
        label: c.name,
        flag: getCombinedFlags(c).trim() || undefined,
        meta: `${rating > 0 ? `LVL ${Math.round(rating)}` : "UNRATED"} / ${sends} ${sends === 1 ? "send" : "sends"}`,
        icon: <MapPin size={15} style={{ color: tier.pinHex }} />,
        accentHex: tier.pinHex,
        onPrefetch: () => prefetchChallengeDetail(c.name),
        onCancelPrefetch: cancelPrefetchChallengeDetail,
        secondaryActions: [buildChallengeCircuitAction(c.name)],
        mapJumpLabel: `Fly to ${c.name} on map`,
        onMapJump: () => jumpToChallengeOnMap(c),
        onSelect: () =>
          selectEntity("challenge", c as unknown as Record<string, unknown>, {
            type: "challenge",
            name: c.name,
            flag: c.flag,
          }),
      });
    });

    if (allMatchedChallenges.length > 8) {
      out.push({
        id: `challenges-overflow-${q}`,
        section: "Challenges",
        label: `View all ${allMatchedChallenges.length} matching challenges on map`,
        meta: `Filter map by "${trimmed}"`,
        icon: <Compass size={15} className="text-blue-500" />,
        onSelect: () => {
          navigateFromSearch(
            `/challenges?q=${encodeURIComponent(trimmed)}${eventType === "2026" ? "&eventType=2026" : ""}`,
          );
        },
      });
    }

    // 2. Players (relevance-first, then Rating)
    const allMatchedPlayers = allPlayers
      .filter((p) => {
        if (isSingleChar) return matchesSingleCharPrefix(p.name || "", q);
        const teamNames = Array.isArray(p.teams)
          ? p.teams
              .map((t) => (typeof t === "string" ? t : (t as { name?: string })?.name || ""))
              .join(" ")
          : "";
        const key =
          p.searchKey ||
          normalizeForSearch(
            `${p.name} ${p.igHandle || ""} ${teamNames} ${p.location || ""} ${p.homeGym || ""}`,
          );
        return terms.every((t) => key.includes(t));
      })
      .sort((a, b) => {
        const rel = rankSearchMatch(a.name || "", q) - rankSearchMatch(b.name || "", q);
        if (rel !== 0) return rel;
        return (b.rating || 0) - (a.rating || 0);
      });

    allMatchedPlayers.slice(0, 8).forEach((p) => {
      const pKey = String(p.pKey || p.name || "");
      const isRowPinned = Boolean(
        pinnedPlayerKey && matchesPlayerIdentity(p, pinnedPlayerKey),
      );
      out.push({
        id: `player-${pKey}`,
        section: "Players",
        label: p.name,
        flag: getCombinedFlags(p).trim() || undefined,
        meta: `${Number(p.rating || 0).toFixed(2)} Rating / ${p.sends || 0} ${(p.sends || 0) === 1 ? "send" : "sends"}`,
        icon: isRowPinned ? (
          <Pin size={15} className="text-blue-500 fill-current" />
        ) : (
          <User size={15} className="opacity-65" />
        ),
        onPrefetch: () => {
          if (pKey) prefetchPlayerDetail(pKey);
        },
        onCancelPrefetch: cancelPrefetchPlayerDetail,
        secondaryActions: [
          {
            id: `pin-${pKey}`,
            label: isRowPinned ? `Unpin ${p.name}` : `Pin ${p.name}`,
            active: isRowPinned,
            icon: (
              <Pin
                size={15}
                className={isRowPinned ? "fill-current" : undefined}
              />
            ),
            onClick: () => {
              setPinnedPlayerKey(
                isRowPinned ? null : pKey,
                p.gender === "F" ? "F" : "M",
              );
            },
          },
          {
            id: `compare-${pKey}`,
            label:
              pinnedPlayer && !isRowPinned
                ? `Compare ${pinnedPlayer.name} vs ${p.name}`
                : `Compare ${p.name}`,
            icon: <ArrowLeftRight size={15} />,
            onClick: () => {
              addRecentSearchItem({
                type: "player",
                name: p.name,
                pKey: p.pKey,
                flag: p.flag,
              });
              const replaceSlot =
                Boolean(location.state?.backgroundLocation) || hasActiveModalHistorySlot();
              handleClose();
              let rootBg = location;
              while (
                rootBg.state &&
                (rootBg.state as { backgroundLocation?: typeof location }).backgroundLocation
              ) {
                rootBg = (rootBg.state as { backgroundLocation: typeof location })
                  .backgroundLocation;
              }
              const evSuffix = eventType === "2026" ? "&eventType=2026" : "";
              const targetSlug = encodeURIComponent(createSlug(p.name));
              if (pinnedPlayer && !isRowPinned) {
                const baseSlug = encodeURIComponent(
                  createSlug(pinnedPlayer.name),
                );
                navigate(`/players/${baseSlug}?compare=${targetSlug}${evSuffix}`, {
                  state: {
                    backgroundLocation: rootBg,
                    customIdx: (location.state?.customIdx || 0) + 1,
                  },
                  replace: replaceSlot,
                });
              } else {
                navigate(`/players/${targetSlug}?compare=open${evSuffix}`, {
                  state: {
                    backgroundLocation: rootBg,
                    customIdx: (location.state?.customIdx || 0) + 1,
                  },
                  replace: replaceSlot,
                });
              }
            },
          },
        ],
        onSelect: () =>
          selectEntity("player", p as unknown as Record<string, unknown>, {
            type: "player",
            name: p.name,
            pKey: p.pKey,
            flag: p.flag,
          }),
      });
    });

    if (allMatchedPlayers.length > 8) {
      out.push({
        id: `players-overflow-${q}`,
        section: "Players",
        label: `View all ${allMatchedPlayers.length} matching players in rankings`,
        meta: `Filter rankings by "${trimmed}"`,
        icon: <Users size={15} className="text-blue-500" />,
        onSelect: () => {
          navigateFromSearch(
            `/rankings?q=${encodeURIComponent(trimmed)}${eventType === "2026" ? "&eventType=2026" : ""}`,
          );
        },
      });
    }

    // 3. Setters (relevance-first, then impact)
    const matchedSetters = (settersList || [])
      .filter((s) => {
        if (!s || s.isDivider) return false;
        if (isSingleChar) return matchesSingleCharPrefix(s.name || "", q);
        const key =
          s.searchKey ||
          normalizeForSearch(
            `${s.name} ${s.igHandle || ""} ${s.location || ""} ${s.homeGym || ""}`,
          );
        return terms.every((t) => key.includes(t));
      })
      .sort((a, b) => {
        const rel = rankSearchMatch(a.name || "", q) - rankSearchMatch(b.name || "", q);
        if (rel !== 0) return rel;
        return (b.impact || 0) - (a.impact || 0);
      })
      .slice(0, 5);

    matchedSetters.forEach((s) => {
      const setterFlag = getCombinedFlags(
        s as unknown as Record<string, unknown>,
      ).trim();
      out.push({
        id: `setter-${s.name}`,
        section: "Setters",
        label: s.name,
        flag: setterFlag || undefined,
        meta: `${s.sets || 0} ${(s.sets || 0) === 1 ? "set" : "sets"} / ${s.impact || 0} impact`,
        icon: <Waypoints size={15} className="opacity-65" />,
        onPrefetch: () => {
          if (s.name) prefetchPlayerDetail(s.name);
        },
        onCancelPrefetch: cancelPrefetchPlayerDetail,
        onSelect: () =>
          selectEntity("setter", s as unknown as Record<string, unknown>, {
            type: "setter",
            name: s.name,
            ...(setterFlag ? { flag: setterFlag } : {}),
          }),
      });
    });

    // 4. Gyms & Teams (relevance-first, then pts)
    const gymsArr =
      (eventType === "2026" && teamList_gyms_2026?.length
        ? teamList_gyms_2026
        : teamList_gyms_AT) || [];
    const teamsArr =
      (eventType === "2026" && teamList_teams_2026?.length
        ? teamList_teams_2026
        : teamList_teams_AT) || [];

    gymsArr
      .filter((g) =>
        isSingleChar
          ? matchesSingleCharPrefix(g.name || "", q)
          : terms.every((t) =>
              (g.searchKey || normalizeForSearch(g.name)).includes(t),
            ),
      )
      .sort((a, b) => {
        const rel = rankSearchMatch(a.name || "", q) - rankSearchMatch(b.name || "", q);
        if (rel !== 0) return rel;
        return (b.pts || 0) - (a.pts || 0);
      })
      .slice(0, 5)
      .forEach((g) => {
        out.push({
          id: `gym-${g.name}`,
          section: "Gyms",
          label: g.name,
          meta: `${Number(g.pts || 0).toFixed(2)} pts`,
          icon: <Building2 size={15} className="opacity-65" />,
          onSelect: () =>
            selectEntity(
              "gym",
              { ...(g as unknown as Record<string, unknown>), category: "gyms" },
              { type: "gym", name: g.name },
            ),
        });
      });

    teamsArr
      .filter((t) =>
        isSingleChar
          ? matchesSingleCharPrefix(t.name || "", q)
          : terms.every((term) =>
              (t.searchKey || normalizeForSearch(t.name)).includes(term),
            ),
      )
      .sort((a, b) => {
        const rel = rankSearchMatch(a.name || "", q) - rankSearchMatch(b.name || "", q);
        if (rel !== 0) return rel;
        return (b.pts || 0) - (a.pts || 0);
      })
      .slice(0, 5)
      .forEach((t) => {
        out.push({
          id: `team-${t.name}`,
          section: "Teams",
          label: t.name,
          meta: `${Number(t.pts || 0).toFixed(2)} pts`,
          icon: <Users size={15} className="opacity-65" />,
          onSelect: () =>
            selectEntity(
              "team",
              { ...(t as unknown as Record<string, unknown>), category: "teams" },
              { type: "team", name: t.name },
            ),
        });
      });

    // 5. Regions (relevance-first, then count, plus 1-tap Map jump)
    locationsList
      .filter((l) =>
        isSingleChar
          ? matchesSingleCharPrefix(l.name || "", q)
          : terms.every((t) =>
              (l.normName || normalizeForSearch(l.name)).includes(t),
            ),
      )
      .sort((a, b) => {
        const rel = rankSearchMatch(a.name || "", q) - rankSearchMatch(b.name || "", q);
        if (rel !== 0) return rel;
        return (b.count || 0) - (a.count || 0);
      })
      .slice(0, 5)
      .forEach((l) => {
        const mapParams = new URLSearchParams();
        const cityVal =
          l.city || (l.name.includes(",") ? l.name.split(",")[0].trim() : "");
        const countryVal =
          l.country ||
          (l.name.includes(",")
            ? l.name.split(",").slice(1).join(",").trim()
            : l.name.trim());
        if (cityVal) mapParams.set("city", cityVal.toUpperCase());
        if (countryVal) mapParams.set("country", countryVal.toUpperCase());
        if (eventType === "2026") mapParams.set("eventType", "2026");
        out.push({
          id: `loc-${l.name}`,
          section: "Regions",
          label: l.name,
          meta: `${l.count} ${l.count === 1 ? "challenge" : "challenges"}`,
          icon: <span className="text-sm leading-none">{l.flag}</span>,
          mapJumpLabel: `View ${l.name} on map`,
          onMapJump: () => {
            navigateFromSearch(`/challenges?${mapParams.toString()}`);
          },
          onSelect: () =>
            selectEntity("region", l as unknown as Record<string, unknown>, {
              type: "region",
              name: l.name,
              flag: l.flag,
            }),
        });
      });

    return out;
  }, [
    deferredQuery,
    pinnedPlayer,
    pinnedPlayerKey,
    setPinnedPlayerKey,
    addRecentSearchItem,
    recentSearchItems,
    allPlayers,
    masterSkillList,
    atPerfs,
    lbAT,
    cMet,
    userLocation,
    settersList,
    teamList_gyms_AT,
    teamList_teams_AT,
    teamList_gyms_2026,
    teamList_teams_2026,
    eventType,
    locationsList,
    selectEntity,
    jumpToChallengeOnMap,
    buildChallengeCircuitAction,
    handleClose,
    navigateFromSearch,
    navigate,
    location,
    openSubmitModal,
  ]);

  const navViaKeyboardRef = useRef(false);

  useEffect(() => {
    navViaKeyboardRef.current = false;
    setActiveIndex(0);
  }, [deferredQuery]);

  const handleDialogKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key === "Escape" && query.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      setQuery("");
      setActiveIndex(0);
      inputRef.current?.focus();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape" && query.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      setQuery("");
      setActiveIndex(0);
      return;
    }
    if (items.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      navViaKeyboardRef.current = true;
      setActiveIndex((prev) => (prev + 1) % items.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      navViaKeyboardRef.current = true;
      setActiveIndex((prev) => (prev - 1 + items.length) % items.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const chosen = items[activeIndex];
      if (!chosen) return;
      if ((e.metaKey || e.ctrlKey) && chosen.onMapJump) {
        chosen.onMapJump();
      } else {
        chosen.onSelect();
      }
    }
  };

  useEffect(() => {
    const activeItem = items[activeIndex];
    const prefetchTimer = window.setTimeout(() => {
      activeItem?.onPrefetch?.();
    }, 120);
    if (navViaKeyboardRef.current) {
      navViaKeyboardRef.current = false;
      const activeEl = listRef.current?.querySelector<HTMLElement>(`[data-cmd-idx="${activeIndex}"]`);
      activeEl?.scrollIntoView({ block: "nearest" });
    }
    return () => {
      window.clearTimeout(prefetchTimer);
      activeItem?.onCancelPrefetch?.();
    };
  }, [activeIndex, items]);

  // Group items by section while preserving flat index
  const grouped = useMemo(() => {
    const sections: Array<{ name: string; rows: Array<{ item: CommandItem; flatIndex: number }> }> = [];
    const map = new Map<string, Array<{ item: CommandItem; flatIndex: number }>>();
    items.forEach((item, flatIndex) => {
      if (!map.has(item.section)) {
        const arr: Array<{ item: CommandItem; flatIndex: number }> = [];
        map.set(item.section, arr);
        sections.push({ name: item.section, rows: arr });
      }
      map.get(item.section)!.push({ item, flatIndex });
    });
    return sections;
  }, [items]);

  if (!isOpen) return null;

  const activeOptionId = items[activeIndex] ? `asr-cmd-opt-${activeIndex}` : undefined;

  const modalNode = (
    <div
      ref={overlayRef}
      className="fixed inset-0 z-[150] flex items-start justify-center pt-[calc(var(--asr-search-vv-top,0px)+max(12px,calc(var(--safe-top)+8px)))] sm:pt-[calc(var(--asr-search-vv-top,0px)+12vh)] [@media(max-height:520px)]:pt-[calc(var(--asr-search-vv-top,0px)+10px)] px-3 sm:px-6 pointer-events-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Global Search"
    >
      <div
        data-asr-no-page-zoom="true"
        className="absolute inset-0 bg-black/70 sm:backdrop-blur-sm touch-none asr-backdrop-in"
        onClick={handleClose}
        aria-hidden="true"
      />

      <div
        ref={dialogRef}
        tabIndex={-1}
        onKeyDown={handleDialogKeyDown}
        className={cn(
          "relative w-full max-w-xl rounded-2xl border shadow-2xl overflow-hidden flex flex-col max-h-[min(78dvh,var(--asr-search-max-h,78dvh))] outline-none asr-dialog-in",
          theme === "dark"
            ? "bg-[#050507] border-white/[0.1] text-zinc-100"
            : "bg-white border-black/[0.1] text-zinc-900",
        )}
      >
        {/* Search Input Row */}
        <div
          data-asr-no-page-zoom="true"
          className={cn(
            "flex items-center gap-3 px-4 sm:px-5 py-3.5 border-b shrink-0 touch-none",
            theme === "dark" ? "border-white/[0.08]" : "border-black/[0.08]",
          )}
        >
          <Search size={18} className="text-blue-500 shrink-0" strokeWidth={2.5} />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="asr-global-search-listbox"
            aria-activedescendant={activeOptionId}
            aria-autocomplete="list"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="search Apex Skill Run..."
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            className={cn(
              "flex-1 bg-transparent outline-none text-[16px] font-medium placeholder:opacity-50",
              theme === "dark" ? "text-white" : "text-zinc-900",
            )}
          />
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              aria-label="Clear search query"
              className={cn(
                "min-w-[44px] min-h-[44px] -mr-1.5 rounded-xl flex items-center justify-center transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer",
                theme === "dark" ? "text-zinc-400 hover:bg-white/10" : "text-zinc-500 hover:bg-black/5",
              )}
            >
              <X size={17} />
            </button>
          ) : (
            <button
              type="button"
              onClick={handleClose}
              aria-label="Close search"
              className={cn(
                "sm:[@media(pointer:fine)]:hidden min-w-[44px] min-h-[44px] -mr-1.5 rounded-xl flex items-center justify-center transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer",
                theme === "dark"
                  ? "text-zinc-400 hover:bg-white/10"
                  : "text-zinc-500 hover:bg-black/5",
              )}
            >
              <X size={17} />
            </button>
          )}
        </div>

        {showQueueCapNotice && (
          <div
            role="status"
            aria-live="polite"
            className={cn(
              "px-4 sm:px-5 py-2 border-b font-mono text-[11px] font-bold uppercase tracking-wider shrink-0",
              theme === "dark"
                ? "bg-amber-500/12 border-amber-500/25 text-amber-300"
                : "bg-amber-50 border-amber-500/25 text-amber-800",
            )}
          >
            Session Circuit full ({maxQueueItems}/{maxQueueItems}) — remove a challenge to add another
          </div>
        )}

        {/* Results Body */}
        <div
          id="asr-global-search-listbox"
          role="listbox"
          aria-label="Search results"
          ref={listRef}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-2 sm:p-3 space-y-3"
        >
          {grouped.length > 0 ? (
            grouped.map((sec) => (
              <div key={sec.name} role="group" aria-label={sec.name}>
                <div className="flex items-center justify-between px-3 py-1.5">
                  <span className="text-[10px] font-black uppercase tracking-widest text-zinc-500">
                    {sec.name}
                  </span>
                  {sec.name === "Recent" && recentSearchItems.length > 0 && (
                    <button
                      type="button"
                      onClick={clearRecentSearches}
                      className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 hover:text-blue-500 transition-colors cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <div className="space-y-0.5">
                  {sec.rows.map(({ item, flatIndex }) => {
                    const isActive = flatIndex === activeIndex;
                    return (
                      <div
                        key={item.id}
                        data-cmd-idx={flatIndex}
                        onMouseEnter={() => {
                          navViaKeyboardRef.current = false;
                          setActiveIndex(flatIndex);
                          item.onPrefetch?.();
                        }}
                        onMouseLeave={() => item.onCancelPrefetch?.()}
                        className={cn(
                          "relative w-full min-h-[44px] flex items-center rounded-xl transition-colors",
                          isActive
                            ? theme === "dark"
                              ? "bg-blue-500/18 text-white"
                              : "bg-blue-500/10 text-zinc-950"
                            : theme === "dark"
                              ? "text-zinc-200 hover:bg-white/[0.04]"
                              : "text-zinc-800 hover:bg-black/[0.04]",
                        )}
                      >
                        <button
                          id={`asr-cmd-opt-${flatIndex}`}
                          type="button"
                          role="option"
                          aria-selected={isActive}
                          onClick={item.onSelect}
                          className="flex-1 min-w-0 min-h-[44px] flex items-center gap-3 px-3 py-2 text-left rounded-xl cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                        >
                          <span className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 bg-current/[0.06]">
                            {item.icon}
                          </span>
                          <div className="flex-1 min-w-0">
                            <div className="text-sm font-bold truncate">
                              {item.flag && (
                                <span
                                  className="mr-1.5 leading-none tracking-normal"
                                  aria-hidden="true"
                                >
                                  {item.flag}
                                </span>
                              )}
                              {item.label}
                            </div>
                            {item.meta && (
                              <div className="text-[11px] font-mono tabular-nums opacity-60 truncate">
                                {item.meta}
                              </div>
                            )}
                          </div>
                          <ChevronRight size={15} className="opacity-35 shrink-0" />
                        </button>
                        {item.secondaryActions?.map((act) => (
                          <button
                            key={act.id}
                            type="button"
                            onClick={act.onClick}
                            aria-label={act.label}
                            title={act.label}
                            aria-pressed={act.active}
                            className={cn(
                              "relative z-10 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center shrink-0 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                              act.active
                                ? "text-blue-500 bg-blue-500/15"
                                : theme === "dark"
                                  ? "text-zinc-400 hover:text-blue-400 hover:bg-blue-500/15"
                                  : "text-zinc-500 hover:text-blue-600 hover:bg-blue-500/10",
                            )}
                          >
                            {act.icon}
                          </button>
                        ))}
                        {item.onMapJump && (
                          <button
                            type="button"
                            onClick={item.onMapJump}
                            aria-label={item.mapJumpLabel || `View ${item.label} on map`}
                            title={item.mapJumpLabel || `View ${item.label} on map`}
                            className={cn(
                              "relative z-10 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center shrink-0 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                              theme === "dark"
                                ? "text-zinc-400 hover:text-blue-400 hover:bg-blue-500/15"
                                : "text-zinc-500 hover:text-blue-600 hover:bg-blue-500/10",
                            )}
                          >
                            <MapPin size={15} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          ) : (
            <div className="py-6">
              <ASREmptyState
                theme={theme}
                title="NO RESULTS FOUND"
                message="Try a challenge name, player, setter, or city."
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined"
    ? createPortal(modalNode, document.body)
    : modalNode;
});
