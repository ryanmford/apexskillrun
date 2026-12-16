export interface PerfRecord {
  [key: string]: unknown;
  label: string;
  name?: string;
  challenge?: string;
  value?: string;
  num?: number;
  rank?: number;
  points?: number;
  skillPoints?: number;
  videoUrl?: string;
  date?: string | null;
  firstDate?: string | null;
  sendCount?: number;
  feedOrder?: number;
  city?: string;
  country?: string;
  location?: string;
}

export interface RawBestEntry {
  label: string;
  value: string;
  num: number;
  videoUrl: string;
  date: string | null;
  feedOrder?: number;
  firstDate?: string | null;
  firstFeedOrder?: number;
  latestDate?: string | null;
  latestFeedOrder?: number;
  latestVideoUrl?: string;
  sendCount?: number;
}

export interface RunHistoryEntry {
  [key: string]: unknown;
  pKey?: string;
  name?: string;
  gender?: "M" | "F" | string;
  challenge?: string;
  num?: number;
  time?: number;
  videoUrl?: string;
  date?: string | null;
  feedOrder?: number;
  isInterim?: boolean;
  feltLvl?: number | null;
}

export interface FeedItem {
  [key: string]: unknown;
  id?: string;
  name?: string;
  athlete?: PlayerProfile;
  athleteMeta?: PlayerProfile;
  skillName?: string;
  challenge?: SkillData;
  result?: string;
  time?: number | null;
  videoUrl?: string;
  demoVideo?: string;
  isCR?: boolean;
  rank?: number;
  timeString?: string;
}

export interface KpiStats {
  [key: string]: number | undefined;
  players?: number;
  sends?: number;
  challenges?: number;
  cities?: number;
  countries?: number;
  totalAthletes?: number;
  totalSkills?: number;
  totalRuns?: number;
  totalCountries?: number;
}

export interface PlayerLeaderboardEntry {
  [key: string]: unknown;
  rank?: number | string;
  rating?: number;
  pts?: number;
  sends?: number;
  challenges?: number;
  firstSends?: number;
}

export interface PlayerProfile {
  [key: string]: unknown;
  id?: string;
  pKey: string;
  name: string;
  displayName?: string;
  label?: string;
  gender: "M" | "F";
  rating: number;
  pts?: number;
  sets?: number;
  contributionScore?: number;
  contribution?: number;
  allTimeFireCount?: number;
  avgTime?: number;
  certLevel?: string;
  shoe?: string;
  shoeSize?: string;
  height?: string;
  weight?: string;
  wingspan?: string;
  apeIndex?: string;
  vitals?: {
    height?: string;
    weight?: string;
    wingspan?: string;
  };
  challenges?: number;
  sends: number;
  firstSends?: number;
  films?: number;
  latestRunDate?: Date;
  homeGym?: string;
  gymFlag?: string;
  townFlag?: string;
  teams?: { name: string; flag?: string; location?: string }[];
  teamLocation?: string;
  searchKey?: string;
  isDivider?: boolean;
  countryName?: string;
  country?: string;
  flag?: string;
  region?: string;
  location?: string;
  ig?: string;
  igHandle?: string;
  rank?: number | string;
  currentRank?: number | string;
  isQualified?: boolean;
  shouldFade?: boolean;
  cities?: number;
  countries?: number;
}

export type SkillSendTuple = [string, number, string?, string?, string?];

export interface SkillSendRecord {
  [key: string]: unknown;
  pKey: string;
  time?: number;
  pts?: number;
  videoUrl?: string;
  date?: string | null;
  latestDate?: string | null;
  sendCount?: number;
  feedOrder?: number;
  isInterim?: boolean;
  name?: string;
  athlete?: string;
  rank?: number | string;
}

export interface SkillData {
  [key: string]: unknown;
  pKey?: string;
  name: string;
  firstRunVideoUrl?: string | null;
  videoUrl?: string;
  city?: string;
  stateProv?: string;
  country?: string;
  flag?: string;
  continent?: string;
  continentFlag?: string;
  difficulty?: string;
  points?: number;
  consensusLvl?: number | null;
  gradeVotesCount?: number;
  length?: string;
  elevation?: string;
  type?: string;
  textures?: string;
  setter?: string;
  notes?: string;
  demoVideo?: string;
  coverImage?: string;
  coordinates?: string;
  sponsorName?: string;
  sponsorLink?: string;
  searchKey?: string;
  leadSettersNormalized?: string[];
  leadSetters?: string | string[];
  assistantSettersNormalized?: string[];
  assistantsetters?: string | string[];
  isOpenSkill?: boolean;
  is2026Skill?: boolean;
  isAllTimeSkill?: boolean;
  seasonFlags?: Record<string, boolean>;
  dateSet?: string;
  mRecord?: number | null;
  fRecord?: number | null;
  totalAthletes?: number;
  totalRuns?: number;
  allTimeMRecord?: number | null;
  allTimeFRecord?: number | null;
  allTimeAthletesM?: SkillSendTuple[];
  allTimeAthletesF?: SkillSendTuple[];
  athletesMAll?: SkillSendTuple[];
  athletesFAll?: SkillSendTuple[];
  totalAllTimeAthletes?: number;
  totalAllTimeRuns?: number;
  openRuns?: number;
  season26Runs?: number;
  parsedCoords?: [number, number] | null;
  isDivider?: boolean;
}

