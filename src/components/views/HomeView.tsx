import React, { useContext, useCallback } from "react";
import { motion } from "motion/react";
import { ThemeContext } from "../../theme-context";
import { useAppStore } from "../../store/useAppStore";
import { HomeHero } from "./home/HomeHero";
import { HomePinnedCard } from "./home/HomePinnedCard";
import { HomeSpotlights } from "./home/HomeSpotlights";
import { HomeKpiGrid } from "./home/HomeKpiGrid";
import { HomeRecentFeeds } from "./home/HomeRecentFeeds";

const containerVariants = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: { staggerChildren: 0.1 },
  },
};

const itemVariants = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { duration: 0.3 } },
};

export const HomeView = React.memo(() => {
  const theme = useContext(ThemeContext) as "light" | "dark";
  const setShowOnboarding = useAppStore((s) => s.setShowOnboarding);

  const handleGetStarted = useCallback(() => {
    setShowOnboarding(true);
  }, [setShowOnboarding]);

  const handleJumpToContent = useCallback(() => {
    const el = document.getElementById("home-content");
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    } else {
      window.scrollTo({ top: window.innerHeight, behavior: "smooth" });
    }
  }, []);

  return (
    <motion.div
      initial="hidden"
      animate="show"
      variants={containerVariants}
      className="flex-1 flex flex-col w-full max-w-7xl mx-auto px-4 pt-0 sm:pt-1 pb-24 gap-2 sm:gap-4"
    >
      <HomeHero
        theme={theme}
        onGetStarted={handleGetStarted}
        onJumpToContent={handleJumpToContent}
        itemVariants={itemVariants}
      />

      <div id="home-content" className="scroll-mt-20 sm:scroll-mt-24" />

      <HomePinnedCard theme={theme} />

      <HomeSpotlights itemVariants={itemVariants} />

      <HomeKpiGrid theme={theme} itemVariants={itemVariants} />

      <HomeRecentFeeds itemVariants={itemVariants} />
    </motion.div>
  );
});
