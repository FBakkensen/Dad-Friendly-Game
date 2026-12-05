# Refinery Uniform Rows UI (#824) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign the live Refinery screen to Flemming's approved **Layout A (Uniform rows)** — a bounded Refinery hall drawing all open makers (`Kilns`, `Saws`, `Glassworks`), uniform full-width maker rows with explicit per-level recipes and visual input buffer bars, and a compact Stockyard expand footer — with zero economy or save changes.

**Architecture:** Keep the pure-view / DOM / canvas split (`src/refinery-view.ts` -> `src/refinery-site.ts` -> `src/refinery-scene.ts` + `src/refinery.css`) and preserve all shared CSS classes consumed by `src/factory-site.ts` (`.refinery-recipe-bar`, `.refinery-recipe`, `.maker-standing`, `.refinery-row`, `.refinery-info`, `.refinery-machines`, `.refinery-idle`, `.maker-buffers`, `.maker-buf*`). Replace the Refinery's absolute-positioned cards-over-canvas layout, cramped `.two`/`.three` grid, stale Slice 1 bypass chute overlay, and duplicate 5-bay Stockyard canvas with a vertical flex layout matching `src/factory.css`.

**Tech Stack:** TypeScript, Vite, Vitest (`happy-dom` for DOM tests), Puppeteer visual check (`scripts/visual/frame.mjs`), `npm run play`, design tokens (`src/tokens.css`).

**Spec:** Issue `#824` shaped design comment (approved by Flemming, 5 Dec 2026) and `docs/superpowers/specs/2026-11-19-slice-2-design.md`.

## Global Constraints

- Phone-only board `424×924` (also checked at `424×830`): zero page scroll, every visible button ≥ `48×48px` (`--target-min`), ≥ `8px` (`--target-gap`) between any two buttons, zero horizontally clipped text (`scrollWidth <= clientWidth + 1`).
- Strict CSS tokens in `src/*.css` (`npm run tokens`): no raw pixel sizes or raw hex/rgb colors — use `var(--art)`, `calc(var(--art) * N)`, `var(--target-min)`, `var(--target-gap)`, `var(--frame-*)`, `var(--board-type-*)`.
- Function limits (`npm run functions`): every non-test function in `src/` ≤ 150 lines and cognitive complexity ≤ 15.
- Zero unused exports (`npm run knip`), zero cycles (`npm run cycles`).
- No save format change, no economy/sim change, no changes to the Transport sheet (`#785`/`#786`).
- Plain engineering copy: never "hands", "face", "by hand", "bottleneck", "limit", or "best buy".
- Shared module rule: extend `src/refinery-view.ts`, `src/refinery-scene.ts`, `src/refinery-site.ts`, and `src/refinery.css` in place; reuse `buildBufferPart` / `paintBufferPart` (shared with `src/factory-site.ts`), `buildKeyFace` / `paintMachineKey`, and `stepper` / `listenSteps` / `paintSteps`.
- Verification ladder (`.agents/rules/dad-friendly-work.md`): touched test files → `npm run gate -- fast` → `VISUAL_ONLY` sections + `npm run play` → `npm run gate -- full` + `npm run gate -- signoff` once on final PR commit.

## Review Focus

1. **Factory CSS regression:** `src/factory-site.ts` shares `.refinery-recipe-bar`, `.refinery-recipe`, `.maker-standing`, `.refinery-row`, `.refinery-info`, `.refinery-machines`, `.refinery-idle`, `.maker-buffers`, and `.maker-buf*` from `src/refinery.css` — any Refinery-specific styling must be scoped under `.refinery` so Factory layout, spacing, and visual checks remain untouched.
2. **Unowned maker buffers (`owned === 0`):** A newly opened maker (`No kilns yet`, `No saws yet`, `No glassworks yet`) has `room === 0`; it must NOT display empty red `0 of 0` buffer bars until at least one unit is owned, and must show its buffer bars immediately when the first unit is bought without requiring a full page reload.
3. **All three layout counts (`1`, `2`, and `3` makers) and max stockyard (`expand === undefined`):** `.refinery-hall` must stay cleanly bounded above `.refinery-plates` (never overlapped by cards, never collapsing below usable height on 3 makers at `424×830`, and cleanly expanding when `expand` is hidden at max stockyard level).
4. **Long machine/staffing lines with idle workers:** e.g. `1 of 2 glassworks: 2 of 4 workers + 2 without a glassworks` or `Recipe: 3 crystal rock + 2 stone → 1 glass` must not clip horizontally on `424px`.
5. **No-free-worker feedback toast (`.mine-note`):** Tapping `+` with 0 free workers must still display `NO_FREE_WORKER` visibly without pushing plates off the bottom of the non-scrolling board.

