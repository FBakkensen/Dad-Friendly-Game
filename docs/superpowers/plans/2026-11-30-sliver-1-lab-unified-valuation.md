# Strategy Lab Unified Multi-Good Spend Scoring & Choice Table (Sliver 1, #805) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give every good-costing spend a truthful multi-good valuation (`src/economy/valuation.ts` + `src/economy/actions.ts`), put every good-costing spend on `actionsOnTable`, and align all lab choice readers (`liveMedian`, `liveP10`, `typeEverBest`, `openingView`, `ownedCount`/`boughtSince`, `timelinesFor`) to read that spend table without moving any simulated play or `docs/pacing-ledger.md` hashes.

**Architecture:** Extract pure steady-state economy helpers from `src/lab/fresh-kit.ts` into a new shared `src/economy/valuation.ts` backed by a new `slice2GrossRockRate` export from `src/slice2-flow.ts`, keeping the dependency graph acyclic (`core` → `valuation.ts` → `actions.ts` → `src/lab/*`). Delegate all good-costing spends in `valueOf` (`src/economy/actions.ts`) to `src/economy/valuation.ts` on one Cookie Monster payback clock (throughput + building finish + stockyard away-cap/unblock), then point `src/lab/decide.ts`, `src/lab/score.ts`, `src/lab/tournament.ts`, and `src/lab/measures/` at the unified spend table.

**Tech Stack:** TypeScript 6, Vitest 4, Node 24.

**Spec:** `docs/superpowers/specs/2026-11-30-lab-design-workbench-design.md` (Sliver 1, `#805`)

## Global Constraints

- **No import cycles in `src/`** (`npm run cycles`): nothing under `src/economy/` may import from `src/lab/`, and `src/economy/valuation.ts` must not import `src/economy/actions.ts`.
- **Phone bundle stays clean:** `rg -n 'import[^;]*\bvalueOf\b|economy/valuation' src/ --glob '!src/lab/**' --glob '!src/**/*.test.ts'` returns no output; `npx vite build --mode development` succeeds.
- **Function limits:** Every non-test function in `src/` stays ≤ 150 lines and cognitive complexity ≤ 15 (`npm run functions`).
- **Strict gate & ledger stability:** `LAB_STRICT=1 npm run lab` passes with `slice-five-days` unchanged and `docs/pacing-ledger.md` hashes unchanged (do not change `fresh-dad.ts` play decisions, `fresh-kit.ts`'s `earnSeconds` spare-good behavior, or `fresh-dad.ts`'s `slice2Throughput`).
- **Performance target:** `npm run lab -- --seeds 1 --policy casual-2x10` stays within ≤ 20% of `main` baseline (`28.8s`).
- **No save/economy/guardrail changes:** Zero changes to `src/lab/targets.ts` bounds, prices, rates, save format, or UI.

## Review Focus

- **Crystal / Glass bootstrap earn-time singularity:** `precisionAssembly` costs `glass`, which has `0` steady income before `glassworks` runs; evaluating `priceEarnSeconds` on the pre-glassworks mountain returns `Infinity` unless the post-glassworks mountain prices `precisionAssembly`'s `glass` line (matching `fresh-dad.ts`). Tested in Task 2 (`buyMaker:glassworks` and `sinkShaft:crystal` unit tests).
- **`madeSeconds` fallback when `buildingSeconds === Infinity`:** When both `before` and `after` `buildingSeconds` are `Infinity` (an idle deeper level), `T_after` for `earnSec * (T_after / saved)` must be `madeSeconds(bought)` rather than `Infinity`, or finite savings collapse to `Infinity`. Tested in Task 2 (`buyMaker:kiln` / `buyTier` with idle Granite level).
- **Zero-price or maxed spends on `actionsOnTable` and `byValue`:** A maxed upgrade (`upgradePrice === undefined`), a free move (`cost === 0`), or a custom zero-price spend must never enter `actionsOnTable` or win `byValue` with `0` payback; non-stone spends (`expandStockyard` brick, `sinkShaft:crystal` brick+cutStone) must carry positive `cost = priceTotal(price)` so `score.ts`'s `cost === 0` free-move branch never fires on them. Tested in Task 3.
- **Pre-Slice-2 `valueTier` regression:** When `slice2Part1On()` is `false`, `valueOf` on `buyTier` must keep legacy `valueTier` behavior unchanged so all existing `src/economy/actions.test.ts` assertions remain green. Tested in Task 2.
- **Synthetic `DecisionSample` fixtures in existing lab tests:** `stretchOptionKinds` and `stretch.payback.bestKind` must fall back cleanly to `optionKinds` / `bestKind` in `typeEverBest` when omitted by older synthetic fixtures, while real `scoreDecision` always populates both. Tested in Task 4.

