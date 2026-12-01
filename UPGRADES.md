# APEX SKILL RUN — Transferable Upgrades Ledger

This ledger tracks **transferable** UI, UX, performance, accessibility, and infrastructure upgrades built in **APEX SKILL RUN** (`SKILL-###`) so sister Apex repos (`apexspeedrun`, `apexparkourworld`, `APEX-MOVEMENT-CO`) can inspect, port, and improve upon them.

Keep entries concise (4–6 lines). Do **not** log Skill-Run-only scoring math or content changes here.

---

## Shipped Here (Available for Sister Apps)

### [SKILL-018] 2026-12-01 — YouTube & Vimeo Start/End Timestamp Forwarding in Video Embed Resolver
* **Files:** `src/lib/asr-utils.ts`, `src/components/common/ASRVideoModal.tsx`, `src/lib/__tests__/asr-core.test.ts`
* **Change:** Added `parseMediaTimestampSeconds()` + `formatMediaTimestamp()` (supporting `?t=121`, `?t=121s`, `?t=2m1s`, `?t=1h2m3s`, `?t=2:01`, `#t=`, `start=`, and optional `end=`) so `resolveVideoEmbed()` forwards YouTube `start`/`end` query params (instead of stripping `?t=` when rewriting to `/embed/`) and Vimeo `#t=` fragments; keyed `<iframe />`/`<video />` by `embedSpec.src` in `ASRVideoModal` for clean re-cueing when switching timestamps on the same video and displayed the start/range timestamp in the modal header.
* **Applies To:** `apexspeedrun`, `apexparkourworld`

### [SKILL-017] 2026-12-01 — Subtle Borderless Icon-Only Apex Apps Switcher Unified with APWHeader
* **Files:** `src/components/common/ASRHeader.tsx`
* **Change:** Removed the `"Apps"` label, resting background fill, and square/pill border outline from the header's Apex Apps switcher trigger so both mobile and desktop render a subtle borderless `44×44` chevron button (`hover`/`open` highlight only, with `overDarkHero` light-on-dark handling); anchored the dropdown panel flush-left (`left-0 top-full mt-2 w-64`) to the brand+switcher container (preventing mobile right-edge overflow) and unified menu rows with `APWHeader` (`min-h-[44px]`, vertical `w-1 h-4` brand accent bars, mono uppercase `APEX APPS` header).
* **Applies To:** `apexspeedrun`, `APEX-MOVEMENT-CO` (already aligned with `apexparkourworld`)

### [SKILL-016] 2026-11-30 — Reusable `useSwipeSheet` Hook, Stretched Pinned Card & Map Identity Strip, Context-Aware Sister-App Switching, Speculative Prefetching Everywhere, Activity/Streak HOF Boards & Disk-Cached OG Flags
* **Files:** `src/hooks/useSwipeSheet.ts`, `src/lib/asr-utils.ts`, `src/lib/asr-og.ts`, `src/meta-injector.ts`, `server.ts`, `scripts/prerender.ts`, `.github/workflows/deploy.yml`, `src/App.tsx`, `src/main.tsx`, `src/components/common/ASRHeader.tsx`, `src/components/common/ASRBaseModal.tsx`, `src/components/common/ASRVideoModal.tsx`, `src/components/common/PWAInstallButton.tsx`, `src/components/common/ASRGlobalSearch.tsx`, `src/components/common/ASRLiveTicker.tsx`, `src/components/list/ASRRankList.tsx`, `src/components/views/home/HomePinnedCard.tsx`, `src/components/views/home/HomeSpotlights.tsx`, `src/components/views/home/HomeRecentFeeds.tsx`, `src/components/views/MapSkillsView.tsx`, `src/components/ASRMap.tsx`, `src/components/views/map/StackedSpotPicker.tsx`, `src/components/views/ASRWallOfFame.tsx`, `src/components/inspector/SkillDetails.tsx`, `src/components/inspector/ASRCompareDrawer.tsx`, `src/components/inspector/ASRRatingSimulator.tsx`
* **Change:** Built zero-re-render `useSwipeSheet` Pointer+Touch dismiss hook with backdrop opacity fade and wired it across `ASRBaseModal`, `StackedSpotPicker`, and `ASRVideoModal`; upgraded `HomePinnedCard` and `HomeSpotlights` to stretched click-anywhere cards (`after:inset-0` / legal sibling buttons) with `44×44` unpin `X` and `MapSkillsView` pinned-player identity strip + URL-synced `?filter=unsent|upgrades|sent` + `"BEST NEXT UPGRADE"` focus CTA; fixed `buildApwEntityPath` to target valid APW routes (`players/:slug`, `setters/:slug`, `map?q=&track=skill`, `map?city=/country=`), added `buildSpeedRunEntityPath`, header context badges, and reciprocal APW spot links on `SkillDetails`; rolled out speculative hover/focus detail prefetching with leave-cancellation across RankList, Ticker, Map pins, HOF, Home spotlights/feeds, and Global Search; added `rankSearchMatch` relevance ranking, Region 1-tap Map jump, and overflow map CTA in `ASRGlobalSearch`; added 1-tap `+` Submit Send prefill in Compare & Simulator; added HOF `MOST ACTIVE` (`30D`/year) & `MOST CONSISTENT` (monthly streak) boards; canonicalized `/` over `/home` (client redirect, Express `301`, sitemap dedup, `/` KPI OG card); added SVG-validated `.cache/og-flags` disk cache + CI `actions/cache@v4`, `/api/health` detail-API & degraded-fallback telemetry, removed global `touchstart` vibrate, and enforced `>= 44px` touch targets across interactive controls.
* **Applies To:** `apexspeedrun`, `apexparkourworld`, `APEX-MOVEMENT-CO`

