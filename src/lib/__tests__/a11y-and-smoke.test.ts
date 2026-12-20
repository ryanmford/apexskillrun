import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs";
import path from "path";
import http from "http";
import express from "express";
import { idbKv } from "../idb-kv";
import { registerOgRoutes } from "../../../server/routes/og-routes";
import { registerSubmitRoutes } from "../../../server/routes/submit-routes";
import { registerDataRoutes } from "../../../server/routes/data-routes";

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
});
