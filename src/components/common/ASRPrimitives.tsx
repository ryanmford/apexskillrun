import React, {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useMemo,
} from "react";
import { createPortal } from "react-dom";
import {
  ArrowUpRight,
  Building2,
  Network,
  ArrowUp,
  ArrowDown,
  ChevronDown,
  Check,
  Plus,
  Waypoints,
  Zap,
  Globe,
  TrendingUp,
  ShoppingBag,
  BookOpen,
} from "lucide-react";
import { YoutubeIcon } from "./SocialIcons";
import { ACTIVE_SEASON_LABEL, cn, trackEvent } from "../../lib/asr-utils";
import {
  getAdoptChallengeHref,
  getEligiblePromos,
  pickRandomPromo,
  type PromoAccent,
  type PromoIconName,
  type PromoId,
  type PromoScope,
} from "../../lib/promo-policy";
import {
  isEmojiOnlyStatLabel,
  resolveStatDefinition,
} from "../../lib/stat-definitions";
import { useAppStore } from "../../store/useAppStore";

export interface KpiStripItem {
  label: string;
  value: string | number | React.ReactNode;
  hint?: string;
  hintTitle?: string;
  accentClass?: string;
  onClick?: () => void;
  active?: boolean;
}

export function isInsideStatPopout(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('[data-asr-stat-popout="true"]'));
}

export const StatHintPopout = React.memo(
  ({
    id,
    title,
    description,
    theme,
    align = "left",
    openUpward = false,
    widthClass = "w-64 sm:w-72 max-w-[calc(100vw-24px)]",
    interactive = false,
    onDismiss,
    anchorRef,
  }: {
    id?: string;
    title: string;
    description: string;
    theme: "light" | "dark";
    align?: "left" | "center" | "right";
    openUpward?: boolean;
    widthClass?: string;
    interactive?: boolean;
    onDismiss?: () => void;
    anchorRef?: React.RefObject<HTMLElement | null>;
  }) => {
    const isDark = theme === "dark";
    const anchorMarkerRef = useRef<HTMLSpanElement | null>(null);
    const popoutRef = useRef<HTMLDivElement | null>(null);
    const onDismissRef = useRef(onDismiss);
    onDismissRef.current = onDismiss;

    const [coords, setCoords] = useState<{
      top: number;
      left: number;
      ready: boolean;
    }>({ top: -9999, left: -9999, ready: false });

    const canPortal =
      typeof document !== "undefined" && Boolean(document.body);

    useLayoutEffect(() => {
      if (!canPortal || typeof window === "undefined") return;

      const computePosition = () => {
        const anchorEl =
          anchorRef?.current ?? anchorMarkerRef.current?.parentElement ?? null;
        const popoutEl = popoutRef.current;
        if (!anchorEl || !popoutEl) return;

        const anchorRect = anchorEl.getBoundingClientRect();
        if (
          (anchorRect.width === 0 && anchorRect.height === 0) ||
          anchorRect.bottom < -8 ||
          anchorRect.top > window.innerHeight + 8
        ) {
          onDismissRef.current?.();
          return;
        }

        const popRect = popoutEl.getBoundingClientRect();
        const margin = 12;
        const gap = 6;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const popW = popRect.width || 272;
        const popH = popRect.height || 92;

        let desiredLeft = anchorRect.left;
        if (align === "center") {
          desiredLeft = anchorRect.left + anchorRect.width / 2 - popW / 2;
        } else if (align === "right") {
          desiredLeft = anchorRect.right - popW;
        }
        const clampedLeft = Math.max(
          margin,
          Math.min(desiredLeft, vw - popW - margin),
        );

        const spaceBelow = vh - anchorRect.bottom - gap - margin;
        const spaceAbove = anchorRect.top - gap - margin;
        let placeAbove = openUpward;
        if (!placeAbove && popH > spaceBelow && spaceAbove > spaceBelow) {
          placeAbove = true;
        } else if (placeAbove && popH > spaceAbove && spaceBelow > spaceAbove) {
          placeAbove = false;
        }

        const rawTop = placeAbove
          ? anchorRect.top - gap - popH
          : anchorRect.bottom + gap;
        const clampedTop = Math.max(
          margin,
          Math.min(rawTop, vh - popH - margin),
        );

        setCoords((prev) =>
          Math.abs(prev.top - clampedTop) < 0.5 &&
          Math.abs(prev.left - clampedLeft) < 0.5 &&
          prev.ready
            ? prev
            : { top: clampedTop, left: clampedLeft, ready: true },
        );
      };

      computePosition();

      const handleViewportChange = () => {
        computePosition();
      };

      window.addEventListener("scroll", handleViewportChange, true);
      window.addEventListener("resize", handleViewportChange);
      return () => {
        window.removeEventListener("scroll", handleViewportChange, true);
        window.removeEventListener("resize", handleViewportChange);
      };
    }, [
      canPortal,
      anchorRef,
      align,
      openUpward,
      title,
      description,
      widthClass,
    ]);

    const popoutBody = (
      <>
        <div
          className={cn(
            "text-[10px] font-black uppercase tracking-wider leading-tight",
            isDark ? "text-blue-400" : "text-blue-700",
          )}
        >
          {title}
        </div>
        <div
          className={cn(
            "mt-1 text-[11px] font-medium normal-case tracking-normal leading-relaxed",
            isDark ? "text-zinc-300" : "text-zinc-600",
          )}
        >
          {description}
        </div>
      </>
    );

    if (!canPortal) {
      return (
        <div
          id={id}
          role="tooltip"
          data-asr-stat-popout="true"
          className={cn(
            "absolute z-40 rounded-xl border px-3 py-2.5 text-left shadow-2xl",
            openUpward ? "bottom-full mb-1.5" : "top-full mt-1.5",
            align === "left"
              ? "left-0"
              : align === "right"
                ? "right-0"
                : "left-1/2 -translate-x-1/2",
            widthClass,
            isDark
              ? "bg-zinc-950 border-white/15 text-zinc-200"
              : "bg-white border-black/15 text-zinc-800",
          )}
        >
          {popoutBody}
        </div>
      );
    }

    const popoutNode = (
      <div
        ref={popoutRef}
        id={id}
        role="tooltip"
        data-asr-stat-popout="true"
        onClick={
          interactive && onDismiss
            ? (e) => {
                e.stopPropagation();
                onDismiss();
              }
            : undefined
        }
        style={{
          top: `${coords.top}px`,
          left: `${coords.left}px`,
          visibility: coords.ready ? "visible" : "hidden",
        }}
        className={cn(
          "fixed z-[250] rounded-xl border px-3 py-2.5 text-left shadow-2xl max-w-[calc(100vw-24px)]",
          coords.ready && "asr-fade-in",
          widthClass,
          interactive
            ? "pointer-events-auto cursor-pointer"
            : "pointer-events-none",
          isDark
            ? "bg-zinc-950 border-white/15 text-zinc-200"
            : "bg-white border-black/15 text-zinc-800",
        )}
      >
        {popoutBody}
      </div>
    );

    return (
      <>
        <span
          ref={anchorMarkerRef}
          aria-hidden="true"
          hidden
          className="hidden"
        />
        {createPortal(popoutNode, document.body)}
      </>
    );
  },
);

