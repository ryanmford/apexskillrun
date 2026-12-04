import React, { useContext, useCallback } from "react";
import { ThemeContext } from "../../theme-context";
import { useAppStore } from "../../store/useAppStore";
import { useAppNavigation } from "../../hooks/useDerivedData";
import { scrollIntoViewSmooth, scrollToTopSmooth } from "../../lib/asr-utils";
import { ASRLiveTicker } from "../common/ASRLiveTicker";
import { CompactPromoFooter } from "../common/ASRPrimitives";
import { HomeHero } from "./home/HomeHero";
import { HomePinnedCard } from "./home/HomePinnedCard";
import { HomeSubmissionBanner } from "./home/HomeSubmissionBanner";
import { HomeSpotlights } from "./home/HomeSpotlights";
import { HomeKpiGrid } from "./home/HomeKpiGrid";
import { HomeRecentFeeds } from "./home/HomeRecentFeeds";

export const HomeView = React.memo(() => {
  const theme = useContext(ThemeContext);
  const setShowOnboarding = useAppStore((s) => s.setShowOnboarding);
  const { navigateToEntity } = useAppNavigation();

  const handleGetStarted = useCallback(() => {
    setShowOnboarding(true);
  }, [setShowOnboarding]);

  const handleJumpToContent = useCallback(() => {
    const el = document.getElementById("home-content");
    if (el) {
      scrollIntoViewSmooth(el, { block: "start" });
    } else {
      scrollToTopSmooth(window, window.innerHeight);
    }
  }, []);

  return (
    <div className="flex-1 flex flex-col w-full pb-24 asr-fade-in">
      {/* Full-bleed Hero + Unconditional Live Ticker Seam (zero CLS, no 100vw hack) */}
      <div className="flex flex-col w-full">
        <HomeHero
          theme={theme}
          onGetStarted={handleGetStarted}
          onJumpToContent={handleJumpToContent}
        />
        <ASRLiveTicker theme={theme} onEntityClick={navigateToEntity} />
      </div>

      <div className="w-full max-w-7xl mx-auto px-4 pt-2 sm:pt-4 flex flex-col gap-2 sm:gap-4">
        <div id="home-content" className="scroll-mt-20 sm:scroll-mt-24" />

        <HomeSubmissionBanner theme={theme} />

        <HomePinnedCard theme={theme} />

        <HomeSpotlights />

        <HomeKpiGrid theme={theme} />

        <HomeRecentFeeds />

        <div className="w-full max-w-4xl mx-auto px-2 mt-2">
          <CompactPromoFooter scope="page" entityKey="home" theme={theme} />
        </div>
      </div>
    </div>
  );
});
