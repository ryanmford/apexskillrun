// @vitest-environment happy-dom
import fs from "node:fs";
import path from "node:path";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePWAInstall } from "../../hooks/usePWAInstall";
import { ASRHeader } from "../../components/common/ASRHeader";
import { ASRGlobalSearch } from "../../components/common/ASRGlobalSearch";
import {
  InlineChunkErrorBoundary,
  ModalChunkErrorBoundary,
} from "../../components/common/ModalChunkBoundary";
import { ASRLocationsCard } from "../../components/inspector/ASRLocationsCard";
import { resetCountUpSessionKeysForTest } from "../../components/common/CountUp";
import {
  HomeHero,
  resetHeroKpiCountUpForTest,
} from "../../components/views/home/HomeHero";
import { HomeKpiGrid } from "../../components/views/home/HomeKpiGrid";
import { computeAllState } from "../asr-data-compute";
import { getPageMeta } from "../../meta-injector";
import { useAppStore } from "../../store/useAppStore";
import { useDataStore } from "../../store/useDataStore";
import type { PlayerProfile, SetterProfile, SkillData } from "../../types";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function BoomComponent({ message }: { message: string }): React.ReactElement {
  throw new Error(message);
}

describe("SKILL-120 — Post-Sync Deep Audit & Hardening", () => {
  let mountEl: HTMLDivElement;
  let reactRoot: Root | null = null;

  beforeEach(() => {
    document.body.innerHTML = "";
    document.documentElement.removeAttribute("data-modal-lock");
    document.documentElement.removeAttribute("data-ios-pwa");
    Object.defineProperty(window.navigator, "onLine", {
      configurable: true,
      value: true,
    });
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
    useAppStore.getState().setIsSearchOpen(false);
    useAppStore.getState().setPinnedPlayerKey(null);
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  function mount(element: React.ReactElement) {
    if (!reactRoot) {
      reactRoot = createRoot(mountEl);
    }
    act(() => {
      reactRoot!.render(element);
    });
  }

  it("clears single-use BeforeInstallPromptEvent after user dismisses native prompt so a second click cannot throw DOMException", async () => {
    let latestApi: ReturnType<typeof usePWAInstall> | null = null;
    function Harness() {
      latestApi = usePWAInstall();
      return null;
    }

    mount(<Harness />);
    expect(latestApi?.isInstallable).toBe(false);

    const promptSpy = vi.fn().mockResolvedValue(undefined);
    const fakeEvent = new Event("beforeinstallprompt") as Event & {
      prompt: () => Promise<void>;
      userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
    };
    fakeEvent.prompt = promptSpy;
    fakeEvent.userChoice = Promise.resolve({
      outcome: "dismissed",
      platform: "web",
    });

    act(() => {
      window.dispatchEvent(fakeEvent);
    });
    expect(latestApi?.isInstallable).toBe(true);

    let firstAccepted: boolean | undefined;
    await act(async () => {
      firstAccepted = await latestApi!.install();
    });
    expect(firstAccepted).toBe(false);
    expect(promptSpy).toHaveBeenCalledTimes(1);
    expect(latestApi?.isInstallable).toBe(false);

    let secondAccepted: boolean | undefined;
    await act(async () => {
      secondAccepted = await latestApi!.install();
    });
    expect(secondAccepted).toBe(false);
    expect(promptSpy).toHaveBeenCalledTimes(1);
  });

  it("scopes the ASRHeader + Submit square to md+ viewports while ASRNavDock owns mobile submit, preventing <380px header overflow", () => {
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

    const submitBtn = mountEl.querySelector(
      'button[aria-label="Submit send or challenge"]',
    );
    expect(submitBtn).toBeTruthy();
    expect(submitBtn?.className).toContain("hidden");
    expect(submitBtn?.className).toContain("md:flex");
    expect(submitBtn?.className).toContain("w-11 h-11");
  });

  it("protects Service Worker and Workbox CacheStorage when offline in index.html boot watchdog and clears data-asr-boot-fallback on mount", () => {
    const indexHtml = fs.readFileSync(
      path.join(process.cwd(), "index.html"),
      "utf8",
    );
    expect(indexHtml).toContain('removeAttribute("data-asr-boot-fallback")');
    expect(indexHtml).toContain("function isBrowserOffline()");
    expect(indexHtml).toMatch(
      /function clearStaleWorkersAndCaches\(done\)\s*\{\s*if \(isBrowserOffline\(\)\)/,
    );
  });

  it("distinguishes non-chunk runtime crashes in ModalChunkErrorBoundary, portals to document.body, dismisses on Escape, and isolates InlineChunkErrorBoundary tabs", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const onDismiss = vi.fn();

    mount(
      <ModalChunkErrorBoundary theme="dark" onDismiss={onDismiss}>
        <BoomComponent message="Unexpected undefined property access" />
      </ModalChunkErrorBoundary>,
    );

    const dialog = document.body.querySelector('[role="alertdialog"]');
    expect(dialog).toBeTruthy();
    expect(dialog?.textContent).toContain("Panel Error");
    expect(dialog?.textContent).not.toContain("Connection Interrupted");

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);

    const onBack = vi.fn();
    mount(
      <InlineChunkErrorBoundary
        isDark={true}
        resetKey="challenge"
        backLabel="Send Form"
        onBack={onBack}
      >
        <BoomComponent message="Failed to fetch dynamically imported module" />
      </InlineChunkErrorBoundary>,
    );

    const inlineAlert = mountEl.querySelector('[role="alert"]');
    expect(inlineAlert).toBeTruthy();
    expect(inlineAlert?.textContent).toContain("Connection Interrupted");
    const backBtn = Array.from(inlineAlert?.querySelectorAll("button") || []).find(
      (b) => b.textContent?.includes("Send Form"),
    );
    expect(backBtn).toBeTruthy();
    act(() => {
      backBtn!.click();
    });
    expect(onBack).toHaveBeenCalledTimes(1);
    errSpy.mockRestore();
  });

  it("pre-seeds canonical spaced names before processLiveFeedData and refreshes SetterProfile.searchKey with igHandle", () => {
    const mensCsv = [
      "Setter,Country,Flag,Location,Home Gym,IG,Sets,Leads,Assists",
      'RyanFord,USA,🇺🇸,"Denver, CO",APEX Movement Denver,@ryanfordpk,1,1,0',
    ].join("\n");
    const setsCsv = [
      "Challenge,Rating,Length,Elev,City,Country,Coordinates,Lead Setter,Assistant Setter,All-Time?,2026?,Open?",
      'DENVER WALL,75,12,2,Denver,USA,"39.7392, -104.9903",Ryan Ford,,TRUE,TRUE,TRUE',
    ].join("\n");
    const liveCsv = [
      "Athlete,Gender,Challenge,Result,Date,Video",
      "RyanFord,M,DENVER WALL,75,2026-03-01,https://youtu.be/dQw4w9WgXcQ",
    ].join("\n");

    const state = computeAllState({
      rM: mensCsv,
      rF: "",
      rLive: liveCsv,
      rSet: setsCsv,
      hasTotalError: false,
      hasPartialError: false,
      seasonYear: 2026,
    });

    const setter = state.settersWithImpact.find((s) => s.pKey === "ryanford");
    expect(setter?.name).toBe("Ryan Ford");
    expect(setter?.searchKey).toContain("ryan ford");
    expect(setter?.searchKey).toContain("ryanfordpk");
    expect(state.atMet.ryanford?.name).toBe("Ryan Ford");
  });

  it("preserves eventType=2026 across Global Search radar/overflow jumps and matches Setters by igHandle searchKey", () => {
    const prevMaster = useDataStore.getState().masterSkillList;
    const prevPlayersM26 = useDataStore.getState().playerList_M_2026;
    const prevPlayersMAT = useDataStore.getState().playerList_M_AT;
    const prevSetters = useDataStore.getState().settersList;

    const tenChallenges: SkillData[] = Array.from({ length: 10 }, (_, idx) => ({
      name: `BOULDER LINE ${idx + 1}`,
      points: 50,
      city: "BOULDER",
      country: "USA",
      flag: "🇺🇸",
      totalAllTimeRuns: 3,
      is2026Skill: true,
      isAllTimeSkill: true,
      searchKey: `boulder line ${idx + 1} boulder usa`,
    }));

    const samplePlayer: PlayerProfile = {
      pKey: "joeyjepsen",
      name: "Joey Jepsen",
      gender: "M",
      rating: 68.5,
      challenges: 5,
      sends: 5,
      searchKey: "joey jepsen denver usa",
    };

    const sampleSetter: SetterProfile = {
      name: "Ryan Ford",
      pKey: "ryanford",
      igHandle: "ryanfordpk",
      location: "Denver, CO",
      homeGym: "APEX Denver",
      sets: 12,
      leads: 10,
      assists: 2,
      impact: 85,
      searchKey: "ryan ford ryanfordpk usa denver co apex denver",
    };

    let currentUrl = "/";
    function LocationProbe() {
      const loc = useLocation();
      currentUrl = `${loc.pathname}${loc.search}`;
      return null;
    }

    try {
      act(() => {
        useDataStore.setState({
          masterSkillList: tenChallenges,
          playerList_M_2026: [samplePlayer],
          playerList_M_AT: [samplePlayer],
          settersList: [sampleSetter],
        });
        useAppStore.getState().setPinnedPlayerKey("joeyjepsen", "M");
        useAppStore.getState().setIsSearchOpen(true);
      });

      mount(
        <MemoryRouter initialEntries={["/rankings?eventType=2026"]}>
          <LocationProbe />
          <ASRGlobalSearch theme="dark" />
        </MemoryRouter>,
      );

      const radarOption = Array.from(
        document.body.querySelectorAll('[role="option"]'),
      ).find((el) => el.textContent?.includes("Scout unsent challenges on map"));
      expect(radarOption).toBeTruthy();

      act(() => {
        (radarOption as HTMLElement).click();
      });
      expect(currentUrl).toBe("/challenges?unsent=1&eventType=2026");

      // Reopen search on 2026 route and verify @igHandle matches Setter via s.searchKey and overflow preserves eventType=2026
      act(() => {
        useAppStore.getState().setIsSearchOpen(true);
      });
      const input = document.body.querySelector(
        'input[type="search"], input[placeholder*="search"]',
      ) as HTMLInputElement | null;
      expect(input).toBeTruthy();

      const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      )?.set;

      act(() => {
        nativeInputValueSetter?.call(input, "ryanfordpk");
        input!.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const setterMatch = Array.from(
        document.body.querySelectorAll('[role="option"]'),
      ).find((el) => el.textContent?.includes("Ryan Ford"));
      expect(setterMatch).toBeTruthy();

      act(() => {
        nativeInputValueSetter?.call(input, "boulder");
        input!.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const overflowBtn = Array.from(
        document.body.querySelectorAll('[role="option"]'),
      ).find((el) =>
        el.textContent?.includes("View all 10 matching challenges on map"),
      );
      expect(overflowBtn).toBeTruthy();
      act(() => {
        (overflowBtn as HTMLElement).click();
      });
      expect(currentUrl).toBe("/challenges?q=boulder&eventType=2026");
    } finally {
      act(() => {
        useDataStore.setState({
          masterSkillList: prevMaster,
          playerList_M_2026: prevPlayersM26,
          playerList_M_AT: prevPlayersMAT,
          settersList: prevSetters,
        });
      });
    }
  });

  it("returns bespoke directory SSR titles for bare /players, /gyms, /teams, and /regions routes and wires Copy Failed in ASRCompareDrawer", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(new Response("", { status: 503 })),
    );
    const [playersMeta, gymsMeta, teamsMeta, regionsMeta] = await Promise.all([
      getPageMeta("/players", new URLSearchParams(), false, {
        nonBlocking: true,
      }),
      getPageMeta("/gyms", new URLSearchParams(), false, { nonBlocking: true }),
      getPageMeta("/teams", new URLSearchParams(), false, { nonBlocking: true }),
      getPageMeta("/regions", new URLSearchParams(), false, {
        nonBlocking: true,
      }),
    ]);

    expect(playersMeta.title).toBe("PLAYERS — APEX SKILL RUN");
    expect(gymsMeta.title).toBe("PARKOUR GYMS — APEX SKILL RUN");
    expect(teamsMeta.title).toBe("PARKOUR TEAMS — APEX SKILL RUN");
    expect(regionsMeta.title).toBe("GLOBAL REGIONS — APEX SKILL RUN");

    const compareSrc = fs.readFileSync(
      path.join(
        process.cwd(),
        "src",
        "components",
        "inspector",
        "ASRCompareDrawer.tsx",
      ),
      "utf8",
    );
    expect(compareSrc).toContain('"Copy Failed"');
  });
});

describe("SKILL-121 — Hero CHALLENGES / CITIES / COUNTRIES Count-Up & Slash Divider Unification", () => {
  let mountEl: HTMLDivElement;
  let reactRoot: Root | null = null;

  beforeEach(() => {
    document.body.innerHTML = "";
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
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  function mount(element: React.ReactElement) {
    if (!reactRoot) {
      reactRoot = createRoot(mountEl);
    }
    act(() => {
      reactRoot!.render(element);
    });
  }

  it("orders HomeHero subline as CHALLENGES / CITIES / COUNTRIES, animates 0 -> live totals once per session, and keeps aria-label static", () => {
    const prevKpi = useDataStore.getState().kpiStats;
    resetHeroKpiCountUpForTest();

    const rafQueue: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    const flushRafAt = (timestampMs: number) => {
      const pending = rafQueue.splice(0, rafQueue.length);
      act(() => {
        for (const cb of pending) {
          cb(timestampMs);
        }
      });
    };

    try {
      act(() => {
        useDataStore.setState({
          kpiStats: {
            ...prevKpi,
            challenges: 183,
            cities: 47,
            countries: 11,
          },
        });
      });

      mount(
        <MemoryRouter>
          <HomeHero theme="dark" onGetStarted={() => {}} />
        </MemoryRouter>,
      );

      const statLine = mountEl.querySelector(
        'p[aria-label="183 CHALLENGES / 47 CITIES / 11 COUNTRIES"]',
      );
      expect(statLine).toBeTruthy();

      // Frame 0 starts at 0 CHALLENGES / 0 CITIES / 0 COUNTRIES
      flushRafAt(1000);
      expect(statLine?.textContent?.replace(/\s+/g, " ").trim()).toBe(
        "0 CHALLENGES / 0 CITIES / 0 COUNTRIES",
      );

      // Mid-animation (~260ms of 520ms -> progress = 0.5 -> quartic eased = 0.9375)
      flushRafAt(1260);
      const midText = statLine?.textContent?.replace(/\s+/g, " ").trim() ?? "";
      expect(midText).toMatch(
        /^\d+ CHALLENGES \/ \d+ CITIES \/ \d+ COUNTRIES$/,
      );
      expect(midText).not.toBe("0 CHALLENGES / 0 CITIES / 0 COUNTRIES");
      expect(midText).not.toBe("183 CHALLENGES / 47 CITIES / 11 COUNTRIES");

      // Completion at >= 520ms settles cleanly on exact live counts
      flushRafAt(1530);
      expect(statLine?.textContent?.replace(/\s+/g, " ").trim()).toBe(
        "183 CHALLENGES / 47 CITIES / 11 COUNTRIES",
      );

      // Unmount and remount within the same session: renders final counts immediately without flashing 0
      act(() => {
        reactRoot!.unmount();
        reactRoot = null;
      });
      mount(
        <MemoryRouter>
          <HomeHero theme="light" onGetStarted={() => {}} />
        </MemoryRouter>,
      );
      const remountedLine = mountEl.querySelector(
        'p[aria-label="183 CHALLENGES / 47 CITIES / 11 COUNTRIES"]',
      );
      expect(remountedLine?.textContent?.replace(/\s+/g, " ").trim()).toBe(
        "183 CHALLENGES / 47 CITIES / 11 COUNTRIES",
      );
    } finally {
      act(() => {
        useDataStore.setState({ kpiStats: prevKpi });
      });
    }
  });

  it("orders collapsed ASRLocationsCard summary as CITIES / COUNTRIES and eliminates stray middle-dot UI dividers across src/", () => {
    mount(
      <ASRLocationsCard
        items={[
          { challenge: "SPOT A", city: "Boulder", country: "USA", flag: "🇺🇸" },
          { challenge: "SPOT B", city: "Denver", country: "USA", flag: "🇺🇸" },
          { challenge: "SPOT C", city: "Paris", country: "France", flag: "🇫🇷" },
        ]}
        mode="sends"
        theme="dark"
        selectedCountry={null}
        selectedCity={null}
        onSelectFilter={() => {}}
        defaultExpanded={false}
      />,
    );

    expect(mountEl.textContent?.replace(/\s+/g, " ")).toContain(
      "3 CITIES / 2 COUNTRIES",
    );

    const walkFiles = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === "__tests__") continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          out.push(...walkFiles(full));
        } else if (/\.(ts|tsx)$/.test(entry.name)) {
          out.push(full);
        }
      }
      return out;
    };

    const offenders: string[] = [];
    for (const filePath of walkFiles(path.join(process.cwd(), "src"))) {
      const rel = path.relative(process.cwd(), filePath).replace(/\\/g, "/");
      const content = fs.readFileSync(filePath, "utf8");
      if (content.includes("·")) {
        // Only the trailing-punctuation truncation regex in src/lib/asr-og.ts may retain `·`
        if (rel === "src/lib/asr-og.ts") {
          const withoutRegex = content.replace("/[\\s·/|—–-]+$/g", "");
          if (withoutRegex.includes("·")) offenders.push(rel);
        } else {
          offenders.push(rel);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("renders compact OF mission targets, animates ALL STATS CountUp from 0 without Frame-0 snap-back or tab-switch replay, and closes CLIP/SENT/Share//regions stragglers", async () => {
    const prevKpi = useDataStore.getState().kpiStats;
    const prevLoading = useDataStore.getState().isLoading;
    resetCountUpSessionKeysForTest();

    const rafQueue: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    const flushRafAt = (timestampMs: number) => {
      const pending = rafQueue.splice(0, rafQueue.length);
      act(() => {
        for (const cb of pending) {
          cb(timestampMs);
        }
      });
    };

    try {
      act(() => {
        useDataStore.setState({
          isLoading: false,
          kpiStats: {
            ...prevKpi,
            countries: 11,
            players: 214,
            challenges: 183,
            cities: 47,
            sends: 1240,
          },
        });
      });

      mount(
        <MemoryRouter>
          <HomeKpiGrid theme="dark" />
        </MemoryRouter>,
      );

      // 1. MISSION tab uses compact OF denominators (11 OF 100, 214 OF 1K, 183 OF 1K, 1,240 OF 10K)
      const missionText = mountEl.textContent?.replace(/\s+/g, " ") ?? "";
      expect(missionText).toContain("11 OF 100");
      expect(missionText).toContain("214 OF 1K");
      expect(missionText).toContain("183 OF 1K");
      expect(missionText).toContain("1,240 OF 10K");
      expect(missionText).not.toContain("/1,000");
      expect(missionText).not.toContain("/10,000");

      // 2. Switch to ALL STATS: Frame 0 starts at 0 (no 183 -> 0 snap-back) while aria-label exposes final value
      const allStatsTab = Array.from(mountEl.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "ALL STATS",
      );
      expect(allStatsTab).toBeTruthy();
      act(() => {
        allStatsTab!.click();
      });

      const challengesAria = mountEl.querySelector('span[aria-label="183"]');
      expect(challengesAria).toBeTruthy();
      expect(challengesAria?.textContent).toBe("0");

      flushRafAt(2000);
      expect(challengesAria?.textContent).toBe("0");
      flushRafAt(2530);
      expect(challengesAria?.textContent).toBe("183");

      // Toggle back to MISSION and back to ALL STATS: settles immediately at 183 without replaying 0
      const missionTab = Array.from(mountEl.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "MISSION",
      );
      act(() => {
        missionTab!.click();
      });
      const allStatsTabAgain = Array.from(
        mountEl.querySelectorAll("button"),
      ).find((b) => b.textContent?.trim() === "ALL STATS");
      act(() => {
        allStatsTabAgain!.click();
      });
      expect(
        mountEl.querySelector('span[aria-label="183"]')?.textContent,
      ).toBe("183");

      // 3. Verify CLIP X OF Y, X OF 10 SENT, em-dash Web Share title, and /regions OG subline
      const [videoModalSrc, pinnedCardSrc, baseModalSrc] = [
        fs.readFileSync(
          path.join(process.cwd(), "src/components/common/ASRVideoModal.tsx"),
          "utf8",
        ),
        fs.readFileSync(
          path.join(
            process.cwd(),
            "src/components/views/home/HomePinnedCard.tsx",
          ),
          "utf8",
        ),
        fs.readFileSync(
          path.join(process.cwd(), "src/components/common/ASRBaseModal.tsx"),
          "utf8",
        ),
      ];
      expect(videoModalSrc).toContain(
        "CLIP {playingVideoQueueIndex + 1} OF {playingVideoQueue.length}",
      );
      expect(pinnedCardSrc).toContain("{uniqueCount} OF 10 SENT");
      expect(pinnedCardSrc).not.toContain("{uniqueCount}/10 SENT");
      expect(baseModalSrc).toContain("${title} — Apex Skill Run");
      expect(baseModalSrc).not.toContain("| Apex Skill Run");

      vi.spyOn(globalThis, "fetch").mockImplementation(() =>
        Promise.resolve(new Response("", { status: 503 })),
      );
      const regionsMeta = await getPageMeta(
        "/regions",
        new URLSearchParams(),
        false,
        { nonBlocking: true },
      );
      await Promise.resolve();
      expect(regionsMeta.ogSubline).toBe(
        "VERIFIED CHALLENGES ACROSS CITIES & COUNTRIES",
      );
    } finally {
      act(() => {
        useDataStore.setState({ kpiStats: prevKpi, isLoading: prevLoading });
      });
    }
  });
});

