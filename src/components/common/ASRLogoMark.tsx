import React, { useId } from "react";
import { cn } from "../../lib/core-utils";

export interface ASRLogoMarkProps {
  surfaceTheme?: "light" | "dark";
  className?: string;
}

/**
 * Shared hollow Apex Delta SVG mark adapted to Apex Skill Run's Electric Blue
 * (`#3b82f6`) brand accent for both dark and light surfaces.
 */
export const ASRLogoMark = React.memo(function ASRLogoMark({
  surfaceTheme = "dark",
  className,
}: ASRLogoMarkProps) {
  const rawId = useId();
  const gradientId = `asr-delta-grad-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const isDarkSurface = surfaceTheme === "dark";

  return (
    <svg
      viewBox="0 0 304 231"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      focusable="false"
      className={cn(
        "shrink-0 select-none pointer-events-none",
        isDarkSurface
          ? "drop-shadow-[0_0_6px_rgba(59,130,246,0.45)]"
          : "drop-shadow-[0_1px_1px_rgba(30,64,175,0.16)]",
        className,
      )}
    >
      <defs>
        <linearGradient
          id={gradientId}
          x1="152"
          y1="0"
          x2="152"
          y2="230.5"
          gradientUnits="userSpaceOnUse"
        >
          {isDarkSurface ? (
            <>
              <stop offset="0%" stopColor="#93c5fd" />
              <stop offset="48%" stopColor="#3b82f6" />
              <stop offset="100%" stopColor="#1d4ed8" />
            </>
          ) : (
            <>
              <stop offset="0%" stopColor="#3b82f6" />
              <stop offset="52%" stopColor="#2563eb" />
              <stop offset="100%" stopColor="#1e40af" />
            </>
          )}
        </linearGradient>
      </defs>
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M152 0L304 230.5L199 177L152 230.5L105 177L0 230.5L152 0ZM152 30.5L48 187.5L110 156.5L152 205.5L194 156.5L256 187.5L152 30.5Z"
        fill={`url(#${gradientId})`}
      />
    </svg>
  );
});
