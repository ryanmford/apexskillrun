import { create } from "zustand";
import type {
  PlayerProfile,
  SkillData,
  SetterProfile,
  TeamProfile,
  TeamsAggregatedMap,
  SearchLocationItem,
  PerfRecord,
  RawBestEntry,
  RunHistoryEntry,
  FeedItem,
  KpiStats,
  SkillRecordMap,
  SkillSendRecord,
} from "../types";
import type {
  ChallengeDetailPayload,
  PlayerDetailPayload,
  WeeklyActivityPoint,
} from "../lib/asr-snapshot";

interface ASRDataState {
  snapshotKind: "directory" | "full";
  data: PlayerProfile[];
  openData: PlayerProfile[];
  season26Data: PlayerProfile[];
  atPerfs: Record<string, PerfRecord[]>;
  opPerfs: Record<string, PerfRecord[]>;
  season26Perfs: Record<string, PerfRecord[]>;
  lbAT: { M: SkillRecordMap; F: SkillRecordMap };
  lbOpen: { M: SkillRecordMap; F: SkillRecordMap };
  lbSeason26: { M: SkillRecordMap; F: SkillRecordMap };
  atMet: Record<string, PlayerProfile>;
  dnMap: Record<string, string>;
  cMet: Record<string, SkillData>;
  settersData: SetterProfile[];
  atRawBest: Record<string, Record<string, RawBestEntry>>;
  opRawBest: Record<string, Record<string, RawBestEntry>>;
  season26RawBest: Record<string, Record<string, RawBestEntry>>;
  recentFeed: FeedItem[];
  skillRunsHistory: Record<string, RunHistoryEntry[]>;
  weeklySendActivity: WeeklyActivityPoint[];
  submissionStatuses: Record<
    string,
    { status: "approved" | "pending" | "rejected"; note?: string; challenge?: string }
  >;

  // Computed Data
  masterSkillList: SkillData[];
  searchLocations: SearchLocationItem[];
  kpiStats: KpiStats | null;
  kpiTrends: Record<string, { value: number }[]> | null;
  settersWithImpact: SetterProfile[];
  setterMet: Record<string, SetterProfile>;
  teamsAggregated: TeamsAggregatedMap | TeamProfile[];
  playerLB_AT: { M: Record<string, PlayerProfile>; F: Record<string, PlayerProfile> };
  playerLB_OP: { M: Record<string, PlayerProfile>; F: Record<string, PlayerProfile> };
  playerLB_2026: { M: Record<string, PlayerProfile>; F: Record<string, PlayerProfile> };

  // Pre-computed lists
  skillRecords_M_AT: Record<string, SkillSendRecord[]>;
  skillRecords_F_AT: Record<string, SkillSendRecord[]>;
  skillRecords_M_OP: Record<string, SkillSendRecord[]>;
  skillRecords_F_OP: Record<string, SkillSendRecord[]>;
  skillRecords_M_2026: Record<string, SkillSendRecord[]>;
  skillRecords_F_2026: Record<string, SkillSendRecord[]>;
  playerList_M_AT: PlayerProfile[];
  playerList_F_AT: PlayerProfile[];
  playerList_M_OP: PlayerProfile[];
  playerList_F_OP: PlayerProfile[];
  playerList_M_2026: PlayerProfile[];
  playerList_F_2026: PlayerProfile[];
  skillList_AT: SkillData[];
  skillList_OP: SkillData[];
  skillList_2026: SkillData[];
  settersList: SetterProfile[];
  teamList_gyms_AT: TeamProfile[];
  teamList_teams_AT: TeamProfile[];
  teamList_gyms_OP: TeamProfile[];
  teamList_teams_OP: TeamProfile[];
  teamList_gyms_2026: TeamProfile[];
  teamList_teams_2026: TeamProfile[];

  // Per-entity lazy hydration state (directory snapshot mode)
  hydratedPlayers: Record<string, boolean>;
  hydratedChallenges: Record<string, boolean>;
  detailLoading: Record<string, boolean>;
  detailErrors: Record<string, string | null>;

  isLoading: boolean;
  isSyncing: boolean;
  hasError: boolean;
  hasPartialError: boolean;
  lastUpdated: number | null;
  refreshTrigger: number;
  triggerRefresh: () => void;

