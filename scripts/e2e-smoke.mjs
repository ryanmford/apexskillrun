#!/usr/bin/env node
/**
 * APEX SKILL RUN — Real-Browser Viewport Smoke Suite (Mobile 390x844 + Desktop 1280x800)
 *
 * Usage:
 *   BASE_URL=http://127.0.0.1:3000 npm run test:e2e
 *   SERVE_DIST=1 PLAYWRIGHT_USE_SYSTEM_CHROME=1 npm run test:e2e
 *
 * Supports either `playwright` or `playwright-core` (with system Chrome auto-detection
 * on CI runners so no 200MB browser download is required).
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import path from "node:path";

const SERVE_DIST = process.env.SERVE_DIST === "1";
const DIST_DIR = path.resolve(process.cwd(), "dist");
const STEP_SUMMARY_PATH = process.env.GITHUB_STEP_SUMMARY || "";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".mp4": "video/mp4",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".ico": "image/x-icon",
};

async function appendStepSummary(lines) {
  if (!STEP_SUMMARY_PATH) return;
  try {
    await fsp.appendFile(STEP_SUMMARY_PATH, `${lines.join("\n")}\n`, "utf-8");
  } catch {
    // non-fatal summary write
  }
}

async function startStaticDistServer() {
  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
      let pathname = decodeURIComponent(reqUrl.pathname);
      if (pathname.includes("\0") || pathname.includes("..")) {
        res.statusCode = 400;
        res.end("Bad Request");
        return;
      }
      const candidates = [];
      if (pathname === "/") {
        candidates.push(path.join(DIST_DIR, "index.html"));
      } else {
        const rel = pathname.replace(/^\/+/, "");
        const direct = path.join(DIST_DIR, rel);
        candidates.push(direct, path.join(direct, "index.html"));
      }

      let filePath = null;
      let statusCode = 200;
      for (const candidate of candidates) {
        const resolved = path.resolve(candidate);
        if (resolved !== DIST_DIR && !resolved.startsWith(DIST_DIR + path.sep)) continue;
        try {
          const stat = await fsp.stat(resolved);
          if (stat.isFile()) {
            filePath = resolved;
            break;
          }
        } catch {
          // try next
        }
      }

      if (!filePath) {
        filePath = path.join(DIST_DIR, "404.html");
        statusCode = 404;
      }

      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || "application/octet-stream";
      const stat = await fsp.stat(filePath);
      const totalSize = stat.size;
      const rangeHeader = req.headers.range;

      if (statusCode === 200 && typeof rangeHeader === "string" && rangeHeader.startsWith("bytes=")) {
        const [rawStart, rawEnd] = rangeHeader.slice(6).split("-");
        const start = rawStart ? Number.parseInt(rawStart, 10) : 0;
        const end = rawEnd ? Number.parseInt(rawEnd, 10) : totalSize - 1;
        if (
          Number.isFinite(start) &&
          Number.isFinite(end) &&
          start >= 0 &&
          end >= start &&
          start < totalSize
        ) {
          const clampedEnd = Math.min(end, totalSize - 1);
          const chunkLen = clampedEnd - start + 1;
          res.writeHead(206, {
            "Content-Type": contentType,
            "Accept-Ranges": "bytes",
            "Content-Range": `bytes ${start}-${clampedEnd}/${totalSize}`,
            "Content-Length": chunkLen,
          });
          if (req.method === "HEAD") {
            res.end();
            return;
          }
          fs.createReadStream(filePath, { start, end: clampedEnd }).pipe(res);
          return;
        }
      }

      const headers = {
        "Content-Type": contentType,
        "Content-Length": totalSize,
        ...(ext === ".mp4" ? { "Accept-Ranges": "bytes" } : {}),
      };
      if (req.method === "HEAD") {
        res.writeHead(statusCode, headers);
        res.end();
        return;
      }
      const body = await fsp.readFile(filePath);
      res.writeHead(statusCode, headers);
      res.end(body);
    } catch {
      res.statusCode = 500;
      res.end("Internal Server Error");
    }
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 4173;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

async function loadPlaywright() {
  for (const pkg of ["playwright", "playwright-core"]) {
    try {
      return await import(pkg);
    } catch {
      // try next package name
    }
  }
  console.error(
    "[e2e-smoke] Playwright is not installed. Run:\n" +
      "  npm i -D playwright && npx playwright install chromium\n" +
      "Then re-run: BASE_URL=http://127.0.0.1:3000 npm run test:e2e",
  );
  process.exit(1);
}

function isRunnableBrowserBinary(binPath) {
  try {
    execFileSync(binPath, ["--version"], { stdio: "ignore", timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

function resolveChromeExecutable() {
  if (
    process.env.PLAYWRIGHT_CHROME_PATH &&
    fs.existsSync(process.env.PLAYWRIGHT_CHROME_PATH) &&
    isRunnableBrowserBinary(process.env.PLAYWRIGHT_CHROME_PATH)
  ) {
    return process.env.PLAYWRIGHT_CHROME_PATH;
  }
  if (process.env.PLAYWRIGHT_USE_SYSTEM_CHROME === "1") {
    for (const candidate of [
      "/usr/bin/google-chrome",
      "/usr/bin/google-chrome-stable",
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
    ]) {
      if (fs.existsSync(candidate) && isRunnableBrowserBinary(candidate)) {
        return candidate;
      }
    }
  }
  return undefined;
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

async function waitForRootAriaHidden(page, expected, timeoutMs, label) {
  await page
    .waitForFunction(
      (exp) => {
        const root = document.getElementById("root");
        if (!root) return false;
        const val = root.getAttribute("aria-hidden");
        return exp === null ? val === null : val === exp;
      },
      expected,
      { timeout: timeoutMs },
    )
    .catch(() => {
      throw new Error(
        `[${label}] #root aria-hidden did not become ${expected === null ? "null" : `"${expected}"`} within ${timeoutMs}ms`,
      );
    });
}

async function runViewportSmoke(browser, baseUrl, label, viewport, isMobile) {
  const startedAt = Date.now();
  const context = await browser.newContext({
    viewport,
    hasTouch: isMobile,
    serviceWorkers: "block",
  });
  const page = await context.newPage();

  // Stub third-party analytics so CI smoke tests don't emit bot traffic or flake on external requests.
  await page.route(
    /^https?:\/\/(www\.)?(googletagmanager|google-analytics)\.com\//i,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/javascript; charset=utf-8",
        body: "",
      }),
  );

  // When testing the static dist/ build on ephemeral http://127.0.0.1:<port>, production
  // VITE_API_ORIGIN backends rightfully reject 127.0.0.1 via strict CORS allowlisting.
  // Stub cross-origin /api/submit/* and /api/resolve-map-link with CORS-safe responses so
  // smoke runs never flake on Render wake-up/CORS races or hit live production endpoints.
  if (SERVE_DIST) {
    const localOrigin = new URL(baseUrl).origin;
    await page.route(
      (url) =>
        url.origin !== localOrigin &&
        (url.pathname.startsWith("/api/submit/") ||
          url.pathname === "/api/resolve-map-link"),
      (route) => {
        const req = route.request();
        const corsHeaders = {
          "Access-Control-Allow-Origin": localOrigin,
          "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Content-Range, X-Upload-Relay-Token",
          Vary: "Origin",
        };
        if (req.method() === "OPTIONS") {
          return route.fulfill({ status: 204, headers: corsHeaders, body: "" });
        }
        const pathname = new URL(req.url()).pathname;
        const payload =
          pathname === "/api/submit/capabilities"
            ? {
                ok: true,
                directUpload: false,
                provider: null,
                maxBytes: 0,
                maxMb: 0,
                publicOrigin: null,
                webhookConfigured: false,
              }
            : { ok: true };
        return route.fulfill({
          status: 200,
          contentType: "application/json; charset=utf-8",
          headers: corsHeaders,
          body: JSON.stringify(payload),
        });
      },
    );
  }

  const consoleErrors = [];
  const pageErrors = [];
  let currentStep = "init";

  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const txt = msg.text();
      const loc = msg.location()?.url || "";
      const formatted = loc ? `${txt} (${loc})` : txt;
      // Ignore Mapbox WebGL warnings on software-rendered CI boxes and expected 404 resource log during /nonexistent test
      if (
        /mapbox|webgl|failed to load resource.*(tiles|404)|status of 404|nonexistent-smoke-route-404/i.test(
          formatted,
        )
      ) {
        return;
      }
      consoleErrors.push(formatted);
    }
  });
  page.on("pageerror", (err) => {
    pageErrors.push(String(err?.message || err));
  });

  try {
    // 1. Home route boot + Hero <video> autoplay verification
    currentStep = "1.home-boot";
    await page.goto(`${baseUrl}/`, { waitUntil: "domcontentloaded", timeout: 25_000 });
    await page.waitForSelector("#root > *", { timeout: 15_000 });
    const homeTitle = await page.title();
    assert(homeTitle.toUpperCase().includes("APEX SKILL RUN"), `[${label}] unexpected title: ${homeTitle}`);

    currentStep = "1b.home-hero-video";
    await page.waitForFunction(
      () => {
        const v = document.querySelector(
          'video[data-asr-hero-video="true"][data-asr-hero-active="true"]',
        );
        if (!(v instanceof HTMLVideoElement)) return false;
        const hasAttrs =
          v.muted &&
          v.defaultMuted &&
          v.playsInline &&
          v.autoplay &&
          v.hasAttribute("muted") &&
          v.hasAttribute("playsinline") &&
          v.hasAttribute("webkit-playsinline") &&
          window.getComputedStyle(v).opacity !== "0";
        if (!hasAttrs) return false;
        const supportsH264 = Boolean(
          v.canPlayType('video/mp4; codecs="avc1.640033"') ||
            v.canPlayType('video/mp4; codecs="avc1.42E01E"'),
        );
        if (!supportsH264) return true;
        return !v.paused && v.readyState >= 2 && v.currentTime > 0;
      },
      null,
      { timeout: 12_000 },
    );

    // 2. Wait for global keyboard shortcut listener to register, then open Global Search via "/"
    currentStep = "2.global-search-shortcut";
    await page.waitForFunction(
      () => document.documentElement.dataset.asrShortcutsReady === "true",
      null,
      { timeout: 15_000 },
    );
    await page.keyboard.press("/");
    const searchDialog = page.locator('[role="dialog"]').first();
    await searchDialog.waitFor({ state: "visible", timeout: 15_000 });
    await waitForRootAriaHidden(page, "true", 5_000, label);
    await page.keyboard.press("Escape");
    await searchDialog.waitFor({ state: "hidden", timeout: 5_000 });
    await waitForRootAriaHidden(page, null, 5_000, label);

    // 3. Rankings route
    currentStep = "3.rankings";
    await page.goto(`${baseUrl}/rankings`, { waitUntil: "domcontentloaded", timeout: 25_000 });
    await page.waitForSelector("main, [role='main'], #root > *", { timeout: 10_000 });

    // 4. Challenges Map route + mobile bottom sheet handle keyboard test
    currentStep = "4.challenges-map";
    await page.goto(`${baseUrl}/challenges`, { waitUntil: "domcontentloaded", timeout: 25_000 });
    await page.waitForSelector("#root > *", { timeout: 10_000 });
    if (isMobile) {
      const handle = page.locator('[data-sheet-handle="true"]').first();
      if (await handle.count()) {
        await handle.focus();
        await page.keyboard.press("ArrowUp");
        await page.keyboard.press("ArrowDown");
      }
    }

    // 5. Hall of Fame route (/hof)
    currentStep = "5.hof";
    await page.goto(`${baseUrl}/hof`, { waitUntil: "domcontentloaded", timeout: 25_000 });
    await page.waitForSelector("#root > *", { timeout: 10_000 });

    // 6. 404 route recovery
    currentStep = "6.not-found";
    const notFoundRes = await page.goto(`${baseUrl}/nonexistent-smoke-route-404`, {
      waitUntil: "domcontentloaded",
      timeout: 25_000,
    });
    assert(notFoundRes && (notFoundRes.status() === 404 || notFoundRes.status() === 200), `[${label}] invalid 404 status`);

    // 7. Submit modal via /submit deep-link
    currentStep = "7.submit-modal";
    await page.goto(`${baseUrl}/submit`, { waitUntil: "domcontentloaded", timeout: 25_000 });
    const submitDialog = page.locator('[role="dialog"]').first();
    await submitDialog.waitFor({ state: "visible", timeout: 15_000 });
    await waitForRootAriaHidden(page, "true", 5_000, label);
    await page.keyboard.press("Escape");
    await submitDialog.waitFor({ state: "hidden", timeout: 5_000 });
    await waitForRootAriaHidden(page, null, 5_000, label);

    currentStep = "8.error-assertions";
    assert(
      consoleErrors.length === 0,
      `[${label}] unexpected console errors:\n  - ${consoleErrors.join("\n  - ")}`,
    );
    assert(
      pageErrors.length === 0,
      `[${label}] uncaught page errors:\n  - ${pageErrors.join("\n  - ")}`,
    );

    const durationSec = ((Date.now() - startedAt) / 1000).toFixed(2);
    console.log(`[e2e-smoke] PASS ${label} (${viewport.width}x${viewport.height}) in ${durationSec}s`);
    return {
      label,
      viewport: `${viewport.width}x${viewport.height}`,
      status: "PASS",
      durationSec,
      step: "all",
      error: "",
    };
  } catch (err) {
    const durationSec = ((Date.now() - startedAt) / 1000).toFixed(2);
    const dialogCount = await page.locator('[role="dialog"]').count().catch(() => -1);
    const currentUrl = page.url();
    const details = [
      `[${label}] FAILED at step "${currentStep}" after ${durationSec}s`,
      `  url: ${currentUrl}`,
      `  dialogs: ${dialogCount}`,
      `  error: ${String(err?.message || err)}`,
    ];
    if (consoleErrors.length > 0) {
      details.push(`  consoleErrors (${consoleErrors.length}): ${consoleErrors.join(" | ")}`);
    }
    if (pageErrors.length > 0) {
      details.push(`  pageErrors (${pageErrors.length}): ${pageErrors.join(" | ")}`);
    }
    const diag = details.join("\n");
    console.error(`[e2e-smoke] ${diag}`);
    const wrapped = new Error(diag);
    wrapped.smokeResult = {
      label,
      viewport: `${viewport.width}x${viewport.height}`,
      status: "FAIL",
      durationSec,
      step: currentStep,
      error: String(err?.message || err).replace(/\n/g, " "),
    };
    throw wrapped;
  } finally {
    await context.close();
  }
}

const HEADLESS_CHROMIUM_ARGS = [
  "--no-sandbox",
  "--disable-dev-shm-usage",
  "--disable-gpu-sandbox",
  "--disable-background-networking",
  "--disable-component-update",
  "--disable-default-apps",
  "--disable-notifications",
  "--disable-speech-api",
  "--disable-sync",
  "--metrics-recording-only",
  "--mute-audio",
  "--no-first-run",
  "--no-default-browser-check",
  "--password-store=basic",
  "--use-mock-keychain",
];

function buildHeadlessLaunchEnv() {
  if (process.platform !== "linux") return process.env;
  // On Ubuntu 24.04 GitHub Actions runners, system google-chrome-stable probes D-Bus on the main thread
  // and can stall across 2 x 7.5s socket timeouts. Pointing both buses at a non-existent path forces an
  // immediate ENOENT fast-fail in <1ms without hanging browser startup.
  const noDbusAddr = "unix:path=/var/empty/asr-no-dbus";
  return {
    ...process.env,
    DBUS_SESSION_BUS_ADDRESS: noDbusAddr,
    DBUS_SYSTEM_BUS_ADDRESS: noDbusAddr,
  };
}

async function launchChromiumWithRetry(chromium, executablePath, maxAttempts = 3) {
  let lastError = null;
  const env = buildHeadlessLaunchEnv();
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await chromium.launch({
        headless: true,
        timeout: 45_000,
        env,
        args: HEADLESS_CHROMIUM_ARGS,
        ...(executablePath ? { executablePath } : {}),
      });
    } catch (err) {
      lastError = err;
      console.warn(
        `[e2e-smoke] Chromium launch attempt ${attempt}/${maxAttempts} failed: ${String(err?.message || err)}`,
      );
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 750 * attempt));
      }
    }
  }
  throw lastError;
}

async function main() {
  const distServer = SERVE_DIST ? await startStaticDistServer() : null;
  const baseUrl = distServer
    ? distServer.baseUrl
    : (process.env.BASE_URL || "http://127.0.0.1:3000").replace(/\/+$/, "");

  const { chromium } = await loadPlaywright();
  const executablePath = resolveChromeExecutable();
  const browser = await launchChromiumWithRetry(chromium, executablePath);

  const results = [];
  let failure = null;

  try {
    for (const target of [
      { label: "mobile-iphone14", viewport: { width: 390, height: 844 }, isMobile: true },
      { label: "desktop-1280", viewport: { width: 1280, height: 800 }, isMobile: false },
    ]) {
      try {
        results.push(
          await runViewportSmoke(browser, baseUrl, target.label, target.viewport, target.isMobile),
        );
      } catch (err) {
        if (err?.smokeResult) results.push(err.smokeResult);
        failure = err;
        break;
      }
    }
  } finally {
    await browser.close();
    if (distServer) await distServer.close();
  }

  const summaryLines = [
    "### E2E Smoke Test (Mobile + Desktop)",
    "",
    "| Viewport | Size | Status | Step | Duration | Details |",
    "| :--- | :--- | :--- | :--- | :--- | :--- |",
    ...results.map(
      (r) =>
        `| \`${r.label}\` | ${r.viewport} | ${r.status === "PASS" ? "✅ PASS" : "❌ FAIL"} | \`${r.step}\` | ${r.durationSec}s | ${r.error ? r.error.replace(/\|/g, "\\|").slice(0, 400) : "—"} |`,
    ),
  ];
  await appendStepSummary(summaryLines);

  if (failure) {
    throw failure;
  }
  console.log("[e2e-smoke] All viewport smoke checks passed.");
}

main().catch((err) => {
  console.error("[e2e-smoke] FAIL:", err?.message || err);
  process.exit(1);
});
