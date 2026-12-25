import React, { useState } from "react";
import { ArrowRight, Play } from "lucide-react";
import {
  cn,
  isSafeHttpUrl,
  recordDriveVideoAspect,
  resolveVideoThumbnailUrl,
  trackEvent,
} from "../../lib/asr-utils";
import { FittingHeader } from "../common/FittingHeader";

export {
  CompactKpiStrip,
  StatHintPopout,
  isInsideStatPopout,
  shouldFlipPopoutUpward,
  AdoptChallengeStrip,
  CompactPromoFooter,
  SectionTitle,
  InspectorSegmentedControl,
  SeasonSegmentedControl,
  DivisionSegmentedControl,
  InspectorSpecGrid,
  InspectorSortMenu,
} from "../common/ASRPrimitives";
export type {
  KpiStripItem,
  KpiStripItem as KpiItem,
  SegmentedOption,
  InspectorSpecItem,
  InspectorSpecItem as SpecItem,
  InspectorSortOption,
  InspectorSortOption as SortMenuOption,
} from "../common/ASRPrimitives";

interface ProfileHeaderProps {
  avatar?: React.ReactNode;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  theme: "light" | "dark";
  extra?: React.ReactNode;
}

export const ProfileHeader = React.memo(
  ({ avatar, title, subtitle, extra, theme }: ProfileHeaderProps) => {
    const isDark = theme === "dark";
    return (
      <div
        className={cn(
          "px-4 py-4 flex flex-col gap-3.5 relative overflow-x-clip transition-colors border-b",
          isDark
            ? "bg-[#030303] text-zinc-100 border-white/[0.08]"
            : "bg-white text-zinc-900 border-black/[0.08]",
        )}
      >
        <div className="flex items-center gap-3.5 relative z-10 w-full">
          {avatar && (
            <div className="relative shrink-0">
              <div
                className={cn(
                  "w-[52px] h-[52px] rounded-full p-[2px] overflow-hidden border",
                  isDark
                    ? "bg-zinc-900 border-white/[0.1]"
                    : "bg-zinc-100 border-black/[0.08]",
                )}
              >
                <div
                  className={cn(
                    "w-full h-full rounded-full overflow-hidden flex items-center justify-center",
                    isDark ? "bg-[#030303]" : "bg-white",
                  )}
                >
                  {avatar}
                </div>
              </div>
            </div>
          )}

          <div className="flex flex-col items-start justify-center flex-1 min-w-0">
            <FittingHeader
              align="left"
              theme={theme}
              className={cn(
                "w-full border-none justify-start m-0 p-0 text-left h-auto min-h-0 bg-transparent flex items-center",
                "theme-text-base",
              )}
            >
              {title}
            </FittingHeader>

            {subtitle && (
              <div className="flex flex-wrap items-center w-full mt-0.5">
                {typeof subtitle === "string" ? (
                  <FittingHeader
                    align="left"
                    theme={theme}
                    baseSize="0.82rem"
                    textClassName="font-bold tracking-widest opacity-70"
                    className={cn(
                      "w-full border-none justify-start m-0 p-0 text-left h-auto min-h-0 bg-transparent flex items-center",
                      "theme-text-base",
                    )}
                  >
                    {subtitle}
                  </FittingHeader>
                ) : (
                  subtitle
                )}
              </div>
            )}
          </div>
        </div>

        {extra && (
          <div className="flex flex-col relative z-10 w-full">{extra}</div>
        )}
      </div>
    );
  },
);

