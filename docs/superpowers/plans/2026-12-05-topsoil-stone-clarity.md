# Topsoil vs. Stone Clarity (#823) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the "Topsoil vs. Stone" loop across the live Slice 2 Mine screen, Transport sheet, and unlock cards using Flemming's approved **Prototype A (Inline tags)** so players plainly see that each mine level yields raw pithead rock hauled either to the Stockyard as Stone (`1 rock → 1 stone`) or to its Refinery maker, with zero sim, economy, or save changes.

**Architecture:** Extend the existing pure-view / DOM split (`src/mine-view.ts` -> `src/mine-site.ts` + `src/mine.css`, `src/mine-level-view.ts` -> `src/mine-levels-site.ts` + `src/mine-row.ts`, `src/transport-view.ts`, and `src/frame-cards-words.ts`) without adding new panels, save fields, or vertical height on the Mine. Keep Slice 1 unit test fixtures (`!slice2Part1On()`) intact while applying the Slice 2 pithead/rock-to-Stone inline labels under `slice2Part1On()`.

**Tech Stack:** TypeScript, Vite, Vitest (`happy-dom` for DOM tests), Puppeteer visual check (`scripts/visual/frame.mjs`), `npm run play`, design tokens (`src/tokens.css`).

**Spec:** Issue `#823` shaped design comment (approved by Flemming, 5 Dec 2026), Flemming's pick of **A · Inline tags** on `prototypes/topsoil-stone/index.html`, and his **Option 1** copy approval during PR `#829` review (5 Dec 2026).

## Global Constraints

- Phone-only board `424×924` and `424×830`: zero page scroll, every visible button ≥ `48×48px` (`--target-min`), ≥ `8px` (`--target-gap`) between any two buttons, zero horizontally clipped text (`scrollWidth <= clientWidth + 1`).
- Strict CSS tokens in `src/*.css` (`npm run tokens`): no raw pixel sizes or raw hex/rgb colors — use `var(--art)`, `calc(var(--art) * N)`, `var(--frame-*)`, `var(--board-type-*)`.
- Function limits (`npm run functions`): every non-test function in `src/` ≤ 150 lines and cognitive complexity ≤ 15.
- Zero unused exports (`npm run knip`), zero cycles (`npm run cycles`).
- No save format change, no economy/sim change, no lab tuning change, keep **Topsoil** as Level 1's name (stratum sorting is `#825` for Later).
- Plain engineering copy: never "hands", "face", "by hand", "bottleneck", "limit", or "best buy", and no stale Slice 1 "bypass chute / spill" wording on live Slice 2 screens or cards.
- Shared module rule: extend `src/mine-view.ts`, `src/mine-site.ts`, `src/mine-level-view.ts`, `src/mine-levels-site.ts`, `src/mine-row.ts`, `src/mine.css`, `src/transport-view.ts`, and `src/frame-cards-words.ts` in place.
- Verification ladder (`.agents/rules/dad-friendly-work.md`): touched test files → `npm run gate -- fast` → `VISUAL_ONLY` sections + `npm run play` → `npm run gate -- full` + `npm run gate -- signoff` once on final PR commit.

## Review Focus

1. **Single-level Mine plate height and overflow:** Adding `.mine-level-feeds` inside `.mine-level` (`height: calc(var(--art) * 28)`) must fit both lines vertically and horizontally at `424×924` and `424×830` both before the Refinery opens (`Raw rock → Stone (1 rock → 1 stone at Stockyard)`) and after (`Raw rock → Stone (1:1) · Kilns (2→1 brick)`).
2. **Multi-level Drilling row inline tag clearance (`2` and `3` levels):** Reusing `.mine-stage-pile` on each level's Drilling row (`Rock → Stone · Kilns`, `Rock → Stone · Saws`, `Rock → Stone · Glass`) inside `.mine-level-rows .mine-stage` (`height: calc(var(--art) * 24)`) must not clip horizontally or vertically even when `.mine-stage-sum` is populated or wrapped.
3. **Single-level Hoisting pile line with `(full)` stall marker:** `Pithead rock → Stone: 500 of 500 (full)` / `Pithead rock → Stone/Kilns: 500 of 500 (full)` must not clip horizontally on `424px` when hoisting stalls on a full pithead.
4. **Transport sheet worst-case row width:** `Mine → Stockyard` with `1 rock → 1 stone` plus a status badge (`no driver` / `dest full`) and rate (`0/s`), and level-named source (`Topsoil pithead 120 rock` / `All pitheads 240 rock`) beside dest + vehicle share, must not clip horizontally at `424px`.
5. **Slice 1 unit test isolation & `levelHoppers` consumers:** Slice 1 tests (`!slice2Part1On()`) asserting `{ name: "Topsoil", rate: "0/s", lifted: 0 }` and `levelHoppers` consumers must remain green without leaking Slice 2 pithead copy into Slice 1 mode.