export function shouldFlipPopoutUpward(el: HTMLElement | null): boolean {
  if (!el || typeof window === "undefined") return false;
  const rect = el.getBoundingClientRect();
  return window.innerHeight - rect.bottom < 145 && rect.top > 155;
}

export const CompactKpiStrip = React.memo(
  ({
    items,
    theme,
    className,
    statContext,
    interactiveHints = true,
  }: {
    items: KpiStripItem[];
    theme: "light" | "dark";
    className?: string;
    statContext?: "player" | "setter" | "challenge" | "team" | "region";
    interactiveHints?: boolean;
  }) => {
    const [pinnedKey, setPinnedKey] = useState<string | null>(null);
    const [hoveredKey, setHoveredKey] = useState<string | null>(null);
    const [openUpward, setOpenUpward] = useState(false);
    const rootRef = useRef<HTMLDivElement>(null);
    const cellRefs = useRef<Record<string, HTMLElement | null>>({});
    const activeCellRef = useRef<HTMLElement | null>(null);
    const isDark = theme === "dark";

    const enrichedItems = useMemo(
      () =>
        items.map((item) => {
          const def = interactiveHints
            ? resolveStatDefinition(item.label, statContext)
            : null;
          return {
            ...item,
            resolvedHint: interactiveHints
              ? (item.hint ?? def?.description)
              : undefined,
            resolvedTitle: item.hintTitle ?? def?.title ?? item.label,
          };
        }),
      [items, statContext, interactiveHints],
    );

    const activeKey = interactiveHints ? (pinnedKey ?? hoveredKey) : null;
    const activeIndex = activeKey
      ? enrichedItems.findIndex(
          (i) => i.label === activeKey && Boolean(i.resolvedHint),
        )
      : -1;
    const activeItem = activeIndex >= 0 ? enrichedItems[activeIndex] : null;
    activeCellRef.current = activeItem
      ? (cellRefs.current[activeItem.label] ?? rootRef.current)
      : null;

    useEffect(() => {
      if (!pinnedKey) return;
      const handlePointerDown = (e: PointerEvent) => {
        if (isInsideStatPopout(e.target)) return;
        if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
          setPinnedKey(null);
        }
      };
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setPinnedKey(null);
          setHoveredKey(null);
        }
      };
      document.addEventListener("pointerdown", handlePointerDown);
      window.addEventListener("keydown", handleKeyDown, true);
      return () => {
        document.removeEventListener("pointerdown", handlePointerDown);
        window.removeEventListener("keydown", handleKeyDown, true);
      };
    }, [pinnedKey]);

    const popoutAlign: "left" | "center" | "right" =
      activeIndex <= 0
        ? "left"
        : activeIndex >= enrichedItems.length - 1
          ? "right"
          : "center";

    return (
      <div
        ref={rootRef}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse") {
            setHoveredKey(null);
          }
        }}
        className={cn("relative flex flex-col", className)}
      >
        <div
          className={cn(
            "grid border rounded-2xl overflow-hidden divide-x",
            enrichedItems.length === 2
              ? "grid-cols-2"
              : enrichedItems.length === 3
                ? "grid-cols-3"
                : "grid-cols-4",
            isDark
              ? "bg-zinc-950/70 border-white/[0.08] divide-white/[0.06]"
              : "bg-zinc-50/80 border-black/[0.08] divide-black/[0.06]",
          )}
        >
          {enrichedItems.map((item) => {
            const hasAction = Boolean(item.onClick);
            const hasHint = Boolean(item.resolvedHint);
            const clickable = hasAction || hasHint;
            const isHintOpen = activeItem?.label === item.label;
            const isSelected = hasAction
              ? Boolean(item.active)
              : pinnedKey === item.label;
            const isEmojiOnly = isEmojiOnlyStatLabel(item.label);

            const inner = (
              <>
                <span
                  className={cn(
                    isEmojiOnly
                      ? "text-[13px] leading-none tracking-normal"
                      : "text-[8.5px] min-[375px]:text-[9px] sm:text-[10px] font-black uppercase tracking-[0.02em] min-[375px]:tracking-[0.05em] sm:tracking-[0.12em] leading-tight whitespace-normal break-keep",
                    "text-center max-w-full transition-colors",
                    item.active
                      ? isDark
                        ? "text-blue-400"
                        : "text-blue-700"
                      : hasAction
                        ? isDark
                          ? "text-zinc-400 group-hover:text-zinc-200 underline decoration-zinc-700 underline-offset-4"
                          : "text-zinc-600 group-hover:text-zinc-900 underline decoration-zinc-300 underline-offset-4"
                        : isDark
                          ? "text-zinc-400"
                          : "text-zinc-600",
                    !hasAction &&
                      hasHint &&
                      cn(
                        "pb-0.5 border-b border-dotted",
                        isDark
                          ? "border-zinc-600 group-hover:text-zinc-200 group-hover:border-zinc-400"
                          : "border-zinc-400 group-hover:text-zinc-900 group-hover:border-zinc-600",
                      ),
                  )}
                >
                  {item.label}
                </span>
                <span
                  className={cn(
                    "text-[14px] sm:text-base font-black tabular-nums tracking-tight leading-none mt-1.5 text-center max-w-full",
                    item.accentClass ||
                      (isDark ? "text-white" : "text-zinc-950"),
                  )}
                >
                  {item.value}
                </span>
                {item.active && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0 inset-x-3 h-[2px] rounded-full bg-blue-500"
                  />
                )}
              </>
            );

            if (clickable) {
              return (
                <button
                  key={item.label}
                  ref={(el) => {
                    cellRefs.current[item.label] = el;
                  }}
                  type="button"
                  aria-label={
                    isEmojiOnly
                      ? `${item.resolvedTitle}: ${typeof item.value === "string" || typeof item.value === "number" ? item.value : ""}`
                      : undefined
                  }
                  onPointerEnter={(e) => {
                    if (e.pointerType === "mouse" && hasHint) {
                      setOpenUpward(shouldFlipPopoutUpward(e.currentTarget));
                      setHoveredKey(item.label);
                    }
                  }}
                  onPointerLeave={(e) => {
                    if (e.pointerType === "mouse") {
                      setHoveredKey((prev) =>
                        prev === item.label ? null : prev,
                      );
                    }
                  }}
                  onClick={(e) => {
                    if (item.onClick) {
                      setPinnedKey(null);
                      setHoveredKey(null);
                      item.onClick();
                    } else if (hasHint) {
                      setOpenUpward(shouldFlipPopoutUpward(e.currentTarget));
                      setPinnedKey((prev) =>
                        prev === item.label ? null : item.label,
                      );
                    }
                  }}
                  aria-pressed={hasAction ? Boolean(item.active) : undefined}
                  aria-expanded={!hasAction && hasHint ? isHintOpen : undefined}
                  className={cn(
                    "group relative min-w-0 flex flex-col items-center justify-center py-3 px-1 sm:px-2 min-h-[58px] transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 cursor-pointer",
                    isSelected
                      ? isDark
                        ? "bg-white/[0.04]"
                        : "bg-black/[0.03]"
                      : isDark
                        ? "hover:bg-white/[0.03]"
                        : "hover:bg-black/[0.02]",
                  )}
                >
                  {inner}
                </button>
              );
            }

            return (
              <div
                key={item.label}
                ref={(el) => {
                  cellRefs.current[item.label] = el;
                }}
                className="relative min-w-0 flex flex-col items-center justify-center py-3 px-1 sm:px-2 min-h-[58px]"
              >
                {inner}
              </div>
            );
          })}
        </div>
        {activeItem?.resolvedHint && (
          <StatHintPopout
            title={activeItem.resolvedTitle}
            description={activeItem.resolvedHint}
            theme={theme}
            align={popoutAlign}
            openUpward={openUpward}
            interactive={Boolean(pinnedKey)}
            anchorRef={activeCellRef}
            onDismiss={() => {
              setPinnedKey(null);
              setHoveredKey(null);
            }}
          />
        )}
      </div>
    );
  },
);

