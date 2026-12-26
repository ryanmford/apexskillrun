import React, { Component, ErrorInfo, ReactNode } from "react";
import { AlertCircle, Home, RotateCcw } from "lucide-react";
import { cn } from "../../lib/asr-utils";
import { isChunkLoadError } from "../../lib/lazy-with-retry";
import { bumpLazyRetryEpoch } from "../../lib/pwa-reload-guard";

interface Props {
  children: ReactNode;
  fallbackMessage?: string;
  resetKey?: string;
}

interface State {
  hasError: boolean;
  error: Error | null;
  retryNonce: number;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
    retryNonce: 0,
  };

  public static getDerivedStateFromError(error: Error): Partial<State> {
    return { hasError: true, error };
  }

  public componentDidUpdate(prevProps: Readonly<Props>) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      bumpLazyRetryEpoch();
      this.setState((prev) => ({
        hasError: false,
        error: null,
        retryNonce: prev.retryNonce + 1,
      }));
    }
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("Uncaught error:", error, errorInfo);
  }

  public componentWillUnmount() {
    if (this.state.hasError) {
      bumpLazyRetryEpoch();
    }
  }

  private handleInPlaceRetry = () => {
    bumpLazyRetryEpoch();
    this.setState((prev) => ({
      hasError: false,
      error: null,
      retryNonce: prev.retryNonce + 1,
    }));
  };

  public render() {
    if (this.state.hasError) {
      const isModuleError = isChunkLoadError(this.state.error);

      return (
        <div className="flex flex-col items-center justify-center p-6 sm:p-10 text-center min-h-[50vh] w-full h-full">
          <div
            className={cn(
              "p-8 sm:p-12 w-full max-w-sm rounded-[2rem] border border-dashed flex flex-col items-center justify-center text-center gap-4 transition-colors",
              "theme-panel",
            )}
          >
            <div className="w-14 h-14 rounded-full flex items-center justify-center mb-1 bg-black/5 dark:bg-white/5">
              <AlertCircle
                size={24}
                strokeWidth={1.75}
                className="theme-text-faint"
              />
            </div>
            <h3 className="text-lg sm:text-xl font-black uppercase tracking-widest theme-text-base">
              {isModuleError ? "CONNECTION INTERRUPTED" : "RECORD NOT FOUND"}
            </h3>
            <p className="text-[10px] sm:text-xs font-bold uppercase tracking-widest opacity-55 px-2 theme-text-muted">
              {isModuleError
                ? "This panel failed to finish loading. Tap Retry to reconnect."
                : this.props.fallbackMessage ||
                  "Something interrupted this view. Tap Retry or return Home."}
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={this.handleInPlaceRetry}
                className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-full bg-blue-600 text-white hover:bg-blue-500 transition-colors text-xs font-bold uppercase tracking-[0.1em] cursor-pointer"
              >
                <RotateCcw size={14} strokeWidth={2.5} />
                <span>Retry</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  bumpLazyRetryEpoch();
                  this.setState({ hasError: false, error: null });
                  window.location.href = "/";
                }}
                className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-full bg-black/10 dark:bg-white/10 hover:bg-black/20 dark:hover:bg-white/20 transition-colors text-xs font-bold uppercase tracking-[0.1em] cursor-pointer"
              >
                <Home size={14} strokeWidth={2} />
                <span>Return Home</span>
              </button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <React.Fragment key={this.state.retryNonce}>
        {this.props.children}
      </React.Fragment>
    );
  }
}
