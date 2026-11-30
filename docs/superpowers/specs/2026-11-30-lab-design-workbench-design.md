# Strategy Lab Design Workbench

**Parent issue:** `#799` (spec issue `#804`, slivers `#805` and `#806`)  
**Date:** 2026-11-30  
**Status:** Approved (Flemming, 30 Nov 2026: agent-only Design Workbench direction and spec approval; recorded in `docs/decisions.md`)

## Intent and Why

Real play exposed a multi-day rut in the early horse era: once horse wagons cost ~250k stones, nearly every stone goes into buying more wagons until trucks unlock, while the mine digs more than the fleet can carry almost every minute. The strategy lab missed this completely because:

1. [`valueOf`](../../../src/economy/actions.ts) returns `gainPerSec: 0` / `paybackSec: Infinity` for `buyVehicle`, `buyMaker`, `expandStockyard`, `sinkShaft`, `buyGraniteMachine`, and `startResearch`, and only prices stone income.
2. [`actionsOnTable`](../../../src/lab/decide.ts) filters to `buyTier` only, while `liveMedian`, `liveP10`, `typeEverBest`, and `timelinesFor` read top-level `listActions` (which include free taps), `openingView` re-filters to `buyTier`, and `ownedCount` / `boughtSince` ignore vehicles, makers, stockyard, shafts, and research.
3. Measures collapse 20–35 days of play into single whole-run averages, hiding 5–8 day weak stretches.
4. Simulated play (`fresh-dad.ts`) already buys vehicles, makers, stockyard expansions, shafts, deeper-level machines, and research—so the lab currently has two brains: one plays the real game, and the other scores only Tier 1–5 stone buys.

**Who this is for:** Agents, during the design phase. Flemming wants the lab to act as an **agent-only Design Workbench**—a fast, structured, local tool agents use to spot boring or lopsided stretches across any era and test "what-if" changes before shipping—while CI stays a lightweight regression gate (`docs/pacing-ledger.md` + `src/lab/targets.ts`).

This replaces the earlier Cloudflare R2 / Parquet / DuckDB / CI-upload section of `#799` (Flemming, 30 Nov 2026: Design Workbench first, agent-only reports, lightweight gate).

## Goals, Non-Goals, and Anti-Goals

### Goals