### [SKILL-015] 2026-11-30 — Double-Buffered A/B Hero Video Crossfade (Zero End-of-Clip Frame/Poster Flash)
* **Files:** `src/components/views/home/HomeHero.tsx`
* **Change:** Replaced single-`<video>` in-place `src`/`poster`/`video.load()` swapping with a double-buffered dual-`<video>` A/B deck (`opacity-85` on parent wrapper, `opacity-100`/`opacity-0` per deck, dedicated `<img>` poster backdrop hidden once first video frame paints); arms standby slot only after initial clip starts playing (preserving LCP bandwidth), begins crossfade `0.35s` before clip end when standby is buffered (with `onEnded` fallback), synchronizes visual swap on `requestVideoFrameCallback` (`requestAnimationFrame` fallback), and pauses/reloads the outgoing deck only after the `320ms` crossfade finishes completely off-top.
* **Applies To:** `apexspeedrun`, `apexparkourworld`, `APEX-MOVEMENT-CO`

### [SKILL-014] 2026-11-30 — Eliminate 1px Top Nav Gradient-Repeat Seam & Subpixel Header Padding
* **Files:** `src/components/common/ASRHeader.tsx`
* **Change:** Removed `border-b` (`border-b-0`) and added `bg-no-repeat` when `ASRHeader` is `isOverDarkHero` so CSS's default `background-origin: padding-box` + `background-clip: border-box` + `background-repeat: repeat` no longer tiles `from-black/75` as a 1px dark line inside a transparent bottom border; changed desktop top padding from fractional `0.65rem` (`10.4px`) to integer `0.75rem` (`12px`, matching `sm:pb-3`) to eliminate subpixel sticky-header gaps.
* **Applies To:** `apexspeedrun`, `apexparkourworld`, `APEX-MOVEMENT-CO`

### [SKILL-013] 2026-11-30 — Hero/Ticker Fold Alignment Fix, Balanced `h-11` Ticker Padding & Unified Hero Stats/CTAs
* **Files:** `src/App.tsx`, `src/components/common/ASRLiveTicker.tsx`, `src/components/views/home/HomeHero.tsx`
* **Change:** Fixed `sm:pt-4` overriding `sm:pt-0` (plus brittle negative header margin) on `/home` by positioning the `/home` header wrapper `fixed top-0 left-0 right-0` and giving `<main>` clean `pt-0`, eliminating the ~11px bottom-fold crop on `ASRLiveTicker`; balanced `ASRLiveTicker` to `h-11` (`44px`, paired with `HomeHero` `md:h-[calc(100dvh-44px)]`) with `leading-none` row/badge optical vertical centering; reordered hero sub-line stats to `X COUNTRIES · X CITIES · X CHALLENGES` (adapt to `COURSES` in Speed Run) and simplified hero CTAs to `EXPLORE MAP` and `LEADERBOARDS` (using `Users` rankings nav icon instead of HOF `Trophy`).
* **Applies To:** `apexspeedrun` (required exact parity), `apexparkourworld`