---

### Task 1: Mine Screen Inline Clarity (Single-Level & Multi-Level)

**Files:**

- Modify: `src/mine-view.ts`
- Modify: `src/mine-site.ts`
- Modify: `src/mine-level-view.ts`
- Modify: `src/mine-levels-site.ts`
- Modify: `src/mine-row.ts`
- Modify: `src/mine.css`
- Test: `src/mine-view.test.ts`
- Test: `src/mine-site.test.ts`
- Test: `src/mine-level-view.test.ts`
- Test: `src/transport-view.test.ts`

**Interfaces:**

- Produces in `src/mine-view.ts`:
  - `LevelPlate`: adds optional `readonly feeds?: string`.
  - Under `slice2Part1On()`, `levelPlate(mountain)` returns `rate: "${formatCompact(lifted)} rock/s"` and `feeds: stockyardOpen(mountain) ? "Raw rock → Stone (1:1) · Kilns (${makerTakes('kiln')}→1 brick)" : "Raw rock → Stone (1 rock → 1 stone at Stockyard)"`. Under `!slice2Part1On()`, returns the unchanged Slice 1 `{ name, rate: "${formatCompact(lifted)}/s", lifted }` without `feeds`.
  - Under `slice2Part1On()`, `rowPile(mountain, "lift")` labels the Topsoil pithead pile `"Pithead rock → Stone"` before the Refinery opens (`!stockyardOpen(mountain)`) and `"Pithead rock → Stone/Kilns"` once the Refinery is open (`stockyardOpen(mountain)`).
- Produces in `src/mine-level-view.ts`:
  - `levelFeedsNote(level: MineLevelId): string` returning `"Rock → Stone · Kilns"` (`topsoil`), `"Rock → Stone · Saws"` (`granite`), `"Rock → Stone · Glass"` (`crystal`).
- Produces in `src/mine-row.ts`:
  - `paintRow(parts, row, look)` accepts optional `readonly note?: string` in `look`; when `look.pile` is false and `look.note !== undefined`, paints `look.note` in `parts.pile` (without `full` styling) and includes it in `aria-label`.

- [ ] **Step 1: Write failing tests in `src/mine-view.test.ts`, `src/mine-site.test.ts`, and `src/mine-level-view.test.ts`**

Add tests pinning:

- `levelPlate(mountain)` under `slice2Part1`:
  - Fresh start (no Light Tower): `rate` ends with `rock/s`, `feeds` is `"Raw rock → Stone (1 rock → 1 stone at Stockyard)"`.
  - After Light Tower (`operational: ["lightTower"]`): `feeds` is `"Raw rock → Stone (1:1) · Kilns (2→1 brick)"` (and respects `recipe.kiln` factor).
  - Under Slice 1 (`fresh`): still returns `{ name: "Topsoil", rate: "0/s", lifted: 0 }` with no `feeds`.
- `stageRows(mountain)` Hoisting row pile under `slice2Part1`:
  - Pre-Refinery: `label` is `"Pithead rock → Stone"`.
  - Post-Refinery: `label` is `"Pithead rock → Stone/Kilns"`.
- `createMineSite` DOM under `slice2Part1`: paints `.mine-level-feeds` visibly with `plate.feeds`, and hides it under Slice 1.
- `levelFeedsNote`: `"topsoil"` -> `"Rock → Stone · Kilns"`, `"granite"` -> `"Rock → Stone · Saws"`, `"crystal"` -> `"Rock → Stone · Glass"`.
- `createLevelsSite` DOM under `slice2Part1`: each open level's Drilling row renders its `.mine-stage-pile` visibly with `levelFeedsNote(level)`, while Haulage hides `.mine-stage-pile`.

- [ ] **Step 2: Run targeted tests to verify RED**

Run: `npx vitest run src/mine-view.test.ts src/mine-site.test.ts src/mine-level-view.test.ts`
Expected: FAIL on missing `feeds`, missing `levelFeedsNote`, old `"Pithead rock"` label, and hidden `.mine-stage-pile`.

- [ ] **Step 3: Implement Mine clarity changes**

