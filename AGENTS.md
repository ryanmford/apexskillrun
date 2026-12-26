# APEX SKILL RUN — AI Assistant Guidelines

This file (`AGENTS.md`) is the permanent architectural, mathematical, and editorial constitution for **APEX SKILL RUN**. Read and enforce these rules on every turn.

## 1. Core Directive
* **Guide, Don't Override:** Use these rules to govern new features, bug fixes, and copywriting. Do not refactor working architecture or UI patterns unless explicitly instructed.
* **The "Low-Lift" Engineering Doctrine:** Never over-engineer. Favor flat precomputed arrays, deterministic seeds, static config constants, Google Sheets CSV caching, and direct external links over complex backend infrastructure. Do not fix what isn't broken.

## 2. Canonical Terminology (UI Copy vs. Code Identifiers)
The codebase migrated its user-facing vocabulary from "Skills/Runs" to **"Challenges/Sends"**, while retaining legacy TypeScript identifiers internally. Never leak legacy internal terms into the UI.

| Concept | Mandatory User-Facing UI Copy | Internal Code Identifiers (Keep As-Is) |
| :--- | :--- | :--- |
| **The Course / Obstacle** | **CHALLENGE** / **CHALLENGES** | `SkillData`, `masterSkillList`, `cMet`, `SkillDetails.tsx` |
| **A Verified Completion** | **SEND** / **SENDS** / **1ST SENDS** | `sends`, `skillRunsHistory`, `allRuns`, `totalAllTimeRuns` |
| **A Competitor** | **PLAYER** / **PLAYERS** (`MEN` / `WOMEN`) | `PlayerProfile`, `athleteMetadata`, `atMet`, `pKey` |
| **Course Creator** | **SETTER** (`SETS`, `LEADS`, `ASSISTS`) | `SetterProfile`, `setterMet`, `settersWithImpact` |
| **Challenge Difficulty** | **LEVEL** (`LVL 1` – `LVL 100`) | `points`, `skillPoints`, `difficulty`, `SKILL_RATING_TIERS` |
| **Active Divisions** | **ALL-TIME**, **2026** | `all-time` (`AT`), `2026` (`season26`) |

## 3. Brand Voice & Editorial Philosophy
* **Brand Name:** Always spell as **APEX SKILL RUN**, Apex Skill Run, or **ASR**.
* **Tone & Perspective:** Direct. Declarative. Minimalist. Treat the user as smart. Use "you" heavily. Avoid "I" or "we". Speak to the user, not about yourself.
* **Structure & Punctuation:** Write in short sentences and paragraphs (1–3 sentences max). Use line breaks instead of commas. Land punchlines on strong, short nouns.
* **Rhetorical Patterns:** Use clear contrasts (theory vs. practice, default vs. design) and parallel structures. State uncomfortable truths directly.
* **Banned Language:** NO jargon, NO clichés, and NO cheesy marketing language.
* **Philosophical Pillars (For Copy & Onboarding):**
  * **DeSport & DeSci:** Open-source, permissionless skill parkour league. Everybody owns the map. Anyone can start anytime.
  * **Pass or Fail:** You versus the challenge. Complete it cleanly on video or it doesn't count.
  * **Surface Literacy (Textures & Interfaces):** Challenge complexity is governed by friction changes (Textures) and tactile manipulations (Interfaces), not just sheer distance.
  * **Digital Landmarks & Ghost Setting:** ASR operates outdoors in public spaces using permanent, exact urban geometry—never physical tape or paint. Operate invisibly with "Professional Boredom" rather than rebellious skater/punk tropes.
  * **The Mission:** Grow the grassroots network to 100 countries, 1,000 players, 1,000 challenges, and 10,000 sends. Always pull live counts from `kpiStats` in `useDataStore`.

## 4. Game Logic, Scoring & Leaderboard Math
All ranking and stat math lives in `src/lib/asr-data.ts`, `src/lib/asr-data-compute.ts`, and `src/lib/asr-utils.ts`. Never invent alternative formulas in UI components.

