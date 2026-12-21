import React, { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { AlertCircle } from "lucide-react";
import { syncClientJsonLdTag } from "../../lib/asr-seo";

interface NotFoundViewProps {
  requestedPath: string;
}

export const NotFoundView: React.FC<NotFoundViewProps> = ({ requestedPath }) => {
  const navigate = useNavigate();

  useEffect(() => {
    const prevTitle = document.title;
    document.title = "Page Not Found — APEX SKILL RUN";

    const prevJsonLdRaw =
      document.querySelector('script[data-asr-jsonld="true"]')?.textContent ??
      null;
    syncClientJsonLdTag(document, null);

    let robotsMeta = document.querySelector<HTMLMetaElement>(
      'meta[name="robots"]',
    );
    const hadRobots = Boolean(robotsMeta);
    const prevContent = robotsMeta?.getAttribute("content") ?? null;

    if (!robotsMeta) {
      robotsMeta = document.createElement("meta");
      robotsMeta.setAttribute("name", "robots");
      document.head.appendChild(robotsMeta);
    }
    robotsMeta.setAttribute("content", "noindex, nofollow");

    return () => {
      document.title = prevTitle;
      if (
        prevJsonLdRaw &&
        !document.querySelector('script[data-asr-jsonld="true"]')
      ) {
        try {
          const parsed = JSON.parse(prevJsonLdRaw) as Record<string, unknown>;
          syncClientJsonLdTag(document, parsed);
        } catch {
          // ignore malformed historical JSON-LD
        }
      }
      if (!robotsMeta) return;
      if (hadRobots && prevContent !== null) {
        robotsMeta.setAttribute("content", prevContent);
      } else if (!hadRobots) {
        robotsMeta.remove();
      }
    };
  }, []);

  const cleanLabel = requestedPath.replace(/^\/+/, "").toUpperCase() || "UNKNOWN";

  return (
    <div className="flex-1 flex flex-col items-center justify-center p-6 sm:p-12 text-center asr-fade-in">
      <div className="w-full max-w-md rounded-2xl border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-zinc-950/90 px-6 py-8 flex flex-col items-center">
        <div className="w-12 h-12 rounded-xl border border-dashed border-zinc-400/50 dark:border-zinc-600/60 mb-4 flex items-center justify-center text-zinc-500 dark:text-zinc-400">
          <AlertCircle size={22} />
        </div>
        <h1 className="font-display text-sm font-black uppercase tracking-[0.2em] mb-2 text-zinc-900 dark:text-white">
          PAGE NOT FOUND
        </h1>
        <p className="text-[11px] font-medium tracking-widest max-w-[260px] text-zinc-500 dark:text-zinc-400 uppercase">
          THE REQUESTED ROUTE &ldquo;{cleanLabel}&rdquo; DOES NOT EXIST.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={() => navigate("/", { replace: false })}
            className="min-h-[44px] px-5 py-2.5 rounded-full bg-blue-600 text-white text-[10px] font-black uppercase tracking-widest hover:bg-blue-500 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500 active:scale-95"
          >
            RETURN HOME
          </button>
          <button
            type="button"
            onClick={() => navigate("/challenges", { replace: false })}
            className="min-h-[44px] px-5 py-2.5 rounded-full border border-black/15 dark:border-white/15 text-zinc-800 dark:text-zinc-200 text-[10px] font-black uppercase tracking-widest hover:bg-zinc-100 dark:hover:bg-zinc-900 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500 active:scale-95"
          >
            EXPLORE CHALLENGES
          </button>
        </div>
      </div>
    </div>
  );
};
