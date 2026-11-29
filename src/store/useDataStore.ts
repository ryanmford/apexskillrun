import { create } from "zustand";
import type {
  PlayerProfile,
  SkillData,
  SetterProfile,
  TeamProfile,
  SearchLocationItem,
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
  atPerfs: Record<string, any>;
  opPerfs: Record<string, any>;
  season26Perfs: Record<string, any>;
  lbAT: { M: Record<string, any>; F: Record<string, any> };
  lbOpen: { M: Record<string, any>; F: Record<string, any> };
  lbSeason26: { M: Record<string, any>; F: Record<string, any> };
  atMet: Record<string, any>;
  dnMap: Record<string, string>;
  cMet: Record<string, any>;
  settersData: SetterProfile[];
  atRawBest: Record<string, any>;
  opRawBest: Record<string, any>;
  season26RawBest: Record<string, any>;
  recentFeed: any[];
  skillRunsHistory: Record<string, any[]>;
  weeklySendActivity: WeeklyActivityPoint[];

  // Computed Data
  masterSkillList: SkillData[];
  searchLocations: SearchLocationItem[];
  kpiStats: Record<string, any> | null;
  kpiTrends: Record<string, { value: number }[]> | null;
  settersWithImpact: SetterProfile[];
  setterMet: Record<string, any>;
  teamsAggregated: TeamProfile[];
  playerLB_AT: { M: PlayerProfile[]; F: PlayerProfile[] };
  playerLB_OP: { M: PlayerProfile[]; F: PlayerProfile[] };
  playerLB_2026: { M: PlayerProfile[]; F: PlayerProfile[] };

  // Pre-computed lists
  skillRecords_M_AT: Record<string, any>;
  skillRecords_F_AT: Record<string, any>;
  skillRecords_M_OP: Record<string, any>;
  skillRecords_F_OP: Record<string, any>;
  skillRecords_M_2026: Record<string, any>;
  skillRecords_F_2026: Record<string, any>;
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
  let initialData: Record<string, any> = {};
  let initialIsLoading = true;

  if (
    typeof window !== "undefined" &&
    "window" in globalThis &&
    (window as unknown as { __INITIAL_DATA__?: Record<string, any> }).__INITIAL_DATA__
  ) {
    initialData = (window as unknown as { __INITIAL_DATA__?: Record<string, any> })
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

    masterSkillList: [],
    searchLocations: [],
    kpiStats: null,
    kpiTrends: null,
    settersWithImpact: [],
    setterMet: {},
    teamsAggregated: [],
    playerLB_AT: { M: [], F: [] },
    playerLB_OP: { M: [], F: [] },
    playerLB_2026: { M: [], F: [] },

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
