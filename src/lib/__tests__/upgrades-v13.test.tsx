// @vitest-environment happy-dom
import fs from "node:fs";
import path from "node:path";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { computeAllState } from "../asr-data-compute";
import { CompressedEntityCache } from "../../../server/compression";
import { ASRHeader } from "../../components/common/ASRHeader";
import { ASRGlobalSearch } from "../../components/common/ASRGlobalSearch";
import { ASRListItem } from "../../components/ASRListItems";
import { useAppStore } from "../../store/useAppStore";
import {
  MAX_SESSION_QUEUE_ITEMS,
  useSessionQueueStore,
} from "../../store/useSessionQueueStore";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe("SKILL-119 — 4-App Lean Audit Sync", () => {
  let mountEl: HTMLDivElement;
  let reactRoot: Root | null = null;

  beforeEach(() => {
    document.body.innerHTML = "";
    document.documentElement.removeAttribute("data-modal-lock");
    mountEl = document.createElement("div");
    document.body.appendChild(mountEl);
  });

  afterEach(() => {
    if (reactRoot) {
      const rootToUnmount = reactRoot;
      reactRoot = null;
      act(() => {
        rootToUnmount.unmount();
      });
    }
    useSessionQueueStore.getState().clearQueue();
    document.body.innerHTML = "";
    document.documentElement.removeAttribute("data-modal-lock");
  });

  function mount(element: React.ReactElement) {
    if (!reactRoot) {
      reactRoot = createRoot(mountEl);
    }
    act(() => {
      reactRoot!.render(element);
    });
  }

  it("back-propagates spaced Setter names from SET LIST and Setter columns onto rankings, send history, recentFeed, and searchKey", () => {
    const setsCsv = [
      "Challenge,Rating,Length,Elev,City,Country,Coordinates,Lead Setter,Assistant Setter,All-Time?,2026?,Open?",
      'BOULDER RAIL,75,14,1,Boulder,USA,"40.0150, -105.2705",Ryan Ford,Taylor Carpenter,TRUE,TRUE,TRUE',
    ].join("\n");

    const liveCsv = [
      "Athlete,Gender,Challenge,Result,Date,Video,Filmer,Felt LVL",
      "RyanFord,M,BOULDER RAIL,75,2026-02-10,https://youtu.be/dQw4w9WgXcQ,TaylorCarpenter,76",
      "TaylorCarpenter,M,BOULDER RAIL,75,2026-02-11,https://youtu.be/dQw4w9WgXcQ,RyanFord,75",
    ].join("\n");

    const state = computeAllState({
      rM: "",
      rF: "",
      rLive: liveCsv,
      rSet: setsCsv,
      hasTotalError: false,
      hasPartialError: false,
      seasonYear: 2026,
    });

    expect(state.atMet.ryanford?.name).toBe("Ryan Ford");
    expect(state.atMet.ryanford?.searchKey).toContain("ryan ford");
    expect(state.dnMap.ryanford).toBe("Ryan Ford");
    expect(state.dnMap.taylorcarpenter).toBe("Taylor Carpenter");

    const atRyan = state.data.find((p) => p.pKey === "ryanford");
    const s26Ryan = state.season26Data.find((p) => p.pKey === "ryanford");
    expect(atRyan?.name).toBe("Ryan Ford");
    expect(atRyan?.searchKey).toContain("ryan ford");
    expect(s26Ryan?.name).toBe("Ryan Ford");
    expect(s26Ryan?.searchKey).toContain("ryan ford");

    const historyEntries = state.skillRunsHistory["BOULDER RAIL"] || [];
    expect(historyEntries.map((e) => e.name)).toContain("Ryan Ford");
    expect(historyEntries.map((e) => e.name)).toContain("Taylor Carpenter");
    expect(state.recentFeed.map((f) => f.name)).toContain("Ryan Ford");
  });

  it("tracks CompressedEntityCache hits and misses in getStats()", async () => {
    const cache = new CompressedEntityCache(10, 64 * 1024);
    expect(cache.getStats()).toMatchObject({ entries: 0, hits: 0, misses: 0 });

    expect(cache.get("snap-1", "player:ryan-ford")).toBeUndefined();
    expect(cache.getStats()).toMatchObject({ entries: 0, hits: 0, misses: 1 });

    await cache.set("snap-1", "player:ryan-ford", '"etag-1"', '{"ok":true}');
    expect(cache.get("snap-1", "player:ryan-ford")?.etag).toBe('"etag-1"');
    expect(cache.getStats()).toMatchObject({ entries: 1, hits: 1, misses: 1 });
  });

  it("excludes lazy submit sub-chunks & fallback worker compute bundle from Workbox precache and keeps the 15s boot watchdog non-destructive", () => {
    const viteCfg = fs.readFileSync(path.join(process.cwd(), "vite.config.ts"), "utf8");
    for (const pattern of [
      "**/asr-data-compute-*.js",
      "**/SubmitChallengeForm-*.js",
      "**/SubmitChallengeForm-*.css",
      "**/SpotPinPicker-*.js",
      "**/SubmitConfirmation-*.js",
      "**/SubmitReceiptsSection-*.js",
    ]) {
      expect(viteCfg).toContain(pattern);
    }

    const indexHtml = fs.readFileSync(path.join(process.cwd(), "index.html"), "utf8");
    expect(indexHtml).toContain("triggerRecovery(false);\n        }, 15000);");
    expect(indexHtml).toMatch(/function showFallbackUI\(\)\s*\{[\s\S]*?cleanup\(\);/);
    expect(indexHtml).toContain("triggerRecovery(true);");
  });

  it("renders unified 44x44px neutral icon-only header squares with zero kbd clutter and surfaces the 12/12 Session Circuit banner in Global Search", () => {
    mount(
      <MemoryRouter>
        <ASRHeader
          theme="dark"
          setTheme={() => {}}
          currentView="home"
          onNavigateView={() => {}}
        />
      </MemoryRouter>,
    );

    expect(mountEl.querySelector("kbd")).toBeNull();
    const searchBtn = mountEl.querySelector('button[aria-label="Open global search"]');
    const submitBtn = mountEl.querySelector('button[aria-label="Submit send or challenge"]');
    const themeBtn = mountEl.querySelector('button[aria-label="Switch to light theme"]');
    expect(searchBtn?.className).toContain("w-11 h-11");
    expect(submitBtn?.className).toContain("w-11 h-11");
    expect(themeBtn?.className).toContain("w-11 h-11");

    const twelveNames = Array.from(
      { length: MAX_SESSION_QUEUE_ITEMS },
      (_, idx) => `CHALLENGE ${idx + 1}`,
    );
    act(() => {
      useSessionQueueStore.getState().setQueue(twelveNames);
      useSessionQueueStore.getState().toggleChallenge("CHALLENGE 13");
      useAppStore.getState().setIsSearchOpen(true);
    });

    try {
      mount(
        <MemoryRouter>
          <ASRGlobalSearch theme="dark" />
        </MemoryRouter>,
      );

      const dialog = document.body.querySelector('[role="dialog"]');
      expect(dialog).toBeTruthy();
      expect(dialog?.textContent).not.toContain("↑↓ Navigate");

      const statusBanner = document.body.querySelector('[role="status"]');
      expect(statusBanner?.textContent).toContain(
        `Session Circuit full (${MAX_SESSION_QUEUE_ITEMS}/${MAX_SESSION_QUEUE_ITEMS})`,
      );
    } finally {
      act(() => {
        useAppStore.getState().setIsSearchOpen(false);
      });
    }
  });

  it("renders ASRListItem badgeContent natively without scale-75 phantom flex whitespace and surfaces clipboard failure states", () => {
    mount(
      <ASRListItem
        rank={1}
        title="BOULDER RAIL"
        badgeContent={<span data-testid="repeat-badge">×3</span>}
      />,
    );
    const badgeEl = mountEl.querySelector('[data-testid="repeat-badge"]');
    expect(badgeEl).toBeTruthy();
    expect(badgeEl?.parentElement?.className).not.toContain("scale-75");

    const storyModalSrc = fs.readFileSync(
      path.join(process.cwd(), "src", "components", "common", "StoryCardPreviewModal.tsx"),
      "utf8",
    );
    const retryMatches = storyModalSrc.match(/\? "Retry"/g) || [];
    expect(retryMatches.length).toBeGreaterThanOrEqual(2);

    const confirmSrc = fs.readFileSync(
      path.join(process.cwd(), "src", "components", "common", "submit", "SubmitConfirmation.tsx"),
      "utf8",
    );
    const copyFailedMatches = confirmSrc.match(/COPY FAILED/g) || [];
    expect(copyFailedMatches.length).toBeGreaterThanOrEqual(3);
  });
});