### [SKILL-012] 2026-11-30 — True Wire-Snapshot Dehydration, Worker Resilience, Pure-CSS Nav Pill, True 404/CSP Fonts, Streaks, Map Qualification Progress & Zero-Suppress Lint
* **Files:** `index.html`, `package.json`, `eslint.config.js`, `.github/workflows/deploy.yml`, `scripts/prerender.ts`, `src/index.css`, `src/App.tsx`, `src/meta-injector.ts`, `src/types.ts`, `src/lib/asr-snapshot.ts`, `src/lib/asr-data.ts`, `src/lib/asr-data-compute.ts`, `src/lib/asr-og.ts`, `src/lib/mapbox.ts`, `src/lib/asr-utils.ts`, `src/lib/route-preload.ts`, `src/workers/dataWorker.ts`, `src/hooks/useASRData.ts`, `src/components/views/NotFoundView.tsx`, `src/components/common/ASRNavDock.tsx`, `src/components/common/ASRHeader.tsx`, `src/components/common/ASRFooter.tsx`, `src/components/ASRMap.tsx`, `src/components/views/MapSkillsView.tsx`, `src/components/views/home/HomeKpiGrid.tsx`, `src/components/views/home/HomePinnedCard.tsx`, `src/components/inspector/ASRWeeklyActivityChart.tsx`, `src/components/inspector/ASRCompareDrawer.tsx`, `src/components/inspector/PlayerDetails.tsx`
* **Change:** Stripped all 19 redundant derived arrays/maps + duplicate aliases in `dehydrateSnapshot()` and capped directory `recentFeed` to 60 items with lossless JSON-safe `hydrateSnapshot()` reconstruction; added `VITE_STATIC_DEPLOY` circuit breakers skipping doomed `/api/*` calls on static Pages, `dataWorker` try/catch error messaging, and 15s timeout with main-thread compute fallback; replaced CSP-blocked Google Fonts `onload` trick with standard `<link rel="stylesheet">`, added base `WebApplication` JSON-LD, true `NotFoundView` (`noindex, nofollow`), and fail-fast `isKnownAppRoute()`; upgraded `ASRNavDock` to pure-CSS 5-col GPU sliding pill (zero `ResizeObserver`/layout reads), primitive `ASRHeader` props + `buildApwEntityPath()` + home chunk preloading; added Map hover `SENT`/`UNSENT`/`+delta` badges, unranked pinned-player `QUALIFY: X/3` Map progress bar, `computeActivityStreaks()` monthly streak readouts, Compare→Map deep links, 4-metric Network Mission alignment (`100 · 1K · 1K · 10K`), WebP OG magic-byte + path-confinement + Twemoji in-flight dedup, `MAPBOX_SERVER_TOKEN`/`MAPBOX_OG_STYLE` CI support, eliminated all 10 `eslint-disable` comments with strict `no-unused-vars: error`, removed unused `clsx`/`tailwind-merge`/`bun.lock` and Speed-Run-only video annotator.
* **Applies To:** `apexspeedrun`, `apexparkourworld`, `APEX-MOVEMENT-CO`

