export interface StatDefinition {
  title: string;
  description: string;
}

/**
 * Canonical definitions for official APEX SKILL RUN stats and challenge metrics.
 * Kept declarative, direct, and aligned with exact 2-decimal engine formulas.
 */
export const STAT_DEFINITIONS = {
  rank: {
    title: "Global Rank",
    description:
      "Division standing sorted by Top-10 Rating, Total Points, Total Sends, and chronological completion date. Requires 10+ unique challenges sent in the division.",
  },
  rankUnqualified: {
    title: "Unranked (UR)",
    description:
      "Send 10+ unique challenges in this division to unlock an official global rank.",
  },
  rating: {
    title: "Top-10 Rating",
    description:
      "Average LVL (1–100) across your Top 10 highest-rated unique challenges sent in this division. Once ranked (10+ challenges), sending an easier 11th+ challenge never lowers your rating.",
  },
  points: {
    title: "Total Points",
    description:
      "Cumulative LVL points summed across every unique official challenge you have sent in this division.",
  },
  challenges: {
    title: "Unique Challenges",
    description:
      "Distinct official outdoor challenges where you have logged a clean, video-verified send.",
  },
  sends: {
    title: "Verified Sends",
    description:
      "Total video-audited challenge completions recorded on distinct calendar days.",
  },
  firstSends: {
    title: "First Sends (1st)",
    description:
      "Pioneer completions where you recorded the earliest verified chronological send on an official challenge.",
  },
  maxLvl: {
    title: "Highest Level Sent",
    description:
      "Hardest single challenge LVL (1–100) you have completed cleanly on video in this division.",
  },
  coins: {
    title: "Contribution Coins (🪙)",
    description:
      "Ecosystem contribution score: (Unique Challenges Sent × 0.10) + (Lead Sets × 0.20) + (Assist Sets × 0.10).",
  },
  setterLevel: {
    title: "Setter Certification Level",
    description:
      "Unlocked by setting volume and community impact: L1 (10+ sets, 50+ impact), L2 (50+ sets, 300+ impact), L3 (300+ sets, 3,000+ impact).",
  },
  setterImpact: {
    title: "Setter Impact",
    description:
      "Unique verified senders across every official challenge where you are credited as Lead or Assist.",
  },
  sets: {
    title: "Challenges Set",
    description:
      "Official outdoor challenges established and verified on the global map (Leads + Assists).",
  },
  leads: {
    title: "Lead Sets",
    description:
      "Challenges where you served as primary line designer and first-demo architect (+0.20 🪙 each).",
  },
  assists: {
    title: "Assist Sets",
    description:
      "Challenges you co-designed, measured, or verified alongside the lead setter (+0.10 🪙 each).",
  },
  films: {
    title: "Verified Films",
    description:
      "Official community sends you captured behind the lens as credited filmer.",
  },
  avgSetLength: {
    title: "Average Set Length",
    description:
      "Mean line distance in meters across all official challenges you helped set.",
  },
  joined: {
    title: "First Verified Activity",
    description:
      "Date of your earliest verified send or challenge set recorded in Apex Skill Run.",
  },
  teamPoints: {
    title: "Top-5 Squad Points",
    description:
      "Combined LVL points across the Top 5 active roster players in this division. Requires 3+ active verified players to earn a global rank.",
  },
  teamSends: {
    title: "Roster Sends",
    description:
      "Total video-verified sends logged by affiliated roster players.",
  },
  teamPlayers: {
    title: "Active Players",
    description:
      "Affiliated players with verified sends recorded on the board (3+ required to rank).",
  },
  teamSetters: {
    title: "Roster Setters",
    description:
      "Affiliated challenge setters with published challenges on the global map.",
  },
  teamImpact: {
    title: "Roster Setter Impact",
    description:
      "Total verified community sends logged across challenges set by affiliated roster setters.",
  },
  challengeLevel: {
    title: "Challenge Level (LVL 1–100)",
    description:
      "5-tier difficulty scale: 1–19 Entry, 20–39 Core, 40–59 Solid, 60–79 Hard, 80–100 Apex.",
  },
  communityVote: {
    title: "Community Grade Consensus",
    description:
      "Independent repeater felt-level consensus aggregated via ±15 LVL clamped Bayesian shrinkage (2+ non-setter repeaters required, 1 latest vote per verified player).",
  },
  challengePlayers: {
    title: "All-Time Senders",
    description:
      "Distinct verified players who have completed this challenge cleanly on video.",
  },
  challengeLength: {
    title: "Challenge Length",
    description:
      "Measured movement path in meters from initial start landmark to final finish landmark.",
  },
  challengeElevation: {
    title: "Elevation Change",
    description:
      "Net vertical climb (+) or drop (-) in meters from start landmark to finish landmark.",
  },
  challengeType: {
    title: "Movement Type",
    description:
      "Primary technical classification governing the line's physical demands.",
  },
  challengeTextures: {
    title: "Surface Textures",
    description:
      "Friction surfaces underfoot and underhand along the challenge geometry (e.g., concrete, brick, painted steel, stone).",
  },
  challengeDateSet: {
    title: "Date Set",
    description:
      "Date this challenge was established and verified on the global map.",
  },
  medianSender: {
    title: "Median Sender Rating",
    description:
      "Median Top-10 Rating among ranked players who have verified a send on this challenge.",
  },
  vsAssignedLvl: {
    title: "Sender Rating vs. Assigned LVL",
    description:
      "Difference between the median sender's Top-10 Rating and the challenge's official LVL.",
  },
  genderSplit: {
    title: "Division Send Split",
    description:
      "Breakdown of verified Men's and Women's completions recorded on this challenge.",
  },
  coordinates: {
    title: "Exact Urban Coordinates",
    description:
      "Permanent GPS pin for locating the challenge's exact public geometry outdoors.",
  },
} as const satisfies Record<string, StatDefinition>;

