import React, { useEffect, useState } from "react";
import { Loader2, RotateCcw, WifiOff, X } from "lucide-react";
import { cn } from "../../lib/core-utils";
import { bumpLazyRetryEpoch } from "../../lib/pwa-reload-guard";
import { Z_LAYER } from "../../lib/z-layers";

export function ModalChunkLoadingFallback({
  theme,
  label = "Loading",
  onCancel,
}: {
  theme: "light" | "dark";
  label?: string;
  onCancel?: () => void;
}) {
  const [visible, setVisible] = useState(false);
  const isDark = theme === "dark";

  useEffect(() => {
    const id = window.setTimeout(() => setVisible(true), 120);
    return () => window.clearTimeout(id);
  }, []);

  if (!visible) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-asr-no-page-zoom="true"
      onClick={onCancel}
      className={cn(
        "touch-none fixed inset-0 flex items-center justify-center p-4",
        isDark ? "bg-black/75" : "bg-black/45",
        Z_LAYER.MODAL,
      )}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={cn(
          "flex items-center gap-3 rounded-2xl border px-4 py-2.5 shadow-2xl",
          isDark
            ? "bg-zinc-950 border-white/15 text-zinc-100"
            : "bg-white border-black/10 text-zinc-900",
        )}
      >
        <Loader2
          size={16}
          className={cn(
            "animate-spin shrink-0",
            isDark ? "text-blue-400" : "text-blue-600",
          )}
        />
        <span className="font-display text-xs font-black uppercase tracking-wider">
          {label}
        </span>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel loading"
            className={cn(
              "min-w-[44px] min-h-[44px] -my-1.5 -mr-2 rounded-xl flex items-center justify-center transition-colors cursor-pointer",
              isDark
                ? "text-zinc-400 hover:text-white hover:bg-white/10"
                : "text-zinc-500 hover:text-zinc-950 hover:bg-black/5",
            )}
          >
            <X size={15} strokeWidth={2.5} />
          </button>
        )}
      </div>
    </div>
  );
}

interface ModalChunkErrorBoundaryProps {
  theme: "light" | "dark";
  title?: string;
  onDismiss: () => void;
  children: React.ReactNode;
}

interface ModalChunkErrorBoundaryState {
  hasError: boolean;
  retryNonce: number;
}

export class ModalChunkErrorBoundary extends React.Component<
  ModalChunkErrorBoundaryProps,
  ModalChunkErrorBoundaryState
> {
  state: ModalChunkErrorBoundaryState = {
    hasError: false,
    retryNonce: 0,
  };

  static getDerivedStateFromError(): Partial<ModalChunkErrorBoundaryState> {
    return { hasError: true };
  }

  componentWillUnmount() {
    if (this.state.hasError) {
      bumpLazyRetryEpoch();
    }
  }

  private handleRetry = () => {
    bumpLazyRetryEpoch();
    this.setState((prev) => ({
      hasError: false,
      retryNonce: prev.retryNonce + 1,
    }));
  };

  render() {
    if (!this.state.hasError) {
      return (
        <React.Fragment key={this.state.retryNonce}>
          {this.props.children}
        </React.Fragment>
      );
    }

    const isDark = this.props.theme === "dark";
    const isOffline =
      typeof navigator !== "undefined" && navigator.onLine === false;

    return (
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label={this.props.title || "Connection needed"}
        data-asr-no-page-zoom="true"
        onClick={this.props.onDismiss}
        className={cn(
          "asr-backdrop-in touch-none fixed inset-0 flex items-end sm:items-center justify-center p-4",
          isDark ? "bg-black/75" : "bg-black/45",
          Z_LAYER.MODAL,
        )}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className={cn(
            "w-full max-w-sm rounded-2xl border p-4 shadow-2xl space-y-3",
            isDark
              ? "bg-zinc-950 border-white/15 text-zinc-100"
              : "bg-white border-black/12 text-zinc-900",
          )}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <WifiOff
                size={16}
                className={cn(
                  "shrink-0",
                  isOffline
                    ? isDark
                      ? "text-amber-400"
                      : "text-amber-600"
                    : isDark
                      ? "text-blue-400"
                      : "text-blue-600",
                )}
              />
              <h3 className="font-display text-sm font-black uppercase tracking-wide leading-tight">
                {isOffline ? "Offline — Not Cached Yet" : "Connection Interrupted"}
              </h3>
            </div>
            <button
              type="button"
              onClick={this.props.onDismiss}
              aria-label="Close"
              className={cn(
                "min-w-[44px] min-h-[44px] -mt-2 -mr-2 rounded-xl flex items-center justify-center shrink-0 transition-colors cursor-pointer",
                isDark
                  ? "text-zinc-400 hover:text-white hover:bg-white/10"
                  : "text-zinc-500 hover:text-zinc-950 hover:bg-black/5",
              )}
            >
              <X size={16} strokeWidth={2.5} />
            </button>
          </div>

          <p
            className={cn(
              "text-xs leading-relaxed",
              isDark ? "text-zinc-400" : "text-zinc-600",
            )}
          >
            {isOffline
              ? "Connect once to load this panel. After one online load, it stays cached on your phone for offline sessions."
              : "Signal dropped before this panel finished downloading. Tap Retry to load it now."}
          </p>

          <div className="grid grid-cols-2 gap-2 pt-0.5">
            <button
              type="button"
              onClick={this.props.onDismiss}
              className={cn(
                "min-h-[44px] px-3 rounded-xl border font-display text-xs font-black uppercase tracking-wider transition-colors cursor-pointer",
                isDark
                  ? "bg-zinc-900 border-white/10 text-zinc-200 hover:bg-zinc-800"
                  : "bg-zinc-100 border-black/10 text-zinc-800 hover:bg-zinc-200/80",
              )}
            >
              Close
            </button>
            <button
              type="button"
              onClick={this.handleRetry}
              className="min-h-[44px] px-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-display text-xs font-black uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <RotateCcw size={13} strokeWidth={2.5} />
              <span>Retry</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