- **One truthful valuation for every spend:** Score every good-costing spend (`buyTier`, `buyVehicle`, `buyMaker`, `expandStockyard`, `sinkShaft`, `buyGraniteMachine`, `startResearch`, plus `buyUpgrade`/`promote` when open) using the real economy rules, across all goods, including the workers each spend requires.
- **One spend choice table:** Include every good-costing spend on `actionsOnTable` (never free taps, never zero-price spends) and point all choice measures (`liveMedian`, `liveP10`, `singleShare`, `dominantShare`, `longestDeadStretch`, `longestValueStretch`, `typeEverBest`, `openingView`, `timelinesFor`) plus `boughtSince` / `ownedCount` at that full set of spends.
- **Whole-run telemetry:** Log every live minute (`SAMPLE_INTERVAL_SEC`) and every buy event (with away gaps marked) to compact local NDJSON under gitignored `reports/lab-log/`.
- **Era visibility & automatic rut detection:** Cut existing choice and bottleneck measures by era, report the horse-stretch diagnostic numbers (≥250k wagon to first truck), and automatically flag any multi-hour weak stretch (spend monoculture, 1-option collapse, or pinned bottleneck) in `reports/strategy-lab.md` and `reports/strategy-lab.json`.
- **Fast design-phase iteration for agents:** Support `--until <building>` early stops (using `runPolicy`'s existing `until` hook) and a zero-dependency `npm run lab:compare` CLI for Baseline vs. Experiment diffs (via `--factors` or two saved report folders) and custom window slicing.

### Non-Goals

- Any economy retune (wagon prices, trucks, second early transport tier, maker rates, etc.).
- Any new or changed guardrail in `src/lab/targets.ts`.
- Any player-facing UI or save-format change.
- Human-facing HTML dashboards or browser sliders (reports are for agents only).
- Cloudflare R2, Parquet, DuckDB, or GitHub Actions lab upload workflows.
- Slice 2 Part 3 gameplay/UI (`#781`–`#786`).

### Anti-Goals

- Changing `fresh-dad.ts` play decisions or shifting `docs/pacing-ledger.md` hashes.
- Slowing down `effectiveRates` (`src/rates.ts`), which is the lab's hot path (`.agents/rules/lab.md`).
- Committing run logs into the repo or `docs/`.
- Adding new npm dependencies for log storage or querying.
- Allowing a zero-price spend to count as paying back in 0 seconds on the choice table.

## Constraints

- **No import cycles in `src/`** (`npm run cycles`). Because `src/lab/fresh-kit.ts` imports `src/economy/actions.ts`, nothing under `src/economy/` may import from `src/lab/`.
- **Phone bundle stays clean:** `valueOf` and `src/economy/valuation.ts` must have zero runtime imports from non-lab app code—verified by `rg -n 'import[^;]*\bvalueOf\b|economy/valuation' src/ --glob '!src/lab/**' --glob '!src/**/*.test.ts'` returning no output (with `npx vite build --mode development` run separately as a build sanity check).
- **Function limits:** Every non-test function in `src/` must stay ≤ 150 lines and cognitive complexity ≤ 15 (`npm run functions`).
- **Strict gate holds:** `LAB_STRICT=1 npm run lab` passes with `slice-five-days` unchanged.
- **Ledger stability:** `docs/pacing-ledger.md` is rewritten with `npm run lab:ledger` only if a hash actually moves (expected: zero hash movement, because `fresh-dad.ts` does not call `valueOf`, `actionsOnTable`, or `scoreDecision`, and `fresh-dad.ts`'s `slice2Throughput` stays untouched).
- **Clean git tree:** `reports/` remains gitignored (`git check-ignore -v reports/lab-log`), and `git status` after `npm run lab` shows no untracked log files.
- **Performance check:** Time `npm run lab -- --seeds 1 --policy casual-2x10` against `main` (`.agents/rules/lab.md`) and report the delta in each sliver's PR body; target ≤ 20% slowdown over `main` (if slower, profile with `node --cpu-prof` and optimize before shipping).

## Approaches Considered

1. **Approach 1 (Picked): Unified `valueOf` + full-run NDJSON log + era/rut reports + fast `--until` & `lab:compare` CLI (2 slivers).**
   - Fixes the valuation blind spot at its source in `src/economy/`, shares one steady-state model with `src/lab/fresh-kit.ts`, writes compact local NDJSON logs + era/rut summaries, and gives agents a fast `--until` + `lab:compare` experiment loop with zero new npm dependencies.
   - _Trade-off:_ Slightly more CLI tooling in Sliver 2 than a report-only patch, in exchange for fast, repeatable design-phase experiments without throwaway scripts.
2. **Approach 2: Unified `valueOf` + era/rut reports only (2 slivers, no `--until` or `lab:compare`).**
   - Same Sliver 1, and Sliver 2 writes NDJSON + markdown/JSON era summaries only.
   - _Trade-off:_ Less CLI code, but every early-game experiment simulates the full 20–35 day arc (~30s+ per policy) and agents re-write ad-hoc diff/slice scripts on every design task.
3. **Approach 3: Lab-only scorer in `src/lab/` + raw sample dump.**
   - Leaves `valueOf` in `src/economy/actions.ts` untouched and adds a parallel scorer inside `src/lab/`.
   - _Trade-off:_ Avoids editing `src/economy/actions.ts`, but leaves broken `Infinity` stubs alive ("two brains" remains) and forces ad-hoc scripts for every comparison.

**Why Approach 1:** It eliminates the two-brains split once, keeps dependencies at zero, leaves the CI gate lightweight, and equips agents to design and verify the horse-stretch fix right after these two slivers land.

## Detailed Design

### Sliver 1: Unified Spend Scoring & Choice Table

#### 1. Shared valuation helpers (`src/economy/valuation.ts`, new module; plus `src/slice2-flow.ts`)

To avoid duplicating `fresh-kit.ts` or introducing a `src/economy/` → `src/lab/` import cycle, extract the pure economy steady-state helpers into a new shared module `src/economy/valuation.ts` and export one gross pithead-flow helper from `src/slice2-flow.ts`:

- `src/slice2-flow.ts` exports `slice2GrossRockRate(mountain)`: sums the steady-state pithead-to-surface run rates (`pitToStockyardStones + pitTopsoilToKilns + pitGraniteToSaws + pitCrystalToGlassworks`) directly from the existing steady solver before glassworks stone consumption and Factory deductions, so adding makers or Factory lines never falsely subtracts raw rock carried off pitheads.
- `src/economy/valuation.ts` imports only core economy modules (`../city`, `../economy/factors`, `../makers`, `../mine-levels`, `../mine-piles`, `../mountain`, `../part-switch`, `../research`, `../slice2-flow`, `../stock`, `../stockyard`, `../tiers`, `../transport`, `../workforce`).
- Owns `perMountain` WeakMap memoization (keyed by `Mountain` reference + `activeFactors()` identity) and exports:
  - `goodsIncome(mountain)`, `orderRates(mountain)`, `levelsRates(mountain)`
  - `buildingSeconds(mountain)`, `madeSeconds(mountain)`, `goodsAhead(mountain)`
  - `forBuilding(mountain)`: if `mountain.project.kind === "unordered"` and `nextBuilding(mountain) !== undefined`, returns `placeOrder(mountain)` so `valueOf` evaluates against the next building the player is building toward (e.g., while waiting to sink the Granite shaft before Foundry); when `nextBuilding` is `undefined`, returns `mountain` (`buildingSeconds === Infinity`).
  - `earnSeconds(mountain, price)`: preserves `fresh-kit.ts`'s exact spare-good behavior (subtracting `stock` for goods outside `goodsAhead`) exclusively for `fresh-dad.ts`, so simulated play and `docs/pacing-ledger.md` hashes cannot shift.
  - `priceEarnSeconds(mountain, price)`: full-price production time across all lines of `price` (`sum(line.amount / income[line.good])`, never subtracting `mountain.stock[good]`, returning `Infinity` if any required good has `income <= FRESH_DUST`). Used by `valueOf`, `byValue`, and Sliver 2's `buy.earnSec` / monoculture weighting so affordable spare-good spends never collapse to `earnSec = 0` / `paybackSec = 0`.
  - `waitSeconds(mountain, price)`: `max` over `{ good, amount }` of `max(0, amount - stock[good]) / income[good]` (`0` when `coversPrice(mountain, price, 1)`, `Infinity` if any lacking good has `0` income).
  - `secondsSooner(before, after)`, `withPocket(mountain, price)`, `funded(mountain)`, `coversPrice(mountain, price, hoardK)`
  - `grossRockThroughput(mountain)`: calls `slice2GrossRockRate(mountain)` when `slice2Part1On()`, else sums `steadyLevels` rock lifted across `openLevels`. **`fresh-dad.ts` keeps its existing `slice2Throughput` untouched** so simulated play and `docs/pacing-ledger.md` hashes cannot shift.
- `src/lab/fresh-kit.ts` imports and re-exports the shared steady-state flow helpers (`goodsIncome`, `orderRates`, `levelsRates`, `buildingSeconds`, `madeSeconds`, `goodsAhead`, `earnSeconds`, `secondsSooner`, `withPocket`, `funded`, `coversPrice`) from `src/economy/valuation.ts`. Both `fresh-dad.ts` and `valueOf` read the same underlying `slice2-flow.ts` / `mine-piles.ts` steady solver, while two intentional wrapper differences stay for now so `docs/pacing-ledger.md` hashes do not move: `fresh-dad.ts` keeps its spare-good `earnSeconds` and Topsoil-only `slice2Throughput`, whereas `valueOf` uses full-price `priceEarnSeconds` and all-level `grossRockThroughput`. Retiring `fresh-dad.ts`'s older wrappers is out of scope here and would belong to a future simulated-player tuning PR that explicitly updates `docs/pacing-ledger.md`.

#### 2. Multi-good `ActionValue` and unified payback (`src/economy/actions.ts`)

Extend `ActionValue` while keeping existing fields intact:

```ts
export type ActionValue = {
  readonly gainPerSec: number;
  readonly cost: number;
  readonly paybackSec: number;
  /** Full multi-good price including hired workers needed to run the buy. */
  readonly price?: Price;
  /** Multi-good wait until pocket covers `price` at current steady income. */
  readonly waitToAffordSec?: number;
  /** Full-price multi-good earn time (`priceEarnSeconds`) at current steady income. */
  readonly earnSec?: number;
  /** True when current pocket covers every good in `price`. */
  readonly affordable?: boolean;
};
```

**Unified payback clock (agent call):**
Every spend action is evaluated as the staffed bundle the player actually buys (using free workers first, pricing additional required workers via `helperBill`, placing them on the spend's job/stage—matching `fresh-dad.ts`).

- `waitSec = waitSeconds(mountain, actionStaffedPrice)`.
- `earnSec = priceEarnSeconds(mountain, evalPrice)` (full production time without subtracting stock; `evalPrice` equals `actionStaffedPrice` for standalone spends, or the bootstrap chain's price for unlock chains below).
- Two primary value channels on the same Cookie Monster seconds clock (when both apply, take the lower `paybackSec`):
  1. **Throughput channel:** Let `base = grossRockThroughput(before)` and `gain = grossRockThroughput(after) - base`. When `gain > 0`:
     - If `evalPrice` is stone-only (`stones = priceAmount(evalPrice, "stones") > 0` and no other goods): `paybackAfterBuy = stones / gain` (exact Cookie Monster `cost / gain` in rock-seconds, even when kilns/saws divert part of raw rock away from net `income.stones`).
     - Else if `base > 0` and `Number.isFinite(earnSec)`: `paybackAfterBuy = earnSec * (base / gain)`.
     - `paybackSec = waitSec + paybackAfterBuy`.
  2. **Building-finish channel:** Evaluate on `target = forBuilding(mountain)`, applying the bundle on `rich = withPocket(target, evalPrice)` and comparing `T_before = buildingSeconds(rich)` vs. `T_after = buildingSeconds(bought)`, with `saved = secondsSooner(T_before, T_after)` (using `madeSeconds` fallback when both are `Infinity`, matching `fresh-kit.ts` `weighed`).
     - When `saved === Infinity` (unblocks a building that otherwise cannot finish): `paybackSec = waitSec + Math.max(1, Number.isFinite(earnSec) ? earnSec : 0)` (finite when `affordable` or `earnSec` is finite; `Infinity` if neither affordable nor earnable).
     - When `0 < saved < Infinity` and `Number.isFinite(earnSec)` and `earnSec > 0`: `paybackAfterBuy = earnSec * (T_after / saved)`. (Exact identity: for a bottleneck rate `R -> R + dR`, `T_after / saved = R / dR`, so `earnSec * (T_after / saved) = (C / R) * (R / dR) = C / dR` across any good.)
     - `paybackSec = waitSec + paybackAfterBuy`.

**Per-action rules in `valueOf` (`src/economy/actions.ts`):**

- `buyTier`:
  - **When `slice2Part1On()` is true (replaces legacy `valueTier`, never `min` with transport-blind `effectiveRates`):**
    - Machine tiers (`tier.staff > 0`): price using real multi-good `tierPrice` (handling `cutStone` for borers/locomotives) plus required `machineStaff` workers (free workers first, else hired via `helperBill`), placed on `STAGE_JOB[tier.stage]`. Evaluate via unified throughput + building channels. A transport-capped machine therefore gets `gain = 0` / `paybackSec = Infinity` and never falsely beats a horse wagon.
    - Worker hire (`buyTier:helper`): price at `tierCost(helper, owned)` and evaluate placing that worker onto every currently open job (`JOB_IDS` where `jobOpen(mountain, job)` and `placeable(hired, job) > 0` _after_ hiring the helper—or `jobRoom(mountain, job) > 0`—including mine stages, `driving`, `building`, makers, and deeper-level jobs), taking the best payback across open jobs. Because free `placeWorker` stays off `actionsOnTable`, this lets hiring workers compete truthfully as a spend.
  - **When `slice2Part1On()` is false:** preserve existing legacy `valueTier` behavior unchanged (keeps pre-Slice-2 unit tests such as `src/economy/actions.test.ts` green).
- `buyVehicle`: Staffed with 1 driver (free worker first, else +1 helper). Uses throughput + building channels. When mine digs more than fleet carries, `grossRockThroughput` rises immediately and `buyVehicle:horseWagon` gets a real finite payback and can win the choice table.
- `buyMaker`: Staffed with `makerWorkersPerUnit(id)` workers on `makerJob(id)`.
  - Standalone evaluation via throughput + building channels when inputs are already flowing (`saw` with Granite rock > 0, `glassworks` with Crystal rock > 0 and `precisionAssembly > 0`, `kiln`, `partsPress`, `precisionAssembly`).
  - Bootstrap chain (mirroring `fresh-dad.ts`'s `makerWithLevel` and `crystalBootstrapWeighed`, keeping `waitSec` from the maker's own staffed price and `earnSec` from `priceEarnSeconds` of the bootstrap chain): when `saw` or `glassworks` sits on an open level with 0 rock flow yet, include starter level workers (`1` drilling + `1` haulage on that level); when `glassworks` is evaluated with `precisionAssembly === 0` and `goodsAhead` includes `parts`, chain `precisionAssembly` so opening the Glass → Parts path gets real value when needed and `0` when not.
- `expandStockyard`: Priced at `expandPrice(mountain)` (multi-good, brick). Evaluated in two ways (taking the better finite payback, or `0` / `Infinity` if neither applies):
  - **Away-cap relief (needed goods only):** Over goods in `goodsAhead(forBuilding(mountain))` with `income[g] > 0` (excluding `deadStockpiles`), starting from current `mountain.stock[g]`, compute `awayRate = income[g] * awayFactor(mountain)` over `paidAwaySec = paidAwayMs(context.awaySeconds * 1000) / 1000`. Let `extraSaved[g] = max(0, min(awayRate * paidAwaySec, max(0, newRoom - stock[g])) - min(awayRate * paidAwaySec, max(0, oldRoom - stock[g])))`. Convert to dimensionless production-time lift per schedule cycle: `lift = sum_g(extraSaved[g] / income[g]) / (context.liveSeconds + context.awaySeconds)`. When `lift > 0` and `Number.isFinite(earnSec)`, `paybackSec = waitSec + earnSec / lift`.
  - **Unblocks a capped spend:** If any other listed spend with positive gain—excluding `expandStockyard` itself and `startResearch` (which is delivered incrementally by Transport and skips `priceFits`, per `src/research.ts:251`)—exceeds current `stockpileRoom` (`!priceFits(mountain, price)`) and fits after expanding (`priceFits(expanded, price)`), give `expandStockyard` `paybackSec = waitSec + Math.max(1, earnSec)`.
- `sinkShaft`: Priced at `shaftPrice(action.level)` (`waitSec` from shaft price). Evaluated on `target = forBuilding(mountain)` with its immediate unlock chain:
  - Granite shaft: only valuable when `goodsAhead(target)` includes `cutStone` (or a maker/upgrade needs Granite). Evaluate with starter Granite workers + `saw` (mirroring `waitsForShaft`), priced at `priceEarnSeconds` of the bootstrap chain.
  - Crystal shaft: only valuable when `goodsAhead(target)` includes `parts` (or `glass`). Evaluate with starter Crystal workers + `glassworks` + `precisionAssembly` (mirroring `crystalBootstrapWeighed`), priced at `priceEarnSeconds` of the bootstrap chain.
  - Otherwise `0` gain / `Infinity` payback.
- `buyGraniteMachine` (Granite or Crystal deeper-level machine): Priced at machine tier price + required workers (`machineStaff`) placed on `LEVEL_JOBS[level][stage]`. Uses throughput + building channels. Gets real value when it raises that level's steady output used by makers/building, and `0` / `Infinity` when another stage/hoist bottlenecks that level or nothing uses its output.
- `startResearch`: Priced at `researchPrice(action.id)` (delivered physically by Transport: `waitSec` is `max(waitSeconds(mountain, price), priceTotal(price) / fleetRate(mountain))` when `fleetRate > 0`, else `Infinity`). Compare current mountain against `installResearch` applied (`done` including `action.id`) on throughput + building channels. Gets real value when installing it raises throughput or cuts `buildingSeconds`, and `0` / `Infinity` when it changes neither.
- Free actions (`placeWorker`, `freeWorker`, `assignHoist`, `unassignHoist`, `placeOrder`, `holdOrder`, `resumeOrder`, `cancelResearch`, `installResearch`, `station`, `send`, `recall`, `fixTrouble`): stay off `actionsOnTable`.

#### 3. Spend choice table and aligned lab readers (`src/lab/decide.ts`, `src/lab/score.ts`, `src/lab/measure.ts`, `src/lab/tournament.ts`, `src/lab/measures/`)

- `src/lab/decide.ts`:
  - Export `actionPrice(mountain, action): Price` returning the real multi-good price for every action (empty `[]` for free moves).
  - `actionsOnTable` returns every action from `listActions` whose `actionPrice` has `priceTotal(price) > 0` (covering `buyTier`, `buyVehicle`, `buyMaker`, `expandStockyard`, `sinkShaft`, `buyGraniteMachine`, `startResearch`, and `buyUpgrade`/`promote` when open). Free taps and any zero-price spend are excluded.
- `src/lab/score.ts`:
  - `price()` uses `priced.waitToAffordSec` and `priced.affordable` when provided (falling back to stone calculation for legacy callers).
  - For `byValue` (value-per-cost ranking without wait): keep `cost === 0 && gain > 0` → `Infinity` (preserving existing `scoreDecision` tests on free moves when `stretchActions` is omitted), and for paid spends compute `valueScore = paybackAfterBuy > 0 && Number.isFinite(paybackAfterBuy) ? 1 / paybackAfterBuy : 0` (where `paybackAfterBuy = paybackSec - waitSec`), so multi-good spends rank cleanly alongside stone spends on one scale.
  - Add `stretchOptionKinds: readonly Action["kind"][]` and `stretch.payback.bestKind: Action["kind"] | ""` to `DecisionSample` (`src/lab/measure.ts`).
- `src/lab/tournament.ts`:
  - `openingView` uses `actionsOnTable(mountain, now)` directly (removing the extra `.filter(a => a.kind === "buyTier")`).
  - Expand `ownedCount` (which drives `boughtSince` for dead stretches and sitting buy counts) to count all good-costing spends: `TIERS` + `upgrades` + `fleet` + `makers` + `stockyard` + sunk `mineLevels` + started/done `research`.
  - Point `timelinesFor` (`## Timelines`) at `sample.stretch.payback.liveCount` and `last.stretch.payback.bestId` so timelines agree with `liveMedian` and `## By era`.
- `src/lab/measures/`:
  - `liveMedian.ts` and `liveP10.ts`: read `sample.stretch.payback.liveCount`.
  - `typeEverBest.ts`: read `sample.stretchOptionKinds` and `sample.stretch.payback.bestKind` (falling back to `optionKinds`/`bestKind` if omitted by synthetic test fixtures).
  - `dominantShare.ts`, `singleShare.ts`, `longestDeadStretch.ts`, `longestValueStretch.ts`: already read `sample.stretch` and automatically cover all spends.

---

### Sliver 2: Full-Run NDJSON Log, Era Cuts, Automatic Rut Finder & Fast Agent Compare CLI

#### 1. Era classifier & named windows (`src/lab/eras.ts`, new module)

Open-ended era detection driven by game state (future slices append new eras without changing the schema):

- **Eras (agent call):**
  1. `horses`: from start until first truck is owned (`mountain.fleet.truck > 0`).
  2. `trucks`: from first truck owned until The Foundry is operational (`mountain.operational.includes("foundry")`).
  3. `factory`: from The Foundry operational until The Research Lab is operational (`mountain.operational.includes("researchLab")`).
  4. `research`: from The Research Lab operational onward (omitted from `## By era` when it has 0 live minutes—under current `PLAY_FACTORS`, `runPolicy`'s `runDone` stops when The Research Lab completes, so `research` stays empty/minimal until Building 5 enters play in Part 3; `startResearch` valuation and the `research` era classifier are verified by unit tests).
- **Named diagnostic window — `horse-stretch`:**
  - Starts at the first live minute where `priceAmount(vehiclePrice(mountain, "horseWagon"), "stones") >= 250_000`.
  - Ends at the first minute where `mountain.fleet.truck > 0` (or end of run if never reached).
  - Report-only metrics:
    - `wagonStoneShare`: stones actually deducted by `buyVehicle:horseWagon` divided by total stones deducted in the window.
    - `mineAheadOfCarryShare`: share of live minutes in the window where total mine rock output/s exceeds `fleetRate(mountain)`.
    - `medianCarryToRock`: median `fleetRate / mineRockPerSec` across those minutes.
    - `days`: window duration in days (`endDay - startDay`).
- **Per-era measures:** For each non-empty era present in a run, aggregate the existing whole-run choice/bottleneck measures (`liveMedian`, `dominantShare`, `dominantId`, `longestDeadStretch`, `typeEverBest`, `transportLimit`, plus `topSpend` by `earnSec` weight and its share).

#### 2. Whole-run NDJSON log (`src/lab/run-log.ts`, new module; file I/O stays in `tools/strategy-lab.ts`)

- Pure data collector inside `src/lab/run-log.ts` (no `node:fs` in `src/lab/`).
- `playFresh` (`src/lab/fresh-dad.ts`) and `runPolicy` (`src/lab/run.ts`) expose a lightweight bundle/buy observer (`onBundleStart` / `onMove` with `before`, `after`, `action`, `deducted: Stock`, `day`, `atMs`, `sitting`) and sitting `awayBeforeMs` (away time is marked once per sitting open, never sampled second by second).
- **Bundle-level table scoring (agent call for speed & accuracy):** When a `freshPlan` bundle executes one or more good-costing buys (for instance, a machine buy bundled with its worker hires), score `table`/`bestId`/`close` **once** on the clean mountain state right _before_ the bundle's first good-costing buy—never on distorted mid-bundle states (e.g., after buying a machine before its bundled workers are hired)—and attach that snapshot to the bundle's buy record(s). This avoids distorted mid-bundle tables and avoids redundant `scoreDecision` calls for each bundled worker hire.
- **Spend accounting:**
  - `minute.spent` and `minute.spentBy` track **actual deducted stock** (`before.stock - after.stock`, so stock totals reconcile and `startResearch` does not double-count before Transport delivers it).
  - Each `buy` record logs **both** `deducted` (actual stock deducted immediately) and `stickerPrice` (`actionPrice`, plus `earnSec`, so multi-good buys and `startResearch` carry their true production-time weight).
- Compact NDJSON records written by `tools/strategy-lab.ts` to gitignored `reports/lab-log/<policy>-seed<n>.ndjson` (one line per record; `--no-log` skips disk write; default ON):
  - `run` header: `{ type: "run", v: 1, sha, date, policy, seed, factors, days, until, finishDay }`
  - `minute` record (every `SAMPLE_INTERVAL_SEC` live seconds): `atMs`, `day`, `sitting`, `era`, `awayBeforeMs` (omitted when 0), `limit`, `mineRockPerSec` (sum of `Math.min(level.face, level.haul, level.lift)` from `levelsRates(mountain)` across `openLevels(mountain)`), `carryPerSec`, `cityDeliverPerSec`, `spent`, `spentBy`, `bestId`, `liveCount`, `close`, `table` (compact `[id, paybackSec, affordable]` tuples)
  - `buy` record (every good-costing buy): `atMs`, `day`, `sitting`, `era`, `bundleId`, `actionId`, `kind`, `deducted`, `stickerPrice`, `earnSec` (`priceEarnSeconds`), `bestId`, `close`, `table` (included on the first buy of each bundle)

#### 3. Automatic weak-stretch / rut finder (`src/lab/eras.ts` + `src/lab/report.ts`)

Report-only, deterministic O(N) diagnostic that scans each run's timeline so agents spot ruts in _any_ era without hard-coding "horses":

- **Windowing & merging algorithm (agent call):**
  1. Group live minutes and buys by sitting, assigning each sitting to its dominant era.
  2. Within each era, slide the minimal window spanning at least `2` consecutive sittings AND `≥ 4` wall-clock hours (`endMs - startMs >= 4h`).
  3. Mark every sitting covered by a window meeting a rut condition, then merge contiguous marked sittings sharing the same `(era, flagKind, subject)` into one stretch `[startDay, endDay]`.
  4. Use `(policyId, era, flagKind, subject)` as the stable identity key for `lab:compare` added/resolved diffs.
- **Rut conditions:**
  - **Spend monoculture (`monoculture`):** one `actionId` accounts for ≥ 80% of total `earnSec`-weighted (`priceEarnSeconds`) spend across ≥ 3 buys in the window (works uniformly across stone, brick, cutStone, glass, and parts eras without false positives on late-game stone hires).
  - **Choice collapse (`collapse`):** `liveCount <= 1` on the spend table for ≥ 80% of live minutes in the window.
  - **Pinned bottleneck (`bottleneck`):** either one order limit (`minute.limit` in `transport`, `builders`, `good`) holds ≥ 85% of live minutes in the window, OR `mine>carry` (`mineRockPerSec > carryPerSec`, evaluated independently of `minute.limit` because orders are often `onHold` or `unordered` during the horse stretch) holds ≥ 85% of live minutes in the window.
- Rendered in `reports/strategy-lab.md` under three new report-only sections (`## By era`, `## Horse stretch`, `## Weak stretches`) and mirrored as structured fields (`eras`, `horseStretch`, `weakStretches`) in `reports/strategy-lab.json`.

#### 4. Fast design-phase CLI (`tools/strategy-lab.ts` + `tools/lab-compare.ts`)

- **`--until <buildingId>` on `npm run lab`:**
  - Accepts any valid building id from `BUILDING_IDS` (e.g. `lightTower`, `warehouse`, `foundry`, `researchLab`).
  - Passes `until: (world) => world.mountain.operational.includes(buildingId)` to `runPolicy`.
  - Rejected when combined with `--ledger check|write`.
- **`npm run lab:compare` (`tools/lab-compare.ts`, new CLI, zero new npm deps):**
  - **Mode 1 — Factor experiment:**
    `npm run lab:compare -- --policy casual-2x10 --seeds 1 --until warehouse --factors vehicle.horseWagon.carries=1.5`
    Runs baseline (`{}`) and experiment (`--factors`) and prints a compact Markdown diff (or `--json`): milestone day deltas, per-era metric deltas, horse-stretch deltas, and weak stretches added/resolved/shortened.
  - **Mode 2 — Saved report dirs (for code-branch experiments):**
    `npm run lab:compare -- --base reports/main --head reports/branch`
    Reads `strategy-lab.json` + `lab-log/*.ndjson` from both directories and prints the same diff.
  - **Mode 3 — Window slice:**
    `npm run lab:compare -- --slice horse-stretch --in reports` (or `--slice era:horses`, `--slice days:2..8`)
    Streams `lab-log/*.ndjson` and prints spend share (both stone and `earnSec`-weighted), bottleneck share, close-option frequency, and top buys for that window (and diffs both when `--base` and `--head` are passed).

## What Is Left to the Builder

- Exact internal helper decomposition inside `src/economy/valuation.ts`, `src/lab/eras.ts`, `src/lab/run-log.ts`, and `tools/lab-compare.ts` (keeping every function ≤ 150 lines and complexity ≤ 15).
- Exact float rounding precision in NDJSON records to keep file sizes compact while preserving accuracy.
- Updating unit tests and snapshot/fixture expectations for `ownedCount`, `timelinesFor`, `liveMedian`, `typeEverBest`, and `openingView` while keeping coverage floors green.
- Running `npm run lab -- --ci` in Sliver 2 to record the `## Horse stretch` figures (`wagonStoneShare`, `mineAheadOfCarryShare`) in Sliver 2's PR body against `#799`'s baseline observation on `main` (`48339071`: 96–97% wagon stone share and 86–100% mine-ahead-of-carry minutes across non-mover casual types).

## Save Impact and Verification

- **Save impact:** None. No save-format field, no version bump, and no save reset.
- **Verification ladder** (`.agents/rules/dad-friendly-work.md`):
  - **Sliver 1 (`#805`):**
    - Unit tests (`src/economy/valuation.test.ts`, `src/economy/actions.test.ts`) proving: on a mine digging more than horse wagons carry, `buyVehicle:horseWagon` gets a real finite payback and can win the choice table (not listed in `typeEverBest` due to `Infinity`); `buyMaker`, `expandStockyard`, `sinkShaft`, `buyGraniteMachine`, `startResearch`, and `buyTier` each get a real value when they change steady throughput/away-cap/building finish and `0` (`Infinity` payback) when they do not; legacy pre-Slice-2 `valueTier` tests stay green.
    - Unit tests (`src/lab/decide.test.ts`, `src/lab/score.test.ts`, `src/lab/tournament.test.ts`) proving `actionsOnTable` includes every good-costing spend and excludes free taps and zero-price spends, and that `liveMedian`, `liveP10`, `typeEverBest`, `openingView`, `boughtSince`/`ownedCount`, and `timelinesFor` read the spend table.
    - Import check (`rg -n 'import[^;]*\bvalueOf\b|economy/valuation' src/ --glob '!src/lab/**' --glob '!src/**/*.test.ts'` returns no output), separate build sanity check (`npx vite build --mode development`), `npm run gate -- fast`, timing of `npm run lab -- --seeds 1 --policy casual-2x10` vs `main` (target ≤ 20% delta), `LAB_STRICT=1 npm run lab` (`slice-five-days` passes, `docs/pacing-ledger.md` hashes unchanged), and `npm run gate -- full`.
  - **Sliver 2 (`#806`):**
    - Unit tests (`src/lab/eras.test.ts`, `src/lab/run-log.test.ts`, `tools/strategy-lab.test.ts`, `tools/lab-compare.test.ts`) proving era classification (including `research`), horse-stretch metrics, deterministic sitting-aligned rut detection/merging, compact NDJSON records (minute + bundle-scored buy + away markers), `--until <buildingId>`, and `npm run lab:compare` (factor experiment, saved-dir diff, and `--slice`).
    - Horse-stretch reality check (report-only; does not block the gate): run `npm run lab -- --ci` and record `## Horse stretch` (`wagonStoneShare`, `mineAheadOfCarryShare` over the window from the first live minute where `priceAmount(vehiclePrice(mountain, "horseWagon"), "stones") >= 250_000` until first truck) in the PR body alongside `#799`'s baseline observation on `main` (`48339071`: 96–97% wagon stone share and 86–100% mine-ahead-of-carry minutes across non-mover casual types). If `casual-2x10`'s `wagonStoneShare` falls outside 91–100% or `mineAheadOfCarryShare` falls below 80%, inspect its NDJSON log and document the exact cause in the PR body without rounding to fit.
    - `git check-ignore -v reports/lab-log` still ignored and `git status` clean after `npm run lab`; timing of `npm run lab -- --seeds 1 --policy casual-2x10` vs `main` (target ≤ 20% delta); `LAB_STRICT=1 npm run lab`; `npm run gate -- full`.

## Sliver Breakdown (after spec approval)

This spec ships as its own PR against spec issue `#804` under parent `#799` (whose 30 Nov 2026 comment records the updated Design Workbench direction dropping R2/Parquet/DuckDB), with two leaf issues under `#799`. Both slivers are agent-only tooling under Flemming's 30 Nov 2026 decision (`docs/decisions.md`); after each sliver the phone game boots and plays identically, proven by visual and journey checks and unchanged `docs/pacing-ledger.md` hashes:

1. **Sliver 1 (`#805`, blocked by `#804`) — Unified spend scoring and full choice table:** `src/slice2-flow.ts` (`slice2GrossRockRate`), `src/economy/valuation.ts`, `src/economy/actions.ts`, `src/lab/fresh-kit.ts`, `src/lab/decide.ts`, `src/lab/score.ts`, `src/lab/measure.ts`, `src/lab/tournament.ts` (`openingView`, `ownedCount`/`boughtSince`, `timelinesFor`), and choice measures (`liveMedian`, `liveP10`, `typeEverBest`).
2. **Sliver 2 (`#806`, blocked by `#805`) — Whole-run NDJSON log, era/horse-stretch/rut reports, `--until`, and `npm run lab:compare`:** `src/lab/fresh-dad.ts` (observer hook only, zero play changes), `src/lab/run.ts`, `src/lab/eras.ts`, `src/lab/run-log.ts`, `src/lab/tournament.ts`, `src/lab/report.ts`, `tools/strategy-lab.ts`, `tools/lab-compare.ts`, and `package.json`.

## Agent Rulings

These six engineering and lab-modeling calls are the agent's rulings (not Flemming's approvals, per `working-with-flemming.md`) and are recorded in the PR Rulings.

1. **`buyTier` under Slice 2:** Replaces legacy transport-blind `valueTier` with the unified channels (multi-good `tierPrice` + placed staff; `buyTier:helper` placed on the best open job), while keeping legacy `valueTier` when Slice 2 Part 1 is off so old unit tests stay green.
2. **Unified payback & bootstrap chains:** Full-price `priceEarnSeconds` (never subtracting stock) powers `valueOf`, `byValue`, and monoculture weighting, while `fresh-dad.ts` keeps its existing `earnSeconds` and `slice2Throughput` untouched so `docs/pacing-ledger.md` hashes cannot shift. Throughput uses `slice2GrossRockRate` from `src/slice2-flow.ts` (and exact `stones / gain` for stone-only spends); multi-good building payback uses `waitSec + earnSec * (T_after / saved)`. Unlock prerequisites (`sinkShaft`, first `saw`/`glassworks`) evaluate their immediate bootstrap chain (mirroring `fresh-dad.ts`), using `forBuilding` so unordered waits evaluate against the next building.
3. **Stockyard valuation:** `expandStockyard` values away-cap relief only over needed goods (`goodsAhead`, excluding full unused stockpiles) via dimensionless production-time saved per cycle, or unblocking a spend that exceeds `stockpileRoom`, and `0` otherwise.
4. **Lab readers aligned in Sliver 1:** `boughtSince` / `ownedCount` covers all good-costing spends (so dead stretches end on real wagon/maker/stockyard/shaft buys), and `timelinesFor` reads the spend table (`stretch.payback`).
5. **Era boundaries & rut-finder rules:** Four eras (`horses` → `trucks` → `factory` → `research`, omitting empty eras such as `research` today until Part 3 adds Building 5), sitting-aligned sliding/merged windows (≥ 2 sittings and ≥ 4h), and `priceEarnSeconds`-weighted spend monoculture so non-stone eras are judged fairly.
6. **Per-buy log scoring & accounting:** Choice tables are scored once per `freshPlan` bundle (before the bundle's first buy) for speed and clean pre-bundle states; minute totals track deducted stock while buy records keep both deducted stock and `stickerPrice`/`priceEarnSeconds`.