- `src/mine-view.ts`: import `makerTakes` from `./makers` and `stockyardOpen` from `./stockyard` (verify zero cycles). Update `LevelPlate`, `levelPlate`, and `rowPile` for `slice2Part1On()`.
- `src/mine-site.ts`: add `.mine-level-feeds` inside `.mine-level`, paint `plate.feeds` and hide when `plate.feeds === undefined`.
- `src/mine.css`: update `.mine-level` to vertical flex (`flex-direction: column; justify-content: center; gap: calc(var(--art) * 1);`) and add token-only `.mine-level-feeds` (with `[hidden] { display: none; }`). Ensure `.mine-level-rows .mine-stage` cleanly accommodates the 3rd quiet line on Drilling rows.
- `src/mine-level-view.ts`: export `levelFeedsNote(level: MineLevelId): string`.
- `src/mine-row.ts`: extend `paintRow` `look` with optional `note?: string` rendered into `parts.pile` when `!look.pile && look.note !== undefined`.
- `src/mine-levels-site.ts`: in `paintLevel`, when `slice2Part1On()` and `row.stage === "face"`, pass `note: levelFeedsNote(view.level)` to `paintRow`.

- [ ] **Step 4: Run targeted tests to verify GREEN**

Run: `npx vitest run src/mine-view.test.ts src/mine-site.test.ts src/mine-level-view.test.ts src/transport-view.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit Task 1**

```bash
git add src/mine-view.ts src/mine-site.ts src/mine-level-view.ts src/mine-levels-site.ts src/mine-row.ts src/mine.css src/mine-view.test.ts src/mine-site.test.ts src/mine-level-view.test.ts
git commit -m "Mine clarity: connect Topsoil and deeper rock to Stone and makers (#823)"
```

---

### Task 2: Transport Sheet Clarity, Unlock Card Cleanup, and Visual Checks

**Files:**

- Modify: `src/transport-view.ts`
- Modify: `src/frame-cards-words.ts`
- Modify: `src/transport-view.test.ts`
- Modify: `src/transport-sheet.test.ts`
- Modify: `src/frame-cards.test.ts`
- Modify: `scripts/visual/frame.mjs`

**Interfaces:**

- Produces in `src/transport-view.ts`:
  - `RUN_META.pitToStockyardStones`: `{ route: "Mine → Stockyard", good: "1 rock → 1 stone" }`.
  - `sourceLabel(mountain: Mountain, snap: RunSnapshot): string`:
    - `pitToStockyardStones`: `graniteOpen(mountain) ? "All pitheads ${held} rock" : "Topsoil pithead ${held} rock"`
    - `pitTopsoilToKilns`: `"Topsoil pithead ${held} rock"`
    - `pitGraniteToSaws`: `"Granite pithead ${held} rock"`
    - `pitCrystalToGlassworks`: `"Crystal pithead ${held} rock"`
    - Stockyard / Factory runs unchanged (`Stock ...`, `Factory ...`).
- Produces in `src/frame-cards-words.ts`:
  - `refineryOpens()`: `"New site: the refinery. A kiln makes 1 brick from ${makerTakes('kiln')} topsoil rock. Transport carries pithead rock to the kilns for brick, or to the stockyard as stone (1 rock → 1 stone). The stockyard holds a set amount of each good."`
  - `LEVEL_REACHED` paragraph 3: `"Topsoil rock goes to the kilns, Granite rock goes to the saws, and pithead rock from either level is hauled to the stockyard as stone."`
  - `CRYSTAL_REACHED` paragraph 3: `"Crystal rock goes to Glassworks in the refinery (with stone), or to the stockyard as stone."`

- [ ] **Step 1: Write failing tests in `src/transport-view.test.ts`, `src/transport-sheet.test.ts`, and `src/frame-cards.test.ts`**

Add assertions pinning:

- `transportSheetView`:
  - `pitToStockyardStones` row has `route: "Mine → Stockyard"`, `good: "1 rock → 1 stone"`, and `sourceText: "Topsoil pithead 90 rock"` (1-level) or `"All pitheads 200 rock"` (2+ levels).
  - `pitTopsoilToKilns` has `sourceText: "Topsoil pithead 100 rock"`, `pitGraniteToSaws` has `sourceText: "Granite pithead 100 rock"`, `pitCrystalToGlassworks` has `sourceText: "Crystal pithead 40 rock"`.
- `createTransportSheet`: DOM renders `"1 rock → 1 stone"` and `"Topsoil pithead 90 rock"` on the `pitToStockyardStones` run row.
- `refineryOpens()`, `LEVEL_REACHED`, `CRYSTAL_REACHED`: verify Topsoil rock → kilns / stone wording and zero stale bypass/spill/banned wording.

- [ ] **Step 2: Run targeted tests to verify RED**

Run: `npx vitest run src/transport-view.test.ts src/transport-sheet.test.ts src/frame-cards.test.ts`
Expected: FAIL on `"Stone"` vs `"1 rock → 1 stone"`, `"Pithead ..."` vs `"Topsoil pithead ... rock"`, and `refineryOpens` copy.

- [ ] **Step 3: Implement Transport, card copy, and visual check updates**

- `src/transport-view.ts`: update `RUN_META.pitToStockyardStones.good` and `sourceLabel(mountain, snap)` using `graniteOpen` from `./mine-levels`.
- `src/frame-cards-words.ts`: update `refineryOpens()`, `LEVEL_REACHED`, and `CRYSTAL_REACHED` wording.
- `scripts/visual/frame.mjs`:
  - Update the single-level mine Hoisting pile regex (`/^Pithead rock → Stone: \d+ of \d+$/`) and verify `.mine-level-feeds` is visible and unclipped on single-level Mine.
  - Assert multi-level Mine Drilling rows show `Rock → Stone · Kilns` / `Saws` / `Glass` with zero clipping.
  - Assert Transport sheet `pitToStockyardStones` row displays `1 rock → 1 stone` and pithead rock source with zero clipping.

- [ ] **Step 4: Run tests, fast gate, visual sections, and `npm run play`**

Run (with Node 24.21.0 on PATH):

- `npx vitest run src/transport-view.test.ts src/transport-sheet.test.ts src/frame-cards.test.ts src/mine-view.test.ts src/mine-site.test.ts src/mine-level-view.test.ts src/token-check.test.ts`
- `npm run gate -- fast`
- `VISUAL_ONLY='slice frame start|transport|pithead|two levels|part 2' npm run visual`
- `npm run play -- --save start 'tap:.frame-card-key' 'tap:.frame-site[data-site="mine"]' 'tap:.frame-transport'`
- `npm run play -- --save refinery 'tap:.frame-site[data-site="mine"]' 'tap:.frame-transport'`
- `npm run play -- --save part2 'tap:.frame-site[data-site="mine"]' 'tap:.frame-transport'`
  Inspect phone screenshots and `log.txt` for zero page errors and crisp visual alignment.

- [ ] **Step 5: Commit Task 2**

```bash
git add src/transport-view.ts src/frame-cards-words.ts src/transport-view.test.ts src/transport-sheet.test.ts src/frame-cards.test.ts scripts/visual/frame.mjs
git commit -m "Transport and card clarity: pithead rock to Stone 1:1 and level-named sources (#823)"
```

---

### Task 3: Answered Prototype, Project Docs, and Fast Gate Verification

**Files:**

- Keep: `prototypes/topsoil-stone/index.html`
- Create: `prototypes/topsoil-stone/README.md`
- Modify: `docs/decisions.md`
- Modify: `docs/DESIGN.md`
- Modify: `docs/ui-audit.md`

- [ ] **Step 1: Add `prototypes/topsoil-stone/README.md`**

Document the three throwaway variants (`A · Inline tags`, `B · Pithead strip`, `C · Grouped runs`) and Flemming's 5 Dec 2026 pick (**A · Inline tags**).

- [ ] **Step 2: Update `docs/decisions.md`, `docs/DESIGN.md`, and `docs/ui-audit.md`**

- `docs/decisions.md`: record Flemming's 5 Dec 2026 decision on `#823` (clarity-only Slice 2 sliver, Prototype **A · Inline tags**, keeping Topsoil as Level 1's name, deferring mixed-stratum sorting to `#825`).
- `docs/DESIGN.md` and `docs/ui-audit.md`: update Slice 2 Mine and Transport descriptions to match the shipped pithead rock → Stone inline labels and verify no stale Slice 1 bypass/spill wording remains in Slice 2 sections.

- [ ] **Step 3: Run `npm run gate -- fast` and check `npm run knip` + `npm run cycles` + `npm run functions` + `npm run tokens`**

Run: `npm run gate -- fast && npm run knip && npm run cycles`
Expected: Every step PASS.

- [ ] **Step 4: Commit Task 3**

```bash
git add prototypes/topsoil-stone docs/decisions.md docs/DESIGN.md docs/ui-audit.md docs/superpowers/plans/2026-12-05-topsoil-stone-clarity.md
git commit -m "Docs and answered prototype for Topsoil vs. Stone clarity (#823)"
```