---

### Task 1: Explicit Per-Level Recipes and Uniform Buffers in `src/refinery-view.ts`

**Files:**

- Modify: `src/refinery-view.ts`
- Test: `src/refinery-view.test.ts`
- Test: `src/frame-screen.test.ts`

**Interfaces:**

- Produces in `src/refinery-view.ts`:
  - `makerRecipeLine(id: MakerId): string` returning `"Recipe: 2 topsoil rock → 1 brick"`, `"Recipe: 3 granite rock → 1 cut stone"`, `"Recipe: 3 crystal rock + 2 stone → 1 glass"`, and unchanged Factory recipes.
  - `MakerPlate.buffers?: readonly InputBufferView[]` populated for **every** owned Refinery maker (`kiln`, `saw`, `glassworks` when `owned > 0`), respecting Slice 1 piles when `!slice2Part1On()` and Slice 2 `makerBuffers` when `slice2Part1On()`, and `undefined` when `owned === 0`.
  - `MakerPlate.pile` removed (all makers use uniform `buffers`).

- [ ] **Step 1: Write failing tests in `src/refinery-view.test.ts` and `src/frame-screen.test.ts`**

Update assertions and add coverage for:

- `makerRecipeLine("kiln")` -> `"Recipe: 2 topsoil rock → 1 brick"` (and `"Recipe: 3 topsoil rock → 1 brick"` under `recipe.kiln: 1.5`).
- `makerRecipeLine("saw")` -> `"Recipe: 3 granite rock → 1 cut stone"`.
- `kilns(lit({ kilns: 1, kilnPile: 120 })).plate.buffers` -> `[{ id: "topsoilRock", label: "Topsoil rock", held: 120, room: 300, text: "120 of 300", fill: 0.4, empty: false }]`.
- Unowned makers (`kilns: 0`, `saws: 0`, `glassworks: 0`) have `buffers === undefined`.
- Under Slice 2 Part 1/2, Kilns and Saws expose 1 `InputBufferView` reading `makerBuffers` / `makerInputRoom`, and Glassworks exposes 2 `InputBufferView` entries; an empty buffer (`held < perCycle`) marks `empty: true`.
- `src/frame-screen.test.ts`: `.refinery-recipe` reads `"Recipe: 2 topsoil rock → 1 brick"`.

- [ ] **Step 2: Run targeted tests to verify RED**

Run: `npx vitest run src/refinery-view.test.ts src/frame-screen.test.ts`
Expected: FAIL on recipe wording (`"Recipe: 2 rock → 1 brick"` vs `"Recipe: 2 topsoil rock → 1 brick"`) and `plate.buffers` undefined for `kiln`/`saw`.

- [ ] **Step 3: Implement changes in `src/refinery-view.ts`**

- Update `INPUT_RECIPE_WORDS`: `topsoilRock: "topsoil rock"`, `graniteRock: "granite rock"`.
- Simplify `makerRecipeLine(id: MakerId): string` to format `inputs` uniformly using `INPUT_RECIPE_WORDS` (using `makerTakes(id)` for 1-input recipes so lab factor `"recipe.kiln"` continues to apply).
- Add helper `plateBuffers(mountain: Mountain, id: MakerId): readonly InputBufferView[] | undefined` returning `undefined` when `mountain.makers[id] <= 0`, `makerInputBuffers(mountain, id)` under `slice2Part1On()`, and a 1-element `InputBufferView` backed by `makerHeld`/`makerRoom` when `!slice2Part1On()`.
- Populate `buffers` uniformly on `MakerPlate` and drop unused `pile` field and `makerPile` helper.

- [ ] **Step 4: Run targeted tests to verify GREEN**

