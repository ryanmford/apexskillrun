import React, { useEffect, useMemo } from "react";
import { ArrowRight, Bookmark, Clock, Eye, Play, X } from "lucide-react";
import {
  cn,
  getCombinedFlags,
  getSkillRating,
  getSkillTierConfig,
  isSafeHttpUrl,
  normalizeName,
  recordDriveVideoAspect,
  resolveVideoThumbnailUrl,
} from "../../../lib/asr-utils";
import { buildStreetViewPanoUrl, computeDistanceKm } from "../../../lib/geo-utils";
import {
  matchesChallengeReceipt,
  resolveReceiptStatus,
} from "../../../lib/submission-utils";
import { prefetchChallengeDetail } from "../../../hooks/useASRData";
import { useLocalReceiptsSummary } from "../../../hooks/useLocalReceiptsSummary";
import { useAppStore } from "../../../store/useAppStore";
import { useDataStore } from "../../../store/useDataStore";
import {
  formatObstacleMicroSpecs,
  parseObstacleElevationMeters,
  parseObstacleLengthMeters,
} from "./map-utils";
import { MAX_SESSION_QUEUE_ITEMS } from "../../../store/useSessionQueueStore";
import { Z_LAYER } from "../../../lib/z-layers";
import type { SkillData } from "../../../types";

interface MobilePinPreviewCardProps {
  challenge: SkillData;
  snap: number;
  runKey: "totalRuns" | "totalAllTimeRuns" | "season26Runs";
  userLocation: [number, number] | null;
  queuedSet: Set<string>;
  clearedSet: Set<string> | null;
  upgradeDeltaMap: Map<string, number> | null;
  failedPosterUrl: string | null;
  onPosterError: (url: string) => void;
  isQueueCapToastVisible: boolean;
  onOpenVideo: (url: string, title: string) => void;
  onInspect: (challenge: SkillData) => void;
  onToggleQueue: (challenge: SkillData) => void;
  onClose: () => void;
  theme: "light" | "dark";
}