export interface SetterProfile {
  [key: string]: unknown;
  id?: string;
  pKey?: string;
  name: string;
  leads: number;
  assists: number;
  sets: number;
  impact?: number;
  contributionScore?: number;
  contribution?: number;
  films?: number;
  isAthlete?: boolean;
  searchKey?: string;
  flag?: string;
  country?: string;
  countryName?: string;
  region?: string;
  location?: string;
  homeGym?: string;
  townFlag?: string;
  gymFlag?: string;
  teams?: ({ name?: string; flag?: string; location?: string } | string)[];
  ig?: string;
  igHandle?: string;
  certLevel?: string;
}

export interface TeamProfile {
  [key: string]: unknown;
  category?: string;
  name: string;
  flag: string;
  location?: string;
  website?: string;
  instagram?: string;
  youtube?: string;
  pts: number;
  totalRosterPts?: number;
  squadRating?: number;
  players: PlayerProfile[];
  playersCount: number;
  bestPlayers: PlayerProfile[];
  runsCount: number;
  searchKey?: string;
  rank?: number | string;
  currentRank?: number | string;
  isQualified?: boolean;
  shouldFade?: boolean;
  isDivider?: boolean;
  label?: string;
}

export interface TeamsAggregatedMap {
  gyms?: {
    allTime?: TeamProfile[];
    open?: TeamProfile[];
    season26?: TeamProfile[];
    [key: string]: TeamProfile[] | undefined;
  };
  teams?: {
    allTime?: TeamProfile[];
    open?: TeamProfile[];
    season26?: TeamProfile[];
    [key: string]: TeamProfile[] | undefined;
  };
  [key: string]: unknown;
}

export interface SearchLocationItem {
  name: string;
  slug?: string;
  citySlug?: string;
  countrySlug?: string;
  city: string;
  stateProv: string;
  country: string;
  flag: string;
  count: number;
  normName: string;
}

export type SkillRecordMap = Record<string, Record<string, number>>;

export interface ASRDataContext {
  [key: string]: unknown;
  snapshotKind?: "none" | "directory" | "full";
  isDirectoryOnly?: boolean;
  activeSeasonYear?: number;
  isLoading?: boolean;
  hasError?: boolean;
  hasPartialError?: boolean;
  data?: PlayerProfile[];
  season26Data?: PlayerProfile[];
  atPerfs?: Record<string, PerfRecord[]>;
  season26Perfs?: Record<string, PerfRecord[]>;
  lbAT?: { M: SkillRecordMap; F: SkillRecordMap };
  lbSeason26?: { M: SkillRecordMap; F: SkillRecordMap };
  atMet?: Record<string, PlayerProfile>;
  dnMap?: Record<string, string>;
  cMet?: Record<string, SkillData>;
  settersData?: SetterProfile[];
  atRawBest?: Record<string, Record<string, RawBestEntry>>;
  season26RawBest?: Record<string, Record<string, RawBestEntry>>;
  recentFeed?: FeedItem[];
  pRaw?: Record<string, Record<string, PerfRecord[]>>;
  skillRunsHistory?: Record<string, RunHistoryEntry[]>;
  weeklySendActivity?: { date: string; points?: number }[];
  setterMet?: Record<string, SetterProfile>;
  settersWithImpact?: SetterProfile[];
  teamsAggregated?: TeamsAggregatedMap | TeamProfile[];
  kpiStats?: KpiStats | null;
  kpiTrends?: Record<string, { value: number }[]> | null;
  playerLB_AT?: { M: Record<string, PlayerProfile>; F: Record<string, PlayerProfile> };
  playerLB_2026?: { M: Record<string, PlayerProfile>; F: Record<string, PlayerProfile> };
  lbAT_Skills?: { M?: SkillRecordMap; F?: SkillRecordMap };
  masterSkillList?: SkillData[];
  searchLocations?: SearchLocationItem[];
  skillRecords_M_AT?: Record<string, SkillSendRecord[]>;
  skillRecords_F_AT?: Record<string, SkillSendRecord[]>;
  skillRecords_M_2026?: Record<string, SkillSendRecord[]>;
  skillRecords_F_2026?: Record<string, SkillSendRecord[]>;
  playerList_M_AT?: PlayerProfile[];
  playerList_F_AT?: PlayerProfile[];
  playerList_M_2026?: PlayerProfile[];
  playerList_F_2026?: PlayerProfile[];
  skillList_AT?: SkillData[];
  skillList_2026?: SkillData[];
  settersList?: SetterProfile[];
  teamList_gyms_AT?: TeamProfile[];
  teamList_teams_AT?: TeamProfile[];
  teamList_gyms_2026?: TeamProfile[];
  teamList_teams_2026?: TeamProfile[];
  submissionStatuses?: Record<
    string,
    { status: "approved" | "pending" | "rejected"; note?: string; challenge?: string }
  >;
  lastUpdated?: number;
}
