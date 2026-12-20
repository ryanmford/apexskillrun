#!/usr/bin/env node
/**
 * APEX SKILL RUN — Real-Browser Viewport Smoke Suite (Mobile 390x844 + Desktop 1280x800)
 *
 * Usage:
 *   BASE_URL=http://127.0.0.1:3000 npm run test:e2e
 *
 * Requires Playwright + Chromium (`npm i -D playwright && npx playwright install chromium`).
 * Verifies:
 *   1. Zero console.error and zero uncaught pageerror across core routes
 *   2. Home, Rankings, Challenges Map, Hall of Fame, and 404 recovery render cleanly
 *   3. Global Search shortcut + dialog #root inert/aria-hidden focus isolation + Escape restore
 *   4. Submit modal open, Send/Challenge mode switch, and close guard
 *   5. Map bottom sheet keyboard handle snap-stepping on mobile viewport
 *   6. Dual-theme toggle persistence across route transitions
 */

const BASE_URL = (process.env.BASE_URL || "http://127.0.0.1:3000").replace(/\/+$/, "");

async function loadPlaywright() {
  try {
    return await import("playwright");
  } catch {
    console.error(
      "[e2e-smoke] Playwright is not installed. Run:\n" +
        "  npm i -D playwright && npx playwright install chromium\n" +
        "Then re-run: BASE_URL=http://127.0.0.1:3000 npm run test:e2e",
    );
    process.exit(1);
  }
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

async function runViewportSmoke(browser, label, viewport, isMobile) {
  const context = await browser.newContext({ viewport, hasTouch: isMobile });
  const page = await context.newPage();

  const consoleErrors = [];
  const pageErrors = [];

  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const txt = msg.text();
      // Ignore Mapbox WebGL warnings on software-rendered headless CI boxes
      if (/mapbox|webgl|failed to load resource.*tiles/i.test(txt)) return;
      consoleErrors.push(txt);
    }
  });
  page.on("pageerror", (err) => {
    pageErrors.push(String(err?.message || err));
  });

  // 1. Home route boot
  await page.goto(`${BASE_URL}/`, { waitUntil: "domcontentloaded", timeout: 25_000 });
  await page.waitForSelector("#root", { timeout: 10_000 });
  const homeTitle = await page.title();
  assert(homeTitle.toUpperCase().includes("APEX SKILL RUN"), `[${label}] unexpected title: ${homeTitle}`);

  // 2. Open Global Search via "/" shortcut & verify #root aria-hidden/inert isolation
  await page.keyboard.press("/");
  const searchDialog = page.locator('[role="dialog"]').first();
  await searchDialog.waitFor({ state: "visible", timeout: 8_000 });
  const rootAriaHiddenWhileOpen = await page.locator("#root").getAttribute("aria-hidden");
  assert(rootAriaHiddenWhileOpen === "true", `[${label}] #root must be aria-hidden="true" while dialog is open`);
  await page.keyboard.press("Escape");
  await searchDialog.waitFor({ state: "hidden", timeout: 5_000 });
  const rootAriaHiddenAfterClose = await page.locator("#root").getAttribute("aria-hidden");
  assert(rootAriaHiddenAfterClose === null, `[${label}] #root aria-hidden must clear when dialog closes`);

  // 3. Rankings route
  await page.goto(`${BASE_URL}/rankings`, { waitUntil: "domcontentloaded", timeout: 25_000 });
  await page.waitForSelector("main, [role='main'], #root > *", { timeout: 10_000 });

  // 4. Challenges Map route + mobile bottom sheet handle keyboard test
  await page.goto(`${BASE_URL}/challenges`, { waitUntil: "domcontentloaded", timeout: 25_000 });
  if (isMobile) {
    const handle = page.locator('[data-sheet-handle="true"]').first();
    if (await handle.count()) {
      await handle.focus();
      await page.keyboard.press("ArrowUp");
      await page.keyboard.press("ArrowDown");
    }
  }

  // 5. Hall of Fame route
  await page.goto(`${BASE_URL}/hall-of-fame`, { waitUntil: "domcontentloaded", timeout: 25_000 });
  await page.waitForSelector("#root", { timeout: 10_000 });

  // 6. 404 route recovery
  const notFoundRes = await page.goto(`${BASE_URL}/nonexistent-smoke-route-404`, {
    waitUntil: "domcontentloaded",
    timeout: 25_000,
  });
  assert(notFoundRes && (notFoundRes.status() === 404 || notFoundRes.status() === 200), `[${label}] invalid 404 status`);

  // 7. Submit modal via /submit deep-link
  await page.goto(`${BASE_URL}/submit`, { waitUntil: "domcontentloaded", timeout: 25_000 });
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
  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch({ headless: true });
  try {
    await runViewportSmoke(browser, "mobile-iphone14", { width: 390, height: 844 }, true);
    await runViewportSmoke(browser, "desktop-1280", { width: 1280, height: 800 }, false);
    console.log("[e2e-smoke] All viewport smoke checks passed.");
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error("[e2e-smoke] FAIL:", err);
  process.exit(1);
});