---

### Task 1: `slice2GrossRockRate` and shared `src/economy/valuation.ts`

**Files:**

- Modify: `src/slice2-flow.ts` (export `slice2GrossRockRate`, keep `steadyPart2Solve` exposing `runRates` internally)
- Create: `src/economy/valuation.ts`
- Modify: `src/lab/fresh-kit.ts` (import and re-export shared steady-state helpers from `../economy/valuation`)
- Test: `src/economy/valuation.test.ts`

**Interfaces:**

- Consumes: `slice2SteadyIncome`, `slice2OrderRates`, `slice2GrossRockRate` from `../slice2-flow`; core economy modules (`../city`, `./factors`, `../makers`, `../mine-levels`, `../mine-piles`, `../mountain`, `../part-switch`, `../stock`, `../stockyard`, `../transport`).
- Produces:
  - `src/slice2-flow.ts`: `export function slice2GrossRockRate(mountain: Mountain): number`
  - `src/economy/valuation.ts`: exports `ActionValue`, `ValueContext`, `goodsIncome`, `orderRates`, `levelsRates`, `buildingSeconds`, `madeSeconds`, `goodsAhead`, `forBuilding`, `earnSeconds`, `priceEarnSeconds`, `waitSeconds`, `secondsSooner`, `withPocket`, `funded`, `coversPrice`, `grossRockThroughput`, `combinePrices`.

- [ ] **Step 1: Write failing unit tests in `src/economy/valuation.test.ts`**

Test assertions to pin:

1. `slice2GrossRockRate` equals `pitToStockyardStones + pitTopsoilToKilns + pitGraniteToSaws + pitCrystalToGlassworks`: adding a kiln or a glassworks/Factory line never lowers `slice2GrossRockRate` below raw rock lifted off pitheads when fleet has spare capacity, and adding a horse wagon raises `slice2GrossRockRate` when the mine digs more than the fleet carries.
2. `grossRockThroughput` delegates to `slice2GrossRockRate` when `slice2Part1On()` is true, and sums `Math.min(face, haul, lift)` across `openLevels` when `slice2Part1On()` is false.
3. `forBuilding` places the next building order when `project.kind === "unordered"` and `nextBuilding` exists, and returns `mountain` unchanged when already ordered or no `nextBuilding` exists.
4. `priceEarnSeconds` sums `amount / income[good]` without subtracting current stock (so an affordable spare-good spend still has positive `priceEarnSeconds`), whereas `earnSeconds` preserves `fresh-kit.ts`'s spare-good subtraction (`0` when pocket covers a spare good). Both return `Infinity` when a required good has `0` income.
5. `waitSeconds` returns `0` when `coversPrice(mountain, price, 1)`, returns `max(short / income)` across lacking goods, and `Infinity` when any lacking good has `0` income.
6. `combinePrices` merges repeated goods and drops zero-amount entries.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/economy/valuation.test.ts`
Expected: FAIL because `src/economy/valuation.ts` and `slice2GrossRockRate` do not exist yet.

- [ ] **Step 3: Implement `slice2GrossRockRate` in `src/slice2-flow.ts` and shared steady-state helpers in `src/economy/valuation.ts`, and re-export from `src/lab/fresh-kit.ts`**

- In `src/slice2-flow.ts`: add `runRates` to `steadyPart2Solve`'s return object (internal function only) and export `slice2GrossRockRate(mountain: Mountain): number`, summing `pitToStockyardStones + pitTopsoilToKilns + pitGraniteToSaws + pitCrystalToGlassworks` from `steadyPart2Solve` (when `slice2Part2On() && hasPart2Maker(mountain)`) or `runSteadyAlloc(..., NO_CITY_OPEN, ZERO_STOCK_CAP, ZERO_STOCK_CAP)`.
- Create `src/economy/valuation.ts` with WeakMap `perMountain` caching keyed by `Mountain` reference + `activeFactors()` identity, implementing every helper listed in Produces above (using local `RATE_DUST = 1e-9` and `AT_ONCE = 1e12`, zero imports from `src/lab/` or `./actions`).
- Update `src/lab/fresh-kit.ts` to import and re-export `goodsIncome`, `orderRates`, `levelsRates`, `buildingSeconds`, `madeSeconds`, `goodsAhead`, `earnSeconds`, `secondsSooner`, `withPocket`, `funded`, `coversPrice` from `../economy/valuation`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/economy/valuation.test.ts src/lab/fresh-dad.test.ts`
Expected: PASS (0 failures).