  setData: (payload: Partial<ASRDataState>) => void;
  setFetchStatus: (status: {
    isLoading?: boolean;
    isSyncing?: boolean;
    hasError?: boolean;
    hasPartialError?: boolean;
  }) => void;
  setDetailStatus: (key: string, loading: boolean, error?: string | null) => void;
  hydratePlayerDetail: (detail: PlayerDetailPayload) => void;
  hydrateChallengeDetail: (detail: ChallengeDetailPayload) => void;
}

export const useDataStore = create<ASRDataState>((set) => {
  // Check if initial data was provided synchronously via SSR
  let initialData: Partial<ASRDataState> = {};
  let initialIsLoading = true;

  if (
    typeof window !== "undefined" &&
    "window" in globalThis &&
    (window as unknown as { __INITIAL_DATA__?: Partial<ASRDataState> }).__INITIAL_DATA__
  ) {
    initialData = (window as unknown as { __INITIAL_DATA__?: Partial<ASRDataState> })
      .__INITIAL_DATA__!;
    initialIsLoading = false;
  }

  return {
    snapshotKind: initialData.snapshotKind === "directory" ? "directory" : "full",
    data: [],
    openData: [],
    season26Data: [],
    atPerfs: {},
    opPerfs: {},
    season26Perfs: {},
    lbAT: { M: {}, F: {} },
    lbOpen: { M: {}, F: {} },
    lbSeason26: { M: {}, F: {} },
    atMet: {},
    dnMap: {},
    cMet: {},
    settersData: [],
    atRawBest: {},
    opRawBest: {},
    season26RawBest: {},
    recentFeed: [],
    skillRunsHistory: {},
    weeklySendActivity: [],
    submissionStatuses: {},

    masterSkillList: [],
    searchLocations: [],
    kpiStats: null,
    kpiTrends: null,
    settersWithImpact: [],
    setterMet: {},
    teamsAggregated: [],
    playerLB_AT: { M: {}, F: {} },
    playerLB_OP: { M: {}, F: {} },
    playerLB_2026: { M: {}, F: {} },

    skillRecords_M_AT: {},
    skillRecords_F_AT: {},
    skillRecords_M_OP: {},
    skillRecords_F_OP: {},
    skillRecords_M_2026: {},
    skillRecords_F_2026: {},

    playerList_M_AT: [],
    playerList_F_AT: [],
    playerList_M_OP: [],
    playerList_F_OP: [],
    playerList_M_2026: [],
    playerList_F_2026: [],
    skillList_AT: [],
    skillList_OP: [],
    skillList_2026: [],
    settersList: [],
    teamList_gyms_AT: [],
    teamList_teams_AT: [],
    teamList_gyms_OP: [],
    teamList_teams_OP: [],
    teamList_gyms_2026: [],
    teamList_teams_2026: [],

    hydratedPlayers: {},
    hydratedChallenges: {},
    detailLoading: {},
    detailErrors: {},

    ...initialData,

    isLoading: initialIsLoading,
    isSyncing: false,
    hasError: false,
    hasPartialError: false,
    lastUpdated: initialData.lastUpdated ?? null,
    refreshTrigger: 0,

    triggerRefresh: () =>
      set((state) => ({ refreshTrigger: state.refreshTrigger + 1 })),
    setData: (payload) =>
      set((state) => {
        const nextKind =
          payload.snapshotKind ||
          (payload.atPerfs && Object.keys(payload.atPerfs).length > 0
            ? "full"
            : state.snapshotKind);

        // Never downgrade an already-hydrated full snapshot back to a directory snapshot
        if (state.snapshotKind === "full" && nextKind === "directory" && state.data.length > 0) {
          return {
            ...state,
            submissionStatuses: payload.submissionStatuses
              ? { ...state.submissionStatuses, ...payload.submissionStatuses }
              : state.submissionStatuses,
            lastUpdated: payload.lastUpdated ?? state.lastUpdated,
            hasPartialError: payload.hasPartialError ?? state.hasPartialError,
          };
        }

        // When refreshing a directory snapshot, preserve any already-hydrated per-entity slices
        if (nextKind === "directory" && state.snapshotKind === "directory") {
          return {
            ...state,
            ...payload,
            snapshotKind: "directory",
            submissionStatuses: payload.submissionStatuses ?? state.submissionStatuses,
            atPerfs: { ...state.atPerfs, ...(payload.atPerfs || {}) },
            opPerfs: { ...state.opPerfs, ...(payload.opPerfs || {}) },
            season26Perfs: {
              ...state.season26Perfs,
              ...(payload.season26Perfs || {}),
            },
            skillRunsHistory: {
              ...state.skillRunsHistory,
              ...(payload.skillRunsHistory || {}),
            },
            skillRecords_M_AT: {
              ...state.skillRecords_M_AT,
              ...(payload.skillRecords_M_AT || {}),
            },
            skillRecords_F_AT: {
              ...state.skillRecords_F_AT,
              ...(payload.skillRecords_F_AT || {}),
            },
            skillRecords_M_OP: {
              ...state.skillRecords_M_OP,
              ...(payload.skillRecords_M_OP || {}),
            },
            skillRecords_F_OP: {
              ...state.skillRecords_F_OP,
              ...(payload.skillRecords_F_OP || {}),
            },
            skillRecords_M_2026: {
              ...state.skillRecords_M_2026,
              ...(payload.skillRecords_M_2026 || {}),
            },
            skillRecords_F_2026: {
              ...state.skillRecords_F_2026,
              ...(payload.skillRecords_F_2026 || {}),
            },
          };
        }

        return { ...state, ...payload, snapshotKind: nextKind };
      }),
    setFetchStatus: (status) => set((state) => ({ ...state, ...status })),
    setDetailStatus: (key, loading, error = null) =>
      set((state) => ({
        detailLoading: { ...state.detailLoading, [key]: loading },
        detailErrors: { ...state.detailErrors, [key]: error },
      })),
    hydratePlayerDetail: (detail) =>
      set((state) => ({
        atPerfs: { ...state.atPerfs, [detail.pKey]: detail.atPerfs },
        opPerfs: { ...state.opPerfs, [detail.pKey]: detail.opPerfs },
        season26Perfs: {
          ...state.season26Perfs,
          [detail.pKey]: detail.season26Perfs,
        },
        skillRunsHistory: detail.authoredSkillRuns
          ? { ...state.skillRunsHistory, ...detail.authoredSkillRuns }
          : state.skillRunsHistory,
        hydratedPlayers: { ...state.hydratedPlayers, [detail.pKey]: true },
        detailLoading: { ...state.detailLoading, [`player:${detail.pKey}`]: false },
        detailErrors: { ...state.detailErrors, [`player:${detail.pKey}`]: null },
      })),
    hydrateChallengeDetail: (detail) =>
      set((state) => ({
        skillRunsHistory: {
          ...state.skillRunsHistory,
          [detail.cName]: detail.skillRunsHistory,
        },
        skillRecords_M_AT: {
          ...state.skillRecords_M_AT,
          [detail.cName]: detail.skillRecords_M_AT,
        },
        skillRecords_F_AT: {
          ...state.skillRecords_F_AT,
          [detail.cName]: detail.skillRecords_F_AT,
        },
        skillRecords_M_OP: {
          ...state.skillRecords_M_OP,
          [detail.cName]: detail.skillRecords_M_OP,
        },
        skillRecords_F_OP: {
          ...state.skillRecords_F_OP,
          [detail.cName]: detail.skillRecords_F_OP,
        },
        skillRecords_M_2026: {
          ...state.skillRecords_M_2026,
          [detail.cName]: detail.skillRecords_M_2026,
        },
        skillRecords_F_2026: {
          ...state.skillRecords_F_2026,
          [detail.cName]: detail.skillRecords_F_2026,
        },
        hydratedChallenges: {
          ...state.hydratedChallenges,
          [detail.cName]: true,
        },
        detailLoading: {
          ...state.detailLoading,
          [`challenge:${detail.cName}`]: false,
        },
        detailErrors: {
          ...state.detailErrors,
          [`challenge:${detail.cName}`]: null,
        },
      })),
  };
});
