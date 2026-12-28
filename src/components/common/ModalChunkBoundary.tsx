import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Loader2, RotateCcw, WifiOff, X } from "lucide-react";
import { cn } from "../../lib/core-utils";
import { isChunkLoadError } from "../../lib/lazy-with-retry";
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

  const overlay = (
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

  return typeof document !== "undefined" ? createPortal(overlay, document.body) : overlay;
}

interface ModalChunkErrorBoundaryProps {
  theme: "light" | "dark";
  title?: string;
  onDismiss: () => void;
  children: React.ReactNode;
}

interface ModalChunkErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  retryNonce: number;
}

export class ModalChunkErrorBoundary extends React.Component<
  ModalChunkErrorBoundaryProps,
  ModalChunkErrorBoundaryState
> {
  state: ModalChunkErrorBoundaryState = {
    hasError: false,
    error: null,
    retryNonce: 0,
  };

  private escapeBound = false;

  static getDerivedStateFromError(
    error: unknown,
  ): Partial<ModalChunkErrorBoundaryState> {
    return {
      hasError: true,
      error: error instanceof Error ? error : new Error(String(error ?? "Unknown error")),
    };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error("[ModalChunkErrorBoundary] Modal failed to load or render:", error, errorInfo);
    this.syncEscapeListener(true);
  }

  componentDidUpdate(
    _prevProps: ModalChunkErrorBoundaryProps,
    prevState: ModalChunkErrorBoundaryState,
  ) {
    if (prevState.hasError !== this.state.hasError) {
      this.syncEscapeListener(this.state.hasError);
    }
  }

  componentWillUnmount() {
    this.syncEscapeListener(false);
    if (this.state.hasError) {
      bumpLazyRetryEpoch();
    }
  }

  private handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && this.state.hasError) {
      e.preventDefault();
      e.stopPropagation();
      this.props.onDismiss();
    }
  };

  private syncEscapeListener(shouldBind: boolean) {
    if (typeof window === "undefined") return;
    if (shouldBind && !this.escapeBound) {
      window.addEventListener("keydown", this.handleKeyDown, true);
      this.escapeBound = true;
    } else if (!shouldBind && this.escapeBound) {
      window.removeEventListener("keydown", this.handleKeyDown, true);
      this.escapeBound = false;
    }
  }

  private handleRetry = () => {
    bumpLazyRetryEpoch();
    this.setState((prev) => ({
      hasError: false,
      error: null,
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
    const isNetworkOrChunk = isOffline || isChunkLoadError(this.state.error);
    const heading = isOffline
      ? "Offline — Not Cached Yet"
      : isNetworkOrChunk
        ? "Connection Interrupted"
        : "Panel Error";
    const message = isOffline
      ? "Connect once to load this panel. After one online load, it stays cached on your phone for offline sessions."
      : isNetworkOrChunk
        ? "Signal dropped before this panel finished downloading. Tap Retry to load it now."
        : "Something went wrong while rendering this panel. Tap Retry or close and reopen.";

    const dialog = (
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label={this.props.title || heading}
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
              {isNetworkOrChunk ? (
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
              ) : (
                <AlertTriangle
                  size={16}
                  className={cn(
                    "shrink-0",
                    isDark ? "text-rose-400" : "text-rose-600",
                  )}
                />
              )}
              <h3 className="font-display text-sm font-black uppercase tracking-wide leading-tight">
                {heading}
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
            {message}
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

    return typeof document !== "undefined" ? createPortal(dialog, document.body) : dialog;
  }
}

interface InlineChunkErrorBoundaryProps {
  isDark: boolean;
  resetKey?: string | number;
  backLabel?: string;
  onBack?: () => void;
  children: React.ReactNode;
}

interface InlineChunkErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  retryNonce: number;
}

/**
 * Local error boundary for nested lazy sub-panels inside an already-open modal
 * (e.g., `SubmitChallengeForm`, `SubmitReceiptsSection`, `SubmitConfirmation`) so an offline
 * chunk miss never unmounts the parent modal or wipes unsaved form state on sibling tabs.
 */
export class InlineChunkErrorBoundary extends React.Component<
  InlineChunkErrorBoundaryProps,
  InlineChunkErrorBoundaryState
> {
  state: InlineChunkErrorBoundaryState = {
    hasError: false,
    error: null,
    retryNonce: 0,
  };

  static getDerivedStateFromError(
    error: unknown,
  ): Partial<InlineChunkErrorBoundaryState> {
    return {
      hasError: true,
      error: error instanceof Error ? error : new Error(String(error ?? "Unknown error")),
    };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error("[InlineChunkErrorBoundary] Nested panel failed to load or render:", error, errorInfo);
  }

  componentDidUpdate(prevProps: InlineChunkErrorBoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, error: null });
    }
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
      error: null,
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

    const { isDark, backLabel = "Back", onBack } = this.props;
    const isOffline =
      typeof navigator !== "undefined" && navigator.onLine === false;
    const isNetworkOrChunk = isOffline || isChunkLoadError(this.state.error);

    return (
      <div
        role="alert"
        className={cn(
          "rounded-2xl border p-4 space-y-3",
          isDark
            ? "bg-zinc-900/70 border-white/12 text-zinc-100"
            : "bg-zinc-50 border-black/10 text-zinc-900",
        )}
      >
        <div className="flex items-center gap-2">
          {isNetworkOrChunk ? (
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
          ) : (
            <AlertTriangle
              size={16}
              className={cn(
                "shrink-0",
                isDark ? "text-rose-400" : "text-rose-600",
              )}
            />
          )}
          <h4 className="font-display text-xs font-black uppercase tracking-wider">
            {isOffline
              ? "Offline — Section Not Cached Yet"
              : isNetworkOrChunk
                ? "Connection Interrupted"
                : "Section Error"}
          </h4>
        </div>

        <p
          className={cn(
            "text-xs leading-relaxed",
            isDark ? "text-zinc-400" : "text-zinc-600",
          )}
        >
          {isOffline
            ? "Connect once to download this tab. Your current draft inputs remain safe."
            : isNetworkOrChunk
              ? "Signal dropped while loading this tab. Tap Retry once connected."
              : "Something went wrong while rendering this tab."}
        </p>

        <div className={cn("grid gap-2", onBack ? "grid-cols-2" : "grid-cols-1")}>
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className={cn(
                "min-h-[44px] px-3 rounded-xl border font-display text-xs font-black uppercase tracking-wider transition-colors cursor-pointer",
                isDark
                  ? "bg-zinc-900 border-white/10 text-zinc-200 hover:bg-zinc-800"
                  : "bg-white border-black/10 text-zinc-800 hover:bg-zinc-100",
              )}
            >
              {backLabel}
            </button>
          )}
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
    );
  }
}