export type StatDefinitionKey = keyof typeof STAT_DEFINITIONS;

const LABEL_TO_STAT_KEY: Record<string, StatDefinitionKey> = {
  rank: "rank",
  "global rank": "rank",
  ur: "rankUnqualified",
  rating: "rating",
  "top-10 rating": "rating",
  points: "points",
  "total points": "points",
  pts: "points",
  challenges: "challenges",
  "unique challenges": "challenges",
  sends: "sends",
  "total sends": "sends",
  "all-time sends": "sends",
  "1st sends": "firstSends",
  "first sends": "firstSends",
  "max lvl": "maxLvl",
  "🪙": "coins",
  "🪙 score": "coins",
  coin: "coins",
  coins: "coins",
  "setter level": "setterLevel",
  impact: "setterImpact",
  "setter impact": "setterImpact",
  sets: "sets",
  "total sets": "sets",
  leads: "leads",
  "lead sets": "leads",
  assists: "assists",
  "assist sets": "assists",
  films: "films",
  "avg length": "avgSetLength",
  joined: "joined",
  players: "teamPlayers",
  "all-time players": "challengePlayers",
  setters: "teamSetters",
  level: "challengeLevel",
  lvl: "challengeLevel",
  "community vote": "communityVote",
  length: "challengeLength",
  elev: "challengeElevation",
  elevation: "challengeElevation",
  type: "challengeType",
  textures: "challengeTextures",
  "date set": "challengeDateSet",
  "median sender": "medianSender",
  "vs assigned lvl": "vsAssignedLvl",
  "men / women split": "genderSplit",
  coordinates: "coordinates",
  "squad pts": "teamPoints",
  "top-5 pts": "teamPoints",
  "community lvl": "communityVote",
};

export function isEmojiOnlyStatLabel(label: string): boolean {
  return label.trim() === "🪙";
}

export function resolveStatDefinition(
  label: string,
  context?: "player" | "setter" | "challenge" | "team" | "region",
): StatDefinition | null {
  const norm = label.trim().toLowerCase();
  if (!norm) return null;

  if (norm === "level") {
    return context === "setter"
      ? STAT_DEFINITIONS.setterLevel
      : STAT_DEFINITIONS.challengeLevel;
  }
  if (norm === "points" && context === "team") {
    return STAT_DEFINITIONS.teamPoints;
  }
  if (norm === "sends" && context === "team") {
    return STAT_DEFINITIONS.teamSends;
  }
  if (norm === "impact" && context === "team") {
    return STAT_DEFINITIONS.teamImpact;
  }

  const key = LABEL_TO_STAT_KEY[norm];
  return key ? STAT_DEFINITIONS[key] : null;
}