- [ ] **Step 5: Commit**

```bash
git add src/slice2-flow.ts src/economy/valuation.ts src/economy/valuation.test.ts src/lab/fresh-kit.ts
git commit -m "Extract shared steady-state valuation helpers and slice2GrossRockRate (#805)"
```

---

### Task 2: Unified Multi-Good Spend Valuation in `src/economy/valuation.ts` and `src/economy/actions.ts`

**Files:**

- Modify: `src/economy/valuation.ts` (add spend valuation functions: `valueTierSlice2`, `valueVehicle`, `valueMaker`, `valueExpandStockyard`, `valueSinkShaft`, `valueGraniteMachine`, `valueStartResearch`, plus helper `staffedPrice` / `evaluateChannels`)
- Modify: `src/economy/actions.ts` (re-export extended `ActionValue` and `ValueContext`, wire `valueOf` to call the spend valuators)
- Test: `src/economy/valuation.test.ts`, `src/economy/actions.test.ts`, plus update stale stub tests in `src/fresh-orders.test.ts`, `src/part-two-moves.test.ts`, `src/part-three-moves.test.ts`, `src/slice2-part2-levels.test.ts`, `src/slice2-part2-rules.test.ts`

**Interfaces:**

- Consumes: Task 1's steady-state helpers in `src/economy/valuation.ts`; core domain actions (`buyCrew`, `tierLocked`, `buyVehicle`, `buyMaker`, `expandStockyard`, `sinkShaft`, `withLevelMachine`, `placeWorker`, `effectiveRates`, `paidAwayMs`).
- Produces:
  - `src/economy/actions.ts`: `ActionValue` with optional `price?: Price`, `waitToAffordSec?: number`, `earnSec?: number`, `affordable?: boolean`; `valueOf(mountain, action, horizon, context, now)` returning truthful multi-good values for `buyTier` (under `slice2Part1On()`), `buyVehicle`, `buyMaker`, `expandStockyard`, `sinkShaft`, `buyGraniteMachine`, `startResearch`, while preserving legacy `valueTier` when `slice2Part1On()` is false.

- [ ] **Step 1: Write failing unit tests in `src/economy/valuation.test.ts`**

Test assertions to pin:

