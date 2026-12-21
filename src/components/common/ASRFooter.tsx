import React, { useContext, useState } from "react";
import {
  cn,
  CONFIG,
  appendEcosystemUtm,
  buildSisterAppUrl,
  trackEvent,
} from "../../lib/core-utils";
import { ThemeContext } from "../../theme-context";
import { useDataStore } from "../../store/useDataStore";
import { ArrowUpRight } from "lucide-react";
import { InstagramIcon, SubstackIcon, YoutubeIcon } from "./SocialIcons";
import { ASRModalShell } from "./ASRModalShell";

export const ASRFooter = React.memo(() => {
  const theme = useContext(ThemeContext) as "light" | "dark";
  const [activeModal, setActiveModal] = useState<"about" | "privacy" | "terms" | null>(null);
  const kpiStats = useDataStore((s) => s.kpiStats) as {
    countries?: number;
    challenges?: number;
    players?: number;
    sends?: number;
  } | null;

  const liveCountries = kpiStats?.countries || 0;
  const livePlayers = kpiStats?.players || 0;
  const liveChallenges = kpiStats?.challenges || 0;
  const liveSends = kpiStats?.sends || 0;

  const modalContent = {
    about: {
      title: "About",
      content: (
        <div className="space-y-4 text-sm leading-relaxed">
          <p>
            <strong>APEX SKILL RUN</strong> is an open-source, permissionless skill parkour league. Everybody owns the map. Anyone can start anytime.
          </p>
          <p>
            Pass or fail. You versus the challenge. Complexity is governed by surface literacy—friction changes (Textures) and tactile manipulations (Interfaces)—set invisibly on permanent outdoor urban geometry. Never tape. Never paint.
          </p>
          <p>
            Current network:{" "}
            <strong className="font-mono tabular-nums">{liveCountries.toLocaleString()}</strong> countries,{" "}
            <strong className="font-mono tabular-nums">{livePlayers.toLocaleString()}</strong> players,{" "}
            <strong className="font-mono tabular-nums">{liveChallenges.toLocaleString()}</strong> challenges, and{" "}
            <strong className="font-mono tabular-nums">{liveSends.toLocaleString()}</strong> sends.
            <br />
            The mission: <strong>100</strong> countries, <strong>1,000</strong> players, <strong>1,000</strong> challenges, and <strong>10,000</strong> sends.
          </p>
        </div>
      ),
    },
    privacy: {
      title: "Privacy Policy",
      content: (
        <div className="space-y-4 text-sm leading-relaxed">
          <p>Your privacy matters. APEX SKILL RUN collects only basic analytics and verification records required to compute public leaderboards.</p>
          <p>Your data is never sold. Raw videos submitted for community audit in Apex Skool are public record. Contact the league administrators to request profile removal.</p>
        </div>
      ),
    },
    terms: {
      title: "Terms of Service & Assumption of Risk",
      content: (
        <div className="space-y-4 text-sm leading-relaxed">
          <p className="font-bold text-red-500/90 dark:text-red-400">WARNING: PARKOUR IS AN INHERENTLY DANGEROUS ACTIVITY.</p>
          <p>By participating in Apex Skill Run (&ldquo;ASR&rdquo;) or attempting any challenges listed on this platform, you acknowledge and agree to the following:</p>
          <ul className="list-disc pl-5 space-y-2 opacity-85">
            <li><strong>Dynamic Environments:</strong> Challenges are located in outdoor, public spaces. These are chaotic, uncontrolled environments that change constantly due to weather, maintenance, public use, and wear-and-tear.</li>
            <li><strong>No Safety Guarantee:</strong> ASR does not monitor, maintain, or guarantee the safety, legality, or structural integrity of any challenge or spot. A spot that was safe yesterday may be dangerous today.</li>
            <li><strong>100% Personal Responsibility:</strong> It is entirely your responsibility to check surfaces, test structures, assess weather conditions, and ensure your own physical capability before running.</li>
            <li><strong>Assumption of Risk:</strong> You assume all risks of injury, paralysis, or death associated with training. ASR, its creators, and challenge submitters are NOT liable for any injuries, damages, or legal consequences resulting from your attempts.</li>
            <li><strong>Respect the Space:</strong> Do not trespass on private property. Be respectful of pedestrians and public infrastructure. If a spot is closed or crowded, come back later.</li>
          </ul>
          <p className="pt-3 font-bold">Know your limits. Check your surfaces. Train safe.</p>
        </div>
      ),
    },
  };

  return (
    <>
      <footer
        className={cn(
          "w-full py-14 px-6 mt-14 border-t flex flex-col items-center gap-7 pb-[calc(7rem+env(safe-area-inset-bottom,0px))] md:pb-[calc(3.5rem+env(safe-area-inset-bottom,0px))] transition-colors duration-300",
          theme === "dark"
            ? "bg-zinc-950 text-zinc-400 border-white/[0.08]"
            : "bg-zinc-50 text-zinc-500 border-black/[0.08]",
        )}
      >
        <div className="flex flex-col md:flex-row items-center justify-between w-full max-w-7xl gap-6">
          <div className="flex items-center gap-2 text-zinc-400">
            <a
              href={appendEcosystemUtm(CONFIG.LINKS.INSTAGRAM, "footer", "instagram")}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Apex Skill Run Instagram"
              onClick={() =>
                trackEvent("outbound_click", {
                  link_url: CONFIG.LINKS.INSTAGRAM,
                  link_type: "footer_instagram",
                })
              }
              className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-xl hover:text-zinc-900 dark:hover:text-white transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <InstagramIcon className="w-5 h-5" />
            </a>
            <a
              href={appendEcosystemUtm(CONFIG.LINKS.YOUTUBE, "footer", "youtube")}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Apex Movement CO YouTube"
              onClick={() =>
                trackEvent("outbound_click", {
                  link_url: CONFIG.LINKS.YOUTUBE,
                  link_type: "footer_youtube",
                })
              }
              className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-xl hover:text-zinc-900 dark:hover:text-white transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <YoutubeIcon className="w-5 h-5" />
            </a>
            <a
              href={appendEcosystemUtm(CONFIG.LINKS.SUBSTACK, "footer", "apex-blog")}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Apex Movement Substack"
              onClick={() =>
                trackEvent("outbound_click", {
                  link_url: CONFIG.LINKS.SUBSTACK,
                  link_type: "footer_substack",
                })
              }
              className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-xl hover:text-zinc-900 dark:hover:text-white transition-colors outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <SubstackIcon className="w-5 h-5" />
            </a>
          </div>

          {/* Apex Network Ecosystem Cross-Links */}
          <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1 text-[11px] font-bold tracking-widest uppercase">
            <a
              href={appendEcosystemUtm(
                buildSisterAppUrl(CONFIG.LINKS.HQ, { theme, forwardUtms: false }),
                "footer",
                "apex-co",
              )}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() =>
                trackEvent("outbound_click", {
                  link_url: CONFIG.LINKS.HQ,
                  link_type: "footer_apex_co",
                })
              }
              className="inline-flex items-center gap-1 min-h-[44px] hover:text-zinc-900 dark:hover:text-white transition-colors"
            >
              Apex Movement CO <ArrowUpRight className="w-3 h-3 opacity-60" />
            </a>
            <a
              href={appendEcosystemUtm(
                buildSisterAppUrl(CONFIG.LINKS.APW, { theme, forwardUtms: false }),
                "footer",
                "apw",
              )}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() =>
                trackEvent("outbound_click", {
                  link_url: CONFIG.LINKS.APW,
                  link_type: "footer_apw",
                })
              }
              className="inline-flex items-center gap-1 min-h-[44px] hover:text-zinc-900 dark:hover:text-white transition-colors"
            >
              Apex Parkour World <ArrowUpRight className="w-3 h-3 opacity-60" />
            </a>
            <a
              href={appendEcosystemUtm(
                buildSisterAppUrl(CONFIG.LINKS.SPEED_RUN, {
                  theme,
                  forwardUtms: false,
                }),
                "footer",
                "speed-run",
              )}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() =>
                trackEvent("outbound_click", {
                  link_url: CONFIG.LINKS.SPEED_RUN,
                  link_type: "footer_speed_run",
                })
              }
              className="inline-flex items-center gap-1 min-h-[44px] hover:text-zinc-900 dark:hover:text-white transition-colors"
            >
              Apex Speed Run <ArrowUpRight className="w-3 h-3 opacity-60" />
            </a>
            <a
              href={appendEcosystemUtm(CONFIG.LINKS.SHOP, "footer", "apex-merch")}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() =>
                trackEvent("outbound_click", {
                  link_url: CONFIG.LINKS.SHOP,
                  link_type: "footer_shop",
                })
              }
              className="inline-flex items-center gap-1 min-h-[44px] hover:text-zinc-900 dark:hover:text-white transition-colors"
            >
              Shop <ArrowUpRight className="w-3 h-3 opacity-60" />
            </a>
          </div>

          <div className="flex items-center justify-center gap-3 sm:gap-5 text-[10px] sm:text-[11px] font-bold tracking-widest uppercase shrink-0 whitespace-nowrap">
            <button
              type="button"
              onClick={() => setActiveModal("about")}
              className="min-h-[44px] inline-flex items-center px-1 cursor-pointer rounded-lg hover:text-zinc-900 dark:hover:text-white transition-colors uppercase tracking-widest outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              About
            </button>
            <button
              type="button"
              onClick={() => setActiveModal("privacy")}
              className="min-h-[44px] inline-flex items-center px-1 cursor-pointer rounded-lg hover:text-zinc-900 dark:hover:text-white transition-colors uppercase tracking-widest outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              Privacy
            </button>
            <button
              type="button"
              onClick={() => setActiveModal("terms")}
              className="min-h-[44px] inline-flex items-center px-1 cursor-pointer rounded-lg hover:text-zinc-900 dark:hover:text-white transition-colors uppercase tracking-widest outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              Terms
            </button>
          </div>
        </div>

        <div className="w-full max-w-7xl flex items-center justify-center md:justify-between pt-6 border-t border-current/10 text-[10px] font-bold uppercase tracking-widest opacity-50 gap-4">
          <div className="flex items-center gap-2">
            <span>© {new Date().getFullYear()} APEX SKILL RUN</span>
          </div>
        </div>
      </footer>

      <ASRModalShell
        isOpen={Boolean(activeModal)}
        onClose={() => setActiveModal(null)}
        title={activeModal ? modalContent[activeModal].title : ""}
        theme={theme}
        maxWidthClass="max-w-lg"
      >
        <div className="p-6">
          {activeModal ? modalContent[activeModal].content : null}
        </div>
      </ASRModalShell>
    </>
  );
});
