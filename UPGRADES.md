# APEX SKILL RUN — Transferable Upgrades Ledger

This ledger tracks **transferable** UI, UX, performance, accessibility, and infrastructure upgrades built in **APEX SKILL RUN** (`SKILL-###`) so sister Apex repos (`apexspeedrun`, `apexparkourworld`, `APEX-MOVEMENT-CO`) can inspect, port, and improve upon them.

Keep entries concise (4–6 lines). Do **not** log Skill-Run-only scoring math or content changes here.

---

## Shipped Here (Available for Sister Apps)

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

Track foreign IDs (`SPEED-###`, `APW-###`, `HQ-###`) here once ported or intentionally skipped.

<!-- Example:
- [x] `APW-001` (2026-12-01) — Ported `/api/snapshot` ETag + `localforage` hydration (v2 improvement logged in `SKILL-005`)
- [N/A] `HQ-001` (2026-12-01) — Static cohort banner config; Skill Run uses live sheet data
-->
