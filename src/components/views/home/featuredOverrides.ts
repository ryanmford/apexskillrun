/**
 * Declarative editorial overrides for deterministic "Of The Day" spotlight cards.
 * Keys use `en-US` America/Denver calendar date strings (`M/D/YYYY`, e.g. `"5/26/2026"`).
 */
export interface FeaturedDateOverride {
  playerMatch?: string;
  challengeTerms?: string[];
  sendMatch?: {
    challengeTerm: string;
    playerTerm: string;
  };
}

export const FEATURED_DATE_OVERRIDES: Record<string, FeaturedDateOverride> = {
  "5/26/2026": {
    playerMatch: "matt jang",
    challengeTerms: ["funda", "mexico"],
    sendMatch: {
      challengeTerm: "confluence",
      playerTerm: "joey",
    },
  },
};
