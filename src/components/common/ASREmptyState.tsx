import React from "react";
import { ShieldAlert } from "lucide-react";
import { cn } from "../../lib/asr-utils";

export const ASREmptyState = ({
  theme,
  title,
  message,
  description,
  icon,
  action,
  actionLabel,
  onAction,
  className,
}: {
  theme: "light" | "dark";
  title: string;
  message?: string;
  description?: string;
  icon?: React.ReactNode;
  action?: React.ReactNode;
  actionLabel?: string;
  onAction?: () => void;
  className?: string;
}) => {
  const isDark = theme === "dark";
  const body = message || description || "";
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center py-12 px-5 text-center rounded-2xl border relative overflow-hidden asr-fade-in",
        isDark
          ? "bg-zinc-950/70 border-white/[0.08]"
          : "bg-zinc-50/80 border-black/[0.08]",
        className,
      )}
    >
      <div
        className={cn(
          "w-12 h-12 rounded-2xl flex items-center justify-center mb-3.5 border",
          isDark
            ? "bg-zinc-900 border-white/[0.08] text-zinc-400"
            : "bg-white border-black/[0.08] text-zinc-500",
        )}
      >
        {icon || <ShieldAlert size={22} strokeWidth={1.75} />}
      </div>
      <h4
        className={cn(
          "text-sm font-black tracking-wider uppercase mb-1.5",
          isDark ? "text-zinc-200" : "text-zinc-800",
        )}
      >
        {title}
      </h4>
      {body && (
        <p
          className={cn(
            "text-xs font-medium max-w-[260px] leading-relaxed",
            isDark ? "text-zinc-400" : "text-zinc-600",
          )}
        >
          {body}
        </p>
      )}
      {action ? (
        <div className="mt-4">{action}</div>
      ) : actionLabel && onAction ? (
        <button
          type="button"
          onClick={onAction}
          className="mt-4 min-h-[40px] px-4 py-2 rounded-full bg-purple-600 hover:bg-purple-500 text-white text-[10px] font-black uppercase tracking-widest transition-colors active:scale-95 outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
        >
          {actionLabel}
        </button>
      ) : null}
    </div>
  );
};
