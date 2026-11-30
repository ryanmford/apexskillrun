import { computeAllState, computeLiveLadderWindow } from "../lib/asr-data-compute";

self.onmessage = (e: MessageEvent) => {
  const { type, payload } = e.data || {};

  if (type === "PROCESS_AND_COMPUTE") {
    const requestId = e.data?.requestId ?? payload?.requestId;
    try {
      const finalState = computeAllState(payload);
      self.postMessage({
        type: "COMPUTE_ALL_READY",
        requestId,
        payload: finalState,
      });
    } catch (err) {
      self.postMessage({
        type: "COMPUTE_ERROR",
        requestId,
        error: err instanceof Error ? err.message : String(err || "Worker compute failed"),
      });
    }
  } else if (type === "COMPUTE_LIVE_LADDER") {
    const {
      requestId,
      records,
      myKey,
      myName,
      deferredTargetTime,
      simulatedPts,
      athletePool,
    } = payload || {};
    try {
      const result = computeLiveLadderWindow(
        records,
        myKey,
        myName,
        deferredTargetTime,
        simulatedPts,
        athletePool,
      );
      self.postMessage({
        type: "LIVE_LADDER_READY",
        payload: { requestId, result },
      });
    } catch (err) {
      self.postMessage({
        type: "LIVE_LADDER_ERROR",
        payload: {
          requestId,
          error: err instanceof Error ? err.message : String(err || "Live ladder compute failed"),
        },
      });
    }
  }
};
