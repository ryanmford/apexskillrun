import React, { useContext, useCallback } from "react";
import { ThemeContext } from "../../theme-context";
import { useAppStore } from "../../store/useAppStore";
import { useAppNavigation } from "../../hooks/useDerivedData";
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

  return (
    <div className="flex-1 flex flex-col w-full pb-[calc(var(--asr-dock-clearance)+0.75rem)] md:pb-12">
      {/* Full-bleed Hero (82dvh on mobile so Live Ticker peeks above the fold) + Live Ticker Seam */}
      <div className="flex flex-col w-full">
        <HomeHero theme={theme} onGetStarted={handleGetStarted} />
        <ASRLiveTicker theme={theme} onEntityClick={navigateToEntity} />
      </div>

      <div className="w-full max-w-7xl mx-auto px-2 sm:px-4 pt-2.5 sm:pt-3.5 flex flex-col gap-2.5 sm:gap-3">
        <HomeSubmissionBanner theme={theme} />

        <HomePinnedCard theme={theme} />

        <HomeSpotlights theme={theme} />

        <HomeKpiGrid theme={theme} />

        <HomeRecentFeeds />

        <div className="w-full max-w-4xl mx-auto px-2">
          <CompactPromoFooter scope="page" entityKey="home" theme={theme} />
        </div>
      </div>
    </div>
  );
});