### [SKILL-011] 2026-11-29 — Zero `motion/react` GPU Motion, Persistent OG Backdrop Cache, Two-Phase Snapshot Upgrade, Core-Loop UX & Strict ESLint/Hooks Gate
* **Files:** `package.json`, `vite.config.ts`, `eslint.config.js`, `.gitignore`, `.github/workflows/deploy.yml`, `scripts/prerender.ts`, `server.ts`, `src/index.css`, `src/types.ts`, `src/lib/asr-og.ts`, `src/lib/asr-utils.ts`, `src/lib/asr-data.ts`, `src/lib/asr-data-compute.ts`, `src/lib/asr-snapshot.ts`, `src/lib/route-preload.ts`, `src/hooks/useASRData.ts`, `src/store/useAppStore.ts`, `src/store/useDataStore.ts`, `src/components/common/ASRNavDock.tsx`, `src/components/common/ASRBottomSheet.tsx`, `src/components/common/ASRLiveTicker.tsx`, `src/components/common/ASRHeader.tsx`, `src/components/common/ASRGlobalSearch.tsx`, `src/components/common/ASRSubmitModal.tsx`, `src/components/views/home/HomeHero.tsx`, `src/components/views/MapSkillsView.tsx`, `src/components/ASRMap.tsx`, `src/components/inspector/ASRRatingSimulator.tsx`, `src/components/inspector/ASRCompareDrawer.tsx`, `src/components/inspector/PlayerDetails.tsx`, `src/components/inspector/SkillDetails.tsx`
* **Change:** Removed `motion`/`motion/react` & `react-is` entirely in favor of GPU-composited CSS (`linear()` spring nav pill, native pointer-events draggable bottom sheet with 6px activation slop & velocity snap, CSS `translate3d` marquee ticker with `ResizeObserver` & `prefers-reduced-motion` scrollable fallback); added persistent `.cache/og-backdrops` disk cache with PNG/JPEG magic-byte validation, 10-min `401/403` circuit breaker, orphan pruning, `actions/cache@v4` CI save, `npm ci || npm install` CI fallback, and prerendered `dist/404.html` (`noindex`); fixed two-phase directory→full snapshot hydration, precomputed player `cities`/`countries` for WOF directory fallback, auto-hydrated Compare & Pinned players in directory mode, and routed all smooth scroll through `prefers-reduced-motion`-aware helpers; shipped Home hero CTAs, 1-tap Simulator→Map `?minLvl=` jump, inline map pin `+X.XX` rating-delta hover badge, contextual 1-tap Skool audit post template copy, cross-app Player passport links, speculative route-chunk preloading, and strict `eslint-plugin-react-hooks` + `no-explicit-any` linting across `src/`, `server.ts`, and `scripts/prerender.ts`.
* **Applies To:** `apexspeedrun`, `apexparkourworld`, `APEX-MOVEMENT-CO`

### [SKILL-010] 2026-11-29 — CI Hero Video Hydration & Multi-Tier Video/Poster Fallback
* **Files:** `.gitignore`, `.github/workflows/deploy.yml`, `src/components/views/home/HomeHero.tsx`, `src/lib/__tests__/asr-core.test.ts`
* **Change:** Removed blanket `*.mp4` rule from `.gitignore`, added a CI build step in `deploy.yml` to hydrate self-hosted hero MP4s into `public/` when binary MP4s are skipped by AI Studio's GitHub sync, added per-video remote fallback + `.webp` poster fallback (instead of stretched brand logo) + imperative `video.muted = true` sync + single-video `loop` handling in `HomeHero.tsx`, and added a Vitest guard verifying hero posters and remote fallbacks stay wired.
* **Applies To:** `apexspeedrun`, `apexparkourworld`, `APEX-MOVEMENT-CO`

### [SKILL-009] 2026-11-29 — Pre-Compressed Wire Snapshots, Self-Hosted Hero Media, Map Hover Tooltips, Rating Simulator & HOF Country Medals
* **Files:** `vite.config.ts`, `server.ts`, `src/meta-injector.ts`, `src/lib/asr-snapshot.ts`, `src/lib/asr-og.ts`, `src/lib/server-utils.ts`, `src/lib/geo-utils.ts`, `src/lib/annotator-utils.ts`, `src/components/views/home/HomeHero.tsx`, `src/components/views/home/featuredOverrides.ts`, `src/components/views/ASRVideoAnnotator.tsx`, `src/components/ASRMap.tsx`, `src/components/views/MapSkillsView.tsx`, `src/components/inspector/ASRRatingSimulator.tsx`, `src/components/inspector/ASRCompareDrawer.tsx`, `src/components/inspector/RegionDetails.tsx`, `src/components/inspector/PlayerDetails.tsx`, `src/components/views/ASRWallOfFame.tsx`, `src/components/common/ASRGlobalSearch.tsx`
* **Change:** Pre-compressed full & directory snapshot buffers once per refresh with compact `dehydrateSnapshot`/`hydrateSnapshot` wire format and `.br`/`.gz` static sidecar serving; self-hosted hero MP4s + `.webp` posters with `IntersectionObserver`, `visibilitychange`, live `prefers-reduced-motion`, and `sessionStorage` sequential cycling; replaced annotator Node export stub with a real `execFileSync` + `ffprobe`/`ffmpeg` + `@resvg/resvg-js` HD render script generator + `30/60 FPS` toggle & timer cleanup; added desktop map pin hover tooltips, 4th `SENT` filter chip, `VIEW ON MAP` CTAs, interactive Top-10 Rating & Rank Simulator, HOF sortable Country Medal Table, overlap-aware Compare rival suggestions, declarative `featuredOverrides.ts`, precomputed `searchLocations`, and extracted `server-utils.ts`/`geo-utils.ts`/`OgImageCache`.
* **Applies To:** `apexspeedrun` (v2 back-port of `SPEED-011` + Top-10 simulator & `execFileSync` annotator pipeline), `apexparkourworld`, `APEX-MOVEMENT-CO`

