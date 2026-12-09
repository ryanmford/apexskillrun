import { useDataStore } from "../store/useDataStore";
import { useMemo } from "react";

export const useLeaderboards = () => {
  const atPerfs = useDataStore((s) => s.atPerfs);
  const season26Perfs = useDataStore((s) => s.season26Perfs);
  const playerLB_AT = useDataStore((s) => s.playerLB_AT);
  const playerLB_2026 = useDataStore((s) => s.playerLB_2026);

  return useMemo(() => ({
    pRaw: {
      "all-time": atPerfs,
      "2026": season26Perfs,
    },
    playerLB_AT,
    playerLB_2026,
  }), [atPerfs, season26Perfs, playerLB_AT, playerLB_2026]);
};
