import React, { useState, useLayoutEffect, useEffect, useRef, useCallback } from "react";
import { cn } from "../../lib/asr-utils";

interface FittingHeaderProps {
  children: React.ReactNode;
  className?: string;
  textClassName?: string;
  theme?: "light" | "dark";
  align?: "left" | "center" | "right";
  baseSize?: string;
}

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

export const FittingHeader = React.memo(
  ({
    children,
    className,
    textClassName,
    align = "center",
    baseSize = "2rem",
  }: FittingHeaderProps) => {
    const containerRef = useRef<HTMLHeadingElement>(null);
    const textRef = useRef<HTMLDivElement>(null);
    const [scale, setScale] = useState(1);
    const [scaledHeight, setScaledHeight] = useState<number | null>(null);

    const measure = useCallback(() => {
      const container = containerRef.current;
      const text = textRef.current;
      if (!container || !text) return;
      const containerWidth = container.clientWidth;
      const textWidth = text.scrollWidth;
      const rawHeight = text.offsetHeight;
      if (textWidth > 0 && containerWidth > 0) {
        const ratio = (containerWidth * 0.96) / textWidth;
        const nextScale = Math.min(1.0, ratio);
        setScale((prev) => (Math.abs(prev - nextScale) > 0.005 ? nextScale : prev));
        const nextHeight =
          nextScale < 0.995 && rawHeight > 0
            ? Math.ceil(rawHeight * nextScale)
            : null;
        setScaledHeight((prev) => (prev === nextHeight ? prev : nextHeight));
      }
    }, []);

    useIsomorphicLayoutEffect(() => {
      measure();
    }, [children, measure]);

    useEffect(() => {
      const container = containerRef.current;
      if (!container || typeof ResizeObserver === "undefined") return;
      const observer = new ResizeObserver(() => measure());
      observer.observe(container);
      return () => observer.disconnect();
    }, [measure]);

    const alignmentClasses = {
      left: "justify-start",
      center: "justify-center",
      right: "justify-end",
    };

    const transformOriginMap = {
      left: "left center",
      center: "center center",
      right: "right center",
    };

    return (
      <h1
        ref={containerRef}
        style={scaledHeight ? { height: `${scaledHeight}px` } : undefined}
        className={cn(
          "w-full flex items-center relative overflow-x-clip overflow-y-visible theme-text-base",
          alignmentClasses[align],
          className,
        )}
      >
        <div
          ref={textRef}
          style={{
            transform: `scale(${scale}) translateZ(0)`,
            fontSize: baseSize,
            lineHeight: "1.2",
            transformOrigin: transformOriginMap[align],
            width: "max-content",
            padding: "0.1em 0",
            backfaceVisibility: "hidden",
            WebkitFontSmoothing: "antialiased",
          }}
          className={cn(
            "whitespace-nowrap flex items-center gap-3 font-black uppercase tracking-tight [word-spacing:0.08em]",
            textClassName,
          )}
        >
          {children}
        </div>
      </h1>
    );
  },
);
