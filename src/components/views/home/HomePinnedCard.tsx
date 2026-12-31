import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  Pin,
  ArrowLeftRight,
  Radar,
  X,
  Calendar,
  MapPin,
  TrendingUp,
  LocateFixed,
  Loader2,
  Play,
  Trophy,
} from "lucide-react";
import { useAppStore, type VideoQueueItem } from "../../../store/useAppStore";
import { useDataStore } from "../../../store/useDataStore";
import { useAppNavigation } from "../../../hooks/useDerivedData";
import {
  fetchPlayerDetail,
  prefetchPlayerDetail,
  cancelPrefetchPlayerDetail,
  prefetchChallengeDetail,
  cancelPrefetchChallengeDetail,
} from "../../../hooks/useASRData";
import {
  cn,
  computeActivityStreaks,
  computeRatingUpgradeMetrics,
  expandPerfActivityItems,
  getCombinedFlags,
  getSkillRating,
  getSkillTierConfig,
  isSafeHttpUrl,
  matchesPlayerIdentity,
  normalizeName,
  slugify,
} from "../../../lib/asr-utils";
import { computeDistanceKm } from "../../../lib/geo-utils";
import {
  computeAchievableUpgradeBand,
  computeNextRankUpPlan,
  selectBestOpportunityChallenge,
} from "../../../lib/asr-client-stats";
import { extractPlayerClearedSkills } from "../../../lib/asr-snapshot";
import { loadCoarseHomeAnchor, saveCoarseHomeAnchor } from "../map/map-utils";
import { CompactKpiStrip } from "../../common/ASRPrimitives";
import { HomePinPromptCard } from "./HomePinPromptCard";
import type { SkillData } from "../../../types";