export const InspectorVideoStage = React.memo(
  ({
    videoUrl,
    ariaLabel,
    onPlay,
    theme = "dark",
  }: {
    videoUrl: string;
    ariaLabel: string;
    onPlay: () => void;
    theme?: "light" | "dark";
  }) => {
    const posterUrl = resolveVideoThumbnailUrl(videoUrl, "lg");
    const [failedUrl, setFailedUrl] = useState<string | null>(null);
    const imgFailed = failedUrl === posterUrl;
    const isDark = theme === "dark";

    return (
      <button
        type="button"
        onClick={onPlay}
        aria-label={ariaLabel}
        className={cn(
          "group/vid relative w-full aspect-video rounded-xl overflow-hidden bg-zinc-950 border flex items-center justify-center cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
          isDark ? "border-white/[0.08]" : "border-black/[0.08]",
        )}
      >
        {posterUrl && !imgFailed ? (
          <img
            src={posterUrl}
            alt={ariaLabel}
            referrerPolicy="no-referrer"
            loading="lazy"
            onLoad={(e) => {
              recordDriveVideoAspect(
                videoUrl,
                e.currentTarget.naturalWidth,
                e.currentTarget.naturalHeight,
              );
            }}
            onError={() => setFailedUrl(posterUrl)}
            className="absolute inset-0 w-full h-full object-cover transition-transform duration-300 group-hover/vid:scale-[1.02]"
          />
        ) : (
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(59,130,246,0.22),rgba(9,9,11,0.96))]"
          />
        )}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-black/25 group-hover/vid:bg-black/15 transition-colors"
        />
        <span
          aria-hidden="true"
          className="relative z-10 w-14 h-14 rounded-full bg-black/70 group-hover/vid:bg-blue-600 border border-white/25 flex items-center justify-center text-white shadow-2xl transition-all duration-150 group-hover/vid:scale-105 group-active/vid:scale-95"
        >
          <Play size={22} className="fill-current ml-0.5" />
        </span>
      </button>
    );
  },
);

export const ASRPatronPill = React.memo(
  ({
    challenge,
    theme,
    isBanner,
  }: {
    challenge: Record<string, unknown> & { asrPatron?: string };
    theme: "light" | "dark";
    isBanner?: boolean;
  }) => {
    const rawSponsorName = challenge.sponsorName;
    const sponsorName =
      typeof rawSponsorName === "string" ? rawSponsorName.trim() : "";
    if (!sponsorName) return null;

    const rawLink =
      typeof challenge.sponsorLink === "string" ? challenge.sponsorLink.trim() : "";
    const fallbackMailto = `mailto:apexmovement@gmail.com?subject=${encodeURIComponent(
      `Challenge Sponsorship Enquiry: ${String(challenge.name || "")}`,
    )}`;
    const sponsorLink =
      isSafeHttpUrl(rawLink) || rawLink.startsWith("mailto:")
        ? rawLink
        : fallbackMailto;

    const initial = sponsorName[0]?.toUpperCase() || "A";
    const isDark = theme === "dark";

    return (
      <a
        href={sponsorLink}
        target={sponsorLink.startsWith("mailto:") ? undefined : "_blank"}
        rel={sponsorLink.startsWith("mailto:") ? undefined : "noopener noreferrer"}
        onClick={() => {
          trackEvent("outbound_click", {
            link_url: sponsorLink,
            link_type: "sponsor",
          });
        }}
        className={cn(
          "group w-full flex items-center justify-between gap-3 px-4 min-h-[48px] py-2.5 border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-amber-500 cursor-pointer",
          isBanner ? "rounded-none border-x-0 border-t-0" : "rounded-2xl",
          isDark
            ? "bg-amber-500/[0.08] border-amber-500/25 hover:bg-amber-500/[0.13] text-amber-100"
            : "bg-amber-50/90 border-amber-500/30 hover:bg-amber-100/75 text-amber-950",
        )}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-black uppercase shrink-0 bg-amber-500 text-black">
            {initial}
          </div>
          <div className="flex flex-col text-left min-w-0">
            <span className="text-[9px] font-black uppercase tracking-widest opacity-70 leading-none">
              OFFICIAL CHALLENGE SPONSOR
            </span>
            <span className="font-display text-xs font-black uppercase tracking-wide truncate mt-0.5">
              {sponsorName}
            </span>
          </div>
        </div>
        <ArrowRight
          size={15}
          className="shrink-0 opacity-70 group-hover:opacity-100 group-hover:translate-x-0.5 transition-all"
        />
      </a>
    );
  },
);

export const InspectorTabContainer = React.memo(
  ({
    children,
    className,
    tight,
  }: {
    children: React.ReactNode;
    className?: string;
    tight?: boolean;
  }) => (
    <div
      className={cn(
        "flex flex-col",
        tight ? "p-4 gap-5" : "p-4 sm:p-5 gap-6",
        className,
      )}
    >
      {children}
    </div>
  ),
);