export interface CompactPromoFooterProps {
  scope: PromoScope;
  entityKey?: string;
  entityKind?: "player" | "setter" | "challenge" | "gym" | "team" | "region";
  entityName?: string;
  entitySlug?: string;
  entityCountry?: string;
  entityState?: string;
  entityLocation?: string;
  hasPaidSponsor?: boolean;
  isCertifiedSetter?: boolean;
  sendCount?: number;
  challengeCount?: number;
  onSubmitSend?: () => void;
  onSetChallenge?: () => void;
  theme: "light" | "dark";
  className?: string;
}

const PROMO_ICON_MAP: Record<PromoIconName, React.ReactNode> = {
  plus: <Plus size={15} strokeWidth={2.5} />,
  network: <Network size={15} />,
  waypoints: <Waypoints size={15} />,
  zap: <Zap size={15} />,
  globe: <Globe size={15} />,
  "trending-up": <TrendingUp size={15} />,
  building: <Building2 size={15} />,
  "shopping-bag": <ShoppingBag size={15} />,
  "book-open": <BookOpen size={15} />,
  youtube: <YoutubeIcon size={15} />,
};

const PROMO_ACCENT_STYLES: Record<
  PromoAccent,
  { badge: string; hoverDark: string; hoverLight: string; ctaText: string }
> = {
  purple: {
    badge: "bg-purple-500/12 text-purple-700 dark:text-purple-400",
    hoverDark: "hover:border-purple-500/35 hover:bg-purple-500/[0.05]",
    hoverLight: "hover:border-purple-500/40 hover:bg-purple-50/60",
    ctaText: "text-purple-700 dark:text-purple-400",
  },
  blue: {
    badge: "bg-blue-500/12 text-blue-700 dark:text-blue-400",
    hoverDark: "hover:border-blue-500/35 hover:bg-blue-500/[0.05]",
    hoverLight: "hover:border-blue-500/40 hover:bg-blue-50/60",
    ctaText: "text-blue-700 dark:text-blue-400",
  },
  orange: {
    badge: "bg-[#f4792f]/12 text-[#d65317] dark:text-[#f99b52]",
    hoverDark: "hover:border-[#f4792f]/35 hover:bg-[#f4792f]/[0.05]",
    hoverLight: "hover:border-[#f4792f]/40 hover:bg-orange-50/60",
    ctaText: "text-[#d65317] dark:text-[#f99b52]",
  },
  emerald: {
    badge: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400",
    hoverDark: "hover:border-emerald-500/35 hover:bg-emerald-500/[0.05]",
    hoverLight: "hover:border-emerald-500/40 hover:bg-emerald-50/60",
    ctaText: "text-emerald-700 dark:text-emerald-400",
  },
  amber: {
    badge: "bg-amber-500/12 text-amber-700 dark:text-amber-400",
    hoverDark: "hover:border-amber-500/35 hover:bg-amber-500/[0.05]",
    hoverLight: "hover:border-amber-500/40 hover:bg-amber-50/60",
    ctaText: "text-amber-700 dark:text-amber-400",
  },
  zinc: {
    badge: "bg-zinc-500/12 text-zinc-700 dark:text-zinc-300",
    hoverDark: "hover:border-white/20 hover:bg-white/[0.03]",
    hoverLight: "hover:border-black/20 hover:bg-zinc-100/70",
    ctaText: "text-zinc-700 dark:text-zinc-300",
  },
};

