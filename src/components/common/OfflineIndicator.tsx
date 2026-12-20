import React from "react";
import { WifiOff } from "lucide-react";
import { cn } from "../../lib/core-utils";
import { useOnlineStatus } from "../../hooks/useOnlineStatus";

import { Z_LAYER } from "../../lib/z-layers";

export const OfflineIndicator = React.memo(({ theme }: { theme: "light" | "dark" }) => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        `fixed left-1/2 -translate-x-1/2 ${Z_LAYER.OFFLINE_TOAST} bottom-[var(--asr-dock-clearance)] md:bottom-6 px-3.5 py-2 rounded-full border shadow-xl flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider pointer-events-auto`,
        theme === "dark"
          ? "bg-zinc-950/95 border-amber-500/35 text-amber-300"
          : "bg-white/95 border-amber-500/40 text-amber-700",
      )}
    >
      <WifiOff size={13} strokeWidth={2.5} className="shrink-0" />
      <span>Offline · Viewing cached snapshot</span>
    </div>
  );
});
