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

import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import path from "node:path";

const SERVE_DIST = process.env.SERVE_DIST === "1";
const DIST_DIR = path.resolve(process.cwd(), "dist");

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
        if (!candidate.startsWith(DIST_DIR)) continue;
        try {
          const stat = await fsp.stat(candidate);
          if (stat.isFile()) {
            filePath = candidate;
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
      const body = await fsp.readFile(filePath);
      res.writeHead(statusCode, {
        "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      });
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

function resolveChromeExecutable() {
  if (process.env.PLAYWRIGHT_CHROME_PATH && fs.existsSync(process.env.PLAYWRIGHT_CHROME_PATH)) {
    return process.env.PLAYWRIGHT_CHROME_PATH;
  }
  if (process.env.PLAYWRIGHT_USE_SYSTEM_CHROME === "1") {
    for (const candidate of [
      "/usr/bin/google-chrome",
      "/usr/bin/google-chrome-stable",
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
    ]) {
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return undefined;
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

async function runViewportSmoke(browser, baseUrl, label, viewport, isMobile) {
  const context = await browser.newContext({ viewport, hasTouch: isMobile });
  const page = await context.newPage();

  const consoleErrors = [];
  const pageErrors = [];

  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const txt = msg.text();
      // Ignore Mapbox WebGL warnings and expected 404 resource log during /nonexistent test
      if (/mapbox|webgl|failed to load resource.*(tiles|404)|status of 404/i.test(txt)) return;
      consoleErrors.push(txt);
    }
  });
  page.on("pageerror", (err) => {
    pageErrors.push(String(err?.message || err));
  });

  // 1. Home route boot
  await page.goto(`${baseUrl}/`, { waitUntil: "domcontentloaded", timeout: 25_000 });
  await page.waitForSelector("#root > *", { timeout: 15_000 });
  const homeTitle = await page.title();
  assert(homeTitle.toUpperCase().includes("APEX SKILL RUN"), `[${label}] unexpected title: ${homeTitle}`);

  // 2. Open Global Search via "/" shortcut & verify #root aria-hidden/inert isolation
  await page.keyboard.press("/");
  const searchDialog = page.locator('[role="dialog"]').first();
  await searchDialog.waitFor({ state: "visible", timeout: 10_000 });
  const rootAriaHiddenWhileOpen = await page.locator("#root").getAttribute("aria-hidden");
  assert(rootAriaHiddenWhileOpen === "true", `[${label}] #root must be aria-hidden="true" while dialog is open`);
  await page.keyboard.press("Escape");
  await searchDialog.waitFor({ state: "hidden", timeout: 5_000 });
  const rootAriaHiddenAfterClose = await page.locator("#root").getAttribute("aria-hidden");
  assert(rootAriaHiddenAfterClose === null, `[${label}] #root aria-hidden must clear when dialog closes`);

  // 3. Rankings route
  await page.goto(`${baseUrl}/rankings`, { waitUntil: "domcontentloaded", timeout: 25_000 });
  await page.waitForSelector("main, [role='main'], #root > *", { timeout: 10_000 });

  // 4. Challenges Map route + mobile bottom sheet handle keyboard test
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

  // 5. Hall of Fame route
  await page.goto(`${baseUrl}/hall-of-fame`, { waitUntil: "domcontentloaded", timeout: 25_000 });
  await page.waitForSelector("#root > *", { timeout: 10_000 });

  // 6. 404 route recovery
  const notFoundRes = await page.goto(`${baseUrl}/nonexistent-smoke-route-404`, {
    waitUntil: "domcontentloaded",
    timeout: 25_000,
  });
  assert(notFoundRes && (notFoundRes.status() === 404 || notFoundRes.status() === 200), `[${label}] invalid 404 status`);

  // 7. Submit modal via /submit deep-link
  await page.goto(`${baseUrl}/submit`, { waitUntil: "domcontentloaded", timeout: 25_000 });
  const submitDialog = page.locator('[role="dialog"]').first();
  await submitDialog.waitFor({ state: "visible", timeout: 10_000 });
  await page.keyboard.press("Escape");

  assert(
    consoleErrors.length === 0,
    `[${label}] unexpected console errors:\n  - ${consoleErrors.join("\n  - ")}`,
  );
  assert(
    pageErrors.length === 0,
    `[${label}] uncaught page errors:\n  - ${pageErrors.join("\n  - ")}`,
  );

  await context.close();
  console.log(`[e2e-smoke] PASS ${label} (${viewport.width}x${viewport.height})`);
}

async function main() {
  const distServer = SERVE_DIST ? await startStaticDistServer() : null;
  const baseUrl = distServer
    ? distServer.baseUrl
    : (process.env.BASE_URL || "http://127.0.0.1:3000").replace(/\/+$/, "");

  const { chromium } = await loadPlaywright();
  const executablePath = resolveChromeExecutable();
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
  });

  try {
    await runViewportSmoke(browser, baseUrl, "mobile-iphone14", { width: 390, height: 844 }, true);
    await runViewportSmoke(browser, baseUrl, "desktop-1280", { width: 1280, height: 800 }, false);
    console.log("[e2e-smoke] All viewport smoke checks passed.");
  } finally {
    await browser.close();
    if (distServer) await distServer.close();
  }
}

main().catch((err) => {
  console.error("[e2e-smoke] FAIL:", err);
  process.exit(1);
});