### [SKILL-008] 2026-11-29 — Mapbox `style.load` Stale-Closure Fix, Compact `APEX APPS` Switcher & Edge-to-Edge Ticker
* **Files:** `src/components/ASRMap.tsx`, `src/components/common/ASRHeader.tsx`, `src/components/common/ASRLiveTicker.tsx`
* **Change:** Routed `map.on("style.load")` through a ref (`setupSourcesAndLayersRef`) so switching between light/dark/satellite map styles never paints stale initial-theme cluster fills, count labels, pin strokes, selection halos, or atmosphere fog; synced user-location puck dark class on theme toggle; renamed `APEX ECOSYSTEM` menu header to `APEX APPS` with compact single-line rows (no subtitles); removed the left `LIVE SENDS` ticker cap for a full-width edge-masked ticker.
* **Applies To:** `apexspeedrun`, `apexparkourworld`, `APEX-MOVEMENT-CO`

### [SKILL-007] 2026-11-29 — Solo y=0 Header, Hero-Seam Broadcast Live Ticker & Smart Hero Scroll Threshold
* **Files:** `src/App.tsx`, `src/components/common/ASRHeader.tsx`, `src/components/common/ASRLiveTicker.tsx`, `src/components/views/HomeView.tsx`, `src/components/views/home/HomeHero.tsx`, `src/components/views/home/HomeKpiGrid.tsx`
* **Change:** Kept `ASRHeader` solo at `top: 0` on every route (borderless gradient over dark hero, switching only once scroll clears hero height instead of at 40px), moved `ASRLiveTicker` to a non-sticky full-bleed strip flush at the bottom edge of `HomeHero` (`100dvh - 40px` on desktop, below `100dvh` hero on mobile to clear `ASRNavDock`) with tier-colored `LVL` badges and keyboard-focus pause, added reduced-motion hero video handling, and fixed the 404 Return Home link.
* **Applies To:** `apexspeedrun` (v2 back-port of `SPEED-010` ticker placement)

### [SKILL-006] 2026-11-29 — Unified 4-App Ecosystem Chrome, Shared OG Renderer, CI Quality Gate & Annotator Utilities
* **Files:** `index.html`, `src/index.css`, `src/App.tsx`, `src/components/common/ASRHeader.tsx`, `src/components/common/ASRLiveTicker.tsx`, `src/components/common/ASRFooter.tsx`, `src/components/common/ASRBaseModal.tsx`, `src/lib/asr-og.ts`, `src/lib/asr-seo.ts`, `src/lib/annotator-utils.ts`, `scripts/prerender.ts`, `server.ts`, `vite.config.ts`, `.github/workflows/deploy.yml`, `.gitignore`
* **Change:** Consolidated Satori+Resvg OG card generation (restoring Mapbox attribution on static prerendered cards), shipped `robots.txt` + `sitemap.xml` (both static prerender and Express routes) + `og:image:alt`/`twitter:image:alt`, stacked `ASRHeader` above `ASRLiveTicker` with shared `overDarkHero` frosted chrome and full 4-app keyboard-navigable switcher, added pre-paint `?theme=` handoff + cross-tab storage sync + `#asr-theme-color` meta, extracted `annotator-utils.ts` with Vitest coverage, enforced `typecheck && lint && test` in CI, and added `public/assets/aistudio/` hygiene guards.
* **Applies To:** `apexspeedrun`, `apexparkourworld`, `APEX-MOVEMENT-CO`

