// @vitest-environment happy-dom
import fs from "node:fs";
import path from "node:path";
import React, { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ASRGlobalSearch } from "../../components/common/ASRGlobalSearch";
import { ModalChunkErrorBoundary } from "../../components/common/ModalChunkBoundary";
import { PersonAutocompleteInput } from "../../components/common/submit/PersonAutocompleteInput";
import { SubmitChallengeForm } from "../../components/common/submit/SubmitChallengeForm";
import {
  useModalBehavior,
  useTopOpenModalChrome,
  type ModalTopChrome,
} from "../../hooks/useModalBehavior";
import { useAppStore } from "../../store/useAppStore";
import { buildPlayerSocialCard, buildSetterSocialCard } from "../asr-seo";
import {
  getSetterLevel,
  normalizeCalendarDateString,
  normalizeDivisionParam,
  parseCanonicalDayMs,
} from "../asr-utils";
import { isPrivateOrLoopbackHost } from "../server-utils";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function BoomChunk(): React.ReactElement {
  throw new Error("Failed to fetch dynamically imported module: SpotPinPicker");
}

describe("SKILL-123 — 4-App Security, 2027 Rollover, iOS 26 Chrome & Lazy SpotPinPicker Sync", () => {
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
    useAppStore.getState().setIsSearchOpen(false);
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

  it("blocks single-label integer, shorthand, octal, and hex IPv4 loopback/private literals in isPrivateOrLoopbackHost", () => {
    // Single-label decimal / hex IPv4 (127.0.0.1 = 2130706433 = 0x7f000001)
    expect(isPrivateOrLoopbackHost("2130706433")).toBe(true);
    expect(isPrivateOrLoopbackHost("0x7f000001")).toBe(true);
    expect(isPrivateOrLoopbackHost("0")).toBe(true);

    // Shorthand, octal, and hex dotted IPv4 loopback/private forms
    expect(isPrivateOrLoopbackHost("127.1")).toBe(true);
    expect(isPrivateOrLoopbackHost("10.1")).toBe(true);
    expect(isPrivateOrLoopbackHost("0177.0.0.1")).toBe(true);
    expect(isPrivateOrLoopbackHost("0x7f.0.0.1")).toBe(true);
    expect(isPrivateOrLoopbackHost("192.168.1")).toBe(true);
    expect(isPrivateOrLoopbackHost("999.999.999.999")).toBe(true);

    // Legitimate public hostnames & IPs remain allowed
    expect(isPrivateOrLoopbackHost("apexskillrun.com")).toBe(false);
    expect(isPrivateOrLoopbackHost("docs.google.com")).toBe(false);
    expect(isPrivateOrLoopbackHost("8.8.8.8")).toBe(false);
    expect(isPrivateOrLoopbackHost("1.1.1.1")).toBe(false);
  });

  it("treats 1970-01-01 zero-epoch sentinel dates as undated across timezones", () => {
    expect(normalizeCalendarDateString("1970-01-01")).toBe("");
    expect(normalizeCalendarDateString("1/1/1970")).toBe("");
    expect(normalizeCalendarDateString("1970-01-01T00:00:00Z")).toBe("");
    expect(parseCanonicalDayMs("1970-01-01")).toBe(Number.POSITIVE_INFINITY);
    expect(parseCanonicalDayMs("1/1/1970")).toBe(Number.POSITIVE_INFINITY);

    expect(normalizeCalendarDateString("2027-01-02")).toBe("2027-01-02");
    expect(Number.isFinite(parseCanonicalDayMs("2027-01-02"))).toBe(true);
  });

  it("aligns Setter OG certification levels with canonical AGENTS.md getSetterLevel thresholds (10/50, 50/300, 300/3000)", () => {
    // 5 sets + 25 impact used to falsely get LVL 1 under old 3/10 SEO math; must be uncertified (0)
    const belowLvl1 = buildSetterSocialCard({
      setter: {
        name: "Early Setter",
        sets: 5,
        leads: 5,
        assists: 0,
        impact: 25,
      },
    });
    expect(getSetterLevel(25, 5)).toBeNull();
    expect(belowLvl1.ogEyebrow).toBe("CHALLENGE SETTER");
    expect(belowLvl1.ogSubline).toContain("COURSE CREATOR");

    const lvl1 = buildSetterSocialCard({
      setter: {
        name: "Certified Setter",
        sets: 10,
        leads: 10,
        assists: 0,
        impact: 50,
      },
    });
    expect(getSetterLevel(50, 10)).toBe("1");
    expect(lvl1.ogEyebrow).toBe("SETTER / LVL 1");
    expect(lvl1.ogSubline).toContain("CERTIFIED LEVEL 1 SETTER");

    const lvl2 = buildSetterSocialCard({
      setter: {
        name: "Master Setter",
        sets: 50,
        leads: 40,
        assists: 10,
        impact: 300,
      },
    });
    expect(getSetterLevel(300, 50)).toBe("2");
    expect(lvl2.ogEyebrow).toBe("SETTER / LVL 2");
  });

  it("zeros seasonal OG stats for All-Time veteran players with 0 sends in the active 2027 season", () => {
    expect(normalizeDivisionParam("2027", 2027)).toBe("2026");
    expect(normalizeDivisionParam("2026", 2027)).toBe("2026");
    expect(normalizeDivisionParam("season", 2027)).toBe("2026");
    expect(normalizeDivisionParam("all-time", 2027)).toBe("all-time");

    const directCard = buildPlayerSocialCard({
      player: {
        name: "Veteran Mover",
        pKey: "veteranmover",
        gender: "M",
        rating: 74.5,
        challenges: 14,
        sends: 19,
        firstSends: 3,
      },
      eventType: "2026",
      seasonYear: 2027,
      isAllTimeFallback: true,
    });
    expect(directCard.ogEyebrow).toBe("PLAYER / MEN / 2027");
    expect(directCard.ogStats).toEqual([
      { value: "0.00", label: "RATING" },
      { value: "UR", label: "RANK" },
      { value: "0", label: "CHALLENGES" },
      { value: "0", label: "SENDS" },
    ]);
    expect(directCard.description).toBe(
      "2027 Rating: 0.00 / 2027 Rank: UR / Challenges: 0 / Sends: 0",
    );

    const metaInjectorSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/meta-injector.ts"),
      "utf8",
    );
    expect(metaInjectorSrc).toContain(
      "normalizeDivisionParam(rawEventType, activeSeasonYear)",
    );
    expect(metaInjectorSrc).toContain(
      "isAllTimeFallback: !isAllTime && !divisionMatch && !lbEntry",
    );
  });

  it("tracks LIFO ModalTopChrome across stacked inspector, video, and ModalChunkErrorBoundary overlays", () => {
    const observedChromes: Array<ModalTopChrome | null> = [];

    function Harness({
      inspectorOpen,
      videoOpen,
      chunkErrorOpen,
    }: {
      inspectorOpen: boolean;
      videoOpen: boolean;
      chunkErrorOpen: boolean;
    }) {
      const inspectorRef = useRef<HTMLDivElement>(null);
      const videoRef = useRef<HTMLDivElement>(null);
      useModalBehavior(inspectorOpen, () => {}, inspectorRef, {
        kind: "shell",
        topChrome: "inspector",
      });
      useModalBehavior(videoOpen, () => {}, videoRef, {
        kind: "video",
        topChrome: "dark",
      });
      const topChrome = useTopOpenModalChrome();
      observedChromes.push(topChrome);

      return (
        <div>
          {inspectorOpen && <div ref={inspectorRef} tabIndex={-1} />}
          {videoOpen && <div ref={videoRef} tabIndex={-1} />}
          <ModalChunkErrorBoundary
            isOpen={chunkErrorOpen}
            theme="light"
            onDismiss={() => {}}
          >
            <BoomChunk />
          </ModalChunkErrorBoundary>
        </div>
      );
    }

    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    mount(
      <Harness inspectorOpen={false} videoOpen={false} chunkErrorOpen={false} />,
    );
    expect(observedChromes.at(-1)).toBeNull();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();

    mount(
      <Harness inspectorOpen={true} videoOpen={false} chunkErrorOpen={false} />,
    );
    expect(observedChromes.at(-1)).toBe("inspector");

    mount(
      <Harness inspectorOpen={true} videoOpen={true} chunkErrorOpen={false} />,
    );
    expect(observedChromes.at(-1)).toBe("dark");

    mount(
      <Harness inspectorOpen={true} videoOpen={false} chunkErrorOpen={true} />,
    );
    expect(observedChromes.at(-1)).toBe("scrim");
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();

    mount(
      <Harness inspectorOpen={false} videoOpen={false} chunkErrorOpen={false} />,
    );
    expect(observedChromes.at(-1)).toBeNull();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();

    errSpy.mockRestore();
  });

  it("clears non-empty ASRGlobalSearch query on first Escape (even with 0 matches) and closes on second Escape", () => {
    useAppStore.getState().setIsSearchOpen(true);

    mount(
      <MemoryRouter>
        <ASRGlobalSearch theme="dark" />
      </MemoryRouter>,
    );

    const input = document.body.querySelector<HTMLInputElement>(
      'input[role="combobox"]',
    );
    expect(input).not.toBeNull();

    const nativeValueSetter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    )?.set;

    act(() => {
      nativeValueSetter?.call(input, "zzzz-no-match-query");
      input!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(input!.value).toBe("zzzz-no-match-query");
    expect(useAppStore.getState().isSearchOpen).toBe(true);

    // Stage 1 Escape: clears query while keeping modal open
    act(() => {
      input!.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(input!.value).toBe("");
    expect(useAppStore.getState().isSearchOpen).toBe(true);

    // Stage 2 Escape: closes modal now that query is empty
    act(() => {
      input!.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(useAppStore.getState().isSearchOpen).toBe(false);
  });

  it("keeps single-person PersonAutocompleteInput cleared on blur after clicking the inline X clear button during edit", () => {
    vi.useFakeTimers();
    try {
      const onChange = vi.fn();

      function ControlledPersonField() {
        const [val, setVal] = React.useState("Ryan Ford");
        return (
          <PersonAutocompleteInput
            id="test-person"
            value={val}
            onChange={(next) => {
              setVal(next);
              onChange(next);
            }}
            people={[
              {
                key: "ryanford",
                name: "Ryan Ford",
                searchKey: "ryan ford",
                subtitle: "SETTER",
                weight: 10,
                gender: "M",
              },
            ]}
            placeholder="First & last name"
            ariaLabel="Player"
            isDark={true}
            inputCls="min-h-[42px]"
          />
        );
      }

      mount(<ControlledPersonField />);

      // Click the committed chip to enter single-person edit mode
      const editBtn = document.body.querySelector<HTMLButtonElement>(
        'button[aria-label^="Edit Player:"]',
      );
      expect(editBtn).not.toBeNull();
      act(() => {
        editBtn!.click();
      });

      // Click the inline draft Clear (X) button
      const clearBtn = document.body.querySelector<HTMLButtonElement>(
        'button[aria-label="Clear Player"]',
      );
      expect(clearBtn).not.toBeNull();
      act(() => {
        clearBtn!.click();
      });
      expect(onChange).toHaveBeenLastCalledWith("");

      // Blur the input and advance past the 160ms blur commit timer
      const input = document.body.querySelector<HTMLInputElement>(
        "input#test-person",
      );
      expect(input).not.toBeNull();
      act(() => {
        input!.dispatchEvent(new FocusEvent("blur", { bubbles: true }));
        vi.advanceTimersByTime(220);
      });

      // Must stay cleared — must NOT restore "Ryan Ford"
      expect(input!.value).toBe("");
      expect(
        document.body.querySelector('[data-person-selected="true"]'),
      ).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("lazy-splits SpotPinPicker out of SubmitChallengeForm via lazyWithRetry", () => {
    const formSrc = fs.readFileSync(
      path.resolve(
        process.cwd(),
        "src/components/common/submit/SubmitChallengeForm.tsx",
      ),
      "utf8",
    );
    expect(formSrc).not.toMatch(/import\s*\{\s*SpotPinPicker\s*\}\s*from/);
    expect(formSrc).toContain("lazyWithRetry");
    expect(formSrc).toContain('import("./SpotPinPicker")');
    expect(SubmitChallengeForm).toBeTypeOf("function");
  });
});
