import { useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useModalBehavior } from "../../hooks/useModalBehavior";
import { Z_LAYER } from "../../lib/z-layers";
import { VideoPinchZoomStage } from "./VideoPinchZoomStage";

interface LocalVideoLightboxProps {
  isOpen: boolean;
  src: string | null | undefined;
  title: string;
  subtitle?: string | null;
  ariaLabel?: string;
  onClose: () => void;
}

export function LocalVideoLightbox({
  isOpen,
  src,
  title,
  subtitle,
  ariaLabel,
  onClose,
}: LocalVideoLightboxProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const active = Boolean(isOpen && src);

  useModalBehavior(active, onClose, containerRef, {
    enableBackClose: true,
    kind: "lightbox",
  });

  if (!active || !src || typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel || title}
      data-asr-no-page-zoom="true"
      className={`fixed inset-0 ${Z_LAYER.LIGHTBOX} bg-black/90 flex items-center justify-center px-4 pt-[max(1rem,calc(var(--safe-top)+0.5rem))] pb-[max(1rem,calc(var(--safe-bottom)+0.5rem))] sm:p-4 touch-none asr-backdrop-in`}
      onClick={onClose}
    >
      <div
        ref={containerRef}
        tabIndex={-1}
        className="relative w-full max-w-2xl rounded-2xl overflow-hidden bg-black border border-white/15 shadow-2xl outline-none asr-dialog-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-white/10 text-white touch-none">
          <div className="min-w-0">
            <div className="font-display text-xs font-black uppercase tracking-wider truncate">
              {title}
            </div>
            {subtitle ? (
              <div className="font-mono text-[11px] text-zinc-400 tabular-nums">
                {subtitle}
              </div>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close video preview"
            className="min-w-[44px] min-h-[44px] -mr-2 rounded-xl flex items-center justify-center text-zinc-300 hover:text-white hover:bg-white/10 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <X size={18} />
          </button>
        </div>
        <VideoPinchZoomStage resetKey={src} className="max-h-[75dvh] bg-black">
          <video
            src={src}
            controls
            autoPlay
            playsInline
            className="w-full max-h-[75dvh] bg-black object-contain"
          />
        </VideoPinchZoomStage>
      </div>
    </div>,
    document.body,
  );
}