### [SKILL-005] 2026-11-28 — PWA Install Prompt, Offline Banner & Shared Modal Behavior Hooks
* **Files:** `src/components/common/PWAInstallButton.tsx`, `src/components/common/OfflineIndicator.tsx`, `src/components/common/ASRModalShell.tsx`, `src/hooks/usePWAInstall.ts`, `src/hooks/useOnlineStatus.ts`, `src/hooks/useModalBehavior.ts`
* **Change:** Dedicated PWA install CTA, live offline status banner, unified modal shell, and reusable modal scroll-lock/escape/history hook.
* **Applies To:** `apexspeedrun` (`apexparkourworld` already has equivalents; `N/A` for `APEX-MOVEMENT-CO`)

### [SKILL-004] 2026-11-28 — Cross-App Sync Ledger & SHA-Pinned Raw Fetch Protocol
* **Files:** `AGENTS.md`, `UPGRADES.md`
* **Change:** Established per-repo `UPGRADES.md` ledger + `git ls-remote` SHA-pinned `raw.githubusercontent.com` cross-referencing rules to bypass GitHub REST API rate limits and 5-minute raw CDN caching.
* **Applies To:** `apexspeedrun`, `apexparkourworld`, `APEX-MOVEMENT-CO`

### [SKILL-003] 2026-11-28 — Non-Blocking Tab/Filter Transitions with URL Sync
* **Files:** `src/components/inspector/PlayerDetails.tsx`, `src/components/inspector/SkillDetails.tsx`, `src/components/views/RankingsView.tsx`
* **Change:** Separated immediate active-tab highlight state (`uiTab`/`uiMode`) from heavy list swaps wrapped in `React.startTransition` (`contentTab`/`contentMode`), synced to `useSearchParams` with `{ replace: true, preventScrollReset: true }`.
* **Applies To:** `apexspeedrun`, `apexparkourworld` (`N/A` for `APEX-MOVEMENT-CO`)

### [SKILL-002] 2026-11-28 — Static Route Prerendering & Core Math/SEO Test Suite
* **Files:** `scripts/prerender.ts`, `src/lib/__tests__/asr-core.test.ts`, `src/lib/__tests__/map-and-seo.test.ts`, `src/lib/__tests__/snapshot-and-filters.test.ts`
* **Change:** Added build-time static prerendering for SEO/social cards plus automated unit tests covering leaderboard math, snapshot caching, filters, and map/SEO helpers.
* **Applies To:** `apexspeedrun`, `apexparkourworld`, `APEX-MOVEMENT-CO`

### [SKILL-001] 2026-11-28 — Dual-Theme System & Mobile Ergonomics Baseline
* **Files:** `src/theme-context.ts`, `src/lib/asr-utils.ts`, `src/components/common/ASRBaseModal.tsx`, `src/components/common/ASRBottomSheet.tsx`, `src/components/common/ASRNavDock.tsx`
* **Change:** Full Light/Dark dual-theme discipline (`#030303` / `#FFFFFF`), thumb-reachable bottom dock/sheets, `>= 16px` input font sizes to block iOS Safari focus zoom, and lean list rows free of heavy `backdrop-blur`.
* **Applies To:** `apexspeedrun`, `apexparkourworld`, `APEX-MOVEMENT-CO`

---

## Synced / Skipped From Sister Apps

Track foreign IDs (`SPEED-###`, `APW-###`, `HQ-###`) here once ported (`[x]`) or intentionally skipped (`[N/A]`).