export const AdoptChallengeStrip = React.memo(
  ({
    challengeName,
    locationLabel,
    theme,
    className,
  }: {
    challengeName?: string;
    locationLabel?: string;
    theme: "light" | "dark";
    className?: string;
  }) => {
    const isDark = theme === "dark";
    const href = getAdoptChallengeHref(challengeName, locationLabel);

    return (
      <a
        href={href}
        onClick={() => {
          trackEvent("outbound_click", {
            link_url: href,
            link_type: "promo_adopt_challenge",
            promo_scope: "challenge",
          });
        }}
        className={cn(
          "w-full min-h-[44px] px-3.5 py-2 rounded-xl border flex items-center justify-between gap-2.5 transition-colors group outline-none focus-visible:ring-2 focus-visible:ring-amber-500",
          isDark
            ? "bg-amber-500/[0.06] border-amber-500/20 hover:bg-amber-500/[0.11] hover:border-amber-500/35"
            : "bg-amber-50/75 border-amber-500/25 hover:bg-amber-100/70 hover:border-amber-500/40",
          className,
        )}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0"
            aria-hidden="true"
          />
          <span
            className={cn(
              "text-[11px] font-black uppercase tracking-wider truncate",
              isDark ? "text-zinc-100" : "text-zinc-900",
            )}
          >
            Adopt This Challenge
          </span>
          <span className="hidden sm:inline text-[11px] opacity-65 truncate">
            · Fund upkeep &amp; showcase your brand
          </span>
        </div>
        <span
          className={cn(
            "text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1 shrink-0",
            isDark ? "text-amber-400" : "text-amber-700",
          )}
        >
          <span>Inquire</span>
          <ArrowUpRight size={13} />
        </span>
      </a>
    );
  },
);

const CompactPromoFooterInner = React.memo(
  ({
    scope,
    entityKind,
    entityName,
    entitySlug,
    entityCountry,
    entityState,
    entityLocation,
    hasPaidSponsor,
    isCertifiedSetter,
    sendCount,
    challengeCount,
    onSubmitSend,
    onSetChallenge,
    theme,
    className,
  }: Omit<CompactPromoFooterProps, "entityKey">) => {
    const openSubmitModal = useAppStore((s) => s.openSubmitModal);
    const userLocation = useAppStore((s) => s.userLocation);
    const isDark = theme === "dark";

    const [chosenId] = useState<PromoId>(
      () =>
        pickRandomPromo({
          scope,
          theme,
          entityKind,
          entityName,
          entitySlug,
          entityCountry,
          entityState,
          entityLocation,
          userLocation,
          hasPaidSponsor,
          isCertifiedSetter,
          sendCount,
          challengeCount,
        }).id,
    );

    const promo = useMemo(() => {
      const eligible = getEligiblePromos({
        scope,
        theme,
        entityKind,
        entityName,
        entitySlug,
        entityCountry,
        entityState,
        entityLocation,
        userLocation,
        hasPaidSponsor,
        isCertifiedSetter,
        sendCount,
        challengeCount,
      });
      return eligible.find((p) => p.id === chosenId) || eligible[0];
    }, [
      chosenId,
      scope,
      theme,
      entityKind,
      entityName,
      entitySlug,
      entityCountry,
      entityState,
      entityLocation,
      userLocation,
      hasPaidSponsor,
      isCertifiedSetter,
      sendCount,
      challengeCount,
    ]);

    if (!promo) return null;

    const accent = PROMO_ACCENT_STYLES[promo.accent];
    const baseClasses = cn(
      "w-full min-h-[52px] px-3.5 py-3 rounded-xl border flex items-center justify-between gap-3 transition-colors group text-left outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
      isDark
        ? cn("bg-zinc-950/70 border-white/[0.08]", accent.hoverDark)
        : cn("bg-zinc-50 border-black/[0.08]", accent.hoverLight),
      className,
    );

    const innerContent = (
      <>
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={cn(
              "w-8 h-8 rounded-lg flex items-center justify-center shrink-0",
              accent.badge,
            )}
          >
            {PROMO_ICON_MAP[promo.icon]}
          </div>
          <div className="flex flex-col min-w-0">
            <span
              className={cn(
                "text-xs font-black uppercase tracking-tight truncate",
                isDark ? "text-zinc-100" : "text-zinc-900",
              )}
            >
              {promo.title}
            </span>
            <span className="text-[11px] opacity-60 truncate">
              {promo.subtitle}
            </span>
          </div>
        </div>
        {promo.ctaLabel ? (
          <span
            className={cn(
              "text-[11px] font-black uppercase tracking-wider inline-flex items-center gap-1 shrink-0",
              accent.ctaText,
            )}
          >
            <span>{promo.ctaLabel}</span>
            <ArrowUpRight size={13} />
          </span>
        ) : (
          <ArrowUpRight
            size={15}
            className="opacity-50 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all shrink-0"
          />
        )}
      </>
    );

    if (promo.action === "submit" || promo.action === "submit-challenge") {
      return (
        <button
          type="button"
          onClick={() => {
            trackEvent("promo_click", {
              promo_id: promo.id,
              promo_scope: scope,
            });
            if (promo.action === "submit-challenge") {
              if (onSetChallenge) {
                onSetChallenge();
              } else {
                openSubmitModal({
                  mode: "challenge",
                  ...(entityKind === "region" && entityCountry
                    ? { country: entityCountry }
                    : {}),
                });
              }
            } else if (onSubmitSend) {
              onSubmitSend();
            } else {
              openSubmitModal();
            }
          }}
          className={cn(baseClasses, "cursor-pointer")}
        >
          {innerContent}
        </button>
      );
    }

    const href = promo.href || "#";
    const isMailto = href.startsWith("mailto:");

    return (
      <a
        href={href}
        target={isMailto ? undefined : "_blank"}
        rel={isMailto ? undefined : "noopener noreferrer"}
        onClick={() => {
          trackEvent("outbound_click", {
            link_url: href,
            link_type: promo.analyticsType,
            promo_scope: scope,
          });
        }}
        className={baseClasses}
      >
        {innerContent}
      </a>
    );
  },
);

export const CompactPromoFooter = React.memo(
  ({ entityKey, ...rest }: CompactPromoFooterProps) => {
    const lowSendFlag =
      typeof rest.sendCount === "number" && rest.sendCount <= 2 ? "1" : "0";
    const emptyRegionFlag =
      rest.entityKind === "region" && rest.challengeCount === 0 ? "1" : "0";
    const rotationKey = `${rest.scope}|${entityKey || ""}|${rest.hasPaidSponsor ? "1" : "0"}|${lowSendFlag}|${emptyRegionFlag}`;
    return <CompactPromoFooterInner key={rotationKey} {...rest} />;
  },
);

export const SectionTitle = React.memo(
  ({
    children,
    className,
    noPadding,
  }: {
    children: React.ReactNode;
    className?: string;
    noPadding?: boolean;
  }) => (
    <span
      className={cn(
        "text-[11px] font-black uppercase tracking-[0.16em] text-zinc-600 dark:text-zinc-400",
        !noPadding && "pl-0.5",
        className,
      )}
    >
      {children}
    </span>
  ),
);

