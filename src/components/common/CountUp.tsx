import React, { useEffect, useRef, useState } from "react";
import { cn } from "../../lib/asr-utils";

export const FAST_COUNTUP_DURATION_MS = 520;

const playedSessionKeys = new Set<string>();

export function resetCountUpSessionKeysForTest(): void {
  playedSessionKeys.clear();
}

function formatCountUpValue(
  val: number,
  decimals: number,
  useGrouping: boolean,
): string {
  if (!Number.isFinite(val)) {
    return decimals > 0 ? (0).toFixed(decimals) : "0";
  }
  if (decimals > 0) {
    if (!useGrouping) return val.toFixed(decimals);
    return val.toLocaleString(undefined, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  }
  const rounded = Math.round(val);
  return useGrouping ? rounded.toLocaleString() : String(rounded);
}

export function getDigitSlotMinWidthClass(
  target: number,
  decimals = 0,
  useGrouping = false,
): string {
  const formatted = formatCountUpValue(Math.max(0, target), decimals, useGrouping);
  const len = formatted.length;
  if (len >= 7) return "min-w-[7ch]";
  if (len === 6) return "min-w-[6ch]";
  if (len === 5) return "min-w-[5ch]";
  if (len === 4) return "min-w-[4ch]";
  if (len === 3) return "min-w-[3ch]";
  if (len === 2) return "min-w-[2ch]";
  return "min-w-[1ch]";
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export interface CountUpProps {
  end: number;
  /** Animation duration in seconds (defaults to 0.52s = 520ms fast quartic settle). */
  duration?: number;
  decimals?: number;
  className?: string;
  /** Optional session-scoped key so remounts (tab switches / route returns) render final values immediately without replaying 0 -> end. */
  sessionKey?: string;
  /** Start immediately on mount without waiting for IntersectionObserver (use for above-the-fold or user-toggled surfaces). */
  immediate?: boolean;
  /** Whether to format integers/decimals with locale thousands separators (default true). */
  useGrouping?: boolean;
  /** Reserve fixed `min-w-[Nch]` right-aligned tabular slot width so inline text neighbors never shift horizontally. */
  reserveSlotWidth?: boolean;
  /** Omit outer screen-reader wrapper when parent already provides a consolidated `aria-label` and `aria-hidden="true"`. */
  ariaHidden?: boolean;
}

export const CountUp = React.memo(
  ({
    end,
    duration = FAST_COUNTUP_DURATION_MS / 1000,
    decimals = 0,
    className,
    sessionKey,
    immediate = false,
    useGrouping = true,
    reserveSlotWidth = false,
    ariaHidden = false,
  }: CountUpProps) => {
    const alreadyPlayedOnMount = Boolean(
      (sessionKey && playedSessionKeys.has(sessionKey)) ||
        prefersReducedMotion() ||
        duration <= 0 ||
        !Number.isFinite(end) ||
        end === 0,
    );

    const nodeRef = useRef<HTMLSpanElement>(null);
    const prevEndRef = useRef<number>(alreadyPlayedOnMount ? end : 0);
    const hasSettledInMountRef = useRef<boolean>(alreadyPlayedOnMount);
    const skipInitialZeroRef = useRef<boolean>(alreadyPlayedOnMount);

    const [hasTriggered, setHasTriggered] = useState<boolean>(
      () =>
        immediate ||
        alreadyPlayedOnMount ||
        typeof IntersectionObserver === "undefined",
    );

    useEffect(() => {
      const el = nodeRef.current;
      if (!el || hasTriggered) return;

      if (typeof IntersectionObserver === "undefined") {
        setHasTriggered(true);
        return;
      }

      const observer = new IntersectionObserver(
        ([entry]) => {
          if (entry?.isIntersecting) {
            setHasTriggered(true);
            observer.disconnect();
          }
        },
        { threshold: 0.1 },
      );

      observer.observe(el);
      return () => observer.disconnect();
    }, [hasTriggered]);

    useEffect(() => {
      const node = nodeRef.current;
      if (!node || !hasTriggered) return;

      const durationMs = Math.max(0, duration * 1000);
      const alreadyPlayedSession = Boolean(
        sessionKey && playedSessionKeys.has(sessionKey),
      );
      const reduced = prefersReducedMotion();

      const fromVal = hasSettledInMountRef.current
        ? prevEndRef.current
        : alreadyPlayedSession
          ? end
          : 0;

      if (
        reduced ||
        durationMs <= 0 ||
        fromVal === end ||
        typeof window === "undefined" ||
        typeof window.requestAnimationFrame !== "function"
      ) {
        if (sessionKey && end > 0) {
          playedSessionKeys.add(sessionKey);
        }
        hasSettledInMountRef.current = true;
        skipInitialZeroRef.current = true;
        prevEndRef.current = end;
        node.textContent = formatCountUpValue(end, decimals, useGrouping);
        return;
      }

      node.textContent = formatCountUpValue(fromVal, decimals, useGrouping);
      let startTime: number | null = null;
      let animationFrame = 0;
      let reachedMidpoint = false;

      const step = (timestamp: number) => {
        if (startTime === null) startTime = timestamp;
        const progress = Math.min(
          1,
          Math.max(0, (timestamp - startTime) / durationMs),
        );
        if (progress >= 0.25) {
          reachedMidpoint = true;
        }
        // Steep quartic ease-out for a fast, crisp mechanical odometer settle
        const eased = 1 - Math.pow(1 - progress, 4);
        const current = fromVal + (end - fromVal) * eased;

        if (nodeRef.current) {
          nodeRef.current.textContent = formatCountUpValue(
            current,
            decimals,
            useGrouping,
          );
        }

        if (progress < 1) {
          animationFrame = window.requestAnimationFrame(step);
        } else {
          if (sessionKey && end > 0) {
            playedSessionKeys.add(sessionKey);
          }
          hasSettledInMountRef.current = true;
          skipInitialZeroRef.current = true;
          prevEndRef.current = end;
          if (nodeRef.current) {
            nodeRef.current.textContent = formatCountUpValue(
              end,
              decimals,
              useGrouping,
            );
          }
        }
      };

      animationFrame = window.requestAnimationFrame(step);
      return () => {
        window.cancelAnimationFrame(animationFrame);
        if (reachedMidpoint) {
          if (sessionKey && end > 0) {
            playedSessionKeys.add(sessionKey);
          }
          hasSettledInMountRef.current = true;
          skipInitialZeroRef.current = true;
          prevEndRef.current = end;
        }
      };
    }, [end, duration, decimals, useGrouping, sessionKey, hasTriggered]);

    const initialDisplay = formatCountUpValue(
      skipInitialZeroRef.current ? end : 0,
      decimals,
      useGrouping,
    );
    const finalDisplay = formatCountUpValue(end, decimals, useGrouping);

    const slotClasses = cn(
      "tabular-nums",
      reserveSlotWidth && "inline-block text-right",
      reserveSlotWidth && getDigitSlotMinWidthClass(end, decimals, useGrouping),
      !ariaHidden && "font-black tracking-tighter text-current",
      className,
    );

    if (ariaHidden) {
      return (
        <span ref={nodeRef} className={slotClasses}>
          {initialDisplay}
        </span>
      );
    }

    return (
      <span aria-label={finalDisplay}>
        <span ref={nodeRef} aria-hidden="true" className={slotClasses}>
          {initialDisplay}
        </span>
      </span>
    );
  },
);