- [x] `SPEED-001` (2026-11-29) — Extracted `src/lib/annotator-utils.ts` + Vitest unit tests (`annotator-utils.test.ts`)
- [x] `SPEED-002` (2026-11-28) — Cross-app sync protocol installed
- [x] `SPEED-003` (2026-11-29) — Unified `index.html` pre-paint theme handoff (`?theme=` + `#asr-theme-color` + dual-theme splash) & cross-tab storage sync
- [x] `SPEED-004` (2026-11-29) — Already present in Skill Run (`ASRModalShell`, `useModalBehavior`, `OfflineIndicator`, `PWAInstallButton`, `ASRCompareDrawer`, `HomePinnedCard`)
- [x] `SPEED-005` (2026-11-29) — Already present in Skill Run (`ASRMap` Mapbox GL v3 3D globe + Upgrade Radar + `MapSkillsView`)
- [x] `SPEED-006` (2026-11-29) — Already present in Skill Run (full dual-theme + mobile ergonomics baseline)
- [x] `SPEED-007` (2026-11-29) — Already present in Skill Run (strict CSV/snapshot integrity guard + 404/noindex SSR/prerender)
- [x] `SPEED-008` (2026-11-29) — Already present in Skill Run (`server.ts` CSP script-hash injection, gzip/br compression, ETag 304, rate-limited `/api/proxy-sheet` & `/api/og.png`)
- [x] `SPEED-009` (2026-11-29) — Shared `src/lib/asr-og.ts`, `robots.txt` + `sitemap.xml` (prerender + Express), `og:image:alt`/`twitter:image:alt`, `npm run typecheck`, CI quality gate, and `vite.config.ts` Workbox runtimeCaching/optimizeDeps
- [x] `SPEED-010` (2026-11-29) — Flipped sticky stack to `ASRHeader` above `ASRLiveTicker`, 4-app keyboard-navigable switcher, `overDarkHero` frosted chrome, skip-to-content link, `>= 44px` header/modal touch targets, and removed stray blue accents
- [x] `SPEED-011` (2026-11-29) — Adopted pre-compressed wire snapshots + `.br`/`.gz` static sidecars, self-hosted hero video/posters, real Node+FFmpeg+Resvg HD annotator pipeline, desktop map pin hover tooltip + 4th `SENT` filter + `VIEW ON MAP` CTAs, interactive Rating & Rank Simulator, HOF Country Medal Table, overlap-aware Compare suggestions, `featuredOverrides.ts`, `server-utils.ts`, `geo-utils.ts`, and `OgImageCache`
- [x] `SPEED-012` (2026-11-30) — Ported true wire-snapshot dehydration stripping 19 derived arrays + `VITE_STATIC_DEPLOY` circuit breaker, Web Worker timeout/main-thread fallback, `buildApwEntityPath()`, `computeActivityStreaks()`, Compare→Map deep links, WebP OG validation + path confinement + Twemoji dedup, `MAPBOX_SERVER_TOKEN`/`MAPBOX_OG_STYLE`, and strict zero-`eslint-disable` / `no-unused-vars: error` lint
- [x] `SPEED-013` (2026-11-30) — Aligned Network Mission to 4 ecosystem targets (`100` countries, `1,000` players, `1,000` challenges, `10,000` sends) in `HomeKpiGrid`, `ASRFooter`, and `AGENTS.md`; added unranked pinned-player `QUALIFY: X/3` progress strip on Map and `SENT`/`UNSENT`/`+delta` map hover badges
- [N/A] `SPEED-014` (2026-11-30) — Rules Video Studio / `mediabunny` export is Speed Run specific; video annotator intentionally removed from Apex Skill Run
- [N/A] `SPEED-015` (2026-11-30) — Video annotator enhancements are Speed Run specific; video annotator intentionally removed from Apex Skill Run
- [x] `SPEED-016` (2026-11-30) — Fixed CSP-blocked Google Fonts `onload`, added base `WebApplication` JSON-LD, true `NotFoundView` (`noindex, nofollow`) + `isKnownAppRoute()`, pure-CSS 5-col `ASRNavDock` pill, primitive `ASRHeader` entity props, direct `dist/assets/aistudio` prerender pruning, and `[ ! -s ]` + run-attempt OG cache key in `deploy.yml`
- [x] `APW-001` (2026-11-29) — Already present in Skill Run (`dataWorker` off-thread compute + precomputed flat rankings)
- [N/A] `APW-002` (2026-11-29) — Skill Run retains high-density virtualized `ASRDataTable` / `ASRRankList` architecture rather than APW's custom grid rows
- [x] `APW-003` (2026-11-29) — Already present in Skill Run (Mapbox GL v3 native markers, clustering, and Upgrade Radar)
- [x] `APW-004` (2026-11-28) — Cross-app sync protocol installed
- [x] `APW-005` (2026-11-29) — Ecosystem contract alignment (`CONFIG.LINKS.APW` + `HQ`), `public/assets/aistudio/` `.gitignore` + Workbox `globIgnores` + Vitest hygiene guard, and CI quality gate
- [x] `APW-006` (2026-11-29) — Replaced `motion/react` nav dock with CSS `linear()` spring pill, optimistic tab highlight + `startTransition`, GPU `scale(0.92)` compact dock, and speculative `preloadRouteChunk`
- [x] `APW-007` (2026-11-29) — Upgraded `ASRBottomSheet` to native Pointer Events drag with 6px slop, direct DOM `translate3d`, velocity snap, and scroll passthrough; fixed modal animation fill-mode to `backwards`; removed `motion` & `react-is`
- [x] `APW-008` (2026-11-29) — Added `prefers-reduced-motion`-aware `scrollToTopSmooth`/`scrollIntoViewSmooth`, keyboard-only `ASRGlobalSearch` scrollIntoView, `pointerdown` outside-click in `ASRHeader`, and `eslint-plugin-react-hooks` + `no-explicit-any` CI gate
- [x] `APW-009` (2026-11-29) — Added `dist/404.html` static prerender with `noindex, nofollow` and gated GA4 debug logging behind `import.meta.env.DEV`
- [x] `APW-010` (2026-11-29) — Added `npm ci || npm install` lockfile-drift fallback in `.github/workflows/deploy.yml`
- [x] `APW-011` (2026-11-29) — Added `.cache/og-backdrops` persistent disk cache, PNG/JPEG magic-byte check, 401/403 circuit breaker, orphan pruning, and `actions/cache@v4` CI step
- [x] `APW-012` (2026-11-30) — Adopted pure-CSS `ASRNavDock` pill (zero layout thrash), `NotFoundView` `noindex` client 404, and primitive `ASRHeader` props
- [N/A] `APW-013` (2026-11-30) — Skill Run retains canonical Men/Women divisions per `AGENTS.md`
- [x] `APW-014` (2026-11-30) — Adopted `buildApwEntityPath()` cross-app routing helper, `MAPBOX_OG_STYLE` env override, and WebP OG validation
- [x] `APW-015` (2026-11-30) — Audited and adopted stretched pinned-athlete card with `44×44` unpin `X`, pinned-athlete Map strip, zero-re-render swipe-to-dismiss sheet hook (`useSwipeSheet`), canonical `/` Home route (`301` `/home` -> `/`), legal accessible spotlight card semantics, and `>= 44px` touch-target sweep
- [x] `APW-016` (2026-11-30) — Ported persistent `.cache/og-flags` Twemoji SVG cache + CI `actions/cache@v4`, fixed `buildApwEntityPath` to exact live APW routes (`players/:slug`, `setters/:slug`, `map?q=&track=skill`, `map?city=/country=`), added `/api/health` detail-API & degraded-fallback telemetry, and removed global `touchstart` `navigator.vibrate(2)`
- [x] `HQ-001` (2026-11-29) — Adopted `scroll-padding-top`, `text-wrap: balance/pretty`, dual-theme `html` root background, and `>= 44px` touch targets
- [x] `HQ-002` (2026-11-28) — Cross-app sync protocol & `APEX_ECOSYSTEM.md` anchor active
- [x] `HQ-003` (2026-11-29) — Full 4-app switcher & footer links (`APEX MOVEMENT` + `APEX PARKOUR WORLD` + `APEX SPEED RUN`) with `?theme=` handoff
- [x] `HQ-004` (2026-11-29) — Pre-paint `?theme=` handoff + `#asr-theme-color` + `robots.txt` + `og:image:alt`/`twitter:image:alt`
- [x] `HQ-005` (2026-11-29) — `public/assets/aistudio/` `.gitignore`, Workbox `globIgnores`, and Vitest hygiene guard active
- [x] `HQ-006` (2026-11-29) — Replaced rAF `scrollLeft` loop in `ASRLiveTicker` with GPU CSS `translate3d` marquee + `ResizeObserver` + `prefers-reduced-motion` scrollable fallback
- [x] `HQ-007` (2026-11-29) — Added declarative `<h1>` + primary/secondary CTAs in `HomeHero` and removed dead Leaflet/Speed-Run CSS in `src/index.css` (static `sync-ecosystem-stats.ts` not applicable since Skill Run reads live sheets)