* **Challenge Level & 5-Tier Rating Scale (`1–100`):**
  * `1–19`: **ENTRY** (Emerald `#10b981`)
  * `20–39`: **CORE** (Sky `#0ea5e9`)
  * `40–59`: **SOLID** (Amber `#f59e0b`)
  * `60–79`: **HARD** (Rose `#f43f5e`)
  * `80–100`: **APEX** (Purple `#a855f7`)
  * `0 / Unset`: **UNRATED** (Zinc `#a1a1aa`)
* **Qualification Gate (`isQualifiedAthlete`):** A player must send **10+ unique Challenges** (`challenges >= 10`) in a division to earn a numerical rank. Players with `< 10` unique challenges receive `"UR"` (Unranked) and appear below the `"SEND 10+ CHALLENGES TO GET RANKED"` divider.
* **Player Points (`pts`):** Sum of `skillPoints` (`1–100`) across all unique Challenges sent by the player in that division.
* **Player Rating (`rating` — Top-10 Mean):** Average `skillPoints` across the player's **Top 10 highest-rated unique Challenges** sent in that division (`top10TotalPts / top10Count`, where `top10Count = Math.min(uniqueRatedChallenges, 10)`). Ranked players (`10+` unique challenges) divide by `10` (so sending an easier 11th+ challenge never lowers their rating), while unranked (`"UR"`, `< 10` unique challenges) players receive their true mean across sent rated challenges without artificial zero-slot dilution and remain gated below the `"SEND 10+ CHALLENGES TO GET RANKED"` divider.
* **Player Leaderboard Tiebreaker Hierarchy (`sortAthletesWithTiebreakers`):**
  1. Higher `rating` (Top-10 mean, `1e-6` epsilon)
  2. Higher total `pts`
  3. Higher total `sends`
  4. Earlier `latestRunDate` (chronological priority)
* **Challenge Send Ordering & Repeater Consensus (`computeRecords`, `asr-data.ts`, `SkillDetails.tsx`):**
  * Verified sends on a Challenge are ordered chronologically (`compareChronologicalSends`: `dateA - dateB`, then `LIVE FEED` insertion order `feedOrderDesc`), with undated legacy sends placed below dated sends, and alphabetical name tiebreaker.
  * **First Send Protection (`buildFirstSendsMap`):** If a Challenge contains undated legacy sends, a later dated send must never claim `"1st Send"` credit.
  * **Repeater Grade Consensus (`computeConsensusChallengeLvl`):** Optional repeater `feltLvl` (`1–100`) votes are deduplicated to 1 vote per unique verified player per challenge, clamped within `±15` LVL of the official assigned `points`, and aggregated via Bayesian shrinkage (prior weight `2` on the official LVL) into `consensusLvl` and `gradeVotesCount`.
* **Setter Impact & Certification Levels (`getSetterLevel`):**
  * **Impact:** Sum of unique verified senders per authored Challenge where the setter is credited as Lead or Assist.
  * **Level 1 Badge:** `sets >= 10` AND `impact >= 50`
  * **Level 2 Badge:** `sets >= 50` AND `impact >= 300`
  * **Level 3 Badge:** `sets >= 300` AND `impact >= 3000`
* **Contribution Coins (`🪙 contributionScore`):**
  * Real-time formula: `(sends * 0.1) + (leads * 0.2) + (assists * 0.1)`.
* **Decimal Precision Rules:**
  * Format continuous and composite metrics (`rating`, `pts`, `contributionScore`, and user distance in `KM`) to **EXACTLY 2 decimal places** (`.toFixed(2)`). (The stat simulator tool is the sole exception and may use 3 decimal places).
  * Format discrete counts (`sends`, `1st sends`, `challenges`, `sets`, `leads`, `assists`, `impact`, `films`, Challenge `LVL 1–100`, and Challenge `length`/`elevation` in meters) as **integers**.