export const MobilePinPreviewCard = React.memo(
  ({
    challenge,
    snap,
    runKey,
    userLocation,
    queuedSet,
    clearedSet,
    upgradeDeltaMap,
    failedPosterUrl,
    onPosterError,
    isQueueCapToastVisible,
    onOpenVideo,
    onInspect,
    onToggleQueue,
    onClose,
    theme,
  }: MobilePinPreviewCardProps) => {
    const isDark = theme === "dark";
    const upperName = (challenge.name || "").toUpperCase();
    const lvl = Math.round(getSkillRating(challenge));
    const tier = getSkillTierConfig(lvl);
    const sends = Number(challenge[runKey] || 0);
    const distKm =
      userLocation && challenge.parsedCoords
        ? computeDistanceKm(userLocation, challenge.parsedCoords)
        : typeof challenge.distanceKm === "number"
          ? challenge.distanceKm
          : null;
    const isQueued = Boolean(upperName && queuedSet.has(upperName));
    const isCleared = Boolean(upperName && clearedSet?.has(upperName));
    const delta = upperName ? upgradeDeltaMap?.get(upperName) || 0 : 0;
    const openSubmitModal = useAppStore((s) => s.openSubmitModal);
    const submissionStatuses = useDataStore((s) => s.submissionStatuses);
    const skillRunsHistory = useDataStore((s) => s.skillRunsHistory);
    const lbATStore = useDataStore((s) => s.lbAT);
    const { receipts: localReceipts } = useLocalReceiptsSummary();

    useEffect(() => {
      if (challenge.name) {
        prefetchChallengeDetail(challenge.name);
      }
    }, [challenge.name]);

    const activeLocalReceipt = useMemo(() => {
      if (!upperName || localReceipts.length === 0) return null;
      const history = skillRunsHistory?.[upperName] || [];
      const lbM = lbATStore?.M?.[upperName];
      const lbF = lbATStore?.F?.[upperName];
      for (const r of localReceipts) {
        if (!matchesChallengeReceipt(r, upperName)) continue;
        const pKey = normalizeName(r.playerName);
        const verifiedByHistory =
          history.some((h) => h.pKey === pKey) ||
          Boolean(lbM && lbM[pKey] !== undefined) ||
          Boolean(lbF && lbF[pKey] !== undefined);
        const status = resolveReceiptStatus(r, submissionStatuses, verifiedByHistory);
        if (status.state !== "approved") {
          return { receipt: r, status };
        }
      }
      return null;
    }, [upperName, localReceipts, skillRunsHistory, lbATStore, submissionStatuses]);

    const rawVideoUrl = String(
      challenge.firstRunVideoUrl ||
        challenge.videoUrl ||
        challenge.demoVideo ||
        "",
    ).trim();
    const videoUrl = isSafeHttpUrl(rawVideoUrl) ? rawVideoUrl : null;
    const posterUrl = videoUrl ? resolveVideoThumbnailUrl(videoUrl, "sm") : null;
    const showPoster = Boolean(
      videoUrl && posterUrl && failedPosterUrl !== posterUrl,
    );
    const streetViewUrl = buildStreetViewPanoUrl(challenge.parsedCoords);
    const microSpecs = formatObstacleMicroSpecs({
      lengthMeters: parseObstacleLengthMeters(challenge.length),
      elevationMeters: parseObstacleElevationMeters(challenge.elevation),
      spotType: challenge.type,
      textures: challenge.textures,
    });

    const metaParts: string[] = [
      lvl > 0 ? `LVL ${lvl} ${tier.tierName}` : "UNRATED",
      ...microSpecs,
    ];
    if (distKm !== null) {
      metaParts.push(`${distKm.toFixed(2)} KM`);
    }
    metaParts.push(`${sends} ${sends === 1 ? "SEND" : "SENDS"}`);
    if (isCleared) {
      metaParts.push("CLEARED");
    } else if (delta > 0) {
      metaParts.push(`+${delta.toFixed(2)} RATING`);
    }

    return (
      <div
        role="region"
        aria-label={`Selected challenge ${challenge.name}`}
        data-asr-no-page-zoom="true"
        className={cn(
          "md:hidden fixed left-3 right-3 pointer-events-auto rounded-2xl border shadow-2xl p-3 touch-none select-none asr-dialog-in motion-safe:transition-[bottom] motion-safe:duration-200 motion-safe:ease-out",
          Z_LAYER.PIN_PREVIEW,
          isDark
            ? "bg-zinc-950/95 border-white/15 text-zinc-100"
            : "bg-white/95 border-black/12 text-zinc-900",
        )}
        style={{
          bottom:
            snap <= 0.05
              ? "calc(var(--asr-dock-clearance, 80px) + 4px)"
              : `max(calc(var(--asr-dock-clearance, 80px) + 2px), calc(${Math.round(Math.min(snap, 0.56) * 100)}dvh + 10px))`,
        }}
      >
        <div className="flex items-start justify-between gap-2.5">
          {showPoster && videoUrl && posterUrl && (
            <button
              type="button"
              onClick={() => onOpenVideo(videoUrl, `${challenge.name} · VIDEO`)}
              aria-label={`Play ${challenge.name} video`}
              className="group/pinvid relative w-[84px] min-h-[47px] aspect-video rounded-lg overflow-hidden bg-zinc-900 border border-white/10 shrink-0 flex items-center justify-center cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <img
                src={posterUrl}
                alt={`${challenge.name} video thumbnail`}
                referrerPolicy="no-referrer"
                loading="lazy"
                onLoad={(e) => {
                  recordDriveVideoAspect(
                    videoUrl,
                    e.currentTarget.naturalWidth,
                    e.currentTarget.naturalHeight,
                  );
                }}
                onError={() => onPosterError(posterUrl)}
                className="absolute inset-0 w-full h-full object-cover"
              />
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-black/25 group-active/pinvid:bg-black/15 transition-colors"
              />
              <span
                aria-hidden="true"
                className="relative z-10 w-6 h-6 rounded-full bg-black/75 border border-white/30 flex items-center justify-center text-white shadow-md"
              >
                <Play size={11} className="fill-current ml-0.5" />
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onInspect(challenge)}
            className="flex-1 min-w-0 min-h-[44px] text-left outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-lg cursor-pointer flex flex-col justify-center"
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="shrink-0 leading-none">
                {getCombinedFlags(challenge)}
              </span>
              <span className="font-display text-sm font-black uppercase tracking-tight truncate">
                {challenge.name}
              </span>
            </div>
            <div className="mt-1 text-[11px] font-mono font-bold uppercase tracking-wider opacity-75 truncate tabular-nums">
              {metaParts.join(" · ")}
            </div>
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close challenge preview"
            className={cn(
              "min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center shrink-0 transition-colors cursor-pointer",
              isDark
                ? "text-zinc-400 hover:text-white hover:bg-white/10"
                : "text-zinc-500 hover:text-zinc-950 hover:bg-black/5",
            )}
          >
            <X size={16} strokeWidth={2.5} />
          </button>
        </div>

        {isQueueCapToastVisible && !isQueued && (
          <div
            className={cn(
              "mt-1.5 text-[10px] font-mono font-black uppercase tracking-wider",
              isDark ? "text-amber-400" : "text-amber-700",
            )}
          >
            Circuit Full ({MAX_SESSION_QUEUE_ITEMS}/{MAX_SESSION_QUEUE_ITEMS} Max)
          </div>
        )}

        {activeLocalReceipt && (
          <button
            type="button"
            onClick={() => openSubmitModal({ showReceipts: true })}
            className={cn(
              "mt-2 w-full min-h-[36px] rounded-xl border px-2.5 py-1.5 flex items-center justify-between gap-2 text-left cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
              activeLocalReceipt.status.state === "rejected"
                ? isDark
                  ? "bg-rose-500/12 border-rose-500/35 text-rose-200"
                  : "bg-rose-50 border-rose-500/30 text-rose-900"
                : isDark
                  ? "bg-amber-500/12 border-amber-500/35 text-amber-200"
                  : "bg-amber-50 border-amber-500/30 text-amber-900",
            )}
          >
            <span className="inline-flex items-center gap-1.5 min-w-0 font-mono text-[10px] font-black uppercase tracking-wider">
              <Clock size={11} className="shrink-0" />
              <span className="truncate">
                {activeLocalReceipt.status.state === "rejected"
                  ? `NOT APPROVED · #${activeLocalReceipt.receipt.sendId}`
                  : `YOUR SEND · PENDING AUDIT · #${activeLocalReceipt.receipt.sendId}`}
              </span>
            </span>
            <span className="font-display text-[10px] font-black uppercase tracking-wider shrink-0 opacity-90">
              Receipt
            </span>
          </button>
        )}

        <div className="mt-2.5 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onToggleQueue(challenge)}
            aria-pressed={isQueued}
            className={cn(
              "min-h-[44px] px-2 min-[390px]:px-2.5 rounded-xl border inline-flex items-center justify-center gap-1 min-[390px]:gap-1.5 text-[11px] font-display font-black uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap shrink-0",
              isQueued
                ? isDark
                  ? "bg-blue-500/15 border-blue-500/40 text-blue-300"
                  : "bg-blue-50 border-blue-500/40 text-blue-700"
                : isDark
                  ? "bg-zinc-900 border-white/10 text-zinc-200 hover:bg-zinc-800"
                  : "bg-zinc-100 border-black/10 text-zinc-800 hover:bg-zinc-200/80",
            )}
          >
            <Bookmark
              size={13}
              strokeWidth={2.5}
              className={cn("shrink-0", isQueued && "fill-current")}
            />
            <span>{isQueued ? "In Circuit" : "+ Circuit"}</span>
          </button>

          {videoUrl && (
            <button
              type="button"
              onClick={() => onOpenVideo(videoUrl, `${challenge.name} · VIDEO`)}
              className={cn(
                "min-h-[44px] px-2 min-[390px]:px-2.5 rounded-xl border inline-flex items-center justify-center gap-1 min-[390px]:gap-1.5 text-[11px] font-display font-black uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap shrink-0",
                isDark
                  ? "bg-zinc-900 border-white/10 text-zinc-200 hover:bg-zinc-800"
                  : "bg-zinc-100 border-black/10 text-zinc-800 hover:bg-zinc-200/80",
              )}
            >
              <Play size={12} className="fill-current shrink-0" />
              <span>Video</span>
            </button>
          )}

          {streetViewUrl && (
            <a
              href={streetViewUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open 360 degree Street View for ${challenge.name}`}
              title="Curb-level 360° Street View"
              className={cn(
                "min-h-[44px] min-w-[40px] min-[390px]:min-w-[44px] px-2 min-[390px]:px-2.5 rounded-xl border inline-flex items-center justify-center gap-1 text-[11px] font-display font-black uppercase tracking-wider transition-colors whitespace-nowrap shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                isDark
                  ? "bg-zinc-900 border-white/10 text-zinc-200 hover:bg-zinc-800"
                  : "bg-zinc-100 border-black/10 text-zinc-800 hover:bg-zinc-200/80",
              )}
            >
              <Eye size={13} strokeWidth={2} className="shrink-0" />
              <span className="hidden min-[380px]:inline">360°</span>
            </a>
          )}

          <button
            type="button"
            onClick={() => onInspect(challenge)}
            className="flex-1 min-w-0 min-h-[44px] px-2 min-[390px]:px-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white inline-flex items-center justify-center gap-1 min-[390px]:gap-1.5 text-[11px] font-display font-black uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap"
          >
            <span className="truncate">Open</span>
            <ArrowRight size={13} strokeWidth={2.5} className="shrink-0" />
          </button>
        </div>
      </div>
    );
  },
);
