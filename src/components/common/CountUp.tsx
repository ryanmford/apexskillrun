import React, { useEffect, useRef, useState } from "react";
import { cn } from "../../lib/asr-utils";

const formatValue = (val: number, decimals: number): string => {
  if (!Number.isFinite(val)) return decimals > 0 ? (0).toFixed(decimals) : "0";
  if (decimals > 0) {
    return val.toLocaleString(undefined, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  }
  return Math.round(val).toLocaleString();
};

export const CountUp = React.memo(
  ({
    end,
    duration = 1.1,
    decimals = 0,
    className,
  }: {
    end: number;
    duration?: number;
    decimals?: number;
    className?: string;
  }) => {
    const nodeRef = useRef<HTMLSpanElement>(null);
    const prevEndRef = useRef<number>(0);
    const hasAnimatedRef = useRef(false);
    const [hasTriggered, setHasTriggered] = useState(false);

    useEffect(() => {
      const el = nodeRef.current;
      if (!el || hasTriggered) return;

      if (typeof IntersectionObserver === "undefined") {
        setHasTriggered(true);
        return;
      }

      const observer = new IntersectionObserver(
        ([entry]) => {
          if (entry.isIntersecting) {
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

      const prefersReduced =
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

      const fromVal = hasAnimatedRef.current ? prevEndRef.current : 0;
      prevEndRef.current = end;
      hasAnimatedRef.current = true;

      if (prefersReduced || duration <= 0 || fromVal === end) {
        node.textContent = formatValue(end, decimals);
        return;
      }

      let startTime: number | null = null;
      let animationFrame = 0;

      const step = (timestamp: number) => {
        if (startTime === null) startTime = timestamp;
        const progress = Math.min((timestamp - startTime) / (duration * 1000), 1);
        const eased = 1 - Math.pow(1 - progress, 3);
        const current = fromVal + (end - fromVal) * eased;

        if (nodeRef.current) {
          nodeRef.current.textContent = formatValue(current, decimals);
        }

        if (progress < 1) {
          animationFrame = window.requestAnimationFrame(step);
        } else if (nodeRef.current) {
          nodeRef.current.textContent = formatValue(end, decimals);
        }
      };

      animationFrame = window.requestAnimationFrame(step);
      return () => window.cancelAnimationFrame(animationFrame);
    }, [end, duration, decimals, hasTriggered]);

    return (
      <span
        ref={nodeRef}
        className={cn(
          "font-black tabular-nums tracking-tighter text-current",
          className,
        )}
      >
        {formatValue(end, decimals)}
      </span>
    );
  },
);
