import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";
import path from "path";
import http from "http";
import express from "express";
import { idbKv } from "../idb-kv";
import { registerOgRoutes } from "../../../server/routes/og-routes";
import { registerSubmitRoutes } from "../../../server/routes/submit-routes";
import { registerDataRoutes } from "../../../server/routes/data-routes";
import { signChunkRelayToken } from "../../../server/upstream-relay";

describe("Native IndexedDB KV wrapper (idb-kv)", () => {
  it("stores, reads, and removes values cleanly via automatic fallback when IndexedDB is unavailable", async () => {
    const key = "asr_smoke_test_key";
    await idbKv.removeItem(key);
    expect(await idbKv.getItem(key)).toBeNull();

    const payload = { version: 2, count: 42, tags: ["entry", "apex"] };
    await idbKv.setItem(key, payload);
    expect(await idbKv.getItem<typeof payload>(key)).toEqual(payload);

    await idbKv.removeItem(key);
    expect(await idbKv.getItem(key)).toBeNull();
  });
});

describe("Accessibility, focus containment, offline recovery & map reset contracts", () => {
  const readSrc = (rel: string) =>
    fs.readFileSync(path.resolve(process.cwd(), rel), "utf-8");

  it("isolates #root with aria-hidden and inert while a modal is open and enforces focusin containment", () => {
    const src = readSrc("src/hooks/useModalBehavior.ts");
    expect(src).toContain('document.getElementById("root")');
    expect(src).toContain('rootEl.setAttribute("aria-hidden", "true")');
    expect(src).toContain("rootEl.inert = true");
    expect(src).toContain('document.addEventListener("focusin", handleFocusIn)');
    expect(src).toContain('document.removeEventListener("focusin", handleFocusIn)');
  });

  it("keeps SubmitCloseGuards accessible with role=alertdialog and aria-modal=true", () => {
    const src = readSrc("src/components/common/submit/SubmitCloseGuards.tsx");
    expect(src).toContain('role="alertdialog"');
    expect(src).toContain('aria-modal="true"');
  });

  it("supports keyboard activation on HomeRecentFeeds location targets and ArrowUp/ArrowDown on ASRBottomSheet handle", () => {
    const feedSrc = readSrc("src/components/views/home/HomeRecentFeeds.tsx");
    expect(feedSrc).toContain('role="button"');
    expect(feedSrc).toContain("tabIndex={0}");
    expect(feedSrc).toContain('e.key === "Enter" || e.key === " "');

    const sheetSrc = readSrc("src/components/common/ASRBottomSheet.tsx");
    expect(sheetSrc).toContain('e.key === "ArrowUp"');
    expect(sheetSrc).toContain('e.key === "ArrowDown"');
    expect(sheetSrc).toContain('onKeyDown={handleHandleKeyDown}');
    expect(sheetSrc).toContain('aria-label="Resize challenge list sheet"');
  });

  it("preserves flaky-network retry recovery in ASRSubmitModal and unified multi-filter reset in MapSkillsView", () => {
    const submitSrc = readSrc("src/components/common/ASRSubmitModal.tsx");
    expect(submitSrc).toContain("useOnlineStatus");
    expect(submitSrc).toContain("networkDroppedMode");
    expect(submitSrc).toContain("RETRY NOW");
    expect(submitSrc).toMatch(/\blazy\s*\(/);

    const mapSrc = readSrc("src/components/views/MapSkillsView.tsx");
    expect(mapSrc).toContain("activeFilterCount");
    expect(mapSrc).toContain("RESET ALL");
  });

  it("removes localforage from package.json and excludes lazy modal/route chunks from PWA Workbox precache", () => {
    const pkg = readSrc("package.json");
    expect(pkg).not.toContain('"localforage"');

    const viteCfg = readSrc("vite.config.ts");
    expect(viteCfg).toContain("ASRSubmitModal");
    expect(viteCfg).toContain("asr-lazy-chunks-cache");
    expect(viteCfg).toContain("StaleWhileRevalidate");
  });

  it("keeps ASRVideoThumb expanded touch hitbox unclipped and PersonAutocompleteInput label id off the remove button", () => {
    const thumbSrc = readSrc("src/components/common/ASRVideoThumb.tsx");
    expect(thumbSrc).toContain("after:-inset-y-1");
    expect(thumbSrc).toContain("visualFrameCls");
    // Outer sharedBoxCls must not clip ::after with overflow-hidden
    const sharedBoxBlock = thumbSrc.slice(
      thumbSrc.indexOf("const sharedBoxCls"),
      thumbSrc.indexOf("const visualFrameCls"),
    );
    expect(sharedBoxBlock).not.toContain("overflow-hidden");

    const personSrc = readSrc(
      "src/components/common/submit/PersonAutocompleteInput.tsx",
    );
    const removeBtnSlice = personSrc.slice(
      personSrc.indexOf("onClick={() => removeCommittedAt(idx)}") - 160,
      personSrc.indexOf("onClick={() => removeCommittedAt(idx)}"),
    );
    expect(removeBtnSlice).not.toContain("id={isAtLimit");
  });

  it("isolates Google Drive ASRVideoModal iframes with credentialless={true} and dark color-scheme while keeping YouTube embeds standard", async () => {
    const React = (await import("react")).default;
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { useAppStore } = await import("../../store/useAppStore");
    const { ASRVideoModal } = await import("../../components/common/ASRVideoModal");

    const prevDoc = globalThis.document;
    const initialSnap = useAppStore.getInitialState();
    const prevInitialUrl = initialSnap.playingVideoUrl;
    const prevInitialTitle = initialSnap.playingVideoTitle;
    vi.stubGlobal("document", undefined);
    try {
      initialSnap.playingVideoUrl =
        "https://drive.google.com/file/d/108078NPbWut4W59ST4Un-IIvW_bLXYpx/view";
      initialSnap.playingVideoTitle = "MINNEAPOLIS 1 · 1ST SEND";
      const driveMarkup = renderToStaticMarkup(React.createElement(ASRVideoModal));
      expect(driveMarkup).toContain(
        'src="https://drive.google.com/file/d/108078NPbWut4W59ST4Un-IIvW_bLXYpx/preview"',
      );
      expect(driveMarkup).toContain('credentialless=""');
      expect(driveMarkup).toContain("[color-scheme:dark]");
      expect(driveMarkup).not.toContain("web-share");

      initialSnap.playingVideoUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
      initialSnap.playingVideoTitle = "YOUTUBE TEST";
      const ytMarkup = renderToStaticMarkup(React.createElement(ASRVideoModal));
      expect(ytMarkup).toContain("youtube-nocookie.com/embed/dQw4w9WgXcQ");
      expect(ytMarkup).not.toContain("credentialless");
    } finally {
      initialSnap.playingVideoUrl = prevInitialUrl;
      initialSnap.playingVideoTitle = prevInitialTitle;
      vi.stubGlobal("document", prevDoc);
    }
  });

  it("extracts GPS coords from >400B multi-key MP4/MOV ilst indexed atoms & Android ISO-6709 boxes and distinguishes Android cloud-picker NotReadableError", async () => {
    const {
      parseMp4MoovMetadata,
      sniffVideoContainerDetailed,
    } = await import("../video-metadata");

    const makeBox = (typeBytes: number[], payload: Uint8Array): Uint8Array => {
      const total = 8 + payload.byteLength;
      const out = new Uint8Array(total);
      const dv = new DataView(out.buffer);
      dv.setUint32(0, total, false);
      out.set(typeBytes, 4);
      out.set(payload, 8);
      return out;
    };
    const fourCC = (s: string) => [
      s.charCodeAt(0),
      s.charCodeAt(1),
      s.charCodeAt(2),
      s.charCodeAt(3),
    ];
    const concatBytes = (...parts: Uint8Array[]) => {
      const len = parts.reduce((acc, p) => acc + p.byteLength, 0);
      const out = new Uint8Array(len);
      let off = 0;
      for (const p of parts) {
        out.set(p, off);
        off += p.byteLength;
      }
      return out;
    };

    // Build a `meta` box where `keys` declares location.ISO6709 early, followed by >700 bytes
    // of padding keys, and `ilst` stores the GPS value inside indexed atom 0x00000012 -> `data`
    const enc = new TextEncoder();
    const keysPayload = concatBytes(
      new Uint8Array(8),
      enc.encode("mdta com.apple.quicktime.location.ISO6709 "),
      new Uint8Array(720).fill(0x61), // >400B gap between keys marker and ilst data
    );
    const keysBox = makeBox(fourCC("keys"), keysPayload);

    const dataPayload = concatBytes(
      new Uint8Array([0, 0, 0, 1, 0, 0, 0, 0]),
      enc.encode("+48.8566+002.3522+035.000/"),
    );
    const dataBox = makeBox(fourCC("data"), dataPayload);
    const indexedIlstItem = makeBox([0x00, 0x00, 0x00, 0x12], dataBox);
    const ilstBox = makeBox(fourCC("ilst"), indexedIlstItem);
    const hdlrBox = makeBox(fourCC("hdlr"), concatBytes(new Uint8Array(4), enc.encode("mdta"), new Uint8Array(12)));
    const metaBox = makeBox(
      fourCC("meta"),
      concatBytes(new Uint8Array(4), hdlrBox, keysBox, ilstBox),
    );
    const moovBox = makeBox(fourCC("moov"), metaBox);

    const parsed = parseMp4MoovMetadata(moovBox.buffer);
    expect(parsed.coords).toEqual({ lat: 48.8566, lng: 2.3522 });

    // Android vendor metadata box without Apple "location.ISO6709" or "©xyz" markers
    const androidBox = makeBox(
      fourCC("moov"),
      makeBox(fourCC("udta"), makeBox(fourCC("gps0"), enc.encode("+44.9778-093.2650/"))),
    );
    expect(parseMp4MoovMetadata(androidBox.buffer).coords).toEqual({
      lat: 44.9778,
      lng: -93.265,
    });

    // Cloud-only Google Photos picker file whose slice().arrayBuffer() rejects with NotReadableError
    const unreadableCloudBlob = {
      size: 1024 * 1024,
      slice: () => ({
        arrayBuffer: () =>
          Promise.reject(new DOMException("The requested file could not be read", "NotReadableError")),
      }),
    } as unknown as Blob;
    expect(await sniffVideoContainerDetailed(unreadableCloudBlob)).toBe("unreadable");

    const invalidBlob = new Blob([new Uint8Array(64).fill(0x20)]);
    expect(await sniffVideoContainerDetailed(invalidBlob)).toBe("invalid");

    const validMp4Header = new Uint8Array(32);
    new DataView(validMp4Header.buffer).setUint32(0, 24, false);
    validMp4Header.set(fourCC("ftyp"), 4);
    expect(await sniffVideoContainerDetailed(new Blob([validMp4Header]))).toBe("valid");
  });

  it("detects embedded Android/social WebViews and retries files-only navigator.share when { title, files } is rejected", async () => {
    const {
      isEmbeddedInAppWebView,
      nativeShareStoryCardBlob,
    } = await import("../asr-story-card");

    expect(
      isEmbeddedInAppWebView(
        "Mozilla/5.0 (Linux; Android 16; Pixel 11 Pro Fold Build/BP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/142.0.0.0 Mobile Safari/537.36 Instagram 365.0.0.0.0 Android",
      ),
    ).toBe(true);
    expect(
      isEmbeddedInAppWebView(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22C150 [FBAN/FBIOS;FBAV/490.0.0]",
      ),
    ).toBe(true);
    expect(
      isEmbeddedInAppWebView(
        "Mozilla/5.0 (Linux; Android 16; Pixel 11 Pro Fold) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36",
      ),
    ).toBe(false);
    expect(
      isEmbeddedInAppWebView(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
      ),
    ).toBe(false);

    const shareCalls: Array<Record<string, unknown>> = [];
    const origNav = globalThis.navigator;
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (Linux; Android 16; SM-S938U) Chrome/142.0.0.0 Mobile",
      canShare: () => true,
      share: async (data: Record<string, unknown>) => {
        shareCalls.push(data);
        if ("title" in data) {
          throw new TypeError("Target rejected combined title + files share payload");
        }
      },
    });
    try {
      const pngBlob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });
      const outcome = await nativeShareStoryCardBlob(
        pngBlob,
        "asr-challenge-paris-3.png",
        "PARIS 3 — APEX SKILL RUN",
      );
      expect(outcome).toBe("shared");
      expect(shareCalls).toHaveLength(2);
      expect(shareCalls[0]).toHaveProperty("title");
      expect(shareCalls[1]).not.toHaveProperty("title");
      expect(Array.isArray(shareCalls[1].files)).toBe(true);
    } finally {
      vi.stubGlobal("navigator", origNav);
    }
  });

  it("resolves cold deep-link fallback parent URLs and enforces Android keyboard lift, 640px foldable sheet cutoff, Mapbox ResizeObserver, and Firefox/Windows scrollbar rules", async () => {
    const { resolveEntityFallbackCloseUrl } = await import(
      "../../hooks/useDerivedData"
    );
    expect(resolveEntityFallbackCloseUrl("/challenges/paris-3", "")).toBe(
      "/challenges",
    );
    expect(
      resolveEntityFallbackCloseUrl(
        "/players/ward-weistra",
        "?eventType=2026&tab=sets",
        "2026",
      ),
    ).toBe("/rankings?eventType=2026");
    expect(resolveEntityFallbackCloseUrl("/setters/ryan-ford", "")).toBe(
      "/rankings?mode=setters",
    );
    expect(resolveEntityFallbackCloseUrl("/gyms/apex-denver", "")).toBe(
      "/rankings?mode=teams&teamType=gyms",
    );
    expect(resolveEntityFallbackCloseUrl("/teams/storror", "")).toBe(
      "/rankings?mode=teams&teamType=teams",
    );
    expect(resolveEntityFallbackCloseUrl("/challenges", "")).toBeNull();
    expect(resolveEntityFallbackCloseUrl("/", "")).toBeNull();

    const viewportSrc = readSrc("src/hooks/useViewport.ts");
    expect(viewportSrc).toContain("--asr-vv-bottom");
    expect(viewportSrc).toContain("--asr-vv-top");
    expect(viewportSrc).toContain('data-kb-open');

    const shellSrc = readSrc("src/components/common/ASRModalShell.tsx");
    expect(shellSrc).toContain("pb-[var(--asr-vv-bottom,0px)]");
    expect(shellSrc).toContain("overlayRef");

    const modalBehaviorSrc = readSrc("src/hooks/useModalBehavior.ts");
    expect(modalBehaviorSrc).toContain("__asrInspectorModal");
    expect(modalBehaviorSrc).toContain("__asrColdChild");
    expect(modalBehaviorSrc).toContain("coldEntryBaseUrl");

    const swipeSrc = readSrc("src/hooks/useSwipeSheet.ts");
    expect(swipeSrc).toContain("maxWidthPx = 640");
    expect(swipeSrc).toContain("window.addEventListener('resize', onResize");

    const mapComponentSrc = readSrc("src/components/ASRMap.tsx");
    expect(mapComponentSrc).toContain("new ResizeObserver");

    const cssSrc = readSrc("src/index.css");
    expect(cssSrc).toContain("scrollbar-width: thin");
    expect(cssSrc).toContain("scrollbar-color:");
    expect(cssSrc).toContain(
      'html[data-modal-lock="true"] [data-asr-fixed-chrome="true"]',
    );
    expect(cssSrc).toContain("padding-right: var(--asr-scrollbar-comp, 0px)");
    // Zone 3 baseline must stay inside @layer base so @layer utilities (`touch-none`) override cleanly in Tailwind v4
    expect(cssSrc).toMatch(/@layer\s+base\s*\{[\s\S]*?touch-action:\s*manipulation;/);

    // WCAG 1.4.4 / Lighthouse 100 guard: never lock global <meta name="viewport"> with user-scalable=no or maximum-scale
    const indexHtmlSrc = readSrc("index.html");
    const viewportMetaMatch = indexHtmlSrc.match(/<meta\s+name=["']viewport["'][^>]*>/i);
    expect(viewportMetaMatch).toBeTruthy();
    expect(viewportMetaMatch![0]).not.toMatch(/user-scalable\s*=\s*no/i);
    expect(viewportMetaMatch![0]).not.toMatch(/maximum-scale/i);
  });
});

describe("Modular Express API route smoke suite", () => {
  let server: http.Server;
  let baseUrl = "";

  beforeAll(async () => {
    const app = express();
    registerOgRoutes(app);
    registerDataRoutes(app, {
      getOgCacheStats: () => ({ entries: 0, totalBytes: 0, maxBytes: 1024 }),
    });
    registerSubmitRoutes(app, { isProd: true });

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        if (addr && typeof addr === "object") {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it("GET /api/proxy-sheet rejects non-allowlisted GIDs with 400", async () => {
    const res = await fetch(`${baseUrl}/api/proxy-sheet?gid=999999999`);
    expect(res.status).toBe(400);
  });

  it("GET /api/og.png rejects disallowed query parameters and path traversal with 404 noindex", async () => {
    const badQuery = await fetch(`${baseUrl}/api/og.png?path=/&injected=1`);
    expect(badQuery.status).toBe(404);
    expect(badQuery.headers.get("x-robots-tag")).toContain("noindex");

    const traversal = await fetch(`${baseUrl}/api/og.png?path=/../etc/passwd`);
    expect(traversal.status).toBe(404);
    expect(traversal.headers.get("x-robots-tag")).toContain("noindex");

    const unknownRoute = await fetch(`${baseUrl}/api/og.png?path=/not-a-real-route`);
    expect(unknownRoute.status).toBe(404);
  });

  it("GET /api/submit/capabilities returns structured JSON capabilities", async () => {
    const res = await fetch(`${baseUrl}/api/submit/capabilities`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; maxMb: number };
    expect(body.ok).toBe(true);
    expect(typeof body.maxMb).toBe("number");
  });

  it("enforces strict CORS origin allowlist on /api/submit/*", async () => {
    const allowedRes = await fetch(`${baseUrl}/api/submit/send`, {
      method: "OPTIONS",
      headers: { Origin: "https://apexskillrun.com" },
    });
    expect(allowedRes.status).toBe(204);
    expect(allowedRes.headers.get("access-control-allow-origin")).toBe(
      "https://apexskillrun.com",
    );

    const blockedRes = await fetch(`${baseUrl}/api/submit/send`, {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example" },
    });
    expect(blockedRes.status).toBe(204);
    expect(blockedRes.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("POST /api/resolve-map-link blocks non-Google-Maps hosts (SSRF protection)", async () => {
    const res = await fetch(`${baseUrl}/api/resolve-map-link`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: "http://169.254.169.254/latest/meta-data/" }),
    });
    expect(res.status).toBe(400);
  });

  it("POST /api/submit/send and /api/submit/challenge reject invalid payloads with 400", async () => {
    const sendRes = await fetch(`${baseUrl}/api/submit/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ playerName: "", skillName: "", videoUrl: "javascript:alert(1)" }),
    });
    expect(sendRes.status).toBe(400);

    const chalRes = await fetch(`${baseUrl}/api/submit/challenge`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "", coordinates: "not-coords" }),
    });
    expect(chalRes.status).toBe(400);
  });

  it("PUT /api/submit/upload-chunk rejects invalid relay tokens and neutralizes upstream text/html Content-Type with no-store", async () => {
    const forged = await fetch(`${baseUrl}/api/submit/upload-chunk`, {
      method: "PUT",
      headers: {
        "X-Upload-Relay-Token": "forged.token",
        "Content-Range": "bytes */1024",
      },
    });
    expect(forged.status).toBe(403);

    const driveUploadUrl =
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=audit_test_session";
    const validToken = signChunkRelayToken(driveUploadUrl);

    const badRange = await fetch(`${baseUrl}/api/submit/upload-chunk`, {
      method: "PUT",
      headers: {
        "X-Upload-Relay-Token": validToken,
        "Content-Range": "invalid-range",
      },
    });
    expect(badRange.status).toBe(400);

    const realFetch = globalThis.fetch;
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) => {
        const urlStr = typeof input === "string" ? input : input.toString();
        if (urlStr === driveUploadUrl) {
          return new Response("<html><script>alert(1)</script></html>", {
            status: 502,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          });
        }
        return realFetch(input, init);
      });

    try {
      const legacyRes = await realFetch(`${baseUrl}/api/submit/upload-chunk`, {
        method: "PUT",
        headers: {
          "X-Upload-Relay-Token": validToken,
          "Content-Range": "bytes */1024",
        },
      });
      expect(legacyRes.status).toBe(502);
      expect(legacyRes.headers.get("content-type")).toBe(
        "text/plain; charset=utf-8",
      );
      expect(legacyRes.headers.get("cache-control")).toBe("no-store");

      const envRes = await realFetch(
        `${baseUrl}/api/submit/upload-chunk?envelope=1`,
        {
          method: "PUT",
          headers: {
            "X-Upload-Relay-Token": validToken,
            "Content-Range": "bytes */1024",
          },
        },
      );
      expect(envRes.status).toBe(200);
      expect(envRes.headers.get("cache-control")).toBe("no-store");
      const envJson = (await envRes.json()) as {
        ok: boolean;
        driveStatus: number;
      };
      expect(envJson.ok).toBe(false);
      expect(envJson.driveStatus).toBe(502);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("GET /api/snapshot?refresh=1 fails closed (403) when ADMIN_REFRESH_TOKEN is unset or mismatched", async () => {
    const prevToken = process.env.ADMIN_REFRESH_TOKEN;
    delete process.env.ADMIN_REFRESH_TOKEN;
    try {
      const noEnvRes = await fetch(`${baseUrl}/api/snapshot?refresh=1`);
      expect(noEnvRes.status).toBe(403);

      process.env.ADMIN_REFRESH_TOKEN = "super_secret_refresh_token";
      const wrongTokenRes = await fetch(`${baseUrl}/api/snapshot?refresh=1`, {
        headers: { Authorization: "Bearer wrong_token" },
      });
      expect(wrongTokenRes.status).toBe(403);
    } finally {
      if (prevToken === undefined) {
        delete process.env.ADMIN_REFRESH_TOKEN;
      } else {
        process.env.ADMIN_REFRESH_TOKEN = prevToken;
      }
    }
  });

  it("POST /api/submit/send and /api/submit/challenge reject missing or invalid division values instead of coercing to M", async () => {
    const badSend = await fetch(`${baseUrl}/api/submit/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        challenge: "UMC 1",
        player: "Olof Wood",
        division: "INVALID",
        date: "2026-12-20",
        videoUrl: "https://youtu.be/dQw4w9WgXcQ",
      }),
    });
    expect(badSend.status).toBe(400);
    const badSendBody = (await badSend.json()) as { error?: string };
    expect(badSendBody.error).toContain("Select M or F division");

    const badChallenge = await fetch(`${baseUrl}/api/submit/challenge`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        city: "Boulder",
        country: "USA",
        coordinates: "40.0076, -105.2659",
        description: "Start on west brick ledge, precision to rail, stick landing.",
        leadSetters: "Ryan Ford",
        firstSender: "Ryan Ford",
        division: "",
        date: "2026-12-20",
        videoUrl: "https://youtu.be/dQw4w9WgXcQ",
        proposedLvl: 45,
      }),
    });
    expect(badChallenge.status).toBe(400);
    const badChalBody = (await badChallenge.json()) as { error?: string };
    expect(badChalBody.error).toContain("Select M or F division");
  });

  it("PUT /api/submit/upload-chunk rejects unauthenticated 5MB bodies at pre-parser token verification (403 before 4MB raw parser)", async () => {
    const fiveMbPayload = new Uint8Array(5 * 1024 * 1024);
    const res = await fetch(`${baseUrl}/api/submit/upload-chunk`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-Upload-Relay-Token": "forged.token",
        "Content-Range": `bytes 0-${fiveMbPayload.byteLength - 1}/${fiveMbPayload.byteLength}`,
      },
      body: fiveMbPayload,
    });
    expect(res.status).toBe(403);
  });
});