## 5. Ecosystem Flywheels, Attribution & Verification
* **Verification & Video Proof:** Self-officiated and community-audited via the **Apex Skool** community (`CONFIG.SKOOL_LINK`). High-quality raw video proof (4K, 24–60fps preferred) is mandatory; obstructed angles or poor quality are rejected.
* **Demo Video Fallback:** A Challenge's `DEMO` button prioritizes the earliest dated verified send video (`firstRunVideoUrl`) and falls back to `meta.demoVideo`.
* **Micro-Narratives & Attribution:** Always credit Players, Lead Setters, Assistant Setters, Filmers (`films`), Home Gyms (`gyms`), and Teams (`teams`). Exclude `"UNAFFILIATED"` and placeholder/interim entries (`isPlaceholderPlayer`) from official rankings and counts.
* **Ecosystem Profile Promo & Commercialization Policy (`src/lib/promo-policy.ts`, `CompactPromoFooter`, `AdoptChallengeStrip`, `ASRPatronPill`):**
  * **Personal Profiles (`scope="player"` — Players & Setters):** Strictly **FREE-ONLY** promos (`Submit a Send`, `Set a Challenge`, `Apex Parkour Skool`, `Apex Substack`). Never render paid programs, challenge sponsorships, gym ads, or merch on personal profiles. Preserve compact inline `Apex Speed Run` & `Apex Parkour World` identity rows in Bio.
  * **Challenges (`scope="challenge"`):** Primary commercial surface. Unsponsored challenges render a slim `AdoptChallengeStrip` plus 1 rotated `CompactPromoFooter`; already-sponsored challenges render their top flat `ASRPatronPill` plus 1 rotated `CompactPromoFooter` (deduplicating `apw` beneath the permanent APW spot link, and omitting `Submit` unless `sendCount <= 2` triggers a `3×` `Claim 1st Send` / `Log a Send` prompt).
  * **Pages & Community Entities (`scope="page"` — Home, Rankings, HOF, Gyms/Teams, Regions):** Strictly 1 unseen-first rotated `CompactPromoFooter` across commercial + ecosystem + free offers (`Apex Denver` geo-targeted to Colorado/US + 150km GPS radius, `3×` CO weight, self-excluded on Apex Denver's own profile; `Apex Method Mentorship` `3×` weighted on Gyms; `4×` `Set a Challenge` callout on 0-challenge Regions; automatic `utm_source=apexskillrun` on all outbound HTTP links; standardized `Apex Movement CO` branding).
* **Footwear Attribution & Filtering:**
  * Player bios display footwear (`vitals.shoe`) as non-commercial plain text (consistent with the strict free-only personal-profile policy; never inject outbound affiliate links on personal profiles).
  * Footwear brands must always be excluded from Team leaderboards via `isFootwearTeam()` in `src/lib/asr-data.ts`.
* **Deterministic "Of The Day" Curation (`HomeView.tsx`):** Send of the Day, Player of the Day, and Challenge of the Day are deterministically seeded by the `America/Denver` calendar date. Challenges of the Day must have at least 1 real Men's send and 1 real Women's send.

## 6. Metadata & Challenge Conventions
* **Standardized Geography:** Use strict geographic naming hierarchy (`fixCountryEntity`, `getContinentData`, `formatLocation`). Group stats and filtering logically by Continent, Country, and City.
* **Challenge Profile Schema (`SET_LIST_MAPPING`):** Every Challenge profile captures `name` (uppercase normalized), `points` (`LVL 1–100`), `length` (`m`), `elevation` (`+/- m`), `type`, `dateSet`, `city`, `stateProv`, `country`, `flag`, `coordinates` (`lat, lng`), `demoVideo`, `leadSetters`, `assistantsetters`, `sponsorName`, `sponsorLink`, `notes`, and division flags (`isAllTimeSkill`, `is2026Skill`, `isOpenSkill`).

## 7. Design, Dual-Theme & Mobile Ergonomics
* **Mobile-First Ergonomics:** Navigation is anchored to thumb-reachable bottom controls (`ASRNavDock`, `ASRBottomSheet`, `ASRBaseModal`). Desktop is a widescreen expansion of mobile.
* **iOS Safari Zoom Prevention & 4-Zone Touch Policy (`useTouchZoomPolicy`, `VideoPinchZoomStage`):**
  * Never add `user-scalable=no` or `maximum-scale=1` to `<meta name="viewport">` (ignored by iOS WebKit since iOS 10, fails WCAG 1.4.4 / Lighthouse Accessibility, and hurts outdoor stat-table legibility) and never use font sizes smaller than `16px` (`text-base` / `text-[16px]`) on `<input>`, `<textarea>`, or `<select>` elements.
  * **Zone 1 (Locked Chrome):** Fixed bars, modal headers/footers/backdrops/handles, and floating map overlays (`ASRHeader`, `ASRNavDock`, `MobilePinPreviewCard`) use `touch-none` + `data-asr-no-page-zoom="true"`.
  * **Zone 2 (Spatial Map Canvas):** `#asr-map-container`, `SpotPinPicker`, and `/challenges` (`html[data-map-route="true"]` without `data-modal-lock`) block WebKit `visualViewport` page-zoom so pinches strictly zoom Mapbox GL.
  * **Zone 3 (Lists, Rankings & Inspector Bodies):** Interactive controls default to `touch-action: manipulation` inside `@layer base` (so `@layer utilities` `touch-none` overrides cleanly in Tailwind v4) while preserving accessibility pinch-zoom on stat views.
  * **Zone 4 (Video Proof Inspection):** Direct `<video>` players (`ASRVideoModal` & `LocalVideoLightbox`) wrap inside `<VideoPinchZoomStage>` for sticky `1x–4x` focal-point pinch-zoom & pan alongside `0.5x` slow-mo, while cross-origin `<iframe>` embeds lock surrounding chrome with `touch-none`.
* **Dual-Theme Discipline (`"light" | "dark"`):**
  * The app supports both Dark (`#030303` / `#050505`, white text, `border-white/5`) and Light (`#FFFFFF` / `#FAFAFA`, `text-zinc-900`, `border-black/5`) themes via `ThemeContext` and `THEME` in `src/lib/asr-utils.ts`.
  * Always support both themes when styling components; never hardcode dark-only backgrounds or text colors outside of full-bleed video overlays.
* **Ecosystem Brand Accents (`APEX_ECOSYSTEM.md` `[HQ-015]`–`[HQ-016]`):**
  * **Apex Skill Run** primary brand & UI chrome accent: **Electric Blue** (`#3b82f6`, dark highlight `#60a5fa`, light accessible `#1d4ed8`, Tailwind `blue-*`).
  * Cross-app references use **Flame Orange** (`#f4792f`, dark highlight `#f99b52`, light accessible `#d65317`) for **Apex Speed Run** and **Monochrome Obsidian / Platinum** (`white` / `zinc`) for **Apex Parkour World** / **Apex Movement**.
  * Strictly preserve **Purple** (`#a855f7` / `purple-*`) for the `80–100: APEX` tier in the 5-tier Challenge Rating Scale (§4) and `epic` collectible rarity.
* **Typography & Motion:** Use `font-display font-black uppercase` for headings/labels and `font-mono tabular-nums` for all numbers, ranks, and metrics. Animations (`AnimatedListView`, `CountUp`) must be fast, punchy, and precise.
* **States & Loading:** Never flash blank screens or raw unstyled text. Default to `Skeletons` during fetch cycles and `ASREmptyState` for empty/filtered-out results.
* **UI Complexity Control:** Keep atomic components (`ASRStandardButton`, `ASRNeonToggle`, `ASRStatCard`, list rows) lean. Avoid excessive nested layers or heavy `backdrop-blur` inside virtualized/repeated list rows (`ASRRankList`, `ASRDataTable`) to prevent mobile GPU lag.

## 8. Technical Architecture & Data Pipeline
* **Component Taxonomy:**
  * `/src/components/common`: Atomic UI, modals, headers, nav dock, skeletons.
  * `/src/components/inspector`: Entity readouts (`PlayerDetails`, `SkillDetails`, `TeamDetails`, `RegionDetails`, `VaultComponents`, simulators, charts).
  * `/src/components/list`: High-density rank lists and data tables (`ASRRankList`, `ASRDataTable`).
  * `/src/components/views`: Root route screens (`HomeView`, `MapSkillsView`, `RankingsView`, `ASRWallOfFame`, `NotFoundView`).
* **Off-Thread Data Pipeline (`Google Sheets -> dataWorker -> useDataStore`):**
  * Live data is fetched from 4 Google Sheet GIDs (`MENS`, `WOMENS`, `LIVE`, `SETS`) with `/api/proxy-sheet` fallback (`server.ts`) and cached locally under `CONFIG.SNAPSHOT_KEY`.
  * `computeAllState` (`src/lib/asr-data-compute.ts`) runs inside `src/workers/dataWorker.ts` to precompute flat, tie-aware arrays (`playerList_M_AT`, `skillList_AT`, `teamList_gyms_AT`, `skillRecords_M_AT`, etc.) stored in `useDataStore`.
  * Read from `useDataStore` and `useAppStore` (`src/store/useAppStore.ts`). Do not duplicate global state locally or recompute leaderboard rankings on the main thread during render.
* **Non-Blocking Tab & Filter Transitions:**
  * In inspectors and views, drive active tab/pill highlights from immediate local state (`uiTab`, `uiMode`) while wrapping heavy list switches in `React.startTransition` (`contentTab`, `contentMode`) and syncing URL query parameters (`useSearchParams` with `{ replace: true, preventScrollReset: true }`).

## 9. Apex Ecosystem & Cross-App Sync Protocol
**APEX SKILL RUN** is one of four sister apps in the Apex Ecosystem. Keep brand feel, UI ergonomics, performance standards, and bug fixes converging upward across all four repos while strictly preserving each app's domain boundaries.

* **The 4 Public Sister Repositories & Ledger ID Prefixes:**
  * `SKILL` — **Apex Skill Run** (`https://github.com/ryanmford/apexskillrun`) — *This repo*
  * `SPEED` — **Apex Speed Run** (`https://github.com/ryanmford/apexspeedrun`)
  * `APW` — **Apex Parkour World** (`https://github.com/ryanmford/apexparkourworld`)
  * `HQ` — **Apex Movement / HQ** (`https://github.com/ryanmford/APEX-MOVEMENT-CO`)
* **Shared Ecosystem Constitution (Single Anchor):**
  * `https://raw.githubusercontent.com/ryanmford/APEX-MOVEMENT-CO/main/APEX_ECOSYSTEM.md`
* **How to Read Sister Repos (Fast, Zero Rate-Limit, Zero Stale Cache):**
  * Resolve live `main` commit SHAs via `git ls-remote --heads https://github.com/ryanmford/<repo>.git`, then fetch exact files from `https://raw.githubusercontent.com/ryanmford/<repo>/<SHA>/<path>`.
  * For deep commit-history audits (catching unlogged fixes), use a shallow sparse/no-checkout `git clone --depth 15` into `/tmp`.
  * **Never** rely on `search_web` for code parity and avoid heavy `api.github.com` loops (60 req/hr unauthenticated cap).
* **Trigger 1 — On-Demand Audit (`"apex sync check"` / `"cross-reference apex"`) or Before Major Shared-Primitive Refactors:**
  * Fetch `UPGRADES.md` from the 3 sister repos (and `APEX_ECOSYSTEM.md` from `APEX-MOVEMENT-CO` if needed).
  * Compare sister upgrade IDs (`SPEED-###`, `APW-###`, `HQ-###`) against local `/UPGRADES.md` (`## Synced / Skipped From Sister Apps`).
  * Report unported items prioritized by impact (bugs/perf > UX ergonomics > visual polish). Fetch only the exact source files listed for approved items.
* **Trigger 2 — Port-and-Elevate (Never Blindly Overwrite):**
  * Diff incoming sister code against local files so local fixes and domain rules are never regressed.
  * Never leak another app's domain terminology, scoring math, or accents into this repo.
  * If you improve a ported pattern further here, log a new `SKILL-###` entry noting it is a v2 back-port for sister apps.
  * Mark intentionally non-applicable sister items as `[N/A]` with a brief reason in local `/UPGRADES.md` so they are never re-suggested.
* **Trigger 3 — Auto-Log Transferable Wins on Ship:**
  * Whenever you complete a transferable bug fix, performance win, UX upgrade, or shared-component improvement in this repo, append a concise entry (`SKILL-###`) to `/UPGRADES.md` before finishing the turn so hitting Publish immediately exposes it to all sister apps.