export const HomePinnedCard = React.memo(
  ({ theme }: { theme: "light" | "dark" }) => {
    const isDark = theme === "dark";
    const pinnedPlayerKey = useAppStore((s) => s.pinnedPlayerKey);
    const setPinnedPlayerKey = useAppStore((s) => s.setPinnedPlayerKey);
    const setMapFilterMode = useAppStore((s) => s.setMapFilterMode);
    const userLocation = useAppStore((s) => s.userLocation);
    const setUserLocation = useAppStore((s) => s.setUserLocation);
    const setUserLocationAccuracy = useAppStore(
      (s) => s.setUserLocationAccuracy,
    );
    const openVideo = useAppStore((s) => s.openVideo);

    const [isLocatingHome, setIsLocatingHome] = useState(false);

    const playerList_M_AT = useDataStore((s) => s.playerList_M_AT);
    const playerList_F_AT = useDataStore((s) => s.playerList_F_AT);
    const masterSkillList = useDataStore((s) => s.masterSkillList);
    const atPerfs = useDataStore((s) => s.atPerfs);
    const skillRunsHistory = useDataStore((s) => s.skillRunsHistory);
    const lbAT = useDataStore((s) => s.lbAT);
    const cMet = useDataStore((s) => s.cMet);
    const snapshotKind = useDataStore((s) => s.snapshotKind);
    const hydratedPlayers = useDataStore((s) => s.hydratedPlayers);
    const isLoading = useDataStore((s) => s.isLoading);

    const navigate = useNavigate();
    const location = useLocation();
    const { navigateToEntity } = useAppNavigation();

    useEffect(() => {
      if (!pinnedPlayerKey || snapshotKind !== "directory") return;
      const normKey = normalizeName(pinnedPlayerKey);
      if (normKey && !hydratedPlayers[normKey]) {
        fetchPlayerDetail(pinnedPlayerKey).catch(() => {});
      }
    }, [pinnedPlayerKey, snapshotKind, hydratedPlayers]);

    // Silent GPS refresh when geolocation permission was ALREADY granted (never prompts cold)
    useEffect(() => {
      if (!pinnedPlayerKey || userLocation) return;
      if (
        typeof navigator === "undefined" ||
        !navigator.geolocation ||
        !navigator.permissions?.query
      ) {
        return;
      }
      let cancelled = false;
      navigator.permissions
        .query({ name: "geolocation" as PermissionName })
        .then((status) => {
          if (cancelled || status.state !== "granted") return;
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              if (cancelled) return;
              const coords: [number, number] = [
                pos.coords.latitude,
                pos.coords.longitude,
              ];
              setUserLocation(coords);
              setUserLocationAccuracy(pos.coords.accuracy || null);
              saveCoarseHomeAnchor(coords);
            },
            () => {
              // Silent background check — ignore transient GPS timeout
            },
            { enableHighAccuracy: false, maximumAge: 300_000, timeout: 8_000 },
          );
        })
        .catch(() => {
          // Permissions API unsupported in older WebViews
        });
      return () => {
        cancelled = true;
      };
    }, [
      pinnedPlayerKey,
      userLocation,
      setUserLocation,
      setUserLocationAccuracy,
    ]);

    const handleRequestGps = useCallback(() => {
      if (
        isLocatingHome ||
        typeof navigator === "undefined" ||
        !navigator.geolocation
      ) {
        return;
      }
      setIsLocatingHome(true);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const coords: [number, number] = [
            pos.coords.latitude,
            pos.coords.longitude,
          ];
          setUserLocation(coords);
          setUserLocationAccuracy(pos.coords.accuracy || null);
          saveCoarseHomeAnchor(coords);
          setIsLocatingHome(false);
        },
        () => {
          setIsLocatingHome(false);
        },
        { enableHighAccuracy: false, maximumAge: 120_000, timeout: 10_000 },
      );
    }, [isLocatingHome, setUserLocation, setUserLocationAccuracy]);

    const pinnedData = useMemo(() => {
      if (!pinnedPlayerKey) return null;
      const inMens = (playerList_M_AT || []).find(
        (p) => p && !p.isDivider && matchesPlayerIdentity(p, pinnedPlayerKey),
      );
      const inWomens = !inMens
        ? (playerList_F_AT || []).find(
            (p) =>
              p && !p.isDivider && matchesPlayerIdentity(p, pinnedPlayerKey),
          )
        : undefined;
      const player = inMens || inWomens;
      if (!player) return null;
      const divisionPool = inMens ? playerList_M_AT : playerList_F_AT;

      const { cleared, scores: uniqueScores } = extractPlayerClearedSkills(
        player.pKey,
        atPerfs,
        lbAT,
        cMet,
      );

      const upgrade = computeRatingUpgradeMetrics(uniqueScores);
      const nextRankUp = computeNextRankUpPlan({
        player,
        divisionPlayers: divisionPool,
        uniqueScores,
      });
      const uniqueCount = Math.max(player.challenges || 0, cleared.size);
      const remainingToQualify = Math.max(0, 10 - uniqueCount);
      const playerPerfs = atPerfs?.[player.pKey]
        ? (Object.values(atPerfs[player.pKey]) as Array<
            Record<string, unknown> & {
              date?: string | null;
              firstDate?: string | null;
              sendCount?: number | null;
              label?: string | null;
            }
          >)
        : [];
      const streaks = computeActivityStreaks(
        expandPerfActivityItems(playerPerfs, {
          pKey: player.pKey,
          skillRunsHistory,
        }),
      );
      const isHydrated =
        snapshotKind === "full" ||
        Boolean(hydratedPlayers[normalizeName(player.pKey || player.name)]) ||
        uniqueScores.length > 0;

      const coarseAnchor = !userLocation ? loadCoarseHomeAnchor() : null;
      const effectiveCoords = userLocation || coarseAnchor;
      const isApproximateAnchor = !userLocation && Boolean(coarseAnchor);

      const opportunity = isHydrated
        ? selectBestOpportunityChallenge({
            player,
            masterSkillList,
            cleared,
            uniqueScores,
            nextRankUp,
            effectiveCoords,
            isApproximateAnchor,
            playerPerfs,
            cMet,
          })
        : null;

      let nearestLocalAction: {
        skill: SkillData;
        distanceKm: number;
        approximate: boolean;
        kind: "upgrade" | "unsent";
        lvl: number;
        ratingDelta: number;
        videoUrl: string | null;
      } | null = null;

      if (
        isHydrated &&
        effectiveCoords &&
        masterSkillList &&
        masterSkillList.length > 0
      ) {
        const achievableBand = computeAchievableUpgradeBand(uniqueScores);
        let nearestAchievableUpgrade: typeof nearestLocalAction = null;
        let nearestStretchUpgrade: typeof nearestLocalAction = null;
        let nearestAchievableUnsent: typeof nearestLocalAction = null;
        let nearestAnyUnsent: typeof nearestLocalAction = null;

        for (const s of masterSkillList) {
          if (!s || s.isDivider || !s.parsedCoords || !s.name) continue;
          const upper = s.name.toUpperCase();
          if (cleared.has(upper)) continue;
          const dist = computeDistanceKm(effectiveCoords, s.parsedCoords);
          if (!Number.isFinite(dist) || dist > 150) continue;
          const lvl = Math.round(getSkillRating(s));
          const delta = lvl > 0 ? upgrade.simulateNewSendDelta(lvl) : 0;
          const rawVideo = String(
            s.firstRunVideoUrl || s.demoVideo || "",
          ).trim();
          const videoUrl = isSafeHttpUrl(rawVideo) ? rawVideo : null;
          const withinAchievable =
            lvl > 0 && lvl <= achievableBand.achievableMaxLvl;
          const isUpgradeTarget =
            remainingToQualify === 0 &&
            lvl >= upgrade.minLvlToRaiseRating &&
            delta > 0;

          if (isUpgradeTarget) {
            if (withinAchievable) {
              if (
                !nearestAchievableUpgrade ||
                dist < nearestAchievableUpgrade.distanceKm
              ) {
                nearestAchievableUpgrade = {
                  skill: s,
                  distanceKm: dist,
                  approximate: isApproximateAnchor,
                  kind: "upgrade",
                  lvl,
                  ratingDelta: delta,
                  videoUrl,
                };
              }
            } else if (
              !nearestStretchUpgrade ||
              dist < nearestStretchUpgrade.distanceKm
            ) {
              nearestStretchUpgrade = {
                skill: s,
                distanceKm: dist,
                approximate: isApproximateAnchor,
                kind: "upgrade",
                lvl,
                ratingDelta: delta,
                videoUrl,
              };
            }
          }

          if (
            withinAchievable &&
            (!nearestAchievableUnsent ||
              dist < nearestAchievableUnsent.distanceKm)
          ) {
            nearestAchievableUnsent = {
              skill: s,
              distanceKm: dist,
              approximate: isApproximateAnchor,
              kind: "unsent",
              lvl,
              ratingDelta: remainingToQualify === 0 ? delta : 0,
              videoUrl,
            };
          }

          if (!nearestAnyUnsent || dist < nearestAnyUnsent.distanceKm) {
            nearestAnyUnsent = {
              skill: s,
              distanceKm: dist,
              approximate: isApproximateAnchor,
              kind: "unsent",
              lvl,
              ratingDelta: remainingToQualify === 0 ? delta : 0,
              videoUrl,
            };
          }
        }

        const preferredUnsent = nearestAchievableUnsent || nearestAnyUnsent;
        const preferredUpgrade =
          nearestAchievableUpgrade || nearestStretchUpgrade;
        nearestLocalAction =
          remainingToQualify > 0
            ? preferredUnsent
            : preferredUpgrade || preferredUnsent;
      }

      const showSecondaryNearest = Boolean(
        nearestLocalAction &&
          (!opportunity ||
            normalizeName(nearestLocalAction.skill.name) !==
              normalizeName(opportunity.skill.name)),
      );

      return {
        player,
        upgrade,
        nextRankUp,
        opportunity,
        uniqueCount,
        remainingToQualify,
        streaks,
        isHydrated,
        hasEffectiveCoords: Boolean(effectiveCoords),
        nearestActionChallenge: showSecondaryNearest ? nearestLocalAction : null,
      };
    }, [
      pinnedPlayerKey,
      playerList_M_AT,
      playerList_F_AT,
      masterSkillList,
      atPerfs,
      skillRunsHistory,
      lbAT,
      cMet,
      snapshotKind,
      hydratedPlayers,
      userLocation,
    ]);

    const hasLoadedPlayers =
      (playerList_M_AT?.length || 0) > 0 || (playerList_F_AT?.length || 0) > 0;

    if (!pinnedPlayerKey) return <HomePinPromptCard theme={theme} />;

    if (!pinnedData) {
      if (isLoading && !hasLoadedPlayers) {
        return (
          <section
            aria-label="Loading pinned profile"
            className="w-full max-w-4xl mx-auto mt-3 mb-2 px-2"
          >
            <div
              className={cn(
                "min-h-[168px] rounded-2xl border p-4 sm:p-5 flex flex-col justify-between animate-pulse",
                isDark
                  ? "bg-zinc-950/70 border-blue-500/20"
                  : "bg-white border-blue-500/20",
              )}
            >
              <div className="space-y-2">
                <div
                  className={cn(
                    "h-3 w-28 rounded",
                    isDark ? "bg-white/10" : "bg-black/10",
                  )}
                />
                <div
                  className={cn(
                    "h-7 w-48 rounded-lg",
                    isDark ? "bg-white/10" : "bg-black/10",
                  )}
                />
              </div>
              <div
                className={cn(
                  "h-12 w-full rounded-xl mt-3",
                  isDark ? "bg-white/[0.06]" : "bg-black/[0.05]",
                )}
              />
            </div>
          </section>
        );
      }
      return <HomePinPromptCard theme={theme} />;
    }

    const {
      player,
      upgrade,
      nextRankUp,
      opportunity,
      uniqueCount,
      remainingToQualify,
      streaks,
      isHydrated,
      hasEffectiveCoords,
      nearestActionChallenge,
    } = pinnedData;
    const flag = getCombinedFlags(player).trim();
    const rankDisplay =
      player.currentRank && player.currentRank !== "UR"
        ? `#${player.currentRank}`
        : "UR";

    const handlePrefetch = () => {
      const key = String(player.pKey || player.name || "");
      if (key) prefetchPlayerDetail(key);
    };

    const handleOpenProfile = () => {
      navigateToEntity("player", player as unknown as Record<string, unknown>);
    };

    const handleOpenCompare = () => {
      const slug = slugify(player.name);
      navigate(`/players/${slug}?compare=open`, {
        state: { backgroundLocation: location },
      });
    };

    const handleOpenUpgradeRadar = () => {
      setMapFilterMode("upgrades");
      navigate("/challenges?filter=upgrades");
    };

    const opportunityTier = opportunity
      ? getSkillTierConfig(opportunity.lvl)
      : null;
    const nearestTier =
      nearestActionChallenge && nearestActionChallenge.lvl > 0
        ? getSkillTierConfig(nearestActionChallenge.lvl)
        : null;

    const opportunityRoleLabel = opportunity
      ? opportunity.goalKind === "overtake" && nextRankUp
        ? `Passes #${nextRankUp.rivalRank}`
        : opportunity.goalKind === "qualify"
          ? "Recommended"
          : opportunity.ratingDelta > 0.004
            ? "Best Upgrade"
            : "Recommended"
      : "";

    const targetVideoQueue: VideoQueueItem[] = [];
    if (opportunity?.videoUrl && isSafeHttpUrl(opportunity.videoUrl)) {
      targetVideoQueue.push({
        url: opportunity.videoUrl,
        title: opportunity.skill.name,
        subtitle: `${opportunityRoleLabel.toUpperCase()}${opportunity.lvl > 0 ? ` / LVL ${opportunity.lvl}` : ""}`,
      });
    }
    if (
      nearestActionChallenge?.videoUrl &&
      isSafeHttpUrl(nearestActionChallenge.videoUrl) &&
      !targetVideoQueue.some((q) => q.url === nearestActionChallenge.videoUrl)
    ) {
      const nearestLabel =
        nearestActionChallenge.kind === "upgrade"
          ? "NEAREST UPGRADE"
          : "NEAREST UNSENT";
      targetVideoQueue.push({
        url: nearestActionChallenge.videoUrl,
        title: nearestActionChallenge.skill.name,
        subtitle: `${nearestLabel}${nearestActionChallenge.lvl > 0 ? ` / LVL ${nearestActionChallenge.lvl}` : ""}`,
      });
    }

    const renderTargetChallengeRow = (params: {
      key: string;
      skill: SkillData;
      lvl: number;
      tier: ReturnType<typeof getSkillTierConfig> | null;
      roleLabel: string;
      roleAccent: boolean;
      locationText: string;
      ratingDelta: number;
      ptsGain: number;
      videoUrl: string | null;
    }) => (
      <div
        key={params.key}
        className="px-3 py-2 flex items-center justify-between gap-2.5"
      >
        <button
          type="button"
          onClick={() =>
            navigateToEntity(
              "challenge",
              params.skill as unknown as Record<string, unknown>,
            )
          }
          onMouseEnter={() => prefetchChallengeDetail(params.skill.name)}
          onMouseLeave={() => cancelPrefetchChallengeDetail(params.skill.name)}
          className={cn(
            "flex-1 min-w-0 min-h-[36px] flex flex-col justify-center text-left rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer group/target",
            isDark ? "text-zinc-100" : "text-zinc-900",
          )}
        >
          <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 min-w-0 max-w-full">
            <span
              className={cn(
                "font-display font-black uppercase text-xs sm:text-[13px] leading-snug break-words group-hover/target:text-blue-500 transition-colors",
                isDark ? "text-zinc-100" : "text-zinc-900",
              )}
            >
              {params.skill.name}
            </span>
            {params.lvl > 0 && params.tier && (
              <span
                className={cn(
                  "font-mono tabular-nums font-black text-[10px] uppercase shrink-0",
                  isDark ? params.tier.textDarkCls : params.tier.textLightCls,
                )}
              >
                LVL {params.lvl}
              </span>
            )}
          </div>
          <div
            className={cn(
              "mt-0.5 flex items-center gap-1.5 text-[10px] min-w-0",
              isDark ? "text-zinc-400" : "text-zinc-600",
            )}
          >
            <span
              className={cn(
                "font-display font-black uppercase tracking-wider shrink-0",
                params.roleAccent && (isDark ? "text-blue-400" : "text-blue-700"),
              )}
            >
              {params.roleLabel}
            </span>
            <span aria-hidden="true" className="opacity-45">
              /
            </span>
            <span className="inline-flex items-center gap-1 min-w-0 font-mono tabular-nums">
              <MapPin
                size={10}
                className={cn("shrink-0", isDark ? "text-blue-400" : "text-blue-600")}
              />
              <span className="truncate">{params.locationText}</span>
            </span>
          </div>
        </button>

        <div className="flex items-center gap-2 shrink-0">
          {(params.ratingDelta > 0.004 || params.ptsGain > 0) && (
            <span
              className={cn(
                "font-mono tabular-nums font-black text-[11px]",
                isDark ? "text-blue-400" : "text-blue-700",
              )}
            >
              {params.ratingDelta > 0.004
                ? `+${params.ratingDelta.toFixed(2)} RTG`
                : `+${params.ptsGain} PTS`}
            </span>
          )}
          {params.videoUrl && isSafeHttpUrl(params.videoUrl) && (
            <button
              type="button"
              onClick={() => {
                const qIdx = targetVideoQueue.findIndex(
                  (q) => q.url === params.videoUrl,
                );
                openVideo(
                  params.videoUrl!,
                  params.skill.name,
                  targetVideoQueue.length > 1 ? targetVideoQueue : undefined,
                  qIdx >= 0 ? qIdx : undefined,
                );
              }}
              aria-label={`Watch ${params.skill.name} video`}
              title="Watch challenge beta"
              className={cn(
                "relative w-8 h-8 rounded-lg border inline-flex items-center justify-center transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 after:content-[''] after:absolute after:-inset-1.5",
                isDark
                  ? "border-white/12 bg-white/[0.04] text-zinc-200 hover:bg-white/10 hover:text-white"
                  : "border-black/10 bg-white text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950",
              )}
            >
              <Play size={11} className="fill-current" />
            </button>
          )}
        </div>
      </div>
    );

    return (
      <section
        aria-label="Pinned profile"
        className="w-full max-w-4xl mx-auto mt-3 mb-2 px-2"
      >
        <div
          onMouseEnter={handlePrefetch}
          onMouseLeave={() =>
            cancelPrefetchPlayerDetail(player.pKey || player.name)
          }
          className={cn(
            "relative group rounded-2xl border p-4 sm:p-5 transition-colors",
            isDark
              ? "bg-zinc-950/70 border-blue-500/25 hover:border-blue-400/45"
              : "bg-white border-blue-500/25 hover:border-blue-500/45",
          )}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div
                className={cn(
                  "flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10px] font-black uppercase tracking-widest",
                  isDark ? "text-blue-400" : "text-blue-700",
                )}
              >
                <span className="inline-flex items-center gap-1.5">
                  <Pin size={12} className="fill-current shrink-0" />
                  <span>Pinned Profile</span>
                </span>
                {streaks.currentMonthStreak > 0 ? (
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 font-mono tabular-nums",
                      isDark ? "text-emerald-400" : "text-emerald-700",
                    )}
                    title={`Best monthly streak: ${streaks.bestMonthStreak} mo / ${streaks.sends30d} sends in last 30d`}
                  >
                    <Calendar size={10} className="shrink-0" />
                    <span>{streaks.currentMonthStreak}MO STREAK</span>
                  </span>
                ) : streaks.sends30d > 0 ? (
                  <span
                    className={cn(
                      "font-mono tabular-nums",
                      isDark ? "text-emerald-400" : "text-emerald-700",
                    )}
                  >
                    / {streaks.sends30d} IN 30D
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                onClick={handleOpenProfile}
                onFocus={handlePrefetch}
                className="mt-1 flex items-center gap-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-lg cursor-pointer after:content-[''] after:absolute after:inset-0 after:rounded-2xl"
              >
                {flag && (
                  <span className="text-lg leading-none tracking-normal shrink-0">
                    {flag}
                  </span>
                )}
                <h2
                  className={cn(
                    "font-display text-xl sm:text-2xl font-black uppercase tracking-tight leading-tight break-words group-hover:text-blue-500 transition-colors",
                    isDark ? "text-white" : "text-zinc-950",
                  )}
                >
                  {player.name}
                </h2>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setPinnedPlayerKey(null)}
              aria-label="Unpin profile"
              title="Unpin"
              className={cn(
                "relative z-10 min-w-[44px] min-h-[44px] -mt-1.5 -mr-1.5 rounded-xl flex items-center justify-center transition-colors shrink-0 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                isDark
                  ? "text-zinc-400 hover:text-white hover:bg-white/10"
                  : "text-zinc-500 hover:text-zinc-900 hover:bg-black/5",
              )}
            >
              <X size={17} strokeWidth={2.5} />
            </button>
          </div>

          <CompactKpiStrip
            theme={theme}
            interactiveHints={false}
            className="mt-4 relative z-10"
            items={[
              { label: "RANK", value: rankDisplay },
              {
                label: "RATING",
                value: Number(
                  player.rating || upgrade.currentRating || 0,
                ).toFixed(2),
                accentClass: isDark ? "text-blue-400" : "text-blue-700",
              },
              { label: "CHALLENGES", value: uniqueCount },
              {
                label: "SENDS",
                value: Math.round(Number(player.sends || uniqueCount || 0)),
              },
            ]}
          />

          <div className="mt-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <p
              className={cn(
                "relative z-10 text-[11px] sm:text-xs font-medium leading-snug whitespace-nowrap overflow-x-auto no-scrollbar",
                isDark ? "text-zinc-300" : "text-zinc-700",
              )}
            >
              {!isHydrated ? (
                <span>Loading upgrade targets...</span>
              ) : remainingToQualify > 0 ? (
                <>
                  Send{" "}
                  <strong
                    className={cn(
                      "font-mono tabular-nums tracking-tight",
                      isDark ? "text-blue-400" : "text-blue-700",
                    )}
                  >
                    {remainingToQualify}
                  </strong>{" "}
                  more {remainingToQualify === 1 ? "challenge" : "challenges"}{" "}
                  to get ranked
                </>
              ) : upgrade.slotsRemainingInTop10 > 0 ? (
                <>
                  <strong
                    className={cn(
                      "font-mono tabular-nums tracking-tight",
                      isDark ? "text-blue-400" : "text-blue-700",
                    )}
                  >
                    LVL {upgrade.minLvlToRaiseRating}+
                  </strong>{" "}
                  raises Rating{" "}
                  <span className="opacity-70">
                    / {upgrade.slotsRemainingInTop10} Top-10 open
                  </span>
                </>
              ) : upgrade.lowestTop10Score >= 100 ? (
                <>
                  Top-10 Rating maxed at{" "}
                  <strong
                    className={cn(
                      "font-mono tabular-nums tracking-tight",
                      isDark ? "text-blue-400" : "text-blue-700",
                    )}
                  >
                    LVL 100
                  </strong>
                </>
              ) : (
                <>
                  <strong
                    className={cn(
                      "font-mono tabular-nums tracking-tight",
                      isDark ? "text-blue-400" : "text-blue-700",
                    )}
                  >
                    LVL {upgrade.minLvlToRaiseRating}+
                  </strong>{" "}
                  raises Rating{" "}
                  <span className="opacity-70">
                    / replaces{" "}
                    <span className="font-mono tabular-nums tracking-tight">
                      LVL {Math.round(upgrade.lowestTop10Score)}
                    </span>
                  </span>
                </>
              )}
            </p>

            <div className="relative z-10 flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleOpenUpgradeRadar}
                className="min-h-[44px] px-3.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-black uppercase tracking-wider inline-flex items-center gap-1.5 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap"
              >
                <Radar size={14} />
                <span>Upgrade Radar</span>
              </button>
              <button
                type="button"
                onClick={handleOpenCompare}
                className={cn(
                  "min-h-[44px] px-3.5 rounded-xl border text-[11px] font-black uppercase tracking-wider inline-flex items-center gap-1.5 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 whitespace-nowrap",
                  isDark
                    ? "border-white/12 text-zinc-200 hover:bg-white/8"
                    : "border-black/12 text-zinc-800 hover:bg-black/5",
                )}
              >
                <ArrowLeftRight size={13} />
                <span>Compare</span>
              </button>
            </div>
          </div>

          {isHydrated &&
            (nextRankUp || opportunity || nearestActionChallenge) && (
              <div
                className={cn(
                  "relative z-10 mt-3 rounded-xl border overflow-hidden divide-y",
                  isDark
                    ? "bg-white/[0.025] border-white/[0.08] divide-white/[0.06]"
                    : "bg-zinc-50/80 border-black/[0.08] divide-black/[0.06]",
                )}
              >
                {/* Row 1: Rank-up rival target or qualification / #1 leader header */}
                {(nextRankUp ||
                  remainingToQualify > 0 ||
                  !hasEffectiveCoords) && (
                  <div className="px-3 py-2 flex items-center justify-between gap-2 text-[11px]">
                    {nextRankUp ? (
                      <button
                        type="button"
                        onClick={() => {
                          const slug = slugify(player.name);
                          navigate(
                            `/players/${slug}?compare=${encodeURIComponent(nextRankUp.rivalName)}`,
                            { state: { backgroundLocation: location } },
                          );
                        }}
                        onMouseEnter={() =>
                          prefetchPlayerDetail(nextRankUp.rivalPKey)
                        }
                        onMouseLeave={() =>
                          cancelPrefetchPlayerDetail(nextRankUp.rivalPKey)
                        }
                        className={cn(
                          "min-h-[28px] flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0 text-left rounded-md outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer group/rival",
                          isDark ? "text-zinc-100" : "text-zinc-900",
                        )}
                      >
                        <TrendingUp
                          size={13}
                          className={cn("shrink-0", isDark ? "text-blue-400" : "text-blue-700")}
                        />
                        <span
                          className={cn(
                            "font-display font-black uppercase tracking-wider text-[10px] shrink-0",
                            isDark ? "text-blue-400" : "text-blue-700",
                          )}
                        >
                          {nextRankUp.clearsRivalInOneSend
                            ? `Pass #${nextRankUp.rivalRank}`
                            : `Chase #${nextRankUp.rivalRank}`}
                        </span>
                        <span
                          className={cn(
                            "font-display font-black text-xs uppercase leading-snug break-words group-hover/rival:text-blue-500 transition-colors",
                            isDark ? "text-zinc-100" : "text-zinc-900",
                          )}
                        >
                          {nextRankUp.rivalName}
                        </span>
                      </button>
                    ) : remainingToQualify > 0 ? (
                      <span
                        className={cn(
                          "min-h-[28px] inline-flex items-center gap-1.5 min-w-0",
                          isDark ? "text-zinc-100" : "text-zinc-900",
                        )}
                      >
                        <TrendingUp
                          size={13}
                          className={cn("shrink-0", isDark ? "text-blue-400" : "text-blue-700")}
                        />
                        <span
                          className={cn(
                            "font-display font-black uppercase tracking-wider text-[10px]",
                            isDark ? "text-blue-400" : "text-blue-700",
                          )}
                        >
                          Qualify For Rank
                        </span>
                      </span>
                    ) : (
                      <span
                        className={cn(
                          "min-h-[28px] inline-flex items-center gap-1.5 min-w-0",
                          isDark ? "text-zinc-100" : "text-zinc-900",
                        )}
                      >
                        <Trophy
                          size={13}
                          className={cn("shrink-0", isDark ? "text-blue-400" : "text-blue-700")}
                        />
                        <span
                          className={cn(
                            "font-display font-black uppercase tracking-wider text-[10px]",
                            isDark ? "text-blue-400" : "text-blue-700",
                          )}
                        >
                          #1 Leader / Extend Lead
                        </span>
                      </span>
                    )}

                    <div className="flex items-center gap-1.5 shrink-0">
                      {nextRankUp ? (
                        <span className="inline-flex items-center gap-1.5 font-mono tabular-nums text-[10px]">
                          <span className="opacity-65">
                            {nextRankUp.rivalRating.toFixed(2)}
                          </span>
                          <span aria-hidden="true" className="opacity-40">
                            /
                          </span>
                          <span
                            className={cn(
                              "font-black",
                              isDark ? "text-blue-400" : "text-blue-700",
                            )}
                          >
                            {nextRankUp.clearsRivalInOneSend
                              ? `1× LVL ${nextRankUp.minLvlToOvertake}+`
                              : `GAP ${nextRankUp.ratingGap.toFixed(2)}`}
                          </span>
                        </span>
                      ) : remainingToQualify > 0 ? (
                        <span
                          className={cn(
                            "font-mono tabular-nums font-black text-[10px]",
                            isDark ? "text-blue-400" : "text-blue-700",
                          )}
                        >
                          {uniqueCount} OF 10 SENT
                        </span>
                      ) : null}

                      {!hasEffectiveCoords &&
                        typeof navigator !== "undefined" &&
                        Boolean(navigator.geolocation) && (
                          <button
                            type="button"
                            onClick={handleRequestGps}
                            disabled={isLocatingHome}
                            aria-label="Locate nearby challenges"
                            title="Use GPS for nearby target"
                            className={cn(
                              "relative min-w-[28px] min-h-[28px] px-1.5 rounded-lg border inline-flex items-center justify-center gap-1 text-[10px] font-black uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500 after:content-[''] after:absolute after:-inset-2",
                              isDark
                                ? "border-white/12 bg-white/[0.04] text-zinc-300 hover:text-white hover:border-blue-400/50"
                                : "border-black/10 bg-white/80 text-zinc-700 hover:text-zinc-950 hover:border-blue-500/50",
                            )}
                          >
                            {isLocatingHome ? (
                              <Loader2 size={12} className="animate-spin" />
                            ) : (
                              <LocateFixed
                                size={12}
                                className="text-blue-500"
                              />
                            )}
                          </button>
                        )}
                    </div>
                  </div>
                )}

                {/* Row 2: Best recommended unsent Challenge */}
                {opportunity &&
                  renderTargetChallengeRow({
                    key: "opportunity",
                    skill: opportunity.skill,
                    lvl: opportunity.lvl,
                    tier: opportunityTier,
                    roleLabel: opportunityRoleLabel,
                    roleAccent: true,
                    locationText: opportunity.locationBadge,
                    ratingDelta: opportunity.ratingDelta,
                    ptsGain: opportunity.ptsGain,
                    videoUrl: opportunity.videoUrl,
                  })}

                {/* Row 3: Nearest local Upgrade / Unsent (only when distinct from Row 2) */}
                {nearestActionChallenge &&
                  renderTargetChallengeRow({
                    key: "nearest",
                    skill: nearestActionChallenge.skill,
                    lvl: nearestActionChallenge.lvl,
                    tier: nearestTier,
                    roleLabel:
                      nearestActionChallenge.kind === "upgrade"
                        ? "Nearest Upgrade"
                        : "Nearest Unsent",
                    roleAccent: false,
                    locationText: `${nearestActionChallenge.approximate ? "~" : ""}${nearestActionChallenge.distanceKm.toFixed(2)} KM`,
                    ratingDelta: nearestActionChallenge.ratingDelta,
                    ptsGain: nearestActionChallenge.lvl,
                    videoUrl: nearestActionChallenge.videoUrl,
                  })}
              </div>
            )}
        </div>
      </section>
    );
  },
);