1. **`buyVehicle:horseWagon` beats transport-capped machines:** On a Slice 2 mine that digs more rock than its horse wagons carry, `valueOf(m, { kind: "buyVehicle", id: "horseWagon" }, ...)` returns finite `paybackSec`, `gainPerSec > 0`, `price` including driver hire when no free worker, and beats a transport-capped `buyTier:drill` (which returns `gainPerSec: 0`, `paybackSec: Infinity`). When the fleet already carries more than the mine digs and no order is transport-limited, `buyVehicle:horseWagon` returns `gainPerSec: 0`, `paybackSec: Infinity`.
2. **`buyTier:helper` under Slice 2:** Evaluates placing the hired worker onto the best open job with room (`drilling`, `haulage`, `hoisting`, `driving`, `building`, makers, deeper levels); gets real finite payback when a stage/job benefits and `Infinity` when transport caps the mine and no job benefits. Legacy `valueTier` when `slice2Part1On()` is false remains unchanged.
3. **`buyMaker` (`kiln`, `saw`, `glassworks`, `partsPress`, `precisionAssembly`):**
   - `kiln`: gets real finite payback when a building ahead needs `brick` (even if `project.kind === "unordered"`, via `forBuilding`, and even when `buildingSeconds === Infinity` due to an idle deeper level, via `madeSeconds` fallback with finite `madeAfter`), and `gainPerSec: 0` / `paybackSec: Infinity` when no building ahead needs `brick` or Topsoil lifts 0 rock.
   - `saw`: gets real finite payback via bootstrap chain (starter Granite workers) when Granite is open with 0 rock flow and a building ahead needs `cutStone`, and `Infinity` when Granite is closed or `cutStone` is not needed.
   - `glassworks`: gets real finite payback when Crystal is open and `goodsAhead` needs `parts` (chaining starter Crystal workers + `precisionAssembly` with post-glassworks earn time for `precisionAssembly`'s `glass` line), and `Infinity` when `parts`/`glass` is not needed.
   - `partsPress` / `precisionAssembly`: real finite payback when Factory is open and inputs flow for a `parts`-needing building, `0` / `Infinity` otherwise.
4. **`expandStockyard`:**
   - Away-cap relief: gets finite payback when a needed good in `goodsAhead` (not dead) fills past `oldRoom` during `paidAwayMs(context.awaySeconds * 1000)` and `newRoom` saves production time; gets `0` / `Infinity` when `awaySeconds === 0` (or caps aren't hit) and no other spend is capped.
   - Unblocks a capped spend: gets finite payback (`waitSec + Math.max(1, earnSec)`) when another positive-gain spend (excluding `expandStockyard` and `startResearch`) fails `priceFits(mountain, price)` and passes `priceFits(expanded, price)`. Does NOT trigger solely because `startResearch` exceeds `stockpileRoom`.
5. **`sinkShaft` (Granite and Crystal):**
   - Granite shaft: finite payback when `goodsAhead(forBuilding(m))` needs `cutStone` (even while `unordered`), `0` / `Infinity` when `cutStone` is not needed (e.g., before Warehouse finishes).
   - Crystal shaft: finite payback when `goodsAhead(forBuilding(m))` needs `parts` (evaluating bootstrap chain with post-glassworks `precisionAssembly` earn time), `0` / `Infinity` when `parts` is not needed.
6. **`buyGraniteMachine` (Granite & Crystal):**
   - Finite payback when adding a drill/cart/borer/train + staff on an open deeper level raises that level's steady output used by makers/building (or `grossRockThroughput`), and `0` / `Infinity` when another stage/hoist bottlenecks that level or nothing uses its output.
7. **`startResearch`:**
   - Finite payback with `waitToAffordSec = Math.max(waitSeconds, priceTotal / fleetRate)` when installing the research raises throughput or cuts `buildingSeconds` (e.g., `heavyCouplings` when transport-capped, or `highDraftKilns` when kilns limit a brick-needing building), and `0` / `Infinity` when installing it changes neither (e.g., `ironRails` with 0 carts/trains).

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/economy/valuation.test.ts`
Expected: FAIL because `valueOf` still returns `gainPerSec: 0, paybackSec: Infinity` stubs for those actions.

- [ ] **Step 3: Implement unified multi-good spend valuators in `src/economy/valuation.ts` and wire `src/economy/actions.ts`**

Keep every function ≤ 150 lines and cognitive complexity ≤ 15:

- `evaluateChannels(mountain, actionPrice, evalPrice, applyBundle, waitOverrideSec?, earnOverrideSec?)`: implements the exact throughput + building-finish channels from the spec (using `madeSeconds` `mAfter` when `tBefore === Infinity && tAfter === Infinity`, and stone-only `stones / gain` vs multi-good `earnSec * (base / gain)` on throughput).
- `valueTierSlice2(mountain, id)`: machine tiers via `tierGood`/`tierCost` + `machineStaff` on `STAGE_JOB[tier.stage]`; `helper` evaluated across all `jobOpen` jobs with `placeable(hired, job) > 0`, taking lowest `paybackSec`.
- `valueVehicle(mountain, id)`: 1 driver on `"driving"` (free first, else +1 helper) via `evaluateChannels`.
- `valueMaker(mountain, id)`: standalone via `evaluateChannels`, plus bootstrap chains for `saw` (idle Granite), `glassworks` (idle Crystal and/or `precisionAssembly === 0` with `parts` in `goodsAhead`), passing combined `earnSec` (`priceEarnSeconds(m, stepPrice) + priceEarnSeconds(afterGlass, precPrice)`) so `precisionAssembly`'s `glass` line is priced after `glassworks` runs.
- `valueExpandStockyard(mountain, context, unblocksSpend)`: away-cap relief over non-dead `goodsAhead` goods + `unblocksSpend` check callback (supplied from `actions.ts` over `listActions` excluding `expandStockyard` and `startResearch`, only calling `valueOf` on actions where `!priceFits(m, p) && priceFits(expanded, p)`).
- `valueSinkShaft(mountain, level)`: Granite bootstrap (starter Granite workers + `saw`) when `cutStone` needed; Crystal bootstrap (starter Crystal workers + `glassworks` + `precisionAssembly` with two-stage `earnSec`) when `parts`/`glass` needed; else `0` / `Infinity`.
- `valueGraniteMachine(mountain, id, count, level)`: `count` units at `tierGood(id)` + `machineStaff(tier) * count` workers on `LEVEL_JOBS[level][tier.stage]` via `evaluateChannels`.
- `valueStartResearch(mountain, id)`: `waitSec = fleet > 0 ? Math.max(waitSeconds, priceTotal / fleet) : Infinity`, compare `mountain` vs `{ ...m, research: { done: [...m.research.done, id] } }` on throughput + building channels (subtracting `price` from `withPocket(target, price)` for the building channel).
- Update stale stub assertions in `src/fresh-orders.test.ts`, `src/part-two-moves.test.ts`, `src/part-three-moves.test.ts`, `src/slice2-part2-levels.test.ts`, and `src/slice2-part2-rules.test.ts` to reflect real unified spend valuation (while keeping free-move assertions untouched).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/economy/valuation.test.ts src/economy/actions.test.ts src/fresh-orders.test.ts src/part-two-moves.test.ts src/part-three-moves.test.ts src/slice2-part2-levels.test.ts src/slice2-part2-rules.test.ts`
Expected: PASS (0 failures).

- [ ] **Step 5: Commit**

```bash
git add src/economy/valuation.ts src/economy/actions.ts src/economy/valuation.test.ts src/fresh-orders.test.ts src/part-two-moves.test.ts src/part-three-moves.test.ts src/slice2-part2-levels.test.ts src/slice2-part2-rules.test.ts
git commit -m "Score all good-costing spends with unified multi-good valueOf (#805)"
```

---

### Task 3: Full Spend Choice Table (`src/lab/decide.ts`, `src/lab/score.ts`, `src/lab/measure.ts`)

**Files:**

- Modify: `src/lab/decide.ts` (export `actionPrice`, update `actionsOnTable` to include every `priceTotal(actionPrice) > 0` action)
- Modify: `src/lab/measure.ts` (add optional `stretchOptionKinds?: readonly Action["kind"][]` on `DecisionSample` and `bestKind?: Action["kind"] | ""` on `StretchView`)
- Modify: `src/lab/score.ts` (use `waitToAffordSec`, `affordable`, and `paybackAfterBuy` for `byValue`; populate `stretchOptionKinds` and `stretch.payback.bestKind` / `stretch.value.bestKind`)
- Test: `src/lab/decide.test.ts`, `src/lab/score.test.ts`

**Interfaces:**

- Consumes: Task 2's extended `ActionValue` from `src/economy/actions.ts`.
- Produces:
  - `src/lab/decide.ts`: `export function actionPrice(mountain: Mountain, action: Action): Price` and updated `actionsOnTable`.
  - `src/lab/measure.ts`: `DecisionSample.stretchOptionKinds` and `StretchView.bestKind`.
  - `src/lab/score.ts`: `scoreDecision` ranking multi-good spends cleanly on both `payback` and `value`.

- [ ] **Step 1: Write failing unit tests in `src/lab/decide.test.ts` and `src/lab/score.test.ts`**

Test assertions to pin:

1. `src/lab/decide.test.ts`:
   - `actionPrice` returns exact multi-good `Price` for `buyTier`, `buyUpgrade`, `promote`, `buyVehicle`, `buyMaker`, `expandStockyard`, `sinkShaft` (Granite & Crystal), `buyGraniteMachine`, `startResearch`, and `[]` for every free move (`placeWorker`, `freeWorker`, `assignHoist`, `unassignHoist`, `placeOrder`, `holdOrder`, `resumeOrder`, `cancelResearch`, `installResearch`, `station`, `send`, `recall`, `fixTrouble`).
   - `actionsOnTable` contains every good-costing spend (`buyTier`, `buyVehicle`, `buyMaker`, `expandStockyard`, `sinkShaft`, `buyGraniteMachine`, `startResearch`, `buyUpgrade`/`promote` when open), contains NO free taps, and excludes any zero-price spend.
2. `src/lab/score.test.ts`:
   - On a transport-capped Slice 2 mine (digging > carrying), `scoreDecision` with `stretchActions: actionsOnTable(m, 0)` picks `buyVehicle:horseWagon` as `stretch.payback.bestId` with `stretch.payback.bestKind === "buyVehicle"`, `stretchOptionKinds` containing `"buyVehicle"` and `"buyTier"` (and no free kinds), and finite `payback` / positive `byValue` ranking.
   - A multi-good spend (brick-only `expandStockyard` or cutStone+brick `buyMaker:glassworks`) uses `waitToAffordSec` and `affordable` across all required goods (not `stones` alone) and does not get `Infinity` in `byValue`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/lab/decide.test.ts src/lab/score.test.ts`
Expected: FAIL because `actionPrice` is missing, `actionsOnTable` filters to `buyTier` only, and `score.ts` lacks multi-good `waitToAffordSec`/`affordable`/`stretchOptionKinds`.

- [ ] **Step 3: Implement `actionPrice` + `actionsOnTable` in `src/lab/decide.ts`, extend `src/lab/measure.ts`, and update `src/lab/score.ts`**

- In `src/lab/decide.ts`: implement `actionPrice(mountain, action)` covering every `Action["kind"]` exhaustively (keeping `sticker` unchanged for `fresh-dad.ts`), and implement `actionsOnTable` as `listActions(mountain, now, trouble).filter((action) => priceTotal(actionPrice(mountain, action)) > 0)`.
- In `src/lab/measure.ts`: add `readonly stretchOptionKinds?: readonly Action["kind"][];` to `DecisionSample` and `readonly bestKind?: Action["kind"] | "";` to `StretchView`.
- In `src/lab/score.ts`: update `price()` to read `priced.waitToAffordSec`, `priced.affordable`, and compute `perStone` using `1 / (paybackSec - waitSec)` when `priced.price !== undefined` and `cost > 0`; emit `bestKind` in `viewOf` and `stretchOptionKinds` in `scoreDecision`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/lab/decide.test.ts src/lab/score.test.ts`
Expected: PASS (0 failures).

- [ ] **Step 5: Commit**

```bash
git add src/lab/decide.ts src/lab/measure.ts src/lab/score.ts src/lab/decide.test.ts src/lab/score.test.ts
git commit -m "Put all good-costing spends on actionsOnTable and multi-good scoreDecision (#805)"
```

---

### Task 4: Align Lab Readers (`liveMedian`, `liveP10`, `typeEverBest`, `openingView`, `ownedCount`, `timelinesFor`)

**Files:**

- Modify: `src/lab/measures/liveMedian.ts`
- Modify: `src/lab/measures/liveP10.ts`
- Modify: `src/lab/measures/typeEverBest.ts`
- Modify: `src/lab/tournament.ts` (`openingView`, `ownedCount`, `timelinesFor`)
- Test: `src/lab/measures.test.ts`, `src/lab/tournament.test.ts`

**Interfaces:**

- Consumes: Task 3's `DecisionSample.stretchOptionKinds`, `StretchView.bestKind`, and full `actionsOnTable`.
- Produces: All choice measures, `openingView`, `ownedCount`/`boughtSince`, and `timelinesFor` reading the spend choice table consistently.

- [ ] **Step 1: Write failing unit tests in `src/lab/measures.test.ts` and `src/lab/tournament.test.ts`**

Test assertions to pin:

1. `src/lab/measures.test.ts`:
   - `liveMedian` and `liveP10` read `sample.stretch.payback.liveCount` (different from `sample.liveCount` when free moves are present).
   - `neverBest` (`typeEverBest`) reads `sample.stretchOptionKinds` and `sample.stretch.payback.bestKind` (falling back to `optionKinds`/`bestKind` when omitted), and does NOT list `"buyVehicle"` when `buyVehicle` wins `stretch.payback.bestKind`.
2. `src/lab/tournament.test.ts`:
   - `timelinesFor` reads `sample.stretch.payback.liveCount` and `last.stretch.payback.bestId` (tested with samples where `liveCount`/`bestId` differ from `stretch.payback.liveCount`/`stretch.payback.bestId`).
   - `openingView` uses full `actionsOnTable` (returns `{ kind: "affordable" }` or `{ kind: "waiting", ... }` when a vehicle/maker/tier on the spend table is valuable, and `{ kind: "nothing" }` when none has finite payback).
   - `ownedCount` (tested via `boughtSince` or direct export if needed — export `ownedCount` or test via `runTournament`/unit test) increments on `buyVehicle`, `buyMaker`, `expandStockyard`, `sinkShaft`, `startResearch`, `buyTier`, and `buyUpgrade`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/lab/measures.test.ts src/lab/tournament.test.ts`
Expected: FAIL because `liveMedian`, `liveP10`, `typeEverBest`, `timelinesFor`, `openingView`, and `ownedCount` still read top-level fields / `buyTier` only.

- [ ] **Step 3: Update `liveMedian.ts`, `liveP10.ts`, `typeEverBest.ts`, and `tournament.ts`**

- `src/lab/measures/liveMedian.ts` and `liveP10.ts`: read `sample.stretch.payback.liveCount`.
- `src/lab/measures/typeEverBest.ts`: read `sample.stretchOptionKinds ?? sample.optionKinds` and `sample.stretch.payback.bestKind ?? sample.bestKind`.
- `src/lab/tournament.ts`:
  - `openingView`: pass `actionsOnTable(mountain, now)` directly (no `.filter(a => a.kind === "buyTier")`).
  - `ownedCount`: sum `TIERS` owned + `upgrades` values + `fleet` values + `makers` values + `stockyard` + open deeper `mineLevels` count + `research.done.length + (research.active ? 1 : 0)`.
  - `timelinesFor`: read `sample.stretch.payback.liveCount` and `last.stretch.payback.bestId`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/lab/measures.test.ts src/lab/tournament.test.ts`
Expected: PASS (0 failures).

- [ ] **Step 5: Commit**

```bash
git add src/lab/measures/liveMedian.ts src/lab/measures/liveP10.ts src/lab/measures/typeEverBest.ts src/lab/tournament.ts src/lab/measures.test.ts src/lab/tournament.test.ts
git commit -m "Align lab choice readers, openingView, ownedCount, and timelines to spend table (#805)"
```

---

### Task 5: Full Sliver 1 Verification, Timing & Import Checks

**Files:**

- Verify: entire repo (`npm run gate -- fast`, bundle import check, `npx vite build --mode development`, timing benchmark, `LAB_STRICT=1 npm run lab`, `docs/pacing-ledger.md` hash check)

- [ ] **Step 1: Verify zero non-lab imports of `valueOf` or `economy/valuation` and dev Vite build**

Run:

```bash
rg -n 'import[^;]*\bvalueOf\b|economy/valuation' src/ --glob '!src/lab/**' --glob '!src/**/*.test.ts'
npx vite build --mode development
```

Expected: `rg` returns exit code 1 (no matches); `vite build` succeeds.

- [ ] **Step 2: Run fast gate and whole unit test suite**

Run:

```bash
npm run gate -- fast
npm run test
```

Expected: All fast-gate steps (`typecheck`, `lint`, `format`, `functions`, `cycles`, `knip`, `vitest related`) and unit tests pass.

- [ ] **Step 3: Time `casual-2x10` against `main` baseline (`28.8s`) and run strict lab check**

Run:

```bash
time npm run lab -- --seeds 1 --policy casual-2x10
LAB_STRICT=1 npm run lab -- --ci --ledger check
```

Expected:

- `casual-2x10` timing is ≤ 20% over `28.8s` (≤ `34.5s`). If slower, profile with `node --cpu-prof` and optimize before shipping.
- `LAB_STRICT=1 npm run lab -- --ci --ledger check` passes with `slice-five-days` passing and `docs/pacing-ledger.md` hashes unchanged!
- `git status` shows no untracked log files under `reports/`.
