import { computeAllState } from "../lib/asr-data-compute";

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
  }
};