export interface SegmentedOption<T extends string> {
  value: T;
  label: React.ReactNode;
  ariaLabel?: string;
}

export function InspectorSegmentedControl<T extends string>({
  options,
  value,
  onChange,
  theme,
  ariaLabel,
  className,
  fullWidth = false,
  equalWidth = true,
  roleVariant = "group",
  tone = "primary",
  size = "md",
  highlightUnselected = false,
}: {
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T | "";
  onChange: (next: NoInfer<T>) => void;
  theme: "light" | "dark";
  ariaLabel: string;
  className?: string;
  fullWidth?: boolean;
  equalWidth?: boolean;
  roleVariant?: "group" | "tablist";
  tone?: "primary" | "subtle" | "accent";
  size?: "sm" | "md";
  highlightUnselected?: boolean;
}) {
  const isDark = theme === "dark";
  const isTablist = roleVariant === "tablist";
  const isSubtle = tone === "subtle";
  const isAccent = tone === "accent";
  const isSmall = size === "sm";
  const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const isUnselected = !options.some((opt) => opt.value === value);

  const handleKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (!isTablist || options.length < 2) return;
    let nextIdx = -1;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % options.length;
    else if (e.key === "ArrowLeft")
      nextIdx = (idx - 1 + options.length) % options.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = options.length - 1;
    if (nextIdx !== -1) {
      e.preventDefault();
      onChange(options[nextIdx].value);
      btnRefs.current[nextIdx]?.focus();
    }
  };

  return (
    <div
      role={isTablist ? "tablist" : "group"}
      aria-label={ariaLabel}
      className={cn(
        "items-center rounded-xl border transition-colors",
        isAccent ? "p-1 gap-1" : "p-0.5",
        fullWidth
          ? "flex w-full"
          : equalWidth
            ? "inline-grid grid-flow-col auto-cols-fr"
            : "inline-flex",
        highlightUnselected && isUnselected
          ? isDark
            ? "bg-blue-500/10 border-blue-500/65 ring-1 ring-blue-500/35"
            : "bg-blue-50/80 border-blue-500/65 ring-1 ring-blue-500/30"
          : isAccent
            ? isDark
              ? "bg-zinc-950 border-white/[0.14]"
              : "bg-zinc-100 border-black/[0.14]"
            : isDark
              ? "bg-zinc-900 border-white/[0.08]"
              : "bg-zinc-100 border-black/[0.08]",
        className,
      )}
    >
      {options.map((opt, idx) => {
        const isActive = value === opt.value;
        return (
          <button
            key={opt.value}
            ref={(el) => {
              btnRefs.current[idx] = el;
            }}
            type="button"
            role={isTablist ? "tab" : undefined}
            aria-selected={isTablist ? isActive : undefined}
            aria-pressed={!isTablist ? isActive : undefined}
            tabIndex={
              isTablist ? (isActive || (isUnselected && idx === 0) ? 0 : -1) : undefined
            }
            aria-label={opt.ariaLabel}
            onClick={() => onChange(opt.value)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={cn(
              isSmall
                ? "px-1.5 sm:px-2.5 h-[44px] sm:h-[30px] rounded-[9px]"
                : isAccent
                  ? "px-2.5 sm:px-3 h-[44px] sm:h-[40px] rounded-[9px]"
                  : "px-1.5 sm:px-3 h-[44px] sm:h-[36px] rounded-[10px]",
              !fullWidth &&
                (isSmall
                  ? "min-w-[36px] sm:min-w-[32px]"
                  : "min-w-[44px] sm:min-w-[36px]"),
              "flex items-center justify-center font-black uppercase tracking-wide sm:tracking-wider transition-all cursor-pointer whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
              isAccent ? "font-display text-xs" : "text-[9.5px] sm:text-[10px]",
              fullWidth && "flex-1 min-w-0",
              isActive
                ? isAccent
                  ? "bg-blue-600 text-white shadow-[0_4px_14px_rgba(37,99,235,0.45)] ring-1 ring-inset ring-blue-400/50"
                  : isSubtle
                    ? isDark
                      ? "bg-blue-500/20 text-blue-200 ring-1 ring-inset ring-blue-500/40"
                      : "bg-blue-500/12 text-blue-800 ring-1 ring-inset ring-blue-500/30"
                    : isDark
                      ? "bg-white text-black shadow-xs"
                      : "bg-zinc-900 text-white shadow-xs"
                : isAccent
                  ? isDark
                    ? "text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.04]"
                    : "text-zinc-500 hover:text-zinc-900 hover:bg-black/[0.04]"
                  : isDark
                    ? "text-zinc-400 hover:text-white"
                    : "text-zinc-600 hover:text-zinc-950",
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export function SeasonSegmentedControl({
  value,
  onChange,
  theme,
  ariaLabel = "Season",
  allTimeAriaLabel = "All-Time",
  seasonLabel = ACTIVE_SEASON_LABEL,
  seasonAriaLabel,
  className,
  size = "md",
  tone = "primary",
  fullWidth = false,
}: {
  value: "all-time" | "2026";
  onChange: (next: "all-time" | "2026") => void;
  theme: "light" | "dark";
  ariaLabel?: string;
  allTimeAriaLabel?: string;
  seasonLabel?: string;
  seasonAriaLabel?: string;
  className?: string;
  size?: "sm" | "md";
  tone?: "primary" | "subtle";
  fullWidth?: boolean;
}) {
  return (
    <InspectorSegmentedControl<"all-time" | "2026">
      ariaLabel={ariaLabel}
      roleVariant="tablist"
      equalWidth
      fullWidth={fullWidth}
      size={size}
      tone={tone}
      theme={theme}
      value={value}
      onChange={onChange}
      className={cn(!fullWidth && "shrink-0", className)}
      options={[
        { value: "all-time", label: "ALL-TIME", ariaLabel: allTimeAriaLabel },
        {
          value: "2026",
          label: seasonLabel,
          ariaLabel: seasonAriaLabel || `${seasonLabel} season`,
        },
      ]}
    />
  );
}

type DivisionSegmentedControlProps =
  | {
      includeAll: true;
      value: "ALL" | "M" | "F" | "";
      onChange: (next: "ALL" | "M" | "F") => void;
      theme: "light" | "dark";
      ariaLabel?: string;
      highlightUnselected?: boolean;
      className?: string;
      size?: "sm" | "md";
      tone?: "primary" | "subtle";
      maleCount?: number;
      femaleCount?: number;
    }
  | {
      includeAll?: false;
      value: "M" | "F" | "";
      onChange: (next: "M" | "F") => void;
      theme: "light" | "dark";
      ariaLabel?: string;
      highlightUnselected?: boolean;
      className?: string;
      size?: "sm" | "md";
      tone?: "primary" | "subtle";
      maleCount?: number;
      femaleCount?: number;
    };

export function DivisionSegmentedControl(props: DivisionSegmentedControlProps) {
  const {
    theme,
    ariaLabel = "Division",
    highlightUnselected = false,
    className,
    size = "md",
    tone = "primary",
    maleCount,
    femaleCount,
  } = props;

  const maleLabel = typeof maleCount === "number" ? `M (${maleCount})` : "M";
  const femaleLabel =
    typeof femaleCount === "number" ? `F (${femaleCount})` : "F";
  const maleAria =
    typeof maleCount === "number"
      ? `Men's division (${maleCount})`
      : "Men's division";
  const femaleAria =
    typeof femaleCount === "number"
      ? `Women's division (${femaleCount})`
      : "Women's division";

  if (props.includeAll === true) {
    return (
      <InspectorSegmentedControl<"ALL" | "M" | "F">
        ariaLabel={ariaLabel}
        roleVariant="tablist"
        equalWidth
        size={size}
        tone={tone}
        theme={theme}
        value={props.value}
        onChange={props.onChange}
        highlightUnselected={highlightUnselected}
        className={cn("shrink-0", className)}
        options={[
          { value: "ALL", label: "ALL", ariaLabel: "All divisions" },
          { value: "M", label: maleLabel, ariaLabel: maleAria },
          { value: "F", label: femaleLabel, ariaLabel: femaleAria },
        ]}
      />
    );
  }

  return (
    <InspectorSegmentedControl<"M" | "F">
      ariaLabel={ariaLabel}
      roleVariant="tablist"
      equalWidth
      size={size}
      tone={tone}
      theme={theme}
      value={props.value}
      onChange={props.onChange}
      highlightUnselected={highlightUnselected}
      className={cn("shrink-0", className)}
      options={[
        { value: "M", label: maleLabel, ariaLabel: maleAria },
        { value: "F", label: femaleLabel, ariaLabel: femaleAria },
      ]}
    />
  );
}

export interface InspectorSpecItem {
  label: string;
  value: React.ReactNode;
  fullWidth?: boolean;
  hint?: string;
  hintTitle?: string;
  /** Set false when value contains its own interactive controls (e.g. Copy GPS button) */
  interactiveHint?: boolean;
}

export const InspectorSpecGrid = React.memo(
  ({
    items,
    theme,
    className,
    statContext,
  }: {
    items: ReadonlyArray<InspectorSpecItem>;
    theme: "light" | "dark";
    className?: string;
    statContext?: "player" | "setter" | "challenge" | "team" | "region";
  }) => {
    const [pinnedKey, setPinnedKey] = useState<string | null>(null);
    const [hoveredKey, setHoveredKey] = useState<string | null>(null);
    const [openUpward, setOpenUpward] = useState(false);
    const rootRef = useRef<HTMLDivElement>(null);
    const isDark = theme === "dark";
    const activeKey = pinnedKey ?? hoveredKey;

    useEffect(() => {
      if (!pinnedKey) return;
      const handlePointerDown = (e: PointerEvent) => {
        if (isInsideStatPopout(e.target)) return;
        if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
          setPinnedKey(null);
        }
      };
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setPinnedKey(null);
          setHoveredKey(null);
        }
      };
      document.addEventListener("pointerdown", handlePointerDown);
      window.addEventListener("keydown", handleKeyDown, true);
      return () => {
        document.removeEventListener("pointerdown", handlePointerDown);
        window.removeEventListener("keydown", handleKeyDown, true);
      };
    }, [pinnedKey]);

    const enriched = useMemo(
      () =>
        (items || []).map((item) => {
          const allowHint =
            item.interactiveHint !== false &&
            item.label.trim().toLowerCase() !== "coordinates";
          const def = allowHint
            ? resolveStatDefinition(item.label, statContext)
            : null;
          return {
            ...item,
            resolvedHint: allowHint ? (item.hint ?? def?.description) : undefined,
            resolvedTitle: item.hintTitle ?? def?.title ?? item.label,
          };
        }),
      [items, statContext],
    );

    if (!enriched.length) return null;
    const regular = enriched.filter((item) => !item.fullWidth);
    const wide = enriched.filter((item) => item.fullWidth);

    const renderLabel = (
      item: InspectorSpecItem & { resolvedHint?: string },
    ) => {
      const isEmojiOnly = isEmojiOnlyStatLabel(item.label);
      return (
        <span className="inline-flex items-center max-w-full">
          <span
            className={cn(
              isEmojiOnly
                ? "text-[13px] leading-none tracking-normal"
                : "text-[9.5px] sm:text-[10px] font-black uppercase tracking-[0.08em] sm:tracking-[0.14em] leading-snug",
              isDark ? "text-zinc-400" : "text-zinc-600",
              "transition-colors",
              item.resolvedHint &&
                cn(
                  "pb-0.5 border-b border-dotted",
                  isDark
                    ? "border-zinc-600 group-hover:text-zinc-200 group-hover:border-zinc-400"
                    : "border-zinc-400 group-hover:text-zinc-900 group-hover:border-zinc-600",
                ),
            )}
          >
            {item.label}
          </span>
        </span>
      );
    };

    return (
      <div
        ref={rootRef}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse") {
            setHoveredKey(null);
          }
        }}
        className={cn(
          "rounded-2xl border",
          isDark
            ? "bg-zinc-950/70 border-white/[0.08]"
            : "bg-zinc-50/80 border-black/[0.08]",
          className,
        )}
      >
        {regular.length > 0 && (
          <div className="grid grid-cols-2">
            {regular.map((item, idx) => {
              const isLeftCol = idx % 2 === 0;
              const isOddTotal = regular.length % 2 === 1;
              const isOrphanLast = isOddTotal && idx === regular.length - 1;
              const isFirstRow = idx === 0 || (idx === 1 && !isOrphanLast);
              const isLastRow =
                wide.length === 0 &&
                (isOrphanLast || idx >= regular.length - (isOddTotal ? 1 : 2));
              const isOpen = Boolean(
                item.resolvedHint && activeKey === item.label,
              );
              const isPinned = pinnedKey === item.label;
              const isEmojiOnly = isEmojiOnlyStatLabel(item.label);

              const cornerRadiusCls = cn(
                idx === 0 && isOrphanLast && "rounded-t-2xl",
                idx === 0 && !isOrphanLast && "rounded-tl-2xl",
                isFirstRow && idx === 1 && "rounded-tr-2xl",
                isLastRow && isOrphanLast && "rounded-b-2xl",
                isLastRow && !isOrphanLast && isLeftCol && "rounded-bl-2xl",
                isLastRow && !isOrphanLast && !isLeftCol && "rounded-br-2xl",
              );

              const cellBorderCls = cn(
                isOrphanLast && "col-span-2",
                isLeftCol &&
                  !isOrphanLast &&
                  (isDark
                    ? "border-r border-white/[0.06]"
                    : "border-r border-black/[0.06]"),
                (!isLastRow || wide.length > 0) &&
                  (isDark
                    ? "border-b border-white/[0.06]"
                    : "border-b border-black/[0.06]"),
              );

              if (item.resolvedHint) {
                return (
                  <div
                    key={item.label}
                    className={cn("relative min-w-0", cellBorderCls)}
                  >
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      aria-label={
                        isEmojiOnly
                          ? `${item.resolvedTitle}: ${typeof item.value === "string" || typeof item.value === "number" ? item.value : ""}`
                          : undefined
                      }
                      onPointerEnter={(e) => {
                        if (e.pointerType === "mouse") {
                          setOpenUpward(
                            shouldFlipPopoutUpward(e.currentTarget),
                          );
                          setHoveredKey(item.label);
                        }
                      }}
                      onPointerLeave={(e) => {
                        if (e.pointerType === "mouse") {
                          setHoveredKey((prev) =>
                            prev === item.label ? null : prev,
                          );
                        }
                      }}
                      onClick={(e) => {
                        setOpenUpward(shouldFlipPopoutUpward(e.currentTarget));
                        setPinnedKey((prev) =>
                          prev === item.label ? null : item.label,
                        );
                      }}
                      className={cn(
                        "group w-full h-full px-3.5 py-2.5 flex flex-col items-start gap-0.5 min-w-0 text-left transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500",
                        cornerRadiusCls,
                        isPinned
                          ? isDark
                            ? "bg-white/[0.04]"
                            : "bg-black/[0.03]"
                          : isDark
                            ? "hover:bg-white/[0.025]"
                            : "hover:bg-black/[0.02]",
                      )}
                    >
                      {renderLabel(item)}
                      <span
                        className={cn(
                          "text-sm font-black uppercase tracking-tight tabular-nums break-words",
                          isDark ? "text-zinc-100" : "text-zinc-900",
                        )}
                      >
                        {item.value}
                      </span>
                    </button>
                    {isOpen && (
                      <StatHintPopout
                        title={item.resolvedTitle}
                        description={item.resolvedHint}
                        theme={theme}
                        align={
                          isOrphanLast
                            ? "left"
                            : isLeftCol
                              ? "left"
                              : "right"
                        }
                        widthClass={
                          isOrphanLast
                            ? "w-64 sm:w-72 max-w-full"
                            : "w-64 sm:w-72 max-w-[calc(200%-0.25rem)]"
                        }
                        openUpward={openUpward}
                        interactive={Boolean(pinnedKey)}
                        onDismiss={() => {
                          setPinnedKey(null);
                          setHoveredKey(null);
                        }}
                      />
                    )}
                  </div>
                );
              }

              return (
                <div
                  key={item.label}
                  className={cn(
                    "px-3.5 py-2.5 flex flex-col gap-0.5 min-w-0",
                    cellBorderCls,
                  )}
                >
                  {renderLabel(item)}
                  <span
                    className={cn(
                      "text-sm font-black uppercase tracking-tight tabular-nums break-words",
                      isDark ? "text-zinc-100" : "text-zinc-900",
                    )}
                  >
                    {item.value}
                  </span>
                </div>
              );
            })}
          </div>
        )}
        {wide.length > 0 && (
          <div
            className={cn(
              "divide-y",
              isDark ? "divide-white/[0.06]" : "divide-black/[0.06]",
            )}
          >
            {wide.map((item, idx) => {
              const isFirstWideOnly = regular.length === 0 && idx === 0;
              const isLastWide = idx === wide.length - 1;
              const isOpen = Boolean(
                item.resolvedHint && activeKey === item.label,
              );
              const isPinned = pinnedKey === item.label;
              const cornerCls = cn(
                isFirstWideOnly && "rounded-t-2xl",
                isLastWide && "rounded-b-2xl",
              );

              if (item.resolvedHint) {
                return (
                  <div key={item.label} className="relative min-w-0">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onPointerEnter={(e) => {
                        if (e.pointerType === "mouse") {
                          setOpenUpward(
                            shouldFlipPopoutUpward(e.currentTarget),
                          );
                          setHoveredKey(item.label);
                        }
                      }}
                      onPointerLeave={(e) => {
                        if (e.pointerType === "mouse") {
                          setHoveredKey((prev) =>
                            prev === item.label ? null : prev,
                          );
                        }
                      }}
                      onClick={(e) => {
                        setOpenUpward(shouldFlipPopoutUpward(e.currentTarget));
                        setPinnedKey((prev) =>
                          prev === item.label ? null : item.label,
                        );
                      }}
                      className={cn(
                        "group w-full px-3.5 py-2.5 flex flex-col items-start gap-0.5 min-w-0 text-left transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500",
                        cornerCls,
                        isPinned
                          ? isDark
                            ? "bg-white/[0.04]"
                            : "bg-black/[0.03]"
                          : isDark
                            ? "hover:bg-white/[0.025]"
                            : "hover:bg-black/[0.02]",
                      )}
                    >
                      {renderLabel(item)}
                      <span
                        className={cn(
                          "text-sm font-black uppercase tracking-tight break-words",
                          isDark ? "text-zinc-100" : "text-zinc-900",
                        )}
                      >
                        {item.value}
                      </span>
                    </button>
                    {isOpen && (
                      <StatHintPopout
                        title={item.resolvedTitle}
                        description={item.resolvedHint}
                        theme={theme}
                        align="left"
                        widthClass="w-64 sm:w-72 max-w-full"
                        openUpward={openUpward}
                        interactive={Boolean(pinnedKey)}
                        onDismiss={() => {
                          setPinnedKey(null);
                          setHoveredKey(null);
                        }}
                      />
                    )}
                  </div>
                );
              }

              return (
                <div
                  key={item.label}
                  className="px-3.5 py-2.5 flex flex-col gap-0.5 min-w-0"
                >
                  {renderLabel(item)}
                  <span
                    className={cn(
                      "text-sm font-black uppercase tracking-tight break-words",
                      isDark ? "text-zinc-100" : "text-zinc-900",
                    )}
                  >
                    {item.value}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  },
);

export interface InspectorSortOption<T extends string> {
  value: T;
  label: string;
  desc?: string;
}

export function InspectorSortMenu<T extends string>({
  options,
  value,
  direction,
  onSelect,
  onToggleDirection,
  theme,
  ariaLabel = "Sort order",
  size = "md",
}: {
  options: ReadonlyArray<InspectorSortOption<T>>;
  value: T;
  direction: "asc" | "desc";
  onSelect: (next: NoInfer<T>) => void;
  onToggleDirection: () => void;
  theme: "light" | "dark";
  ariaLabel?: string;
  size?: "sm" | "md";
}) {
  const [open, setOpen] = useState(false);
  const [alignLeft, setAlignLeft] = useState(false);
  const [openUpward, setOpenUpward] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const isDark = theme === "dark";
  const isSmall = size === "sm";

  const activeLabel =
    options.find((o) => o.value === value)?.label || String(value);

  const openMenu = (focusFirst = false) => {
    if (containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect();
      setAlignLeft(rect.right < 224);
      setOpenUpward(window.innerHeight - rect.bottom < 220 && rect.top > 220);
    }
    setOpen(true);
    if (focusFirst) {
      requestAnimationFrame(() => {
        const activeIdx = Math.max(
          0,
          options.findIndex((o) => o.value === value),
        );
        itemRefs.current[activeIdx]?.focus();
      });
    }
  };

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [open]);

  const handleMenuKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (options.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      itemRefs.current[(idx + 1) % options.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      itemRefs.current[(idx - 1 + options.length) % options.length]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      itemRefs.current[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      itemRefs.current[options.length - 1]?.focus();
    }
  };

  return (
    <div ref={containerRef} className="relative flex items-center shrink-0">
      <div
        className={cn(
          "inline-flex items-center border",
          isSmall ? "rounded-xl" : "rounded-xl overflow-hidden",
          isDark
            ? "bg-zinc-900 border-white/[0.08]"
            : "bg-zinc-100 border-black/[0.08]",
        )}
      >
        <button
          ref={triggerRef}
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={`${ariaLabel}: ${activeLabel}`}
          onClick={() => (open ? setOpen(false) : openMenu(false))}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              openMenu(true);
            }
          }}
          className={cn(
            isSmall
              ? "relative pl-2.5 pr-1.5 min-h-[36px] rounded-l-xl after:content-[''] after:absolute after:-inset-y-1 after:inset-x-0"
              : "pl-2.5 pr-2 min-h-[44px] sm:min-h-[36px]",
            "inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 whitespace-nowrap",
            isDark
              ? "text-zinc-200 hover:bg-white/[0.06]"
              : "text-zinc-800 hover:bg-black/[0.05]",
          )}
        >
          <span>{activeLabel}</span>
          <ChevronDown
            size={12}
            className={cn(
              "opacity-60 transition-transform duration-150",
              open && "rotate-180",
            )}
          />
        </button>
        <button
          type="button"
          onClick={onToggleDirection}
          aria-label={`Sort direction: ${direction === "asc" ? "ascending" : "descending"}`}
          title={direction === "asc" ? "Ascending" : "Descending"}
          className={cn(
            isSmall
              ? "relative min-w-[34px] min-h-[36px] rounded-r-xl after:content-[''] after:absolute after:-inset-y-1 after:-inset-x-0.5"
              : "min-w-[40px] sm:min-w-[34px] min-h-[44px] sm:min-h-[36px]",
            "flex items-center justify-center border-l transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500",
            isDark
              ? "border-white/[0.08] text-zinc-300 hover:bg-white/[0.06]"
              : "border-black/[0.08] text-zinc-700 hover:bg-black/[0.05]",
          )}
        >
          {direction === "asc" ? (
            <ArrowUp size={isSmall ? 12 : 13} strokeWidth={2.5} />
          ) : (
            <ArrowDown size={isSmall ? 12 : 13} strokeWidth={2.5} />
          )}
        </button>
      </div>
      {open && (
        <div
          role="menu"
          aria-label={ariaLabel}
          className={cn(
            "absolute z-50 min-w-[208px] rounded-2xl border p-1.5 shadow-2xl asr-fade-in",
            openUpward ? "bottom-full mb-1.5" : "top-full mt-1.5",
            alignLeft ? "left-0" : "right-0",
            isDark
              ? "bg-zinc-950 border-white/15"
              : "bg-white border-black/12",
          )}
        >
          {options.map((opt, idx) => {
            const isSelected = value === opt.value;
            return (
              <button
                key={opt.value}
                ref={(el) => {
                  itemRefs.current[idx] = el;
                }}
                type="button"
                role="menuitemradio"
                aria-checked={isSelected}
                onKeyDown={(e) => handleMenuKeyDown(e, idx)}
                onClick={() => {
                  if (!isSelected) {
                    onSelect(opt.value);
                  }
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
                className={cn(
                  "w-full min-h-[44px] px-3 py-2 rounded-xl flex items-center justify-between gap-3 text-left transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                  isSelected
                    ? isDark
                      ? "bg-white text-black"
                      : "bg-zinc-900 text-white"
                    : isDark
                      ? "text-zinc-200 hover:bg-white/[0.07]"
                      : "text-zinc-800 hover:bg-black/[0.05]",
                )}
              >
                <div className="flex flex-col min-w-0">
                  <span className="text-[11px] font-black uppercase tracking-wider leading-tight">
                    {opt.label}
                  </span>
                  {opt.desc && (
                    <span
                      className={cn(
                        "text-[10px] font-medium leading-tight mt-0.5 truncate",
                        isSelected ? "opacity-75" : "opacity-55",
                      )}
                    >
                      {opt.desc}
                    </span>
                  )}
                </div>
                {isSelected && (
                  <Check size={14} strokeWidth={2.5} className="shrink-0" />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
