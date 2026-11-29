import React, { useId, useMemo } from "react";

interface MiniSparklineProps {
  data: { value: number }[];
  stroke: string;
  className?: string;
}

/**
 * Pure-SVG smooth cubic Bezier sparkline + subtle gradient fill (zero recharts overhead).
 */
export const MiniSparkline = React.memo(
  ({ data, stroke, className }: MiniSparklineProps) => {
    const gradId = useId();

    const { linePath, areaPath } = useMemo(() => {
      if (!Array.isArray(data) || data.length < 2) {
        return { linePath: "", areaPath: "" };
      }
      const w = 240;
      const h = 80;
      const padTop = 8;
      const padBottom = 6;
      const vals = data.map((d) => Number(d?.value) || 0);
      const min = Math.min(...vals);
      const max = Math.max(...vals);
      const range = max - min || 1;

      const pts = vals.map((v, i) => ({
        x: (i / (vals.length - 1)) * w,
        y: h - padBottom - ((v - min) / range) * (h - padTop - padBottom),
      }));

      let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
      for (let i = 1; i < pts.length; i++) {
        const prev = pts[i - 1];
        const curr = pts[i];
        const midX = ((prev.x + curr.x) / 2).toFixed(1);
        d += ` C ${midX} ${prev.y.toFixed(1)}, ${midX} ${curr.y.toFixed(1)}, ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
      }

      const area = `${d} L ${w} ${h} L 0 ${h} Z`;
      return { linePath: d, areaPath: area };
    }, [data]);

    if (!linePath) {
      return (
        <div
          className="w-full h-full border-t border-dashed opacity-30"
          style={{ borderColor: stroke }}
        />
      );
    }

    return (
      <svg
        viewBox="0 0 240 80"
        preserveAspectRatio="none"
        aria-hidden="true"
        className={className || "w-full h-full"}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.28" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={areaPath} fill={`url(#${gradId})`} />
        <path
          d={linePath}
          fill="none"
          stroke={stroke}
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    );
  },
);