Run: `npx vitest run src/refinery-view.test.ts src/frame-screen.test.ts src/factory-view.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit Task 1**

```bash
git add src/refinery-view.ts src/refinery-view.test.ts src/frame-screen.test.ts
git commit -m "Refinery view: explicit per-level recipes and uniform maker buffers (#824)"
```

---

### Task 2: Bounded 3-Maker Refinery Hall, Uniform Full-Width Rows, and Visual Checks

**Files:**

- Modify: `src/refinery-scene.ts`
- Modify: `src/refinery-site.ts`
- Modify: `src/refinery.css`
- Modify: `src/refinery-view.ts` (un-export `BYPASS_RECIPE` once unused in `src/refinery-site.ts` so `knip` stays clean)
- Modify: `src/refinery-site.test.ts`
- Modify: `src/part2-ui.test.ts`
- Modify: `scripts/visual/frame.mjs`

**Interfaces:**

- Consumes from Task 1: `RefineryView`, `MakerPlate` (`buffers`), `nightForecast`, `refineryView`.
- Produces:
  - `src/refinery-scene.ts`: `loadRefinerySprites`, `paintWall(c, height, layout)`, `drawRefinery(c, sprites, scene, t)` drawing all open makers (`1`: Kilns, `2`: Kilns + Saws, `3`: Kilns + Saws + Glassworks) with feed pipes, hoppers, real 32×32 PixelLab sprites, running animations, and a floor beam — no bypass chute and no dead yard exports (`paintYardGround`/`drawYard` removed).
  - `src/refinery-site.ts`: `createRefinerySite(state, signal)` + shared `buildBufferPart` / `paintBufferPart` (kept compatible with `src/factory-site.ts`). DOM structure:
    - `.refinery` (vertical flex)
      - `.refinery-hall` -> `<canvas class="refinery-canvas">` + `.mine-note`
      - `.refinery-panel` -> `.refinery-plates` (vertical full-width `.refinery-plate` rows) + `.refinery-yard` (compact `.refinery-expand` footer only)
  - `src/refinery.css`: strict token-only styles for `.refinery`, `.refinery-hall`, `.refinery-plate` (uniform full-width), `.refinery-actions`, and `.refinery-expand`, while preserving shared classes used by `src/factory-site.ts`.

- [ ] **Step 1: Write failing DOM tests in `src/refinery-site.test.ts` and `src/part2-ui.test.ts`**

Update/add assertions:

- No `.refinery-in`, `.refinery-bypass`, `.refinery-bay`, or `.refinery-yard-canvas` rendered in `.refinery`.
- `.refinery-hall` wraps `.refinery-canvas`.
- Every owned maker plate (`kiln`, `saw`, `glassworks`) renders `.maker-buf` bars (`1` for Kilns, `1` for Saws, `2` for Glassworks); an unowned maker hides its `.maker-buffers` row and reveals it immediately after buying the first maker.
- `.refinery-expand` stays visible and functional while stockyard upgrades remain, and `.refinery-yard` hides at max stockyard level.
- Tapping `+` with 0 free workers reveals `.mine-note` inside `.refinery`.
- Keep all interaction tests: buying kilns/saws, stepping workers `−`/`+`, dynamic rebuild when Granite/Glassworks opens, acting once per tap after rebuild, and Factory DOM untouched in `src/part2-ui.test.ts`.

- [ ] **Step 2: Run targeted DOM tests to verify RED**

Run: `npx vitest run src/refinery-site.test.ts src/part2-ui.test.ts`
Expected: FAIL on removed `.refinery-in`/`.refinery-bypass`/`.refinery-bay`, missing `.refinery-hall`, and missing `.maker-buf` on Kilns/Saws.

- [ ] **Step 3: Implement `src/refinery-scene.ts`, `src/refinery-site.ts`, `src/refinery.css`, and `scripts/visual/frame.mjs`**

- `src/refinery-scene.ts`:
  - Draw brick wall + bottom floor beam in `paintWall(c, height, layout)` with `1`, `2`, or `3` evenly spaced hoppers (centered at `x = 106` for 1, `[56, 156]` for 2, `[36, 106, 176]` for 3; `top = 6`, `mouth = 18` art px).
  - Draw all open makers in `drawRefinery` using 1× (32×32 art px = 64×64 board px) PixelLab sprites placed on the floor beam (`y = Math.max(20, height - 35)`), with Kiln fire glow + smoke + falling brick, Saw blade sparks + falling cut stone, and Glassworks cyan glow + falling glass; dim sprite / alpha 0.45 when idle/unstaffed.
  - Delete dead `paintChute`, `paintYardGround`, `drawYard`, and unused imports.
- `src/refinery-site.ts`:
  - Remove `buildOverlay`, `buildIn`, `paintIn`, `yard.canvas`, `yard.bays`, and `BYPASS_RECIPE` import.
  - Build `.refinery-hall` containing `<canvas class="refinery-canvas">` and `.mine-note`.
  - Build uniform full-width `.refinery-plate`:
    - `.refinery-plate-head` (`.mine-stage-name`, `.maker-standing`, `.mine-stage-rate`)
    - `.refinery-recipe` (full width)
    - `.refinery-machines` (full width, with optional `.refinery-idle`)
    - `.maker-buffers` (always mounted for the maker's inputs via `makerInputs` / initial `plate.buffers` template, hidden when `plate.buffers === undefined`)
    - `.refinery-actions` (`−` stepper, `.mine-stage-count`, `+` stepper, buy key)
  - Build compact `.refinery-yard` containing only `.refinery-expand` (hidden when `expand === undefined`).
- `src/refinery.css`:
  - Preserve shared Factory rules (`.refinery-recipe-bar`, `.refinery-recipe`, `.maker-standing`, `.refinery-row`, `.refinery-info`, `.refinery-machines`, `.refinery-idle`, `.maker-buffers`, `.maker-buf*`).
  - Scope Refinery layout rules cleanly under `.refinery`: flex column, `.refinery-hall` (`flex: 1; min-height: calc(var(--art) * 44)`), uniform full-width `.refinery-plate` rows, `.refinery-actions` with `48×48px` `.frame-step` and `flex: 1` `.refinery-maker-key` separated by `var(--target-gap)`.
- `src/refinery-view.ts`: keep `BYPASS_RECIPE` internal (non-exported) or remove unused export if `knip` flags it, and update `src/refinery-view.test.ts` if needed.
- `scripts/visual/frame.mjs`:
  - Update `refineryFacts` and `slice refinery` / `slice refinery two levels` / `slice2 part2` assertions to check:
    - `.refinery-hall` sits strictly above `.refinery-panel` with zero overlap (`hall.b <= panel.t + 0.5`).
    - Plates stack vertically full-width (`plates[i].b <= plates[i+1].t + 0.5` and matching widths).
    - Every owned maker plate renders `.maker-buf` (`1` for Kilns/Saws, `2` for Glassworks).
    - Zero `.refinery-bypass`, `.refinery-in`, or `.refinery-bay` elements in `.refinery`.
    - Every button ≥ 48×48px, ≥ 8px gaps, zero cut words, zero scroll at `424×924` and `424×830`.

- [ ] **Step 4: Run unit tests, fast gate, visual sections, and `npm run play`**

Run:

- `npx vitest run src/refinery-view.test.ts src/refinery-site.test.ts src/part2-ui.test.ts src/frame-screen.test.ts src/token-check.test.ts`
- `npm run gate -- fast`
- `VISUAL_ONLY='refinery|part2' npm run visual`
- `npm run play -- --save refinery --tap '.frame-site[data-site="refinery"]'`
- `npm run play -- --save two-levels --tap '.frame-site[data-site="refinery"]'`
- `npm run play -- --save part2 --tap '.frame-site[data-site="refinery"]'`
  Inspect every generated phone screenshot and `log.txt` for zero page errors and crisp visual alignment.

- [ ] **Step 5: Commit Task 2**

```bash
git add src/refinery-scene.ts src/refinery-site.ts src/refinery.css src/refinery-view.ts src/refinery-view.test.ts src/refinery-site.test.ts src/part2-ui.test.ts scripts/visual/frame.mjs
git commit -m "Refinery UI: bounded 3-maker hall, uniform full-width rows, and compact stockyard footer (#824)"
```

---

### Task 3: Answered Prototype, Project Docs, and Fast Gate Verification

**Files:**

- Create: `prototypes/refinery/index.html`
- Create: `prototypes/refinery/README.md`
- Modify: `docs/decisions.md`
- Modify: `docs/DESIGN.md`
- Modify: `docs/ui-audit.md`

- [ ] **Step 1: Add the answered Refinery prototype under `prototypes/refinery/`**

Copy the three-layout throwaway prototype Flemming answered (`A · Uniform rows`, `B · Workbench`, `C · Quick-staff`) to `prototypes/refinery/index.html` and document his 5 Dec 2026 pick (Layout A: Uniform rows) in `prototypes/refinery/README.md`.

- [ ] **Step 2: Update `docs/decisions.md`, `docs/DESIGN.md`, and `docs/ui-audit.md`**

- `docs/decisions.md`: record Flemming's 5 Dec 2026 decisions on `#824` (Refinery uniform rows, bounded 3-maker hall, no duplicate 5-bay Stockyard canvas or stale Slice 1 bypass chute), `#823` (clarity-only Slice 2 sliver), and `#825` (stratum sorting deferred to Stage 4).
- `docs/DESIGN.md` & `docs/ui-audit.md`: update the Refinery (1-maker, 2-maker, Glassworks) screen descriptions to match the shipped uniform-rows UI.

- [ ] **Step 3: Run `npm run gate -- fast` and check `npm run knip` + `npm run functions` + `npm run tokens`**

Run: `npm run gate -- fast && npm run knip`
Expected: Every step PASS.

- [ ] **Step 4: Commit Task 3**

```bash
git add prototypes/refinery docs/decisions.md docs/DESIGN.md docs/ui-audit.md docs/superpowers/plans/2026-12-05-refinery-uniform-rows.md
git commit -m "Docs and answered prototype for Refinery uniform rows (#824)"
```
