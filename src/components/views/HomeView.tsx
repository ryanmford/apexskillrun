import React, { useContext, useCallback } from "react";
import { ThemeContext } from "../../theme-context";
import { useAppStore } from "../../store/useAppStore";
import { useDataStore } from "../../store/useDataStore";
import { useAppNavigation } from "../../hooks/useDerivedData";
import { scrollIntoViewSmooth, scrollToTopSmooth } from "../../lib/asr-utils";
import { ASRLiveTicker } from "../common/ASRLiveTicker";
import { HomeHero } from "./home/HomeHero";
import { HomePinnedCard } from "./home/HomePinnedCard";
import { HomeSpotlights } from "./home/HomeSpotlights";
import { HomeKpiGrid } from "./home/HomeKpiGrid";
import { HomeRecentFeeds } from "./home/HomeRecentFeeds";

export const HomeView = React.memo(() => {
  const theme = useContext(ThemeContext) as "light" | "dark";
  const setShowOnboarding = useAppStore((s) => s.setShowOnboarding);
  const isLoading = useDataStore((s) => s.isLoading);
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
    <div className="flex-1 flex flex-col w-full max-w-7xl mx-auto px-4 pt-0 pb-24 gap-2 sm:gap-4 asr-fade-in">
      {/* Full-bleed Hero + Broadcast Lower-Third Live Ticker Seam */}
      <div className="flex flex-col w-[100vw] ml-[calc(50%-50vw)] mr-[calc(50%-50vw)]">
        <HomeHero
          theme={theme}
          onGetStarted={handleGetStarted}
          onJumpToContent={handleJumpToContent}
        />
        {!isLoading && (
          <ASRLiveTicker
            theme={theme}
            onEntityClick={navigateToEntity}
          />
        )}
      </div>

      <div id="home-content" className="scroll-mt-20 sm:scroll-mt-24" />

      <HomePinnedCard theme={theme} />

      <HomeSpotlights />

      <HomeKpiGrid theme={theme} />

      <HomeRecentFeeds />
    </div>
  );
});
