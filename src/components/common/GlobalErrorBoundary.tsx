import React from "react";
import { AlertCircle } from "lucide-react";
import { cn } from "../../lib/core-utils";
import { isChunkLoadError } from "../../lib/lazy-with-retry";
import { bumpLazyRetryEpoch } from "../../lib/pwa-reload-guard";

interface ErrorBoundaryProps {
  children: React.ReactNode;
  theme: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  retryCount: number;
}

export class GlobalErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  public state: ErrorBoundaryState = {
    hasError: false,
    error: null,
    retryCount: 0,
  };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error("ASR Core Crash:", error, errorInfo);
  }

  private handleRecover = () => {
    const canRetryInPlace =
      this.state.retryCount === 0 || isChunkLoadError(this.state.error);
    const isOffline =
      typeof navigator !== "undefined" && navigator.onLine === false;

    if (canRetryInPlace || isOffline) {
      bumpLazyRetryEpoch();
      this.setState((prev) => ({
        hasError: false,
        error: null,
        retryCount: prev.retryCount + 1,
      }));
      return;
    }

    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      const isLight = this.props.theme === "light";
      const isChunk = isChunkLoadError(this.state.error);
      return (
        <div
          className={cn(
            "fixed inset-0 z-[9999] flex items-center justify-center p-6 text-center select-none font-sans",
            isLight
              ? "bg-zinc-50 text-zinc-900"
              : "bg-[#030303] text-zinc-100",
          )}
        >
          <div className="max-w-md w-full flex flex-col items-center gap-5 asr-fade-in">
            <div
              className={cn(
                "w-14 h-14 rounded-2xl border flex items-center justify-center",
                isLight
                  ? "bg-white border-black/[0.08] text-zinc-600"
                  : "bg-zinc-900/80 border-white/[0.08] text-zinc-400",
              )}
            >
              <AlertCircle size={28} strokeWidth={1.75} />
            </div>

            <div className="flex flex-col gap-1.5">
              <h1 className="text-lg font-display font-black uppercase tracking-wider">
                VIEW FAILED TO LOAD
              </h1>
              <p className="text-sm opacity-65 leading-relaxed">
                {isChunk
                  ? "Connection interrupted while loading this view. Tap Retry to continue."
                  : "Retry this view or return home."}
              </p>
            </div>

            <div className="flex items-center justify-center gap-2.5 mt-1 w-full max-w-xs">
              <button
                type="button"
                onClick={this.handleRecover}
                className="flex-1 min-h-[44px] px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-display font-black uppercase tracking-wider transition-colors active:scale-95 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                {this.state.retryCount === 0 || isChunk ? "Retry" : "Reload"}
              </button>
              <a
                href="/"
                className={cn(
                  "flex-1 min-h-[44px] px-4 rounded-xl border flex items-center justify-center text-xs font-display font-black uppercase tracking-wider transition-colors active:scale-95 outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                  isLight
                    ? "bg-white border-black/[0.12] text-zinc-900 hover:bg-zinc-100"
                    : "bg-zinc-900 border-white/[0.12] text-zinc-100 hover:bg-zinc-800",
                )}
              >
                Return Home
              </a>
            </div>
          </div>
        </div>
      );
    }

    return (
      <React.Fragment key={this.state.retryCount}>
        {this.props.children}
      </React.Fragment>
    );
  }
}
